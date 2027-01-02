"""
FoodLens AI Web — Browser Quantized ONNX Evaluator (CPUExecutionProvider).

Benchmarks the EXACT downloaded quantized ONNX vision file + packed float16
foodlens-prototypes.bin / .json using the exact browser math (no PyTorch, no FAISS)
against ALL 166 untouched images in eval/dataset/LICENSE_MANIFEST.json.
"""

from __future__ import annotations

import argparse
import json
import math
import time
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
SHARED_ROOT = Path("/home/vincent/Bản tải về/foodlens-ai-pwa-v2")
DEFAULT_EVAL_DIR = SHARED_ROOT / "eval" / "dataset"


def pct(num: int, den: int) -> float:
    return round((num / den) * 100.0, 1) if den else 0.0


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, max(0, math.ceil((p / 100.0) * len(s)) - 1))
    return round(s[idx], 1)


def l2_norm(x: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(x))
    return x / n if n > 1e-12 else x


def zscore(vec: np.ndarray) -> np.ndarray:
    std = float(np.std(vec))
    return (vec - float(np.mean(vec))) / (std if std > 1e-6 else 1.0)


def load_section_f16(raw_bytes: bytes, sec: dict[str, int]) -> np.ndarray:
    count = int(sec["count"])
    dim = int(sec["dim"])
    if count == 0 or dim == 0:
        return np.zeros((0, dim), dtype=np.float32)
    off = int(sec["byteOffset"])
    n_bytes = count * dim * 2
    arr = np.frombuffer(raw_bytes, dtype="<f2", count=count * dim, offset=off).reshape(count, dim)
    return arr.astype(np.float32)


def preprocess_pil(im: Image.Image, input_size: int, mean: np.ndarray, std: np.ndarray) -> np.ndarray:
    rgb = ImageOps.exif_transpose(im).convert("RGB")
    resized = rgb.resize((input_size, input_size), resample=Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) * (1.0 / 255.0)
    arr = (arr - mean[None, None, :]) / std[None, None, :]
    arr = np.transpose(arr, (2, 0, 1))  # HWC -> CHW
    return arr[None, :, :, :].astype(np.float32)


def score_embedding(
    z: np.ndarray,
    manifest: dict[str, Any],
    text_protos: np.ndarray,
    nf_protos: np.ndarray,
    ref_vecs: np.ndarray,
    nf_ref_vecs: np.ndarray,
    coarse_food_protos: np.ndarray,
    alpha_text: float | None = None,
    tip_beta: float | None = None,
    nf_margin_thresh: float | None = None,
) -> dict[str, Any]:
    dishes = manifest["dishes"]
    n_dishes = len(dishes)
    ref_dish_indices = np.asarray(manifest["refDishIndices"], dtype=np.int32)
    alpha = float(manifest["alphaText"] if alpha_text is None else alpha_text)
    beta = float(manifest["tipBeta"] if tip_beta is None else tip_beta)
    margin_thresh = float(manifest["nonFoodMargin"] if nf_margin_thresh is None else nf_margin_thresh)
    nf_ref_thresh = float(manifest.get("nonFoodRefSimThreshold", 0.72))

    # 1. Text similarity
    sim_text = text_protos @ z  # [N]
    best_food_text = float(np.max(sim_text))
    best_coarse_food = float(np.max(coarse_food_protos @ z)) if len(coarse_food_protos) else best_food_text
    food_gate_sim = max(best_food_text, best_coarse_food)

    # 2. Non-food similarity
    sim_nf = nf_protos @ z
    best_nf_idx = int(np.argmax(sim_nf))
    best_nf_sim = float(sim_nf[best_nf_idx])
    nf_margin = best_nf_sim - food_gate_sim

    best_nf_ref = float(np.max(nf_ref_vecs @ z)) if len(nf_ref_vecs) else -1.0

    # 3. Tip-Adapter per-dish top-3 cosine mean
    has_refs = len(ref_vecs) > 0
    best_ref_sim = -1.0
    knn_max = np.full(n_dishes, -1.0, dtype=np.float32)
    knn_top_mean = np.zeros(n_dishes, dtype=np.float32)
    knn_hits = np.zeros(n_dishes, dtype=np.int32)
    has_ref_for_slug = np.zeros(n_dishes, dtype=bool)

    if has_refs:
        all_sims = ref_vecs @ z
        order_ref = np.argsort(-all_sims)
        best_ref_sim = float(all_sims[order_ref[0]])
        per_class: dict[int, list[float]] = {}
        for rank_i, r_idx in enumerate(order_ref):
            c = int(ref_dish_indices[r_idx])
            has_ref_for_slug[c] = True
            lst = per_class.setdefault(c, [])
            if len(lst) < 3:
                lst.append(float(all_sims[r_idx]))
            if rank_i < 15:
                knn_hits[c] += 1
        for c, slist in per_class.items():
            knn_max[c] = slist[0]
            knn_top_mean[c] = float(np.mean(slist))

    # 4. Non-food gate
    is_nonfood = (nf_margin > margin_thresh) or (best_nf_ref > nf_ref_thresh and best_nf_ref > best_ref_sim + 0.04)
    if is_nonfood and has_refs and best_ref_sim >= 0.78 and nf_margin < 0.045:
        is_nonfood = False
    is_food = not is_nonfood

    # 5. Z-score fusion + softmax
    if has_refs and np.any(has_ref_for_slug):
        txt_z = zscore(sim_text)
        pop_vals = knn_top_mean[has_ref_for_slug]
        tip_fill = np.where(has_ref_for_slug, knn_top_mean, float(np.median(pop_vals)))
        tip_z = zscore(tip_fill)
        raw_fused = alpha * txt_z + (1.0 - alpha) * tip_z
        logits = (raw_fused - np.max(raw_fused)) / beta
        probs = np.exp(np.clip(logits, -40.0, 0.0))
        probs /= float(np.sum(probs))
    else:
        logits = (sim_text - np.max(sim_text)) / 0.035
        probs = np.exp(np.clip(logits, -40.0, 0.0))
        probs /= float(np.sum(probs))

    order = np.argsort(-probs)
    top_norm = float(np.sum(probs[order[:10]])) or 1.0
    top_cands = []
    for rank in range(5):
        idx = int(order[rank])
        d = dishes[idx]
        p = float(probs[idx] / top_norm)
        top_cands.append({
            "slug": d["slug"],
            "nameVi": d["nameVi"],
            "score": round(min(0.99, max(0.01, p)), 4),
            "textSim": round(float(sim_text[idx]), 4),
            "knnSim": round(float(knn_max[idx]), 4) if knn_hits[idx] > 0 else None,
            "knnHits": int(knn_hits[idx]),
        })

    top1 = top_cands[0]
    top2 = top_cands[1] if len(top_cands) > 1 else None
    top1_knn = top1["knnSim"]
    top2_knn = top2["knnSim"] if (top2 and top2["knnSim"] is not None) else 0.0
    conf = float(min(0.98, max(0.15, top1["score"])))
    if (
        top1["score"] >= 0.40
        and top1_knn is not None
        and top1_knn >= 0.84
        and (top1_knn - top2_knn) >= 0.04
    ):
        conf = max(conf, min(0.95, top1_knn + 0.05))
    if top1["score"] >= 0.45 and food_gate_sim >= 0.16:
        conf = min(0.98, conf + 0.05)

    return {
        "isFood": is_food,
        "nonFoodReason": "" if is_food else manifest["nonFoodLabels"][best_nf_idx],
        "nonFoodMargin": round(nf_margin, 4),
        "bestFoodTextSim": round(food_gate_sim, 4),
        "bestNonFoodTextSim": round(best_nf_sim, 4),
        "bestRefSim": round(best_ref_sim, 4),
        "bestNfRefSim": round(best_nf_ref, 4),
        "topCandidates": top_cands,
        "confidenceScore": round(conf, 4),
    }


def detect_multi_dish(
    sess: ort.InferenceSession,
    im: Image.Image,
    full_score: dict[str, Any],
    full_z: np.ndarray,
    manifest: dict[str, Any],
    mean: np.ndarray,
    std: np.ndarray,
    protos: tuple[np.ndarray, ...],
    alpha_text: float | None,
    tip_beta: float | None,
    nf_margin_thresh: float | None,
) -> tuple[bool, list[str]]:
    if not full_score["isFood"]:
        return False, []
    rgb = ImageOps.exif_transpose(im).convert("RGB")
    w, h = rgb.size
    if min(w, h) < 160:
        return False, []
    aspect = w / float(h)
    if aspect <= 0.80:
        mid = h // 2
        crops = [rgb.crop((0, 0, w, mid)), rgb.crop((0, mid, w, h))]
    else:
        mid = w // 2
        crops = [rgb.crop((0, 0, mid, h)), rgb.crop((mid, 0, w, h))]

    input_name = manifest["inputName"]
    output_name = manifest["outputName"]
    input_size = int(manifest["inputSize"])
    embs = []
    for c in crops:
        x = preprocess_pil(c, input_size, mean, std)
        out = sess.run([output_name], {input_name: x})[0][0].astype(np.float32)
        embs.append(l2_norm(out))

    s0 = score_embedding(embs[0], manifest, *protos, alpha_text=alpha_text, tip_beta=tip_beta, nf_margin_thresh=nf_margin_thresh)
    s1 = score_embedding(embs[1], manifest, *protos, alpha_text=alpha_text, tip_beta=tip_beta, nf_margin_thresh=nf_margin_thresh)
    if not (s0["isFood"] and s1["isFood"]):
        return False, []
    c0, c1 = s0["topCandidates"][0], s1["topCandidates"][0]
    full_top = full_score["topCandidates"][0]
    half_cos = float(np.dot(embs[0], embs[1]))
    different = c0["slug"] != c1["slug"]
    strong = c0["score"] >= 0.55 and c1["score"] >= 0.55
    divergent = half_cos < 0.74
    half_sharper = max(s0["bestFoodTextSim"], s1["bestFoodTextSim"]) >= full_score["bestFoodTextSim"] - 0.01
    is_multi = bool(
        different
        and strong
        and (
            (aspect >= 1.45 and half_cos < 0.76)
            or (divergent and half_sharper and full_top["score"] < 0.50)
        )
    )
    if not is_multi:
        return False, []
    return True, [c0["slug"], c1["slug"]]


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate quantized ONNX browser model on 166-image dataset")
    parser.add_argument("--onnx", required=True, help="Path to local quantized .onnx vision model")
    parser.add_argument("--proto-json", default=str(REPO_ROOT / "public" / "models" / "foodlens-prototypes.json"))
    parser.add_argument("--proto-bin", default=str(REPO_ROOT / "public" / "models" / "foodlens-prototypes.bin"))
    parser.add_argument("--eval-dir", default=str(DEFAULT_EVAL_DIR))
    parser.add_argument("--alpha-text", type=float, default=None)
    parser.add_argument("--tip-beta", type=float, default=None)
    parser.add_argument("--nonfood-margin", type=float, default=None)
    parser.add_argument("--uncertain-thresh", type=float, default=0.60)
    parser.add_argument("--no-multi", action="store_true")
    parser.add_argument("--out-json", default="")
    args = parser.parse_args()

    manifest = json.loads(Path(args.proto_json).read_text(encoding="utf-8"))
    raw_bin = Path(args.proto_bin).read_bytes()
    secs = manifest["sections"]
    text_protos = load_section_f16(raw_bin, secs["textPrototypes"])
    nf_protos = load_section_f16(raw_bin, secs["nonFoodPrototypes"])
    ref_vecs = load_section_f16(raw_bin, secs["refVectors"])
    nf_ref_vecs = load_section_f16(raw_bin, secs["nonFoodRefVectors"])
    coarse_food = (
        load_section_f16(raw_bin, secs["coarseFoodPrototypes"])
        if "coarseFoodPrototypes" in secs
        else np.zeros((0, int(manifest["dim"])), dtype=np.float32)
    )
    protos = (text_protos, nf_protos, ref_vecs, nf_ref_vecs, coarse_food)

    mean = np.asarray(manifest["mean"], dtype=np.float32)
    std = np.asarray(manifest["std"], dtype=np.float32)
    input_size = int(manifest["inputSize"])
    input_name = manifest["inputName"]
    output_name = manifest["outputName"]

    sess_opts = ort.SessionOptions()
    sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(args.onnx, sess_options=sess_opts, providers=["CPUExecutionProvider"])

    # Warmup
    dummy = np.zeros((1, 3, input_size, input_size), dtype=np.float32)
    sess.run([output_name], {input_name: dummy})

    eval_dir = Path(args.eval_dir)
    eval_manifest = json.loads((eval_dir / "LICENSE_MANIFEST.json").read_text(encoding="utf-8"))
    images = eval_manifest["images"]

    rows: list[dict[str, Any]] = []
    latencies: list[float] = []
    t_all = time.perf_counter()

    for idx, img in enumerate(images, 1):
        img_path = eval_dir / img["filename"]
        with Image.open(img_path) as im:
            rgb = im.convert("RGB").copy()

        t0 = time.perf_counter()
        x = preprocess_pil(rgb, input_size, mean, std)
        out = sess.run([output_name], {input_name: x})[0][0].astype(np.float32)
        z = l2_norm(out)
        scored = score_embedding(
            z,
            manifest,
            *protos,
            alpha_text=args.alpha_text,
            tip_beta=args.tip_beta,
            nf_margin_thresh=args.nonfood_margin,
        )
        is_multi = False
        multi_slugs: list[str] = []
        if not args.no_multi and scored["isFood"]:
            is_multi, multi_slugs = detect_multi_dish(
                sess,
                rgb,
                scored,
                z,
                manifest,
                mean,
                std,
                protos,
                args.alpha_text,
                args.tip_beta,
                args.nonfood_margin,
            )
        lat_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        latencies.append(lat_ms)

        is_food_pred = bool(scored["isFood"])
        pred_slugs = [c["slug"] for c in scored["topCandidates"]] if is_food_pred else []
        if is_multi and multi_slugs:
            for s in multi_slugs:
                if s not in pred_slugs:
                    pred_slugs.append(s)
        top1 = pred_slugs[0] if pred_slugs else ""
        group = img["group"]
        gt = img.get("groundTruthSlug") or ""
        expected = img.get("expectedSlugs") or []

        hit1 = hit3 = hit5 = False
        multi_slug_hits = 0
        if group in ("vn_dish", "intl_dish", "blur_case", "dark_case"):
            hit1 = top1 == gt
            hit3 = gt in pred_slugs[:3]
            hit5 = gt in pred_slugs[:5]
        elif group == "multi_dish":
            multi_slug_hits = sum(1 for s in expected if s in pred_slugs[:5])

        rows.append({
            "filename": img["filename"],
            "group": group,
            "groundTruth": gt,
            "expectedSlugs": expected,
            "isFoodPred": is_food_pred,
            "top1": top1 or "non-food",
            "predictedSlugs": pred_slugs[:5],
            "confidence": scored["confidenceScore"],
            "nonFoodMargin": scored["nonFoodMargin"],
            "bestFoodTextSim": scored["bestFoodTextSim"],
            "bestNonFoodTextSim": scored["bestNonFoodTextSim"],
            "bestRefSim": scored["bestRefSim"],
            "bestNfRefSim": scored["bestNfRefSim"],
            "isMultiDish": is_multi,
            "multiSlugHits": multi_slug_hits,
            "hit1": hit1,
            "hit3": hit3,
            "hit5": hit5,
            "latencyMs": lat_ms,
        })

    wall_s = round(time.perf_counter() - t_all, 1)
    food_rows = [r for r in rows if r["group"] in ("vn_dish", "intl_dish")]
    vn_rows = [r for r in rows if r["group"] == "vn_dish"]
    intl_rows = [r for r in rows if r["group"] == "intl_dish"]
    nf_rows = [r for r in rows if r["group"] == "non_food"]
    blur_rows = [r for r in rows if r["group"] == "blur_case"]
    dark_rows = [r for r in rows if r["group"] == "dark_case"]
    multi_rows = [r for r in rows if r["group"] == "multi_dish"]

    food_n = len(food_rows)
    t1 = sum(r["hit1"] for r in food_rows)
    t3 = sum(r["hit3"] for r in food_rows)
    t5 = sum(r["hit5"] for r in food_rows)
    unique_gt = len({r["groundTruth"] for r in food_rows})
    unique_ok_1 = len({r["groundTruth"] for r in food_rows if r["hit1"]})
    unique_ok_3 = len({r["groundTruth"] for r in food_rows if r["hit3"]})
    nf_ok = sum(1 for r in nf_rows if not r["isFoodPred"])
    food_false_nf = sum(1 for r in food_rows if not r["isFoodPred"])
    multi_det = sum(1 for r in multi_rows if r["isMultiDish"])
    multi_slug_hit = sum(r["multiSlugHits"] for r in multi_rows)
    multi_slug_tot = sum(len(r["expectedSlugs"]) for r in multi_rows)

    uncertain = [
        {"filename": r["filename"], "group": r["group"], "gt": r["groundTruth"], "top1": r["top1"], "conf": r["confidence"], "hit1": r["hit1"]}
        for r in rows
        if r["group"] != "non_food" and r["confidence"] < args.uncertain_thresh
    ]
    confusions = Counter(f"{r['groundTruth']} -> {r['top1']}" for r in food_rows if not r["hit1"]).most_common(10)

    onnx_mb = round(Path(args.onnx).stat().st_size / (1024 * 1024), 2)
    proto_mb = round((Path(args.proto_bin).stat().st_size + Path(args.proto_json).stat().st_size) / (1024 * 1024), 2)
    ort_wasm_mb_est = 12.5

    summary = {
        "onnxFile": Path(args.onnx).name,
        "modelName": manifest["modelName"],
        "inputSize": input_size,
        "dim": manifest["dim"],
        "alphaText": manifest["alphaText"] if args.alpha_text is None else args.alpha_text,
        "nonFoodMargin": manifest["nonFoodMargin"] if args.nonfood_margin is None else args.nonfood_margin,
        "totalImages": len(rows),
        "wallSeconds": wall_s,
        "top1": f"{pct(t1, food_n)}% ({t1}/{food_n})",
        "top3": f"{pct(t3, food_n)}% ({t3}/{food_n})",
        "top5": f"{pct(t5, food_n)}% ({t5}/{food_n})",
        "top1Pct": pct(t1, food_n),
        "top3Pct": pct(t3, food_n),
        "top5Pct": pct(t5, food_n),
        "vnT1": f"{pct(sum(r['hit1'] for r in vn_rows), len(vn_rows))}% ({sum(r['hit1'] for r in vn_rows)}/{len(vn_rows)})",
        "vnT3": f"{pct(sum(r['hit3'] for r in vn_rows), len(vn_rows))}% ({sum(r['hit3'] for r in vn_rows)}/{len(vn_rows)})",
        "intlT1": f"{pct(sum(r['hit1'] for r in intl_rows), len(intl_rows))}% ({sum(r['hit1'] for r in intl_rows)}/{len(intl_rows)})",
        "intlT3": f"{pct(sum(r['hit3'] for r in intl_rows), len(intl_rows))}% ({sum(r['hit3'] for r in intl_rows)}/{len(intl_rows)})",
        "uniqueDishesCorrect": f"{unique_ok_1}/{unique_gt}",
        "uniqueDishesTop3": f"{unique_ok_3}/{unique_gt}",
        "nonFood": f"{pct(nf_ok, len(nf_rows))}% ({nf_ok}/{len(nf_rows)})",
        "foodFalseNonFood": food_false_nf,
        "multi": f"{multi_det}/{len(multi_rows)} (slugs {multi_slug_hit}/{multi_slug_tot})",
        "blur": f"T1 {sum(r['hit1'] for r in blur_rows)}/{len(blur_rows)} T3 {sum(r['hit3'] for r in blur_rows)}/{len(blur_rows)}",
        "dark": f"T1 {sum(r['hit1'] for r in dark_rows)}/{len(dark_rows)} T3 {sum(r['hit3'] for r in dark_rows)}/{len(dark_rows)}",
        "p50LatencyMs": percentile(latencies, 50),
        "meanLatencyMs": round(sum(latencies) / len(latencies), 1),
        "p95LatencyMs": percentile(latencies, 95),
        "sizeBreakdownMB": {
            "onnxMB": onnx_mb,
            "prototypesMB": proto_mb,
            "ortWasmEstMB": ort_wasm_mb_est,
            "totalEstMB": round(onnx_mb + proto_mb + ort_wasm_mb_est, 2),
        },
        "uncertainThresh": args.uncertain_thresh,
        "uncertainCount": len(uncertain),
        "uncertainImages": uncertain,
        "topConfusions": confusions,
    }

    print(f"\n=== ONNX CPU EVAL: {summary['onnxFile']} ({summary['modelName']}) ===")
    print(f"  Top-1: {summary['top1']} | Top-3: {summary['top3']} | Top-5: {summary['top5']}")
    print(f"  VN: T1 {summary['vnT1']} / T3 {summary['vnT3']} | Intl: T1 {summary['intlT1']} / T3 {summary['intlT3']}")
    print(f"  Unique: {summary['uniqueDishesCorrect']} (T3 {summary['uniqueDishesTop3']})")
    print(f"  Non-Food: {summary['nonFood']} | False NF on food: {food_false_nf}")
    print(f"  Multi: {summary['multi']} | Blur: {summary['blur']} | Dark: {summary['dark']}")
    print(f"  Latency CPU: P50 {summary['p50LatencyMs']} ms | Mean {summary['meanLatencyMs']} ms | P95 {summary['p95LatencyMs']} ms (wall {wall_s}s)")
    print(f"  First-load est: {onnx_mb} + {proto_mb} + {ort_wasm_mb_est} = {summary['sizeBreakdownMB']['totalEstMB']} MB")
    print(f"  Uncertain (<{args.uncertain_thresh}): {len(uncertain)} images")
    if confusions:
        print("  Top confusions:", confusions[:6])

    if args.out_json:
        Path(args.out_json).write_text(json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"  Saved: {args.out_json}")


if __name__ == "__main__":
    main()

"""
FoodLens AI Local — Evaluation Harness against untouched 166-image LICENSE_MANIFEST.json.

Evaluates strictly read-only on /home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/.
Never modifies eval/, never calibrates or trains on eval images.
Matches eval/run-eval.mjs scoring semantics:
- top1/top3/top5 on vn_dish + intl_dish (132 images)
- uniqueDishesCorrect / 61
- nonFoodRejection / 12
- multiDishDetection / 6 (+ slug hits / 12)
- blur_case / 8 & dark_case / 8
- latency P50 / Mean / P95 / % < 5s
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import os
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any, Callable

import requests
from PIL import Image

SHARED_ROOT = Path(os.environ.get("FOODLENS_SHARED_ROOT", "/home/vincent/Bản tải về/foodlens-ai-pwa-v2"))
DEFAULT_EVAL_DIR = SHARED_ROOT / "eval" / "dataset"
DEFAULT_OUT_DIR = SHARED_ROOT / "models"


def pct(num: int, den: int) -> float:
    return round((num / den) * 100.0, 1) if den else 0.0


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, max(0, math.ceil((p / 100.0) * len(s)) - 1))
    return round(s[idx], 1)


def extract_predicted_slugs(result: dict[str, Any]) -> list[str]:
    slugs: list[str] = []

    def push(val: Any) -> None:
        s = str(val or "").strip().lower()
        if s and s not in slugs:
            slugs.append(s)

    push(result.get("matchedSlug"))
    for cand in result.get("topCandidates") or []:
        push(cand.get("slug"))
    for item in result.get("items") or []:
        push(item.get("matchedSlug"))
    return slugs


def stratified_subset(images: list[dict[str, Any]], max_n: int) -> list[dict[str, Any]]:
    if max_n <= 0 or max_n >= len(images):
        return images
    by_group: dict[str, list[dict[str, Any]]] = {}
    for im in images:
        by_group.setdefault(im["group"], []).append(im)
    total = len(images)
    out: list[dict[str, Any]] = []
    for g, items in sorted(by_group.items()):
        quota = max(1, round(len(items) * max_n / total))
        step = max(1, len(items) / quota)
        picked = [items[min(len(items) - 1, int(i * step))] for i in range(min(quota, len(items)))]
        out.extend(picked)
    return out[:max_n]


def run_eval(
    predict_fn: Callable[[Image.Image, Path], dict[str, Any]],
    name: str,
    eval_dir: Path = DEFAULT_EVAL_DIR,
    limit: int = 0,
    out_dir: Path = DEFAULT_OUT_DIR,
    save_json: bool = True,
) -> dict[str, Any]:
    manifest_path = eval_dir / "LICENSE_MANIFEST.json"
    with manifest_path.open("r", encoding="utf-8") as f:
        manifest = json.load(f)

    images = manifest["images"]
    if limit > 0:
        images = stratified_subset(images, limit)

    rows: list[dict[str, Any]] = []
    latencies: list[float] = []
    t_start = time.perf_counter()

    for idx, img in enumerate(images, 1):
        img_path = eval_dir / img["filename"]
        with Image.open(img_path) as im:
            rgb = im.convert("RGB").copy()

        t0 = time.perf_counter()
        try:
            res = predict_fn(rgb, img_path)
        except Exception as exc:
            res = {
                "isFood": False,
                "nonFoodReason": f"ERROR: {exc}",
                "matchedSlug": "",
                "topCandidates": [],
                "isMultiDish": False,
                "items": [],
                "latencyMs": round((time.perf_counter() - t0) * 1000.0, 1),
                "_error": str(exc),
            }
        wall_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        lat_ms = float(res.get("latencyMs") or wall_ms)
        latencies.append(lat_ms)

        is_food_pred = bool(res.get("isFood"))
        pred_slugs = extract_predicted_slugs(res) if is_food_pred else []
        top1 = pred_slugs[0] if pred_slugs else ""
        group = img["group"]
        gt = img.get("groundTruthSlug") or ""

        hit1 = hit3 = hit5 = False
        multi_detected = False
        multi_slug_hits = 0
        outcome = "OK"

        if res.get("_error"):
            outcome = "ERROR"
        elif group == "non_food":
            outcome = "REJECTED" if not is_food_pred else f"FALSE_POS({top1})"
        elif group in ("vn_dish", "intl_dish"):
            hit1 = top1 == gt
            hit3 = gt in pred_slugs[:3]
            hit5 = gt in pred_slugs[:5]
            outcome = "TOP1" if hit1 else ("TOP3" if hit3 else ("TOP5" if hit5 else f"MISS({top1 or 'non-food'})"))
        elif group == "multi_dish":
            multi_detected = bool(res.get("isMultiDish"))
            expected = img.get("expectedSlugs") or []
            multi_slug_hits = sum(1 for s in expected if s in pred_slugs)
            outcome = f"MULTI({'Y' if multi_detected else 'N'},{multi_slug_hits}/{len(expected)})"
        elif group == "blur_case":
            hit1 = top1 == gt
            hit3 = gt in pred_slugs[:3]
            outcome = "BLUR_TOP1" if hit1 else ("BLUR_TOP3" if hit3 else f"BLUR({top1 or 'non-food'})")
        elif group == "dark_case":
            hit1 = top1 == gt
            hit3 = gt in pred_slugs[:3]
            outcome = "DARK_TOP1" if hit1 else ("DARK_TOP3" if hit3 else f"DARK({top1 or 'non-food'})")

        rows.append(
            {
                "filename": img["filename"],
                "group": group,
                "groundTruth": gt or ("non-food" if group == "non_food" else ""),
                "expectedSlugs": img.get("expectedSlugs"),
                "isFoodPred": is_food_pred,
                "top1": top1 or "non-food",
                "predictedSlugs": pred_slugs[:5],
                "confidence": res.get("confidenceScore"),
                "isMultiDish": bool(res.get("isMultiDish")),
                "multiDetected": multi_detected,
                "multiSlugHits": multi_slug_hits,
                "hit1": hit1,
                "hit3": hit3,
                "hit5": hit5,
                "latencyMs": lat_ms,
                "outcome": outcome,
                "model": res.get("model", ""),
                "debug": res.get("_debug"),
            }
        )
        if idx % 20 == 0 or idx == len(images) or idx <= 5:
            print(f"  [{name}] {idx}/{len(images)} {img['filename']} -> {outcome} ({lat_ms:.0f} ms)")

    wall_s = round(time.perf_counter() - t_start, 1)
    food_rows = [r for r in rows if r["group"] in ("vn_dish", "intl_dish")]
    vn_rows = [r for r in rows if r["group"] == "vn_dish"]
    intl_rows = [r for r in rows if r["group"] == "intl_dish"]
    nf_rows = [r for r in rows if r["group"] == "non_food"]
    blur_rows = [r for r in rows if r["group"] == "blur_case"]
    dark_rows = [r for r in rows if r["group"] == "dark_case"]
    multi_rows = [r for r in rows if r["group"] == "multi_dish"]

    food_n = len(food_rows)
    top1_hits = sum(r["hit1"] for r in food_rows)
    top3_hits = sum(r["hit3"] for r in food_rows)
    top5_hits = sum(r["hit5"] for r in food_rows)
    unique_gt = len({r["groundTruth"] for r in food_rows if r["groundTruth"]})
    unique_ok_1 = len({r["groundTruth"] for r in food_rows if r["hit1"]})
    unique_ok_3 = len({r["groundTruth"] for r in food_rows if r["hit3"]})

    nf_ok = sum(1 for r in nf_rows if not r["isFoodPred"])
    food_false_nf = sum(1 for r in food_rows if not r["isFoodPred"])
    blur_1 = sum(r["hit1"] for r in blur_rows)
    blur_3 = sum(r["hit3"] for r in blur_rows)
    dark_1 = sum(r["hit1"] for r in dark_rows)
    dark_3 = sum(r["hit3"] for r in dark_rows)
    multi_det = sum(1 for r in multi_rows if r["multiDetected"])
    multi_slug_hit = sum(r["multiSlugHits"] for r in multi_rows)
    multi_slug_tot = sum(len(r["expectedSlugs"] or []) for r in multi_rows)

    under_5s = sum(1 for x in latencies if x < 5000.0)
    mean_lat = round(sum(latencies) / len(latencies), 1) if latencies else 0.0

    # Top confusion pairs
    confusions = Counter(
        f"{r['groundTruth']} -> {r['top1']}"
        for r in food_rows
        if not r["hit1"]
    ).most_common(12)

    summary = {
        "name": name,
        "totalImages": len(rows),
        "isFullEval": len(rows) == 166,
        "wallSeconds": wall_s,
        "foodTotal": food_n,
        "top1Hits": top1_hits,
        "top1Pct": pct(top1_hits, food_n),
        "top3Hits": top3_hits,
        "top3Pct": pct(top3_hits, food_n),
        "top5Hits": top5_hits,
        "top5Pct": pct(top5_hits, food_n),
        "vnTotal": len(vn_rows),
        "vnTop1Hits": sum(r["hit1"] for r in vn_rows),
        "vnTop1Pct": pct(sum(r["hit1"] for r in vn_rows), len(vn_rows)),
        "vnTop3Hits": sum(r["hit3"] for r in vn_rows),
        "vnTop3Pct": pct(sum(r["hit3"] for r in vn_rows), len(vn_rows)),
        "intlTotal": len(intl_rows),
        "intlTop1Hits": sum(r["hit1"] for r in intl_rows),
        "intlTop1Pct": pct(sum(r["hit1"] for r in intl_rows), len(intl_rows)),
        "intlTop3Hits": sum(r["hit3"] for r in intl_rows),
        "intlTop3Pct": pct(sum(r["hit3"] for r in intl_rows), len(intl_rows)),
        "uniqueDishesTotal": unique_gt,
        "uniqueDishesCorrect": unique_ok_1,
        "uniqueDishesTop3": unique_ok_3,
        "nonFoodTotal": len(nf_rows),
        "nonFoodRejected": nf_ok,
        "nonFoodPct": pct(nf_ok, len(nf_rows)),
        "foodFalseNonFood": food_false_nf,
        "multiTotal": len(multi_rows),
        "multiDetected": multi_det,
        "multiDetectedPct": pct(multi_det, len(multi_rows)),
        "multiSlugHits": multi_slug_hit,
        "multiSlugTotal": multi_slug_tot,
        "blurTotal": len(blur_rows),
        "blurTop1": blur_1,
        "blurTop3": blur_3,
        "darkTotal": len(dark_rows),
        "darkTop1": dark_1,
        "darkTop3": dark_3,
        "meanLatencyMs": mean_lat,
        "p50LatencyMs": percentile(latencies, 50),
        "p95LatencyMs": percentile(latencies, 95),
        "under5sCount": under_5s,
        "under5sPct": pct(under_5s, len(latencies)),
        "topConfusions": confusions,
    }

    print(f"\n=== [{name}] SUMMARY ({len(rows)} imgs, {wall_s}s) ===")
    print(f"  Top-1: {summary['top1Pct']}% ({top1_hits}/{food_n}) | Top-3: {summary['top3Pct']}% ({top3_hits}/{food_n}) | Top-5: {summary['top5Pct']}% ({top5_hits}/{food_n})")
    print(f"  VN: T1 {summary['vnTop1Pct']}% T3 {summary['vnTop3Pct']}% | Intl: T1 {summary['intlTop1Pct']}% T3 {summary['intlTop3Pct']}% | Unique: {unique_ok_1}/{unique_gt} (T3 {unique_ok_3}/{unique_gt})")
    print(f"  Non-Food: {summary['nonFoodPct']}% ({nf_ok}/{len(nf_rows)}) | False non-food on food: {food_false_nf}")
    print(f"  Multi: {multi_det}/{len(multi_rows)} (slugs {multi_slug_hit}/{multi_slug_tot}) | Blur: T1 {blur_1}/{len(blur_rows)} T3 {blur_3}/{len(blur_rows)} | Dark: T1 {dark_1}/{len(dark_rows)} T3 {dark_3}/{len(dark_rows)}")
    print(f"  Latency: P50 {summary['p50LatencyMs']} ms | Mean {mean_lat} ms | P95 {summary['p95LatencyMs']} ms | <5s: {summary['under5sPct']}% ({under_5s}/{len(latencies)})")
    if confusions:
        print("  Top confusions:", confusions[:8])

    if save_json:
        out_dir.mkdir(parents=True, exist_ok=True)
        out_path = out_dir / f"eval_{name}.json"
        with out_path.open("w", encoding="utf-8") as f:
            json.dump({"summary": summary, "rows": rows}, f, ensure_ascii=False, indent=2)
        print(f"  Saved: {out_path}")

    return {"summary": summary, "rows": rows}


def make_http_predictor(url: str) -> Callable[[Image.Image, Path], dict[str, Any]]:
    endpoint = url.rstrip("/") + "/recognize"

    def predict(_img: Image.Image, img_path: Path) -> dict[str, Any]:
        raw = img_path.read_bytes()
        b64 = base64.b64encode(raw).decode("ascii")
        resp = requests.post(
            endpoint,
            json={"imageBase64": b64, "mimeType": "image/jpeg", "userHint": ""},
            timeout=60,
        )
        resp.raise_for_status()
        return resp.json()

    return predict


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate local food recognition on 166-image LICENSE_MANIFEST.json")
    parser.add_argument("--mode", choices=["siglip", "ollama", "hybrid", "http"], default="siglip")
    parser.add_argument("--name", default="siglip_eval")
    parser.add_argument("--url", default="http://127.0.0.1:8889")
    parser.add_argument("--index-path", default=str(SHARED_ROOT / "data" / "local-ai-index.npz"))
    parser.add_argument("--model", default=os.environ.get("SIGLIP_MODEL_ID", "google/siglip2-so400m-patch14-384"))
    parser.add_argument("--ollama-model", default=os.environ.get("OLLAMA_VLM_MODEL", "qwen3-vl:2b"))
    parser.add_argument("--alpha-text", type=float, default=0.70)
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--no-multi", action="store_true")
    args = parser.parse_args()

    if args.mode == "http":
        run_eval(make_http_predictor(args.url), name=args.name, limit=args.limit)
    elif args.mode == "ollama":
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from ollama_vlm import OllamaVlmEngine

        vlm = OllamaVlmEngine(model=args.ollama_model)
        if not vlm.is_available():
            raise RuntimeError(f"Ollama model {args.ollama_model} is not available at {vlm.host}")
        # Warmup
        vlm.recognize_pil(Image.new("RGB", (256, 256), (128, 128, 128)))
        run_eval(lambda im, _p: vlm.recognize_pil(im), name=args.name, limit=args.limit)
    elif args.mode == "hybrid":
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from ollama_vlm import OllamaVlmEngine, should_escalate_to_vlm
        from siglip_faiss import SiglipFaissEngine

        engine = SiglipFaissEngine(model_id=args.model, index_path=args.index_path, alpha_text=args.alpha_text)
        engine.load_model()
        if not engine.load_index():
            engine.build_text_prototypes()
        vlm = OllamaVlmEngine(model=args.ollama_model)
        if not vlm.is_available():
            raise RuntimeError(f"Ollama model {args.ollama_model} is not available at {vlm.host}")
        dummy = Image.new("RGB", (384, 384), (128, 128, 128))
        engine.recognize_pil(dummy, check_multi_dish=False)
        vlm.recognize_pil(Image.new("RGB", (256, 256), (128, 128, 128)))

        escalated = {"count": 0}

        def hybrid_fn(im: Image.Image, _p: Path) -> dict[str, Any]:
            res = engine.recognize_pil(im, check_multi_dish=not args.no_multi)
            if should_escalate_to_vlm(res):
                escalated["count"] += 1
                vlm_res = vlm.recognize_pil(im, candidate_hints=res.get("topCandidates"))
                vlm_res["latencyMs"] = round(float(res.get("latencyMs", 0)) + float(vlm_res.get("latencyMs", 0)), 1)
                vlm_res["model"] = f"{engine.model_id}+{vlm.model}"
                return vlm_res
            return res

        out = run_eval(hybrid_fn, name=args.name, limit=args.limit)
        print(f"  [hybrid] Escalated {escalated['count']}/{out['summary']['totalImages']} images to Ollama VLM")
    else:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from siglip_faiss import SiglipFaissEngine

        engine = SiglipFaissEngine(model_id=args.model, index_path=args.index_path, alpha_text=args.alpha_text)
        engine.load_model()
        if not engine.load_index():
            print("[eval] No saved index found, building zero-shot text prototypes in memory...")
            engine.build_text_prototypes()
        # Warmup
        dummy = Image.new("RGB", (384, 384), (128, 128, 128))
        engine.recognize_pil(dummy, check_multi_dish=False)

        run_eval(
            lambda im, _p: engine.recognize_pil(im, check_multi_dish=not args.no_multi),
            name=args.name,
            limit=args.limit,
        )


if __name__ == "__main__":
    main()

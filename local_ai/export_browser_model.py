"""
FoodLens AI Web — Browser Quantized ONNX Prototype Exporter.

Encodes:
- 125 Vietnamese & international dish text prototypes (atomic lowercase SigLIP 2 prompts)
- Atomic non-food text prototypes + coarse food anchor prompts
- 823 zero-leakage food reference image vectors (data/local-refs/food/)
- 36 zero-leakage non-food reference image vectors (data/local-refs/non_food/)

Verifies strictly 0/166 overlap with eval/dataset/LICENSE_MANIFEST.json before saving.
Outputs compact little-endian float16 binary + JSON metadata manifest for browser inference.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageOps

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from siglip_faiss import (  # noqa: E402
    COARSE_FOOD_PROMPTS,
    DEFAULT_EVAL_DIR,
    DEFAULT_REFS_DIR,
    NON_FOOD_PROTOTYPES,
    SHARED_ROOT,
    build_dish_prompts,
    collect_reference_images,
    l2_normalize,
    load_catalog,
    load_eval_fingerprints,
    sha256_file,
)


def collect_nonfood_refs(
    refs_dir: Path,
    eval_dir: Path = DEFAULT_EVAL_DIR,
) -> tuple[list[tuple[Path, str]], dict[str, Any]]:
    """Collect zero-leakage non-food reference images from data/local-refs/MANIFEST.json."""
    eval_shas, eval_commons, eval_fnames = load_eval_fingerprints(eval_dir)
    mp = refs_dir / "MANIFEST.json"
    records: list[tuple[Path, str]] = []
    skipped_overlap = 0
    seen_shas: set[str] = set()
    if mp.exists():
        with mp.open("r", encoding="utf-8") as f:
            data = json.load(f)
        for it in data.get("items", []):
            if str(it.get("kind", "")).strip().lower() != "non_food":
                continue
            rel = str(it.get("localPath") or "").strip()
            p = refs_dir / rel
            if not rel or not p.exists():
                continue
            cf = str(it.get("commonsFile") or "").strip().lower()
            h = sha256_file(p)
            if h in eval_shas or (cf and cf in eval_commons) or p.name.lower() in eval_fnames:
                skipped_overlap += 1
                continue
            if h in seen_shas:
                continue
            seen_shas.add(h)
            label = str(it.get("slug") or "non-food").strip()
            records.append((p, label))
    return records, {"totalAccepted": len(records), "skippedEvalOverlap": skipped_overlap}


def pack_sections_f16(sections_data: list[tuple[str, np.ndarray]]) -> tuple[bytes, dict[str, dict[str, int]]]:
    """Pack float32 L2-normalized 2D arrays as contiguous little-endian float16."""
    buf = bytearray()
    meta: dict[str, dict[str, int]] = {}
    for name, arr in sections_data:
        arr_f32 = np.ascontiguousarray(l2_normalize(arr), dtype=np.float32) if len(arr) else np.zeros((0, 0), dtype=np.float32)
        arr_f16 = arr_f32.astype("<f2")
        byte_offset = len(buf)
        raw = arr_f16.tobytes()
        buf.extend(raw)
        count = int(arr_f16.shape[0]) if arr_f16.ndim == 2 else 0
        dim = int(arr_f16.shape[1]) if arr_f16.ndim == 2 else 0
        meta[name] = {
            "byteOffset": byte_offset,
            "count": count,
            "dim": dim,
        }
    return bytes(buf), meta


def encode_texts(model: Any, processor: Any, torch: Any, device: str, texts: list[str], batch_size: int = 64) -> np.ndarray:
    chunks: list[np.ndarray] = []
    with torch.inference_mode():
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            inputs = processor(
                text=batch,
                padding="max_length",
                truncation=True,
                max_length=64,
                return_tensors="pt",
            )
            inputs = {k: v.to(device) for k, v in inputs.items()}
            feats = model.get_text_features(**inputs)
            if not isinstance(feats, torch.Tensor):
                feats = feats.pooler_output if hasattr(feats, "pooler_output") else feats[0]
            feats = feats.float()
            feats = feats / feats.norm(dim=-1, keepdim=True).clamp(min=1e-12)
            chunks.append(feats.cpu().numpy())
    return np.vstack(chunks).astype(np.float32)


def encode_images(
    model: Any,
    processor: Any,
    torch: Any,
    device: str,
    dtype: Any,
    images: list[Image.Image],
    batch_size: int = 32,
) -> np.ndarray:
    chunks: list[np.ndarray] = []
    with torch.inference_mode():
        for i in range(0, len(images), batch_size):
            batch = [ImageOps.exif_transpose(im).convert("RGB") for im in images[i : i + batch_size]]
            inputs = processor(images=batch, return_tensors="pt")
            pixel_values = inputs["pixel_values"].to(device, dtype=dtype)
            feats = model.get_image_features(pixel_values=pixel_values)
            if not isinstance(feats, torch.Tensor):
                feats = feats.pooler_output if hasattr(feats, "pooler_output") else feats[0]
            feats = feats.float()
            feats = feats / feats.norm(dim=-1, keepdim=True).clamp(min=1e-12)
            chunks.append(feats.cpu().numpy())
    return np.vstack(chunks).astype(np.float32)


def main() -> None:
    parser = argparse.ArgumentParser(description="Export browser quantized ONNX prototype bundle")
    parser.add_argument("--model-id", default="google/siglip2-base-patch16-384")
    parser.add_argument(
        "--model-url",
        default="https://huggingface.co/onnx-community/siglip2-base-patch16-384-ONNX/resolve/main/onnx/vision_model_q4f16.onnx",
    )
    parser.add_argument("--model-size-bytes", type=int, default=55214529)
    parser.add_argument("--input-size", type=int, default=384)
    parser.add_argument("--input-name", default="pixel_values")
    parser.add_argument("--output-name", default="pooler_output")
    parser.add_argument("--alpha-text", type=float, default=0.70)
    parser.add_argument("--tip-beta", type=float, default=0.85)
    parser.add_argument("--nonfood-margin", type=float, default=0.005)
    parser.add_argument("--out-dir", default=str(REPO_ROOT / "public" / "models"))
    parser.add_argument("--refs-dir", default=str(DEFAULT_REFS_DIR))
    parser.add_argument("--eval-dir", default=str(DEFAULT_EVAL_DIR))
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--version", default="1.0.0")
    args = parser.parse_args()

    import torch
    from transformers import AutoModel, AutoProcessor

    t0 = time.perf_counter()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch_dtype = torch.float16 if device == "cuda" else torch.float32

    catalog = load_catalog(REPO_ROOT / "data" / "vn-dishes.json")
    slug_to_idx = {d["slug"]: i for i, d in enumerate(catalog)}
    valid_slugs = set(slug_to_idx.keys())
    print(f"[export] Catalog: {len(catalog)} dishes | Model: {args.model_id} | Device: {device} ({torch_dtype})")

    processor = AutoProcessor.from_pretrained(args.model_id)
    model = AutoModel.from_pretrained(args.model_id, dtype=torch_dtype, low_cpu_mem_usage=True).to(device)
    model.eval()

    logit_scale = 100.0
    logit_bias = -10.0
    if hasattr(model, "logit_scale"):
        ls = float(model.logit_scale.detach().float().cpu().item())
        logit_scale = round(float(np.exp(np.clip(ls, -5, 6))), 4)
    if hasattr(model, "logit_bias"):
        logit_bias = round(float(model.logit_bias.detach().float().cpu().item()), 4)

    img_proc = getattr(processor, "image_processor", processor)
    mean = [float(x) for x in getattr(img_proc, "image_mean", [0.5, 0.5, 0.5])]
    std = [float(x) for x in getattr(img_proc, "image_std", [0.5, 0.5, 0.5])]

    # 1. Text prototypes (125 dishes, averaged atomic lowercase SigLIP 2 prompts)
    all_prompts: list[str] = []
    slices: list[tuple[int, int]] = []
    for dish in catalog:
        ps = build_dish_prompts(dish)
        s = len(all_prompts)
        all_prompts.extend(ps)
        slices.append((s, len(all_prompts)))
    prompt_vecs = encode_texts(model, processor, torch, device, all_prompts, batch_size=64)
    dim = int(prompt_vecs.shape[1])
    text_protos = np.zeros((len(catalog), dim), dtype=np.float32)
    for idx, (s, e) in enumerate(slices):
        text_protos[idx] = prompt_vecs[s:e].mean(axis=0)
    text_protos = l2_normalize(text_protos)

    # 2. Atomic non-food prompts
    nf_prompts: list[str] = []
    nf_labels: list[str] = []
    nf_keys: list[str] = []
    for key, reason_vi, ps in NON_FOOD_PROTOTYPES:
        for p in ps:
            nf_prompts.append(p.strip().lower())
            nf_labels.append(reason_vi)
            nf_keys.append(key)
    nf_protos = l2_normalize(encode_texts(model, processor, torch, device, nf_prompts, batch_size=64))
    coarse_food_protos = l2_normalize(
        encode_texts(model, processor, torch, device, [p.lower() for p in COARSE_FOOD_PROMPTS], batch_size=32)
    )

    # 3. Zero-leakage food reference images
    refs_dir = Path(args.refs_dir)
    eval_dir = Path(args.eval_dir)
    food_records, food_stats = collect_reference_images(refs_dir, valid_slugs, eval_dir=eval_dir)
    print(f"[export] Food refs zero-leakage: {json.dumps(food_stats, ensure_ascii=False)}")
    assert food_stats["skippedEvalOverlap"] == 0, f"Unexpected eval overlap in food refs: {food_stats}"

    food_imgs: list[Image.Image] = []
    ref_dish_indices: list[int] = []
    for path, slug, _src in food_records:
        try:
            with Image.open(path) as im:
                food_imgs.append(ImageOps.exif_transpose(im).convert("RGB").copy())
            ref_dish_indices.append(slug_to_idx[slug])
        except Exception as exc:
            print(f"[export] Skip corrupt food ref {path}: {exc}")
    ref_vectors = encode_images(model, processor, torch, device, torch_dtype, food_imgs, batch_size=args.batch_size)
    print(f"[export] Encoded {ref_vectors.shape[0]} food ref vectors ({dim}-dim)")

    # 4. Zero-leakage non-food reference images
    nf_records, nf_stats = collect_nonfood_refs(refs_dir, eval_dir=eval_dir)
    print(f"[export] Non-food refs zero-leakage: {json.dumps(nf_stats, ensure_ascii=False)}")
    assert nf_stats["skippedEvalOverlap"] == 0, f"Unexpected eval overlap in non-food refs: {nf_stats}"

    nf_imgs: list[Image.Image] = []
    nf_ref_labels: list[str] = []
    for path, label in nf_records:
        try:
            with Image.open(path) as im:
                nf_imgs.append(ImageOps.exif_transpose(im).convert("RGB").copy())
            nf_ref_labels.append(label)
        except Exception as exc:
            print(f"[export] Skip corrupt non-food ref {path}: {exc}")
    nf_ref_vectors = encode_images(model, processor, torch, device, torch_dtype, nf_imgs, batch_size=args.batch_size)
    print(f"[export] Encoded {nf_ref_vectors.shape[0]} non-food ref vectors ({dim}-dim)")

    # 5. Pack float16 binary
    bin_bytes, sections = pack_sections_f16([
        ("textPrototypes", text_protos),
        ("nonFoodPrototypes", nf_protos),
        ("refVectors", ref_vectors),
        ("nonFoodRefVectors", nf_ref_vectors),
        ("coarseFoodPrototypes", coarse_food_protos),
    ])

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    bin_path = out_dir / "foodlens-prototypes.bin"
    json_path = out_dir / "foodlens-prototypes.json"
    bin_path.write_bytes(bin_bytes)

    dishes_meta = [
        {
            "slug": d["slug"],
            "nameVi": d["nameVi"],
            "nameEn": d["nameEn"],
            "region": d.get("region", ""),
            "category": d.get("category", ""),
        }
        for d in catalog
    ]

    manifest = {
        "version": args.version,
        "modelName": args.model_id,
        "modelUrl": args.model_url,
        "modelSizeBytes": args.model_size_bytes,
        "inputSize": args.input_size,
        "dim": dim,
        "mean": mean,
        "std": std,
        "dtype": "float16",
        "endianness": "little",
        "inputName": args.input_name,
        "outputName": args.output_name,
        "alphaText": args.alpha_text,
        "tipBeta": args.tip_beta,
        "nonFoodMargin": args.nonfood_margin,
        "nonFoodRefSimThreshold": 0.72,
        "logitScale": logit_scale,
        "logitBias": logit_bias,
        "binFile": "foodlens-prototypes.bin",
        "binSizeBytes": len(bin_bytes),
        "dishes": dishes_meta,
        "nonFoodLabels": nf_labels,
        "nonFoodKeys": nf_keys,
        "nonFoodRefLabels": nf_ref_labels,
        "refDishIndices": ref_dish_indices,
        "sections": sections,
        "zeroLeakage": {
            "evalManifestImages": food_stats["evalShaCount"],
            "foodRefsAccepted": len(ref_dish_indices),
            "foodRefsUniqueSlugs": len(set(ref_dish_indices)),
            "foodRefsEvalOverlap": food_stats["skippedEvalOverlap"],
            "nonFoodRefsAccepted": len(nf_ref_labels),
            "nonFoodRefsEvalOverlap": nf_stats["skippedEvalOverlap"],
        },
        "scoringSpec": {
            "preprocess": "Resize RGB image to inputSize x inputSize (bilinear), scale pixel [0..255] to [0..1], normalize (x - mean[c]) / std[c], layout NCHW float32 [1,3,H,W].",
            "embed": "Run ONNX inputName -> read outputName [1, dim] float32 -> L2-normalize z.",
            "textSim": "simText[i] = dot(textPrototypes[i], z) for i in 0..N-1.",
            "tipAdapter": "Compute cos(refVectors[r], z) for all food refs; for each dish i with >=1 ref, tipScore[i] = mean of top-3 ref cosines (track bestRefSim overall and top-15 knnHits). For dishes with 0 refs, fill tipScore[i] with median of dishes that have refs.",
            "fusion": "txtZ = zscore(simText); tipZ = zscore(tipScore); rawFused[i] = hasRef[i] ? (alphaText * txtZ[i] + (1 - alphaText) * tipZ[i]) : txtZ[i]. probs = softmax(rawFused / tipBeta). Renormalize top-10 for display score (clamp [0.01, 0.99]).",
            "nonFood": "bestFood = max(max(simText), max(coarseFoodPrototypes @ z)). bestNfText = max(nonFoodPrototypes @ z). bestNfRef = max(nonFoodRefVectors @ z). margin = bestNfText - bestFood. isNonFood if (margin > nonFoodMargin) OR (bestNfRef > 0.72 and bestNfRef > bestRefSim + 0.04). Rescue as food if bestRefSim >= 0.78 and margin < 0.045.",
            "confidence": "conf = clamp(top1Prob, 0.15, 0.98); if top1KnnMax >= 0.78: conf = max(conf, min(0.95, top1KnnMax + 0.08)); if bestFood >= 0.16: conf = min(0.98, conf + 0.05).",
        },
        "builtAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }

    json_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    total_mb = (len(bin_bytes) + json_path.stat().st_size) / (1024 * 1024)
    print(
        f"[export] Done in {time.perf_counter()-t0:.1f}s -> "
        f"{bin_path.name} ({len(bin_bytes)/1024/1024:.2f} MB) + "
        f"{json_path.name} ({json_path.stat().st_size/1024:.1f} KB) = {total_mb:.2f} MB"
    )


if __name__ == "__main__":
    main()

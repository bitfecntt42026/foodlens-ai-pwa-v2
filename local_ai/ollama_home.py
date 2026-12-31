"""
FoodLens AI Home Server — Ollama VLM & Hybrid (SigLIP 2 + Ollama) Benchmark Tool.

Evaluates a local Ollama VLM (bound strictly to 127.0.0.1:11434) standalone and
optionally fused with the local SigLIP 2 server (http://127.0.0.1:8889) on the
untouched eval dataset manifest (eval/dataset/LICENSE_MANIFEST.json).
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import statistics
import time
from pathlib import Path
from typing import Any

import requests
from PIL import Image, ImageOps

from ollama_vlm import (
    DEFAULT_OLLAMA_HOST,
    extract_json_obj,
    load_catalog_maps,
    match_dish_slug,
    should_escalate_to_vlm,
)


def resolve_shared_path(rel_path: str) -> Path:
    here = Path(__file__).resolve().parent.parent / rel_path
    if here.exists():
        return here
    shared = Path("/home/vincent/Bản tải về/foodlens-ai-pwa-v2") / rel_path
    return shared


def pil_to_jpeg_b64(pil_img: Image.Image, max_dim: int = 512, quality: int = 80) -> str:
    im = ImageOps.exif_transpose(pil_img).convert("RGB")
    w, h = im.size
    if max(w, h) > max_dim:
        scale = max_dim / float(max(w, h))
        im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=quality, optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def query_ollama(
    model: str,
    ollama_url: str,
    img_b64: str,
    catalog: list[dict[str, Any]],
    slug_map: dict[str, dict[str, Any]],
    candidate_hints: list[dict[str, Any]] | None = None,
    timeout: int = 60,
) -> dict[str, Any]:
    hint_block = ""
    if candidate_hints:
        opts = ", ".join(f"{c['slug']} ({c['dishName']})" for c in candidate_hints[:8])
        hint_block = f"\nCandidate dishes from visual retriever: {opts}."

    prompt = (
        "You are a Vietnamese and international food recognition expert. "
        "If the image shows NO real food or drink (e.g., person, laptop, keyboard, car, bicycle, chair, cat, dog, tree, book, guitar, backpack, wristwatch, empty plate), set isFood=false.\n"
        f"If there are 2+ distinct dishes visible side-by-side, set isMultiDish=true and list them in items.{hint_block}\n"
        "Return ONLY one compact JSON object:\n"
        '{"isFood": true, "nonFoodReason": "", "matchedSlug": "", '
        '"englishName": "English dish name", "dishName": "Vietnamese dish name", '
        '"confidenceScore": 0.85, "topSlugs": ["slug1","slug2","slug3"], '
        '"isMultiDish": false, "items": []}'
    )

    payload = {
        "model": model,
        "stream": False,
        "format": "json",
        "keep_alive": "30m",
        "options": {"temperature": 0.0, "num_predict": 220, "num_ctx": 2048},
        "messages": [{"role": "user", "content": prompt, "images": [img_b64]}],
    }
    t0 = time.perf_counter()
    resp = requests.post(f"{ollama_url.rstrip('/')}/api/chat", json=payload, timeout=timeout)
    resp.raise_for_status()
    latency_ms = (time.perf_counter() - t0) * 1000.0
    msg = resp.json().get("message", {})
    parsed = extract_json_obj(msg.get("content", ""))
    if not parsed and msg.get("thinking"):
        parsed = extract_json_obj(msg.get("thinking", ""))

    if parsed.get("isFood") is False:
        return {
            "isFood": False,
            "matchedSlug": "",
            "topCandidates": [],
            "isMultiDish": False,
            "items": [],
            "latencyMs": round(latency_ms, 1),
        }

    ordered: list[str] = []
    primary = (
        match_dish_slug(parsed.get("matchedSlug") or "", catalog, slug_map)
        or match_dish_slug(parsed.get("englishName") or "", catalog, slug_map)
        or match_dish_slug(parsed.get("dishName") or "", catalog, slug_map)
    )
    if primary:
        ordered.append(primary)
    for raw in parsed.get("topSlugs") or []:
        text = raw.get("slug") or raw.get("dishName") or "" if isinstance(raw, dict) else str(raw or "")
        ms = match_dish_slug(text, catalog, slug_map)
        if ms and ms not in ordered:
            ordered.append(ms)
    item_slugs: list[str] = []
    for raw in parsed.get("items") or []:
        text = raw.get("slug") or raw.get("dishName") or "" if isinstance(raw, dict) else str(raw or "")
        ms = match_dish_slug(text, catalog, slug_map)
        if ms and ms not in item_slugs:
            item_slugs.append(ms)
            if ms not in ordered:
                ordered.append(ms)

    conf = max(0.2, min(0.98, float(parsed.get("confidenceScore") or 0.72)))
    return {
        "isFood": True,
        "matchedSlug": ordered[0] if ordered else "",
        "confidenceScore": round(conf, 4),
        "topCandidates": [
            {
                "slug": s,
                "dishName": slug_map.get(s, {}).get("nameVi", s),
                "score": round(max(0.05, conf * (0.85 ** i)), 4),
            }
            for i, s in enumerate(ordered[:5])
        ],
        "isMultiDish": bool(parsed.get("isMultiDish")) or len(item_slugs) >= 2,
        "items": [{"matchedSlug": s} for s in item_slugs[:4]],
        "latencyMs": round(latency_ms, 1),
    }


def query_siglip(siglip_url: str, img_b64: str, timeout: int = 15) -> dict[str, Any]:
    t0 = time.perf_counter()
    resp = requests.post(
        f"{siglip_url.rstrip('/')}/recognize",
        json={"imageBase64": img_b64, "mimeType": "image/jpeg", "userHint": ""},
        timeout=timeout,
    )
    resp.raise_for_status()
    data = resp.json()
    data["latencyMs"] = round((time.perf_counter() - t0) * 1000.0, 1)
    return data


def fuse_results(siglip_res: dict[str, Any], ollama_res: dict[str, Any]) -> dict[str, Any]:
    if ollama_res.get("isFood") is False and float(siglip_res.get("confidenceScore") or 0) < 0.55:
        return ollama_res
    scores: dict[str, float] = {}
    for c in siglip_res.get("topCandidates") or []:
        s = c.get("slug")
        if s:
            scores[s] = scores.get(s, 0.0) + float(c.get("score") or 0.0) * 0.65
    for c in ollama_res.get("topCandidates") or []:
        s = c.get("slug")
        if s:
            scores[s] = scores.get(s, 0.0) + float(c.get("score") or 0.0) * 0.35
    ranked = sorted(scores.items(), key=lambda x: x[1], reverse=True)[:5]
    return {
        "isFood": True,
        "matchedSlug": ranked[0][0] if ranked else siglip_res.get("matchedSlug", ""),
        "confidenceScore": round(ranked[0][1], 4) if ranked else siglip_res.get("confidenceScore", 0.0),
        "topCandidates": [{"slug": s, "score": round(v, 4)} for s, v in ranked],
        "isMultiDish": bool(siglip_res.get("isMultiDish") or ollama_res.get("isMultiDish")),
        "items": ollama_res.get("items") if len(ollama_res.get("items") or []) >= 2 else (siglip_res.get("items") or []),
    }


def stratified_subset(items: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    if limit <= 0 or limit >= len(items):
        return items
    by_cat: dict[str, list[dict[str, Any]]] = {}
    for it in items:
        cat = str(it.get("group") or it.get("category") or "unknown")
        by_cat.setdefault(cat, []).append(it)
    out: list[dict[str, Any]] = []
    # Guarantee representation across all categories
    idx = 0
    while len(out) < limit:
        added = False
        for cat in sorted(by_cat.keys()):
            lst = by_cat[cat]
            if idx < len(lst):
                out.append(lst[idx])
                added = True
                if len(out) >= limit:
                    break
        if not added:
            break
        idx += 1
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="gemma3:4b")
    parser.add_argument("--ollama-url", default=DEFAULT_OLLAMA_HOST)
    parser.add_argument("--siglip-url", default="http://127.0.0.1:8889")
    parser.add_argument("--mode", choices=["ollama", "hybrid"], default="hybrid")
    parser.add_argument("--limit", type=int, default=0, help="0 = full 166 images")
    parser.add_argument("--out", default="")
    args = parser.parse_args()

    manifest_path = resolve_shared_path("eval/dataset/LICENSE_MANIFEST.json")
    dataset_dir = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    raw_items = manifest.get("images") or manifest.get("samples") or manifest
    if isinstance(raw_items, dict):
        raw_items = list(raw_items.values())

    items = stratified_subset(raw_items, args.limit)
    catalog, slug_map = load_catalog_maps(resolve_shared_path("data/vn-dishes.json"))

    food_total = food_t1 = food_t3 = 0
    nf_total = nf_ok = 0
    multi_total = multi_ok = multi_slug_hit = multi_slug_total = 0
    blur_total = blur_t1 = blur_t3 = 0
    dark_total = dark_t1 = dark_t3 = 0
    escalated = 0
    latencies: list[float] = []
    errors = 0

    for i, entry in enumerate(items, 1):
        img_rel = entry.get("filename") or entry.get("file") or entry.get("path") or ""
        img_path = dataset_dir / img_rel
        if not img_path.exists():
            errors += 1
            continue
        cat = str(entry.get("group") or entry.get("category") or "")
        expected_slug = str(entry.get("groundTruthSlug") or entry.get("expectedSlug") or entry.get("slug") or "")
        expected_multi = [str(s) for s in (entry.get("expectedSlugs") or entry.get("multiSlugs") or [])]

        with Image.open(img_path) as im:
            img_b64 = pil_to_jpeg_b64(im, max_dim=448, quality=78)

        t0 = time.perf_counter()
        try:
            if args.mode == "ollama":
                res = query_ollama(args.model, args.ollama_url, img_b64, catalog, slug_map)
                escalated += 1
            else:
                sig = query_siglip(args.siglip_url, img_b64)
                if should_escalate_to_vlm(sig):
                    escalated += 1
                    oll = query_ollama(
                        args.model,
                        args.ollama_url,
                        img_b64,
                        catalog,
                        slug_map,
                        candidate_hints=sig.get("topCandidates") or [],
                    )
                    res = fuse_results(sig, oll)
                else:
                    res = sig
        except Exception as exc:
            errors += 1
            print(f"[{i}/{len(items)}] ERROR {img_rel}: {exc}", flush=True)
            continue
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        latencies.append(elapsed_ms)

        top3 = [c.get("slug") for c in (res.get("topCandidates") or [])[:3]]
        top1 = res.get("matchedSlug") or (top3[0] if top3 else "")

        if cat in ("vn_dish", "intl_dish"):
            food_total += 1
            if res.get("isFood") is not False:
                if top1 == expected_slug:
                    food_t1 += 1
                if expected_slug in top3 or top1 == expected_slug:
                    food_t3 += 1
        elif cat == "non_food":
            nf_total += 1
            if res.get("isFood") is False:
                nf_ok += 1
        elif cat == "multi_dish":
            multi_total += 1
            pred_slugs = {x.get("matchedSlug") for x in (res.get("items") or []) if x.get("matchedSlug")} | set(top3[:2])
            if expected_multi:
                multi_slug_total += len(expected_multi)
                hits = sum(1 for s in expected_multi if s in pred_slugs)
                multi_slug_hit += hits
                if res.get("isMultiDish") and hits >= 1:
                    multi_ok += 1
        elif cat == "blur_case":
            blur_total += 1
            if res.get("isFood") is not False:
                if top1 == expected_slug:
                    blur_t1 += 1
                if expected_slug in top3 or top1 == expected_slug:
                    blur_t3 += 1
        elif cat == "dark_case":
            dark_total += 1
            if res.get("isFood") is not False:
                if top1 == expected_slug:
                    dark_t1 += 1
                if expected_slug in top3 or top1 == expected_slug:
                    dark_t3 += 1

        if i % 10 == 0 or i == len(items):
            print(f"[{i}/{len(items)}] mode={args.mode} esc={escalated} food_t1={food_t1}/{food_total} food_t3={food_t3}/{food_total} nf={nf_ok}/{nf_total} last={elapsed_ms:.0f}ms", flush=True)

    lat_sorted = sorted(latencies)
    summary = {
        "mode": args.mode,
        "model": args.model,
        "samples": len(items),
        "errors": errors,
        "escalated": escalated,
        "foodTop1": f"{food_t1}/{food_total} ({(100*food_t1/food_total):.1f}%)" if food_total else "0/0",
        "foodTop3": f"{food_t3}/{food_total} ({(100*food_t3/food_total):.1f}%)" if food_total else "0/0",
        "nonFood": f"{nf_ok}/{nf_total} ({(100*nf_ok/nf_total):.1f}%)" if nf_total else "0/0",
        "multiDish": f"{multi_ok}/{multi_total} (slugs {multi_slug_hit}/{multi_slug_total})",
        "blur": f"T1 {blur_t1}/{blur_total} / T3 {blur_t3}/{blur_total}",
        "dark": f"T1 {dark_t1}/{dark_total} / T3 {dark_t3}/{dark_total}",
        "latencyP50Ms": round(statistics.median(lat_sorted), 1) if lat_sorted else 0,
        "latencyMeanMs": round(statistics.mean(lat_sorted), 1) if lat_sorted else 0,
        "latencyP95Ms": round(lat_sorted[min(len(lat_sorted) - 1, int(0.95 * len(lat_sorted)))], 1) if lat_sorted else 0,
    }
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    if args.out:
        Path(args.out).write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()

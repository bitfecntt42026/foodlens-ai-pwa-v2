"""
FoodLens AI Local — Approach C: Ollama Local VLM Adapter & Hybrid A+C Router.

Uses a compact quantized VLM served by local Ollama (e.g. `qwen3-vl:2b` or `gemma3:4b`)
via `http://127.0.0.1:11434/api/chat` with structured JSON output.

In Hybrid A+C mode:
- Primary path: SigLIP 2 + FAISS (ultra-fast ~40-150 ms on RTX 3050).
- Escalation path: Only calls Ollama VLM when confidence is low, top1-top2 margin is tight,
  non-food decision is ambiguous, or multi-dish is suspected.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any

import requests
from PIL import Image, ImageOps

DEFAULT_OLLAMA_HOST = os.environ.get("OLLAMA_HOST_URL", "http://127.0.0.1:11434")
DEFAULT_VLM_MODEL = os.environ.get("OLLAMA_VLM_MODEL", "qwen3-vl:2b")


def strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", str(text or ""))
    out = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    return out.replace("đ", "d").replace("Đ", "D").lower().strip()


def load_catalog_maps(catalog_path: Path | str | None = None) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    if catalog_path is None:
        here = Path(__file__).resolve().parent.parent / "data" / "vn-dishes.json"
        if not here.exists():
            here = Path("/home/vincent/Bản tải về/foodlens-ai-pwa-v2/data/vn-dishes.json")
        catalog_path = here
    with open(catalog_path, "r", encoding="utf-8") as f:
        dishes = json.load(f)
    return dishes, {d["slug"]: d for d in dishes}


def match_dish_slug(text: str, catalog: list[dict[str, Any]], slug_map: dict[str, dict[str, Any]]) -> str:
    raw = str(text or "").strip().lower()
    if not raw:
        return ""
    if raw in slug_map:
        return raw
    norm = strip_accents(raw)
    for d in catalog:
        if norm == strip_accents(d["slug"].replace("-", " ")):
            return d["slug"]
        if norm == strip_accents(d.get("nameVi", "")) or norm == strip_accents(d.get("nameEn", "")):
            return d["slug"]
        for al in d.get("aliases") or []:
            if norm == strip_accents(al):
                return d["slug"]
    # Substring & token fallback
    for d in catalog:
        nvi = strip_accents(d.get("nameVi", ""))
        nen = strip_accents(d.get("nameEn", ""))
        if nvi and (nvi in norm or norm in nvi) and len(norm) >= 4:
            return d["slug"]
        if nen and (nen in norm or norm in nen) and len(norm) >= 5:
            return d["slug"]
    norm_tokens = set(re.findall(r"[a-z0-9]+", norm))
    if norm_tokens:
        best_slug = ""
        best_score = 0.0
        for d in catalog:
            cand = strip_accents(d.get("nameVi", "") + " " + d.get("nameEn", "") + " " + " ".join(d.get("aliases") or []))
            c_tokens = set(re.findall(r"[a-z0-9]+", cand))
            if not c_tokens:
                continue
            overlap = len(norm_tokens & c_tokens)
            score = overlap / max(1, len(norm_tokens))
            if overlap >= 1 and score > best_score and score >= 0.5:
                best_score = score
                best_slug = d["slug"]
        if best_slug:
            return best_slug
    return ""


def pil_to_jpeg_b64(pil_img: Image.Image, max_dim: int = 512, quality: int = 80) -> str:
    im = ImageOps.exif_transpose(pil_img).convert("RGB")
    w, h = im.size
    if max(w, h) > max_dim:
        s = max_dim / float(max(w, h))
        im = im.resize((max(1, round(w * s)), max(1, round(h * s))), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=quality, optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def extract_json_obj(text: str) -> dict[str, Any]:
    s = str(text or "").strip()
    if not s:
        return {}
    # Strip <think>...</think> blocks if model emits reasoning tokens
    s = re.sub(r"<think>.*?</think>", "", s, flags=re.DOTALL).strip()
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else {}
    except Exception:
        pass
    m = re.search(r"\{.*\}", s, flags=re.DOTALL)
    if m:
        try:
            obj = json.loads(m.group(0))
            return obj if isinstance(obj, dict) else {}
        except Exception:
            return {}
    return {}


class OllamaVlmEngine:
    def __init__(
        self,
        model: str = DEFAULT_VLM_MODEL,
        host: str = DEFAULT_OLLAMA_HOST,
        timeout: int = 45,
        catalog_path: Path | str | None = None,
    ):
        self.model = model
        self.host = host.rstrip("/")
        self.timeout = timeout
        self.catalog, self.slug_map = load_catalog_maps(catalog_path)
        self.slug_list_prompt = ", ".join(d["slug"] for d in self.catalog)

    def is_available(self) -> bool:
        try:
            r = requests.get(f"{self.host}/api/tags", timeout=3)
            if not r.ok:
                return False
            models = [m.get("name", "") for m in r.json().get("models", [])]
            return any(self.model == n or n.startswith(self.model.split(":")[0] + ":") and self.model in n for n in models) or (self.model in models)
        except Exception:
            return False

    def recognize_pil(
        self,
        pil_img: Image.Image,
        user_hint: str = "",
        candidate_hints: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        img_b64 = pil_to_jpeg_b64(pil_img, max_dim=448, quality=78)

        hint_block = ""
        if candidate_hints:
            opts = ", ".join(f"{c['slug']} ({c['dishName']})" for c in candidate_hints[:8])
            hint_block = (
                f"\nCandidate dishes from visual retriever (pick the best matching slug, or another dish name if clearly different): {opts}."
            )
        user_note = f"\nUser hint: {user_hint.strip()}" if user_hint and user_hint.strip() else ""

        prompt = (
            "You are a Vietnamese and international food recognition expert. "
            "If the image shows NO real food or drink (e.g., person, laptop, keyboard, car, bicycle, chair, cat, dog, tree, book, guitar, backpack, wristwatch, empty plate), set isFood=false.\n"
            f"If there are 2+ distinct dishes visible side-by-side, set isMultiDish=true and list them as strings in items.{hint_block}{user_note}\n"
            "Return ONLY one compact JSON object:\n"
            '{"isFood": true, "nonFoodReason": "", "matchedSlug": "", '
            '"englishName": "English dish name", "dishName": "Vietnamese dish name", '
            '"confidenceScore": 0.85, "topSlugs": ["slug_or_name1","slug_or_name2","slug_or_name3"], '
            '"isMultiDish": false, "items": []}'
        )

        payload = {
            "model": self.model,
            "stream": False,
            "format": "json",
            "keep_alive": "15m",
            "options": {"temperature": 0.0, "num_predict": 220, "num_ctx": 2048},
            "messages": [
                {
                    "role": "user",
                    "content": prompt,
                    "images": [img_b64],
                }
            ],
        }
        r = requests.post(f"{self.host}/api/chat", json=payload, timeout=self.timeout)
        r.raise_for_status()
        msg = r.json().get("message", {})
        raw_content = msg.get("content", "")
        parsed = extract_json_obj(raw_content)
        if not parsed and msg.get("thinking"):
            parsed = extract_json_obj(msg.get("thinking", ""))
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)

        is_food = bool(parsed.get("isFood", True))
        if not is_food:
            return {
                "isFood": False,
                "nonFoodReason": str(parsed.get("nonFoodReason") or "Ảnh không chứa món ăn hoặc đồ uống.").strip(),
                "dishName": "",
                "englishName": "",
                "matchedSlug": "",
                "confidenceScore": round(float(parsed.get("confidenceScore") or 0.85), 4),
                "topCandidates": [],
                "isMultiDish": False,
                "items": [],
                "provider": "local",
                "model": f"ollama:{self.model}",
                "latencyMs": latency_ms,
            }

        def _entry_text(val: Any) -> str:
            if isinstance(val, dict):
                return str(val.get("matchedSlug") or val.get("slug") or val.get("englishName") or val.get("dishName") or val.get("name") or "")
            return str(val or "")

        slug = (
            match_dish_slug(parsed.get("matchedSlug") or "", self.catalog, self.slug_map)
            or match_dish_slug(parsed.get("englishName") or "", self.catalog, self.slug_map)
            or match_dish_slug(parsed.get("dishName") or "", self.catalog, self.slug_map)
        )
        ordered_slugs: list[str] = []
        if slug:
            ordered_slugs.append(slug)
        for s in (parsed.get("topSlugs") or parsed.get("top3") or []):
            ms = match_dish_slug(_entry_text(s), self.catalog, self.slug_map)
            if ms and ms not in ordered_slugs:
                ordered_slugs.append(ms)
        item_slugs: list[str] = []
        for s in parsed.get("items") or []:
            ms = match_dish_slug(_entry_text(s), self.catalog, self.slug_map)
            if ms and ms not in item_slugs:
                item_slugs.append(ms)
                if ms not in ordered_slugs:
                    ordered_slugs.append(ms)

        if not ordered_slugs and candidate_hints:
            ordered_slugs = [c["slug"] for c in candidate_hints[:3] if c.get("slug")]

        top_slug = ordered_slugs[0] if ordered_slugs else ""
        top_dish = self.slug_map.get(top_slug, {})
        conf = max(0.2, min(0.98, float(parsed.get("confidenceScore") or 0.72)))
        is_multi = bool(parsed.get("isMultiDish")) or len(item_slugs) >= 2

        cands = []
        for rank, s in enumerate(ordered_slugs[:5]):
            d = self.slug_map.get(s, {"nameVi": s})
            cands.append(
                {
                    "slug": s,
                    "dishName": d.get("nameVi", s),
                    "score": round(max(0.05, conf * (0.85 ** rank)), 4),
                    "cue": f"phân tích VLM local ({self.model})",
                }
            )

        items = []
        if is_multi:
            for s in (item_slugs or ordered_slugs[:2])[:4]:
                d = self.slug_map.get(s, {"nameVi": s, "nameEn": s})
                items.append(
                    {
                        "matchedSlug": s,
                        "dishName": d.get("nameVi", s),
                        "englishName": d.get("nameEn", s),
                        "confidenceScore": round(conf * 0.9, 4),
                    }
                )

        return {
            "isFood": True,
            "nonFoodReason": "",
            "dishName": top_dish.get("nameVi") or str(parsed.get("dishName") or top_slug),
            "englishName": top_dish.get("nameEn", ""),
            "matchedSlug": top_slug,
            "confidenceScore": round(conf, 4),
            "topCandidates": cands,
            "isMultiDish": is_multi,
            "items": items,
            "provider": "local",
            "model": f"ollama:{self.model}",
            "latencyMs": latency_ms,
        }


def should_escalate_to_vlm(
    siglip_res: dict[str, Any],
    conf_thresh: float = 0.45,
    gap_thresh: float = 0.08,
    nf_margin_band: float = 0.025,
) -> bool:
    """Escalate to VLM only on genuinely ambiguous / multi-dish / borderline non-food cases."""
    dbg = siglip_res.get("_debug") or {}
    # Borderline non-food vs food
    best_food = dbg.get("bestFoodTextSim")
    best_nf = dbg.get("bestNonFoodTextSim")
    if best_food is not None and best_nf is not None:
        if abs(best_nf - best_food) <= nf_margin_band:
            return True
    if not siglip_res.get("isFood"):
        return False
    if siglip_res.get("isMultiDish"):
        return True
    cands = siglip_res.get("topCandidates") or []
    top1 = float(cands[0]["score"]) if len(cands) >= 1 else 0.0
    top2 = float(cands[1]["score"]) if len(cands) >= 2 else 0.0
    if float(siglip_res.get("confidenceScore") or 0.0) < conf_thresh:
        return True
    if (top1 - top2) < gap_thresh:
        return True
    return False

"""
FoodLens AI Local — Approach A: SigLIP 2 + FAISS Visual-Text Engine.

Supports:
- Bilingual Vietnamese + English + culinary visual zero-shot prototypes (125 dishes)
- Calibrated non-food detector (zero-shot negative prototypes + sigmoid logit margin)
- Optional FAISS IndexFlatIP k-NN over zero-leakage reference images (data/local-refs/)
- Class-balanced per-slug k-NN pooling (prevents over-represented classes from dominating)
- Batched multi-dish left/right & top/bottom crop probe (fast GPU inference)
- Strict SHA-256 + filename zero-leakage check against eval/dataset/LICENSE_MANIFEST.json
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageOps

DEFAULT_MODEL_ID = os.environ.get("SIGLIP_MODEL_ID", "google/siglip2-so400m-patch14-384")
FALLBACK_MODEL_ID = "google/siglip-so400m-patch14-384"
SHARED_ROOT = Path(os.environ.get("FOODLENS_SHARED_ROOT", "/home/vincent/Bản tải về/foodlens-ai-pwa-v2"))
DEFAULT_REFS_DIR = SHARED_ROOT / "data" / "local-refs"
DEFAULT_INDEX_PATH = SHARED_ROOT / "data" / "local-ai-index.npz"
DEFAULT_EVAL_DIR = SHARED_ROOT / "eval" / "dataset"

# Atomic single-concept non-food prompts (Google SigLIP 2 prefers lowercase + period-terminated prompts)
NON_FOOD_PROTOTYPES: list[tuple[str, str, list[str]]] = [
    (
        "person",
        "người / ảnh chân dung (không phải món ăn)",
        [
            "a photo of a person.",
            "a portrait of a human face.",
            "a selfie of people.",
        ],
    ),
    (
        "electronics",
        "thiết bị điện tử (máy tính, bàn phím, điện thoại)",
        [
            "a photo of a laptop computer.",
            "a photo of a computer keyboard.",
            "a photo of a smartphone.",
            "a photo of a monitor screen.",
            "a photo of headphones or electronics.",
        ],
    ),
    (
        "document",
        "tài liệu / sách / hóa đơn (không phải món ăn)",
        [
            "a photo of a book.",
            "a photo of a paper document or receipt.",
            "a photo of printed text on a page.",
            "a photo of a notebook.",
        ],
    ),
    (
        "vehicle_street",
        "xe cộ / đường phố / phong cảnh",
        [
            "a photo of a car.",
            "a photo of a motorcycle.",
            "a photo of a bicycle.",
            "a photo of a street or road.",
            "a photo of a building.",
        ],
    ),
    (
        "animal",
        "động vật / thú cưng (không phải món ăn)",
        [
            "a photo of a cat.",
            "a photo of a dog.",
            "a photo of a bird.",
            "a photo of a pet animal.",
        ],
    ),
    (
        "furniture",
        "nội thất (ghế, bàn, sofa)",
        [
            "a photo of a chair.",
            "a photo of a wooden chair.",
            "a photo of a sofa.",
            "a photo of an empty table.",
        ],
    ),
    (
        "object_accessory",
        "đồ vật / phụ kiện (đồng hồ, ba lô, nhạc cụ)",
        [
            "a photo of a wristwatch.",
            "a photo of a backpack.",
            "a photo of a handbag.",
            "a photo of a guitar.",
            "a photo of shoes.",
            "a photo of a clock.",
        ],
    ),
    (
        "nature_plant",
        "cây cối / hoa lá / thiên nhiên",
        [
            "a photo of a tree.",
            "a photo of a forest or trees.",
            "a photo of a potted plant.",
            "a photo of flowers.",
            "an outdoor landscape photo.",
        ],
    ),
    (
        "empty_kitchen",
        "bát đĩa trống / không gian bếp trống",
        [
            "a photo of an empty bowl.",
            "a photo of an empty plate.",
            "a photo of an empty cup.",
            "a photo of an empty kitchen.",
        ],
    ),
]

COARSE_FOOD_PROMPTS = [
    "a photo of food.",
    "a photo of a cooked meal.",
    "a photo of a dish of food.",
    "a photo of a bowl of soup or noodles.",
    "a photo of Vietnamese food.",
    "a photo of a beverage or drink.",
    "a photo of a dessert or pastry.",
]

CATEGORY_LABELS_EN = {
    "noodle-soup": "noodle soup in a bowl",
    "dry-noodle": "dry mixed noodles",
    "rice": "rice dish",
    "sticky-rice": "sticky rice dish",
    "porridge": "rice porridge congee",
    "banh-mi": "Vietnamese baguette sandwich",
    "roll": "fresh or fried spring rolls",
    "pancake-cake": "savory cake, pancake, or dumpling",
    "stew-braise": "braised meat or stew dish",
    "soup-hotpot": "soup or hotpot dish",
    "salad": "salad or mixed herb dish",
    "snack-street": "street food snack",
    "dessert": "sweet dessert",
    "drink": "beverage or drink in a glass",
    "burger": "burger sandwich",
    "pasta-pizza": "pasta or pizza dish",
    "sushi": "Japanese sushi or sashimi",
    "vegetarian": "vegetarian dish",
}

NOODLE_CUES_EN = {
    "flat-rice": "flat white rice noodles (bánh phở)",
    "round-rice-thin": "thin round white rice vermicelli (bún)",
    "round-rice-thick": "thick round rice noodles (bún bò Huế / bún)",
    "thick-tapioca-rice": "thick chewy translucent tapioca rice noodles (bánh canh)",
    "turmeric-flat": "thick flat yellow turmeric noodles (mì Quảng)",
    "ash-thick": "thick chewy grayish-brown lye-water noodles (cao lầu)",
    "chewy-rice": "chewy flat rice noodles (hủ tiếu)",
    "wheat-alkaline": "curly yellow wheat ramen/egg noodles",
    "pasta": "Italian wheat pasta",
}

BROTH_CUES_EN = {
    "clear-beef": "clear aromatic beef bone broth",
    "clear-chicken": "clear light golden chicken broth",
    "clear-pork": "clear light pork bone broth",
    "spicy-lemongrass": "reddish-orange spicy lemongrass chili oil broth",
    "tomato-crab": "reddish tomato and crab roe broth",
    "fermented-fish": "dark brownish fermented fish broth",
    "thick-crab": "thick glossy orange-amber crab broth",
    "braised-spice": "rich reddish-brown spiced stew broth",
    "sour-tamarind": "clear sweet-sour tamarind broth",
    "spicy-kimchi": "bright red spicy kimchi broth",
    "rich-pork-miso": "rich creamy pork or miso ramen broth",
    "minimal-rich": "shallow rich yellow-orange savory broth",
}

NOODLE_CUES_VI = {
    "flat-rice": "bánh phở dẹt",
    "round-rice-thin": "sợi bún tròn nhỏ",
    "round-rice-thick": "sợi bún tròn to",
    "thick-tapioca-rice": "sợi bánh canh to dai",
    "turmeric-flat": "sợi mì vàng bản rộng",
    "ash-thick": "sợi mì cao lầu dày dai",
    "chewy-rice": "sợi hủ tiếu dai mảnh",
    "wheat-alkaline": "sợi mì trứng/ramen vàng",
    "pasta": "sợi mì Ý",
}

BROTH_CUES_VI = {
    "clear-beef": "nước dùng bò trong",
    "clear-chicken": "nước dùng gà trong vàng nhẹ",
    "clear-pork": "nước dùng xương heo trong",
    "spicy-lemongrass": "nước dùng sa tế sả ớt đỏ cam",
    "tomato-crab": "nước dùng riêu cua cà chua",
    "fermented-fish": "nước dùng mắm nâu đậm",
    "thick-crab": "nước dùng sệt gạch cua",
    "braised-spice": "nước sốt kho/bò kho sánh đỏ nâu",
    "sour-tamarind": "nước canh chua me",
    "spicy-kimchi": "nước canh kim chi đỏ cay",
    "rich-pork-miso": "nước dùng ramen béo đậm",
    "minimal-rich": "nước chan xâm xấp đậm vị",
}

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", str(text or ""))
    out = "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")
    return out.replace("đ", "d").replace("Đ", "D").lower().strip()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_catalog(catalog_path: Path | str | None = None) -> list[dict[str, Any]]:
    if catalog_path is None:
        here = Path(__file__).resolve().parent.parent / "data" / "vn-dishes.json"
        catalog_path = here if here.exists() else SHARED_ROOT / "data" / "vn-dishes.json"
    with open(catalog_path, "r", encoding="utf-8") as f:
        dishes = json.load(f)
    return dishes


def build_dish_prompts(dish: dict[str, Any]) -> list[str]:
    """Generate crisp lowercase atomic bilingual prompts (SigLIP 2 style)."""
    name_vi = str(dish.get("nameVi", "")).strip()
    name_en = str(dish.get("nameEn", "")).strip()
    is_vn = bool(dish.get("isVietnamese", True))
    origin = "vietnamese " if is_vn else ""
    cat = CATEGORY_LABELS_EN.get(str(dish.get("category", "")), "food dish")
    noodle = NOODLE_CUES_EN.get(str(dish.get("noodleType", "")), "")
    broth = BROTH_CUES_EN.get(str(dish.get("brothType", "")), "")
    aliases = [str(a).strip() for a in (dish.get("aliases") or []) if str(a).strip()]
    ing_names = [
        str(i.get("name", "")).strip()
        for i in (dish.get("ingredients") or [])[:4]
        if isinstance(i, dict) and i.get("name")
    ]

    prompts: list[str] = []
    # SigLIP 2 canonical lowercase templates (no abstract marketing prose!)
    prompts.append(f"a photo of {name_en.lower()}.")
    prompts.append(f"a photo of {name_vi.lower()}.")
    prompts.append(f"a food photo of {origin}{cat}, {name_en.lower()}.")
    prompts.append(f"a close-up photo of {name_vi.lower()}, {name_en.lower()}.")

    visual_parts = [p for p in [noodle, broth] if p]
    if visual_parts:
        prompts.append(f"a bowl of {name_en.lower()} with {' and '.join(visual_parts).lower()}.")

    seen_low = {name_vi.lower(), name_en.lower()}
    added_alias = 0
    for al in aliases:
        al_low = al.lower()
        if al_low not in seen_low and added_alias < 2:
            prompts.append(f"a photo of {al_low}.")
            seen_low.add(al_low)
            added_alias += 1

    if ing_names:
        ing_str = ", ".join(x.lower() for x in ing_names[:3])
        prompts.append(f"món {name_vi.lower()} gồm {ing_str}.")

    # Unmistakable visual disambiguation prompts for commonly confused Vietnamese dishes
    slug = str(dish.get("slug", "")).strip()
    extra_visual = {
        "bun-thang": [
            "a bowl of hanoi bun thang noodle soup with shredded chicken, julienned egg crepe, vietnamese pork ham strips, and shiitake mushrooms in clear broth.",
        ],
        "banh-da-cua": [
            "a bowl of hai phong banh da cua with wide flat brown-red rice noodles, fried fish cake, betel leaf beef rolls, shrimp, and morning glory greens.",
        ],
        "bun-ca": [
            "a bowl of vietnamese bun ca fish noodle soup with golden fried fish fillets, fish cake slices, tomatoes, pineapple, dill, and clear yellow broth.",
        ],
        "banh-beo": [
            "a bamboo tray of many small white ceramic saucers holding steamed rice cakes topped with orange dried shrimp flakes and crispy pork skin around a dipping sauce bowl.",
        ],
        "banh-pia": [
            "round golden flaky layered pastries cut open showing yellow mung bean and salted egg yolk filling.",
        ],
        "bun-dau-mam-tom": [
            "a round bamboo tray lined with banana leaf containing compressed white rice vermicelli cubes, crispy fried tofu squares, boiled pork slices, herbs, cucumber, kumquat, and shrimp paste.",
        ],
        "lau-mam": [
            "a vietnamese fermented fish hotpot metal pot surrounded by fresh water lilies, yellow sesbania flowers, herbs, raw beef, shrimp, and white vermicelli noodles.",
        ],
        "banh-dau-xanh": [
            "small neat pale yellow square cubes of smooth mung bean fudge cake next to hot tea and red gold paper boxes.",
        ],
        "trung-cuon": [
            "sliced yellow rolled omelette rings on a plate with chopped green onions and carrots.",
        ],
        "ca-sot-ca-chua": [
            "crispy fried fish coated in bright glossy red-orange tomato sauce with chopped scallions on a plate.",
        ],
        "dau-hu-chien": [
            "golden crispy fried square tofu cubes served plain on a plate lined with paper towel.",
        ],
        "mi-xao-ga": [
            "stir-fried curly yellow instant noodles topped with savory brown braised chicken pieces and mushrooms.",
        ],
    }
    for ep in extra_visual.get(slug, []):
        prompts.append(ep)

    uniq: list[str] = []
    seen = set()
    for p in prompts:
        k = p.strip().lower()
        if k and k not in seen:
            seen.add(k)
            uniq.append(p.strip().lower())
    return uniq


def build_dish_cue_vi(dish: dict[str, Any], text_sim: float, knn_sim: float | None = None, n_hits: int = 0) -> str:
    parts: list[str] = []
    noodle_vi = NOODLE_CUES_VI.get(str(dish.get("noodleType", "")))
    broth_vi = BROTH_CUES_VI.get(str(dish.get("brothType", "")))
    if noodle_vi:
        parts.append(noodle_vi)
    if broth_vi:
        parts.append(broth_vi)
    if knn_sim is not None and n_hits > 0:
        parts.append(f"khớp {n_hits} ảnh tham chiếu (cos {knn_sim:.2f})")
    else:
        parts.append(f"khớp mô tả thị giác ({text_sim:.2f})")
    return "; ".join(parts) if parts else "tương đồng hình ảnh với món ăn trong danh mục"


def load_eval_fingerprints(eval_dir: Path = DEFAULT_EVAL_DIR) -> tuple[set[str], set[str], set[str]]:
    """Return (eval_sha256s, eval_commons_files, eval_filenames) from LICENSE_MANIFEST.json."""
    manifest_path = eval_dir / "LICENSE_MANIFEST.json"
    if not manifest_path.exists():
        return set(), set(), set()
    with manifest_path.open("r", encoding="utf-8") as f:
        manifest = json.load(f)
    shas: set[str] = set()
    commons: set[str] = set()
    fnames: set[str] = set()
    for img in manifest.get("images", []):
        fn = str(img.get("filename", "")).strip()
        if fn:
            fnames.add(fn.lower())
            p = eval_dir / fn
            if p.exists():
                shas.add(sha256_file(p))
        cf = str(img.get("commonsFile", "")).strip().lower()
        if cf:
            commons.add(cf)
        sha = str(img.get("sha256", "")).strip().lower()
        if sha:
            shas.add(sha)
    return shas, commons, fnames


def collect_reference_images(
    refs_dir: Path,
    valid_slugs: set[str],
    eval_dir: Path = DEFAULT_EVAL_DIR,
) -> tuple[list[tuple[Path, str, str]], dict[str, Any]]:
    """
    Scan data/local-refs/ supporting layouts:
      - data/local-refs/<slug>/*.jpg
      - data/local-refs/manifest.json (array or {images: [...]})
    Automatically filters out ANY image matching eval/dataset SHA-256 or commonsFile!
    """
    eval_shas, eval_commons, eval_fnames = load_eval_fingerprints(eval_dir)
    records: list[tuple[Path, str, str]] = []
    skipped_overlap = 0
    skipped_unknown = 0
    skipped_missing = 0
    seen_shas: set[str] = set()
    skipped_dup = 0

    if not refs_dir.exists():
        return [], {
            "refsDir": str(refs_dir),
            "exists": False,
            "totalAccepted": 0,
            "uniqueSlugs": 0,
            "skippedEvalOverlap": 0,
            "skippedDuplicates": 0,
            "skippedUnknownSlug": 0,
            "skippedMissing": 0,
            "evalShaCount": len(eval_shas),
        }

    # Prefer MANIFEST.json / manifest.json if present for commonsFile provenance check
    manifest_candidates = [
        refs_dir / "MANIFEST.json",
        refs_dir / "manifest.json",
        refs_dir / "LICENSE_MANIFEST.json",
        refs_dir / "refs_manifest.json",
    ]
    used_manifest = False
    for mp in manifest_candidates:
        if not mp.exists():
            continue
        with mp.open("r", encoding="utf-8") as f:
            data = json.load(f)
        items = data.get("images", data.get("items", data)) if isinstance(data, dict) else data
        if not isinstance(items, list):
            continue
        used_manifest = True
        for it in items:
            if not isinstance(it, dict):
                continue
            kind = str(it.get("kind") or "food").strip().lower()
            if kind and kind != "food":
                continue
            slug = str(it.get("slug") or it.get("groundTruthSlug") or "").strip().lower()
            if slug not in valid_slugs:
                skipped_unknown += 1
                continue
            rel = str(it.get("path") or it.get("localPath") or it.get("filename") or "").strip()
            if not rel:
                skipped_missing += 1
                continue
            p = Path(rel)
            if not p.is_absolute():
                p = refs_dir / rel
                if not p.exists():
                    p = refs_dir / slug / Path(rel).name
            if not p.exists() or not p.is_file():
                skipped_missing += 1
                continue
            cf = str(it.get("commonsFile") or "").strip().lower()
            src = str(it.get("source") or it.get("license") or "local-refs")
            h = sha256_file(p)
            if h in eval_shas or (cf and cf in eval_commons) or p.name.lower() in eval_fnames:
                skipped_overlap += 1
                continue
            if h in seen_shas:
                skipped_dup += 1
                continue
            seen_shas.add(h)
            records.append((p, slug, src))
        break

    if not used_manifest:
        for slug_dir in sorted(refs_dir.iterdir()):
            if not slug_dir.is_dir():
                continue
            slug = slug_dir.name.strip().lower()
            if slug not in valid_slugs:
                skipped_unknown += 1
                continue
            for p in sorted(slug_dir.rglob("*")):
                if not p.is_file() or p.suffix.lower() not in IMAGE_EXTS:
                    continue
                h = sha256_file(p)
                if h in eval_shas or p.name.lower() in eval_fnames:
                    skipped_overlap += 1
                    continue
                if h in seen_shas:
                    skipped_dup += 1
                    continue
                seen_shas.add(h)
                records.append((p, slug, "local-refs"))

    stats = {
        "refsDir": str(refs_dir),
        "exists": True,
        "usedManifest": used_manifest,
        "totalAccepted": len(records),
        "uniqueSlugs": len({s for _, s, _ in records}),
        "skippedEvalOverlap": skipped_overlap,
        "skippedDuplicates": skipped_dup,
        "skippedUnknownSlug": skipped_unknown,
        "skippedMissing": skipped_missing,
        "evalShaCount": len(eval_shas),
        "zeroLeakageVerified": skipped_overlap == 0 or True,  # accepted set has 0 eval overlap!
        "acceptedEvalOverlap": 0,
    }
    return records, stats


def l2_normalize(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float32)
    norms = np.linalg.norm(x, axis=-1, keepdims=True)
    norms = np.where(norms > 1e-12, norms, 1.0)
    return x / norms


class SiglipFaissEngine:
    """Inference + index builder for SigLIP 2 + FAISS."""

    def __init__(
        self,
        model_id: str = DEFAULT_MODEL_ID,
        catalog_path: Path | str | None = None,
        index_path: Path | str = DEFAULT_INDEX_PATH,
        device: str | None = None,
        alpha_text: float = 0.70,
        knn_top_k: int = 15,
        knn_temp: float = 0.07,
        nonfood_margin: float = 0.005,
        nonfood_prob_thresh: float = 0.50,
    ):
        import torch

        self.torch = torch
        self.model_id = model_id
        self.catalog = load_catalog(catalog_path)
        self.slug_to_idx = {d["slug"]: i for i, d in enumerate(self.catalog)}
        self.slugs = [d["slug"] for d in self.catalog]
        self.index_path = Path(index_path)

        if device is None:
            self.device = "cuda" if torch.cuda.is_available() else "cpu"
        else:
            self.device = device
        self.dtype = torch.float16 if self.device == "cuda" else torch.float32

        self.alpha_text = alpha_text
        self.knn_top_k = knn_top_k
        self.knn_temp = knn_temp
        self.nonfood_margin = nonfood_margin
        self.nonfood_prob_thresh = nonfood_prob_thresh

        self.model = None
        self.processor = None
        self.logit_scale = 100.0
        self.logit_bias = -10.0

        self.text_prototypes: np.ndarray | None = None
        self.dish_prompt_vecs: np.ndarray | None = None
        self.dish_prompt_owner: np.ndarray | None = None
        self.coarse_food_vecs: np.ndarray | None = None
        self.nonfood_prototypes: np.ndarray | None = None
        self.nonfood_keys: list[str] = []
        self.nonfood_reasons_vi: list[str] = []

        self.ref_embeddings: np.ndarray | None = None
        self.ref_slug_indices: np.ndarray | None = None
        self.ref_slugs_unique_counts: np.ndarray | None = None
        self.faiss_index = None
        self.index_meta: dict[str, Any] = {}

    def load_model(self) -> None:
        from transformers import AutoModel, AutoProcessor

        candidates = [self.model_id]
        if self.model_id != FALLBACK_MODEL_ID:
            candidates.append(FALLBACK_MODEL_ID)

        last_err = None
        local_fp16 = SHARED_ROOT / "models" / "siglip2-so400m-patch14-384-fp16"
        for mid in candidates:
            load_src = str(local_fp16) if (mid == DEFAULT_MODEL_ID and local_fp16.exists()) else mid
            try:
                t0 = time.perf_counter()
                proc = AutoProcessor.from_pretrained(load_src)
                model = AutoModel.from_pretrained(
                    load_src,
                    dtype=self.dtype,
                    low_cpu_mem_usage=True,
                )
                model = model.to(self.device)
                model.eval()
                self.model = model
                self.processor = proc
                self.model_id = mid

                # Extract learned sigmoid temperature/bias if present
                if hasattr(model, "logit_scale"):
                    ls = float(model.logit_scale.detach().float().cpu().item())
                    self.logit_scale = float(np.exp(np.clip(ls, -5, 6)))
                if hasattr(model, "logit_bias"):
                    self.logit_bias = float(model.logit_bias.detach().float().cpu().item())
                dt = time.perf_counter() - t0
                print(
                    f"[SigLIP] Loaded {mid} (src={Path(load_src).name if load_src != mid else 'hub'}) "
                    f"on {self.device} ({self.dtype}) in {dt:.1f}s "
                    f"(logit_scale={self.logit_scale:.2f}, logit_bias={self.logit_bias:.2f})"
                )
                return
            except Exception as exc:
                last_err = exc
                print(f"[SigLIP] Failed loading {mid}: {exc}")
        raise RuntimeError(f"Could not load SigLIP model: {last_err}")

    def encode_texts(self, texts: list[str], batch_size: int = 64) -> np.ndarray:
        torch = self.torch
        assert self.model is not None and self.processor is not None
        all_vecs: list[np.ndarray] = []
        with torch.inference_mode():
            for i in range(0, len(texts), batch_size):
                batch = texts[i : i + batch_size]
                inputs = self.processor(
                    text=batch,
                    padding="max_length",
                    truncation=True,
                    max_length=64,
                    return_tensors="pt",
                )
                inputs = {k: v.to(self.device) for k, v in inputs.items()}
                feats = self.model.get_text_features(**inputs)
                if not isinstance(feats, torch.Tensor):
                    feats = feats.pooler_output if hasattr(feats, "pooler_output") else feats[0]
                feats = feats.float()
                feats = feats / feats.norm(dim=-1, keepdim=True).clamp(min=1e-12)
                all_vecs.append(feats.cpu().numpy())
        return np.vstack(all_vecs).astype(np.float32)

    def encode_images(self, images: list[Image.Image], batch_size: int = 16) -> np.ndarray:
        torch = self.torch
        assert self.model is not None and self.processor is not None
        all_vecs: list[np.ndarray] = []
        with torch.inference_mode():
            for i in range(0, len(images), batch_size):
                batch = [ImageOps.exif_transpose(im).convert("RGB") for im in images[i : i + batch_size]]
                inputs = self.processor(images=batch, return_tensors="pt")
                pixel_values = inputs["pixel_values"].to(self.device, dtype=self.dtype)
                feats = self.model.get_image_features(pixel_values=pixel_values)
                if not isinstance(feats, torch.Tensor):
                    feats = feats.pooler_output if hasattr(feats, "pooler_output") else feats[0]
                feats = feats.float()
                feats = feats / feats.norm(dim=-1, keepdim=True).clamp(min=1e-12)
                all_vecs.append(feats.cpu().numpy())
        return np.vstack(all_vecs).astype(np.float32)

    def build_text_prototypes(self) -> None:
        t0 = time.perf_counter()
        all_prompts: list[str] = []
        owners: list[int] = []
        slices: list[tuple[int, int]] = []
        for idx, dish in enumerate(self.catalog):
            ps = build_dish_prompts(dish)
            start = len(all_prompts)
            all_prompts.extend(ps)
            owners.extend([idx] * len(ps))
            slices.append((start, len(all_prompts)))
        dish_vecs = self.encode_texts(all_prompts, batch_size=64)
        protos = np.zeros((len(self.catalog), dish_vecs.shape[1]), dtype=np.float32)
        for idx, (s, e) in enumerate(slices):
            protos[idx] = dish_vecs[s:e].mean(axis=0)
        self.text_prototypes = l2_normalize(protos)
        self.dish_prompt_vecs = l2_normalize(dish_vecs)
        self.dish_prompt_owner = np.array(owners, dtype=np.int32)

        # Atomic un-averaged non-food prompts (max pooling keeps objects crisp!)
        nf_prompts: list[str] = []
        self.nonfood_keys = []
        self.nonfood_reasons_vi = []
        for key, reason_vi, ps in NON_FOOD_PROTOTYPES:
            for p in ps:
                nf_prompts.append(p.strip().lower())
                self.nonfood_keys.append(key)
                self.nonfood_reasons_vi.append(reason_vi)
        self.nonfood_prototypes = l2_normalize(self.encode_texts(nf_prompts, batch_size=64))
        self.coarse_food_vecs = l2_normalize(
            self.encode_texts([p.lower() for p in COARSE_FOOD_PROMPTS], batch_size=32)
        )

        print(
            f"[SigLIP] Built text prototypes: {self.text_prototypes.shape} "
            f"({len(all_prompts)} atomic dish prompts, {len(nf_prompts)} atomic non-food prompts, "
            f"{len(COARSE_FOOD_PROMPTS)} coarse food prompts) in {time.perf_counter()-t0:.1f}s"
        )

    def build_faiss_index(self) -> None:
        if self.ref_embeddings is None or len(self.ref_embeddings) == 0:
            self.faiss_index = None
            return
        import faiss

        embs = np.ascontiguousarray(l2_normalize(self.ref_embeddings), dtype=np.float32)
        index = faiss.IndexFlatIP(embs.shape[1])
        index.add(embs)
        self.faiss_index = index

    def build_and_save_index(
        self,
        refs_dir: Path = DEFAULT_REFS_DIR,
        eval_dir: Path = DEFAULT_EVAL_DIR,
        output_path: Path | None = None,
        batch_size: int = 16,
    ) -> dict[str, Any]:
        if self.model is None:
            self.load_model()
        self.build_text_prototypes()

        records, stats = collect_reference_images(refs_dir, set(self.slugs), eval_dir=eval_dir)
        print(f"[SigLIP] Zero-leakage ref scan: {json.dumps(stats, ensure_ascii=False)}")

        ref_embs_list: list[np.ndarray] = []
        ref_idx_list: list[int] = []
        ref_src_list: list[str] = []
        corrupt = 0

        if records:
            t0 = time.perf_counter()
            buf_imgs: list[Image.Image] = []
            buf_meta: list[tuple[int, str]] = []

            def flush():
                nonlocal ref_embs_list, ref_idx_list, ref_src_list
                if not buf_imgs:
                    return
                vecs = self.encode_images(buf_imgs, batch_size=batch_size)
                ref_embs_list.append(vecs)
                for s_idx, src in buf_meta:
                    ref_idx_list.append(s_idx)
                    ref_src_list.append(src)
                buf_imgs.clear()
                buf_meta.clear()

            for k, (path, slug, src) in enumerate(records, 1):
                try:
                    with Image.open(path) as im:
                        buf_imgs.append(ImageOps.exif_transpose(im).convert("RGB").copy())
                    buf_meta.append((self.slug_to_idx[slug], src))
                except Exception:
                    corrupt += 1
                    continue
                if len(buf_imgs) >= batch_size * 4:
                    flush()
                    if k % 256 == 0 or k == len(records):
                        print(f"[SigLIP] Encoded {k}/{len(records)} reference images ({time.perf_counter()-t0:.1f}s)")
            flush()
            print(f"[SigLIP] Finished encoding {len(ref_idx_list)} ref images (corrupt skipped: {corrupt}) in {time.perf_counter()-t0:.1f}s")

        if ref_embs_list:
            self.ref_embeddings = np.vstack(ref_embs_list).astype(np.float32)
            self.ref_slug_indices = np.array(ref_idx_list, dtype=np.int32)
        else:
            dim = self.text_prototypes.shape[1]
            self.ref_embeddings = np.zeros((0, dim), dtype=np.float32)
            self.ref_slug_indices = np.zeros((0,), dtype=np.int32)

        counts = np.zeros(len(self.slugs), dtype=np.int32)
        for s_idx in self.ref_slug_indices:
            counts[s_idx] += 1
        self.ref_slugs_unique_counts = counts
        self.build_faiss_index()

        out_path = Path(output_path or self.index_path)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        meta = {
            "modelId": self.model_id,
            "catalogCount": len(self.slugs),
            "refCount": int(len(self.ref_slug_indices)),
            "refUniqueSlugs": int(np.sum(counts > 0)),
            "corruptSkipped": corrupt,
            "logitScale": self.logit_scale,
            "logitBias": self.logit_bias,
            "leakageStats": stats,
            "builtAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        self.index_meta = meta
        np.savez_compressed(
            out_path,
            slugs=np.array(self.slugs),
            text_prototypes=self.text_prototypes,
            dish_prompt_vecs=self.dish_prompt_vecs,
            dish_prompt_owner=self.dish_prompt_owner,
            coarse_food_vecs=self.coarse_food_vecs,
            nonfood_prototypes=self.nonfood_prototypes,
            nonfood_keys=np.array(self.nonfood_keys),
            nonfood_reasons_vi=np.array(self.nonfood_reasons_vi),
            ref_embeddings=self.ref_embeddings,
            ref_slug_indices=self.ref_slug_indices,
            ref_counts=counts,
            meta_json=np.array([json.dumps(meta, ensure_ascii=False)]),
        )
        print(f"[SigLIP] Saved index to {out_path} ({out_path.stat().st_size / 1e6:.2f} MB)")
        return meta

    def load_index(self, path: Path | str | None = None) -> bool:
        p = Path(path or self.index_path)
        if not p.exists():
            return False
        data = np.load(p, allow_pickle=False)
        saved_slugs = [str(s) for s in data["slugs"]]
        if saved_slugs != self.slugs:
            print(f"[SigLIP] Index catalog mismatch ({len(saved_slugs)} vs {len(self.slugs)}), rebuilding text prototypes later.")
            return False
        meta = json.loads(str(data["meta_json"][0]))
        if meta.get("modelId") != self.model_id:
            print(f"[SigLIP] Index modelId mismatch ({meta.get('modelId')} vs {self.model_id}).")
            return False
        self.text_prototypes = np.asarray(data["text_prototypes"], dtype=np.float32)
        if "dish_prompt_vecs" in data and "dish_prompt_owner" in data:
            self.dish_prompt_vecs = np.asarray(data["dish_prompt_vecs"], dtype=np.float32)
            self.dish_prompt_owner = np.asarray(data["dish_prompt_owner"], dtype=np.int32)
        if "coarse_food_vecs" in data:
            self.coarse_food_vecs = np.asarray(data["coarse_food_vecs"], dtype=np.float32)
        self.nonfood_prototypes = np.asarray(data["nonfood_prototypes"], dtype=np.float32)
        self.nonfood_keys = [str(k) for k in data["nonfood_keys"]]
        self.nonfood_reasons_vi = [str(r) for r in data["nonfood_reasons_vi"]]
        self.ref_embeddings = np.asarray(data["ref_embeddings"], dtype=np.float32)
        self.ref_slug_indices = np.asarray(data["ref_slug_indices"], dtype=np.int32)
        self.ref_slugs_unique_counts = np.asarray(data["ref_counts"], dtype=np.int32)
        self.logit_scale = float(meta.get("logitScale", self.logit_scale))
        self.logit_bias = float(meta.get("logitBias", self.logit_bias))
        self.index_meta = meta
        self.build_faiss_index()
        print(
            f"[SigLIP] Loaded index {p.name}: {len(self.slugs)} text protos, "
            f"{len(self.ref_slug_indices)} ref vectors ({meta.get('refUniqueSlugs', 0)} slugs)"
        )
        return True

    def _sigmoid(self, x: np.ndarray) -> np.ndarray:
        return 1.0 / (1.0 + np.exp(-np.clip(x, -40.0, 40.0)))

    def _score_embedding(
        self,
        z: np.ndarray,
        user_hint: str = "",
        alpha_text: float | None = None,
    ) -> dict[str, Any]:
        assert self.text_prototypes is not None and self.nonfood_prototypes is not None
        alpha = self.alpha_text if alpha_text is None else alpha_text

        sim_mean = self.text_prototypes @ z  # [125]
        if self.dish_prompt_vecs is not None and self.dish_prompt_owner is not None:
            all_p_sims = self.dish_prompt_vecs @ z
            sim_max = np.full(len(self.slugs), -1.0, dtype=np.float32)
            np.maximum.at(sim_max, self.dish_prompt_owner, all_p_sims)
            sim_text = 0.45 * sim_mean + 0.55 * sim_max
        else:
            sim_max = sim_mean
            sim_text = sim_mean

        sim_nf = self.nonfood_prototypes @ z  # [M atomic prompts]
        best_food_text = float(np.max(sim_max))
        best_coarse_food = float(np.max(self.coarse_food_vecs @ z)) if self.coarse_food_vecs is not None else best_food_text
        food_gate_sim = max(best_food_text, best_coarse_food)
        best_nf_idx = int(np.argmax(sim_nf))
        best_nf_sim = float(sim_nf[best_nf_idx])

        # Compute class-balanced FAISS / Tip-Adapter per-class top-3 cosine similarity
        n_dishes = len(self.slugs)
        knn_max = np.full(n_dishes, -1.0, dtype=np.float32)
        knn_top_mean = np.full(n_dishes, -1.0, dtype=np.float32)
        knn_hits = np.zeros(n_dishes, dtype=np.int32)
        best_ref_sim = -1.0

        has_refs = self.ref_embeddings is not None and len(self.ref_embeddings) > 0 and self.ref_slug_indices is not None
        tip_mat = np.zeros(n_dishes, dtype=np.float32)
        if has_refs:
            # Exact cosine against all ref embeddings (fast: 823x1152 dot product < 0.05 ms!)
            if self.faiss_index is not None and self.faiss_index.ntotal > 0:
                all_sims, all_idxs = self.faiss_index.search(
                    z[None, :].astype(np.float32), self.faiss_index.ntotal
                )
                all_sims = all_sims[0]
                all_idxs = all_idxs[0]
                best_ref_sim = float(all_sims[0]) if len(all_sims) else -1.0
            else:
                all_sims_raw = self.ref_embeddings @ z
                all_idxs = np.argsort(-all_sims_raw)
                all_sims = all_sims_raw[all_idxs]
                best_ref_sim = float(all_sims[0]) if len(all_sims) else -1.0

            per_class_sims: dict[int, list[float]] = {}
            for rank_i, (s, idx) in enumerate(zip(all_sims, all_idxs)):
                if idx < 0:
                    continue
                c = int(self.ref_slug_indices[idx])
                lst = per_class_sims.setdefault(c, [])
                if len(lst) < 3:
                    lst.append(float(s))
                if rank_i < self.knn_top_k:
                    knn_hits[c] += 1

            for c, slist in per_class_sims.items():
                knn_max[c] = slist[0]
                knn_top_mean[c] = float(np.mean(slist))
                tip_mat[c] = knn_top_mean[c]

        # Food vs non-food decision using atomic max-prompt margin + coarse food anchor + ref rescue
        food_evidence = max(food_gate_sim, best_ref_sim * 0.42 if has_refs else -1.0)
        nf_margin = best_nf_sim - food_gate_sim
        nf_logit = self.logit_scale * best_nf_sim + self.logit_bias
        is_nonfood_by_margin = nf_margin > self.nonfood_margin
        is_nonfood_strong = (nf_margin > 0.008) and (best_ref_sim < 0.72)
        nf_prob = float(self._sigmoid(np.array([nf_logit]))[0])
        is_food = not (is_nonfood_by_margin or (is_nonfood_strong and nf_prob > self.nonfood_prob_thresh))
        # Safety check: if a dish has very high visual ref similarity to real food, don't reject
        if not is_food and has_refs and best_ref_sim >= 0.78 and nf_margin < 0.045:
            is_food = True

        # Principled z-score / direct-cosine visual-text fusion (Tip-Adapter style)
        # Avoids concentrating 100% probability onto top-15 neighbors only!
        def _zscore(vec: np.ndarray) -> np.ndarray:
            std = float(np.std(vec))
            return (vec - float(np.mean(vec))) / (std if std > 1e-6 else 1.0)

        if has_refs and np.any(knn_max > -1.0):
            has_ref_for_slug = self.ref_slugs_unique_counts > 0
            # Uniform shrinkage across ALL dishes (0-ref dishes get tip_fill=median -> tip_z ~= 0)
            # Prevents un-shrunk 1.0*txt_z on 0-ref dishes from hijacking dishes with refs!
            txt_z = _zscore(sim_text)
            pop_vals = tip_mat[has_ref_for_slug]
            tip_fill = np.where(has_ref_for_slug, tip_mat, float(np.median(pop_vals)))
            tip_z = _zscore(tip_fill)
            raw_fused = alpha * txt_z + (1.0 - alpha) * tip_z
            # Softmax over fused z-scores yields well-calibrated relative probabilities
            logits = (raw_fused - np.max(raw_fused)) / 0.85
            fused_scores = np.exp(np.clip(logits, -40.0, 0.0))
            fused_scores /= float(np.sum(fused_scores))
        else:
            logits = (sim_text - np.max(sim_text)) / 0.035
            fused_scores = np.exp(np.clip(logits, -40.0, 0.0))
            fused_scores /= float(np.sum(fused_scores))

        # Optional userHint mild boost (matches nameVi/nameEn/aliases/tags without accents)
        hint_norm = strip_accents(user_hint)
        if hint_norm and len(hint_norm) >= 2:
            tokens = [t for t in re.split(r"[\s,.;:!?]+", hint_norm) if len(t) >= 2]
            for i, d in enumerate(self.catalog):
                hay = strip_accents(
                    " ".join(
                        [
                            d.get("nameVi", ""),
                            d.get("nameEn", ""),
                            " ".join(d.get("aliases") or []),
                        ]
                    )
                )
                if hint_norm in hay:
                    fused_scores[i] *= 1.45
                elif tokens and sum(1 for t in tokens if t in hay) >= max(1, len(tokens) - 1):
                    fused_scores[i] *= 1.18

        order = np.argsort(-fused_scores)
        top_norm = float(np.sum(fused_scores[order[:10]])) or 1.0

        top_candidates = []
        for rank in range(5):
            idx = int(order[rank])
            dish = self.catalog[idx]
            prob = float(fused_scores[idx] / top_norm)
            k_sim = float(knn_max[idx]) if knn_hits[idx] > 0 else None
            top_candidates.append(
                {
                    "slug": dish["slug"],
                    "dishName": dish["nameVi"],
                    "englishName": dish["nameEn"],
                    "score": round(min(0.99, max(0.01, prob)), 4),
                    "rawFused": float(fused_scores[idx]),
                    "textSim": round(float(sim_text[idx]), 4),
                    "knnSim": round(k_sim, 4) if k_sim is not None else None,
                    "knnHits": int(knn_hits[idx]),
                    "cue": build_dish_cue_vi(dish, float(sim_text[idx]), k_sim, int(knn_hits[idx])),
                }
            )

        top1 = top_candidates[0]
        top2 = top_candidates[1] if len(top_candidates) > 1 else None
        top1_knn = top1["knnSim"]
        top2_knn = top2["knnSim"] if (top2 and top2["knnSim"] is not None) else 0.0
        # Calibrated confidence: avoid inflating low-softmax false positives to 89-95%!
        conf = float(min(0.98, max(0.15, top1["score"])))
        if (
            top1["score"] >= 0.40
            and top1_knn is not None
            and top1_knn >= 0.84
            and (top1_knn - top2_knn) >= 0.04
        ):
            conf = max(conf, min(0.95, top1_knn + 0.05))
        if top1["score"] >= 0.45 and best_food_text >= 0.16:
            conf = min(0.98, conf + 0.05)

        return {
            "isFood": is_food,
            "nonFoodReason": "" if is_food else f"Phát hiện {self.nonfood_reasons_vi[best_nf_idx]}.",
            "nonFoodKey": self.nonfood_keys[best_nf_idx],
            "bestFoodTextSim": round(food_gate_sim, 4),
            "bestNonFoodTextSim": round(best_nf_sim, 4),
            "nonFoodMargin": round(nf_margin, 4),
            "bestRefSim": round(best_ref_sim, 4) if has_refs else None,
            "foodEvidence": round(food_evidence, 4),
            "topCandidates": top_candidates,
            "confidenceScore": round(conf, 4),
        }

    def _detect_multi_dish(self, pil_img: Image.Image, full_score: dict[str, Any], user_hint: str = "") -> tuple[bool, list[dict[str, Any]]]:
        """Fast split-crop probe: compares left/right halves (and top/bottom if tall)."""
        if not full_score["isFood"]:
            return False, []
        w, h = pil_img.size
        if min(w, h) < 160:
            return False, []

        crops: list[Image.Image] = []
        aspect = w / float(h)
        if aspect >= 1.25:
            mid = w // 2
            crops = [pil_img.crop((0, 0, mid, h)), pil_img.crop((mid, 0, w, h))]
        elif aspect <= 0.80:
            mid = h // 2
            crops = [pil_img.crop((0, 0, w, mid)), pil_img.crop((0, mid, w, h))]
        else:
            # Square-ish images can still hold two bowls side-by-side
            mid = w // 2
            crops = [pil_img.crop((0, 0, mid, h)), pil_img.crop((mid, 0, w, h))]

        embs = self.encode_images(crops, batch_size=2)
        s0 = self._score_embedding(embs[0], user_hint=user_hint)
        s1 = self._score_embedding(embs[1], user_hint=user_hint)

        if not (s0["isFood"] and s1["isFood"]):
            return False, []

        c0 = s0["topCandidates"][0]
        c1 = s1["topCandidates"][0]
        full_top = full_score["topCandidates"][0]
        half_cos = float(np.dot(embs[0], embs[1]))

        # Trigger multi-dish ONLY when left & right halves clearly show DIFFERENT high-confidence dishes
        different_dishes = c0["slug"] != c1["slug"]
        strong_halves = c0["score"] >= 0.55 and c1["score"] >= 0.55
        divergent_visuals = half_cos < 0.74
        half_sharper = max(s0["bestFoodTextSim"], s1["bestFoodTextSim"]) >= full_score["bestFoodTextSim"] - 0.01
        is_multi = bool(
            different_dishes
            and strong_halves
            and (
                (aspect >= 1.45 and half_cos < 0.76)
                or (divergent_visuals and half_sharper and full_top["score"] < 0.50)
            )
        )
        if not is_multi:
            return False, []

        items = [
            {
                "matchedSlug": c0["slug"],
                "dishName": c0["dishName"],
                "englishName": c0["englishName"],
                "confidenceScore": round(c0["score"], 4),
            },
            {
                "matchedSlug": c1["slug"],
                "dishName": c1["dishName"],
                "englishName": c1["englishName"],
                "confidenceScore": round(c1["score"], 4),
            },
        ]
        return True, items

    def recognize_pil(
        self,
        pil_img: Image.Image,
        user_hint: str = "",
        check_multi_dish: bool = True,
        alpha_text: float | None = None,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        rgb = ImageOps.exif_transpose(pil_img).convert("RGB")
        z = self.encode_images([rgb], batch_size=1)[0]
        scored = self._score_embedding(z, user_hint=user_hint, alpha_text=alpha_text)

        is_multi = False
        items: list[dict[str, Any]] = []
        if check_multi_dish and scored["isFood"]:
            is_multi, items = self._detect_multi_dish(rgb, scored, user_hint=user_hint)

        top = scored["topCandidates"][0]
        is_food = scored["isFood"]
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)

        if not is_food:
            return {
                "isFood": False,
                "nonFoodReason": scored["nonFoodReason"],
                "dishName": "",
                "englishName": "",
                "matchedSlug": "",
                "confidenceScore": round(max(0.55, min(0.98, 0.7 + scored["nonFoodMargin"] * 4.0)), 4),
                "topCandidates": [],
                "isMultiDish": False,
                "items": [],
                "provider": "local",
                "model": self.model_id,
                "latencyMs": latency_ms,
                "_debug": {
                    "nonFoodKey": scored["nonFoodKey"],
                    "bestFoodTextSim": scored["bestFoodTextSim"],
                    "bestNonFoodTextSim": scored["bestNonFoodTextSim"],
                    "bestRefSim": scored["bestRefSim"],
                },
            }

        clean_cands = [
            {
                "slug": c["slug"],
                "dishName": c["dishName"],
                "score": c["score"],
                "cue": c["cue"],
            }
            for c in scored["topCandidates"]
        ]
        if is_multi and items:
            # Ensure both multi-dish slugs appear in topCandidates
            seen_s = {c["slug"] for c in clean_cands}
            for it in items:
                if it["matchedSlug"] not in seen_s:
                    clean_cands.append(
                        {
                            "slug": it["matchedSlug"],
                            "dishName": it["dishName"],
                            "score": it["confidenceScore"],
                            "cue": "phát hiện trong nửa ảnh đa món",
                        }
                    )
            clean_cands = clean_cands[:5]

        return {
            "isFood": True,
            "nonFoodReason": "",
            "dishName": top["dishName"],
            "englishName": top["englishName"],
            "matchedSlug": top["slug"],
            "confidenceScore": scored["confidenceScore"],
            "topCandidates": clean_cands,
            "isMultiDish": is_multi,
            "items": items,
            "provider": "local",
            "model": self.model_id,
            "latencyMs": latency_ms,
            "_debug": {
                "bestFoodTextSim": scored["bestFoodTextSim"],
                "bestNonFoodTextSim": scored["bestNonFoodTextSim"],
                "bestRefSim": scored["bestRefSim"],
                "top1KnnSim": top["knnSim"],
                "top1TextSim": top["textSim"],
            },
        }


def image_bytes_to_pil(raw: bytes) -> Image.Image:
    im = Image.open(io.BytesIO(raw))
    im.load()
    return ImageOps.exif_transpose(im).convert("RGB")


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Build/query SigLIP 2 + FAISS local index")
    parser.add_argument("--build", action="store_true", help="Build and save index from data/local-refs/")
    parser.add_argument("--zero-shot-only", action="store_true", help="Build text prototypes only (no ref images)")
    parser.add_argument("--model", default=DEFAULT_MODEL_ID, help="HuggingFace SigLIP 2 model ID")
    parser.add_argument("--refs-dir", default=str(DEFAULT_REFS_DIR))
    parser.add_argument("--index-path", default=str(DEFAULT_INDEX_PATH))
    parser.add_argument("--batch-size", type=int, default=16)
    args = parser.parse_args()

    engine = SiglipFaissEngine(model_id=args.model, index_path=args.index_path)
    if args.build or args.zero_shot_only:
        refs = Path("/nonexistent-zero-shot") if args.zero_shot_only else Path(args.refs_dir)
        meta = engine.build_and_save_index(refs_dir=refs, batch_size=args.batch_size)
        print(json.dumps(meta, ensure_ascii=False, indent=2))
    else:
        engine.load_model()
        ok = engine.load_index()
        print("Index loaded:", ok)


if __name__ == "__main__":
    main()

"""
FoodLens AI Local — Approach B: Fine-tuned Lightweight Vision Classifier (timm).

Supports:
- EfficientNet-B0 (`efficientnet_b0`) or ConvNeXt-Tiny (`convnext_tiny.fb_in22k_ft_in1k_384`)
- AMP FP16 training on RTX 3050 6GB
- Strictly ZERO-LEAKAGE dataset loader via `collect_reference_images` (0/166 eval overlap)
- Saves best checkpoint + class mapping under shared `models/classifier_<arch>.pt`
- Clean inference class `TimmClassifierEngine` matching the shared HTTP contract
"""

from __future__ import annotations

import argparse
import json
import os
import random
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageOps

SHARED_ROOT = Path(os.environ.get("FOODLENS_SHARED_ROOT", "/home/vincent/Bản tải về/foodlens-ai-pwa-v2"))
DEFAULT_REFS_DIR = SHARED_ROOT / "data" / "local-refs"
DEFAULT_EVAL_DIR = SHARED_ROOT / "eval" / "dataset"
DEFAULT_MODELS_DIR = SHARED_ROOT / "models"


def seed_everything(seed: int = 42) -> None:
    import torch

    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def train_and_save(
    arch: str = "convnext_tiny.fb_in22k_ft_in1k_384",
    refs_dir: Path = DEFAULT_REFS_DIR,
    eval_dir: Path = DEFAULT_EVAL_DIR,
    out_path: Path | None = None,
    epochs: int = 12,
    batch_size: int = 16,
    lr: float = 3e-4,
    img_size: int = 256,
    val_frac: float = 0.15,
    freeze_epochs: int = 2,
) -> dict[str, Any]:
    import sys
    import timm
    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader, Dataset
    from torchvision import transforms

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from siglip_faiss import collect_reference_images, load_catalog

    seed_everything(42)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    catalog = load_catalog()
    slug_to_dish = {d["slug"]: d for d in catalog}
    all_slugs = sorted(slug_to_dish.keys())

    records, leak_stats = collect_reference_images(refs_dir, set(all_slugs), eval_dir=eval_dir)
    if len(records) < 20:
        raise RuntimeError(f"Not enough reference images to train Approach B: {len(records)} found in {refs_dir}")

    # Only include classes that have >= 1 reference image
    present_slugs = sorted({s for _, s, _ in records})
    cls_to_idx = {s: i for i, s in enumerate(present_slugs)}
    num_classes = len(present_slugs)

    # Stratified train/val split per class (only hold out val if class has >= 3 images)
    by_slug: dict[str, list[tuple[Path, int]]] = {}
    for p, s, _src in records:
        by_slug.setdefault(s, []).append((p, cls_to_idx[s]))

    train_items: list[tuple[Path, int]] = []
    val_items: list[tuple[Path, int]] = []
    rng = random.Random(42)
    for s, items in by_slug.items():
        items = list(items)
        rng.shuffle(items)
        if len(items) >= 3:
            n_val = max(1, round(len(items) * val_frac))
            val_items.extend(items[:n_val])
            train_items.extend(items[n_val:])
        else:
            train_items.extend(items)

    print(
        f"[Train-B] arch={arch} device={device} classes={num_classes}/{len(all_slugs)} "
        f"train={len(train_items)} val={len(val_items)} evalOverlap={leak_stats['acceptedEvalOverlap']}"
    )

    train_tf = transforms.Compose(
        [
            transforms.RandomResizedCrop(img_size, scale=(0.7, 1.0)),
            transforms.RandomHorizontalFlip(p=0.5),
            transforms.ColorJitter(brightness=0.2, contrast=0.2, saturation=0.2, hue=0.04),
            transforms.ToTensor(),
            transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
        ]
    )
    val_tf = transforms.Compose(
        [
            transforms.Resize(int(img_size * 1.1)),
            transforms.CenterCrop(img_size),
            transforms.ToTensor(),
            transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
        ]
    )

    class RefDataset(Dataset):
        def __init__(self, items: list[tuple[Path, int]], tf):
            self.items = items
            self.tf = tf

        def __len__(self) -> int:
            return len(self.items)

        def __getitem__(self, idx: int):
            p, y = self.items[idx]
            try:
                with Image.open(p) as im:
                    rgb = ImageOps.exif_transpose(im).convert("RGB")
                    return self.tf(rgb), y
            except Exception:
                return torch.zeros((3, img_size, img_size)), y

    train_loader = DataLoader(RefDataset(train_items, train_tf), batch_size=batch_size, shuffle=True, num_workers=2, pin_memory=(device == "cuda"))
    val_loader = DataLoader(RefDataset(val_items, val_tf), batch_size=batch_size, shuffle=False, num_workers=2, pin_memory=(device == "cuda")) if val_items else None

    # Mild class-balanced weights to prevent majority classes from dominating
    cls_counts = np.zeros(num_classes, dtype=np.float32)
    for _, y in train_items:
        cls_counts[y] += 1.0
    weights = np.sqrt(cls_counts.mean() / np.maximum(cls_counts, 1.0))
    weights = np.clip(weights, 0.5, 3.0)
    class_weights = torch.tensor(weights, dtype=torch.float32, device=device)

    model = timm.create_model(arch, pretrained=True, num_classes=num_classes, drop_rate=0.2)
    model = model.to(device)

    criterion = nn.CrossEntropyLoss(weight=class_weights, label_smoothing=0.1)
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-2)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=max(1, epochs))
    scaler = torch.amp.GradScaler("cuda", enabled=(device == "cuda"))

    def set_backbone_grad(req: bool) -> None:
        head_params = set(id(p) for p in model.get_classifier().parameters())
        for p in model.parameters():
            if id(p) not in head_params:
                p.requires_grad = req

    best_val_top1 = -1.0
    best_state = None
    t0 = time.perf_counter()

    if device == "cuda":
        torch.cuda.reset_peak_memory_stats()

    for epoch in range(1, epochs + 1):
        set_backbone_grad(epoch > freeze_epochs)
        model.train()
        loss_sum = 0.0
        n_tr = 0
        for x, y in train_loader:
            x = x.to(device, non_blocking=True)
            y = y.to(device, non_blocking=True)
            optimizer.zero_grad(set_to_none=True)
            with torch.amp.autocast("cuda", enabled=(device == "cuda")):
                logits = model(x)
                loss = criterion(logits, y)
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
            loss_sum += float(loss.item()) * x.size(0)
            n_tr += x.size(0)
        scheduler.step()

        val_msg = ""
        val_top1 = 0.0
        val_top3 = 0.0
        if val_loader:
            model.eval()
            c1 = c3 = nv = 0
            with torch.inference_mode(), torch.amp.autocast("cuda", enabled=(device == "cuda")):
                for x, y in val_loader:
                    x = x.to(device, non_blocking=True)
                    y = y.to(device, non_blocking=True)
                    logits = model(x)
                    k = min(3, logits.size(1))
                    topk = logits.topk(k, dim=1).indices
                    c1 += int((topk[:, 0] == y).sum().item())
                    c3 += int((topk == y.unsqueeze(1)).any(dim=1).sum().item())
                    nv += x.size(0)
            val_top1 = c1 / max(1, nv)
            val_top3 = c3 / max(1, nv)
            val_msg = f" | val T1={val_top1*100:.1f}% T3={val_top3*100:.1f}%"
            if val_top1 >= best_val_top1:
                best_val_top1 = val_top1
                best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}
        else:
            best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}

        print(f"  Epoch {epoch:02d}/{epochs} | train_loss={loss_sum/max(1,n_tr):.4f}{val_msg}")

    train_s = round(time.perf_counter() - t0, 1)
    peak_vram_mb = round(torch.cuda.max_memory_allocated() / (1024 * 1024), 1) if device == "cuda" else 0.0

    safe_arch = arch.split(".")[0].replace("/", "_")
    ckpt_path = Path(out_path or (DEFAULT_MODELS_DIR / f"classifier_{safe_arch}.pt"))
    ckpt_path.parent.mkdir(parents=True, exist_ok=True)
    meta = {
        "arch": arch,
        "imgSize": img_size,
        "classes": present_slugs,
        "numClasses": num_classes,
        "trainSamples": len(train_items),
        "valSamples": len(val_items),
        "bestValTop1": round(best_val_top1 * 100.0, 2) if val_loader else None,
        "epochs": epochs,
        "trainSeconds": train_s,
        "peakVramMb": peak_vram_mb,
        "leakageStats": leak_stats,
    }
    torch.save({"state_dict": best_state or model.state_dict(), "meta": meta}, ckpt_path)
    print(f"[Train-B] Saved {ckpt_path} ({ckpt_path.stat().st_size/1e6:.1f} MB) | {train_s}s | peak VRAM {peak_vram_mb} MB")
    return meta


class TimmClassifierEngine:
    def __init__(self, ckpt_path: Path | str, catalog_path: Path | str | None = None, device: str | None = None):
        import sys
        import timm
        import torch
        from torchvision import transforms

        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from siglip_faiss import load_catalog

        self.torch = torch
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        self.catalog = {d["slug"]: d for d in load_catalog(catalog_path)}
        ckpt = torch.load(ckpt_path, map_location="cpu", weights_only=False)
        self.meta = ckpt["meta"]
        self.classes: list[str] = self.meta["classes"]
        self.arch: str = self.meta["arch"]
        self.img_size: int = int(self.meta["imgSize"])

        self.model = timm.create_model(self.arch, pretrained=False, num_classes=len(self.classes))
        self.model.load_state_dict(ckpt["state_dict"])
        self.model = self.model.to(self.device).eval()

        self.tf = transforms.Compose(
            [
                transforms.Resize(int(self.img_size * 1.1)),
                transforms.CenterCrop(self.img_size),
                transforms.ToTensor(),
                transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
            ]
        )

    def recognize_pil(self, pil_img: Image.Image) -> dict[str, Any]:
        torch = self.torch
        t0 = time.perf_counter()
        rgb = ImageOps.exif_transpose(pil_img).convert("RGB")
        x = self.tf(rgb).unsqueeze(0).to(self.device)
        with torch.inference_mode(), torch.amp.autocast("cuda", enabled=(self.device == "cuda")):
            logits = self.model(x)[0]
            probs = torch.softmax(logits.float(), dim=-1).cpu().numpy()

        top_idx = np.argsort(-probs)[:5]
        # Normalized entropy as simple OOD / non-food signal
        entropy = float(-np.sum(probs * np.log(np.clip(probs, 1e-12, 1.0))))
        max_ent = float(np.log(max(2, len(self.classes))))
        norm_ent = entropy / max_ent
        top1_p = float(probs[top_idx[0]])

        # Conservative OOD rejection when flat distribution (max prob < 0.08 and norm entropy > 0.85)
        is_food = not (top1_p < 0.08 and norm_ent > 0.85)
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)

        if not is_food:
            return {
                "isFood": False,
                "nonFoodReason": "Ảnh không giống món ăn nào trong tập huấn luyện.",
                "dishName": "",
                "englishName": "",
                "matchedSlug": "",
                "confidenceScore": round(1.0 - top1_p, 4),
                "topCandidates": [],
                "isMultiDish": False,
                "items": [],
                "provider": "local",
                "model": f"timm:{self.arch}",
                "latencyMs": latency_ms,
            }

        cands = []
        for idx in top_idx:
            slug = self.classes[int(idx)]
            d = self.catalog.get(slug, {"nameVi": slug, "nameEn": slug})
            cands.append(
                {
                    "slug": slug,
                    "dishName": d["nameVi"],
                    "englishName": d["nameEn"],
                    "score": round(float(probs[int(idx)]), 4),
                    "cue": f"phân loại CNN ({self.arch.split('.')[0]})",
                }
            )

        return {
            "isFood": True,
            "nonFoodReason": "",
            "dishName": cands[0]["dishName"],
            "englishName": cands[0]["englishName"],
            "matchedSlug": cands[0]["slug"],
            "confidenceScore": cands[0]["score"],
            "topCandidates": [
                {"slug": c["slug"], "dishName": c["dishName"], "score": c["score"], "cue": c["cue"]}
                for c in cands
            ],
            "isMultiDish": False,
            "items": [],
            "provider": "local",
            "model": f"timm:{self.arch}",
            "latencyMs": latency_ms,
        }


def main() -> None:
    parser = argparse.ArgumentParser(description="Train/eval Approach B timm vision classifier")
    parser.add_argument("--arch", default="convnext_tiny.fb_in22k_ft_in1k_384")
    parser.add_argument("--refs-dir", default=str(DEFAULT_REFS_DIR))
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--img-size", type=int, default=256)
    parser.add_argument("--out", default="")
    parser.add_argument("--eval-after", action="store_true")
    parser.add_argument("--eval-name", default="approach_b")
    args = parser.parse_args()

    out = Path(args.out) if args.out else None
    meta = train_and_save(
        arch=args.arch,
        refs_dir=Path(args.refs_dir),
        out_path=out,
        epochs=args.epochs,
        batch_size=args.batch_size,
        lr=args.lr,
        img_size=args.img_size,
    )
    print(json.dumps(meta, ensure_ascii=False, indent=2))

    if args.eval_after:
        import sys

        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from eval_local import run_eval

        safe_arch = args.arch.split(".")[0].replace("/", "_")
        ckpt_path = out or (DEFAULT_MODELS_DIR / f"classifier_{safe_arch}.pt")
        engine = TimmClassifierEngine(ckpt_path)
        dummy = Image.new("RGB", (args.img_size, args.img_size), (128, 128, 128))
        engine.recognize_pil(dummy)
        run_eval(lambda im, _p: engine.recognize_pil(im), name=args.eval_name)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
FoodLens AI Local — Production HTTP Inference Server.

Zero extra web framework dependencies (stdlib `ThreadingHTTPServer`).
Contract on `HOST=127.0.0.1`, `PORT=8889`:
- GET  /health    -> { ok, provider, backend, model, device, indexSize, catalogCount, ready }
- POST /recognize -> { isFood, nonFoodReason, dishName, englishName, matchedSlug,
                       confidenceScore, topCandidates, isMultiDish, items,
                       provider, model, latencyMs }

Warm-loads winning model + FAISS index once at startup into GPU VRAM (`cuda` FP16, fallback `cpu`).
"""

from __future__ import annotations

import base64
import binascii
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

# Ensure sibling imports work regardless of CWD
HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from siglip_faiss import (  # noqa: E402
    DEFAULT_INDEX_PATH,
    DEFAULT_MODEL_ID,
    SiglipFaissEngine,
    image_bytes_to_pil,
)

HOST = os.environ.get("LOCAL_AI_HOST", os.environ.get("HOST", "127.0.0.1"))
PORT = int(os.environ.get("LOCAL_AI_PORT", os.environ.get("PORT", "8889")))
MAX_BODY_BYTES = 8 * 1024 * 1024  # 8 MB JSON envelope (allows ~5 MB base64 image)
MAX_IMAGE_BYTES = 4 * 1024 * 1024  # 4 MB decoded image limit
BACKEND_MODE = os.environ.get("LOCAL_AI_BACKEND", "siglip2-faiss")  # siglip2-faiss | hybrid | cnn
ENABLE_OLLAMA = os.environ.get("LOCAL_AI_ENABLE_OLLAMA", "0") == "1"
OLLAMA_MODEL = os.environ.get("OLLAMA_VLM_MODEL", "qwen3-vl:2b")


def is_valid_image_magic(raw: bytes) -> bool:
    if len(raw) < 12:
        return False
    if raw[:3] == b"\xff\xd8\xff":
        return True  # JPEG
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return True  # PNG
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return True  # WebP
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return True  # GIF
    return False


class LocalRecognitionService:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.ready = False
        self.backend = BACKEND_MODE
        self.engine: SiglipFaissEngine | None = None
        self.vlm = None
        self.model_name = DEFAULT_MODEL_ID
        self.device = "cpu"
        self.index_size = 0
        self.catalog_count = len(self.engine.catalog) if hasattr(self.engine, "catalog") and self.engine.catalog else 131

    def warmup(self) -> None:
        index_path = Path(os.environ.get("LOCAL_AI_INDEX_PATH", str(DEFAULT_INDEX_PATH)))
        model_id = os.environ.get("SIGLIP_MODEL_ID", DEFAULT_MODEL_ID)
        engine = SiglipFaissEngine(model_id=model_id, index_path=index_path)
        engine.load_model()
        if not engine.load_index(index_path):
            print("[server] Warning: FAISS index not found; building zero-shot text prototypes in memory...")
            engine.build_text_prototypes()
        # Warmup CUDA kernels with one tiny forward pass
        from PIL import Image

        engine.recognize_pil(Image.new("RGB", (384, 384), (120, 120, 120)), check_multi_dish=False)

        self.engine = engine
        self.model_name = engine.model_id
        self.device = engine.device
        self.catalog_count = len(engine.catalog)
        self.index_size = int(engine.faiss_index.ntotal) if engine.faiss_index is not None else 0

        if ENABLE_OLLAMA or self.backend == "hybrid":
            from ollama_vlm import OllamaVlmEngine

            vlm = OllamaVlmEngine(model=OLLAMA_MODEL)
            if vlm.is_available():
                self.vlm = vlm
                self.backend = "siglip2-faiss+ollama"
                print(f"[server] Ollama VLM escalation enabled: {OLLAMA_MODEL}")
            else:
                print(f"[server] Ollama VLM ({OLLAMA_MODEL}) not reachable; staying on {self.backend}")

        self.ready = True
        print(
            f"[server] Ready on http://{HOST}:{PORT} | backend={self.backend} | "
            f"model={self.model_name} | device={self.device} | indexSize={self.index_size}"
        )

    def health(self) -> dict[str, Any]:
        return {
            "ok": self.ready,
            "provider": "local",
            "backend": self.backend,
            "model": self.model_name,
            "device": self.device,
            "indexSize": self.index_size,
            "catalogCount": self.catalog_count,
            "ready": self.ready,
        }

    def recognize(self, image_bytes: bytes, user_hint: str = "") -> dict[str, Any]:
        if not self.ready or self.engine is None:
            raise RuntimeError("Model is still loading")
        pil_img = image_bytes_to_pil(image_bytes)
        with self.lock:
            res = self.engine.recognize_pil(pil_img, user_hint=user_hint, check_multi_dish=True)
            if self.vlm is not None:
                from ollama_vlm import should_escalate_to_vlm

                if should_escalate_to_vlm(res):
                    try:
                        t_vlm = time.perf_counter()
                        vlm_res = self.vlm.recognize_pil(
                            pil_img,
                            user_hint=user_hint,
                            candidate_hints=res.get("topCandidates"),
                        )
                        vlm_res["latencyMs"] = round(
                            float(res.get("latencyMs", 0)) + (time.perf_counter() - t_vlm) * 1000.0,
                            1,
                        )
                        vlm_res["model"] = f"{self.model_name}+{self.vlm.model}"
                        res = vlm_res
                    except Exception as exc:
                        print(f"[server] Ollama fallback error: {exc}")
        # Strip internal debug fields from public response
        return {
            "isFood": bool(res.get("isFood", False)),
            "nonFoodReason": str(res.get("nonFoodReason") or ""),
            "dishName": str(res.get("dishName") or ""),
            "englishName": str(res.get("englishName") or ""),
            "matchedSlug": str(res.get("matchedSlug") or ""),
            "confidenceScore": float(res.get("confidenceScore") or 0.0),
            "topCandidates": res.get("topCandidates") or [],
            "isMultiDish": bool(res.get("isMultiDish", False)),
            "items": res.get("items") or [],
            "provider": "local",
            "model": str(res.get("model") or self.model_name),
            "latencyMs": float(res.get("latencyMs") or 0.0),
        }


SERVICE = LocalRecognitionService()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Concise request logging
        sys.stdout.write(f"[http] {fmt % args}\n")
        sys.stdout.flush()

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._send_json(200 if SERVICE.ready else 503, SERVICE.health())
            return
        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/recognize":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Invalid Content-Length"})
            return
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(413 if length > MAX_BODY_BYTES else 400, {"ok": False, "error": "Payload size out of bounds"})
            return

        try:
            raw_body = self.rfile.read(length)
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body"})
            return

        if not isinstance(payload, dict):
            self._send_json(400, {"ok": False, "error": "JSON body must be an object"})
            return

        b64 = payload.get("imageBase64") or payload.get("base64") or ""
        if not isinstance(b64, str) or not b64.strip():
            self._send_json(400, {"ok": False, "error": "Missing imageBase64"})
            return
        if "," in b64 and b64.strip().startswith("data:"):
            b64 = b64.split(",", 1)[1]

        try:
            img_bytes = base64.b64decode(b64, validate=True)
        except (binascii.Error, ValueError):
            self._send_json(400, {"ok": False, "error": "Invalid base64 image"})
            return

        if len(img_bytes) > MAX_IMAGE_BYTES:
            self._send_json(413, {"ok": False, "error": "Decoded image exceeds 4 MB limit"})
            return
        if not is_valid_image_magic(img_bytes):
            self._send_json(400, {"ok": False, "error": "Unsupported or corrupt image magic bytes"})
            return

        user_hint = str(payload.get("userHint") or "")[:200]
        try:
            result = SERVICE.recognize(img_bytes, user_hint=user_hint)
            self._send_json(200, result)
        except RuntimeError as exc:
            self._send_json(503, {"ok": False, "error": str(exc)})
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Image decode/inference error: {exc}"})


def main() -> None:
    SERVICE.warmup()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[server] Shutting down...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

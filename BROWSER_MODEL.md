# BROWSER_MODEL.md — Mô hình ONNX Lượng tử hóa chạy trực tiếp trong trình duyệt (FoodLens AI Web)

*Cập nhật: 2026-12-31 | Nhánh: `swarm-model-2-4930e16b` | Ngân sách tải lần đầu: **< 150 MB** (thực tế ước tính: **66.71 MB**)*

## 1. Mô hình chiến thắng (Model Selection)

- **Mô hình**: **`google/siglip2-base-patch16-384`** — bản lượng tử hóa **Q4F16** (`onnx-community/siglip2-base-patch16-384-ONNX`)
- **URL tải trực tiếp trên trình duyệt (đã xác minh HTTP 200 + CORS)**:
  ```
  https://huggingface.co/onnx-community/siglip2-base-patch16-384-ONNX/resolve/main/onnx/vision_model_q4f16.onnx
  ```
- **Kích thước file ONNX**: `55,214,529 bytes` (**52.66 MB**) — **KHÔNG** commit file `.onnx` vào git; tải trực tiếp từ HuggingFace CDN (cache bền vững trong trình duyệt / CacheStorage / OPFS).
- **Xác minh CORS (HTTP `HEAD` với `Origin: https://foodlens.example.com`)**:
  - HTTP Status: **`200 OK`**
  - `Access-Control-Allow-Origin`: **`*`**
  - `Access-Control-Expose-Headers`: **`*`**
  - `Content-Length`: **`55214529`**
- **Input / Output ONNX**:
  - Input: `pixel_values` (`float32`, shape `[1, 3, 384, 384]`, `mean = [0.5, 0.5, 0.5]`, `std = [0.5, 0.5, 0.5]`)
  - Output: `pooler_output` (`float32`, shape `[1, 768]`)
  - Ops đáng chú ý: `com.microsoft::MatMulNBits` (76 nút) + `Cast` (3 nút) — khuyến nghị `onnxruntime-web` với `executionProviders: ['webgpu', 'wasm']`.

### Vì sao chọn `vision_model_q4f16.onnx` thay vì `vision_model_int8.onnx`?
Đã kiểm chứng trực tiếp độ lệch cosine giữa PyTorch FP32 (`google/siglip2-base-patch16-384`) và 2 bản ONNX trên các ảnh mẫu:

| Ảnh kiểm chứng | `cos(PyTorch, int8)` | `cos(PyTorch, q4f16)` | Top-1 (PT / int8 / q4f16) |
|---|---:|---:|---|
| `vn-bun-cha-1.jpg` | `0.7262` ❌ | **`0.9748`** ✅ | `bun-cha` / `thit-kho-tau` / `bun-cha` |
| `intl-ramen-1.jpg` | `0.6957` ❌ | **`0.9605`** ✅ | `tteokbokki` / `banh-flan` / `tom-yum` |
| `intl-sushi-1.jpg` | `0.6972` ❌ | **`0.9720`** ✅ | `sushi` / `sushi` / `sushi` |

> **Kết luận**: Lượng tử hóa động INT8 của `onnx-community` làm biến dạng nặng không gian vector SigLIP 2 (`cos ≈ 0.70`, tụt Top-3 xuống **45.5%**). Ngược lại, **Q4F16 giữ nguyên độ thẳng hàng (`cos ≈ 0.97`)**, **nhỏ hơn 38.6 MB** (52.66 MB vs 91.29 MB), và nâng Top-3 lên **80.3%**!

## 2. Ngân sách tải lần đầu (First-Load Download Budget)

| Thành phần | Dung lượng | Nguồn |
|---|---:|---|
| Vision ONNX (`vision_model_q4f16.onnx`) | **52.66 MB** | HuggingFace CDN (CORS `*`) |
| Prototypes binary (`public/models/foodlens-prototypes.bin`) | **1.51 MB** (`1,583,616 B`) | Git / Netlify static |
| Prototypes metadata (`public/models/foodlens-prototypes.json`) | **0.04 MB** (`39,867 B`) | Git / Netlify static |
| ONNX Runtime Web WASM (ước tính nén/tải) | **~12.50 MB** | CDN / static |
| **Tổng tải lần đầu** | **~66.71 MB** | **< 150 MB (dư ~83 MB headroom)** |

## 3. Cấu trúc Prototype Bundle (`public/models/`)

- `foodlens-prototypes.bin`: Little-endian IEEE-754 **`float16`** (2 byte/số), toàn bộ vector đã L2-normalize (`dim = 768`):
  | Section | `byteOffset` | `count` | `dim` | Bytes |
  |---|---:|---:|---:|---:|
  | `textPrototypes` (125 món) | `0` | `125` | `768` | `192,000` |
  | `nonFoodPrototypes` (prompt nguyên tử) | `192,000` | `40` | `768` | `61,440` |
  | `refVectors` (ảnh tham chiếu món ăn) | `253,440` | `823` | `768` | `1,264,128` |
  | `nonFoodRefVectors` (ảnh tham chiếu non-food) | `1,517,568` | `36` | `768` | `55,296` |
  | `coarseFoodPrototypes` (neo món ăn tổng quát) | `1,572,864` | `7` | `768` | `10,752` |
- **Zero-Leakage Verification (0/166 trùng lặp với `eval/dataset/LICENSE_MANIFEST.json`)**:
  - `evalManifestImages`: **166**
  - `foodRefsAccepted`: **823** ảnh / **122** món duy nhất (`foodRefsEvalOverlap = 0`)
  - `nonFoodRefsAccepted`: **36** ảnh (`nonFoodRefsEvalOverlap = 0`)

## 4. Công thức tính điểm chuẩn trong trình duyệt (Bit-identical JS Math)

1. **Tiền xử lý ảnh**: Resize RGB về `384 × 384` (bilinear), chia `255.0`, chuẩn hóa `(x - 0.5) / 0.5`, bố trí `NCHW float32 [1, 3, 384, 384]`.
2. **Embedding**: Chạy ONNX `pixel_values` → đọc `pooler_output [1, 768]` → chuẩn hóa L2 thành `z`.
3. **Text similarity**: `simText[i] = dot(textPrototypes[i], z)` với `i = 0..124`.
4. **Tip-Adapter (k-NN theo lớp)**:
   - Tính cosine `refVectors[r] · z` cho toàn bộ 823 ảnh tham chiếu.
   - Ghi nhận `bestRefSim = max(cos)` và `knnHits[i]` trong top-15 láng giềng.
   - Với mỗi món `i` có ≥ 1 ảnh tham chiếu: `tipScore[i] = mean(top 3 cosines của món i)`.
   - Với 3 món chưa có ảnh tham chiếu: gán `tipScore[i] = median(tipScore của các món có ảnh)`.
5. **Hợp nhất Z-Score**:
   - `txtZ = zscore(simText)`, `tipZ = zscore(tipScore)`
   - `rawFused[i] = hasRef[i] ? (0.70 * txtZ[i] + 0.30 * tipZ[i]) : txtZ[i]`
   - `probs = softmax(rawFused / 0.85)`; chuẩn hóa lại trên top-10 để hiển thị (clamp `[0.01, 0.99]`).
6. **Cổng từ chối Non-Food**:
   - `bestFood = max(max(simText), max(coarseFoodPrototypes · z))`
   - `bestNfText = max(nonFoodPrototypes · z)`, `bestNfRef = max(nonFoodRefVectors · z)`
   - `margin = bestNfText - bestFood`
   - Từ chối là Non-Food nếu: `(margin > 0.005)` HOẶC `(bestNfRef > 0.72 && bestNfRef > bestRefSim + 0.04)`.
   - Giải cứu là món ăn nếu `bestRefSim >= 0.78 && margin < 0.045`.
7. **Confidence**:
   - `conf = clamp(top1Prob, 0.15, 0.98)`
   - Nếu `top1KnnMax >= 0.78`: `conf = max(conf, min(0.95, top1KnnMax + 0.08))`
   - Nếu `bestFood >= 0.16`: `conf = min(0.98, conf + 0.05)`
   - Ngưỡng chuyển tiếp sang Home GPU Hybrid (`uncertainConfidenceThreshold`): **`0.60`**.

## 5. Kết quả Benchmark (166 ảnh gốc chưa chỉnh sửa `eval/dataset/LICENSE_MANIFEST.json`)

Chạy trực tiếp trên `onnxruntime` **`CPUExecutionProvider`** (khớp hành vi CPU/WASM của trình duyệt), **0 PyTorch / 0 FAISS**, không chỉnh ngưỡng theo tập eval:

| Mô hình ONNX (CPU) | Size | Est. Load | Top-1 | Top-3 | Top-5 | VN T1/T3 | Intl T1/T3 | Unique T1/T3 | Non-Food | False NF | Multi (Slugs) | Blur T1/T3 | Dark T1/T3 | P50 / Mean / P95 (3-crop) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `siglip2-base-384-int8.onnx` | 91.29 MB | 105.34 MB | 30.3% (40/132) | 45.5% (60/132) | 50.8% (67/132) | 28.2% / 44.5% | 40.9% / 50.0% | 31/61 / 41/61 | 100.0% (12/12) | 23 | 0/6 (8/12) | 0/8 / 1/8 | 4/8 / 4/8 | 818.7 / 738.8 / 1119.9 ms |
| **`siglip2-base-384-q4f16.onnx` ★** | **52.66 MB** | **66.71 MB** | **66.7% (88/132)** | **80.3% (106/132)** | **84.1% (111/132)** | **63.6% / 78.2%** | **81.8% / 90.9%** | **50/61 / 56/61** | **100.0% (12/12)** | **2** | **2/6 (10/12)** | **2/8 / 5/8** | **6/8 / 7/8** | **1823.2 / 1702.6 / 2305.5 ms** |

*Ghi chú tốc độ*: Độ trễ P50/Mean/P95 trên đã bao gồm kiểm tra đa món (3 lượt forward pass/ảnh). Lượt forward pass đơn trên CPU mất ~380 ms/ảnh (với WebGPU trên GPU máy tính/điện thoại sẽ nhanh hơn nhiều).
*So sánh Baseline*: **`q4f16` (52.66 MB, 100% client-side)** **vượt Gemini 3.5 Flash-Lite raw** ở cả Top-1 (`66.7%` vs `65.9%`), Top-3 (`80.3%` vs `66.7%`, **+13.6%**), Top-5 (`84.1%` vs `68.2%`), Non-Food (`100%` vs `75%`), và Dark (`6/8` vs `3/8`)!

## 6. Phân tích Escalation cho Hybrid Home GPU (`confidence < 0.60`)

- **Tổng ảnh dưới ngưỡng tin cậy (`< 0.60`)**: **51 / 166 ảnh (30.7%)** → **69.3% ảnh** được giải quyết ngay tại trình duyệt mà không cần gửi ảnh lên server nhà.
- **Tỷ lệ bắt lỗi**: 32 / 44 ảnh đoán sai Top-1 trên `vn_dish + intl_dish` nằm trong nhóm `confidence < 0.60` (**72.7% error recall**).
- **2 ảnh món ăn bị gắn nhầm non-food**: `intl-tacos-1.jpg` (`conf=0.1533`), `intl-ramen-2.jpg` (`conf=0.2504`) — cả 2 đều có `conf < 0.30`, nên Hybrid sẽ tự động đẩy lên RTX 3050 xử lý chính xác!
- **Các cặp nhầm lẫn chính**: `bun-moc -> hu-tieu-nam-vang` (2), `cao-lau -> mi-quang` (2), `bun-oc -> banh-da-cua` (1), `bun-thang -> bun-hen` (1).

## 7. Lệnh tái tạo & kiểm chứng

```bash
VENV="/home/vincent/Bản tải về/foodlens-ai-pwa-v2/.venv/bin"

# 1. Xuất lại prototype float16 zero-leakage từ data/local-refs/
"$VENV/python3" local_ai/export_browser_model.py \
  --model-id google/siglip2-base-patch16-384 \
  --out-dir public/models

# 2. Đánh giá lại file ONNX lượng tử hóa trên 166 ảnh gốc (CPUExecutionProvider)
"$VENV/python3" local_ai/eval_browser_onnx.py \
  --onnx "/home/vincent/Bản tải về/foodlens-ai-pwa-v2/models/browser-onnx/siglip2-base-384-q4f16.onnx" \
  --proto-json public/models/foodlens-prototypes.json \
  --proto-bin public/models/foodlens-prototypes.bin
```

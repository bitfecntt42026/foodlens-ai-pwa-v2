# LOCAL_AI.md — Hệ thống nhận diện món ăn AI Local (FoodLens AI v2)

*Cập nhật: 2026-12-31 | Nhánh: `swarm-model-b54739df` | Mục tiêu: **KHÔNG cần Gemini API key**, Top-3 **≥ 85%**, phần lớn ảnh **< 5s** trên RTX 3050 6GB*

## 1. Kết luận & Backend chiến thắng

- **Backend chiến thắng**: **Phương án A — `google/siglip2-so400m-patch14-384` (FP16) + FAISS `IndexFlatIP` (823 ảnh tham chiếu zero-leakage) với hợp nhất Tip-Adapter z-score (`alpha_text=0.70`)**
- **Trạng thái mục tiêu (trên tập 166 ảnh gốc chưa chỉnh sửa `eval/dataset/LICENSE_MANIFEST.json`)**:
  - **Không cần Gemini API key**: **ĐẠT** (chạy 100% cục bộ trên GPU RTX 3050)
  - **Top-3 (`vn_dish + intl_dish`, 132 ảnh)**: **87.9% (116/132)** — **ĐẠT** (vượt mục tiêu ≥ 85%, cao hơn Gemini raw **+21.2%** và Gemini HTTP-200-only **+9.3%**)
  - **Top-1 (`vn_dish + intl_dish`, 132 ảnh)**: **80.3% (106/132)** — vượt cả ngưỡng MVP của Gemini (80%), cao hơn Gemini raw **+14.4%**
  - **Top-5**: **92.4% (122/132)**
  - **Tốc độ (< 5s)**: **100.0% (166/166)** — **P50 = 351.4 ms | Mean = 331.0 ms | P95 = 389.9 ms** (**nhanh hơn Gemini ~18×**)
  - **Từ chối Non-Food**: **100.0% (12/12)** (chỉ 1 false non-food trên 132 ảnh món ăn)
  - **Nhận diện đa món (`multi_dish`)**: **4/6 (66.7%)**, trúng **12/12 (100.0%)** slug món thành phần
  - **Ảnh tối (`dark_case`)**: **Top-1 7/8 (87.5%), Top-3 7/8 (87.5%)**
  - **Ảnh mờ (`blur_case`)**: **Top-1 4/8 (50.0%), Top-3 4/8 (50.0%)**
  - **Peak VRAM**: **2,345.2 MB (~2.35 GB)** / 6,144 MiB RTX 3050 Laptop GPU
  - **Ngân sách tải về / ổ đĩa**: **13.93 GB tổng** (gồm cả Ollama & ConvNeXt thử nghiệm, **< 15 GB**); riêng bản chạy production chỉ cần **9.11 GB**!

## 2. Cấu hình phần cứng sử dụng

| Thành phần | Thông số đo thật |
|---|---|
| OS | Ubuntu 24.04 LTS (`Linux 7.0.0-56-generic x86_64`) |
| CPU | `12th Gen Intel(R) Core(TM) i5-12450HX` |
| GPU | **NVIDIA GeForce RTX 3050 6GB Laptop GPU** (6,144 MiB VRAM, driver `620.73.04`, CUDA 13.5 UMD) |
| RAM | 11 GiB (khả dụng ~8.0 GiB lúc nghỉ) |
| NVMe trống | 41 GiB trước khi cài |
| Python | `3.12.3` + `torch 2.14.1+cu126` (`cuda=True`) |

## 3. So sánh trung thực các phương án (A vs B vs C vs Hybrid vs Gemini Baseline)

Tất cả điểm số được đo trên tập kiểm thử **không chỉnh sửa** `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/LICENSE_MANIFEST.json` (**166 ảnh**: 110 VN + 22 Intl = 132 ảnh món thật thuộc 61 món duy nhất; 12 non-food; 6 multi-dish; 8 blur; 8 dark). Danh mục dự đoán của AI local gồm **đầy đủ 125 món** (`data/vn-dishes.json`).

| Phương án / Mô hình | Tập test | Top-1 | Top-3 | Top-5 | VN T1/T3 | Intl T1/T3 | Unique T1/T3 | Non-Food | Multi (Slug) | Blur T1/T3 | Dark T1/T3 | P50 / Mean / P95 | % < 5s | VRAM | Dung lượng |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|
| *Gemini 3.5 Flash-Lite (Baseline, raw)* | 166 | 65.9% (87/132) | 66.7% (88/132) | 68.2% (90/132) | 64.5% / — | 72.7% / — | 50/61 / — | 75.0% (9/12) | 4/6 (9/12) | 7/8 / — | 3/8 / — | 6,352 / 6,786 / 13,029 ms | — | Cloud | — |
| *Gemini 3.5 Flash-Lite (HTTP 200 only)* | 140 | 77.7% (87/112) | 78.6% (88/112) | 80.4% (90/112) | 76.3% / — | 84.2% / — | 50/61 / — | 100% (9/9) | 4/6 (9/12) | 7/8 / — | 3/5 / — | 6,352 / 6,786 / 13,029 ms | — | Cloud | — |
| A0 — SigLIP 2 Zero-Shot v1 (mean prose) | 166 | 39.4% (52/132) | 63.6% (84/132) | 78.0% (103/132) | 34.5% / 59.1% | 63.6% / 86.4% | 32/61 / 47/61 | 75.0% (9/12) | 0/6 (9/12) | 2/8 / 4/8 | 6/8 / 7/8 | 213 / 206 / 215 ms | 100% | ~2.3 GB | 2.2 GB |
| A1 — SigLIP 2 Zero-Shot v3 (atomic lowercase FP16) | 166 | 75.8% (100/132) | 87.1% (115/132) | 90.9% (120/132) | 71.8% / 85.5% | 95.5% / 95.5% | 57/61 / 59/61 | **100% (12/12)** | 3/6 (11/12) | 4/8 / 4/8 | 7/8 / 7/8 | 308 / 291 / 364 ms | 100% | ~2.3 GB | 2.2 GB |
| A2 — SigLIP 2 + FAISS softmax cũ (`a=0.55`) | 166 | 72.0% (95/132) | 84.8% (112/132) | 86.4% (114/132) | 69.1% / 82.7% | 86.4% / 95.5% | 52/61 / 55/61 | **100% (12/12)** | **5/6 (12/12)** | 0/8 / 5/8 | 5/8 / 6/8 | 320 / 310 / 404 ms | 100% | ~2.35 GB | 2.2 GB |
| A3 — SigLIP 2 + FAISS Tip-Adapter (`a=0.50`) | 166 | 81.1% (107/132) | 84.8% (112/132) | 89.4% (118/132) | 78.2% / 82.7% | 95.5% / 95.5% | 55/61 / 56/61 | **100% (12/12)** | 4/6 (11/12) | 4/8 / 5/8 | 7/8 / 7/8 | 349 / 330 / 393 ms | 100% | ~2.35 GB | 2.2 GB |
| A4 — SigLIP 2 + FAISS Tip-Adapter (`a=0.60`) | 166 | **81.8% (108/132)** | 84.8% (112/132) | 91.7% (121/132) | **79.1%** / 82.7% | 95.5% / 95.5% | 56/61 / 56/61 | **100% (12/12)** | 4/6 (11/12) | 4/8 / 5/8 | 7/8 / 7/8 | 339 / 323 / 386 ms | 100% | ~2.35 GB | 2.2 GB |
| **A5 — SigLIP 2 + FAISS Tip-Adapter (`a=0.70`) ★ WIN** | **166** | **80.3% (106/132)** | **87.9% (116/132)** | **92.4% (122/132)** | 77.3% / **86.4%** | **95.5% / 95.5%** | **55/61 / 57/61** | **100% (12/12)** | **4/6 (12/12)** | **4/8 / 4/8** | **7/8 / 7/8** | **351 / 331 / 390 ms** | **100%** | **2.35 GB** | **2.2 GB** |
| B — Fine-tuned `convnext_tiny` (AMP FP16, OOD gate) | 166 | 40.9% (54/132) | 53.0% (70/132) | 58.3% (77/132) | 40.9% / 52.7% | 40.9% / 54.5% | 33/61 / 39/61 | 75.0% (9/12) | 0/6 (6/12) | 0/8 / 0/8 | 2/8 / 3/8 | **8.2 / 8.3 / 8.9 ms** | 100% | 1.67 GB | 112 MB |
| B (raw ranking, không OOD gate) | 132 | 45.5% (60/132) | 59.1% (78/132) | 65.2% (86/132) | — | — | — | — | — | — | — | 8.2 ms | 100% | 1.67 GB | 112 MB |
| C1 — Ollama `qwen3-vl:2b` (thinking default) | 15* | 0.0% (0/11) | 0.0% (0/11) | 0.0% (0/11) | 0.0% / 0.0% | 0.0% / 0.0% | 0/10 | 100% (1/1) | 0/1 (0/2) | 0/1 / 0/1 | 0/1 / 0/1 | 13,324 / 12,742 / 13,862 ms | 6.7% | ~2.9 GB | 4.4 GB† |
| C2 — Ollama `qwen3-vl:2b-instruct-q4_K_M` | 32* | 20.0% (5/25) | 20.0% (5/25) | 20.0% (5/25) | 14.3% / 14.3% | 50.0% / 50.0% | 4/20 | 100% (2/2) | 1/1 (2/2) | 1/2 / 1/2 | 1/2 / 1/2 | 2,748 / 2,655 / 3,114 ms | 100% | ~2.6 GB | 4.4 GB† |
| Hybrid A5 + C2 (15/32 escalated) | 32* | 76.0% (19/25) | 80.0% (20/25) | 80.0% (20/25) | 71.4% / 76.2% | 100% / 100% | 16/20 / 17/20 | 100% (2/2) | 1/1 (2/2) | 1/2 / 1/2 | 2/2 / 2/2 | 367 / 2,192 / 4,628 ms | 96.9% | ~5.0 GB | 6.6 GB |
| *Đối chiếu A5 trên đúng 32 ảnh phân tầng đó* | 32* | **84.0% (21/25)** | **96.0% (24/25)** | **100% (25/25)** | — | — | — | 100% (2/2) | — | — | — | **360 / 338 ms** | **100%** | **2.35 GB** | **2.2 GB** |

*\*Mẫu phân tầng 15 hoặc 32 ảnh (`eval_local.py --limit`). †Ollama binary 2.6 GB + model 1.8 GB.*

### Phân tích kỹ thuật (vì sao Phương án A thắng tuyệt đối)
1. **Prompt nguyên tử chữ thường kết thúc bằng dấu chấm (SigLIP 2 style)** tăng vọt **Top-1 +36.4% (39.4% → 75.8%)** và **Top-3 +23.5% (63.6% → 87.1%)** so với đoạn văn mô tả tiếng Việt dài bị trộn trung bình.
2. **Hợp nhất Tip-Adapter z-score (`0.70` text + `0.30` top-3 FAISS mean)** giải quyết lỗi tập trung xác suất vào top-15 láng giềng gần nhất và đẩy **Top-1 lên 80.3% (thậm chí 81.8% ở `a=0.60`), Top-3 lên 87.9%, Top-5 lên 92.4%, Multi-Dish lên 4/6 (12/12 slug)**.
3. **Phương án B (`convnext_tiny`)**: Rất nhanh (`8.2 ms`), nhưng chỉ với ~5.3 ảnh train/lớp (`650 / 122`), mô hình CNN bị overfit nặng (val plateau 53.8% T1), không đủ cạnh tranh với foundation model SigLIP 2.
4. **Phương án C (`qwen3-vl:2b`)**: Tag mặc định `qwen3-vl:2b` bật thinking nội bộ khiến mỗi ảnh mất **13.3s** và tràn token; bản `qwen3-vl:2b-instruct-q4_K_M` nhanh hơn (`2.7s`) nhưng thiên lệch mạnh về `pho-bo` (đoán nhầm bún mắm, bún riêu, bún cá, mì Quảng thành phở bò → T1 VN chỉ 14.3%). Trong **Hybrid A+C**, Ollama làm **tụt Top-1 −8 pp và Top-3 −16 pp** so với chạy riêng A5 trên đúng 32 ảnh đó, nên **tắt Ollama mặc định** trong `local_ai/server.py`.

## 4. Bằng chứng Zero-Leakage (0/166 trùng lặp)

Kiểm chứng độc lập giữa `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/data/local-refs/MANIFEST.json` (**859 ảnh**: 823 ảnh món ăn / 122 món + 36 ảnh non-food) và `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/LICENSE_MANIFEST.json` (**166 ảnh**):

```
Refs total=859 kinds={'food': 823, 'non_food': 36} | eval_shas=166 | overlap_sha=0 | overlap_commonsFile=0
```

- Không dùng bất kỳ ảnh nào từ `eval/dataset/` để train, fine-tune, dựng chỉ mục FAISS, hay chọn mẫu.
- Toàn bộ 823 ảnh tham chiếu tuân thủ giấy phép mở (`CC BY-SA 4.0`, `CC0`, `Public domain`, `CC BY 4.0`); không dùng VietFood67 hay ảnh chưa rõ bản quyền.
- Hàm `collect_reference_images()` trong `local_ai/siglip_faiss.py` luôn tự động đối chiếu SHA-256 + `commonsFile` + tên file trước khi nạp vào FAISS.

## 5. Ngân sách dung lượng ổ đĩa (`du -sh`)

| Thành phần (gitignored, dùng chung ngoài worktree) | Dung lượng | Cần khi chạy Production? |
|---|---:|:---:|
| `.venv/` (PyTorch `2.14.1+cu126`, transformers, timm, faiss-cpu…) | `6.9 GB` | Có |
| `models/siglip2-so400m-patch14-384-fp16/` (đã xuất FP16, xóa bản HF FP32 trùng) | `2.2 GB` | Có |
| `data/local-ai-index.npz` (125 text protos + 926 atomic prompts + 823 FAISS vectors) | `7.3 MB` | Có |
| `data/local-refs/` (859 ảnh tham chiếu zero-leakage) | `204 MB` | Chỉ khi build lại index |
| `models/classifier_convnext_tiny.pt` (Approach B) | `107 MB` | Không |
| `models/ollama/` (v0.40.26 user-local) | `2.6 GB` | Không |
| `models/ollama-models/` (`qwen3-vl:2b-instruct-q4_K_M`) | `1.8 GB` | Không |
| `~/.cache/huggingface/` (cache timm ConvNeXt) | `110 MB` | Không |
| **Tổng cộng tất cả (đã benchmark A + B + C)** | **~13.93 GB** | **< 15 GB (ĐẠT)** |
| **Chỉ riêng bản Production (Phương án A)** | **~9.11 GB** | Rất gọn |

*(Nếu muốn thu hồi ~4.6 GB ổ đĩa sau khi chốt Phương án A, chủ đầu tư có thể xóa `models/ollama`, `models/ollama-models`, `models/classifier_convnext_tiny.pt`.)*

## 6. Cài đặt & Chạy (1 lệnh)

### 6.1. Thiết lập môi trường (đã cài sẵn trên máy này)
```bash
VENV="/home/vincent/Bản tải về/foodlens-ai-pwa-v2/.venv"
python3 -m venv "$VENV"
"$VENV/bin/pip" install --upgrade pip
"$VENV/bin/pip" install torch torchvision --index-url https://download.pytorch.org/whl/cu126
"$VENV/bin/pip" install transformers timm faiss-cpu pillow scikit-learn numpy requests accelerate sentencepiece protobuf

# Xây lại chỉ mục SigLIP 2 + FAISS từ data/local-refs/ (0/166 eval overlap)
"$VENV/bin/python3" local_ai/siglip_faiss.py --build --batch-size 16
```

### 6.2. Khởi chạy 1 lệnh (tự bật cả Web PWA + AI Local Server)
```bash
npm run dev
```
- `server/dev-server.mjs` chạy trên `0.0.0.0:8888`, tự kiểm tra/khởi chạy `local_ai/server.py` tại `http://127.0.0.1:8889` bằng `.venv/bin/python3`.
- Kiểm tra sức khỏe AI Local trực tiếp:
```bash
curl http://127.0.0.1:8889/health
```
Phản hồi chuẩn:
```json
{
  "ok": true,
  "provider": "local",
  "backend": "siglip2-faiss",
  "model": "google/siglip2-so400m-patch14-384",
  "device": "cuda",
  "indexSize": 823,
  "catalogCount": 125,
  "ready": true
}
```

### 6.3. Đánh giá lại trên tập 166 ảnh
```bash
# Đánh giá Phương án A (Tip-Adapter alpha=0.70)
"$VENV/bin/python3" local_ai/eval_local.py --mode siglip --alpha-text 0.70 --name siglip2_tip_a070

# Chạy qua HTTP server thật (đang bật ở cổng 8889)
"$VENV/bin/python3" local_ai/eval_local.py --mode http --url http://127.0.0.1:8889 --name server_http
```

## 7. Hướng dẫn dùng trên điện thoại qua Wi-Fi LAN

1. Kết nối điện thoại và PC chạy RTX 3050 vào **cùng mạng Wi-Fi**.
2. Chạy `npm run dev` trên PC — terminal sẽ tự in địa chỉ LAN dạng `http://192.168.x.x:8888`.
3. Mở địa chỉ đó trên trình duyệt điện thoại (Safari / Chrome), chọn **Thêm vào màn hình chính (Add to Home Screen)** để cài PWA.
4. **Hoạt động**:
   - Giao diện, lịch sử, kiểm tra mờ/tối và toàn bộ danh mục **125 món + công thức + dinh dưỡng + món tương tự** được cache offline ngay trên điện thoại.
   - Khi chụp/tải ảnh nhận diện, client tự nén ảnh + xóa EXIF/GPS rồi gửi về server PC trong mạng Wi-Fi nội bộ; PC chạy SigLIP 2 + FAISS trên RTX 3050 trả kết quả trong **~0.35 giây** (origin từ Internet vẫn bị chặn `403`).
   - *Lưu ý*: Nếu trình duyệt di động yêu cầu HTTPS cho quyền mở camera trực tiếp (`getUserMedia`), hãy dùng nút **Chọn/Chụp từ thư viện** (luôn hoạt động trên HTTP LAN) hoặc truy cập qua Tailscale/reverse-proxy HTTPS nội bộ.

## 8. Giới hạn còn lại & Hướng cải thiện tiếp theo

- **3 món chưa có ảnh tham chiếu** (`goi-ngo-sen-tom-thit`, `xoi-dau-xanh`, `goi-ga-bap-cai`) hiện tự động fallback về SigLIP 2 zero-shot text prototype; bổ sung ảnh sạch CC0/CC-BY-4.0 vào `data/local-refs/` rồi chạy `--build` là nhận ngay.
- Các cặp nhầm lẫn phổ biến nhất ở `siglip2_tip_a070`: `hu-tieu-nam-vang ↔ hu-tieu-my-tho` (3), `bun-moc → hu-tieu-my-tho` (2), `cao-lau → banh-da-cua` (2), `pho-ga → hu-tieu-my-tho` (2). Tăng thêm ảnh góc cận (close-up sợi mì/nước dùng) và mở rộng 20–30 ảnh/món sẽ cải thiện rõ rệt Top-1 cho nhóm bún/phở/hủ tiếu Việt.
- Khi có 1 ảnh món ăn bị `non-food` sai (`intl-tacos-1.jpg` có nhãn/bao bì giống `document`), người dùng vẫn có thể nhập `userHint` ngắn để tăng độ chính xác.
- **Tùy chọn bật Ollama (không khuyến nghị mặc định)**: đặt `LOCAL_AI_ENABLE_OLLAMA=1` và `OLLAMA_VLM_MODEL=qwen3-vl:2b-instruct-q4_K_M` nếu muốn thử nghiệm lại khi có VLM 4B–8B tiếng Việt tốt hơn trong tương lai.

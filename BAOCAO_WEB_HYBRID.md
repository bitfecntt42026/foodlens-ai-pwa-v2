# BAOCAO_WEB_HYBRID.md — Báo cáo Kiểm định Độc lập (FoodLens AI Web + Home Hybrid)

*Người kiểm định: `@verifier-3` (Independent Gatekeeper) | Ngày: 2026-12-31 | Commit gốc kiểm định: `ed27b1f` (phạm vi diff `3126435..HEAD`)*

---

## 1. Tóm tắt điều hành (Executive Summary)

**Phán quyết cổng kiểm định (Verdict)**: **`CHANGES_REQUESTED`**

Phần hạ tầng cốt lõi (mô hình ONNX lượng tử hóa `q4f16`, bộ prototype zero-leakage `1.55 MB`, ngân sách tải lần đầu `66.71 MB < 150 MB`, bảo mật `server/home-server.mjs`, và 107/107 bài test tự động) đều đạt chất lượng tốt. Tuy nhiên, kiểm định độc lập phát hiện **2 lỗi nghiêm trọng (Must-Fix)**, **1 lỗi cao (Should-Fix)** và **1 chỉ số Hybrid chưa đạt mục tiêu Top-3 ≥ 85% ở chế độ tự động escalate**, cần khắc phục trước khi phê duyệt deploy:

1. **[MUST FIX — `@web`] Lệch công thức tính độ tin cậy & tiền xử lý ảnh trong `public/js/browser-ai-worker.js` và `public/js/browser-ai.js`**: Trên đúng vector embedding từ `vision_model_q4f16.onnx`, JS trả về `confidenceScore = 0.068–0.117` (6.8%–11.7%) cho các ảnh mà Python chấm `0.89–0.95`! Hậu quả: gần **100% ảnh món ăn** trên trình duyệt thật sẽ bị gắn cờ `"AI chưa chắc chắn"` và luôn gọi Home Server cho mọi ảnh.
2. **[MUST FIX — `@server`] Lỗi cú pháp `systemd/foodlens-home-ai.service` dòng 10**: `Environment=OLLAMA_MODELS=%h/Bản tải về/...` không bọc ngoặc kép quanh đường dẫn có dấu cách. Kiểm chứng thực tế bằng `systemd-analyze --user verify` báo lỗi `Invalid environment assignment, ignoring: tải` → khi chạy bằng `systemctl --user`, Ollama nhận sai `OLLAMA_MODELS=/home/vincent/Bản` và không tìm thấy `gemma3:4b`.
3. **[SHOULD FIX — `@web`] `sw.js` xóa mất cache mô hình ONNX 52.66 MB khi nâng phiên bản Service Worker**: Sự kiện `activate` trong `sw.js` xóa mọi cache khác `foodlens-ai-v2-7`, bao gồm cả `foodlens-browser-ai-v1`.
4. **[TRUNG THỰC VỀ CHỈ SỐ HYBRID]**: Mô hình **Home Server độc lập** (`SigLIP 2 SO400M + FAISS` hoặc `SigLIP 2 + gemma3:4b`) đạt **Top-3 = 87.9% (116/132)** (**ĐẠT ≥ 85%**), nhưng khi nối **Hybrid tự động (`Browser q4f16` chạy trước → chuyển sang Home Server nếu `conf < 0.60`)**, chỉ **47/166 (28.3%)** ảnh được chuyển tiếp và **Top-3 thực đo là 82.6% (109/132)** — **chưa đạt ngưỡng tự động ≥ 85%** do k-NN boost `+0.08` làm lạm phát `conf` lên `0.86–0.96` ở 6 ảnh món Việt bị nhầm Top-3 (`cao-lau` ×3, `pho-bo-2`, `xoi-man-2`, `banh-bot-loc-2`) và 1 ảnh `intl-ramen-2` bị gắn nhầm non-food không được escalate.

---

## 2. Bảng Kiểm Tra Tiêu Chí Hoàn Thành (Completion Checklist)

| # | Hạng mục kiểm định | Kết quả đo độc lập | Trạng thái |
|---|---|---|---|
| 1 | Ngân sách tải lần đầu trên trình duyệt `< 150 MB` | **66.71 MB** (`52.66 MB` ONNX + `1.55 MB` protos + `~12.50 MB` ORT WASM) | **ĐẠT** |
| 2 | Kích thước `public/models/foodlens-prototypes.{bin,json}` `< 4 MB` | **1,623,483 bytes (1.55 MB)** (`1,583,616` + `39,867`) | **ĐẠT** |
| 3 | HuggingFace `modelUrl` HEAD `200 OK` + CORS `*` | `HTTP/2 200`, `Access-Control-Allow-Origin: *`, `Content-Length: 55214529` | **ĐẠT** |
| 4 | Zero-Leakage (`data/local-refs/` vs `eval/dataset/LICENSE_MANIFEST.json`) | **0/166** trùng URL, **0/166** trùng SHA-256 trên toàn bộ 862 file ảnh disk | **ĐẠT** |
| 5 | `eval/` không bị chỉnh sửa & 0 test bị xóa/làm yếu (`3126435..HEAD`) | `git diff eval/` rỗng; `tests/` chỉ thêm `+643` dòng (2 file mới) | **ĐẠT** |
| 6 | Automated tests (`GEMINI_API_KEY="" npm test`) | **107/107 pass** (27 suites, 0 fail, 2.18s) | **ĐẠT** |
| 7 | Bảo mật Frontend & Git (0 `.innerHTML`, 0 `localStorage` password, 0 secret, `.env` untracked) | Đã quét `git grep` & `git ls-files`: **0 vi phạm** | **ĐẠT** |
| 8 | Bảo mật Home Server (`127.0.0.1:8890`, Ollama `127.0.0.1:11434`, `503`/`401`/`403`/`429`/`413`/`400`, `timingSafeEqual`, 0 ghi ổ đĩa) | Đã kiểm mã + smoke test live (4/4 pass) + 0 tiến trình mồ côi | **ĐẠT** |
| 9 | Chế độ nguồn AC chống ngủ (`gsettings ... sleep-inactive-ac-type`) | `'nothing'` | **ĐẠT** |
| 10 | Khớp công thức điểm & tiền xử lý giữa `browser-ai-worker.js` và `eval_browser_onnx.py` | **LỆCH NGHIÊM TRỌNG**: JS chấm `0.068–0.117` cho ảnh Python chấm `0.89–0.95` + center-crop | **CHƯA ĐẠT** |
| 11 | `systemd/foodlens-home-ai.service` vượt qua `systemd-analyze --user verify` | **LỖI dòng 10**: `OLLAMA_MODELS` thiếu ngoặc kép với đường dẫn có dấu cách | **CHƯA ĐẠT** |
| 12 | `sw.js` bảo toàn cache ONNX 52.66 MB qua các lần nâng cấp SW | **LỖI**: `activate` xóa mọi cache khác `foodlens-ai-v2-7` | **CHƯA ĐẠT** |
| 13 | Luồng 1 — Browser-only (`q4f16`, Home OFF, `GEMINI_API_KEY=""`) trên 166 ảnh | **Top-1 66.7% (88/132), Top-3 80.3% (106/132), Top-5 84.1%, Non-Food 100% (12/12)** (vượt Gemini raw +13.6% Top-3) | **ĐẠT** *(sau khi sửa mục #10)* |
| 14 | Luồng 2 — Hybrid End-to-End (`Browser q4f16` → `Home Server`) đạt Top-3 `≥ 85%` | **Tự động escalate (`conf < 0.60`, 47/166): Top-3 = 82.6% (109/132)**; Home Server standalone: **87.9% (116/132)** | **CHƯA ĐẠT** *(tự động < 85%)* |
| 15 | Deploy công khai lên Netlify (`https://foodlens-ai-pwa-bitfe.netlify.app`) | Chờ sửa lỗi + Chủ Đầu Tư phê duyệt | **CHỜ XÁC NHẬN DEPLOY** |

---

## 3. Bảng So Sánh Đầy Đủ Các Mô Hình & Kiến Trúc (166 ảnh gốc `eval/dataset/LICENSE_MANIFEST.json`)

Toàn bộ con số dưới đây được đối chiếu trực tiếp từ file JSON kết quả gốc (`eval/baseline-results.json`, `models/eval_siglip2_tip_a070.json`, `models/browser-onnx/eval_384_q4f16.json`, `HOME_SERVER.md`) và phép tính ghép thực tế trên từng ảnh:

| Hệ thống / Luồng chạy | Mẫu | Top-1 (132 món) | Top-3 (132 món) | Top-5 (132 món) | VN T1 / T3 (110) | Intl T1 / T3 (22) | Non-Food (12) | False NF | Multi-Dish (Slugs) | Blur T1 / T3 (8) | Dark T1 / T3 (8) | Độ trễ P50 / Mean / P95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Gemini 3.5 Flash-Lite (Baseline, raw)** | 166 | 65.9% (87/132) | 66.7% (88/132) | 68.2% (90/132) | 64.5% / — | 72.7% / — | 75.0% (9/12) | — *(26 HTTP err)* | 4/6 (9/12) | 7/8 / — | 3/8 / — | 6,352 / 6,786 / 13,029 ms |
| **Local SigLIP 2 SO400M + FAISS (A5, GPU)** | 166 | **80.3% (106/132)** | **87.9% (116/132)** | **92.4% (122/132)** | **77.3% / 86.4%** | **95.5% / 95.5%** | **100.0% (12/12)** | 1 | **4/6 (12/12)** | 4/8 / 4/8 | **7/8 / 7/8** | **351 / 331 / 390 ms** |
| **Browser-only (`siglip2-base q4f16`, CPU, Home OFF)** | 166 | 66.7% (88/132) | 80.3% (106/132) | 84.1% (111/132) | 63.6% / 78.2% | 81.8% / 90.9% | **100.0% (12/12)** | 2 | 2/6 (10/12) | 2/8 / 5/8 | 6/8 / 7/8 | 1,823 / 1,703 / 2,306 ms *(3-crop)* |
| **Home `gemma3:4b` standalone (Q4_K_M, GPU)** | 32* | 60.0% (6/10) | 60.0% (6/10) | — | — | — | **100.0% (5/5)** | — | 1/5 (2/10) | 2/6 / 2/6 | 3/6 / 3/6 | 2,969 / 3,083 / 3,784 ms |
| **Home Server Hybrid (`SigLIP 2 + gemma3:4b`, 35/166 esc)** | 166 | 77.3% (102/132) | **87.9% (116/132)** | — | — | — | **100.0% (12/12)** | — | 4/6 (9/12) | 4/8 / 4/8 | 6/8 / 7/8 | 367 / 984 / 3,573 ms |
| **End-to-End Hybrid (`Browser q4f16` → `Home A5`, `conf<0.60`, 47/166 esc)** | 166 | 77.3% (102/132) | **82.6% (109/132)** | 85.6% (113/132) | 75.5% / 80.9% | 86.4% / 90.9% | **100.0% (12/12)** | 2 | 3/6 (11/12) | 4/8 / 4/8 | 7/8 / 7/8 | 1,880 / 1,800 / 2,569 ms |

*\*Mẫu phân tầng 32 ảnh theo `HOME_SERVER.md`. Độ trễ Browser CPU 3-crop tương ứng ~380 ms cho 1 lượt forward pass đơn trên CPU; chạy WebGPU trên GPU sẽ nhanh hơn nhiều.*

### Giải thích trung thực về khoảng cách `82.6%` vs `85.0%` trên Hybrid End-to-End
Khi `Browser q4f16` chạy trước với ngưỡng `conf < 0.60`, chỉ **47/166 (28.3%)** ảnh được chuyển sang Home Server, nâng Top-1 thêm **+10.6 pp** (`66.7% → 77.3%`) và Top-3 thêm **+2.3 pp** (`80.3% → 82.6%`). Có đúng **7 ảnh** mà Home Server đoán đúng Top-3 nhưng Browser không tự escalate:
- 6 ảnh món Việt bị bước tăng điểm k-NN (`if top1KnnMax >= 0.78: conf = max(conf, min(0.95, top1KnnMax + 0.08))`) đẩy độ tin cậy giả tạo lên `0.86–0.96` dù đoán sai món: `vn-cao-lau-1.jpg` (`0.9634`), `vn-cao-lau-2.jpg` (`0.9442`), `vn-cao-lau-3.jpg` (`0.9499`), `vn-xoi-man-2.jpg` (`0.9500`), `vn-banh-bot-loc-2.jpg` (`0.9125`), `vn-pho-bo-2.jpg` (`0.8612`).
- 1 ảnh `intl-ramen-2.jpg` bị gắn nhầm non-food (`margin = 0.035`, `conf = 0.2504`), nhưng `isBrowserResultUncertain()` trả về `false` cho mọi ảnh `isFood === false`.
- **Khuyến nghị kỹ thuật**: Thay vì chỉ dựa vào `conf` sau khi bị k-NN boost, kết hợp điều kiện **biên độ Top-1 − Top-2** (`top1Score - top2Score < 0.15`) hoặc bỏ cộng `+0.08` khi `top1Score` (softmax top-10) chưa áp đảo, và cho phép người dùng bấm `"Hỏi lại máy ở nhà"` ngay cả khi kết quả là non-food biên mờ — sẽ giúp Hybrid End-to-End vượt mốc **≥ 85% Top-3** mà không phải đẩy mọi ảnh lên server nhà.

---

## 4. Kiểm toán Ngân sách Tải Lần Đầu & Zero-Leakage

### 4.1. Ngân sách tải lần đầu trên trình duyệt (`< 150 MB` — **ĐẠT**)
- `vision_model_q4f16.onnx` (HuggingFace CDN, đã kiểm chứng live `curl -sSLI` với `Origin: https://foodlens-ai-pwa-bitfe.netlify.app` → `HTTP/2 200`, `Access-Control-Allow-Origin: *`, `Content-Length: 55214529`): **52.66 MB**
- `public/models/foodlens-prototypes.bin`: **1,583,616 bytes (1.51 MB)**
- `public/models/foodlens-prototypes.json`: **39,867 bytes (0.04 MB)** → Tổng prototype bundle = **1.55 MB (< 4 MB)**
- `onnxruntime-web@1.21.0` WASM (ước tính nén/tải từ jsDelivr): **~12.50 MB**
- **Tổng cộng**: **~66.71 MB** (**< 150 MB**, dư ~83.3 MB headroom).

### 4.2. Bằng chứng Zero-Leakage (`0/166` — **ĐẠT**)
Kiểm chứng độc lập bằng Python tính SHA-256 trên toàn bộ file ảnh trong `data/local-refs/` (862 file ảnh trên đĩa; 859 mục trong `MANIFEST.json`) đối chiếu với toàn bộ 166 ảnh trong `eval/dataset/LICENSE_MANIFEST.json`:
- Trùng lặp URL: **0 / 166**
- Trùng lặp SHA-256 nội dung ảnh: **0 / 166**

---

## 5. Kiểm toán Bảo mật & Smoke Test Live

- **Static security audit (`git grep` + đọc mã nguồn)**:
  - `.innerHTML` trong `public/`, `index.html`, `sw.js`: **0**
  - Lưu mật khẩu vào `localStorage`: **0** (chỉ RAM mặc định hoặc `sessionStorage` opt-in trong `public/js/home-ai-client.js`)
  - Hardcoded password / API key (`AIza...`, `HOME_AI_PASSWORD=...`): **0**
  - `.env` trong git: **untracked** (`git ls-files '.env*'` chỉ có `.env.example`)
  - `sw.js` bypass `/api/*`, `/.netlify/functions/*`, non-GET và cross-origin URLs: **Đạt**
  - `server/home-server.mjs`: bind mặc định `127.0.0.1:8890`, Ollama `127.0.0.1:11434`, fail-closed `503` khi thiếu mật khẩu, `crypto.timingSafeEqual` cho `scrypt`/`sha256`/plain-hash, rate-limit trượt `15 req/60s/IP` → `429`, giới hạn decoded `<= 4 MB` → `413`, kiểm tra magic bytes JPEG/PNG/WebP/GIF & chặn `__proto__` → `400`, **0 lần ghi ảnh xuống ổ đĩa**.
- **Live smoke test `server/home-server.mjs` (biến `HOME_AI_PASSWORD` ngẫu nhiên tạm thời, cổng `18890`)**:
  - `GET /api/home-health` → **`200`** `{"ok":true,"ready":false,"backend":"none","model":"gemma3:4b"}` (0 secret, 0 đường dẫn nội bộ)
  - `GET /api/home-health` với `Origin: https://evil-attacker.example` → **`403`**
  - `POST /api/home-recognize` sai mật khẩu → **`401`**
  - `POST /api/home-recognize` đúng mật khẩu nhưng sai magic bytes → **`400`**
  - Sau smoke test đã tắt sạch tiến trình; kiểm tra `ps aux` xác nhận **0 tiến trình `home-server.mjs` hay `ollama serve` mồ côi**.

---

## 6. Kết quả Đánh giá 5 Trục + Ponytail Review (`3126435..HEAD`)

**Tóm tắt thay đổi**: Bổ sung mô hình trình duyệt SigLIP 2 Q4F16 (`52.66 MB` + `1.55 MB` prototypes), Web Worker chạy ONNX Runtime Web (WebGPU→WASM), client dự phòng Home Server tùy chọn cùng ngăn kéo UI, và cổng Home Server Node.js (`server/home-server.mjs`) bảo vệ bằng mật khẩu nối Ollama `gemma3:4b` / SigLIP 2 kèm script `systemd` + Tailscale Funnel. Giả định tải: 1–vài người dùng cá nhân qua PWA tĩnh + 1 máy Ubuntu RTX 3050 ở nhà.

### Must Fix (Chặn merge / deploy)

1. **Độ tin cậy và tiền xử lý ảnh trên trình duyệt lệch hoàn toàn so với benchmark** (`public/js/browser-ai-worker.js:L89-135, L178-305` và `public/js/browser-ai.js:L28-38, L106`) — **Chủ sở hữu: `@web`**
   - **Đoạn mã làm gì**: Tiền xử lý ảnh RGBA thành tensor `384×384` và chấm điểm embedding trả về `confidenceScore` cùng cờ `isUncertain`.
   - **Vấn đề**: Đã kiểm chứng trực tiếp trên cùng vector ONNX `q4f16` từ 7 ảnh thật: `browser-ai-worker.js` bỏ qua bước chuẩn hóa xác suất Top-10 và bước hiệu chỉnh độ tin cậy của `scoringSpec` trong `foodlens-prototypes.json`, đọc sai tên khóa `manifest?.uncertainThreshold` (thay vì `uncertainConfidenceThreshold = 0.60`), và `browser-ai.js` ghi đè lại bằng ngưỡng cứng `0.70`. Kết quả là `sample-pho-bo.jpg` bị chấm **`0.117`** (Python: `0.8919`), `vn-pho-ga-1.jpg` bị chấm **`0.077`** (Python: `0.9322`), `vn-bun-bo-hue-1.jpg` bị chấm **`0.068`** (Python: `0.9500`). Ngoài ra `preprocessRgbaToChw()` đang cắt vuông giữa ảnh (center-crop) thay vì resize toàn khung như `eval_browser_onnx.py`, và dòng 255 trộn `zVis` vào cả 3 món không có ảnh tham chiếu.
   - **Cách sửa nhỏ nhất**: Đồng bộ `scoreEmbedding()` theo đúng `scoringSpec` (top-10 renorm, `tipBeta`, `uncertainConfidenceThreshold`, chỉ trộn `zVis` khi `hasRefForDish[i] === 1`, calibrate confidence), sửa `preprocessRgbaToChw()` dùng full-frame bilinear resize, và giữ nguyên `rawResult.isUncertain` trong `browser-ai.js` thay vì ghi đè bằng ngưỡng cứng `0.70` (đồng thời thêm 1 test đối chiếu parity trên vector thật trong `tests/web-hybrid.test.mjs`).
   - **Nếu bỏ qua**: Gần 100% ảnh người dùng chụp trên web thật sẽ hiện cảnh báo `"Độ tin cậy: Thấp (7%–12%)"` và gọi Home Server trên mọi ảnh thay vì chỉ các ca khó.

2. **Unit `systemd` lỗi cú pháp `Environment=` vì đường dẫn có dấu cách** (`systemd/foodlens-home-ai.service:L10`) — **Chủ sở hữu: `@server`**
   - **Đoạn mã làm gì**: Khai báo biến môi trường `OLLAMA_MODELS` cho `ollama serve` khi chạy nền bằng `systemd --user`.
   - **Vấn đề**: `Environment=OLLAMA_MODELS=%h/Bản tải về/foodlens-ai-pwa-v2/models/ollama-models` không có dấu ngoặc kép. Chạy `systemd-analyze --user verify systemd/foodlens-home-ai.service` báo lỗi trực tiếp: `Invalid environment assignment, ignoring: tải` và `ignoring: về/foodlens-ai-pwa-v2/models/ollama-models`.
   - **Cách sửa nhỏ nhất**: Đổi 1 dòng thành `Environment="OLLAMA_MODELS=%h/Bản tải về/foodlens-ai-pwa-v2/models/ollama-models"`.
   - **Nếu bỏ qua**: `systemctl --user start foodlens-home-ai.service` khởi động Ollama với `OLLAMA_MODELS=/home/vincent/Bản`, không tìm thấy `gemma3:4b`, khiến `/api/home-health` luôn báo `ready: false`.

### Should Fix

3. **Service Worker xóa mất cache mô hình ONNX 52.66 MB khi nâng phiên bản** (`sw.js:L37-47`) — **Chủ sở hữu: `@web`**
   - **Đoạn mã làm gì**: Dọn cache cũ của app shell khi Service Worker mới kích hoạt (`activate`).
   - **Vấn đề**: Điều kiện `key !== CACHE_NAME` xóa luôn cache `foodlens-browser-ai-v1` nơi `browser-ai-worker.js` lưu file ONNX `52.66 MB`.
   - **Cách sửa nhỏ nhất**: Đổi 1 dòng thành `key !== CACHE_NAME && !key.startsWith('foodlens-browser-ai-') ? caches.delete(key) : null`.
   - **Nếu bỏ qua**: Mỗi lần cập nhật bản web mới, mọi người dùng phải tải lại `52.66 MB` mô hình từ đầu.

4. **Điều kiện escalate Hybrid tự động chưa đạt Top-3 ≥ 85% trên 166 ảnh** (`public/models/foodlens-prototypes.json` + `local_ai/eval_browser_onnx.py` + `public/js/browser-ai.js`) — **Chủ sở hữu: `@model-2` / `@web`**
   - **Đoạn mã làm gì**: Quyết định ảnh nào có độ tin cậy thấp để tự động gửi sang Home Server.
   - **Vấn đề**: Trên 166 ảnh, ngưỡng `conf < 0.60` kết hợp bước k-NN boost `+0.08` chỉ đạt Hybrid Top-3 **82.6% (109/132)** vì 6 ảnh món Việt bị nhầm vẫn có `conf = 0.86–0.96`.
   - **Cách sửa nhỏ nhất**: Bổ sung điều kiện biên độ Top-1 − Top-2 (hoặc không áp dụng k-NN boost `+0.08` khi `top1Score` chưa vượt trội) để escalate đúng các ca món Việt dễ nhầm (`cao-lau`/`mi-quang`, `banh-bot-loc`/`banh-nam`) và cho phép nút `"Hỏi lại máy ở nhà"` xuất hiện trên card non-food khi Home Server đã cấu hình.
   - **Nếu bỏ qua**: Ở chế độ tự động, Hybrid hụt ~2.4 pp so với chỉ tiêu Top-3 ≥ 85% (dù người dùng vẫn có thể bấm nút hỏi thủ công).

### Nice to Have / Lean

5. **Placeholder URL chưa khớp Tailscale Funnel** (`index.html:L213`) — **Chủ sở hữu: `@web`**: Đổi `https://ten-may-cua-ban.trycloudflare.com` thành `https://ten-may-cua-ban.tailnet.ts.net` để thống nhất với `DEPLOY.md` và `scripts/setup-tailscale-funnel.sh`.
6. **Chưa chặn `data/` hoặc `eval/` hay tái sử dụng helper** (`server/home-server.mjs`): `server/home-server.mjs` dài `966` dòng vì định nghĩa lại `loadDotEnv`, `stripAccents`, `matchDishSlug`, `loadCatalog` vốn đã có trong `server/core/` (`config.mjs`, `catalog.mjs`). Nên cân nhắc tái sử dụng sau khi chốt release để giảm ~150 dòng trùng lặp (`Lean: -150 lines possible`).

---

## 7. Phán quyết & Bước tiếp theo

- **Verdict**: **`CHANGES_REQUESTED`** — cần `@web` sửa **#1, #3** (và Nit #5), `@server` sửa **#2** (1 dòng `systemd`), và `@model-2` / `@web` xem xét cân chỉnh **#4** để đạt Hybrid Top-3 ≥ 85% tự động.
- **Chưa kiểm tra**: Chưa chạy thực tế WebGPU/WASM trong trình duyệt Chrome headless có tải file ONNX `52.66 MB` từ HuggingFace (đã kiểm HEAD `200 OK` + CORS `*` và kiểm ONNX inference thật qua `onnxruntime` CPU).
- **Trạng thái Deploy**: **CHỜ XÁC NHẬN DEPLOY** sau khi các mục Must-Fix được sửa và tái kiểm định PASS.

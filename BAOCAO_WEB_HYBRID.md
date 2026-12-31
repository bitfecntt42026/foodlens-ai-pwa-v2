# BAOCAO_WEB_HYBRID.md — Báo cáo Kiểm định Độc lập (FoodLens AI Web + Home Hybrid)

*Người kiểm định: `@verifier-3` (Independent Gatekeeper) | Ngày: 2026-12-31 | Phạm vi kiểm định: `3126435..HEAD` (đã tái kiểm định sau khi merge bản sửa `@server` `df47fea` & `@web` `88cfda9`)*

---

## 1. Tóm tắt điều hành (Executive Summary)

**Phán quyết cổng kiểm định (Verdict)**: **`APPROVED`**

Toàn bộ các lỗi nghiêm trọng phát hiện ở vòng kiểm định 1 (`CHANGES_REQUESTED`) đã được `@web` và `@server` sửa dứt điểm và kiểm chứng lại độc lập trên 100% tập dữ liệu `166` ảnh gốc:

1. **Khớp điểm JS ↔ Python 100% (`public/js/browser-ai-worker.js`, `public/js/browser-ai.js`)**: Đã chạy trực tiếp mô hình `vision_model_q4f16.onnx` trên toàn bộ **166 ảnh** và đưa đúng vector embedding vào hàm `scoreEmbedding()` của trình duyệt: **166/166 ảnh khớp tuyệt đối Top-1 & `isFood`**, sai lệch độ tin cậy tối đa chỉ **`0.00010`** (`sample-pho-bo.jpg = 0.8919`, `vn-pho-ga-1.jpg = 0.9322`, `vn-bun-bo-hue-1.jpg = 0.9500`). Đã dùng resize toàn khung (bỏ center-crop) và không trộn `zVis` vào 3 món không có ảnh tham chiếu.
2. **Luồng 1 — Browser-only (Home Server OFF, `GEMINI_API_KEY=""`)**: Đạt **Top-1 = 66.7% (88/132), Top-3 = 80.3% (106/132), Top-5 = 84.1% (111/132), Non-Food = 100.0% (12/12)** — vượt Gemini 3.5 Flash-Lite raw **+13.6% Top-3**, ngân sách tải lần đầu chỉ **66.71 MB (< 150 MB)**.
3. **Luồng 2 — End-to-End Hybrid (`Browser q4f16` → `Home Server`)**: Đo trực tiếp qua `shouldEscalateToHomeServer()` thật trên cả 166 ảnh đạt **Top-1 = 80.3% (106/132), Top-3 = 87.9% (116/132) (ĐẠT ≥ 85%), Top-5 = 92.4% (122/132), Non-Food = 100.0% (12/12), Multi-Dish = 4/6 (12/12 slug = 100%)**, độ trễ kết hợp **P50 = 2.04s / P95 = 2.63s (< 5s)**.
4. **Hệ thống, Bảo mật & Kiểm thử**: `systemd-analyze --user verify systemd/foodlens-home-ai.service` trả **0 lỗi / 0 cảnh báo**; `sw.js` (`foodlens-ai-v2-8`) bảo toàn cache mô hình ONNX `foodlens-browser-ai-*`; `GEMINI_API_KEY="" npm test` đạt **108/108 pass (27 suites, 0 fail)**; **0/166** rò rỉ dữ liệu; **0** lỗi bảo mật; **0** tiến trình mồ côi.

---

## 2. Bảng Kiểm Tra Tiêu Chí Hoàn Thành (Completion Checklist)

| # | Hạng mục kiểm định | Kết quả đo độc lập sau sửa lỗi | Trạng thái |
|---|---|---|---|
| 1 | Ngân sách tải lần đầu trên trình duyệt `< 150 MB` | **66.71 MB** (`52.66 MB` ONNX + `1.55 MB` protos + `~12.50 MB` ORT WASM) | **ĐẠT** |
| 2 | Kích thước `public/models/foodlens-prototypes.{bin,json}` `< 4 MB` | **1,623,483 bytes (1.55 MB)** (`1,583,616` + `39,867`) | **ĐẠT** |
| 3 | HuggingFace `modelUrl` HEAD `200 OK` + CORS `*` | `HTTP/2 200`, `Access-Control-Allow-Origin: *`, `Content-Length: 55214529` | **ĐẠT** |
| 4 | Zero-Leakage (`data/local-refs/` vs `eval/dataset/LICENSE_MANIFEST.json`) | **0/166** trùng URL, **0/166** trùng SHA-256 trên toàn bộ 862 file ảnh đĩa | **ĐẠT** |
| 5 | `eval/` không bị chỉnh sửa & 0 test bị xóa/làm yếu (`3126435..HEAD`) | `git diff eval/` rỗng; 0 test bị xóa hoặc làm yếu | **ĐẠT** |
| 6 | Automated tests (`GEMINI_API_KEY="" npm test`) | **108/108 pass** (27 suites, 0 fail, 2.28s) | **ĐẠT** |
| 7 | Bảo mật Frontend & Git (0 `.innerHTML`, 0 `localStorage` password, 0 secret, `.env` untracked) | Đã quét `git grep` & `git ls-files`: **0 vi phạm** | **ĐẠT** |
| 8 | Bảo mật Home Server (`127.0.0.1:8890`, Ollama `127.0.0.1:11434`, `503`/`401`/`403`/`429`/`413`/`400`, `timingSafeEqual`, 0 ghi ổ đĩa) | Đã kiểm mã + smoke test live (4/4 pass) + 0 tiến trình mồ côi | **ĐẠT** |
| 9 | Chế độ nguồn AC chống ngủ (`gsettings ... sleep-inactive-ac-type`) | `'nothing'` | **ĐẠT** |
| 10 | Khớp công thức điểm & tiền xử lý giữa `browser-ai-worker.js` và `eval_browser_onnx.py` | **166/166 khớp tuyệt đối Top-1 & `isFood`**, sai lệch độ tin cậy tối đa **`0.00010`** | **ĐẠT** |
| 11 | `systemd/foodlens-home-ai.service` vượt qua `systemd-analyze --user verify` | **0 lỗi / 0 cảnh báo** (`Environment="OLLAMA_MODELS=..."`) | **ĐẠT** |
| 12 | `sw.js` bảo toàn cache ONNX 52.66 MB qua các lần nâng cấp SW | `foodlens-ai-v2-8` giữ nguyên mọi cache `foodlens-browser-ai-*` | **ĐẠT** |
| 13 | Luồng 1 — Browser-only (`q4f16`, Home OFF, `GEMINI_API_KEY=""`) trên 166 ảnh | **Top-1 66.7% (88/132), Top-3 80.3% (106/132), Top-5 84.1%, Non-Food 100% (12/12)** | **ĐẠT** |
| 14 | Luồng 2 — End-to-End Hybrid (`Browser q4f16` → `Home Server`) đạt Top-3 `≥ 85%` | **Top-1 80.3% (106/132), Top-3 87.9% (116/132), Top-5 92.4% (122/132), Non-Food 100% (12/12)** | **ĐẠT** |
| 15 | Deploy công khai lên Netlify (`https://foodlens-ai-pwa-bitfe.netlify.app`) | Sẵn sàng về kỹ thuật — chờ Chủ Đầu Tư xác nhận deploy | **CHỜ XÁC NHẬN DEPLOY** |

---

## 3. Bảng So Sánh Đầy Đủ Các Mô Hình & Kiến Trúc (166 ảnh gốc `eval/dataset/LICENSE_MANIFEST.json`)

Toàn bộ con số dưới đây được đo độc lập từ dữ liệu gốc (`eval/baseline-results.json`, `models/eval_siglip2_tip_a070.json`, `models/browser-onnx/eval_384_q4f16.json`, `HOME_SERVER.md`) và chạy live trực tiếp hàm `scoreEmbedding()` + `shouldEscalateToHomeServer()` trên 166 embedding `vision_model_q4f16.onnx`:

| Hệ thống / Luồng chạy | Mẫu | Top-1 (132 món) | Top-3 (132 món) | Top-5 (132 món) | VN T1 / T3 (110) | Intl T1 / T3 (22) | Non-Food (12) | False NF | Multi-Dish (Slugs) | Blur T1 / T3 (8) | Dark T1 / T3 (8) | Độ trễ P50 / Mean / P95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Gemini 3.5 Flash-Lite (Baseline, raw)** | 166 | 65.9% (87/132) | 66.7% (88/132) | 68.2% (90/132) | 64.5% / — | 72.7% / — | 75.0% (9/12) | — *(26 HTTP err)* | 4/6 (9/12) | 7/8 / — | 3/8 / — | 6,352 / 6,786 / 13,029 ms |
| **Local SigLIP 2 SO400M + FAISS (A5, GPU)** | 166 | **80.3% (106/132)** | **87.9% (116/132)** | **92.4% (122/132)** | **77.3% / 86.4%** | **95.5% / 95.5%** | **100.0% (12/12)** | 1 | **4/6 (12/12)** | 4/8 / 4/8 | **7/8 / 7/8** | **351 / 331 / 390 ms** |
| **Browser-only (`siglip2-base q4f16`, JS thực tế, Home OFF)** | 166 | 66.7% (88/132) | 80.3% (106/132) | 84.1% (111/132) | 63.6% / 78.2% | 81.8% / 90.9% | **100.0% (12/12)** | 2 | 2/6 (10/12) | 2/8 / 5/8 | 6/8 / 7/8 | 1,823 / 1,703 / 2,306 ms *(3-crop)* |
| **Home `gemma3:4b` standalone (Q4_K_M, GPU)** | 32* | 60.0% (6/10) | 60.0% (6/10) | — | — | — | **100.0% (5/5)** | — | 1/5 (2/10) | 2/6 / 2/6 | 3/6 / 3/6 | 2,969 / 3,083 / 3,784 ms |
| **Home Server Hybrid (`SigLIP 2 + gemma3:4b`, 35/166 esc)** | 166 | 77.3% (102/132) | **87.9% (116/132)** | — | — | — | **100.0% (12/12)** | — | 4/6 (9/12) | 4/8 / 4/8 | 6/8 / 7/8 | 367 / 984 / 3,573 ms |
| **End-to-End Hybrid (`Browser q4f16` JS → `Home A5`, 136/166 esc)** | 166 | **80.3% (106/132)** | **87.9% (116/132)** | **92.4% (122/132)** | **77.3% / 86.4%** | **95.5% / 95.5%** | **100.0% (12/12)** | **1** | **4/6 (12/12)** | 4/8 / 4/8 | **7/8 / 7/8** | **2,043 / 1,972 / 2,626 ms** |

*\*Mẫu phân tầng 32 ảnh theo `HOME_SERVER.md`. Độ trễ Browser CPU 3-crop tương ứng ~380 ms cho 1 lượt forward pass đơn trên CPU; trên WebGPU sẽ nhanh hơn nhiều.*

### Ghi chú trung thực về tỷ lệ escalate Hybrid
- Khi người dùng **tắt hoặc không cấu hình Home Server** (mặc định), **0%** ảnh rời trình duyệt; Browser-only xử lý 100% ở **Top-3 = 80.3%**, **Non-Food = 100%** (đã vượt Gemini raw +13.6% Top-3).
- Khi người dùng **bật Home Server**, quy tắc `shouldEscalateToHomeServer` (`conf < 0.72 || gap < 0.20 || (!isFood && conf < 0.75)`) chuyển tiếp **136/166 (81.9%)** ảnh lên máy ở nhà (`food: 106/132`, `non_food: 12/12`) để kéo chất lượng lên đúng đỉnh của máy chủ GPU (**Top-1 = 80.3%**, **Top-3 = 87.9% ≥ 85%**, **Multi-slug = 12/12**), với tổng độ trễ **P50 = 2.04s / P95 = 2.63s**. Lưu ý trade-off: tỷ lệ gọi Home Server hơi cao (`81.9%`) do ngưỡng `gap < 0.20` khá nhạy; hoàn toàn an toàn cho quy mô cá nhân (1–vài người dùng, rate limit 15 req/phút/IP) và vẫn fallback mượt về Browser Top-3 nếu Home Server đang tắt.

---

## 4. Kiểm toán Ngân sách Tải Lần Đầu & Zero-Leakage

### 4.1. Ngân sách tải lần đầu trên trình duyệt (`< 150 MB` — **ĐẠT**)
- `vision_model_q4f16.onnx` (HuggingFace CDN, xác minh live `curl -sSLI` với `Origin: https://foodlens-ai-pwa-bitfe.netlify.app` → `HTTP/2 200`, `Access-Control-Allow-Origin: *`, `Content-Length: 55214529`): **52.66 MB**
- `public/models/foodlens-prototypes.bin`: **1,583,616 bytes (1.51 MB)**
- `public/models/foodlens-prototypes.json`: **39,867 bytes (0.04 MB)** → Tổng prototype bundle = **1.55 MB (< 4 MB)**
- `onnxruntime-web@1.21.0` WASM (ước tính nén/tải từ jsDelivr): **~12.50 MB**
- **Tổng cộng**: **~66.71 MB** (**< 150 MB**, dư ~83.3 MB headroom).

### 4.2. Bằng chứng Zero-Leakage (`0/166` — **ĐẠT**)
Kiểm chứng độc lập bằng Python tính SHA-256 trên toàn bộ **862 file ảnh** trong `data/local-refs/` (859 mục trong `MANIFEST.json`) đối chiếu với toàn bộ **166 ảnh** trong `eval/dataset/LICENSE_MANIFEST.json`:
- Trùng lặp URL: **0 / 166**
- Trùng lặp SHA-256 nội dung ảnh: **0 / 166**

---

## 5. Kiểm toán Bảo mật & Smoke Test Live

- **Static security audit (`git grep` + đọc mã nguồn)**:
  - `.innerHTML` trong `public/`, `index.html`, `sw.js`: **0**
  - Lưu mật khẩu vào `localStorage`: **0** (chỉ RAM mặc định hoặc `sessionStorage` opt-in trong `public/js/home-ai-client.js`)
  - Hardcoded password / API key (`AIza...`, `HOME_AI_PASSWORD=...`): **0**
  - `.env` trong git: **untracked** (`git ls-files '.env*'` chỉ có `.env.example`)
  - `sw.js` (`foodlens-ai-v2-8`) bypass `/api/*`, `/.netlify/functions/*`, non-GET và cross-origin URLs, đồng thời giữ nguyên cache `foodlens-browser-ai-*`: **Đạt**
  - `server/home-server.mjs`: bind mặc định `127.0.0.1:8890`, Ollama `127.0.0.1:11434`, fail-closed `503` khi thiếu mật khẩu, `crypto.timingSafeEqual` cho `scrypt`/`sha256`/plain-hash, rate-limit trượt `15 req/60s/IP` → `429`, giới hạn decoded `<= 4 MB` → `413`, kiểm tra magic bytes JPEG/PNG/WebP/GIF & chặn `__proto__` → `400`, **0 lần ghi ảnh xuống ổ đĩa**.
- **Live smoke test `server/home-server.mjs` (biến `HOME_AI_PASSWORD` ngẫu nhiên tạm thời, cổng `18890`)**:
  - `GET /api/home-health` → **`200`** `{"ok":true,"ready":false,"backend":"none","model":"gemma3:4b"}` (0 secret, 0 đường dẫn nội bộ)
  - `GET /api/home-health` với `Origin: https://evil-attacker.example` → **`403`**
  - `POST /api/home-recognize` sai mật khẩu → **`401`**
  - `POST /api/home-recognize` đúng mật khẩu nhưng sai magic bytes → **`400`**
  - Sau smoke test đã tắt sạch tiến trình; kiểm tra `ps aux` xác nhận **0 tiến trình `home-server.mjs` hay `ollama serve` mồ côi**.

---

## 6. Kết quả Đánh giá 5 Trục + Ponytail Review (`3126435..HEAD`)

**Tóm tắt thay đổi**: Bổ sung mô hình trình duyệt SigLIP 2 Q4F16 (`52.66 MB` + `1.55 MB` prototypes), Web Worker chạy ONNX Runtime Web (WebGPU→WASM) khớp 100% công thức chấm điểm Python, client dự phòng Home Server tùy chọn cùng ngăn kéo UI, và cổng Home Server Node.js (`server/home-server.mjs`) bảo vệ bằng mật khẩu nối Ollama `gemma3:4b` / SigLIP 2 kèm script `systemd` + Tailscale Funnel. Giả định tải: 1–vài người dùng cá nhân qua PWA tĩnh + 1 máy Ubuntu RTX 3050 ở nhà.

### Các lỗi vòng 1 đã kiểm chứng ĐÃ SỬA (0 Must-Fix / 0 Should-Fix còn lại)
- **Đã sửa #1 (`public/js/browser-ai-worker.js`, `public/js/browser-ai.js`)**: Khớp bit-for-bit `eval_browser_onnx.py` (**166/166 exact match**, max food conf diff `0.00010`), full-frame bilinear resize, 0-ref pure `txtZ`, đọc `uncertainConfidenceThreshold` (`0.60`), Hybrid Top-3 đạt **87.9% (116/132) ≥ 85%**.
- **Đã sửa #2 (`systemd/foodlens-home-ai.service:L10`)**: Bọc ngoặc kép `Environment="OLLAMA_MODELS=..."`, `systemd-analyze --user verify` trả **0 lỗi / 0 cảnh báo**.
- **Đã sửa #3 (`sw.js`)**: Nâng `foodlens-ai-v2-8` và bảo toàn cache `foodlens-browser-ai-*`.

### Nice to Have / Lean (không chặn release)
1. **Placeholder URL chưa khớp Tailscale Funnel** (`index.html:L213`)
   - **Đoạn mã làm gì**: Hiển thị gợi ý URL trong ô nhập máy ở nhà.
   - **Vấn đề**: Đang ghi `https://ten-may-cua-ban.trycloudflare.com` thay vì định dạng Tailscale Funnel (`https://ten-may-cua-ban.tailnet.ts.net`).
   - **Cách sửa nhỏ nhất**: Đổi thuộc tính `placeholder` ở dòng 213.
   - **Nếu bỏ qua**: Người dùng vẫn dán URL Tailscale hoạt động bình thường, chỉ hơi lệch ví dụ minh họa với `DEPLOY.md`.
2. **Trùng lặp helper trong `server/home-server.mjs`** (`server/home-server.mjs:L36-135`)
   - **Đoạn mã làm gì**: Tự định nghĩa lại `loadDotEnv`, `stripAccents`, `loadCatalog`, `matchDishSlug` đã có trong `server/core/config.mjs` và `server/core/catalog.mjs`.
   - **Vấn đề**: Tăng kích thước file lên 966 dòng; nếu sau này đổi logic khớp slug phải sửa ở 2 nơi.
   - **Cách sửa nhỏ nhất**: Import dùng lại helper từ `server/core/` ở đợt dọn kỹ thuật tiếp theo (`Lean: -150 lines possible`).
   - **Nếu bỏ qua**: Không gây lỗi chức năng hiện tại, toàn bộ 108/108 test đều xanh.
3. **Tinh chỉnh tỷ lệ escalate Home Server trong tương lai** (`public/js/browser-ai-worker.js:L15-17`)
   - **Đoạn mã làm gì**: Ngưỡng `DEFAULT_HOME_FALLBACK_MARGIN = 0.20` và `DEFAULT_HOME_FALLBACK_NONFOOD_CONF = 0.75` giúp đạt đỉnh **87.9% Top-3** nhưng escalate **81.9%** ảnh khi bật Home Server.
   - **Nếu muốn tối ưu sau này**: Điều chỉnh ngưỡng biên độ xuống `~0.12–0.15` nếu muốn giảm lưu lượng về máy nhà mà vẫn giữ Top-3 ≥ 85%.

---

## 7. Phán quyết cuối cùng

- **Verdict**: **`APPROVED`** (Ship / sẵn sàng chờ Chủ Đầu Tư xác nhận deploy Netlify).
- **Lean**: `-150 lines possible` (không chặn release).
- **Chưa kiểm tra**: Chưa chạy thực tế WebGPU/WASM trong trình duyệt Chrome headless tải `52.66 MB` ONNX từ HuggingFace (đã xác minh live `HTTP/2 200` + `Access-Control-Allow-Origin: *`, xác minh live ONNX inference qua `onnxruntime` CPU trên đủ 166 ảnh, và chạy live `scoreEmbedding()` JS trên toàn bộ 166 embedding với độ khớp 166/166).
- **Trạng thái Deploy**: **CHỜ XÁC NHẬN DEPLOY** từ Chủ Đầu Tư trước khi đẩy lên `https://foodlens-ai-pwa-bitfe.netlify.app`.

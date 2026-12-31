# BAOCAO_LOCAL.md — Kiểm chứng độc lập & Đánh giá di cư AI Local (FoodLens AI v2)

- **Người kiểm chứng**: `@verifier-2` (Independent Local AI Gatekeeper & Benchmarker)
- **Nhánh / commit được kiểm chứng**: `swarm-verifier-2-fbf80604` tại commit `1619ed4` (`feat/local-ai` HEAD sau khi merge `@app` `ab886e0`, `@data-2` `b3ceac6`, và `@model` `1619ed4`; phạm vi diff `eb03a1d..1619ed4`)
- **Ngày đo**: `2026-12-31`
- **Điều kiện chạy**: **`GEMINI_API_KEY=""`** (tắt hoàn toàn Gemini API, 0 lượt gọi cloud), phần cứng thật **NVIDIA GeForce RTX 3050 6GB Laptop GPU** (`6.144 MiB VRAM`)
- **Tập test cố định**: `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/LICENSE_MANIFEST.json` (**166 ảnh / 61 món**, 0 thay đổi so với `eb03a1d`)

---

## 1. Tóm tắt điều hành

**Phán quyết độc lập: `CHANGES_REQUESTED` — 3/4 tiêu chí lớn đã ĐẠT vượt mục tiêu; CHƯA ĐẠT Tiêu chí 1 do phát hiện 1 lỗi `Critical` (runtime `ReferenceError`) ở frontend `public/js/app.js:243` thuộc `@app`.**

- **`@model` (AI Local Engine & Benchmark) — ĐẠT xuất sắc**:
  - Chạy kiểm chứng độc lập toàn bộ **166/166 ảnh** qua HTTP tới `local_ai/server.py` (với `GEMINI_API_KEY=""`) khớp **100% chính xác từng chữ số** với `LOCAL_AI.md`:
    - **Top-3 (`vn_dish + intl_dish`)**: **87,9% (116/132)** — vượt ngưỡng **≥ 85%**, cao hơn Gemini raw **+21,2 pp** và Gemini HTTP-200-only **+9,3 pp**.
    - **Top-1**: **80,3% (106/132)** — vượt cả Gemini HTTP-200-only (`77,7%`, +2,6 pp) và Gemini raw (`65,9%`, +14,4 pp); **Top-5**: **92,4% (122/132)**; **`uniqueDishesCorrect`**: **55/61** (Top-3: **57/61**).
    - **Tốc độ**: **100,0% (166/166) dưới 5 giây** — server **P50 = 258,0 ms | Mean = 244,9 ms | P95 = 274,8 ms** (HTTP wall-time P50 = **261,8 ms**, tổng 166 ảnh chỉ mất **41,4 s**, nhanh hơn **~24,5×** so với Gemini baseline `6.352 ms`).
    - **Non-Food**: **100,0% (12/12)** (chỉ 1 false non-food: `intl-tacos-1.jpg`). **Multi-Dish**: **4/6** (`12/12` slug). **Dark**: **7/8**. **Blur**: **4/8**.
    - **Peak VRAM tiến trình AI**: **2.444 MiB (~2,39 GiB)** / `6.144 MiB`.
- **`@data-2` (Zero-Leakage & Bản quyền dữ liệu) — ĐẠT 100%**:
  - Kiểm chứng độc lập **0 / 166** trùng lặp giữa `data/local-refs/MANIFEST.json` (**859 ảnh**: 823 món ăn / 122 món + 36 non-food) và `eval/dataset/LICENSE_MANIFEST.json` (**166 ảnh**) trên cả `sha256`, `commonsFile` chuẩn hóa, và mọi tham chiếu `File:` trong `sourceUrl`.
  - 100% giấy phép thương mại mở (`CC BY-SA 4.0`, `CC0`, `Public domain`, `CC BY 4.0`); tổng ổ đĩa **~13,92 GB** (< giới hạn 20 GB; bản production chỉ **~9,11 GB**).
- **`@app` (Tích hợp Local-First, LAN & Frontend) — CẦN SỬA 1 LỖI CRITICAL**:
  - Backend API (`dev-server.mjs`, `recognizer.mjs`, `local-ai-client.mjs`, `security.mjs`, `config.mjs`) và `npm test` (**87/87 pass, 22 suites**) hoạt động rất tốt: khởi động 1 lệnh sẵn sàng sau **6 giây**, tắt `SIGTERM` dọn sạch tiến trình con Python (0 tiến trình GPU mồ côi), chặn origin ngoài `403`, cho phép LAN RFC1918, chặn `model` từ client `400`.
  - **LỖI CHẶN MERGE (Critical — `@app`)**: Trong [public/js/app.js](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/public/js/app.js#L238-L246), hàm `selectDishBySlug(slug, { previewSrc = '' } = {})` chứa khối kiểm tra `if (useGrounding && ...)` bị dán nhầm từ `runAnalysis`, nhưng biến `useGrounding` **không tồn tại trong phạm vi hàm hay module**. Mọi thao tác bấm chọn món trong Danh mục 125 món, bấm món tương tự, bấm gợi ý phân biệt món, hoặc bấm ảnh mẫu khi offline/đang khởi động đều **văng `ReferenceError: useGrounding is not defined` ngay lập tức**.

---

## 2. Bảng kiểm tiêu chí hoàn thành

| # | Tiêu chí hoàn thành | Ngưỡng yêu cầu | Kết quả đo độc lập (`@verifier-2`) | Trạng thái |
|---|---|---|---|---|
| 1a | Chạy hoàn toàn không cần `GEMINI_API_KEY` | `GEMINI_API_KEY=""` hoạt động đầy đủ | `hasGeminiKey: false`, `provider: "local"`, 0 gọi Gemini, 166/166 HTTP 200 | **ĐẠT** |
| 1b | Bộ kiểm thử tự động `npm test` | 100% pass (87/87), không xóa/làm yếu test | **87/87 pass** (22 suites, 0 fail, 0 skip) với `GEMINI_API_KEY=""` | **ĐẠT** |
| 1c | Không còn lỗi Critical / High | **0** Critical/High | **1 lỗi Critical** (`public/js/app.js:243` — `ReferenceError: useGrounding is not defined` thuộc `@app`) | **CHƯA ĐẠT** |
| 2 | Độ chính xác Top-3 trên tập 166 ảnh gốc | **≥ 85%** (`vn_dish + intl_dish`, 132 ảnh) | **87,9% (116/132)** *(Top-1: 80,3%, Top-5: 92,4%)* | **ĐẠT** |
| 3 | Tốc độ nhận diện phần lớn ảnh < 5 giây | Đa số ảnh **< 5s** | **100,0% (166/166) < 5s** — Server P50 **258,0 ms**, Mean **244,9 ms**, P95 **274,8 ms** (HTTP wall P50 **261,8 ms**) | **ĐẠT** |
| 4a | Khởi chạy 1 lệnh (`npm run dev`) & tắt sạch | Tự bật PWA + `local_ai/server.py`, 0 tiến trình mồ côi | Sẵn sàng sau **6 s**; `SIGTERM` dọn sạch cả Node & Python GPU (0 compute app) | **ĐẠT** |
| 4b | Tài liệu `LOCAL_AI.md` có bảng so sánh A/B/C | Đủ A/B/C + cài đặt + Wi-Fi LAN + khớp số đo thật | Có đầy đủ A0–A5, B, C1–C2, Hybrid A+C; số liệu A5 khớp 100% đo độc lập | **ĐẠT** |
| 4c | Zero-Leakage & ngân sách ổ đĩa | **0/166** overlap; **< 20 GB** | **0/166** overlap (`sha256`, `commonsFile`, `sourceUrl File:`); tổng **~13,92 GB** | **ĐẠT** |

---

## 3. Bảng so sánh Trước / Sau (Gemini Baseline vs Local A/B/C vs Đo độc lập)

Tất cả số đo đánh giá trên đúng tập test cố định **166 ảnh** (`eval/dataset/LICENSE_MANIFEST.json`: 110 VN + 22 Intl = 132 ảnh món thật / 61 món; 12 non-food; 6 multi-dish; 8 blur; 8 dark).

| Mô hình / Lượt chạy | Ảnh | Top-1 | Top-3 | Top-5 | VN T1 / T3 | Intl T1 / T3 | Unique T1 (T3) | Non-Food | Multi (Slug) | Blur T1/T3 | Dark T1/T3 | P50 / Mean / P95 | % < 5s | VRAM |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| *Gemini 3.5 Flash-Lite (Baseline Raw, `BASELINE.md`)* | 166 | 65,9% (87/132) | 66,7% (88/132) | 68,2% (90/132) | 64,5% / — | 72,7% / — | 50/61 | 75,0% (9/12) | 4/6 (9/12) | 7/8 / — | 3/8 / — | 6.352 / 6.786 / 13.029 ms | — | Cloud |
| *Gemini 3.5 Flash-Lite (HTTP 200 only, `BASELINE.md`)* | 140 | 77,7% (87/112) | 78,6% (88/112) | 80,4% (90/112) | 76,3% / — | 84,2% / — | 50/61 | 100% (9/9) | 4/6 (9/12) | 7/8 / — | 3/5 / — | 6.352 / 6.786 / 13.029 ms | — | Cloud |
| *Gemini v2 tối ưu (Run 3 `140dc4c`, `BAOCAO.md`)* | 143* | 72,0% (95/132) | 88,6% (117/132) | 89,4% (118/132) | 71,8% / — | 72,7% / — | 54/61 | 100% (11/11) | — *(429)* | — *(429)* | — *(429)* | 3.804 / 4.351 / 8.997 ms | — | Cloud |
| Local B — `convnext_tiny` FP16 (`LOCAL_AI.md`) | 166 | 40,9% (54/132) | 53,0% (70/132) | 58,3% (77/132) | 40,9% / 52,7% | 40,9% / 54,5% | 33/61 (39) | 75,0% (9/12) | 0/6 (6/12) | 0/8 / 0/8 | 2/8 / 3/8 | 8,2 / 8,3 / 8,9 ms | 100% | 1,67 GB |
| Local C2 — Ollama `qwen3-vl:2b-instruct` (`LOCAL_AI.md`) | 32† | 20,0% (5/25) | 20,0% (5/25) | 20,0% (5/25) | 14,3% / 14,3% | 50,0% / 50,0% | 4/20 | 100% (2/2) | 1/1 (2/2) | 1/2 / 1/2 | 1/2 / 1/2 | 2.748 / 2.655 / 3.114 ms | 100% | ~2,6 GB |
| Hybrid A5 + C2 (`LOCAL_AI.md`) | 32† | 76,0% (19/25) | 80,0% (20/25) | 80,0% (20/25) | 71,4% / 76,2% | 100% / 100% | 16/20 (17) | 100% (2/2) | 1/1 (2/2) | 1/2 / 1/2 | 2/2 / 2/2 | 367 / 2.192 / 4.628 ms | 96,9% | ~5,0 GB |
| Local A5 — SigLIP 2 + FAISS Tip `a=0.70` (`LOCAL_AI.md`) | 166 | 80,3% (106/132) | 87,9% (116/132) | 92,4% (122/132) | 77,3% / 86,4% | 95,5% / 95,5% | 55/61 (57) | 100% (12/12) | 4/6 (12/12) | 4/8 / 4/8 | 7/8 / 7/8 | 351,4 / 331,0 / 389,9 ms | 100% | 2,35 GB |
| **Đo độc lập `@verifier-2` (HTTP live, `GEMINI_API_KEY=""`)** | **166** | **80,3% (106/132)** | **87,9% (116/132)** | **92,4% (122/132)** | **77,3% / 86,4%** | **95,5% / 95,5%** | **55/61 (57)** | **100% (12/12)** | **4/6 (12/12)** | **4/8 / 4/8** | **7/8 / 7/8** | **258,0 / 244,9 / 274,8 ms** *(wall: 261,8 / 248,6 / 279,5 ms)* | **100% (166/166)** | **2,39 GiB** (`2.444 MiB`) |

*\*Run 3 gặp 23 lỗi HTTP 429 hết hạn mức ngày. †Mẫu phân tầng 32 ảnh trong `LOCAL_AI.md`.*
*Ghi chú về đối chiếu độ trễ*: Lượt chạy độc lập qua `local_ai/server.py` (được khởi chạy từ `dev-server.mjs`) đạt **P50 = 258,0 ms** (nhanh hơn cả mức `351,4 ms` ghi trong `LOCAL_AI.md`, không có tải nền khác tranh GPU), tổng thời gian thực hiện cả 166 ảnh chỉ **41,4 giây**, chi phí API **$0,00**. Các cặp nhầm lẫn lớn nhất khớp hoàn toàn với `LOCAL_AI.md`: `hu-tieu-nam-vang → hu-tieu-my-tho` (3), `bun-moc → hu-tieu-my-tho` (2), `cao-lau → banh-da-cua` (2), `pho-ga → hu-tieu-my-tho` (2), và 1 ảnh món ăn bị gắn non-food (`intl-tacos-1.jpg`).

---

## 4. Bằng chứng Zero-Leakage & Ngân sách ổ đĩa

### 4.1. Kiểm chứng độc lập Zero-Leakage (`0 / 166`)
Đối chiếu trực tiếp `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/data/local-refs/MANIFEST.json` (**859 ảnh**: `823` food / 122 món + `36` non-food) với `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/LICENSE_MANIFEST.json` (**166 ảnh**):

| Phép đối chiếu độc lập | Số mục trong tập eval | Số mục trong tập refs | Số trùng lặp |
|---|---:|---:|---:|
| `sha256` | 166 | 859 | **0 / 166** |
| `commonsFile` chuẩn hóa (`unquote`, bỏ `File:`, `_`→space, lowercase) | 141 | 859 | **0 / 166** |
| Tên `File:` trích từ `sourceUrl` | 145 | 859 | **0 / 166** |
| Tổng hợp mọi tham chiếu tên file (`commonsFile ∪ sourceUrl File:`) | 145 | 859 | **0 / 166** |

Phân bố giấy phép 859 ảnh `data/local-refs/`: `CC BY-SA 4.0` (**472**), `CC0` (**180**), `Public domain` (**167**), `CC BY 4.0` (**40**) — **0** ảnh VietFood67 / Food-101 / NC / ND.

### 4.2. Kiểm chứng độc lập dung lượng ổ đĩa (`du -sh`)

| Thành phần (gitignored) | Đo thật (`du -sh`) | Đối chiếu `LOCAL_AI.md` | Cần cho Production? |
|---|---:|---:|:---:|
| `.venv/` | `6,9G` | `6.9 GB` | Có |
| `models/siglip2-so400m-patch14-384-fp16/` | `2,2G` | `2.2 GB` | Có |
| `data/local-ai-index.npz` | `7,3M` | `7.3 MB` | Có |
| `data/local-refs/` | `204M` | `204 MB` | Chỉ khi build lại index |
| `models/classifier_convnext_tiny.pt` | `107M` | `107 MB` | Không |
| `models/ollama/` | `2,6G` | `2.6 GB` | Không |
| `models/ollama-models/` | `1,8G` | `1.8 GB` | Không |
| `~/.cache/huggingface/` | `110M` | `110 MB` | Không |
| **Tổng cộng thực tế trên đĩa** | **~13,92 GB** | `~13.93 GB` | **< 20 GB (ĐẠT)** |
| **Chỉ bản Production (Phương án A)** | **~9,11 GB** | `~9.11 GB` | Rất gọn |

---

## 5. Kiểm chứng Khởi chạy 1 lệnh E2E & Wi-Fi LAN (`GEMINI_API_KEY=""`)

Lệnh kiểm chứng:
```bash
GEMINI_API_KEY="" PORT=18888 LOCAL_AI_URL="http://127.0.0.1:18889" node server/dev-server.mjs
```

| Hạng mục kiểm thử thực tế | Kết quả đo thật | Trạng thái |
|---|---|---|
| Khởi chạy 1 lệnh & tự spawn `local_ai/server.py` | Sẵn sàng sau **6 giây** (SigLIP 2 FP16 CUDA tải trong **2,3 s**); tự in URL Wi-Fi LAN `http://192.168.100.223:18888` | **ĐẠT** |
| `GET /api/health` | `200 OK`, `provider: "local"`, `hasGeminiKey: false` (không bị `.env` ghi đè khi env rỗng), `localAi.ready: true`, `backend: "siglip2-faiss"`, `device: "cuda"`, `indexSize: 823`, `catalogCount: 125` | **ĐẠT** |
| `POST /api/analyze` — ảnh đồ ăn (`assets/pho-bo.jpg`) | `200 OK`, `provider: "local"`, `matchedSlug: "pho-bo"`, `dishName: "Phở Bò"`, `460 kcal`, đủ công thức (`>= 3` bước), 5 nguyên liệu, 4 `similarDishes`, `estimatedCostUsd: 0`, `latencyMs: 258` | **ĐẠT** |
| `POST /api/analyze` — ảnh phi đồ ăn (`nonfood-laptop-1.jpg`) | `200 OK`, `provider: "local"`, `isFood: false`, `calories: 0`, `similarDishes: []`, lý do rõ ràng bằng tiếng Việt | **ĐẠT** |
| `POST /api/analyze` — ảnh đa món (`multi-pho-bo__banh-mi.jpg`) | `200 OK`, `isMultiDish: true`, `calories: 930` (460 + 470), 2 mục (`pho-bo`, `banh-mi`) được bù dinh dưỡng đầy đủ từ catalog | **ĐẠT** |
| Bảo mật Origin ngoại lai (`Origin: https://evil.example.com`) | `403 ORIGIN_NOT_ALLOWED` | **ĐẠT** |
| Wi-Fi LAN RFC1918 (`Origin: http://192.168.1.50:18888`) | `200 OK` (được phép; trả về exact cache hit `cached: true`) | **ĐẠT** |
| Client gửi `model: "foo"` | `400 MODEL_OVERRIDE_NOT_ALLOWED` | **ĐẠT** |
| `useGrounding: true` ở chế độ pure local | `400 GROUNDING_UNAVAILABLE_LOCAL` | **ĐẠT** |
| Tắt tiến trình (`SIGTERM` tới `dev-server.mjs`) | `NODE_ALIVE=NO`, 0 tiến trình `local_ai/server.py` còn chạy, `nvidia-smi` compute apps trống, VRAM hạ từ `2.842 MiB` về `392 MiB` | **ĐẠT** |

---

## 6. Kết quả Review 5 trục (`code-review-and-quality`) & `ponytail-review`

**Phạm vi**: `eb03a1d..1619ed4` (19 file, `+5.689 / −595` dòng).

### 6.1. Kiểm tra biên bảo mật & tính toàn vẹn kiểm thử
| Hạng mục | Bằng chứng kiểm tra | Kết quả |
|---|---|---|
| Origin `403` + RFC1918 LAN cùng port | [security.mjs](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/server/core/security.mjs#L47-L115), test + live E2E | **ĐẠT** |
| Rate-limit sliding-window `429`, LRU bounded (2.000 mục) | [security.mjs](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/server/core/security.mjs#L142-L194) | **ĐẠT** |
| Chặn `model` từ client `400`, >4 MB `413`, magic bytes `400` | [security.mjs](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/server/core/security.mjs#L230-L350) + [server.py](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/local_ai/server.py#L46-L240) | **ĐẠT** |
| 0 `.innerHTML` toàn frontend | `grep` sạch 100% trên `public/` và `index.html` + unit test bất biến | **ĐẠT** |
| `.env` untracked & 0 khóa thật trong git | `git ls-files .env .env.*` chỉ có `.env.example`; `grep` chỉ thấy khóa giả trong `tests/security.test.mjs:100` | **ĐẠT** |
| Không sửa `eval/**`, không xóa/làm yếu test vs `eb03a1d` | `git diff eb03a1d..HEAD -- eval/` rỗng; `tests/analyzer-api.test.mjs` chỉ thêm `RECOGNIZER_PROVIDER: 'gemini'`; tổng test tăng **75 → 87** (`87/87 pass`) | **ĐẠT** |

### 6.2. Ponytail & 5-Axis Review Findings

**What this change does:** Chuyển kiến trúc nhận diện món ăn mặc định sang Local AI (`RECOGNIZER_PROVIDER=local`) với backend Python `SigLIP 2 + FAISS` chạy trên GPU cục bộ (`local_ai/server.py`, `siglip_faiss.py`), bổ sung bộ xây dựng ảnh tham chiếu zero-leakage (`scripts/build-local-refs.mjs`), cho phép điện thoại kết nối qua Wi-Fi LAN RFC1918, và tự khởi chạy 1 lệnh qua `npm run dev` mà không cần `GEMINI_API_KEY`.

#### Must fix (Chặn merge — Critical)

1. **Critical (`@app`): Crash `ReferenceError: useGrounding is not defined` khi chọn bất kỳ món nào từ danh mục / món tương tự / ảnh mẫu** ([public/js/app.js:L238-L246](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/public/js/app.js#L238-L246))
   - **What this is:** `selectDishBySlug(slug, { previewSrc = '' } = {})` tải chi tiết một món ăn từ danh mục local khi người dùng bấm kết quả tìm kiếm (`app.js:487`), bấm món tương tự / chip phân biệt món (`app.js:417`), hoặc bấm ảnh mẫu khi offline / Local AI đang khởi động (`app.js:300, 308, 318`).
   - **Problem:** Khối guard `if (useGrounding && !(hasGemini && (provider === 'gemini' || provider === 'hybrid')))` bị sao chép nhầm từ `runAnalysis` (dòng `324–330`) vào đầu `selectDishBySlug`, nhưng `useGrounding` không phải tham số của `selectDishBySlug` và không khai báo ở cấp module. Gọi `selectDishBySlug` luôn ném `ReferenceError: useGrounding is not defined`.
   - **Fix:** Xóa 7 dòng `240–246` khỏi `selectDishBySlug` trong `public/js/app.js` (giữ nguyên guard đúng chỗ ở `runAnalysis:324–330`), và thêm unit test kiểm tra `selectDishBySlug` không tham chiếu biến chưa khai báo.
   - **If we skip it:** Toàn bộ tính năng tra cứu Danh mục 125 món, bấm xem món tương tự, chọn ứng viên khi món khó phân biệt và bấm ảnh mẫu ở chế độ ngoại tuyến bị hỏng hoàn toàn trên trình duyệt thật.

#### Should fix (Nên sửa trong đợt chỉnh của `@app`)

2. **Service Worker chưa nâng `CACHE_NAME` sau khi sửa `app.js` và `api.js`** ([sw.js:L3](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/sw.js#L3))
   - **What this is:** `sw.js` precache và phục vụ cache-first các tệp JS của PWA dưới khóa `foodlens-ai-v2-5`.
   - **Problem:** `public/js/app.js` và `public/js/api.js` đã đổi để hiển thị trạng thái Local AI và chặn grounding, nhưng `CACHE_NAME` vẫn giữ nguyên `foodlens-ai-v2-5`.
   - **Fix:** Nâng `CACHE_NAME` lên `'foodlens-ai-v2-6'` (1 dòng).
   - **If we skip it:** Thiết bị đã cài PWA trước đó tiếp tục chạy bản `app.js`/`api.js` cũ cho tới khi xóa cache thủ công.

3. **Thanh trạng thái UI bị kẹt `"Local AI đang khởi động..."` nếu mở trang trước khi GPU nạp xong** ([public/js/app.js:L741-L748](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/public/js/app.js#L741-L748))
   - **What this is:** Hàm `init()` gọi `fetchHealth()` một lần duy nhất lúc mở trang để cập nhật pill trạng thái và biến `state.health.localAi.ready`.
   - **Problem:** Khi chạy `npm run dev`, trang web mở ngay trong < 1 s còn `local_ai/server.py` cần ~6 s để nạp SigLIP 2 lên GPU. Nếu người dùng mở trình duyệt trong 6 s đầu, pill kẹt mãi ở `"Local AI đang khởi động..."` và bấm ảnh mẫu vẫn đi đường catalog tĩnh cho đến khi tải lại trang.
   - **Fix:** Khi `provider !== 'gemini' && state.health.ok && !state.health.localAi?.ready`, tự gọi lại `fetchHealth()` mỗi 2 s (tối đa ~15 lần) rồi dừng ngay khi `localAi.ready === true`.
   - **If we skip it:** Người dùng mở app sớm ngay sau `npm run dev` tưởng Local AI bị treo dù server đã sẵn sàng sau 6 s.

4. **Khớp trường slug cho món thành phần đa món giữa Python và Node** ([server/core/recognizer.mjs:L462-L467](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/server/core/recognizer.mjs#L462-L467), [local_ai/siglip_faiss.py:L1034](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/local_ai/siglip_faiss.py#L1034))
   - **What this is:** `hydrateLocalRawFromCatalog` bù calo/dinh dưỡng cho từng món con trong `items[]` của phản hồi đa món.
   - **Problem:** `siglip_faiss.py` trả khóa `matchedSlug`, còn `recognizer.mjs` chỉ đọc `item.slug` rồi rơi xuống `matchDish(item.dishName)`. Hiện 125/125 `nameVi` đều khớp lại đúng slug nên chưa lỗi, nhưng đây là lệch hợp đồng ngầm giữa 2 đầu.
   - **Fix:** Đọc `item.slug || item.matchedSlug` trước khi fallback sang `matchDish(item.dishName)` (1 dòng).
   - **If we skip it:** Nếu sau này tên món hoặc alias thay đổi gây trùng tên, món con đa món sẽ bị bù sai món dù Python đã gửi đúng `matchedSlug`.

#### Nice to have (Tùy chọn / Không chặn merge)

5. **Truyền tường minh `LOCAL_AI_HOST`/`LOCAL_AI_PORT` khi spawn tiến trình con** ([server/dev-server.mjs:L468-L475](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/server/dev-server.mjs#L468-L475))
   - **What this is:** `ensureLocalAiProcess` truyền `HOST` và `PORT` tách từ `LOCAL_AI_URL` xuống `local_ai/server.py`.
   - **Problem:** `local_ai/server.py:39-40` ưu tiên đọc `LOCAL_AI_HOST`/`LOCAL_AI_PORT` trước `HOST`/`PORT`. Nếu shell cha có đặt `LOCAL_AI_PORT` khác với cổng trong `LOCAL_AI_URL`, Node và Python sẽ lắng nghe lệch cổng.
   - **Fix:** Truyền thêm `LOCAL_AI_HOST: childHost, LOCAL_AI_PORT: childPort` trong `env` của `spawn()`.
   - **If we skip it:** Không ảnh hưởng cấu hình mặc định, chỉ gây lệch cổng nếu người dùng đặt đồng thời 2 biến môi trường trái nhau.

6. **Biểu thức thừa `skipped_overlap == 0 or True`** ([local_ai/siglip_faiss.py:L448](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-verifier-2-fbf80604/local_ai/siglip_faiss.py#L448))
   - **What this is:** Ghi trường thống kê `zeroLeakageVerified` trong metadata lúc build FAISS index.
   - **Problem:** `skipped_overlap == 0 or True` luôn trả về `True` (vì mọi ảnh trùng đã bị bỏ qua trước đó).
   - **Fix:** Thay bằng `True` (kèm giữ nguyên `skippedEvalOverlap` và `acceptedEvalOverlap: 0`).
   - **If we skip it:** Chỉ gây khó hiểu cho người đọc code, không ảnh hưởng kết quả zero-leakage thật.

- **Verdict (ponytail-review):** **Fix #1 first** (và nên gộp luôn #2, #3, #4 vì rất gọn). `@data-2` và `@model` đạt chuẩn ship.
- **Lean:** `-7 lines` ngay khi xóa khối dán nhầm trong `public/js/app.js:240-246`.
- **Not checked:** E2E giao diện trên trình duyệt di động thật qua Wi-Fi (chưa mở Chrome DevTools / thiết bị thật; đã xác minh HTTP LAN Origin và phát hiện lỗi JS #1 bằng đọc code trực tiếp); luồng deploy Netlify (`RECOGNIZER_PROVIDER=gemini` cần cấu hình biến môi trường khi deploy cloud).

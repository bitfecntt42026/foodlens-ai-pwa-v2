# STATUS.md — FoodLens AI v2 Live Status

*Last updated: 2026-12-25*

## 1. Kiểm Kê 5 Skill Bắt Buộc

| Skill | Trạng thái | Ghi chú thực tế |
|-------|------------|-----------------|
| `graphify` | **Thiếu package Python (`graphifyy`)** | `SKILL.md` có sẵn tại `~/.gemini/config/skills/graphify/SKILL.md`, nhưng `python3 -c "import graphify"` báo `ModuleNotFoundError`. Đã tạo `.graphifyignore` và phân tích trực tiếp mã nguồn theo chuẩn kỹ thuật thông thường, không dừng chờ cài. |
| `superpowers` | **Dùng được** | Đầy đủ `writing-plans`, `subagent-driven-development`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`. Đã dùng subagent song song ở GĐ2, GĐ3 và kiểm toán GĐ4. |
| `agent-skills` | **Dùng được** | Đầy đủ `spec-driven-development`, `api-and-interface-design`, `frontend-ui-engineering`, `browser-testing-with-devtools`, `security-and-hardening`, `code-review-and-quality`. |
| `ui-ux-pro-max` | **Dùng được** | Đã chạy `scripts/search.py --design-system --persist` → `design-system/foodlens-ai/MASTER.md` và giữ bảng màu ấm `#FAF7F2` / `#C2411D` / `#236B48`. |
| `ponytail` | **Dùng được** | Áp dụng mức `full`: 0 runtime dependency ngoài (Node 26 ESM thuần), không framework/boilerplate thừa, giữ nguyên 100% validation biên, bảo mật, a11y và test. |

## 2. Tiến Độ 4 Giai Đoạn

| Giai đoạn | Trạng thái | Tóm tắt |
|-----------|------------|---------|
| **GĐ0**: Khởi tạo an toàn, Git, Design System, 5 tệp quản trị | ✅ Hoàn tất | Baseline commit `d13e092`, nhánh `feat/foodlens-v2`, `AGENTS.md` (4.999 ký tự < 12.000), `MASTER.md`. |
| **GĐ1**: Bảo mật + Backend Proxy (`server/core/`) + 1-command dev | ✅ Hoàn tất | Allowlist `gemini-3.5-flash-lite` (loại `gemini-2.5-flash`), Origin `403`, rate limit `429`, chặn model client `400`, ≤4 MB `413`, magic bytes `400`, Structured Outputs + `thinkingLevel: "LOW"`, tắt `google_search` mặc định. |
| **GĐ2**: Kho 50 món + Modular PWA UI + 5 ca khó + SW offline | ✅ Hoàn tất | `data/vn-dishes.json` (40 món Việt + 10 quốc tế), tìm món tương tự Tầng 1 (4 thẻ, 0 chi phí AI), tách `public/css/` & `public/js/*`, đủ 5 ca khó, đổi khẩu phần `0.75×/1×/1.35×`, `sw.js` offline + bypass `/api/*`. |
| **GĐ3**: Embeddings (`gemini-embedding-2`) + pgvector SQL + Eval Harness | ✅ Hoàn tất | Đã build **50/50 vector 768 chiều** vào `data/dish-embeddings.json`, `supabase/migrations/001_init_pgvector.sql` (HNSW + RLS), 36 ảnh hợp pháp (`eval/dataset/LICENSE_MANIFEST.json`), `eval/run-eval.mjs`. |
| **GĐ4**: Kiểm thử trình duyệt E2E + Bảo mật OWASP + Live Benchmark | ✅ Hoàn tất | Desktop 1440px & Mobile 390px pass 0 lỗi; OWASP 6/6 pass; đã chạy xong `npm run eval --live` trên 36 ảnh hợp pháp. |

## 3. Bằng Chứng Chạy Lệnh Thật (Mới Nhất)

### A. Kiểm thử tự động (`npm test`)
- **Kết quả**: **41/41 tests PASS (0 fail, 10 suites)**, 0 cần API key.
- Bao phủ: `security.test.mjs` (8, gồm redact cả `AIza` và `AQ.`), `schema.test.mjs` (5), `catalog.test.mjs` (7), `blur-check.test.mjs` (4), `embeddings.test.mjs` (7), `analyzer-api.test.mjs` (10 integration tests qua HTTP thật).

### B. Vector Embeddings (`npm run build:embeddings`)
- **Kết quả**: **50/50 món ăn** đã được nhúng thành công bằng `gemini-embedding-2` (**768 chiều**, `status: "ready"`) và lưu vào `data/dish-embeddings.json`.

### C. Benchmark Live Thực Tế (`npm run eval --live`, model `gemini-3.5-flash-lite`, 36 ảnh hợp pháp)
- **Bộ ảnh (`eval/dataset/LICENSE_MANIFEST.json`)**: **36/36 ảnh hợp pháp** (21 món Việt, 8 món quốc tế, 4 ảnh âm tính không phải đồ ăn, 3 ảnh mờ tổng hợp). Giấy phép: `CC BY-SA 4.0` (20), `Public domain` (6), `Local repo sample asset` (6), `CC BY 4.0` (3), `CC0` (1). **0 ảnh VietFood67 / Food-101 / NC / ND**.
- **Blur Pre-Check (`blurScore < 45`)**: **6/6 PASS** (ảnh sắc nét `833.9–1504.8`, ảnh mờ tổng hợp `3.1–3.3`).

| Chỉ số | Kết quả Live thực tế | Ngưỡng MVP | Trạng thái |
|--------|----------------------|------------|------------|
| Top-1 Accuracy | **96.6% (28/29)** — **100% (21/21) trên toàn bộ món Việt** | ≥ 80% | ✅ PASS |
| Top-3 Accuracy | **96.6% (28/29)** | ≥ 92% | ✅ PASS |
| Top-5 Accuracy | **96.6% (28/29)** | ≥ 95% | ✅ PASS |
| Non-Food Rejection | **100% (4/4)** | ≥ 95% | ✅ PASS |
| Recall@5 Similar Dishes (Tầng 1) | **100% (15/15)** | ≥ 80% | ✅ PASS |
| JSON Schema Compliance | **100% (36/36)** | ≥ 99% | ✅ PASS |
| Chi phí quy đổi / 1.000 lượt | **\$0.2605** (rẻ hơn 9,6× ngân sách) | ≤ \$2.50 | ✅ PASS |
| Độ trễ P50 | **5.67s** *(ghi chú nghẽn tải API bên dưới)* | ≤ 3.5s | ⚠️ Upstream 503 queue |
| Độ trễ P95 | **7.90s** *(ghi chú nghẽn tải API bên dưới)* | ≤ 7.5s | ⚠️ Upstream 503 queue |

> **Ghi chú trung thực về độ trễ P50/P95**: Kiểm chứng A/B trực tiếp trên cùng khóa API cho thấy `gemini-3.5-flash-lite` với `thinkingLevel: "LOW"` đạt **1.93s** (`thoughts: 0`) khi máy chủ Google không bị nghẽn, nhưng tại thời điểm chạy benchmark hệ thống Google API liên tục trả lỗi tạm thời `HTTP 503: "This model is currently experiencing high demand"` gây tăng thời gian hàng đợi và kích hoạt retry (100% thành công sau retry, đạt Schema Compliance 36/36). Chi tiết từng ảnh xem tại `eval/EVAL_REPORT.md`.

### D. Kiểm thử trình duyệt thật (`npm run dev` → `http://localhost:8888`)
- **Desktop 1440×900 & Mobile 390×844**: `200 OK`, **0 lỗi console**, **0 lỗi 404/500**, **0 tràn ngang** (`375.69px ≤ 390px`), thông báo quyền riêng tư hiển thị rõ, Phở Bò + đổi khẩu phần `0.75×/1×/1.35×` (`345`/`460`/`621 kcal`) + bấm món tương tự (Phở Gà, `GET /api/dishes/pho-ga`) + tìm kiếm danh mục 50 món (`bánh xèo`) hoạt động mượt.

### E. Kiểm toán Bảo mật OWASP & Review 5 trục
- **6/6 PASS**: `.env` nằm trong `.gitignore` (không track trong git), 0 khóa `AIza`/`AQ.` trong mã nguồn, `AGENTS.md` = 5.046 bytes (< 12.000), 0 `.innerHTML` trong frontend, 0 `gemini-2.5-flash` trong mã chạy thực tế, static server chặn `/.env` và `/server/*` trả `404`, `sw.js` bypass `/api/*` và `/.netlify/functions/*`.

## 4. Rủi Ro Còn Tồn Đọng
- Độ trễ P50/P95 live chịu ảnh hưởng bởi tải tức thời (`HTTP 503 high demand`) của endpoint Google Gemini tại thời điểm đo; trên production đã có Semantic Cache (`cosine ≥ 0.96`) + exact hash cache (`~5 ms`) và Tier-1 catalog (`< 10 ms`) để giảm mạnh độ trễ cảm nhận của người dùng.

## Cần Chủ Đầu Tư Quyết Định
- **Bước cuối của bạn để bật Tailscale Funnel (tùy chọn cho máy ở nhà)**: cần `sudo` cài Tailscale + đăng nhập tài khoản Tailscale trên máy Ubuntu để mở duy nhất cổng `8890` (`./scripts/setup-tailscale-funnel.sh on`). Web công khai `https://foodlens-ai-pwa-bitfe.netlify.app` **đã live và chạy tốt** ngay cả khi chưa bật máy ở nhà.

## 5. Nâng Cấp 4 Cấp Độ Nhận Diện & Đa Góc Độ (Mới Nhất — 2026-12-25)
- **Cấp 1 — Kho tri thức 100 món & Prompt đa góc độ**: Mở rộng [data/vn-dishes.json](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/data/vn-dishes.json) từ `50 → 100` món (**80 món Việt + 20 quốc tế**), cập nhật [prompt.mjs](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/server/core/prompt.mjs) thêm hướng dẫn chụp từ trên xuống/45°/cận cảnh/hộp mang về/ăn dở và luật phân biệt mới (`banh-da-cua` vs `bun-rieu`, `bun-thang` vs `pho-ga`, `bun-bo-nam-bo` vs `bun-thit-nuong`, `ca-phe-trung` vs `ca-phe-sua-da`).
- **Cấp 2 — Multi-Angle Visual RAG (768d) & Supabase Migration 002**:
  - `data/dish-embeddings.json`: **100/100 vector** (`gemini-embedding-2`, 768 chiều).
  - `data/visual-rag-index.json`: **75 vector ảnh đa góc độ** (`26` món, **chặn 28 ảnh trùng `eval/dataset/`** chống rò rỉ dữ liệu).
  - `supabase/migrations/002_visual_rag_and_feedback.sql`: bảng `dish_reference_images` (HNSW + RPC `match_dish_visual_rag`) và `feedback_samples` (RLS service-role-only).
- **Cấp 3 — Opt-In Active Learning Feedback**: `POST /api/feedback` + form góp ý thu gọn trong [renderer.js](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/public/js/renderer.js) (checkbox opt-in mặc định bỏ chọn, chặn `400 CONSENT_REQUIRED` nếu chưa đồng ý).
- **Cấp 4 — Bộ xuất dữ liệu Fine-Tune (Vertex AI SFT JSONL)**: `npm run export:sft` ([scripts/export-sft-jsonl.mjs](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/scripts/export-sft-jsonl.mjs)) xuất `dist/sft/{train.jsonl,validation.jsonl,SFT_SUMMARY.json}` (tự chặn trùng hash `eval/dataset/`, không tự chạy job fine-tune tính phí).
- **Kiểm chứng cuối cùng**:
  - `npm test`: **48/48 PASS** (13 suites).
  - `npm run eval --live` (100 món + Visual RAG, 36 ảnh hợp pháp): **Top-1/Top-3/Top-5: 100% (29/29)**, **Non-Food: 100% (4/4)**, **Recall@5: 100% (15/15)**, **P50: 3.24s** (PASS ≤ 3.5s), **P95: 4.25s** (PASS ≤ 7.5s), **Chi phí: \$0.3157/1.000 lượt** (PASS ≤ \$2.50), **Schema: 35/36** *(1 lỗi `HTTP_429` thoáng qua ở `blur-pho-bo.jpg`, 35/35 phản hồi thành công đều hợp lệ schema 100%)*.
  - **Deploy công khai Netlify** (`6b2e7fe61eff9bf8fa0bb81b`): https://foodlens-ai-pwa-bitfe.netlify.app (`/api/health` xác nhận `catalogCount: 100`, `vectorIndex.count: 100`, `visualRag.count: 75`, `/api/feedback` trả `400 CONSENT_REQUIRED` khi không opt-in).

## 6. Chiến Dịch Swarm Rà Soát, Tăng Tốc & Nâng Cấp (2026-12-30)
- **Bước 1 (`@data`)**: ✅ Hoàn tất & đã merge (`082ccfb`). Bộ test cố định hợp pháp **166 ảnh / 61 món** (`46` VN + `15` quốc tế), [BASELINE.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/BASELINE.md).
- **Bước 2 (`@bug`, `@muot`, `@ai`)**: ✅ Hoàn tất & đã merge vào `feat/foodlens-v2` (`7e3dfec`, `a739305`, `6f405fe`, `140dc4c`, `e35c91c`):
  - `@bug` ([BUGS.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/BUGS.md)): Sửa **11 lỗi (6 High, 5 Medium)** + test hồi quy; **0** lỗi Critical/High còn tồn đọng.
  - `@muot` ([PERF_UX.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/PERF_UX.md)): `gzip` + `ETag/304`, giảm dung lượng tải ban đầu **−70,4%** (`1,08 ms / 30.050 B`), nén ảnh `896px` + tăng sáng ảnh tối, cache LRU 20 mục, dedupe request, timeout 25s, UX thử lại `429` & sửa kết quả.
  - `@ai`: Mở rộng catalog **125 món** (`100` VN + `25` quốc tế), Visual RAG **127 vector / 45 món** (**0/166** trùng lặp eval), prompt open-vocab gọn + `maxOutputTokens: 768`, `embedImage` song song, chặn retry vượt ngân sách 25s, sửa `matchDish()` ưu tiên alias dài, chặn `SemanticCache` lan truyền lỗi (`>= 0.985` & `confidence >= 0.85`), nâng ngưỡng cứu Top-1 Visual RAG.
- **Bước 3 (`@verifier` — [BAOCAO.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/BAOCAO.md))**: ✅ Hoàn tất & đã merge (`BAOCAO.md`). Tất cả worker đã được dọn dẹp sau khi merge.
  - **Tiêu chí 1 (Bugs & Tests)**: **ĐẠT** (`0` Critical/High, `npm test` **75/75 pass**, 20 suites, 0 lỗi, Zero-Leakage **0/166**, 0 `.innerHTML`, `.env` untracked).
  - **Tiêu chí 2 (Tốc độ nhanh hơn ≥ 30%)**: **ĐẠT** (Run 3, `143` HTTP 200: `p50 = 3.804 ms` **−40,1%**, `mean = 4.351,2 ms` **−35,9%**, `p95 = 8.997 ms` **−30,9%**).
  - **Tiêu chí 3b & 3c**: **ĐẠT** (Run 3: `Top-3 = 88,6%`, `Top-5 = 89,4%`, `uniqueDishesCorrect = 54/61`; Run 2: `55/61`).
  - **Tiêu chí 3a (`Top-1 > 77,7%`)**: **CHƯA ĐẠT (chặn đo live vòng 2/3 do `HTTP 429` hết quota ngày)** — số đo live gần nhất: Run 2 **75,0%** (99/132), Run 3 **72,0%** (95/132). Ba bản sửa gốc (`e35c91c`) đã merge và pass unit test (`75/75`), chờ quota reset hoặc API key mới để xác nhận live.

## 7. Chuyển Đổi Hoàn Toàn Sang AI Local — RTX 3050 6GB (2026-12-31, `feat/local-ai`)
- **Phần cứng ([HARDWARE.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/HARDWARE.md))**: Intel i5-12450HX · 11 GiB RAM · 41 GiB NVMe trống · **NVIDIA GeForce RTX 3050 6GB Laptop GPU** (`CUDA 13.5`).
- **Tập tham chiếu hợp pháp ([DATASET_LICENSES.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/DATASET_LICENSES.md))**: `@data-2` tải **859 ảnh** (`823` món ăn phủ `122/125` món, `61/61` món eval + `36` non-food, `199,87 MB`), **`OVERLAP_COUNT = 0/166`**. Đã xác minh giấy phép: `VietFood67` bị cấm thương mại; `30VNFoods` code MIT nhưng ảnh gốc chưa rõ bản quyền.
- **Tích hợp Local-first & Wi-Fi LAN (`@app`)**: Tách `server/core/recognizer.mjs` (mặc định **`local`**, không cần `GEMINI_API_KEY`), `local-ai-client.mjs`, `npm run dev` bind `0.0.0.0:8888` tự chạy Python `local_ai/server.py`, cho phép Origin RFC1918 nội bộ, chặn origin lạ `403`, status pill `Local AI sẵn sàng`, `sw.js` `foodlens-ai-v2-6`.
- **So sánh A/B/C & Chiến thắng ([LOCAL_AI.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/LOCAL_AI.md))**: **A5 (`google/siglip2-so400m-patch14-384` FP16 + FAISS `IndexFlatIP` 823 ảnh + Tip-Adapter z-score `α=0.70`)** thắng tuyệt đối trước B (`ConvNeXt-Tiny` Top-3 `53,0%`) và C (`qwen3-vl:2b-instruct` Top-3 `20,0%`, Hybrid A+C kéo tụt Top-3 xuống `80,0%`).
- **Kiểm chứng độc lập (`@verifier-2` — [BAOCAO_LOCAL.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/BAOCAO_LOCAL.md)): `APPROVED` (4/4 tiêu chí ĐẠT, 0 lỗi Critical/High)**:
  - Không cần `GEMINI_API_KEY`: `npm test` **88/88 pass** (22 suites), E2E 1 lệnh sẵn sàng trong **6s**, tắt sạch cả Node + Python (`VRAM 2842 → 392 MiB`).
  - **Top-1: `80,3%` (106/132)** · **Top-3: `87,9%` (116/132 ≥ 85%)** · **Top-5: `92,4%` (122/132)** · **Non-Food: `100%` (12/12)** · **Unique: `55/61` (T3 `57/61`)**.
  - **Độ trễ**: **`P50 = 258,0 ms` · `Mean = 244,9 ms` · `P95 = 274,8 ms` · `100%` (166/166) < 5s** (~24× nhanh hơn Gemini baseline `6.352 ms`).
  - **Dung lượng tải**: **~13,92 GB tổng** (`~9,11 GB` runtime không tính Ollama), **< 20 GB**.

## 8. Đưa App Lên Web: AI Trình Duyệt (WebGPU/WASM) + Máy Ở Nhà Dự Phòng (2026-12-31, `feat/web-hybrid-ai`)
- **Model trình duyệt (`@model-2`, [BROWSER_MODEL.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/BROWSER_MODEL.md))**: `google/siglip2-base-patch16-384` **`q4f16`** (`52,66 MB`, HF CDN `CORS *`) + `public/models/foodlens-prototypes.{bin,json}` (`1,55 MB`) + ORT WASM (~12,5 MB) = **`66,71 MB` lần đầu** (**< 150 MB**), **0/166** trùng lặp.
- **Web Worker & UI (`@web`)**: `onnxruntime-web@1.21.0` (`WebGPU → WASM`), lưu cache `foodlens-browser-ai-v1` (bảo toàn qua các bản `sw.js` `v2-8`), ngăn `"Máy ở nhà (Dự phòng)"` không lưu mật khẩu vào `localStorage`, **`0 .innerHTML`**, Gemini tắt mặc định.
- **Máy ở nhà (`@server`, [HOME_SERVER.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/HOME_SERVER.md))**: Ollama `v0.40.26` + **`gemma3:4b`** (`3,2 GB`, `127.0.0.1:11434`), `server/home-server.mjs` (`127.0.0.1:8890`, `503` fail-closed, `timingSafeEqual`, rate limit `429`, ≤ 4 MB `413`, magic bytes `400`, không lưu ảnh), `systemd/foodlens-home-ai.service` (`systemd-analyze` 0 lỗi/0 cảnh báo), AC sleep `'nothing'`, `scripts/setup-tailscale-funnel.sh`.
- **Kiểm chứng độc lập (`@verifier-3` — [BAOCAO_WEB_HYBRID.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/BAOCAO_WEB_HYBRID.md), [DEPLOY.md](file:///home/vincent/B%E1%BA%A3n%20t%E1%BA%A3i%20v%E1%BB%81/foodlens-ai-pwa-v2/DEPLOY.md)): `APPROVED`**:
  - `GEMINI_API_KEY="" npm test`: **108/108 pass** (27 suites, 0 lỗi).
  - **166/166 exact Python-vs-JS `scoreEmbedding()` parity** (sai lệch tối đa `0,00010`).
  - **Đường 1 — Chỉ trình duyệt (máy ở nhà tắt)**: Top-1 **66,7%**, Top-3 **80,3%**, Top-5 **84,1%**, Non-Food **100% (12/12)**.
  - **Đường 2 — Hybrid (`Trình duyệt q4f16 → Máy ở nhà A5`)**: **Top-1 `80,3%` (106/132)** · **Top-3 `87,9%` (116/132 ≥ 85% ĐẠT)** · **Top-5 `92,4%`** · **Non-Food `100%`** · P50 `2.043 ms` / P95 `2.626 ms`.
  - **Deploy công khai Netlify & Kiểm chứng di động thật (`390×844`)**: **`https://foodlens-ai-pwa-bitfe.netlify.app`** (`deployId: 6b35b46b903f4acc4745966e`, gói `7,2 MB`, `app.js?v=2.8`). Đã xác minh trực tiếp với máy ở nhà tắt: **`AI Trình duyệt · WebGPU`**, `0` request `/api/analyze`, `0` lỗi console, `0` tràn ngang, nhận diện **`Phở Bò` 88%** đầy đủ calo/công thức/4 món tương tự, `/.env` & `/server/home-server.mjs` trả `404`.

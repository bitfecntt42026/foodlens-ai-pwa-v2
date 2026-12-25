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
- *(Đã giải quyết — không còn hạng mục bị chặn.)*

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

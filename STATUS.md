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

| Giai đoạn | Trạng thái | Tóm tắt & Commit |
|-----------|------------|------------------|
| **GĐ0**: Khởi tạo an toàn, Git, Design System, 5 tệp quản trị | ✅ Hoàn tất | Baseline commit `d13e092`, nhánh `feat/foodlens-v2`, `AGENTS.md` (4.999 ký tự < 12.000), `MASTER.md`, commit `901c040`. |
| **GĐ1**: Bảo mật + Backend Proxy (`server/core/`) + 1-command dev | ✅ Hoàn tất | Allowlist `gemini-3.5-flash-lite` (bỏ `gemini-2.5-flash`), Origin `403`, rate limit `429`, chặn model client `400`, ≤4 MB `413`, magic bytes `400`, Structured Outputs + `thinkingLevel: LOW`, tắt `google_search` mặc định. Commit `76d57b9`. |
| **GĐ2**: Kho 50 món + Modular PWA UI + 5 ca khó + SW offline | ✅ Hoàn tất | `data/vn-dishes.json` (40 món Việt + 10 quốc tế), tìm món tương tự Tầng 1 (4 thẻ, 0 chi phí AI), tách `public/css/` & `public/js/*`, đủ 5 ca khó, đổi khẩu phần `0.75×/1×/1.35×`, `sw.js` offline + bypass `/api/*`. Commit `b922ecb`. |
| **GĐ3**: Embeddings (`gemini-embedding-2`) + pgvector SQL + Eval Harness | ✅ Hoàn tất | `server/core/embeddings.mjs` (768d + Semantic Cache ≥ 0.96), `supabase/migrations/001_init_pgvector.sql` (HNSW + RLS), 36 ảnh hợp pháp (`eval/dataset/LICENSE_MANIFEST.json`), `eval/run-eval.mjs` + `eval/EVAL_REPORT.md`. Commit `4a0783d`. |
| **GĐ4**: Kiểm thử trình duyệt E2E + Bảo mật OWASP + Nghiệm thu | ✅ Hoàn tất (phần Mock/Local) | Desktop 1440px & Mobile 390px pass 0 lỗi console/404/tràn ngang; OWASP & 5-Axis audit pass 6/6; chờ `GEMINI_API_KEY` để chạy live benchmark. |

## 3. Bằng Chứng Chạy Lệnh Thật (Mới Nhất)

### A. Kiểm thử tự động (`npm test`)
- **Kết quả**: **41/41 tests PASS (0 fail, 10 suites)** trong ~162 ms, 0 cần API key.
- Bao phủ: `security.test.mjs` (8), `schema.test.mjs` (5), `catalog.test.mjs` (7), `blur-check.test.mjs` (4), `embeddings.test.mjs` (7), `analyzer-api.test.mjs` (10 integration tests qua HTTP thật).

### B. Đánh giá định lượng Offline/Mock (`npm run eval`) & Bộ ảnh hợp pháp
- **Bộ ảnh (`eval/dataset/LICENSE_MANIFEST.json`)**: **36/36 ảnh hợp lệ** (21 món Việt, 8 món quốc tế, 4 ảnh âm tính không phải đồ ăn, 3 ảnh mờ tổng hợp).
- **Giấy phép 100% hợp pháp**: `CC BY-SA 4.0` (19), `Public domain` (7), `Local repo sample asset` (6), `CC0` (2), `CC BY 4.0` (2). **0 ảnh VietFood67 / Food-101 / NC / ND**.
- **Similar Dishes Recall@5 (Tầng 1)**: **100% (15/15)** (ngưỡng MVP ≥ 80%).
- **Blur Pre-Check (`blurScore < 45`)**: **6/6 PASS** — Ảnh sắc nét: Phở bò `1072.8`, Bánh mì `833.9`, Cơm tấm `1504.8`; Ảnh mờ tổng hợp: `3.1`, `3.1`, `3.3`.
- **JSON Schema Compliance (Mock)**: **100% (29/29)**.
- **Non-Food Rejection (Schema)**: **100% (4/4)**.
- Chi tiết xem tại `eval/EVAL_REPORT.md`.

### C. Kiểm thử trình duyệt thật (`npm run dev` → `http://localhost:8888`)
- **Desktop 1440×900**: `200 OK`, **0 lỗi console**, **0 lỗi 404/500** trên 19 request, hiển thị rõ thông báo quyền riêng tư (nén ≤1024px xóa EXIF/GPS, server không lưu ảnh).
- **Luồng tương tác**:
  - Bấm món mẫu **Phở Bò**: hiển thị đủ tên VI/EN, `460 kcal`, nguyên liệu, công thức 4 bước, dị ứng và 4 món tương tự (`Phở Gà`, `Hủ Tiếu Mỹ Tho`, `Hủ Tiếu Nam Vang`, `Bún Bò Huế`).
  - Đổi khẩu phần: `1×` (`460 kcal`) → `1.35×` (`621 kcal`) → `0.75×` (`345 kcal`) cập nhật tức thì.
  - Bấm thẻ món tương tự **Phở Gà**: gọi `GET /api/dishes/pho-ga` (`200 OK`), hiển thị ngay (0 chi phí AI).
  - Tìm kiếm danh mục 50 món (`"bánh xèo"`): gọi `GET /api/dishes?q=b%C3%A1nh+x%C3%A8o` (`200 OK`) và mở chi tiết `Bánh Xèo` (`520 kcal`).
- **Mobile 390×844**: chiều rộng bố cục `375.69px ≤ 390px` (**0 tràn ngang**), **0 lỗi console/network**.

### D. Kiểm toán Bảo mật OWASP & Review 5 trục
- **6/6 PASS**: `.env` gitignored, 0 khóa cứng `AIza`, `AGENTS.md` = 5.046 bytes (< 12.000), 0 `.innerHTML` trong frontend, 0 `gemini-2.5-flash` trong mã chạy thực tế, static server chặn `/.env` và `/server/*` trả `404`, `sw.js` bypass `/api/*` và `/.netlify/functions/*`.

## 4. Rủi Ro Còn Tồn Đọng
- Chưa có `.env` / `GEMINI_API_KEY` nên chưa chạy được `npm run build:embeddings` và `npm run eval --live` để đo chỉ số live thực tế (Top-1/Top-3/Top-5, P50/P95 latency, chi phí USD/1.000 lượt).

## Cần Chủ Đầu Tư Quyết Định
1. **Cung cấp `GEMINI_API_KEY`** (hoặc tự điền vào tệp `.env` theo mẫu `.env.example` rồi nhắn tiếp) để hệ thống chạy:
   - `npm run build:embeddings` (tạo vector 768 chiều cho 50 món vào `data/dish-embeddings.json` bằng `gemini-embedding-2`), và
   - `npm run eval --live` (chạy benchmark live trên 36 ảnh hợp pháp trong `eval/dataset/`, xác minh đạt ngưỡng MVP: Top-1 ≥ 80%, Top-3 ≥ 92%, Top-5 ≥ 95%, Non-Food ≥ 95%, Recall@5 ≥ 80%, JSON Schema ≥ 99%, P50 ≤ 3.5s, P95 ≤ 7.5s, Chi phí ≤ \$2.50 / 1.000 lượt và ghi báo cáo vào `eval/EVAL_REPORT.md`).

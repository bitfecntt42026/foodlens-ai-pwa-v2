# STATUS.md — FoodLens AI v2 Live Status

*Last updated: 2026-12-25*

## 1. Kiểm Kê 5 Skill Bắt Buộc

| Skill | Trạng thái | Ghi chú thực tế |
|-------|------------|-----------------|
| `graphify` | **Thiếu package Python (`graphifyy`)** | `SKILL.md` có sẵn tại `~/.gemini/config/skills/graphify/SKILL.md`, nhưng `python3 -c "import graphify"` báo `ModuleNotFoundError`. Đã tạo `.graphifyignore` và thực hiện phân tích trực tiếp mã nguồn theo chuẩn kỹ thuật thông thường, không dừng chờ cài. |
| `superpowers` | **Dùng được** | Đầy đủ `using-superpowers`, `writing-plans`, `subagent-driven-development`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`. |
| `agent-skills` | **Dùng được** | Đầy đủ `spec-driven-development`, `api-and-interface-design`, `frontend-ui-engineering`, `browser-testing-with-devtools`, `security-and-hardening`, `code-review-and-quality`. |
| `ui-ux-pro-max` | **Dùng được** | `scripts/search.py --design-system --persist` chạy thành công, đã xuất `design-system/foodlens-ai/MASTER.md` và giữ bảng màu ấm `#FAF7F2` / `#C2411D` / `#236B48`. |
| `ponytail` | **Dùng được** | Áp dụng xuyên suốt ở mức `full` (tối giản diff, không framework/boilerplate thừa, giữ nguyên bảo mật/validation/a11y/test). |

## 2. Tiến Độ Các Giai Đoạn

| Giai đoạn | Trạng thái | Tóm tắt |
|-----------|------------|---------|
| **GĐ0**: Khởi tạo an toàn, Git, Design System, 5 tệp quản trị | 🔄 Đang hoàn tất | Đã commit baseline, chuyển nhánh `feat/foodlens-v2`, tạo `MASTER.md` và 5 tệp quản trị. |
| **GĐ1**: Bảo mật + Backend Proxy (`server/core/`) + 1-command dev | ⏳ Chưa bắt đầu | |
| **GĐ2**: Kho 50 món + Modular PWA UI + 5 ca khó + SW offline | ⏳ Chưa bắt đầu | |
| **GĐ3**: Embeddings (`gemini-embedding-2`) + pgvector SQL + Eval Dataset/Harness | ⏳ Chưa bắt đầu | |
| **GĐ4**: Kiểm thử trình duyệt E2E + Bảo mật OWASP + Nghiệm thu | ⏳ Chưa bắt đầu | |

## 3. Kết Quả Kiểm Thử & Benchmark Mới Nhất
- `npm test`: *Chưa chạy (sẽ cập nhật từ GĐ1).*
- `npm run eval` (Offline/Mock): *Chưa chạy (sẽ cập nhật ở GĐ3).*
- `npm run eval --live`: *Chờ `GEMINI_API_KEY` trong `.env`.*

## 4. Rủi Ro Còn Tồn Đọng
- `.env` chưa tồn tại và biến môi trường `GEMINI_API_KEY` chưa được thiết lập → chưa thể chạy `npm run eval --live` và `npm run build:embeddings` cho đến khi chủ đầu tư cung cấp khóa API.

## Cần Chủ Đầu Tư Quyết Định
1. **Cung cấp `GEMINI_API_KEY` (hoặc tạo tệp `.env` với `GEMINI_API_KEY=...`)** để chạy `npm run build:embeddings` (tạo chỉ mục vector 768 chiều bằng `gemini-embedding-2`) và `npm run eval --live` (đo chính xác Top-1/Top-3/Top-5 Accuracy, Non-Food Rejection, Recall@5, JSON Schema Compliance, P50/P95 latency và chi phí thực tế trên bộ ảnh hợp pháp).

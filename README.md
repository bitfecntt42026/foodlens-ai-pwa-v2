# FoodLens AI v2 — PWA Nhận diện Món Ăn Việt & Dinh Dưỡng

Ứng dụng Web tiến bộ (PWA) **FoodLens AI v2** (ưu tiên ẩm thực Việt Nam — 40 món Việt + 10 món quốc tế), hỗ trợ chụp camera, tải/kéo-thả/dán ảnh (`Ctrl+V`), kiểm tra ảnh mờ/tối ngay trên trình duyệt, công thức chế biến từng bước, món tương tự tức thì (0 chi phí AI), và xử lý đầy đủ 5 ca khó.

## Chạy toàn bộ ứng dụng bằng 1 lệnh duy nhất
```bash
npm run dev
```
Mở `http://localhost:8888` — chạy đồng thời Frontend PWA và Backend API Proxy (Node.js ESM, 0 dependency ngoài).

## Lệnh chính
- `npm run dev` — Khởi chạy PWA + API Proxy tại `http://localhost:8888`.
- `npm test` — Chạy toàn bộ unit + integration test (`node --test tests/*.test.mjs`, không cần API key).
- `npm run eval:fetch` — Tải ≥ 30 ảnh đánh giá có giấy phép hợp pháp từ Wikimedia Commons (CC0 / Public domain / CC BY 4.0 / CC BY-SA 4.0) + ảnh mờ tổng hợp, xuất `eval/dataset/LICENSE_MANIFEST.json`.
- `npm run eval` — Chạy đánh giá Offline/Mock (Recall@5 món tương tự, kiểm tra ảnh mờ, tuân thủ JSON Schema).
- `npm run eval --live` — Chạy benchmark live với Gemini (cần `GEMINI_API_KEY` trong `.env`).
- `npm run build:embeddings` — Tạo local vector index 768 chiều (`data/dish-embeddings.json`) bằng `gemini-embedding-2` (cần `GEMINI_API_KEY`).

## Cấu hình `.env` (chỉ lưu trên máy chủ, tuyệt đối không commit)
Sao chép `.env.example` thành `.env` và điền `GEMINI_API_KEY`:
```env
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
EMBEDDING_MODEL=gemini-embedding-2
PORT=8888
ALLOWED_ORIGINS=http://localhost:8888,http://127.0.0.1:8888
```

## Kiến trúc & Bảo mật
- **Lõi AI mặc định**: `gemini-3.5-flash-lite` khóa allowlist phía server (từ chối model từ client với HTTP `400`), dùng Structured Outputs (`responseMimeType: "application/json"` + `responseJsonSchema`) và `thinkingConfig: { thinkingLevel: "LOW" }`. Tắt `google_search` mặc định; chỉ bật khi người dùng chủ động bấm **"Tra cứu thêm nguồn"**.
- **Bảo mật API**: Origin check (`403`), sliding-window rate limit (`429`), giới hạn ảnh giải mã ≤ 4 MB (`413`), kiểm tra magic bytes JPEG/PNG/WebP/GIF (`400`), không lưu ảnh người dùng trên máy chủ.
- **Quyền riêng tư**: Ảnh được nén ≤ 1024px JPEG `0.78` qua Canvas trên trình duyệt (tự động xóa EXIF/GPS). Service Worker (`sw.js`) hỗ trợ xem món mẫu & danh mục 50 món ngoại tuyến và tuyệt đối bypass `/api/*`, `/.netlify/functions/*`.

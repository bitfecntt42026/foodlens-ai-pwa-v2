# HARDWARE.md — Cấu hình phần cứng & Môi trường thực tế

*Ghi nhận ngày: 2026-12-31*

## 1. Thông số máy chủ phát triển / inference local

| Thành phần | Thông số đo thật |
|-----------|------------------|
| Hệ điều hành | Ubuntu 24.04.x LTS — Linux `7.0.0-56-generic x86_64` |
| CPU | `12th Gen Intel(R) Core(TM) i5-12450HX` |
| GPU rời | **NVIDIA GeForce RTX 3050 6GB Laptop GPU** (`GN20-P0-R-K2`) |
| VRAM | **6.144 MiB (6 GB)** — trống ~5.664 MiB (Xorg/GNOME/app đang dùng ~480 MiB) |
| Driver / CUDA UMD | `NVIDIA-SMI 620.73.04` / `CUDA 13.5` |
| RAM | **11 GiB** (khả dụng **~8,0 GiB** lúc nghỉ) |
| Swap | 9,7 GiB |
| Ổ đĩa trống (`/`) | **41 GiB** khả dụng trên `/dev/nvme0n1p7` (tổng 77G, đã dùng 33G = 46%) |
| Node.js | `v26.14.0` |
| Python | `Python 3.12.3` (`pip3` có sẵn; chưa có `torch`, `onnxruntime`, `transformers`, `faiss`, `ollama`) |

## 2. Đánh giá khả năng chạy AI Local

- **Có GPU rời NVIDIA RTX 3050 6GB** → hoàn toàn đủ để chạy nhanh (< 1–3s/ảnh) các mô hình:
  - **Phương án A (SigLIP 2 + FAISS + ảnh tham chiếu)**: `google/siglip2-so400m-patch14-384` (FP16 ~1,7–2 GB VRAM, cực nhanh trên Tensor Cores RTX 3050).
  - **Phương án B (Fine-tune model nhẹ)**: `EfficientNet-B0` / `ConvNeXt-Tiny` (AMP FP16, ~1,5–2,5 GB VRAM).
  - **Phương án C (Ollama VLM local)**: `qwen3-vl:2b` hoặc `gemma4:e4b` lượng tử hóa 4-bit (~2–4 GB VRAM; phù hợp chạy dự phòng khi độ tin cậy thấp hoặc đa món).
- **Ngân sách tải về**: Giữ tổng dung lượng cài đặt (PyTorch CUDA + model + dataset tham chiếu + Ollama nếu dùng) **< 15 GB** (dưới ngưỡng 20 GB phải dừng hỏi chủ đầu tư). Còn dư > 25 GB NVMe.

## 3. Nền tảng app & Kiến trúc chạy trên điện thoại

- **Nền tảng hiện tại**: Progressive Web App (PWA) thuần HTML/CSS/JS + Node.js ESM proxy (`server/dev-server.mjs`, cổng `8888`) + kho tri thức local `data/vn-dishes.json` (125 món Việt & quốc tế).
- **Kiến trúc cho điện thoại (Bước 6)**:
  - **Trên điện thoại (client-side)**: Nén ảnh ≤ 896px (xóa EXIF/GPS), kiểm tra ảnh mờ/tối, tăng sáng ảnh tối, cache lịch sử và **toàn bộ danh mục 125 món + công thức + dinh dưỡng + món tương tự** chạy offline ngay trên máy qua `sw.js`.
  - **Nhận diện AI trên điện thoại**: Ưu tiên server inference chạy trên PC (RTX 3050) trong **cùng mạng Wi-Fi LAN** (`http://<LAN-IP>:8888`) vì model SigLIP 2 / VLM 2–4 GB quá nặng để chạy ổn định trong trình duyệt di động phổ thông. Server Node bind `0.0.0.0:8888` và tự in địa chỉ LAN khi chạy `npm run dev`.
  - **Lưu ý bảo mật Wi-Fi**: Chỉ chấp nhận origin cùng host / mạng LAN nội bộ (`localhost`, `127.0.0.1`, `192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`), vẫn chặn origin lạ từ Internet (`403`).

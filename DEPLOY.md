# DEPLOY.md — Hướng dẫn Triển khai & Vận hành FoodLens AI (Web + Home Hybrid)

*Cập nhật: 2026-12-31 | Kiến trúc: **Browser ONNX (WebGPU/WASM) là chính → Home Server (Tailscale Funnel) là dự phòng tùy chọn → Gemini OFF mặc định***

> **Trạng thái link web công khai**:
> - **Đã deploy & kiểm chứng trực tiếp**: **`https://foodlens-ai-pwa-bitfe.netlify.app`** (`deployId: 6b35b46b903f4acc4745966e`, `app.js?v=2.8`, **`AI Trình duyệt · WebGPU`** chạy thực tế trên viewport di động `390×844` khi máy ở nhà tắt, nhận diện **`Phở Bò` 88%** với `0` lệnh gọi `/api/analyze`, `0` lỗi console, `/.env` & `/server/home-server.mjs` trả `404`).

---

## 1. Sơ đồ kiến trúc tổng thể

```mermaid
flowchart LR
    U["Người dùng (Điện thoại / Desktop PWA)"] -->|"Mở web tĩnh (Netlify HTTPS)"| PWA["FoodLens AI PWA<br/>index.html + sw.js + data/vn-dishes.json (125 món)"]
    PWA -->|"Lần đầu tải ~66.71 MB (lưu Cache API)"| HF["HuggingFace CDN (CORS *)<br/>vision_model_q4f16.onnx (52.66 MB)<br/>+ public/models/foodlens-prototypes (1.55 MB)"]
    PWA -->|"Luồng chính (100% trên trình duyệt,<br/>0 gửi ảnh ra ngoài, Home OFF vẫn chạy)"| W["Web Worker<br/>ONNX Runtime Web (WebGPU → WASM)"]
    W -->|"Đủ tin cậy → Hiển thị ngay<br/>Calo, Công thức, 4 món tương tự"| U
    W -.->|"TÙY CHỌN: Chỉ khi người dùng bật<br/>'Máy ở nhà (Dự phòng)' & độ tin cậy thấp<br/>hoặc bấm 'Hỏi lại máy ở nhà'"| TF["Tailscale Funnel (HTTPS công khai)<br/>CHỈ mở cổng 8890"]
    TF -->|"Proxy về loopback"| HS["server/home-server.mjs<br/>127.0.0.1:8890<br/>Origin 403 · Password scrypt 401/503 · Rate-limit 429<br/>Ảnh <= 4MB · Magic bytes · 0 ghi ổ đĩa"]
    HS -->|"Nội bộ 127.0.0.1:11434 (KHÔNG mở Internet)"| OL["Ollama gemma3:4b (RTX 3050 6GB)"]
    HS -->|"Nội bộ 127.0.0.1:8889 (KHÔNG mở Internet)"| SG["SigLIP 2 SO400M + FAISS (tùy chọn)"]
    HS -.->|"Nếu máy ở nhà tắt / timeout 12s / 401 / 429 / 5xx:<br/>Tự giữ nguyên Top-3 AI trình duyệt"| U
```

### Nguyên tắc vận hành bắt buộc
- **Hoạt động ngay cả khi máy ở nhà TẮT**: AI trình duyệt (`siglip2-base-patch16-384` Q4F16) + 125 món trong `data/vn-dishes.json` chạy hoàn toàn trên thiết bị người dùng.
- **Gemini API tắt mặc định**: Không cần `GEMINI_API_KEY`, không phát sinh chi phí cloud.
- **Chỉ mở duy nhất cổng `8890`** qua Tailscale Funnel (đã khóa mật khẩu `scrypt` + Origin allowlist + rate limit 15 req/phút/IP). **Tuyệt đối không** mở cổng `11434` (Ollama) hay `8889` (SigLIP 2).

---

## 2. Bước 1 — Cài Tailscale, đăng nhập & bật Funnel (CHỈ cổng `8890`)

Chạy trực tiếp trên máy Ubuntu ở nhà (máy cài RTX 3050):

```bash
# 1. Cài Tailscale CLI
curl -fsSL https://tailscale.com/install.sh | sh

# 2. Đăng nhập tài khoản Tailscale (làm theo link xác thực hiển thị trên terminal)
sudo tailscale up
```

Sau đó mở **Tailscale Admin Console → DNS** (chỉ làm 1 lần):
1. Bật **MagicDNS**.
2. Bật **HTTPS Certificates**.
3. Đảm bảo ACL cho phép **Funnel** trên máy này.

Tiếp theo, bật Funnel **CHỈ** cho cổng `8890`:

```bash
cd "/home/vincent/Bản tải về/foodlens-ai-pwa-v2"

# Bật Funnel HTTPS cho http://127.0.0.1:8890
bash scripts/setup-tailscale-funnel.sh on

# Kiểm tra lại trạng thái và ghi nhớ URL dạng https://<ten-may>.<tailnet>.ts.net
bash scripts/setup-tailscale-funnel.sh status
```

> **Kiểm tra an toàn**: Kết quả `tailscale funnel status` chỉ được phép trỏ tới `http://127.0.0.1:8890`. Tuyệt đối không được xuất hiện cổng `11434` hay `8889`.

---

## 3. Bước 2 — Đặt mật khẩu `scrypt` & bật tự khởi động `systemd --user`

> **Đã kiểm định cú pháp**: `systemd/foodlens-home-ai.service` đã vượt qua `systemd-analyze --user verify` với **0 lỗi / 0 cảnh báo** (đã bọc ngoặc kép `Environment="OLLAMA_MODELS=..."` cho đường dẫn có dấu cách).

```bash
cd "/home/vincent/Bản tải về/foodlens-ai-pwa-v2"

# 1. Tạo hash mật khẩu scrypt (tối thiểu 8 ký tự) và ghi vào .env (gitignored)
#    Thay <mat-khau-manh-cua-ban> bằng mật khẩu riêng của bạn
bash scripts/setup-home-server.sh hash '<mat-khau-manh-cua-ban>' >> .env

# 2. Kiểm tra chế độ nguồn AC (đảm bảo máy không tự ngủ khi cắm điện)
gsettings get org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type
# Kỳ vọng: 'nothing'
# Nếu khác 'nothing', chạy:
# gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type 'nothing'

# 3. Cài đặt và khởi chạy service user (không cần sudo, tự khởi động lại khi lỗi)
bash scripts/setup-home-server.sh install
systemctl --user daemon-reload
systemctl --user enable --now foodlens-home-ai.service

# 4. Kiểm tra trạng thái & health nội bộ
bash scripts/setup-home-server.sh status
curl -s http://127.0.0.1:8890/api/home-health
# Kỳ vọng: {"ok":true,"ready":true,"backend":"ollama","model":"gemma3:4b"}
```

*(Tùy chọn để service chạy ngay cả khi bạn đăng xuất desktop session: `loginctl enable-linger "$USER"`.)*

*(Tùy chọn để tăng tốc độ & độ chính xác lên mức tối đa Top-3 87.9%: chạy song song `local_ai/server.py` trên `127.0.0.1:8889`, lưu ý kiểm soát VRAM trên RTX 3050 6GB như ghi chú trong `HOME_SERVER.md`.)*

---

## 4. Bước 3 — Kết nối trong giao diện web (`"Máy ở nhà (Dự phòng)"`)

1. Mở ứng dụng web FoodLens AI (link dự kiến: **`https://foodlens-ai-pwa-bitfe.netlify.app`** — *chờ xác nhận deploy cuối cùng*).
2. Ở cột trái, bấm mở ngăn kéo **`Máy ở nhà (Dự phòng)`** (mặc định đang **Tắt**).
3. Điền 2 ô:
   - **URL máy ở nhà**: dán URL Tailscale Funnel từ Bước 1, ví dụ `https://<ten-may>.<tailnet>.ts.net` (không cần `/api/...` ở cuối).
   - **Mật khẩu truy cập**: nhập mật khẩu gốc bạn đã chọn ở Bước 2.
4. *(Tùy chọn)* Tích **`Chỉ nhớ trong phiên tab này (sessionStorage)`** nếu muốn giữ qua lần F5 trong cùng tab. Nếu không tích, mật khẩu chỉ nằm trong RAM và biến mất ngay khi tải lại trang. **Mật khẩu tuyệt đối không bao giờ lưu vào `localStorage`.**
5. Bấm **`Kiểm tra kết nối`** → thấy dòng xanh `Kết nối thành công · gemma3:4b` (hoặc `siglip2+gemma3:4b`), sau đó bấm **`Lưu cấu hình`**.
6. Khi chụp ảnh:
   - AI trình duyệt chạy trước.
   - Nếu độ tin cậy thấp hoặc bạn bấm nút **`Hỏi lại máy ở nhà (mạnh hơn)`**, trình duyệt sẽ gọi Home Server.
   - Nếu máy ở nhà đang tắt / mất mạng / quá 12 giây, giao diện **tự động giữ nguyên kết quả Top-3 của AI trình duyệt** và hiện thông báo mềm, không bao giờ bị treo hay trắng trang.

---

## 5. Bước 4 — Tắt truy cập công khai NGAY LẬP TỨC (Kill Switch)

Khi không muốn máy ở nhà nhận kết nối từ Internet nữa (ra ngoài, tắt máy, hoặc thu hồi khẩn cấp), chạy đúng 2 lệnh sau:

```bash
cd "/home/vincent/Bản tải về/foodlens-ai-pwa-v2"

# 1. Tắt hoàn toàn Tailscale Funnel (ngắt truy cập HTTPS từ Internet ngay lập tức)
bash scripts/setup-tailscale-funnel.sh off

# 2. Dừng Home Server (Node gateway + Ollama) trên máy ở nhà
systemctl --user stop foodlens-home-ai.service

# (Tùy chọn) Tắt luôn chế độ tự khởi động khi reboot:
systemctl --user disable foodlens-home-ai.service

# Kiểm tra chắc chắn không còn Funnel hay tiến trình nào mở:
bash scripts/setup-tailscale-funnel.sh status
systemctl --user is-active foodlens-home-ai.service || true
```

> Sau khi tắt máy ở nhà, ứng dụng web trên điện thoại **vẫn tiếp tục nhận diện món ăn bình thường bằng AI trình duyệt** (không gián đoạn).

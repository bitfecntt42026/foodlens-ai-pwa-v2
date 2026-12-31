# HOME_SERVER.md — FoodLens AI Secured Home Server (Ollama `gemma3:4b` + SigLIP 2 Hybrid)

*Cập nhật: 2026-12-31 | Nhánh: `swarm/server` | Phần cứng: Ubuntu 24.04, i5-12450HX, 11 GiB RAM, **NVIDIA GeForce RTX 3050 6GB Laptop GPU (CUDA 13.5)***

## 1. Kiến trúc bảo mật & Kết nối

- **Gateway Node.js zero-dep (`server/home-server.mjs`)** lắng nghe **chỉ trên `127.0.0.1:8890`**.
- **Ollama v0.40.26 local (`models/ollama/bin/ollama`)** lắng nghe **chỉ trên `127.0.0.1:11434`** (`OLLAMA_MODELS=models/ollama-models`, cài không cần `sudo`).
- **SigLIP 2 SO400M local (`local_ai/server.py`)** tùy chọn chạy song song trên `127.0.0.1:8889`.
- **TUYỆT ĐỐI KHÔNG** mở cổng `11434` (Ollama) hay `8889` (SigLIP 2) ra Internet. Chỉ expose cổng **`8890`** qua **Tailscale Funnel** (`scripts/setup-tailscale-funnel.sh`).

### Lớp bảo vệ bắt buộc trên `server/home-server.mjs`
| Kiểm tra | Hành vi |
|---|---|
| Chưa cấu hình mật khẩu (`HOME_AI_PASSWORD_HASH` / `HOME_AI_PASSWORD`) | Fail closed **`503 AUTH_NOT_CONFIGURED`** |
| Thiếu / sai header `X-FoodLens-Password` | So sánh constant-time (`crypto.timingSafeEqual`, hỗ trợ `scrypt:<salt>:<hash>` ưu tiên, SHA-256 hex, hoặc plaintext fallback) → **`401 UNAUTHORIZED`** |
| Origin lạ ngoài allowlist (`https://foodlens-ai-pwa-bitfe.netlify.app`, `http://localhost:*`, `http://127.0.0.1:*`, `HOME_AI_ALLOWED_ORIGINS`) | **`403 ORIGIN_NOT_ALLOWED`** (kể cả `OPTIONS` preflight) |
| Rate limit trượt bounded-LRU | **15 req/phút/IP** → **`429 RATE_LIMITED`** kèm `Retry-After` |
| Kích thước ảnh decoded > 4 MB | **`413 PAYLOAD_TOO_LARGE`** |
| Base64 lỗi, magic bytes không phải JPEG/PNG/WebP/GIF, khóa `__proto__`/`constructor`/`prototype` | **`400`** |
| Lưu trữ ảnh người dùng | **Không bao giờ ghi ảnh xuống ổ đĩa** (đã xác nhận bằng unit test theo dõi `os.tmpdir()`) |
| `GET /api/home-health` | Trả tối thiểu `{ ok, ready, backend, model }`, **0 secret / 0 đường dẫn nội bộ** |

## 2. Kết quả Benchmark thực tế (tập `eval/dataset/LICENSE_MANIFEST.json`, 0 chỉnh sửa `eval/`)

| Backend | Mẫu test | Top-1 | Top-3 | Non-Food | Multi-Dish (Slugs) | Blur T1/T3 | Dark T1/T3 | P50 / Mean / P95 | VRAM | Ổ đĩa mới |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| **Ollama `gemma3:4b` standalone (Q4_K_M)** | 32* | **60.0% (6/10)** | **60.0% (6/10)** | **100.0% (5/5)** | 1/5 (2/10) | 2/6 / 2/6 | 3/6 / 3/6 | **2,968.8 / 3,083.0 / 3,783.6 ms** | **2.9 GB (100% GPU)** | **5.8 GB** (`2.6G` bin + `3.2G` model) |
| **Hybrid (SigLIP 2 + `gemma3:4b`, 35/166 escalated)** | 166 | **77.3% (102/132)** | **87.9% (116/132)** | **100.0% (12/12)** | **4/6 (9/12)** | 4/8 / 4/8 | 6/8 / **7/8** | **366.6 / 983.5 / 3,573.3 ms** | 2.35 GB / 2.9 GB | — |
| *Đối chiếu SigLIP 2 SO400M + FAISS (A5, `LOCAL_AI.md`)* | 166 | *80.3% (106/132)* | *87.9% (116/132)* | *100.0% (12/12)* | *4/6 (12/12)* | *4/8 / 4/8* | *7/8 / 7/8* | *351.4 / 331.0 / 389.9 ms* | *2.35 GB* | *(đã có)* |
| *Đối chiếu `qwen3-vl:2b-instruct-q4_K_M` cũ (`LOCAL_AI.md`)* | 32* | *20.0% (5/25)* | *20.0% (5/25)* | *100.0% (2/2)* | *1/1 (2/2)* | *1/2 / 1/2* | *1/2 / 1/2* | *2,748 / 2,655 / 3,114 ms* | *~2.6 GB* | *4.4 GB* |

*\*Mẫu phân tầng 32 ảnh (`--limit 32`), 0 lỗi trên RTX 3050 6GB (`4,099 MiB / 6,144 MiB` total GPU khi nạp `gemma3:4b` 100% GPU, còn trống `1,718 MiB`).*

### Nhận xét kỹ thuật
1. **`gemma3:4b`** mạnh gấp **3×** `qwen3-vl:2b-instruct-q4_K_M` về món Việt (`60%` vs `20%` Top-1, `100%` từ chối Non-Food, chạy **100% GPU** ở `P50 = 2.97s`, mọi ảnh `< 4s`).
2. **Tổng dung lượng tải mới**: `2.6G` (Ollama binary v0.40.26) + `3.2G` (`gemma3:4b` Q4_K_M) = **`5.8 GB`** (**< 10 GB** ngân sách, không đụng tới `models/siglip2-so400m-patch14-384-fp16` hay `data/local-ai-index.npz`).
3. **Ở chế độ Hybrid**, giữ **Top-3 = 87.9% (116/132)** và **Non-Food = 100% (12/12)** với `P50 = 367 ms / P95 = 3.57s`. Do SigLIP 2 SO400M + FAISS vẫn nhỉnh hơn ở Top-1 các món bún/phở Việt chi tiết (`80.3%` vs `77.3%`), `server/home-server.mjs` đặt trọng số **`0.65` SigLIP 2 / `0.35` `gemma3:4b`** và chỉ escalate khi độ tin cậy thấp / gần ngưỡng non-food / đa món / có `userHint`.
4. **Lưu ý VRAM khi chạy đồng thời**: `SigLIP 2 (2.35 GB) + gemma3:4b (2.9 GB) + desktop (~0.4 GB) ≈ 5.65 GB / 6.14 GB` khá sát trần 6 GB. Khuyến nghị chạy `gemma3:4b` **standalone** trong service nhà, hoặc chấp nhận Ollama tự chia một phần layer sang RAM khi bật cùng SigLIP 2.

## 3. Thiết lập mật khẩu & Auto-start (không cần `sudo`)

### 3.1. Tạo hash mật khẩu `scrypt` (không lưu mật khẩu gốc trong git)
```bash
bash scripts/setup-home-server.sh hash '<mat-khau-manh-cua-ban>' >> .env
```
*(Đảm bảo `.env` nằm trong `.gitignore`; tuyệt đối không commit `.env`.)*

### 3.2. Kiểm tra chế độ nguồn AC (chống ngủ)
Đã kiểm tra thực tế trên máy:
```text
gsettings get org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type
-> 'nothing'
```

### 3.3. Cài systemd user service (`Restart=on-failure`)
```bash
bash scripts/setup-home-server.sh install
systemctl --user daemon-reload
systemctl --user enable --now foodlens-home-ai.service
bash scripts/setup-home-server.sh status
```
Kiểm tra sức khỏe nội bộ:
```bash
curl http://127.0.0.1:8890/api/home-health
```

### 3.4. Mở HTTPS ra Internet an toàn bằng Tailscale Funnel (CHỈ cổng `8890`)
*(Hiện máy chưa cài `tailscale` CLI; agent không chạy `sudo` hay đăng nhập tương tác.)*
```bash
# 1. Cài Tailscale: curl -fsSL https://tailscale.com/install.sh | sh
# 2. Đăng nhập:     sudo tailscale up
# 3. Bật MagicDNS + HTTPS + Funnel ACL trên Tailscale Admin Console
# 4. Bật Funnel CHỈ cho cổng 8890:
bash scripts/setup-tailscale-funnel.sh on
bash scripts/setup-tailscale-funnel.sh status   # Kiểm tra KHÔNG có 11434 hay 8889
bash scripts/setup-tailscale-funnel.sh off      # Tắt khi không dùng
```

## 4. Kiểm thử & Trạng thái tiến trình
- **Unit & integration tests**: `node --test tests/home-server.test.mjs` (**8/8 pass**) | toàn repo `npm test` (**96/96 pass**).
- **Trạng thái khi bàn giao**: Không để lại tiến trình Ollama nền mồ côi sau benchmark (script benchmark tự dọn qua `trap EXIT`). Người dùng bật tự động khi cần bằng `systemctl --user enable --now foodlens-home-ai.service`.

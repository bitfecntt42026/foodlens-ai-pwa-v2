# BAOCAO.md — Kiểm chứng độc lập FoodLens AI v2 (Trước / Sau)

- **Người kiểm chứng**: `@verifier` (Bước 3 — Review độc lập, Benchmark & Gác cổng cuối)
- **Nhánh / commit cuối đã review & test**: `swarm/verifier` đã merge `feat/foodlens-v2` gồm đủ `@bug` (`073baa8`), `@muot` (`21f4573`), `@ai` (`de8ac2b` + Fix Round 1/3 `140dc4c` + Fix Round 2/3 `e35c91c`) trên nền baseline `082ccfb`
- **Ngày đo**: `2026-12-30`
- **Model**: `gemini-3.5-flash-lite` (allowlist phía server), `concurrency=1`
- **Bộ test cố định**: 166 ảnh / 61 món (46 VN + 15 quốc tế), license 100% hợp lệ (`eval/dataset/LICENSE_MANIFEST.json`)
- **Baseline so sánh**: [BASELINE.md](BASELINE.md) + `eval/baseline-results.json` (`concurrency=3`, 140/166 HTTP 200, 26 lỗi HTTP 429)

---

## 1. Tóm tắt điều hành

**Kết luận cuối phiên: `CHƯA ĐẠT` Tiêu chí 3a (bị chặn đo live bởi `HTTP 429` hết hạn mức ngày của Gemini API key) — 6/7 hạng mục tiêu chí đã ĐẠT.**

- **Đã ĐẠT hoàn toàn**:
  - **Tiêu chí 1 (Lỗi & Test)**: **0** lỗi Critical/High còn lại trong `BUGS.md`; `npm test` đạt **75/75 pass** (20 suites, 0 fail, 0 skip); Zero-Leakage **0/166**.
  - **Tiêu chí 2 (Tốc độ ≥ 30%)**: ở lượt đo live mới nhất (Run 3 trên `140dc4c`), **`p50LatencyMs = 3.804 ms` (−40,1%)** và **`meanLatencyMs = 4.351,2 ms` (−35,9%)** đều vượt ngưỡng ≥ 30%; `appOpen` qua `gzip` đạt **1,08 ms / 30.050 B (−70,4% byte)**.
  - **Tiêu chí 3b & 3c (Top-3 & độ phủ món)**: **Top-3 = 88,6% (117/132)** (khớp 112 ảnh: **89,3%**), **Top-5 = 89,4% (118/132)**, **`uniqueDishesCorrect = 54/61`** (Run 2: `55/61`).
- **CHƯA ĐẠT / Bị chặn đo live — Tiêu chí 3a (`Top-1 > 77,7%`)**:
  - Số đo live thật gần nhất: Run 2 (`6f405fe`) đạt **75,0% (99/132)** (khớp 112: **74,1%**); Run 3 (`140dc4c`) đạt **72,0% (95/132)** (khớp 112: **71,4%**) — đều vượt baseline Raw (`65,9%`) nhưng **chưa vượt baseline HTTP-200-only (`77,7%`)**.
  - 3 bản sửa nguyên nhân gốc rễ (`e35c91c`: chống substring hijack `matchDish`, chống nhiễm độc `SemanticCache`, và nới ngưỡng Visual RAG Top-1 rescue có bảo vệ ca tự tin ≥ 0,88) đã được merge vào `feat/foodlens-v2`, review đạt và pass **75/75** unit test, **nhưng CHƯA được xác nhận bằng lượt đo live mới** do khóa `GEMINI_API_KEY` trong `.env` đã cạn hạn mức ngày (`HTTP 429: "You exceeded your current quota"`).

### Bảng kiểm tiêu chí hoàn thành (trạng thái cuối)

| # | Tiêu chí | Ngưỡng | Số đo thật gần nhất | Kết quả |
|---|----------|--------|----------------------|---------|
| 1a | Lỗi Critical/High còn lại trong `BUGS.md` | 0 | **0** (6/6 High + 5/5 Medium + 2 cross-team đã sửa) | **ĐẠT** |
| 1b | `npm test` (trên `e35c91c`) | 100% pass | **75/75 pass** (20 suites, 0 fail, 0 skip) | **ĐẠT** |
| 1c | Zero-Leakage (`visual-rag-index.json` vs `eval/dataset/`) | 0/166 | **0/166** (commonsFile, normalized, sourceUrl File:, sha256) | **ĐẠT** |
| 2a | `p50LatencyMs` nhanh hơn ≥ 30% | ≤ 4.446 ms | **3.804 ms (−40,1%)*** (Run 3) | **ĐẠT** |
| 2b | `meanLatencyMs` nhanh hơn ≥ 30% | ≤ 4.750 ms | **4.351,2 ms (−35,9%)*** (Run 3) | **ĐẠT** |
| 3a | Top-1 > cả Raw (`65,9%`) **và** HTTP-200-only (`77,7%`) | > 77,7% | Run 2: **75,0%** (khớp 112: `74,1%`); Run 3: **72,0%** (khớp 112: `71,4%`); `e35c91c` **chưa đo live do hết quota ngày HTTP 429** | **CHƯA ĐẠT** *(chặn đo live)* |
| 3b | Top-3 ≥ 85% và > cả hai baseline | ≥ 85% | **88,6% (117/132)**; khớp 112: **89,3%** (Run 3) | **ĐẠT** |
| 3c | `uniqueDishesCorrect` > 50/61 | > 50 | **54/61** (Run 3) / **55/61** (Run 2) | **ĐẠT** |

\* Run 3 đo trên 143 ảnh HTTP 200 (toàn bộ 132/132 ảnh món ăn + 11/12 ảnh phi đồ ăn; 23 ảnh cuối `#144–166` gặp `HTTP 429` khi chạm RPD ngày).

---

## 2. Bảng so sánh Trước / Sau (Baseline vs Run 2 vs Run 3)

> [!IMPORTANT]
> Không có số đo bị suy diễn hay ước lượng cho `e35c91c`. Mọi con số live trong bảng dưới đều đo trực tiếp trên commit ghi rõ ở tiêu đề cột.

| Chỉ số | Baseline — Raw 166 (`082ccfb`) | Baseline — HTTP 200 (`140`) | Run 2 — `6f405fe` (166/166 OK) | **Run 3 — `140dc4c` (143/166 OK; 132/132 food OK)** |
|--------|--------------------------------|-----------------------------|-------------------------------|----------------------------------------------------|
| App Open (harness, 7 asset, raw) | 13,6 ms / 101.390 B | 13,6 ms | 8,3 ms / 111.797 B | **6,9 ms** / 111.797 B (−49,3% thời gian) |
| App Open (đo riêng, cùng 7 đường dẫn, `gzip`, TB 5 lượt) | — | — | **1,08 ms / 30.050 B** | **1,08 ms / 30.050 B** (−70,4% byte vs baseline) |
| ETag lặp lại (`styles.css`) | 200 (gửi lại hết) | — | **304 (0 B)** | **304 (0 B)** |
| **Mean latency** | 6.785,7 ms | 6.785,7 ms | 5.152,6 ms (−24,1%) | **4.351,2 ms (−35,9%)** |
| **P50 latency** | 6.352 ms | 6.352 ms | 3.854 ms (−39,3%) | **3.804 ms (−40,1%)** |
| P95 latency | 13.029 ms | 13.029 ms | 10.818 ms (−17,0%) | **8.997 ms (−30,9%)** |
| **Top-1** (vn + intl) | 65,9% (87/132) | **77,7% (87/112)** | 75,0% (99/132) | **72,0% (95/132)** |
| Top-1 (tập con khớp đúng 112 ảnh) | — | **77,7% (87/112)** | 74,1% (83/112) | **71,4% (80/112)** |
| **Top-3** (vn + intl) | 66,7% (88/132) | 78,6% (88/112) | 87,1% (115/132) | **88,6% (117/132)** (khớp 112: **89,3%**) |
| Top-5 (vn + intl) | 68,2% (90/132) | 80,4% (90/112) | 87,9% (116/132) | **89,4% (118/132)** (khớp 112: **90,2%**) |
| VN Top-1 | 64,5% (71/110) | 76,3% (71/93) | 74,5% (82/110) | **71,8% (79/110)** |
| Intl Top-1 | 72,7% (16/22) | 84,2% (16/19) | 77,3% (17/22) | **72,7% (16/22)** |
| **`uniqueDishesCorrect`** | 50/61 | 50/61 | **55/61** | **54/61** |
| Non-Food rejection | 75,0% (9/12) | 100% (9/9) | **100% (12/12)** | 100% HTTP-200 (`11/11`); 91,7% Raw (`11/12`, 1 × 429) |
| Multi-Dish (`isMultiDish=true`) | 66,7% (4/6; slug 9/12) | 66,7% | **83,3% (5/6; slug 10/12)** | *Chưa đo được (6/6 HTTP 429 hết RPD)* |
| Blur live Top-1 | 87,5% (7/8) | 87,5% (7/8) | 62,5% (5/8) | *Chưa đo được (8/8 HTTP 429 hết RPD)* |
| Dark live Top-1 | 37,5% (3/8) | 60,0% (3/5) | 50,0% (4/8) | *Chưa đo được (8/8 HTTP 429 hết RPD)* |
| Blur/Dark pre-check (client) | 100% (19/19) | 100% | **100% (19/19)** | **100% (19/19)** |
| Tier-1 Similar Recall@5 | 100% (15/15) | 100% | **100% (15/15)** | **100% (15/15)** |
| Schema compliance | 83,1% (138/166) | 98,6% (138/140) | **100% (166/166)** | **100% HTTP-200 (`143/143`)**; 86,1% Raw (`143/166`) |
| Chi phí / 1.000 lượt | $0,2754 | $0,2754 | $0,2710 | **$0,2376** (143 ảnh 200) |
| Lỗi HTTP | 26 × 429 | — | **0** | 23 × 429 (từ ảnh `#144–166`, hết RPD ngày) |

### Ghi chú trung thực về 3 lượt đo live & trạng thái quota
- **Run 1 (`07:12–08:12Z`, `6f405fe`)**: bị 62/166 `HTTP_429` (ảnh 1–63) trước lúc reset quota; không dùng để chấm tiêu chí.
- **Run 2 (`12:32–12:47Z`, `6f405fe`)**: sạch 100% (166/166 HTTP 200, 888,3 s).
- **Run 3 (`12:52–13:20Z`, `140dc4c`)**: 143 ảnh đầu (đủ **132/132 ảnh món ăn** + 11 ảnh non-food) sạch 100% HTTP 200; ảnh `#144–166` gặp `HTTP 429` do hết hạn mức RPD ngày.
- **Sau khi merge `e35c91c` (`13:24Z`)**: kiểm tra đầu dò 4 token của `@coordinator` xác nhận khóa API trong `.env` vẫn trả `HTTP 429 ("You exceeded your current quota")`. Cần chờ reset RPD ngày (hoặc đổi khóa API khác) rồi chạy lại `node eval/run-eval.mjs --live --concurrency=1` để xác nhận Top-1 và 23 ảnh hard-case trên `e35c91c`.

---

## 3. Kiểm chứng Zero-Leakage

Đối chiếu độc lập `data/visual-rag-index.json` (127 ảnh tham chiếu / 45 món) với `eval/dataset/LICENSE_MANIFEST.json` (166 ảnh):

| Phép so khớp | Số trùng |
|--------------|----------|
| `commonsFile` khớp nguyên văn | **0 / 166** |
| `commonsFile` chuẩn hóa (decode URI, bỏ `File:`, `_`→khoảng trắng, chữ thường) | **0 / 166** |
| Tên `File:` trích từ `sourceUrl` | **0 / 166** |
| `sha256` | **0 / 166** (166/166 ảnh eval có sha256) |

Test bất biến trong `tests/embeddings.test.mjs` pass. Baseline cũ có 7/132 ảnh trùng; hiện là **0**.

---

## 4. Tổng hợp sửa lỗi, tối ưu & nâng cấp AI

### `@bug` — [BUGS.md](BUGS.md) (`073baa8`)
- **6/6 lỗi High FIXED**: rò rỉ bộ nhớ rate-limiter (LRU cap 2.000 mục), che secret (`Bearer`, `x-goog-api-key`, `?key=`), feedback validation + prototype-pollution + disk write `try/catch`, camera double-start race, camera `NotReadableError` + rò stream khi `play()` lỗi, history `QuotaExceededError` progressive eviction.
- **5/5 lỗi Medium FIXED** + 2 ghi chú liên nhóm (`BUG-SRV-1` ở `dev-server.mjs:221-227` và `BUG-APP-1` ở `app.js:635-641`) đều đã xác minh được sửa trong code.
- Thêm `tests/bug-regressions.test.mjs` (10 test).

### `@muot` — [PERF_UX.md](PERF_UX.md) (`21f4573`)
- `dev-server.mjs`: gzip + weak `ETag` + `304 Not Modified` + mtime static buffer cache + `keepAliveTimeout` → giảm **70,4%** wire bytes (đo độc lập: `30.050 B` vs `101.390 B` baseline, `appOpenMs` `1,08 ms`).
- Nén ảnh client từ 1024 px xuống **896 px**, tự nâng sáng ảnh tối bằng LUT gamma, client LRU cache 20 mục + in-flight dedupe + timeout 25 s, nút "Thử lại" đếm ngược 429, nút "Sửa kết quả", skeleton 3 bước.

### `@ai` (`de8ac2b` → Fix Round 1/3 `140dc4c` → Fix Round 2/3 `e35c91c`)
- **Nền tảng (`de8ac2b`)**: catalog **100 → 125 món**; Visual RAG **75 → 127 ảnh / 45 món** (0/166 trùng eval); chạy `embedImage` song song `generateContent` + compact schema.
- **Fix Round 1/3 (`140dc4c`)**: giới hạn retry budget `< 22 s`, `maxOutputTokens: 768`, guard JSON-repair retry, alias `"Nem lụi"`, cue `banh-xeo`/`banh-khot` & ảnh mờ, dọn `FALLBACK_DOTENV` / `tMap` / `"50 món"` → đưa cả **P50 (−40,1%)** và **Mean (−35,9%)** vượt mốc ≥ 30%.
- **Fix Round 2/3 (`e35c91c`, đã merge + review + pass 75/75 unit test, chờ đo live)**:
  1. **Chống substring hijack `matchDish()` (`server/core/catalog.mjs`)**: thêm alias cho `beef-burger` (`bánh mì kẹp thịt bò`, `bánh mì burger`, `burger thịt bò`) và `bo-kho` (`bò kho bánh mì`, `bánh mì chấm bò kho`), ưu tiên điểm khớp cho alias nhiều từ/cụ thể hơn thay vì bị `"banh mi"` cướp kết quả.
  2. **Chống nhiễm độc `SemanticCache` (`server/core/analyzer.mjs`)**: nâng ngưỡng `defaultSemanticCache` lên `0.985` (không đụng mặc định constructor để giữ nguyên `tests/embeddings.test.mjs`) và chỉ ghi vector cache khi `confidenceScore >= 0.85 && !needsDisambiguation && !isUncertain`.
  3. **Hiệu chỉnh Visual RAG Top-1 rescue + cue gọn (`server/core/analyzer.mjs`, `server/core/prompt.mjs`)**: cho phép nâng Top-1 khi Visual RAG đồng thuận đa góc (`similarity >= 0.82`, `matchedAngles >= 2`, `vMargin >= 0.03`, `lead >= 0.05`, `confidence < 0.85`) hoặc khớp đơn góc rất cao (`>= 0.86`, `vMargin >= 0.04`, `lead >= 0.06`), bảo vệ tuyệt đối dự đoán chính tự tin `>= 0.88`; thêm 1 dòng phân biệt `bò kho ăn kèm bánh mì chấm` / `burger bò` / `bánh mì`.

---

## 5. Kết quả Review 5 trục (`code-review-and-quality`) & `ponytail-review`

**Phạm vi**: `082ccfb..HEAD` (gồm cả `e35c91c`).

### Kiểm tra biên bảo mật & test — ĐẠT toàn bộ
| Hạng mục | Bằng chứng |
|----------|-----------|
| Origin lạ → 403 | `security.mjs:45-83`; test pass |
| Rate limit → 429 + `Retry-After`, LRU bounded | `analyzer.mjs:463-473`, `security.mjs:85-142`; test pass |
| Client gửi `model` → 400 | `security.mjs:194-205`; test pass |
| Ảnh decode > 4 MB → 413 | `security.mjs:235-262`; test pass |
| Magic bytes JPEG/PNG/WebP/GIF → 400 | `security.mjs:144-181`; test pass |
| Base64 chặt + chặn `__proto__` | `isValidBase64`, `hasDangerousKeys`; test pass |
| Che secret | `redactSecrets` (AIza / AQ. / Bearer / x-goog-api-key / `?key=`); test pass |
| 0 `.innerHTML`, `.env` untracked, 0 key thật | `grep` sạch; test bất biến pass |
| Service Worker bypass `/api/*` | `sw.js` giữ nguyên bypass, nâng `CACHE_NAME` lên `v2-5` |
| Không xóa/làm yếu test | 48 → **75** test (`75/75 pass`, 20 suites, 0 skip); `tests/embeddings.test.mjs` không bị nới; **0 diff** trên `eval/**` |

### Review nhanh `e35c91c` & Ponytail Summary

What this change does: Sửa 3 nguyên nhân gốc gây tụt Top-1 được phát hiện ở Run 3 (`matchDish` substring hijack, `SemanticCache` lan truyền lỗi sai, và ngưỡng Visual RAG Top-1 quá chặt) kèm 3 test hồi quy mới trong 5 file (`+128/−13` dòng).

- **Must fix (code)**: **không còn** lỗi bảo mật, mất dữ liệu hay lỗi logic rõ ràng trong diff `e35c91c`. Cả 3 điểm `Must fix` từ lượt review trước đã được xử lý sạch, đúng nguyên nhân gốc và có test hồi quy tương ứng (`matchDish` beef-burger/bo-kho/banh-mi, low-confidence cache write guard, multi-angle Visual RAG rescue + `>= 0.88` protection).
- **Nice to have / FYI (không chặn merge)**:
  1. **(Có từ trước)** `dev-server.mjs:261-264, 291-294` tin hop đầu của `X-Forwarded-For` cho rate limit local (Netlify dùng `x-nf-client-connection-ip` nên an toàn).
  2. `public/js/camera.js:77-102` lặp khối ánh xạ lỗi `NotAllowedError`/`NotFoundError`/`NotReadableError` (~10 dòng có thể gộp helper).
  3. `public/js/api.js:214` trả `latencyMs: 1` giả khi client cache hit.
  4. `analyzer.mjs:317-340` có nhiều ngưỡng số học (`0.88 / 0.85 / 0.82 / 0.86 / 0.78`) — nên kiểm chứng độ nhạy bằng lượt chạy live 166/166 ngay khi có quota.

**Verdict (ponytail-review — code):** Code sạch, đủ test hồi quy (`75/75`). **Chưa thể kết luận `APPROVED` cho mục tiêu sản phẩm** vì `e35c91c` chưa được kiểm chứng live do hết quota RPD ngày.
**Not checked:** Live eval 166/166 trên `e35c91c` (chặn bởi `HTTP 429` quota ngày); E2E trình duyệt thật (1440 px / 390 px); deploy Netlify thật.

---

## 6. Bước tiếp theo cần Chủ Đầu Tư / Điều phối quyết định

1. **Xác nhận live cho Tiêu chí 3a (`Top-1 > 77,7%`) & 23 ảnh hard-case (`blur`/`dark`/`multi`) trên `e35c91c`**:
   - Chờ hạn mức RPD ngày của khóa `GEMINI_API_KEY` hiện tại được reset (hoặc cung cấp khóa API mới có quota) rồi chạy đúng 1 lệnh:
     ```bash
     DOTENV_PATH="/home/vincent/Bản tải về/foodlens-ai-pwa-v2/.env" node eval/run-eval.mjs --live --concurrency=1
     ```
   - Nếu lượt chạy sạch 166/166 xác nhận `Top-1 > 77,7%` (đồng thời giữ vững `P50 <= 4.446 ms`, `Mean <= 4.750 ms`, `Top-3 >= 85%`, `uniqueDishesCorrect > 50/61`), toàn bộ 100% tiêu chí hoàn thành sẽ chuyển sang **ĐẠT**.

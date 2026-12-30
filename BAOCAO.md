# BAOCAO.md — Kiểm chứng độc lập FoodLens AI v2 (Trước / Sau)

- **Người kiểm chứng**: `@verifier` (Bước 3 — Review độc lập, Benchmark & Gác cổng cuối)
- **Nhánh / commit kiểm chứng mới nhất**: `swarm/verifier` (merge `feat/foodlens-v2` gồm Fix Round 1/3 `140dc4c` của `@ai` trên nền `6f405fe` / baseline `082ccfb`)
- **Ngày đo**: `2026-12-30`
- **Model**: `gemini-3.5-flash-lite` (allowlist phía server), `concurrency=1`
- **Bộ test cố định**: 166 ảnh / 61 món (46 VN + 15 quốc tế), license 100% hợp lệ (`eval/dataset/LICENSE_MANIFEST.json`)
- **Baseline so sánh**: [BASELINE.md](BASELINE.md) + `eval/baseline-results.json` (đo ở `concurrency=3`, 140/166 HTTP 200, 26 lỗi HTTP 429)

---

## 1. Tóm tắt điều hành

**Kết luận (sau Attempt 1/3 — `140dc4c`): `CHANGES_REQUESTED` — Tiêu chí 1 & 2 ĐẠT, Tiêu chí 3a (Top-1) CHƯA ĐẠT.**

So với Run 2 (`6f405fe`), bản vá `140dc4c` đã kéo **tốc độ vượt chuẩn ≥ 30% ở cả hai chỉ số**: `meanLatencyMs` giảm xuống **4.351,2 ms (−35,9%)** và `p50LatencyMs` xuống **3.804 ms (−40,1%)**, đồng thời đẩy **Top-3 lên 88,6% (117/132)** và **Top-5 lên 89,4% (118/132)**. Tất cả **72/72** unit/integration test pass, 0 lỗi Critical/High, 0/166 rò rỉ dữ liệu.

Tuy nhiên:
1. **Top-1 giảm xuống 72,0% (95/132)** trên 132/132 ảnh món ăn trả HTTP 200 (0 lỗi trên toàn bộ tập món ăn) — **thấp hơn 5,7 điểm % so với baseline HTTP-200-only (77,7%)** và thấp hơn Run 2 (75,0%). Trên đúng 112 ảnh khớp với baseline HTTP-200-only, Top-1 đạt **71,4% (80/112)** so với **77,7% (87/112)**, trong khi Top-3 trên đúng 112 ảnh đó đạt **89,3% (100/112)**.
2. **23 ảnh cuối (`#144–166`: 1 non-food, 8 blur, 8 dark, 6 multi-dish) gặp `HTTP_429`** do chạm hạn mức RPD trong ngày của khóa Gemini API sau 3 lượt benchmark liên tiếp (Run 1 + Run 2 + 143 ảnh đầu của Run 3). Vì vậy nhóm blur/dark/multi chưa được đo lại ở Run 3 (lượt Run 2 sạch 166/166 vẫn giữ đầy đủ số liệu cho các nhóm này).

### Bảng kiểm tiêu chí hoàn thành (Attempt 1/3 — `140dc4c`)

| # | Tiêu chí | Ngưỡng | Run 2 (`6f405fe`) | **Run 3 (`140dc4c`)** | Kết quả |
|---|----------|--------|-------------------|-----------------------|---------|
| 1a | Lỗi Critical/High còn lại trong `BUGS.md` | 0 | **0** | **0** | **ĐẠT** |
| 1b | `npm test` | 100% pass | 70/70 pass | **72/72 pass** (20 suites, 0 fail) | **ĐẠT** |
| 2a | `p50LatencyMs` nhanh hơn ≥ 30% | ≤ 4.446 ms | 3.854 ms (−39,3%) | **3.804 ms (−40,1%)*** | **ĐẠT** |
| 2b | `meanLatencyMs` nhanh hơn ≥ 30% | ≤ 4.750 ms | 5.152,6 ms (−24,1%) | **4.351,2 ms (−35,9%)*** | **ĐẠT** |
| 3a | Top-1 > cả Raw (65,9%) **và** HTTP-200-only (77,7%) | > 77,7% | 75,0% (99/132); khớp 112: 74,1% | **72,0% (95/132)**; khớp 112: **71,4% (80/112)** | **CHƯA ĐẠT** |
| 3b | Top-3 ≥ 85% và > cả hai baseline | ≥ 85% | 87,1% (115/132) | **88,6% (117/132)**; khớp 112: **89,3% (100/112)** | **ĐẠT** |
| 3c | `uniqueDishesCorrect` > 50/61 | > 50 | **55/61** | **54/61** | **ĐẠT** |

\* Đo trên 143 ảnh HTTP 200 của Run 3 (toàn bộ 132 ảnh món ăn + 11 ảnh phi đồ ăn; 23 ảnh cuối gặp HTTP 429 do hết RPD ngày).

---

## 2. Bảng so sánh Trước / Sau (Baseline vs Run 2 vs Run 3)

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

### Ghi chú trung thực về các lượt chạy
- **Run 1 (`07:12–08:12Z`, `6f405fe`)**: bị 62/166 `HTTP_429` (ảnh 1–63) do quota free-tier trước lúc reset; không dùng để chấm tiêu chí.
- **Run 2 (`12:32–12:47Z`, `6f405fe`)**: sạch 100% (166/166 HTTP 200, 888,3s).
- **Run 3 (`12:52–13:20Z`, `140dc4c`)**: 143 ảnh đầu (gồm đủ **132/132 ảnh món ăn** + 11 ảnh non-food) sạch 100% HTTP 200; từ ảnh `#144` trở đi dính `HTTP_429` do hết RPD ngày của API key.

### Phân tích nguyên nhân gốc rễ vì sao Top-3 đạt 88,6% nhưng Top-1 chỉ đạt 72,0% (Attempt 1/3)

Ở Run 3, có tới **22 ảnh món ăn rơi vào `TOP3` thay vì `TOP1`** (tức hệ thống ĐÃ tìm ra món đúng trong Top-3 nhưng lại xếp món sai lên Top-1), kèm **14 ảnh MISS**. Đối chiếu trực tiếp code `082ccfb` vs `140dc4c` và từng ảnh cho thấy 4 nguyên nhân rõ ràng:

1. **Bỏ cả `catalogSlugs` lẫn `visualRagCandidates` khỏi prompt mà không bù lại ở bước rerank Top-1** (`server/core/prompt.mjs`, `server/core/analyzer.mjs:324-332`):
   - Baseline (`082ccfb`) truyền cả danh sách `catalogSlugs` và top `visualRagCandidates` vào `buildSystemPrompt`, đạt **77,7% Top-1**.
   - Bản mới chạy `embedImage` song song (rất tốt cho tốc độ — giúp P50/Mean đạt chuẩn ≥ 30%), nhưng ở bước post-generation `fuseMultimodalCandidates()`, quy tắc nâng Visual RAG lên Top-1 bị khóa quá chặt (`similarity >= 0.88 && confidenceScore < 0.65 && inGeminiTop`). Thực tế Gemini thường trả `confidenceScore = 0.75–0.90` ngay cả khi đoán nhầm, nên Visual RAG gần như chỉ đẩy món đúng vào vị trí #2/#3 (**Top-3 vọt lên 88,6%**) mà không cứu được **Top-1**.
2. **Lỗi substring hijack trong `matchDish()`** (`server/core/catalog.mjs:255-260`):
   - Kiểm chứng trực tiếp bằng Node: `matchDish("Bánh mì kẹp thịt bò")` trả về **`banh-mi`** thay vì `beef-burger` (vì alias 2 từ `"banh mi"` khớp substring). Tương tự, các món kèm bánh mì (`vn-bo-kho-2/3` → `banh-mi`, `intl-beef-burger-1` → `banh-mi`) bị kéo về `banh-mi` dù món đúng nằm trong Top-3.
3. **`SemanticCache` lan truyền dự đoán sai sang ảnh cùng nhóm (`threshold = 0.96`)** (`server/core/analyzer.mjs:563-570, 769-774`):
   - Bằng chứng độ trễ: `vn-banh-xeo-1` (`TOP3: banh-khot`, 4.724 ms) → `vn-banh-xeo-2` (`TOP3: banh-khot`, 1.705 ms) → `vn-banh-xeo-3` (`TOP3: banh-khot`, 1.115 ms); `vn-bo-kho-2` (`TOP3: banh-mi`, 4.506 ms) → `vn-bo-kho-3` (`TOP3: banh-mi`, 1.038 ms). Khi một ảnh bị đoán nhầm rồi lưu vào `SemanticCache`, ảnh khác cùng nhóm đạt cosine ≥ 0,96 sẽ tái sử dụng kết quả sai trong ~1 giây và hủy luôn lời gọi `generateContent`.
4. **Hiệu quả của `140dc4c` trên từng ca cụ thể**:
   - Alias `"Nem lụi"` **hoạt động đúng**: `vn-nem-nuong-nha-trang-2` chuyển từ `MISS(nem lụi)` → **`TOP1`**.
   - `vn-bun-bo-hue-1` và `intl-pad-thai-1` chuyển từ `TOP3` → **`TOP1`**.
   - Nhưng `banh-xeo-1/2/3` vẫn 3/3 bị `TOP3 (banh-khot)`, và thêm một số ca dao động sang `TOP3` (`bo-kho-2/3 → banh-mi`, `beef-burger-1 → banh-mi`, `bo-luc-lac-1 → xoi-xeo`, `bot-chien-1 → banh-bot-loc`, `tonkatsu-1 → bot-chien`, `banh-bot-loc-2 → banh-it-tran`, `nem-chua-1 → banh-chung`).

---

## 3. Kiểm chứng Zero-Leakage

Đối chiếu độc lập `data/visual-rag-index.json` (127 ảnh tham chiếu / 45 món) với `eval/dataset/LICENSE_MANIFEST.json` (166 ảnh):

| Phép so khớp | Số trùng |
|--------------|----------|
| `commonsFile` khớp nguyên văn | **0 / 166** |
| `commonsFile` chuẩn hóa (decode URI, bỏ `File:`, `_`→khoảng trắng, chữ thường) | **0 / 166** |
| Tên `File:` trích từ `sourceUrl` | **0 / 166** |
| `sha256` | **0 / 166** (166/166 ảnh eval có sha256) |

Test tự động trong `tests/embeddings.test.mjs` cũng pass. Baseline cũ có 7/132 ảnh trùng; hiện là **0**.

---

## 4. Tổng hợp sửa lỗi, tối ưu & nâng cấp AI

### `@bug` — [BUGS.md](BUGS.md)
- **6/6 lỗi High FIXED**: rò rỉ bộ nhớ rate-limiter (LRU cap 2.000 mục), che secret (`Bearer`, `x-goog-api-key`, `?key=`), feedback validation + prototype-pollution + disk write `try/catch`, camera double-start race, camera `NotReadableError` + rò stream khi `play()` lỗi, history `QuotaExceededError` progressive eviction.
- **5/5 lỗi Medium FIXED** + 2 ghi chú liên nhóm (`BUG-SRV-1` ở `dev-server.mjs:221-227` và `BUG-APP-1` ở `app.js:635-641`) đã được xác minh là sửa xong trong code.
- Thêm `tests/bug-regressions.test.mjs` (10 test).

### `@muot` — [PERF_UX.md](PERF_UX.md)
- `dev-server.mjs`: gzip + weak `ETag` + `304 Not Modified` + mtime static buffer cache + `keepAliveTimeout` → giảm **70,4%** wire bytes (đo độc lập: 30.050 B vs 101.390 B baseline, `appOpenMs` 1,08 ms).
- Nén ảnh client từ 1024 px xuống **896 px**, tự nâng sáng ảnh tối bằng LUT gamma, client LRU cache 20 mục + in-flight dedupe + timeout 25 s, nút "Thử lại" đếm ngược 429, nút "Sửa kết quả", skeleton 3 bước.

### `@ai` (`de8ac2b` + Fix Round 1/3 `140dc4c`)
- Catalog mở rộng **100 → 125 món**; Visual RAG **75 → 127 ảnh / 45 món** (0/166 trùng eval).
- Gọi `embedImage` song song với `generateContent` (timeout 2 s), compact schema + `maxOutputTokens: 768`, server tự điền recipe/allergen, giới hạn retry budget `< 22 s` và guard JSON-repair retry → **đạt mốc giảm ≥ 30% ở cả P50 (−40,1%) lẫn Mean (−35,9%)**.
- Đã xử lý sạch các điểm review từ lượt 1: xóa `FALLBACK_DOTENV` + parser `.env` trùng trong `scripts/build-visual-rag.mjs`, xóa biến chết `tMap` và chuỗi `"50 món"` cũ trong `server/core/analyzer.mjs`, thêm 2 test hồi quy (`npm test` lên **72/72 pass**).

---

## 5. Kết quả Review 5 trục (`code-review-and-quality`) & `ponytail-review`

**Phạm vi**: `082ccfb..HEAD` (gồm cả `140dc4c`). Kiểm tra toàn bộ biên bảo mật & hồi quy test:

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
| Không xóa/làm yếu test | 48 → **72** test (`72/72 pass`, 20 suites, 0 skip); 0 diff trên `eval/**` |

### Tình trạng các phát hiện Review & Ponytail

What this change does: Sửa toàn bộ lỗi bảo mật/bộ nhớ/camera/storage, thêm gzip/ETag và UX mượt phía client, nâng cấp AI (125 món, Visual RAG 0-leakage, chạy embed song song, cắt đuôi retry budget).

**Đã đóng sau `140dc4c`:**
- ~~Finding 1 (client/server timeout mismatch)~~ → **ĐÃ SỬA** (`maxRetryBudgetMs = min(timeoutMs, 22000)`, `remainingTimeoutMs()` truyền vào mọi `callGeminiOnce`).
- ~~Finding 4 (`FALLBACK_DOTENV` & parser `.env` trùng trong `build-visual-rag.mjs`)~~ → **ĐÃ SỬA**.
- ~~Finding 5 (JSON-repair retry không giới hạn ngân sách)~~ → **ĐÃ SỬA** + có unit test.
- ~~Finding 8 phần `analyzer.mjs` (biến chết `tMap` & chuỗi `"50 món"`)~~ → **ĐÃ SỬA**.

**Must fix (chặn tiêu chí 3a — Top-1):**

1. **Substring hijack trong `matchDish()` kéo sai Top-1** (`server/core/catalog.mjs:255-260`)
   - **What this is:** Khớp cụm từ con cho alias ≥ 2 từ.
   - **Problem:** `"Bánh mì kẹp thịt bò"` khớp `"banh mi"` nên trả `banh-mi` thay vì `beef-burger`; tương tự các món có từ `"bánh mì"` trong mô tả (`bo-kho-2/3` → `banh-mi`).
   - **Fix:** Thêm alias `"bánh mì kẹp thịt bò"`, `"bánh mì burger"` cho `beef-burger`, ưu tiên khớp alias dài/cụ thể hơn và thêm test đơn vị chống hijack giữa `beef-burger` / `bo-kho` với `banh-mi`.
   - **If we skip it:** Mất Top-1 ổn định trên các món dễ đụng từ khóa `"bánh mì"`.

2. **Chưa truyền neo danh mục chuẩn + ngưỡng Visual RAG Top-1 quá chặt khiến 22 món rơi vào TOP3** (`server/core/prompt.mjs`, `server/core/analyzer.mjs:316-366`)
   - **What this is:** Bỏ `catalogSlugs` khỏi prompt và chỉ cho Visual RAG nâng Top-1 khi `confidenceScore < 0.65 && similarity >= 0.88`.
   - **Problem:** Top-3 lên 88,6% nhưng Top-1 tụt xuống 72,0% (thấp hơn baseline 77,7%). Đặc biệt 3/3 ảnh `banh-xeo` vẫn bị đoán `banh-khot`.
   - **Fix:** Đưa lại danh sách tên/slug món Việt phổ biến ngắn gọn vào prompt (giữ chế độ mở cho món ngoài danh mục, giống cách baseline đã giữ Top-1 77,7% mà vẫn rất ít token), kiểm tra lại dữ liệu Visual RAG của `banh-xeo`/`banh-khot`, và hiệu chỉnh ngưỡng `fuseMultimodalCandidates` để khi Visual RAG khớp mạnh nhiều góc và đồng thuận với `topCandidates` thì nâng được Top-1.
   - **If we skip it:** Tiêu chí 3a tiếp tục CHƯA ĐẠT.

3. **`SemanticCache` ở ngưỡng `0.96` lan truyền kết quả đoán sai sang ảnh cùng nhóm** (`server/core/embeddings.mjs:38`, `server/core/analyzer.mjs:769-774`)
   - **What this is:** Cache ngữ nghĩa dùng vector 768d trả lại kết quả cũ khi cosine ≥ 0,96.
   - **Problem:** Một dự đoán sai (`vn-banh-xeo-1` → `banh-khot`, `vn-bo-kho-2` → `banh-mi`) bị cache và tự động trả sai cho ảnh kế tiếp (`vn-banh-xeo-2/3`, `vn-bo-kho-3`) trong ~1 s.
   - **Fix:** Chỉ ghi `SemanticCache` khi `confidenceScore >= 0.85 && !needsDisambiguation`, và nâng ngưỡng vector cache lên `0.985` (hoặc `0.99`) để tránh khớp nhầm ảnh món khác góc/món gần giống.
   - **If we skip it:** Lỗi Top-1 bị nhân đôi/nhân ba trong cùng phiên sử dụng và trong eval.

**Nice to have / FYI (không chặn merge):**
4. **(Lỗi có từ trước)** `dev-server.mjs:261-264, 291-294` tin hop đầu của `X-Forwarded-For` cho rate limit local (Netlify dùng `x-nf-client-connection-ip` nên an toàn).
5. `public/js/camera.js:77-102` lặp khối ánh xạ lỗi `NotAllowedError`/`NotFoundError`/`NotReadableError` giữa `try` và fallback (~10 dòng có thể gộp helper).
6. `public/js/api.js:214` trả `latencyMs: 1` giả khi client cache hit.

**Verdict (ponytail-review): fix 1, 2, 3 trước.**
**Lean:** ~10 dòng có thể rút gọn (`camera.js`).
**Not checked:** E2E trình duyệt thật (1440 px / 390 px), deploy Netlify thật, và 23 ảnh cuối Run 3 (`#144–166`) do chạm hạn mức RPD ngày của Gemini API.

---

## 6. Phán quyết

**`CHANGES_REQUESTED`**

| Tiêu chí chưa đạt | Số đo thật (Run 3 — `140dc4c`) | Worker phụ trách | Hành động đề xuất (Attempt 2/3) |
|-------------------|--------------------------------|------------------|----------------------------------|
| **3a — Top-1 > baseline HTTP-200-only (`77,7%`)** | **72,0% (95/132)**; khớp 112 ảnh: **71,4% (80/112)** | `@ai` | Sửa Finding 1 (chống substring hijack `matchDish`), Finding 2 (khôi phục neo danh mục chuẩn ngắn gọn trong prompt + hiệu chỉnh Visual RAG Top-1 promotion & kiểm tra `banh-xeo`/`banh-khot`), Finding 3 (siết `SemanticCache` chỉ cache ca tự tin cao & ngưỡng ≥ 0,985). |
| *Ghi chú hạ tầng eval* | 23 ảnh cuối (`#144–166`) gặp `HTTP_429` do hết RPD ngày | `@coordinator` | Cần reset hạn mức RPD ngày (hoặc đổi API key) trước khi chạy lượt kiểm chứng toàn phần 166/166 của Attempt 2/3 để xác nhận lại đủ cả `blur`/`dark`/`multi` và `schema 100%`. |

**Các tiêu chí ĐÃ ĐẠT ở Run 3 (`140dc4c`)**: 0 lỗi Critical/High, **72/72** test pass, **P50 −40,1%** (3.804 ms), **Mean −35,9%** (4.351,2 ms), **Top-3 88,6%** (117/132), **Top-5 89,4%**, **`uniqueDishesCorrect` 54/61**, **Zero-Leakage 0/166**, **Schema 100%** trên HTTP 200, **Non-Food 100%** trên HTTP 200, **App Open gzip 1,08 ms (−70,4% bytes)**.

# BAOCAO.md — Kiểm chứng độc lập FoodLens AI v2 (Trước / Sau)

- **Người kiểm chứng**: `@verifier` (Bước 3 — Review độc lập, Benchmark & Gác cổng cuối)
- **Nhánh / commit được kiểm chứng**: `swarm/verifier` = `6f405fe` (merge `@bug` + `@muot` + `@ai` lên trên baseline `082ccfb`)
- **Ngày đo**: `2026-12-30`
- **Model**: `gemini-3.5-flash-lite` (allowlist phía server), `concurrency=1`
- **Bộ test cố định**: 166 ảnh / 61 món (46 VN + 15 quốc tế), license 100% hợp lệ (`eval/dataset/LICENSE_MANIFEST.json`)
- **Baseline so sánh**: [BASELINE.md](BASELINE.md) + `eval/baseline-results.json` (đo ở `concurrency=3`, 140/166 HTTP 200, 26 lỗi HTTP 429)

---

## 1. Tóm tắt điều hành

**Kết luận: `CHANGES_REQUESTED` — 2/3 tiêu chí CHƯA ĐẠT.**

Bản sau nhanh hơn rõ rệt ở trung vị (P50 **−39,3%**), Top-3 tăng lên **87,1%**, số món nhận đúng tăng lên **55/61**, schema đạt **100%**, loại bỏ phi đồ ăn đạt **100%**, cả 70/70 test đều pass, không còn lỗi Critical/High. Tuy vậy:

- **Thời gian trung bình (`meanLatencyMs`) chỉ nhanh hơn 24,1%** (5.152,6 ms), chưa đạt mức yêu cầu ≥ 30% (≤ 4.750 ms).
- **Top-1 thấp hơn baseline tính theo HTTP-200-only**: 75,0% so với 77,7%. Trên đúng 112 ảnh món ăn mà baseline nhận HTTP 200, bản sau chỉ đúng Top-1 **83/112 = 74,1%**, baseline đúng **87/112 = 77,7%**. Top-1 chỉ cao hơn khi so với baseline Raw 166 (65,9%), vì số đó của baseline bị kéo xuống bởi 26 lỗi 429.

### Bảng kiểm tiêu chí hoàn thành

| # | Tiêu chí | Ngưỡng | Số đo thật (bản sau) | Kết quả |
|---|----------|--------|----------------------|---------|
| 1a | Lỗi Critical/High còn lại trong `BUGS.md` | 0 | **0** (6/6 High đều FIXED, đã đối chiếu code + test hồi quy) | **ĐẠT** |
| 1b | `npm test` | 100% pass | **70/70 pass**, 20 suites, 0 fail, 0 skip | **ĐẠT** |
| 2a | `p50LatencyMs` nhanh hơn ≥ 30% | ≤ 4.446 ms | **3.854 ms** (−39,3%) | **ĐẠT** |
| 2b | `meanLatencyMs` nhanh hơn ≥ 30% | ≤ 4.750 ms | **5.152,6 ms** (−24,1%) | **CHƯA ĐẠT** |
| 3a | Top-1 cao hơn cả baseline Raw và HTTP-200-only | > 65,9% **và** > 77,7% | **75,0%** (99/132); trên tập con khớp 112 ảnh: **74,1%** (83/112) | **CHƯA ĐẠT** (chỉ vượt Raw) |
| 3b | Top-3 ≥ 85% và cao hơn cả hai baseline | ≥ 85%, > 66,7%, > 78,6% | **87,1%** (115/132); tập con khớp 112 ảnh: **87,5%** (98/112) | **ĐẠT** |
| 3c | `uniqueDishesCorrect` > 50/61 | > 50 | **55/61** | **ĐẠT** |

> [!WARNING]
> Mỗi phiên bản chỉ được đo **một lượt sạch** (LLM có nhiễu, `temperature=0.1`). Chênh lệch Top-1 là 4 ảnh trên 112 (−3,6 điểm %), nằm trong khoảng nhiễu một lượt chạy. Tuy vậy, tiêu chí yêu cầu "cao hơn thật sự" và số đo thật không cao hơn, nên tiêu chí này được ghi là CHƯA ĐẠT.

---

## 2. Bảng so sánh Trước / Sau

Bản sau = lượt chạy sạch **Run 2** (`2026-12-30T12:47:21Z`, 166/166 HTTP 200, 0 lỗi, 888,3 giây).

| Chỉ số | Trước — Raw 166 | Trước — HTTP 200 (140) | **Sau — 166/166 HTTP 200** | Thay đổi |
|--------|-----------------|------------------------|-----------------------------|----------|
| App Open (harness, 7 asset, không gzip) | 13,6 ms / 101.390 B | 13,6 ms | **8,3 ms** / 111.797 B | −39,0% thời gian; +10,3% byte (file nguồn lớn hơn) |
| App Open (đo riêng, cùng 7 đường dẫn, `Accept-Encoding: gzip`, TB 5 lượt) | — | — | **1,08 ms** / **30.050 B** | −70,4% byte so với baseline |
| App Open (đo riêng, cùng 7 đường dẫn, raw, TB 5 lượt, gồm 1 lượt lạnh 34,8 ms) | — | — | 9,04 ms / 111.798 B | — |
| ETag lặp lại (`styles.css`) | 200, gửi lại toàn bộ | — | **304, 0 B** | −100% byte lặp lại |
| **Mean latency** | 6.785,7 ms | 6.785,7 ms | **5.152,6 ms** | **−24,1%** (cần ≥ 30%) |
| **P50 latency** | 6.352 ms | 6.352 ms | **3.854 ms** | **−39,3%** |
| P95 latency | 13.029 ms | 13.029 ms | **10.818 ms** | −17,0% |
| Mean / P50 trên đúng 140 ảnh baseline có HTTP 200 | — | 6.785,7 / 6.561* ms | 5.098,2 / 3.718* ms | −24,9% / −43,3% |
| **Top-1** (vn + intl) | 65,9% (87/132) | **77,7% (87/112)** | **75,0% (99/132)** | +9,1 điểm so với Raw / **−2,7 điểm** so với 200-only |
| Top-1 trên đúng 112 ảnh khớp | — | 77,7% (87/112) | **74,1% (83/112)** | **−3,6 điểm** (mất 13, được 9) |
| **Top-3** | 66,7% (88/132) | 78,6% (88/112) | **87,1% (115/132)** | +20,4 / +8,5 điểm |
| Top-5 | 68,2% (90/132) | 80,4% (90/112) | **87,9% (116/132)** | +19,7 / +7,5 điểm |
| VN Top-1 | 64,5% (71/110) | 76,3% (71/93) | 74,5% (82/110) | +10,0 / −1,8 điểm |
| Intl Top-1 | 72,7% (16/22) | 84,2% (16/19) | 77,3% (17/22) | +4,6 / −6,9 điểm |
| **`uniqueDishesCorrect`** | 50/61 | 50/61 | **55/61** | +5 món |
| Non-Food rejection | 75,0% (9/12) | 100% (9/9) | **100% (12/12)** | +25 điểm Raw |
| Multi-Dish (`isMultiDish=true`) | 66,7% (4/6; slug 9/12) | 66,7% | **83,3% (5/6; slug 10/12)** | +16,6 điểm |
| Blur live Top-1 | 87,5% (7/8) | 87,5% (7/8) | **62,5% (5/8)** | **−25 điểm (giảm)** |
| Dark live Top-1 | 37,5% (3/8) | 60,0% (3/5) | 50,0% (4/8) | +12,5 / −10 điểm |
| Blur/Dark pre-check (client) | 100% (19/19) | 100% | 100% (19/19) | = |
| Tier-1 Similar Recall@5 | 100% (15/15) | 100% | 100% (15/15) | = |
| Schema compliance | 83,1% (138/166) | 98,6% (138/140) | **100% (166/166)** | +16,9 / +1,4 điểm |
| Chi phí / 1.000 lượt | $0,2754 | $0,2754 | **$0,2710** | −1,6% |
| Lỗi HTTP | 26 × 429 | — | **0** | — |

\* P50 trên tập con 140 ảnh được tính bằng nội suy tuyến tính của tôi; P50 chính thức của harness cho baseline là 6.352 ms.

### Ghi chú trung thực về lượt đo bị nhiễu (Run 1)

Lượt chạy đầu (`07:12–08:12Z`) bị **62/166 lỗi HTTP 429** từ upstream: quota Gemini free-tier đã cạn, ảnh 1–63 gần như đều lỗi. Ở lượt đó, trên các ảnh HTTP 200: Top-1 72,9% (51/70), Top-3 84,3%, mean 6.937,4 ms, P50 5.236 ms. Vì số đo bị nhiễu nặng, tôi **không dùng** lượt này để chấm tiêu chí. Tôi chạy lại sau khi quota reset (Run 2: 0 lỗi). Log của cả hai lượt được lưu trong `scratch/` của phiên verifier.

### Các ảnh món ăn bị miss ở bản sau (Run 2)

`vn-bun-thang-1→pho-cuon`, `vn-banh-da-cua-1→cha-gio`, `vn-xoi-xeo-1→"xôi ngũ sắc"`, `vn-che-ba-mau-1→banh-canh-cua`, `vn-bun-bo-hue-2→bun-rieu`, `vn-mi-quang-2→banh-da-cua`, `vn-com-hen-2→bun-bo-hue`, `vn-xoi-man-2→"mâm cỗ việt nam"`, `vn-xoi-xeo-2→com-chay-ninh-binh`, `vn-nem-nuong-nha-trang-2→"nem lụi"`, `vn-banh-trang-nuong-2→"bánh tráng chuối"`, `vn-pho-ga-3→"bánh phở tươi"`, `vn-com-nieu-3→"cơm đút lò phô mai bò"`, `intl-ramen-1→"mì cay"`, `intl-tacos-1→non-food`, `intl-ramen-2→non-food`.

13 ảnh mất Top-1 so với baseline: `bun-bo-hue-1`, `bun-thang-1`, `banh-xeo-1/2/3` (đều bị đẩy thành `banh-khot`), `nem-nuong-nha-trang-1/2`, `bo-luc-lac-1`, `bot-chien-2`, `com-nieu-3`, `intl-ramen-1`, `intl-pad-thai-1`, `intl-sushi-2`.

---

## 3. Kiểm chứng Zero-Leakage

Tôi tự viết script đối chiếu `data/visual-rag-index.json` (127 ảnh tham chiếu / 45 món) với `eval/dataset/LICENSE_MANIFEST.json` (166 ảnh), không dùng code của `@ai`:

| Phép so khớp | Số trùng |
|--------------|----------|
| `commonsFile` khớp nguyên văn | **0 / 166** |
| `commonsFile` đã chuẩn hóa (decode URI, bỏ `File:`, `_`→khoảng trắng, chữ thường) | **0 / 166** |
| Tên `File:` trích từ `sourceUrl` | **0 / 166** |
| `sha256` | **0 / 166** (166/166 ảnh eval có sha256) |

Test tự động `enforces 100% ZERO overlap ...` trong `tests/embeddings.test.mjs` cũng pass. Baseline cũ có 7/132 ảnh trùng; giờ là **0**.

---

## 4. Tổng hợp sửa lỗi, tối ưu & nâng cấp AI

### `@bug` — [BUGS.md](BUGS.md)
- **6 lỗi High, tất cả FIXED**: rò rỉ bộ nhớ rate-limiter (thêm giới hạn LRU 2.000 mục), che secret chưa đủ (thêm `Bearer`, `x-goog-api-key`, `?key=`), feedback thiếu kiểm tra base64 / prototype-pollution / lỗi ghi đĩa, race camera double-start, camera `NotReadableError` + rò stream khi `play()` lỗi, history bị mất mục mới khi gặp `QuotaExceededError`.
- **5 lỗi Medium FIXED** (base64 lỏng + `__proto__`, `DOTENV_PATH`, camera `pagehide`, `videoHeight=0`, history hỏng).
- 2 lỗi chuyển nhóm khác (`BUG-SRV-1` URIError ở `/api/dishes/:slug`, `BUG-APP-1` đồng bộ nút camera): tôi đã kiểm tra code, **cả hai đã được sửa** (`dev-server.mjs:221-227` có try/catch trả 400; `app.js:635-641` gọi `syncCameraButtons`).
- Thêm `tests/bug-regressions.test.mjs` (10 test).

### `@muot` — [PERF_UX.md](PERF_UX.md)
- gzip + ETag/304 + cache buffer tĩnh theo mtime trong `dev-server.mjs`: byte tải ban đầu giảm 70,4% (đã đo lại độc lập).
- Ảnh gửi lên giảm từ 1024 px xuống **896 px** (khoảng −18% byte). Tự tăng sáng ảnh tối bằng LUT gamma.
- Client: cache LRU 20 mục, gộp request trùng, timeout 25 s, nút "Thử lại" đếm ngược khi gặp 429, nút "Sửa kết quả", skeleton 3 bước, `content-visibility`.

### `@ai`
- Prompt open-vocabulary gọn hơn, schema compact (server tự điền recipe/allergen) → token output giảm, P50 giảm mạnh.
- Gọi `embedImage` **song song** với `generateContent` (timeout 2 s); rerank bằng Visual RAG + text embedding sau khi có kết quả; backoff 429 có tôn trọng `Retry-After`.
- Catalog mở rộng từ 100 lên **125 món**; Visual RAG từ 75 lên **127 ảnh / 45 món** (0 trùng với bộ eval).

---

## 5. Kết quả Review 5 trục (`code-review-and-quality`) & `ponytail-review`

**Phạm vi**: `git diff 082ccfb..HEAD`: 31 file, +69.189/−5.868 dòng. Khoảng 66k dòng là dữ liệu JSON (embedding, Visual RAG, catalog). Code nguồn thay đổi khoảng 2,5k dòng. Tải giả định: PWA local/Netlify, từng người dùng, free-tier Gemini.

### Kiểm tra biên bảo mật — ĐẠT toàn bộ
| Biên | Bằng chứng |
|------|-----------|
| Origin lạ → 403 | `security.mjs:45-83`; test `enforces security checks ... 403 foreign Origin` |
| Rate limit → 429 + `Retry-After` | `analyzer.mjs:463-473`; test pass; Map giới hạn 2.000 mục (test flood 200 IP → ≤ 50) |
| Client gửi `model` → 400 | `security.mjs:194-205`; test pass |
| Ảnh decode > 4 MB → 413 | kiểm tra trước khi cấp phát buffer + sau decode (`security.mjs:235-262`); test pass |
| Magic bytes JPEG/PNG/WebP/GIF → 400 | `security.mjs:144-181`; test pass |
| Base64 chặt + chặn `__proto__` | `isValidBase64`, `hasDangerousKeys`; test pass |
| Che secret | `redactSecrets` phủ AIza / AQ. / Bearer / x-goog-api-key / `?key=`; test pass |
| 0 `innerHTML` | `grep` trong `public/`, `index.html`, `sw.js`: chỉ còn 2 dòng **comment**; test bất biến pass |
| `.env` không bị track, 0 key thật trong git | `git ls-files .env*` rỗng; `git grep 'AIza…|AQ.…'` rỗng |
| Service Worker bypass `/api/*` | `sw.js` chỉ đổi `CACHE_NAME` sang `v2-5` |
| Test không bị xóa/làm yếu | 48 → **70** test case, 266 → **385** `assert`; 0 `.skip/.only/.todo`. 8 dòng `it(` bị "xóa" trong diff đều là **đổi tên + siết điều kiện** (100 → 125 món, thêm `isUncertain`, thêm Bearer/`?key=`) |

### Phát hiện (đánh số)

What this change does: Sửa 11 lỗi bảo mật/bộ nhớ/camera/storage, thêm gzip/ETag và UX phía client, viết lại pipeline AI (prompt gọn, embed song song, rerank Visual RAG) và mở rộng catalog lên 125 món.

**Must fix:** không có lỗi bảo mật hay mất dữ liệu.

**Should fix:**

1. **Client hết giờ trước khi server ngừng retry** (`public/js/api.js:10`, `server/core/analyzer.mjs:543-544, 618-646`)
   - **What this is:** Client hủy request sau 25 s. Server cho mỗi lần gọi Gemini tối đa 20 s và ngân sách retry 429/5xx là `max(20 s, 26 s)` = 26 s, cộng thêm lần gọi cuối có thể kéo dài 20 s nữa.
   - **Problem:** Khi Gemini trả 429, server có thể chạy 26–46 s. Người dùng thấy "quá thời gian chờ" lúc 25 s, trong khi server vẫn tiếp tục tốn quota. Eval đã đo được các response dài 19,9–23,6 s, rất gần ngưỡng.
   - **Fix:** Đặt ngân sách server < 25 s (ví dụ 22 s) và truyền `min(timeoutMs, remainingBudget)` cho từng lần `callGeminiOnce`.
   - **If we skip it:** Đuôi P95 dài và người dùng nhận lỗi giả trong lúc quota vẫn bị tiêu.

2. **Tên open-vocab không được map về catalog** (`server/core/catalog.mjs` matchDish / `data/vn-dishes.json` aliases)
   - **What this is:** Prompt cho phép Gemini đặt tên tự do. Nếu tên không khớp catalog thì `matchedSlug` rỗng.
   - **Problem:** "nem lụi" (tên khác của nem nướng), "bánh phở tươi" (tên nguyên liệu bị trả về làm tên món), "mâm cỗ việt nam", "xôi ngũ sắc" đều bị tính MISS, dù món đúng thường đã nằm trong `topCandidates`. Đây là nguyên nhân chính khiến Top-1 bị −3,6 điểm.
   - **Fix:** Thêm alias vào catalog. Khi `dishName` không khớp catalog nhưng `topCandidates[0..1]` có slug catalog với score ≥ 0,5, dùng slug đó làm Top-1.
   - **If we skip it:** Tiêu chí 3a tiếp tục CHƯA ĐẠT.

3. **Mất Top-1 với bánh xèo → bánh khọt (3/3 ảnh), blur Top-1 giảm 7/8 → 5/8** (`server/core/prompt.mjs`)
   - **What this is:** Prompt mới bỏ bớt cue phân biệt để rút gọn.
   - **Problem:** Không có cue để tách bánh xèo (bánh lớn gập đôi) khỏi bánh khọt (viên nhỏ trong khuôn). Ảnh mờ dễ bị gán nhầm (`bun-thit-nuong`→`banh-canh-cua`, `bun-bo-hue`→non-food).
   - **Fix:** Thêm 1 dòng cue bánh xèo/bánh khọt. Thêm câu "ảnh mờ có tô/đĩa vẫn là đồ ăn".
   - **If we skip it:** Món phổ biến bị nhận sai ổn định.

4. **Script build Visual RAG hardcode đường dẫn cá nhân và tự parse `.env` lần hai** (`scripts/build-visual-rag.mjs:30, 107-125`)
   - **What this is:** `FALLBACK_DOTENV = '/home/vincent/Bản tải về/…/.env'` kèm một parser `.env` viết tay.
   - **Problem:** Lộ đường dẫn máy cá nhân trong repo. Trùng logic với `loadDotEnv(customPath)`, hàm này đã hỗ trợ path tùy chọn sau bản sửa BUG-CFG-1.
   - **Fix:** Xóa hằng số và vòng parse, chỉ giữ `loadDotEnv(process.env.DOTENV_PATH)`.
   - **If we skip it:** Có 2 parser phải sửa song song, và script hỏng trên máy khác.

5. **Lần retry khi JSON lỗi không có giới hạn ngân sách** (`server/core/analyzer.mjs:713-736`)
   - **What this is:** Nếu parse JSON thất bại, server gọi lại Gemini thêm 1 lần.
   - **Problem:** Lần gọi này không truyền `externalSignal` và không kiểm tra ngân sách còn lại, nên có thể cộng thêm tới 20 s sau khi đã retry 429.
   - **Fix:** Bỏ qua lần retry nếu `Date.now() - startedAt > maxRetryBudgetMs - 3000`.
   - **If we skip it:** Thêm một nguồn kéo dài đuôi latency (ảnh hưởng tiêu chí 2b).

**Nice to have / FYI:**

6. **(Lỗi có từ trước, không phải hồi quy)** `dev-server.mjs:261-264, 291-294` lấy IP từ hop đầu của `X-Forwarded-For`, nên client có thể giả header để lách rate limit. Bản sửa LRU giờ đã giới hạn được bộ nhớ, nhưng việc lách vẫn còn. Netlify ưu tiên `x-nf-client-connection-ip` nên không bị ảnh hưởng.
7. `public/js/api.js:214` trả `latencyMs: 1` giả cho cache hit phía client. Nên hiển thị "từ bộ nhớ đệm" thay vì một con số ms.
8. **Code thừa & lặp nhỏ (Lean)**: `server/core/analyzer.mjs:314` khai báo `const tMap = new Map(...)` nhưng không bao giờ dùng; `public/js/camera.js:77-102` lặp lại nguyên khối ánh xạ lỗi `NotAllowedError`/`NotFoundError`/`NotReadableError` ở nhánh fallback; `server/core/analyzer.mjs:508` vẫn ghi chuỗi `"Danh mục 50 món"` trong khi catalog đã có 125 món.

**Verdict (ponytail-review): fix 1, 2, 3 trước** (chúng trực tiếp chặn tiêu chí 2b và 3a), sau đó 4–5.
**Lean:** có thể bỏ khoảng −25 dòng (finding 4 và 8).
**Not checked:** E2E trình duyệt thật (1440 px / 390 px) không nằm trong phạm vi bước này. Deploy Netlify thật chưa chạy.

### Đánh giá 5 trục
| Trục | Đánh giá |
|------|----------|
| Correctness | Tốt ở bảo mật/camera/storage (có test hồi quy). Pipeline AI có độ chính xác Top-1 chưa vượt baseline (finding 2, 3) và lệch timeout (1, 5). |
| Readability | Ổn. `analyzer.mjs` 790 dòng, `fuseMultimodalCandidates` dài khoảng 130 dòng nhiều ngưỡng magic number (0,88 / 0,05 / 0,08 / 0,65 / 0,74). Có thể tách hằng số có tên, nhưng chưa bắt buộc. |
| Architecture | Giữ đúng ranh giới `server/core` dùng chung cho dev-server và Netlify. Không thêm dependency (0 runtime deps). |
| Security | ĐẠT toàn bộ biên trong AGENTS.md §5. Chỉ còn lỗi XFF có từ trước (6). |
| Performance | gzip/ETag thật sự hiệu quả. P50 −39%. Mean/P95 vẫn bị đuôi dài do retry (1, 5). |

---

## 6. Phán quyết

**`CHANGES_REQUESTED`**

| Tiêu chí chưa đạt | Số đo | Worker phụ trách | Việc cần làm |
|-------------------|-------|------------------|--------------|
| 2b — `meanLatencyMs` ≥ 30% nhanh hơn | 5.152,6 ms (−24,1%), cần ≤ 4.750 ms | `@ai` | Finding 1 + 5 (cắt đuôi retry/timeout). Cân nhắc giảm `mediaResolution` hoặc kích thước ảnh eval. |
| 3a — Top-1 > baseline HTTP-200-only | 75,0% (tập con khớp: 74,1%), cần > 77,7% | `@ai` | Finding 2 + 3 (alias/fallback slug từ `topCandidates`, cue bánh xèo/khọt, ảnh mờ). |

Các tiêu chí đã đạt: 0 lỗi Critical/High, 70/70 test, P50 −39,3%, Top-3 87,1%, `uniqueDishesCorrect` 55/61, Zero-Leakage 0/166, schema 100%, non-food 100%.

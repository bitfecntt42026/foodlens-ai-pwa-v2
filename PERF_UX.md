# FoodLens AI v2 — Performance & UI/UX Report (`@muot`)

- **Date**: `2026-12-30`
- **Branch**: `swarm/muot`
- **Design System**: `design-system/foodlens-ai/MASTER.md` (warm palette `#FAF7F2` / `#C2411D` / `#236B48`, WCAG AA >= 4.5:1, touch targets >= 44×44px, `prefers-reduced-motion`, pure DOM APIs — 0 `.innerHTML`).

## 1. Before / After Measurements

| Metric | Before (Baseline) | After (`swarm/muot`) | Change |
|--------|-------------------|----------------------|--------|
| `CORE7` `appOpenMs` (5-run avg, localhost) | `4.69 ms` (same-env raw; `13.6 ms` in `BASELINE.md`) | **`1.78 ms`** (gzip + mtime cache + `keepAliveTimeout`) | **−62.0%** (same-env) / **−86.9%** vs `BASELINE.md` |
| `CORE7` wire transfer bytes | `108,074 B` (`101,390 B` in `BASELINE.md`) | **`33,302 B`** | **−69.2%** |
| `/public/css/styles.css` wire size | `29,326 B` (raw) | **`5,973 B`** (gzip, `19.7%` of raw) | **−79.6%** |
| `/api/dishes` wire size | `22,604 B` (raw) | **`4,744 B`** (gzip, `21.0%` of raw) | **−79.0%** |
| All 11 HTTP routes total wire size | `136,523 B` (raw) | **`40,489 B`** (gzip; `149,598 B` raw) | **−70.3%** vs baseline raw (**−72.9%** vs current raw) |
| Repeat static asset fetch (`ETag`) | `200 OK` (full body re-sent) | **`304 Not Modified` (`0 B` body)** | **−100%** repeat bytes |
| Phone-sim JPEG upload (`q=0.78`) | `1024px` max edge | **`896px` max edge** | **−18.1%** avg bytes (**−23.4%** pixels) |
| Dark-image preprocessing (`dark_case` baseline: `3/8` raw, `3/5` HTTP 200) | Raw dark pixels sent directly to AI | Automatic LUT gamma lift when `brightness < 45` (soft warning preserved on preview) | Brightness `16` → `> 41` (tested) |
| Duplicate rescan / rapid multi-click | Re-fetches `/api/analyze` every click | Client LRU cache (20 entries, `< 5 ms` hit) + in-flight dedupe + `25s` `AbortController` timeout | **0** duplicate in-flight requests |

### Per-Asset Wire Sizes (`server/dev-server.mjs`)

| Route | Baseline Raw | After Raw | After Gzip Wire | Ratio |
|-------|-------------:|----------:|----------------:|------:|
| `/` | `13,227 B` | `13,226 B` | `3,832 B` | `29.0%` |
| `/manifest.json` | `1,090 B` | `1,090 B` | `481 B` | `44.1%` |
| `/public/css/styles.css` | `29,326 B` | `30,396 B` | `5,973 B` | `19.7%` |
| `/public/js/app.js` | `21,547 B` | `22,949 B` | `6,386 B` | `27.8%` |
| `/public/js/api.js` | `9,693 B` | `13,613 B` | `4,368 B` | `32.1%` |
| `/public/js/renderer.js` | `26,122 B` | `29,910 B` | `8,580 B` | `28.7%` |
| `/public/js/image-utils.js` | `4,198 B` | `5,715 B` | `2,132 B` | `37.3%` |
| `/public/js/blur-check.js` | `3,961 B` | `5,340 B` | `2,031 B` | `38.0%` |
| `/public/js/camera.js` | `2,747 B` | `2,747 B` | `1,092 B` | `39.8%` |
| `/public/js/history.js` | `2,008 B` | `2,008 B` | `870 B` | `43.3%` |
| `/api/dishes` | `22,604 B` | `22,604 B` | `4,744 B` | `21.0%` |
| **Total (11 routes)** | **`136,523 B`** | **`149,598 B`** | **`40,489 B`** | **`27.1%`** |

### Simulated Phone-Camera JPEG Payload (`1024px` vs `896px`, `quality=78`)

| Sample | `1024px` JPEG | `896px` JPEG | Bytes Saved |
|--------|--------------:|-------------:|------------:|
| `assets/pho-bo.jpg` | `128,381 B` | `104,962 B` | **−18.2%** |
| `assets/banh-mi.jpg` | `123,496 B` | `101,163 B` | **−18.1%** |
| `assets/com-tam.jpg` | `153,345 B` | `125,846 B` | **−17.9%** |

## 2. Changes Implemented

- **`server/dev-server.mjs`**: Added `node:zlib` HTTP `gzip` compression for HTML/CSS/JS/JSON responses `> 1024 B`, `Vary: Accept-Encoding`, weak `ETag` + `304 Not Modified` handling with an `mtime`/size-validated static buffer cache, and `keepAliveTimeout = 65_000` / `headersTimeout = 66_000`. All API routes and response contracts remain 100% compatible.
- **`public/js/blur-check.js`**: Added pure exported `enhanceLowLightRgba(rgba, brightness)` using a fast 256-entry gamma LUT (`0.45..0.82`) when `brightness < 45` without mutating input or alpha. Normal-brightness pixels are left untouched.
- **`public/js/image-utils.js`**: Lowered `MAX_IMAGE_EDGE` from `1024` to `896` (keeping JPEG `0.78` and EXIF/GPS strip), automatically applies `enhanceLowLightRgba` to dark images while returning raw `precheckMetrics` so the soft dark warning remains visible, and revokes created `URL.createObjectURL` handles inside `finally`.
- **`public/js/api.js`**: Added client-side LRU cache (`max 20` entries keyed by `(imageFingerprint, useGrounding, userHint)` using `SHA-256` with FNV-1a fallback), in-flight request deduplication, `25s` `AbortController` timeout, and structured error metadata (`status`, `retryAfterSec`, `retryable`).
- **`public/js/renderer.js`**, **`public/js/app.js`**, **`public/css/styles.css`**, **`index.html`**:
  - Progressive 3-stage loading skeleton (`Bước 1/3: Tối ưu ảnh & độ sáng...` → `Bước 2/3: AI phân tích đặc trưng món...` → `Bước 3/3: Đối chiếu công thức & dinh dưỡng...`).
  - 1-tap **"Thử lại"** button with live countdown when HTTP `429` `retryAfterSec` is present.
  - Inline **"Sửa kết quả"** quick-correction button right on the result header.
  - Honest `"AI chưa chắc chắn — chọn món đúng hoặc nhập gợi ý:"` banner for `needsDisambiguation` / `isUncertain`.
  - Rapid multi-click disabled guard on both `btnAnalyze` and `btnBlurProceed`.
  - `content-visibility: auto` on below-the-fold `.recipe-section` and `.history-wrap`.
- **`sw.js`**: Bumped `CACHE_NAME` to `'foodlens-ai-v2-5'` while keeping strict `/api/*`, `/.netlify/functions/*`, non-GET, and cross-origin bypass.
- **`tests/perf-ux.test.mjs`**: Added unit & integration tests covering gzip ratio (`< 40%`), `ETag`/`304`, `enhanceLowLightRgba`, client LRU cache/dedupe, and zero `.innerHTML` across `public/js/*.js`.

## 3. Verification

- `npm test`: **54 / 54 PASS** (`0` fail, `190 ms`).
- Zero `.innerHTML =` across all `public/js/*.js` (verified by `tests/perf-ux.test.mjs`).
- Live `dark_case` AI re-evaluation is deferred to `@verifier` (no live Gemini API calls run in this step).

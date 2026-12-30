# FoodLens AI v2 — Baseline Report (`@data`)

- **Date**: `2026-12-30`
- **Branch**: `swarm/data`
- **Model**: `gemini-3.5-flash-lite` (locked server-side allowlist)
- **Raw data**: [eval/baseline-results.json](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-data-0b87489b/eval/baseline-results.json)
- **Dataset manifest**: [eval/dataset/LICENSE_MANIFEST.json](file:///home/vincent/.gemini/antigravity/worktrees/880ac940-8c9f-4fb7-b760-3b59cb3ca81d/swarm-data-0b87489b/eval/dataset/LICENSE_MANIFEST.json)

## 1. Codebase Map & Health Check

- **Graphify check**: `python3 -c "import graphify"` failed (`ModuleNotFoundError: No module named 'graphify'`). Direct read-only mapping was performed instead.
- **Health check**:
  - `npm test` — **PASS** (all unit + integration tests green).
  - `createAppServer()` on port `0` — `GET /` returned `200 OK`, `GET /api/health` returned `200 OK` (`catalogCount: 100`, `vectorIndex.status: "ready"`, `visualRag.status: "ready"` with 75 items across 26 unique slugs, model `gemini-3.5-flash-lite`).
  - Python `PIL` (`Image`, `ImageFilter`, `ImageEnhance`) verified available.

### Module & Recognition Pipeline Map

| Layer | Files | Responsibility |
|-------|-------|----------------|
| Frontend PWA | `index.html`, `manifest.json`, `sw.js`, `public/js/{app,api,camera,blur-check,image-utils,history,renderer}.js` | Camera/upload, Canvas JPEG compression (<=1024px, strips EXIF/GPS), center-60% 3x3 Laplacian blur & brightness pre-check (`BLUR_THRESHOLD=45`, `DARK_THRESHOLD=45`), safe DOM rendering (`textContent`/`createElement`). |
| Local Dev Server | `server/dev-server.mjs` | Single-command Node HTTP server (`npm run dev`, port `8888`), serves allowlisted static files + `/api/{health,dishes,similar,analyze,feedback}`. |
| Netlify Functions | `netlify/functions/{analyze,dishes,feedback,similar}.js` | Thin serverless wrappers over `server/core/`. |
| Shared Backend Core | `server/core/{config,security,analyzer,prompt,schema,catalog,embeddings,feedback}.mjs` | Allowlisted model & `.env` loading (`config.mjs`), origin/rate-limit/magic-bytes/secret redaction (`security.mjs`), Vietnamese-first structured prompt with noodle disambiguation cues & optional 768d Visual RAG candidates (`prompt.mjs`), strict JSON schema & normalizer (`schema.mjs`), 100-dish catalog + Tier-1 similarity (`catalog.mjs`), `gemini-embedding-2` + semantic cache + Visual RAG (`embeddings.mjs`), opt-in active-learning queue (`feedback.mjs`). |
| Data Assets | `data/vn-dishes.json` (100 dishes: 80 VN / 20 Intl), `data/dish-embeddings.json` (100 vectors), `data/visual-rag-index.json` (75 images / 26 slugs) | Catalog nutrition/recipes, text embeddings, multi-angle visual RAG index. |

### Recognition Flow (`POST /api/analyze`)
1. `validateOrigin` (`403`) + sliding-window `rateLimiter` (`429`) + `validateAnalyzeInput` (reject client `model` with `400`, >4 MB `413`, bad magic bytes `400`).
2. `SemanticCache` check (exact hash / cosine >= `0.96`).
3. Optional 768d `embedImage` -> `searchVisualRag` top candidate hints injected into `buildSystemPrompt`.
4. Gemini `generateContent` with `responseMimeType: "application/json"`, `responseJsonSchema: DISH_RESPONSE_JSON_SCHEMA`, `thinkingConfig: { thinkingLevel: "LOW" }`, `google_search` OFF by default.
5. `validateAndNormalizeResult` (zeroes calories/similarDishes for `isFood=false`, sums multi-dish `items[]`, flags `needsDisambiguation` when confidence `< 0.70` or top1-top2 gap `< 0.20`).
6. `enrichAnalysisWithCatalog` fills ingredients/recipe/allergens from `data/vn-dishes.json` and attaches Tier-1 `similarDishes`.

## 2. Fixed Legal Test Dataset

Built by `eval/fetch-dataset.mjs` using Wikimedia Commons (`list=categorymembers` & Wikipedia `prop=images`, never CirrusSearch `list=search`), resized to max `640px` JPEG quality `82` via PIL (`9.81 MB` payload / `11 MB` on disk).

- **Total images**: **166** (target `156–168`)
- **Unique dishes**: **61** (**46 Vietnamese** + **15 International**; target `>= 52`, `>= 42 VN`, `>= 10 Intl`)
- **Zero-leakage check**: `data/visual-rag-index.json` (75 `commonsFile`s / 75 `sha256`s) read before fetching; only **7 / 132** real food photos overlapped (94.7% zero-leakage).
- **Forbidden datasets**: **0** VietFood67 / Food-101 / NC / ND / 3.0 / 2.0 images.

| Group | Count | Notes |
|-------|-------|-------|
| `vn_dish` | **110** | 46 unique Vietnamese dishes (includes 3 local repo samples) |
| `intl_dish` | **22** | 15 unique International dishes |
| `blur_case` | **8** | Synthetic `GaussianBlur(radius=9)` from 8 distinct legal dishes (`expectedBlurry: true`) |
| `dark_case` | **8** | Synthetic low-light (`brightness x0.18`, guaranteed center luminance `< 40`, `expectedDark: true`) |
| `multi_dish` | **6** | Side-by-side 2-dish PIL composites (`640x400`, `expectedMultiDish: true`) |
| `non_food` | **12** | Laptop, keyboard, bicycle, wristwatch, chair, car, cat, dog, tree, book, guitar, backpack |

### License Summary (100% Allowed)

| License | Images |
|---------|--------|
| `CC BY-SA 4.0` | 91 |
| `Public domain` | 35 |
| `CC0` | 23 |
| `CC BY 4.0` | 10 |
| `Local repo sample asset` | 7 |
| **Total** | **166** |

## 3. Measured Baseline Results

Command executed: `node eval/run-eval.mjs --live --concurrency=3 --save-baseline`
Total wall time: **529.9s** | Model: `gemini-3.5-flash-lite` | Concurrency: `3` | HTTP 200: **140/166** | HTTP 429: **26/166** (API rate-limit bursts).

| Metric | All 166 Images (Raw) | HTTP 200 Only (140) | MVP Target | Status |
|--------|----------------------|---------------------|------------|--------|
| `appOpenMs` (5-run avg, 7 assets, `101,390 B`) | **13.6 ms** | **13.6 ms** | info | INFO |
| `meanLatencyMs` | **6,785.7 ms** | **6,785.7 ms** | info | INFO |
| `p50LatencyMs` | **6,352 ms** (6.35s) | **6,352 ms** (6.35s) | <= 3.5s | FAIL |
| `p95LatencyMs` | **13,029 ms** (13.03s) | **13,029 ms** (13.03s) | <= 7.5s | FAIL |
| `top1Accuracy` (`vn_dish + intl_dish`) | **65.9%** (87/132) | **77.7%** (87/112) | >= 80% | FAIL |
| `top3Accuracy` (`vn_dish + intl_dish`) | **66.7%** (88/132) | **78.6%** (88/112) | >= 92% | FAIL |
| `top5Accuracy` (`vn_dish + intl_dish`) | **68.2%** (90/132) | **80.4%** (90/112) | >= 95% | FAIL |
| `vn_dish` Top-1 | **64.5%** (71/110) | **76.3%** (71/93) | info | INFO |
| `intl_dish` Top-1 | **72.7%** (16/22) | **84.2%** (16/19) | info | INFO |
| `uniqueDishesCorrect` (Top-1) | **50 / 61** | **50 / 61** | info | INFO |
| `nonFoodRejection` | **75.0%** (9/12) | **100.0%** (9/9) | >= 95% | PASS (200-only) / FAIL (raw) |
| `multiDishDetection` (`isMultiDish=true`) | **66.7%** (4/6; slugs 9/12) | **66.7%** (4/6; slugs 9/12) | info | INFO |
| `blurDarkPreCheck` (`computeBlurMetricsFromRgba`) | **100.0%** (19/19: sharp 3/3, blur 8/8, dark 8/8) | **100.0%** (19/19) | 100% | PASS |
| Blur Live Top-1 | **87.5%** (7/8) | **87.5%** (7/8) | info | INFO |
| Dark Live Top-1 | **37.5%** (3/8) | **60.0%** (3/5) | info | INFO |
| Tier-1 Similar Dishes Recall@5 | **100.0%** (15/15) | **100.0%** (15/15) | >= 80% | PASS |
| `schemaCompliance` | **83.1%** (138/166) | **98.6%** (138/140) | >= 99% | FAIL |
| `costPer1000Usd` | **$0.2754** | **$0.2754** | <= $2.50 | PASS |

## 4. Key Findings for Downstream Teams

1. **Latency (`@speed`)**: `p50=6.35s` and `p95=13.03s` are ~1.8× above MVP targets (`3.5s`/`7.5s`). Reducing image/prompt overhead and checking whether `embedImage` + `generateContent` latency can be trimmed or parallelized is the highest-impact win.
2. **Confusion patterns (`@ai`)**:
   - `banh-da-cua` is over-predicted (`vn-bun-oc-1`, `vn-che-ba-mau-1`, `vn-banh-trang-tron-1`).
   - `bun-mam` misclassified as `banh-canh-cua` twice (`vn-bun-mam-1`, `vn-bun-mam-3`).
   - `pho-ga` confused with `pho-bo` (`vn-pho-ga-3`) and `bun-rieu` (`vn-pho-ga-2`).
   - `xoi-xeo` / `xoi-man` confused with `com-chay-ninh-binh` / `com-nieu`.
   - `banh-beo` -> `banh-bot-loc`; `banh-tet` -> `banh-chung`; `intl-takoyaki-1` -> `fried-chicken`.
   - False non-food rejections on 3 real food images: `vn-banh-chung-1`, `intl-ramen-2`, `dark-ramen`.
   - Multi-dish composites `multi-bun-cha__bun-thit-nuong` (2/2 slugs) and `multi-bun-bo-hue__bun-rieu` (1/2 slugs) missed `isMultiDish=true`.
3. **2 fast-path `schemaValid=false` responses (`@bug` / `@ai`)**: `vn-banh-bao-2.jpg` (`919 ms`, `TOP1`) and `vn-banh-xeo-3.jpg` (`979 ms`, `TOP1`) returned HTTP `200` with `schemaValid=false`. Worth checking why sub-second responses miss `schemaValid: true`.
4. **Rate-limit burst (`@verifier` / eval)**: 26 `HTTP_429` errors occurred in clusters during `concurrency=3` because retry backoff (`1.2s`/`2.4s`) was shorter than the API's RPM window. Future verification runs should use longer exponential backoff on `429` or lower concurrency (`concurrency=1`–`2`).

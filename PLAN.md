# PLAN.md — FoodLens AI v2 Architecture & 4-Stage Plan

## 1. Architecture Overview (Hybrid 2-Stage)
- **Frontend PWA (Vanilla HTML/CSS/JS ESM)**:
  - `index.html`, `public/css/styles.css`, `public/js/{app,api,blur-check,image-utils,camera,history,renderer}.js`, `manifest.json`, `sw.js`.
  - Preserves warm culinary design tokens (`#FAF7F2`, `#C2411D`, `#236B48`), WCAG AA contrast, mobile 390px + desktop 1440px responsive layout with 0 horizontal scroll.
- **Shared Backend Core (`server/core/`, Node.js ESM)**:
  - Used identically by local `server/dev-server.mjs` (`npm run dev`, port `8888`) and Netlify Functions (`netlify/functions/{analyze,dishes,similar}.js`).
  - Zero external runtime frameworks (Node 26 native HTTP, `fetch`, `node:test`).
- **Knowledge Base & Similarity**:
  - `data/vn-dishes.json`: 50 standardized dishes (40 Vietnamese + 10 International) with full ingredients, step-by-step recipe, allergens, estimated nutrition (Bảng TPTPVN 2017 / USDA FDC), and culinary tags.
  - **Tier 1 (Local, 0 AI cost)**: Weighted similarity (`category` 0.30 + `noodleType` 0.20 + `brothType` 0.20 + `culinaryTags` 0.20 + `ingredients` 0.10) returning top 4 similar dishes.
  - **Tier 2 (Auto-enabled with `GEMINI_API_KEY`)**: `server/core/embeddings.mjs` (`gemini-embedding-2`, 768 dims) → `data/dish-embeddings.json` + Semantic Cache (cosine similarity ≥ 0.96) + `supabase/migrations/001_init_pgvector.sql` (HNSW `vector_cosine_ops`).

## 2. API Contracts
| Endpoint | Method | Purpose | Status Codes |
|----------|--------|---------|--------------|
| `/api/health` | `GET` | Health, server model, catalog count, vector index status | `200` |
| `/api/analyze` (`/.netlify/functions/analyze`) | `POST` | Analyze food image (JSON `{ base64, mimeType?, useGrounding?, userHint?, sampleSlug?, mock? }`) | `200`, `400`, `403`, `413`, `429`, `502`, `503`, `504` |
| `/api/dishes` | `GET` | List/search 50-dish catalog (`?q=`, `?category=`) | `200` |
| `/api/dishes/:slug` | `GET` | Full dish details + recipe + top 4 similar dishes (0 AI cost) | `200`, `404` |
| `/api/similar` | `POST` | Top-N similar dishes by slug or culinary attributes | `200`, `400` |

## 3. Structured Output Schema (`DISH_RESPONSE_JSON_SCHEMA`)
- `isFood: boolean`, `nonFoodReason: string`, `isMultiDish: boolean`
- `dishName`, `englishName`, `matchedSlug`, `origin`
- `confidenceScore: number (0..1)`, `confidenceLabel: "Cao" | "Trung bình" | "Thấp"`
- `description`, `servingSize`, `calories`, `proteinG`, `carbsG`, `fatG`, `fiberG`
- `ingredients: [{ name, amount }]`, `recipe: { prepMinutes, cookMinutes, difficulty, steps[], tips }`, `allergens[]`
- `topCandidates: [{ slug, dishName, score, cue }]` (max 3)
- `items: [{ dishName, slug, servingSize, calories, proteinG, carbsG, fatG, fiberG }]`

## 4. Five Mandatory Hard Cases
1. **Blur / Dark Image**: Center-60% Laplacian variance in `public/js/blur-check.js`; soft warning if `blurScore < 45` or `brightness < 45` ("Chụp lại" / "Vẫn phân tích"). Canvas compress ≤ 1024px JPEG `0.78` strips EXIF/GPS.
2. **Non-Food Image**: `isFood: false`, `nonFoodReason` shown cleanly; 0 calories, no recipe, not saved to history.
3. **Confusing Vietnamese Dishes**: Noodle cross-section, broth color, topping, and herb cues embedded in system prompt; always return `topCandidates[]` (max 3). When `confidenceScore < 0.70` or `(top1 - top2) < 0.20`, render 1-tap candidate chips calling `GET /api/dishes/:slug`.
4. **Multi-Dish Photo**: `isMultiDish: true` + `items[]` with per-item checkboxes dynamically recalculating meal calories and macros.
5. **Low Confidence**: Warning badge + Top-3 chips + short `userHint` re-analyze input + opt-in "Tra cứu thêm nguồn Google Search" button (renders `searchSuggestions` safely).

## 5. Four-Stage Delivery Plan
- **Stage 0**: `.gitignore`, `.graphifyignore`, `.env.example`, baseline git commit, `feat/foodlens-v2` branch, `MASTER.md`, 5 governance files.
- **Stage 1**: `package.json`, `netlify.toml`, `server/core/{config,security,schema,prompt,analyzer}.mjs`, `server/dev-server.mjs`, `netlify/functions/*`, security & schema tests.
- **Stage 2**: 50-dish `data/vn-dishes.json`, `server/core/catalog.mjs`, modular PWA (`index.html`, `public/css/styles.css`, `public/js/*`, `sw.js`), catalog & blur-check tests.
- **Stage 3**: `server/core/embeddings.mjs`, `scripts/build-embeddings.mjs`, `supabase/migrations/001_init_pgvector.sql`, API integration tests, legal Wikimedia Commons dataset fetcher (`eval/fetch-dataset.mjs` ≥ 30 images + `LICENSE_MANIFEST.json`), `eval/run-eval.mjs`.
- **Stage 4**: Single-command `npm run dev` + real browser E2E (1440px & 390px + SW offline), 5-axis & OWASP audit, final `npm test` + `npm run eval`, update `STATUS.md` and batch `GEMINI_API_KEY` request for `--live` benchmark.

# TASKS.md — FoodLens AI v2 Checklist

## Stage 0 — Safety, Git, Design System & Governance
- [x] Audit 5 required skills (`graphify`, `superpowers`, `agent-skills`, `ui-ux-pro-max`, `ponytail`)
- [x] Create `.gitignore`, `.graphifyignore`, `.env.example`
- [x] `git init`, commit baseline (`chore: commit baseline before v2 refactor`), create branch `feat/foodlens-v2`
- [x] Generate `design-system/foodlens-ai/MASTER.md` via `ui-ux-pro-max` + warm palette override
- [x] Write `AGENTS.md` (4,999 chars < 12,000), `PLAN.md`, `TASKS.md`, `DECISIONS.md`, `STATUS.md`
- [x] Commit Stage 0

## Stage 1 — Security Layer, Shared Backend Core & 1-Command Dev Server
- [x] Create `package.json` (`"type": "module"`) and update `netlify.toml` redirects
- [x] Implement `server/core/config.mjs` (`.env` loader, model allowlist, Netlify/local timeouts)
- [x] Implement `server/core/security.mjs` (Origin check, rate limit 429, model override 400, >4MB 413, magic bytes 400)
- [x] Implement `server/core/schema.mjs` (`DISH_RESPONSE_JSON_SCHEMA`, normalizer)
- [x] Implement `server/core/prompt.mjs` (VN noodle/broth disambiguation + 5 hard cases)
- [x] Implement `server/core/analyzer.mjs`, `server/dev-server.mjs`, `netlify/functions/{analyze,dishes,similar}.js`
- [x] Write & pass `tests/security.test.mjs`, `tests/schema.test.mjs` (`npm test`)

## Stage 2 — 50-Dish Knowledge Base, Modular Frontend PWA & Offline SW
- [x] Create `data/vn-dishes.json` (40 Vietnamese + 10 International = 50 dishes)
- [x] Implement `server/core/catalog.mjs` (diacritic matcher, Tier-1 weighted similarity top 4, catalog enrichment)
- [x] Refactor `index.html` into modular `public/css/styles.css` + `public/js/{app,api,blur-check,image-utils,camera,history,renderer}.js`
- [x] Implement 5 hard-case UIs, serving multiplier (0.75×/1×/1.35×), recipe steps, similar dishes, privacy notice
- [x] Update `sw.js` (offline sample + catalog support, strict `/api/*` bypass)
- [x] Write & pass `tests/catalog.test.mjs`, `tests/blur-check.test.mjs` (`npm test`)

## Stage 3 — Tier-2 Embeddings, pgvector Migration & Legal Eval Harness
- [x] Implement `server/core/embeddings.mjs` (`gemini-embedding-2` 768d, cosine similarity, SemanticCache >= 0.96)
- [x] Create `scripts/build-embeddings.mjs`, `data/dish-embeddings.json`, `supabase/migrations/001_init_pgvector.sql`
- [x] Write & pass `tests/embeddings.test.mjs`, `tests/analyzer-api.test.mjs` (`npm test`)
- [x] Implement & run `eval/fetch-dataset.mjs` → 36 legal images in `eval/dataset/` + `LICENSE_MANIFEST.json`
- [x] Implement & run `eval/run-eval.mjs` (`npm run eval` offline/mock mode) → `eval/EVAL_REPORT.md`

## Stage 4 — Browser E2E Verification, Security Audit & Handoff
- [x] Start `npm run dev` (`http://localhost:8888`) and verify via real browser (1440px Desktop & 390px Mobile, 0 console/404/overflow, sample dish, serving multiplier, similar dish click, 50-dish search)
- [x] Run 5-axis code review & OWASP security audit (`research` subagent) and refresh `README.md`
- [x] Re-run `npm test` (41/41 pass) and `npm run eval` (offline pass)
- [x] Update `STATUS.md` with full evidence + single batched request for `GEMINI_API_KEY`
- [ ] Run `npm run build:embeddings` and `npm run eval --live` *(chờ chủ đầu tư cung cấp `GEMINI_API_KEY`)*

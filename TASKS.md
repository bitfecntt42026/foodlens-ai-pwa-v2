# TASKS.md — FoodLens AI v2 Checklist

## Stage 0 — Safety, Git, Design System & Governance
- [x] Audit 5 required skills (`graphify`, `superpowers`, `agent-skills`, `ui-ux-pro-max`, `ponytail`)
- [x] Create `.gitignore`, `.graphifyignore`, `.env.example`
- [x] `git init`, commit baseline (`chore: commit baseline before v2 refactor`), create branch `feat/foodlens-v2`
- [x] Generate `design-system/foodlens-ai/MASTER.md` via `ui-ux-pro-max` + warm palette override
- [x] Write `AGENTS.md` (<12,000 chars), `PLAN.md`, `TASKS.md`, `DECISIONS.md`, `STATUS.md`
- [ ] Verify `wc -c AGENTS.md < 12000` and commit Stage 0

## Stage 1 — Security Layer, Shared Backend Core & 1-Command Dev Server
- [ ] Create `package.json` (`"type": "module"`) and update `netlify.toml` redirects
- [ ] Implement `server/core/config.mjs` (`.env` loader, model allowlist, Netlify/local timeouts)
- [ ] Implement `server/core/security.mjs` (Origin check, rate limit 429, model override 400, >4MB 413, magic bytes 400)
- [ ] Implement `server/core/schema.mjs` (`DISH_RESPONSE_JSON_SCHEMA`, normalizer)
- [ ] Implement `server/core/prompt.mjs` (VN noodle/broth disambiguation + 5 hard cases)
- [ ] Implement `server/core/analyzer.mjs`, `server/dev-server.mjs`, `netlify/functions/{analyze,dishes,similar}.js`
- [ ] Write & pass `tests/security.test.mjs`, `tests/schema.test.mjs` (`npm test`)

## Stage 2 — 50-Dish Knowledge Base, Modular Frontend PWA & Offline SW
- [ ] Create `data/vn-dishes.json` (40 Vietnamese + 10 International = 50 dishes)
- [ ] Implement `server/core/catalog.mjs` (diacritic matcher, Tier-1 weighted similarity top 4, catalog enrichment)
- [ ] Refactor `index.html` into modular `public/css/styles.css` + `public/js/{app,api,blur-check,image-utils,camera,history,renderer}.js`
- [ ] Implement 5 hard-case UIs, serving multiplier (0.75×/1×/1.35×), recipe steps, similar dishes, privacy notice
- [ ] Update `sw.js` (offline sample + catalog support, strict `/api/*` bypass)
- [ ] Write & pass `tests/catalog.test.mjs`, `tests/blur-check.test.mjs` (`npm test`)

## Stage 3 — Tier-2 Embeddings, pgvector Migration & Legal Eval Harness
- [ ] Implement `server/core/embeddings.mjs` (`gemini-embedding-2` 768d, cosine similarity, SemanticCache >= 0.96)
- [ ] Create `scripts/build-embeddings.mjs`, `data/dish-embeddings.json`, `supabase/migrations/001_init_pgvector.sql`
- [ ] Write & pass `tests/embeddings.test.mjs`, `tests/analyzer-api.test.mjs` (`npm test`)
- [ ] Implement & run `eval/fetch-dataset.mjs` → ≥30 legal images in `eval/dataset/` + `LICENSE_MANIFEST.json`
- [ ] Implement & run `eval/run-eval.mjs` (`npm run eval` offline/mock mode) → `eval/EVAL_REPORT.md`

## Stage 4 — Browser E2E Verification, Security Audit & Handoff
- [ ] Start `npm run dev` (`http://localhost:8888`) and verify via real browser (1440px Desktop & 390px Mobile, 0 console/404/overflow, sample dish, serving multiplier, similar dish click, SW registration)
- [ ] Run 5-axis code review & OWASP security audit (`research` subagent) and fix any findings
- [ ] Re-run `npm test` (100% pass) and `npm run eval` (offline pass)
- [ ] Update `STATUS.md` with full evidence + single batched request for `GEMINI_API_KEY` for `npm run eval --live`

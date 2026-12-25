# AGENTS.md — FoodLens AI v2 Operating Rules

## 1. Mission & Fixed Architecture
- **Product**: FoodLens AI v2 — Vietnamese-first food recognition PWA (40+ Vietnamese dishes + 10 international dishes), nutrition & recipe sheet, similar dishes, 5 hard-case handlers, and quantitative eval harness.
- **Stack**: Vanilla HTML/CSS/JS PWA (`index.html`, `public/css/`, `public/js/`, `sw.js`) + Node.js ESM shared backend core (`server/core/`) serving both single-command local dev (`npm run dev`, port `8888`) and Netlify Functions (`netlify/functions/`). Zero unnecessary runtime frameworks.
- **AI Core**: Default `gemini-3.5-flash-lite` via `process.env.GEMINI_MODEL` locked to server allowlist (`gemini-3.5-flash-lite`, `gemini-3.5-flash`, `gemini-3-flash-preview`). NEVER accept `model` from client (return `400`). Always use Structured Outputs (`responseMimeType: "application/json"` + `responseJsonSchema`) and `thinkingConfig: { thinkingLevel: "LOW" }` with clean fallback. `google_search` is OFF by default and enabled ONLY on explicit user opt-in.

## 2. Non-Overlapping 5-Skill Routing Table
Each concern uses **one primary skill**:

| Workstream | Primary Skill | Concrete Usage |
|------------|---------------|----------------|
| Codebase mapping | `graphify` | `.graphifyignore` excludes `node_modules/` and `eval/dataset/`. *(If `graphifyy` Python pkg is missing, perform direct read-only mapping and record in `STATUS.md`.)* |
| PRD & API contract | `agent-skills` | `spec-driven-development`, `api-and-interface-design` |
| Task breakdown & Git | `superpowers` | `writing-plans`, `using-git-worktrees`, atomic commits on `feat/foodlens-v2` |
| UI/UX Design System | `ui-ux-pro-max` | `scripts/search.py --design-system --persist` → `design-system/foodlens-ai/MASTER.md` preserving warm palette `#FAF7F2` / `#C2411D` / `#236B48` |
| Backend/AI, Subagents & TDD | `superpowers` | `subagent-driven-development`, `test-driven-development`; parallel `invoke_subagent` (`self` for independent code/tests, `research` for read-only audit) |
| Frontend & Real Browser E2E | `agent-skills` | `frontend-ui-engineering`, `browser-testing-with-devtools` (Desktop 1440px & Mobile 390px) |
| Security & 5-Axis Review | `agent-skills` | `security-and-hardening`, `code-review-and-quality` |
| Root-Cause Debug & Final Proof | `superpowers` | `systematic-debugging`, `verification-before-completion` |
| Anti-Bloat (cross-cutting) | `ponytail` (`full`) | Smallest complete diff, zero redundant abstractions/boilerplate, `shortcut:` comments for intentional compromises. NEVER cut boundary validation, secret safety, error handling, a11y, or tests. |

## 3. Core Commands
- `npm run dev` — Start PWA + API proxy on `http://localhost:8888`.
- `npm test` — Run all unit + integration tests (`node --test tests/*.test.mjs`, 0 API key needed).
- `npm run eval:fetch` — Download ≥30 legally licensed test images (Wikimedia Commons CC0 / Public domain / CC BY 4.0 / CC BY-SA 4.0 + local samples + synthetic blur) and write `eval/dataset/LICENSE_MANIFEST.json`.
- `npm run eval` — Run offline/mock evaluation suite (catalog Recall@5, blur check, schema compliance).
- `npm run eval --live` — Run live Gemini accuracy/latency/cost benchmark (requires `GEMINI_API_KEY` in `.env`).
- `npm run build:embeddings` — Build 768-dim `data/dish-embeddings.json` via `gemini-embedding-2` (requires `GEMINI_API_KEY`).

## 4. Execution Discipline & Autonomous Delegation
- Stage loop: **code → test → self-review → fix → atomic commit → update `STATUS.md`**.
- CEO pre-approved all architecture decisions in `PLAN.md`. Do NOT pause to ask routine confirmation questions; choose the recommended technical option, log it in `DECISIONS.md`, and continue.
- **Stop and ask the CEO ONLY for these 6 cases**:
  1. Missing `GEMINI_API_KEY` (or external service login) required for live benchmark.
  2. Any action that incurs real monetary cost.
  3. Deleting important unplanned files/data.
  4. Operations outside the current project workspace.
  5. Deploying to public hosting or pushing to a public repository.
  6. Same bug failed 3 consecutive fix attempts.
- Batch all CEO questions once under `## Cần Chủ Đầu Tư Quyết Định` in `STATUS.md` while finishing all unblocked work first.

## 5. Security & Privacy Boundaries
- `.env`, `.env.*` (except `.env.example`), `*.key`, `*.pem` are strictly gitignored; zero hardcoded keys.
- `POST /api/analyze` enforces: Origin check (`403`), sliding-window rate limit (`429`), model override rejection (`400`), decoded image ≤ 4 MB (`413`), magic bytes JPEG/PNG/WebP/GIF (`400`).
- Client compresses images ≤ 1024px JPEG `0.78` via Canvas (strips EXIF/GPS). Server never saves user images.
- Render all AI/user text with DOM APIs (`textContent`/`createElement`), never raw `innerHTML`.
- Service Worker (`sw.js`) MUST bypass `/api/*`, `/.netlify/functions/*`, non-GET, and cross-origin URLs.
- Eval dataset MUST contain zero non-commercial/restricted images (no VietFood67, no Food-101).

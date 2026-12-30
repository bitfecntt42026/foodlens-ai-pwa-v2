# BUGS.md — FoodLens AI v2 Systematic Audit

Audited on branch `swarm/bug` by `@bug` following `systematic-debugging` (reproduce with failing test → root cause → minimal fix → verify).

## Runtime & Dependency Audit
- **Node.js**: `v26.14.0` (native ESM, zero runtime deps, zero devDeps in `package.json`).
- **Outdated dependencies**: 0 (no `dependencies` or `devDependencies`).
- **Deprecated model (`gemini-2.5-flash`)**: 0 occurrences in `server/`, `public/`, `netlify/`, `scripts/`, `index.html`, or `sw.js`.
- **Unsafe DOM sinks (`innerHTML`, `outerHTML`, `eval`, `new Function`)**: 0 active usages found.
- **Service Worker (`sw.js`)**: Confirmed bypassing `/api/*`, `/.netlify/functions/*`, non-GET, and cross-origin URLs.

---

## High

### BUG-SEC-1 — Unbounded memory leak in `createRateLimiter` under IP flood
- **Location**: `server/core/security.mjs:69-108`
- **Root cause**: Cleanup only deleted entries with `v[v.length - 1] <= cutoff` when `buckets.size > 2000`. If >2000 unique IPs hit the server within one `windowMs` (e.g., spoofed `X-Forwarded-For`), zero entries were evicted and the `Map` grew without bound. Cleanup also never ran on blocked requests.
- **Reproduction**: `tests/security.test.mjs` — `bounds rate-limiter map size under active IP floods (LRU/TTL eviction)`
- **Fix status**: **FIXED** — Added configurable `maxEntries` (default `2000`), LRU order refresh on every `check()`, `prune(cutoff)` on both allowed and blocked paths, and deterministic LRU eviction when active keys still exceed `maxEntries`. Added `size()` helper.

### BUG-SEC-2 — Incomplete secret redaction in `redactSecrets`
- **Location**: `server/core/security.mjs:6-14`
- **Root cause**: Only redacted exact `apiKey`, `AIza...`, and `AQ....`. Missed `Bearer ...` tokens, `x-goog-api-key` header values, and `?key=` / `&api_key=` URL query parameters.
- **Reproduction**: `tests/security.test.mjs` — `redacts Gemini API keys (AIza, AQ., Bearer, x-goog-api-key, ?key=) and blocks non-http URLs`
- **Fix status**: **FIXED** — Added regex redaction for `Bearer`, `x-goog-api-key`, and URL `key`/`api_key` params.

### BUG-FB-1 — Missing base64 validation, prototype-pollution guard, and disk write error handling in `handleFeedbackRequest`
- **Location**: `server/core/feedback.mjs:65-163`
- **Root cause**: Passed raw `imageBase64` directly into `Buffer.from(..., 'base64')` without validating base64 format/padding. Lacked own-property checks for `__proto__`, `constructor`, `prototype`, lacked resolved-path containment check for `imagePath`, and left synchronous `fs.*` writes unguarded.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `rejects corrupt/unpadded base64 and prototype-pollution keys in handleFeedbackRequest`
- **Fix status**: **FIXED** — Reused `hasDangerousKeys` and `isValidBase64` from `server/core/security.mjs`, added `imagesDir + path.sep` containment check, and wrapped `fs.*` writes in `try/catch` returning HTTP `500 STORAGE_WRITE_FAILED`.

### BUG-CAM-1 — Double-start race condition leaks `MediaStream` tracks
- **Location**: `public/js/camera.js:24-62`
- **Root cause**: Concurrent calls to `start()` (or `flip()` during `start()`) did not invalidate earlier in-flight `getUserMedia()` promises. The stale stream resolved later and remained open permanently.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `does not leak first stream when start() is called twice concurrently`
- **Fix status**: **FIXED** — Added monotonic `_startToken` invalidated by `start()` and `stop()`. Stale acquired streams are immediately stopped via `stopTracks()`.

### BUG-CAM-2 — Missing `NotReadableError` handling and stream leak when `video.play()` rejects
- **Location**: `public/js/camera.js:40-60`
- **Root cause**: `NotReadableError` / `TrackStartError` fell through to a blind `{ video: true }` retry instead of reporting camera-in-use. When `video.play()` threw, the already-acquired `this.stream` was never stopped.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `stops acquired stream tracks if video.play() rejects`, `throws clear error on NotReadableError without blind retry`, `falls back to { video: true } on OverconstrainedError for desktop webcams`
- **Fix status**: **FIXED** — Added explicit `NotReadableError`/`TrackStartError` handling, preserved `{ video: true, audio: false }` fallback for `OverconstrainedError` (with mapped fallback errors), and wrapped `srcObject`/`play()` in `try/catch` that stops tracks on failure.

### BUG-HIS-1 — `writeHistory` drops newest entry when reduced 6-item compact list still hits `QuotaExceededError`
- **Location**: `public/js/history.js:20-32`
- **Root cause**: On `QuotaExceededError`, only retried once with `items.slice(0, 6)` without thumbnails and silently dropped the new item if quota was still exceeded.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `progressively evicts oldest entries on QuotaExceededError and still saves newest dish`
- **Fix status**: **FIXED** — Stripped thumbnails and iteratively evicted oldest entries (`len = compact.length` down to `1`) until `localStorage.setItem` succeeds, returning the actually persisted list.

---

## Medium

### BUG-SEC-3 — `validateAnalyzeInput` accepted unpadded/corrupt base64 and prototype-pollution own properties
- **Location**: `server/core/security.mjs:149-220`
- **Root cause**: `BASE64_PATTERN` permitted invalid internal `=` padding and unpadded strings; `bodyObj` did not reject own properties `__proto__`, `constructor`, or `prototype`.
- **Reproduction**: `tests/security.test.mjs` — `rejects unpadded/corrupt base64 and prototype-pollution keys in validateAnalyzeInput`
- **Fix status**: **FIXED** — Added strict padded base64 regex (`isValidBase64`) and `hasDangerousKeys(bodyObj)` returning `400 INVALID_JSON`.

### BUG-CFG-1 — `loadDotEnv` ignored `process.env.DOTENV_PATH`, threw on unreadable/directory paths, and blocked explicit overrides
- **Location**: `server/core/config.mjs:11-32`
- **Root cause**: Defaulted only to `path.join(PROJECT_ROOT, '.env')`, short-circuited even when an explicit `envPath` was passed after initial load, and called `fs.readFileSync` without checking `stat.isFile()` or handling read errors.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `supports DOTENV_PATH and safely handles missing or directory env paths`
- **Fix status**: **FIXED** — Honors `process.env.DOTENV_PATH` for default load, allows explicit `loadDotEnv(customPath)` calls, wraps `statSync`/`readFileSync` in `try/catch`, strips optional `export ` prefix, and rejects invalid/dangerous env keys.

### BUG-CAM-3 — Camera tracks not released on `pagehide` / `visibilitychange`
- **Location**: `public/js/camera.js:8-14`
- **Root cause**: No lifecycle listeners stopped active streams when the user backgrounded or navigated away from the PWA.
- **Fix status**: **FIXED** — Added guarded `pagehide` and `visibilitychange` listeners inside `CameraController` plus `destroy()` to detach them cleanly.

### BUG-CAM-4 — `capture()` did not check `videoHeight === 0` before `loadedmetadata`
- **Location**: `public/js/camera.js:85-92`
- **Root cause**: Only checked `!this.videoEl.videoWidth`, allowing capture attempts when `videoHeight` was still `0`.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `rejects capture when video has 0 height or width`
- **Fix status**: **FIXED** — Guards both `!this.videoEl.videoWidth || !this.videoEl.videoHeight` with a clear Vietnamese message.

### BUG-HIS-2 — `loadHistory()` returned corrupted array items and `isFood === false` records
- **Location**: `public/js/history.js:9-18`
- **Root cause**: Only checked `Array.isArray(parsed)`. Null entries caused `removeHistoryItem` to throw `TypeError: Cannot read properties of null (reading 'id')`; `javascript:` thumbnail URLs and `isFood === false` items were not stripped.
- **Reproduction**: `tests/bug-regressions.test.mjs` — `recovers from corrupted non-array and null entries in localStorage`
- **Fix status**: **FIXED** — Added `sanitizeHistoryItem()` and `sanitizeThumbnail()` in `loadHistory()`, and null-safe `item?.id !== id` in `removeHistoryItem()`.

---

## Cross-Team Notes (Out of `@bug` Ownership — Not Edited)

### BUG-SRV-1 (Medium) — Uncaught `URIError` on malformed percent-encoding in `GET /api/dishes/:slug`
- **Location**: `server/dev-server.mjs:174`
- **Root cause**: `decodeURIComponent(pathname.slice('/api/dishes/'.length))` is not wrapped in `try/catch`. A request like `GET /api/dishes/%E0%A4%A` throws `URIError`.
- **Suggested owner**: `@ai` / server owner — wrap in `try/catch` and return `400`.

### BUG-APP-1 (Low) — Camera button UI state not synced after `visibilitychange` auto-stop
- **Location**: `public/js/app.js:601-603`
- **Root cause**: `CameraController` now stops tracks automatically on `pagehide`/`visibilitychange`, so `app.js` should call `syncCameraButtons()` on `visibilitychange` when returning to the tab to keep buttons accurate.
- **Suggested owner**: `@muot`.

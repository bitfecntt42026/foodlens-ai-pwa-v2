import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createRateLimiter,
  detectImageMagicBytes,
  hasDangerousKeys,
  isValidBase64,
  redactSecrets,
} from './core/security.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8890;
const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_SIGLIP_URL = 'http://127.0.0.1:8889';
const DEFAULT_OLLAMA_MODEL = 'gemma3:4b';
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB decoded
const MAX_JSON_BODY_BYTES = 6 * 1024 * 1024; // ~4 MB base64 + JSON envelope
const RATE_LIMIT_MAX = 15;
const RATE_LIMIT_WINDOW_MS = 60_000;
const HEALTH_TIMEOUT_MS = 2_500;
const SIGLIP_TIMEOUT_MS = 12_000;
const OLLAMA_TIMEOUT_MS = 45_000;

const DEFAULT_ALLOWED_ORIGINS = [
  'https://foodlens-ai-pwa-bitfe.netlify.app',
];

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function loadDotEnv(envPath = path.join(PROJECT_ROOT, '.env')) {
  try {
    if (!fs.existsSync(envPath)) return {};
    const out = {};
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && !(key in out)) out[key] = val;
    }
    return out;
  } catch {
    return {};
  }
}

function stripAccents(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function loadCatalog(catalogPath = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json')) {
  try {
    const raw = fs.readFileSync(catalogPath, 'utf8');
    const list = JSON.parse(raw);
    const dishes = Array.isArray(list) ? list : [];
    const bySlug = new Map();
    for (const d of dishes) {
      if (d?.slug) bySlug.set(String(d.slug), d);
    }
    return { dishes, bySlug };
  } catch {
    return { dishes: [], bySlug: new Map() };
  }
}

function matchDishSlug(rawText, catalog) {
  const { dishes, bySlug } = catalog;
  const raw = String(rawText || '').trim().toLowerCase();
  if (!raw) return '';
  if (bySlug.has(raw)) return raw;

  const norm = stripAccents(raw);
  if (!norm) return '';

  for (const d of dishes) {
    if (norm === stripAccents(d.slug.replace(/-/g, ' '))) return d.slug;
    if (norm === stripAccents(d.nameVi) || norm === stripAccents(d.nameEn)) return d.slug;
    for (const al of d.aliases || []) {
      if (norm === stripAccents(al)) return d.slug;
    }
  }

  for (const d of dishes) {
    const nvi = stripAccents(d.nameVi);
    const nen = stripAccents(d.nameEn);
    if (nvi && norm.length >= 4 && (nvi.includes(norm) || norm.includes(nvi))) return d.slug;
    if (nen && norm.length >= 5 && (nen.includes(norm) || norm.includes(nen))) return d.slug;
  }

  const normTokens = new Set(norm.match(/[a-z0-9]+/g) || []);
  if (normTokens.size > 0) {
    let bestSlug = '';
    let bestScore = 0;
    for (const d of dishes) {
      const hay = stripAccents(`${d.nameVi || ''} ${d.nameEn || ''} ${(d.aliases || []).join(' ')}`);
      const cTokens = new Set(hay.match(/[a-z0-9]+/g) || []);
      if (cTokens.size === 0) continue;
      let overlap = 0;
      for (const tok of normTokens) {
        if (cTokens.has(tok)) overlap += 1;
      }
      const score = overlap / normTokens.size;
      if (overlap >= 1 && score >= 0.5 && score > bestScore) {
        bestScore = score;
        bestSlug = d.slug;
      }
    }
    if (bestSlug) return bestSlug;
  }
  return '';
}

function parseAllowedOrigins(env = {}, extraOrigins = []) {
  const set = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extraOrigins].map((o) => String(o || '').trim().toLowerCase()).filter(Boolean));
  const raw = String(env.HOME_AI_ALLOWED_ORIGINS || '').trim();
  if (raw) {
    for (const item of raw.split(',')) {
      const cleaned = item.trim().toLowerCase().replace(/\/+$/, '');
      if (cleaned) set.add(cleaned);
    }
  }
  return set;
}

function isOriginAllowed(originHeader, allowedSet) {
  const raw = String(originHeader || '').trim();
  if (!raw) return true; // Non-browser / same-machine requests without Origin
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const normalized = parsed.origin.toLowerCase();
  if (allowedSet.has(normalized)) return true;

  // Strictly allow localhost / loopback dev origins
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
  ) {
    return true;
  }
  return false;
}

function buildCorsHeaders(originHeader, allowedSet) {
  const raw = String(originHeader || '').trim();
  if (!raw || !isOriginAllowed(raw, allowedSet)) return {};
  return {
    'Access-Control-Allow-Origin': raw,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-FoodLens-Password',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function timingSafeHexEqual(aHex, bHex) {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(candidate, env) {
  const configuredHash = String(env.HOME_AI_PASSWORD_HASH || '').trim();
  const configuredPlain = String(env.HOME_AI_PASSWORD || '');

  if (!configuredHash && !configuredPlain) {
    return { configured: false, ok: false };
  }

  if (typeof candidate !== 'string' || !candidate) {
    return { configured: true, ok: false };
  }

  if (configuredHash) {
    if (configuredHash.startsWith('scrypt:')) {
      const parts = configuredHash.split(':');
      if (parts.length !== 3 || !/^[0-9a-f]+$/i.test(parts[1]) || !/^[0-9a-f]+$/i.test(parts[2])) {
        return { configured: false, ok: false };
      }
      const saltBuf = Buffer.from(parts[1], 'hex');
      const expectedBuf = Buffer.from(parts[2], 'hex');
      try {
        const derivedBuf = crypto.scryptSync(candidate, saltBuf, expectedBuf.length);
        return {
          configured: true,
          ok: derivedBuf.length === expectedBuf.length && crypto.timingSafeEqual(derivedBuf, expectedBuf),
        };
      } catch {
        return { configured: true, ok: false };
      }
    }
    if (/^[0-9a-f]{64}$/i.test(configuredHash)) {
      const candHash = crypto.createHash('sha256').update(candidate, 'utf8').digest('hex');
      return { configured: true, ok: timingSafeHexEqual(candHash, configuredHash.toLowerCase()) };
    }
    // Invalid hash format fails closed
    return { configured: false, ok: false };
  }

  // Plain password env fallback: hash both sides to fixed 32-byte digests for constant-time compare
  const expectedDigest = crypto.createHash('sha256').update(configuredPlain, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return {
    configured: true,
    ok: crypto.timingSafeEqual(expectedDigest, candidateDigest),
  };
}

function getClientIp(req) {
  const remote = String(req.socket?.remoteAddress || 'unknown').trim();
  const isLoopback =
    remote === '127.0.0.1' ||
    remote === '::1' ||
    remote === '::ffff:127.0.0.1';
  if (isLoopback) {
    const xff = String(req.headers['x-forwarded-for'] || '').trim();
    if (xff) {
      const first = xff.split(',')[0].trim();
      if (first) return first;
    }
  }
  return remote || 'unknown';
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(body, 'utf8')),
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > maxBytes) {
        aborted = true;
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        reject(Object.assign(new Error('Empty body'), { statusCode: 400, code: 'INVALID_JSON' }));
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (hasDangerousKeys(parsed)) {
          reject(Object.assign(new Error('Dangerous JSON key'), { statusCode: 400, code: 'INVALID_JSON' }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400, code: 'INVALID_JSON' }));
      }
    });
    req.on('error', () => {
      if (!aborted) {
        reject(Object.assign(new Error('Stream error'), { statusCode: 400, code: 'READ_ERROR' }));
      }
    });
  });
}

function validateHomeRecognizeBody(bodyObj) {
  if (!bodyObj || typeof bodyObj !== 'object' || Array.isArray(bodyObj) || hasDangerousKeys(bodyObj)) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Dữ liệu JSON không hợp lệ.' };
  }

  let rawBase64 = typeof bodyObj.imageBase64 === 'string'
    ? bodyObj.imageBase64.trim()
    : typeof bodyObj.base64 === 'string'
      ? bodyObj.base64.trim()
      : '';

  const dataPrefix = rawBase64.match(/^data:([^;,]+);base64,(.+)$/s);
  if (dataPrefix) rawBase64 = dataPrefix[2].trim();
  rawBase64 = rawBase64.replace(/\s+/g, '');

  if (!rawBase64) {
    return { ok: false, status: 400, code: 'MISSING_IMAGE', error: 'Thiếu dữ liệu ảnh imageBase64.' };
  }

  const maxBase64Chars = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8;
  if (rawBase64.length > maxBase64Chars) {
    return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Ảnh vượt quá giới hạn 4 MB.' };
  }

  if (!isValidBase64(rawBase64)) {
    return { ok: false, status: 400, code: 'INVALID_BASE64', error: 'Chuỗi base64 ảnh không hợp lệ.' };
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Ảnh vượt quá giới hạn 4 MB.' };
  }

  const detectedMime = detectImageMagicBytes(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IMAGE_MAGIC_BYTES',
      error: 'Tệp không phải ảnh hợp lệ (chỉ chấp nhận JPEG, PNG, WebP, GIF).',
    };
  }

  const userHint = typeof bodyObj.userHint === 'string' ? bodyObj.userHint.trim().slice(0, 160) : '';
  const browserCandidates = Array.isArray(bodyObj.browserCandidates)
    ? bodyObj.browserCandidates
        .slice(0, 8)
        .filter((c) => c && typeof c === 'object' && !hasDangerousKeys(c))
        .map((c) => ({
          slug: typeof c.slug === 'string' ? c.slug.trim().slice(0, 64) : '',
          dishName: typeof c.dishName === 'string' ? c.dishName.trim().slice(0, 120) : '',
          score: Number.isFinite(Number(c.score)) ? Number(c.score) : 0,
        }))
        .filter((c) => c.slug || c.dishName)
    : [];

  return {
    ok: true,
    data: {
      imageBase64: rawBase64,
      mimeType: detectedMime,
      userHint,
      browserCandidates,
    },
  };
}

function extractJsonObject(text) {
  let s = String(text || '').trim();
  if (!s) return {};
  s = s.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  try {
    const obj = JSON.parse(s);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch {
    // Fallback regex extraction
  }
  const m = s.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const obj = JSON.parse(m[0]);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
    } catch {
      return {};
    }
  }
  return {};
}

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeCandidateList(rawCandidates, catalog, fallbackCue) {
  const { bySlug } = catalog;
  const seen = new Set();
  const out = [];
  for (const item of rawCandidates || []) {
    const rawSlug = typeof item === 'string'
      ? item
      : (item?.slug || item?.matchedSlug || item?.dishName || item?.englishName || '');
    const slug = matchDishSlug(rawSlug, catalog);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const dish = bySlug.get(slug);
    const score = Number.isFinite(Number(item?.score))
      ? Math.max(0.01, Math.min(0.99, Number(item.score)))
      : Math.max(0.05, 0.8 * Math.pow(0.85, out.length));
    out.push({
      slug,
      dishName: dish?.nameVi || String(item?.dishName || slug),
      score: Number(score.toFixed(4)),
      cue: String(item?.cue || fallbackCue || '').slice(0, 140),
    });
    if (out.length >= 5) break;
  }
  return out;
}

function normalizeResponse(raw, catalog, modelLabel, latencyMs) {
  const { bySlug } = catalog;
  const isFood = raw?.isFood !== false;
  if (!isFood) {
    return {
      isFood: false,
      nonFoodReason: String(raw?.nonFoodReason || 'Ảnh không chứa món ăn hoặc đồ uống.').trim().slice(0, 200),
      dishName: '',
      englishName: '',
      matchedSlug: '',
      confidenceScore: Number(Math.max(0.2, Math.min(0.99, Number(raw?.confidenceScore) || 0.85)).toFixed(4)),
      topCandidates: [],
      isMultiDish: false,
      items: [],
      provider: 'home-server',
      model: modelLabel,
      latencyMs: Math.max(0, Math.round(latencyMs)),
    };
  }

  const topCandidates = normalizeCandidateList(raw?.topCandidates, catalog, raw?.cue);
  const directSlug =
    matchDishSlug(raw?.matchedSlug, catalog) ||
    matchDishSlug(raw?.englishName, catalog) ||
    matchDishSlug(raw?.dishName, catalog);

  const matchedSlug = directSlug || topCandidates[0]?.slug || '';
  const dish = matchedSlug ? bySlug.get(matchedSlug) : null;
  const confidenceScore = Number(
    Math.max(0.05, Math.min(0.99, Number(raw?.confidenceScore) || topCandidates[0]?.score || 0.7)).toFixed(4)
  );

  if (matchedSlug && !topCandidates.some((c) => c.slug === matchedSlug)) {
    topCandidates.unshift({
      slug: matchedSlug,
      dishName: dish?.nameVi || String(raw?.dishName || matchedSlug),
      score: confidenceScore,
      cue: String(raw?.cue || '').slice(0, 140),
    });
  }

  const items = [];
  const rawItems = Array.isArray(raw?.items) ? raw.items : [];
  for (const it of rawItems.slice(0, 5)) {
    const slug = typeof it === 'string'
      ? matchDishSlug(it, catalog)
      : matchDishSlug(it?.matchedSlug || it?.slug || it?.englishName || it?.dishName, catalog);
    if (!slug || items.some((x) => x.matchedSlug === slug)) continue;
    const d = bySlug.get(slug);
    items.push({
      matchedSlug: slug,
      dishName: d?.nameVi || String(it?.dishName || slug),
      englishName: d?.nameEn || String(it?.englishName || ''),
      confidenceScore: Number(Math.max(0.05, Math.min(0.99, Number(it?.confidenceScore) || confidenceScore * 0.9)).toFixed(4)),
    });
  }

  const isMultiDish = Boolean(raw?.isMultiDish) || items.length >= 2;

  return {
    isFood: true,
    nonFoodReason: '',
    dishName: dish?.nameVi || String(raw?.dishName || matchedSlug || 'Món ăn chưa xác định'),
    englishName: dish?.nameEn || String(raw?.englishName || ''),
    matchedSlug,
    confidenceScore,
    topCandidates: topCandidates.slice(0, 5),
    isMultiDish,
    items,
    provider: 'home-server',
    model: modelLabel,
    latencyMs: Math.max(0, Math.round(latencyMs)),
  };
}

function shouldEscalateToOllama(siglipRes, userHint = '') {
  if (!siglipRes) return true;
  if (userHint && userHint.length >= 2) return true;
  if (siglipRes.isMultiDish) return true;

  const dbg = siglipRes._debug || {};
  if (typeof dbg.bestFoodTextSim === 'number' && typeof dbg.bestNonFoodTextSim === 'number') {
    if (Math.abs(dbg.bestNonFoodTextSim - dbg.bestFoodTextSim) <= 0.025) return true;
  }
  if (!siglipRes.isFood) return false;

  const cands = Array.isArray(siglipRes.topCandidates) ? siglipRes.topCandidates : [];
  const top1 = Number(cands[0]?.score || 0);
  const top2 = Number(cands[1]?.score || 0);
  const conf = Number(siglipRes.confidenceScore || 0);
  return conf < 0.45 || (top1 - top2) < 0.08;
}

function fuseSiglipAndOllama(siglipRes, ollamaRes, catalog) {
  if (!siglipRes) return ollamaRes;
  if (!ollamaRes) return siglipRes;

  // Preserve clear non-food consensus; only override if VLM strongly confirms non-food
  if (ollamaRes.isFood === false && Number(siglipRes.confidenceScore || 0) < 0.55) {
    return {
      ...ollamaRes,
      topCandidates: [],
    };
  }

  const scoreMap = new Map();
  const cueMap = new Map();

  for (const c of siglipRes.topCandidates || []) {
    if (!c?.slug) continue;
    scoreMap.set(c.slug, (scoreMap.get(c.slug) || 0) + Number(c.score || 0) * 0.65);
    if (c.cue) cueMap.set(c.slug, c.cue);
  }
  for (const c of ollamaRes.topCandidates || []) {
    if (!c?.slug) continue;
    scoreMap.set(c.slug, (scoreMap.get(c.slug) || 0) + Number(c.score || 0) * 0.35);
    if (!cueMap.has(c.slug) && c.cue) cueMap.set(c.slug, c.cue);
  }

  const ranked = [...scoreMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([slug, score]) => {
      const d = catalog.bySlug.get(slug);
      return {
        slug,
        dishName: d?.nameVi || slug,
        score: Number(Math.max(0.01, Math.min(0.99, score)).toFixed(4)),
        cue: cueMap.get(slug) || 'hợp nhất SigLIP 2 + Ollama VLM',
      };
    });

  const best = ranked[0];
  const mergedItems = (ollamaRes.items?.length >= 2 ? ollamaRes.items : siglipRes.items) || [];

  return {
    isFood: true,
    nonFoodReason: '',
    matchedSlug: best?.slug || siglipRes.matchedSlug || ollamaRes.matchedSlug,
    dishName: best?.dishName || siglipRes.dishName || ollamaRes.dishName,
    englishName: catalog.bySlug.get(best?.slug)?.nameEn || siglipRes.englishName || ollamaRes.englishName,
    confidenceScore: best?.score || siglipRes.confidenceScore,
    topCandidates: ranked,
    isMultiDish: Boolean(siglipRes.isMultiDish || ollamaRes.isMultiDish || mergedItems.length >= 2),
    items: mergedItems,
    cue: 'hợp nhất SigLIP 2 + Ollama VLM',
  };
}

function buildOllamaPrompt(userHint, candidateHints) {
  const hintBlock = candidateHints?.length
    ? `\nCandidate dishes from visual retriever (pick the best matching slug, or another dish name if clearly different): ${candidateHints
        .slice(0, 8)
        .map((c) => `${c.slug} (${c.dishName})`)
        .join(', ')}.`
    : '';
  const userNote = userHint ? `\nUser hint: ${userHint}` : '';

  return (
    'You are a Vietnamese and international food recognition expert. ' +
    'If the image shows NO real food or drink (e.g., person, laptop, keyboard, car, bicycle, chair, cat, dog, tree, book, guitar, backpack, wristwatch, empty plate), set isFood=false.\n' +
    `If there are 2+ distinct dishes visible side-by-side, set isMultiDish=true and list them as strings in items.${hintBlock}${userNote}\n` +
    'Return ONLY one compact JSON object:\n' +
    '{"isFood": true, "nonFoodReason": "", "matchedSlug": "", "englishName": "English dish name", "dishName": "Vietnamese dish name", "confidenceScore": 0.85, "topSlugs": ["slug1","slug2","slug3"], "isMultiDish": false, "items": []}'
  );
}

export function createHomeServer({
  ollamaUrl,
  siglipUrl,
  ollamaModel,
  env,
  fetchImpl = globalThis.fetch,
  catalogPath,
  rateLimitMax = RATE_LIMIT_MAX,
  rateLimitWindowMs = RATE_LIMIT_WINDOW_MS,
  allowedOrigins = [],
} = {}) {
  const mergedEnv = env || { ...loadDotEnv(), ...process.env };
  const resolvedOllamaUrl = String(ollamaUrl || mergedEnv.OLLAMA_HOST_URL || DEFAULT_OLLAMA_URL).replace(/\/+$/, '');
  const resolvedSiglipUrl = String(siglipUrl || mergedEnv.LOCAL_AI_URL || DEFAULT_SIGLIP_URL).replace(/\/+$/, '');
  const resolvedOllamaModel = String(ollamaModel || mergedEnv.OLLAMA_VLM_MODEL || DEFAULT_OLLAMA_MODEL).trim();
  const allowedOriginSet = parseAllowedOrigins(mergedEnv, allowedOrigins);
  const catalog = loadCatalog(catalogPath);
  const limiter = createRateLimiter({
    max: rateLimitMax,
    windowMs: rateLimitWindowMs,
    maxEntries: 2000,
  });

  async function probeOllama() {
    try {
      const r = await fetchWithTimeout(
        `${resolvedOllamaUrl}/api/tags`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        HEALTH_TIMEOUT_MS,
        fetchImpl
      );
      if (!r.ok) return { ready: false, model: resolvedOllamaModel };
      const json = await r.json();
      const models = Array.isArray(json?.models) ? json.models.map((m) => String(m?.name || '')) : [];
      const base = resolvedOllamaModel.split(':')[0];
      const matched = models.find((n) => n === resolvedOllamaModel) || models.find((n) => n.startsWith(`${base}:`)) || '';
      return { ready: Boolean(matched || models.length > 0), model: matched || resolvedOllamaModel };
    } catch {
      return { ready: false, model: resolvedOllamaModel };
    }
  }

  async function probeSiglip() {
    try {
      const r = await fetchWithTimeout(
        `${resolvedSiglipUrl}/health`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        HEALTH_TIMEOUT_MS,
        fetchImpl
      );
      if (!r.ok) return { ready: false, model: '' };
      const json = await r.json();
      return {
        ready: Boolean(json && json.ok !== false && json.ready === true),
        model: String(json?.model || 'google/siglip2-so400m-patch14-384'),
      };
    } catch {
      return { ready: false, model: '' };
    }
  }

  async function callSiglip(imageBase64, mimeType, userHint) {
    const r = await fetchWithTimeout(
      `${resolvedSiglipUrl}/recognize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ imageBase64, mimeType, userHint }),
      },
      SIGLIP_TIMEOUT_MS,
      fetchImpl
    );
    if (!r.ok) throw new Error(`SigLIP HTTP ${r.status}`);
    return r.json();
  }

  async function callOllama(imageBase64, userHint, candidateHints, activeModel) {
    const prompt = buildOllamaPrompt(userHint, candidateHints);
    const payload = {
      model: activeModel,
      stream: false,
      format: 'json',
      keep_alive: '30m',
      options: { temperature: 0.0, num_predict: 220, num_ctx: 2048 },
      messages: [
        {
          role: 'user',
          content: prompt,
          images: [imageBase64],
        },
      ],
    };
    const r = await fetchWithTimeout(
      `${resolvedOllamaUrl}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      },
      OLLAMA_TIMEOUT_MS,
      fetchImpl
    );
    if (!r.ok) throw new Error(`Ollama HTTP ${r.status}`);
    const json = await r.json();
    const content = json?.message?.content || '';
    let parsed = extractJsonObject(content);
    if (!Object.keys(parsed).length && json?.message?.thinking) {
      parsed = extractJsonObject(json.message.thinking);
    }

    const topSlugs = Array.isArray(parsed.topSlugs) ? parsed.topSlugs : [];
    const conf = Math.max(0.2, Math.min(0.98, Number(parsed.confidenceScore) || 0.72));
    const ordered = [];
    const primarySlug =
      matchDishSlug(parsed.matchedSlug, catalog) ||
      matchDishSlug(parsed.englishName, catalog) ||
      matchDishSlug(parsed.dishName, catalog);
    if (primarySlug) ordered.push(primarySlug);
    for (const s of topSlugs) {
      const text = typeof s === 'object' ? (s?.slug || s?.matchedSlug || s?.dishName || s?.englishName || '') : s;
      const ms = matchDishSlug(text, catalog);
      if (ms && !ordered.includes(ms)) ordered.push(ms);
    }
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const itemSlugs = [];
    for (const it of items) {
      const text = typeof it === 'object' ? (it?.slug || it?.matchedSlug || it?.dishName || it?.englishName || '') : it;
      const ms = matchDishSlug(text, catalog);
      if (ms && !itemSlugs.includes(ms)) {
        itemSlugs.push(ms);
        if (!ordered.includes(ms)) ordered.push(ms);
      }
    }

    return {
      isFood: parsed.isFood !== false,
      nonFoodReason: String(parsed.nonFoodReason || ''),
      matchedSlug: ordered[0] || '',
      dishName: String(parsed.dishName || ''),
      englishName: String(parsed.englishName || ''),
      confidenceScore: conf,
      topCandidates: ordered.slice(0, 5).map((slug, idx) => ({
        slug,
        dishName: catalog.bySlug.get(slug)?.nameVi || slug,
        score: Number(Math.max(0.05, conf * Math.pow(0.85, idx)).toFixed(4)),
        cue: `phân tích Ollama VLM (${activeModel})`,
      })),
      isMultiDish: Boolean(parsed.isMultiDish) || itemSlugs.length >= 2,
      items: itemSlugs.slice(0, 4).map((slug) => ({
        matchedSlug: slug,
        dishName: catalog.bySlug.get(slug)?.nameVi || slug,
        englishName: catalog.bySlug.get(slug)?.nameEn || '',
        confidenceScore: Number((conf * 0.9).toFixed(4)),
      })),
      cue: `phân tích Ollama VLM (${activeModel})`,
    };
  }

  async function handleRequest(req, res) {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const originHeader = req.headers.origin;
    const originOk = isOriginAllowed(originHeader, allowedOriginSet);
    const corsHeaders = originOk ? buildCorsHeaders(originHeader, allowedOriginSet) : {};

    if (!originOk) {
      sendJson(res, 403, { error: 'Origin không thuộc danh sách cho phép.', code: 'ORIGIN_NOT_ALLOWED' });
      return;
    }

    if (method === 'OPTIONS') {
      res.writeHead(204, { ...SECURITY_HEADERS, ...corsHeaders });
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/api/home-health') {
      const [ollama, siglip] = await Promise.all([probeOllama(), probeSiglip()]);
      const backend = ollama.ready && siglip.ready
        ? 'hybrid'
        : ollama.ready
          ? 'ollama'
          : siglip.ready
            ? 'siglip2'
            : 'none';
      const ready = backend !== 'none';
      const model = backend === 'hybrid'
        ? `siglip2+${ollama.model}`
        : backend === 'ollama'
          ? ollama.model
          : backend === 'siglip2'
            ? siglip.model
            : resolvedOllamaModel;
      sendJson(res, 200, { ok: true, ready, backend, model }, corsHeaders);
      return;
    }

    if (method === 'POST' && pathname === '/api/home-recognize') {
      const passwordHeader = Array.isArray(req.headers['x-foodlens-password'])
        ? req.headers['x-foodlens-password'][0]
        : req.headers['x-foodlens-password'];
      const auth = verifyPassword(passwordHeader, mergedEnv);
      if (!auth.configured) {
        sendJson(
          res,
          503,
          { error: 'Home AI server chưa cấu hình mật khẩu bảo vệ.', code: 'AUTH_NOT_CONFIGURED' },
          corsHeaders
        );
        return;
      }
      if (!auth.ok) {
        sendJson(
          res,
          401,
          { error: 'Mật khẩu Home AI không hợp lệ hoặc bị thiếu.', code: 'UNAUTHORIZED' },
          corsHeaders
        );
        return;
      }

      const ip = getClientIp(req);
      const rate = limiter.check(ip);
      if (!rate.allowed) {
        sendJson(
          res,
          429,
          { error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.', code: 'RATE_LIMITED' },
          { ...corsHeaders, 'Retry-After': String(rate.retryAfterSec) }
        );
        return;
      }

      let bodyObj;
      try {
        bodyObj = await readJsonBody(req, MAX_JSON_BODY_BYTES);
      } catch (err) {
        sendJson(
          res,
          err.statusCode || 400,
          { error: err.statusCode === 413 ? 'Ảnh vượt quá giới hạn 4 MB.' : 'Dữ liệu JSON không hợp lệ.', code: err.code || 'INVALID_JSON' },
          corsHeaders
        );
        return;
      }

      const validated = validateHomeRecognizeBody(bodyObj);
      if (!validated.ok) {
        sendJson(res, validated.status, { error: validated.error, code: validated.code }, corsHeaders);
        return;
      }

      const { imageBase64, mimeType, userHint, browserCandidates } = validated.data;
      const startedAt = Date.now();
      const [ollamaStatus, siglipStatus] = await Promise.all([probeOllama(), probeSiglip()]);

      if (!ollamaStatus.ready && !siglipStatus.ready) {
        sendJson(
          res,
          503,
          { error: 'Cả Ollama VLM và SigLIP 2 local đều chưa sẵn sàng.', code: 'BACKEND_UNAVAILABLE' },
          corsHeaders
        );
        return;
      }

      try {
        let siglipRes = null;
        if (siglipStatus.ready) {
          try {
            siglipRes = await callSiglip(imageBase64, mimeType, userHint);
          } catch {
            siglipRes = null;
          }
        }

        const useOllama = ollamaStatus.ready && (!siglipRes || shouldEscalateToOllama(siglipRes, userHint));
        let ollamaRes = null;
        if (useOllama) {
          const hints = (siglipRes?.topCandidates?.length ? siglipRes.topCandidates : browserCandidates) || [];
          try {
            ollamaRes = await callOllama(imageBase64, userHint, hints, ollamaStatus.model);
          } catch {
            ollamaRes = null;
          }
        }

        if (!siglipRes && !ollamaRes) {
          sendJson(
            res,
            502,
            { error: 'Không nhận được kết quả từ backend AI local.', code: 'INFERENCE_FAILED' },
            corsHeaders
          );
          return;
        }

        let merged;
        let modelLabel;
        if (siglipRes && ollamaRes) {
          merged = fuseSiglipAndOllama(siglipRes, ollamaRes, catalog);
          modelLabel = `hybrid:siglip2+${ollamaStatus.model}`;
        } else if (siglipRes) {
          merged = siglipRes;
          modelLabel = `siglip2:${siglipStatus.model}`;
        } else {
          merged = ollamaRes;
          modelLabel = `ollama:${ollamaStatus.model}`;
        }

        const result = normalizeResponse(merged, catalog, modelLabel, Date.now() - startedAt);
        sendJson(res, 200, result, corsHeaders);
      } catch (err) {
        sendJson(
          res,
          502,
          { error: redactSecrets(err?.message || 'Home AI inference error'), code: 'INFERENCE_ERROR' },
          corsHeaders
        );
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found', code: 'NOT_FOUND' }, corsHeaders);
  }

  return http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error', code: 'INTERNAL_ERROR' });
      }
    });
  });
}

function isDirectExecution() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectExecution()) {
  const dotEnv = loadDotEnv();
  const runtimeEnv = { ...dotEnv, ...process.env };
  const host = String(runtimeEnv.HOME_AI_HOST || DEFAULT_HOST).trim() || DEFAULT_HOST;
  const port = Number(runtimeEnv.HOME_AI_PORT || DEFAULT_PORT) || DEFAULT_PORT;

  const server = createHomeServer({ env: runtimeEnv });
  server.listen(port, host, () => {
    const authReady = Boolean(runtimeEnv.HOME_AI_PASSWORD_HASH || runtimeEnv.HOME_AI_PASSWORD);
    console.log(`[foodlens-home-ai] Listening on http://${host}:${port} (auth=${authReady ? 'configured' : 'MISSING-fail-closed'})`);
    console.log(`[foodlens-home-ai] Ollama=${runtimeEnv.OLLAMA_HOST_URL || DEFAULT_OLLAMA_URL} | SigLIP=${runtimeEnv.LOCAL_AI_URL || DEFAULT_SIGLIP_URL}`);
  });
}

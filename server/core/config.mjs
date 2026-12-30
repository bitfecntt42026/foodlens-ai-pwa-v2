import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname =
  typeof import.meta?.url === 'string' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : null;
export const PROJECT_ROOT = __dirname ? path.resolve(__dirname, '..', '..') : process.cwd();

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

let envLoaded = false;

export function loadDotEnv(envPath) {
  const isDefault = envPath === undefined;
  const targetPath = isDefault
    ? process.env.DOTENV_PATH || path.join(PROJECT_ROOT, '.env')
    : envPath;

  if (isDefault && envLoaded) return;
  if (isDefault) envLoaded = true;
  if (!targetPath) return;

  let content;
  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isFile()) return;
    content = fs.readFileSync(targetPath, 'utf8');
  } catch {
    return;
  }

  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!ENV_KEY_PATTERN.test(key) || DANGEROUS_KEYS.has(key)) continue;
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
]);

export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-2';
export const EMBEDDING_DIMENSIONS = 768;

export const DEFAULT_RECOGNIZER_PROVIDER = 'local';
export const ALLOWED_RECOGNIZER_PROVIDERS = new Set(['local', 'gemini', 'hybrid']);
export const DEFAULT_LOCAL_AI_URL = 'http://127.0.0.1:8889';
export const DEFAULT_LOCAL_AI_TIMEOUT_MS = 15000;
export const DEFAULT_LOCAL_AI_HEALTH_TIMEOUT_MS = 1500;

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB decoded image limit
export const MAX_REQUEST_BODY_BYTES = 6 * 1024 * 1024; // Netlify 6 MB sync payload ceiling

export function getRecognizerProvider(env = process.env) {
  const candidate = String(env.RECOGNIZER_PROVIDER || '').trim().toLowerCase();
  if (candidate && ALLOWED_RECOGNIZER_PROVIDERS.has(candidate)) {
    return candidate;
  }
  return DEFAULT_RECOGNIZER_PROVIDER;
}

export function getLocalAiUrl(env = process.env) {
  const raw = String(env.LOCAL_AI_URL || '').trim();
  if (!raw) return DEFAULT_LOCAL_AI_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href.replace(/\/+$/, '');
    }
  } catch {
    // Fall back to default loopback endpoint
  }
  return DEFAULT_LOCAL_AI_URL;
}

export function getLocalAiTimeoutMs(env = process.env) {
  const parsed = Number(env.LOCAL_AI_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 500 ? parsed : DEFAULT_LOCAL_AI_TIMEOUT_MS;
}

export function getLocalAiHealthTimeoutMs(env = process.env) {
  const parsed = Number(env.LOCAL_AI_HEALTH_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 200 ? parsed : DEFAULT_LOCAL_AI_HEALTH_TIMEOUT_MS;
}

export function resolveServerModel(env = process.env) {
  const candidate = String(env.GEMINI_MODEL || '').trim();
  if (candidate && ALLOWED_MODELS.has(candidate)) {
    return candidate;
  }
  return DEFAULT_MODEL;
}

export function resolveEmbeddingModel(env = process.env) {
  return String(env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL).trim() || DEFAULT_EMBEDDING_MODEL;
}

export function resolveTimeoutMs(env = process.env) {
  if (env.NETLIFY === 'true') return 9500; // Stay safely under Netlify 10s sync function limit
  const parsed = Number(env.REQUEST_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 20000;
}

export function resolveAllowedOrigins(env = process.env) {
  const raw = String(env.ALLOWED_ORIGINS || 'http://localhost:8888,http://127.0.0.1:8888');
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function getRateLimitConfig(env = process.env) {
  const max = Number(env.RATE_LIMIT_MAX);
  const windowMs = Number(env.RATE_LIMIT_WINDOW_MS);
  return {
    max: Number.isFinite(max) && max > 0 ? max : 20,
    windowMs: Number.isFinite(windowMs) && windowMs >= 1000 ? windowMs : 60_000,
  };
}

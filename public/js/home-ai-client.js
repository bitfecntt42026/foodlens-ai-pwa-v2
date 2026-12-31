/**
 * Home Server Fallback Client for FoodLens AI Web + Home Hybrid.
 *
 * Security invariants:
 * - ZERO hardcoded passwords or API keys.
 * - Password is kept in memory only, or optional `sessionStorage` when user opts in.
 *   NEVER persisted to `localStorage`.
 * - Triggers ONLY when user configures URL + password AND browser result is uncertain
 *   (or user explicitly clicks "Hỏi lại máy ở nhà").
 * - On any network error, timeout (12s), 401, 429, or 5xx, gracefully keeps and returns
 *   the browser model's Top-3 result with a non-blocking `fallbackReason`.
 */

import { hydrateDishResult, shouldEscalateToHomeServer } from './browser-ai.js';

export const HOME_SERVER_TIMEOUT_MS = 12_000;
export const HOME_HEALTH_TIMEOUT_MS = 6_000;
const SESSION_KEY = 'foodlens_home_ai_session';

// In-memory state (never touches localStorage)
let memoryConfig = {
  url: '',
  password: '',
  rememberInSession: false,
};

export function normalizeHomeServerUrl(rawUrl = '') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return '';
  }
  // Remove trailing slashes and query/hash
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

export function getHomeServerConfig() {
  if (!memoryConfig.url && typeof sessionStorage !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const url = normalizeHomeServerUrl(parsed?.url || '');
        const password = typeof parsed?.password === 'string' ? parsed.password : '';
        if (url) {
          memoryConfig = { url, password, rememberInSession: true };
        }
      }
    } catch {
      // Ignore storage access errors (private browsing, etc.)
    }
  }
  return { ...memoryConfig };
}

export function setHomeServerConfig({ url = '', password = '', rememberInSession = false } = {}) {
  const normalizedUrl = normalizeHomeServerUrl(url);
  const cleanPassword = String(password || '');
  const persistSession = Boolean(rememberInSession);

  memoryConfig = {
    url: normalizedUrl,
    password: cleanPassword,
    rememberInSession: persistSession,
  };

  if (typeof sessionStorage !== 'undefined') {
    try {
      if (persistSession && normalizedUrl) {
        sessionStorage.setItem(
          SESSION_KEY,
          JSON.stringify({ url: normalizedUrl, password: cleanPassword })
        );
      } else {
        sessionStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  return { ...memoryConfig };
}

export function clearHomeServerConfig() {
  memoryConfig = { url: '', password: '', rememberInSession: false };
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore
    }
  }
  return { ...memoryConfig };
}

export function isHomeServerConfigured(config) {
  const cfg = config || getHomeServerConfig();
  const url = normalizeHomeServerUrl(cfg?.url || '');
  const password = String(cfg?.password || '').trim();
  return Boolean(url && password);
}

function createTimeoutController(timeoutMs) {
  if (typeof AbortController === 'undefined') {
    return { controller: null, cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    controller,
    cleanup: () => clearTimeout(timer),
  };
}

export async function checkHomeServerHealth({
  url,
  timeoutMs = HOME_HEALTH_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const baseUrl = normalizeHomeServerUrl(url ?? getHomeServerConfig().url);
  if (!baseUrl) {
    return { ok: false, ready: false, error: 'Vui lòng nhập URL máy ở nhà hợp lệ (http:// hoặc https://).' };
  }
  const { controller, cleanup } = createTimeoutController(timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/api/home-health`, {
      method: 'GET',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      return { ok: false, ready: false, status: res.status, error: data?.error || `Máy ở nhà trả về HTTP ${res.status}.` };
    }
    return {
      ok: Boolean(data?.ok ?? true),
      ready: Boolean(data?.ready),
      backend: data?.backend || '',
      model: data?.model || '',
    };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return {
      ok: false,
      ready: false,
      error: isTimeout
        ? 'Máy ở nhà không phản hồi kịp (quá thời gian chờ).'
        : 'Không thể kết nối máy ở nhà (có thể máy đang tắt hoặc sai URL/CORS).',
    };
  } finally {
    cleanup();
  }
}

export async function recognizeWithHomeServer({
  imageBase64,
  mimeType = 'image/jpeg',
  userHint = '',
  browserCandidates = [],
  config,
  timeoutMs = HOME_SERVER_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const cfg = config || getHomeServerConfig();
  const baseUrl = normalizeHomeServerUrl(cfg?.url || '');
  const password = String(cfg?.password || '');
  if (!baseUrl || !password) {
    return { ok: false, status: 0, fallbackReason: 'Chưa cấu hình đầy đủ URL và mật khẩu máy ở nhà.' };
  }

  const { controller, cleanup } = createTimeoutController(timeoutMs);
  try {
    const res = await fetchImpl(`${baseUrl}/api/home-recognize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FoodLens-Password': password,
      },
      body: JSON.stringify({
        imageBase64: String(imageBase64 || ''),
        mimeType,
        userHint: String(userHint || '').trim().slice(0, 200),
        browserCandidates: Array.isArray(browserCandidates) ? browserCandidates.slice(0, 5) : [],
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        fallbackReason: 'Mật khẩu máy ở nhà chưa đúng — giữ nguyên kết quả AI trình duyệt.',
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        fallbackReason: 'Máy ở nhà đang giới hạn tần suất (429) — giữ nguyên kết quả AI trình duyệt.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        fallbackReason: `Máy ở nhà gặp lỗi (HTTP ${res.status}) — giữ nguyên kết quả AI trình duyệt.`,
      };
    }
    if (!data || (typeof data.isFood !== 'boolean' && !data.dishName && !data.matchedSlug)) {
      return {
        ok: false,
        status: res.status,
        fallbackReason: 'Phản hồi từ máy ở nhà không hợp lệ — giữ nguyên kết quả AI trình duyệt.',
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      fallbackReason: isTimeout
        ? 'Máy ở nhà phản hồi quá 12 giây — giữ nguyên kết quả AI trình duyệt.'
        : 'Máy ở nhà đang tắt hoặc không thể kết nối — giữ nguyên kết quả AI trình duyệt.',
    };
  } finally {
    cleanup();
  }
}

/**
 * Orchestrates optional Home Server fallback after an in-browser recognition result.
 * NEVER throws when Home Server fails — always falls back gracefully to `browserResult`.
 */
export async function analyzeWithHybridFallback({
  browserResponse,
  imageBase64,
  mimeType = 'image/jpeg',
  userHint = '',
  catalog = [],
  config,
  forceHome = false,
  timeoutMs = HOME_SERVER_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  const cfg = config || getHomeServerConfig();
  if (!isHomeServerConfigured(cfg)) {
    return browserResponse;
  }

  const browserResult = browserResponse?.result;
  if (!forceHome && !shouldEscalateToHomeServer(browserResult)) {
    return browserResponse;
  }

  const homeRes = await recognizeWithHomeServer({
    imageBase64,
    mimeType,
    userHint,
    browserCandidates: browserResult?.topCandidates || [],
    config: cfg,
    timeoutMs,
    fetchImpl,
  });

  if (!homeRes.ok) {
    return {
      ...browserResponse,
      usedHomeFallback: false,
      fallbackReason: homeRes.fallbackReason,
    };
  }

  const hydrated = hydrateDishResult(
    {
      ...homeRes.data,
      provider: 'home-server',
    },
    catalog
  );

  return {
    ok: true,
    mode: 'home',
    provider: 'home-server',
    model: homeRes.data.model || 'home-server',
    latencyMs: Number(homeRes.data.latencyMs) || 0,
    usedHomeFallback: true,
    fallbackReason: '',
    result: hydrated,
    grounding: null,
  };
}

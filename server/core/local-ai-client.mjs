import {
  getLocalAiHealthTimeoutMs,
  getLocalAiTimeoutMs,
  getLocalAiUrl,
} from './config.mjs';
import { redactSecrets } from './security.mjs';

function normalizeBaseUrl(rawUrl, env) {
  const base = rawUrl ? String(rawUrl).trim().replace(/\/+$/, '') : getLocalAiUrl(env);
  return base || getLocalAiUrl(env);
}

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function checkLocalAiHealth({
  baseUrl,
  timeoutMs,
  fetchImpl = globalThis.fetch,
  env = process.env,
} = {}) {
  const url = normalizeBaseUrl(baseUrl, env);
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : getLocalAiHealthTimeoutMs(env);

  try {
    const response = await fetchWithTimeout(
      `${url}/health`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      effectiveTimeout,
      fetchImpl
    );
    if (!response.ok) {
      return {
        ok: false,
        ready: false,
        url,
        backend: null,
        model: null,
        device: null,
        indexSize: 0,
        catalogCount: 0,
        error: `HTTP ${response.status}`,
      };
    }
    const json = await response.json();
    const ready = Boolean(json && json.ok !== false && json.ready === true);
    return {
      ok: Boolean(json?.ok),
      ready,
      url,
      provider: String(json?.provider || 'local'),
      backend: json?.backend ? String(json.backend) : null,
      model: json?.model ? String(json.model) : null,
      device: json?.device ? String(json.device) : null,
      indexSize: Number.isFinite(Number(json?.indexSize)) ? Number(json.indexSize) : 0,
      catalogCount: Number.isFinite(Number(json?.catalogCount)) ? Number(json.catalogCount) : 0,
    };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return {
      ok: false,
      ready: false,
      url,
      backend: null,
      model: null,
      device: null,
      indexSize: 0,
      catalogCount: 0,
      error: isTimeout
        ? 'Hết thời gian kiểm tra sức khỏe Local AI.'
        : redactSecrets(err?.message || 'Local AI unreachable'),
    };
  }
}

export async function recognizeWithLocalAi({
  imageBase64,
  mimeType = 'image/jpeg',
  userHint = '',
  baseUrl,
  timeoutMs,
  fetchImpl = globalThis.fetch,
  signal,
  env = process.env,
} = {}) {
  const url = normalizeBaseUrl(baseUrl, env);
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : getLocalAiTimeoutMs(env);
  const startedAt = Date.now();

  let response;
  try {
    response = await fetchWithTimeout(
      `${url}/recognize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          imageBase64: String(imageBase64 || ''),
          mimeType: String(mimeType || 'image/jpeg'),
          userHint: String(userHint || ''),
        }),
      },
      effectiveTimeout,
      fetchImpl,
      signal
    );
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        ok: false,
        status: 504,
        code: 'LOCAL_AI_TIMEOUT',
        error: 'Quá thời gian chờ phản hồi từ Local AI. Vui lòng thử lại.',
      };
    }
    return {
      ok: false,
      status: 503,
      code: 'LOCAL_AI_UNAVAILABLE',
      error: 'Không kết nối được máy chủ Local AI (có thể chưa bật hoặc đang khởi động). Hãy chạy "npm run dev" hoặc tra cứu Danh mục 131 món.',
    };
  }

  let text = '';
  try {
    text = typeof response.text === 'function' ? await response.text() : '';
  } catch {
    text = '';
  }

  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  } else if (typeof response.json === 'function') {
    try {
      json = await response.json();
    } catch {
      json = null;
    }
  }

  if (!response.ok) {
    const detail = redactSecrets(json?.error || json?.message || '');
    if (response.status === 503) {
      return {
        ok: false,
        status: 503,
        code: 'LOCAL_AI_WARMING_UP',
        error: detail || 'Local AI đang nạp mô hình vào GPU. Vui lòng đợi ít giây rồi thử lại.',
      };
    }
    if (response.status === 400 || response.status === 413) {
      return {
        ok: false,
        status: response.status,
        code: 'LOCAL_AI_BAD_REQUEST',
        error: detail || 'Dữ liệu ảnh gửi tới Local AI không hợp lệ.',
      };
    }
    return {
      ok: false,
      status: 502,
      code: 'LOCAL_AI_ERROR',
      error: detail
        ? `Lỗi máy chủ Local AI (HTTP ${response.status}): ${detail}`
        : `Lỗi máy chủ Local AI (HTTP ${response.status}).`,
    };
  }

  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return {
      ok: false,
      status: 502,
      code: 'LOCAL_AI_INVALID_JSON',
      error: 'Phản hồi từ Local AI không đúng định dạng JSON.',
    };
  }

  const latencyMs = Number.isFinite(Number(json.latencyMs)) && Number(json.latencyMs) >= 0
    ? Math.round(Number(json.latencyMs))
    : Date.now() - startedAt;

  return {
    ok: true,
    provider: 'local',
    backend: json.backend ? String(json.backend) : 'local',
    model: json.model ? String(json.model) : 'local-ai',
    latencyMs,
    raw: {
      ...json,
      provider: 'local',
      model: json.model ? String(json.model) : 'local-ai',
      latencyMs,
    },
  };
}

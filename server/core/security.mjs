import { MAX_IMAGE_BYTES, resolveAllowedOrigins } from './config.mjs';

const STRICT_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SLUG_PATTERN = /^[a-z0-9-]{1,64}$/;
const DANGEROUS_KEYS = ['__proto__', 'constructor', 'prototype'];

export function hasDangerousKeys(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of DANGEROUS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return true;
  }
  return false;
}

export function isValidBase64(str) {
  return typeof str === 'string' && str.length > 0 && str.length % 4 === 0 && STRICT_BASE64_PATTERN.test(str);
}

export function redactSecrets(message, apiKey = '') {
  let text = String(message || '');
  if (apiKey) {
    text = text.split(apiKey).join('[REDACTED]');
  }
  return text
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]')
    .replace(/AQ\.[0-9A-Za-z._-]{16,}/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(x-goog-api-key\s*[:=]\s*["']?)[^"'\s,;]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:api_?key|key)=)[^&\s#]+/gi, '$1[REDACTED]');
}

export function sanitizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isPrivateLanHostname(hostname) {
  const match = IPV4_PATTERN.exec(String(hostname || '').trim());
  if (!match) return false;
  const octets = match.slice(1).map((n) => Number(n));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = octets;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  return false;
}

function getEffectivePort(protocol, explicitPort) {
  if (explicitPort) return String(explicitPort);
  return protocol === 'https:' ? '443' : '80';
}

function extractHostPort(hostHeader, fallbackProtocol = 'http:') {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return '';
  try {
    const parsed = new URL(`${fallbackProtocol}//${raw}`);
    return getEffectivePort(parsed.protocol, parsed.port);
  } catch {
    return '';
  }
}

export function isAllowedOrigin(originHeader, headers = {}, allowedOrigins = resolveAllowedOrigins()) {
  const rawOrigin = String(originHeader || '').trim();
  if (!rawOrigin) return true;

  let parsed;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = parsed.origin.toLowerCase();
  if (allowedOrigins.has(normalizedOrigin)) {
    return true;
  }

  // Allow localhost / loopback for local PWA & tests
  if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]') {
    return true;
  }

  // Exact Host match (e.g. Netlify deploys or same-origin LAN requests)
  const hostHeader = String(headers.host || headers.Host || '').trim().toLowerCase();
  if (hostHeader && parsed.host.toLowerCase() === hostHeader) {
    return true;
  }

  // Allow RFC1918 private LAN IPv4 origins on matching port for phone Wi-Fi testing
  if (isPrivateLanHostname(parsed.hostname)) {
    const originPort = getEffectivePort(parsed.protocol, parsed.port);
    if (!hostHeader) {
      return true;
    }
    const hostPort = extractHostPort(hostHeader, parsed.protocol);
    if (hostPort && originPort === hostPort) {
      return true;
    }
  }

  return false;
}

export function validateOrigin(headers = {}, allowedOrigins = resolveAllowedOrigins()) {
  const originHeader = String(headers.origin || headers.Origin || '').trim();
  if (!originHeader) {
    return { ok: true };
  }
  let parsed;
  try {
    parsed = new URL(originHeader);
  } catch {
    return {
      ok: false,
      status: 403,
      code: 'ORIGIN_NOT_ALLOWED',
      error: 'Origin không hợp lệ.',
    };
  }

  if (isAllowedOrigin(parsed.origin, headers, allowedOrigins)) {
    return { ok: true };
  }

  return {
    ok: false,
    status: 403,
    code: 'ORIGIN_NOT_ALLOWED',
    error: 'Yêu cầu bị từ chối do Origin không thuộc danh sách cho phép.',
  };
}

export function createRateLimiter({ max = 20, windowMs = 60_000, maxEntries = 2000 } = {}) {
  // shortcut: in-memory sliding window per process; upgrade to Redis/Upstash for multi-instance production
  const buckets = new Map();
  const cap = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : 2000;

  function prune(cutoff) {
    if (buckets.size <= cap) return;
    for (const [k, v] of buckets.entries()) {
      if (!v.length || v[v.length - 1] <= cutoff) {
        buckets.delete(k);
      }
    }
    // Deterministic LRU eviction if active unique IPs still exceed cap
    while (buckets.size > cap) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    check(ip = 'unknown', now = Date.now()) {
      const key = String(ip || 'unknown');
      const cutoff = now - windowMs;
      const list = (buckets.get(key) || []).filter((ts) => ts > cutoff);

      // Refresh insertion order for LRU tracking
      buckets.delete(key);

      if (list.length >= max) {
        const retryAfterMs = Math.max(1000, list[0] + windowMs - now);
        buckets.set(key, list);
        prune(cutoff);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      list.push(now);
      buckets.set(key, list);
      prune(cutoff);

      return {
        allowed: true,
        remaining: Math.max(0, max - list.length),
        retryAfterSec: 0,
      };
    },
    size() {
      return buckets.size;
    },
    reset() {
      buckets.clear();
    },
  };
}

export function detectImageMagicBytes(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  // GIF: GIF87a or GIF89a
  const gifSig = buffer.toString('ascii', 0, 6);
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return 'image/gif';
  }

  return null;
}

export function validateAnalyzeInput(bodyObj) {
  if (!bodyObj || typeof bodyObj !== 'object' || Array.isArray(bodyObj) || hasDangerousKeys(bodyObj)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_JSON',
      error: 'Dữ liệu JSON đầu vào không hợp lệ.',
    };
  }

  // Strictly block any client-supplied model override
  if (
    bodyObj.model !== undefined &&
    bodyObj.model !== null &&
    String(bodyObj.model).trim() !== ''
  ) {
    return {
      ok: false,
      status: 400,
      code: 'MODEL_OVERRIDE_NOT_ALLOWED',
      error: 'Không cho phép chỉ định tên model AI từ phía client.',
    };
  }

  const useGrounding = bodyObj.useGrounding === true;
  const userHint =
    typeof bodyObj.userHint === 'string'
      ? bodyObj.userHint.trim().slice(0, 160)
      : '';
  const sampleSlug =
    typeof bodyObj.sampleSlug === 'string' && SLUG_PATTERN.test(bodyObj.sampleSlug.trim())
      ? bodyObj.sampleSlug.trim()
      : null;
  const mock = bodyObj.mock === true;

  let rawBase64 = typeof bodyObj.base64 === 'string' ? bodyObj.base64.trim() : '';
  const dataPrefix = rawBase64.match(/^data:([^;,]+);base64,(.+)$/s);
  if (dataPrefix) {
    rawBase64 = dataPrefix[2].trim();
  }
  rawBase64 = rawBase64.replace(/\s+/g, '');

  if (!rawBase64) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_IMAGE',
      error: 'Thiếu dữ liệu ảnh base64.',
    };
  }

  // Fast pre-check before allocating full Buffer (4MB * 4/3 ≈ 5.59M chars)
  const maxBase64Chars = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8;
  if (rawBase64.length > maxBase64Chars) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      error: 'Ảnh vượt quá giới hạn 4 MB. Vui lòng nén hoặc chọn ảnh nhỏ hơn.',
    };
  }

  if (!isValidBase64(rawBase64)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BASE64',
      error: 'Chuỗi base64 ảnh không hợp lệ.',
    };
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.length > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      error: 'Ảnh vượt quá giới hạn 4 MB. Vui lòng nén hoặc chọn ảnh nhỏ hơn.',
    };
  }

  const detectedMime = detectImageMagicBytes(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_IMAGE_MAGIC_BYTES',
      error: 'Tệp tải lên không phải ảnh hợp lệ (chỉ chấp nhận JPEG, PNG, WebP, GIF).',
    };
  }

  return {
    ok: true,
    data: {
      base64: rawBase64,
      buffer,
      mimeType: detectedMime,
      useGrounding,
      userHint,
      sampleSlug,
      mock,
    },
  };
}

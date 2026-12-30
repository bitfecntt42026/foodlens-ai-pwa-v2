import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_IMAGE_BYTES,
  PROJECT_ROOT,
  getRateLimitConfig,
  resolveAllowedOrigins,
} from './config.mjs';
import {
  createRateLimiter,
  detectImageMagicBytes,
  hasDangerousKeys,
  isValidBase64,
  validateOrigin,
} from './security.mjs';
import { jsonResponse } from './analyzer.mjs';

export const ALLOWED_ANGLE_TAGS = new Set([
  'top-down',
  'angle-45',
  'close-up',
  'takeout-box',
  'low-light',
  'other',
]);

export const DEFAULT_FEEDBACK_DIR = path.join(PROJECT_ROOT, 'data', 'feedback-queue');
const SLUG_RE = /^[a-z0-9-]{0,64}$/;
const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const defaultFeedbackLimiter = createRateLimiter(getRateLimitConfig());

export function handleFeedbackRequest({
  body,
  headers = {},
  clientIp = 'unknown',
  rateLimiter = defaultFeedbackLimiter,
  env = process.env,
  storageDir = DEFAULT_FEEDBACK_DIR,
} = {}) {
  const originCheck = validateOrigin(headers, resolveAllowedOrigins(env));
  if (!originCheck.ok) {
    return jsonResponse(originCheck.status, {
      error: originCheck.error,
      code: originCheck.code,
    });
  }

  const rl = rateLimiter.check(clientIp);
  if (!rl.allowed) {
    return jsonResponse(
      429,
      {
        error: 'Bạn gửi góp ý quá nhanh. Vui lòng đợi ít giây rồi thử lại.',
        code: 'RATE_LIMIT_EXCEEDED',
      },
      { 'Retry-After': String(rl.retryAfterSec) }
    );
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) || hasDangerousKeys(body)) {
    return jsonResponse(400, {
      error: 'Dữ liệu JSON không hợp lệ.',
      code: 'INVALID_JSON',
    });
  }

  // Strict explicit opt-in consent required before accepting any feedback sample
  if (body.consentOptIn !== true) {
    return jsonResponse(400, {
      error: 'Cần xác nhận đồng ý gửi dữ liệu cải thiện AI (opt-in) trước khi gửi góp ý.',
      code: 'CONSENT_REQUIRED',
    });
  }

  const correctedName = typeof body.correctedName === 'string' ? body.correctedName.trim().slice(0, 120) : '';
  const correctedSlug = typeof body.correctedSlug === 'string' ? body.correctedSlug.trim().toLowerCase() : '';
  if (!SLUG_RE.test(correctedSlug)) {
    return jsonResponse(400, { error: 'Slug món không hợp lệ.', code: 'INVALID_SLUG' });
  }
  if (!correctedName && !correctedSlug) {
    return jsonResponse(400, {
      error: 'Vui lòng nhập tên món đúng hoặc chọn slug món.',
      code: 'MISSING_LABEL',
    });
  }

  const predictedSlug = typeof body.predictedSlug === 'string' && SLUG_RE.test(body.predictedSlug.trim().toLowerCase())
    ? body.predictedSlug.trim().toLowerCase()
    : '';
  const userHint = typeof body.userHint === 'string' ? body.userHint.trim().slice(0, 160) : '';
  const rawAngle = typeof body.angleTag === 'string' ? body.angleTag.trim().toLowerCase() : 'other';
  const angleTag = ALLOWED_ANGLE_TAGS.has(rawAngle) ? rawAngle : 'other';

  let imageBuffer = null;
  let detectedMime = null;
  let imageSha256 = '';

  if (typeof body.imageBase64 === 'string' && body.imageBase64.trim()) {
    let rawB64 = body.imageBase64.trim();
    const prefix = rawB64.match(/^data:([^;,]+);base64,(.+)$/s);
    if (prefix) rawB64 = prefix[2].trim();
    rawB64 = rawB64.replace(/\s+/g, '');

    if (rawB64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8) {
      return jsonResponse(413, { error: 'Ảnh góp ý vượt quá 4 MB.', code: 'PAYLOAD_TOO_LARGE' });
    }
    if (!isValidBase64(rawB64)) {
      return jsonResponse(400, {
        error: 'Chuỗi base64 ảnh góp ý không hợp lệ.',
        code: 'INVALID_BASE64',
      });
    }
    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length > MAX_IMAGE_BYTES) {
      return jsonResponse(413, { error: 'Ảnh góp ý vượt quá 4 MB.', code: 'PAYLOAD_TOO_LARGE' });
    }
    detectedMime = detectImageMagicBytes(buf);
    if (!detectedMime) {
      return jsonResponse(400, {
        error: 'Ảnh góp ý không đúng định dạng JPEG/PNG/WebP/GIF.',
        code: 'INVALID_IMAGE_MAGIC_BYTES',
      });
    }
    imageBuffer = buf;
    imageSha256 = crypto.createHash('sha256').update(buf).digest('hex');
  }

  const id = crypto.randomUUID();
  const record = {
    id,
    createdAt: new Date().toISOString(),
    consentOptIn: true,
    predictedSlug,
    correctedSlug,
    correctedName: correctedName || correctedSlug,
    angleTag,
    userHint,
    imageSha256,
    mimeType: detectedMime || '',
    reviewed: false,
  };

  // On serverless Netlify filesystem, acknowledge cleanly without attempting persistent local disk writes
  if (env.NETLIFY === 'true') {
    return jsonResponse(200, {
      ok: true,
      id,
      stored: 'accepted_ephemeral',
      message: 'Đã ghi nhận góp ý (chế độ serverless không lưu ảnh dài hạn khi chưa kết nối Supabase).',
    });
  }

  try {
    const resolvedStorageDir = path.resolve(storageDir);
    fs.mkdirSync(resolvedStorageDir, { recursive: true });
    if (imageBuffer && detectedMime) {
      const imagesDir = path.join(resolvedStorageDir, 'images');
      fs.mkdirSync(imagesDir, { recursive: true });
      const ext = MIME_EXT[detectedMime] || 'jpg';
      const imageFile = `${id}.${ext}`;
      const imagePath = path.resolve(imagesDir, imageFile);
      if (!imagePath.startsWith(imagesDir + path.sep)) {
        return jsonResponse(400, { error: 'Đường dẫn tệp không hợp lệ.', code: 'INVALID_PATH' });
      }
      fs.writeFileSync(imagePath, imageBuffer);
      record.imageFile = `images/${imageFile}`;
    }

    fs.appendFileSync(path.join(resolvedStorageDir, 'feedback.jsonl'), JSON.stringify(record) + '\n', 'utf8');
  } catch {
    return jsonResponse(500, {
      error: 'Không thể lưu góp ý lúc này. Vui lòng thử lại sau.',
      code: 'STORAGE_WRITE_FAILED',
    });
  }

  return jsonResponse(200, {
    ok: true,
    id,
    stored: 'local_queue',
    hasImage: Boolean(imageBuffer),
    message: 'Cảm ơn bạn! Đã lưu mẫu góp ý (chờ duyệt) để cải thiện độ chính xác nhận diện.',
  });
}

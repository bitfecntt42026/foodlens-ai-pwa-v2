import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRateLimiter,
  detectImageMagicBytes,
  redactSecrets,
  sanitizeHttpUrl,
  validateAnalyzeInput,
  validateOrigin,
} from '../server/core/security.mjs';
import { ALLOWED_MODELS, DEFAULT_MODEL, MAX_IMAGE_BYTES, resolveServerModel } from '../server/core/config.mjs';

// Minimal valid 16-byte buffers with real magic headers
const VALID_JPEG_BUF = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 0x11)]);
const VALID_PNG_BUF = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(24, 0x22),
]);
const VALID_WEBP_BUF = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.alloc(16, 0x33),
]);

describe('Security & Config Allowlist', () => {
  it('blocks deprecated gemini-2.5-flash and defaults to gemini-3.5-flash-lite', () => {
    assert.equal(DEFAULT_MODEL, 'gemini-3.5-flash-lite');
    assert.equal(ALLOWED_MODELS.has('gemini-2.5-flash'), false);
    assert.equal(resolveServerModel({ GEMINI_MODEL: 'gemini-2.5-flash' }), 'gemini-3.5-flash-lite');
    assert.equal(resolveServerModel({ GEMINI_MODEL: 'evil-model' }), 'gemini-3.5-flash-lite');
    assert.equal(resolveServerModel({ GEMINI_MODEL: 'gemini-3.5-flash-lite' }), 'gemini-3.5-flash-lite');
  });

  it('rejects any client-supplied model override with 400', () => {
    const res = validateAnalyzeInput({
      base64: VALID_JPEG_BUF.toString('base64'),
      model: 'gemini-2.5-flash',
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.equal(res.code, 'MODEL_OVERRIDE_NOT_ALLOWED');
  });

  it('rejects payload larger than 4 MB with 413', () => {
    const bigBuf = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(MAX_IMAGE_BYTES + 1024, 0x41),
    ]);
    const res = validateAnalyzeInput({ base64: bigBuf.toString('base64') });
    assert.equal(res.ok, false);
    assert.equal(res.status, 413);
    assert.equal(res.code, 'PAYLOAD_TOO_LARGE');
  });

  it('validates image magic bytes and rejects fake text/SVG payloads with 400', () => {
    assert.equal(detectImageMagicBytes(VALID_JPEG_BUF), 'image/jpeg');
    assert.equal(detectImageMagicBytes(VALID_PNG_BUF), 'image/png');
    assert.equal(detectImageMagicBytes(VALID_WEBP_BUF), 'image/webp');

    const fakeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal(detectImageMagicBytes(fakeSvg), null);

    const res = validateAnalyzeInput({ base64: fakeSvg.toString('base64'), mimeType: 'image/jpeg' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
    assert.equal(res.code, 'INVALID_IMAGE_MAGIC_BYTES');
  });

  it('defaults useGrounding to false and accepts valid JPEG data URL', () => {
    const res = validateAnalyzeInput({
      base64: `data:image/jpeg;base64,${VALID_JPEG_BUF.toString('base64')}`,
    });
    assert.equal(res.ok, true);
    assert.equal(res.data.mimeType, 'image/jpeg');
    assert.equal(res.data.useGrounding, false);
  });

  it('enforces Origin check (allows localhost/same-host/no-origin, blocks foreign origin)', () => {
    assert.equal(validateOrigin({}).ok, true);
    assert.equal(validateOrigin({ origin: 'http://localhost:8888' }).ok, true);
    const bad = validateOrigin({ origin: 'https://evil.example.com', host: 'localhost:8888' });
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 403);
  });

  it('enforces sliding-window rate limit returning retryAfterSec', () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 10_000 });
    assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
    assert.equal(limiter.check('1.2.3.4', 2000).allowed, true);
    const blocked = limiter.check('1.2.3.4', 3000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
    assert.equal(limiter.check('1.2.3.4', 12_000).allowed, true);
  });

  it('redacts Gemini API keys (AIza, AQ., Bearer, x-goog-api-key, ?key=) and blocks non-http URLs', () => {
    const redacted = redactSecrets('Failed with AIzaSyDemoSecretKey1234567890', 'AIzaSyDemoSecretKey1234567890');
    assert.equal(redacted.includes('AIza'), false);
    const redactedAq = redactSecrets('Failed with AQ.Ab8DemoSecretKey1234567890abcdef');
    assert.equal(redactedAq.includes('AQ.Ab8'), false);
    const redactedBearer = redactSecrets('Authorization: Bearer secret-token-12345');
    assert.equal(redactedBearer.includes('secret-token-12345'), false);
    const redactedHeader = redactSecrets('x-goog-api-key: my-hidden-key-999');
    assert.equal(redactedHeader.includes('my-hidden-key-999'), false);
    const redactedQuery = redactSecrets('https://example.com/v1?key=abc123SECRET&foo=bar');
    assert.equal(redactedQuery.includes('abc123SECRET'), false);
    assert.equal(redactedQuery.includes('foo=bar'), true);
    assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeHttpUrl('https://vi.wikipedia.org/wiki/Ph%E1%BB%9F'), 'https://vi.wikipedia.org/wiki/Ph%E1%BB%9F');
  });

  it('bounds rate-limiter map size under active IP floods (LRU/TTL eviction)', () => {
    const limiter = createRateLimiter({ max: 2, windowMs: 60_000, maxEntries: 50 });
    for (let i = 0; i < 200; i++) {
      limiter.check(`10.0.0.${i}`, 1000 + i);
    }
    assert.ok(limiter.size() <= 50, `expected bounded size <= 50, got ${limiter.size()}`);
  });

  it('rejects unpadded/corrupt base64 and prototype-pollution keys in validateAnalyzeInput', () => {
    const unpadded = VALID_JPEG_BUF.toString('base64').replace(/=+$/, '');
    const padded = VALID_JPEG_BUF.toString('base64');
    if (unpadded !== padded) {
      const resUnpadded = validateAnalyzeInput({ base64: unpadded });
      assert.equal(resUnpadded.ok, false);
      assert.equal(resUnpadded.status, 400);
      assert.equal(resUnpadded.code, 'INVALID_BASE64');
    }

    const badPad = validateAnalyzeInput({ base64: 'AA=A' });
    assert.equal(badPad.ok, false);
    assert.equal(badPad.status, 400);
    assert.equal(badPad.code, 'INVALID_BASE64');

    const protoObj = JSON.parse(`{"base64":"${padded}","__proto__":{"polluted":true}}`);
    const protoRes = validateAnalyzeInput(protoObj);
    assert.equal(protoRes.ok, false);
    assert.equal(protoRes.status, 400);
    assert.equal(protoRes.code, 'INVALID_JSON');
  });
});

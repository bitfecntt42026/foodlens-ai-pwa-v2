import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createHomeServer, hashPasswordScrypt } from '../server/home-server.mjs';

// Minimal valid 12+ byte JPEG magic-byte buffer
const VALID_JPEG_BUF = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);
const VALID_JPEG_B64 = VALID_JPEG_BUF.toString('base64');

const TEST_PW = 'correct-horse-battery-staple';
const TEST_SCRYPT_HASH = hashPasswordScrypt(TEST_PW);
const TEST_SHA256_HASH = crypto.createHash('sha256').update(TEST_PW, 'utf8').digest('hex');

const servers = [];

async function startServer(opts = {}) {
  const srv = createHomeServer(opts);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  servers.push(srv);
  const addr = srv.address();
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  while (servers.length) {
    const s = servers.pop();
    await new Promise((resolve) => s.close(resolve));
  }
});

describe('home-server.mjs security & contract', () => {
  it('GET /api/home-health returns minimal payload with zero secrets', async () => {
    const fetchImpl = async (url) => {
      if (url.endsWith('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }), { status: 200 });
      }
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: true, ready: true, model: 'google/siglip2-so400m-patch14-384' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const base = await startServer({ env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH }, fetchImpl });
    const res = await fetch(`${base}/api/home-health`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.deepEqual(Object.keys(json).sort(), ['backend', 'model', 'ok', 'ready']);
    assert.equal(json.ok, true);
    assert.equal(json.ready, true);
    assert.equal(json.backend, 'hybrid');
  });

  it('fails closed (503) when no password env is configured', async () => {
    const base = await startServer({ env: {} });
    const res = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FoodLens-Password': TEST_PW },
      body: JSON.stringify({ imageBase64: VALID_JPEG_B64, mimeType: 'image/jpeg' }),
    });
    assert.equal(res.status, 503);
    const json = await res.json();
    assert.equal(json.code, 'AUTH_NOT_CONFIGURED');
  });

  it('returns 401 on missing or wrong X-FoodLens-Password (scrypt & sha256)', async () => {
    const base = await startServer({ env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH } });
    const resMissing = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: VALID_JPEG_B64 }),
    });
    assert.equal(resMissing.status, 401);

    const resWrong = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FoodLens-Password': 'wrong-password' },
      body: JSON.stringify({ imageBase64: VALID_JPEG_B64 }),
    });
    assert.equal(resWrong.status, 401);

    const baseSha = await startServer({
      env: { HOME_AI_PASSWORD_HASH: TEST_SHA256_HASH },
      fetchImpl: async (url) => {
        if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }), { status: 200 });
        if (url.endsWith('/api/chat')) {
          return new Response(JSON.stringify({
            message: {
              content: JSON.stringify({
                isFood: true,
                matchedSlug: 'pho-bo',
                dishName: 'Phở Bò',
                englishName: 'Beef Pho',
                confidenceScore: 0.9,
                topSlugs: ['pho-bo', 'pho-ga'],
              }),
            },
          }), { status: 200 });
        }
        return new Response('', { status: 503 });
      },
    });
    const resShaOk = await fetch(`${baseSha}/api/home-recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FoodLens-Password': TEST_PW },
      body: JSON.stringify({ imageBase64: VALID_JPEG_B64 }),
    });
    assert.equal(resShaOk.status, 200);
  });

  it('blocks foreign Origin with 403 and allows Netlify origin', async () => {
    const fetchImpl = async (url) => {
      if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }), { status: 200 });
      return new Response('', { status: 503 });
    };
    const base = await startServer({ env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH }, fetchImpl });

    const resForeign = await fetch(`${base}/api/home-health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(resForeign.status, 403);

    const resNetlify = await fetch(`${base}/api/home-health`, {
      headers: { Origin: 'https://foodlens-ai-pwa-bitfe.netlify.app' },
    });
    assert.equal(resNetlify.status, 200);
    assert.equal(
      resNetlify.headers.get('access-control-allow-origin'),
      'https://foodlens-ai-pwa-bitfe.netlify.app'
    );
  });

  it('enforces sliding-window rate limit (429 + Retry-After)', async () => {
    const fetchImpl = async (url) => {
      if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }), { status: 200 });
      if (url.endsWith('/api/chat')) {
        return new Response(JSON.stringify({
          message: { content: JSON.stringify({ isFood: true, matchedSlug: 'banh-mi', confidenceScore: 0.88 }) },
        }), { status: 200 });
      }
      return new Response('', { status: 503 });
    };
    const base = await startServer({
      env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH },
      fetchImpl,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });

    const post = () =>
      fetch(`${base}/api/home-recognize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FoodLens-Password': TEST_PW },
        body: JSON.stringify({ imageBase64: VALID_JPEG_B64 }),
      });

    assert.equal((await post()).status, 200);
    assert.equal((await post()).status, 200);
    const res429 = await post();
    assert.equal(res429.status, 429);
    assert.ok(Number(res429.headers.get('retry-after')) >= 1);
  });

  it('rejects images > 4 MB with 413 and bad magic bytes / corrupt base64 / __proto__ with 400', async () => {
    const base = await startServer({ env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH } });
    const headers = { 'Content-Type': 'application/json', 'X-FoodLens-Password': TEST_PW };

    // > 4 MB decoded JPEG
    const bigBuf = Buffer.alloc(4 * 1024 * 1024 + 16, 0xaa);
    bigBuf[0] = 0xff; bigBuf[1] = 0xd8; bigBuf[2] = 0xff;
    const res413 = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: bigBuf.toString('base64') }),
    });
    assert.equal(res413.status, 413);

    // Bad magic bytes (plain text pretending to be image)
    const fakeImgB64 = Buffer.from('NOT_AN_IMAGE_AT_ALL_12345').toString('base64');
    const resBadMagic = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: fakeImgB64 }),
    });
    assert.equal(resBadMagic.status, 400);

    // Corrupt base64
    const resBadB64 = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: '!!!not-base64!!!' }),
    });
    assert.equal(resBadB64.status, 400);

    // Dangerous __proto__ key
    const resProto = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers,
      body: '{"__proto__":{"admin":true},"imageBase64":"' + VALID_JPEG_B64 + '"}',
    });
    assert.equal(resProto.status, 400);
  });

  it('recognizes via mocked Ollama backend without writing images to disk', async () => {
    const tmpBefore = new Set(fs.readdirSync(os.tmpdir()));
    const fetchImpl = async (url) => {
      if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }), { status: 200 });
      if (url.endsWith('/health')) return new Response('', { status: 503 });
      if (url.endsWith('/api/chat')) {
        return new Response(JSON.stringify({
          message: {
            content: JSON.stringify({
              isFood: true,
              matchedSlug: 'bun-bo-hue',
              dishName: 'Bún Bò Huế',
              englishName: 'Hue Spicy Beef Noodle Soup',
              confidenceScore: 0.91,
              topSlugs: ['bun-bo-hue', 'pho-bo'],
              isMultiDish: false,
              items: [],
            }),
          },
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    };

    const base = await startServer({ env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH }, fetchImpl });
    const res = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FoodLens-Password': TEST_PW,
        Origin: 'https://foodlens-ai-pwa-bitfe.netlify.app',
      },
      body: JSON.stringify({ imageBase64: VALID_JPEG_B64, mimeType: 'image/jpeg', userHint: 'cay' }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.provider, 'home-server');
    assert.equal(json.isFood, true);
    assert.equal(json.matchedSlug, 'bun-bo-hue');
    assert.ok(json.model.includes('gemma3:4b'));
    assert.ok(Array.isArray(json.topCandidates) && json.topCandidates.length >= 1);

    const tmpAfter = fs.readdirSync(os.tmpdir());
    const created = tmpAfter.filter((name) => !tmpBefore.has(name));
    assert.equal(created.length, 0, `Unexpected temp files written: ${created.join(', ')}`);
  });

  it('fuses mocked Hybrid SigLIP 2 + Ollama when SigLIP confidence is low', async () => {
    let ollamaCalled = false;
    const fetchImpl = async (url) => {
      if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'gemma3:4b' }] }), { status: 200 });
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({ ok: true, ready: true, model: 'google/siglip2-so400m-patch14-384' }), { status: 200 });
      }
      if (url.endsWith('/recognize')) {
        return new Response(JSON.stringify({
          isFood: true,
          matchedSlug: 'pho-bo',
          dishName: 'Phở Bò',
          confidenceScore: 0.38,
          topCandidates: [
            { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.38, cue: 'siglip' },
            { slug: 'bun-bo-hue', dishName: 'Bún Bò Huế', score: 0.35, cue: 'siglip' },
          ],
          isMultiDish: false,
          items: [],
        }), { status: 200 });
      }
      if (url.endsWith('/api/chat')) {
        ollamaCalled = true;
        return new Response(JSON.stringify({
          message: {
            content: JSON.stringify({
              isFood: true,
              matchedSlug: 'bun-bo-hue',
              dishName: 'Bún Bò Huế',
              confidenceScore: 0.92,
              topSlugs: ['bun-bo-hue', 'pho-bo'],
            }),
          },
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    };

    const base = await startServer({ env: { HOME_AI_PASSWORD_HASH: TEST_SCRYPT_HASH }, fetchImpl });
    const res = await fetch(`${base}/api/home-recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FoodLens-Password': TEST_PW },
      body: JSON.stringify({ imageBase64: VALID_JPEG_B64, mimeType: 'image/jpeg' }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(ollamaCalled, true);
    assert.equal(json.provider, 'home-server');
    assert.equal(json.model, 'hybrid:siglip2+gemma3:4b');
    assert.equal(json.matchedSlug, 'bun-bo-hue');
  });
});

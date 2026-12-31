import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createAppServer } from '../server/dev-server.mjs';
import { analyzeRequest } from '../server/core/analyzer.mjs';
import { recognizeDish } from '../server/core/recognizer.mjs';
import {
  DEFAULT_LOCAL_AI_URL,
  getLocalAiTimeoutMs,
  getLocalAiUrl,
  getRecognizerProvider,
} from '../server/core/config.mjs';
import { SemanticCache } from '../server/core/embeddings.mjs';
import {
  createRateLimiter,
  isAllowedOrigin,
  isPrivateLanHostname,
  validateOrigin,
} from '../server/core/security.mjs';

function makeValidJpegBase64(tagByte = 0x01) {
  const buf = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, tagByte, 0xff, 0xd9,
  ]);
  return buf.toString('base64');
}

function makeLocalRecognizeResponse(overrides = {}) {
  return {
    isFood: true,
    nonFoodReason: '',
    dishName: 'Phở Bò',
    englishName: 'Vietnamese Beef Noodle Soup',
    matchedSlug: 'pho-bo',
    confidenceScore: 0.91,
    topCandidates: [
      { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.91, cue: 'FAISS k-NN + SigLIP 2' },
      { slug: 'pho-ga', dishName: 'Phở Gà', score: 0.28, cue: 'Bánh phở dẹt' },
      { slug: 'hu-tieu-nam-vang', dishName: 'Hủ Tiếu Nam Vang', score: 0.14, cue: 'Nước dùng trong' },
    ],
    isMultiDish: false,
    items: [],
    provider: 'local',
    backend: 'siglip2-faiss',
    model: 'google/siglip2-so400m-patch14-384',
    latencyMs: 142,
    ...overrides,
  };
}

describe('Local AI config helpers', () => {
  it('defaults RECOGNIZER_PROVIDER to local and validates allowlist', () => {
    assert.equal(getRecognizerProvider({}), 'local');
    assert.equal(getRecognizerProvider({ RECOGNIZER_PROVIDER: 'LOCAL' }), 'local');
    assert.equal(getRecognizerProvider({ RECOGNIZER_PROVIDER: 'gemini' }), 'gemini');
    assert.equal(getRecognizerProvider({ RECOGNIZER_PROVIDER: 'hybrid' }), 'hybrid');
    assert.equal(getRecognizerProvider({ RECOGNIZER_PROVIDER: 'invalid-provider' }), 'local');
  });

  it('normalizes LOCAL_AI_URL and LOCAL_AI_TIMEOUT_MS safely', () => {
    assert.equal(getLocalAiUrl({}), DEFAULT_LOCAL_AI_URL);
    assert.equal(getLocalAiUrl({ LOCAL_AI_URL: 'http://127.0.0.1:9999///' }), 'http://127.0.0.1:9999');
    assert.equal(getLocalAiUrl({ LOCAL_AI_URL: 'javascript:alert(1)' }), DEFAULT_LOCAL_AI_URL);
    assert.equal(getLocalAiTimeoutMs({}), 15000);
    assert.equal(getLocalAiTimeoutMs({ LOCAL_AI_TIMEOUT_MS: '5000' }), 5000);
    assert.equal(getLocalAiTimeoutMs({ LOCAL_AI_TIMEOUT_MS: '50' }), 15000);
  });
});

describe('Local AI provider end-to-end (GEMINI_API_KEY empty)', () => {
  let mockLocalServer;
  let localAiUrl;
  let appServer;
  let appBaseUrl;
  let nextLocalStatus = 200;
  let nextLocalReply = null;
  let nextHealthReply = null;
  let receivedRecognizeBodies = [];

  before(async () => {
    mockLocalServer = http.createServer((req, res) => {
      if (req.url === '/health' && req.method === 'GET') {
        const body = nextHealthReply || {
          ok: true,
          provider: 'local',
          backend: 'siglip2-faiss',
          model: 'google/siglip2-so400m-patch14-384',
          device: 'cuda',
          indexSize: 520,
          catalogCount: 125,
          ready: true,
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
        return;
      }

      if (req.url === '/recognize' && req.method === 'POST') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try {
            receivedRecognizeBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            receivedRecognizeBodies.push(null);
          }
          res.writeHead(nextLocalStatus, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(nextLocalReply || makeLocalRecognizeResponse()));
        });
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    await new Promise((resolve) => mockLocalServer.listen(0, '127.0.0.1', resolve));
    localAiUrl = `http://127.0.0.1:${mockLocalServer.address().port}`;

    appServer = createAppServer({
      env: {
        // Intentionally omit RECOGNIZER_PROVIDER to verify default is 'local'
        GEMINI_API_KEY: '',
        LOCAL_AI_URL: localAiUrl,
      },
      rateLimiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
    });

    await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
    appBaseUrl = `http://127.0.0.1:${appServer.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => mockLocalServer.close(resolve));
  });

  it('GET /api/health reports provider=local, localAi ready state, hasGeminiKey=false, catalogCount=125', async () => {
    nextHealthReply = null;
    const res = await fetch(`${appBaseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.provider, 'local');
    assert.equal(body.hasGeminiKey, false);
    assert.equal(body.catalogCount, 125);
    assert.equal(body.localAi.ready, true);
    assert.equal(body.localAi.url, localAiUrl);
    assert.equal(body.localAi.backend, 'siglip2-faiss');
    assert.equal(body.localAi.device, 'cuda');
    assert.equal(body.localAi.indexSize, 520);
    assert.equal(body.model, 'google/siglip2-so400m-patch14-384');
  });

  it('POST /api/analyze recognizes food locally with empty GEMINI_API_KEY and enriches from catalog', async () => {
    receivedRecognizeBodies = [];
    nextLocalStatus = 200;
    nextLocalReply = makeLocalRecognizeResponse();

    const res = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64: makeValidJpegBase64(0x31),
        userHint: 'nước trong bánh phở dẹt',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.provider, 'local');
    assert.equal(body.mode, 'live');
    assert.equal(body.estimatedCostUsd, 0);
    assert.equal(body.result.matchedSlug, 'pho-bo');
    assert.ok(body.result.calories > 0);
    assert.ok(body.result.proteinG > 0);
    assert.ok(body.result.description.length > 0);
    assert.ok(body.result.servingSize.length > 0);
    assert.ok(body.result.recipe && body.result.recipe.steps.length >= 3);
    assert.ok(Array.isArray(body.result.similarDishes) && body.result.similarDishes.length === 4);
    assert.ok(Array.isArray(body.result.allergens) && body.result.allergens.length > 0);

    assert.equal(receivedRecognizeBodies.length, 1);
    assert.equal(receivedRecognizeBodies[0].mimeType, 'image/jpeg');
    assert.equal(receivedRecognizeBodies[0].userHint, 'nước trong bánh phở dẹt');
    assert.ok(receivedRecognizeBodies[0].imageBase64.length > 0);
  });

  it('handles exact SHA-256 cache hits in local mode', async () => {
    receivedRecognizeBodies = [];
    nextLocalStatus = 200;
    nextLocalReply = makeLocalRecognizeResponse();
    const img = makeValidJpegBase64(0x32);

    const first = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: img }),
    });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.cached, false);
    assert.equal(firstBody.provider, 'local');

    const second = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: img }),
    });
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.cached, true);
    assert.equal(secondBody.cacheType, 'exact');
    assert.equal(secondBody.provider, 'local');
    assert.equal(receivedRecognizeBodies.length, 1);
  });

  it('rejects non-food images locally with 0 calories and empty similarDishes', async () => {
    nextLocalStatus = 200;
    nextLocalReply = makeLocalRecognizeResponse({
      isFood: false,
      nonFoodReason: 'Ảnh chụp xe máy trên đường, không có đồ ăn.',
      dishName: 'Không phải món ăn',
      matchedSlug: '',
      confidenceScore: 0.96,
      topCandidates: [],
    });

    const res = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x33) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.provider, 'local');
    assert.equal(body.result.isFood, false);
    assert.equal(body.result.calories, 0);
    assert.match(body.result.nonFoodReason, /xe máy/i);
    assert.deepEqual(body.result.similarDishes, []);
  });

  it('flags disambiguation candidates and low confidence accurately in local mode', async () => {
    nextLocalStatus = 200;
    nextLocalReply = makeLocalRecognizeResponse({
      dishName: 'Bún Bò Huế',
      matchedSlug: 'bun-bo-hue',
      confidenceScore: 0.56,
      topCandidates: [
        { slug: 'bun-bo-hue', dishName: 'Bún Bò Huế', score: 0.56, cue: 'Sợi bún to, nước sả' },
        { slug: 'bun-rieu', dishName: 'Bún Riêu Cua', score: 0.49, cue: 'Nước đỏ cà chua' },
        { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.21, cue: 'Bánh phở dẹt' },
      ],
    });

    const res = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x34) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.needsDisambiguation, true);
    assert.equal(body.result.isUncertain, true);
    assert.equal(body.result.topCandidates.length, 3);
    assert.equal(body.result.topCandidates[0].slug, 'bun-bo-hue');
  });

  it('handles multi-dish meals locally and rejects useGrounding in pure local mode with 400', async () => {
    nextLocalStatus = 200;
    nextLocalReply = makeLocalRecognizeResponse({
      isMultiDish: true,
      dishName: 'Mâm cơm Việt',
      items: [
        { dishName: 'Cơm tấm sườn', slug: 'com-tam', servingSize: '1 đĩa', calories: 550, proteinG: 28, carbsG: 68, fatG: 18, fiberG: 3 },
        { dishName: 'Gỏi cuốn', slug: 'goi-cuon', servingSize: '2 cuốn', calories: 190, proteinG: 14, carbsG: 24, fatG: 4, fiberG: 3 },
      ],
    });

    const multiRes = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x35) }),
    });
    assert.equal(multiRes.status, 200);
    const multiBody = await multiRes.json();
    assert.equal(multiBody.result.isMultiDish, true);
    assert.equal(multiBody.result.calories, 740);

    const groundRes = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x36), useGrounding: true }),
    });
    assert.equal(groundRes.status, 400);
    const groundBody = await groundRes.json();
    assert.equal(groundBody.code, 'GROUNDING_UNAVAILABLE_LOCAL');
  });

  it('returns graceful 503 when local AI server is warming up or unreachable', async () => {
    nextLocalStatus = 503;
    nextLocalReply = { error: 'Model đang nạp vào VRAM...' };

    const warmRes = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x37) }),
    });
    assert.equal(warmRes.status, 503);
    assert.equal((await warmRes.json()).code, 'LOCAL_AI_WARMING_UP');

    const deadFetch = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:59999');
    };
    const downRes = await analyzeRequest({
      body: { base64: makeValidJpegBase64(0x38) },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      fetchImpl: deadFetch,
      rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
      semanticCache: new SemanticCache(),
      env: { RECOGNIZER_PROVIDER: 'local', GEMINI_API_KEY: '', LOCAL_AI_URL: 'http://127.0.0.1:59999' },
    });
    assert.equal(downRes.statusCode, 503);
    const downBody = JSON.parse(downRes.body);
    assert.equal(downBody.code, 'LOCAL_AI_UNAVAILABLE');
    assert.match(downBody.error, /Local AI/i);
  });

  it('does NOT call Gemini in default local mode even if GEMINI_API_KEY is present, unless opt-in fallback or RECOGNIZER_PROVIDER=gemini', async () => {
    const calledUrls = [];
    const spyingFetch = async (url) => {
      const urlStr = String(url);
      calledUrls.push(urlStr);
      if (urlStr.includes('/recognize')) {
        throw new Error('ECONNREFUSED');
      }
      if (urlStr.includes(':embedContent')) {
        return { ok: false, status: 404, async json() { return {}; } };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [{
              content: {
                parts: [{
                  text: JSON.stringify({
                    isFood: true,
                    nonFoodReason: '',
                    isMultiDish: false,
                    dishName: 'Bún Chả Hà Nội',
                    englishName: 'Hanoi Grilled Pork Vermicelli',
                    origin: 'Miền Bắc, Việt Nam',
                    confidenceScore: 0.92,
                    description: 'Bún chả nướng than hoa.',
                    servingSize: '1 suất',
                    calories: 510,
                    proteinG: 26,
                    carbsG: 62,
                    fatG: 17,
                    fiberG: 4,
                    ingredients: [{ name: 'Thịt heo nướng', amount: '150 g' }],
                    topCandidates: [{ dishName: 'Bún Chả', score: 0.92, cue: 'Thịt nướng chả' }],
                    items: [],
                  }),
                }],
              },
            }],
          });
        },
      };
    };

    // 1. Default local mode + GEMINI_API_KEY present + local down -> MUST NOT hit Gemini
    calledUrls.length = 0;
    const localOnly = await recognizeDish({
      imageBase64: makeValidJpegBase64(0x41),
      mimeType: 'image/jpeg',
      env: { GEMINI_API_KEY: 'AIzaSecretShouldNotBeCalled', LOCAL_AI_URL: 'http://127.0.0.1:59999' },
      fetchImpl: spyingFetch,
    });
    assert.equal(localOnly.ok, false);
    assert.equal(calledUrls.some((u) => u.includes('googleapis.com')), false);

    // 2. Explicit useGeminiFallback: true -> falls back to Gemini cleanly
    calledUrls.length = 0;
    const fallbackRes = await recognizeDish({
      imageBase64: makeValidJpegBase64(0x42),
      mimeType: 'image/jpeg',
      useGeminiFallback: true,
      env: { GEMINI_API_KEY: 'AIzaSecretOptInFallback', LOCAL_AI_URL: 'http://127.0.0.1:59999' },
      fetchImpl: spyingFetch,
    });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.provider, 'gemini');
    assert.equal(fallbackRes.matchedSlug, 'bun-cha');
    assert.equal(calledUrls.some((u) => u.includes('googleapis.com')), true);

    // 3. Explicit RECOGNIZER_PROVIDER=gemini -> calls Gemini directly without calling Local AI
    calledUrls.length = 0;
    const geminiRes = await recognizeDish({
      imageBase64: makeValidJpegBase64(0x43),
      mimeType: 'image/jpeg',
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaSecretGeminiOptIn' },
      fetchImpl: spyingFetch,
    });
    assert.equal(geminiRes.ok, true);
    assert.equal(geminiRes.provider, 'gemini');
    assert.equal(calledUrls.some((u) => u.includes('/recognize')), false);
    assert.equal(calledUrls.some((u) => u.includes('googleapis.com')), true);
  });

  it('enforces RFC1918 LAN origin allowlist and blocks foreign public origins with 403', async () => {
    assert.equal(isPrivateLanHostname('192.168.1.42'), true);
    assert.equal(isPrivateLanHostname('10.0.0.5'), true);
    assert.equal(isPrivateLanHostname('172.16.0.1'), true);
    assert.equal(isPrivateLanHostname('172.31.255.254'), true);
    assert.equal(isPrivateLanHostname('172.15.0.1'), false);
    assert.equal(isPrivateLanHostname('172.32.0.1'), false);
    assert.equal(isPrivateLanHostname('203.0.113.5'), false);
    assert.equal(isPrivateLanHostname('192.168.1.10.evil.com'), false);

    assert.equal(isAllowedOrigin('http://192.168.1.42:8888', { host: '192.168.1.42:8888' }), true);
    assert.equal(isAllowedOrigin('http://10.0.0.9:8888', { host: 'localhost:8888' }), true);
    assert.equal(isAllowedOrigin('http://172.20.10.2:8888', { host: '172.20.10.1:8888' }), true);
    assert.equal(isAllowedOrigin('http://192.168.1.42:9999', { host: '192.168.1.42:8888' }), false);
    assert.equal(isAllowedOrigin('http://172.15.0.1:8888', { host: 'localhost:8888' }), false);
    assert.equal(isAllowedOrigin('https://evil.example.com', { host: 'localhost:8888' }), false);

    assert.equal(validateOrigin({ origin: 'http://192.168.1.42:8888', host: '192.168.1.42:8888' }).ok, true);
    const blocked = validateOrigin({ origin: 'http://203.0.113.5:8888', host: '192.168.1.10:8888' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, 403);

    const httpBlocked = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://attacker.example.com',
      },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x44) }),
    });
    assert.equal(httpBlocked.status, 403);
  });

  it('frontend app.js displays Local AI sẵn sàng status pill without innerHTML', () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'public', 'js', 'app.js'), 'utf8');
    assert.ok(appSrc.includes('Local AI sẵn sàng'));
    assert.equal(appSrc.includes('.innerHTML'), false);
  });

  it('regression: selectDishBySlug does not reference undeclared useGrounding and multi-dish matchedSlug hydrates', async () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'public', 'js', 'app.js'), 'utf8');
    const selectMatch = appSrc.match(/async function selectDishBySlug[\s\S]*?\n\}/);
    assert.ok(selectMatch, 'selectDishBySlug function must exist in app.js');
    assert.equal(selectMatch[0].includes('useGrounding'), false, 'selectDishBySlug must not reference undeclared useGrounding');

    nextLocalStatus = 200;
    nextLocalReply = makeLocalRecognizeResponse({
      isMultiDish: true,
      dishName: 'Mâm cơm Việt',
      items: [
        { dishName: 'Phở Bò', matchedSlug: 'pho-bo', calories: 0 },
        { dishName: 'Gỏi Cuốn', matchedSlug: 'goi-cuon', calories: 0 },
      ],
    });
    const res = await fetch(`${appBaseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x55) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.isMultiDish, true);
    assert.equal(body.result.items.length, 2);
    assert.equal(body.result.items[0].slug, 'pho-bo');
    assert.equal(body.result.items[1].slug, 'goi-cuon');
    assert.ok(body.result.calories > 0);
  });
});

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server/dev-server.mjs';
import { createRateLimiter } from '../server/core/security.mjs';

function makeValidJpegBase64(tagByte = 0x01) {
  // Minimal valid JPEG magic bytes (>= 12 bytes) with unique trailing byte to avoid cache collisions
  const buf = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
    0x49, 0x46, 0x00, 0x01, 0x01, tagByte, 0xff, 0xd9,
  ]);
  return buf.toString('base64');
}

function makeGeminiResponse(resultObj, groundingMetadata = null) {
  const candidate = {
    content: {
      parts: [{ text: JSON.stringify(resultObj) }],
    },
  };
  if (groundingMetadata) {
    candidate.groundingMetadata = groundingMetadata;
  }
  return {
    candidates: [candidate],
    usageMetadata: {
      promptTokenCount: 1200,
      candidatesTokenCount: 350,
    },
  };
}

function makeBaseDishPayload(overrides = {}) {
  return {
    isFood: true,
    nonFoodReason: '',
    isMultiDish: false,
    dishName: 'Phở Bò',
    englishName: 'Vietnamese Beef Noodle Soup',
    matchedSlug: 'pho-bo',
    origin: 'Miền Bắc, Việt Nam',
    confidenceScore: 0.94,
    confidenceLabel: 'Cao',
    description: 'Phở bò truyền thống nước dùng xương bò ninh thảo mộc.',
    servingSize: '1 tô (~520 g)',
    calories: 460,
    proteinG: 31,
    carbsG: 56,
    fatG: 12,
    fiberG: 3,
    ingredients: [{ name: 'Bánh phở tươi', amount: '160 g' }],
    recipe: {
      prepMinutes: 20,
      cookMinutes: 90,
      difficulty: 'Trung bình',
      steps: ['Ninh xương bò thảo mộc.', 'Trụng bánh phở và chan nước dùng nóng.'],
      tips: 'Chần xương trước khi ninh.',
    },
    allergens: ['Đậu nành'],
    topCandidates: [
      { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.94, cue: 'Bánh phở dẹt, nước dùng trong' },
    ],
    items: [],
    ...overrides,
  };
}

describe('FoodLens AI v2 HTTP API integration', () => {
  let server;
  let baseUrl;
  let capturedGenerateRequests = [];
  let nextGeminiReply = null;

  const mockFetch = async (url, init) => {
    const urlStr = String(url);
    const parsedBody = JSON.parse(init.body);

    if (urlStr.includes(':embedContent')) {
      return {
        ok: false,
        status: 404,
        async text() { return '{}'; },
        async json() { return {}; },
      };
    }

    capturedGenerateRequests.push({
      url: urlStr,
      headers: init.headers,
      body: parsedBody,
    });

    const payload = typeof nextGeminiReply === 'function' ? nextGeminiReply(parsedBody) : nextGeminiReply;
    const raw = JSON.stringify(payload || makeGeminiResponse(makeBaseDishPayload()));
    return {
      ok: true,
      status: 200,
      async text() { return raw; },
      async json() { return JSON.parse(raw); },
    };
  };

  before(async () => {
    server = createAppServer({
      env: {
        GEMINI_API_KEY: 'AIzaFakeTestKey1234567890',
        GEMINI_MODEL: 'gemini-3.5-flash-lite',
        ALLOWED_ORIGINS: 'http://localhost:8888,http://127.0.0.1:8888',
      },
      fetchImpl: mockFetch,
      rateLimiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('GET /api/health returns ok, default model, and 100-dish catalogCount', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.model, 'gemini-3.5-flash-lite');
    assert.equal(body.catalogCount, 100);
  });

  it('GET /api/dishes, /api/dishes/pho-bo, and /api/dishes/nope work correctly', async () => {
    const listRes = await fetch(`${baseUrl}/api/dishes`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.ok, true);
    assert.equal(listBody.count, 100);

    const detailRes = await fetch(`${baseUrl}/api/dishes/pho-bo`);
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.ok, true);
    assert.equal(detailBody.dish.slug, 'pho-bo');
    assert.equal(detailBody.similarDishes.length, 4);

    const missingRes = await fetch(`${baseUrl}/api/dishes/nope`);
    assert.equal(missingRes.status, 404);
  });

  it('POST /api/similar returns 4 similar dishes for pho-bo', async () => {
    const res = await fetch(`${baseUrl}/api/similar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'pho-bo', limit: 4 }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.similarDishes.length, 4);
    assert.ok(body.similarDishes.every((d) => d.slug !== 'pho-bo'));
  });

  it('POST /api/analyze single VN dish uses structured outputs, LOW thinking, and no tools by default', async () => {
    capturedGenerateRequests = [];
    nextGeminiReply = makeGeminiResponse(makeBaseDishPayload());

    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x11) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.result.matchedSlug, 'pho-bo');
    assert.equal(body.result.needsDisambiguation, false);

    assert.equal(capturedGenerateRequests.length, 1);
    const sent = capturedGenerateRequests[0].body;
    assert.equal(sent.generationConfig.responseMimeType, 'application/json');
    assert.ok(sent.generationConfig.responseJsonSchema);
    assert.equal(sent.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
    assert.equal(sent.tools, undefined);
  });

  it('POST /api/analyze marks confusing noodle dish (confidence 0.61) as needsDisambiguation', async () => {
    nextGeminiReply = makeGeminiResponse(
      makeBaseDishPayload({
        dishName: 'Bún Bò Huế',
        matchedSlug: 'bun-bo-hue',
        confidenceScore: 0.61,
        confidenceLabel: 'Trung bình',
        topCandidates: [
          { slug: 'bun-bo-hue', dishName: 'Bún Bò Huế', score: 0.61, cue: 'Sợi bún to, nước đỏ sả' },
          { slug: 'bun-rieu', dishName: 'Bún Riêu Cua', score: 0.31, cue: 'Nước đỏ cà chua' },
        ],
      })
    );

    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x12) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.needsDisambiguation, true);
    assert.equal(body.result.confidenceScore, 0.61);
  });

  it('POST /api/analyze sums calories for multi-dish meals', async () => {
    nextGeminiReply = makeGeminiResponse(
      makeBaseDishPayload({
        isMultiDish: true,
        dishName: 'Mâm cơm Việt Nam',
        matchedSlug: '',
        calories: 100, // deliberately mismatched so normalization sums items
        items: [
          {
            dishName: 'Cơm tấm sườn',
            slug: 'com-tam',
            servingSize: '1 đĩa',
            calories: 550,
            proteinG: 28,
            carbsG: 68,
            fatG: 18,
            fiberG: 3,
          },
          {
            dishName: 'Gỏi cuốn tôm thịt',
            slug: 'goi-cuon',
            servingSize: '2 cuốn',
            calories: 190,
            proteinG: 14,
            carbsG: 24,
            fatG: 4,
            fiberG: 3,
          },
        ],
      })
    );

    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x13) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.isMultiDish, true);
    assert.equal(body.result.items.length, 2);
    assert.equal(body.result.calories, 740);
  });

  it('POST /api/analyze returns 0 calories and empty similarDishes for non-food', async () => {
    nextGeminiReply = makeGeminiResponse(
      makeBaseDishPayload({
        isFood: false,
        nonFoodReason: 'Ảnh chụp bàn phím máy tính, không có đồ ăn.',
        dishName: 'Không phải món ăn',
        matchedSlug: '',
        calories: 250,
      })
    );

    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x14) }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.result.isFood, false);
    assert.equal(body.result.calories, 0);
    assert.deepEqual(body.result.similarDishes, []);
  });

  it('POST /api/analyze sends google_search tool and returns grounding info on opt-in', async () => {
    capturedGenerateRequests = [];
    nextGeminiReply = makeGeminiResponse(makeBaseDishPayload(), {
      groundingChunks: [
        { web: { uri: 'https://vi.wikipedia.org/wiki/Ph%E1%BB%9F', title: 'Phở - Wikipedia' } },
      ],
      webSearchQueries: ['phở bò hà nội dinh dưỡng'],
      searchEntryPoint: {
        renderedContent: '<a href="https://www.google.com/search?q=pho+bo">Tìm thêm về Phở Bò</a>',
      },
    });

    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x15), useGrounding: true }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(capturedGenerateRequests.length, 1);
    assert.deepEqual(capturedGenerateRequests[0].body.tools, [{ google_search: {} }]);
    assert.equal(body.grounding.sources.length, 1);
    assert.equal(body.grounding.sources[0].title, 'Phở - Wikipedia');
    assert.ok(body.grounding.searchSuggestions.length >= 1);
  });

  it('enforces security checks: 400 model override, 400 bad magic bytes, 403 foreign Origin, 429 rate limit', async () => {
    const modelRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x21), model: 'gemini-2.5-flash' }),
    });
    assert.equal(modelRes.status, 400);

    const badMagicRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base64: Buffer.from('not-an-image-at-all-1234').toString('base64') }),
    });
    assert.equal(badMagicRes.status, 400);

    const originRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ base64: makeValidJpegBase64(0x22) }),
    });
    assert.equal(originRes.status, 403);

    // Rate limit 429 check on a tight-limit server instance
    const rlServer = createAppServer({
      env: { GEMINI_API_KEY: 'AIzaFakeTestKey1234567890' },
      fetchImpl: mockFetch,
      rateLimiter: createRateLimiter({ max: 1, windowMs: 60_000 }),
    });
    await new Promise((resolve) => rlServer.listen(0, '127.0.0.1', resolve));
    const rlUrl = `http://127.0.0.1:${rlServer.address().port}`;
    try {
      const first = await fetch(`${rlUrl}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64: makeValidJpegBase64(0x23), mock: true }),
      });
      assert.equal(first.status, 200);

      const second = await fetch(`${rlUrl}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64: makeValidJpegBase64(0x24), mock: true }),
      });
      assert.equal(second.status, 429);
    } finally {
      await new Promise((resolve) => rlServer.close(resolve));
    }
  });

  it('blocks static access to /.env and /server/core/config.mjs with 404', async () => {
    const envRes = await fetch(`${baseUrl}/.env`);
    assert.equal(envRes.status, 404);

    const configRes = await fetch(`${baseUrl}/server/core/config.mjs`);
    assert.equal(configRes.status, 404);
  });
});

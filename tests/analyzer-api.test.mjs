import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server/dev-server.mjs';
import { analyzeRequest, fuseMultimodalCandidates } from '../server/core/analyzer.mjs';
import { SemanticCache } from '../server/core/embeddings.mjs';
import { createRateLimiter } from '../server/core/security.mjs';

function makeValidJpegBase64(tagByte = 0x01) {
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
      promptTokenCount: 900,
      candidatesTokenCount: 160,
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
    origin: 'Miền Bắc, Việt Nam',
    confidenceScore: 0.94,
    description: 'Phở bò truyền thống nước dùng xương bò ninh thảo mộc.',
    servingSize: '1 tô (~520 g)',
    calories: 460,
    proteinG: 31,
    carbsG: 56,
    fatG: 12,
    fiberG: 3,
    ingredients: [{ name: 'Bánh phở tươi', amount: '160 g' }],
    topCandidates: [
      { dishName: 'Phở Bò', score: 0.94, cue: 'Bánh phở dẹt, nước dùng trong' },
      { dishName: 'Phở Gà', score: 0.22, cue: 'Bánh phở dẹt' },
      { dishName: 'Hủ Tiếu Nam Vang', score: 0.12, cue: 'Nước dùng trong' },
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
        RECOGNIZER_PROVIDER: 'gemini',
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

  it('GET /api/health returns ok, default model, and 125-dish catalogCount', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.model, 'gemini-3.5-flash-lite');
    assert.equal(body.catalogCount, 125);
  });

  it('GET /api/dishes, /api/dishes/pho-bo, and /api/dishes/nope work correctly', async () => {
    const listRes = await fetch(`${baseUrl}/api/dishes`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.ok, true);
    assert.equal(listBody.count, 125);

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

  it('POST /api/analyze single VN dish uses compact structured outputs, LOW thinking, open-vocab prompt, and server-side recipe enrichment', async () => {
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
    assert.equal(body.schemaValid, true);
    assert.equal(body.result.matchedSlug, 'pho-bo');
    assert.equal(body.result.needsDisambiguation, false);
    assert.ok(body.result.recipe && body.result.recipe.steps.length >= 3);
    assert.ok(body.result.allergens.length > 0);

    assert.equal(capturedGenerateRequests.length, 1);
    const sent = capturedGenerateRequests[0].body;
    assert.equal(sent.generationConfig.responseMimeType, 'application/json');
    assert.ok(sent.generationConfig.responseJsonSchema);
    assert.equal(sent.generationConfig.responseJsonSchema.properties.recipe, undefined);
    assert.equal(sent.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
    assert.equal(sent.tools, undefined);

    const promptText = sent.contents[0].parts[0].text;
    assert.ok(!promptText.includes('pho-bo, pho-ga, bun-bo-hue'), 'Prompt must not dump hardcoded catalog slugs');
  });

  it('POST /api/analyze marks confusing noodle dish (confidence 0.61) as needsDisambiguation and <0.60 as isUncertain', async () => {
    nextGeminiReply = makeGeminiResponse(
      makeBaseDishPayload({
        dishName: 'Bún Bò Huế',
        confidenceScore: 0.58,
        topCandidates: [
          { dishName: 'Bún Bò Huế', score: 0.58, cue: 'Sợi bún to, nước đỏ sả' },
          { dishName: 'Bún Riêu Cua', score: 0.31, cue: 'Nước đỏ cà chua' },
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
    assert.equal(body.result.isUncertain, true);
    assert.equal(body.result.confidenceScore, 0.58);
  });

  it('POST /api/analyze sums calories for multi-dish meals', async () => {
    nextGeminiReply = makeGeminiResponse(
      makeBaseDishPayload({
        isMultiDish: true,
        dishName: 'Mâm cơm Việt Nam',
        calories: 100,
        items: [
          {
            dishName: 'Cơm tấm sườn',
            servingSize: '1 đĩa',
            calories: 550,
            proteinG: 28,
            carbsG: 68,
            fatG: 18,
            fiberG: 3,
          },
          {
            dishName: 'Gỏi cuốn tôm thịt',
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
    assert.equal(body.result.items[0].slug, 'com-tam');
    assert.equal(body.result.items[1].slug, 'goi-cuon');
    assert.equal(body.result.calories, 740);
  });

  it('POST /api/analyze returns 0 calories and empty similarDishes for non-food', async () => {
    nextGeminiReply = makeGeminiResponse(
      makeBaseDishPayload({
        isFood: false,
        nonFoodReason: 'Ảnh chụp bàn phím máy tính, không có đồ ăn.',
        dishName: 'Không phải món ăn',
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

  it('sets schemaValid: true on BOTH exact and semantic cache hits, runs embedImage in parallel, and retries HTTP 429', async () => {
    const cache = new SemanticCache({ threshold: 0.96 });
    const rl = createRateLimiter({ max: 100, windowMs: 60_000 });
    const vecA = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
    const vecA2 = Array.from({ length: 768 }, (_, i) => (i === 0 ? 0.99 : i === 1 ? 0.12 : 0));

    let embedStartedAt = 0;
    let generateStartedAt = 0;
    let generateAttempts = 0;

    const customFetch = async (url) => {
      if (String(url).includes(':embedContent')) {
        embedStartedAt = Date.now();
        await new Promise((r) => setTimeout(r, 80));
        return {
          ok: true,
          status: 200,
          async json() { return { embedding: { values: generateAttempts === 0 ? vecA : vecA2 } }; },
        };
      }

      if (generateStartedAt === 0) generateStartedAt = Date.now();
      generateAttempts += 1;
      if (generateAttempts === 1) {
        return {
          ok: false,
          status: 429,
          headers: new Map([['retry-after', '0.05']]),
          async text() { return JSON.stringify({ error: { message: 'Resource exhausted' } }); },
        };
      }

      const raw = JSON.stringify(makeGeminiResponse(makeBaseDishPayload({
        dishName: 'Bánh Bao Nhân Thịt',
        topCandidates: [
          { dishName: 'Bánh Bao', score: 0.94, cue: 'Bánh hấp trắng' },
          { dishName: 'Há Cảo', score: 0.18, cue: 'Vỏ bột trong' },
        ],
      })));
      return {
        ok: true,
        status: 200,
        async text() { return raw; },
      };
    };

    const img1 = makeValidJpegBase64(0x61);
    const first = await analyzeRequest({
      body: { base64: img1 },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      fetchImpl: customFetch,
      rateLimiter: rl,
      semanticCache: cache,
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaFakeTestKey1234567890' },
    });
    assert.equal(first.statusCode, 200);
    const firstBody = JSON.parse(first.body);
    assert.equal(firstBody.schemaValid, true);
    assert.equal(firstBody.result.matchedSlug, 'banh-bao');
    assert.ok(Math.abs(generateStartedAt - embedStartedAt) < 40, 'generateContent and embedImage must start in parallel');
    assert.equal(generateAttempts, 2, 'Should recover from transient 429 on retry');

    // Exact cache hit -> schemaValid MUST be true
    const exact = await analyzeRequest({
      body: { base64: img1 },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      fetchImpl: customFetch,
      rateLimiter: rl,
      semanticCache: cache,
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaFakeTestKey1234567890' },
    });
    const exactBody = JSON.parse(exact.body);
    assert.equal(exactBody.cached, true);
    assert.equal(exactBody.cacheType, 'exact');
    assert.equal(exactBody.schemaValid, true);

    // Semantic cache hit (different bytes, cosine >= 0.96) -> schemaValid MUST be true
    const img2 = makeValidJpegBase64(0x62);
    const sem = await analyzeRequest({
      body: { base64: img2 },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      fetchImpl: customFetch,
      rateLimiter: rl,
      semanticCache: cache,
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaFakeTestKey1234567890' },
    });
    const semBody = JSON.parse(sem.body);
    assert.equal(semBody.cached, true);
    assert.equal(semBody.cacheType, 'semantic');
    assert.equal(semBody.schemaValid, true);
  });

  it('fuseMultimodalCandidates appends Visual RAG and Text Embedding matches into Top-3 recall', () => {
    const fused = fuseMultimodalCandidates(
      {
        isFood: true,
        isMultiDish: false,
        dishName: 'Xôi Mặn',
        englishName: 'Savory Sticky Rice',
        matchedSlug: 'xoi-man',
        confidenceScore: 0.78,
        confidenceLabel: 'Trung bình',
        isUncertain: false,
        topCandidates: [{ slug: 'xoi-man', dishName: 'Xôi Mặn', score: 0.78, cue: 'Xôi trắng lạp xưởng' }],
      },
      {
        visualHits: [{ slug: 'xoi-xeo', nameVi: 'Xôi Xéo', similarity: 0.81, matchedAngles: 2 }],
        textHits: [{ slug: 'xoi-gac', nameVi: 'Xôi Gấc Đỏ', category: 'sticky-rice', similarity: 0.42 }],
      }
    );

    assert.equal(fused.topCandidates.length, 3);
    assert.equal(fused.topCandidates[0].slug, 'xoi-man');
    assert.equal(fused.topCandidates[1].slug, 'xoi-xeo');
    assert.equal(fused.topCandidates[2].slug, 'xoi-gac');
  });

  it('guards retry budget safely under 25s and skips JSON-repair retry when budget is nearly spent', async () => {
    let calls = 0;
    const slowBadJsonFetch = async (url) => {
      if (String(url).includes(':embedContent')) {
        return { ok: false, status: 404, async json() { return {}; } };
      }
      calls += 1;
      await new Promise((r) => setTimeout(r, 80));
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'not valid json at all' }] } }],
          });
        },
      };
    };

    const res = await analyzeRequest({
      body: { base64: makeValidJpegBase64(0x73) },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      fetchImpl: slowBadJsonFetch,
      rateLimiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
      semanticCache: new SemanticCache(),
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaFakeTestKey1234567890', REQUEST_TIMEOUT_MS: '1500' },
    });
    assert.equal(res.statusCode, 502);
    assert.equal(calls, 1, 'Should skip JSON-repair retry when remaining budget < 3000ms');

    const missingKeyRes = await analyzeRequest({
      body: { base64: makeValidJpegBase64(0x74) },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      rateLimiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
      semanticCache: new SemanticCache(),
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: '' },
    });
    assert.equal(missingKeyRes.statusCode, 503);
    assert.match(JSON.parse(missingKeyRes.body).error, /Danh mục 125 món/);
  });

  it('does not poison SemanticCache with low-confidence or needsDisambiguation results', async () => {
    const cache = new SemanticCache({ threshold: 0.985 });
    const vec = Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0));
    const lowConfFetch = async (url) => {
      if (String(url).includes(':embedContent')) {
        return { ok: true, status: 200, async json() { return { embedding: { values: vec } }; } };
      }
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify(makeGeminiResponse(makeBaseDishPayload({
            dishName: 'Bánh Khọt',
            confidenceScore: 0.62,
            topCandidates: [
              { dishName: 'Bánh Khọt', score: 0.62, cue: 'Chén tròn nhỏ' },
              { dishName: 'Bánh Xèo', score: 0.45, cue: 'Bánh lớn gấp đôi' },
            ],
          })));
        },
      };
    };

    const res = await analyzeRequest({
      body: { base64: makeValidJpegBase64(0x75) },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      fetchImpl: lowConfFetch,
      rateLimiter: createRateLimiter({ max: 100, windowMs: 60_000 }),
      semanticCache: cache,
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaFakeTestKey1234567890' },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(cache.vectorEntries.size, 0, 'Low-confidence result must NOT enter semantic vector cache');
  });

  it('fuseMultimodalCandidates rescues Top-1 on strong multi-angle Visual RAG match without overriding >= 0.88 confident primary', () => {
    const rescued = fuseMultimodalCandidates(
      {
        isFood: true,
        isMultiDish: false,
        dishName: 'Bánh Khọt',
        englishName: 'Mini Savory Shrimp Pancakes',
        matchedSlug: 'banh-khot',
        confidenceScore: 0.74,
        confidenceLabel: 'Trung bình',
        isUncertain: false,
        topCandidates: [
          { slug: 'banh-khot', dishName: 'Bánh Khọt', score: 0.74, cue: 'Bánh vàng' },
          { slug: 'banh-xeo', dishName: 'Bánh Xèo', score: 0.35, cue: 'Bánh giòn' },
        ],
      },
      {
        visualHits: [
          { slug: 'banh-xeo', nameVi: 'Bánh Xèo', similarity: 0.85, matchedAngles: 2 },
          { slug: 'banh-khot', nameVi: 'Bánh Khọt', similarity: 0.72, matchedAngles: 1 },
        ],
      }
    );
    assert.equal(rescued.matchedSlug, 'banh-xeo');

    const protectedHighConf = fuseMultimodalCandidates(
      {
        isFood: true,
        isMultiDish: false,
        dishName: 'Phở Bò',
        englishName: 'Vietnamese Beef Noodle Soup',
        matchedSlug: 'pho-bo',
        confidenceScore: 0.91,
        confidenceLabel: 'Cao',
        isUncertain: false,
        topCandidates: [
          { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.91, cue: 'Bánh phở dẹt, bò' },
          { slug: 'pho-ga', dishName: 'Phở Gà', score: 0.25, cue: 'Gà xé' },
        ],
      },
      {
        visualHits: [
          { slug: 'pho-ga', nameVi: 'Phở Gà', similarity: 0.87, matchedAngles: 2 },
          { slug: 'pho-bo', nameVi: 'Phở Bò', similarity: 0.74, matchedAngles: 1 },
        ],
      }
    );
    assert.equal(protectedHighConf.matchedSlug, 'pho-bo');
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

    const rlServer = createAppServer({
      env: { RECOGNIZER_PROVIDER: 'gemini', GEMINI_API_KEY: 'AIzaFakeTestKey1234567890' },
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

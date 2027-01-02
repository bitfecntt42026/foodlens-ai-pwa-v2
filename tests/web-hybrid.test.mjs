import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  decodeFloat16,
  formatDownloadProgress,
  l2Normalize,
  preprocessRgbaToChw,
  scoreEmbedding,
  unpackPrototypesBuffer,
} from '../public/js/browser-ai-worker.js';
import {
  hydrateDishResult,
  isBrowserResultUncertain,
  shouldEscalateToHomeServer,
} from '../public/js/browser-ai.js';
import {
  analyzeWithHybridFallback,
  clearHomeServerConfig,
  normalizeHomeServerUrl,
  setHomeServerConfig,
} from '../public/js/home-ai-client.js';

const ROOT = process.cwd();
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/vn-dishes.json'), 'utf8'));
const DISH_LIST = Array.isArray(CATALOG) ? CATALOG : CATALOG.dishes;

function encodeFloat16(val) {
  // Simple float32 -> float16 helper for tests
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = val;
  const x = u32[0];
  const sign = (x >> 16) & 0x8000;
  let exp = ((x >> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;
  if (exp <= 0) return sign;
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | (mant >> 13);
}

describe('IEEE-754 float16 decoder & prototype unpacking', () => {
  it('decodes zeros, normals, negatives, subnormals, inf, and NaN accurately', () => {
    assert.equal(decodeFloat16(0x0000), 0);
    assert.ok(Object.is(decodeFloat16(0x8000), -0));
    assert.equal(decodeFloat16(0x3c00), 1);
    assert.equal(decodeFloat16(0xc000), -2);
    assert.ok(Math.abs(decodeFloat16(0x3555) - 1 / 3) < 0.001);
    assert.ok(Math.abs(decodeFloat16(0x0001) - Math.pow(2, -24)) < 1e-10);
    assert.equal(decodeFloat16(0x7c00), Infinity);
    assert.equal(decodeFloat16(0xfc00), -Infinity);
    assert.ok(Number.isNaN(decodeFloat16(0x7e00)));
  });

  it('unpacks float16 sections and scores matching food + non-food vectors', () => {
    const dim = 4;
    const textVecs = [
      [1, 0, 0, 0], // dish 0: pho-bo
      [0, 1, 0, 0], // dish 1: banh-mi
      [0, 0, 1, 0], // dish 2: com-tam
    ];
    const nfVecs = [[0, 0, 0, 1]]; // non-food laptop
    const refVecs = [[0.98, 0.02, 0, 0]]; // dish 0 visual ref

    const allVals = [...textVecs.flat(), ...nfVecs.flat(), ...refVecs.flat()];
    const buf = new ArrayBuffer(allVals.length * 2);
    const view = new DataView(buf);
    allVals.forEach((v, i) => view.setUint16(i * 2, encodeFloat16(v), true));

    const manifest = {
      dtype: 'float16',
      alphaText: 0.7,
      tipBeta: 0.85,
      nonFoodMargin: 0.005,
      nonFoodRefSimThreshold: 0.72,
      uncertainConfidenceThreshold: 0.6,
      dishes: [
        { slug: 'pho-bo', nameVi: 'Phở Bò', nameEn: 'Beef Pho', region: 'Miền Bắc' },
        { slug: 'banh-mi', nameVi: 'Bánh Mì', nameEn: 'Banh Mi', region: 'Miền Nam' },
        { slug: 'com-tam', nameVi: 'Cơm Tấm', nameEn: 'Broken Rice', region: 'Miền Nam' },
      ],
      nonFoodLabels: ['laptop'],
      refDishIndices: [0],
      sections: {
        textPrototypes: { byteOffset: 0, count: 3, dim },
        nonFoodPrototypes: { byteOffset: 3 * dim * 2, count: 1, dim },
        refVectors: { byteOffset: 4 * dim * 2, count: 1, dim },
        nonFoodRefVectors: { byteOffset: 5 * dim * 2, count: 0, dim },
      },
    };

    const proto = unpackPrototypesBuffer(buf, manifest);
    assert.equal(proto.textPrototypes.count, 3);
    assert.equal(proto.refVectors.count, 1);

    const foodRes = scoreEmbedding([0.99, 0.01, 0, 0], proto, manifest);
    assert.equal(foodRes.isFood, true);
    assert.equal(foodRes.matchedSlug, 'pho-bo');
    assert.ok(foodRes.confidenceScore > 0.75, `expected realistic calibrated confidence > 0.75, got ${foodRes.confidenceScore}`);
    assert.equal(foodRes.isUncertain, false);
    assert.equal(foodRes.topCandidates.length, 3);
    assert.equal(foodRes.topCandidates[0].slug, 'pho-bo');

    const nonFoodRes = scoreEmbedding([0, 0, 0, 1], proto, manifest);
    assert.equal(nonFoodRes.isFood, false);
    assert.match(nonFoodRes.nonFoodReason, /laptop/i);
  });

  it('uses full-frame bilinear resize (no center crop) and does not mix zVis into 0-ref dishes', () => {
    // 4x2 wide image: left column is pure RED, right 3 columns are pure BLUE.
    // A center-crop (2x2 middle) would lose the pure RED leftmost column!
    const rgba = new Uint8ClampedArray(4 * 2 * 4);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 4; x++) {
        const idx = (y * 4 + x) * 4;
        rgba[idx] = x === 0 ? 255 : 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = x === 0 ? 0 : 255;
        rgba[idx + 3] = 255;
      }
    }
    const chw = preprocessRgbaToChw(rgba, 4, 2, 2, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    // Top-left output pixel samples from left half (contains strong red signal)
    assert.ok(chw[0] > -0.1, `expected left-edge red preserved under full-frame resize, got R=${chw[0]}`);

    // 0-ref dish fusion check: dish 2 has NO ref vector; its fused score stays pure zscore(simText)
    const dim = 3;
    const textVecs = [
      [1, 0, 0], // dish 0 (has ref)
      [0, 1, 0], // dish 1 (has ref, strongly suppressed by tip)
      [0, 0, 1], // dish 2 (0 refs!)
    ];
    const refVecs = [
      [1, 0, 0], // dish 0 ref
      [0, 0, 1], // dish 1 ref far from query [0.1, 0.9, 0.2]
    ];
    const vals = [...textVecs.flat(), ...refVecs.flat()];
    const buf = new ArrayBuffer(vals.length * 2);
    const view = new DataView(buf);
    vals.forEach((v, i) => view.setUint16(i * 2, encodeFloat16(v), true));

    const manifest = {
      dtype: 'float16',
      alphaText: 0.7,
      tipBeta: 0.85,
      nonFoodMargin: 0.005,
      uncertainConfidenceThreshold: 0.6,
      dishes: [
        { slug: 'd0', nameVi: 'D0' },
        { slug: 'd1', nameVi: 'D1' },
        { slug: 'd2', nameVi: 'D2' },
      ],
      nonFoodLabels: [],
      refDishIndices: [0, 1],
      sections: {
        textPrototypes: { byteOffset: 0, count: 3, dim },
        nonFoodPrototypes: { byteOffset: 0, count: 0, dim },
        refVectors: { byteOffset: 3 * dim * 2, count: 2, dim },
        nonFoodRefVectors: { byteOffset: 0, count: 0, dim },
      },
    };
    const proto = unpackPrototypesBuffer(buf, manifest);
    const res = scoreEmbedding([0, 0, 1], proto, manifest);
    assert.equal(res.matchedSlug, 'd2', '0-ref dish with perfect text match must win');
    assert.equal(isBrowserResultUncertain(res), false);
    assert.equal(
      shouldEscalateToHomeServer({ isFood: true, confidenceScore: 0.85, topCandidates: [{ score: 0.85 }, { score: 0.70 }] }),
      true,
      'small top1-top2 margin (<0.20) must escalate to Home Server'
    );
    assert.equal(
      shouldEscalateToHomeServer({ isFood: false, confidenceScore: 0.65 }),
      true,
      'low-confidence non-food (<0.75) must escalate to Home Server'
    );
    assert.equal(
      shouldEscalateToHomeServer({ isFood: true, confidenceScore: 0.92, topCandidates: [{ score: 0.92 }, { score: 0.05 }] }),
      false,
      'high-confidence clear winner must NOT escalate'
    );
  });

  it('does not falsely inflate confidence to ~89% when softmax top1Score < 0.40', () => {
    const dim = 4;
    // 5 identical-similarity dishes so softmax top1Score ~ 0.20 (< 0.40), even with a strong ref match
    const vec = [1, 0, 0, 0];
    const refs = [vec, [0.99, 0.14, 0, 0], [0.98, 0.2, 0, 0], [0.97, 0.24, 0, 0], [0.96, 0.28, 0, 0]];
    const vals = [...vec, ...vec, ...vec, ...vec, ...vec, ...refs.flat()];
    const buf = new ArrayBuffer(vals.length * 2);
    const view = new DataView(buf);
    vals.forEach((v, i) => view.setUint16(i * 2, encodeFloat16(v), true));

    const manifest = {
      dtype: 'float16',
      alphaText: 0.7,
      tipBeta: 0.85,
      nonFoodMargin: 0.005,
      uncertainConfidenceThreshold: 0.6,
      dishes: [0, 1, 2, 3, 4].map((i) => ({ slug: `d${i}`, nameVi: `Dish ${i}` })),
      nonFoodLabels: [],
      refDishIndices: [0, 1, 2, 3, 4],
      sections: {
        textPrototypes: { byteOffset: 0, count: 5, dim },
        nonFoodPrototypes: { byteOffset: 0, count: 0, dim },
        refVectors: { byteOffset: 5 * dim * 2, count: 5, dim },
        nonFoodRefVectors: { byteOffset: 0, count: 0, dim },
      },
    };
    const proto = unpackPrototypesBuffer(buf, manifest);
    const res = scoreEmbedding(vec, proto, manifest);
    assert.ok(res.topCandidates[0].score < 0.40, `Expected low softmax score, got ${res.topCandidates[0].score}`);
    assert.ok(res.confidenceScore < 0.50, `Expected calibrated low confidence (<0.50), got ${res.confidenceScore}`);
    assert.equal(isBrowserResultUncertain(res), true);
  });

  it('preprocesses RGBA pixels to normalized CHW float32 tensor and L2-normalizes vectors', () => {
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) {
      rgba[i * 4] = 255;     // R = 1.0 -> (1 - 0.5) / 0.5 = +1
      rgba[i * 4 + 1] = 128; // G ~ 0.5 -> ~0
      rgba[i * 4 + 2] = 0;   // B = 0.0 -> (0 - 0.5) / 0.5 = -1
      rgba[i * 4 + 3] = 255;
    }
    const chw = preprocessRgbaToChw(rgba, 4, 4, 2, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
    assert.equal(chw.length, 3 * 2 * 2);
    assert.ok(Math.abs(chw[0] - 1) < 0.01);
    assert.ok(Math.abs(chw[4]) < 0.02);
    assert.ok(Math.abs(chw[8] - -1) < 0.01);

    const n = l2Normalize([3, 4]);
    assert.ok(Math.abs(n[0] - 0.6) < 1e-6);
    assert.ok(Math.abs(n[1] - 0.8) < 1e-6);

    const p = formatDownloadProgress(50 * 1024 * 1024, 100 * 1024 * 1024);
    assert.equal(p.percent, 50);
    assert.equal(p.loadedMB, '50.0');
    assert.equal(p.totalMB, '100.0');
  });
});

describe('browser-only catalog hydration (Home Server OFF)', () => {
  it('hydrates full dish details & 4 similar dishes from static vn-dishes.json', () => {
    const raw = {
      isFood: true,
      matchedSlug: 'pho-bo',
      dishName: 'Phở Bò',
      confidenceScore: 0.88,
      topCandidates: [
        { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.88, cue: 'Khớp nhất' },
      ],
      provider: 'browser-wasm',
      model: 'siglip2-base',
    };
    const hydrated = hydrateDishResult(raw, DISH_LIST);
    assert.equal(hydrated.isFood, true);
    assert.equal(hydrated.matchedSlug, 'pho-bo');
    assert.ok(hydrated.calories > 0);
    assert.ok(Array.isArray(hydrated.ingredients) && hydrated.ingredients.length > 0);
    assert.ok(hydrated.recipe && Array.isArray(hydrated.recipe.steps) && hydrated.recipe.steps.length > 0);
    assert.equal(hydrated.similarDishes.length, 4);
    assert.equal(isBrowserResultUncertain(hydrated), false);
  });

  it('detects uncertain browser result cleanly', () => {
    assert.equal(isBrowserResultUncertain({ isFood: true, confidenceScore: 0.55 }), true);
    assert.equal(isBrowserResultUncertain({ isFood: true, confidenceScore: 0.85, needsDisambiguation: true }), true);
    assert.equal(isBrowserResultUncertain({ isFood: true, confidenceScore: 0.85, isUncertain: false }), false);
    assert.equal(isBrowserResultUncertain({ isFood: false, confidenceScore: 0.1 }), false);
  });
});

describe('Home Server hybrid fallback client', () => {
  const uncertainBrowserResp = {
    ok: true,
    mode: 'browser',
    provider: 'browser-wasm',
    model: 'siglip2-base',
    latencyMs: 120,
    result: hydrateDishResult(
      {
        isFood: true,
        matchedSlug: 'bun-bo-hue',
        dishName: 'Bún Bò Huế',
        confidenceScore: 0.48,
        needsDisambiguation: true,
        topCandidates: [
          { slug: 'bun-bo-hue', dishName: 'Bún Bò Huế', score: 0.48, cue: 'Khớp nhất' },
          { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.31, cue: 'Miền Bắc' },
        ],
      },
      DISH_LIST
    ),
  };

  it('validates Home Server URL schemes strictly', () => {
    assert.equal(normalizeHomeServerUrl('https://home.example.com///'), 'https://home.example.com');
    assert.equal(normalizeHomeServerUrl('http://192.168.1.5:8888/'), 'http://192.168.1.5:8888');
    assert.equal(normalizeHomeServerUrl('javascript:alert(1)'), '');
    assert.equal(normalizeHomeServerUrl('ftp://example.com'), '');
  });

  it('skips Home Server when browser result is confident and forceHome is false', async () => {
    let called = 0;
    const confidentResp = {
      ...uncertainBrowserResp,
      result: {
        ...uncertainBrowserResp.result,
        confidenceScore: 0.92,
        needsDisambiguation: false,
        isUncertain: false,
        needsHomeFallback: false,
        topCandidates: [
          { slug: 'bun-bo-hue', dishName: 'Bún Bò Huế', score: 0.92, cue: 'Khớp nhất' },
          { slug: 'pho-bo', dishName: 'Phở Bò', score: 0.05, cue: 'Miền Bắc' },
        ],
      },
    };
    const out = await analyzeWithHybridFallback({
      browserResponse: confidentResp,
      imageBase64: 'AAAA',
      catalog: DISH_LIST,
      config: { url: 'https://home.example.com', password: 'secret' },
      fetchImpl: async () => {
        called += 1;
        throw new Error('Should not be called');
      },
    });
    assert.equal(called, 0);
    assert.equal(out.mode, 'browser');
  });

  it('upgrades to Home Server when browser is uncertain and Home Server returns 200', async () => {
    let receivedHeader = '';
    const out = await analyzeWithHybridFallback({
      browserResponse: uncertainBrowserResp,
      imageBase64: 'AAAA',
      mimeType: 'image/jpeg',
      userHint: 'nước lèo cay',
      catalog: DISH_LIST,
      config: { url: 'https://home.example.com', password: 'test-pw-user-entered' },
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://home.example.com/api/home-recognize');
        receivedHeader = init.headers['X-FoodLens-Password'];
        return new Response(
          JSON.stringify({
            isFood: true,
            dishName: 'Bún Bò Huế',
            matchedSlug: 'bun-bo-hue',
            confidenceScore: 0.91,
            topCandidates: [{ slug: 'bun-bo-hue', dishName: 'Bún Bò Huế', score: 0.91, cue: 'Home AI' }],
            provider: 'home-server',
            model: 'qwen-local',
            latencyMs: 310,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    assert.equal(receivedHeader, 'test-pw-user-entered');
    assert.equal(out.mode, 'home');
    assert.equal(out.provider, 'home-server');
    assert.equal(out.usedHomeFallback, true);
    assert.equal(out.result.confidenceScore, 0.91);
    assert.equal(out.result.similarDishes.length, 4);
  });

  it('gracefully falls back to browser Top-3 on unreachable, 401, 429, 500, and timeout', async () => {
    const cases = [
      {
        name: 'unreachable',
        fn: async () => {
          throw new TypeError('Failed to fetch');
        },
        expectRe: /tắt|kết nối/i,
      },
      {
        name: '401',
        fn: async () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
        expectRe: /Mật khẩu/i,
      },
      {
        name: '429',
        fn: async () => new Response(JSON.stringify({ error: 'Too many' }), { status: 429 }),
        expectRe: /429/,
      },
      {
        name: '500',
        fn: async () => new Response(JSON.stringify({ error: 'Server error' }), { status: 500 }),
        expectRe: /500/,
      },
      {
        name: 'timeout',
        fn: async (_url, init) =>
          new Promise((_, reject) => {
            init.signal?.addEventListener('abort', () => {
              const e = new Error('Aborted');
              e.name = 'AbortError';
              reject(e);
            });
          }),
        expectRe: /12 giây/i,
        timeoutMs: 25,
      },
    ];

    for (const tc of cases) {
      const out = await analyzeWithHybridFallback({
        browserResponse: uncertainBrowserResp,
        imageBase64: 'AAAA',
        catalog: DISH_LIST,
        config: { url: 'https://home.example.com', password: 'pw' },
        timeoutMs: tc.timeoutMs || 500,
        fetchImpl: tc.fn,
      });
      assert.equal(out.mode, 'browser', `${tc.name} must keep browser mode`);
      assert.equal(out.usedHomeFallback, false, `${tc.name} must mark usedHomeFallback=false`);
      assert.equal(out.result.matchedSlug, 'bun-bo-hue', `${tc.name} must keep browser result`);
      assert.match(out.fallbackReason, tc.expectRe, `${tc.name} fallbackReason mismatch: ${out.fallbackReason}`);
    }

    setHomeServerConfig({ url: 'https://home.example.com', password: 'temp', rememberInSession: false });
    clearHomeServerConfig();
  });
});

describe('security & hosting invariants for web-hybrid', () => {
  it('contains zero .innerHTML, zero localStorage password storage, and zero hardcoded secrets', () => {
    const jsDir = path.join(ROOT, 'public/js');
    const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
    for (const file of files) {
      const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
      assert.equal(/\.innerHTML\s*=/.test(src), false, `.innerHTML found in public/js/${file}`);
      assert.equal(/AIza[0-9A-Za-z_-]{20,}/.test(src), false, `Potential API key found in public/js/${file}`);
      assert.equal(/localStorage\.setItem\([^)]*password/i.test(src), false, `Password stored in localStorage in public/js/${file}`);
    }
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.equal(/AIza[0-9A-Za-z_-]{20,}/.test(html), false, 'Potential API key found in index.html');
    assert.equal(/\.innerHTML\s*=/.test(html), false, '.innerHTML found in index.html');
  });

  it('configures sw.js v2-8 preserving ONNX model cache and netlify.toml immutable headers', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert.match(sw, /foodlens-ai-v2-8/);
    assert.match(sw, /foodlens-browser-ai-/);
    assert.match(sw, /foodlens-prototypes\.json/);
    assert.match(sw, /foodlens-prototypes\.bin/);
    assert.match(sw, /browser-ai-worker\.js/);
    assert.match(sw, /home-ai-client\.js/);
    assert.match(sw, /url\.origin !== self\.location\.origin/);

    const toml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
    assert.match(toml, /for = "\/public\/models\/\*"/);
    assert.match(toml, /max-age=31536000, immutable/);
    assert.match(toml, /from = "\/api\/analyze"/);
    assert.match(toml, /from = "\/server\/\*"/);
  });
});

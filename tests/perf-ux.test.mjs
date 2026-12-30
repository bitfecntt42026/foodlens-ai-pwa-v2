import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { createAppServer } from '../server/dev-server.mjs';
import {
  DARK_THRESHOLD,
  computeBlurMetricsFromRgba,
  enhanceLowLightRgba,
} from '../public/js/blur-check.js';
import { analyzeImage, clearAnalyzeCache, getAnalyzeCacheStats } from '../public/js/api.js';

function httpGetRaw(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
  });
}

function makeSolidBuffer(width, height, r, g, b, a = 255) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  }
  return buf;
}

describe('dev-server gzip compression & ETag caching', () => {
  it('compresses /api/dishes and /public/css/styles.css below 40% of raw size with Vary header', async () => {
    const server = createAppServer({ env: { ...process.env, GEMINI_API_KEY: '' } });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    try {
      for (const route of ['/api/dishes', '/public/css/styles.css']) {
        const rawRes = await httpGetRaw(`${base}${route}`, { 'Accept-Encoding': 'identity' });
        assert.equal(rawRes.status, 200);
        assert.equal(rawRes.headers['content-encoding'], undefined);
        assert.match(String(rawRes.headers.vary || ''), /Accept-Encoding/i);

        const gzRes = await httpGetRaw(`${base}${route}`, { 'Accept-Encoding': 'gzip' });
        assert.equal(gzRes.status, 200);
        assert.equal(gzRes.headers['content-encoding'], 'gzip');
        assert.match(String(gzRes.headers.vary || ''), /Accept-Encoding/i);

        const ratio = gzRes.body.length / rawRes.body.length;
        assert.ok(
          ratio < 0.4,
          `${route} gzip ratio ${(ratio * 100).toFixed(1)}% should be < 40% (${gzRes.body.length} / ${rawRes.body.length})`
        );

        const inflated = zlib.gunzipSync(gzRes.body);
        assert.equal(Buffer.compare(inflated, rawRes.body), 0, `${route} gunzip payload must match raw response`);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('serves ETag and returns 304 Not Modified on matching If-None-Match', async () => {
    const server = createAppServer({ env: { ...process.env, GEMINI_API_KEY: '' } });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/public/css/styles.css`;

    try {
      const first = await httpGetRaw(url, { 'Accept-Encoding': 'gzip' });
      assert.equal(first.status, 200);
      assert.ok(first.headers.etag, 'Expected ETag header on static asset');

      const second = await httpGetRaw(url, {
        'Accept-Encoding': 'gzip',
        'If-None-Match': first.headers.etag,
      });
      assert.equal(second.status, 304);
      assert.equal(second.body.length, 0);
      assert.equal(second.headers.etag, first.headers.etag);

      // Guard decodeURIComponent on malformed /api/dishes/:slug
      const badSlug = await httpGetRaw(`http://127.0.0.1:${port}/api/dishes/%E0%A4%A`);
      assert.equal(badSlug.status, 400);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('enhanceLowLightRgba', () => {
  it('lifts dark RGBA buffer brightness without mutating original or alpha', () => {
    const dark = makeSolidBuffer(32, 32, 16, 16, 16, 200);
    const snapshot = new Uint8ClampedArray(dark);
    const before = computeBlurMetricsFromRgba(dark, 32, 32);
    assert.ok(before.brightness < DARK_THRESHOLD);

    const enhanced = enhanceLowLightRgba(dark, before.brightness);
    assert.equal(enhanced.applied, true);
    assert.ok(enhanced.gamma < 1 && enhanced.gamma >= 0.45);
    assert.deepEqual(dark, snapshot, 'Original buffer must not be mutated');

    const after = computeBlurMetricsFromRgba(enhanced.data, 32, 32);
    assert.ok(
      after.brightness > before.brightness + 25,
      `Expected brightness lift > 25 (before=${before.brightness}, after=${after.brightness})`
    );
    assert.equal(enhanced.data[3], 200, 'Alpha channel must be preserved');
  });

  it('leaves normal-brightness buffer untouched', () => {
    const normal = makeSolidBuffer(32, 32, 128, 128, 128, 255);
    const before = computeBlurMetricsFromRgba(normal, 32, 32);
    assert.ok(before.brightness >= DARK_THRESHOLD);

    const result = enhanceLowLightRgba(normal, before.brightness);
    assert.equal(result.applied, false);
    assert.equal(result.gamma, 1);
    assert.deepEqual(result.data, normal);
  });
});

describe('api.js client LRU cache & request deduplication', () => {
  it('deduplicates concurrent calls and serves cached hits immediately', async () => {
    clearAnalyzeCache();
    const originalFetch = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return new Response(
        JSON.stringify({ ok: true, mode: 'live', result: { isFood: true, dishName: 'Phở bò', calories: 450 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    try {
      const payload = { base64: 'YWJjZA==', mimeType: 'image/jpeg', useGrounding: false, userHint: '' };
      const [r1, r2] = await Promise.all([analyzeImage(payload), analyzeImage(payload)]);
      assert.equal(calls, 1, 'Concurrent identical calls must deduplicate to 1 fetch');
      assert.equal(r1.result.dishName, 'Phở bò');
      assert.equal(r2.result.dishName, 'Phở bò');
      assert.equal(getAnalyzeCacheStats().size, 1);

      const t0 = performance.now();
      const cached = await analyzeImage(payload);
      const elapsed = performance.now() - t0;
      assert.equal(calls, 1, 'Subsequent identical call must hit client cache');
      assert.equal(cached.clientCacheHit, true);
      assert.ok(elapsed < 50, `Expected fast cache hit, got ${elapsed.toFixed(1)} ms`);
    } finally {
      globalThis.fetch = originalFetch;
      clearAnalyzeCache();
    }
  });
});

describe('security invariant: zero innerHTML in public/js', () => {
  it('contains no .innerHTML usage across public/js/*.js', () => {
    const jsDir = path.resolve(process.cwd(), 'public/js');
    const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(jsDir, file), 'utf8');
      assert.equal(
        /\.innerHTML\s*=/.test(content),
        false,
        `Forbidden .innerHTML assignment found in public/js/${file}`
      );
    }
  });
});

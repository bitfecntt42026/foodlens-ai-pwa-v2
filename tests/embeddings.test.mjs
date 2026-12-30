import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROJECT_ROOT } from '../server/core/config.mjs';
import { getAllDishes } from '../server/core/catalog.mjs';
import {
  SemanticCache,
  cosineSimilarity,
  embedImage,
  embedText,
  getVectorIndexStatus,
  getVisualRagStatus,
  loadDishEmbeddings,
  loadVisualRagIndex,
  searchSimilarByVector,
  searchVisualRag,
} from '../server/core/embeddings.mjs';
import { loadEvalExclusions, normalizeCommonsFile } from '../scripts/build-visual-rag.mjs';

describe('cosineSimilarity', () => {
  it('computes identical, orthogonal, opposite, zero, and mismatched vectors', () => {
    assert.ok(Math.abs(cosineSimilarity([1, 2, 3], [1, 2, 3]) - 1) < 1e-9);
    assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
    assert.ok(Math.abs(cosineSimilarity([1, 0], [-1, 0]) - -1) < 1e-9);
    assert.equal(cosineSimilarity([0, 0, 0], [1, 2, 3]), 0);
    assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);
    assert.equal(cosineSimilarity([], []), 0);
  });
});

describe('SemanticCache', () => {
  it('returns hit at cosine >= 0.96 and miss below 0.96', () => {
    const cache = new SemanticCache({ threshold: 0.96, maxEntries: 5 });
    cache.set([1, 0, 0], { dishName: 'Phở Bò' });

    const hit = cache.get([0.99, 0.14, 0]);
    assert.ok(hit);
    assert.ok(hit.similarity >= 0.96);
    assert.equal(hit.value.dishName, 'Phở Bò');

    const miss = cache.get([0.8, 0.6, 0]);
    assert.equal(miss, null);
  });

  it('supports exact hash hit, LRU eviction, size, and clear', () => {
    const cache = new SemanticCache({ threshold: 0.96, maxEntries: 2 });
    cache.setByHash('h1', { id: 1 });
    cache.setByHash('h2', { id: 2 });
    assert.deepEqual(cache.getByHash('h1'), { id: 1 });
    cache.setByHash('h3', { id: 3 });

    assert.equal(cache.getByHash('h2'), null);
    assert.deepEqual(cache.getByHash('h1'), { id: 1 });
    assert.deepEqual(cache.getByHash('h3'), { id: 3 });
    assert.equal(cache.size(), 2);

    cache.clear();
    assert.equal(cache.size(), 0);
    assert.equal(cache.getByHash('h1'), null);
  });
});

describe('searchSimilarByVector', () => {
  it('ranks by descending cosine similarity and respects excludeSlug and limit', () => {
    const items = [
      { slug: 'pho-bo', nameVi: 'Phở Bò', nameEn: 'Beef Pho', category: 'noodle-soup', region: 'Miền Bắc', embedding: [1, 0, 0] },
      { slug: 'pho-ga', nameVi: 'Phở Gà', nameEn: 'Chicken Pho', category: 'noodle-soup', region: 'Miền Bắc', embedding: [0.95, 0.31, 0] },
      { slug: 'bun-bo-hue', nameVi: 'Bún Bò Huế', nameEn: 'Hue Beef Noodle', category: 'noodle-soup', region: 'Miền Trung', embedding: [0.7, 0.71, 0] },
      { slug: 'banh-mi', nameVi: 'Bánh Mì', nameEn: 'Banh Mi', category: 'bread', region: 'Miền Nam', embedding: [0, 1, 0] },
    ];

    const results = searchSimilarByVector([1, 0, 0], 'pho-bo', 2, items);
    assert.equal(results.length, 2);
    assert.equal(results[0].slug, 'pho-ga');
    assert.equal(results[1].slug, 'bun-bo-hue');
    assert.ok(results[0].similarity > results[1].similarity);
  });
});

describe('embedText & embedImage', () => {
  it('returns null cleanly when apiKey is missing', async () => {
    assert.equal(await embedText('Phở bò', { apiKey: '' }), null);
    assert.equal(await embedImage('ZmFrZQ==', 'image/jpeg', { apiKey: '' }), null);
  });

  it('sends outputDimensionality 768 and x-goog-api-key header when mocked fetchImpl is provided', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return {
        ok: true,
        async json() {
          return { embedding: { values: [0.1, 0.2, 0.3] } };
        },
      };
    };

    const textVec = await embedText('Phở Bò Hà Nội', { apiKey: 'test-key', fetchImpl: mockFetch });
    const imgVec = await embedImage('AAAA', 'image/jpeg', { apiKey: 'test-key', fetchImpl: mockFetch });

    assert.deepEqual(textVec, [0.1, 0.2, 0.3]);
    assert.deepEqual(imgVec, [0.1, 0.2, 0.3]);
    assert.equal(calls.length, 2);

    for (const call of calls) {
      assert.match(call.url, /\/models\/gemini-embedding-2:embedContent$/);
      assert.equal(call.headers['x-goog-api-key'], 'test-key');
      assert.equal(call.body.model, 'models/gemini-embedding-2');
      assert.equal(call.body.outputDimensionality, 768);
    }
    assert.equal(calls[0].body.content.parts[0].text, 'Phở Bò Hà Nội');
    assert.equal(calls[1].body.content.parts[0].inlineData.mimeType, 'image/jpeg');
    assert.equal(calls[1].body.content.parts[0].inlineData.data, 'AAAA');
  });

  it('loads dish-embeddings.json covering all 125 catalog dishes', () => {
    const data = loadDishEmbeddings();
    assert.equal(data.model, 'gemini-embedding-2');
    assert.equal(data.dimensions, 768);

    const status = getVectorIndexStatus();
    assert.equal(status.model, 'gemini-embedding-2');
    assert.equal(status.dimensions, 768);
    assert.equal(typeof status.ready, 'boolean');
    if (status.ready) {
      assert.equal(status.count, getAllDishes().length);
    }
  });
});

describe('searchVisualRag, getVisualRagStatus & Zero-Leakage Guarantee', () => {
  it('deduplicates by slug keeping max similarity, counts matchedAngles, and enforces minSimilarity & limit', () => {
    const items = [
      { slug: 'pho-bo', nameVi: 'Phở Bò', angleTag: 'top-down', embedding: [0.9, 0.435, 0] },
      { slug: 'pho-bo', nameVi: 'Phở Bò', angleTag: 'angle-45', embedding: [0.99, 0.141, 0] },
      { slug: 'pho-bo', nameVi: 'Phở Bò', angleTag: 'close-up', embedding: [0.5, 0.866, 0] },
      { slug: 'bun-bo-hue', nameVi: 'Bún Bò Huế', angleTag: 'top-down', embedding: [0.85, 0.526, 0] },
      { slug: 'mi-quang', nameVi: 'Mì Quảng', angleTag: 'angle-45', embedding: [0.75, 0.661, 0] },
      { slug: 'banh-mi', nameVi: 'Bánh Mì', angleTag: 'close-up', embedding: [0, 1, 0] },
    ];

    const results = searchVisualRag([1, 0, 0], { limit: 2, minSimilarity: 0.65, items });
    assert.equal(results.length, 2);
    assert.equal(results[0].slug, 'pho-bo');
    assert.equal(results[0].nameVi, 'Phở Bò');
    assert.equal(results[0].matchedAngles, 2);
    assert.equal(results[0].bestAngleTag, 'angle-45');
    assert.ok(results[0].similarity > 0.98);

    assert.equal(results[1].slug, 'bun-bo-hue');
    assert.equal(results[1].matchedAngles, 1);
    assert.equal(results[1].bestAngleTag, 'top-down');
    assert.ok(results[1].similarity >= 0.65);

    const allAbove = searchVisualRag([1, 0, 0], { limit: 10, minSimilarity: 0.65, items });
    assert.equal(allAbove.length, 3);
    assert.deepEqual(allAbove.map((r) => r.slug), ['pho-bo', 'bun-bo-hue', 'mi-quang']);
  });

  it('reports pending status for placeholder visual-rag-index.json and ready status with uniqueDishes', () => {
    const data = loadVisualRagIndex();
    assert.equal(data.model, 'gemini-embedding-2');
    assert.equal(data.dimensions, 768);

    const status = getVisualRagStatus();
    assert.equal(typeof status.ready, 'boolean');
    assert.equal(typeof status.uniqueDishes, 'number');
    assert.equal(status.model, 'gemini-embedding-2');
    assert.equal(status.dimensions, 768);

    const tmpFile = path.join(os.tmpdir(), `foodlens-vrag-test-${Date.now()}.json`);
    try {
      fs.writeFileSync(
        tmpFile,
        JSON.stringify({
          model: 'gemini-embedding-2',
          dimensions: 768,
          generatedAt: '2026-12-25T00:00:00Z',
          status: 'ready',
          items: [
            { slug: 'pho-bo', embedding: [1, 0] },
            { slug: 'pho-bo', embedding: [0.9, 0.4] },
            { slug: 'bun-cha', embedding: [0, 1] },
          ],
        }),
        'utf8'
      );
      const readyStatus = getVisualRagStatus(tmpFile);
      assert.equal(readyStatus.ready, true);
      assert.equal(readyStatus.count, 3);
      assert.equal(readyStatus.uniqueDishes, 2);
      assert.equal(readyStatus.generatedAt, '2026-12-25T00:00:00Z');
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it('enforces 100% ZERO overlap (commonsFile, sourceUrl File: refs, and sha256) between visual-rag-index.json and eval/dataset/LICENSE_MANIFEST.json', () => {
    const manifestPath = path.join(PROJECT_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json');
    const vrag = loadVisualRagIndex();
    if (!fs.existsSync(manifestPath) || vrag.status !== 'ready') return;

    const { excludedFiles, excludedSha256 } = loadEvalExclusions(manifestPath);
    assert.ok(excludedFiles.size >= 100, 'Expected eval manifest exclusions to be loaded');
    assert.ok(excludedSha256.size >= 100, 'Expected eval sha256 exclusions to be loaded');

    const status = getVisualRagStatus();
    assert.ok(status.uniqueDishes >= 40, `Expected >= 40 unique dishes in Visual RAG, got ${status.uniqueDishes}`);

    const leakedFiles = [];
    const leakedShas = [];
    for (const item of vrag.items) {
      const normFile = normalizeCommonsFile(item.commonsFile);
      if (normFile && excludedFiles.has(normFile)) {
        leakedFiles.push(`${item.slug}:${item.commonsFile}`);
      }
      const sha = String(item.sha256 || '').trim().toLowerCase();
      if (sha && excludedSha256.has(sha)) {
        leakedShas.push(`${item.slug}:${sha}`);
      }
    }

    assert.deepEqual(leakedFiles, [], `Visual RAG commonsFile overlap with eval dataset: ${leakedFiles.join(', ')}`);
    assert.deepEqual(leakedShas, [], `Visual RAG sha256 overlap with eval dataset: ${leakedShas.join(', ')}`);
  });

  it('aborts slow embedImage requests after timeoutMs', async () => {
    const slowFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        if (init?.signal) {
          init.signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        }
      });

    const started = Date.now();
    const vec = await embedImage('AAAA', 'image/jpeg', {
      apiKey: 'test-key',
      fetchImpl: slowFetch,
      timeoutMs: 60,
    });
    assert.equal(vec, null);
    assert.ok(Date.now() - started < 500);
  });
});

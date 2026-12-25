import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SemanticCache,
  cosineSimilarity,
  embedImage,
  embedText,
  getVectorIndexStatus,
  loadDishEmbeddings,
  searchSimilarByVector,
} from '../server/core/embeddings.mjs';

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

    // cos([1, 0, 0], [0.99, 0.14, 0]) ≈ 0.9901 >= 0.96
    const hit = cache.get([0.99, 0.14, 0]);
    assert.ok(hit);
    assert.ok(hit.similarity >= 0.96);
    assert.equal(hit.value.dishName, 'Phở Bò');

    // cos([1, 0, 0], [0.8, 0.6, 0]) = 0.8 < 0.96
    const miss = cache.get([0.8, 0.6, 0]);
    assert.equal(miss, null);
  });

  it('supports exact hash hit, LRU eviction, size, and clear', () => {
    const cache = new SemanticCache({ threshold: 0.96, maxEntries: 2 });
    cache.setByHash('h1', { id: 1 });
    cache.setByHash('h2', { id: 2 });
    assert.deepEqual(cache.getByHash('h1'), { id: 1 }); // refresh h1
    cache.setByHash('h3', { id: 3 }); // evicts h2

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

  it('loads default placeholder dish-embeddings.json status cleanly', () => {
    const data = loadDishEmbeddings();
    assert.equal(data.model, 'gemini-embedding-2');
    assert.equal(data.dimensions, 768);

    const status = getVectorIndexStatus();
    assert.equal(status.model, 'gemini-embedding-2');
    assert.equal(status.dimensions, 768);
    assert.equal(typeof status.ready, 'boolean');
  });
});

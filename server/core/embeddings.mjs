import fs from 'node:fs';
import path from 'node:path';
import {
  EMBEDDING_DIMENSIONS,
  PROJECT_ROOT,
  resolveEmbeddingModel,
} from './config.mjs';

export const DEFAULT_EMBEDDINGS_PATH = path.join(PROJECT_ROOT, 'data', 'dish-embeddings.json');
export const DEFAULT_VISUAL_RAG_PATH = path.join(PROJECT_ROOT, 'data', 'visual-rag-index.json');
const DEFAULT_EMBED_TIMEOUT_MS = 2000;

const dishEmbeddingsMemo = new Map();
const visualRagMemo = new Map();

export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB)) return 0;
  const len = vecA.length;
  if (len === 0 || len !== vecB.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const a = Number(vecA[i]);
    const b = Number(vecB[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class SemanticCache {
  constructor({ threshold = 0.96, maxEntries = 200 } = {}) {
    this.threshold = Number.isFinite(threshold) ? threshold : 0.96;
    this.maxEntries = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : 200;
    this.hashEntries = new Map();
    this.vectorEntries = new Map();
    this._nextVectorId = 1;
  }

  getByHash(hash) {
    if (!hash || !this.hashEntries.has(hash)) return null;
    const value = this.hashEntries.get(hash);
    this.hashEntries.delete(hash);
    this.hashEntries.set(hash, value);
    return value;
  }

  setByHash(hash, value) {
    if (!hash) return;
    if (this.hashEntries.has(hash)) {
      this.hashEntries.delete(hash);
    }
    this.hashEntries.set(hash, value);
    if (this.hashEntries.size > this.maxEntries) {
      const oldestKey = this.hashEntries.keys().next().value;
      this.hashEntries.delete(oldestKey);
    }
  }

  get(vector) {
    if (!Array.isArray(vector) || vector.length === 0 || this.vectorEntries.size === 0) {
      return null;
    }

    let bestKey = null;
    let bestEntry = null;
    let bestSim = -1;

    for (const [key, entry] of this.vectorEntries.entries()) {
      const sim = cosineSimilarity(vector, entry.vector);
      if (sim >= this.threshold && sim > bestSim) {
        bestSim = sim;
        bestKey = key;
        bestEntry = entry;
      }
    }

    if (!bestEntry) return null;

    this.vectorEntries.delete(bestKey);
    this.vectorEntries.set(bestKey, bestEntry);
    return { similarity: bestSim, value: bestEntry.value };
  }

  set(vector, value) {
    if (!Array.isArray(vector) || vector.length === 0) return;
    const id = this._nextVectorId++;
    this.vectorEntries.set(id, { vector, value });
    if (this.vectorEntries.size > this.maxEntries) {
      const oldestKey = this.vectorEntries.keys().next().value;
      this.vectorEntries.delete(oldestKey);
    }
  }

  size() {
    return this.hashEntries.size + this.vectorEntries.size;
  }

  clear() {
    this.hashEntries.clear();
    this.vectorEntries.clear();
  }
}

async function callEmbedApi(
  parts,
  { apiKey, fetchImpl = globalThis.fetch, env = process.env, timeoutMs = DEFAULT_EMBED_TIMEOUT_MS } = {}
) {
  const key = String(apiKey || '').trim();
  if (!key || typeof fetchImpl !== 'function') return null;

  const model = resolveEmbeddingModel(env);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`;
  const effectiveTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_EMBED_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        model: `models/${model}`,
        content: { parts },
        outputDimensionality: EMBEDDING_DIMENSIONS,
      }),
      signal: controller.signal,
    });

    if (!response || !response.ok) return null;
    const json = await response.json();
    const values = json?.embedding?.values;
    return Array.isArray(values) && values.length > 0 ? values : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function embedText(text, options = {}) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  return callEmbedApi([{ text: trimmed }], options);
}

export async function embedImage(base64, mimeType = 'image/jpeg', options = {}) {
  const data = String(base64 || '').trim();
  if (!data) return null;
  return callEmbedApi(
    [{ inlineData: { mimeType: String(mimeType || 'image/jpeg'), data } }],
    options
  );
}

export function loadDishEmbeddings(filePath = DEFAULT_EMBEDDINGS_PATH) {
  const fallback = {
    model: resolveEmbeddingModel(),
    dimensions: EMBEDDING_DIMENSIONS,
    generatedAt: null,
    status: 'pending_api_key',
    items: [],
  };

  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      dishEmbeddingsMemo.delete(resolved);
      return fallback;
    }
    const stat = fs.statSync(resolved);
    const cached = dishEmbeddingsMemo.get(resolved);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.data;
    }

    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return fallback;
    const data = {
      model: parsed.model || fallback.model,
      dimensions: Number(parsed.dimensions) || EMBEDDING_DIMENSIONS,
      generatedAt: parsed.generatedAt || null,
      status: parsed.status || 'pending_api_key',
      items: Array.isArray(parsed.items) ? parsed.items : [],
    };
    dishEmbeddingsMemo.set(resolved, { mtimeMs: stat.mtimeMs, size: stat.size, data });
    return data;
  } catch {
    return fallback;
  }
}

export function getVectorIndexStatus(filePath = DEFAULT_EMBEDDINGS_PATH) {
  const data = loadDishEmbeddings(filePath);
  return {
    ready: data.status === 'ready' && data.items.length > 0,
    status: data.status,
    count: data.items.length,
    model: data.model,
    dimensions: data.dimensions,
    generatedAt: data.generatedAt,
  };
}

export function searchSimilarByVector(queryVec, excludeSlug = '', limit = 4, items = null) {
  if (!Array.isArray(queryVec) || queryVec.length === 0) return [];
  const sourceItems = Array.isArray(items) ? items : loadDishEmbeddings().items;
  if (!Array.isArray(sourceItems) || sourceItems.length === 0) return [];

  const excluded = String(excludeSlug || '').trim().toLowerCase();
  const maxResults = Math.max(1, Number(limit) || 4);
  const scored = [];

  for (const item of sourceItems) {
    if (!item || typeof item !== 'object') continue;
    const slug = String(item.slug || '').trim().toLowerCase();
    if (excluded && slug === excluded) continue;

    const vec = Array.isArray(item.embedding) ? item.embedding : item.vector;
    if (!Array.isArray(vec) || vec.length !== queryVec.length) continue;

    const similarity = cosineSimilarity(queryVec, vec);
    scored.push({
      slug: item.slug,
      nameVi: item.nameVi,
      nameEn: item.nameEn,
      category: item.category,
      region: item.region,
      similarity: Math.round(similarity * 10000) / 10000,
    });
  }

  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, maxResults);
}

export function loadVisualRagIndex(filePath = DEFAULT_VISUAL_RAG_PATH) {
  const fallback = {
    model: resolveEmbeddingModel(),
    dimensions: EMBEDDING_DIMENSIONS,
    generatedAt: null,
    status: 'pending_build',
    items: [],
  };

  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      visualRagMemo.delete(resolved);
      return fallback;
    }
    const stat = fs.statSync(resolved);
    const cached = visualRagMemo.get(resolved);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.data;
    }

    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return fallback;
    const uniqueSlugs = new Set();
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    for (const item of items) {
      const slug = String(item?.slug || '').trim().toLowerCase();
      if (slug) uniqueSlugs.add(slug);
    }
    const data = {
      model: parsed.model || fallback.model,
      dimensions: Number(parsed.dimensions) || EMBEDDING_DIMENSIONS,
      generatedAt: parsed.generatedAt || null,
      status: parsed.status || 'pending_build',
      items,
      uniqueDishCount: uniqueSlugs.size,
    };
    visualRagMemo.set(resolved, { mtimeMs: stat.mtimeMs, size: stat.size, data });
    return data;
  } catch {
    return fallback;
  }
}

export function getVisualRagStatus(filePath = DEFAULT_VISUAL_RAG_PATH) {
  const data = loadVisualRagIndex(filePath);
  let uniqueDishes = data.uniqueDishCount;
  if (typeof uniqueDishes !== 'number') {
    const s = new Set();
    for (const item of data.items) {
      const slug = String(item?.slug || '').trim().toLowerCase();
      if (slug) s.add(slug);
    }
    uniqueDishes = s.size;
  }
  return {
    ready: data.status === 'ready' && data.items.length > 0,
    status: data.status,
    count: data.items.length,
    uniqueDishes,
    model: data.model,
    dimensions: data.dimensions,
    generatedAt: data.generatedAt,
  };
}

export function searchVisualRag(
  queryVec,
  { limit = 3, minSimilarity = 0.65, items = null } = {}
) {
  if (!Array.isArray(queryVec) || queryVec.length === 0) return [];
  const sourceItems = Array.isArray(items) ? items : loadVisualRagIndex().items;
  if (!Array.isArray(sourceItems) || sourceItems.length === 0) return [];

  const maxResults = Math.max(1, Number(limit) || 3);
  const threshold = Number.isFinite(minSimilarity) ? minSimilarity : 0.65;
  const bySlug = new Map();

  for (const item of sourceItems) {
    if (!item || typeof item !== 'object') continue;
    const slug = String(item.slug || '').trim();
    if (!slug) continue;

    const vec = Array.isArray(item.embedding) ? item.embedding : item.vector;
    if (!Array.isArray(vec) || vec.length !== queryVec.length) continue;

    const similarity = cosineSimilarity(queryVec, vec);
    if (similarity < threshold) continue;

    const key = slug.toLowerCase();
    const rounded = Math.round(similarity * 10000) / 10000;
    const angleTag = String(item.angleTag || 'other');
    const existing = bySlug.get(key);
    if (!existing) {
      bySlug.set(key, {
        slug,
        nameVi: item.nameVi || slug,
        similarity: rounded,
        matchedAngles: 1,
        bestAngleTag: angleTag,
      });
    } else {
      existing.matchedAngles += 1;
      if (rounded > existing.similarity) {
        existing.similarity = rounded;
        existing.bestAngleTag = angleTag;
        if (item.nameVi) existing.nameVi = item.nameVi;
      }
    }
  }

  return Array.from(bySlug.values())
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, maxResults);
}

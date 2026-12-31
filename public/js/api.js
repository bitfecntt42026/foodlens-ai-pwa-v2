/**
 * FoodLens AI v2 API Client with offline catalog fallback.
 * NEVER sends a `model` field to the server (server allowlist enforces model).
 */

let offlineCatalogPromise = null;

// Client-side LRU cache (max 20 entries) + in-flight request deduplication
const ANALYZE_CACHE_MAX = 20;
const ANALYZE_TIMEOUT_MS = 25_000;
const analyzeCache = new Map();
const inFlightRequests = new Map();

export function clearAnalyzeCache() {
  analyzeCache.clear();
  inFlightRequests.clear();
}

export function getAnalyzeCacheStats() {
  return { size: analyzeCache.size, inFlight: inFlightRequests.size };
}

function lruGet(key) {
  if (!analyzeCache.has(key)) return null;
  const value = analyzeCache.get(key);
  // Move to most-recently-used position
  analyzeCache.delete(key);
  analyzeCache.set(key, value);
  return value;
}

function lruSet(key, value) {
  if (analyzeCache.has(key)) analyzeCache.delete(key);
  analyzeCache.set(key, value);
  while (analyzeCache.size > ANALYZE_CACHE_MAX) {
    const oldestKey = analyzeCache.keys().next().value;
    analyzeCache.delete(oldestKey);
  }
}

async function computeImageFingerprint(base64 = '') {
  const str = String(base64 || '');
  if (globalThis.crypto?.subtle && typeof TextEncoder !== 'undefined') {
    try {
      const digest = await globalThis.crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(str)
      );
      const bytes = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch {
      // Fallback below
    }
  }
  // Fast deterministic fallback hash (FNV-1a 32-bit + length)
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv-${str.length}-${(h >>> 0).toString(16)}`;
}

function parseRetryAfterSec(res, data) {
  const fromBody = Number(data?.retryAfterSec);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
  const rawHeader = res?.headers?.get?.('Retry-After') || res?.headers?.get?.('retry-after');
  if (!rawHeader) return 0;
  const asNum = Number(rawHeader);
  if (Number.isFinite(asNum) && asNum > 0) return Math.ceil(asNum);
  const asDate = Date.parse(rawHeader);
  if (Number.isFinite(asDate)) {
    const diff = Math.ceil((asDate - Date.now()) / 1000);
    return diff > 0 ? diff : 0;
  }
  return 0;
}

function stripDiacritics(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function jaccard(a = [], b = []) {
  const setA = new Set(a.map((x) => stripDiacritics(x)).filter(Boolean));
  const setB = new Set(b.map((x) => stripDiacritics(x)).filter(Boolean));
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  return inter / (setA.size + setB.size - inter);
}

export function computeLocalSimilar(source, allDishes, limit = 4) {
  if (!source || !Array.isArray(allDishes)) return [];
  const srcSlug = String(source.slug || '').toLowerCase();
  const srcIngs = (source.ingredients || []).map((i) => (typeof i === 'string' ? i : i?.name || ''));

  return allDishes
    .filter((d) => d && d.slug !== srcSlug)
    .map((d) => {
      let score = 0;
      const reasons = [];
      if (source.category && d.category === source.category) {
        score += 0.3;
        reasons.push('Cùng nhóm món');
      }
      if (source.noodleType && source.noodleType !== 'none' && d.noodleType === source.noodleType) {
        score += 0.2;
        reasons.push('Cùng loại sợi');
      }
      if (source.brothType && source.brothType !== 'none' && d.brothType === source.brothType) {
        score += 0.2;
        reasons.push('Cùng kiểu nước dùng');
      }
      const tagSim = jaccard(source.culinaryTags || [], d.culinaryTags || []);
      if (tagSim > 0) {
        score += 0.2 * tagSim;
        reasons.push('Hương vị tương đồng');
      }
      const dIngs = (d.ingredients || []).map((i) => (typeof i === 'string' ? i : i?.name || ''));
      const ingSim = jaccard(srcIngs, dIngs);
      if (ingSim > 0) {
        score += 0.1 * ingSim;
      }
      return {
        slug: d.slug,
        nameVi: d.nameVi,
        nameEn: d.nameEn,
        region: d.region,
        category: d.category,
        calories: d.nutrition?.calories || 0,
        servingLabel: d.nutrition?.servingLabel || '',
        similarityScore: Math.round(score * 1000) / 1000,
        matchReasons: reasons.slice(0, 2),
      };
    })
    .sort((a, b) => b.similarityScore - a.similarityScore)
    .slice(0, limit);
}

export async function loadOfflineCatalog() {
  if (!offlineCatalogPromise) {
    offlineCatalogPromise = fetch('./data/vn-dishes.json')
      .then((res) => {
        if (!res.ok) throw new Error('Không thể tải danh mục ngoại tuyến.');
        return res.json();
      })
      .then((data) => {
        const list = Array.isArray(data) ? data : Array.isArray(data?.dishes) ? data.dishes : [];
        return list;
      })
      .catch(() => {
        offlineCatalogPromise = null;
        return [];
      });
  }
  return offlineCatalogPromise;
}

export async function fetchHealth() {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const hasGeminiKey = Boolean(data.hasGeminiKey ?? data.hasApiKey);
    return {
      provider: data.provider || 'local',
      hasGeminiKey,
      hasApiKey: hasGeminiKey,
      localAi: data.localAi || { ready: false },
      ...data,
      offline: false,
    };
  } catch {
    const catalog = await loadOfflineCatalog();
    return {
      ok: false,
      offline: true,
      provider: 'local',
      hasApiKey: false,
      hasGeminiKey: false,
      localAi: { ready: false },
      model: 'offline',
      catalogCount: catalog.length,
    };
  }
}

export async function analyzeImage({
  base64,
  mimeType = 'image/jpeg',
  useGrounding = false,
  userHint = '',
  sampleSlug = '',
  bypassCache = false,
} = {}) {
  const normalizedHint = userHint && String(userHint).trim() ? String(userHint).trim().slice(0, 200) : '';
  const payload = {
    base64,
    mimeType,
    useGrounding: Boolean(useGrounding),
  };
  if (normalizedHint) {
    payload.userHint = normalizedHint;
  }
  if (sampleSlug && String(sampleSlug).trim()) {
    payload.sampleSlug = String(sampleSlug).trim().toLowerCase();
  }

  const fingerprint = await computeImageFingerprint(base64);
  const cacheKey = `${fingerprint}|${Boolean(useGrounding)}|${normalizedHint}`;

  if (!bypassCache) {
    const cached = lruGet(cacheKey);
    if (cached) {
      return { ...cached, cached: true, clientCacheHit: true, latencyMs: 1 };
    }
  }

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const requestPromise = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), ANALYZE_TIMEOUT_MS)
      : null;

    let res;
    try {
      res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (fetchErr) {
      const isTimeout = fetchErr?.name === 'AbortError';
      const err = new Error(
        isTimeout
          ? 'Yêu cầu phân tích quá thời gian chờ (25 giây). Vui lòng thử lại.'
          : 'Không thể kết nối máy chủ phân tích. Bạn vẫn có thể tra cứu danh mục món ăn ngoại tuyến.'
      );
      err.code = isTimeout ? 'REQUEST_TIMEOUT' : 'NETWORK_OFFLINE';
      err.status = isTimeout ? 408 : 0;
      err.retryAfterSec = 0;
      err.retryable = true;
      throw err;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const retryAfterSec = parseRetryAfterSec(res, data) || (res.status === 429 ? 15 : 0);
      const err = new Error(data?.error || `Lỗi máy chủ (HTTP ${res.status}).`);
      err.status = res.status;
      err.code = data?.code || 'API_ERROR';
      err.retryAfterSec = retryAfterSec;
      err.retryable = res.status === 429 || res.status === 408 || res.status >= 500;
      throw err;
    }

    if (data && data.result) {
      lruSet(cacheKey, data);
    }
    return data;
  })().finally(() => {
    inFlightRequests.delete(cacheKey);
  });

  inFlightRequests.set(cacheKey, requestPromise);
  return requestPromise;
}

export async function fetchDishes(query = '', category = '') {
  const params = new URLSearchParams();
  if (query && String(query).trim()) params.set('q', String(query).trim());
  if (category && String(category).trim()) params.set('category', String(category).trim());
  const qs = params.toString();

  try {
    const res = await fetch(`/api/dishes${qs ? `?${qs}` : ''}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (Array.isArray(data?.dishes)) {
      return { ok: true, offline: false, count: data.dishes.length, dishes: data.dishes };
    }
  } catch {
    // Fallback to offline JSON catalog
  }

  const all = await loadOfflineCatalog();
  const qNorm = stripDiacritics(query);
  const catNorm = stripDiacritics(category);

  const filtered = all.filter((d) => {
    if (catNorm && stripDiacritics(d.category) !== catNorm) return false;
    if (!qNorm) return true;
    const haystack = stripDiacritics(
      [d.nameVi, d.nameEn, d.slug, d.region, ...(d.culinaryTags || [])].join(' ')
    );
    return haystack.includes(qNorm);
  });

  const dishes = filtered.map((d) => ({
    slug: d.slug,
    nameVi: d.nameVi,
    nameEn: d.nameEn,
    region: d.region,
    category: d.category,
    calories: d.nutrition?.calories || 0,
    servingLabel: d.nutrition?.servingLabel || '',
    sampleImage: d.sampleImage || null,
  }));

  return { ok: true, offline: true, count: dishes.length, dishes };
}

export async function fetchDishBySlug(slug) {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) throw new Error('Thiếu mã món ăn.');

  try {
    const res = await fetch(`/api/dishes/${encodeURIComponent(cleanSlug)}`);
    if (res.ok) {
      const data = await res.json();
      if (data?.dish) {
        return {
          ok: true,
          offline: false,
          dish: data.dish,
          similarDishes: Array.isArray(data.similarDishes) ? data.similarDishes : [],
        };
      }
    }
  } catch {
    // Fallback to offline JSON catalog
  }

  const all = await loadOfflineCatalog();
  const dish = all.find((d) => String(d.slug || '').toLowerCase() === cleanSlug);
  if (!dish) {
    throw new Error(`Không tìm thấy món "${cleanSlug}" trong danh mục.`);
  }

  const similarDishes = computeLocalSimilar(dish, all, 4);
  return { ok: true, offline: true, dish, similarDishes };
}

export async function fetchSimilarDishes(payload = {}) {
  try {
    const res = await fetch('/api/similar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.similarDishes)) {
        return { ok: true, offline: false, similarDishes: data.similarDishes };
      }
    }
  } catch {
    // Fallback to offline JSON catalog
  }

  const all = await loadOfflineCatalog();
  const limit = Math.max(1, Math.min(10, Number(payload?.limit) || 4));
  const source = payload?.slug
    ? all.find((d) => d.slug === String(payload.slug).toLowerCase()) || payload
    : payload;
  return { ok: true, offline: true, similarDishes: computeLocalSimilar(source, all, limit) };
}

export async function submitFeedback(payload = {}) {
  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new Error(data?.error || `Không thể gửi góp ý (HTTP ${res.status}).`);
  }
  return data;
}

/**
 * Convert a catalog dish + similarDishes into the unified analysis result shape
 * used by renderer.js.
 */
export function dishToAnalysisResult(dish, similarDishes = []) {
  return {
    isFood: true,
    nonFoodReason: '',
    isMultiDish: false,
    dishName: dish.nameVi || dish.dishName || 'Món ăn',
    englishName: dish.nameEn || dish.englishName || '',
    matchedSlug: dish.slug || '',
    origin: dish.region || dish.origin || 'Việt Nam',
    confidenceScore: 1,
    confidenceLabel: 'Cao',
    needsDisambiguation: false,
    description: dish.description || '',
    servingSize: dish.nutrition?.servingLabel || dish.servingSize || '1 khẩu phần',
    calories: Number(dish.nutrition?.calories ?? dish.calories ?? 0),
    proteinG: Number(dish.nutrition?.proteinG ?? dish.proteinG ?? 0),
    carbsG: Number(dish.nutrition?.carbsG ?? dish.carbsG ?? 0),
    fatG: Number(dish.nutrition?.fatG ?? dish.fatG ?? 0),
    fiberG: Number(dish.nutrition?.fiberG ?? dish.fiberG ?? 0),
    nutritionSource: dish.nutrition?.referenceSource || 'Bảng TPTPVN 2017 / USDA FDC',
    ingredients: Array.isArray(dish.ingredients) ? dish.ingredients : [],
    recipe: dish.recipe || null,
    allergens: Array.isArray(dish.allergens) ? dish.allergens : [],
    topCandidates: [],
    items: [],
    similarDishes: Array.isArray(similarDishes) ? similarDishes : [],
  };
}

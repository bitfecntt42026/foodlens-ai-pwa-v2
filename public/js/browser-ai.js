/**
 * Main-thread wrapper for FoodLens AI In-Browser WebGPU/WASM Worker.
 * Hydrates full dish metadata (nutrition, recipe, ingredients, allergens, 4 similar dishes)
 * directly from bundled static `data/vn-dishes.json` — works 100% with Home Server OFF.
 */

import { computeLocalSimilar, dishToAnalysisResult, loadOfflineCatalog } from './api.js';
import {
  DEFAULT_HOME_FALLBACK_CONF,
  DEFAULT_HOME_FALLBACK_MARGIN,
  DEFAULT_HOME_FALLBACK_NONFOOD_CONF,
  DEFAULT_UNCERTAIN_THRESHOLD,
} from './browser-ai-worker.js';

export const PROTOTYPES_MANIFEST_URL = './public/models/foodlens-prototypes.json';
export const PROTOTYPES_BIN_URL = './public/models/foodlens-prototypes.bin';

let workerInstance = null;
let requestCounter = 0;
const pendingRequests = new Map();
let progressListeners = new Set();

const statusState = {
  ready: false,
  loading: false,
  provider: '',
  model: '',
  cached: false,
  error: '',
};

export function getBrowserAiStatus() {
  return { ...statusState };
}

export function isBrowserResultUncertain(result, threshold = DEFAULT_UNCERTAIN_THRESHOLD) {
  if (!result) return false;
  const conf = Number(result.confidenceScore);
  if (result.isFood === false) {
    return false;
  }
  if (typeof result.isUncertain === 'boolean' || typeof result.needsDisambiguation === 'boolean') {
    return Boolean(result.needsDisambiguation || result.isUncertain);
  }
  return !Number.isFinite(conf) || conf < threshold;
}

export function shouldEscalateToHomeServer(result) {
  if (!result) return false;
  if (result.needsHomeFallback === true) return true;
  const conf = Number(result.confidenceScore);
  if (result.isFood === false) {
    return !Number.isFinite(conf) || conf < DEFAULT_HOME_FALLBACK_NONFOOD_CONF;
  }
  if (result.needsDisambiguation || result.isUncertain) return true;
  if (!Number.isFinite(conf) || conf < DEFAULT_HOME_FALLBACK_CONF) return true;
  const cands = Array.isArray(result.topCandidates) ? result.topCandidates : [];
  if (cands.length >= 2) {
    const gap = (Number(cands[0]?.score) || 0) - (Number(cands[1]?.score) || 0);
    if (gap < DEFAULT_HOME_FALLBACK_MARGIN) return true;
  }
  return false;
}

/**
 * Hydrates a raw recognition result from browser worker or Home Server
 * using the bundled static `data/vn-dishes.json` catalog.
 */
export function hydrateDishResult(rawResult, catalog = []) {
  if (!rawResult) return null;
  if (rawResult.isFood === false) {
    return {
      isFood: false,
      nonFoodReason:
        rawResult.nonFoodReason || 'Ảnh này không chứa món ăn hoặc đồ uống có thể ước tính dinh dưỡng.',
      isMultiDish: false,
      dishName: '',
      englishName: '',
      matchedSlug: '',
      origin: '',
      confidenceScore: Number(rawResult.confidenceScore) || 0,
      confidenceLabel: 'Thấp',
      needsDisambiguation: false,
      isUncertain: false,
      description: '',
      servingSize: '',
      calories: 0,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      nutritionSource: '',
      ingredients: [],
      recipe: null,
      allergens: [],
      topCandidates: [],
      items: [],
      similarDishes: [],
      provider: rawResult.provider || '',
      model: rawResult.model || '',
    };
  }

  const allDishes = Array.isArray(catalog) ? catalog : [];
  const slug = String(rawResult.matchedSlug || '').trim().toLowerCase();
  const matchedDish = slug
    ? allDishes.find((d) => String(d.slug || '').toLowerCase() === slug)
    : null;

  const base = matchedDish
    ? dishToAnalysisResult(matchedDish, computeLocalSimilar(matchedDish, allDishes, 4))
    : {
        isFood: true,
        nonFoodReason: '',
        isMultiDish: false,
        dishName: rawResult.dishName || 'Món ăn',
        englishName: rawResult.englishName || '',
        matchedSlug: slug,
        origin: rawResult.origin || 'Việt Nam',
        description: rawResult.description || '',
        servingSize: rawResult.servingSize || '1 khẩu phần',
        calories: Number(rawResult.calories) || 0,
        proteinG: Number(rawResult.proteinG) || 0,
        carbsG: Number(rawResult.carbsG) || 0,
        fatG: Number(rawResult.fatG) || 0,
        fiberG: Number(rawResult.fiberG) || 0,
        nutritionSource: 'Bảng TPTPVN 2017 / USDA FDC',
        ingredients: Array.isArray(rawResult.ingredients) ? rawResult.ingredients : [],
        recipe: rawResult.recipe || null,
        allergens: Array.isArray(rawResult.allergens) ? rawResult.allergens : [],
        similarDishes: [],
      };

  const conf = Number.isFinite(Number(rawResult.confidenceScore))
    ? Number(rawResult.confidenceScore)
    : 0;
  const confLabel = conf >= 0.8 ? 'Cao' : conf >= 0.55 ? 'Trung bình' : 'Thấp';
  const uncertain = isBrowserResultUncertain({ ...rawResult, confidenceScore: conf });
  const needsHomeFallback =
    typeof rawResult.needsHomeFallback === 'boolean'
      ? rawResult.needsHomeFallback
      : shouldEscalateToHomeServer({ ...rawResult, confidenceScore: conf });

  const hydratedItems =
    Boolean(rawResult.isMultiDish) && Array.isArray(rawResult.items)
      ? rawResult.items.map((item) => {
          const itemSlug = String(item?.matchedSlug || item?.slug || '').toLowerCase();
          const itemDish = itemSlug
            ? allDishes.find((d) => String(d.slug || '').toLowerCase() === itemSlug)
            : null;
          if (!itemDish) return item;
          return {
            dishName: item.dishName || itemDish.nameVi,
            matchedSlug: itemDish.slug,
            servingSize: item.servingSize || itemDish.nutrition?.servingLabel || '1 phần',
            calories: Number(item.calories ?? itemDish.nutrition?.calories ?? 0),
            proteinG: Number(item.proteinG ?? itemDish.nutrition?.proteinG ?? 0),
            carbsG: Number(item.carbsG ?? itemDish.nutrition?.carbsG ?? 0),
            fatG: Number(item.fatG ?? itemDish.nutrition?.fatG ?? 0),
            fiberG: Number(item.fiberG ?? itemDish.nutrition?.fiberG ?? 0),
          };
        })
      : [];

  return {
    ...base,
    isFood: true,
    isMultiDish: Boolean(rawResult.isMultiDish) && hydratedItems.length > 1,
    items: hydratedItems,
    dishName: rawResult.dishName || base.dishName,
    englishName: rawResult.englishName || base.englishName,
    matchedSlug: slug || base.matchedSlug,
    confidenceScore: conf,
    confidenceLabel: rawResult.confidenceLabel || confLabel,
    needsDisambiguation: uncertain,
    isUncertain: uncertain,
    needsHomeFallback,
    topCandidates: Array.isArray(rawResult.topCandidates) ? rawResult.topCandidates.slice(0, 3) : [],
    provider: rawResult.provider || '',
    model: rawResult.model || '',
  };
}

function getWorker() {
  if (workerInstance) return workerInstance;
  if (typeof Worker === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ Web Worker để chạy AI ngoại tuyến.');
  }
  workerInstance = new Worker('./public/js/browser-ai-worker.js', { type: 'module' });
  workerInstance.addEventListener('message', (event) => {
    const msg = event.data || {};
    if (msg.type === 'progress') {
      if (msg.cached) statusState.cached = true;
      for (const listener of progressListeners) {
        try {
          listener(msg);
        } catch {
          // Ignore listener errors
        }
      }
      return;
    }

    const pending = pendingRequests.get(msg.id);
    if (!pending) return;
    pendingRequests.delete(msg.id);

    if (msg.type === 'error') {
      statusState.loading = false;
      statusState.error = msg.error || 'Lỗi chạy AI trên trình duyệt.';
      pending.reject(new Error(statusState.error));
      return;
    }

    if (msg.type === 'ready') {
      statusState.ready = true;
      statusState.loading = false;
      statusState.provider = msg.provider || 'browser-wasm';
      statusState.model = msg.model || '';
      statusState.cached = Boolean(msg.cached);
      statusState.error = '';
      pending.resolve(msg);
      return;
    }

    if (msg.type === 'result') {
      statusState.ready = true;
      statusState.loading = false;
      statusState.provider = msg.result?.provider || statusState.provider || 'browser-wasm';
      statusState.model = msg.result?.model || statusState.model;
      statusState.error = '';
      pending.resolve(msg.result);
    }
  });

  workerInstance.addEventListener('error', (err) => {
    const message = err?.message || 'Web Worker gặp sự cố khi chạy AI.';
    statusState.loading = false;
    statusState.error = message;
    for (const [, pending] of pendingRequests) {
      pending.reject(new Error(message));
    }
    pendingRequests.clear();
  });

  return workerInstance;
}

function sendWorkerRequest(payload, transferList = [], onProgress) {
  const worker = getWorker();
  const id = ++requestCounter;
  if (typeof onProgress === 'function') {
    progressListeners.add(onProgress);
  }

  return new Promise((resolve, reject) => {
    pendingRequests.set(id, {
      resolve: (val) => {
        if (typeof onProgress === 'function') progressListeners.delete(onProgress);
        resolve(val);
      },
      reject: (err) => {
        if (typeof onProgress === 'function') progressListeners.delete(onProgress);
        reject(err);
      },
    });
    worker.postMessage({ ...payload, id }, transferList);
  });
}

function resolveAbsoluteUrl(relativePath) {
  if (typeof window !== 'undefined' && window.location?.href) {
    return new URL(relativePath, window.location.href).href;
  }
  return relativePath;
}

export async function decodeImageToRgba(imageSource, maxDim = 512) {
  let bitmap = null;
  if (typeof createImageBitmap === 'function') {
    if (typeof imageSource === 'string') {
      const res = await fetch(imageSource);
      const blob = await res.blob();
      bitmap = await createImageBitmap(blob);
    } else if (imageSource instanceof Blob) {
      bitmap = await createImageBitmap(imageSource);
    } else {
      bitmap = await createImageBitmap(imageSource);
    }
  }

  if (bitmap) {
    try {
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imgData = ctx.getImageData(0, 0, width, height);
      return { rgba: imgData.data, width, height };
    } finally {
      if (typeof bitmap.close === 'function') bitmap.close();
    }
  }

  // Fallback via HTMLImageElement
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('Không thể giải mã ảnh trên trình duyệt.'));
    img.src = typeof imageSource === 'string' ? imageSource : URL.createObjectURL(imageSource);
  });
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || 384) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 384) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  return { rgba: imgData.data, width, height };
}

export async function preloadBrowserAi({ onProgress } = {}) {
  statusState.loading = true;
  return sendWorkerRequest(
    {
      type: 'preload',
      manifestUrl: resolveAbsoluteUrl(PROTOTYPES_MANIFEST_URL),
      binUrl: resolveAbsoluteUrl(PROTOTYPES_BIN_URL),
    },
    [],
    onProgress
  );
}

export async function analyzeInBrowser({
  dataUrl,
  base64,
  mimeType = 'image/jpeg',
  rgba,
  width,
  height,
  catalog,
  onProgress,
} = {}) {
  const t0 = performance.now();
  let decodedRgba = rgba;
  let imgW = width;
  let imgH = height;

  if (!decodedRgba || !imgW || !imgH) {
    const src = dataUrl || (base64 ? `data:${mimeType};base64,${base64}` : '');
    if (!src) throw new Error('Thiếu dữ liệu ảnh để phân tích trên trình duyệt.');
    const decoded = await decodeImageToRgba(src, 512);
    decodedRgba = decoded.rgba;
    imgW = decoded.width;
    imgH = decoded.height;
  }

  // Clone into a transferable ArrayBuffer so worker receives zero-copy pixels
  const copy = new Uint8ClampedArray(decodedRgba);
  const rawResult = await sendWorkerRequest(
    {
      type: 'analyze',
      manifestUrl: resolveAbsoluteUrl(PROTOTYPES_MANIFEST_URL),
      binUrl: resolveAbsoluteUrl(PROTOTYPES_BIN_URL),
      width: imgW,
      height: imgH,
      rgbaBuffer: copy.buffer,
    },
    [copy.buffer],
    onProgress
  );

  const dishCatalog = Array.isArray(catalog) && catalog.length > 0
    ? catalog
    : await loadOfflineCatalog();

  const hydrated = hydrateDishResult(rawResult, dishCatalog);
  const latencyMs = Number(rawResult.latencyMs) || Math.round(performance.now() - t0);

  return {
    ok: true,
    mode: 'browser',
    provider: rawResult.provider || 'browser-wasm',
    model: rawResult.model || 'browser-onnx',
    latencyMs,
    cached: false,
    result: hydrated,
    grounding: null,
  };
}

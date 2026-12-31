/**
 * FoodLens AI In-Browser WebGPU/WASM Inference Web Worker.
 *
 * Exports pure math/preprocessing helpers so Node unit tests can verify them directly.
 * Inside a Web Worker context, loads `onnxruntime-web` ESM from jsDelivr CDN (pinned),
 * persists ONNX model bytes in browser Cache API (`foodlens-browser-ai-v1`),
 * runs inference off the main thread with automatic WebGPU -> WASM fallback.
 */

export const MODEL_CACHE_NAME = 'foodlens-browser-ai-v1';
export const ORT_VERSION = '1.21.0';
export const ORT_CDN_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
export const ORT_ESM_URL = `${ORT_CDN_BASE}ort.min.mjs`;
export const DEFAULT_UNCERTAIN_THRESHOLD = 0.70;

/**
 * IEEE-754 binary16 (half-precision) to binary32 (number) decoder.
 */
export function decodeFloat16(h) {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;

  if (e === 0) {
    if (f === 0) return s ? -0 : 0;
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 0x1f) {
    return f ? NaN : (s ? -Infinity : Infinity);
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

export function l2Normalize(vec) {
  const out = new Float32Array(vec.length);
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = Number(vec[i]) || 0;
    out[i] = v;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm > 1e-12) {
    for (let i = 0; i < out.length; i++) out[i] /= norm;
  }
  return out;
}

function readSectionFloat32(buffer, section, dtype) {
  if (!section || !section.count || !section.dim) {
    return { data: new Float32Array(0), count: 0, dim: 0 };
  }
  const count = Number(section.count);
  const dim = Number(section.dim);
  const total = count * dim;
  const byteOffset = Number(section.byteOffset) || 0;

  if (dtype === 'float16') {
    const view = new DataView(buffer, byteOffset, total * 2);
    const out = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      out[i] = decodeFloat16(view.getUint16(i * 2, true));
    }
    return { data: out, count, dim };
  }

  const view = new DataView(buffer, byteOffset, total * 4);
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    out[i] = view.getFloat32(i * 4, true);
  }
  return { data: out, count, dim };
}

export function unpackPrototypesBuffer(arrayBuffer, manifest) {
  const dtype = manifest?.dtype === 'float32' ? 'float32' : 'float16';
  const sections = manifest?.sections || {};
  return {
    textPrototypes: readSectionFloat32(arrayBuffer, sections.textPrototypes, dtype),
    nonFoodPrototypes: readSectionFloat32(arrayBuffer, sections.nonFoodPrototypes, dtype),
    refVectors: readSectionFloat32(arrayBuffer, sections.refVectors, dtype),
    nonFoodRefVectors: readSectionFloat32(arrayBuffer, sections.nonFoodRefVectors, dtype),
    coarseFoodPrototypes: readSectionFloat32(arrayBuffer, sections.coarseFoodPrototypes, dtype),
  };
}

/**
 * Center-crop square + bilinear resize RGBA buffer to CHW float32 normalized tensor.
 */
export function preprocessRgbaToChw(
  rgba,
  srcWidth,
  srcHeight,
  inputSize = 384,
  mean = [0.5, 0.5, 0.5],
  std = [0.5, 0.5, 0.5]
) {
  const size = Math.max(1, Number(inputSize) || 384);
  const channelSize = size * size;
  const out = new Float32Array(3 * channelSize);

  const cropSide = Math.min(srcWidth, srcHeight);
  const cropX = (srcWidth - cropSide) / 2;
  const cropY = (srcHeight - cropSide) / 2;
  const scale = cropSide / size;

  for (let y = 0; y < size; y++) {
    const sy = Math.min(srcHeight - 1, Math.max(0, cropY + (y + 0.5) * scale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const wy = sy - y0;

    for (let x = 0; x < size; x++) {
      const sx = Math.min(srcWidth - 1, Math.max(0, cropX + (x + 0.5) * scale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const wx = sx - x0;

      const idx00 = (y0 * srcWidth + x0) * 4;
      const idx10 = (y0 * srcWidth + x1) * 4;
      const idx01 = (y1 * srcWidth + x0) * 4;
      const idx11 = (y1 * srcWidth + x1) * 4;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;

      const dstIdx = y * size + x;
      for (let c = 0; c < 3; c++) {
        const val =
          rgba[idx00 + c] * w00 +
          rgba[idx10 + c] * w10 +
          rgba[idx01 + c] * w01 +
          rgba[idx11 + c] * w11;
        out[c * channelSize + dstIdx] = (val / 255 - mean[c]) / std[c];
      }
    }
  }
  return out;
}

function dotRow(vec, matData, rowIndex, dim) {
  const offset = rowIndex * dim;
  let sum = 0;
  for (let j = 0; j < dim; j++) {
    sum += vec[j] * matData[offset + j];
  }
  return sum;
}

function softmax(arr) {
  let max = -Infinity;
  for (let i = 0; i < arr.length; i++) if (arr[i] > max) max = arr[i];
  const out = new Float32Array(arr.length);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const e = Math.exp(arr[i] - max);
    out[i] = e;
    sum += e;
  }
  if (sum > 0) {
    for (let i = 0; i < out.length; i++) out[i] /= sum;
  }
  return out;
}

function medianOf(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Exact dot-product + Tip-Adapter (top-3 mean) z-score + non-food detection.
 * Aligned to @model-2's `public/models/foodlens-prototypes.json` scoringSpec:
 *   - z = L2-normalize(rawEmbedding)
 *   - simText = textPrototypes @ z
 *   - tipScore[d] = mean of top-3 ref cosines for dish d (median fill for dishes with 0 refs)
 *   - rawFused = hasRef ? alphaText * zscore(simText) + (1 - alphaText) * zscore(tipScore) : zscore(simText)
 *   - probs = softmax(rawFused / temp)   (temp = 0.85)
 *   - non-food reject if (bestNfText - max(max(simText), max(coarseFood))) > nonFoodMargin
 *     OR (bestNfRef > 0.72 && bestNfRef > bestRefSim + 0.04)
 *     (rescue if bestRefSim >= 0.78 && margin < 0.045)
 */
export function scoreEmbedding(rawEmbedding, protoData, manifest) {
  const dishes = Array.isArray(manifest?.dishes) ? manifest.dishes : [];
  const dishCount = dishes.length;
  const emb = l2Normalize(rawEmbedding);
  const dim = emb.length;

  const alphaText = Number.isFinite(manifest?.alphaText) ? manifest.alphaText : 0.70;
  const nonFoodMargin = Number.isFinite(manifest?.nonFoodMargin) ? manifest.nonFoodMargin : 0.005;
  const temp = Number.isFinite(manifest?.temperature) ? manifest.temperature : 0.85;
  const uncertainThreshold = Number.isFinite(manifest?.uncertainThreshold)
    ? manifest.uncertainThreshold
    : DEFAULT_UNCERTAIN_THRESHOLD;

  // 1. Zero-shot text similarity
  const textScores = new Float32Array(dishCount);
  let maxFoodText = -Infinity;
  if (protoData?.textPrototypes?.count === dishCount && protoData.textPrototypes.dim === dim) {
    for (let i = 0; i < dishCount; i++) {
      const s = dotRow(emb, protoData.textPrototypes.data, i, dim);
      textScores[i] = s;
      if (s > maxFoodText) maxFoodText = s;
    }
  }

  // 1b. Coarse food prototypes (for non-food margin guard)
  let maxCoarseFood = -Infinity;
  const cfCount = protoData?.coarseFoodPrototypes?.count || 0;
  if (cfCount > 0 && protoData.coarseFoodPrototypes.dim === dim) {
    for (let i = 0; i < cfCount; i++) {
      const s = dotRow(emb, protoData.coarseFoodPrototypes.data, i, dim);
      if (s > maxCoarseFood) maxCoarseFood = s;
    }
  }

  // 2. Non-food text similarity
  let maxNonFoodText = -Infinity;
  let bestNonFoodIdx = -1;
  const nfCount = protoData?.nonFoodPrototypes?.count || 0;
  if (nfCount > 0 && protoData.nonFoodPrototypes.dim === dim) {
    for (let i = 0; i < nfCount; i++) {
      const s = dotRow(emb, protoData.nonFoodPrototypes.data, i, dim);
      if (s > maxNonFoodText) {
        maxNonFoodText = s;
        bestNonFoodIdx = i;
      }
    }
  }

  // 3. Few-shot visual Tip-Adapter scores (top-3 mean per dish + median fill for 0-ref dishes)
  const tipScores = new Float32Array(dishCount);
  let bestRefSim = -Infinity;
  const refCount = protoData?.refVectors?.count || 0;
  const refDishIndices = Array.isArray(manifest?.refDishIndices) ? manifest.refDishIndices : [];
  if (refCount > 0 && protoData.refVectors.dim === dim && refDishIndices.length === refCount) {
    const perDishTop = Array.from({ length: dishCount }, () => []);
    for (let r = 0; r < refCount; r++) {
      const dIdx = refDishIndices[r];
      if (dIdx < 0 || dIdx >= dishCount) continue;
      const sim = dotRow(emb, protoData.refVectors.data, r, dim);
      if (sim > bestRefSim) bestRefSim = sim;
      perDishTop[dIdx].push(sim);
    }

    const presentMeans = [];
    const hasRefForDish = new Uint8Array(dishCount);
    for (let i = 0; i < dishCount; i++) {
      const sims = perDishTop[i];
      if (sims.length > 0) {
        sims.sort((a, b) => b - a);
        const k = Math.min(3, sims.length);
        let sum = 0;
        for (let j = 0; j < k; j++) sum += sims[j];
        const meanTop3 = sum / k;
        tipScores[i] = meanTop3;
        hasRefForDish[i] = 1;
        presentMeans.push(meanTop3);
      }
    }
    const medianFill = medianOf(presentMeans);
    for (let i = 0; i < dishCount; i++) {
      if (!hasRefForDish[i]) tipScores[i] = medianFill;
    }
  }

  // 4. Non-food reference similarity
  let bestNfRef = -Infinity;
  const nfRefCount = protoData?.nonFoodRefVectors?.count || 0;
  if (nfRefCount > 0 && protoData.nonFoodRefVectors.dim === dim) {
    for (let r = 0; r < nfRefCount; r++) {
      const sim = dotRow(emb, protoData.nonFoodRefVectors.data, r, dim);
      if (sim > bestNfRef) bestNfRef = sim;
    }
  }

  // 5. Z-score normalize text and visual scores before fusing
  const fused = new Float32Array(dishCount);
  const zScore = (arr) => {
    let mean = 0;
    for (let i = 0; i < arr.length; i++) mean += arr[i];
    mean /= Math.max(1, arr.length);
    let variance = 0;
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i] - mean;
      variance += d * d;
    }
    const sd = Math.sqrt(variance / Math.max(1, arr.length));
    const out = new Float32Array(arr.length);
    if (sd < 1e-6) return out;
    for (let i = 0; i < arr.length; i++) out[i] = (arr[i] - mean) / sd;
    return out;
  };

  const hasVisual = refCount > 0;
  const zText = zScore(textScores);
  const zVis = hasVisual ? zScore(tipScores) : new Float32Array(dishCount);
  for (let i = 0; i < dishCount; i++) {
    fused[i] = hasVisual ? alphaText * zText[i] + (1 - alphaText) * zVis[i] : zText[i];
  }

  // Convert fused z-scores to probabilities via softmax(rawFused / 0.85)
  const probs = softmax(Array.from(fused, (v) => v / Math.max(0.1, temp)));

  // Rank dishes
  const indices = Array.from({ length: dishCount }, (_, i) => i);
  indices.sort((a, b) => fused[b] - fused[a]);

  // 6. Non-food check (matches @model-2 scoringSpec exactly)
  const foodTextCeiling = Math.max(
    Number.isFinite(maxFoodText) ? maxFoodText : -1,
    Number.isFinite(maxCoarseFood) ? maxCoarseFood : -1
  );
  const nfTextVal = Number.isFinite(maxNonFoodText) ? maxNonFoodText : -1;
  const textMargin = nfTextVal - foodTextCeiling;
  const refBest = Number.isFinite(bestRefSim) ? bestRefSim : -1;
  const nfRefVal = Number.isFinite(bestNfRef) ? bestNfRef : -1;

  const textReject = nfCount > 0 && textMargin > nonFoodMargin;
  const refReject = nfRefCount > 0 && nfRefVal > 0.72 && nfRefVal > refBest + 0.04;
  const rescueFood = refBest >= 0.78 && textMargin < 0.045;
  const isNonFood = (textReject || refReject) && !rescueFood;

  if (isNonFood) {
    const label =
      bestNonFoodIdx >= 0 && Array.isArray(manifest?.nonFoodLabels)
        ? manifest.nonFoodLabels[bestNonFoodIdx] || 'vật thể không phải món ăn'
        : 'vật thể không phải món ăn';
    return {
      isFood: false,
      nonFoodReason: `Ảnh giống ${label} hơn là món ăn.`,
      dishName: '',
      englishName: '',
      matchedSlug: '',
      confidenceScore: Math.round(Math.max(0.5, Math.min(0.99, 0.5 + Math.max(textMargin, nfRefVal - refBest) * 2)) * 1000) / 1000,
      topCandidates: [],
      isMultiDish: false,
      items: [],
      needsDisambiguation: false,
      isUncertain: false,
    };
  }

  const top3 = indices.slice(0, 3).map((idx, rank) => {
    const dish = dishes[idx] || {};
    return {
      slug: dish.slug || '',
      dishName: dish.nameVi || dish.slug || '',
      score: Math.round((probs[idx] || 0) * 1000) / 1000,
      cue: rank === 0 ? 'Khớp nhất' : (dish.region || 'Món gần giống'),
    };
  });

  const bestIdx = indices[0] ?? 0;
  const bestDish = dishes[bestIdx] || {};
  const confidence = Math.round((probs[bestIdx] || 0) * 1000) / 1000;
  const isUncertain = confidence < uncertainThreshold;

  return {
    isFood: true,
    nonFoodReason: '',
    dishName: bestDish.nameVi || bestDish.slug || 'Món ăn',
    englishName: bestDish.nameEn || '',
    matchedSlug: bestDish.slug || '',
    confidenceScore: confidence,
    topCandidates: top3,
    isMultiDish: false,
    items: [],
    needsDisambiguation: isUncertain,
    isUncertain,
  };
}

export function formatDownloadProgress(loadedBytes, totalBytes) {
  const loaded = Math.max(0, Number(loadedBytes) || 0);
  const total = Math.max(0, Number(totalBytes) || 0);
  const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
  return {
    loadedBytes: loaded,
    totalBytes: total,
    loadedMB: (loaded / (1024 * 1024)).toFixed(1),
    totalMB: total > 0 ? (total / (1024 * 1024)).toFixed(1) : '?',
    percent,
  };
}

// ============================================================================
// Web Worker Runtime (only active when loaded via `new Worker(..., { type: 'module' })`)
// ============================================================================

const isWorkerScope =
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function' &&
  typeof window === 'undefined' &&
  typeof process === 'undefined';

if (isWorkerScope) {
  let ortModule = null;
  let session = null;
  let activeProvider = 'browser-wasm';
  let manifestData = null;
  let protoData = null;
  let modelCached = false;

  const emitProgress = (id, phase, extra = {}) => {
    self.postMessage({
      type: 'progress',
      id,
      phase,
      ...extra,
    });
  };

  async function fetchModelBytesWithCache(id, modelUrl, expectedSize = 0) {
    let cache = null;
    try {
      if (typeof caches !== 'undefined') {
        cache = await caches.open(MODEL_CACHE_NAME);
        const cachedResp = await cache.match(modelUrl);
        if (cachedResp && cachedResp.ok) {
          const buf = await cachedResp.arrayBuffer();
          modelCached = true;
          emitProgress(id, 'cached', {
            ...formatDownloadProgress(buf.byteLength, buf.byteLength),
            cached: true,
            message: 'Đã lưu bộ nhớ đệm — lần sau tức thì',
          });
          return new Uint8Array(buf);
        }
      }
    } catch {
      // Cache API unavailable; fall through to network
    }

    const res = await fetch(modelUrl, { mode: 'cors' });
    if (!res.ok) {
      throw new Error(`Không thể tải mô hình ONNX (HTTP ${res.status}).`);
    }

    const contentLength = Number(res.headers.get('content-length')) || Number(expectedSize) || 0;
    let bytes;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        emitProgress(id, 'download', {
          ...formatDownloadProgress(loaded, contentLength),
          cached: false,
          message: `Đang tải mô hình AI... ${(loaded / (1024 * 1024)).toFixed(1)} MB`,
        });
      }
      bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      bytes = new Uint8Array(await res.arrayBuffer());
      emitProgress(id, 'download', {
        ...formatDownloadProgress(bytes.byteLength, bytes.byteLength),
        cached: false,
      });
    }

    if (cache) {
      try {
        await cache.put(
          modelUrl,
          new Response(bytes, {
            headers: { 'Content-Type': 'application/octet-stream' },
          })
        );
        modelCached = true;
      } catch {
        // Ignore quota errors
      }
    }

    emitProgress(id, 'cached', {
      ...formatDownloadProgress(bytes.byteLength, bytes.byteLength),
      cached: true,
      message: 'Đã lưu bộ nhớ đệm — lần sau tức thì',
    });
    return bytes;
  }

  async function ensureLoaded(id, manifestUrl, binUrl) {
    if (session && manifestData && protoData) {
      return;
    }

    emitProgress(id, 'metadata', { percent: 0, message: 'Đang tải dữ liệu đặc trưng món ăn...' });
    const [mRes, bRes] = await Promise.all([
      fetch(manifestUrl),
      fetch(binUrl),
    ]);
    if (!mRes.ok) throw new Error(`Không thể tải foodlens-prototypes.json (HTTP ${mRes.status}).`);
    if (!bRes.ok) throw new Error(`Không thể tải foodlens-prototypes.bin (HTTP ${bRes.status}).`);
    manifestData = await mRes.json();
    const binBuf = await bRes.arrayBuffer();
    protoData = unpackPrototypesBuffer(binBuf, manifestData);

    const modelBytes = await fetchModelBytesWithCache(
      id,
      manifestData.modelUrl,
      manifestData.modelSizeBytes
    );

    emitProgress(id, 'init', { percent: 100, cached: modelCached, message: 'Đang khởi tạo WebGPU / WASM...' });
    if (!ortModule) {
      ortModule = await import(ORT_ESM_URL);
      if (ortModule.env && ortModule.env.wasm) {
        ortModule.env.wasm.wasmPaths = ORT_CDN_BASE;
        ortModule.env.wasm.numThreads = 1;
      }
    }

    // Try WebGPU first, gracefully fallback to WASM
    const hasGpu = typeof navigator !== 'undefined' && Boolean(navigator.gpu);
    if (hasGpu) {
      try {
        session = await ortModule.InferenceSession.create(modelBytes, {
          executionProviders: ['webgpu', 'wasm'],
        });
        activeProvider = 'browser-webgpu';
        return;
      } catch {
        // Fallback below
      }
    }

    session = await ortModule.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
    });
    activeProvider = 'browser-wasm';
  }

  self.addEventListener('message', async (event) => {
    const msg = event.data || {};
    const { id, type, manifestUrl, binUrl } = msg;
    try {
      if (type === 'preload') {
        await ensureLoaded(id, manifestUrl, binUrl);
        self.postMessage({
          type: 'ready',
          id,
          provider: activeProvider,
          model: manifestData?.modelName || 'browser-onnx',
          cached: modelCached,
          sizeBytes: manifestData?.modelSizeBytes || 0,
        });
        return;
      }

      if (type === 'analyze') {
        const t0 = performance.now();
        await ensureLoaded(id, manifestUrl, binUrl);

        const inputSize = Number(manifestData?.inputSize) || 384;
        const mean = Array.isArray(manifestData?.mean) ? manifestData.mean : [0.5, 0.5, 0.5];
        const std = Array.isArray(manifestData?.std) ? manifestData.std : [0.5, 0.5, 0.5];
        const inputName = manifestData?.inputName || session.inputNames[0] || 'pixel_values';
        const outputName = manifestData?.outputName || session.outputNames[0] || 'pooler_output';

        const rgba = new Uint8ClampedArray(msg.rgbaBuffer);
        const chw = preprocessRgbaToChw(rgba, msg.width, msg.height, inputSize, mean, std);
        const inputTensor = new ortModule.Tensor('float32', chw, [1, 3, inputSize, inputSize]);

        const outputs = await session.run({ [inputName]: inputTensor });
        const outTensor = outputs[outputName] || outputs[session.outputNames[0]];
        if (!outTensor || !outTensor.data) {
          throw new Error('Mô hình ONNX không trả về embedding hợp lệ.');
        }

        const scored = scoreEmbedding(outTensor.data, protoData, manifestData);
        const latencyMs = Math.round(performance.now() - t0);

        self.postMessage({
          type: 'result',
          id,
          result: {
            ...scored,
            provider: activeProvider,
            model: manifestData?.modelName || 'browser-onnx',
            latencyMs,
          },
        });
      }
    } catch (err) {
      self.postMessage({
        type: 'error',
        id,
        error: err?.message || String(err),
      });
    }
  });
}

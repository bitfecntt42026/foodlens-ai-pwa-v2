import {
  getRecognizerProvider,
  resolveServerModel,
  resolveTimeoutMs,
} from './config.mjs';
import { redactSecrets, sanitizeHttpUrl } from './security.mjs';
import {
  GEMINI_COMPACT_RESPONSE_SCHEMA,
  deriveConfidenceLabel,
  parseJsonFromText,
  validateAndNormalizeResult,
} from './schema.mjs';
import { buildSystemPrompt } from './prompt.mjs';
import {
  enrichAnalysisWithCatalog,
  getAllDishes,
  getDishBySlug,
  matchDish,
  normalizeVi,
} from './catalog.mjs';
import {
  embedImage,
  getVectorIndexStatus,
  getVisualRagStatus,
  searchSimilarByVector,
  searchVisualRag,
} from './embeddings.mjs';
import { recognizeWithLocalAi } from './local-ai-client.mjs';

// Estimated Gemini Flash-Lite pricing per 1M tokens (USD) for cost telemetry
const INPUT_USD_PER_1M = 0.10;
const OUTPUT_USD_PER_1M = 0.40;
const RETRY_BACKOFF_SCHEDULE_MS = [1500, 3500, 7000];
const PARALLEL_EMBED_TIMEOUT_MS = 2000;

export function extractGroundingInfo(groundingMetadata) {
  if (!groundingMetadata || typeof groundingMetadata !== 'object') {
    return { sources: [], webSearchQueries: [], searchSuggestions: [] };
  }

  const seenUrls = new Set();
  const sources = [];
  if (Array.isArray(groundingMetadata.groundingChunks)) {
    for (const chunk of groundingMetadata.groundingChunks) {
      const safeUrl = sanitizeHttpUrl(chunk?.web?.uri);
      if (!safeUrl || seenUrls.has(safeUrl)) continue;
      seenUrls.add(safeUrl);
      const title =
        typeof chunk?.web?.title === 'string' && chunk.web.title.trim()
          ? chunk.web.title.trim()
          : new URL(safeUrl).hostname;
      sources.push({ title, url: safeUrl });
    }
  }

  const webSearchQueries = Array.isArray(groundingMetadata.webSearchQueries)
    ? groundingMetadata.webSearchQueries
        .map((q) => String(q || '').trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const searchSuggestions = [];
  const seenSug = new Set();
  const renderedHtml = String(groundingMetadata?.searchEntryPoint?.renderedContent || '');
  if (renderedHtml) {
    const anchorRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = anchorRegex.exec(renderedHtml)) !== null && searchSuggestions.length < 5) {
      const safeUrl = sanitizeHttpUrl(match[1]);
      const label = match[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      if (safeUrl && label && !seenSug.has(safeUrl)) {
        seenSug.add(safeUrl);
        searchSuggestions.push({ label, url: safeUrl });
      }
    }
  }
  for (const q of webSearchQueries) {
    if (searchSuggestions.length >= 5) break;
    const url = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
    if (!seenSug.has(url)) {
      seenSug.add(url);
      searchSuggestions.push({ label: q, url });
    }
  }

  return { sources, webSearchQueries, searchSuggestions };
}

function buildGeminiPayload({
  prompt,
  mimeType,
  base64,
  useGrounding,
  includeThinking = true,
  includeJsonSchema = true,
  includeMediaResolution = true,
}) {
  const generationConfig = {
    temperature: 0.1,
    maxOutputTokens: 768,
  };
  if (includeJsonSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseJsonSchema = GEMINI_COMPACT_RESPONSE_SCHEMA;
  }
  if (includeThinking) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }
  if (includeMediaResolution) {
    generationConfig.mediaResolution = 'MEDIA_RESOLUTION_MEDIUM';
  }

  const body = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType,
              data: base64,
            },
          },
        ],
      },
    ],
    generationConfig,
  };

  if (useGrounding) {
    body.tools = [{ google_search: {} }];
  }
  return body;
}

function parseRetryAfterMs(headers) {
  if (!headers) return 0;
  let raw = '';
  if (typeof headers.get === 'function') {
    raw = headers.get('retry-after') || '';
  } else if (typeof headers === 'object') {
    raw = headers['retry-after'] || headers['Retry-After'] || '';
  }
  const str = String(raw || '').trim();
  if (!str) return 0;
  const sec = Number(str);
  if (Number.isFinite(sec) && sec > 0) {
    return Math.round(sec * 1000);
  }
  const dateMs = Date.parse(str);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return 0;
}

async function callGeminiOnce({ endpoint, apiKey, payload, timeoutMs, fetchImpl, externalSignal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { response, json, rawText: text };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function fuseMultimodalCandidates(enriched, { visualHits = [], textHits = [] } = {}) {
  if (!enriched || !enriched.isFood) return enriched;
  if (!visualHits.length && !textHits.length) return enriched;

  let current = { ...enriched };
  const vMap = new Map(visualHits.map((h) => [String(h.slug || '').toLowerCase(), h]));

  // Visual RAG Top-1 promotion: rescue uncertain/misaligned predictions without overriding confident (>= 0.88) matches
  if (!current.isMultiDish && current.confidenceScore < 0.88 && visualHits.length > 0) {
    const topV = visualHits[0];
    const secondVSim = visualHits[1]?.similarity || 0;
    const vMargin = topV.similarity - secondVSim;
    const currentVSim = current.matchedSlug ? vMap.get(current.matchedSlug)?.similarity || 0 : 0;
    const inGeminiTop = (current.topCandidates || []).some((c) => c.slug === topV.slug);
    const strongMultiAngle =
      topV.similarity >= 0.82 &&
      (Number(topV.matchedAngles) || 1) >= 2 &&
      vMargin >= 0.03 &&
      topV.similarity - currentVSim >= 0.05 &&
      current.confidenceScore < 0.85;
    const strongHighSim =
      topV.similarity >= 0.86 &&
      vMargin >= 0.04 &&
      topV.similarity - currentVSim >= 0.06 &&
      (inGeminiTop || current.confidenceScore < 0.78);

    if (
      topV.slug &&
      topV.slug !== current.matchedSlug &&
      (strongMultiAngle || strongHighSim)
    ) {
      const promotedDish = getDishBySlug(topV.slug);
      if (promotedDish) {
        const promotedScore = Math.min(0.95, Math.round(Math.max(current.confidenceScore, topV.similarity) * 1000) / 1000);
        current = enrichAnalysisWithCatalog({
          ...current,
          dishName: promotedDish.nameVi,
          englishName: promotedDish.nameEn,
          matchedSlug: promotedDish.slug,
          origin: promotedDish.region,
          confidenceScore: promotedScore,
          confidenceLabel: deriveConfidenceLabel(promotedScore),
          isUncertain: promotedScore < 0.6,
          servingSize: promotedDish.nutrition.servingLabel,
          calories: promotedDish.nutrition.calories,
          proteinG: promotedDish.nutrition.proteinG,
          carbsG: promotedDish.nutrition.carbsG,
          fatG: promotedDish.nutrition.fatG,
          fiberG: promotedDish.nutrition.fiberG,
          ingredients: promotedDish.ingredients,
          recipe: promotedDish.recipe,
          allergens: promotedDish.allergens,
          topCandidates: [
            {
              slug: promotedDish.slug,
              dishName: promotedDish.nameVi,
              score: promotedScore,
              cue: `Đối chiếu ảnh đa góc (${Math.round(topV.similarity * 100)}%)`,
            },
            ...(current.topCandidates || []),
          ],
        });
      }
    }
  }

  // Boost primary confidence slightly when Visual RAG agrees on Top-1
  const primaryV = current.matchedSlug ? vMap.get(current.matchedSlug) : null;
  if (primaryV && primaryV.similarity >= 0.74) {
    current.confidenceScore = Math.min(0.98, Math.round((current.confidenceScore + 0.05) * 1000) / 1000);
    current.confidenceLabel = deriveConfidenceLabel(current.confidenceScore);
    current.isUncertain = current.confidenceScore < 0.6;
  }

  // Build fused Top-3 distinct candidates (Gemini + Visual RAG + 768d Text Embeddings)
  const primaryKey = current.matchedSlug || normalizeVi(current.dishName);
  const runnerUps = new Map();

  const upsertRunnerUp = (slug, dishName, baseScore, cue) => {
    const matched = (slug && getDishBySlug(slug)) || matchDish(slug) || matchDish(dishName);
    const canonSlug = matched ? matched.slug : String(slug || '').trim().toLowerCase();
    const key = canonSlug || normalizeVi(dishName);
    if (!key || key === primaryKey) return;
    const prev = runnerUps.get(key);
    if (!prev) {
      runnerUps.set(key, {
        slug: canonSlug,
        dishName: matched ? matched.nameVi : dishName,
        score: baseScore,
        cue,
      });
    } else {
      prev.score = Math.min(0.92, Math.max(prev.score, baseScore) + 0.10);
      if (!prev.cue && cue) prev.cue = cue;
    }
  };

  for (const cand of current.topCandidates || []) {
    const key = cand.slug || normalizeVi(cand.dishName);
    if (key === primaryKey) continue;
    let s = Number(cand.score) || 0.35;
    const vh = cand.slug ? vMap.get(cand.slug) : null;
    if (vh) s = Math.min(0.92, s + 0.10);
    upsertRunnerUp(cand.slug, cand.dishName, s, cand.cue);
  }

  for (const vh of visualHits) {
    const visualScore = Math.max(0.20, Math.min(0.78, (vh.similarity - 0.50) * 1.4 + (vh.matchedAngles > 1 ? 0.04 : 0)));
    upsertRunnerUp(vh.slug, vh.nameVi, visualScore, `Tương đồng thị giác (${Math.round(vh.similarity * 100)}%)`);
  }

  for (const th of textHits.slice(0, 3)) {
    // Guardrail: never overwrite a confident Gemini Top-1 with an unrelated runner-up from 768d embedding space
    if (th.similarity < 0.30) continue;
    const textScore = Math.max(0.16, Math.min(0.48, th.similarity * 0.68));
    upsertRunnerUp(th.slug, th.nameVi, textScore, th.category || 'Tương đồng đặc trưng');
  }

  const headCand = (current.topCandidates || []).find(
    (c) => (c.slug || normalizeVi(c.dishName)) === primaryKey
  ) || {
    slug: current.matchedSlug || '',
    dishName: current.dishName,
    score: current.confidenceScore,
    cue: primaryV ? `Khớp ảnh tham chiếu (${Math.round(primaryV.similarity * 100)}%)` : 'Nhận diện chính',
  };
  headCand.score = Math.max(headCand.score || 0, current.confidenceScore);

  const sortedRunners = Array.from(runnerUps.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((r) => ({ ...r, score: Math.round(r.score * 1000) / 1000 }));

  current.topCandidates = [headCand, ...sortedRunners];
  const gap = current.topCandidates.length >= 2 ? current.topCandidates[0].score - current.topCandidates[1].score : 1;
  current.needsDisambiguation = current.isUncertain || current.confidenceScore < 0.7 || gap < 0.2;

  return current;
}

function standardizeSuccess({
  provider,
  model,
  backend,
  latencyMs,
  schemaValid,
  schemaWarnings,
  usage,
  estimatedCostUsd,
  grounding,
  visualRagHints,
  imageVector,
  enriched,
}) {
  return {
    ok: true,
    provider,
    model,
    ...(backend ? { backend } : {}),
    latencyMs,
    schemaValid,
    schemaWarnings,
    ...(usage ? { usage } : {}),
    estimatedCostUsd: estimatedCostUsd || 0,
    grounding: grounding || { sources: [], webSearchQueries: [], searchSuggestions: [] },
    visualRagHints: visualRagHints || [],
    imageVector: imageVector || null,
    // Standardized recognition summary fields
    isFood: enriched.isFood,
    nonFoodReason: enriched.nonFoodReason || '',
    dishName: enriched.dishName,
    englishName: enriched.englishName || '',
    matchedSlug: enriched.matchedSlug || '',
    confidenceScore: enriched.confidenceScore,
    topCandidates: enriched.topCandidates || [],
    isMultiDish: Boolean(enriched.isMultiDish),
    items: enriched.items || [],
    result: enriched,
  };
}

function hydrateLocalRawFromCatalog(raw) {
  if (!raw || typeof raw !== 'object' || raw.isFood === false) {
    return raw;
  }

  const matched =
    getDishBySlug(raw.matchedSlug) ||
    matchDish(raw.matchedSlug) ||
    matchDish(raw.dishName) ||
    matchDish(raw.englishName);

  const hydratedItems = Array.isArray(raw.items)
    ? raw.items.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const itemSlug = item.slug || item.matchedSlug || '';
        const itemDish =
          getDishBySlug(itemSlug) ||
          matchDish(itemSlug) ||
          matchDish(item.dishName);
        if (!itemDish) return item;
        const itemCal = Number(item.calories);
        return {
          ...item,
          slug: itemDish.slug,
          matchedSlug: itemDish.slug,
          dishName: item.dishName || itemDish.nameVi,
          servingSize: item.servingSize || itemDish.nutrition?.servingLabel || '1 phần',
          calories: Number.isFinite(itemCal) && itemCal > 0 ? itemCal : itemDish.nutrition?.calories || 0,
          proteinG: Number(item.proteinG) > 0 ? item.proteinG : itemDish.nutrition?.proteinG || 0,
          carbsG: Number(item.carbsG) > 0 ? item.carbsG : itemDish.nutrition?.carbsG || 0,
          fatG: Number(item.fatG) > 0 ? item.fatG : itemDish.nutrition?.fatG || 0,
          fiberG: Number(item.fiberG) > 0 ? item.fiberG : itemDish.nutrition?.fiberG || 0,
        };
      })
    : [];

  if (!matched) {
    return { ...raw, items: hydratedItems };
  }

  const hasCalories = Number.isFinite(Number(raw.calories)) && Number(raw.calories) > 0;
  return {
    ...raw,
    dishName: raw.dishName || matched.nameVi,
    englishName: raw.englishName || matched.nameEn,
    matchedSlug: matched.slug,
    origin: raw.origin || matched.region,
    description: raw.description || matched.description,
    servingSize: raw.servingSize || matched.nutrition?.servingLabel || '1 khẩu phần',
    calories: hasCalories ? raw.calories : matched.nutrition?.calories || 0,
    proteinG: Number(raw.proteinG) > 0 ? raw.proteinG : matched.nutrition?.proteinG || 0,
    carbsG: Number(raw.carbsG) > 0 ? raw.carbsG : matched.nutrition?.carbsG || 0,
    fatG: Number(raw.fatG) > 0 ? raw.fatG : matched.nutrition?.fatG || 0,
    fiberG: Number(raw.fiberG) > 0 ? raw.fiberG : matched.nutrition?.fiberG || 0,
    ingredients: Array.isArray(raw.ingredients) && raw.ingredients.length > 0 ? raw.ingredients : matched.ingredients,
    recipe: raw.recipe || matched.recipe,
    allergens: Array.isArray(raw.allergens) && raw.allergens.length > 0 ? raw.allergens : matched.allergens,
    nutritionSource: raw.nutritionSource || matched.nutrition?.referenceSource,
    items: hydratedItems,
  };
}

async function recognizeWithLocalProvider({
  imageBase64,
  mimeType,
  userHint,
  env,
  fetchImpl,
  signal,
  startedAt,
}) {
  const localRes = await recognizeWithLocalAi({
    imageBase64,
    mimeType,
    userHint,
    env,
    fetchImpl,
    signal,
  });

  if (!localRes.ok) {
    return localRes;
  }

  const hydratedRaw = hydrateLocalRawFromCatalog(localRes.raw);
  const { valid, errors, normalized } = validateAndNormalizeResult(hydratedRaw);
  const enriched = enrichAnalysisWithCatalog(normalized);

  return standardizeSuccess({
    provider: 'local',
    model: localRes.model,
    backend: localRes.backend,
    latencyMs: localRes.latencyMs ?? (Date.now() - startedAt),
    schemaValid: valid,
    schemaWarnings: errors,
    estimatedCostUsd: 0,
    grounding: { sources: [], webSearchQueries: [], searchSuggestions: [] },
    visualRagHints: [],
    enriched,
  });
}

async function recognizeWithGeminiProvider({
  imageBase64,
  mimeType,
  userHint,
  useGrounding,
  useVisualRag,
  canCheckCache,
  semanticCache,
  env,
  fetchImpl,
  signal,
  startedAt,
}) {
  const model = resolveServerModel(env);
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      code: 'MISSING_GEMINI_API_KEY',
      error: `Máy chủ chưa cấu hình GEMINI_API_KEY trong tệp .env. Hãy thêm khóa API hoặc dùng Chế độ Mẫu / Danh mục ${getAllDishes().length} món.`,
    };
  }

  const visualRagEnabled = getVisualRagStatus().ready && useVisualRag !== false;
  const textIndexEnabled = getVectorIndexStatus().ready && useVisualRag !== false;

  const prompt = buildSystemPrompt({ userHint });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const timeoutMs = resolveTimeoutMs(env);
  // Stay safely under client 25s AbortController timeout (8.8s on Netlify 10s sync limit)
  const maxRetryBudgetMs = env.NETLIFY === 'true' ? 8800 : Math.min(timeoutMs, 22000);
  const remainingTimeoutMs = () => Math.max(1000, maxRetryBudgetMs - (Date.now() - startedAt));

  const hasCachedVectors =
    Boolean(semanticCache && canCheckCache) &&
    ((semanticCache.vectorEntries && semanticCache.vectorEntries.size > 0) ||
      (typeof semanticCache.size === 'function' && semanticCache.size() > 0));
  const shouldEmbed = hasCachedVectors || visualRagEnabled || textIndexEnabled;

  const generateAbort = new AbortController();
  const onExternalAbort = () => generateAbort.abort();
  if (signal) {
    if (signal.aborted) generateAbort.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  let semanticHitResolved = null;

  try {
    const embedPromise = shouldEmbed
      ? embedImage(imageBase64, mimeType, {
          apiKey,
          fetchImpl,
          env,
          timeoutMs: PARALLEL_EMBED_TIMEOUT_MS,
        })
          .then((vec) => {
            if (vec && semanticCache && canCheckCache) {
              const semHit = semanticCache.get(vec);
              if (semHit) {
                semanticHitResolved = semHit;
                generateAbort.abort();
              }
            }
            return vec;
          })
          .catch(() => null)
      : Promise.resolve(null);

    const runGenerateFlow = async () => {
      const primaryPayload = buildGeminiPayload({
        prompt,
        mimeType,
        base64: imageBase64,
        useGrounding,
        includeThinking: true,
        includeJsonSchema: true,
      });
      let res = await callGeminiOnce({
        endpoint,
        apiKey,
        payload: primaryPayload,
        timeoutMs: Math.min(timeoutMs, remainingTimeoutMs()),
        fetchImpl,
        externalSignal: generateAbort.signal,
      });

      // Clean fallback if API rejects thinkingConfig, responseJsonSchema, or mediaResolution
      if (!res.response.ok && res.response.status === 400) {
        const errMsg = String(res.json?.error?.message || '').toLowerCase();
        const mentionsThinking = errMsg.includes('thinking') || errMsg.includes('invalid argument');
        const mentionsSchema = errMsg.includes('schema') || errMsg.includes('json') || errMsg.includes('tool');
        const mentionsMedia = errMsg.includes('media') || errMsg.includes('invalid argument');
        if (mentionsThinking || mentionsSchema || mentionsMedia) {
          const fallbackPayload = buildGeminiPayload({
            prompt,
            mimeType,
            base64: imageBase64,
            useGrounding,
            includeThinking: !mentionsThinking,
            includeJsonSchema: !mentionsSchema,
            includeMediaResolution: !mentionsMedia,
          });
          res = await callGeminiOnce({
            endpoint,
            apiKey,
            payload: fallbackPayload,
            timeoutMs: Math.min(timeoutMs, remainingTimeoutMs()),
            fetchImpl,
            externalSignal: generateAbort.signal,
          });
        }
      } else if (!res.response.ok && (res.response.status >= 500 || res.response.status === 429)) {
        // Respect Retry-After with jittered exponential backoff [1500, 3500, 7000]ms inside budget
        for (const baseBackoffMs of RETRY_BACKOFF_SCHEDULE_MS) {
          if (generateAbort.signal.aborted) break;
          const elapsed = Date.now() - startedAt;
          const remainingBudget = maxRetryBudgetMs - elapsed;
          if (remainingBudget < 2500) break;

          const retryAfterMs = parseRetryAfterMs(res.response.headers);
          const jitterMs = Math.floor(Math.random() * 400);
          const delayMs = Math.min(
            Math.max(baseBackoffMs, retryAfterMs) + jitterMs,
            Math.max(500, remainingBudget - 2000)
          );
          await new Promise((r) => setTimeout(r, delayMs));
          if (generateAbort.signal.aborted) break;

          res = await callGeminiOnce({
            endpoint,
            apiKey,
            payload: primaryPayload,
            timeoutMs: Math.min(timeoutMs, remainingTimeoutMs()),
            fetchImpl,
            externalSignal: generateAbort.signal,
          });
          if (res.response.ok || (res.response.status < 500 && res.response.status !== 429)) {
            break;
          }
        }
      }
      return res;
    };

    const [genSettled, embedSettled] = await Promise.allSettled([runGenerateFlow(), embedPromise]);
    const imageVector = embedSettled.status === 'fulfilled' ? embedSettled.value : null;

    if (semanticHitResolved) {
      return {
        ok: true,
        provider: 'gemini',
        model,
        cached: true,
        cacheType: 'semantic',
        similarity: semanticHitResolved.similarity,
        schemaValid: true,
        schemaWarnings: [],
        latencyMs: Date.now() - startedAt,
        estimatedCostUsd: 0,
        result: semanticHitResolved.value.result,
        visualRagHints: semanticHitResolved.value.visualRagHints || [],
        grounding: semanticHitResolved.value.grounding,
      };
    }

    if (genSettled.status === 'rejected') {
      const err = genSettled.reason;
      if (err && err.name === 'AbortError') {
        return {
          ok: false,
          status: 504,
          code: 'UPSTREAM_TIMEOUT',
          error: 'Quá thời gian chờ phản hồi từ Gemini AI. Vui lòng thử lại.',
        };
      }
      return {
        ok: false,
        status: 502,
        code: 'UPSTREAM_NETWORK_ERROR',
        error: `Không thể kết nối máy chủ AI: ${redactSecrets(err?.message || 'Network error', apiKey)}`,
      };
    }

    let attempt = genSettled.value;

    if (!attempt.response.ok) {
      const detail = redactSecrets(attempt.json?.error?.message || '', apiKey);
      if (attempt.response.status === 400) {
        return { ok: false, status: 400, code: 'UPSTREAM_BAD_REQUEST', error: detail || 'Yêu cầu tới Gemini API không hợp lệ.' };
      }
      if (attempt.response.status === 429) {
        return { ok: false, status: 429, code: 'UPSTREAM_RATE_LIMIT', error: 'Đã vượt giới hạn lượt gọi Gemini API (HTTP 429). Vui lòng đợi ít giây.' };
      }
      if (attempt.response.status === 401 || attempt.response.status === 403) {
        return { ok: false, status: 502, code: 'UPSTREAM_AUTH_ERROR', error: 'Khóa GEMINI_API_KEY trên máy chủ không hợp lệ hoặc bị giới hạn.' };
      }
      return {
        ok: false,
        status: 502,
        code: 'UPSTREAM_ERROR',
        error: detail ? `Lỗi Gemini API (HTTP ${attempt.response.status}): ${detail}` : `Lỗi Gemini API (HTTP ${attempt.response.status}).`,
      };
    }

    let candidate = attempt.json?.candidates?.[0];
    let rawText = (candidate?.content?.parts || [])
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();

    let parsedObj = parseJsonFromText(rawText);
    if (!parsedObj && Date.now() - startedAt <= maxRetryBudgetMs - 3000) {
      try {
        const retryPayload = buildGeminiPayload({
          prompt,
          mimeType,
          base64: imageBase64,
          useGrounding,
          includeThinking: true,
          includeJsonSchema: true,
        });
        const retry = await callGeminiOnce({
          endpoint,
          apiKey,
          payload: retryPayload,
          timeoutMs: Math.min(timeoutMs, remainingTimeoutMs()),
          fetchImpl,
          externalSignal: generateAbort.signal,
        });
        if (retry.response.ok) {
          candidate = retry.json?.candidates?.[0];
          rawText = (candidate?.content?.parts || [])
            .map((part) => (typeof part?.text === 'string' ? part.text : ''))
            .join('\n')
            .trim();
          parsedObj = parseJsonFromText(rawText);
          if (parsedObj) attempt = retry;
        }
      } catch {
        // ignore retry failure
      }
    }
    if (!parsedObj) {
      return {
        ok: false,
        status: 502,
        code: 'INVALID_AI_JSON',
        error: 'Phản hồi từ Gemini không đúng định dạng JSON. Vui lòng thử lại.',
      };
    }

    const { valid, errors, normalized } = validateAndNormalizeResult(parsedObj);
    const baseEnriched = enrichAnalysisWithCatalog(normalized);

    const visualRagHints =
      imageVector && visualRagEnabled
        ? searchVisualRag(imageVector, { limit: 5, minSimilarity: 0.62 })
        : [];
    const textEmbeddingHits =
      imageVector && textIndexEnabled
        ? searchSimilarByVector(imageVector, '', 5)
        : [];
    const enriched = fuseMultimodalCandidates(baseEnriched, {
      visualHits: visualRagHints,
      textHits: textEmbeddingHits,
    });

    const grounding = extractGroundingInfo(candidate?.groundingMetadata);

    const usage = attempt.json?.usageMetadata || {};
    const promptTokens = Number(usage.promptTokenCount) || 0;
    const outputTokens = Number(usage.candidatesTokenCount) || 0;
    const estimatedCostUsd =
      Math.round(((promptTokens * INPUT_USD_PER_1M + outputTokens * OUTPUT_USD_PER_1M) / 1_000_000) * 1e7) / 1e7;

    return standardizeSuccess({
      provider: 'gemini',
      model,
      latencyMs: Date.now() - startedAt,
      schemaValid: valid,
      schemaWarnings: errors,
      usage: { promptTokens, outputTokens },
      estimatedCostUsd,
      grounding,
      visualRagHints,
      imageVector,
      enriched,
    });
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function recognizeDish({
  imageBuffer,
  mimeType = 'image/jpeg',
  imageBase64,
  userHint = '',
  useGrounding = false,
  useGeminiFallback = false,
  useVisualRag = true,
  canCheckCache = false,
  semanticCache = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  signal,
  startedAt = Date.now(),
} = {}) {
  const resolvedBase64 = imageBase64 || (Buffer.isBuffer(imageBuffer) ? imageBuffer.toString('base64') : '');
  const provider = getRecognizerProvider(env);
  const hasGeminiKey = Boolean(String(env.GEMINI_API_KEY || '').trim());

  if (provider === 'gemini') {
    return recognizeWithGeminiProvider({
      imageBase64: resolvedBase64,
      mimeType,
      userHint,
      useGrounding,
      useVisualRag,
      canCheckCache,
      semanticCache,
      env,
      fetchImpl,
      signal,
      startedAt,
    });
  }

  // Default: 'local' (and 'hybrid' tries local first)
  const localResult = await recognizeWithLocalProvider({
    imageBase64: resolvedBase64,
    mimeType,
    userHint,
    env,
    fetchImpl,
    signal,
    startedAt,
  });

  if (localResult.ok) {
    // Only escalate to Gemini in explicit hybrid mode on low-confidence results when Gemini key exists
    if (
      provider === 'hybrid' &&
      hasGeminiKey &&
      localResult.isFood &&
      localResult.confidenceScore < 0.6
    ) {
      const geminiResult = await recognizeWithGeminiProvider({
        imageBase64: resolvedBase64,
        mimeType,
        userHint,
        useGrounding,
        useVisualRag,
        canCheckCache,
        semanticCache,
        env,
        fetchImpl,
        signal,
        startedAt,
      });
      if (geminiResult.ok) return geminiResult;
    }
    return localResult;
  }

  // Explicit opt-in fallback to Gemini ONLY when GEMINI_API_KEY is configured
  const allowFallback = (provider === 'hybrid' || useGeminiFallback === true) && hasGeminiKey;
  if (allowFallback) {
    return recognizeWithGeminiProvider({
      imageBase64: resolvedBase64,
      mimeType,
      userHint,
      useGrounding,
      useVisualRag,
      canCheckCache,
      semanticCache,
      env,
      fetchImpl,
      signal,
      startedAt,
    });
  }

  return localResult;
}

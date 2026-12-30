import crypto from 'node:crypto';
import {
  getRateLimitConfig,
  resolveAllowedOrigins,
  resolveServerModel,
  resolveTimeoutMs,
} from './config.mjs';
import {
  createRateLimiter,
  redactSecrets,
  sanitizeHttpUrl,
  validateAnalyzeInput,
  validateOrigin,
} from './security.mjs';
import {
  GEMINI_COMPACT_RESPONSE_SCHEMA,
  deriveConfidenceLabel,
  parseJsonFromText,
  validateAndNormalizeResult,
} from './schema.mjs';
import { buildSystemPrompt } from './prompt.mjs';
import {
  enrichAnalysisWithCatalog,
  findSimilarDishes,
  getAllDishes,
  getDishBySlug,
  matchDish,
  normalizeVi,
} from './catalog.mjs';
import {
  SemanticCache,
  embedImage,
  getVectorIndexStatus,
  getVisualRagStatus,
  searchSimilarByVector,
  searchVisualRag,
} from './embeddings.mjs';

const defaultRateLimiter = createRateLimiter(getRateLimitConfig());
const defaultSemanticCache = new SemanticCache({ threshold: 0.985 });

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

// Estimated Gemini Flash-Lite pricing per 1M tokens (USD) for cost telemetry
const INPUT_USD_PER_1M = 0.10;
const OUTPUT_USD_PER_1M = 0.40;
const RETRY_BACKOFF_SCHEDULE_MS = [1500, 3500, 7000];
const PARALLEL_EMBED_TIMEOUT_MS = 2000;

export function jsonResponse(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: { ...BASE_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  };
}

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

function buildMockDishResponse(sampleSlug, model) {
  const dish =
    (sampleSlug && getDishBySlug(sampleSlug)) ||
    getDishBySlug('pho-bo') ||
    getAllDishes()[0];

  if (!dish) {
    return {
      isFood: true,
      nonFoodReason: '',
      isMultiDish: false,
      dishName: 'Phở Bò Tái Nạm',
      englishName: 'Vietnamese Beef Noodle Soup',
      matchedSlug: 'pho-bo',
      origin: 'Miền Bắc, Việt Nam',
      confidenceScore: 0.94,
      confidenceLabel: 'Cao',
      isUncertain: false,
      needsDisambiguation: false,
      description: 'Phở bò truyền thống nước dùng xương bò ninh thảo mộc.',
      servingSize: '1 tô (~520 g)',
      calories: 460,
      proteinG: 31,
      carbsG: 56,
      fatG: 12,
      fiberG: 3,
      ingredients: [{ name: 'Bánh phở tươi', amount: '160 g' }],
      recipe: {
        prepMinutes: 20,
        cookMinutes: 90,
        difficulty: 'Trung bình',
        steps: ['Ninh xương bò với gừng, hành nướng và quế hồi.', 'Trụng bánh phở, xếp thịt bò và chan nước dùng nóng.'],
        tips: 'Chần xương qua nước sôi trước khi ninh để nước dùng trong.',
      },
      allergens: ['Đậu nành'],
      topCandidates: [{ slug: 'pho-bo', dishName: 'Phở Bò Tái Nạm', score: 0.94, cue: 'Bánh phở dẹt, nước dùng trong' }],
      items: [],
      similarDishes: [],
      mode: 'mock',
      model,
    };
  }

  const similar = findSimilarDishes(dish, 4);
  const topCandidates = [
    {
      slug: dish.slug,
      dishName: dish.nameVi,
      score: 0.93,
      cue: `${dish.category}${dish.noodleType && dish.noodleType !== 'none' ? ', ' + dish.noodleType : ''}`,
    },
    ...similar.slice(0, 2).map((s, idx) => ({
      slug: s.slug,
      dishName: s.nameVi,
      score: idx === 0 ? 0.42 : 0.25,
      cue: (s.matchReasons || []).join(', ') || s.category,
    })),
  ];

  return {
    isFood: true,
    nonFoodReason: '',
    isMultiDish: false,
    dishName: dish.nameVi,
    englishName: dish.nameEn,
    matchedSlug: dish.slug,
    origin: dish.region,
    confidenceScore: 0.93,
    confidenceLabel: 'Cao',
    isUncertain: false,
    needsDisambiguation: false,
    description: dish.description,
    servingSize: dish.nutrition.servingLabel,
    calories: dish.nutrition.calories,
    proteinG: dish.nutrition.proteinG,
    carbsG: dish.nutrition.carbsG,
    fatG: dish.nutrition.fatG,
    fiberG: dish.nutrition.fiberG,
    nutritionSource: dish.nutrition.referenceSource,
    ingredients: dish.ingredients,
    recipe: dish.recipe,
    allergens: dish.allergens,
    topCandidates,
    items: [],
    similarDishes: similar,
    mode: 'mock',
    model,
  };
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

export async function analyzeRequest({
  body,
  headers = {},
  clientIp = 'unknown',
  fetchImpl = globalThis.fetch,
  rateLimiter = defaultRateLimiter,
  semanticCache = defaultSemanticCache,
  env = process.env,
} = {}) {
  const startedAt = Date.now();

  // 1. Origin check
  const originCheck = validateOrigin(headers, resolveAllowedOrigins(env));
  if (!originCheck.ok) {
    return jsonResponse(originCheck.status, {
      error: originCheck.error,
      code: originCheck.code,
    });
  }

  // 2. Rate limit check
  const rl = rateLimiter.check(clientIp);
  if (!rl.allowed) {
    return jsonResponse(
      429,
      {
        error: 'Bạn gửi yêu cầu quá nhanh. Vui lòng đợi ít giây rồi thử lại.',
        code: 'RATE_LIMIT_EXCEEDED',
      },
      { 'Retry-After': String(rl.retryAfterSec) }
    );
  }

  // 3. Input, model override, 4MB payload & magic-bytes validation
  const inputCheck = validateAnalyzeInput(body);
  if (!inputCheck.ok) {
    return jsonResponse(inputCheck.status, {
      error: inputCheck.error,
      code: inputCheck.code,
    });
  }

  const { base64, buffer, mimeType, useGrounding, userHint, sampleSlug, mock } = inputCheck.data;
  const model = resolveServerModel(env);
  const apiKey = String(env.GEMINI_API_KEY || '').trim();

  // 4. Explicit mock mode or offline sample without API key
  if (mock || env.FOODLENS_MOCK === '1' || (!apiKey && sampleSlug)) {
    const mockResult = buildMockDishResponse(sampleSlug, model);
    return jsonResponse(200, {
      ok: true,
      mode: 'mock',
      model,
      cached: false,
      schemaValid: true,
      schemaWarnings: [],
      latencyMs: Date.now() - startedAt,
      estimatedCostUsd: 0,
      result: mockResult,
      visualRagHints: [],
      grounding: { sources: [], webSearchQueries: [], searchSuggestions: [] },
    });
  }

  if (!apiKey) {
    return jsonResponse(503, {
      error: `Máy chủ chưa cấu hình GEMINI_API_KEY trong tệp .env. Hãy thêm khóa API hoặc dùng Chế độ Mẫu / Danh mục ${getAllDishes().length} món.`,
      code: 'MISSING_GEMINI_API_KEY',
    });
  }

  // 5. Exact hash cache lookup (< 0.1ms)
  const imageHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const skipSemanticCache = body?.skipSemanticCache === true;
  const canCheckCache = !useGrounding && !userHint && !skipSemanticCache;
  const visualRagEnabled = getVisualRagStatus().ready && body?.useVisualRag !== false;
  const textIndexEnabled = getVectorIndexStatus().ready && body?.useVisualRag !== false;

  if (canCheckCache) {
    const exactHit = semanticCache.getByHash(imageHash);
    if (exactHit) {
      return jsonResponse(200, {
        ok: true,
        mode: 'live',
        model,
        cached: true,
        cacheType: 'exact',
        schemaValid: true,
        schemaWarnings: [],
        latencyMs: Date.now() - startedAt,
        estimatedCostUsd: 0,
        result: exactHit.result,
        visualRagHints: exactHit.visualRagHints || [],
        grounding: exactHit.grounding,
      });
    }
  }

  // 6. Parallel execution: kick off Gemini generateContent IMMEDIATELY alongside 768d embedImage
  const prompt = buildSystemPrompt({ userHint });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const timeoutMs = resolveTimeoutMs(env);
  // Stay safely under client 25s AbortController timeout (8.8s on Netlify 10s sync limit)
  const maxRetryBudgetMs = env.NETLIFY === 'true' ? 8800 : Math.min(timeoutMs, 22000);
  const remainingTimeoutMs = () => Math.max(1000, maxRetryBudgetMs - (Date.now() - startedAt));

  const hasCachedVectors =
    canCheckCache &&
    ((semanticCache.vectorEntries && semanticCache.vectorEntries.size > 0) ||
      (typeof semanticCache.size === 'function' && semanticCache.size() > 0));
  const shouldEmbed = hasCachedVectors || visualRagEnabled || textIndexEnabled;

  const generateAbort = new AbortController();
  let semanticHitResolved = null;

  const embedPromise = shouldEmbed
    ? embedImage(base64, mimeType, {
        apiKey,
        fetchImpl,
        env,
        timeoutMs: PARALLEL_EMBED_TIMEOUT_MS,
      })
        .then((vec) => {
          if (vec && canCheckCache) {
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
      base64,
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
          base64,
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

  // Return validated semantic cache hit immediately (with schemaValid: true!)
  if (semanticHitResolved) {
    return jsonResponse(200, {
      ok: true,
      mode: 'live',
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
    });
  }

  if (genSettled.status === 'rejected') {
    const err = genSettled.reason;
    if (err && err.name === 'AbortError') {
      return jsonResponse(504, {
        error: 'Quá thời gian chờ phản hồi từ Gemini AI. Vui lòng thử lại.',
        code: 'UPSTREAM_TIMEOUT',
      });
    }
    return jsonResponse(502, {
      error: `Không thể kết nối máy chủ AI: ${redactSecrets(err?.message || 'Network error', apiKey)}`,
      code: 'UPSTREAM_NETWORK_ERROR',
    });
  }

  let attempt = genSettled.value;

  if (!attempt.response.ok) {
    const detail = redactSecrets(attempt.json?.error?.message || '', apiKey);
    if (attempt.response.status === 400) {
      return jsonResponse(400, { error: detail || 'Yêu cầu tới Gemini API không hợp lệ.', code: 'UPSTREAM_BAD_REQUEST' });
    }
    if (attempt.response.status === 429) {
      return jsonResponse(429, { error: 'Đã vượt giới hạn lượt gọi Gemini API (HTTP 429). Vui lòng đợi ít giây.', code: 'UPSTREAM_RATE_LIMIT' });
    }
    if (attempt.response.status === 401 || attempt.response.status === 403) {
      return jsonResponse(502, { error: 'Khóa GEMINI_API_KEY trên máy chủ không hợp lệ hoặc bị giới hạn.', code: 'UPSTREAM_AUTH_ERROR' });
    }
    return jsonResponse(502, {
      error: detail ? `Lỗi Gemini API (HTTP ${attempt.response.status}): ${detail}` : `Lỗi Gemini API (HTTP ${attempt.response.status}).`,
      code: 'UPSTREAM_ERROR',
    });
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
        base64,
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
    return jsonResponse(502, {
      error: 'Phản hồi từ Gemini không đúng định dạng JSON. Vui lòng thử lại.',
      code: 'INVALID_AI_JSON',
    });
  }

  const { valid, errors, normalized } = validateAndNormalizeResult(parsedObj);
  const baseEnriched = enrichAnalysisWithCatalog(normalized);

  // 7. Post-generation Multimodal Reranking (Visual RAG + 768d Text Embeddings in < 1ms)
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

  if (canCheckCache && enriched.isFood) {
    semanticCache.setByHash(imageHash, { result: enriched, grounding, visualRagHints });
    // Only populate cross-image semantic vector cache with high-confidence, unambiguous hits
    if (
      imageVector &&
      enriched.confidenceScore >= 0.85 &&
      !enriched.needsDisambiguation &&
      !enriched.isUncertain
    ) {
      semanticCache.set(imageVector, { result: enriched, grounding, visualRagHints });
    }
  }

  return jsonResponse(200, {
    ok: true,
    mode: 'live',
    model,
    cached: false,
    schemaValid: valid,
    schemaWarnings: errors,
    latencyMs: Date.now() - startedAt,
    usage: { promptTokens, outputTokens },
    estimatedCostUsd,
    result: enriched,
    visualRagHints,
    grounding,
  });
}

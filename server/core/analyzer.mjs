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
  DISH_RESPONSE_JSON_SCHEMA,
  parseJsonFromText,
  validateAndNormalizeResult,
} from './schema.mjs';
import { buildSystemPrompt } from './prompt.mjs';
import {
  enrichAnalysisWithCatalog,
  findSimilarDishes,
  getAllDishes,
  getDishBySlug,
} from './catalog.mjs';
import {
  SemanticCache,
  embedImage,
  getVisualRagStatus,
  searchVisualRag,
} from './embeddings.mjs';

const defaultRateLimiter = createRateLimiter(getRateLimitConfig());
const defaultSemanticCache = new SemanticCache();

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

// Estimated Gemini Flash-Lite pricing per 1M tokens (USD) for cost telemetry
const INPUT_USD_PER_1M = 0.10;
const OUTPUT_USD_PER_1M = 0.40;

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

  // Safely parse search suggestions without passing raw HTML to client innerHTML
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
    temperature: 0.2,
  };
  if (includeJsonSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseJsonSchema = DISH_RESPONSE_JSON_SCHEMA;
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

async function callGeminiOnce({ endpoint, apiKey, payload, timeoutMs, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
  }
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
      latencyMs: Date.now() - startedAt,
      estimatedCostUsd: 0,
      result: mockResult,
      visualRagHints: [],
      grounding: { sources: [], webSearchQueries: [], searchSuggestions: [] },
    });
  }

  if (!apiKey) {
    return jsonResponse(503, {
      error: 'Máy chủ chưa cấu hình GEMINI_API_KEY trong tệp .env. Hãy thêm khóa API hoặc dùng Chế độ Mẫu / Danh mục 50 món.',
      code: 'MISSING_GEMINI_API_KEY',
    });
  }

  // 5. Semantic / exact cache lookup & optional multi-angle Visual RAG
  const imageHash = crypto.createHash('sha256').update(buffer).digest('hex');
  let imageVector = null;
  const skipSemanticCache = body?.skipSemanticCache === true;
  const canCheckCache = !useGrounding && !userHint && !skipSemanticCache;
  const visualRagEnabled = getVisualRagStatus().ready && body?.useVisualRag !== false;

  if (canCheckCache) {
    const exactHit = semanticCache.getByHash(imageHash);
    if (exactHit) {
      return jsonResponse(200, {
        ok: true,
        mode: 'live',
        model,
        cached: true,
        cacheType: 'exact',
        latencyMs: Date.now() - startedAt,
        estimatedCostUsd: 0,
        result: exactHit.result,
        visualRagHints: exactHit.visualRagHints || [],
        grounding: exactHit.grounding,
      });
    }
  }

  const shouldEmbedForCache = canCheckCache && typeof semanticCache.size === 'function' && semanticCache.size() > 0;
  if (shouldEmbedForCache || visualRagEnabled) {
    imageVector = await embedImage(base64, mimeType, { apiKey, fetchImpl, env }).catch(() => null);
  }

  if (canCheckCache && imageVector) {
    const semHit = semanticCache.get(imageVector);
    if (semHit) {
      return jsonResponse(200, {
        ok: true,
        mode: 'live',
        model,
        cached: true,
        cacheType: 'semantic',
        similarity: semHit.similarity,
        latencyMs: Date.now() - startedAt,
        estimatedCostUsd: 0,
        result: semHit.value.result,
        visualRagHints: semHit.value.visualRagHints || [],
        grounding: semHit.value.grounding,
      });
    }
  }

  const visualRagHints =
    imageVector && visualRagEnabled
      ? searchVisualRag(imageVector, { limit: 3, minSimilarity: 0.68 })
      : [];

  // 6. Live Gemini REST generateContent call
  const catalogSlugs = getAllDishes().map((d) => d.slug);
  const prompt = buildSystemPrompt({
    catalogSlugs,
    userHint,
    visualRagCandidates: visualRagHints,
  });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const timeoutMs = resolveTimeoutMs(env);

  let attempt;
  try {
    const primaryPayload = buildGeminiPayload({
      prompt,
      mimeType,
      base64,
      useGrounding,
      includeThinking: true,
      includeJsonSchema: true,
    });
    attempt = await callGeminiOnce({ endpoint, apiKey, payload: primaryPayload, timeoutMs, fetchImpl });

    // Clean fallback if API rejects thinkingConfig, responseJsonSchema, or mediaResolution
    if (!attempt.response.ok && attempt.response.status === 400) {
      const errMsg = String(attempt.json?.error?.message || '').toLowerCase();
      const mentionsThinking = errMsg.includes('thinking');
      const mentionsSchema = errMsg.includes('schema') || errMsg.includes('json') || errMsg.includes('tool');
      const mentionsMedia = errMsg.includes('media');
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
        attempt = await callGeminiOnce({ endpoint, apiKey, payload: fallbackPayload, timeoutMs, fetchImpl });
      }
    } else if (!attempt.response.ok && (attempt.response.status >= 500 || attempt.response.status === 429)) {
      // Up to 2 retries with backoff on transient upstream 5xx / 429 demand spikes
      for (const delayMs of [800, 1800]) {
        await new Promise((r) => setTimeout(r, delayMs));
        attempt = await callGeminiOnce({ endpoint, apiKey, payload: primaryPayload, timeoutMs, fetchImpl });
        if (attempt.response.ok || (attempt.response.status < 500 && attempt.response.status !== 429)) {
          break;
        }
      }
    }
  } catch (err) {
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
  if (!parsedObj) {
    // Single retry if upstream returned truncated/non-JSON response
    try {
      const retryPayload = buildGeminiPayload({
        prompt,
        mimeType,
        base64,
        useGrounding,
        includeThinking: true,
        includeJsonSchema: true,
      });
      const retry = await callGeminiOnce({ endpoint, apiKey, payload: retryPayload, timeoutMs, fetchImpl });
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
  const enriched = enrichAnalysisWithCatalog(normalized);
  const grounding = extractGroundingInfo(candidate?.groundingMetadata);

  const usage = attempt.json?.usageMetadata || {};
  const promptTokens = Number(usage.promptTokenCount) || 0;
  const outputTokens = Number(usage.candidatesTokenCount) || 0;
  const estimatedCostUsd =
    Math.round(((promptTokens * INPUT_USD_PER_1M + outputTokens * OUTPUT_USD_PER_1M) / 1_000_000) * 1e7) / 1e7;

  if (canCheckCache && enriched.isFood) {
    semanticCache.setByHash(imageHash, { result: enriched, grounding, visualRagHints });
    if (imageVector) {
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

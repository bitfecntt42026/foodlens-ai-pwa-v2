import crypto from 'node:crypto';
import {
  getRateLimitConfig,
  getRecognizerProvider,
  resolveAllowedOrigins,
  resolveServerModel,
} from './config.mjs';
import {
  createRateLimiter,
  validateAnalyzeInput,
  validateOrigin,
} from './security.mjs';
import {
  findSimilarDishes,
  getAllDishes,
  getDishBySlug,
} from './catalog.mjs';
import { SemanticCache } from './embeddings.mjs';
import {
  extractGroundingInfo,
  fuseMultimodalCandidates,
  recognizeDish,
} from './recognizer.mjs';

export { extractGroundingInfo, fuseMultimodalCandidates };

const defaultRateLimiter = createRateLimiter(getRateLimitConfig());
const defaultSemanticCache = new SemanticCache({ threshold: 0.985 });

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function jsonResponse(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: { ...BASE_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  };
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
  const provider = getRecognizerProvider(env);
  const geminiModel = resolveServerModel(env);
  const apiKey = String(env.GEMINI_API_KEY || '').trim();

  // 4. Explicit mock mode or offline sample without Gemini key in gemini mode
  if (mock || env.FOODLENS_MOCK === '1' || (provider === 'gemini' && !apiKey && sampleSlug)) {
    const mockResult = buildMockDishResponse(sampleSlug, provider === 'local' ? 'local-mock' : geminiModel);
    return jsonResponse(200, {
      ok: true,
      mode: 'mock',
      provider,
      model: mockResult.model,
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

  if (provider === 'gemini' && !apiKey) {
    return jsonResponse(503, {
      error: `Máy chủ chưa cấu hình GEMINI_API_KEY trong tệp .env. Hãy thêm khóa API hoặc dùng Chế độ Mẫu / Danh mục ${getAllDishes().length} món.`,
      code: 'MISSING_GEMINI_API_KEY',
    });
  }

  // Reject grounding requests clearly when running pure local mode without Gemini fallback
  const useGeminiFallback = body?.useGeminiFallback === true;
  if (useGrounding && provider === 'local' && !(useGeminiFallback && apiKey)) {
    return jsonResponse(400, {
      error: 'Tra cứu Google Search chỉ khả dụng khi bật chế độ Gemini hoặc Hybrid có GEMINI_API_KEY. Ứng dụng đang chạy Local AI ngoại tuyến.',
      code: 'GROUNDING_UNAVAILABLE_LOCAL',
    });
  }

  // 5. Exact hash cache lookup (< 0.1ms)
  const imageHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const skipSemanticCache = body?.skipSemanticCache === true;
  const canCheckCache = !useGrounding && !userHint && !skipSemanticCache;

  if (canCheckCache) {
    const exactHit = semanticCache.getByHash(imageHash);
    if (exactHit) {
      return jsonResponse(200, {
        ok: true,
        mode: 'live',
        provider: exactHit.provider || provider,
        model: exactHit.model || (provider === 'local' ? 'local-ai' : geminiModel),
        cached: true,
        cacheType: 'exact',
        schemaValid: true,
        schemaWarnings: [],
        latencyMs: Date.now() - startedAt,
        estimatedCostUsd: 0,
        result: exactHit.result,
        visualRagHints: exactHit.visualRagHints || [],
        grounding: exactHit.grounding || { sources: [], webSearchQueries: [], searchSuggestions: [] },
      });
    }
  }

  // 6. Delegate recognition to provider-agnostic recognizer (default: local)
  const recognition = await recognizeDish({
    imageBuffer: buffer,
    imageBase64: base64,
    mimeType,
    userHint,
    useGrounding,
    useGeminiFallback,
    useVisualRag: body?.useVisualRag !== false,
    canCheckCache,
    semanticCache,
    env,
    fetchImpl,
    startedAt,
  });

  if (!recognition.ok) {
    return jsonResponse(recognition.status || 502, {
      error: recognition.error || 'Không thể nhận diện ảnh lúc này.',
      code: recognition.code || 'RECOGNITION_ERROR',
    });
  }

  if (recognition.cached && recognition.cacheType === 'semantic') {
    return jsonResponse(200, {
      ok: true,
      mode: 'live',
      provider: recognition.provider || 'gemini',
      model: recognition.model,
      cached: true,
      cacheType: 'semantic',
      similarity: recognition.similarity,
      schemaValid: true,
      schemaWarnings: [],
      latencyMs: Date.now() - startedAt,
      estimatedCostUsd: 0,
      result: recognition.result,
      visualRagHints: recognition.visualRagHints || [],
      grounding: recognition.grounding || { sources: [], webSearchQueries: [], searchSuggestions: [] },
    });
  }

  const enriched = recognition.result;
  const grounding = recognition.grounding || { sources: [], webSearchQueries: [], searchSuggestions: [] };
  const visualRagHints = recognition.visualRagHints || [];

  if (canCheckCache && enriched?.isFood) {
    semanticCache.setByHash(imageHash, {
      result: enriched,
      grounding,
      visualRagHints,
      provider: recognition.provider,
      model: recognition.model,
    });
    // Only populate cross-image semantic vector cache with high-confidence, unambiguous hits
    if (
      recognition.imageVector &&
      enriched.confidenceScore >= 0.85 &&
      !enriched.needsDisambiguation &&
      !enriched.isUncertain
    ) {
      semanticCache.set(recognition.imageVector, {
        result: enriched,
        grounding,
        visualRagHints,
      });
    }
  }

  return jsonResponse(200, {
    ok: true,
    mode: 'live',
    provider: recognition.provider,
    model: recognition.model,
    ...(recognition.backend ? { backend: recognition.backend } : {}),
    cached: false,
    schemaValid: recognition.schemaValid,
    schemaWarnings: recognition.schemaWarnings || [],
    latencyMs: recognition.latencyMs ?? (Date.now() - startedAt),
    ...(recognition.usage ? { usage: recognition.usage } : {}),
    estimatedCostUsd: recognition.estimatedCostUsd || 0,
    result: enriched,
    visualRagHints,
    grounding,
  });
}

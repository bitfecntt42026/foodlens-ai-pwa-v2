export const DISH_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    isFood: { type: 'boolean' },
    nonFoodReason: { type: 'string' },
    isMultiDish: { type: 'boolean' },
    dishName: { type: 'string' },
    englishName: { type: 'string' },
    matchedSlug: { type: 'string' },
    origin: { type: 'string' },
    confidenceScore: { type: 'number', minimum: 0, maximum: 1 },
    confidenceLabel: { type: 'string', enum: ['Cao', 'Trung bình', 'Thấp'] },
    description: { type: 'string' },
    servingSize: { type: 'string' },
    calories: { type: 'number', minimum: 0 },
    proteinG: { type: 'number', minimum: 0 },
    carbsG: { type: 'number', minimum: 0 },
    fatG: { type: 'number', minimum: 0 },
    fiberG: { type: 'number', minimum: 0 },
    ingredients: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          amount: { type: 'string' },
        },
        required: ['name', 'amount'],
      },
    },
    recipe: {
      type: 'object',
      properties: {
        prepMinutes: { type: 'number', minimum: 0 },
        cookMinutes: { type: 'number', minimum: 0 },
        difficulty: { type: 'string', enum: ['Dễ', 'Trung bình', 'Khó'] },
        steps: { type: 'array', items: { type: 'string' } },
        tips: { type: 'string' },
      },
      required: ['prepMinutes', 'cookMinutes', 'difficulty', 'steps', 'tips'],
    },
    allergens: { type: 'array', items: { type: 'string' } },
    topCandidates: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          slug: { type: 'string' },
          dishName: { type: 'string' },
          score: { type: 'number', minimum: 0, maximum: 1 },
          cue: { type: 'string' },
        },
        required: ['slug', 'dishName', 'score', 'cue'],
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          dishName: { type: 'string' },
          slug: { type: 'string' },
          servingSize: { type: 'string' },
          calories: { type: 'number', minimum: 0 },
          proteinG: { type: 'number', minimum: 0 },
          carbsG: { type: 'number', minimum: 0 },
          fatG: { type: 'number', minimum: 0 },
          fiberG: { type: 'number', minimum: 0 },
        },
        required: ['dishName', 'slug', 'servingSize', 'calories', 'proteinG', 'carbsG', 'fatG', 'fiberG'],
      },
    },
  },
  required: [
    'isFood',
    'nonFoodReason',
    'isMultiDish',
    'dishName',
    'englishName',
    'matchedSlug',
    'origin',
    'confidenceScore',
    'confidenceLabel',
    'description',
    'servingSize',
    'calories',
    'proteinG',
    'carbsG',
    'fatG',
    'fiberG',
    'ingredients',
    'recipe',
    'allergens',
    'topCandidates',
    'items',
  ],
};

// Lean live inference schema: cuts ~200 boilerplate tokens (recipe/allergens/slugs enriched server-side in <1ms)
export const GEMINI_COMPACT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isFood: { type: 'boolean' },
    nonFoodReason: { type: 'string' },
    isMultiDish: { type: 'boolean' },
    dishName: { type: 'string' },
    englishName: { type: 'string' },
    origin: { type: 'string' },
    confidenceScore: { type: 'number', minimum: 0, maximum: 1 },
    description: { type: 'string' },
    servingSize: { type: 'string' },
    calories: { type: 'number', minimum: 0 },
    proteinG: { type: 'number', minimum: 0 },
    carbsG: { type: 'number', minimum: 0 },
    fatG: { type: 'number', minimum: 0 },
    fiberG: { type: 'number', minimum: 0 },
    ingredients: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          amount: { type: 'string' },
        },
        required: ['name', 'amount'],
      },
    },
    topCandidates: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          dishName: { type: 'string' },
          score: { type: 'number', minimum: 0, maximum: 1 },
          cue: { type: 'string' },
        },
        required: ['dishName', 'score', 'cue'],
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          dishName: { type: 'string' },
          servingSize: { type: 'string' },
          calories: { type: 'number', minimum: 0 },
          proteinG: { type: 'number', minimum: 0 },
          carbsG: { type: 'number', minimum: 0 },
          fatG: { type: 'number', minimum: 0 },
          fiberG: { type: 'number', minimum: 0 },
        },
        required: ['dishName', 'servingSize', 'calories', 'proteinG', 'carbsG', 'fatG', 'fiberG'],
      },
    },
  },
  required: [
    'isFood',
    'nonFoodReason',
    'isMultiDish',
    'dishName',
    'englishName',
    'origin',
    'confidenceScore',
    'description',
    'servingSize',
    'calories',
    'proteinG',
    'carbsG',
    'fatG',
    'fiberG',
    'ingredients',
    'topCandidates',
    'items',
  ],
};

function toNonNegNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
}

function clampUnit(val, fallback = 0.5) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, Math.round(n * 1000) / 1000));
}

export function deriveConfidenceLabel(score) {
  if (score >= 0.8) return 'Cao';
  if (score >= 0.55) return 'Trung bình';
  return 'Thấp';
}

export function parseJsonFromText(rawText) {
  let cleaned = String(rawText || '').trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) cleaned = fenceMatch[1].trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function validateAndNormalizeResult(rawObj) {
  const errors = [];
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
    return { valid: false, errors: ['Result is not a JSON object'], normalized: null };
  }

  if (typeof rawObj.isFood !== 'boolean') {
    errors.push('Missing boolean isFood');
  }
  const isFood = rawObj.isFood !== false;

  if (!isFood) {
    const nonFoodReason =
      String(rawObj.nonFoodReason || rawObj.description || '').trim() ||
      'Ảnh không chứa món ăn hoặc đồ uống có thể nhận diện.';
    const nonFoodScore = clampUnit(rawObj.confidenceScore, 0.95);
    return {
      valid: errors.length === 0,
      errors,
      normalized: {
        isFood: false,
        nonFoodReason,
        isMultiDish: false,
        dishName: 'Không phát hiện món ăn',
        englishName: 'Non-food image',
        matchedSlug: '',
        origin: '',
        confidenceScore: nonFoodScore,
        confidenceLabel: deriveConfidenceLabel(nonFoodScore),
        isUncertain: false,
        needsDisambiguation: false,
        description: nonFoodReason,
        servingSize: '',
        calories: 0,
        proteinG: 0,
        carbsG: 0,
        fatG: 0,
        fiberG: 0,
        ingredients: [],
        recipe: null,
        allergens: [],
        topCandidates: [],
        items: [],
        similarDishes: [],
      },
    };
  }

  const dishName = String(rawObj.dishName || '').trim();
  if (!dishName) errors.push('Missing dishName for food image');

  const confidenceScore = clampUnit(rawObj.confidenceScore, 0.72);
  const confidenceLabel = ['Cao', 'Trung bình', 'Thấp'].includes(rawObj.confidenceLabel)
    ? rawObj.confidenceLabel
    : deriveConfidenceLabel(confidenceScore);
  const isUncertain = confidenceScore < 0.6;

  const topCandidates = Array.isArray(rawObj.topCandidates)
    ? rawObj.topCandidates
        .slice(0, 4)
        .map((c) => ({
          slug: String(c?.slug || '').trim().toLowerCase(),
          dishName: String(c?.dishName || '').trim(),
          score: clampUnit(c?.score, 0.5),
          cue: String(c?.cue || '').trim(),
        }))
        .filter((c) => c.dishName)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
    : [];

  const gap =
    topCandidates.length >= 2
      ? topCandidates[0].score - topCandidates[1].score
      : 1;
  const needsDisambiguation = isUncertain || confidenceScore < 0.7 || gap < 0.2;

  const ingredients = Array.isArray(rawObj.ingredients)
    ? rawObj.ingredients
        .slice(0, 16)
        .map((it) =>
          typeof it === 'string'
            ? { name: it.trim(), amount: '' }
            : { name: String(it?.name || '').trim(), amount: String(it?.amount || '').trim() }
        )
        .filter((it) => it.name)
    : [];

  const rawRecipe = rawObj.recipe && typeof rawObj.recipe === 'object' ? rawObj.recipe : null;
  const recipeSteps = Array.isArray(rawRecipe?.steps)
    ? rawRecipe.steps.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 10)
    : [];
  const recipe = recipeSteps.length
    ? {
        prepMinutes: toNonNegNumber(rawRecipe.prepMinutes, 15),
        cookMinutes: toNonNegNumber(rawRecipe.cookMinutes, 25),
        difficulty: ['Dễ', 'Trung bình', 'Khó'].includes(rawRecipe.difficulty)
          ? rawRecipe.difficulty
          : 'Trung bình',
        steps: recipeSteps,
        tips: String(rawRecipe.tips || '').trim(),
      }
    : null;

  const allergens = Array.isArray(rawObj.allergens)
    ? rawObj.allergens.map((a) => String(a || '').trim()).filter(Boolean).slice(0, 10)
    : [];

  const items = Array.isArray(rawObj.items)
    ? rawObj.items
        .slice(0, 8)
        .map((it) => ({
          dishName: String(it?.dishName || '').trim(),
          slug: String(it?.slug || '').trim().toLowerCase(),
          servingSize: String(it?.servingSize || '1 phần').trim(),
          calories: toNonNegNumber(it?.calories, 0),
          proteinG: toNonNegNumber(it?.proteinG, 0),
          carbsG: toNonNegNumber(it?.carbsG, 0),
          fatG: toNonNegNumber(it?.fatG, 0),
          fiberG: toNonNegNumber(it?.fiberG, 0),
        }))
        .filter((it) => it.dishName)
    : [];

  const isMultiDish = Boolean(rawObj.isMultiDish) && items.length > 1;
  const sumItems = (field) => items.reduce((acc, it) => acc + (it[field] || 0), 0);

  const normalized = {
    isFood: true,
    nonFoodReason: '',
    isMultiDish,
    dishName: dishName || 'Món ăn chưa rõ tên',
    englishName: String(rawObj.englishName || '').trim(),
    matchedSlug: String(rawObj.matchedSlug || '').trim().toLowerCase(),
    origin: String(rawObj.origin || 'Việt Nam').trim(),
    confidenceScore,
    confidenceLabel,
    isUncertain,
    needsDisambiguation,
    description: String(rawObj.description || '').trim(),
    servingSize: String(rawObj.servingSize || '1 khẩu phần ước tính').trim(),
    calories: isMultiDish && sumItems('calories') > 0 ? sumItems('calories') : toNonNegNumber(rawObj.calories, 0),
    proteinG: isMultiDish && sumItems('proteinG') > 0 ? sumItems('proteinG') : toNonNegNumber(rawObj.proteinG, 0),
    carbsG: isMultiDish && sumItems('carbsG') > 0 ? sumItems('carbsG') : toNonNegNumber(rawObj.carbsG, 0),
    fatG: isMultiDish && sumItems('fatG') > 0 ? sumItems('fatG') : toNonNegNumber(rawObj.fatG, 0),
    fiberG: isMultiDish && sumItems('fiberG') > 0 ? sumItems('fiberG') : toNonNegNumber(rawObj.fiberG, 0),
    ingredients,
    recipe,
    allergens,
    topCandidates,
    items: isMultiDish ? items : [],
    similarDishes: [],
  };

  return { valid: errors.length === 0, errors, normalized };
}

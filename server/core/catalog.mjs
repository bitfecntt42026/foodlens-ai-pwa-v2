import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './config.mjs';

const DATA_PATH = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json');
const DEFAULT_NUTRITION_SOURCE = 'Ước tính tham chiếu theo Bảng TPTPVN 2017 / USDA FDC';

let cachedDishes = null;
let slugMap = null;
let normalizedIndex = null;

export function normalizeVi(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenizeNormalized(str) {
  const norm = normalizeVi(str);
  return norm ? norm.split(' ').filter((t) => t.length >= 2) : [];
}

function getIngredientTokens(ingredients) {
  const tokens = new Set();
  if (!Array.isArray(ingredients)) return tokens;
  for (const item of ingredients) {
    const name = typeof item === 'string' ? item : item?.name;
    for (const tok of tokenizeNormalized(name)) {
      tokens.add(tok);
    }
  }
  return tokens;
}

function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const val of setA) {
    if (setB.has(val)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function ensureLoaded() {
  if (cachedDishes) return;
  const raw = fs.readFileSync(DATA_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  cachedDishes = Array.isArray(parsed) ? parsed : [];
  slugMap = new Map();
  normalizedIndex = [];

  for (const dish of cachedDishes) {
    if (!dish || typeof dish.slug !== 'string') continue;
    slugMap.set(dish.slug.toLowerCase(), dish);

    const exactKeys = new Set();
    for (const key of [dish.slug, dish.nameVi, dish.nameEn, ...(dish.aliases || [])]) {
      const norm = normalizeVi(key);
      if (norm) exactKeys.add(norm);
    }

    const searchBlob = normalizeVi(
      [
        dish.slug,
        dish.nameVi,
        dish.nameEn,
        ...(dish.aliases || []),
        dish.region,
        dish.category,
        ...(dish.culinaryTags || []),
        ...(dish.ingredients || []).map((i) => i?.name || ''),
      ].join(' ')
    );

    normalizedIndex.push({
      dish,
      exactKeys,
      searchBlob,
      tagSet: new Set((dish.culinaryTags || []).map((t) => normalizeVi(t)).filter(Boolean)),
      ingredientTokens: getIngredientTokens(dish.ingredients),
    });
  }
}

export function getAllDishes() {
  ensureLoaded();
  return cachedDishes;
}

export function getDishBySlug(slug) {
  ensureLoaded();
  const key = String(slug || '').trim().toLowerCase();
  return key ? slugMap.get(key) || null : null;
}

export function searchDishes(query = '', category = '') {
  ensureLoaded();
  const normQuery = normalizeVi(query);
  const queryTokens = normQuery ? normQuery.split(' ') : [];
  const normCat = String(category || '').trim().toLowerCase();

  return normalizedIndex
    .filter(({ dish, searchBlob }) => {
      if (normCat && normCat !== 'all' && dish.category !== normCat) {
        return false;
      }
      if (!queryTokens.length) return true;
      return queryTokens.every((tok) => searchBlob.includes(tok));
    })
    .map(({ dish }) => dish);
}

export function matchDish(nameOrSlug) {
  ensureLoaded();
  const raw = String(nameOrSlug || '').trim();
  if (!raw) return null;

  const bySlug = getDishBySlug(raw);
  if (bySlug) return bySlug;

  const norm = normalizeVi(raw);
  if (!norm) return null;

  // 1. Exact match on normalized slug, Vietnamese name, English name, or alias
  for (const entry of normalizedIndex) {
    if (entry.exactKeys.has(norm)) {
      return entry.dish;
    }
  }

  // 2. Best substring / token containment match (e.g. "Phở bò tái nạm đặc biệt" -> "pho-bo")
  let bestDish = null;
  let bestScore = 0;
  const inputTokens = new Set(norm.split(' ').filter(Boolean));

  for (const entry of normalizedIndex) {
    for (const key of entry.exactKeys) {
      if (key.length < 3) continue;
      let score = 0;
      if (norm.includes(key)) {
        // Prefer longer, more specific key match
        score = 0.7 + Math.min(0.29, key.length / (norm.length + 10));
      } else if (key.includes(norm) && norm.length >= 4) {
        score = 0.6 + Math.min(0.25, norm.length / (key.length + 10));
      } else {
        const keyTokens = new Set(key.split(' ').filter(Boolean));
        const j = jaccard(inputTokens, keyTokens);
        if (j >= 0.6) score = j * 0.75;
      }
      if (score > bestScore) {
        bestScore = score;
        bestDish = entry.dish;
      }
    }
  }

  return bestScore >= 0.6 ? bestDish : null;
}

export function findSimilarDishes(source, limit = 4) {
  ensureLoaded();
  if (!source || typeof source !== 'object') return [];

  const maxItems = Math.max(1, Number(limit) || 4);
  const sourceSlug = String(source.slug || source.matchedSlug || '').trim().toLowerCase();
  const sourceCat = String(source.category || '').trim().toLowerCase();
  const sourceNoodle = String(source.noodleType || 'none').trim().toLowerCase();
  const sourceBroth = String(source.brothType || 'none').trim().toLowerCase();
  const sourceTags = new Set(
    (Array.isArray(source.culinaryTags) ? source.culinaryTags : [])
      .map((t) => normalizeVi(t))
      .filter(Boolean)
  );
  const sourceIngTokens = getIngredientTokens(source.ingredients);

  const scored = [];

  for (const entry of normalizedIndex) {
    const cand = entry.dish;
    if (sourceSlug && cand.slug.toLowerCase() === sourceSlug) continue;

    let score = 0;
    const matchReasons = [];

    if (sourceCat && cand.category === sourceCat) {
      score += 0.30;
      matchReasons.push('Cùng nhóm món');
    }

    if (
      sourceNoodle &&
      sourceNoodle !== 'none' &&
      cand.noodleType &&
      cand.noodleType !== 'none' &&
      cand.noodleType === sourceNoodle
    ) {
      score += 0.20;
      matchReasons.push('Cùng kiểu sợi');
    }

    if (
      sourceBroth &&
      sourceBroth !== 'none' &&
      cand.brothType &&
      cand.brothType !== 'none' &&
      cand.brothType === sourceBroth
    ) {
      score += 0.20;
      matchReasons.push('Cùng kiểu nước dùng');
    }

    const tagSim = jaccard(sourceTags, entry.tagSet);
    if (tagSim > 0) {
      score += 0.20 * tagSim;
      if (tagSim >= 0.2) matchReasons.push('Phong vị tương đồng');
    }

    const ingSim = jaccard(sourceIngTokens, entry.ingredientTokens);
    if (ingSim > 0) {
      score += 0.10 * ingSim;
      if (ingSim >= 0.15) matchReasons.push('Nguyên liệu gần gũi');
    }

    scored.push({
      slug: cand.slug,
      nameVi: cand.nameVi,
      nameEn: cand.nameEn,
      region: cand.region,
      category: cand.category,
      calories: cand.nutrition.calories,
      servingLabel: cand.nutrition.servingLabel,
      similarityScore: Math.round(score * 1000) / 1000,
      matchReasons,
    });
  }

  scored.sort((a, b) => {
    if (b.similarityScore !== a.similarityScore) {
      return b.similarityScore - a.similarityScore;
    }
    return a.slug.localeCompare(b.slug);
  });

  return scored.slice(0, maxItems);
}

export function enrichAnalysisWithCatalog(normalizedResult) {
  if (!normalizedResult || typeof normalizedResult !== 'object') {
    return normalizedResult;
  }

  if (!normalizedResult.isFood) {
    return {
      ...normalizedResult,
      similarDishes: [],
    };
  }

  const matched =
    getDishBySlug(normalizedResult.matchedSlug) ||
    matchDish(normalizedResult.matchedSlug) ||
    matchDish(normalizedResult.dishName) ||
    matchDish(normalizedResult.englishName);

  const hasIngredients =
    Array.isArray(normalizedResult.ingredients) && normalizedResult.ingredients.length > 0;
  const hasRecipe =
    Boolean(normalizedResult.recipe) &&
    Array.isArray(normalizedResult.recipe.steps) &&
    normalizedResult.recipe.steps.length > 0;
  const hasAllergens =
    Array.isArray(normalizedResult.allergens) && normalizedResult.allergens.length > 0;

  const topCandidates = Array.isArray(normalizedResult.topCandidates)
    ? normalizedResult.topCandidates.map((cand) => {
        const matchedCand =
          getDishBySlug(cand.slug) ||
          matchDish(cand.slug) ||
          matchDish(cand.dishName);
        return matchedCand
          ? { ...cand, slug: matchedCand.slug }
          : { ...cand };
      })
    : [];

  const similarSource = matched || {
    category: normalizedResult.category || '',
    culinaryTags: normalizedResult.culinaryTags || [],
    ingredients: normalizedResult.ingredients || [],
  };

  return {
    ...normalizedResult,
    matchedSlug: matched ? matched.slug : normalizedResult.matchedSlug || '',
    ingredients: hasIngredients
      ? normalizedResult.ingredients
      : matched?.ingredients || [],
    recipe: hasRecipe ? normalizedResult.recipe : matched?.recipe || null,
    allergens: hasAllergens
      ? normalizedResult.allergens
      : matched?.allergens || [],
    nutritionSource:
      normalizedResult.nutritionSource ||
      matched?.nutrition?.referenceSource ||
      DEFAULT_NUTRITION_SOURCE,
    topCandidates,
    similarDishes: findSimilarDishes(similarSource, 4),
  };
}

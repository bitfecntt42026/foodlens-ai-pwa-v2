import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './config.mjs';

const DATA_PATH = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json');
const DEFAULT_NUTRITION_SOURCE = 'Ước tính tham chiếu theo Bảng TPTPVN 2017 / USDA FDC';

// Rich Vietnamese & English open-vocabulary synonyms mapped to canonical catalog slugs
const EXTRA_ALIASES_BY_SLUG = {
  'pho-bo': ['pho bo tai', 'pho bo chin', 'pho tai nam', 'pho bo dac biet', 'beef noodle soup', 'vietnamese beef pho', 'beef pho'],
  'pho-ga': ['pho ga xe', 'pho ga la chanh', 'chicken noodle soup', 'vietnamese chicken pho', 'chicken pho'],
  'bun-bo-hue': ['bun bo', 'bun bo gio heo', 'hue spicy beef noodle soup', 'hue beef vermicelli'],
  'bun-rieu': ['bun rieu cua', 'bun rieu cua oc', 'bun rieu dau', 'crab tomato vermicelli soup', 'crab noodle soup'],
  'bun-cha': ['bun cha ha noi', 'bun cha Obama', 'hanoi grilled pork vermicelli', 'cha vien nuong'],
  'bun-thit-nuong': ['bun thit nuong cha gio', 'grilled pork rice vermicelli', 'grilled pork vermicelli'],
  'bun-dau-mam-tom': ['bun dau', 'met bun dau mam tom', 'vermicelli with fried tofu and shrimp paste'],
  'bun-mam': ['bun mam mien tay', 'bun mam soc trang', 'fermented fish noodle soup', 'vietnamese gumbo'],
  'bun-ca': ['bun ca nha trang', 'bun ca hai phong', 'bun cha ca', 'fish rice vermicelli soup', 'vietnamese fish noodle soup'],
  'bun-oc': ['bun oc ha noi', 'bun oc chuoi dau', 'bun rieu oc', 'snail vermicelli soup', 'escargot noodle soup'],
  'bun-moc': ['bun moc suon', 'bun doc mung', 'vietnamese rice vermicelli with pork ball soup', 'vietnamese rice vermicelli soup with pork balls', 'pork meatball vermicelli'],
  'bun-thang': ['bun thang ha noi', 'hanoi chicken egg pork vermicelli'],
  'bun-bo-nam-bo': ['bun bo xao', 'bun bo tron nam bo', 'southern beef noodle salad'],
  'hu-tieu-nam-vang': ['hu tieu', 'hu tieu nuoc', 'hu tieu tom thit', 'phnom penh noodle soup', 'clear rice noodle soup'],
  'hu-tieu-my-tho': ['hu tieu hai san my tho', 'my tho rice noodle soup'],
  'hu-tieu-kho': ['hu tieu tron kho', 'dry hu tieu noodles'],
  'banh-canh-cua': ['banh canh', 'banh canh gio heo', 'banh canh tom cua', 'thick crab tapioca noodle soup', 'crab thick noodle soup'],
  'banh-da-cua': ['banh da cua hai phong', 'banh da do', 'vietnamese crab flat rice noodle soup', 'red rice noodle crab soup'],
  'mi-quang': ['mi quang ga', 'mi quang tom thit', 'my quang', 'quang style turmeric noodles'],
  'cao-lau': ['cao lau hoi an', 'hoi an pork rice noodles'],
  'mi-hoanh-thanh': ['mi van than', 'hoanh thanh mi', 'wonton egg noodle soup', 'wonton noodles'],
  'com-tam': ['com tam suon', 'com tam suon bi cha', 'com suon nuong', 'broken rice with grilled pork'],
  'com-ga-hoi-an': ['com ga xe', 'com ga quang nam', 'hoi an chicken rice'],
  'com-chien-duong-chau': ['com rang duong chau', 'com chien thap cam', 'yangzhou fried rice'],
  'com-nieu': ['com nieu sai gon', 'com dat nung', 'claypot rice', 'clay pot steamed rice'],
  'com-chay-ninh-binh': ['com chay cha bong', 'com chay kho quet', 'crispy scorched rice', 'fried rice crust'],
  'com-hen': ['com hen hue', 'baby clam rice'],
  'banh-mi': ['banh mi thit', 'banh mi thap cam', 'banh mi pate', 'banh mi sai gon', 'vietnamese sandwich', 'vietnamese baguette'],
  'banh-xeo': ['banh xeo mien tay', 'banh xeo mien trung', 'vietnamese crispy pancake', 'vietnamese savory crepe', 'sizzling pancake'],
  'banh-cuon': ['banh cuon thanh tri', 'banh cuon nhan thit', 'banh uot cha lua', 'steamed rolled rice pancake', 'vietnamese steamed rice rolls'],
  'banh-khot': ['banh khot vung tau', 'mini savory shrimp pancakes'],
  'goi-cuon': ['goi cuon tom thit', 'nem cuon', 'fresh spring rolls', 'vietnamese summer rolls'],
  'cha-gio': ['nem ran', 'cha gio chien', 'fried spring rolls', 'vietnamese egg rolls', 'vietnamese spring rolls'],
  'bo-kho': ['hu tieu bo kho', 'banh mi bo kho', 'bo kho banh mi', 'banh mi cham bo kho', 'vietnamese beef stew'],
  'xoi-man': ['xoi thap cam', 'xoi lap xuong cha bong', 'savory sticky rice', 'mixed savory glutinous rice'],
  'xoi-xeo': ['xoi xeo dau xanh', 'xoi xeo ha noi', 'mung bean turmeric sticky rice', 'yellow sticky rice with mung bean'],
  'cha-ca-la-vong': ['cha ca ha noi', 'cha ca thang long', 'turmeric dill grilled fish'],
  'banh-beo': ['banh beo chen', 'banh beo hue', 'steamed rice cake', 'vietnamese steamed rice cake', 'water fern cake'],
  'banh-bot-loc': ['banh loc', 'banh bot loc la', 'banh bot loc tran', 'clear dumpling with shrimp', 'clear flour dumpling', 'tapioca shrimp dumplings'],
  'banh-chung': ['banh chung xanh', 'banh chung tet', 'square sticky rice cake', 'vietnamese square glutinous rice cake'],
  'banh-tet': ['banh tet la cam', 'banh tet chuoi', 'banh tet thit mo', 'cylindrical sticky rice cake', 'cylindrical glutinous rice cake'],
  'nem-nuong-nha-trang': ['nem nuong', 'nem nuong ninh hoa', 'grilled pork sausage rolls'],
  'nem-chua': ['nem chua thanh hoa', 'nem chua la chuoi', 'fermented pork roll'],
  'bo-luc-lac': ['thit bo luc lac', 'shaking beef'],
  'che-ba-mau': ['che 3 mau', 'three color dessert', 'three-color bean dessert'],
  'banh-bao': ['banh bao nhan thit', 'banh bao trung cut', 'steamed bun', 'steamed pork bun'],
  'banh-trang-tron': ['banh trang tron sai gon', 'mixed rice paper salad'],
  'banh-trang-nuong': ['banh trang nuong da lat', 'vietnamese pizza', 'grilled rice paper'],
  'banh-flan': ['kem flan', 'banh caramen', 'caramel flan', 'creme caramel'],
  'ca-phe-sua-da': ['ca phe nau da', 'bac xiu', 'vietnamese iced milk coffee'],
  'ca-phe-trung': ['egg coffee', 'hanoi egg coffee'],
  'tra-dao-cam-sa': ['tra dao', 'peach lemongrass orange tea', 'iced peach tea'],
  'goi-ngo-sen-tom-thit': ['goi ngo sen', 'nom ngo sen', 'lotus stem shrimp pork salad'],
  'bot-chien': ['bot chien trung', 'fried rice flour cake with egg'],
  'ha-cao': ['ha cao tom', 'steamed shrimp dumplings', 'har gow'],
  'ramen': ['mi ramen nhat', 'tonkotsu ramen', 'shoyu ramen', 'miso ramen', 'japanese ramen'],
  'sushi': ['com cuon sushi', 'nigiri sushi', 'sushi roll'],
  'pad-thai': ['hu tieu xao kieu thai', 'thai stir fried noodles'],
  'tom-yum': ['canh tom yum', 'sup tom yum', 'tom yum goong'],
  'bibimbap': ['com tron han quoc', 'dolsot bibimbap', 'korean mixed rice'],
  'pizza-margherita': ['banh pizza', 'margherita pizza', 'neapolitan pizza'],
  'beef-burger': ['banh burger bo', 'banh mi burger', 'banh mi kep thit bo', 'burger thit bo', 'cheeseburger', 'hamburger', 'low carb burger', 'lettuce wrap burger'],
  'spaghetti-bolognese': ['mi y sot bo bam', 'my y bolognese', 'spaghetti meat sauce', 'meat ragu sauce', 'sot ragu'],
  'caesar-salad': ['salad caesar', 'xalach caesar', 'romaine caesar salad'],
  'udon': ['mi udon nhat', 'kake udon', 'tempura udon'],
  'takoyaki': ['banh bach tuoc', 'banh bach tuoc nhat', 'japanese octopus balls', 'octopus balls'],
  'tonkatsu': ['thit heo chien xu nhat', 'pork cutlet tonkatsu'],
  'tteokbokki': ['banh gao cay han quoc', 'tokbokki', 'spicy korean rice cakes'],
  'fried-chicken': ['ga ran gion', 'korean fried chicken', 'crispy fried chicken'],
  'dim-sum': ['xiu mai dimsum', 'cantonese dim sum'],
  'green-curry': ['ca ri xanh thai', 'thai green chicken curry'],
  'steak': ['bo bit tet', 'beef steak', 'ribeye steak'],
  'tacos': ['banh taco mexico', 'mexican beef tacos'],
  'croissant': ['banh sung trau', 'butter croissant', 'french croissant'],
};

const MATCH_STOPWORDS = new Set([
  'vietnamese', 'style', 'traditional', 'fresh', 'classic', 'homemade',
  'dish', 'bowl', 'plate', 'with', 'and', 'the', 'for', 'mon', 'dac', 'biet',
]);

let cachedDishes = null;
let cachedMtimeMs = -1;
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

function informativeTokens(normStr) {
  return normStr
    .split(' ')
    .filter((t) => t.length >= 2 && !MATCH_STOPWORDS.has(t));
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
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(DATA_PATH).mtimeMs;
  } catch {
    mtimeMs = 0;
  }
  if (cachedDishes && mtimeMs === cachedMtimeMs) return;

  const raw = fs.readFileSync(DATA_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  cachedDishes = Array.isArray(parsed) ? parsed : [];
  cachedMtimeMs = mtimeMs;
  slugMap = new Map();
  normalizedIndex = [];

  for (const dish of cachedDishes) {
    if (!dish || typeof dish.slug !== 'string') continue;
    const slugLower = dish.slug.toLowerCase();
    slugMap.set(slugLower, dish);

    const exactKeys = new Set();
    const extra = EXTRA_ALIASES_BY_SLUG[slugLower] || [];
    for (const key of [dish.slug, dish.nameVi, dish.nameEn, ...(dish.aliases || []), ...extra]) {
      const norm = normalizeVi(key);
      if (norm) exactKeys.add(norm);
    }

    const searchBlob = normalizeVi(
      [
        dish.slug,
        dish.nameVi,
        dish.nameEn,
        ...(dish.aliases || []),
        ...extra,
        dish.region,
        dish.category,
        ...(dish.culinaryTags || []),
        ...(dish.ingredients || []).map((i) => i?.name || ''),
      ].join(' ')
    );

    normalizedIndex.push({
      dish,
      exactKeys,
      keyInfos: Array.from(exactKeys).map((k) => ({
        key: k,
        padded: ` ${k} `,
        tokens: k.split(' ').filter(Boolean),
        infoTokens: new Set(informativeTokens(k)),
      })),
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

  // 2. Whole-word phrase containment & informative-token overlap scoring
  let bestDish = null;
  let bestScore = 0;
  const paddedNorm = ` ${norm} `;
  const inputTokens = norm.split(' ').filter(Boolean);
  const inputInfoSet = new Set(informativeTokens(norm));

  for (const entry of normalizedIndex) {
    for (const ki of entry.keyInfos) {
      if (ki.key.length < 3) continue;
      let score = 0;

      if (paddedNorm.includes(ki.padded)) {
        const tokenCoverage = ki.tokens.length / Math.max(1, inputTokens.length);
        // Require high coverage for 1-token keys so generic words don't hijack open-vocab dishes
        if (ki.tokens.length >= 2 || tokenCoverage >= 0.5) {
          // Prefer longer, more specific multi-word aliases over short generic substrings (e.g. "banh mi")
          score = 0.70 + Math.min(0.29, tokenCoverage * 0.24 + (ki.tokens.length - 1) * 0.02 + ki.key.length / (norm.length + 25));
        }
      } else if (ki.padded.includes(paddedNorm) && norm.length >= 4 && inputTokens.length >= 2) {
        const tokenCoverage = inputTokens.length / Math.max(1, ki.tokens.length);
        score = 0.62 + Math.min(0.25, tokenCoverage * 0.22);
      } else if (inputInfoSet.size > 0 && ki.infoTokens.size > 0) {
        let inter = 0;
        for (const t of inputInfoSet) {
          if (ki.infoTokens.has(t)) inter += 1;
        }
        if (inter >= 2 || (inter === 1 && inputInfoSet.size === 1 && ki.infoTokens.size === 1)) {
          const precision = inter / inputInfoSet.size;
          const recall = inter / ki.infoTokens.size;
          const f1 = (2 * precision * recall) / (precision + recall);
          if (f1 >= 0.68 && recall >= 0.6) {
            score = f1 * 0.85;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestDish = entry.dish;
      }
    }
  }

  return bestScore >= 0.62 ? bestDish : null;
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

function synthesizeOpenVocabRecipe(dishName, origin, ingredients) {
  const ingNames = (Array.isArray(ingredients) ? ingredients : [])
    .map((i) => (typeof i === 'string' ? i : i?.name || '').trim())
    .filter(Boolean)
    .slice(0, 5);

  return {
    prepMinutes: 15,
    cookMinutes: 20,
    difficulty: 'Trung bình',
    steps: [
      ingNames.length
        ? `Chuẩn bị các nguyên liệu chính nhận diện từ ảnh: ${ingNames.join(', ')}.`
        : `Chuẩn bị nguyên liệu tươi phù hợp cho món ${dishName}.`,
      `Sơ chế sạch và chế biến món ${dishName} theo phong vị ${origin || 'truyền thống'}, nêm nếm vừa khẩu vị.`,
      'Trình bày ra tô/đĩa và dùng ngay; nhấn nút Google Search hoặc YouTube bên dưới để xem định lượng công thức chi tiết.',
    ],
    tips: 'Món ăn mở rộng ngoài danh mục chuẩn — thông tin dinh dưỡng và gợi ý sơ chế được AI tổng hợp trực tiếp từ hình ảnh.',
  };
}

function inferAllergensFromIngredients(ingredients) {
  const blob = normalizeVi(
    (Array.isArray(ingredients) ? ingredients : [])
      .map((i) => (typeof i === 'string' ? i : i?.name || ''))
      .join(' ')
  );
  if (!blob) return [];
  const found = [];
  if (/\b(tom|cua|ghe|muc|oc|ngheu|hen|hai san|shrimp|crab|prawn)\b/.test(blob)) found.push('Hải sản / Giáp xác');
  if (/\b(ca|nuoc mam|mam|fish)\b/.test(blob)) found.push('Cá');
  if (/\b(trung|egg|mayo)\b/.test(blob)) found.push('Trứng');
  if (/\b(sua|pho mai|bo|kem|cheese|milk|cream|butter)\b/.test(blob)) found.push('Sữa');
  if (/\b(dau phong|lac|peanut)\b/.test(blob)) found.push('Đậu phộng');
  if (/\b(dau nanh|dau hu|dau phu|nuoc tuong|xi dau|soy|tofu)\b/.test(blob)) found.push('Đậu nành');
  if (/\b(bot mi|banh mi|mi y|pasta|wheat|flour)\b/.test(blob)) found.push('Gluten (lúa mì)');
  if (/\b(me|vung|sesame)\b/.test(blob)) found.push('Mè (vừng)');
  return found;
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

  const directMatched =
    getDishBySlug(normalizedResult.matchedSlug) ||
    matchDish(normalizedResult.matchedSlug) ||
    matchDish(normalizedResult.dishName) ||
    matchDish(normalizedResult.englishName);

  // Open-vocab fallback: if primary dishName misses catalog, adopt topCandidates[0..1] when it maps cleanly with score >= 0.50
  let matched = directMatched;
  if (!matched && Array.isArray(normalizedResult.topCandidates)) {
    for (const cand of normalizedResult.topCandidates.slice(0, 2)) {
      if ((Number(cand?.score) || 0) < 0.5) continue;
      const candMatch =
        getDishBySlug(cand.slug) ||
        matchDish(cand.slug) ||
        matchDish(cand.dishName);
      if (candMatch) {
        matched = candMatch;
        break;
      }
    }
  }

  const hasIngredients =
    Array.isArray(normalizedResult.ingredients) && normalizedResult.ingredients.length > 0;
  const hasRecipe =
    Boolean(normalizedResult.recipe) &&
    Array.isArray(normalizedResult.recipe.steps) &&
    normalizedResult.recipe.steps.length > 0;
  const hasAllergens =
    Array.isArray(normalizedResult.allergens) && normalizedResult.allergens.length > 0;

  // Enrich multi-dish items with canonical catalog slugs
  const items = Array.isArray(normalizedResult.items)
    ? normalizedResult.items.map((item) => {
        const matchedItem =
          getDishBySlug(item.slug) ||
          matchDish(item.slug) ||
          matchDish(item.dishName);
        return matchedItem
          ? { ...item, slug: matchedItem.slug, matchedSlug: matchedItem.slug }
          : { ...item };
      })
    : [];

  // Map topCandidates slugs and deduplicate by canonical slug or normalized name
  const seenCandKeys = new Set();
  const topCandidates = [];
  const pushCandidate = (cand) => {
    if (!cand || !cand.dishName || topCandidates.length >= 3) return;
    const matchedCand =
      getDishBySlug(cand.slug) ||
      matchDish(cand.slug) ||
      matchDish(cand.dishName);
    const slug = matchedCand ? matchedCand.slug : String(cand.slug || '').trim().toLowerCase();
    const dedupKey = slug || normalizeVi(cand.dishName);
    if (!dedupKey || seenCandKeys.has(dedupKey)) return;
    seenCandKeys.add(dedupKey);
    topCandidates.push({
      ...cand,
      slug,
      dishName: matchedCand && !cand.dishName ? matchedCand.nameVi : cand.dishName,
    });
  };

  for (const cand of normalizedResult.topCandidates || []) {
    pushCandidate(cand);
  }
  if (normalizedResult.isMultiDish) {
    for (const it of items) {
      pushCandidate({
        slug: it.slug || '',
        dishName: it.dishName,
        score: 0.72,
        cue: it.servingSize || 'Món trên bàn',
      });
    }
  }

  const finalIngredients = hasIngredients
    ? normalizedResult.ingredients
    : matched?.ingredients || [];

  const finalRecipe = hasRecipe
    ? normalizedResult.recipe
    : matched?.recipe ||
      synthesizeOpenVocabRecipe(normalizedResult.dishName, normalizedResult.origin, finalIngredients);

  const finalAllergens = hasAllergens
    ? normalizedResult.allergens
    : matched?.allergens || inferAllergensFromIngredients(finalIngredients);

  // Keep englishName canonical for catalog matches so downstream slug extraction never treats a free-text translation as a 2nd dish
  let finalEnglishName = normalizedResult.englishName || '';
  if (matched) {
    const matchedEn = finalEnglishName ? matchDish(finalEnglishName) : null;
    if (!finalEnglishName || !matchedEn || matchedEn.slug !== matched.slug) {
      finalEnglishName = matched.nameEn;
    }
  }

  const similarSource = matched || {
    category: normalizedResult.category || '',
    culinaryTags: normalizedResult.culinaryTags || [],
    ingredients: finalIngredients,
  };

  return {
    ...normalizedResult,
    englishName: finalEnglishName,
    matchedSlug: matched ? matched.slug : normalizedResult.matchedSlug || '',
    ingredients: finalIngredients,
    recipe: finalRecipe,
    allergens: finalAllergens,
    nutritionSource:
      normalizedResult.nutritionSource ||
      matched?.nutrition?.referenceSource ||
      DEFAULT_NUTRITION_SOURCE,
    topCandidates,
    items,
    similarDishes: findSimilarDishes(similarSource, 4),
  };
}

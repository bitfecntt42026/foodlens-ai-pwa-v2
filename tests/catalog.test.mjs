import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeVi,
  getAllDishes,
  getDishBySlug,
  searchDishes,
  matchDish,
  findSimilarDishes,
  enrichAnalysisWithCatalog,
} from '../server/core/catalog.mjs';

const EXPECTED_VN_SLUGS = [
  // Original 40 Vietnamese dishes
  'pho-bo', 'pho-ga', 'bun-bo-hue', 'bun-rieu', 'bun-cha', 'bun-thit-nuong',
  'bun-dau-mam-tom', 'bun-mam', 'bun-ca', 'bun-oc', 'hu-tieu-nam-vang',
  'hu-tieu-my-tho', 'banh-canh-cua', 'mi-quang', 'cao-lau', 'com-tam',
  'com-ga-hoi-an', 'com-chien-duong-chau', 'com-nieu', 'banh-mi', 'banh-xeo',
  'banh-cuon', 'banh-khot', 'goi-cuon', 'cha-gio', 'bo-kho', 'chao-long',
  'xoi-man', 'xoi-xeo', 'canh-chua-ca', 'ca-kho-to', 'thit-kho-tau',
  'cha-ca-la-vong', 'banh-beo', 'banh-bot-loc', 'banh-chung',
  'nem-nuong-nha-trang', 'bo-luc-lac', 'lau-thai-hai-san', 'che-ba-mau',
  // Added 40 Vietnamese dishes
  'bun-moc', 'bun-bo-nam-bo', 'bun-thang', 'hu-tieu-kho', 'mi-hoanh-thanh',
  'banh-da-cua', 'mien-luon', 'mien-ga', 'chao-ga', 'chao-suon',
  'com-chay-ninh-binh', 'com-hen', 'com-suon-trung', 'thit-luoc-ca-phao',
  'dau-hu-sot-ca-chua', 'suon-xao-chua-ngot', 'ga-kho-gung', 'vit-quay',
  'nem-chua', 'bo-ne',
  'banh-trang-tron', 'banh-trang-nuong', 'banh-gio', 'banh-bao', 'banh-tieu',
  'banh-mi-chao', 'bot-chien', 'ha-cao', 'banh-tet', 'banh-flan',
  'ca-phe-sua-da', 'ca-phe-trung', 'tra-dao-cam-sa', 'sinh-to-bo', 'che-buoi',
  'che-troi-nuoc', 'tau-hu-nuoc-duong', 'lau-bo', 'goi-ngo-sen-tom-thit',
  'dau-hu-chien-sa-ot',
  // Expanded 20 Vietnamese dishes (v2 open-vocab expansion -> 100 VN total)
  'bun-hen', 'bun-sua', 'bun-chay', 'pho-cuon', 'banh-it-tran',
  'banh-nam', 'banh-duc-nong', 'banh-pia', 'banh-cam', 'banh-chuoi-nuong',
  'xoi-gac', 'xoi-dau-xanh', 'com-lam', 'chao-vit', 'ga-nuong-mat-ong',
  'rau-muong-xao-toi', 'canh-kho-qua-nhoi-thit', 'goi-ga-bap-cai',
  'che-khuc-bach', 'nuoc-mia',
];

const EXPECTED_INTL_SLUGS = [
  // Original 10 International dishes
  'ramen', 'sushi', 'pad-thai', 'tom-yum', 'bibimbap', 'kimchi-jjigae',
  'pizza-margherita', 'spaghetti-bolognese', 'beef-burger', 'caesar-salad',
  // Added 10 International dishes
  'udon', 'takoyaki', 'tonkatsu', 'tteokbokki', 'fried-chicken',
  'dim-sum', 'green-curry', 'steak', 'tacos', 'croissant',
  // Expanded 5 International dishes (v2 open-vocab expansion -> 25 Intl total)
  'chicken-tikka-masala', 'gyoza', 'poke-bowl', 'fish-and-chips', 'tiramisu',
];

const VALID_DIFFICULTIES = new Set(['Dễ', 'Trung bình', 'Khó']);
const VALID_NOODLE_TYPES = new Set([
  'flat-rice', 'round-rice-thin', 'round-rice-thick', 'chewy-rice',
  'thick-tapioca-rice', 'turmeric-flat', 'ash-thick', 'wheat-alkaline',
  'pasta', 'none',
]);
const VALID_BROTH_TYPES = new Set([
  'clear-beef', 'clear-chicken', 'clear-pork', 'spicy-lemongrass',
  'tomato-crab', 'fermented-fish', 'thick-crab', 'minimal-rich',
  'sour-tamarind', 'braised-spice', 'rich-pork-miso', 'spicy-kimchi', 'none',
]);

describe('Dish Catalog Data Integrity (data/vn-dishes.json)', () => {
  it('contains exactly 131 dishes (106 Vietnamese, 25 International) with exact unique slugs', () => {
    const dishes = getAllDishes();
    assert.equal(dishes.length, 131, `Expected 131 dishes, got ${dishes.length}`);

    const vnDishes = dishes.filter((d) => d.isVietnamese === true);
    const intlDishes = dishes.filter((d) => d.isVietnamese === false);
    assert.equal(vnDishes.length, 106, `Expected 106 Vietnamese dishes, got ${vnDishes.length}`);
    assert.equal(intlDishes.length, 25, `Expected 25 International dishes, got ${intlDishes.length}`);

    const slugSet = new Set(dishes.map((d) => d.slug));
    assert.equal(slugSet.size, dishes.length, 'Slugs must be unique');

    for (const slug of EXPECTED_VN_SLUGS) {
      const dish = getDishBySlug(slug);
      assert.ok(dish, `Missing Vietnamese dish: ${slug}`);
      assert.equal(dish.isVietnamese, true, `${slug} should have isVietnamese=true`);
    }

    for (const slug of EXPECTED_INTL_SLUGS) {
      const dish = getDishBySlug(slug);
      assert.ok(dish, `Missing International dish: ${slug}`);
      assert.equal(dish.isVietnamese, false, `${slug} should have isVietnamese=false`);
    }
  });

  it('has valid required fields, positive nutrition, >= 3 recipe steps, and sampleImage on key dishes', () => {
    const dishes = getAllDishes();

    for (const dish of dishes) {
      assert.ok(typeof dish.slug === 'string' && dish.slug.length > 0, `Invalid slug`);
      assert.ok(typeof dish.nameVi === 'string' && dish.nameVi.length > 0, `${dish.slug}: missing nameVi`);
      assert.ok(typeof dish.nameEn === 'string' && dish.nameEn.length > 0, `${dish.slug}: missing nameEn`);
      assert.ok(Array.isArray(dish.aliases) && dish.aliases.length >= 2 && dish.aliases.length <= 5, `${dish.slug}: aliases must have 2-5 entries`);
      assert.ok(typeof dish.region === 'string' && dish.region.length > 0, `${dish.slug}: missing region`);
      assert.ok(typeof dish.isVietnamese === 'boolean', `${dish.slug}: isVietnamese must be boolean`);
      assert.ok(typeof dish.category === 'string' && dish.category.length > 0, `${dish.slug}: missing category`);
      assert.ok(VALID_NOODLE_TYPES.has(dish.noodleType), `${dish.slug}: invalid noodleType ${dish.noodleType}`);
      assert.ok(VALID_BROTH_TYPES.has(dish.brothType), `${dish.slug}: invalid brothType ${dish.brothType}`);
      assert.ok(typeof dish.description === 'string' && dish.description.length > 30, `${dish.slug}: description too short`);

      assert.ok(Array.isArray(dish.ingredients) && dish.ingredients.length >= 4 && dish.ingredients.length <= 7, `${dish.slug}: ingredients must have 4-7 items`);
      for (const ing of dish.ingredients) {
        assert.ok(typeof ing.name === 'string' && ing.name.length > 0, `${dish.slug}: ingredient missing name`);
        assert.ok(typeof ing.amount === 'string' && ing.amount.length > 0, `${dish.slug}: ingredient missing amount`);
      }

      assert.ok(dish.recipe && typeof dish.recipe === 'object', `${dish.slug}: missing recipe`);
      assert.ok(typeof dish.recipe.prepMinutes === 'number' && dish.recipe.prepMinutes > 0, `${dish.slug}: invalid prepMinutes`);
      assert.ok(typeof dish.recipe.cookMinutes === 'number' && dish.recipe.cookMinutes >= 0, `${dish.slug}: invalid cookMinutes`);
      assert.ok(VALID_DIFFICULTIES.has(dish.recipe.difficulty), `${dish.slug}: invalid difficulty ${dish.recipe.difficulty}`);
      assert.ok(Array.isArray(dish.recipe.steps) && dish.recipe.steps.length >= 3 && dish.recipe.steps.length <= 5, `${dish.slug}: recipe.steps must have 3-5 steps`);
      assert.ok(typeof dish.recipe.tips === 'string' && dish.recipe.tips.length > 0, `${dish.slug}: missing recipe.tips`);

      assert.ok(Array.isArray(dish.allergens), `${dish.slug}: allergens must be array`);

      assert.ok(dish.nutrition && typeof dish.nutrition === 'object', `${dish.slug}: missing nutrition`);
      assert.ok(typeof dish.nutrition.servingLabel === 'string' && dish.nutrition.servingLabel.length > 0, `${dish.slug}: missing servingLabel`);
      for (const field of ['calories', 'proteinG', 'carbsG', 'fatG', 'fiberG']) {
        const allowZero = field === 'fiberG' && dish.category === 'drink';
        const valid =
          typeof dish.nutrition[field] === 'number' &&
          (allowZero ? dish.nutrition[field] >= 0 : dish.nutrition[field] > 0);
        assert.ok(
          valid,
          `${dish.slug}: nutrition.${field} must be ${allowZero ? '>= 0' : '> 0'}, got ${dish.nutrition[field]}`
        );
      }
      assert.equal(
        dish.nutrition.referenceSource,
        'Ước tính tham chiếu theo Bảng TPTPVN 2017 / USDA FDC',
        `${dish.slug}: unexpected referenceSource`
      );

      assert.ok(Array.isArray(dish.culinaryTags) && dish.culinaryTags.length >= 4 && dish.culinaryTags.length <= 6, `${dish.slug}: culinaryTags must have 4-6 items`);
    }

    assert.equal(getDishBySlug('pho-bo').sampleImage, './assets/pho-bo.jpg');
    assert.equal(getDishBySlug('banh-mi').sampleImage, './assets/banh-mi.jpg');
    assert.equal(getDishBySlug('com-tam').sampleImage, './assets/com-tam.jpg');
  });
});

describe('Catalog Search, Matching, Similarity & Enrichment', () => {
  it('normalizes Vietnamese diacritics and matches open-vocabulary Vietnamese/English variants accurately', () => {
    assert.equal(normalizeVi('Phở Bò Tái Nạm'), 'pho bo tai nam');
    assert.equal(normalizeVi('Bún Đậu Mắm Tôm'), 'bun dau mam tom');

    assert.equal(matchDish('pho bo')?.slug, 'pho-bo');
    assert.equal(matchDish('Phở gà lá chanh')?.slug, 'pho-ga');
    assert.equal(matchDish('Bún Bò Huế')?.slug, 'bun-bo-hue');
    assert.equal(matchDish('Bún mắm miền Tây')?.slug, 'bun-mam');
    assert.equal(matchDish('banh mi')?.slug, 'banh-mi');
    assert.equal(matchDish('Cơm tấm sườn bì chả')?.slug, 'com-tam');
    assert.equal(matchDish('Bánh chưng xanh')?.slug, 'banh-chung');
    assert.equal(matchDish('Bánh tét lá cẩm')?.slug, 'banh-tet');
    assert.equal(matchDish('Trà đào')?.slug, 'tra-dao-cam-sa');
    assert.equal(matchDish('Gỏi ngó sen')?.slug, 'goi-ngo-sen-tom-thit');
    assert.equal(matchDish('Vietnamese Beef Noodle Soup')?.slug, 'pho-bo');
    assert.equal(matchDish('Vietnamese crispy pancake')?.slug, 'banh-xeo');
    assert.equal(matchDish('Clear dumpling with shrimp')?.slug, 'banh-bot-loc');
    assert.equal(matchDish('Spaghetti Bolognese')?.slug, 'spaghetti-bolognese');
    assert.equal(matchDish(''), null);

    // Preserves open-vocabulary dishes outside the 125-dish catalog
    assert.equal(matchDish('Laksa Singapore'), null);
    assert.equal(matchDish('Paella Hải Sản Tây Ban Nha'), null);
  });

  it('searches dishes by query and category', () => {
    const noodleSoups = searchDishes('', 'noodle-soup');
    assert.ok(noodleSoups.length >= 10);
    assert.ok(noodleSoups.every((d) => d.category === 'noodle-soup'));

    const bunResults = searchDishes('bun bo');
    assert.ok(bunResults.some((d) => d.slug === 'bun-bo-hue'));
  });

  it('findSimilarDishes returns 4 noodle soups for pho-bo including pho-ga and excludes pho-bo', () => {
    const phoBo = getDishBySlug('pho-bo');
    const similar = findSimilarDishes(phoBo, 4);

    assert.equal(similar.length, 4);
    assert.ok(similar.every((s) => s.slug !== 'pho-bo'), 'Must not include source dish itself');
    assert.ok(similar.every((s) => s.category === 'noodle-soup'), 'All top 4 similar dishes to pho-bo should be noodle-soup');
    assert.ok(similar.some((s) => s.slug === 'pho-ga'), 'pho-ga must be in top 4 similar dishes for pho-bo');

    for (const s of similar) {
      assert.ok(typeof s.slug === 'string');
      assert.ok(typeof s.nameVi === 'string');
      assert.ok(typeof s.nameEn === 'string');
      assert.ok(typeof s.region === 'string');
      assert.ok(typeof s.calories === 'number' && s.calories > 0);
      assert.ok(typeof s.servingLabel === 'string');
      assert.ok(typeof s.similarityScore === 'number' && s.similarityScore > 0);
      assert.ok(Array.isArray(s.matchReasons) && s.matchReasons.length > 0);
    }
  });

  it('enrichAnalysisWithCatalog leaves isFood=false with 0 calories and empty similarDishes', () => {
    const nonFood = {
      isFood: false,
      nonFoodReason: 'Ảnh chụp bàn phím máy tính.',
      calories: 0,
      proteinG: 0,
      carbsG: 0,
      fatG: 0,
      fiberG: 0,
      ingredients: [],
      recipe: null,
      allergens: [],
      topCandidates: [],
      similarDishes: [],
    };
    const enriched = enrichAnalysisWithCatalog(nonFood);
    assert.equal(enriched.isFood, false);
    assert.equal(enriched.calories, 0);
    assert.deepEqual(enriched.similarDishes, []);
  });

  it('enrichAnalysisWithCatalog fills missing catalog fields, maps topCandidates, and attaches similarDishes', () => {
    const raw = {
      isFood: true,
      dishName: 'Phở bò tái',
      englishName: 'Beef Pho',
      matchedSlug: '',
      calories: 450,
      ingredients: [],
      recipe: null,
      allergens: [],
      topCandidates: [
        { slug: '', dishName: 'Phở Bò', score: 0.91, cue: 'Bánh phở dẹt' },
        { slug: 'unknown', dishName: 'Bún bò Huế', score: 0.35, cue: 'Nước dùng đậm' },
      ],
    };

    const enriched = enrichAnalysisWithCatalog(raw);
    assert.equal(enriched.matchedSlug, 'pho-bo');
    assert.ok(enriched.ingredients.length >= 4);
    assert.ok(enriched.recipe && enriched.recipe.steps.length >= 3);
    assert.ok(enriched.allergens.length > 0);
    assert.equal(enriched.nutritionSource, 'Ước tính tham chiếu theo Bảng TPTPVN 2017 / USDA FDC');
    assert.equal(enriched.topCandidates[0].slug, 'pho-bo');
    assert.equal(enriched.topCandidates[1].slug, 'bun-bo-hue');
    assert.equal(enriched.similarDishes.length, 4);
    assert.ok(enriched.similarDishes.some((s) => s.slug === 'pho-ga'));
  });

  it('enrichAnalysisWithCatalog preserves open-vocabulary dish names outside catalog and synthesizes fallback recipe', () => {
    const openVocab = enrichAnalysisWithCatalog({
      isFood: true,
      dishName: 'Laksa Cà Ri Hải Sản Singapore',
      englishName: 'Singapore Seafood Laksa',
      matchedSlug: '',
      origin: 'Singapore',
      calories: 540,
      ingredients: [
        { name: 'Bún gạo và tôm tươi', amount: '200 g' },
        { name: 'Nước cốt dừa cà ri', amount: '250 ml' },
      ],
      recipe: null,
      allergens: [],
      topCandidates: [{ dishName: 'Laksa Cà Ri Hải Sản Singapore', score: 0.89, cue: 'Nước cốt dừa cam cay' }],
    });

    assert.equal(openVocab.matchedSlug, '');
    assert.equal(openVocab.dishName, 'Laksa Cà Ri Hải Sản Singapore');
    assert.equal(openVocab.englishName, 'Singapore Seafood Laksa');
    assert.ok(openVocab.recipe && openVocab.recipe.steps.length === 3);
    assert.ok(openVocab.allergens.includes('Hải sản / Giáp xác'));
  });

  it('enrichAnalysisWithCatalog maps Nem lụi alias and falls back to topCandidates[0..1] when score >= 0.50', () => {
    assert.equal(matchDish('Nem lụi')?.slug, 'nem-nuong-nha-trang');

    const fallbackHit = enrichAnalysisWithCatalog({
      isFood: true,
      dishName: 'Món cuốn thịt nướng đặc biệt',
      englishName: 'Special grilled skewer plate',
      matchedSlug: '',
      confidenceScore: 0.72,
      ingredients: [],
      recipe: null,
      allergens: [],
      topCandidates: [
        { dishName: 'Bún Chả Hà Nội', score: 0.55, cue: 'Thịt nướng chả' },
      ],
    });
    assert.equal(fallbackHit.matchedSlug, 'bun-cha');
    assert.ok(fallbackHit.recipe && fallbackHit.recipe.steps.length >= 3);

    const lowScoreNoFallback = enrichAnalysisWithCatalog({
      isFood: true,
      dishName: 'Laksa Singapore',
      englishName: 'Singapore Laksa',
      matchedSlug: '',
      confidenceScore: 0.85,
      ingredients: [{ name: 'Nước cốt dừa', amount: '200 ml' }],
      recipe: null,
      allergens: [],
      topCandidates: [
        { dishName: 'Laksa Singapore', score: 0.85, cue: 'Nước cốt dừa cay' },
        { dishName: 'Bún Bò Huế', score: 0.35, cue: 'Nước cay' },
      ],
    });
    assert.equal(lowScoreNoFallback.matchedSlug, '');
  });

  it('matchDish prevents short generic "banh mi" substring hijack on beef-burger and bo-kho', () => {
    assert.equal(matchDish('Bánh mì kẹp thịt bò')?.slug, 'beef-burger');
    assert.equal(matchDish('Bánh mì burger bò phô mai')?.slug, 'beef-burger');
    assert.equal(matchDish('Bò kho bánh mì')?.slug, 'bo-kho');
    assert.equal(matchDish('Bánh mì chấm bò kho')?.slug, 'bo-kho');
    assert.equal(matchDish('Bánh mì thịt nướng')?.slug, 'banh-mi');
  });
});

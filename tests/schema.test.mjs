import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISH_RESPONSE_JSON_SCHEMA,
  parseJsonFromText,
  validateAndNormalizeResult,
} from '../server/core/schema.mjs';

describe('Structured Output Schema & Normalizer', () => {
  it('defines all mandatory fields in DISH_RESPONSE_JSON_SCHEMA', () => {
    const req = new Set(DISH_RESPONSE_JSON_SCHEMA.required);
    for (const key of ['isFood', 'nonFoodReason', 'isMultiDish', 'dishName', 'confidenceScore', 'recipe', 'topCandidates', 'items']) {
      assert.ok(req.has(key), `Missing required schema field: ${key}`);
    }
  });

  it('cleanly rejects non-food images without fabricating calories or recipes', () => {
    const { valid, normalized } = validateAndNormalizeResult({
      isFood: false,
      nonFoodReason: 'Ảnh chụp máy tính xách tay trên bàn làm việc.',
      calories: 500,
      recipe: { prepMinutes: 10, cookMinutes: 10, difficulty: 'Dễ', steps: ['Fake'], tips: '' },
    });
    assert.equal(valid, true);
    assert.equal(normalized.isFood, false);
    assert.equal(normalized.calories, 0);
    assert.equal(normalized.recipe, null);
    assert.deepEqual(normalized.ingredients, []);
    assert.deepEqual(normalized.items, []);
  });

  it('flags needsDisambiguation when confidence < 0.70 or top1-top2 gap < 0.20', () => {
    const lowConf = validateAndNormalizeResult({
      isFood: true,
      dishName: 'Bún bò Huế',
      confidenceScore: 0.62,
      topCandidates: [
        { slug: 'bun-bo-hue', dishName: 'Bún bò Huế', score: 0.62, cue: 'Sợi bún to, váng dầu điều' },
        { slug: 'pho-bo', dishName: 'Phở bò', score: 0.51, cue: 'Thịt bò lát' },
      ],
    });
    assert.equal(lowConf.normalized.needsDisambiguation, true);

    const closeGap = validateAndNormalizeResult({
      isFood: true,
      dishName: 'Phở bò',
      confidenceScore: 0.78,
      topCandidates: [
        { slug: 'pho-bo', dishName: 'Phở bò', score: 0.78, cue: 'Sợi dẹt' },
        { slug: 'hu-tieu-nam-vang', dishName: 'Hủ tiếu Nam Vang', score: 0.64, cue: 'Nước trong' },
      ],
    });
    assert.equal(closeGap.normalized.needsDisambiguation, true);
  });

  it('sums multi-dish item calories when isMultiDish=true', () => {
    const res = validateAndNormalizeResult({
      isFood: true,
      isMultiDish: true,
      dishName: 'Mâm cơm gia đình',
      confidenceScore: 0.88,
      calories: 100,
      items: [
        { dishName: 'Cá kho tộ', slug: 'ca-kho-to', servingSize: '1 phần', calories: 320, proteinG: 26, carbsG: 10, fatG: 18, fiberG: 1 },
        { dishName: 'Canh chua cá', slug: 'canh-chua-ca', servingSize: '1 tô', calories: 210, proteinG: 18, carbsG: 16, fatG: 7, fiberG: 4 },
      ],
    });
    assert.equal(res.normalized.isMultiDish, true);
    assert.equal(res.normalized.items.length, 2);
    assert.equal(res.normalized.calories, 530);
    assert.equal(res.normalized.proteinG, 44);
  });

  it('parses fenced JSON safely', () => {
    const parsed = parseJsonFromText('```json\n{"isFood": true, "dishName": "Phở bò"}\n```');
    assert.equal(parsed.dishName, 'Phở bò');
  });
});

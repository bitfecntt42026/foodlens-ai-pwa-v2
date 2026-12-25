import { jsonResponse } from '../../server/core/analyzer.mjs';
import { resolveServerModel } from '../../server/core/config.mjs';
import {
  findSimilarDishes,
  getAllDishes,
  getDishBySlug,
  searchDishes,
} from '../../server/core/catalog.mjs';
import { getVectorIndexStatus, getVisualRagStatus } from '../../server/core/embeddings.mjs';

export const handler = async (event) => {
  const method = String(event?.httpMethod || 'GET').toUpperCase();
  if (method !== 'GET') {
    return jsonResponse(405, { error: 'Chỉ chấp nhận phương thức GET.' });
  }

  const qs = event?.queryStringParameters || {};
  const rawPath = String(event?.path || '');
  if (qs.health === '1' || rawPath.endsWith('/api/health')) {
    return jsonResponse(200, {
      ok: true,
      model: resolveServerModel(process.env),
      hasApiKey: Boolean(String(process.env.GEMINI_API_KEY || '').trim()),
      catalogCount: getAllDishes().length,
      vectorIndex: getVectorIndexStatus(),
      visualRag: getVisualRagStatus(),
    });
  }

  const match = rawPath.match(/\/(?:api\/dishes|\.netlify\/functions\/dishes)\/([^/?#]+)/);
  if (match && match[1]) {
    const slug = decodeURIComponent(match[1]).trim().toLowerCase();
    const dish = getDishBySlug(slug);
    if (!dish) {
      return jsonResponse(404, { error: `Không tìm thấy món "${slug}".`, code: 'DISH_NOT_FOUND' });
    }
    return jsonResponse(200, { ok: true, dish, similarDishes: findSimilarDishes(dish, 4) });
  }

  const items = searchDishes(qs.q || '', qs.category || '').map((d) => ({
    slug: d.slug,
    nameVi: d.nameVi,
    nameEn: d.nameEn,
    region: d.region,
    category: d.category,
    calories: d.nutrition?.calories || 0,
    servingLabel: d.nutrition?.servingLabel || '',
    sampleImage: d.sampleImage || null,
  }));

  return jsonResponse(200, { ok: true, count: items.length, dishes: items });
};

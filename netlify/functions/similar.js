import { jsonResponse } from '../../server/core/analyzer.mjs';
import { findSimilarDishes, getDishBySlug } from '../../server/core/catalog.mjs';

export const handler = async (event) => {
  const method = String(event?.httpMethod || '').toUpperCase();
  if (method !== 'POST') {
    return jsonResponse(405, { error: 'Chỉ chấp nhận phương thức POST.' });
  }

  let body;
  try {
    body = JSON.parse(String(event?.body || '{}'));
  } catch {
    return jsonResponse(400, { error: 'Dữ liệu JSON không hợp lệ.' });
  }

  const limit = Math.max(1, Math.min(10, Number(body?.limit) || 4));
  const source = body?.slug ? getDishBySlug(String(body.slug).trim().toLowerCase()) || body : body;
  const similarDishes = findSimilarDishes(source, limit);
  return jsonResponse(200, { ok: true, count: similarDishes.length, similarDishes });
};

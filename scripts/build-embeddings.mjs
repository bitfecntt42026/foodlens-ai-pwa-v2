import fs from 'node:fs';
import path from 'node:path';
import {
  EMBEDDING_DIMENSIONS,
  PROJECT_ROOT,
  resolveEmbeddingModel,
} from '../server/core/config.mjs';
import { embedText } from '../server/core/embeddings.mjs';

const DISHES_PATH = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'data', 'dish-embeddings.json');

function buildDishEmbeddingText(dish) {
  const tags = Array.isArray(dish.culinaryTags) ? dish.culinaryTags.join(', ') : '';
  return `${dish.nameVi} (${dish.nameEn}) - ${dish.category} - ${dish.description} - ${tags}`;
}

async function main() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error(
      'Thiếu GEMINI_API_KEY trong tệp .env hoặc biến môi trường. Vui lòng cấu hình GEMINI_API_KEY trước khi chạy `npm run build:embeddings`.'
    );
    process.exit(2);
  }

  const dishes = JSON.parse(fs.readFileSync(DISHES_PATH, 'utf8'));
  const model = resolveEmbeddingModel(process.env);
  const items = [];

  console.log(`Đang tạo vector embeddings (${model}, ${EMBEDDING_DIMENSIONS} chiều) cho ${dishes.length} món ăn...`);

  for (let i = 0; i < dishes.length; i += 1) {
    const dish = dishes[i];
    const text = buildDishEmbeddingText(dish);
    const embedding = await embedText(text, { apiKey, env: process.env });
    if (!embedding) {
      console.error(`Không thể tạo embedding cho món "${dish.slug}" (${dish.nameVi}).`);
      continue;
    }
    items.push({
      slug: dish.slug,
      nameVi: dish.nameVi,
      nameEn: dish.nameEn,
      category: dish.category,
      region: dish.region,
      embedding,
    });
  }

  if (items.length === 0) {
    console.error('Không tạo được vector nào. Kiểm tra lại GEMINI_API_KEY và kết nối mạng.');
    process.exit(1);
  }

  const payload = {
    model,
    dimensions: EMBEDDING_DIMENSIONS,
    generatedAt: new Date().toISOString(),
    status: 'ready',
    items,
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`Hoàn tất: đã lưu ${items.length}/${dishes.length} vector vào data/dish-embeddings.json.`);
}

main().catch((err) => {
  console.error('Lỗi khi tạo embeddings:', err?.message || err);
  process.exit(1);
});

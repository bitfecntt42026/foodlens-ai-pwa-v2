import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT } from '../server/core/config.mjs';
import { getAllDishes, getDishBySlug, matchDish } from '../server/core/catalog.mjs';
import { buildSystemPrompt } from '../server/core/prompt.mjs';
import { validateAndNormalizeResult } from '../server/core/schema.mjs';

function loadExcludedHashes(evalManifestPath) {
  const excluded = new Set();
  if (!evalManifestPath || !fs.existsSync(evalManifestPath)) return excluded;
  try {
    const manifest = JSON.parse(fs.readFileSync(evalManifestPath, 'utf8'));
    for (const img of manifest.images || []) {
      if (img?.sha256) excluded.add(String(img.sha256).toLowerCase());
    }
  } catch {
    // ignore malformed manifest
  }
  return excluded;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function dishToTargetModelJson(dish, confidence = 0.96) {
  const raw = {
    isFood: true,
    nonFoodReason: '',
    isMultiDish: false,
    dishName: dish.nameVi,
    englishName: dish.nameEn,
    matchedSlug: dish.slug,
    origin: dish.region,
    confidenceScore: confidence,
    confidenceLabel: 'Cao',
    description: dish.description,
    servingSize: dish.nutrition.servingLabel,
    calories: dish.nutrition.calories,
    proteinG: dish.nutrition.proteinG,
    carbsG: dish.nutrition.carbsG,
    fatG: dish.nutrition.fatG,
    fiberG: dish.nutrition.fiberG,
    ingredients: [],
    recipe: { prepMinutes: 0, cookMinutes: 0, difficulty: 'Dễ', steps: [], tips: '' },
    allergens: [],
    topCandidates: [
      {
        slug: dish.slug,
        dishName: dish.nameVi,
        score: confidence,
        cue: (dish.culinaryTags || []).slice(0, 2).join(', ') || dish.category,
      },
    ],
    items: [],
  };
  const { normalized } = validateAndNormalizeResult(raw);
  return {
    isFood: true,
    nonFoodReason: '',
    isMultiDish: false,
    dishName: normalized.dishName,
    englishName: normalized.englishName,
    matchedSlug: normalized.matchedSlug,
    origin: normalized.origin,
    confidenceScore: normalized.confidenceScore,
    confidenceLabel: normalized.confidenceLabel,
    description: normalized.description,
    servingSize: normalized.servingSize,
    calories: normalized.calories,
    proteinG: normalized.proteinG,
    carbsG: normalized.carbsG,
    fatG: normalized.fatG,
    fiberG: normalized.fiberG,
    ingredients: [],
    recipe: { prepMinutes: 0, cookMinutes: 0, difficulty: 'Dễ', steps: [], tips: '' },
    allergens: [],
    topCandidates: normalized.topCandidates,
    items: [],
  };
}

export function buildSftDataset({
  feedbackDir = path.join(PROJECT_ROOT, 'data', 'feedback-queue'),
  assetsDir = path.join(PROJECT_ROOT, 'assets'),
  evalManifestPath = path.join(PROJECT_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json'),
  outDir = path.join(PROJECT_ROOT, 'dist', 'sft'),
  gcsBucketPrefix = 'gs://YOUR_BUCKET/foodlens-sft',
  skipEvalHashes = true,
} = {}) {
  const excludedHashes = skipEvalHashes ? loadExcludedHashes(evalManifestPath) : new Set();
  const catalogSlugs = getAllDishes().map((d) => d.slug);
  const basePrompt = buildSystemPrompt({ catalogSlugs });

  const examples = [];
  let skippedEvalLeakage = 0;
  let skippedUnmatched = 0;

  // 1. Approved opt-in feedback samples
  const jsonlPath = path.join(feedbackDir, 'feedback.jsonl');
  if (fs.existsSync(jsonlPath)) {
    const lines = fs.readFileSync(jsonlPath, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (rec?.consentOptIn !== true) continue;
      if (rec.imageSha256 && excludedHashes.has(String(rec.imageSha256).toLowerCase())) {
        skippedEvalLeakage += 1;
        continue;
      }
      const dish = getDishBySlug(rec.correctedSlug) || matchDish(rec.correctedName);
      if (!dish) {
        skippedUnmatched += 1;
        continue;
      }
      const fileUri = rec.imageFile
        ? `${gcsBucketPrefix}/feedback/${path.basename(rec.imageFile)}`
        : `${gcsBucketPrefix}/feedback/${rec.id}.jpg`;
      const mimeType = rec.mimeType || 'image/jpeg';

      examples.push({
        source: 'feedback',
        slug: dish.slug,
        angleTag: rec.angleTag || 'other',
        row: {
          contents: [
            {
              role: 'user',
              parts: [
                { text: basePrompt },
                { fileData: { mimeType, fileUri } },
              ],
            },
            {
              role: 'model',
              parts: [{ text: JSON.stringify(dishToTargetModelJson(dish, 0.95)) }],
            },
          ],
        },
      });
    }
  }

  // 2. Local repo sample assets (only when not excluded by eval manifest hash check)
  if (fs.existsSync(assetsDir)) {
    for (const entry of fs.readdirSync(assetsDir)) {
      if (!/\.(jpe?g|png|webp)$/i.test(entry)) continue;
      const slug = path.basename(entry, path.extname(entry)).toLowerCase();
      const dish = getDishBySlug(slug);
      if (!dish) continue;
      const fullPath = path.join(assetsDir, entry);
      const hash = sha256File(fullPath);
      if (excludedHashes.has(hash.toLowerCase())) {
        skippedEvalLeakage += 1;
        continue;
      }
      examples.push({
        source: 'asset',
        slug: dish.slug,
        angleTag: 'angle-45',
        row: {
          contents: [
            {
              role: 'user',
              parts: [
                { text: basePrompt },
                { fileData: { mimeType: 'image/jpeg', fileUri: `${gcsBucketPrefix}/assets/${entry}` } },
              ],
            },
            {
              role: 'model',
              parts: [{ text: JSON.stringify(dishToTargetModelJson(dish, 0.98)) }],
            },
          ],
        },
      });
    }
  }

  // Split 80/20 deterministically (at least 1 train row if examples non-empty)
  const trainRows = [];
  const valRows = [];
  examples.forEach((ex, idx) => {
    if (examples.length >= 5 && idx % 5 === 4) {
      valRows.push(ex.row);
    } else {
      trainRows.push(ex.row);
    }
  });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'train.jsonl'),
    trainRows.map((r) => JSON.stringify(r)).join('\n') + (trainRows.length ? '\n' : ''),
    'utf8'
  );
  fs.writeFileSync(
    path.join(outDir, 'validation.jsonl'),
    valRows.map((r) => JSON.stringify(r)).join('\n') + (valRows.length ? '\n' : ''),
    'utf8'
  );

  const summary = {
    generatedAt: new Date().toISOString(),
    format: 'vertex-ai-gemini-multimodal-sft-jsonl',
    recommendedMinExamples: 500,
    totalExamples: examples.length,
    trainCount: trainRows.length,
    validationCount: valRows.length,
    skippedEvalLeakage,
    skippedUnmatched,
    readyForPaidCloudTraining: examples.length >= 500,
    note: 'Tạo sẵn tệp JSONL chuẩn Vertex AI SFT cục bộ (0 chi phí). Chỉ nên khởi chạy job fine-tune khi đạt >= 500–2.000 mẫu đa góc độ sạch và đã xác nhận ngân sách.',
  };
  fs.writeFileSync(path.join(outDir, 'SFT_SUMMARY.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  return summary;
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const summary = buildSftDataset();
  console.log('SFT JSONL export complete:');
  console.log(`  Train / Val          : ${summary.trainCount} / ${summary.validationCount} (total=${summary.totalExamples})`);
  console.log(`  Skipped eval leakage : ${summary.skippedEvalLeakage}`);
  console.log(`  Ready for cloud SFT  : ${summary.readyForPaidCloudTraining ? 'YES' : 'NO (need >= 500 labeled samples)'}`);
  console.log(`  Output               : dist/sft/{train.jsonl,validation.jsonl,SFT_SUMMARY.json}`);
}

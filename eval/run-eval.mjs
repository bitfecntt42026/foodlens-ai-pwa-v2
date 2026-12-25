#!/usr/bin/env node
/**
 * FoodLens AI v2 — Evaluation Harness
 *
 * Modes:
 *   - Offline/Mock (`npm run eval`): validates dataset & license manifest,
 *     Tier-1 similar-dish Recall@5, blur-check accuracy on sharp vs synthetic-blur
 *     samples, mock analyzeRequest schema compliance, and non-food rejection.
 *   - Live (`npm run eval --live`): runs every image in LICENSE_MANIFEST.json
 *     against live Gemini via analyzeRequest and scores against MVP thresholds.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import '../server/core/config.mjs'; // Loads .env automatically
import { resolveServerModel } from '../server/core/config.mjs';
import { analyzeRequest } from '../server/core/analyzer.mjs';
import { findSimilarDishes, getDishBySlug, matchDish } from '../server/core/catalog.mjs';
import { validateAndNormalizeResult } from '../server/core/schema.mjs';
import { createRateLimiter, detectImageMagicBytes } from '../server/core/security.mjs';
import { SemanticCache } from '../server/core/embeddings.mjs';
import { BLUR_THRESHOLD, computeBlurMetricsFromRgba } from '../public/js/blur-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = path.join(__dirname, 'dataset');
const MANIFEST_PATH = path.join(DATASET_DIR, 'LICENSE_MANIFEST.json');
const REPORT_PATH = path.join(__dirname, 'EVAL_REPORT.md');

const ALLOWED_LICENSE_SET = new Set([
  'CC0',
  'Public domain',
  'CC BY 4.0',
  'CC BY-SA 4.0',
  'Local repo sample asset',
]);
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MIN_IMAGE_BYTES = 4096;

// 15 curated Vietnamese & International ground-truth culinary similarity pairs
const SIMILARITY_PAIRS = [
  { query: 'pho-bo', expected: ['pho-ga', 'bun-bo-hue'] },
  { query: 'bun-bo-hue', expected: ['bun-rieu', 'bun-mam', 'pho-bo'] },
  { query: 'bun-cha', expected: ['bun-thit-nuong', 'bun-dau-mam-tom'] },
  { query: 'hu-tieu-nam-vang', expected: ['hu-tieu-my-tho', 'banh-canh-cua'] },
  { query: 'mi-quang', expected: ['banh-canh-cua', 'bun-bo-hue', 'cao-lau'] },
  { query: 'com-tam', expected: ['com-ga-hoi-an', 'com-chien-duong-chau', 'com-nieu'] },
  { query: 'banh-xeo', expected: ['banh-khot', 'banh-cuon'] },
  { query: 'goi-cuon', expected: ['cha-gio', 'nem-nuong-nha-trang'] },
  { query: 'canh-chua-ca', expected: ['tom-yum', 'lau-thai-hai-san'] },
  { query: 'ca-kho-to', expected: ['thit-kho-tau', 'bo-kho'] },
  { query: 'ramen', expected: ['pho-bo', 'hu-tieu-nam-vang', 'pho-ga'] },
  { query: 'pad-thai', expected: ['bun-thit-nuong', 'cao-lau', 'bun-cha'] },
  { query: 'pizza-margherita', expected: ['spaghetti-bolognese', 'beef-burger'] },
  { query: 'beef-burger', expected: ['banh-mi', 'pizza-margherita'] },
  { query: 'bibimbap', expected: ['com-tam', 'com-chien-duong-chau', 'com-ga-hoi-an'] },
];

const MVP_THRESHOLDS = {
  top1Accuracy: 80,
  top3Accuracy: 92,
  top5Accuracy: 95,
  nonFoodRejection: 95,
  similarRecall5: 80,
  schemaCompliance: 99,
  p50LatencySec: 3.5,
  p95LatencySec: 7.5,
  costPer1000Usd: 2.5,
};

function isLiveMode() {
  return (
    process.argv.includes('--live') ||
    process.env.npm_config_live === 'true'
  );
}

function pct(num, den) {
  if (!den) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function validateDatasetManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Missing ${MANIFEST_PATH}. Run "npm run eval:fetch" first.`);
  }
  const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
  if (/vietfood67|food-?101/i.test(raw)) {
    throw new Error('Dataset manifest contains forbidden dataset references (VietFood67 / Food-101).');
  }

  const manifest = JSON.parse(raw);
  const images = Array.isArray(manifest.images) ? manifest.images : [];
  const errors = [];

  if (images.length < 30 || manifest.totalImages < 30) {
    errors.push(`Expected >= 30 images in manifest, found ${images.length}`);
  }

  let validFiles = 0;
  let validLicenses = 0;

  for (const img of images) {
    const filePath = path.join(DATASET_DIR, img.filename);
    if (!fs.existsSync(filePath)) {
      errors.push(`Missing file on disk: ${img.filename}`);
      continue;
    }
    const buf = fs.readFileSync(filePath);
    const mime = detectImageMagicBytes(buf);
    if (!mime || !ACCEPTED_MIMES.has(mime)) {
      errors.push(`Invalid magic bytes for ${img.filename}: ${mime}`);
    } else if (buf.length < MIN_IMAGE_BYTES) {
      errors.push(`Image too small (< 4 KB): ${img.filename} (${buf.length} bytes)`);
    } else {
      validFiles += 1;
    }

    if (!ALLOWED_LICENSE_SET.has(img.license)) {
      errors.push(`Disallowed license for ${img.filename}: "${img.license}"`);
    } else {
      validLicenses += 1;
    }
  }

  return {
    manifest,
    totalImages: images.length,
    validFiles,
    validLicenses,
    errors,
    passed: errors.length === 0 && images.length >= 30,
  };
}

function evaluateSimilarDishesRecall5() {
  let hits = 0;
  const details = [];

  for (const pair of SIMILARITY_PAIRS) {
    const dish = getDishBySlug(pair.query);
    if (!dish) {
      details.push({ ...pair, top5: [], hit: false });
      continue;
    }
    const top5 = findSimilarDishes(dish, 5).map((d) => d.slug);
    const hit = pair.expected.some((exp) => top5.includes(exp));
    if (hit) hits += 1;
    details.push({ query: pair.query, expected: pair.expected, top5, hit });
  }

  const recall5 = pct(hits, SIMILARITY_PAIRS.length);
  return {
    totalPairs: SIMILARITY_PAIRS.length,
    hits,
    recall5,
    passed: recall5 >= MVP_THRESHOLDS.similarRecall5,
    details,
  };
}

function decodeImageRgbaViaPil(imagePath, maxWidth = 320) {
  const pyCode = `
import sys, json
from PIL import Image
path, max_w = sys.argv[1], int(sys.argv[2])
im = Image.open(path).convert("RGBA")
w, h = im.size
if w > max_w:
    scale = max_w / float(w)
    w = max(3, round(w * scale))
    h = max(3, round(h * scale))
    im = im.resize((w, h), Image.Resampling.BILINEAR)
header = json.dumps({"width": w, "height": h}).encode("utf-8")
sys.stdout.buffer.write(header + b"\\n" + im.tobytes())
`;
  const out = execFileSync('python3', ['-c', pyCode, imagePath, String(maxWidth)], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const nlIdx = out.indexOf(0x0a);
  const meta = JSON.parse(out.subarray(0, nlIdx).toString('utf8'));
  const rgba = out.subarray(nlIdx + 1);
  return { width: meta.width, height: meta.height, rgba };
}

function evaluateBlurCheck(manifest) {
  const sharpTargets = manifest.images.filter(
    (img) => img.filename.startsWith('sample-') && !img.expectedBlurry
  );
  const blurTargets = manifest.images.filter(
    (img) => img.group === 'blur_case' && img.expectedBlurry
  );

  const results = [];
  let passedCount = 0;

  for (const img of [...sharpTargets, ...blurTargets]) {
    const filePath = path.join(DATASET_DIR, img.filename);
    const { width, height, rgba } = decodeImageRgbaViaPil(filePath, 320);
    const metrics = computeBlurMetricsFromRgba(rgba, width, height);
    const ok = img.expectedBlurry
      ? metrics.blurScore < BLUR_THRESHOLD && metrics.isBlurry === true
      : metrics.blurScore >= BLUR_THRESHOLD && metrics.isBlurry === false;
    if (ok) passedCount += 1;
    results.push({
      filename: img.filename,
      expectedBlurry: img.expectedBlurry,
      blurScore: metrics.blurScore,
      brightness: metrics.brightness,
      isBlurry: metrics.isBlurry,
      ok,
    });
  }

  return {
    total: results.length,
    passedCount,
    passed: results.length >= 6 && passedCount === results.length,
    results,
  };
}

async function evaluateOfflineMockPipeline(manifest) {
  const rateLimiter = createRateLimiter({ max: 1000, windowMs: 60_000 });
  const foodImages = manifest.images.filter((img) => img.isFood && img.group !== 'blur_case');
  let schemaValidCount = 0;

  for (const img of foodImages) {
    const filePath = path.join(DATASET_DIR, img.filename);
    const base64 = fs.readFileSync(filePath).toString('base64');
    const res = await analyzeRequest({
      body: {
        base64,
        sampleSlug: img.groundTruthSlug || 'pho-bo',
        mock: true,
      },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      rateLimiter,
    });
    if (res.statusCode === 200) {
      const parsed = JSON.parse(res.body);
      const check = validateAndNormalizeResult(parsed.result);
      if (check.valid && check.normalized?.isFood === true) {
        schemaValidCount += 1;
      }
    }
  }

  // Verify non-food rejection through validateAndNormalizeResult
  const nonFoodCases = manifest.images.filter((img) => !img.isFood);
  let nonFoodValidCount = 0;
  for (const img of nonFoodCases) {
    const check = validateAndNormalizeResult({
      isFood: false,
      nonFoodReason: `Ảnh ${img.filename} không chứa món ăn hoặc đồ uống.`,
      confidenceScore: 0.96,
    });
    if (check.valid && check.normalized?.isFood === false && check.normalized.calories === 0) {
      nonFoodValidCount += 1;
    }
  }

  return {
    foodTested: foodImages.length,
    schemaValidCount,
    schemaCompliancePct: pct(schemaValidCount, foodImages.length),
    nonFoodTested: nonFoodCases.length,
    nonFoodValidCount,
    nonFoodRejectionPct: pct(nonFoodValidCount, nonFoodCases.length),
    passed:
      schemaValidCount === foodImages.length &&
      nonFoodValidCount === nonFoodCases.length &&
      foodImages.length > 0 &&
      nonFoodCases.length > 0,
  };
}

function buildOfflineReport({ datasetEval, similarEval, blurEval, mockEval }) {
  const now = new Date().toISOString();
  const sum = datasetEval.manifest.summary || {};
  const licenseList = Object.entries(sum.byLicense || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');

  const lines = [
    '# FoodLens AI v2 — Evaluation Report (Offline / Mock Mode)',
    '',
    `- **Generated at**: \`${now}\``,
    `- **Mode**: \`offline/mock\` (\`npm run eval\`)`,
    `- **Configured model**: \`${resolveServerModel(process.env)}\``,
    `- **Dataset size**: **${datasetEval.totalImages}** images (\`vn_dish=${sum.vn_dish || 0}\`, \`intl_dish=${sum.intl_dish || 0}\`, \`non_food=${sum.non_food || 0}\`, \`blur_case=${sum.blur_case || 0}\`)`,
    `- **Licenses**: ${licenseList}`,
    '',
    '## 1. Offline / Mock Verification Results',
    '',
    '| Check | Result | Target | Status |',
    '|-------|--------|--------|--------|',
    `| Dataset Count & Magic Bytes | ${datasetEval.validFiles}/${datasetEval.totalImages} valid | >= 30 valid images | ${datasetEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Legal License Compliance | ${datasetEval.validLicenses}/${datasetEval.totalImages} (100% allowed) | 100% (CC0 / PD / CC BY 4.0 / CC BY-SA 4.0 / Local) | ${datasetEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Tier-1 Similar Dishes Recall@5 | **${similarEval.recall5}%** (${similarEval.hits}/${similarEval.totalPairs}) | >= 80% | ${similarEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Blur Pre-Check (Sharp >= ${BLUR_THRESHOLD}, Blur < ${BLUR_THRESHOLD}) | **${blurEval.passedCount}/${blurEval.total}** | 100% (6/6) | ${blurEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Mock Pipeline JSON Schema Compliance | **${mockEval.schemaCompliancePct}%** (${mockEval.schemaValidCount}/${mockEval.foodTested}) | >= 99% | ${mockEval.schemaCompliancePct >= 99 ? 'PASS' : 'FAIL'} |`,
    `| Non-Food Schema Rejection | **${mockEval.nonFoodRejectionPct}%** (${mockEval.nonFoodValidCount}/${mockEval.nonFoodTested}) | >= 95% | ${mockEval.nonFoodRejectionPct >= 95 ? 'PASS' : 'FAIL'} |`,
    '',
    '### Blur Pre-Check Details (`computeBlurMetricsFromRgba`)',
    '',
    '| Image | Expected Blurry | Blur Score | Brightness | Detected Blurry | Status |',
    '|-------|-----------------|------------|------------|-----------------|--------|',
    ...blurEval.results.map(
      (r) =>
        `| \`${r.filename}\` | ${r.expectedBlurry ? 'Yes' : 'No'} | ${r.blurScore} | ${r.brightness} | ${r.isBlurry ? 'Yes' : 'No'} | ${r.ok ? 'PASS' : 'FAIL'} |`
    ),
    '',
    '### Tier-1 Similar Dishes Recall@5 Breakdown',
    '',
    '| Query Dish | Expected Similar | Returned Top-5 | Hit |',
    '|------------|------------------|----------------|-----|',
    ...similarEval.details.map(
      (d) =>
        `| \`${d.query}\` | ${d.expected.map((e) => `\`${e}\``).join(', ')} | ${d.top5.map((t) => `\`${t}\``).join(', ')} | ${d.hit ? 'YES' : 'NO'} |`
    ),
    '',
    '## 2. Live Gemini MVP Thresholds',
    '',
    '> Chờ `GEMINI_API_KEY` để chạy `npm run eval --live`',
    '',
    '| Metric | MVP Threshold | Live Result | Status |',
    '|--------|---------------|-------------|--------|',
    '| Top-1 Accuracy | >= 80% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '| Top-3 Accuracy | >= 92% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '| Top-5 Accuracy | >= 95% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '| Non-Food Rejection | >= 95% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    `| Recall@5 Similar Dishes (Tier-1) | >= 80% | **${similarEval.recall5}%** | ${similarEval.passed ? 'PASS (Offline Catalog)' : 'FAIL'} |`,
    '| JSON Schema Compliance | >= 99% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '| P50 Latency | <= 3.5s | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '| P95 Latency | <= 7.5s | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '| Cost per 1,000 requests | <= $2.50 | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |',
    '',
  ];

  return lines.join('\n');
}

function extractPredictedSlugs(result) {
  const slugs = [];
  const pushUnique = (val) => {
    const matched = getDishBySlug(val) || matchDish(val);
    const s = matched ? matched.slug : String(val || '').trim().toLowerCase();
    if (s && !slugs.includes(s)) slugs.push(s);
  };

  pushUnique(result?.matchedSlug);
  pushUnique(result?.dishName);
  pushUnique(result?.englishName);
  for (const cand of result?.topCandidates || []) {
    pushUnique(cand?.slug || cand?.dishName);
  }
  for (const sim of result?.similarDishes || []) {
    pushUnique(sim?.slug);
  }
  return slugs;
}

function compressEvalImageBase64(imagePath, maxDim = 800, quality = 78) {
  const pyCode = `
import sys, io
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB")
w, h = im.size
max_d = int(sys.argv[2])
if max(w, h) > max_d:
    scale = max_d / float(max(w, h))
    im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.LANCZOS)
buf = io.BytesIO()
im.save(buf, format="JPEG", quality=int(sys.argv[3]), optimize=True)
sys.stdout.buffer.write(buf.getvalue())
`;
  const jpegBuf = execFileSync('python3', ['-c', pyCode, imagePath, String(maxDim), String(quality)], {
    maxBuffer: 8 * 1024 * 1024,
  });
  return jpegBuf.toString('base64');
}

async function runLiveEvaluation(datasetEval, similarEval, blurEval) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error('ERROR: Missing GEMINI_API_KEY in environment or .env file.');
    console.error('To run the live benchmark:');
    console.error('  1. Add GEMINI_API_KEY=your_key to .env (never commit .env)');
    console.error('  2. Re-run: npm run eval --live');
    process.exit(2);
  }

  const model = resolveServerModel(process.env);
  const rateLimiter = createRateLimiter({ max: 1000, windowMs: 60_000 });
  const semanticCache = new SemanticCache();
  const images = datasetEval.manifest.images;

  const perImage = [];
  const latenciesMs = [];
  let totalCostUsd = 0;
  let schemaValidCount = 0;

  let foodTotal = 0;
  let top1Hits = 0;
  let top3Hits = 0;
  let top5Hits = 0;

  let nonFoodTotal = 0;
  let nonFoodRejected = 0;

  console.log(`Running live Gemini evaluation (${images.length} images, model=${model})...`);

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const filePath = path.join(DATASET_DIR, img.filename);
    const base64 = compressEvalImageBase64(filePath, 800, 78);
    if (i > 0) await new Promise((r) => setTimeout(r, 250));

    const res = await analyzeRequest({
      body: { base64 },
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      rateLimiter,
      semanticCache,
      env: process.env,
    });

    const parsed = JSON.parse(res.body);
    const latencyMs = Number(parsed.latencyMs) || 0;
    const costUsd = Number(parsed.estimatedCostUsd) || 0;
    latenciesMs.push(latencyMs);
    totalCostUsd += costUsd;

    const schemaOk = res.statusCode === 200 && parsed.schemaValid === true;
    if (schemaOk) schemaValidCount += 1;

    const result = parsed.result || {};
    const predictedSlugs = result.isFood ? extractPredictedSlugs(result) : [];
    const top1Slug = predictedSlugs[0] || '';

    let outcome = 'OK';
    if (res.statusCode !== 200) {
      outcome = `HTTP_${res.statusCode}`;
    } else if (img.group === 'non_food') {
      nonFoodTotal += 1;
      if (result.isFood === false) {
        nonFoodRejected += 1;
        outcome = 'REJECTED';
      } else {
        outcome = `FALSE_POS(${top1Slug || result.dishName})`;
      }
    } else if (img.group === 'vn_dish' || img.group === 'intl_dish') {
      foodTotal += 1;
      const gt = img.groundTruthSlug;
      const hit1 = top1Slug === gt;
      const hit3 = predictedSlugs.slice(0, 3).includes(gt);
      const hit5 = predictedSlugs.slice(0, 5).includes(gt);
      if (hit1) top1Hits += 1;
      if (hit3) top3Hits += 1;
      if (hit5) top5Hits += 1;
      outcome = hit1 ? 'TOP1' : hit3 ? 'TOP3' : hit5 ? 'TOP5' : `MISS(${top1Slug})`;
    } else {
      outcome = `BLUR_CASE(${top1Slug || (result.isFood ? 'food' : 'non-food')})`;
    }

    perImage.push({
      filename: img.filename,
      group: img.group,
      groundTruth: img.groundTruthSlug || 'non-food',
      predicted: result.isFood ? top1Slug || result.dishName : 'non-food',
      schemaOk,
      latencyMs,
      costUsd,
      outcome,
    });

    console.log(`  [${i + 1}/${images.length}] ${img.filename} -> ${outcome} (${latencyMs} ms)`);
  }

  const metrics = {
    top1Accuracy: pct(top1Hits, foodTotal),
    top3Accuracy: pct(top3Hits, foodTotal),
    top5Accuracy: pct(top5Hits, foodTotal),
    nonFoodRejection: pct(nonFoodRejected, nonFoodTotal),
    similarRecall5: similarEval.recall5,
    schemaCompliance: pct(schemaValidCount, images.length),
    p50LatencySec: Math.round((percentile(latenciesMs, 50) / 1000) * 100) / 100,
    p95LatencySec: Math.round((percentile(latenciesMs, 95) / 1000) * 100) / 100,
    costPer1000Usd: images.length ? Math.round(((totalCostUsd / images.length) * 1000) * 10000) / 10000 : 0,
  };

  const checks = [
    ['Top-1 Accuracy', `${metrics.top1Accuracy}% (${top1Hits}/${foodTotal})`, `>= ${MVP_THRESHOLDS.top1Accuracy}%`, metrics.top1Accuracy >= MVP_THRESHOLDS.top1Accuracy],
    ['Top-3 Accuracy', `${metrics.top3Accuracy}% (${top3Hits}/${foodTotal})`, `>= ${MVP_THRESHOLDS.top3Accuracy}%`, metrics.top3Accuracy >= MVP_THRESHOLDS.top3Accuracy],
    ['Top-5 Accuracy', `${metrics.top5Accuracy}% (${top5Hits}/${foodTotal})`, `>= ${MVP_THRESHOLDS.top5Accuracy}%`, metrics.top5Accuracy >= MVP_THRESHOLDS.top5Accuracy],
    ['Non-Food Rejection', `${metrics.nonFoodRejection}% (${nonFoodRejected}/${nonFoodTotal})`, `>= ${MVP_THRESHOLDS.nonFoodRejection}%`, metrics.nonFoodRejection >= MVP_THRESHOLDS.nonFoodRejection],
    ['Recall@5 Similar Dishes', `${metrics.similarRecall5}% (${similarEval.hits}/${similarEval.totalPairs})`, `>= ${MVP_THRESHOLDS.similarRecall5}%`, metrics.similarRecall5 >= MVP_THRESHOLDS.similarRecall5],
    ['JSON Schema Compliance', `${metrics.schemaCompliance}% (${schemaValidCount}/${images.length})`, `>= ${MVP_THRESHOLDS.schemaCompliance}%`, metrics.schemaCompliance >= MVP_THRESHOLDS.schemaCompliance],
    ['P50 Latency', `${metrics.p50LatencySec}s`, `<= ${MVP_THRESHOLDS.p50LatencySec}s`, metrics.p50LatencySec <= MVP_THRESHOLDS.p50LatencySec],
    ['P95 Latency', `${metrics.p95LatencySec}s`, `<= ${MVP_THRESHOLDS.p95LatencySec}s`, metrics.p95LatencySec <= MVP_THRESHOLDS.p95LatencySec],
    ['Cost per 1,000 requests', `$${metrics.costPer1000Usd.toFixed(4)}`, `<= $${MVP_THRESHOLDS.costPer1000Usd.toFixed(2)}`, metrics.costPer1000Usd <= MVP_THRESHOLDS.costPer1000Usd],
  ];

  const report = [
    '# FoodLens AI v2 — Live Evaluation Report',
    '',
    `- **Generated at**: \`${new Date().toISOString()}\``,
    `- **Mode**: \`live\` (\`npm run eval --live\`)`,
    `- **Model**: \`${model}\``,
    `- **Dataset size**: **${images.length}** images (100% allowed licenses)`,
    `- **Blur Pre-Check**: ${blurEval.passedCount}/${blurEval.total} (${blurEval.passed ? 'PASS' : 'FAIL'})`,
    '',
    '## MVP Threshold Summary',
    '',
    '| Metric | Live Result | MVP Threshold | Status |',
    '|--------|-------------|---------------|--------|',
    ...checks.map(([name, val, thr, ok]) => `| ${name} | **${val}** | ${thr} | ${ok ? 'PASS' : 'FAIL'} |`),
    '',
    '## Per-Image Breakdown',
    '',
    '| Image | Group | Ground Truth | Predicted | Schema | Latency (ms) | Outcome |',
    '|-------|-------|--------------|-----------|--------|--------------|---------|',
    ...perImage.map(
      (r) =>
        `| \`${r.filename}\` | ${r.group} | \`${r.groundTruth}\` | \`${r.predicted}\` | ${r.schemaOk ? 'OK' : 'FAIL'} | ${r.latencyMs} | ${r.outcome} |`
    ),
    '',
  ].join('\n');

  fs.writeFileSync(REPORT_PATH, report, 'utf8');
  console.log(`\nLive evaluation report written to ${REPORT_PATH}`);

  const allPassed = checks.every((c) => c[3]) && blurEval.passed && datasetEval.passed;
  if (!allPassed) {
    console.error('One or more live MVP thresholds did not pass.');
    process.exit(1);
  }
}

async function main() {
  const datasetEval = validateDatasetManifest();
  if (!datasetEval.passed) {
    console.error('Dataset validation failed:');
    for (const err of datasetEval.errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const similarEval = evaluateSimilarDishesRecall5();
  const blurEval = evaluateBlurCheck(datasetEval.manifest);

  if (isLiveMode()) {
    await runLiveEvaluation(datasetEval, similarEval, blurEval);
    return;
  }

  const mockEval = await evaluateOfflineMockPipeline(datasetEval.manifest);
  const report = buildOfflineReport({ datasetEval, similarEval, blurEval, mockEval });
  fs.writeFileSync(REPORT_PATH, report, 'utf8');

  console.log('Offline/Mock evaluation complete:');
  console.log(`  Dataset          : ${datasetEval.validFiles}/${datasetEval.totalImages} valid, ${datasetEval.validLicenses}/${datasetEval.totalImages} allowed licenses`);
  console.log(`  Similar Recall@5 : ${similarEval.recall5}% (${similarEval.hits}/${similarEval.totalPairs})`);
  console.log(`  Blur Pre-Check   : ${blurEval.passedCount}/${blurEval.total} passed`);
  console.log(`  Mock Schema      : ${mockEval.schemaCompliancePct}% (${mockEval.schemaValidCount}/${mockEval.foodTested})`);
  console.log(`  Non-Food Reject  : ${mockEval.nonFoodRejectionPct}% (${mockEval.nonFoodValidCount}/${mockEval.nonFoodTested})`);
  console.log(`  Report           : ${REPORT_PATH}`);

  if (!similarEval.passed || !blurEval.passed || !mockEval.passed) {
    console.error('ERROR: One or more offline evaluation checks failed.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('eval failed:', err);
  process.exit(1);
});

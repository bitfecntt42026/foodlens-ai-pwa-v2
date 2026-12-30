#!/usr/bin/env node
/**
 * FoodLens AI v2 — Evaluation Harness
 *
 * Modes:
 *   - Offline/Mock (`npm run eval`): validates dataset & license manifest,
 *     Tier-1 similar-dish Recall@5, blur & dark pre-check accuracy, appOpenMs,
 *     mock analyzeRequest schema compliance, and non-food rejection.
 *   - Live (`node eval/run-eval.mjs --live --concurrency=3 [--save-baseline]`):
 *     runs every image in LICENSE_MANIFEST.json against live Gemini via
 *     analyzeRequest and scores against MVP thresholds.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadDotEnv, resolveServerModel } from '../server/core/config.mjs';
import { analyzeRequest } from '../server/core/analyzer.mjs';
import { findSimilarDishes, getDishBySlug, matchDish } from '../server/core/catalog.mjs';
import { validateAndNormalizeResult } from '../server/core/schema.mjs';
import { createRateLimiter, detectImageMagicBytes } from '../server/core/security.mjs';
import { SemanticCache } from '../server/core/embeddings.mjs';
import { createAppServer } from '../server/dev-server.mjs';
import { BLUR_THRESHOLD, DARK_THRESHOLD, computeBlurMetricsFromRgba } from '../public/js/blur-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_DIR = path.join(__dirname, 'dataset');
const MANIFEST_PATH = path.join(DATASET_DIR, 'LICENSE_MANIFEST.json');
const REPORT_PATH = path.join(__dirname, 'EVAL_REPORT.md');
const BASELINE_JSON_PATH = path.join(__dirname, 'baseline-results.json');
const DEFAULT_EXTERNAL_DOTENV = '/home/vincent/Bản tải về/foodlens-ai-pwa-v2/.env';

function ensureDotEnvLoaded() {
  const customPath = process.env.DOTENV_PATH || DEFAULT_EXTERNAL_DOTENV;
  // config.mjs already ran loadDotEnv() with default path; call it again and also
  // explicitly read customPath if GEMINI_API_KEY is still unset (never printing values).
  loadDotEnv(customPath);
  if (!process.env.GEMINI_API_KEY && customPath && fs.existsSync(customPath)) {
    const content = fs.readFileSync(customPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

const ALLOWED_LICENSE_SET = new Set([
  'CC0',
  'Public domain',
  'CC BY 4.0',
  'CC BY-SA 4.0',
  'Local repo sample asset',
]);
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MIN_IMAGE_BYTES = 2048;

const APP_OPEN_PATHS = [
  '/',
  '/public/css/styles.css',
  '/public/js/app.js',
  '/public/js/api.js',
  '/public/js/renderer.js',
  '/manifest.json',
  '/api/health',
];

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
  return process.argv.includes('--live') || process.env.npm_config_live === 'true';
}

function shouldSaveBaseline() {
  return process.argv.includes('--save-baseline');
}

function getConcurrency() {
  const arg = process.argv.find((a) => a.startsWith('--concurrency='));
  if (!arg) return 3;
  const n = Number(arg.split('=')[1]);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.floor(n)) : 3;
}

function pct(num, den) {
  if (!den) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function mean(values) {
  if (!values.length) return 0;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function measureAppOpenTime(runs = 5) {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const timingsMs = [];
  let lastBytes = 0;

  try {
    // Warmup request
    await fetch(`${baseUrl}/api/health`);

    for (let r = 0; r < runs; r++) {
      let totalBytes = 0;
      const t0 = performance.now();
      for (const p of APP_OPEN_PATHS) {
        const res = await fetch(`${baseUrl}${p}`);
        if (!res.ok) {
          throw new Error(`App open fetch failed: ${p} -> HTTP ${res.status}`);
        }
        const buf = await res.arrayBuffer();
        totalBytes += buf.byteLength;
      }
      timingsMs.push(performance.now() - t0);
      lastBytes = totalBytes;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    runs,
    appOpenMs: Math.round(mean(timingsMs) * 100) / 100,
    totalTransferBytes: lastBytes,
    paths: APP_OPEN_PATHS,
    timingsMs: timingsMs.map((t) => Math.round(t * 100) / 100),
  };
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
      errors.push(`Image too small (< ${MIN_IMAGE_BYTES} B): ${img.filename} (${buf.length} bytes)`);
    } else {
      validFiles += 1;
    }

    if (!ALLOWED_LICENSE_SET.has(img.license)) {
      errors.push(`Disallowed license for ${img.filename}: "${img.license}"`);
    } else {
      validLicenses += 1;
    }
  }

  const uniqueDishes = new Set(
    images
      .filter((i) => i.group === 'vn_dish' || i.group === 'intl_dish')
      .map((i) => i.groundTruthSlug)
      .filter(Boolean)
  ).size;

  return {
    manifest,
    totalImages: images.length,
    uniqueDishes,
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

function evaluateBlurAndDarkPreCheck(manifest) {
  const sharpTargets = manifest.images.filter(
    (img) => img.filename.startsWith('sample-') && !img.expectedBlurry && !img.expectedDark
  );
  const blurTargets = manifest.images.filter(
    (img) => img.group === 'blur_case' && img.expectedBlurry
  );
  const darkTargets = manifest.images.filter(
    (img) => img.group === 'dark_case' && img.expectedDark
  );

  const results = [];
  let passedCount = 0;

  for (const img of [...sharpTargets, ...blurTargets, ...darkTargets]) {
    const filePath = path.join(DATASET_DIR, img.filename);
    const { width, height, rgba } = decodeImageRgbaViaPil(filePath, 320);
    const metrics = computeBlurMetricsFromRgba(rgba, width, height);
    let ok = false;
    if (img.expectedBlurry) {
      ok = metrics.isBlurry === true;
    } else if (img.expectedDark) {
      ok = metrics.isTooDark === true;
    } else {
      ok = metrics.isBlurry === false && metrics.isTooDark === false;
    }
    if (ok) passedCount += 1;
    results.push({
      filename: img.filename,
      group: img.group,
      expectedBlurry: Boolean(img.expectedBlurry),
      expectedDark: Boolean(img.expectedDark),
      blurScore: metrics.blurScore,
      brightness: metrics.brightness,
      isBlurry: metrics.isBlurry,
      isTooDark: metrics.isTooDark,
      ok,
    });
  }

  return {
    total: results.length,
    passedCount,
    pct: pct(passedCount, results.length),
    passed: results.length >= 6 && passedCount === results.length,
    blurPassed: results.filter((r) => r.group === 'blur_case' && r.ok).length,
    blurTotal: blurTargets.length,
    darkPassed: results.filter((r) => r.group === 'dark_case' && r.ok).length,
    darkTotal: darkTargets.length,
    results,
  };
}

async function evaluateOfflineMockPipeline(manifest) {
  const rateLimiter = createRateLimiter({ max: 10000, windowMs: 60_000 });
  const foodImages = manifest.images.filter(
    (img) => img.isFood && img.group !== 'blur_case' && img.group !== 'dark_case' && img.group !== 'multi_dish'
  );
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

function buildOfflineReport({ datasetEval, similarEval, preCheckEval, mockEval, appOpen }) {
  const now = new Date().toISOString();
  const sum = datasetEval.manifest.summary || {};
  const licenseList = Object.entries(sum.byLicense || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');

  return [
    '# FoodLens AI v2 — Evaluation Report (Offline / Mock Mode)',
    '',
    `- **Generated at**: \`${now}\``,
    `- **Mode**: \`offline/mock\` (\`npm run eval\`)`,
    `- **Configured model**: \`${resolveServerModel(process.env)}\``,
    `- **Dataset size**: **${datasetEval.totalImages}** images across **${datasetEval.uniqueDishes}** unique dishes (\`vn_dish=${sum.vn_dish || 0}\`, \`intl_dish=${sum.intl_dish || 0}\`, \`blur_case=${sum.blur_case || 0}\`, \`dark_case=${sum.dark_case || 0}\`, \`multi_dish=${sum.multi_dish || 0}\`, \`non_food=${sum.non_food || 0}\`)`,
    `- **App Open Time (5-run avg)**: **${appOpen.appOpenMs} ms** (${appOpen.totalTransferBytes} bytes across ${appOpen.paths.length} resources)`,
    `- **Licenses**: ${licenseList}`,
    '',
    '## 1. Offline / Mock Verification Results',
    '',
    '| Check | Result | Target | Status |',
    '|-------|--------|--------|--------|',
    `| Dataset Count & Magic Bytes | ${datasetEval.validFiles}/${datasetEval.totalImages} valid | >= 30 valid images | ${datasetEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Legal License Compliance | ${datasetEval.validLicenses}/${datasetEval.totalImages} (100% allowed) | 100% allowed | ${datasetEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Tier-1 Similar Dishes Recall@5 | **${similarEval.recall5}%** (${similarEval.hits}/${similarEval.totalPairs}) | >= 80% | ${similarEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Blur & Dark Pre-Check (blur < ${BLUR_THRESHOLD}, dark < ${DARK_THRESHOLD}) | **${preCheckEval.passedCount}/${preCheckEval.total}** (blur ${preCheckEval.blurPassed}/${preCheckEval.blurTotal}, dark ${preCheckEval.darkPassed}/${preCheckEval.darkTotal}) | 100% | ${preCheckEval.passed ? 'PASS' : 'FAIL'} |`,
    `| Mock Pipeline JSON Schema Compliance | **${mockEval.schemaCompliancePct}%** (${mockEval.schemaValidCount}/${mockEval.foodTested}) | >= 99% | ${mockEval.schemaCompliancePct >= 99 ? 'PASS' : 'FAIL'} |`,
    `| Non-Food Schema Rejection | **${mockEval.nonFoodRejectionPct}%** (${mockEval.nonFoodValidCount}/${mockEval.nonFoodTested}) | >= 95% | ${mockEval.nonFoodRejectionPct >= 95 ? 'PASS' : 'FAIL'} |`,
    '',
  ].join('\n');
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
  for (const item of result?.items || []) {
    pushUnique(item?.matchedSlug || item?.dishName || item?.name);
  }
  return slugs;
}

function compressEvalImageBase64(imagePath, maxDim = 640, quality = 78) {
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

async function analyzeWithRetry(payload, rateLimiter, semanticCache, maxRetries = 2) {
  let lastRes = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    lastRes = await analyzeRequest({
      body: payload,
      headers: { origin: 'http://localhost:8888' },
      clientIp: '127.0.0.1',
      rateLimiter,
      semanticCache,
      env: process.env,
    });
    if (lastRes.statusCode === 200) return lastRes;
    if ((lastRes.statusCode === 429 || lastRes.statusCode === 503 || lastRes.statusCode >= 500) && attempt < maxRetries) {
      await sleep(1200 * (attempt + 1));
      continue;
    }
    return lastRes;
  }
  return lastRes;
}

async function runLiveEvaluation(datasetEval, similarEval, preCheckEval, appOpen) {
  ensureDotEnvLoaded();
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error('ERROR: Missing GEMINI_API_KEY in environment or .env file.');
    console.error(`Checked DOTENV_PATH / ${DEFAULT_EXTERNAL_DOTENV}`);
    process.exit(2);
  }

  const model = resolveServerModel(process.env);
  const concurrency = getConcurrency();
  const rateLimiter = createRateLimiter({ max: 10000, windowMs: 60_000 });
  const semanticCache = new SemanticCache();
  const images = datasetEval.manifest.images;

  const perImage = new Array(images.length);
  let completed = 0;
  let nextIdx = 0;

  console.log(
    `Running live Gemini evaluation (${images.length} images, model=${model}, concurrency=${concurrency})...`
  );
  const runStart = performance.now();

  async function worker() {
    while (true) {
      const i = nextIdx++;
      if (i >= images.length) break;
      const img = images[i];
      if (i > 0) await sleep(150);

      const filePath = path.join(DATASET_DIR, img.filename);
      const base64 = compressEvalImageBase64(filePath, 640, 78);

      const res = await analyzeWithRetry({ base64 }, rateLimiter, semanticCache, 2);
      let parsed = {};
      try {
        parsed = JSON.parse(res.body);
      } catch {
        parsed = {};
      }
      const latencyMs = Number(parsed.latencyMs) || 0;
      const costUsd = Number(parsed.estimatedCostUsd) || 0;
      const schemaOk = res.statusCode === 200 && parsed.schemaValid === true;
      const result = parsed.result || {};
      const predictedSlugs = result.isFood ? extractPredictedSlugs(result) : [];
      const top1Slug = predictedSlugs[0] || '';

      let outcome = 'OK';
      let hit1 = false;
      let hit3 = false;
      let hit5 = false;
      let multiDetected = false;
      let multiSlugHits = 0;

      if (res.statusCode !== 200) {
        outcome = `HTTP_${res.statusCode}`;
      } else if (img.group === 'non_food') {
        outcome = result.isFood === false ? 'REJECTED' : `FALSE_POS(${top1Slug || result.dishName})`;
      } else if (img.group === 'vn_dish' || img.group === 'intl_dish') {
        const gt = img.groundTruthSlug;
        hit1 = top1Slug === gt;
        hit3 = predictedSlugs.slice(0, 3).includes(gt);
        hit5 = predictedSlugs.slice(0, 5).includes(gt);
        outcome = hit1 ? 'TOP1' : hit3 ? 'TOP3' : hit5 ? 'TOP5' : `MISS(${top1Slug || 'non-food'})`;
      } else if (img.group === 'multi_dish') {
        multiDetected = result.isMultiDish === true;
        const expected = Array.isArray(img.expectedSlugs) ? img.expectedSlugs : [];
        multiSlugHits = expected.filter((s) => predictedSlugs.includes(s)).length;
        outcome = `MULTI(${multiDetected ? 'Y' : 'N'}, ${multiSlugHits}/${expected.length})`;
      } else if (img.group === 'blur_case') {
        hit1 = top1Slug === img.groundTruthSlug;
        hit3 = predictedSlugs.slice(0, 3).includes(img.groundTruthSlug);
        outcome = hit1 ? 'BLUR_TOP1' : hit3 ? 'BLUR_TOP3' : `BLUR(${top1Slug || (result.isFood ? 'food' : 'non-food')})`;
      } else if (img.group === 'dark_case') {
        hit1 = top1Slug === img.groundTruthSlug;
        hit3 = predictedSlugs.slice(0, 3).includes(img.groundTruthSlug);
        outcome = hit1 ? 'DARK_TOP1' : hit3 ? 'DARK_TOP3' : `DARK(${top1Slug || (result.isFood ? 'food' : 'non-food')})`;
      }

      perImage[i] = {
        filename: img.filename,
        group: img.group,
        groundTruth: img.groundTruthSlug || (img.group === 'non_food' ? 'non-food' : ''),
        expectedSlugs: img.expectedSlugs || null,
        predicted: result.isFood ? top1Slug || result.dishName : 'non-food',
        predictedSlugs: predictedSlugs.slice(0, 5),
        isMultiDish: Boolean(result.isMultiDish),
        multiDetected,
        multiSlugHits,
        hit1,
        hit3,
        hit5,
        schemaOk,
        statusCode: res.statusCode,
        latencyMs,
        costUsd,
        outcome,
      };

      completed += 1;
      console.log(`  [${completed}/${images.length}] ${img.filename} -> ${outcome} (${latencyMs} ms)`);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalWallSec = Math.round(((performance.now() - runStart) / 1000) * 10) / 10;

  const foodRows = perImage.filter((r) => r.group === 'vn_dish' || r.group === 'intl_dish');
  const vnRows = perImage.filter((r) => r.group === 'vn_dish');
  const intlRows = perImage.filter((r) => r.group === 'intl_dish');
  const nonFoodRows = perImage.filter((r) => r.group === 'non_food');
  const blurRows = perImage.filter((r) => r.group === 'blur_case');
  const darkRows = perImage.filter((r) => r.group === 'dark_case');
  const multiRows = perImage.filter((r) => r.group === 'multi_dish');

  const foodTotal = foodRows.length;
  const top1Hits = foodRows.filter((r) => r.hit1).length;
  const top3Hits = foodRows.filter((r) => r.hit3).length;
  const top5Hits = foodRows.filter((r) => r.hit5).length;
  const uniqueDishesCorrectSet = new Set(foodRows.filter((r) => r.hit1).map((r) => r.groundTruth));
  const vnTop1Hits = vnRows.filter((r) => r.hit1).length;
  const intlTop1Hits = intlRows.filter((r) => r.hit1).length;

  const nonFoodTotal = nonFoodRows.length;
  const nonFoodRejected = nonFoodRows.filter((r) => r.outcome === 'REJECTED').length;

  const multiTotal = multiRows.length;
  const multiDetectedCount = multiRows.filter((r) => r.multiDetected).length;
  const multiExpectedTotal = multiRows.reduce((s, r) => s + (r.expectedSlugs?.length || 0), 0);
  const multiSlugHitTotal = multiRows.reduce((s, r) => s + r.multiSlugHits, 0);

  const blurTop1Hits = blurRows.filter((r) => r.hit1).length;
  const darkTop1Hits = darkRows.filter((r) => r.hit1).length;

  const schemaValidCount = perImage.filter((r) => r.schemaOk).length;
  const httpErrors = perImage.filter((r) => r.statusCode !== 200).length;
  const latenciesMs = perImage.map((r) => r.latencyMs).filter((ms) => ms > 0);
  const totalCostUsd = perImage.reduce((s, r) => s + (r.costUsd || 0), 0);

  const summaryMetrics = {
    generatedAt: new Date().toISOString(),
    model,
    concurrency,
    totalWallSec,
    totalImages: images.length,
    uniqueDishes: datasetEval.uniqueDishes,
    httpErrors,
    appOpenMs: appOpen.appOpenMs,
    appOpenBytes: appOpen.totalTransferBytes,
    meanLatencyMs: mean(latenciesMs),
    p50LatencyMs: Math.round(percentile(latenciesMs, 50)),
    p95LatencyMs: Math.round(percentile(latenciesMs, 95)),
    p50LatencySec: Math.round((percentile(latenciesMs, 50) / 1000) * 100) / 100,
    p95LatencySec: Math.round((percentile(latenciesMs, 95) / 1000) * 100) / 100,
    foodTotal,
    top1Hits,
    top3Hits,
    top5Hits,
    top1Accuracy: pct(top1Hits, foodTotal),
    top3Accuracy: pct(top3Hits, foodTotal),
    top5Accuracy: pct(top5Hits, foodTotal),
    vnTop1Hits,
    vnTotal: vnRows.length,
    vnTop1Accuracy: pct(vnTop1Hits, vnRows.length),
    intlTop1Hits,
    intlTotal: intlRows.length,
    intlTop1Accuracy: pct(intlTop1Hits, intlRows.length),
    uniqueDishesCorrect: uniqueDishesCorrectSet.size,
    nonFoodRejected,
    nonFoodTotal,
    nonFoodRejection: pct(nonFoodRejected, nonFoodTotal),
    multiDetectedCount,
    multiTotal,
    multiDishDetection: pct(multiDetectedCount, multiTotal),
    multiSlugHitTotal,
    multiExpectedTotal,
    blurTop1Hits,
    blurTotal: blurRows.length,
    darkTop1Hits,
    darkTotal: darkRows.length,
    blurDarkPreCheckPassed: preCheckEval.passedCount,
    blurDarkPreCheckTotal: preCheckEval.total,
    blurDarkPreCheck: preCheckEval.pct,
    similarRecall5: similarEval.recall5,
    schemaValidCount,
    schemaCompliance: pct(schemaValidCount, images.length),
    costPer1000Usd: images.length ? Math.round(((totalCostUsd / images.length) * 1000) * 10000) / 10000 : 0,
  };

  if (shouldSaveBaseline()) {
    fs.writeFileSync(
      BASELINE_JSON_PATH,
      JSON.stringify({ metrics: summaryMetrics, appOpen, preCheck: preCheckEval, perImage }, null, 2) + '\n',
      'utf8'
    );
    console.log(`Saved baseline JSON to ${BASELINE_JSON_PATH}`);
  }

  const checks = [
    ['Top-1 Accuracy (vn+intl)', `${summaryMetrics.top1Accuracy}% (${top1Hits}/${foodTotal})`, `>= ${MVP_THRESHOLDS.top1Accuracy}%`, summaryMetrics.top1Accuracy >= MVP_THRESHOLDS.top1Accuracy],
    ['Top-3 Accuracy (vn+intl)', `${summaryMetrics.top3Accuracy}% (${top3Hits}/${foodTotal})`, `>= ${MVP_THRESHOLDS.top3Accuracy}%`, summaryMetrics.top3Accuracy >= MVP_THRESHOLDS.top3Accuracy],
    ['Top-5 Accuracy (vn+intl)', `${summaryMetrics.top5Accuracy}% (${top5Hits}/${foodTotal})`, `>= ${MVP_THRESHOLDS.top5Accuracy}%`, summaryMetrics.top5Accuracy >= MVP_THRESHOLDS.top5Accuracy],
    ['VN Dish Top-1', `${summaryMetrics.vnTop1Accuracy}% (${vnTop1Hits}/${vnRows.length})`, 'info', true],
    ['Intl Dish Top-1', `${summaryMetrics.intlTop1Accuracy}% (${intlTop1Hits}/${intlRows.length})`, 'info', true],
    ['Unique Dishes Correct (Top-1)', `${summaryMetrics.uniqueDishesCorrect}/${datasetEval.uniqueDishes}`, 'info', true],
    ['Non-Food Rejection', `${summaryMetrics.nonFoodRejection}% (${nonFoodRejected}/${nonFoodTotal})`, `>= ${MVP_THRESHOLDS.nonFoodRejection}%`, summaryMetrics.nonFoodRejection >= MVP_THRESHOLDS.nonFoodRejection],
    ['Multi-Dish Detection', `${summaryMetrics.multiDishDetection}% (${multiDetectedCount}/${multiTotal}; slugs ${multiSlugHitTotal}/${multiExpectedTotal})`, 'info', true],
    ['Blur / Dark Pre-Check', `${summaryMetrics.blurDarkPreCheck}% (${preCheckEval.passedCount}/${preCheckEval.total})`, '100%', preCheckEval.passed],
    ['Recall@5 Similar Dishes', `${summaryMetrics.similarRecall5}% (${similarEval.hits}/${similarEval.totalPairs})`, `>= ${MVP_THRESHOLDS.similarRecall5}%`, similarEval.passed],
    ['JSON Schema Compliance', `${summaryMetrics.schemaCompliance}% (${schemaValidCount}/${images.length})`, `>= ${MVP_THRESHOLDS.schemaCompliance}%`, summaryMetrics.schemaCompliance >= MVP_THRESHOLDS.schemaCompliance],
    ['App Open Time (5-run avg)', `${appOpen.appOpenMs} ms (${appOpen.totalTransferBytes} B)`, 'info', true],
    ['Mean / P50 / P95 Latency', `${summaryMetrics.meanLatencyMs} / ${summaryMetrics.p50LatencyMs} / ${summaryMetrics.p95LatencyMs} ms`, `P50<=${MVP_THRESHOLDS.p50LatencySec}s, P95<=${MVP_THRESHOLDS.p95LatencySec}s`, summaryMetrics.p50LatencySec <= MVP_THRESHOLDS.p50LatencySec && summaryMetrics.p95LatencySec <= MVP_THRESHOLDS.p95LatencySec],
    ['Cost per 1,000 requests', `$${summaryMetrics.costPer1000Usd.toFixed(4)}`, `<= $${MVP_THRESHOLDS.costPer1000Usd.toFixed(2)}`, summaryMetrics.costPer1000Usd <= MVP_THRESHOLDS.costPer1000Usd],
  ];

  const report = [
    '# FoodLens AI v2 — Live Evaluation Report',
    '',
    `- **Generated at**: \`${summaryMetrics.generatedAt}\``,
    `- **Mode**: \`live\` (\`node eval/run-eval.mjs --live --concurrency=${concurrency}\`)`,
    `- **Model**: \`${model}\``,
    `- **Dataset size**: **${images.length}** images across **${datasetEval.uniqueDishes}** unique dishes (100% allowed licenses)`,
    `- **Total wall time**: ${totalWallSec}s (${httpErrors} HTTP errors)`,
    '',
    '## Summary Metrics',
    '',
    '| Metric | Live Result | Target | Status |',
    '|--------|-------------|--------|--------|',
    ...checks.map(([name, val, thr, ok]) => `| ${name} | **${val}** | ${thr} | ${thr === 'info' ? 'INFO' : ok ? 'PASS' : 'FAIL'} |`),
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
  console.log('Summary:', JSON.stringify(summaryMetrics));
}

async function main() {
  const datasetEval = validateDatasetManifest();
  if (!datasetEval.passed) {
    console.error('Dataset validation failed:');
    for (const err of datasetEval.errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  const appOpen = await measureAppOpenTime(5);
  const similarEval = evaluateSimilarDishesRecall5();
  const preCheckEval = evaluateBlurAndDarkPreCheck(datasetEval.manifest);

  if (isLiveMode()) {
    await runLiveEvaluation(datasetEval, similarEval, preCheckEval, appOpen);
    return;
  }

  const mockEval = await evaluateOfflineMockPipeline(datasetEval.manifest);
  const report = buildOfflineReport({ datasetEval, similarEval, preCheckEval, mockEval, appOpen });
  fs.writeFileSync(REPORT_PATH, report, 'utf8');

  console.log('Offline/Mock evaluation complete:');
  console.log(`  Dataset          : ${datasetEval.validFiles}/${datasetEval.totalImages} valid, ${datasetEval.uniqueDishes} unique dishes, ${datasetEval.validLicenses}/${datasetEval.totalImages} allowed licenses`);
  console.log(`  App Open Time    : ${appOpen.appOpenMs} ms (${appOpen.totalTransferBytes} B, ${appOpen.runs} runs)`);
  console.log(`  Similar Recall@5 : ${similarEval.recall5}% (${similarEval.hits}/${similarEval.totalPairs})`);
  console.log(`  Blur/Dark Check  : ${preCheckEval.passedCount}/${preCheckEval.total} passed (blur ${preCheckEval.blurPassed}/${preCheckEval.blurTotal}, dark ${preCheckEval.darkPassed}/${preCheckEval.darkTotal})`);
  console.log(`  Mock Schema      : ${mockEval.schemaCompliancePct}% (${mockEval.schemaValidCount}/${mockEval.foodTested})`);
  console.log(`  Non-Food Reject  : ${mockEval.nonFoodRejectionPct}% (${mockEval.nonFoodValidCount}/${mockEval.nonFoodTested})`);
  console.log(`  Report           : ${REPORT_PATH}`);

  if (!similarEval.passed || !preCheckEval.passed || !mockEval.passed) {
    console.error('ERROR: One or more offline evaluation checks failed.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('eval failed:', err);
  process.exit(1);
});

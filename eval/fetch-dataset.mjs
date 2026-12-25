#!/usr/bin/env node
/**
 * FoodLens AI v2 — Legal Evaluation Dataset Fetcher
 *
 * Downloads >= 30 legally licensed food & non-food images from Wikimedia Commons
 * (strictly CC0, Public domain, CC BY 4.0, CC BY-SA 4.0) plus local sample assets
 * and synthetic blurred variants, then writes eval/dataset/LICENSE_MANIFEST.json.
 *
 * Uses Wikipedia prop=images & Commons list=categorymembers (never CirrusSearch list=search).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectImageMagicBytes } from '../server/core/security.mjs';
import { MAX_IMAGE_BYTES } from '../server/core/config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DATASET_DIR = path.join(__dirname, 'dataset');
const MANIFEST_PATH = path.join(DATASET_DIR, 'LICENSE_MANIFEST.json');
const ASSETS_DIR = path.join(PROJECT_ROOT, 'assets');

const USER_AGENT = 'FoodLensAI-Eval/2.0 (https://github.com/foodlens-ai; educational-eval)';
const REQUEST_DELAY_MS = 150;
const MIN_IMAGE_BYTES = 4096;

export const ALLOWED_LICENSES = [
  'CC0',
  'Public domain',
  'CC BY 4.0',
  'CC BY-SA 4.0',
  'Local repo sample asset',
];

const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const BLOCKED_FILENAME_RE =
  /(logo|icon|flag|map|locator|coat_of_arms|symbol|ambox|stub|edit-clear|question_book|commons-logo|wiki|diagram|chart|poster|menu|sign|text|stamp|drawing|sketch|cartoon|illustration|painting|pizzeria|restaurant|building|exterior|street|festival|museum|portrait|shop|store|noodle-bar|rairaiken)/i;

const LOCAL_SAMPLES = [
  {
    srcFile: 'pho-bo.jpg',
    outName: 'sample-pho-bo.jpg',
    blurName: 'blur-pho-bo.jpg',
    groundTruthSlug: 'pho-bo',
  },
  {
    srcFile: 'banh-mi.jpg',
    outName: 'sample-banh-mi.jpg',
    blurName: 'blur-banh-mi.jpg',
    groundTruthSlug: 'banh-mi',
  },
  {
    srcFile: 'com-tam.jpg',
    outName: 'sample-com-tam.jpg',
    blurName: 'blur-com-tam.jpg',
    groundTruthSlug: 'com-tam',
  },
];

// Vietnamese dishes to fetch from Wikimedia Commons (target: 18-20)
const VN_DISH_TARGETS = [
  { slug: 'pho-bo', enWiki: ['Pho'], viWiki: ['Phở'], categories: ['Pho', 'Phở bò'] },
  { slug: 'pho-ga', enWiki: ['Pho'], viWiki: ['Phở gà'], categories: ['Phở gà', 'Pho'] },
  { slug: 'bun-bo-hue', enWiki: ['Bún bò Huế'], viWiki: ['Bún bò Huế'], categories: ['Bún bò Huế'] },
  { slug: 'bun-rieu', enWiki: ['Bún riêu'], viWiki: ['Bún riêu'], categories: ['Bún riêu'] },
  { slug: 'bun-cha', enWiki: ['Bun cha'], viWiki: ['Bún chả'], categories: ['Bún chả'] },
  { slug: 'bun-thit-nuong', enWiki: ['Bún thịt nướng'], viWiki: ['Bún thịt nướng'], categories: ['Bún thịt nướng'] },
  { slug: 'bun-dau-mam-tom', enWiki: ['Bún đậu mắm tôm'], viWiki: ['Bún đậu mắm tôm'], categories: ['Bún đậu mắm tôm'] },
  { slug: 'hu-tieu-nam-vang', enWiki: ['Hủ tiếu'], viWiki: ['Hủ tiếu'], categories: ['Hủ tiếu'] },
  { slug: 'banh-canh-cua', enWiki: ['Bánh canh'], viWiki: ['Bánh canh'], categories: ['Bánh canh'] },
  { slug: 'mi-quang', enWiki: ['Mì Quảng'], viWiki: ['Mì Quảng'], categories: ['Mì Quảng'] },
  { slug: 'cao-lau', enWiki: ['Cao lầu'], viWiki: ['Cao lầu'], categories: ['Cao lầu'] },
  { slug: 'banh-xeo', enWiki: ['Bánh xèo'], viWiki: ['Bánh xèo'], categories: ['Bánh xèo'] },
  { slug: 'banh-cuon', enWiki: ['Bánh cuốn'], viWiki: ['Bánh cuốn'], categories: ['Bánh cuốn'] },
  { slug: 'goi-cuon', enWiki: ['Gỏi cuốn'], viWiki: ['Gỏi cuốn'], categories: ['Gỏi cuốn'] },
  { slug: 'cha-gio', enWiki: ['Chả giò'], viWiki: ['Chả giò'], categories: ['Chả giò'] },
  { slug: 'bo-kho', enWiki: ['Bò kho'], viWiki: ['Bò kho'], categories: ['Bò kho'] },
  { slug: 'canh-chua-ca', enWiki: ['Canh chua'], viWiki: ['Canh chua'], categories: ['Canh chua'] },
  { slug: 'ca-kho-to', enWiki: ['Vietnamese braised fish'], viWiki: ['Cá kho tộ'], categories: ['Cá kho tộ', 'Vietnamese fish dishes'] },
  { slug: 'xoi-man', enWiki: ['Xôi'], viWiki: ['Xôi'], categories: ['Xôi'] },
  { slug: 'banh-chung', enWiki: ['Bánh chưng'], viWiki: ['Bánh chưng'], categories: ['Bánh chưng'] },
  { slug: 'che-ba-mau', enWiki: ['Chè'], viWiki: ['Chè'], categories: ['Chè'] },
  { slug: 'banh-beo', enWiki: ['Bánh bèo'], viWiki: ['Bánh bèo'], categories: ['Bánh bèo'] },
  { slug: 'banh-bot-loc', enWiki: ['Bánh bột lọc'], viWiki: ['Bánh bột lọc'], categories: ['Bánh bột lọc'] },
  { slug: 'banh-khot', enWiki: ['Bánh khọt'], viWiki: ['Bánh khọt'], categories: ['Bánh khọt'] },
];

// International dishes to fetch from Wikimedia Commons (target: 7-8)
const INTL_DISH_TARGETS = [
  { slug: 'ramen', enWiki: ['Ramen'], categories: ['Ramen', 'Shoyu ramen', 'Tonkotsu ramen'] },
  { slug: 'sushi', enWiki: ['Sushi'], categories: ['Sushi', 'Nigirizushi'] },
  { slug: 'pad-thai', enWiki: ['Pad thai'], categories: ['Pad Thai'] },
  { slug: 'tom-yum', enWiki: ['Tom yum'], categories: ['Tom yum'] },
  { slug: 'bibimbap', enWiki: ['Bibimbap'], categories: ['Bibimbap'] },
  { slug: 'pizza-margherita', enWiki: ['Pizza Margherita'], categories: ['Pizza Margherita'] },
  { slug: 'spaghetti-bolognese', enWiki: ['Bolognese sauce'], categories: ['Spaghetti alla bolognese'] },
  { slug: 'beef-burger', enWiki: ['Hamburger'], categories: ['Hamburgers'] },
  { slug: 'caesar-salad', enWiki: ['Caesar salad'], categories: ['Caesar salad'] },
];

// Non-food negative images (target: 4)
const NON_FOOD_TARGETS = [
  { key: 'laptop', enWiki: ['Laptop'], categories: ['Laptops'] },
  { key: 'keyboard', enWiki: ['Computer keyboard'], categories: ['Computer keyboards'] },
  { key: 'bicycle', enWiki: ['Bicycle'], categories: ['Bicycles'] },
  { key: 'wristwatch', enWiki: ['Watch'], categories: ['Wristwatches'] },
  { key: 'chair', enWiki: ['Chair'], categories: ['Chairs'] },
  { key: 'tree', enWiki: ['Oak'], categories: ['Quercus'] },
];

const VN_TARGET_COUNT = 18;
const INTL_TARGET_COUNT = 8;
const NON_FOOD_TARGET_COUNT = 4;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;
async function politeFetch(url, retries = 2) {
  const now = Date.now();
  const wait = Math.max(0, REQUEST_DELAY_MS - (now - lastRequestAt));
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
      });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          await sleep(500 * (attempt + 1));
          continue;
        }
      }
      return res;
    } catch (err) {
      if (attempt < retries) {
        await sleep(500 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

async function fetchJson(url) {
  const res = await politeFetch(url);
  if (!res || !res.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strictly validate Wikimedia extmetadata license fields.
 * ONLY accepts: CC0, Public domain, CC BY 4.0, CC BY-SA 4.0.
 * Rejects CC BY-SA 3.0, CC BY 2.0, CC BY-NC, CC BY-ND, Fair use, GFDL, etc.
 */
export function normalizeAllowedLicense(shortName = '', usageTerms = '') {
  const s = stripHtml(shortName).trim();
  const u = stripHtml(usageTerms).trim();
  const combined = `${s} | ${u}`.toLowerCase();

  if (!s && !u) return null;

  // Hard rejections: non-commercial, no-derivatives, fair use, older CC versions
  if (
    /\b(nc|nd|non-?commercial|no-?deriv|fair\s*use|copyrighted|all\s*rights\s*reserved|gfdl)\b/i.test(combined) ||
    /\b(2\.0|2\.5|3\.0|1\.0\s*generic)\b/i.test(combined)
  ) {
    return null;
  }

  // CC0
  if (/^cc0(\s+1\.0)?$/i.test(s) || /\bcc0\s*1\.0\b/i.test(combined) || /\bcreative commons zero\b/i.test(combined)) {
    return 'CC0';
  }

  // Public domain
  if (/^(public\s*domain|pd([-\s][a-z0-9]+)?)$/i.test(s) || /^public\s*domain$/i.test(u)) {
    return 'Public domain';
  }

  // CC BY-SA 4.0 (check before CC BY 4.0)
  if (
    /^cc[-\s]?by[-\s]?sa[-\s]?4\.0$/i.test(s) ||
    /creative commons attribution[-\s]?share\s*alike 4\.0/i.test(u)
  ) {
    return 'CC BY-SA 4.0';
  }

  // CC BY 4.0 (must not contain SA)
  if (
    !/\bsa\b|share\s*alike/i.test(combined) &&
    (/^cc[-\s]?by[-\s]?4\.0$/i.test(s) || /creative commons attribution 4\.0/i.test(u))
  ) {
    return 'CC BY 4.0';
  }

  return null;
}

function isCandidatePhotoTitle(title) {
  if (!title || typeof title !== 'string') return false;
  const clean = title.replace(/^File:/i, '');
  if (!/\.(jpe?g|png|webp)$/i.test(clean)) return false;
  if (BLOCKED_FILENAME_RE.test(clean)) return false;
  return true;
}

async function getWikipediaImages(lang, pageTitle) {
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query` +
    `&titles=${encodeURIComponent(pageTitle)}&prop=images&imlimit=25&redirects=1&format=json`;
  const data = await fetchJson(url);
  const pages = data?.query?.pages || {};
  const files = [];
  for (const page of Object.values(pages)) {
    if (!Array.isArray(page?.images)) continue;
    for (const img of page.images) {
      if (img?.title && isCandidatePhotoTitle(img.title)) {
        // Normalize localized namespace (e.g., "Tập tin:" on vi.wikipedia.org) to "File:"
        const normalized = 'File:' + img.title.replace(/^[^:]+:/, '');
        files.push(normalized);
      }
    }
  }
  return files;
}

async function getCommonsCategoryFiles(categoryName) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query` +
    `&list=categorymembers&cmtype=file&cmlimit=40` +
    `&cmtitle=${encodeURIComponent('Category:' + categoryName)}&format=json`;
  const data = await fetchJson(url);
  const members = data?.query?.categorymembers || [];
  return members
    .map((m) => m?.title)
    .filter((t) => isCandidatePhotoTitle(t));
}

async function batchQueryImageInfo(fileTitles) {
  const results = [];
  const unique = [...new Set(fileTitles)].slice(0, 60);
  const BATCH_SIZE = 25;

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query` +
      `&titles=${encodeURIComponent(batch.join('|'))}` +
      `&prop=imageinfo&iiprop=url|extmetadata|mime|size&iiurlwidth=800&format=json`;
    const data = await fetchJson(url);
    const pages = data?.query?.pages || {};
    for (const page of Object.values(pages)) {
      const info = page?.imageinfo?.[0];
      if (!info) continue;
      if (!ACCEPTED_MIMES.has(info.mime)) continue;
      const meta = info.extmetadata || {};
      const license = normalizeAllowedLicense(
        meta.LicenseShortName?.value,
        meta.UsageTerms?.value
      );
      if (!license) continue;

      const downloadUrl = info.thumburl || info.url;
      if (!downloadUrl) continue;

      results.push({
        commonsFile: page.title,
        downloadUrl,
        sourceUrl: info.descriptionurl || info.url,
        mime: info.mime,
        width: info.thumbwidth || info.width || 0,
        height: info.thumbheight || info.height || 0,
        author: stripHtml(meta.Artist?.value || meta.Credit?.value || 'Wikimedia Commons contributor').slice(0, 140),
        license,
        licenseUrl: stripHtml(meta.LicenseUrl?.value || ''),
      });
    }
  }

  // Prefer landscape/medium-large photos (width >= 400)
  results.sort((a, b) => {
    const aGood = a.width >= 400 && a.height >= 250 ? 1 : 0;
    const bGood = b.width >= 400 && b.height >= 250 ? 1 : 0;
    if (bGood !== aGood) return bGood - aGood;
    return (b.width * b.height) - (a.width * a.height);
  });

  return results;
}

async function findAndDownloadTarget(target, usedCommonsFiles, filenamePrefix) {
  const candidates = [];

  for (const cat of target.categories || []) {
    const catFiles = await getCommonsCategoryFiles(cat);
    candidates.push(...catFiles);
  }
  for (const page of target.enWiki || []) {
    const wikiFiles = await getWikipediaImages('en', page);
    candidates.push(...wikiFiles);
  }
  for (const page of target.viWiki || []) {
    const viFiles = await getWikipediaImages('vi', page);
    candidates.push(...viFiles);
  }

  const filteredCandidates = candidates.filter((f) => !usedCommonsFiles.has(f));
  if (!filteredCandidates.length) return null;

  const validInfos = await batchQueryImageInfo(filteredCandidates);
  for (const info of validInfos) {
    if (usedCommonsFiles.has(info.commonsFile)) continue;
    const res = await politeFetch(info.downloadUrl);
    if (!res || !res.ok) continue;

    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < MIN_IMAGE_BYTES || buf.length > MAX_IMAGE_BYTES) continue;

    const detectedMime = detectImageMagicBytes(buf);
    if (!detectedMime || !ACCEPTED_MIMES.has(detectedMime)) continue;

    const ext = detectedMime === 'image/png' ? 'png' : detectedMime === 'image/webp' ? 'webp' : 'jpg';
    const filename = `${filenamePrefix}.${ext}`;
    const outPath = path.join(DATASET_DIR, filename);
    fs.writeFileSync(outPath, buf);

    usedCommonsFiles.add(info.commonsFile);
    return {
      filename,
      sourceUrl: info.sourceUrl,
      commonsFile: info.commonsFile,
      author: info.author,
      license: info.license,
      licenseUrl: info.licenseUrl,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      bytes: buf.length,
    };
  }
  return null;
}

function generateSyntheticBlur(srcPath, destPath) {
  const pyCode = `
import sys
from PIL import Image, ImageFilter
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
blurred = im.filter(ImageFilter.GaussianBlur(radius=9))
blurred.save(dst, format="JPEG", quality=85)
`;
  execFileSync('python3', ['-c', pyCode, srcPath, destPath], { stdio: 'pipe' });
}

async function main() {
  fs.mkdirSync(DATASET_DIR, { recursive: true });

  // Clean old dataset files so manifest matches disk 1:1
  for (const entry of fs.readdirSync(DATASET_DIR)) {
    if (entry === '.gitkeep') continue;
    fs.rmSync(path.join(DATASET_DIR, entry), { force: true });
  }

  const images = [];
  const usedCommonsFiles = new Set();

  // 1. Copy 3 local repo sample images
  console.log('[1/5] Copying 3 local repo sample assets...');
  for (const sample of LOCAL_SAMPLES) {
    const srcPath = path.join(ASSETS_DIR, sample.srcFile);
    const dstPath = path.join(DATASET_DIR, sample.outName);
    const buf = fs.readFileSync(srcPath);
    const mime = detectImageMagicBytes(buf);
    if (!mime || !ACCEPTED_MIMES.has(mime) || buf.length < MIN_IMAGE_BYTES) {
      throw new Error(`Invalid local sample asset: ${srcPath}`);
    }
    fs.writeFileSync(dstPath, buf);
    images.push({
      filename: sample.outName,
      groundTruthSlug: sample.groundTruthSlug,
      group: 'vn_dish',
      isFood: true,
      expectedBlurry: false,
      sourceUrl: `local://assets/${sample.srcFile}`,
      commonsFile: '',
      author: 'FoodLens AI local sample asset',
      license: 'Local repo sample asset',
      licenseUrl: '',
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      bytes: buf.length,
    });
  }

  // 2. Fetch Vietnamese dishes from Wikimedia Commons
  console.log(`[2/5] Fetching up to ${VN_TARGET_COUNT} Vietnamese dishes from Wikimedia Commons...`);
  let vnFetched = 0;
  for (const target of VN_DISH_TARGETS) {
    if (vnFetched >= VN_TARGET_COUNT) break;
    const result = await findAndDownloadTarget(target, usedCommonsFiles, `vn-${target.slug}`);
    if (result) {
      vnFetched += 1;
      images.push({
        ...result,
        groundTruthSlug: target.slug,
        group: 'vn_dish',
        isFood: true,
        expectedBlurry: false,
      });
      console.log(`  + [vn_dish ${vnFetched}/${VN_TARGET_COUNT}] ${result.filename} (${result.license})`);
    } else {
      console.log(`  - [vn_dish skip] ${target.slug} (no matching allowed-license photo)`);
    }
  }

  // 3. Fetch International dishes from Wikimedia Commons
  console.log(`[3/5] Fetching up to ${INTL_TARGET_COUNT} International dishes from Wikimedia Commons...`);
  let intlFetched = 0;
  for (const target of INTL_DISH_TARGETS) {
    if (intlFetched >= INTL_TARGET_COUNT) break;
    const result = await findAndDownloadTarget(target, usedCommonsFiles, `intl-${target.slug}`);
    if (result) {
      intlFetched += 1;
      images.push({
        ...result,
        groundTruthSlug: target.slug,
        group: 'intl_dish',
        isFood: true,
        expectedBlurry: false,
      });
      console.log(`  + [intl_dish ${intlFetched}/${INTL_TARGET_COUNT}] ${result.filename} (${result.license})`);
    } else {
      console.log(`  - [intl_dish skip] ${target.slug} (no matching allowed-license photo)`);
    }
  }

  // 4. Fetch 4 non-food negative images from Wikimedia Commons
  console.log(`[4/5] Fetching ${NON_FOOD_TARGET_COUNT} non-food negative images from Wikimedia Commons...`);
  let nonFoodFetched = 0;
  for (const target of NON_FOOD_TARGETS) {
    if (nonFoodFetched >= NON_FOOD_TARGET_COUNT) break;
    const result = await findAndDownloadTarget(target, usedCommonsFiles, `nonfood-${target.key}`);
    if (result) {
      nonFoodFetched += 1;
      images.push({
        ...result,
        groundTruthSlug: '',
        group: 'non_food',
        isFood: false,
        expectedBlurry: false,
      });
      console.log(`  + [non_food ${nonFoodFetched}/${NON_FOOD_TARGET_COUNT}] ${result.filename} (${result.license})`);
    } else {
      console.log(`  - [non_food skip] ${target.key} (no matching allowed-license photo)`);
    }
  }

  // 5. Generate 3 synthetic blurred images from local samples
  console.log('[5/5] Generating 3 synthetic blurred images (GaussianBlur radius=9)...');
  for (const sample of LOCAL_SAMPLES) {
    const srcPath = path.join(ASSETS_DIR, sample.srcFile);
    const dstPath = path.join(DATASET_DIR, sample.blurName);
    generateSyntheticBlur(srcPath, dstPath);
    const buf = fs.readFileSync(dstPath);
    const mime = detectImageMagicBytes(buf);
    if (!mime || !ACCEPTED_MIMES.has(mime) || buf.length < MIN_IMAGE_BYTES) {
      throw new Error(`Failed to generate valid blurred image: ${dstPath}`);
    }
    images.push({
      filename: sample.blurName,
      groundTruthSlug: sample.groundTruthSlug,
      group: 'blur_case',
      isFood: true,
      expectedBlurry: true,
      sourceUrl: `local://assets/${sample.srcFile}#gaussian-blur-r9`,
      commonsFile: '',
      author: 'FoodLens AI local sample (synthetic blur)',
      license: 'Local repo sample asset',
      licenseUrl: '',
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      bytes: buf.length,
    });
  }

  const summary = {
    vn_dish: images.filter((i) => i.group === 'vn_dish').length,
    intl_dish: images.filter((i) => i.group === 'intl_dish').length,
    non_food: images.filter((i) => i.group === 'non_food').length,
    blur_case: images.filter((i) => i.group === 'blur_case').length,
    byLicense: {},
  };
  for (const img of images) {
    summary.byLicense[img.license] = (summary.byLicense[img.license] || 0) + 1;
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    totalImages: images.length,
    allowedLicenses: ALLOWED_LICENSES,
    summary,
    images,
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log('\nDataset fetch complete:');
  console.log(`  Total images : ${manifest.totalImages}`);
  console.log(`  Breakdown    : vn_dish=${summary.vn_dish}, intl_dish=${summary.intl_dish}, non_food=${summary.non_food}, blur_case=${summary.blur_case}`);
  console.log(`  Licenses     : ${JSON.stringify(summary.byLicense)}`);
  console.log(`  Manifest     : ${MANIFEST_PATH}`);

  if (manifest.totalImages < 30) {
    console.error(`ERROR: Expected >= 30 images, got ${manifest.totalImages}`);
    process.exit(1);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('eval:fetch failed:', err);
    process.exit(1);
  });
}

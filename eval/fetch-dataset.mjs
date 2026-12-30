#!/usr/bin/env node
/**
 * FoodLens AI v2 — Fixed Legal Evaluation Dataset Fetcher (150+ images, 50+ dishes)
 *
 * Downloads legally licensed food & non-food images from Wikimedia Commons
 * (strictly CC0, Public domain, CC BY 4.0, CC BY-SA 4.0) plus the 3 local sample
 * assets and synthetic blur, dark/low-light, and multi-dish composite variants,
 * then writes eval/dataset/LICENSE_MANIFEST.json.
 *
 * Zero-leakage aware: reads data/visual-rag-index.json and avoids commonsFile
 * or sha256 entries already present there whenever alternatives exist.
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
const VISUAL_RAG_PATH = path.join(PROJECT_ROOT, 'data', 'visual-rag-index.json');
const CATALOG_PATH = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json');

const USER_AGENT = 'FoodLensAI-Eval/2.0 (https://github.com/foodlens-ai; educational-eval)';
const REQUEST_DELAY_MS = 100;
const MIN_IMAGE_BYTES = 2048;
const MAX_DIMENSION = 640;
const JPEG_QUALITY = 82;

export const ALLOWED_LICENSES = [
  'CC0',
  'Public domain',
  'CC BY 4.0',
  'CC BY-SA 4.0',
  'Local repo sample asset',
];

const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const BLOCKED_FILENAME_RE =
  /(logo|icon|flag|map|locator|coat_of_arms|symbol|ambox|stub|edit-clear|question_book|commons-logo|wiki|diagram|chart|poster|menu|sign|text|stamp|drawing|sketch|cartoon|illustration|painting|pizzeria|restaurant|building|exterior|street|festival|museum|portrait|shop|store|noodle-bar|rairaiken|vendor|stall|market|chef|cook|person|woman|man|eating|hands?|kitchen|book|cover|ad|advert|banner|brochure|package|box|label|wrapper|can|bottle_label|infographic|flowchart)/i;

const LOCAL_SAMPLES = [
  { srcFile: 'pho-bo.jpg', outName: 'sample-pho-bo.jpg', groundTruthSlug: 'pho-bo' },
  { srcFile: 'banh-mi.jpg', outName: 'sample-banh-mi.jpg', groundTruthSlug: 'banh-mi' },
  { srcFile: 'com-tam.jpg', outName: 'sample-com-tam.jpg', groundTruthSlug: 'com-tam' },
];

// Vietnamese dish targets (55 dishes, target: 110 real photos across >= 42 dishes)
const VN_DISH_TARGETS = [
  { slug: 'pho-bo', enWiki: ['Pho'], viWiki: ['Phở'], categories: ['Phở bò', 'Pho'] },
  { slug: 'pho-ga', enWiki: ['Pho'], viWiki: ['Phở gà'], categories: ['Phở gà', 'Chicken pho'] },
  { slug: 'bun-bo-hue', enWiki: ['Bún bò Huế'], viWiki: ['Bún bò Huế'], categories: ['Bún bò Huế'] },
  { slug: 'bun-rieu', enWiki: ['Bún riêu'], viWiki: ['Bún riêu'], categories: ['Bún riêu'] },
  { slug: 'bun-cha', enWiki: ['Bun cha'], viWiki: ['Bún chả'], categories: ['Bún chả'] },
  { slug: 'bun-thit-nuong', enWiki: ['Bún thịt nướng'], viWiki: ['Bún thịt nướng'], categories: ['Bún thịt nướng'] },
  { slug: 'bun-dau-mam-tom', enWiki: ['Bún đậu mắm tôm'], viWiki: ['Bún đậu mắm tôm'], categories: ['Bún đậu mắm tôm'] },
  { slug: 'bun-mam', enWiki: ['Bún mắm'], viWiki: ['Bún mắm'], categories: ['Bún mắm'] },
  { slug: 'bun-ca', enWiki: ['Bún cá'], viWiki: ['Bún cá'], categories: ['Bún cá'] },
  { slug: 'bun-oc', enWiki: ['Bún ốc'], viWiki: ['Bún ốc'], categories: ['Bún ốc'] },
  { slug: 'bun-moc', viWiki: ['Bún mọc'], categories: ['Bún mọc'] },
  { slug: 'bun-bo-nam-bo', enWiki: ['Bún bò Nam Bộ'], viWiki: ['Bún bò Nam Bộ'], categories: ['Bún bò Nam Bộ'] },
  { slug: 'bun-thang', viWiki: ['Bún thang'], categories: ['Bún thang'] },
  { slug: 'hu-tieu-nam-vang', enWiki: ['Hủ tiếu'], viWiki: ['Hủ tiếu'], categories: ['Hủ tiếu'] },
  { slug: 'banh-canh-cua', enWiki: ['Bánh canh'], viWiki: ['Bánh canh'], categories: ['Bánh canh'] },
  { slug: 'mi-quang', enWiki: ['Mì Quảng'], viWiki: ['Mì Quảng'], categories: ['Mì Quảng'] },
  { slug: 'cao-lau', enWiki: ['Cao lầu'], viWiki: ['Cao lầu'], categories: ['Cao lầu'] },
  { slug: 'mi-hoanh-thanh', enWiki: ['Wonton noodles'], viWiki: ['Mì hoành thánh'], categories: ['Wonton noodles'] },
  { slug: 'banh-da-cua', enWiki: ['Bánh đa cua'], viWiki: ['Bánh đa cua'], categories: ['Bánh đa cua'] },
  { slug: 'com-tam', enWiki: ['Cơm tấm'], viWiki: ['Cơm tấm'], categories: ['Cơm tấm'] },
  { slug: 'com-ga-hoi-an', viWiki: ['Cơm gà Hội An'], categories: ['Cơm gà Hội An', 'Vietnamese chicken rice'] },
  { slug: 'com-chien-duong-chau', enWiki: ['Yangzhou fried rice'], viWiki: ['Cơm chiên Dương Châu'], categories: ['Yangzhou fried rice'] },
  { slug: 'com-hen', enWiki: ['Cơm hến'], viWiki: ['Cơm hến'], categories: ['Cơm hến'] },
  { slug: 'com-nieu', viWiki: ['Cơm niêu'], categories: ['Cơm niêu', 'Claypot rice'] },
  { slug: 'banh-mi', enWiki: ['Bánh mì'], viWiki: ['Bánh mì'], categories: ['Bánh mì'] },
  { slug: 'banh-xeo', enWiki: ['Bánh xèo'], viWiki: ['Bánh xèo'], categories: ['Bánh xèo'] },
  { slug: 'banh-cuon', enWiki: ['Bánh cuốn'], viWiki: ['Bánh cuốn'], categories: ['Bánh cuốn'] },
  { slug: 'banh-khot', enWiki: ['Bánh khọt'], viWiki: ['Bánh khọt'], categories: ['Bánh khọt'] },
  { slug: 'goi-cuon', enWiki: ['Gỏi cuốn'], viWiki: ['Gỏi cuốn'], categories: ['Gỏi cuốn'] },
  { slug: 'cha-gio', enWiki: ['Chả giò'], viWiki: ['Chả giò'], categories: ['Chả giò'] },
  { slug: 'bo-kho', enWiki: ['Bò kho'], viWiki: ['Bò kho'], categories: ['Bò kho'] },
  { slug: 'chao-long', enWiki: ['Cháo'], viWiki: ['Cháo lòng'], categories: ['Cháo lòng', 'Vietnamese congee'] },
  { slug: 'xoi-man', enWiki: ['Xôi'], viWiki: ['Xôi'], categories: ['Xôi'] },
  { slug: 'xoi-xeo', viWiki: ['Xôi xéo'], categories: ['Xôi xéo', 'Xôi'] },
  { slug: 'canh-chua-ca', enWiki: ['Canh chua'], viWiki: ['Canh chua'], categories: ['Canh chua'] },
  { slug: 'ca-kho-to', enWiki: ['Vietnamese braised fish'], viWiki: ['Cá kho tộ'], categories: ['Cá kho tộ', 'Vietnamese fish dishes'] },
  { slug: 'thit-kho-tau', enWiki: ['Thịt kho tàu'], viWiki: ['Thịt kho tàu'], categories: ['Thịt kho tàu', 'Vietnamese pork dishes'] },
  { slug: 'cha-ca-la-vong', enWiki: ['Chả cá Lã Vọng'], viWiki: ['Chả cá Lã Vọng'], categories: ['Chả cá Lã Vọng'] },
  { slug: 'banh-beo', enWiki: ['Bánh bèo'], viWiki: ['Bánh bèo'], categories: ['Bánh bèo'] },
  { slug: 'banh-bot-loc', enWiki: ['Bánh bột lọc'], viWiki: ['Bánh bột lọc'], categories: ['Bánh bột lọc'] },
  { slug: 'banh-chung', enWiki: ['Bánh chưng'], viWiki: ['Bánh chưng'], categories: ['Bánh chưng'] },
  { slug: 'banh-tet', enWiki: ['Bánh tét'], viWiki: ['Bánh tét'], categories: ['Bánh tét'] },
  { slug: 'nem-nuong-nha-trang', enWiki: ['Nem nướng'], viWiki: ['Nem nướng'], categories: ['Nem nướng'] },
  { slug: 'nem-chua', enWiki: ['Nem chua'], viWiki: ['Nem chua'], categories: ['Nem chua'] },
  { slug: 'bo-luc-lac', enWiki: ['Shaking beef'], viWiki: ['Bò lúc lắc'], categories: ['Bò lúc lắc', 'Shaking beef'] },
  { slug: 'che-ba-mau', enWiki: ['Chè'], viWiki: ['Chè ba màu'], categories: ['Chè'] },
  { slug: 'banh-bao', enWiki: ['Bánh bao'], viWiki: ['Bánh bao'], categories: ['Bánh bao'] },
  { slug: 'banh-gio', enWiki: ['Bánh giò'], viWiki: ['Bánh giò'], categories: ['Bánh giò'] },
  { slug: 'banh-trang-tron', enWiki: ['Bánh tráng trộn'], viWiki: ['Bánh tráng trộn'], categories: ['Bánh tráng trộn'] },
  { slug: 'banh-flan', enWiki: ['Crème caramel'], viWiki: ['Bánh flan'], categories: ['Crème caramel'] },
  { slug: 'ca-phe-sua-da', enWiki: ['Vietnamese iced coffee'], viWiki: ['Cà phê sữa đá'], categories: ['Vietnamese iced coffee'] },
  { slug: 'ca-phe-trung', enWiki: ['Egg coffee'], viWiki: ['Cà phê trứng'], categories: ['Vietnamese egg coffee', 'Egg coffee'] },
  { slug: 'bot-chien', viWiki: ['Bột chiên'], categories: ['Bột chiên'] },
  { slug: 'ha-cao', enWiki: ['Har gow'], viWiki: ['Há cảo'], categories: ['Har gow'] },
  { slug: 'banh-trang-nuong', viWiki: ['Bánh tráng nướng'], categories: ['Bánh tráng nướng'] },
];

// International dish targets (16 dishes, target: 22 real photos across >= 12 dishes)
const INTL_DISH_TARGETS = [
  { slug: 'ramen', enWiki: ['Ramen'], categories: ['Ramen', 'Shoyu ramen', 'Tonkotsu ramen'] },
  { slug: 'sushi', enWiki: ['Sushi'], categories: ['Sushi', 'Nigirizushi'] },
  { slug: 'pad-thai', enWiki: ['Pad thai'], categories: ['Pad Thai'] },
  { slug: 'tom-yum', enWiki: ['Tom yum'], categories: ['Tom yum'] },
  { slug: 'bibimbap', enWiki: ['Bibimbap'], categories: ['Bibimbap'] },
  { slug: 'kimchi-jjigae', enWiki: ['Kimchi-jjigae'], categories: ['Kimchi-jjigae'] },
  { slug: 'pizza-margherita', enWiki: ['Pizza Margherita'], categories: ['Pizza Margherita'] },
  { slug: 'spaghetti-bolognese', enWiki: ['Bolognese sauce'], categories: ['Spaghetti alla bolognese'] },
  { slug: 'beef-burger', enWiki: ['Hamburger'], categories: ['Hamburgers'] },
  { slug: 'caesar-salad', enWiki: ['Caesar salad'], categories: ['Caesar salad'] },
  { slug: 'udon', enWiki: ['Udon'], categories: ['Udon'] },
  { slug: 'takoyaki', enWiki: ['Takoyaki'], categories: ['Takoyaki'] },
  { slug: 'tonkatsu', enWiki: ['Tonkatsu'], categories: ['Tonkatsu'] },
  { slug: 'tteokbokki', enWiki: ['Tteokbokki'], categories: ['Tteokbokki'] },
  { slug: 'green-curry', enWiki: ['Green curry'], categories: ['Green curry'] },
  { slug: 'tacos', enWiki: ['Taco'], categories: ['Tacos'] },
  { slug: 'croissant', enWiki: ['Croissant'], categories: ['Croissants'] },
];

// Non-food negative images (target: 12)
const NON_FOOD_TARGETS = [
  { key: 'laptop', enWiki: ['Laptop'], categories: ['Laptops'] },
  { key: 'keyboard', enWiki: ['Computer keyboard'], categories: ['Computer keyboards'] },
  { key: 'bicycle', enWiki: ['Bicycle'], categories: ['Bicycles'] },
  { key: 'wristwatch', enWiki: ['Watch'], categories: ['Wristwatches'] },
  { key: 'chair', enWiki: ['Chair'], categories: ['Chairs'] },
  { key: 'car', enWiki: ['Car'], categories: ['Automobiles'] },
  { key: 'cat', enWiki: ['Cat'], categories: ['Domestic cats'] },
  { key: 'dog', enWiki: ['Dog'], categories: ['Dogs'] },
  { key: 'tree', enWiki: ['Oak'], categories: ['Quercus'] },
  { key: 'book', enWiki: ['Book'], categories: ['Books'] },
  { key: 'guitar', enWiki: ['Guitar'], categories: ['Acoustic guitars', 'Guitars'] },
  { key: 'backpack', enWiki: ['Backpack'], categories: ['Backpacks'] },
];

const VN_TARGET_COUNT = 110;
const INTL_TARGET_COUNT = 22;
const NON_FOOD_TARGET_COUNT = 12;
const BLUR_TARGET_COUNT = 8;
const DARK_TARGET_COUNT = 8;
const MULTI_TARGET_COUNT = 6;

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
          await sleep(600 * (attempt + 1));
          continue;
        }
      }
      return res;
    } catch (err) {
      if (attempt < retries) {
        await sleep(600 * (attempt + 1));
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

  if (
    /\b(nc|nd|non-?commercial|no-?deriv|fair\s*use|copyrighted|all\s*rights\s*reserved|gfdl)\b/i.test(combined) ||
    /\b(2\.0|2\.5|3\.0|1\.0\s*generic)\b/i.test(combined)
  ) {
    return null;
  }

  if (/^cc0(\s+1\.0)?$/i.test(s) || /\bcc0\s*1\.0\b/i.test(combined) || /\bcreative commons zero\b/i.test(combined)) {
    return 'CC0';
  }

  if (/^(public\s*domain|pd([-\s][a-z0-9]+)?)$/i.test(s) || /^public\s*domain$/i.test(u)) {
    return 'Public domain';
  }

  if (
    /^cc[-\s]?by[-\s]?sa[-\s]?4\.0$/i.test(s) ||
    /creative commons attribution[-\s]?share\s*alike 4\.0/i.test(u)
  ) {
    return 'CC BY-SA 4.0';
  }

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

function loadVisualRagSets() {
  const commonsFiles = new Set();
  const sha256s = new Set();
  if (!fs.existsSync(VISUAL_RAG_PATH)) return { commonsFiles, sha256s };
  try {
    const rag = JSON.parse(fs.readFileSync(VISUAL_RAG_PATH, 'utf8'));
    for (const item of rag?.items || []) {
      if (item?.commonsFile) commonsFiles.add(item.commonsFile);
      if (item?.sha256) sha256s.add(item.sha256);
    }
  } catch {
    // ignore malformed optional file
  }
  return { commonsFiles, sha256s };
}

function loadCatalogSlugs() {
  const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.dishes || [];
  return new Set(list.map((d) => d.slug));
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
        files.push('File:' + img.title.replace(/^[^:]+:/, ''));
      }
    }
  }
  return files;
}

async function getCommonsCategoryFiles(categoryName) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query` +
    `&list=categorymembers&cmtype=file&cmlimit=45` +
    `&cmtitle=${encodeURIComponent('Category:' + categoryName)}&format=json`;
  const data = await fetchJson(url);
  const members = data?.query?.categorymembers || [];
  return members.map((m) => m?.title).filter((t) => isCandidatePhotoTitle(t));
}

async function batchQueryImageInfo(fileTitles, ragCommonsFiles) {
  const results = [];
  const unique = [...new Set(fileTitles)].slice(0, 70);
  const BATCH_SIZE = 25;

  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query` +
      `&titles=${encodeURIComponent(batch.join('|'))}` +
      `&prop=imageinfo&iiprop=url|extmetadata|mime|size&iiurlwidth=640&format=json`;
    const data = await fetchJson(url);
    const pages = data?.query?.pages || {};
    for (const page of Object.values(pages)) {
      const info = page?.imageinfo?.[0];
      if (!info) continue;
      if (!ACCEPTED_MIMES.has(info.mime)) continue;
      const meta = info.extmetadata || {};
      const license = normalizeAllowedLicense(meta.LicenseShortName?.value, meta.UsageTerms?.value);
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
        inVisualRag: ragCommonsFiles.has(page.title),
      });
    }
  }

  // Strongly prefer non-RAG files (zero-leakage), then well-sized landscape/square photos
  results.sort((a, b) => {
    if (a.inVisualRag !== b.inVisualRag) return a.inVisualRag ? 1 : -1;
    const aGood = a.width >= 360 && a.height >= 240 ? 1 : 0;
    const bGood = b.width >= 360 && b.height >= 240 ? 1 : 0;
    if (bGood !== aGood) return bGood - aGood;
    return b.width * b.height - a.width * a.height;
  });

  return results;
}

function resizeBufferToJpeg(buf, maxDim = MAX_DIMENSION, quality = JPEG_QUALITY) {
  const pyCode = `
import sys, io
from PIL import Image, ImageOps
data = sys.stdin.buffer.read()
im = Image.open(io.BytesIO(data))
im = ImageOps.exif_transpose(im).convert("RGB")
w, h = im.size
max_d = int(sys.argv[1])
if max(w, h) > max_d:
    scale = max_d / float(max(w, h))
    im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.LANCZOS)
out = io.BytesIO()
im.save(out, format="JPEG", quality=int(sys.argv[2]), optimize=True)
sys.stdout.buffer.write(out.getvalue())
`;
  return execFileSync('python3', ['-c', pyCode, String(maxDim), String(quality)], {
    input: buf,
    maxBuffer: 12 * 1024 * 1024,
  });
}

async function gatherCandidatesForTarget(target, ragCommonsFiles) {
  const candidates = [];
  for (const cat of target.categories || []) {
    candidates.push(...(await getCommonsCategoryFiles(cat)));
  }
  for (const page of target.enWiki || []) {
    candidates.push(...(await getWikipediaImages('en', page)));
  }
  for (const page of target.viWiki || []) {
    candidates.push(...(await getWikipediaImages('vi', page)));
  }
  if (!candidates.length) return [];
  return batchQueryImageInfo(candidates, ragCommonsFiles);
}

async function downloadCandidate(info, filenamePrefix, usedCommonsFiles, usedSha256s, ragSha256s) {
  if (usedCommonsFiles.has(info.commonsFile)) return null;
  const res = await politeFetch(info.downloadUrl);
  if (!res || !res.ok) return null;

  const rawBuf = Buffer.from(await res.arrayBuffer());
  if (rawBuf.length < MIN_IMAGE_BYTES || rawBuf.length > MAX_IMAGE_BYTES) return null;

  const detectedMime = detectImageMagicBytes(rawBuf);
  if (!detectedMime || !ACCEPTED_MIMES.has(detectedMime)) return null;

  let jpegBuf;
  try {
    jpegBuf = resizeBufferToJpeg(rawBuf, MAX_DIMENSION, JPEG_QUALITY);
  } catch {
    return null;
  }
  if (jpegBuf.length < MIN_IMAGE_BYTES || jpegBuf.length > MAX_IMAGE_BYTES) return null;

  const sha256 = crypto.createHash('sha256').update(jpegBuf).digest('hex');
  if (usedSha256s.has(sha256)) return null;

  const filename = `${filenamePrefix}.jpg`;
  const outPath = path.join(DATASET_DIR, filename);
  fs.writeFileSync(outPath, jpegBuf);

  usedCommonsFiles.add(info.commonsFile);
  usedSha256s.add(sha256);

  return {
    filename,
    sourceUrl: info.sourceUrl,
    commonsFile: info.commonsFile,
    author: info.author,
    license: info.license,
    licenseUrl: info.licenseUrl,
    sha256,
    bytes: jpegBuf.length,
    inVisualRag: info.inVisualRag || ragSha256s.has(sha256),
  };
}

function generateSyntheticBlur(srcPath, destPath) {
  const pyCode = `
import sys
from PIL import Image, ImageFilter
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
blurred = im.filter(ImageFilter.GaussianBlur(radius=9))
blurred.save(dst, format="JPEG", quality=82, optimize=True)
`;
  execFileSync('python3', ['-c', pyCode, srcPath, destPath], { stdio: 'pipe' });
}

function generateSyntheticDark(srcPath, destPath) {
  const pyCode = `
import sys
from PIL import Image, ImageEnhance
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB")
dark = ImageEnhance.Brightness(im).enhance(0.18)
# Guarantee center-crop mean luminance < 40
w, h = dark.size
crop = dark.crop((int(w * 0.2), int(h * 0.2), int(w * 0.8), int(h * 0.8)))
def mean_lum(img):
    px = list(img.getdata())
    return sum(0.299 * r + 0.587 * g + 0.114 * b for r, g, b in px) / max(1, len(px))
factor = 0.18
while mean_lum(crop) >= 38 and factor > 0.04:
    factor *= 0.72
    dark = ImageEnhance.Brightness(im).enhance(factor)
    crop = dark.crop((int(w * 0.2), int(h * 0.2), int(w * 0.8), int(h * 0.8)))
dark.save(dst, format="JPEG", quality=82, optimize=True)
print(f"{mean_lum(crop):.1f}")
`;
  const out = execFileSync('python3', ['-c', pyCode, srcPath, destPath], { encoding: 'utf8' });
  return Number(out.trim());
}

function generateMultiDishComposite(srcA, srcB, destPath) {
  const pyCode = `
import sys
from PIL import Image, ImageOps
p1, p2, dst = sys.argv[1], sys.argv[2], sys.argv[3]
im1 = ImageOps.fit(Image.open(p1).convert("RGB"), (320, 400), method=Image.Resampling.LANCZOS)
im2 = ImageOps.fit(Image.open(p2).convert("RGB"), (320, 400), method=Image.Resampling.LANCZOS)
canvas = Image.new("RGB", (640, 400), (245, 240, 232))
canvas.paste(im1, (0, 0))
canvas.paste(im2, (320, 0))
canvas.save(dst, format="JPEG", quality=82, optimize=True)
`;
  execFileSync('python3', ['-c', pyCode, srcA, srcB, destPath], { stdio: 'pipe' });
}

async function fetchRoundRobinGroup({
  targets,
  groupName,
  prefix,
  maxTotal,
  maxPerTarget,
  existingCountBySlug,
  usedCommonsFiles,
  usedSha256s,
  ragCommonsFiles,
  ragSha256s,
}) {
  const results = [];
  const candidatePool = new Map();
  const countBySlug = { ...existingCountBySlug };

  // Fetch metadata for all targets in small parallel batches
  console.log(`  Gathering Wikimedia candidates for ${targets.length} ${groupName} targets...`);
  for (let i = 0; i < targets.length; i += 3) {
    const batch = targets.slice(i, i + 3);
    const lists = await Promise.all(
      batch.map((t) => gatherCandidatesForTarget(t, ragCommonsFiles))
    );
    for (let j = 0; j < batch.length; j++) {
      candidatePool.set(batch[j].slug || batch[j].key, lists[j]);
    }
  }

  // Round-robin download: 1st photo per dish, then 2nd, then 3rd
  for (let round = 1; round <= maxPerTarget; round++) {
    if (results.length >= maxTotal) break;
    for (const target of targets) {
      if (results.length >= maxTotal) break;
      const key = target.slug || target.key;
      const already = countBySlug[key] || 0;
      if (already >= round) continue;

      const list = candidatePool.get(key) || [];
      const seq = already + 1;
      for (const info of list) {
        if (usedCommonsFiles.has(info.commonsFile)) continue;
        // Strongly avoid RAG-overlapping files during early rounds; only allow if no non-RAG left
        if (info.inVisualRag && list.some((c) => !c.inVisualRag && !usedCommonsFiles.has(c.commonsFile))) {
          continue;
        }
        const filePrefix = `${prefix}-${key}-${seq}`;
        const downloaded = await downloadCandidate(info, filePrefix, usedCommonsFiles, usedSha256s, ragSha256s);
        if (downloaded) {
          countBySlug[key] = seq;
          results.push({
            ...downloaded,
            groundTruthSlug: groupName === 'non_food' ? '' : key,
            group: groupName,
            isFood: groupName !== 'non_food',
            expectedBlurry: false,
            expectedDark: false,
            expectedMultiDish: false,
          });
          console.log(
            `  + [${groupName} ${results.length}/${maxTotal}] ${downloaded.filename} (${downloaded.license}${downloaded.inVisualRag ? ', RAG-overlap' : ''})`
          );
          break;
        }
      }
    }
  }

  return results;
}

async function main() {
  const catalogSlugs = loadCatalogSlugs();
  for (const t of [...VN_DISH_TARGETS, ...INTL_DISH_TARGETS]) {
    if (!catalogSlugs.has(t.slug)) {
      throw new Error(`Target slug not found in data/vn-dishes.json: ${t.slug}`);
    }
  }

  const { commonsFiles: ragCommonsFiles, sha256s: ragSha256s } = loadVisualRagSets();
  console.log(`Zero-leakage check: loaded ${ragCommonsFiles.size} commonsFiles & ${ragSha256s.size} sha256s from visual-rag-index.json`);

  fs.mkdirSync(DATASET_DIR, { recursive: true });
  for (const entry of fs.readdirSync(DATASET_DIR)) {
    if (entry === '.gitkeep') continue;
    fs.rmSync(path.join(DATASET_DIR, entry), { force: true });
  }

  const images = [];
  const usedCommonsFiles = new Set();
  const usedSha256s = new Set();
  const vnExistingBySlug = {};

  // 1. Copy 3 local repo sample images
  console.log('[1/6] Copying 3 local repo sample assets...');
  for (const sample of LOCAL_SAMPLES) {
    const srcPath = path.join(ASSETS_DIR, sample.srcFile);
    const dstPath = path.join(DATASET_DIR, sample.outName);
    const buf = resizeBufferToJpeg(fs.readFileSync(srcPath), MAX_DIMENSION, JPEG_QUALITY);
    fs.writeFileSync(dstPath, buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    usedSha256s.add(sha256);
    vnExistingBySlug[sample.groundTruthSlug] = (vnExistingBySlug[sample.groundTruthSlug] || 0) + 1;
    images.push({
      filename: sample.outName,
      groundTruthSlug: sample.groundTruthSlug,
      group: 'vn_dish',
      isFood: true,
      expectedBlurry: false,
      expectedDark: false,
      expectedMultiDish: false,
      sourceUrl: `local://assets/${sample.srcFile}`,
      commonsFile: '',
      author: 'FoodLens AI local sample asset',
      license: 'Local repo sample asset',
      licenseUrl: '',
      sha256,
      bytes: buf.length,
      inVisualRag: false,
    });
  }

  // 2. Fetch Vietnamese dishes (round-robin across 55 targets -> target 110 total including 3 local samples)
  console.log(`[2/6] Fetching Vietnamese dishes (target ${VN_TARGET_COUNT} total real photos)...`);
  const vnImages = await fetchRoundRobinGroup({
    targets: VN_DISH_TARGETS,
    groupName: 'vn_dish',
    prefix: 'vn',
    maxTotal: VN_TARGET_COUNT - LOCAL_SAMPLES.length,
    maxPerTarget: 3,
    existingCountBySlug: vnExistingBySlug,
    usedCommonsFiles,
    usedSha256s,
    ragCommonsFiles,
    ragSha256s,
  });
  images.push(...vnImages);

  // 3. Fetch International dishes (round-robin across 17 targets -> target 22 real photos)
  console.log(`[3/6] Fetching International dishes (target ${INTL_TARGET_COUNT} real photos)...`);
  const intlImages = await fetchRoundRobinGroup({
    targets: INTL_DISH_TARGETS,
    groupName: 'intl_dish',
    prefix: 'intl',
    maxTotal: INTL_TARGET_COUNT,
    maxPerTarget: 2,
    existingCountBySlug: {},
    usedCommonsFiles,
    usedSha256s,
    ragCommonsFiles,
    ragSha256s,
  });
  images.push(...intlImages);

  // 4. Fetch 12 non-food negative images
  console.log(`[4/6] Fetching ${NON_FOOD_TARGET_COUNT} non-food negative images...`);
  const nonFoodImages = await fetchRoundRobinGroup({
    targets: NON_FOOD_TARGETS,
    groupName: 'non_food',
    prefix: 'nonfood',
    maxTotal: NON_FOOD_TARGET_COUNT,
    maxPerTarget: 1,
    existingCountBySlug: {},
    usedCommonsFiles,
    usedSha256s,
    ragCommonsFiles,
    ragSha256s,
  });
  images.push(...nonFoodImages);

  // Select distinct real food photos for synthetic hard-case sets
  const realFood = images.filter((i) => i.group === 'vn_dish' || i.group === 'intl_dish');
  const seenBlurSlugs = new Set();
  const blurSources = [];
  for (const img of realFood) {
    if (blurSources.length >= BLUR_TARGET_COUNT) break;
    if (seenBlurSlugs.has(img.groundTruthSlug)) continue;
    seenBlurSlugs.add(img.groundTruthSlug);
    blurSources.push(img);
  }

  // 5. Generate 8 synthetic blur images
  console.log(`[5/6] Generating ${blurSources.length} synthetic blurred images (GaussianBlur r=9)...`);
  for (const src of blurSources) {
    const filename = `blur-${src.groundTruthSlug}.jpg`;
    const dstPath = path.join(DATASET_DIR, filename);
    generateSyntheticBlur(path.join(DATASET_DIR, src.filename), dstPath);
    const buf = fs.readFileSync(dstPath);
    images.push({
      filename,
      groundTruthSlug: src.groundTruthSlug,
      group: 'blur_case',
      isFood: true,
      expectedBlurry: true,
      expectedDark: false,
      expectedMultiDish: false,
      sourceUrl: `${src.sourceUrl}#gaussian-blur-r9`,
      commonsFile: src.commonsFile,
      author: `${src.author} (synthetic blur)`,
      license: src.license,
      licenseUrl: src.licenseUrl,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      bytes: buf.length,
      inVisualRag: src.inVisualRag,
    });
  }

  // 6. Generate 8 synthetic dark/low-light images + 6 multi-dish side-by-side composites
  const darkSources = [];
  const seenDarkSlugs = new Set();
  for (const img of [...realFood].reverse()) {
    if (darkSources.length >= DARK_TARGET_COUNT) break;
    if (seenDarkSlugs.has(img.groundTruthSlug)) continue;
    seenDarkSlugs.add(img.groundTruthSlug);
    darkSources.push(img);
  }

  console.log(`[6/6] Generating ${darkSources.length} dark images & ${MULTI_TARGET_COUNT} multi-dish composites...`);
  for (const src of darkSources) {
    const filename = `dark-${src.groundTruthSlug}.jpg`;
    const dstPath = path.join(DATASET_DIR, filename);
    const meanLum = generateSyntheticDark(path.join(DATASET_DIR, src.filename), dstPath);
    const buf = fs.readFileSync(dstPath);
    images.push({
      filename,
      groundTruthSlug: src.groundTruthSlug,
      group: 'dark_case',
      isFood: true,
      expectedBlurry: false,
      expectedDark: true,
      expectedMultiDish: false,
      syntheticMeanLuminance: meanLum,
      sourceUrl: `${src.sourceUrl}#dark-x0.18`,
      commonsFile: src.commonsFile,
      author: `${src.author} (synthetic dark)`,
      license: src.license,
      licenseUrl: src.licenseUrl,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      bytes: buf.length,
      inVisualRag: src.inVisualRag,
    });
  }

  // Multi-dish composites: pair 6 distinct pairs of dishes
  const bySlug = new Map();
  for (const img of realFood) {
    if (!bySlug.has(img.groundTruthSlug)) bySlug.set(img.groundTruthSlug, img);
  }
  const uniqueRealFood = [...bySlug.values()];
  const multiPairs = [];
  for (let i = 0; i < MULTI_TARGET_COUNT && i * 2 + 1 < uniqueRealFood.length; i++) {
    multiPairs.push([uniqueRealFood[i * 2], uniqueRealFood[i * 2 + 1]]);
  }
  for (const [a, b] of multiPairs) {
    const filename = `multi-${a.groundTruthSlug}__${b.groundTruthSlug}.jpg`;
    const dstPath = path.join(DATASET_DIR, filename);
    generateMultiDishComposite(path.join(DATASET_DIR, a.filename), path.join(DATASET_DIR, b.filename), dstPath);
    const buf = fs.readFileSync(dstPath);
    images.push({
      filename,
      groundTruthSlug: a.groundTruthSlug,
      expectedSlugs: [a.groundTruthSlug, b.groundTruthSlug],
      group: 'multi_dish',
      isFood: true,
      expectedBlurry: false,
      expectedDark: false,
      expectedMultiDish: true,
      sourceUrl: `${a.sourceUrl} + ${b.sourceUrl}`,
      commonsFile: '',
      author: `${a.author} + ${b.author} (composite)`,
      license: a.license === b.license ? a.license : (a.license === 'Local repo sample asset' ? b.license : a.license),
      licenseUrl: a.licenseUrl || b.licenseUrl,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      bytes: buf.length,
      inVisualRag: false,
    });
  }

  const vnDishes = new Set(images.filter((i) => i.group === 'vn_dish').map((i) => i.groundTruthSlug));
  const intlDishes = new Set(images.filter((i) => i.group === 'intl_dish').map((i) => i.groundTruthSlug));
  const allUniqueDishes = new Set([...vnDishes, ...intlDishes]);
  const visualRagOverlap = images.filter((i) => (i.group === 'vn_dish' || i.group === 'intl_dish') && i.inVisualRag).length;
  const totalBytes = images.reduce((s, i) => s + (i.bytes || 0), 0);

  const summary = {
    vn_dish: images.filter((i) => i.group === 'vn_dish').length,
    intl_dish: images.filter((i) => i.group === 'intl_dish').length,
    blur_case: images.filter((i) => i.group === 'blur_case').length,
    dark_case: images.filter((i) => i.group === 'dark_case').length,
    multi_dish: images.filter((i) => i.group === 'multi_dish').length,
    non_food: images.filter((i) => i.group === 'non_food').length,
    uniqueVnDishes: vnDishes.size,
    uniqueIntlDishes: intlDishes.size,
    visualRagOverlap,
    totalMB: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
    byLicense: {},
  };
  for (const img of images) {
    summary.byLicense[img.license] = (summary.byLicense[img.license] || 0) + 1;
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    totalImages: images.length,
    uniqueDishes: allUniqueDishes.size,
    allowedLicenses: ALLOWED_LICENSES,
    summary,
    images,
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log('\nDataset fetch complete:');
  console.log(`  Total images   : ${manifest.totalImages} (${summary.totalMB} MB)`);
  console.log(`  Unique dishes  : ${manifest.uniqueDishes} (VN=${summary.uniqueVnDishes}, Intl=${summary.uniqueIntlDishes})`);
  console.log(
    `  Breakdown      : vn_dish=${summary.vn_dish}, intl_dish=${summary.intl_dish}, blur_case=${summary.blur_case}, dark_case=${summary.dark_case}, multi_dish=${summary.multi_dish}, non_food=${summary.non_food}`
  );
  console.log(`  RAG overlap    : ${summary.visualRagOverlap} real food photos`);
  console.log(`  Licenses       : ${JSON.stringify(summary.byLicense)}`);
  console.log(`  Manifest       : ${MANIFEST_PATH}`);

  if (manifest.totalImages < 150) {
    console.error(`WARNING: Expected >= 150 images, got ${manifest.totalImages}`);
    process.exit(1);
  }
  if (manifest.uniqueDishes < 50) {
    console.error(`WARNING: Expected >= 50 unique dishes, got ${manifest.uniqueDishes}`);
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

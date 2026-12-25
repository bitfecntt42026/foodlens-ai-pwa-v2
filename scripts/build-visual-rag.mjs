#!/usr/bin/env node
/**
 * FoodLens AI v2 — Multi-Angle Visual RAG Index Builder
 *
 * Fetches 2-3 distinct legally licensed reference photos per dish from
 * Wikimedia Commons (Wikipedia prop=images & Commons list=categorymembers,
 * never CirrusSearch list=search), enforces STRICT zero-leakage against
 * eval/dataset/LICENSE_MANIFEST.json, embeds each image in-memory via
 * gemini-embedding-2 (768d), and saves ONLY metadata + vectors to
 * data/visual-rag-index.json (no raw images saved on disk).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  EMBEDDING_DIMENSIONS,
  MAX_IMAGE_BYTES,
  PROJECT_ROOT,
  resolveEmbeddingModel,
} from '../server/core/config.mjs';
import { detectImageMagicBytes } from '../server/core/security.mjs';
import { embedImage } from '../server/core/embeddings.mjs';

const DISHES_PATH = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json');
const EVAL_MANIFEST_PATH = path.join(PROJECT_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'data', 'visual-rag-index.json');

const USER_AGENT = 'FoodLensAI-VisualRAG/2.0 (https://github.com/foodlens-ai; reference-index-builder)';
const REQUEST_DELAY_MS = 150;
const MIN_IMAGE_BYTES = 4096;
const MAX_IMAGES_PER_DISH = 3;
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const BLOCKED_FILENAME_RE =
  /(logo|icon|flag|map|diagram|painting|pizzeria|restaurant|building|exterior|street|festival|museum|portrait|shop|store|noodle-bar|rairaiken|menu|sign|poster|sketch|drawing|cartoon|illustration)/i;

// 28 popular Vietnamese & International dishes for multi-angle reference coverage
const RAG_DISH_TARGETS = [
  // Vietnamese classics & confusable noodle/rice dishes (20)
  { slug: 'pho-bo', nameVi: 'Phở Bò Tái Nạm', enWiki: ['Pho'], viWiki: ['Phở'], categories: ['Pho', 'Phở bò'] },
  { slug: 'pho-ga', nameVi: 'Phở Gà', enWiki: ['Pho'], viWiki: ['Phở gà'], categories: ['Phở gà', 'Chicken pho'] },
  { slug: 'bun-bo-hue', nameVi: 'Bún Bò Huế', enWiki: ['Bún bò Huế'], viWiki: ['Bún bò Huế'], categories: ['Bún bò Huế'] },
  { slug: 'bun-rieu', nameVi: 'Bún Riêu Cua', enWiki: ['Bún riêu'], viWiki: ['Bún riêu'], categories: ['Bún riêu'] },
  { slug: 'bun-cha', nameVi: 'Bún Chả Hà Nội', enWiki: ['Bun cha'], viWiki: ['Bún chả'], categories: ['Bún chả'] },
  { slug: 'bun-thit-nuong', nameVi: 'Bún Thịt Nướng', enWiki: ['Bún thịt nướng'], viWiki: ['Bún thịt nướng'], categories: ['Bún thịt nướng'] },
  { slug: 'bun-dau-mam-tom', nameVi: 'Bún Đậu Mắm Tôm', enWiki: ['Bún đậu mắm tôm'], viWiki: ['Bún đậu mắm tôm'], categories: ['Bún đậu mắm tôm'] },
  { slug: 'hu-tieu-nam-vang', nameVi: 'Hủ Tiếu Nam Vang', enWiki: ['Hủ tiếu'], viWiki: ['Hủ tiếu'], categories: ['Hủ tiếu'] },
  { slug: 'banh-canh-cua', nameVi: 'Bánh Canh Cua', enWiki: ['Bánh canh'], viWiki: ['Bánh canh'], categories: ['Bánh canh'] },
  { slug: 'mi-quang', nameVi: 'Mì Quảng', enWiki: ['Mì Quảng'], viWiki: ['Mì Quảng'], categories: ['Mì Quảng'] },
  { slug: 'cao-lau', nameVi: 'Cao Lầu Hội An', enWiki: ['Cao lầu'], viWiki: ['Cao lầu'], categories: ['Cao lầu'] },
  { slug: 'banh-mi', nameVi: 'Bánh Mì Thịt', enWiki: ['Bánh mì'], viWiki: ['Bánh mì'], categories: ['Bánh mì'] },
  { slug: 'com-tam', nameVi: 'Cơm Tấm Sườn Bì Chả', enWiki: ['Cơm tấm'], viWiki: ['Cơm tấm'], categories: ['Cơm tấm'] },
  { slug: 'banh-xeo', nameVi: 'Bánh Xèo', enWiki: ['Bánh xèo'], viWiki: ['Bánh xèo'], categories: ['Bánh xèo'] },
  { slug: 'banh-cuon', nameVi: 'Bánh Cuốn', enWiki: ['Bánh cuốn'], viWiki: ['Bánh cuốn'], categories: ['Bánh cuốn'] },
  { slug: 'goi-cuon', nameVi: 'Gỏi Cuốn Tôm Thịt', enWiki: ['Gỏi cuốn'], viWiki: ['Gỏi cuốn'], categories: ['Gỏi cuốn'] },
  { slug: 'cha-gio', nameVi: 'Chả Giò (Nem Rán)', enWiki: ['Chả giò'], viWiki: ['Chả giò'], categories: ['Chả giò'] },
  { slug: 'bo-kho', nameVi: 'Bò Kho', enWiki: ['Bò kho'], viWiki: ['Bò kho'], categories: ['Bò kho'] },
  { slug: 'canh-chua-ca', nameVi: 'Canh Chua Cá', enWiki: ['Canh chua'], viWiki: ['Canh chua'], categories: ['Canh chua'] },
  { slug: 'xoi-man', nameVi: 'Xôi Mặn', enWiki: ['Xôi'], viWiki: ['Xôi'], categories: ['Xôi'] },

  // International dishes (8)
  { slug: 'ramen', nameVi: 'Ramen', enWiki: ['Ramen'], categories: ['Ramen', 'Tonkotsu ramen', 'Shoyu ramen'] },
  { slug: 'sushi', nameVi: 'Sushi', enWiki: ['Sushi'], categories: ['Sushi', 'Nigirizushi'] },
  { slug: 'pad-thai', nameVi: 'Pad Thái', enWiki: ['Pad thai'], categories: ['Pad Thai'] },
  { slug: 'tom-yum', nameVi: 'Tom Yum', enWiki: ['Tom yum'], categories: ['Tom yum'] },
  { slug: 'bibimbap', nameVi: 'Bibimbap', enWiki: ['Bibimbap'], categories: ['Bibimbap'] },
  { slug: 'pizza-margherita', nameVi: 'Pizza Margherita', enWiki: ['Pizza Margherita'], categories: ['Pizza Margherita'] },
  { slug: 'spaghetti-bolognese', nameVi: 'Mì Ý Bolognese', enWiki: ['Bolognese sauce'], categories: ['Spaghetti alla bolognese'] },
  { slug: 'beef-burger', nameVi: 'Burger Bò', enWiki: ['Hamburger'], categories: ['Hamburgers'] },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;
async function politeFetch(url, retries = 2) {
  const now = Date.now();
  const wait = Math.max(0, REQUEST_DELAY_MS - (now - lastRequestAt));
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
      });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(500 * (attempt + 1));
        continue;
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
  return null;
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

function normalizeCommonsFile(title) {
  if (!title || typeof title !== 'string') return '';
  return title
    .replace(/^[^:]+:/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Strictly accept ONLY: CC0, Public domain, CC BY 4.0, CC BY-SA 4.0.
 */
function normalizeAllowedLicense(shortName = '', usageTerms = '') {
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
  const clean = title.replace(/^[^:]+:/, '');
  if (!/\.(jpe?g|png|webp)$/i.test(clean)) return false;
  if (BLOCKED_FILENAME_RE.test(clean)) return false;
  return true;
}

function inferAngleTag(info, slotIndex) {
  const haystack = `${info.commonsFile || ''} ${info.description || ''}`.toLowerCase();
  if (/(top[\s-]?down|overhead|flat[\s-]?lay|bird'?s?[\s-]?eye|above)/.test(haystack)) {
    return 'top-down';
  }
  if (/(close[\s-]?up|macro|detail|zoom)/.test(haystack)) {
    return 'close-up';
  }
  if (/(45|angle|side[\s-]?view)/.test(haystack)) {
    return 'angle-45';
  }

  const ratio = info.height > 0 ? info.width / info.height : 1;
  const cycle = ['top-down', 'angle-45', 'close-up'];
  if (ratio >= 0.9 && ratio <= 1.15 && slotIndex === 0) return 'top-down';
  return cycle[slotIndex % cycle.length] || 'other';
}

function loadEvalExclusions() {
  const excludedFiles = new Set();
  const excludedSha256 = new Set();

  if (!fs.existsSync(EVAL_MANIFEST_PATH)) {
    return { excludedFiles, excludedSha256 };
  }

  const manifest = JSON.parse(fs.readFileSync(EVAL_MANIFEST_PATH, 'utf8'));
  const images = Array.isArray(manifest?.images) ? manifest.images : [];
  for (const img of images) {
    const normFile = normalizeCommonsFile(img?.commonsFile);
    if (normFile) excludedFiles.add(normFile);
    const sha = String(img?.sha256 || '').trim().toLowerCase();
    if (sha) excludedSha256.add(sha);
  }

  return { excludedFiles, excludedSha256 };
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
    `&list=categorymembers&cmtype=file&cmlimit=40` +
    `&cmtitle=${encodeURIComponent('Category:' + categoryName)}&format=json`;
  const data = await fetchJson(url);
  const members = data?.query?.categorymembers || [];
  return members.map((m) => m?.title).filter((t) => isCandidatePhotoTitle(t));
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
      if (!info || !ACCEPTED_MIMES.has(info.mime)) continue;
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
        description: stripHtml(meta.ImageDescription?.value || ''),
        license,
      });
    }
  }

  results.sort((a, b) => {
    const aGood = a.width >= 400 && a.height >= 250 ? 1 : 0;
    const bGood = b.width >= 400 && b.height >= 250 ? 1 : 0;
    if (bGood !== aGood) return bGood - aGood;
    return b.width * b.height - a.width * a.height;
  });

  return results;
}

async function main() {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error(
      'Thiếu GEMINI_API_KEY trong tệp .env hoặc biến môi trường. Vui lòng cấu hình GEMINI_API_KEY trước khi chạy `scripts/build-visual-rag.mjs`.'
    );
    process.exit(2);
  }

  // 1. Strict zero-leakage guard: load eval dataset exclusions FIRST
  const { excludedFiles, excludedSha256 } = loadEvalExclusions();
  console.log(
    `[Zero-Leakage] Đã nạp ${excludedFiles.size} commonsFile và ${excludedSha256.size} sha256 từ eval/dataset/LICENSE_MANIFEST.json để loại trừ.`
  );

  // 2. Load catalog names if available
  const nameBySlug = new Map();
  if (fs.existsSync(DISHES_PATH)) {
    const dishes = JSON.parse(fs.readFileSync(DISHES_PATH, 'utf8'));
    for (const d of Array.isArray(dishes) ? dishes : []) {
      if (d?.slug && d?.nameVi) nameBySlug.set(d.slug, d.nameVi);
    }
  }

  const model = resolveEmbeddingModel(process.env);
  const usedNormFiles = new Set(excludedFiles);
  const usedSha256 = new Set(excludedSha256);
  const items = [];
  let leakedBlocked = 0;

  console.log(
    `Đang xây dựng Multi-Angle Visual RAG (${model}, ${EMBEDDING_DIMENSIONS}d) cho ${RAG_DISH_TARGETS.length} món (tối đa ${MAX_IMAGES_PER_DISH} góc/món)...`
  );

  for (const target of RAG_DISH_TARGETS) {
    const nameVi = nameBySlug.get(target.slug) || target.nameVi;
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

    const filteredCandidates = candidates.filter((f) => {
      const norm = normalizeCommonsFile(f);
      if (!norm) return false;
      if (excludedFiles.has(norm)) {
        leakedBlocked += 1;
        return false;
      }
      return !usedNormFiles.has(norm);
    });

    if (filteredCandidates.length === 0) {
      console.log(`  - [skip] ${target.slug}: không còn ảnh hợp lệ ngoài tập eval.`);
      continue;
    }

    const infos = await batchQueryImageInfo(filteredCandidates);
    let dishCount = 0;

    for (const info of infos) {
      if (dishCount >= MAX_IMAGES_PER_DISH) break;
      const normFile = normalizeCommonsFile(info.commonsFile);
      if (!normFile || usedNormFiles.has(normFile)) continue;

      const res = await politeFetch(info.downloadUrl);
      if (!res || !res.ok) continue;

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < MIN_IMAGE_BYTES || buf.length > MAX_IMAGE_BYTES) continue;

      const detectedMime = detectImageMagicBytes(buf);
      if (!detectedMime || !ACCEPTED_MIMES.has(detectedMime)) continue;

      const sha256 = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
      if (excludedSha256.has(sha256)) {
        leakedBlocked += 1;
        continue;
      }
      if (usedSha256.has(sha256)) continue;

      const embedding = await embedImage(buf.toString('base64'), detectedMime, {
        apiKey,
        env: process.env,
        timeoutMs: 10000,
      });
      if (!embedding) {
        console.warn(`  ! [embed fail] ${target.slug} <- ${info.commonsFile}`);
        continue;
      }

      const angleTag = inferAngleTag(info, dishCount);
      usedNormFiles.add(normFile);
      usedSha256.add(sha256);
      dishCount += 1;

      items.push({
        slug: target.slug,
        nameVi,
        angleTag,
        license: info.license,
        commonsFile: info.commonsFile,
        sourceUrl: info.sourceUrl,
        sha256,
        embedding,
      });
    }

    console.log(`  + [${dishCount}/${MAX_IMAGES_PER_DISH}] ${target.slug} (${nameVi})`);
  }

  if (items.length === 0) {
    console.error('Không tạo được vector Visual RAG nào. Kiểm tra GEMINI_API_KEY và kết nối mạng.');
    process.exit(1);
  }

  const uniqueDishes = new Set(items.map((i) => i.slug)).size;
  const payload = {
    model,
    dimensions: EMBEDDING_DIMENSIONS,
    generatedAt: new Date().toISOString(),
    status: 'ready',
    items,
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(
    `\nHoàn tất: đã lưu ${items.length} vector (${uniqueDishes} món, chặn ${leakedBlocked} ảnh trùng eval) vào data/visual-rag-index.json.`
  );
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error('Lỗi khi xây dựng Visual RAG:', err?.message || err);
    process.exit(1);
  });
}

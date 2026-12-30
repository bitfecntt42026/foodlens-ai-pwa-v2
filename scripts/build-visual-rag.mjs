#!/usr/bin/env node
/**
 * FoodLens AI v2 — Multi-Angle Visual RAG Index Builder (50+ Dishes, Strict Zero-Leakage)
 *
 * Fetches 2-3 distinct legally licensed reference photos per dish from
 * Wikimedia Commons (Wikipedia prop=images & Commons list=categorymembers,
 * never CirrusSearch list=search), enforces 100% STRICT zero-leakage against
 * eval/dataset/LICENSE_MANIFEST.json (commonsFile, sourceUrl File: refs, AND sha256),
 * embeds each image in-memory via gemini-embedding-2 (768d), and saves ONLY
 * metadata + vectors to data/visual-rag-index.json (no raw images saved on disk).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  EMBEDDING_DIMENSIONS,
  MAX_IMAGE_BYTES,
  PROJECT_ROOT,
  loadDotEnv,
  resolveEmbeddingModel,
} from '../server/core/config.mjs';
import { detectImageMagicBytes } from '../server/core/security.mjs';
import { embedImage } from '../server/core/embeddings.mjs';

const DISHES_PATH = path.join(PROJECT_ROOT, 'data', 'vn-dishes.json');
const EVAL_MANIFEST_PATH = path.join(PROJECT_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'data', 'visual-rag-index.json');
const FALLBACK_DOTENV = '/home/vincent/Bản tải về/foodlens-ai-pwa-v2/.env';

const USER_AGENT = 'FoodLensAI-VisualRAG/2.0 (https://github.com/foodlens-ai; reference-index-builder)';
const REQUEST_DELAY_MS = 120;
const MIN_IMAGE_BYTES = 4096;
const MAX_IMAGES_PER_DISH = 3;
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const BLOCKED_FILENAME_RE =
  /(logo|icon|flag|map|diagram|painting|pizzeria|restaurant|building|exterior|street|festival|museum|portrait|shop|store|noodle-bar|rairaiken|menu|sign|poster|sketch|drawing|cartoon|illustration|ticket|receipt|vending|coupon|bill)/i;

// 52 popular & confusable Vietnamese & International dishes for multi-angle Visual RAG coverage
const RAG_DISH_TARGETS = [
  // Vietnamese noodle soups & dry noodles (17)
  { slug: 'pho-bo', nameVi: 'Phở Bò', enWiki: ['Pho'], viWiki: ['Phở'], categories: ['Pho', 'Phở bò'] },
  { slug: 'pho-ga', nameVi: 'Phở Gà', enWiki: ['Pho'], viWiki: ['Phở gà'], categories: ['Phở gà', 'Chicken pho'] },
  { slug: 'bun-bo-hue', nameVi: 'Bún Bò Huế', enWiki: ['Bún bò Huế'], viWiki: ['Bún bò Huế'], categories: ['Bún bò Huế'] },
  { slug: 'bun-rieu', nameVi: 'Bún Riêu Cua', enWiki: ['Bún riêu'], viWiki: ['Bún riêu'], categories: ['Bún riêu'] },
  { slug: 'bun-cha', nameVi: 'Bún Chả Hà Nội', enWiki: ['Bun cha'], viWiki: ['Bún chả'], categories: ['Bún chả'] },
  { slug: 'bun-thit-nuong', nameVi: 'Bún Thịt Nướng', enWiki: ['Bún thịt nướng'], viWiki: ['Bún thịt nướng'], categories: ['Bún thịt nướng'] },
  { slug: 'bun-dau-mam-tom', nameVi: 'Bún Đậu Mắm Tôm', enWiki: ['Bún đậu mắm tôm'], viWiki: ['Bún đậu mắm tôm'], categories: ['Bún đậu mắm tôm'] },
  { slug: 'bun-mam', nameVi: 'Bún Mắm Miền Tây', enWiki: ['Bún mắm'], viWiki: ['Bún mắm'], categories: ['Bún mắm'] },
  { slug: 'bun-oc', nameVi: 'Bún Ốc Hà Nội', enWiki: ['Bún ốc'], viWiki: ['Bún ốc'], categories: ['Bún ốc'] },
  { slug: 'bun-ca', nameVi: 'Bún Cá', viWiki: ['Bún cá'], categories: ['Bún cá', 'Rice vermicelli'] },
  { slug: 'bun-thang', nameVi: 'Bún Thang', enWiki: ['Bún thang'], viWiki: ['Bún thang'], categories: ['Bún thang'] },
  { slug: 'hu-tieu-nam-vang', nameVi: 'Hủ Tiếu Nam Vang', enWiki: ['Hủ tiếu'], viWiki: ['Hủ tiếu'], categories: ['Hủ tiếu'] },
  { slug: 'banh-canh-cua', nameVi: 'Bánh Canh Cua', enWiki: ['Bánh canh'], viWiki: ['Bánh canh'], categories: ['Bánh canh'] },
  { slug: 'banh-da-cua', nameVi: 'Bánh Đa Cua Hải Phòng', viWiki: ['Bánh đa cua'], categories: ['Bánh đa cua'] },
  { slug: 'mi-quang', nameVi: 'Mì Quảng', enWiki: ['Mì Quảng'], viWiki: ['Mì Quảng'], categories: ['Mì Quảng'] },
  { slug: 'cao-lau', nameVi: 'Cao Lầu Hội An', enWiki: ['Cao lầu'], viWiki: ['Cao lầu'], categories: ['Cao lầu'] },
  { slug: 'mi-hoanh-thanh', nameVi: 'Mì Hoành Thánh', enWiki: ['Wonton noodles'], viWiki: ['Mì hoành thánh'], categories: ['Wonton noodles'] },

  // Vietnamese rice, sticky rice, banh, rolls, street snacks & drinks (23)
  { slug: 'banh-mi', nameVi: 'Bánh Mì Thịt', enWiki: ['Bánh mì'], viWiki: ['Bánh mì'], categories: ['Bánh mì'] },
  { slug: 'com-tam', nameVi: 'Cơm Tấm Sườn Bì Chả', enWiki: ['Cơm tấm'], viWiki: ['Cơm tấm'], categories: ['Cơm tấm'] },
  { slug: 'com-ga-hoi-an', nameVi: 'Cơm Gà Hội An', viWiki: ['Cơm gà Hội An'], categories: ['Cơm gà', 'Chicken rice in Vietnam'] },
  { slug: 'com-hen', nameVi: 'Cơm Hến', enWiki: ['Cơm hến'], viWiki: ['Cơm hến'], categories: ['Cơm hến'] },
  { slug: 'banh-xeo', nameVi: 'Bánh Xèo', enWiki: ['Bánh xèo'], viWiki: ['Bánh xèo'], categories: ['Bánh xèo'] },
  { slug: 'banh-khot', nameVi: 'Bánh Khọt', enWiki: ['Bánh khọt'], viWiki: ['Bánh khọt'], categories: ['Bánh khọt'] },
  { slug: 'banh-cuon', nameVi: 'Bánh Cuốn', enWiki: ['Bánh cuốn'], viWiki: ['Bánh cuốn'], categories: ['Bánh cuốn'] },
  { slug: 'banh-beo', nameVi: 'Bánh Bèo Huế', enWiki: ['Bánh bèo'], viWiki: ['Bánh bèo'], categories: ['Bánh bèo'] },
  { slug: 'banh-bot-loc', nameVi: 'Bánh Bột Lọc', enWiki: ['Bánh bột lọc'], viWiki: ['Bánh bột lọc'], categories: ['Bánh bột lọc'] },
  { slug: 'banh-chung', nameVi: 'Bánh Chưng', enWiki: ['Bánh chưng'], viWiki: ['Bánh chưng'], categories: ['Bánh chưng'] },
  { slug: 'banh-tet', nameVi: 'Bánh Tét', enWiki: ['Bánh tét'], viWiki: ['Bánh tét'], categories: ['Bánh tét'] },
  { slug: 'banh-bao', nameVi: 'Bánh Bao', enWiki: ['Bánh bao'], viWiki: ['Bánh bao'], categories: ['Bánh bao'] },
  { slug: 'goi-cuon', nameVi: 'Gỏi Cuốn Tôm Thịt', enWiki: ['Gỏi cuốn'], viWiki: ['Gỏi cuốn'], categories: ['Gỏi cuốn'] },
  { slug: 'cha-gio', nameVi: 'Chả Giò (Nem Rán)', enWiki: ['Chả giò'], viWiki: ['Chả giò'], categories: ['Chả giò'] },
  { slug: 'nem-chua', nameVi: 'Nem Chua', enWiki: ['Nem chua'], viWiki: ['Nem chua'], categories: ['Nem chua'] },
  { slug: 'bo-kho', nameVi: 'Bò Kho', enWiki: ['Bò kho'], viWiki: ['Bò kho'], categories: ['Bò kho'] },
  { slug: 'bo-luc-lac', nameVi: 'Bò Lúc Lắc', enWiki: ['Shaking beef'], viWiki: ['Bò lúc lắc'], categories: ['Bò lúc lắc'] },
  { slug: 'cha-ca-la-vong', nameVi: 'Chả Cá Lã Vọng', enWiki: ['Chả cá Lã Vọng'], viWiki: ['Chả cá Lã Vọng'], categories: ['Chả cá Lã Vọng'] },
  { slug: 'canh-chua-ca', nameVi: 'Canh Chua Cá', enWiki: ['Canh chua'], viWiki: ['Canh chua'], categories: ['Canh chua'] },
  { slug: 'xoi-man', nameVi: 'Xôi Mặn', enWiki: ['Xôi'], viWiki: ['Xôi'], categories: ['Xôi'] },
  { slug: 'bot-chien', nameVi: 'Bột Chiên', enWiki: ['Bột chiên'], viWiki: ['Bột chiên'], categories: ['Bột chiên'] },
  { slug: 'ca-phe-sua-da', nameVi: 'Cà Phê Sữa Đá', enWiki: ['Vietnamese iced coffee'], viWiki: ['Cà phê sữa đá'], categories: ['Vietnamese iced coffee'] },
  { slug: 'ca-phe-trung', nameVi: 'Cà Phê Trứng', enWiki: ['Egg coffee'], viWiki: ['Cà phê trứng'], categories: ['Egg coffee'] },

  // International dishes (12)
  { slug: 'ramen', nameVi: 'Ramen', enWiki: ['Ramen'], categories: ['Ramen', 'Tonkotsu ramen', 'Shoyu ramen'] },
  { slug: 'sushi', nameVi: 'Sushi', enWiki: ['Sushi'], categories: ['Sushi', 'Nigirizushi'] },
  { slug: 'udon', nameVi: 'Mì Udon', enWiki: ['Udon'], categories: ['Udon'] },
  { slug: 'takoyaki', nameVi: 'Takoyaki', enWiki: ['Takoyaki'], categories: ['Takoyaki'] },
  { slug: 'tonkatsu', nameVi: 'Tonkatsu', enWiki: ['Tonkatsu'], categories: ['Tonkatsu'] },
  { slug: 'tteokbokki', nameVi: 'Tteokbokki', enWiki: ['Tteokbokki'], categories: ['Tteokbokki'] },
  { slug: 'pad-thai', nameVi: 'Pad Thái', enWiki: ['Pad thai'], categories: ['Pad Thai'] },
  { slug: 'tom-yum', nameVi: 'Tom Yum', enWiki: ['Tom yum'], categories: ['Tom yum'] },
  { slug: 'bibimbap', nameVi: 'Bibimbap', enWiki: ['Bibimbap'], categories: ['Bibimbap'] },
  { slug: 'caesar-salad', nameVi: 'Caesar Salad', enWiki: ['Caesar salad'], categories: ['Caesar salad'] },
  { slug: 'pizza-margherita', nameVi: 'Pizza Margherita', enWiki: ['Pizza Margherita'], categories: ['Pizza Margherita'] },
  { slug: 'spaghetti-bolognese', nameVi: 'Mì Ý Bolognese', enWiki: ['Bolognese sauce'], categories: ['Spaghetti alla bolognese'] },
  { slug: 'beef-burger', nameVi: 'Burger Bò', enWiki: ['Hamburger'], categories: ['Hamburgers'] },
  { slug: 'tacos', nameVi: 'Bánh Tacos Mexico', enWiki: ['Taco'], categories: ['Tacos'] },
  { slug: 'croissant', nameVi: 'Bánh Sừng Bò (Croissant)', enWiki: ['Croissant'], categories: ['Croissants'] },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function ensureEnvLoaded() {
  const custom = process.env.DOTENV_PATH || FALLBACK_DOTENV;
  loadDotEnv(custom);
  if (!process.env.GEMINI_API_KEY && custom && fs.existsSync(custom)) {
    const content = fs.readFileSync(custom, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const k = line.slice(0, eqIdx).trim().replace(/^export\s+/, '');
      let v = line.slice(eqIdx + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (process.env[k] === undefined) process.env[k] = v;
    }
  }
}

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

export function normalizeCommonsFile(title) {
  if (!title || typeof title !== 'string') return '';
  let decoded = title;
  try {
    decoded = decodeURIComponent(title);
  } catch {
    decoded = title;
  }
  return decoded
    .replace(/^[^:]+:/, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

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

export function loadEvalExclusions(manifestPath = EVAL_MANIFEST_PATH) {
  const excludedFiles = new Set();
  const excludedSha256 = new Set();

  if (!fs.existsSync(manifestPath)) {
    return { excludedFiles, excludedSha256 };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const images = Array.isArray(manifest?.images) ? manifest.images : [];
  for (const img of images) {
    const normFile = normalizeCommonsFile(img?.commonsFile);
    if (normFile) excludedFiles.add(normFile);

    // Also extract any File:... references from sourceUrl (handles multi_dish & synthetic dark/blur composites)
    const srcUrl = String(img?.sourceUrl || '');
    const fileMatches = srcUrl.matchAll(/File:([^#?\s+]+)/gi);
    for (const m of fileMatches) {
      const fromUrl = normalizeCommonsFile(m[1]);
      if (fromUrl) excludedFiles.add(fromUrl);
    }

    const sha = String(img?.sha256 || '').trim().toLowerCase();
    if (sha) excludedSha256.add(sha);
  }

  return { excludedFiles, excludedSha256 };
}

async function getWikipediaImages(lang, pageTitle) {
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query` +
    `&titles=${encodeURIComponent(pageTitle)}&prop=images&imlimit=30&redirects=1&format=json`;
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
  ensureEnvLoaded();
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error(
      'Thiếu GEMINI_API_KEY trong tệp .env hoặc biến môi trường. Vui lòng cấu hình GEMINI_API_KEY trước khi chạy `scripts/build-visual-rag.mjs`.'
    );
    process.exit(2);
  }

  const rebuildAll = process.argv.includes('--rebuild-all');

  // 1. Strict zero-leakage guard: load eval dataset exclusions FIRST
  const { excludedFiles, excludedSha256 } = loadEvalExclusions();
  console.log(
    `[Zero-Leakage] Đã nạp ${excludedFiles.size} commonsFile và ${excludedSha256.size} sha256 từ eval/dataset/LICENSE_MANIFEST.json để loại trừ tuyệt đối.`
  );

  // 2. Load catalog names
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
  const itemsBySlug = new Map();
  let leakedBlocked = 0;
  let reusedCount = 0;

  // 3. Reuse existing non-overlapping 768d items (purging any overlap!) unless --rebuild-all
  if (!rebuildAll && fs.existsSync(OUTPUT_PATH)) {
    try {
      const existing = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
      for (const it of Array.isArray(existing?.items) ? existing.items : []) {
        const normFile = normalizeCommonsFile(it?.commonsFile);
        const sha = String(it?.sha256 || '').trim().toLowerCase();
        if (!normFile || !sha || !Array.isArray(it?.embedding) || it.embedding.length !== EMBEDDING_DIMENSIONS) {
          continue;
        }
        if (BLOCKED_FILENAME_RE.test(normFile)) {
          continue;
        }
        if (excludedFiles.has(normFile) || excludedSha256.has(sha)) {
          leakedBlocked += 1;
          continue;
        }
        if (usedNormFiles.has(normFile) || usedSha256.has(sha)) continue;

        const bucket = itemsBySlug.get(it.slug) || [];
        if (bucket.length >= MAX_IMAGES_PER_DISH) continue;
        usedNormFiles.add(normFile);
        usedSha256.add(sha);
        bucket.push({
          ...it,
          nameVi: nameBySlug.get(it.slug) || it.nameVi,
        });
        itemsBySlug.set(it.slug, bucket);
        reusedCount += 1;
      }
      console.log(`[Reuse] Giữ lại ${reusedCount} vector hợp lệ không trùng tập eval (đã loại ${leakedBlocked} vector trùng).`);
    } catch {
      // ignore invalid existing index
    }
  }

  console.log(
    `Đang xây dựng Multi-Angle Visual RAG (${model}, ${EMBEDDING_DIMENSIONS}d) cho ${RAG_DISH_TARGETS.length} món mục tiêu...`
  );

  for (const target of RAG_DISH_TARGETS) {
    const nameVi = nameBySlug.get(target.slug) || target.nameVi;
    const existingBucket = itemsBySlug.get(target.slug) || [];
    if (existingBucket.length >= MAX_IMAGES_PER_DISH) {
      console.log(`  = [${existingBucket.length}/${MAX_IMAGES_PER_DISH}] ${target.slug} (${nameVi}) [cached]`);
      continue;
    }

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
      console.log(`  - [${existingBucket.length}/${MAX_IMAGES_PER_DISH}] ${target.slug}: hết ảnh hợp lệ ngoài tập eval.`);
      continue;
    }

    const infos = await batchQueryImageInfo(filteredCandidates);

    for (const info of infos) {
      if (existingBucket.length >= MAX_IMAGES_PER_DISH) break;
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
        timeoutMs: 12000,
      });
      if (!embedding) {
        await sleep(800);
        continue;
      }

      const angleTag = inferAngleTag(info, existingBucket.length);
      usedNormFiles.add(normFile);
      usedSha256.add(sha256);

      existingBucket.push({
        slug: target.slug,
        nameVi,
        angleTag,
        license: info.license,
        commonsFile: info.commonsFile,
        sourceUrl: info.sourceUrl,
        sha256,
        embedding,
      });
      itemsBySlug.set(target.slug, existingBucket);
    }

    console.log(`  + [${existingBucket.length}/${MAX_IMAGES_PER_DISH}] ${target.slug} (${nameVi})`);
  }

  const items = [];
  for (const target of RAG_DISH_TARGETS) {
    const bucket = itemsBySlug.get(target.slug) || [];
    items.push(...bucket);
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

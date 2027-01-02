#!/usr/bin/env node
/**
 * FoodLens AI — Local Legal Reference Image Builder (Strict Zero-Leakage)
 *
 * Downloads compact Wikimedia Commons thumbnails (iiurlwidth=640) strictly
 * licensed under CC0 / Public domain / CC BY 4.0 / CC BY-SA 4.0 into:
 *   /home/vincent/Bản tải về/foodlens-ai-pwa-v2/data/local-refs/
 *
 * Priority:
 *   1. All 61 eval-covered dish slugs (target 10 diverse photos/dish, goal 8-12)
 *   2. Remaining 64 catalog dishes in data/vn-dishes.json (target 4 photos/dish, goal 3-6)
 *   3. ~36 non-food negative references (people, receipts, scenery, objects, blurry scenes)
 *
 * Zero-Leakage Guarantee:
 *   Excludes EVERY sha256, normalized commonsFile, and sourceUrl File: reference
 *   from eval/dataset/LICENSE_MANIFEST.json. Asserts OVERLAP_COUNT=0/166 at end.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { detectImageMagicBytes } from '../server/core/security.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

const SHARED_ROOT = '/home/vincent/Bản tải về/foodlens-ai-pwa-v2';
const DEFAULT_EVAL_MANIFEST = fs.existsSync(path.join(SHARED_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json'))
  ? path.join(SHARED_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json')
  : path.join(REPO_ROOT, 'eval', 'dataset', 'LICENSE_MANIFEST.json');
const DEFAULT_OUT_DIR = path.join(SHARED_ROOT, 'data', 'local-refs');
const DISHES_PATH = path.join(REPO_ROOT, 'data', 'vn-dishes.json');
const VISUAL_RAG_PATH = path.join(REPO_ROOT, 'data', 'visual-rag-index.json');

const USER_AGENT = 'FoodLensAI-LocalRefs/2.0 (https://github.com/foodlens-ai; local-reference-curator)';
const THUMB_WIDTH = 640;
const MIN_IMAGE_BYTES = 4096;
const MAX_SINGLE_BYTES = 1_500_000;
const MAX_TOTAL_BYTES = 480 * 1024 * 1024; // strictly under 500 MB
const API_DELAY_MS = 260;
const DOWNLOAD_DELAY_MS = 140;
const DOWNLOAD_CONCURRENCY = 2;

const EVAL_TARGET_PER_DISH = 10; // goal 8-12
const REST_TARGET_PER_DISH = 4;  // goal 3-6
const NON_FOOD_TARGET = 36;      // goal 30-40

const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MIME_TO_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const BLOCKED_FOOD_FILENAME_RE =
  /(logo|icon|flag|map|diagram|painting|pizzeria|restaurant|building|exterior|street[\s_-]?view|festival|museum|portrait|shop|store|noodle-bar|rairaiken|menu|sign|poster|sketch|drawing|cartoon|illustration|ticket|receipt|vending|coupon|bill|stamp|coin|banknote|newspaper|book|page|chart|graph|wikimedia|screenshot|coat[\s_-]?of[\s_-]?arms|emblem|banner|advertisement|ad[\s_-]|brochure|flyer|packaging|wrapper|box|supermarket|shelf|vendor[\s_-]?cart|market[\s_-]?stall|waiter|chef|eating|woman|man|girl|boy|child|people|crowd|selfie|tourist)/i;

const BLOCKED_NONFOOD_FILENAME_RE =
  /(logo|icon|flag|map|diagram|svg|chart|graph|coat[\s_-]?of[\s_-]?arms|food|dish|meal|eat|eating|coffee|cafe|café|tea|latte|espresso|cappuccino|mocha|matcha|smoothie|juice|drink|beverage|cocktail|beer|wine|soup|noodle|rice|meat|beef|pork|chicken|fish|shrimp|prawn|seafood|salad|cake|bread|bakery|pastry|pizza|burger|sushi|ramen|pho|phở|bun|bún|banh|bánh|com|cơm|fruit|vegetable|dessert|breakfast|lunch|dinner|buffet|recipe|cooking|kitchen[\s_-]?table[\s_-]?food|plate[\s_-]?of|bowl[\s_-]?of|supermarket|grocery|market[\s_-]?food|produce|snack|chocolate|ice[\s_-]?cream|cookie|candy|menu[\s_-]?photo)/i;

// Curated Wikimedia Commons categories, Wikipedia pages & fallback search queries
const CURATED_DISH_SOURCES = {
  // --- 61 Eval-covered dishes ---
  'pho-bo': { categories: ['Pho', 'Phở bò', 'Beef pho'], enWiki: ['Pho'], viWiki: ['Phở'], search: ['pho bo beef noodle soup', 'phở bò'] },
  'pho-ga': { categories: ['Phở gà', 'Chicken pho'], enWiki: ['Pho'], viWiki: ['Phở gà'], search: ['chicken pho vietnamese', 'phở gà'] },
  'bun-bo-hue': { categories: ['Bún bò Huế'], enWiki: ['Bún bò Huế'], viWiki: ['Bún bò Huế'], search: ['bun bo hue', 'bún bò huế'] },
  'bun-rieu': { categories: ['Bún riêu'], enWiki: ['Bún riêu'], viWiki: ['Bún riêu'], search: ['bun rieu', 'bún riêu'] },
  'bun-cha': { categories: ['Bún chả'], enWiki: ['Bun cha'], viWiki: ['Bún chả'], search: ['bun cha hanoi', 'bún chả'] },
  'bun-thit-nuong': { categories: ['Bún thịt nướng', 'Rice vermicelli', 'Vietnamese cuisine'], enWiki: ['Bún thịt nướng'], viWiki: ['Bún thịt nướng'], search: ['bun thit nuong', 'bún thịt nướng', 'grilled pork vermicelli'] },
  'bun-dau-mam-tom': { categories: ['Bún đậu mắm tôm', 'Tofu in Vietnam', 'Hanoi cuisine'], enWiki: ['Bún đậu mắm tôm'], viWiki: ['Bún đậu mắm tôm'], search: ['bun dau mam tom', 'bún đậu mắm tôm', 'bun dau'] },
  'bun-mam': { categories: ['Bún mắm', 'Vietnamese noodle soup'], enWiki: ['Bún mắm'], viWiki: ['Bún mắm'], search: ['bun mam', 'bún mắm', 'fermented fish noodle'] },
  'bun-moc': { categories: ['Bún mọc'], viWiki: ['Bún mọc'], search: ['bun moc vietnamese', 'bún mọc'] },
  'bun-oc': { categories: ['Bún ốc', 'Vietnamese noodle soup', 'Hanoi cuisine'], enWiki: ['Bún ốc'], viWiki: ['Bún ốc'], search: ['bun oc', 'bún ốc', 'snail noodle soup vietnam'] },
  'bun-ca': { categories: ['Bún cá'], viWiki: ['Bún cá'], search: ['bun ca vietnamese', 'bún cá'] },
  'bun-thang': { categories: ['Bún thang'], enWiki: ['Bún thang'], viWiki: ['Bún thang'], search: ['bun thang hanoi', 'bún thang'] },
  'hu-tieu-nam-vang': { categories: ['Hủ tiếu'], enWiki: ['Hủ tiếu'], viWiki: ['Hủ tiếu'], search: ['hu tieu nam vang', 'hủ tiếu'] },
  'banh-da-cua': { categories: ['Bánh đa cua', 'Hai Phong cuisine', 'Vietnamese noodle soup'], viWiki: ['Bánh đa cua'], search: ['banh da cua', 'bánh đa cua', 'hai phong noodle soup', 'crab noodle soup vietnam'] },
  'mi-quang': { categories: ['Mì Quảng'], enWiki: ['Mì Quảng'], viWiki: ['Mì Quảng'], search: ['mi quang', 'mì quảng'] },
  'cao-lau': { categories: ['Cao lầu'], enWiki: ['Cao lầu'], viWiki: ['Cao lầu'], search: ['cao lau hoi an', 'cao lầu'] },
  'mi-hoanh-thanh': { categories: ['Wonton noodles', 'Mì hoành thánh'], enWiki: ['Wonton noodles'], viWiki: ['Mì hoành thánh'], search: ['wonton noodle soup', 'mì hoành thánh'] },
  'banh-mi': { categories: ['Bánh mì'], enWiki: ['Bánh mì'], viWiki: ['Bánh mì'], search: ['banh mi sandwich', 'bánh mì'] },
  'com-tam': { categories: ['Cơm tấm'], enWiki: ['Cơm tấm'], viWiki: ['Cơm tấm'], search: ['com tam saigon', 'cơm tấm'] },
  'com-hen': { categories: ['Cơm hến'], enWiki: ['Cơm hến'], viWiki: ['Cơm hến'], search: ['com hen hue', 'cơm hến'] },
  'com-nieu': { categories: ['Cơm niêu', 'Claypot rice'], viWiki: ['Cơm niêu'], search: ['com nieu vietnam', 'cơm niêu', 'claypot rice'] },
  'banh-xeo': { categories: ['Bánh xèo'], enWiki: ['Bánh xèo'], viWiki: ['Bánh xèo'], search: ['banh xeo', 'bánh xèo'] },
  'banh-khot': { categories: ['Bánh khọt'], enWiki: ['Bánh khọt'], viWiki: ['Bánh khọt'], search: ['banh khot', 'bánh khọt'] },
  'banh-cuon': { categories: ['Bánh cuốn'], enWiki: ['Bánh cuốn'], viWiki: ['Bánh cuốn'], search: ['banh cuon', 'bánh cuốn'] },
  'banh-beo': { categories: ['Bánh bèo'], enWiki: ['Bánh bèo'], viWiki: ['Bánh bèo'], search: ['banh beo', 'bánh bèo'] },
  'banh-bot-loc': { categories: ['Bánh bột lọc'], enWiki: ['Bánh bột lọc'], viWiki: ['Bánh bột lọc'], search: ['banh bot loc', 'bánh bột lọc'] },
  'banh-chung': { categories: ['Bánh chưng'], enWiki: ['Bánh chưng'], viWiki: ['Bánh chưng'], search: ['banh chung', 'bánh chưng'] },
  'banh-tet': { categories: ['Bánh tét'], enWiki: ['Bánh tét'], viWiki: ['Bánh tét'], search: ['banh tet', 'bánh tét'] },
  'banh-bao': { categories: ['Bánh bao'], enWiki: ['Bánh bao'], viWiki: ['Bánh bao'], search: ['banh bao', 'bánh bao'] },
  'banh-flan': { categories: ['Crème caramel', 'Bánh flan'], enWiki: ['Crème caramel'], viWiki: ['Bánh flan'], search: ['banh flan vietnamese', 'creme caramel'] },
  'banh-trang-nuong': { categories: ['Bánh tráng nướng'], viWiki: ['Bánh tráng nướng'], search: ['banh trang nuong', 'bánh tráng nướng', 'vietnamese pizza'] },
  'banh-trang-tron': { categories: ['Bánh tráng trộn', 'Rice paper', 'Vietnamese street food'], viWiki: ['Bánh tráng trộn'], search: ['banh trang tron', 'bánh tráng trộn', 'mixed rice paper vietnam'] },
  'goi-cuon': { categories: ['Gỏi cuốn'], enWiki: ['Gỏi cuốn'], viWiki: ['Gỏi cuốn'], search: ['goi cuon spring roll', 'gỏi cuốn'] },
  'cha-gio': { categories: ['Chả giò'], enWiki: ['Chả giò'], viWiki: ['Chả giò'], search: ['cha gio nem ran', 'chả giò', 'nem rán'] },
  'nem-chua': { categories: ['Nem chua', 'Nem'], enWiki: ['Nem chua'], viWiki: ['Nem chua'], search: ['nem chua', 'fermented pork vietnam', 'vietnamese sausage'] },
  'nem-nuong-nha-trang': { categories: ['Nem nướng', 'Nem', 'Vietnamese cuisine'], enWiki: ['Nem nướng'], viWiki: ['Nem nướng'], search: ['nem nuong', 'nem nướng', 'grilled pork sausage vietnam'] },
  'bo-kho': { categories: ['Bò kho', 'Beef stews'], enWiki: ['Bò kho'], viWiki: ['Bò kho'], search: ['bo kho', 'bò kho', 'vietnamese beef stew'] },
  'bo-luc-lac': { categories: ['Bò lúc lắc'], enWiki: ['Shaking beef'], viWiki: ['Bò lúc lắc'], search: ['bo luc lac', 'shaking beef'] },
  'cha-ca-la-vong': { categories: ['Chả cá Lã Vọng'], enWiki: ['Chả cá Lã Vọng'], viWiki: ['Chả cá Lã Vọng'], search: ['cha ca la vong', 'chả cá lã vọng'] },
  'bot-chien': { categories: ['Bột chiên', 'Radish cake'], enWiki: ['Bột chiên'], viWiki: ['Bột chiên'], search: ['bot chien', 'bột chiên', 'fried rice cake egg vietnam'] },
  'ha-cao': { categories: ['Har gow'], enWiki: ['Har gow'], viWiki: ['Há cảo'], search: ['har gow shrimp dumpling', 'há cảo'] },
  'che-ba-mau': { categories: ['Chè', 'Chè ba màu'], enWiki: ['Chè'], viWiki: ['Chè ba màu', 'Chè'], search: ['che ba mau', 'chè ba màu', 'vietnamese che dessert'] },
  'xoi-man': { categories: ['Xôi'], enWiki: ['Xôi'], viWiki: ['Xôi'], search: ['xoi man sticky rice', 'xôi mặn', 'xôi'] },
  'xoi-xeo': { categories: ['Xôi xéo', 'Xôi'], viWiki: ['Xôi xéo'], search: ['xoi xeo', 'xôi xéo', 'vietnamese sticky rice mung bean'] },
  'ca-phe-sua-da': { categories: ['Vietnamese iced coffee'], enWiki: ['Vietnamese iced coffee'], viWiki: ['Cà phê sữa đá'], search: ['ca phe sua da', 'vietnamese iced coffee'] },
  'ca-phe-trung': { categories: ['Egg coffee'], enWiki: ['Egg coffee'], viWiki: ['Cà phê trứng'], search: ['vietnamese egg coffee', 'cà phê trứng'] },
  // Eval international (15)
  'ramen': { categories: ['Ramen', 'Tonkotsu ramen', 'Shoyu ramen'], enWiki: ['Ramen'], search: ['ramen bowl japanese'] },
  'sushi': { categories: ['Sushi', 'Nigirizushi'], enWiki: ['Sushi'], search: ['sushi platter nigiri'] },
  'udon': { categories: ['Udon'], enWiki: ['Udon'], search: ['udon noodle soup'] },
  'takoyaki': { categories: ['Takoyaki'], enWiki: ['Takoyaki'], search: ['takoyaki japanese'] },
  'tonkatsu': { categories: ['Tonkatsu'], enWiki: ['Tonkatsu'], search: ['tonkatsu pork cutlet'] },
  'tteokbokki': { categories: ['Tteokbokki'], enWiki: ['Tteokbokki'], search: ['tteokbokki korean'] },
  'pad-thai': { categories: ['Pad Thai'], enWiki: ['Pad thai'], search: ['pad thai noodles'] },
  'green-curry': { categories: ['Green curry'], enWiki: ['Green curry'], search: ['thai green curry'] },
  'bibimbap': { categories: ['Bibimbap'], enWiki: ['Bibimbap'], search: ['bibimbap korean bowl'] },
  'caesar-salad': { categories: ['Caesar salad'], enWiki: ['Caesar salad'], search: ['caesar salad'] },
  'pizza-margherita': { categories: ['Pizza Margherita'], enWiki: ['Pizza Margherita'], search: ['pizza margherita'] },
  'spaghetti-bolognese': { categories: ['Spaghetti alla bolognese', 'Spaghetti Bolognese', 'Bolognese sauce', 'Spaghetti with meat sauce'], enWiki: ['Bolognese sauce', 'Spaghetti'], search: ['spaghetti bolognese', 'spaghetti meat sauce', 'bolognese pasta'] },
  'beef-burger': { categories: ['Hamburgers', 'Cheeseburgers'], enWiki: ['Hamburger'], search: ['beef burger hamburger'] },
  'tacos': { categories: ['Tacos'], enWiki: ['Taco'], search: ['tacos mexican food'] },
  'croissant': { categories: ['Croissants'], enWiki: ['Croissant'], search: ['croissant pastry'] },

  // --- Key Remaining Catalog Dishes (64) ---
  'hu-tieu-my-tho': { categories: ['Hủ tiếu'], viWiki: ['Hủ tiếu Mỹ Tho'], search: ['hu tieu my tho', 'hủ tiếu mỹ tho'] },
  'banh-canh-cua': { categories: ['Bánh canh'], enWiki: ['Bánh canh'], viWiki: ['Bánh canh'], search: ['banh canh cua', 'bánh canh cua'] },
  'com-ga-hoi-an': { categories: ['Cơm gà', 'Chicken rice in Vietnam', 'Hainanese chicken rice'], viWiki: ['Cơm gà Hội An'], search: ['com ga hoi an', 'cơm gà hội an', 'chicken rice vietnam'] },
  'com-chien-duong-chau': { categories: ['Yangzhou fried rice'], enWiki: ['Yangzhou fried rice'], search: ['yangzhou fried rice', 'cơm chiên dương châu'] },
  'chao-long': { categories: ['Cháo lòng'], viWiki: ['Cháo lòng'], search: ['chao long', 'cháo lòng'] },
  'canh-chua-ca': { categories: ['Canh chua'], enWiki: ['Canh chua'], viWiki: ['Canh chua'], search: ['canh chua ca', 'canh chua'] },
  'ca-kho-to': { categories: ['Cá kho tộ'], viWiki: ['Cá kho tộ'], search: ['ca kho to', 'cá kho tộ'] },
  'thit-kho-tau': { categories: ['Thịt kho tàu'], enWiki: ['Caramelized pork and eggs'], viWiki: ['Thịt kho tàu'], search: ['thit kho tau', 'thịt kho tàu'] },
  'lau-thai-hai-san': { categories: ['Lẩu'], viWiki: ['Lẩu Thái'], search: ['thai hot pot seafood', 'lẩu thái'] },
  'tom-yum': { categories: ['Tom yum', 'Tom yam', 'Thai soups'], enWiki: ['Tom yum'], search: ['tom yum', 'tom yam soup', 'thai soup shrimp'] },
  'kimchi-jjigae': { categories: ['Kimchi-jjigae', 'Kimchi jjigae', 'Jjigae'], enWiki: ['Kimchi-jjigae'], search: ['kimchi jjigae', 'kimchi stew korean'] },
  'bun-bo-nam-bo': { categories: ['Bún bò Nam Bộ'], viWiki: ['Bún bò Nam Bộ'], search: ['bun bo nam bo', 'bún bò nam bộ'] },
  'hu-tieu-kho': { categories: ['Hủ tiếu'], search: ['hu tieu kho', 'hủ tiếu khô'] },
  'mien-luon': { categories: ['Miến lươn'], viWiki: ['Miến lươn'], search: ['mien luon', 'miến lươn'] },
  'mien-ga': { categories: ['Miến gà', 'Cellophane noodles', 'Glass noodles'], viWiki: ['Miến gà'], search: ['mien ga', 'miến gà', 'chicken glass noodle soup'] },
  'chao-ga': { categories: ['Congee', 'Cháo gà'], search: ['chicken congee vietnamese', 'cháo gà'] },
  'chao-suon': { categories: ['Cháo'], search: ['chao suon', 'cháo sườn'] },
  'com-chay-ninh-binh': { categories: ['Cơm cháy'], viWiki: ['Cơm cháy'], search: ['com chay ninh binh', 'cơm cháy'] },
  'com-suon-trung': { categories: ['Cơm tấm'], search: ['com suon trung', 'cơm sườn trứng'] },
  'thit-luoc-ca-phao': { categories: ['Boiled pork'], search: ['thit luoc ca phao', 'thịt luộc cà pháo'] },
  'dau-hu-sot-ca-chua': { categories: ['Tofu dishes'], search: ['dau hu sot ca chua', 'đậu hũ sốt cà chua'] },
  'suon-xao-chua-ngot': { categories: ['Sweet and sour pork'], search: ['sweet and sour ribs pork', 'sườn xào chua ngọt'] },
  'ga-kho-gung': { categories: ['Vietnamese cuisine'], search: ['ga kho gung', 'gà kho gừng'] },
  'vit-quay': { categories: ['Roast duck'], enWiki: ['Peking duck'], search: ['roast duck asian', 'vịt quay'] },
  'bo-ne': { categories: ['Bò né'], viWiki: ['Bò né'], search: ['bo ne vietnamese', 'bò né'] },
  'banh-gio': { categories: ['Bánh giò', 'Bánh'], enWiki: ['Bánh giò'], viWiki: ['Bánh giò'], search: ['banh gio', 'bánh giò'] },
  'banh-tieu': { categories: ['Bánh tiêu'], viWiki: ['Bánh tiêu'], search: ['banh tieu', 'bánh tiêu'] },
  'banh-mi-chao': { categories: ['Bánh mì', 'Bánh mì chảo'], search: ['banh mi chao', 'bánh mì chảo', 'vietnamese skillet bread'] },
  'tra-dao-cam-sa': { categories: ['Iced tea', 'Peach tea'], search: ['peach iced tea lemongrass', 'trà đào'] },
  'sinh-to-bo': { categories: ['Avocado milkshake', 'Smoothies'], search: ['avocado smoothie vietnamese', 'sinh tố bơ'] },
  'che-buoi': { categories: ['Chè'], search: ['che buoi', 'chè bưởi'] },
  'che-troi-nuoc': { categories: ['Chè trôi nước'], viWiki: ['Chè trôi nước'], search: ['che troi nuoc', 'chè trôi nước'] },
  'tau-hu-nuoc-duong': { categories: ['Douhua'], enWiki: ['Douhua'], search: ['douhua tofu pudding ginger', 'tàu hũ nước đường'] },
  'lau-bo': { categories: ['Lẩu'], search: ['vietnamese beef hot pot', 'lẩu bò'] },
  'goi-ngo-sen-tom-thit': { categories: ['Gỏi', 'Salads of Vietnam'], search: ['goi ngo sen', 'lotus stem salad', 'vietnamese salad'] },
  'dau-hu-chien-sa-ot': { categories: ['Fried tofu'], search: ['fried tofu lemongrass', 'đậu hũ chiên sả'] },
  'fried-chicken': { categories: ['Fried chicken'], enWiki: ['Fried chicken'], search: ['fried chicken pieces'] },
  'dim-sum': { categories: ['Dim sum'], enWiki: ['Dim sum'], search: ['dim sum steamer baskets'] },
  'steak': { categories: ['Beefsteaks'], enWiki: ['Steak'], search: ['grilled beef steak'] },
  'bun-hen': { categories: ['Bún hến'], search: ['bun hen hue', 'bún hến'] },
  'bun-sua': { categories: ['Vietnamese noodle soup', 'Nha Trang cuisine'], search: ['bun sua', 'bún sứa', 'jellyfish noodle soup'] },
  'bun-chay': { categories: ['Vietnamese vegetarian food'], search: ['bun chay', 'vietnamese vegetarian noodle'] },
  'pho-cuon': { categories: ['Phở cuốn'], viWiki: ['Phở cuốn'], search: ['pho cuon hanoi', 'phở cuốn'] },
  'banh-it-tran': { categories: ['Bánh ít'], viWiki: ['Bánh ít'], search: ['banh it tran', 'bánh ít trần'] },
  'banh-nam': { categories: ['Bánh nậm'], enWiki: ['Bánh nậm'], viWiki: ['Bánh nậm'], search: ['banh nam hue', 'bánh nậm'] },
  'banh-duc-nong': { categories: ['Bánh đúc', 'Bánh'], enWiki: ['Bánh đúc'], viWiki: ['Bánh đúc'], search: ['banh duc', 'bánh đúc'] },
  'banh-pia': { categories: ['Bánh pía'], enWiki: ['Bánh pía'], viWiki: ['Bánh pía'], search: ['banh pia', 'bánh pía'] },
  'banh-cam': { categories: ['Bánh cam', 'Jian dui'], enWiki: ['Jian dui'], search: ['banh cam sesame ball', 'bánh cam'] },
  'banh-chuoi-nuong': { categories: ['Bánh chuối'], enWiki: ['Bánh chuối'], viWiki: ['Bánh chuối'], search: ['banh chuoi', 'bánh chuối'] },
  'xoi-gac': { categories: ['Xôi gấc'], enWiki: ['Xôi gấc'], viWiki: ['Xôi gấc'], search: ['xoi gac', 'xôi gấc'] },
  'xoi-dau-xanh': { categories: ['Xôi', 'Mung bean dishes'], search: ['xoi dau xanh', 'xôi đậu xanh', 'sticky rice mung bean'] },
  'com-lam': { categories: ['Cơm lam'], enWiki: ['Cơm lam'], viWiki: ['Cơm lam'], search: ['com lam bamboo rice', 'cơm lam'] },
  'chao-vit': { categories: ['Cháo vịt', 'Congee'], search: ['chao vit', 'cháo vịt', 'duck congee'] },
  'ga-nuong-mat-ong': { categories: ['Roast chicken'], search: ['honey glazed roasted chicken', 'gà nướng'] },
  'rau-muong-xao-toi': { categories: ['Rau muống xào tỏi', 'Ipomoea aquatica (food)', 'Water spinach'], search: ['water spinach garlic', 'rau muong', 'stir fried morning glory'] },
  'canh-kho-qua-nhoi-thit': { categories: ['Momordica charantia as food', 'Soups of Vietnam'], search: ['stuffed bitter melon soup', 'canh kho qua', 'bitter melon soup'] },
  // Added 6 everyday Vietnamese dishes (2027-01-02)
  'lau-mam': { categories: ['Lẩu mắm', 'Lẩu'], viWiki: ['Lẩu mắm'], search: ['lau mam', 'lẩu mắm', 'vietnamese fermented fish hot pot'] },
  'banh-dau-xanh': { categories: ['Bánh đậu xanh', 'Mung bean dishes'], viWiki: ['Bánh đậu xanh'], search: ['banh dau xanh', 'bánh đậu xanh', 'hai duong mung bean cake'] },
  'trung-cuon': { categories: ['Tamagoyaki', 'Omelettes'], enWiki: ['Tamagoyaki'], search: ['tamagoyaki', 'rolled omelette', 'trứng cuộn', 'trung cuon'] },
  'ca-sot-ca-chua': { categories: ['Fish dishes', 'Tomato sauces'], search: ['fried fish tomato sauce', 'cá sốt cà chua', 'ca sot ca chua'] },
  'dau-hu-chien': { categories: ['Fried tofu', 'Tofu dishes'], enWiki: ['Tofu'], search: ['fried tofu cubes', 'đậu phụ rán', 'đậu hũ chiên', 'dau phu ran'] },
  'mi-xao-ga': { categories: ['Fried noodles', 'Chicken and noodle dishes'], search: ['chicken stir fried noodles', 'mì xào gà', 'mi xao ga'] },
  'goi-ga-bap-cai': { categories: ['Gỏi', 'Cabbage salads'], search: ['vietnamese chicken salad', 'goi ga', 'gỏi gà'] },
  'che-khuc-bach': { categories: ['Chè khúc bạch'], search: ['che khuc bach', 'almond tofu dessert'] },
  'nuoc-mia': { categories: ['Sugarcane juice'], enWiki: ['Sugarcane juice'], search: ['sugarcane juice vietnam', 'nước mía'] },
  'chicken-tikka-masala': { categories: ['Chicken tikka masala'], enWiki: ['Chicken tikka masala'], search: ['chicken tikka masala'] },
  'gyoza': { categories: ['Gyoza'], enWiki: ['Jiaozi'], search: ['gyoza japanese dumplings'] },
  'poke-bowl': { categories: ['Poke (Hawaiian dish)'], enWiki: ['Poke (Hawaiian dish)'], search: ['poke bowl hawaiian'] },
  'fish-and-chips': { categories: ['Fish and chips'], enWiki: ['Fish and chips'], search: ['fish and chips'] },
  'tiramisu': { categories: ['Tiramisu'], enWiki: ['Tiramisu'], search: ['tiramisu dessert'] },
};

const NON_FOOD_BUCKETS = [
  { tag: 'receipt-document', target: 6, categories: ['Receipts', 'Invoices'], search: ['paper receipt invoice'] },
  { tag: 'people-portrait', target: 6, categories: ['Street portraits', 'Selfies'], search: ['person portrait outdoor photo'] },
  { tag: 'scenery-landscape', target: 6, categories: ['Lakes', 'Mountains', 'Cityscapes'], search: ['mountain lake landscape', 'cityscape sunset'] },
  { tag: 'empty-table-room', target: 6, categories: ['Empty dining tables', 'Wooden tables', 'Living rooms'], search: ['empty wooden table chair room'] },
  { tag: 'objects-tech', target: 6, categories: ['Smartphones', 'Headphones', 'Keys', 'Umbrellas'], search: ['smartphone on desk', 'eyeglasses notebook desk'] },
  { tag: 'motion-blur-street', target: 6, categories: ['Motion blur photographs', 'Street photography'], search: ['motion blur city traffic night'] },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const args = {
    evalManifest: DEFAULT_EVAL_MANIFEST,
    outDir: DEFAULT_OUT_DIR,
    evalOnly: false,
    evalTarget: EVAL_TARGET_PER_DISH,
    restTarget: REST_TARGET_PER_DISH,
    nonFoodTarget: NON_FOOD_TARGET,
    maxMb: Math.floor(MAX_TOTAL_BYTES / (1024 * 1024)),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--eval-manifest' && argv[i + 1]) args.evalManifest = path.resolve(argv[++i]);
    else if (a === '--out-dir' && argv[i + 1]) args.outDir = path.resolve(argv[++i]);
    else if (a === '--eval-only') args.evalOnly = true;
    else if (a === '--eval-target' && argv[i + 1]) args.evalTarget = Number(argv[++i]);
    else if (a === '--rest-target' && argv[i + 1]) args.restTarget = Number(argv[++i]);
    else if (a === '--non-food-target' && argv[i + 1]) args.nonFoodTarget = Number(argv[++i]);
    else if (a === '--max-mb' && argv[i + 1]) args.maxMb = Number(argv[++i]);
  }
  return args;
}

function stripHtml(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCommonsFile(title) {
  if (!title || typeof title !== 'string') return '';
  let decoded = title;
  for (let i = 0; i < 2; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded
    .replace(/^(file|tập tin|image|hình):/i, '')
    .replace(/^[^:]+:/, (m) => (/\.(jpe?g|png|webp|gif)$/i.test(decoded) && m.length <= 12 ? '' : m))
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function extractFileRefsFromUrl(rawUrl) {
  const refs = new Set();
  if (!rawUrl || typeof rawUrl !== 'string') return refs;
  const variants = [rawUrl];
  try {
    variants.push(decodeURIComponent(rawUrl));
  } catch {
    // ignore malformed encoding
  }
  for (const text of variants) {
    for (const m of text.matchAll(/File:([^#?\s|&]+)/gi)) {
      // Handle composite URLs joined by '+' (if multi-dish)
      const norm = normalizeCommonsFile(m[1]);
      if (norm) refs.add(norm);
    }
  }
  return refs;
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

export function loadEvalExclusions(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const images = Array.isArray(manifest?.images) ? manifest.images : [];
  const excludedFiles = new Set();
  const excludedSha256 = new Set();
  const evalSlugs = new Set();

  for (const img of images) {
    const f = normalizeCommonsFile(img?.commonsFile);
    if (f) excludedFiles.add(f);
    for (const ref of extractFileRefsFromUrl(img?.sourceUrl)) {
      excludedFiles.add(ref);
    }
    const sha = String(img?.sha256 || '').trim().toLowerCase();
    if (sha) excludedSha256.add(sha);
    if (img?.groundTruthSlug) evalSlugs.add(img.groundTruthSlug);
  }

  return { evalTotal: images.length, evalImages: images, excludedFiles, excludedSha256, evalSlugs };
}

let lastApiAt = 0;
async function politeFetch(url, { isApi = true, retries = 3 } = {}) {
  const minDelay = isApi ? API_DELAY_MS : DOWNLOAD_DELAY_MS;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const now = Date.now();
    const wait = Math.max(0, minDelay - (now - lastApiAt));
    if (wait > 0) await sleep(wait);
    lastApiAt = Date.now();

    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: isApi ? 'application/json' : 'image/*,*/*;q=0.8' },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const retryAfter = Number(res.headers.get('retry-after') || 0);
        const backoff = retryAfter > 0 ? Math.min(retryAfter * 1000, 20000) : 2000 * (attempt + 1);
        await sleep(backoff);
        continue;
      }
      return res;
    } catch {
      if (attempt < retries) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      return null;
    }
  }
  return null;
}

async function fetchJson(url) {
  const res = await politeFetch(url, { isApi: true });
  if (!res || !res.ok) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function isCandidateTitle(title, kind) {
  if (!title || typeof title !== 'string') return false;
  const clean = title.replace(/^(file|tập tin|image):/i, '');
  if (!/\.(jpe?g|png|webp)$/i.test(clean)) return false;
  if (kind === 'non_food') return !BLOCKED_NONFOOD_FILENAME_RE.test(clean);
  return !BLOCKED_FOOD_FILENAME_RE.test(clean);
}

async function getCategoryFiles(categoryName, kind, limit = 50) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query` +
    `&list=categorymembers&cmtype=file&cmlimit=${limit}` +
    `&cmtitle=${encodeURIComponent('Category:' + categoryName)}&format=json`;
  const data = await fetchJson(url);
  return (data?.query?.categorymembers || [])
    .map((m) => m?.title)
    .filter((t) => isCandidateTitle(t, kind));
}

async function getWikiImages(lang, pageTitle, kind) {
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query` +
    `&titles=${encodeURIComponent(pageTitle)}&prop=images&imlimit=30&redirects=1&format=json`;
  const data = await fetchJson(url);
  const files = [];
  for (const page of Object.values(data?.query?.pages || {})) {
    for (const img of page?.images || []) {
      if (img?.title && isCandidateTitle(img.title, kind)) {
        files.push('File:' + img.title.replace(/^(file|tập tin|image):/i, ''));
      }
    }
  }
  return files;
}

async function searchCommonsFiles(query, kind, limit = 25) {
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query` +
    `&list=search&srnamespace=6&srlimit=${limit}` +
    `&srsearch=${encodeURIComponent(`${query} filetype:bitmap`)}&format=json`;
  const data = await fetchJson(url);
  if (!data || data.error) return [];
  return (data?.query?.search || [])
    .map((m) => m?.title)
    .filter((t) => isCandidateTitle(t, kind));
}

async function getAllImagesByPrefix(prefix, kind, limit = 30) {
  if (!prefix || prefix.length < 3) return [];
  const normPrefix = prefix.trim().replace(/\s+/g, '_');
  const url =
    `https://commons.wikimedia.org/w/api.php?action=query` +
    `&list=allimages&ailimit=${limit}` +
    `&aiprefix=${encodeURIComponent(normPrefix)}&format=json`;
  const data = await fetchJson(url);
  return (data?.query?.allimages || [])
    .map((m) => (m?.name ? `File:${m.name}` : null))
    .filter((t) => t && isCandidateTitle(t, kind));
}

function capitalizeFirst(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

async function batchQueryImageInfo(fileTitles, excludedFiles) {
  const unique = [];
  const seen = new Set();
  for (const raw of fileTitles) {
    if (!raw) continue;
    const norm = normalizeCommonsFile(raw);
    if (!norm || seen.has(norm) || excludedFiles.has(norm)) continue;
    seen.add(norm);
    unique.push(raw.startsWith('File:') ? raw : `File:${raw.replace(/^[^:]+:/, '')}`);
    if (unique.length >= 75) break;
  }

  const results = [];
  const BATCH_SIZE = 25;
  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    const url =
      `https://commons.wikimedia.org/w/api.php?action=query` +
      `&titles=${encodeURIComponent(batch.join('|'))}` +
      `&prop=imageinfo&iiprop=url|extmetadata|mime|size&iiurlwidth=${THUMB_WIDTH}&format=json`;
    const data = await fetchJson(url);
    for (const page of Object.values(data?.query?.pages || {})) {
      const info = page?.imageinfo?.[0];
      if (!info || !ACCEPTED_MIMES.has(info.mime)) continue;

      const meta = info.extmetadata || {};
      const license = normalizeAllowedLicense(
        meta.LicenseShortName?.value,
        meta.UsageTerms?.value
      );
      if (!license) continue;

      const commonsFile = page.title || '';
      const normFile = normalizeCommonsFile(commonsFile);
      const sourceUrl = info.descriptionurl || info.url || '';
      if (!normFile || excludedFiles.has(normFile)) continue;

      let urlLeaked = false;
      for (const ref of extractFileRefsFromUrl(sourceUrl)) {
        if (excludedFiles.has(ref)) {
          urlLeaked = true;
          break;
        }
      }
      if (urlLeaked) continue;

      const downloadUrl = info.thumburl || info.url;
      if (!downloadUrl) continue;

      const w = info.thumbwidth || info.width || 0;
      const h = info.thumbheight || info.height || 0;
      if (w < 200 || h < 160) continue;

      // Avoid extreme banners / tiny strips
      const ratio = w / h;
      if (ratio > 2.6 || ratio < 0.38) continue;

      const author = stripHtml(meta.Artist?.value || '') || 'Unknown (Wikimedia Commons)';
      results.push({
        commonsFile,
        normFile,
        downloadUrl,
        sourceUrl,
        author: author.slice(0, 180),
        license,
        mime: info.mime,
        width: w,
        height: h,
      });
    }
  }

  // Prefer clear 4:3 / 1:1 / 3:2 food photography, larger thumbnails first
  results.sort((a, b) => {
    const goodA = a.width >= 400 && a.height >= 280 ? 1 : 0;
    const goodB = b.width >= 400 && b.height >= 280 ? 1 : 0;
    if (goodB !== goodA) return goodB - goodA;
    return b.width * b.height - a.width * a.height;
  });
  return results;
}

async function downloadAndValidate(candidate) {
  const res = await politeFetch(candidate.downloadUrl, { isApi: false, retries: 2 });
  if (!res || !res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < MIN_IMAGE_BYTES || buf.length > MAX_SINGLE_BYTES) return null;
  const detectedMime = detectImageMagicBytes(buf);
  if (!detectedMime || !ACCEPTED_MIMES.has(detectedMime)) return null;
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return { buf, detectedMime, sha256, bytes: buf.length };
}

function saveManifest(outDir, items, meta) {
  const byLicense = {};
  let totalBytes = 0;
  const foodSlugs = new Set();
  let nonFoodCount = 0;

  for (const it of items) {
    byLicense[it.license] = (byLicense[it.license] || 0) + 1;
    totalBytes += it.bytes || 0;
    if (it.kind === 'non_food') nonFoodCount += 1;
    else foodSlugs.add(it.slug);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    evalManifestPath: meta.evalManifestPath,
    evalTotalImages: meta.evalTotalImages,
    overlapCount: meta.overlapCount ?? null,
    allowedLicenses: ['CC0', 'Public domain', 'CC BY 4.0', 'CC BY-SA 4.0'],
    thumbWidth: THUMB_WIDTH,
    summary: {
      totalImages: items.length,
      foodImages: items.length - nonFoodCount,
      nonFoodRefs: nonFoodCount,
      uniqueDishes: foodSlugs.size,
      evalCoveredDishes: [...foodSlugs].filter((s) => meta.evalSlugs.has(s)).length,
      totalBytes,
      totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
      byLicense,
    },
    items,
  };

  fs.mkdirSync(outDir, { recursive: true });
  const tmpPath = path.join(outDir, 'MANIFEST.json.tmp');
  const finalPath = path.join(outDir, 'MANIFEST.json');
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2));
  fs.renameSync(tmpPath, finalPath);
  return payload;
}

function verifyZeroLeakage(items, evalImages) {
  const evalSha = new Set();
  const evalFiles = new Set();
  for (const img of evalImages) {
    if (img?.sha256) evalSha.add(String(img.sha256).trim().toLowerCase());
    const f = normalizeCommonsFile(img?.commonsFile);
    if (f) evalFiles.add(f);
    for (const ref of extractFileRefsFromUrl(img?.sourceUrl)) {
      evalFiles.add(ref);
    }
  }

  const overlaps = [];
  for (const it of items) {
    const sha = String(it?.sha256 || '').trim().toLowerCase();
    const norm = normalizeCommonsFile(it?.commonsFile);
    const urlRefs = extractFileRefsFromUrl(it?.sourceUrl);
    if (sha && evalSha.has(sha)) {
      overlaps.push({ localPath: it.localPath, reason: 'sha256', value: sha });
      continue;
    }
    if (norm && evalFiles.has(norm)) {
      overlaps.push({ localPath: it.localPath, reason: 'commonsFile', value: norm });
      continue;
    }
    for (const ref of urlRefs) {
      if (evalFiles.has(ref)) {
        overlaps.push({ localPath: it.localPath, reason: 'sourceUrl', value: ref });
        break;
      }
    }
  }
  return overlaps;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const maxTotalBytes = args.maxMb * 1024 * 1024;
  fs.mkdirSync(args.outDir, { recursive: true });

  const { evalTotal, evalImages, excludedFiles, excludedSha256, evalSlugs } = loadEvalExclusions(args.evalManifest);
  console.log(
    `[Zero-Leakage] Loaded ${evalTotal} eval entries (${evalSlugs.size} dishes, ${excludedFiles.size} File refs, ${excludedSha256.size} sha256) from ${args.evalManifest}`
  );

  // Load catalog dishes
  const dishes = JSON.parse(fs.readFileSync(DISHES_PATH, 'utf8'));
  const dishMap = new Map(dishes.map((d) => [d.slug, d]));

  // Preload clean Commons titles from data/visual-rag-index.json (metadata only; still re-queried & checked)
  const vragTitlesBySlug = new Map();
  if (fs.existsSync(VISUAL_RAG_PATH)) {
    const vrag = JSON.parse(fs.readFileSync(VISUAL_RAG_PATH, 'utf8'));
    for (const it of vrag?.items || []) {
      const f = it?.commonsFile;
      const norm = normalizeCommonsFile(f);
      if (!f || !norm || excludedFiles.has(norm) || BLOCKED_FOOD_FILENAME_RE.test(norm)) continue;
      if (it.sha256 && excludedSha256.has(String(it.sha256).toLowerCase())) continue;
      const list = vragTitlesBySlug.get(it.slug) || [];
      list.push(f);
      vragTitlesBySlug.set(it.slug, list);
    }
  }

  // Resume existing valid local-refs MANIFEST.json if present
  const items = [];
  const usedFiles = new Set(excludedFiles);
  const usedSha256 = new Set(excludedSha256);
  const itemsBySlug = new Map();
  let totalBytes = 0;

  const manifestFile = path.join(args.outDir, 'MANIFEST.json');
  if (fs.existsSync(manifestFile)) {
    try {
      const existing = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
      let dropped = 0;
      for (const it of existing?.items || []) {
        const norm = normalizeCommonsFile(it?.commonsFile);
        const sha = String(it?.sha256 || '').trim().toLowerCase();
        const absPath = path.join(args.outDir, it?.localPath || '');
        if (!norm || !sha || !it?.localPath || !fs.existsSync(absPath)) {
          dropped += 1;
          continue;
        }
        if (usedFiles.has(norm) || usedSha256.has(sha)) {
          dropped += 1;
          continue;
        }
        let urlLeaked = false;
        for (const ref of extractFileRefsFromUrl(it?.sourceUrl)) {
          if (excludedFiles.has(ref)) {
            urlLeaked = true;
            break;
          }
        }
        if (urlLeaked) {
          dropped += 1;
          continue;
        }
        usedFiles.add(norm);
        usedSha256.add(sha);
        totalBytes += it.bytes || 0;
        items.push(it);
        const bucket = itemsBySlug.get(it.slug) || [];
        bucket.push(it);
        itemsBySlug.set(it.slug, bucket);
      }
      console.log(`[Resume] Kept ${items.length} verified existing refs (dropped ${dropped}).`);
    } catch {
      console.log('[Resume] Existing MANIFEST.json unreadable; starting fresh.');
    }
  }

  const meta = {
    evalManifestPath: args.evalManifest,
    evalTotalImages: evalTotal,
    evalSlugs,
    overlapCount: null,
  };

  async function fillBucket(slug, kind, targetCount, candidateTitles, relFolder, sourceTag) {
    const existing = itemsBySlug.get(slug) || [];
    if (existing.length >= targetCount) return existing.length;
    if (totalBytes >= maxTotalBytes) return existing.length;

    const infoList = await batchQueryImageInfo(candidateTitles, usedFiles);
    const dir = path.join(args.outDir, relFolder);
    fs.mkdirSync(dir, { recursive: true });

    let nextIdx = existing.length + 1;
    let cursor = 0;

    async function worker() {
      while (cursor < infoList.length && existing.length < targetCount && totalBytes < maxTotalBytes) {
        const cand = infoList[cursor++];
        if (usedFiles.has(cand.normFile)) continue;

        const dl = await downloadAndValidate(cand);
        if (!dl) continue;
        if (existing.length >= targetCount || usedSha256.has(dl.sha256) || usedFiles.has(cand.normFile)) continue;
        if (totalBytes + dl.bytes > maxTotalBytes) continue;

        // Reserve immediately before writing
        usedFiles.add(cand.normFile);
        usedSha256.add(dl.sha256);

        const ext = MIME_TO_EXT[dl.detectedMime] || '.jpg';
        const fileName = `${String(nextIdx++).padStart(2, '0')}${ext}`;
        const relPath = path.posix.join(relFolder, fileName);
        fs.writeFileSync(path.join(args.outDir, relPath), dl.buf);

        const entry = {
          slug,
          kind,
          localPath: relPath,
          commonsFile: cand.commonsFile,
          sourceUrl: cand.sourceUrl,
          author: cand.author,
          license: cand.license,
          sha256: dl.sha256,
          bytes: dl.bytes,
          width: cand.width,
          height: cand.height,
          mime: dl.detectedMime,
          source: sourceTag,
        };
        items.push(entry);
        existing.push(entry);
        totalBytes += dl.bytes;
      }
    }

    const workers = Array.from({ length: DOWNLOAD_CONCURRENCY }, () => worker());
    await Promise.all(workers);
    itemsBySlug.set(slug, existing);
    return existing.length;
  }

  async function collectDishCandidates(slug, targetCount) {
    const dish = dishMap.get(slug);
    const curated = CURATED_DISH_SOURCES[slug] || {};
    const titles = [];

    // 1. Metadata from visual-rag-index.json (if any)
    if (vragTitlesBySlug.has(slug)) {
      titles.push(...vragTitlesBySlug.get(slug));
    }
    // 2. Commons categories
    for (const cat of curated.categories || []) {
      const files = await getCategoryFiles(cat, 'food', 50);
      titles.push(...files);
      if (titles.length >= targetCount * 4) break;
    }
    // 3. Wikipedia pages (en & vi)
    if (titles.length < targetCount * 3) {
      for (const p of curated.enWiki || []) {
        titles.push(...(await getWikiImages('en', p, 'food')));
      }
      for (const p of curated.viWiki || []) {
        titles.push(...(await getWikiImages('vi', p, 'food')));
      }
    }
    // 4. Commons allimages prefix lookup (bypasses CirrusSearch too-busy errors!)
    if (titles.length < targetCount * 3) {
      const prefixes = new Set();
      if (dish?.nameVi) {
        const cleanVi = dish.nameVi.replace(/\s*\([^)]*\)\s*/g, '').trim();
        prefixes.add(capitalizeFirst(cleanVi.toLowerCase()));
        const wordsVi = cleanVi.split(/\s+/);
        if (wordsVi.length >= 2) prefixes.add(capitalizeFirst(wordsVi.slice(0, 2).join(' ').toLowerCase()));
      }
      const slugTitle = capitalizeFirst(slug.replace(/-/g, ' '));
      prefixes.add(slugTitle);
      const slugWords = slug.split('-');
      if (slugWords.length >= 3) prefixes.add(capitalizeFirst(slugWords.slice(0, 2).join(' ')));
      if (slug === 'bun-dau-mam-tom') {
        prefixes.add('Bún đậu');
        prefixes.add('Bun dau');
      }
      if (slug === 'spaghetti-bolognese') {
        prefixes.add('Spaghetti bolognese');
        prefixes.add('Spaghetti Bolognese');
        prefixes.add('Spaghetti alla bolognese');
      }
      if (slug === 'banh-da-cua') {
        prefixes.add('Bánh đa cua');
        prefixes.add('Banh da cua');
      }
      if (slug === 'banh-trang-tron') {
        prefixes.add('Bánh tráng trộn');
        prefixes.add('Banh trang tron');
      }
      if (slug === 'rau-muong-xao-toi') {
        prefixes.add('Rau muống');
        prefixes.add('Water spinach');
        prefixes.add('Morning glory');
      }
      if (slug === 'canh-kho-qua-nhoi-thit') {
        prefixes.add('Canh khổ qua');
        prefixes.add('Bitter melon soup');
      }
      if (slug === 'goi-ga-bap-cai') {
        prefixes.add('Gỏi gà');
      }
      if (slug === 'goi-ngo-sen-tom-thit') {
        prefixes.add('Gỏi ngó sen');
        prefixes.add('Lotus stem salad');
      }
      if (slug === 'com-ga-hoi-an') {
        prefixes.add('Cơm gà');
        prefixes.add('Com ga');
      }
      if (slug === 'tom-yum') {
        prefixes.add('Tom yum');
        prefixes.add('Tom yam');
      }
      if (slug === 'kimchi-jjigae') {
        prefixes.add('Kimchi jjigae');
        prefixes.add('Kimchi-jjigae');
      }
      if (slug === 'bun-sua') {
        prefixes.add('Bún sứa');
        prefixes.add('Bun sua');
      }
      if (slug === 'chao-vit') {
        prefixes.add('Cháo vịt');
        prefixes.add('Chao vit');
      }
      if (slug === 'banh-mi-chao') {
        prefixes.add('Bánh mì chảo');
      }
      if (slug === 'banh-gio') {
        prefixes.add('Bánh giò');
        prefixes.add('Banh gio');
      }
      if (slug === 'banh-duc-nong') {
        prefixes.add('Bánh đúc');
        prefixes.add('Banh duc');
      }
      if (slug === 'xoi-dau-xanh') {
        prefixes.add('Xôi đậu xanh');
        prefixes.add('Xôi đỗ xanh');
      }
      for (const p of prefixes) {
        titles.push(...(await getAllImagesByPrefix(p, 'food', 35)));
        if (titles.length >= targetCount * 4) break;
      }
    }
    // 5. Commons bitmap search fallback
    const searchQueries = curated.search?.length
      ? curated.search
      : [dish?.nameVi, dish?.nameEn].filter(Boolean);
    if (titles.length < targetCount * 3) {
      for (const q of searchQueries) {
        titles.push(...(await searchCommonsFiles(q, 'food', 25)));
        if (titles.length >= targetCount * 4) break;
      }
    }
    return titles;
  }

  // Phase 1: All 61 eval-covered dishes
  const orderedEvalSlugs = [...evalSlugs].sort();
  console.log(`\n[Phase 1] Fetching ${orderedEvalSlugs.length} eval-covered dishes (target ${args.evalTarget}/dish)...`);
  let p1Done = 0;
  for (const slug of orderedEvalSlugs) {
    if (totalBytes >= maxTotalBytes) break;
    const have = (itemsBySlug.get(slug) || []).length;
    if (have >= args.evalTarget) {
      console.log(`  = [${have}/${args.evalTarget}] ${slug} (cached)`);
      p1Done += 1;
      continue;
    }
    const candidates = await collectDishCandidates(slug, args.evalTarget);
    let got = await fillBucket(slug, 'food', args.evalTarget, candidates, `food/${slug}`, 'wikimedia-commons');
    // If still below 8, try one broader fallback search using dish nameVi/nameEn
    if (got < 8 && totalBytes < maxTotalBytes) {
      const dish = dishMap.get(slug);
      const extra = [];
      if (dish?.nameVi) extra.push(...(await searchCommonsFiles(dish.nameVi, 'food', 30)));
      if (dish?.nameEn) extra.push(...(await searchCommonsFiles(dish.nameEn, 'food', 30)));
      if (extra.length) {
        got = await fillBucket(slug, 'food', args.evalTarget, extra, `food/${slug}`, 'wikimedia-commons');
      }
    }
    p1Done += 1;
    console.log(
      `  [${p1Done}/${orderedEvalSlugs.length}] ${slug}: ${got}/${args.evalTarget} (total ${items.length} imgs, ${(totalBytes / 1048576).toFixed(1)} MB)`
    );
    if (p1Done % 5 === 0) saveManifest(args.outDir, items, meta);
  }
  saveManifest(args.outDir, items, meta);

  // Phase 2: Remaining 64 catalog dishes
  if (!args.evalOnly && totalBytes < maxTotalBytes) {
    const restSlugs = dishes.map((d) => d.slug).filter((s) => !evalSlugs.has(s));
    console.log(`\n[Phase 2] Fetching ${restSlugs.length} remaining catalog dishes (target ${args.restTarget}/dish)...`);
    let p2Done = 0;
    for (const slug of restSlugs) {
      if (totalBytes >= maxTotalBytes) break;
      const have = (itemsBySlug.get(slug) || []).length;
      if (have >= args.restTarget) {
        p2Done += 1;
        continue;
      }
      const candidates = await collectDishCandidates(slug, args.restTarget);
      const got = await fillBucket(slug, 'food', args.restTarget, candidates, `food/${slug}`, 'wikimedia-commons');
      p2Done += 1;
      console.log(
        `  [${p2Done}/${restSlugs.length}] ${slug}: ${got}/${args.restTarget} (total ${items.length} imgs, ${(totalBytes / 1048576).toFixed(1)} MB)`
      );
      if (p2Done % 8 === 0) saveManifest(args.outDir, items, meta);
    }
    saveManifest(args.outDir, items, meta);
  }

  // Phase 3: Non-food negative references
  if (totalBytes < maxTotalBytes) {
    const existingNonFood = items.filter((i) => i.kind === 'non_food').length;
    console.log(`\n[Phase 3] Fetching non-food negative refs (have ${existingNonFood}, target ${args.nonFoodTarget})...`);
    for (const bucket of NON_FOOD_BUCKETS) {
      if (totalBytes >= maxTotalBytes) break;
      const currentNonFood = items.filter((i) => i.kind === 'non_food').length;
      if (currentNonFood >= args.nonFoodTarget) break;
      const slug = `non-food-${bucket.tag}`;
      const titles = [];
      for (const cat of bucket.categories || []) {
        titles.push(...(await getCategoryFiles(cat, 'non_food', 35)));
      }
      for (const q of bucket.search || []) {
        titles.push(...(await searchCommonsFiles(q, 'non_food', 20)));
      }
      const got = await fillBucket(slug, 'non_food', bucket.target, titles, `non_food/${bucket.tag}`, 'wikimedia-commons');
      console.log(`  [non-food] ${bucket.tag}: ${got}/${bucket.target}`);
    }
  }

  // Final Zero-Leakage verification scan
  const overlaps = verifyZeroLeakage(items, evalImages);
  meta.overlapCount = overlaps.length;
  const finalManifest = saveManifest(args.outDir, items, meta);

  console.log('\n================ SUMMARY ================');
  console.log(`totalImages:       ${finalManifest.summary.totalImages}`);
  console.log(`foodImages:        ${finalManifest.summary.foodImages}`);
  console.log(`nonFoodRefs:       ${finalManifest.summary.nonFoodRefs}`);
  console.log(`uniqueDishes:      ${finalManifest.summary.uniqueDishes}`);
  console.log(`evalCoveredDishes: ${finalManifest.summary.evalCoveredDishes}/${evalSlugs.size}`);
  console.log(`totalMB:           ${finalManifest.summary.totalMB} MB (limit ${args.maxMb} MB)`);
  console.log(`byLicense:         ${JSON.stringify(finalManifest.summary.byLicense)}`);
  console.log(`OVERLAP_COUNT=${overlaps.length}/${evalTotal}`);

  if (overlaps.length > 0) {
    console.error('CRITICAL: Zero-leakage assertion FAILED!', overlaps.slice(0, 10));
    process.exit(1);
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}

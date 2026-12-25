# FoodLens AI v2 — Evaluation Report (Offline / Mock Mode)

- **Generated at**: `2026-12-25T13:16:36.207Z`
- **Mode**: `offline/mock` (`npm run eval`)
- **Configured model**: `gemini-3.5-flash-lite`
- **Dataset size**: **36** images (`vn_dish=21`, `intl_dish=8`, `non_food=4`, `blur_case=3`)
- **Licenses**: Local repo sample asset: 6, CC0: 2, CC BY-SA 4.0: 19, CC BY 4.0: 2, Public domain: 7

## 1. Offline / Mock Verification Results

| Check | Result | Target | Status |
|-------|--------|--------|--------|
| Dataset Count & Magic Bytes | 36/36 valid | >= 30 valid images | PASS |
| Legal License Compliance | 36/36 (100% allowed) | 100% (CC0 / PD / CC BY 4.0 / CC BY-SA 4.0 / Local) | PASS |
| Tier-1 Similar Dishes Recall@5 | **100%** (15/15) | >= 80% | PASS |
| Blur Pre-Check (Sharp >= 45, Blur < 45) | **6/6** | 100% (6/6) | PASS |
| Mock Pipeline JSON Schema Compliance | **100%** (29/29) | >= 99% | PASS |
| Non-Food Schema Rejection | **100%** (4/4) | >= 95% | PASS |

### Blur Pre-Check Details (`computeBlurMetricsFromRgba`)

| Image | Expected Blurry | Blur Score | Brightness | Detected Blurry | Status |
|-------|-----------------|------------|------------|-----------------|--------|
| `sample-pho-bo.jpg` | No | 1072.8 | 127.6 | No | PASS |
| `sample-banh-mi.jpg` | No | 833.9 | 133.9 | No | PASS |
| `sample-com-tam.jpg` | No | 1504.8 | 139.1 | No | PASS |
| `blur-pho-bo.jpg` | Yes | 3.1 | 127.6 | Yes | PASS |
| `blur-banh-mi.jpg` | Yes | 3.1 | 134 | Yes | PASS |
| `blur-com-tam.jpg` | Yes | 3.3 | 138.8 | Yes | PASS |

### Tier-1 Similar Dishes Recall@5 Breakdown

| Query Dish | Expected Similar | Returned Top-5 | Hit |
|------------|------------------|----------------|-----|
| `pho-bo` | `pho-ga`, `bun-bo-hue` | `pho-ga`, `hu-tieu-my-tho`, `hu-tieu-nam-vang`, `bun-bo-hue`, `banh-canh-cua` | YES |
| `bun-bo-hue` | `bun-rieu`, `bun-mam`, `pho-bo` | `bun-mam`, `bun-rieu`, `bun-oc`, `bun-ca`, `pho-bo` | YES |
| `bun-cha` | `bun-thit-nuong`, `bun-dau-mam-tom` | `bun-thit-nuong`, `bun-dau-mam-tom`, `cha-ca-la-vong`, `cao-lau`, `pad-thai` | YES |
| `hu-tieu-nam-vang` | `hu-tieu-my-tho`, `banh-canh-cua` | `hu-tieu-my-tho`, `banh-canh-cua`, `bun-mam`, `pho-ga`, `ramen` | YES |
| `mi-quang` | `banh-canh-cua`, `bun-bo-hue`, `cao-lau` | `banh-canh-cua`, `hu-tieu-nam-vang`, `bun-bo-hue`, `pho-ga`, `bun-rieu` | YES |
| `com-tam` | `com-ga-hoi-an`, `com-chien-duong-chau`, `com-nieu` | `com-chien-duong-chau`, `com-ga-hoi-an`, `bibimbap`, `com-nieu`, `bun-cha` | YES |
| `banh-xeo` | `banh-khot`, `banh-cuon` | `banh-khot`, `banh-bot-loc`, `banh-beo`, `banh-cuon`, `goi-cuon` | YES |
| `goi-cuon` | `cha-gio`, `nem-nuong-nha-trang` | `nem-nuong-nha-trang`, `cha-gio`, `banh-xeo`, `sushi`, `banh-khot` | YES |
| `canh-chua-ca` | `tom-yum`, `lau-thai-hai-san` | `kimchi-jjigae`, `tom-yum`, `lau-thai-hai-san`, `ca-kho-to`, `bo-luc-lac` | YES |
| `ca-kho-to` | `thit-kho-tau`, `bo-kho` | `thit-kho-tau`, `bo-kho`, `bo-luc-lac`, `canh-chua-ca`, `com-nieu` | YES |
| `ramen` | `pho-bo`, `hu-tieu-nam-vang`, `pho-ga` | `hu-tieu-nam-vang`, `hu-tieu-my-tho`, `banh-canh-cua`, `pho-ga`, `pho-bo` | YES |
| `pad-thai` | `bun-thit-nuong`, `cao-lau`, `bun-cha` | `bun-thit-nuong`, `cha-ca-la-vong`, `bun-dau-mam-tom`, `cao-lau`, `bun-cha` | YES |
| `pizza-margherita` | `spaghetti-bolognese`, `beef-burger` | `spaghetti-bolognese`, `beef-burger`, `bun-oc`, `bun-ca`, `bun-rieu` | YES |
| `beef-burger` | `banh-mi`, `pizza-margherita` | `spaghetti-bolognese`, `pizza-margherita`, `bo-luc-lac`, `banh-mi`, `bo-kho` | YES |
| `bibimbap` | `com-tam`, `com-chien-duong-chau`, `com-ga-hoi-an` | `com-chien-duong-chau`, `com-tam`, `com-ga-hoi-an`, `com-nieu`, `bo-luc-lac` | YES |

## 2. Live Gemini MVP Thresholds

> Chờ `GEMINI_API_KEY` để chạy `npm run eval --live`

| Metric | MVP Threshold | Live Result | Status |
|--------|---------------|-------------|--------|
| Top-1 Accuracy | >= 80% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| Top-3 Accuracy | >= 92% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| Top-5 Accuracy | >= 95% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| Non-Food Rejection | >= 95% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| Recall@5 Similar Dishes (Tier-1) | >= 80% | **100%** | PASS (Offline Catalog) |
| JSON Schema Compliance | >= 99% | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| P50 Latency | <= 3.5s | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| P95 Latency | <= 7.5s | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |
| Cost per 1,000 requests | <= $2.50 | — | Chờ GEMINI_API_KEY để chạy `npm run eval --live` |

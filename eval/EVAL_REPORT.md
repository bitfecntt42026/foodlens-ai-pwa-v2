# FoodLens AI v2 — Live Evaluation Report

- **Generated at**: `2026-12-25T14:38:03.880Z`
- **Mode**: `live` (`npm run eval --live`)
- **Model**: `gemini-3.5-flash-lite`
- **Dataset size**: **36** images (100% allowed licenses)
- **Blur Pre-Check**: 6/6 (PASS)

## MVP Threshold Summary

| Metric | Live Result | MVP Threshold | Status |
|--------|-------------|---------------|--------|
| Top-1 Accuracy | **100% (29/29)** | >= 80% | PASS |
| Top-3 Accuracy | **100% (29/29)** | >= 92% | PASS |
| Top-5 Accuracy | **100% (29/29)** | >= 95% | PASS |
| Non-Food Rejection | **100% (4/4)** | >= 95% | PASS |
| Recall@5 Similar Dishes | **100% (15/15)** | >= 80% | PASS |
| JSON Schema Compliance | **97.2% (35/36)** | >= 99% | FAIL |
| P50 Latency | **3.24s** | <= 3.5s | PASS |
| P95 Latency | **4.25s** | <= 7.5s | PASS |
| Cost per 1,000 requests | **$0.3157** | <= $2.50 | PASS |

## Per-Image Breakdown

| Image | Group | Ground Truth | Predicted | Schema | Latency (ms) | Outcome |
|-------|-------|--------------|-----------|--------|--------------|---------|
| `sample-pho-bo.jpg` | vn_dish | `pho-bo` | `pho-bo` | OK | 3238 | TOP1 |
| `sample-banh-mi.jpg` | vn_dish | `banh-mi` | `banh-mi` | OK | 3450 | TOP1 |
| `sample-com-tam.jpg` | vn_dish | `com-tam` | `com-tam` | OK | 3064 | TOP1 |
| `vn-pho-bo.jpg` | vn_dish | `pho-bo` | `pho-bo` | OK | 2868 | TOP1 |
| `vn-pho-ga.jpg` | vn_dish | `pho-ga` | `pho-ga` | OK | 2481 | TOP1 |
| `vn-bun-bo-hue.jpg` | vn_dish | `bun-bo-hue` | `bun-bo-hue` | OK | 3761 | TOP1 |
| `vn-bun-rieu.jpg` | vn_dish | `bun-rieu` | `bun-rieu` | OK | 3164 | TOP1 |
| `vn-bun-cha.jpg` | vn_dish | `bun-cha` | `bun-cha` | OK | 3437 | TOP1 |
| `vn-bun-thit-nuong.jpg` | vn_dish | `bun-thit-nuong` | `bun-thit-nuong` | OK | 3695 | TOP1 |
| `vn-bun-dau-mam-tom.jpg` | vn_dish | `bun-dau-mam-tom` | `bun-dau-mam-tom` | OK | 3604 | TOP1 |
| `vn-hu-tieu-nam-vang.jpg` | vn_dish | `hu-tieu-nam-vang` | `hu-tieu-nam-vang` | OK | 3512 | TOP1 |
| `vn-banh-canh-cua.jpg` | vn_dish | `banh-canh-cua` | `banh-canh-cua` | OK | 3678 | TOP1 |
| `vn-mi-quang.jpg` | vn_dish | `mi-quang` | `mi-quang` | OK | 2939 | TOP1 |
| `vn-cao-lau.jpg` | vn_dish | `cao-lau` | `cao-lau` | OK | 3366 | TOP1 |
| `vn-banh-xeo.jpg` | vn_dish | `banh-xeo` | `banh-xeo` | OK | 3268 | TOP1 |
| `vn-banh-cuon.jpg` | vn_dish | `banh-cuon` | `banh-cuon` | OK | 3655 | TOP1 |
| `vn-goi-cuon.jpg` | vn_dish | `goi-cuon` | `goi-cuon` | OK | 2750 | TOP1 |
| `vn-cha-gio.jpg` | vn_dish | `cha-gio` | `cha-gio` | OK | 3202 | TOP1 |
| `vn-bo-kho.jpg` | vn_dish | `bo-kho` | `bo-kho` | OK | 2484 | TOP1 |
| `vn-canh-chua-ca.jpg` | vn_dish | `canh-chua-ca` | `canh-chua-ca` | OK | 2684 | TOP1 |
| `vn-xoi-man.jpg` | vn_dish | `xoi-man` | `xoi-man` | OK | 3480 | TOP1 |
| `intl-ramen.jpg` | intl_dish | `ramen` | `ramen` | OK | 4246 | TOP1 |
| `intl-sushi.jpg` | intl_dish | `sushi` | `sushi` | OK | 3808 | TOP1 |
| `intl-pad-thai.jpg` | intl_dish | `pad-thai` | `pad-thai` | OK | 2899 | TOP1 |
| `intl-bibimbap.jpg` | intl_dish | `bibimbap` | `bibimbap` | OK | 2917 | TOP1 |
| `intl-pizza-margherita.jpg` | intl_dish | `pizza-margherita` | `pizza-margherita` | OK | 2820 | TOP1 |
| `intl-spaghetti-bolognese.jpg` | intl_dish | `spaghetti-bolognese` | `spaghetti-bolognese` | OK | 3502 | TOP1 |
| `intl-beef-burger.jpg` | intl_dish | `beef-burger` | `beef-burger` | OK | 3519 | TOP1 |
| `intl-caesar-salad.png` | intl_dish | `caesar-salad` | `caesar-salad` | OK | 2997 | TOP1 |
| `nonfood-laptop.jpg` | non_food | `non-food` | `non-food` | OK | 2145 | REJECTED |
| `nonfood-keyboard.jpg` | non_food | `non-food` | `non-food` | OK | 2358 | REJECTED |
| `nonfood-bicycle.jpg` | non_food | `non-food` | `non-food` | OK | 3783 | REJECTED |
| `nonfood-wristwatch.jpg` | non_food | `non-food` | `non-food` | OK | 2043 | REJECTED |
| `blur-pho-bo.jpg` | blur_case | `pho-bo` | `non-food` | FAIL | 0 | HTTP_429 |
| `blur-banh-mi.jpg` | blur_case | `banh-mi` | `banh-mi` | OK | 4596 | BLUR_CASE(banh-mi) |
| `blur-com-tam.jpg` | blur_case | `com-tam` | `com-tam` | OK | 4042 | BLUR_CASE(com-tam) |

# FoodLens AI v2 — Live Evaluation Report

- **Generated at**: `2026-12-25T13:35:44.026Z`
- **Mode**: `live` (`npm run eval --live`)
- **Model**: `gemini-3.5-flash-lite`
- **Dataset size**: **36** images (100% allowed licenses)
- **Blur Pre-Check**: 6/6 (PASS)

## MVP Threshold Summary

| Metric | Live Result | MVP Threshold | Status |
|--------|-------------|---------------|--------|
| Top-1 Accuracy | **96.6% (28/29)** | >= 80% | PASS |
| Top-3 Accuracy | **96.6% (28/29)** | >= 92% | PASS |
| Top-5 Accuracy | **96.6% (28/29)** | >= 95% | PASS |
| Non-Food Rejection | **100% (4/4)** | >= 95% | PASS |
| Recall@5 Similar Dishes | **100% (15/15)** | >= 80% | PASS |
| JSON Schema Compliance | **100% (36/36)** | >= 99% | PASS |
| P50 Latency | **5.67s** | <= 3.5s | FAIL |
| P95 Latency | **7.9s** | <= 7.5s | FAIL |
| Cost per 1,000 requests | **$0.2605** | <= $2.50 | PASS |

## Per-Image Breakdown

| Image | Group | Ground Truth | Predicted | Schema | Latency (ms) | Outcome |
|-------|-------|--------------|-----------|--------|--------------|---------|
| `sample-pho-bo.jpg` | vn_dish | `pho-bo` | `pho-bo` | OK | 4364 | TOP1 |
| `sample-banh-mi.jpg` | vn_dish | `banh-mi` | `banh-mi` | OK | 5639 | TOP1 |
| `sample-com-tam.jpg` | vn_dish | `com-tam` | `com-tam` | OK | 5044 | TOP1 |
| `vn-pho-bo.jpg` | vn_dish | `pho-bo` | `pho-bo` | OK | 3163 | TOP1 |
| `vn-pho-ga.jpg` | vn_dish | `pho-ga` | `pho-ga` | OK | 4415 | TOP1 |
| `vn-bun-bo-hue.jpg` | vn_dish | `bun-bo-hue` | `bun-bo-hue` | OK | 3636 | TOP1 |
| `vn-bun-rieu.jpg` | vn_dish | `bun-rieu` | `bun-rieu` | OK | 3698 | TOP1 |
| `vn-bun-cha.jpg` | vn_dish | `bun-cha` | `bun-cha` | OK | 4634 | TOP1 |
| `vn-bun-thit-nuong.jpg` | vn_dish | `bun-thit-nuong` | `bun-thit-nuong` | OK | 3630 | TOP1 |
| `vn-bun-dau-mam-tom.jpg` | vn_dish | `bun-dau-mam-tom` | `bun-dau-mam-tom` | OK | 6814 | TOP1 |
| `vn-hu-tieu-nam-vang.jpg` | vn_dish | `hu-tieu-nam-vang` | `hu-tieu-nam-vang` | OK | 6910 | TOP1 |
| `vn-banh-canh-cua.jpg` | vn_dish | `banh-canh-cua` | `banh-canh-cua` | OK | 6444 | TOP1 |
| `vn-mi-quang.jpg` | vn_dish | `mi-quang` | `mi-quang` | OK | 6693 | TOP1 |
| `vn-cao-lau.jpg` | vn_dish | `cao-lau` | `cao-lau` | OK | 10290 | TOP1 |
| `vn-banh-xeo.jpg` | vn_dish | `banh-xeo` | `banh-xeo` | OK | 3992 | TOP1 |
| `vn-banh-cuon.jpg` | vn_dish | `banh-cuon` | `banh-cuon` | OK | 7048 | TOP1 |
| `vn-goi-cuon.jpg` | vn_dish | `goi-cuon` | `goi-cuon` | OK | 3749 | TOP1 |
| `vn-cha-gio.jpg` | vn_dish | `cha-gio` | `cha-gio` | OK | 3504 | TOP1 |
| `vn-bo-kho.jpg` | vn_dish | `bo-kho` | `bo-kho` | OK | 6101 | TOP1 |
| `vn-canh-chua-ca.jpg` | vn_dish | `canh-chua-ca` | `canh-chua-ca` | OK | 5674 | TOP1 |
| `vn-xoi-man.jpg` | vn_dish | `xoi-man` | `xoi-man` | OK | 4678 | TOP1 |
| `intl-ramen.jpg` | intl_dish | `ramen` | `bibimbap` | OK | 6691 | MISS(bibimbap) |
| `intl-sushi.jpg` | intl_dish | `sushi` | `sushi` | OK | 6778 | TOP1 |
| `intl-pad-thai.jpg` | intl_dish | `pad-thai` | `pad-thai` | OK | 6505 | TOP1 |
| `intl-bibimbap.jpg` | intl_dish | `bibimbap` | `bibimbap` | OK | 6822 | TOP1 |
| `intl-pizza-margherita.jpg` | intl_dish | `pizza-margherita` | `pizza-margherita` | OK | 4147 | TOP1 |
| `intl-spaghetti-bolognese.jpg` | intl_dish | `spaghetti-bolognese` | `spaghetti-bolognese` | OK | 6261 | TOP1 |
| `intl-beef-burger.jpg` | intl_dish | `beef-burger` | `beef-burger` | OK | 6001 | TOP1 |
| `intl-caesar-salad.png` | intl_dish | `caesar-salad` | `caesar-salad` | OK | 3672 | TOP1 |
| `nonfood-laptop.jpg` | non_food | `non-food` | `non-food` | OK | 2816 | REJECTED |
| `nonfood-keyboard.jpg` | non_food | `non-food` | `non-food` | OK | 6240 | REJECTED |
| `nonfood-bicycle.jpg` | non_food | `non-food` | `non-food` | OK | 4825 | REJECTED |
| `nonfood-wristwatch.jpg` | non_food | `non-food` | `non-food` | OK | 6109 | REJECTED |
| `blur-pho-bo.jpg` | blur_case | `pho-bo` | `pho-bo` | OK | 6807 | BLUR_CASE(pho-bo) |
| `blur-banh-mi.jpg` | blur_case | `banh-mi` | `banh-mi` | OK | 6072 | BLUR_CASE(banh-mi) |
| `blur-com-tam.jpg` | blur_case | `com-tam` | `com-tam` | OK | 7896 | BLUR_CASE(com-tam) |

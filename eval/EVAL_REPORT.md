# FoodLens AI v2 — Live Evaluation Report

- **Generated at**: `2026-12-30T06:17:39.402Z`
- **Mode**: `live` (`node eval/run-eval.mjs --live --concurrency=3`)
- **Model**: `gemini-3.5-flash-lite`
- **Dataset size**: **166** images across **61** unique dishes (100% allowed licenses)
- **Total wall time**: 529.9s (26 HTTP errors)

## Summary Metrics

| Metric | Live Result | Target | Status |
|--------|-------------|--------|--------|
| Top-1 Accuracy (vn+intl) | **65.9% (87/132)** | >= 80% | FAIL |
| Top-3 Accuracy (vn+intl) | **66.7% (88/132)** | >= 92% | FAIL |
| Top-5 Accuracy (vn+intl) | **68.2% (90/132)** | >= 95% | FAIL |
| VN Dish Top-1 | **64.5% (71/110)** | info | INFO |
| Intl Dish Top-1 | **72.7% (16/22)** | info | INFO |
| Unique Dishes Correct (Top-1) | **50/61** | info | INFO |
| Non-Food Rejection | **75% (9/12)** | >= 95% | FAIL |
| Multi-Dish Detection | **66.7% (4/6; slugs 9/12)** | info | INFO |
| Blur / Dark Pre-Check | **100% (19/19)** | 100% | PASS |
| Recall@5 Similar Dishes | **100% (15/15)** | >= 80% | PASS |
| JSON Schema Compliance | **83.1% (138/166)** | >= 99% | FAIL |
| App Open Time (5-run avg) | **13.6 ms (101390 B)** | info | INFO |
| Mean / P50 / P95 Latency | **6785.7 / 6352 / 13029 ms** | P50<=3.5s, P95<=7.5s | FAIL |
| Cost per 1,000 requests | **$0.2754** | <= $2.50 | PASS |

## Per-Image Breakdown

| Image | Group | Ground Truth | Predicted | Schema | Latency (ms) | Outcome |
|-------|-------|--------------|-----------|--------|--------------|---------|
| `sample-pho-bo.jpg` | vn_dish | `pho-bo` | `pho-bo` | OK | 4152 | TOP1 |
| `sample-banh-mi.jpg` | vn_dish | `banh-mi` | `banh-mi` | OK | 5768 | TOP1 |
| `sample-com-tam.jpg` | vn_dish | `com-tam` | `com-tam` | OK | 4486 | TOP1 |
| `vn-pho-ga-1.jpg` | vn_dish | `pho-ga` | `pho-ga` | OK | 3145 | TOP1 |
| `vn-bun-bo-hue-1.jpg` | vn_dish | `bun-bo-hue` | `bun-bo-hue` | OK | 13029 | TOP1 |
| `vn-bun-rieu-1.jpg` | vn_dish | `bun-rieu` | `bun-rieu` | OK | 8320 | TOP1 |
| `vn-bun-cha-1.jpg` | vn_dish | `bun-cha` | `bun-cha` | OK | 4013 | TOP1 |
| `vn-bun-thit-nuong-1.jpg` | vn_dish | `bun-thit-nuong` | `bun-thit-nuong` | OK | 10727 | TOP1 |
| `vn-bun-dau-mam-tom-1.jpg` | vn_dish | `bun-dau-mam-tom` | `bun-dau-mam-tom` | OK | 3268 | TOP1 |
| `vn-bun-mam-1.jpg` | vn_dish | `bun-mam` | `banh-canh-cua` | OK | 6770 | MISS(banh-canh-cua) |
| `vn-bun-ca-1.jpg` | vn_dish | `bun-ca` | `bun-ca` | OK | 7366 | TOP1 |
| `vn-bun-oc-1.jpg` | vn_dish | `bun-oc` | `banh-da-cua` | OK | 8256 | MISS(banh-da-cua) |
| `vn-bun-moc-1.jpg` | vn_dish | `bun-moc` | `bun-moc` | OK | 10189 | TOP1 |
| `vn-bun-thang-1.jpg` | vn_dish | `bun-thang` | `bun-thang` | OK | 3218 | TOP1 |
| `vn-hu-tieu-nam-vang-1.jpg` | vn_dish | `hu-tieu-nam-vang` | `hu-tieu-nam-vang` | OK | 13736 | TOP1 |
| `vn-mi-quang-1.jpg` | vn_dish | `mi-quang` | `mi-quang` | OK | 3299 | TOP1 |
| `vn-cao-lau-1.jpg` | vn_dish | `cao-lau` | `cao-lau` | OK | 3345 | TOP1 |
| `vn-mi-hoanh-thanh-1.jpg` | vn_dish | `mi-hoanh-thanh` | `mi-hoanh-thanh` | OK | 3503 | TOP1 |
| `vn-banh-da-cua-1.jpg` | vn_dish | `banh-da-cua` | `cha-gio` | OK | 10417 | MISS(cha-gio) |
| `vn-com-hen-1.jpg` | vn_dish | `com-hen` | `com-hen` | OK | 9406 | TOP1 |
| `vn-com-nieu-1.jpg` | vn_dish | `com-nieu` | `com-nieu` | OK | 3222 | TOP1 |
| `vn-banh-xeo-1.jpg` | vn_dish | `banh-xeo` | `banh-xeo` | OK | 4071 | TOP1 |
| `vn-banh-cuon-1.jpg` | vn_dish | `banh-cuon` | `banh-cuon` | OK | 3829 | TOP1 |
| `vn-banh-khot-1.jpg` | vn_dish | `banh-khot` | `banh-khot` | OK | 4003 | TOP1 |
| `vn-goi-cuon-1.jpg` | vn_dish | `goi-cuon` | `goi-cuon` | OK | 15944 | TOP1 |
| `vn-cha-gio-1.jpg` | vn_dish | `cha-gio` | `cha-gio` | OK | 3504 | TOP1 |
| `vn-bo-kho-1.jpg` | vn_dish | `bo-kho` | `bo-kho` | OK | 3252 | TOP1 |
| `vn-xoi-man-1.jpg` | vn_dish | `xoi-man` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-xoi-xeo-1.jpg` | vn_dish | `xoi-xeo` | `xoi-man` | OK | 3735 | MISS(xoi-man) |
| `vn-cha-ca-la-vong-1.jpg` | vn_dish | `cha-ca-la-vong` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-banh-beo-1.jpg` | vn_dish | `banh-beo` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-banh-bot-loc-1.jpg` | vn_dish | `banh-bot-loc` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-banh-chung-1.jpg` | vn_dish | `banh-chung` | `non-food` | OK | 4376 | MISS(non-food) |
| `vn-banh-tet-1.jpg` | vn_dish | `banh-tet` | `banh-tet` | OK | 4655 | TOP1 |
| `vn-nem-nuong-nha-trang-1.jpg` | vn_dish | `nem-nuong-nha-trang` | `nem-nuong-nha-trang` | OK | 4499 | TOP1 |
| `vn-nem-chua-1.jpg` | vn_dish | `nem-chua` | `banh-chung` | OK | 5367 | MISS(banh-chung) |
| `vn-bo-luc-lac-1.jpg` | vn_dish | `bo-luc-lac` | `bo-luc-lac` | OK | 9408 | TOP1 |
| `vn-che-ba-mau-1.jpg` | vn_dish | `che-ba-mau` | `banh-da-cua` | OK | 6244 | MISS(banh-da-cua) |
| `vn-banh-bao-1.jpg` | vn_dish | `banh-bao` | `banh-bao` | OK | 2891 | TOP1 |
| `vn-banh-trang-tron-1.jpg` | vn_dish | `banh-trang-tron` | `banh-da-cua` | OK | 4349 | MISS(banh-da-cua) |
| `vn-banh-flan-1.jpg` | vn_dish | `banh-flan` | `banh-flan` | OK | 3349 | TOP1 |
| `vn-ca-phe-sua-da-1.jpg` | vn_dish | `ca-phe-sua-da` | `ca-phe-sua-da` | OK | 2801 | TOP1 |
| `vn-ca-phe-trung-1.jpg` | vn_dish | `ca-phe-trung` | `ca-phe-trung` | OK | 2657 | TOP1 |
| `vn-bot-chien-1.jpg` | vn_dish | `bot-chien` | `bot-chien` | OK | 7502 | TOP1 |
| `vn-ha-cao-1.jpg` | vn_dish | `ha-cao` | `ha-cao` | OK | 8175 | TOP1 |
| `vn-banh-trang-nuong-1.jpg` | vn_dish | `banh-trang-nuong` | `banh-trang-nuong` | OK | 3134 | TOP1 |
| `vn-pho-bo-2.jpg` | vn_dish | `pho-bo` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-pho-ga-2.jpg` | vn_dish | `pho-ga` | `bun-rieu` | OK | 3395 | MISS(bun-rieu) |
| `vn-bun-bo-hue-2.jpg` | vn_dish | `bun-bo-hue` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-bun-rieu-2.jpg` | vn_dish | `bun-rieu` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-bun-cha-2.jpg` | vn_dish | `bun-cha` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-bun-thit-nuong-2.jpg` | vn_dish | `bun-thit-nuong` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-bun-mam-2.jpg` | vn_dish | `bun-mam` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-bun-ca-2.jpg` | vn_dish | `bun-ca` | `bun-ca` | OK | 5913 | TOP1 |
| `vn-bun-moc-2.jpg` | vn_dish | `bun-moc` | `bun-moc` | OK | 2987 | TOP1 |
| `vn-hu-tieu-nam-vang-2.jpg` | vn_dish | `hu-tieu-nam-vang` | `bun-moc` | OK | 4967 | MISS(bun-moc) |
| `vn-mi-quang-2.jpg` | vn_dish | `mi-quang` | `banh-da-cua` | OK | 6352 | TOP5 |
| `vn-cao-lau-2.jpg` | vn_dish | `cao-lau` | `cao-lau` | OK | 11989 | TOP1 |
| `vn-mi-hoanh-thanh-2.jpg` | vn_dish | `mi-hoanh-thanh` | `mi-hoanh-thanh` | OK | 13391 | TOP1 |
| `vn-banh-da-cua-2.jpg` | vn_dish | `banh-da-cua` | `banh-da-cua` | OK | 10184 | TOP1 |
| `vn-com-tam-2.jpg` | vn_dish | `com-tam` | `com-tam` | OK | 3354 | TOP1 |
| `vn-com-hen-2.jpg` | vn_dish | `com-hen` | `bun-bo-hue` | OK | 11943 | MISS(bun-bo-hue) |
| `vn-com-nieu-2.jpg` | vn_dish | `com-nieu` | `com-chay-ninh-binh` | OK | 3285 | MISS(com-chay-ninh-binh) |
| `vn-banh-mi-2.jpg` | vn_dish | `banh-mi` | `banh-mi` | OK | 3655 | TOP1 |
| `vn-banh-xeo-2.jpg` | vn_dish | `banh-xeo` | `banh-xeo` | OK | 9284 | TOP1 |
| `vn-banh-cuon-2.jpg` | vn_dish | `banh-cuon` | `cha-gio` | OK | 3328 | MISS(cha-gio) |
| `vn-banh-khot-2.jpg` | vn_dish | `banh-khot` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-goi-cuon-2.jpg` | vn_dish | `goi-cuon` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-cha-gio-2.jpg` | vn_dish | `cha-gio` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-bo-kho-2.jpg` | vn_dish | `bo-kho` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-xoi-man-2.jpg` | vn_dish | `xoi-man` | `com-nieu` | OK | 10090 | MISS(com-nieu) |
| `vn-xoi-xeo-2.jpg` | vn_dish | `xoi-xeo` | `com-chay-ninh-binh` | OK | 3464 | MISS(com-chay-ninh-binh) |
| `vn-cha-ca-la-vong-2.jpg` | vn_dish | `cha-ca-la-vong` | `cha-ca-la-vong` | OK | 6182 | TOP1 |
| `vn-banh-beo-2.jpg` | vn_dish | `banh-beo` | `banh-bot-loc` | OK | 9580 | MISS(banh-bot-loc) |
| `vn-banh-bot-loc-2.jpg` | vn_dish | `banh-bot-loc` | `banh-bot-loc` | OK | 4241 | TOP1 |
| `vn-banh-chung-2.jpg` | vn_dish | `banh-chung` | `banh-chung` | OK | 10442 | TOP1 |
| `vn-banh-tet-2.jpg` | vn_dish | `banh-tet` | `banh-chung` | OK | 8688 | MISS(banh-chung) |
| `vn-nem-nuong-nha-trang-2.jpg` | vn_dish | `nem-nuong-nha-trang` | `nem-nuong-nha-trang` | OK | 3558 | TOP1 |
| `vn-nem-chua-2.jpg` | vn_dish | `nem-chua` | `nem-chua` | OK | 11443 | TOP1 |
| `vn-bo-luc-lac-2.jpg` | vn_dish | `bo-luc-lac` | `bo-luc-lac` | OK | 5130 | TOP1 |
| `vn-che-ba-mau-2.jpg` | vn_dish | `che-ba-mau` | `che-ba-mau` | OK | 8522 | TOP1 |
| `vn-banh-bao-2.jpg` | vn_dish | `banh-bao` | `banh-bao` | FAIL | 919 | TOP1 |
| `vn-banh-flan-2.jpg` | vn_dish | `banh-flan` | `banh-flan` | OK | 9402 | TOP1 |
| `vn-ca-phe-sua-da-2.jpg` | vn_dish | `ca-phe-sua-da` | `ca-phe-sua-da` | OK | 11615 | TOP1 |
| `vn-ca-phe-trung-2.jpg` | vn_dish | `ca-phe-trung` | `ca-phe-trung` | OK | 3242 | TOP1 |
| `vn-bot-chien-2.jpg` | vn_dish | `bot-chien` | `bot-chien` | OK | 14601 | TOP1 |
| `vn-ha-cao-2.jpg` | vn_dish | `ha-cao` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-banh-trang-nuong-2.jpg` | vn_dish | `banh-trang-nuong` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-pho-bo-3.jpg` | vn_dish | `pho-bo` | `pho-bo` | OK | 7835 | TOP1 |
| `vn-pho-ga-3.jpg` | vn_dish | `pho-ga` | `pho-bo` | OK | 2829 | MISS(pho-bo) |
| `vn-bun-bo-hue-3.jpg` | vn_dish | `bun-bo-hue` | `bun-bo-hue` | OK | 13535 | TOP1 |
| `vn-bun-rieu-3.jpg` | vn_dish | `bun-rieu` | `bun-rieu` | OK | 11093 | TOP1 |
| `vn-bun-cha-3.jpg` | vn_dish | `bun-cha` | `bun-cha` | OK | 7237 | TOP1 |
| `vn-bun-thit-nuong-3.jpg` | vn_dish | `bun-thit-nuong` | `bun-thit-nuong` | OK | 3559 | TOP1 |
| `vn-bun-mam-3.jpg` | vn_dish | `bun-mam` | `banh-canh-cua` | OK | 8721 | MISS(banh-canh-cua) |
| `vn-bun-ca-3.jpg` | vn_dish | `bun-ca` | `bun-rieu` | OK | 10584 | MISS(bun-rieu) |
| `vn-bun-moc-3.jpg` | vn_dish | `bun-moc` | `bun-moc` | OK | 3112 | TOP1 |
| `vn-hu-tieu-nam-vang-3.jpg` | vn_dish | `hu-tieu-nam-vang` | `bun-moc` | OK | 4639 | TOP5 |
| `vn-mi-quang-3.jpg` | vn_dish | `mi-quang` | `mi-quang` | OK | 9399 | TOP1 |
| `vn-cao-lau-3.jpg` | vn_dish | `cao-lau` | `cao-lau` | OK | 10538 | TOP1 |
| `vn-mi-hoanh-thanh-3.jpg` | vn_dish | `mi-hoanh-thanh` | `mi-hoanh-thanh` | OK | 9438 | TOP1 |
| `vn-com-tam-3.jpg` | vn_dish | `com-tam` | `com-tam` | OK | 9876 | TOP1 |
| `vn-com-nieu-3.jpg` | vn_dish | `com-nieu` | `com-nieu` | OK | 4355 | TOP1 |
| `vn-banh-mi-3.jpg` | vn_dish | `banh-mi` | `non-food` | FAIL | 0 | HTTP_429 |
| `vn-banh-xeo-3.jpg` | vn_dish | `banh-xeo` | `banh-xeo` | FAIL | 979 | TOP1 |
| `vn-banh-cuon-3.jpg` | vn_dish | `banh-cuon` | `banh-cuon` | OK | 4034 | TOP1 |
| `vn-banh-khot-3.jpg` | vn_dish | `banh-khot` | `banh-khot` | OK | 8276 | TOP1 |
| `vn-goi-cuon-3.jpg` | vn_dish | `goi-cuon` | `goi-cuon` | OK | 5209 | TOP1 |
| `vn-cha-gio-3.jpg` | vn_dish | `cha-gio` | `cha-gio` | OK | 3147 | TOP1 |
| `vn-bo-kho-3.jpg` | vn_dish | `bo-kho` | `bo-kho` | OK | 8257 | TOP1 |
| `intl-ramen-1.jpg` | intl_dish | `ramen` | `ramen` | OK | 9180 | TOP1 |
| `intl-sushi-1.jpg` | intl_dish | `sushi` | `sushi` | OK | 3058 | TOP1 |
| `intl-pad-thai-1.jpg` | intl_dish | `pad-thai` | `pad-thai` | OK | 7782 | TOP1 |
| `intl-bibimbap-1.jpg` | intl_dish | `bibimbap` | `bibimbap` | OK | 8785 | TOP1 |
| `intl-pizza-margherita-1.jpg` | intl_dish | `pizza-margherita` | `pizza-margherita` | OK | 7918 | TOP1 |
| `intl-spaghetti-bolognese-1.jpg` | intl_dish | `spaghetti-bolognese` | `spaghetti-bolognese` | OK | 3165 | TOP1 |
| `intl-beef-burger-1.jpg` | intl_dish | `beef-burger` | `beef-burger` | OK | 8078 | TOP1 |
| `intl-caesar-salad-1.jpg` | intl_dish | `caesar-salad` | `spaghetti-bolognese` | OK | 7011 | TOP3 |
| `intl-udon-1.jpg` | intl_dish | `udon` | `udon` | OK | 8534 | TOP1 |
| `intl-takoyaki-1.jpg` | intl_dish | `takoyaki` | `fried-chicken` | OK | 10236 | MISS(fried-chicken) |
| `intl-tonkatsu-1.jpg` | intl_dish | `tonkatsu` | `tonkatsu` | OK | 3301 | TOP1 |
| `intl-tteokbokki-1.jpg` | intl_dish | `tteokbokki` | `tteokbokki` | OK | 10228 | TOP1 |
| `intl-green-curry-1.jpg` | intl_dish | `green-curry` | `non-food` | FAIL | 0 | HTTP_429 |
| `intl-tacos-1.jpg` | intl_dish | `tacos` | `non-food` | FAIL | 0 | HTTP_429 |
| `intl-croissant-1.jpg` | intl_dish | `croissant` | `non-food` | FAIL | 0 | HTTP_429 |
| `intl-ramen-2.jpg` | intl_dish | `ramen` | `non-food` | OK | 10155 | MISS(non-food) |
| `intl-sushi-2.jpg` | intl_dish | `sushi` | `sushi` | OK | 10265 | TOP1 |
| `intl-pad-thai-2.jpg` | intl_dish | `pad-thai` | `pad-thai` | OK | 11081 | TOP1 |
| `intl-bibimbap-2.jpg` | intl_dish | `bibimbap` | `bibimbap` | OK | 7331 | TOP1 |
| `intl-pizza-margherita-2.jpg` | intl_dish | `pizza-margherita` | `pizza-margherita` | OK | 3903 | TOP1 |
| `intl-spaghetti-bolognese-2.jpg` | intl_dish | `spaghetti-bolognese` | `spaghetti-bolognese` | OK | 2919 | TOP1 |
| `intl-beef-burger-2.jpg` | intl_dish | `beef-burger` | `beef-burger` | OK | 7967 | TOP1 |
| `nonfood-laptop-1.jpg` | non_food | `non-food` | `non-food` | OK | 6842 | REJECTED |
| `nonfood-keyboard-1.jpg` | non_food | `non-food` | `non-food` | OK | 3056 | REJECTED |
| `nonfood-bicycle-1.jpg` | non_food | `non-food` | `non-food` | OK | 3467 | REJECTED |
| `nonfood-wristwatch-1.jpg` | non_food | `non-food` | `non-food` | OK | 9964 | REJECTED |
| `nonfood-chair-1.jpg` | non_food | `non-food` | `non-food` | OK | 3059 | REJECTED |
| `nonfood-car-1.jpg` | non_food | `non-food` | `non-food` | OK | 3067 | REJECTED |
| `nonfood-cat-1.jpg` | non_food | `non-food` | `non-food` | OK | 7355 | REJECTED |
| `nonfood-dog-1.jpg` | non_food | `non-food` | `non-food` | OK | 10038 | REJECTED |
| `nonfood-tree-1.jpg` | non_food | `non-food` | `non-food` | OK | 4640 | REJECTED |
| `nonfood-book-1.jpg` | non_food | `non-food` | `non-food` | FAIL | 0 | HTTP_429 |
| `nonfood-guitar-1.jpg` | non_food | `non-food` | `non-food` | FAIL | 0 | HTTP_429 |
| `nonfood-backpack-1.jpg` | non_food | `non-food` | `non-food` | FAIL | 0 | HTTP_429 |
| `blur-pho-bo.jpg` | blur_case | `pho-bo` | `pho-bo` | OK | 10424 | BLUR_TOP1 |
| `blur-banh-mi.jpg` | blur_case | `banh-mi` | `banh-mi` | OK | 7019 | BLUR_TOP1 |
| `blur-com-tam.jpg` | blur_case | `com-tam` | `com-tam` | OK | 16020 | BLUR_TOP1 |
| `blur-pho-ga.jpg` | blur_case | `pho-ga` | `pho-ga` | OK | 4909 | BLUR_TOP1 |
| `blur-bun-bo-hue.jpg` | blur_case | `bun-bo-hue` | `bun-rieu` | OK | 9883 | BLUR(bun-rieu) |
| `blur-bun-rieu.jpg` | blur_case | `bun-rieu` | `bun-rieu` | OK | 8143 | BLUR_TOP1 |
| `blur-bun-cha.jpg` | blur_case | `bun-cha` | `bun-cha` | OK | 3075 | BLUR_TOP1 |
| `blur-bun-thit-nuong.jpg` | blur_case | `bun-thit-nuong` | `bun-thit-nuong` | OK | 7340 | BLUR_TOP1 |
| `dark-beef-burger.jpg` | dark_case | `beef-burger` | `bun-thit-nuong` | OK | 9157 | DARK(bun-thit-nuong) |
| `dark-spaghetti-bolognese.jpg` | dark_case | `spaghetti-bolognese` | `spaghetti-bolognese` | OK | 13811 | DARK_TOP1 |
| `dark-pizza-margherita.jpg` | dark_case | `pizza-margherita` | `pizza-margherita` | OK | 3138 | DARK_TOP1 |
| `dark-bibimbap.jpg` | dark_case | `bibimbap` | `non-food` | FAIL | 0 | HTTP_429 |
| `dark-pad-thai.jpg` | dark_case | `pad-thai` | `pad-thai` | OK | 5451 | DARK_TOP1 |
| `dark-sushi.jpg` | dark_case | `sushi` | `non-food` | FAIL | 0 | HTTP_429 |
| `dark-ramen.jpg` | dark_case | `ramen` | `non-food` | OK | 2795 | DARK(non-food) |
| `dark-croissant.jpg` | dark_case | `croissant` | `non-food` | FAIL | 0 | HTTP_429 |
| `multi-pho-bo__banh-mi.jpg` | multi_dish | `pho-bo` | `pho-bo` | OK | 7035 | MULTI(Y, 2/2) |
| `multi-com-tam__pho-ga.jpg` | multi_dish | `com-tam` | `com-tam` | OK | 4407 | MULTI(Y, 2/2) |
| `multi-bun-bo-hue__bun-rieu.jpg` | multi_dish | `bun-bo-hue` | `bun-rieu` | OK | 11549 | MULTI(N, 1/2) |
| `multi-bun-cha__bun-thit-nuong.jpg` | multi_dish | `bun-cha` | `bun-thit-nuong` | OK | 3668 | MULTI(N, 2/2) |
| `multi-bun-dau-mam-tom__bun-mam.jpg` | multi_dish | `bun-dau-mam-tom` | `bun-dau-mam-tom` | OK | 8931 | MULTI(Y, 1/2) |
| `multi-bun-ca__bun-oc.jpg` | multi_dish | `bun-ca` | `bun-ca` | OK | 11684 | MULTI(Y, 1/2) |

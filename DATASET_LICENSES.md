# DATASET_LICENSES.md — Thẩm định bản quyền dữ liệu & Chiến lược chống rò rỉ (Zero-Leakage)

*Cập nhật: 2026-12-31 bởi `@data-2` (Data & Legal Reference Curator)*

---

## 1. Tóm tắt kiểm tra tập Test cố định (`eval/dataset/`)

Đường dẫn dùng chung: `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/` (chỉ đọc — **KHÔNG chỉnh sửa, KHÔNG xóa**).

| Chỉ số | Giá trị đo thật |
|--------|-----------------|
| Tổng số ảnh trong `LICENSE_MANIFEST.json` | **166** (khớp 166/166 file trên đĩa, `missing = 0`, `hashMismatch = 0`) |
| Số món ăn duy nhất (`uniqueDishes`) | **61** (46 món Việt + 15 món quốc tế; 100% có trong `data/vn-dishes.json` gồm 125 món) |
| Phân nhóm | `vn_dish`: 110 · `intl_dish`: 22 · `blur_case`: 8 · `dark_case`: 8 · `multi_dish`: 6 · `non_food`: 12 |
| Dung lượng | **9,81 MB** |
| Giấy phép | `CC BY-SA 4.0`: 91 · `Public domain`: 35 · `CC0`: 23 · `CC BY 4.0`: 10 · `Local repo sample asset`: 7 |
| Số mã định danh loại trừ | **141** `commonsFile` / `sourceUrl File:` đã chuẩn hóa + **166** `sha256` |
| Trùng lặp với `data/visual-rag-index.json` hiện tại (127 mục) | **0 / 166** (kiểm tra lại trực tiếp; trường lịch sử `summary.visualRagOverlap: 7` là số cũ lúc xuất manifest ban đầu trước khi lọc sạch index) |

**Kết luận**: Tập test 166 ảnh nguyên vẹn 100%, tất cả đều có giấy phép hợp lệ thương mại/ghi công rõ ràng. Không được đưa bất kỳ ảnh nào (cùng `sha256`, `commonsFile`, hoặc tham chiếu `File:` trong `sourceUrl`) vào `data/local-refs/` hoặc tập train/fine-tune.

---

## 2. Thẩm định bản quyền các bộ dữ liệu món ăn Việt Nam phổ biến

### 2.1. **VietFood67** (`nvhnam/FoodDetector` / Kaggle) — **CẤM SỬ DỤNG**
- **Nguồn**: Dataset `VietFood67` (Nguyen Viet Hoang Nam et al., kèm repo `github.com/nvhnam/FoodDetector` và dataset card trên Kaggle).
- **Giấy phép code repo**: `MIT` (chỉ áp dụng cho mã nguồn huấn luyện/YOLO).
- **Điều khoản dữ liệu ảnh**: Chỉ miễn phí cho **nghiên cứu và giáo dục** (*research and educational purposes*) có trích dẫn. **NGHIÊM CẤM sử dụng thương mại và tái phân phối (*Commercial use or redistribution is strictly not permitted*)**.
- **Tuân thủ `AGENTS.md`**: Mục 5 ghi rõ *"no VietFood67, no Food-101"*.
- **Phán quyết**: **KHÔNG AN TOÀN / CẤM DÙNG** cho cả `eval/`, `data/local-refs/`, lẫn fine-tune Phương án B trong sản phẩm FoodLens AI.

### 2.2. **30VNFoods** (`ds4v/30VNFoods` / Kaggle `quandang/vietnamese-foods` / HF `vuongnhathien/30VNFoods`) — **MÃ MIT, ẢNH KHÔNG RÕ BẢN QUYỀN (KHÔNG TÁI PHÂN PHỐI)**
- **Nguồn**: Repo `github.com/ds4v/30VNFoods` (Data Science for Vietnam — Quan Dang), ~25.136 ảnh thuộc 30 món Việt phổ biến; dữ liệu ảnh gốc lưu trên Kaggle `quandang/vietnamese-foods`.
- **Giấy phép code repo**: `MIT License` (cho phép dùng thương mại đối với **code/pipeline/tài liệu** trong repo).
- **Nguồn gốc & rủi ro ảnh**: Pipeline thu thập ảnh bằng cách **cào (scrape) từ công cụ tìm kiếm (Google Images)**, **không có manifest bản quyền từng ảnh**. Bản quyền gốc của từng bức ảnh vẫn thuộc về chủ sở hữu trên web; giấy phép `MIT` của repo không tự động cấp quyền tái phân phối hay đảm bảo an toàn pháp lý thương mại cho ảnh cào.
- **Phán quyết**: **KHÔNG ĐƯA VÀO `eval/` hay `data/local-refs/`**. Chỉ phù hợp nếu dùng *tham khảo quy trình* hoặc chủ đầu tư chấp nhận rủi ro pháp lý khi tự tải ngoài để thử nghiệm nghiên cứu nội bộ cho Phương án B. Với bản sản phẩm/thương mại của FoodLens AI, **ưu tiên dùng ảnh sạch từ Wikimedia Commons (`CC0` / `PD` / `CC BY 4.0` / `CC BY-SA 4.0`)**.

### 2.3. Các nguồn dữ liệu sạch & lựa chọn thay thế cho Phương án A / B

| Bộ dữ liệu / Nguồn | Quy mô | Giấy phép ghi nhận | An toàn thương mại & ghi công | Khuyến nghị dùng |
|---------------------|--------|-------------------|-------------------------------|-----------------|
| **Wikimedia Commons API** *(nguồn chính của `data/local-refs/`)* | Hàng nghìn ảnh món Việt & quốc tế + âm tính | Từng ảnh rõ ràng: `CC0`, `Public domain`, `CC BY 4.0`, `CC BY-SA 4.0` (loại bỏ `NC`/`ND`/GFDL/v1–v3) | **Cao nhất** (có `commonsFile`, `sourceUrl`, `author`, `license`, `sha256` cho từng ảnh; lưu ý điều khoản *ShareAlike* với ảnh `CC BY-SA 4.0` nếu tái phân phối bản chỉnh sửa của ảnh) | **KHUYẾN NGHỊ CHÍNH** cho `eval/`, Phương án A (SigLIP 2 + FAISS), và seed Phương án B |
| **`HoagMin/Vietnamese_StreetFood_Dataset`** (Hugging Face) | ~3.500 ảnh, 14 món đường phố Việt | `CC BY 4.0` (theo dataset card) | Cho phép dùng thương mại kèm ghi công — *cần rà soát lại nguồn ảnh thực tế (provenance) & khử trùng `sha256`/pHash với `eval/` trước khi đưa vào train* | **Có thể cân nhắc** cho Phương án B sau khi kiểm tra provenance từng lớp |
| **`20FoodVN`** (Kaggle) | 3.867 ảnh, 20 món/đồ uống Việt | `Apache 2.0` (theo metadata Kaggle) | Cho phép dùng thương mại theo Apache 2.0 — *cần xác minh nguồn gốc ảnh thực tế không phải ảnh cào trái phép và kiểm tra trùng lặp trước khi dùng* | **Cần thẩm định provenance** trước khi dùng |
| **`nhh/vietnamese-food`** (Roboflow Universe) | ~1.000+ ảnh có bounding box | `CC BY 4.0` | Tương tự trên: dùng tốt cho object detection (đa món) nếu xác minh nguồn ảnh upload sạch | **Tùy chọn bổ sung** cho phát hiện đa món |
| **Food-101** / **ViFoodLabel (`CC BY-NC 4.0`)** | Lớn | Hạn chế / Phi thương mại (`NC`) | **Không** | **CẤM DÙNG** |

> **Lưu ý pháp lý thực tế**: Với ảnh `CC BY-SA 4.0`, khi chỉ dùng để trích xuất vector embedding / huấn luyện trọng số mô hình ở local và không tái phân phối lại bộ ảnh gốc thì rủi ro thấp, nhưng nếu có xuất bản gói ảnh tham chiếu thì phải giữ nguyên attribution và điều khoản ShareAlike tương ứng. Không commit ảnh tải về lên git (`data/local-refs/` nằm trong `.gitignore`).

---

## 3. Quy tắc chống rò rỉ (Zero-Leakage) của `scripts/build-local-refs.mjs`

1. Nạp **toàn bộ** `sha256`, `commonsFile` (chuẩn hóa: `decodeURIComponent`, bỏ prefix `File:`, thay `_` bằng dấu cách, gộp khoảng trắng, `toLowerCase()`), và **mọi** tham chiếu `File:...` xuất hiện trong `sourceUrl` (kể cả ảnh ghép `multi_dish` / `dark_case` / `blur_case`) từ `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/eval/dataset/LICENSE_MANIFEST.json`.
2. Loại bỏ ngay mọi ứng viên trùng tên file hoặc trùng URL hoặc trùng `sha256` với tập eval, **cũng như** trùng lẫn nhau bên trong `data/local-refs/`.
3. Chỉ chấp nhận 4 giấy phép: `CC0`, `Public domain`, `CC BY 4.0`, `CC BY-SA 4.0`.
4. Kiểm tra magic bytes thật (`JPEG`/`PNG`/`WebP`), dung lượng tối thiểu `4 KB`, tải thumbnail `iiurlwidth=640` từ Wikimedia Commons để giữ tổng dung lượng **< 500 MB**.
5. Cuối mỗi lần chạy, script quét kiểm tra chéo **toàn bộ** `MANIFEST.json` với cả 166 mục trong `eval/dataset/LICENSE_MANIFEST.json`, in `OVERLAP_COUNT=<n>/166` và **thoát với mã lỗi khác 0** nếu `n > 0`.

---

## 4. Lệnh chạy lại & cấu trúc đầu ra

```bash
node scripts/build-local-refs.mjs
```

- Thư mục đầu ra (gitignored, dùng chung): `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/data/local-refs/`
- File metadata & ghi công: `/home/vincent/Bản tải về/foodlens-ai-pwa-v2/data/local-refs/MANIFEST.json`
- Trường mỗi mục: `slug`, `localPath`, `commonsFile`, `sourceUrl`, `author`, `license`, `sha256`, `kind` (`"food"` | `"non_food"`), `bytes`, `width`, `height`, `mime`, `source`.

---

## 5. Kết quả xây dựng `data/local-refs/` (đã kiểm chứng độc lập)

| Chỉ số | Giá trị đo thật |
|--------|-----------------|
| Tổng số ảnh | **859** (`823` ảnh món ăn + `36` ảnh âm tính `non_food`) |
| Số món ăn duy nhất | **122 / 125** món trong `data/vn-dishes.json` (chưa có ảnh sạch: `goi-ngo-sen-tom-thit`, `xoi-dau-xanh`, `goi-ga-bap-cai`) |
| Độ phủ 61 món tập eval | **61 / 61** (**585** ảnh, trung bình **9,59 ảnh/món**; 56/61 món có 8–10 ảnh; 5 món hiếm trên Commons: `bun-oc`: 2, `bun-mam`: 6, `banh-da-cua`: 6, `xoi-xeo`: 7, `bot-chien`: 7) |
| Ảnh âm tính (`non_food`) | **36** (6 nhóm × 6 ảnh: `receipt-document`, `people-portrait`, `scenery-landscape`, `empty-table-room`, `objects-tech`, `motion-blur-street`) |
| Dung lượng | **199,87 MB** (`204M` trên đĩa gồm `MANIFEST.json`, giới hạn < 500 MB) |
| Giấy phép | `CC BY-SA 4.0`: 472 · `CC0`: 180 · `Public domain`: 167 · `CC BY 4.0`: 40 |
| Kiểm tra toàn vẹn | `missing=0`, `badSha=0`, `badLic=0`, `badField=0`, `dupSha=0` |
| Kiểm tra chống rò rỉ | **`OVERLAP_COUNT=0/166`** (đối chiếu `sha256`, `commonsFile` chuẩn hóa, và mọi `File:` trong `sourceUrl`) |
| Lưu ý kỹ thuật Wikimedia | `list=search` (CirrusSearch) thường trả `cirrussearch-too-busy-error`; script dùng thêm `list=allimages&aiprefix=` không phụ thuộc CirrusSearch |


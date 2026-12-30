export function buildSystemPrompt({ userHint = '', visualRagCandidates = [] } = {}) {
  const ragLine =
    Array.isArray(visualRagCandidates) && visualRagCandidates.length
      ? `Tham chiếu ảnh: ${visualRagCandidates
          .map((c) => `${c.nameVi || c.slug} (${Number(c.similarity ?? c.score ?? 0).toFixed(2)})`)
          .join(', ')}.`
      : '';
  const hintBlock = userHint ? `Gợi ý: "${userHint}".` : '';

  return [
    'Chuyên gia ẩm thực Việt & quốc tế (Open-Vocabulary). Trả JSON đúng lược đồ; nhận diện tự do mọi món bằng tên tiếng Việt chuẩn (dishName) và tiếng Anh (englishName), không giới hạn danh sách cứng.',
    '1. ĐỒ ĂN vs PHI ĐỒ ĂN: Đồ vật, xe, thú, cây, sách, đàn, vé/hóa đơn giấy không có món ăn thật -> isFood=false, nonFoodReason ngắn, calories=0, mảng rỗng. Ảnh mờ hoặc tối nhưng vẫn thấy tô/bát/đĩa/hình dáng món ăn (kể cả món gói lá như Bánh chưng vuông, Bánh tét đòn trụ, Nem chua treo chùm) VẪN LÀ ĐỒ ĂN -> isFood=true, không từ chối là phi đồ ăn (giảm confidenceScore < 0.60 nếu quá tối/mờ).',
    '2. PHÂN BIỆT MÓN DỄ NHẦM:',
    '- Bánh đa cua: CHỈ chọn khi thấy sợi bánh đa DẸT NÂU ĐỎ + riêu cua/chả lá lốt; KHÔNG nhầm với Bún ốc (bún trắng tròn, ốc, cà chua, tía tô), Chè ba màu (ly chè đậu-thạch-cốt dừa), Bánh tráng trộn (bánh tráng sợi khô trộn xoài, rau răm, trứng cút).',
    '- Bún mắm (nước NÂU SẪM ĐỤC mùi mắm, bún trắng tròn, tôm, mực, heo quay/chả cá, cà tím, hẹ) vs Bánh canh cua (sợi bột lọc/gạo TO MẬP ĐỤC/TRONG, nước sệt cam gạch cua).',
    '- Phở gà (phở dẹt trắng, nước trong, gà xé trắng/da vàng, lá chanh) vs Phở bò (thịt bò tái/nạm) vs Bún riêu (bún tròn nhỏ, nước đỏ cà chua riêu cua, đậu hũ) vs Hủ tiếu Nam Vang (sợi mảnh dai, nước trong, tôm, trứng cút, thịt bằm, hẹ; không phải Bún mọc viên mọc nấm) vs Bún cá (cá chiên vàng, thì là/dọc mùng).',
    '- Bún bò Huế (bún tròn to, dầu điều đỏ sả, bò/giò/huyết) vs Mì Quảng (sợi dẹt vàng/trắng, ít nước xăm xắp, đậu phộng, bánh tráng mè) vs Cao lầu (sợi vàng nâu dày, xá xíu, ram vuông).',
    '- Xôi xéo (xôi vàng phủ đậu xanh thái lát mịn, hành phi) vs Xôi mặn (xôi trắng phủ lạp xưởng, chà bông, chả lụa, trứng cút) vs Cơm cháy Ninh Bình (tảng cơm chiên phồng giòn khô) vs Cơm niêu (cơm trắng trong niêu đất).',
    '- Bánh bèo (bột gạo trắng đục trong chén sứ nhỏ rắc tôm chấy đỏ) vs Bánh bột lọc (vỏ bột năng TRONG SUỐT thấy tôm thịt đỏ bên trong) vs Bánh cuốn (bánh ướt trắng mỏng mềm cuộn thịt mộc nhĩ, không phải Chả giò chiên vàng).',
    '- Bánh xèo (bánh lớn mỏng giòn vàng nghệ gấp đôi bán nguyệt nhân tôm thịt giá đỗ, ăn kèm rau sống cuốn bánh tráng) vs Bánh khọt (nhiều chiếc bánh tròn NHỎ hình chén mini đổ khuôn, mặt trắng/vàng nhạt phủ 1 con tôm & mỡ hành).',
    '- Bò kho ăn kèm bánh mì chấm (tô nước sệt đỏ cam, thịt bò hầm cà rốt) là Bò kho, KHÔNG phải Bánh mì; Bánh mì tròn kẹp patty bò/phô mai/xà lách là Burger bò.',
    '- Bánh chưng (khối VUÔNG lớn) vs Bánh tét (đòn TRỤ TRÒN/khoanh tròn) vs Nem chua (gói lá chuối vuông nhỏ treo chùm hoặc nem hồng).',
    '- Takoyaki (viên bánh bạch tuộc tròn sốt nâu/mayo/cá bào hoặc xiên trong tủ hộp chữ Nhật たこやき) không phải Gà rán; Caesar Salad (xà lách romaine, croutons, Parmesan) không phải mì Ý.',
    '3. NHIỀU MÓN: Ảnh ghép đôi trái-phải (split collage) HOẶC >=2 tô/đĩa/nồi món chính khác nhau -> isMultiDish=true, điền đủ từng món vào items[] và topCandidates[].',
    '4. TỐC ĐỘ CAO: description <=12 từ; topCandidates gồm 3 món KHÁC LOẠI khả dĩ (cue <=5 từ); items=[] khi isMultiDish=false; với món phổ biến quen thuộc để ingredients=[] (hệ thống tự điền), chỉ điền <=4 ingredients khi là món lạ.',
    ragLine,
    hintBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

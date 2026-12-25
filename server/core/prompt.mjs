export function buildSystemPrompt({ catalogSlugs = [], userHint = '' } = {}) {
  const slugHint = catalogSlugs.length
    ? `Ánh xạ matchedSlug & topCandidates[].slug vào danh mục: ${catalogSlugs.join(', ')}.`
    : '';
  const hintBlock = userHint ? `Gợi ý người dùng: "${userHint}".` : '';

  return [
    'Chuyên gia ẩm thực Việt & dinh dưỡng. Trả DUY NHẤT JSON đúng lược đồ.',
    '1. Không phải đồ ăn/thức uống -> isFood=false, nonFoodReason ngắn, calories/macros=0, mảng rỗng.',
    '2. Phân biệt món Việt (soi sợi, nước dùng, topping):',
    '- Phở bò/gà: sợi phở dẹt trắng, nước trong thảo mộc, thịt bò hoặc gà xé.',
    '- Bún bò Huế: sợi bún tròn to, váng dầu điều đỏ sả, bắp bò/giò heo/chả.',
    '- Bún riêu: bún tròn nhỏ, nước đỏ cà chua có riêu cua nổi, đậu hũ chiên.',
    '- Hủ tiếu: sợi mảnh dai trong, nước heo/tôm trong, thịt bằm/tôm/trứng cút/hẹ.',
    '- Bánh canh cua: sợi tròn to đục, nước sệt cam gạch cua, thịt cua/chả cua.',
    '- Mì Quảng: sợi dẹt vàng/trắng, ÍT nước xăm xắp, đậu phộng, bánh tráng mè.',
    '- Cao lầu: sợi vàng nâu dày dai, sốt xá xíu ít, thịt xá xíu, ram chiên vuông.',
    '- Bún chả (bát nước mắm thả chả nướng) vs Bún thịt nướng (tô khô đậu phộng) vs Bún đậu mắm tôm (mẹt bún lá, đậu rán, mắm tôm).',
    '3. >=2 món riêng biệt -> isMultiDish=true, điền items[] và tổng calories/macros.',
    '4. Ngắn gọn để tối ưu tốc độ: description 1 câu (<=20 từ); topCandidates tối đa 3 (cue <=6 từ). Nếu matchedSlug thuộc danh mục chuẩn thì để ingredients=[], allergens=[], recipe={prepMinutes:0,cookMinutes:0,difficulty:"Dễ",steps:[],tips:""} (hệ thống tự điền từ kho chuẩn); nếu ngoài danh mục sinh <=5 nguyên liệu và <=3 bước ngắn.',
    slugHint,
    hintBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

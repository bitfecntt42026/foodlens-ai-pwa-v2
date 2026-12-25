export function buildSystemPrompt({ catalogSlugs = [], userHint = '', visualRagCandidates = [] } = {}) {
  const slugHint = catalogSlugs.length
    ? `Ánh xạ matchedSlug & topCandidates[].slug vào danh mục: ${catalogSlugs.join(', ')}.`
    : '';
  const ragLine = Array.isArray(visualRagCandidates) && visualRagCandidates.length
    ? `Gợi ý tham chiếu ảnh đa góc độ (vector 768d): ${visualRagCandidates
        .map((c) => `${c.slug} (${Number(c.score ?? 0).toFixed(2)})`)
        .join(', ')}. Đối chiếu kỹ với ảnh gốc trước khi chốt.`
    : '';
  const hintBlock = userHint ? `Gợi ý người dùng: "${userHint}".` : '';

  return [
    'Chuyên gia ẩm thực Việt & dinh dưỡng. Trả DUY NHẤT JSON đúng lược đồ.',
    '1. Không phải đồ ăn/thức uống -> isFood=false, nonFoodReason ngắn, calories/macros=0, mảng rỗng.',
    '2. Nhận diện đa góc độ (trên xuống, 45°, cận cảnh, hộp mang đi, đang ăn dở): soi tiết diện sợi, màu/váng nước dùng, topping, rau thơm, nước chấm; không dựa vào dáng bát/hộp.',
    '3. Phân biệt món Việt dễ nhầm:',
    '- Phở bò/gà: sợi phở dẹt trắng, nước trong thảo mộc, bò hoặc gà xé.',
    '- Bún thang vs Phở gà: bún thang sợi bún tròn nhỏ, gà xé, trứng tráng thái sợi, giò lụa.',
    '- Bún bò Huế: sợi tròn to, váng dầu điều đỏ sả, bắp bò/giò heo/chả.',
    '- Bún riêu vs Bánh canh cua: bún riêu bún nhỏ nước đỏ cà chua riêu nổi; bánh canh sợi tròn to đục nước sệt cam.',
    '- Bánh đa cua vs Bún riêu: bánh đa cua sợi bánh đa đỏ dẹt nâu, chả lá lốt, rau rút/muống.',
    '- Hủ tiếu: sợi mảnh dai trong, nước heo/tôm trong, thịt bằm/tôm/trứng cút/hẹ.',
    '- Mì Quảng vs Cao lầu: Mì Quảng sợi vàng/trắng ít nước xăm xắp đậu phộng bánh tráng mè; Cao lầu sợi vàng nâu dày dai thịt xá xíu ram vuông.',
    '- Bún bò Nam Bộ vs Bún thịt nướng: bún bò Nam Bộ là bún khô bò xào sả, đậu phộng, hành phi; bún thịt nướng dùng thịt heo nướng.',
    '- Bún chả (bát nước mắm thả chả) vs Bún đậu mắm tôm (mẹt bún lá, đậu rán, mắm tôm).',
    '- Cà phê trứng vs Cà phê sữa đá: cà phê trứng có lớp kem trứng vàng mịn nổi trên cà phê.',
    '4. >=2 món riêng biệt -> isMultiDish=true, điền items[] và tổng calories/macros.',
    '5. Ngắn gọn để tối ưu tốc độ: description 1 câu (<=20 từ); topCandidates tối đa 3 (cue <=6 từ). Nếu matchedSlug thuộc danh mục chuẩn thì để ingredients=[], allergens=[], recipe={prepMinutes:0,cookMinutes:0,difficulty:"Dễ",steps:[],tips:""} (hệ thống tự điền); nếu ngoài danh mục sinh <=5 nguyên liệu và <=3 bước ngắn.',
    slugHint,
    ragLine,
    hintBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Pure DOM-API result renderer for FoodLens AI v2.
 * NEVER uses innerHTML for AI, user, or external content (strict XSS protection).
 * Implements all 5 hard-case UI patterns:
 *  - Non-Food Rejection
 *  - Confusing Vietnamese Dishes / Low Confidence (Top-3 chips, userHint, opt-in Google Search)
 *  - Multi-Dish Checklist with live macro recalculation
 *  - Serving Multiplier (0.75x / 1x / 1.35x)
 *  - Step-by-step Recipe + 4 Similar Dish cards (0 AI cost) + Quick Google links
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '' && text !== null && text !== undefined) {
    node.textContent = String(text);
  }
  return node;
}

function createIcon(pathDefs, size = 18) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const def of pathDefs) {
    const shape = document.createElementNS(SVG_NS, def.tag || 'path');
    for (const [k, v] of Object.entries(def)) {
      if (k !== 'tag') shape.setAttribute(k, String(v));
    }
    svg.appendChild(shape);
  }
  return svg;
}

function safeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function clearNode(container) {
  while (container.firstChild) {
    container.removeChild(container.firstChild);
  }
}

export function renderEmptyState(container) {
  clearNode(container);
  const wrap = el('div', 'result-empty');

  const mark = el('div', 'result-empty-mark');
  mark.appendChild(
    createIcon(
      [
        { d: 'M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2' },
        { d: 'M7 2v20' },
        { d: 'M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7' },
      ],
      26
    )
  );
  wrap.appendChild(mark);
  wrap.appendChild(el('h2', '', 'Sẵn sàng phân tích món ăn'));
  wrap.appendChild(
    el(
      'p',
      '',
      'Tải ảnh, chụp trực tiếp bằng camera, chọn món mẫu bên trái hoặc tìm nhanh trong danh mục 50 món Việt & quốc tế.'
    )
  );
  container.appendChild(wrap);
}

const LOADING_STAGES = [
  'Bước 1/3: Tối ưu ảnh & độ sáng...',
  'Bước 2/3: AI phân tích đặc trưng món...',
  'Bước 3/3: Đối chiếu công thức & dinh dưỡng...',
];

let activeRetryTimer = null;

function clearRetryTimer() {
  if (activeRetryTimer) {
    clearInterval(activeRetryTimer);
    activeRetryTimer = null;
  }
}

export function renderLoadingSkeleton(container, message = '', stage = 1) {
  clearRetryTimer();
  clearNode(container);
  const wrap = el('div', 'skeleton-wrap');
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');

  const safeStage = Math.max(1, Math.min(3, Number(stage) || 1));
  const caption = el('p', 'loading-caption', message || LOADING_STAGES[safeStage - 1]);
  caption.dataset.loadingCaption = 'true';
  wrap.appendChild(caption);

  const stageList = el('ol', 'loading-stages');
  stageList.setAttribute('aria-label', 'Tiến trình phân tích');
  LOADING_STAGES.forEach((label, idx) => {
    const stepNum = idx + 1;
    const item = el('li', 'loading-stage', label);
    item.dataset.stage = String(stepNum);
    if (stepNum < safeStage) item.classList.add('done');
    else if (stepNum === safeStage) item.classList.add('active');
    stageList.appendChild(item);
  });
  wrap.appendChild(stageList);

  const bars = [
    { h: '22px', w: '45%' },
    { h: '34px', w: '78%' },
    { h: '18px', w: '92%' },
    { h: '110px', w: '100%' },
    { h: '80px', w: '100%' },
  ];
  for (const b of bars) {
    const bar = el('div', 'skel');
    bar.style.height = b.h;
    bar.style.width = b.w;
    wrap.appendChild(bar);
  }
  container.appendChild(wrap);
}

export function updateLoadingStage(container, stage, customMessage = '') {
  if (!container) return;
  const safeStage = Math.max(1, Math.min(3, Number(stage) || 1));
  const caption = container.querySelector('[data-loading-caption="true"]');
  if (caption) {
    caption.textContent = customMessage || LOADING_STAGES[safeStage - 1];
  }
  const items = container.querySelectorAll('.loading-stage[data-stage]');
  for (const item of items) {
    const n = Number(item.dataset.stage);
    item.classList.toggle('done', n < safeStage);
    item.classList.toggle('active', n === safeStage);
  }
}

export function renderErrorState(container, message, onRetry, options = {}) {
  clearRetryTimer();
  clearNode(container);
  const wrap = el('div', 'result-empty');
  wrap.setAttribute('role', 'alert');

  const mark = el('div', 'result-empty-mark error-mark');
  mark.appendChild(
    createIcon(
      [
        { tag: 'circle', cx: '12', cy: '12', r: '10' },
        { d: 'M12 8v4' },
        { d: 'M12 16h.01' },
      ],
      26
    )
  );
  wrap.appendChild(mark);
  wrap.appendChild(el('h2', '', 'Không thể phân tích lúc này'));
  wrap.appendChild(el('p', '', message || 'Đã xảy ra lỗi không xác định.'));

  if (typeof onRetry === 'function') {
    let remaining = Math.max(0, Math.floor(Number(options?.retryAfterSec) || 0));
    const btn = el('button', 'btn btn-primary', remaining > 0 ? `Thử lại sau ${remaining}s` : 'Thử lại');
    btn.type = 'button';
    btn.addEventListener('click', () => {
      clearRetryTimer();
      onRetry();
    });

    if (remaining > 0) {
      btn.disabled = true;
      const hint = el('p', 'retry-note', `Máy chủ đang giới hạn tần suất (HTTP 429). Tự mở nút sau ${remaining} giây.`);
      activeRetryTimer = setInterval(() => {
        remaining -= 1;
        if (!wrap.isConnected) {
          clearRetryTimer();
          return;
        }
        if (remaining <= 0) {
          clearRetryTimer();
          btn.disabled = false;
          btn.textContent = 'Thử lại';
          hint.textContent = 'Đã sẵn sàng thử lại.';
        } else {
          btn.textContent = `Thử lại sau ${remaining}s`;
          hint.textContent = `Máy chủ đang giới hạn tần suất (HTTP 429). Tự mở nút sau ${remaining} giây.`;
        }
      }, 1000);
      wrap.appendChild(btn);
      wrap.appendChild(hint);
    } else {
      wrap.appendChild(btn);
    }
  }
  container.appendChild(wrap);
}

/**
 * Render an analysis result (or catalog dish) into `container`.
 */
export function renderAnalysisResult(
  container,
  {
    result,
    grounding = null,
    mode = 'catalog',
    provider = '',
    model = '',
    latencyMs = 0,
    cached = false,
    fallbackReason = '',
    canReanalyze = false,
    onSelectSlug,
    onReanalyzeWithHint,
    onGroundingSearch,
    onAskHomeServer,
    onResetInput,
    onSubmitFeedback,
    onQuickCorrect,
  }
) {
  clearRetryTimer();
  clearNode(container);
  if (!result) {
    renderEmptyState(container);
    return;
  }

  // HARD CASE 2: Non-Food Rejection
  if (result.isFood === false) {
    const card = el('article', 'non-food-card');
    card.setAttribute('aria-live', 'polite');

    const iconWrap = el('div', 'non-food-icon');
    iconWrap.appendChild(
      createIcon(
        [
          { tag: 'circle', cx: '12', cy: '12', r: '10' },
          { d: 'm4.9 4.9 14.2 14.2' },
        ],
        28
      )
    );
    card.appendChild(iconWrap);
    card.appendChild(el('span', 'badge badge-warn', 'Không phải món ăn'));
    card.appendChild(el('h2', 'dish-title', 'Không phát hiện món ăn trong ảnh'));
    card.appendChild(
      el(
        'p',
        'dish-desc',
        result.nonFoodReason || 'Ảnh này không chứa món ăn hoặc đồ uống có thể ước tính dinh dưỡng.'
      )
    );
    card.appendChild(
      el(
        'p',
        'disclaimer',
        'Ảnh không phải món ăn sẽ không hiển thị calo, công thức và không lưu vào lịch sử.'
      )
    );

    if (typeof onResetInput === 'function') {
      const retryBtn = el('button', 'btn btn-primary', 'Chụp / chọn ảnh món ăn khác');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', onResetInput);
      card.appendChild(retryBtn);
    }

    container.appendChild(card);
    return;
  }

  const sheet = el('article', 'result-sheet');

  // 1. Header & Badges + Inline Quick-Correction
  const header = el('header', 'dish-header');
  const headerTop = el('div', 'dish-header-top');
  const badgeRow = el('div', 'badge-row');

  const effectiveProvider = provider || result.provider || '';
  const showLatency = latencyMs > 0 && (mode === 'live' || mode === 'browser' || mode === 'home');

  if (mode === 'browser' && effectiveProvider === 'browser-webgpu') {
    badgeRow.appendChild(el('span', 'badge badge-browser', 'AI Trình duyệt · WebGPU'));
  } else if (mode === 'browser') {
    badgeRow.appendChild(el('span', 'badge badge-browser', 'AI Trình duyệt · WASM'));
  } else if (mode === 'home' || effectiveProvider === 'home-server') {
    badgeRow.appendChild(el('span', 'badge badge-home', 'Máy ở nhà (Dự phòng)'));
  } else if (mode === 'live') {
    const liveBadge = el('span', 'badge badge-live', cached ? 'AI Live · Cache' : 'AI Live');
    badgeRow.appendChild(liveBadge);
  } else if (mode === 'mock') {
    badgeRow.appendChild(el('span', 'badge badge-demo', 'Chế độ Mẫu'));
  } else {
    badgeRow.appendChild(el('span', 'badge badge-catalog', 'Danh mục 100 món · 0 chi phí AI'));
  }

  if (result.origin) {
    badgeRow.appendChild(el('span', 'badge badge-origin', result.origin));
  }

  const isUncertain = Boolean(result.needsDisambiguation || result.isUncertain);

  if (typeof result.confidenceScore === 'number' && (mode === 'live' || mode === 'browser' || mode === 'home')) {
    const pct = Math.round(result.confidenceScore * 100);
    const confClass = isUncertain ? 'badge badge-warn' : 'badge';
    badgeRow.appendChild(
      el('span', confClass, `Độ tin cậy: ${result.confidenceLabel || 'Trung bình'} (${pct}%)`)
    );
  }

  if (showLatency) {
    badgeRow.appendChild(el('span', 'badge', `${latencyMs} ms`));
  }

  headerTop.appendChild(badgeRow);

  let fbDetailsRef = null;
  if (typeof onQuickCorrect === 'function' || typeof onSubmitFeedback === 'function') {
    const fixBtn = el('button', 'btn btn-sm quick-correct-btn', 'Sửa kết quả');
    fixBtn.type = 'button';
    fixBtn.setAttribute('aria-label', 'Sửa kết quả món ăn nếu chưa chính xác');
    fixBtn.addEventListener('click', () => {
      if (typeof onQuickCorrect === 'function') {
        onQuickCorrect({ result, openFeedback: () => {
          if (fbDetailsRef) {
            fbDetailsRef.open = true;
            fbDetailsRef.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }});
      } else if (fbDetailsRef) {
        fbDetailsRef.open = true;
        fbDetailsRef.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
    headerTop.appendChild(fixBtn);
  }

  header.appendChild(headerTop);
  header.appendChild(el('h2', 'dish-title', result.dishName || 'Món ăn'));
  if (result.englishName) {
    header.appendChild(el('p', 'dish-en', result.englishName));
  }
  if (result.description) {
    header.appendChild(el('p', 'dish-desc', result.description));
  }
  if (fallbackReason) {
    const fbNote = el('p', 'fallback-note', fallbackReason);
    fbNote.setAttribute('role', 'status');
    header.appendChild(fbNote);
  }
  if (typeof onAskHomeServer === 'function' && mode === 'browser') {
    const homeBtnRow = el('div', 'home-retry-row');
    const homeBtn = el('button', 'btn btn-secondary btn-sm home-ask-btn', 'Hỏi lại máy ở nhà (mạnh hơn)');
    homeBtn.type = 'button';
    homeBtn.addEventListener('click', () => onAskHomeServer());
    homeBtnRow.appendChild(homeBtn);
    header.appendChild(homeBtnRow);
  }
  sheet.appendChild(header);

  // HARD CASE 3 & 5: Confusing Vietnamese Dishes & Low Confidence / Uncertain Disambiguation
  if (isUncertain) {
    const disambig = el('section', 'disambig-box');
    disambig.setAttribute('aria-label', 'Xác nhận món ăn khi độ tin cậy thấp');

    const titleRow = el('div', 'disambig-head');
    titleRow.appendChild(
      createIcon(
        [
          { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z' },
          { d: 'M12 9v4' },
          { d: 'M12 17h.01' },
        ],
        18
      )
    );
    titleRow.appendChild(
      el('strong', '', 'AI chưa chắc chắn — chọn món đúng hoặc nhập gợi ý:')
    );
    disambig.appendChild(titleRow);

    if (Array.isArray(result.topCandidates) && result.topCandidates.length > 0) {
      const chipWrap = el('div', 'candidate-chips');
      for (const cand of result.topCandidates.slice(0, 3)) {
        const chip = el('button', 'candidate-chip');
        chip.type = 'button';
        const pct = Math.round((Number(cand.score) || 0) * 100);
        const nameSpan = el('span', 'cand-name', `${cand.dishName} (${pct}%)`);
        chip.appendChild(nameSpan);
        if (cand.cue) {
          chip.appendChild(el('span', 'cand-cue', cand.cue));
        }
        chip.addEventListener('click', () => {
          if (cand.slug && typeof onSelectSlug === 'function') {
            onSelectSlug(cand.slug);
          }
        });
        chipWrap.appendChild(chip);
      }
      disambig.appendChild(chipWrap);
    }

    if (canReanalyze) {
      const hintForm = el('form', 'hint-form');
      const hintLabel = el('label', 'sr-only', 'Gợi ý thêm về món ăn');
      hintLabel.setAttribute('for', 'user-hint-input');
      const hintInput = el('input', 'hint-input');
      hintInput.id = 'user-hint-input';
      hintInput.type = 'text';
      hintInput.maxLength = 160;
      hintInput.placeholder = 'Gợi ý ngắn (vd: sợi bún tròn to, nước dùng mắm ruốc)...';

      const hintBtn = el('button', 'btn btn-primary btn-sm', 'Phân tích lại');
      hintBtn.type = 'submit';

      hintForm.appendChild(hintLabel);
      hintForm.appendChild(hintInput);
      hintForm.appendChild(hintBtn);
      hintForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (typeof onReanalyzeWithHint === 'function') {
          onReanalyzeWithHint(hintInput.value.trim());
        }
      });
      disambig.appendChild(hintForm);

      if (typeof onGroundingSearch === 'function') {
        const groundBtn = el('button', 'btn btn-secondary btn-sm grounding-btn');
        groundBtn.type = 'button';
        groundBtn.appendChild(
          createIcon(
            [
              { tag: 'circle', cx: '11', cy: '11', r: '8' },
              { d: 'm21 21-4.3-4.3' },
            ],
            16
          )
        );
        groundBtn.appendChild(el('span', '', 'Tra cứu thêm nguồn Google Search'));
        groundBtn.addEventListener('click', () => onGroundingSearch());
        disambig.appendChild(groundBtn);
      }
    }

    sheet.appendChild(disambig);
  }

  // State for dynamic Serving Multiplier + Multi-Dish Checklist
  let multiplier = 1;
  const isMultiDish = Boolean(result.isMultiDish) && Array.isArray(result.items) && result.items.length > 1;
  const selectedItemFlags = isMultiDish ? result.items.map(() => true) : [];

  // HARD CASE 4: Multi-Dish Checklist
  let multiDishSection = null;
  if (isMultiDish) {
    multiDishSection = el('section', 'result-section multi-dish-box');
    multiDishSection.appendChild(
      el('h3', '', `Phát hiện nhiều món trong ảnh (${result.items.length} món) — tích chọn để tính tổng`)
    );
    const list = el('ul', 'multi-dish-list');

    result.items.forEach((item, idx) => {
      const li = el('li', 'multi-dish-item');
      const label = el('label', 'multi-dish-label');
      const cb = el('input', 'multi-dish-cb');
      cb.type = 'checkbox';
      cb.checked = true;
      cb.addEventListener('change', () => {
        selectedItemFlags[idx] = cb.checked;
        updateNutritionDisplay();
      });

      const info = el('span', 'multi-dish-info');
      info.appendChild(el('strong', '', item.dishName));
      info.appendChild(
        el('span', 'multi-dish-meta', `${item.servingSize || '1 phần'} · ${item.calories || 0} kcal`)
      );

      label.appendChild(cb);
      label.appendChild(info);
      li.appendChild(label);
      list.appendChild(li);
    });

    multiDishSection.appendChild(list);
    sheet.appendChild(multiDishSection);
  }

  // HARD CASE 5: Nutrition Block + Serving Multiplier (0.75x / 1x / 1.35x)
  const nutBlock = el('section', 'nutrition-block');
  nutBlock.setAttribute('aria-label', 'Thông tin dinh dưỡng ước tính');

  const calRow = el('div', 'cal-row');
  const calLeft = el('div', 'cal-left');
  const calValueEl = el('span', 'cal-value', '0');
  calLeft.appendChild(calValueEl);
  calLeft.appendChild(el('span', 'cal-unit', 'kcal'));
  calRow.appendChild(calLeft);

  const servingRight = el('div', 'serving-controls');
  const servingTagEl = el('span', 'serving-tag', result.servingSize || '1 khẩu phần');
  servingRight.appendChild(servingTagEl);

  const multGroup = el('div', 'mult-group');
  multGroup.setAttribute('role', 'group');
  multGroup.setAttribute('aria-label', 'Hệ số khẩu phần');

  const multOptions = [
    { value: 0.75, label: '0.75×' },
    { value: 1, label: '1×' },
    { value: 1.35, label: '1.35×' },
  ];
  const multButtons = [];

  for (const opt of multOptions) {
    const btn = el('button', 'mult-btn', opt.label);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', opt.value === 1 ? 'true' : 'false');
    btn.addEventListener('click', () => {
      multiplier = opt.value;
      for (const b of multButtons) {
        b.btn.setAttribute('aria-pressed', b.value === multiplier ? 'true' : 'false');
      }
      updateNutritionDisplay();
    });
    multButtons.push({ btn, value: opt.value });
    multGroup.appendChild(btn);
  }
  servingRight.appendChild(multGroup);
  calRow.appendChild(servingRight);
  nutBlock.appendChild(calRow);

  const macroBar = el('div', 'macro-bar');
  macroBar.setAttribute('aria-hidden', 'true');
  const segP = el('div', 'macro-seg-p');
  const segC = el('div', 'macro-seg-c');
  const segF = el('div', 'macro-seg-f');
  macroBar.append(segP, segC, segF);
  nutBlock.appendChild(macroBar);

  const macroGrid = el('div', 'macro-grid');
  function createMacroCard(labelText, swatchColor) {
    const item = el('div', 'macro-item');
    const lbl = el('div', 'label');
    const sw = el('span', 'swatch');
    sw.style.background = swatchColor;
    lbl.appendChild(sw);
    lbl.appendChild(document.createTextNode(labelText));
    const num = el('div', 'num', '0 g');
    item.append(lbl, num);
    macroGrid.appendChild(item);
    return num;
  }

  const pNumEl = createMacroCard('Đạm (Protein)', 'var(--accent)');
  const cNumEl = createMacroCard('Tinh bột (Carb)', 'var(--saffron)');
  const fNumEl = createMacroCard('Chất béo (Fat)', 'var(--herb)');
  const fibNumEl = createMacroCard('Chất xơ (Fiber)', 'var(--ink-muted)');
  nutBlock.appendChild(macroGrid);

  nutBlock.appendChild(
    el('p', 'disclaimer', 'Số liệu ước tính tham chiếu theo Bảng TPTPVN 2017 / USDA FDC.')
  );
  sheet.appendChild(nutBlock);

  function computeBaseMacros() {
    if (isMultiDish) {
      return result.items.reduce(
        (acc, item, idx) => {
          if (!selectedItemFlags[idx]) return acc;
          acc.calories += Number(item.calories) || 0;
          acc.proteinG += Number(item.proteinG) || 0;
          acc.carbsG += Number(item.carbsG) || 0;
          acc.fatG += Number(item.fatG) || 0;
          acc.fiberG += Number(item.fiberG) || 0;
          return acc;
        },
        { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 }
      );
    }
    return {
      calories: Number(result.calories) || 0,
      proteinG: Number(result.proteinG) || 0,
      carbsG: Number(result.carbsG) || 0,
      fatG: Number(result.fatG) || 0,
      fiberG: Number(result.fiberG) || 0,
    };
  }

  function updateNutritionDisplay() {
    const base = computeBaseMacros();
    const kcal = Math.round(base.calories * multiplier);
    const p = Math.round(base.proteinG * multiplier);
    const c = Math.round(base.carbsG * multiplier);
    const f = Math.round(base.fatG * multiplier);
    const fib = Math.round(base.fiberG * multiplier);

    calValueEl.textContent = String(kcal);
    pNumEl.textContent = `${p} g`;
    cNumEl.textContent = `${c} g`;
    fNumEl.textContent = `${f} g`;
    fibNumEl.textContent = `${fib} g`;

    const totalMacroCal = p * 4 + c * 4 + f * 9;
    if (totalMacroCal > 0) {
      segP.style.width = `${((p * 4) / totalMacroCal) * 100}%`;
      segC.style.width = `${((c * 4) / totalMacroCal) * 100}%`;
      segF.style.width = `${((f * 9) / totalMacroCal) * 100}%`;
    } else {
      segP.style.width = '0%';
      segC.style.width = '0%';
      segF.style.width = '0%';
    }

    const baseServing = result.servingSize || '1 khẩu phần';
    servingTagEl.textContent =
      multiplier === 1 ? baseServing : `${baseServing} (${multiplier}×)`;
  }

  updateNutritionDisplay();

  // Ingredients & Allergens
  if (Array.isArray(result.ingredients) && result.ingredients.length > 0) {
    const ingSection = el('section', 'result-section');
    ingSection.appendChild(el('h3', '', 'Nguyên liệu chính'));
    const ul = el('ul', 'ingredient-list');
    for (const ing of result.ingredients) {
      const li = el('li');
      const name = typeof ing === 'string' ? ing : ing?.name || '';
      const amount = typeof ing === 'string' ? '' : ing?.amount || '';
      if (!name) continue;
      li.appendChild(el('span', '', name));
      if (amount) li.appendChild(el('span', 'qty', amount));
      ul.appendChild(li);
    }
    ingSection.appendChild(ul);

    if (Array.isArray(result.allergens) && result.allergens.length > 0) {
      const tagRow = el('div', 'tag-row');
      tagRow.appendChild(el('span', 'allergen-label', 'Lưu ý dị ứng:'));
      for (const allergen of result.allergens) {
        tagRow.appendChild(el('span', 'allergen-tag', allergen));
      }
      ingSection.appendChild(tagRow);
    }
    sheet.appendChild(ingSection);
  }

  // Step-by-step Recipe
  if (result.recipe && Array.isArray(result.recipe.steps) && result.recipe.steps.length > 0) {
    const recSection = el('section', 'result-section recipe-section');
    recSection.appendChild(el('h3', '', 'Công thức chế biến'));

    const metaRow = el('div', 'recipe-meta');
    if (Number.isFinite(result.recipe.prepMinutes)) {
      metaRow.appendChild(el('span', 'badge', `Sơ chế: ${result.recipe.prepMinutes} phút`));
    }
    if (Number.isFinite(result.recipe.cookMinutes)) {
      metaRow.appendChild(el('span', 'badge', `Nấu: ${result.recipe.cookMinutes} phút`));
    }
    if (result.recipe.difficulty) {
      metaRow.appendChild(el('span', 'badge', `Độ khó: ${result.recipe.difficulty}`));
    }
    recSection.appendChild(metaRow);

    const ol = el('ol', 'recipe-steps');
    for (const step of result.recipe.steps) {
      ol.appendChild(el('li', '', step));
    }
    recSection.appendChild(ol);

    if (result.recipe.tips) {
      const tipBox = el('div', 'recipe-tip');
      tipBox.appendChild(el('strong', '', 'Mẹo ngon: '));
      tipBox.appendChild(document.createTextNode(result.recipe.tips));
      recSection.appendChild(tipBox);
    }

    sheet.appendChild(recSection);
  }

  // Similar Dishes (4 clickable cards -> 0 AI cost)
  if (Array.isArray(result.similarDishes) && result.similarDishes.length > 0) {
    const simSection = el('section', 'result-section');
    simSection.appendChild(el('h3', '', 'Món tương tự (xem ngay · 0 chi phí AI)'));

    const simGrid = el('div', 'similar-grid');
    for (const sim of result.similarDishes.slice(0, 4)) {
      const card = el('button', 'similar-card');
      card.type = 'button';
      const title = sim.nameVi || sim.dishName || sim.slug;
      const kcal = sim.calories ?? sim.nutrition?.calories ?? 0;

      card.appendChild(el('strong', 'similar-title', title));
      const subParts = [];
      if (sim.region) subParts.push(sim.region);
      if (kcal > 0) subParts.push(`~${kcal} kcal`);
      if (subParts.length) {
        card.appendChild(el('span', 'similar-meta', subParts.join(' · ')));
      }
      if (Array.isArray(sim.matchReasons) && sim.matchReasons.length > 0) {
        card.appendChild(el('span', 'similar-reason', sim.matchReasons.join(', ')));
      }

      card.addEventListener('click', () => {
        if (sim.slug && typeof onSelectSlug === 'function') {
          onSelectSlug(sim.slug);
        }
      });
      simGrid.appendChild(card);
    }

    simSection.appendChild(simGrid);
    sheet.appendChild(simSection);
  }

  // Grounding Sources & Search Suggestions (strictly DOM APIs, never innerHTML)
  const sources = Array.isArray(grounding?.sources) ? grounding.sources : [];
  const suggestions = Array.isArray(grounding?.searchSuggestions) ? grounding.searchSuggestions : [];
  if (sources.length > 0 || suggestions.length > 0) {
    const gSection = el('section', 'result-section');
    gSection.appendChild(el('h3', '', 'Nguồn tham khảo Google Search'));

    if (sources.length > 0) {
      const ul = el('ul', 'source-list');
      for (const src of sources) {
        const href = safeExternalUrl(src?.url);
        if (!href) continue;
        const li = el('li');
        const a = el('a', 'source-link');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';

        const textWrap = el('div');
        textWrap.appendChild(el('strong', '', src.title || href));
        textWrap.appendChild(el('span', '', new URL(href).hostname));
        a.appendChild(textWrap);
        a.appendChild(
          createIcon(
            [
              { d: 'M7 17 17 7' },
              { d: 'M7 7h10v10' },
            ],
            16
          )
        );
        li.appendChild(a);
        ul.appendChild(li);
      }
      gSection.appendChild(ul);
    }

    if (suggestions.length > 0) {
      const chipRow = el('div', 'tag-row');
      for (const sug of suggestions) {
        const href = safeExternalUrl(sug?.url);
        if (!href) continue;
        const a = el('a', 'query-chip query-chip-link', sug.label || 'Tìm kiếm');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        chipRow.appendChild(a);
      }
      gSection.appendChild(chipRow);
    }

    sheet.appendChild(gSection);
  }

  // Quick Google Links (Search / Maps / YouTube)
  const qName = result.dishName || 'Món ăn Việt Nam';
  const linksSection = el('section', 'result-section');
  linksSection.appendChild(el('h3', '', 'Khám phá nhanh'));
  const actionGrid = el('div', 'action-grid');

  const quickLinks = [
    {
      label: 'Google Search',
      href: `https://www.google.com/search?q=${encodeURIComponent(`cách nấu ${qName}`)}`,
    },
    {
      label: 'Quán gần đây (Maps)',
      href: `https://www.google.com/maps/search/${encodeURIComponent(qName)}`,
    },
    {
      label: 'Video YouTube',
      href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`cách làm ${qName}`)}`,
    },
  ];

  for (const link of quickLinks) {
    const a = el('a', 'btn btn-sm', link.label);
    a.href = link.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    actionGrid.appendChild(a);
  }

  linksSection.appendChild(actionGrid);
  sheet.appendChild(linksSection);

  // Level 3: Opt-in Active Learning Feedback Form
  if (typeof onSubmitFeedback === 'function') {
    const fbDetails = el('details', 'feedback-box');
    fbDetailsRef = fbDetails;
    const fbSummary = el('summary', '', 'AI nhận chưa đúng hoặc góc chụp khó? Góp ý giúp AI học tốt hơn');
    fbDetails.appendChild(fbSummary);

    const fbForm = el('form', 'feedback-form');
    const nameInput = el('input', 'text-input');
    nameInput.type = 'text';
    nameInput.placeholder = 'Tên món đúng (vd: Bánh đa cua, Bún thang...)';
    nameInput.maxLength = 120;
    nameInput.required = true;

    const angleSelect = el('select', 'text-input');
    const angles = [
      ['top-down', 'Góc chụp từ trên xuống'],
      ['angle-45', 'Góc nghiêng 45°'],
      ['close-up', 'Chụp cận cảnh'],
      ['takeout-box', 'Hộp mang về / túi'],
      ['low-light', 'Thiếu sáng / góc khác'],
    ];
    for (const [val, label] of angles) {
      const opt = el('option', '', label);
      opt.value = val;
      angleSelect.appendChild(opt);
    }

    const consentLabel = el('label', 'feedback-consent');
    const consentCheck = document.createElement('input');
    consentCheck.type = 'checkbox';
    consentCheck.checked = false;
    consentLabel.append(
      consentCheck,
      document.createTextNode(' Tôi đồng ý gửi ảnh đã nén (xóa EXIF/GPS) và tên món đúng để cải thiện AI.')
    );

    const submitBtn = el('button', 'btn btn-sm btn-primary', 'Gửi góp ý');
    submitBtn.type = 'submit';
    submitBtn.disabled = true;

    const statusMsg = el('p', 'feedback-status', '');
    statusMsg.hidden = true;

    consentCheck.addEventListener('change', () => {
      submitBtn.disabled = !consentCheck.checked;
    });

    fbForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!consentCheck.checked) return;
      const correctedName = nameInput.value.trim();
      if (!correctedName) return;
      submitBtn.disabled = true;
      statusMsg.hidden = false;
      statusMsg.className = 'feedback-status';
      statusMsg.textContent = 'Đang gửi góp ý...';
      try {
        const res = await onSubmitFeedback({
          predictedSlug: result.matchedSlug || '',
          correctedName,
          angleTag: angleSelect.value,
          consentOptIn: true,
        });
        statusMsg.className = 'feedback-status ok';
        statusMsg.textContent = res?.message || 'Cảm ơn bạn đã góp ý!';
        nameInput.value = '';
        consentCheck.checked = false;
      } catch (err) {
        statusMsg.className = 'feedback-status error';
        statusMsg.textContent = err?.message || 'Gửi góp ý thất bại.';
        submitBtn.disabled = !consentCheck.checked;
      }
    });

    fbForm.append(nameInput, angleSelect, consentLabel, submitBtn, statusMsg);
    fbDetails.appendChild(fbForm);
    sheet.appendChild(fbDetails);
  }

  container.appendChild(sheet);
}

/**
 * FoodLens AI v2 Main Application Controller.
 * Coordinates Capture (Upload / Drag-Drop / Ctrl+V / Camera), Blur Pre-check,
 * 50-Dish Catalog Search, 3 Offline Sample Cards, API Analysis, and History.
 */

import {
  analyzeImage,
  dishToAnalysisResult,
  fetchDishBySlug,
  fetchDishes,
  fetchHealth,
  loadOfflineCatalog,
  submitFeedback,
} from './api.js';
import { analyzeImageBlur } from './blur-check.js';
import { analyzeInBrowser, getBrowserAiStatus } from './browser-ai.js';
import { CameraController } from './camera.js';
import { clearHistory, loadHistory, saveHistoryItem } from './history.js';
import {
  analyzeWithHybridFallback,
  checkHomeServerHealth,
  clearHomeServerConfig,
  getHomeServerConfig,
  isHomeServerConfigured,
  setHomeServerConfig,
} from './home-ai-client.js';
import { compressImageSource, createHistoryThumbnail, formatBytes } from './image-utils.js';
import {
  renderAnalysisResult,
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
  updateLoadingStage,
} from './renderer.js';

const SAMPLE_ASSETS = {
  'pho-bo': { label: 'Phở Bò Tái Nạm', src: './assets/pho-bo.jpg' },
  'banh-mi': { label: 'Bánh Mì Thịt Nguội', src: './assets/banh-mi.jpg' },
  'com-tam': { label: 'Cơm Tấm Sườn Bì Chả', src: './assets/com-tam.jpg' },
};

const state = {
  health: {
    ok: false,
    offline: false,
    provider: 'local',
    hasApiKey: false,
    hasGeminiKey: false,
    localAi: { ready: false },
    model: '',
    catalogCount: 0,
  },
  activeTab: 'upload',
  currentImage: null, // { dataUrl, base64, mimeType, width, height, bytes, sampleSlug? }
  blurMetrics: null,
  lastResult: null,
  busy: false,
};

// DOM references
const els = {
  statusBadge: document.getElementById('server-status-badge'),
  statusDot: document.getElementById('server-status-dot'),
  statusText: document.getElementById('server-status-text'),
  offlineBanner: document.getElementById('offline-banner'),

  // Catalog search
  catalogInput: document.getElementById('catalog-search-input'),
  catalogResults: document.getElementById('catalog-search-results'),
  catalogCountLabel: document.getElementById('catalog-count-label'),

  // Tabs
  tabUpload: document.getElementById('tab-upload'),
  tabCamera: document.getElementById('tab-camera'),
  panelUpload: document.getElementById('panel-upload'),
  panelCamera: document.getElementById('panel-camera'),

  // Upload
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('file-input'),

  // Camera
  videoEl: document.getElementById('camera-video'),
  cameraPlaceholder: document.getElementById('camera-placeholder'),
  btnCameraStart: document.getElementById('btn-camera-start'),
  btnCameraCapture: document.getElementById('btn-camera-capture'),
  btnCameraFlip: document.getElementById('btn-camera-flip'),
  btnCameraStop: document.getElementById('btn-camera-stop'),

  // Preview & Blur Warning
  previewStage: document.getElementById('preview-stage'),
  previewImg: document.getElementById('preview-img'),
  previewMeta: document.getElementById('preview-meta'),
  blurWarning: document.getElementById('blur-warning'),
  blurWarningText: document.getElementById('blur-warning-text'),
  btnBlurRetake: document.getElementById('btn-blur-retake'),
  btnBlurProceed: document.getElementById('btn-blur-proceed'),
  btnAnalyze: document.getElementById('btn-analyze'),
  btnClearPreview: document.getElementById('btn-clear-preview'),
  captureNotice: document.getElementById('capture-notice'),

  // Samples
  sampleButtons: Array.from(document.querySelectorAll('.sample-card[data-sample]')),

  // Result & History
  resultContainer: document.getElementById('result-container'),
  historyList: document.getElementById('history-list'),
  btnClearHistory: document.getElementById('btn-clear-history'),

  // In-browser model progress
  aiProgress: document.getElementById('browser-ai-progress'),
  aiProgressTitle: document.getElementById('browser-ai-progress-title'),
  aiProgressMeta: document.getElementById('browser-ai-progress-meta'),
  aiProgressBar: document.getElementById('browser-ai-progress-bar'),

  // Home Server fallback drawer
  homeSummaryBadge: document.getElementById('home-server-summary-badge'),
  homeUrlInput: document.getElementById('home-server-url'),
  homePasswordInput: document.getElementById('home-server-password'),
  homeRememberCheck: document.getElementById('home-server-remember'),
  btnHomeSave: document.getElementById('btn-home-save'),
  btnHomeTest: document.getElementById('btn-home-test'),
  btnHomeClear: document.getElementById('btn-home-clear'),
  homeStatusMsg: document.getElementById('home-server-status'),
};

const camera = new CameraController(els.videoEl);

function showNotice(message, type = 'info') {
  if (!message) {
    els.captureNotice.hidden = true;
    els.captureNotice.textContent = '';
    els.captureNotice.className = 'notice';
    return;
  }
  els.captureNotice.hidden = false;
  els.captureNotice.textContent = message;
  els.captureNotice.className = `notice ${type}`;
}

function hasReadyServerBackend() {
  if (!state.health.ok || state.health.offline) return false;
  const provider = state.health.provider || 'local';
  const localReady = Boolean(state.health.localAi?.ready);
  const hasGemini = Boolean(state.health.hasGeminiKey ?? state.health.hasApiKey);
  if (provider === 'local') return localReady;
  if (provider === 'hybrid') return localReady || hasGemini;
  if (provider === 'gemini') return hasGemini;
  return false;
}

function shouldUseBrowserAi() {
  return !hasReadyServerBackend();
}

function updateModelProgressUi(progress) {
  if (!els.aiProgress || !progress) return;
  els.aiProgress.hidden = false;
  const pct = Math.max(0, Math.min(100, Number(progress.percent) || 0));
  if (els.aiProgressBar) els.aiProgressBar.style.width = `${pct}%`;

  if (progress.phase === 'cached') {
    if (els.aiProgressTitle) els.aiProgressTitle.textContent = 'AI Trình duyệt sẵn sàng';
    if (els.aiProgressMeta) els.aiProgressMeta.textContent = 'Đã lưu bộ nhớ đệm — lần sau tức thì';
  } else if (progress.phase === 'download') {
    if (els.aiProgressTitle) els.aiProgressTitle.textContent = 'Đang tải mô hình AI...';
    const loaded = progress.loadedMB ?? '0.0';
    const total = progress.totalMB ?? '?';
    if (els.aiProgressMeta) els.aiProgressMeta.textContent = `${loaded} / ${total} MB (${pct}%)`;
  } else if (progress.phase === 'init') {
    if (els.aiProgressTitle) els.aiProgressTitle.textContent = 'Đang khởi tạo WebGPU / WASM...';
    if (els.aiProgressMeta) els.aiProgressMeta.textContent = `${pct}%`;
  } else if (progress.message && els.aiProgressTitle) {
    els.aiProgressTitle.textContent = progress.message;
    if (els.aiProgressMeta) els.aiProgressMeta.textContent = '';
  }
}

function syncHomeDrawerUi() {
  const cfg = getHomeServerConfig();
  const configured = isHomeServerConfigured(cfg);
  if (els.homeSummaryBadge) {
    els.homeSummaryBadge.textContent = configured ? 'Đã bật' : 'Tắt';
    els.homeSummaryBadge.classList.toggle('configured', configured);
  }
  if (els.homeUrlInput && !els.homeUrlInput.value && cfg.url) {
    els.homeUrlInput.value = cfg.url;
  }
  if (els.homeRememberCheck) {
    els.homeRememberCheck.checked = Boolean(cfg.rememberInSession);
  }
}

function setHomeStatus(message, type = '') {
  if (!els.homeStatusMsg) return;
  if (!message) {
    els.homeStatusMsg.hidden = true;
    els.homeStatusMsg.textContent = '';
    els.homeStatusMsg.className = 'home-status-msg';
    return;
  }
  els.homeStatusMsg.hidden = false;
  els.homeStatusMsg.textContent = message;
  els.homeStatusMsg.className = type ? `home-status-msg ${type}` : 'home-status-msg';
}

function updateOnlineStatus() {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const provider = state.health.provider || 'local';
  const localReady = Boolean(state.health.localAi?.ready);
  const hasGemini = Boolean(state.health.hasGeminiKey ?? state.health.hasApiKey);
  const browserStatus = getBrowserAiStatus();

  els.offlineBanner.hidden = !isOffline;
  if (isOffline) {
    els.statusDot.className = browserStatus.cached ? 'status-dot live' : 'status-dot warn';
    els.statusText.textContent = browserStatus.cached
      ? 'Ngoại tuyến · AI Trình duyệt sẵn sàng'
      : 'Ngoại tuyến · Danh mục sẵn sàng';
  } else if (provider === 'local' && localReady) {
    els.statusDot.className = 'status-dot live';
    els.statusText.textContent = 'Local AI sẵn sàng';
  } else if (provider === 'hybrid' && (localReady || hasGemini)) {
    els.statusDot.className = 'status-dot live';
    els.statusText.textContent = localReady ? 'Local AI sẵn sàng' : 'AI Live sẵn sàng';
  } else if (provider === 'gemini' && hasGemini) {
    els.statusDot.className = 'status-dot live';
    els.statusText.textContent = 'AI Live sẵn sàng';
  } else if (browserStatus.provider === 'browser-webgpu') {
    els.statusDot.className = 'status-dot live';
    els.statusText.textContent = 'AI Trình duyệt · WebGPU';
  } else if (browserStatus.provider === 'browser-wasm') {
    els.statusDot.className = 'status-dot live';
    els.statusText.textContent = 'AI Trình duyệt · WASM';
  } else if (shouldUseBrowserAi()) {
    els.statusDot.className = 'status-dot ready';
    els.statusText.textContent = 'AI Trình duyệt sẵn sàng';
  } else {
    els.statusDot.className = 'status-dot ready';
    els.statusText.textContent = 'Chế độ Danh mục / Mẫu';
  }
}

function switchTab(tab) {
  state.activeTab = tab;
  const isUpload = tab === 'upload';
  els.tabUpload.setAttribute('aria-selected', String(isUpload));
  els.tabCamera.setAttribute('aria-selected', String(!isUpload));
  els.panelUpload.hidden = !isUpload;
  els.panelCamera.hidden = isUpload;

  if (isUpload && camera.active) {
    camera.stop();
    syncCameraButtons();
  }
}

function syncCameraButtons() {
  const active = camera.active;
  els.cameraPlaceholder.hidden = active;
  els.btnCameraStart.hidden = active;
  els.btnCameraCapture.hidden = !active;
  els.btnCameraFlip.hidden = !active;
  els.btnCameraStop.hidden = !active;
}

function setSampleHighlight(activeSlug) {
  for (const btn of els.sampleButtons) {
    const isCurrent = btn.dataset.sample === activeSlug;
    btn.setAttribute('aria-current', isCurrent ? 'true' : 'false');
  }
}

function clearPreview() {
  state.currentImage = null;
  state.blurMetrics = null;
  els.previewStage.hidden = true;
  els.blurWarning.hidden = true;
  els.previewImg.removeAttribute('src');
  els.fileInput.value = '';
  setSampleHighlight('');
  showNotice('');
}

async function handlePreparedImage(imgData, { autoAnalyze = false, sampleSlug = '' } = {}) {
  state.currentImage = { ...imgData, sampleSlug };
  els.previewImg.src = imgData.dataUrl;
  const enhancedTag = imgData.lowLightEnhanced ? ' · Đã tăng sáng nhẹ' : '';
  els.previewMeta.textContent = `${imgData.width}×${imgData.height}px · ${formatBytes(imgData.bytes)} · Đã xóa EXIF/GPS${enhancedTag}`;
  els.previewStage.hidden = false;
  showNotice('');

  // Run Hard Case 1: Blur / Dark check (use raw pre-lift metrics when available so dark photos still show soft warning)
  let metrics = imgData.precheckMetrics || { blurScore: 100, brightness: 128, isBlurry: false, isTooDark: false };
  if (!imgData.precheckMetrics) {
    try {
      metrics = await analyzeImageBlur(imgData.dataUrl);
    } catch {
      // Non-fatal fallback
    }
  }
  state.blurMetrics = metrics;

  const hasQualityWarning = metrics.isBlurry || metrics.isTooDark;
  if (hasQualityWarning && !sampleSlug) {
    const reasons = [];
    if (metrics.isBlurry) reasons.push(`ảnh hơi mờ (độ nét ${metrics.blurScore})`);
    if (metrics.isTooDark) reasons.push(`thiếu sáng (độ sáng ${metrics.brightness})`);
    const liftHint = imgData.lowLightEnhanced ? ' Ảnh gửi AI đã được tăng sáng nhẹ tự động.' : '';
    els.blurWarningText.textContent = `Cảnh báo chất lượng ảnh: ${reasons.join(' và ')}.${liftHint} Nên chụp lại gần hơn, đủ sáng để AI nhận diện chính xác hơn.`;
    els.blurWarning.hidden = false;
    // Do NOT auto-analyze when blurry/dark; wait for user confirmation
    return;
  }

  els.blurWarning.hidden = true;
  if (autoAnalyze) {
    await runAnalysis();
  }
}

async function handleFileSelection(file) {
  if (!file) return;
  if (!file.type || !file.type.startsWith('image/')) {
    showNotice('Vui lòng chọn tệp hình ảnh hợp lệ (JPEG, PNG, WebP, GIF).', 'error');
    return;
  }
  try {
    showNotice('Đang nén ảnh tối đa 896px và xóa EXIF/GPS...', 'info');
    const compressed = await compressImageSource(file);
    setSampleHighlight('');
    await handlePreparedImage(compressed, { autoAnalyze: false });
  } catch (err) {
    showNotice(err?.message || 'Không thể xử lý ảnh này.', 'error');
  }
}

async function selectDishBySlug(slug, { previewSrc = '' } = {}) {
  if (!slug || state.busy) return;
  state.busy = true;
  renderLoadingSkeleton(els.resultContainer, 'Đang tải thông tin món ăn...');
  showNotice('');

  try {
    const data = await fetchDishBySlug(slug);
    const result = dishToAnalysisResult(data.dish, data.similarDishes);
    const thumb = previewSrc || data.dish.sampleImage || SAMPLE_ASSETS[slug]?.src || '';

    state.lastResult = result;
    renderResultWithHandlers({
      result,
      grounding: null,
      mode: 'catalog',
      canReanalyze: false,
    });

    const updated = saveHistoryItem({
      result,
      grounding: null,
      mode: 'catalog',
      thumbnail: thumb,
    });
    renderHistory(updated);
  } catch (err) {
    renderErrorState(els.resultContainer, err?.message || 'Không tìm thấy món ăn trong danh mục.');
  } finally {
    state.busy = false;
  }
}

async function handleSampleClick(slug) {
  const sample = SAMPLE_ASSETS[slug];
  if (!sample) return;

  setSampleHighlight(slug);
  els.previewImg.src = sample.src;
  els.previewMeta.textContent = `Ảnh mẫu: ${sample.label}`;
  els.previewStage.hidden = false;
  els.blurWarning.hidden = true;

  // In Demo/Offline mode OR when neither Local AI nor Gemini is ready, load directly via fetchDishBySlug (0 errors online & offline!)
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const provider = state.health.provider || 'local';
  const localReady = Boolean(state.health.localAi?.ready);
  const hasGemini = Boolean(state.health.hasGeminiKey ?? state.health.hasApiKey);
  const aiReady =
    localReady ||
    (provider === 'gemini' && hasGemini) ||
    (provider === 'hybrid' && hasGemini);
  if (isOffline || !aiReady) {
    state.currentImage = { dataUrl: sample.src, sampleSlug: slug, width: 800, height: 600, bytes: 0 };
    await selectDishBySlug(slug, { previewSrc: sample.src });
    return;
  }

  // If AI Live is configured, compress sample asset and analyze (falling back to catalog on error)
  try {
    const compressed = await compressImageSource(sample.src);
    await handlePreparedImage(compressed, { autoAnalyze: true, sampleSlug: slug });
  } catch {
    await selectDishBySlug(slug, { previewSrc: sample.src });
  }
}

async function runAnalysis({ useGrounding = false, userHint = '', forceHome = false } = {}) {
  if (!state.currentImage || state.busy) return;

  // If preview is only a sample slug without base64 (e.g., offline sample), load via catalog
  if (!state.currentImage.base64 && state.currentImage.sampleSlug) {
    await selectDishBySlug(state.currentImage.sampleSlug, {
      previewSrc: state.currentImage.dataUrl,
    });
    return;
  }

  // Guard pure local / browser mode against accidental grounding calls (Gemini OFF by default)
  const provider = state.health.provider || 'local';
  const hasGemini = Boolean(state.health.hasGeminiKey ?? state.health.hasApiKey);
  if (useGrounding && !(hasGemini && (provider === 'gemini' || provider === 'hybrid'))) {
    showNotice('Tra cứu Google Search chỉ khả dụng khi bật Gemini/Hybrid có GEMINI_API_KEY.', 'info');
    return;
  }

  state.busy = true;
  els.btnAnalyze.disabled = true;
  if (els.btnBlurProceed) els.btnBlurProceed.disabled = true;
  els.blurWarning.hidden = true;

  const useBrowserPrimary = shouldUseBrowserAi() || forceHome;
  const stage1Msg = forceHome
    ? 'Đang hỏi máy ở nhà (mạnh hơn)...'
    : useGrounding
      ? 'Bước 1/3: Tối ưu ảnh & chuẩn bị tra cứu Google Search...'
      : userHint
        ? 'Bước 1/3: Tối ưu ảnh & áp dụng gợi ý của bạn...'
        : useBrowserPrimary
          ? 'Bước 1/3: Chuẩn bị ảnh cho AI Trình duyệt...'
          : 'Bước 1/3: Tối ưu ảnh & độ sáng...';
  renderLoadingSkeleton(els.resultContainer, stage1Msg, 1);

  const stage2Timer = setTimeout(() => {
    if (state.busy) updateLoadingStage(els.resultContainer, 2);
  }, 320);
  const stage3Timer = setTimeout(() => {
    if (state.busy) updateLoadingStage(els.resultContainer, 3);
  }, 2000);

  try {
    let response;
    if (useBrowserPrimary) {
      const catalog = await loadOfflineCatalog();
      if (forceHome && state.lastResult && isHomeServerConfigured()) {
        response = await analyzeWithHybridFallback({
          browserResponse: {
            ok: true,
            mode: 'browser',
            provider: state.lastResult.provider || 'browser-wasm',
            model: state.lastResult.model || 'browser-onnx',
            latencyMs: 0,
            result: state.lastResult,
          },
          imageBase64: state.currentImage.base64,
          mimeType: state.currentImage.mimeType,
          userHint,
          catalog,
          forceHome: true,
        });
      } else {
        const browserResp = await analyzeInBrowser({
          dataUrl: state.currentImage.dataUrl,
          base64: state.currentImage.base64,
          mimeType: state.currentImage.mimeType,
          catalog,
          onProgress: updateModelProgressUi,
        });
        updateOnlineStatus();

        // Automatically consult Home Server ONLY when user configured it AND result is uncertain
        response = await analyzeWithHybridFallback({
          browserResponse: browserResp,
          imageBase64: state.currentImage.base64,
          mimeType: state.currentImage.mimeType,
          userHint,
          catalog,
        });
      }
    } else {
      response = await analyzeImage({
        base64: state.currentImage.base64,
        mimeType: state.currentImage.mimeType,
        useGrounding,
        userHint,
        sampleSlug: state.currentImage.sampleSlug || '',
      });
    }

    clearTimeout(stage2Timer);
    clearTimeout(stage3Timer);
    updateLoadingStage(els.resultContainer, 3);

    const result = response.result;
    const grounding = response.grounding || null;
    state.lastResult = result;

    renderResultWithHandlers({
      result,
      grounding,
      mode: response.mode || 'live',
      provider: response.provider || result?.provider || '',
      model: response.model || '',
      latencyMs: response.latencyMs || 0,
      cached: Boolean(response.cached),
      fallbackReason: response.fallbackReason || '',
      canReanalyze: Boolean(state.currentImage?.base64),
    });

    // Save to history ONLY if isFood === true
    if (result && result.isFood !== false) {
      const thumb = state.currentImage.sampleSlug
        ? SAMPLE_ASSETS[state.currentImage.sampleSlug]?.src || ''
        : await createHistoryThumbnail(state.currentImage.dataUrl);
      const updated = saveHistoryItem({
        result,
        grounding,
        mode: response.mode || 'live',
        thumbnail: thumb,
      });
      renderHistory(updated);
    }
  } catch (err) {
    renderErrorState(
      els.resultContainer,
      err?.message || 'Không thể phân tích ảnh lúc này.',
      () => runAnalysis({ useGrounding, userHint, forceHome }),
      {
        retryAfterSec: Number(err?.retryAfterSec) || 0,
        retryable: err?.retryable !== false,
      }
    );
  } finally {
    clearTimeout(stage2Timer);
    clearTimeout(stage3Timer);
    state.busy = false;
    els.btnAnalyze.disabled = false;
    if (els.btnBlurProceed) els.btnBlurProceed.disabled = false;
  }
}

function renderResultWithHandlers(opts) {
  const provider = state.health.provider || 'local';
  const hasGemini = Boolean(state.health.hasGeminiKey ?? state.health.hasApiKey);
  const canUseGrounding = hasGemini && (provider === 'gemini' || provider === 'hybrid');
  const canAskHome = isHomeServerConfigured() && Boolean(state.currentImage?.base64);

  renderAnalysisResult(els.resultContainer, {
    ...opts,
    onSelectSlug: (slug) => selectDishBySlug(slug),
    onReanalyzeWithHint: (hint) => runAnalysis({ useGrounding: false, userHint: hint }),
    onGroundingSearch: canUseGrounding ? () => runAnalysis({ useGrounding: true }) : undefined,
    onAskHomeServer: canAskHome ? () => runAnalysis({ forceHome: true }) : undefined,
    onResetInput: () => {
      clearPreview();
      renderEmptyState(els.resultContainer);
    },
    onQuickCorrect: ({ openFeedback }) => {
      if (els.catalogInput) {
        els.catalogInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => els.catalogInput.focus(), 180);
      } else if (typeof openFeedback === 'function') {
        openFeedback();
      }
    },
    onSubmitFeedback: (payload) =>
      submitFeedback({
        ...payload,
        imageBase64: state.currentImage?.base64 || '',
      }),
  });
}

// Catalog Search
let searchTimer = null;
async function updateCatalogSearch(query) {
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    els.catalogResults.hidden = true;
    while (els.catalogResults.firstChild) {
      els.catalogResults.removeChild(els.catalogResults.firstChild);
    }
    return;
  }

  const data = await fetchDishes(trimmed);
  while (els.catalogResults.firstChild) {
    els.catalogResults.removeChild(els.catalogResults.firstChild);
  }

  if (!data.dishes.length) {
    const empty = document.createElement('div');
    empty.className = 'catalog-empty';
    empty.textContent = `Không tìm thấy món phù hợp với "${trimmed}".`;
    els.catalogResults.appendChild(empty);
    els.catalogResults.hidden = false;
    return;
  }

  for (const dish of data.dishes.slice(0, 8)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'catalog-item';

    const left = document.createElement('div');
    left.className = 'catalog-item-main';
    const title = document.createElement('strong');
    title.textContent = dish.nameVi;
    const sub = document.createElement('span');
    sub.textContent = [dish.nameEn, dish.region].filter(Boolean).join(' · ');
    left.append(title, sub);

    const kcal = document.createElement('span');
    kcal.className = 'catalog-item-kcal';
    kcal.textContent = dish.calories ? `${dish.calories} kcal` : '';

    btn.append(left, kcal);
    btn.addEventListener('click', () => {
      els.catalogResults.hidden = true;
      els.catalogInput.value = dish.nameVi;
      selectDishBySlug(dish.slug);
    });
    els.catalogResults.appendChild(btn);
  }

  els.catalogResults.hidden = false;
}

// History rendering (pure DOM APIs)
function renderHistory(items) {
  while (els.historyList.firstChild) {
    els.historyList.removeChild(els.historyList.firstChild);
  }

  if (!items || items.length === 0) {
    els.btnClearHistory.hidden = true;
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = 'Chưa có lịch sử nhận diện. Các món ăn bạn xem hoặc phân tích sẽ xuất hiện tại đây.';
    els.historyList.appendChild(empty);
    return;
  }

  els.btnClearHistory.hidden = false;
  const grid = document.createElement('div');
  grid.className = 'history-grid';

  for (const item of items) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'history-card';

    if (item.thumbnail) {
      const img = document.createElement('img');
      img.src = item.thumbnail;
      img.alt = item.result?.dishName || 'Món ăn';
      img.loading = 'lazy';
      card.appendChild(img);
    }

    const body = document.createElement('div');
    body.className = 'history-card-body';
    const name = document.createElement('strong');
    name.textContent = item.result?.dishName || 'Món ăn';
    const meta = document.createElement('span');
    const kcal = item.result?.calories ? `${item.result.calories} kcal` : '';
    const dateStr = item.timestamp
      ? new Date(item.timestamp).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
      : '';
    meta.textContent = [kcal, dateStr].filter(Boolean).join(' · ');

    body.append(name, meta);
    card.appendChild(body);

    card.addEventListener('click', () => {
      renderResultWithHandlers({
        result: item.result,
        grounding: item.grounding || null,
        mode: item.mode || 'catalog',
        canReanalyze: false,
      });
      els.resultContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    grid.appendChild(card);
  }

  els.historyList.appendChild(grid);
}

// Wire events
function bindEvents() {
  els.tabUpload.addEventListener('click', () => switchTab('upload'));
  els.tabCamera.addEventListener('click', () => switchTab('camera'));

  // Dropzone & file input
  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelection(file);
  });

  els.dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropzone.classList.add('drag-over');
  });
  els.dropzone.addEventListener('dragleave', () => {
    els.dropzone.classList.remove('drag-over');
  });
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFileSelection(file);
  });

  // Global Ctrl+V paste image
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          switchTab('upload');
          handleFileSelection(file);
          break;
        }
      }
    }
  });

  // Camera controls
  els.btnCameraStart.addEventListener('click', async () => {
    showNotice('');
    try {
      await camera.start();
      syncCameraButtons();
    } catch (err) {
      showNotice(err?.message || 'Không thể bật camera.', 'error');
    }
  });

  els.btnCameraFlip.addEventListener('click', async () => {
    try {
      await camera.flip();
      syncCameraButtons();
    } catch (err) {
      showNotice(err?.message || 'Không thể đổi camera.', 'error');
    }
  });

  els.btnCameraStop.addEventListener('click', () => {
    camera.stop();
    syncCameraButtons();
  });

  els.btnCameraCapture.addEventListener('click', async () => {
    try {
      const captured = await camera.capture();
      camera.stop();
      syncCameraButtons();
      setSampleHighlight('');
      await handlePreparedImage(captured, { autoAnalyze: false });
    } catch (err) {
      showNotice(err?.message || 'Không thể chụp ảnh từ camera.', 'error');
    }
  });

  // Preview & Blur Warning controls
  els.btnAnalyze.addEventListener('click', () => runAnalysis());
  els.btnClearPreview.addEventListener('click', () => clearPreview());
  els.btnBlurRetake.addEventListener('click', () => {
    clearPreview();
    if (state.activeTab === 'upload') {
      els.fileInput.click();
    } else {
      els.btnCameraStart.click();
    }
  });
  els.btnBlurProceed.addEventListener('click', () => runAnalysis());

  // Sample cards
  for (const btn of els.sampleButtons) {
    btn.addEventListener('click', () => {
      const slug = btn.dataset.sample;
      if (slug) handleSampleClick(slug);
    });
  }

  // Catalog search
  els.catalogInput.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => updateCatalogSearch(e.target.value), 160);
  });
  document.addEventListener('click', (e) => {
    if (
      !els.catalogResults.contains(e.target) &&
      e.target !== els.catalogInput
    ) {
      els.catalogResults.hidden = true;
    }
  });

  // History clear
  els.btnClearHistory.addEventListener('click', () => {
    renderHistory(clearHistory());
  });

  // Home Server fallback drawer events
  if (els.btnHomeSave) {
    els.btnHomeSave.addEventListener('click', () => {
      const saved = setHomeServerConfig({
        url: els.homeUrlInput?.value || '',
        password: els.homePasswordInput?.value || '',
        rememberInSession: Boolean(els.homeRememberCheck?.checked),
      });
      syncHomeDrawerUi();
      if (saved.url && saved.password) {
        setHomeStatus(
          saved.rememberInSession
            ? 'Đã lưu cấu hình trong phiên tab này (sessionStorage).'
            : 'Đã lưu cấu hình trong bộ nhớ RAM (xóa khi tải lại trang).',
          'ok'
        );
      } else {
        setHomeStatus('Vui lòng nhập đầy đủ URL hợp lệ và mật khẩu.', 'error');
      }
    });
  }

  if (els.btnHomeTest) {
    els.btnHomeTest.addEventListener('click', async () => {
      const url = els.homeUrlInput?.value || getHomeServerConfig().url;
      setHomeStatus('Đang kiểm tra kết nối máy ở nhà...');
      els.btnHomeTest.disabled = true;
      try {
        const res = await checkHomeServerHealth({ url });
        if (res.ok && res.ready) {
          setHomeStatus(`Kết nối thành công · ${res.model || res.backend || 'sẵn sàng'}`, 'ok');
        } else if (res.ok) {
          setHomeStatus('Đã kết nối máy ở nhà nhưng mô hình đang khởi động.', '');
        } else {
          setHomeStatus(res.error || 'Không thể kết nối máy ở nhà.', 'error');
        }
      } finally {
        els.btnHomeTest.disabled = false;
      }
    });
  }

  if (els.btnHomeClear) {
    els.btnHomeClear.addEventListener('click', () => {
      clearHomeServerConfig();
      if (els.homeUrlInput) els.homeUrlInput.value = '';
      if (els.homePasswordInput) els.homePasswordInput.value = '';
      if (els.homeRememberCheck) els.homeRememberCheck.checked = false;
      syncHomeDrawerUi();
      setHomeStatus('Đã xóa cấu hình máy ở nhà.', '');
    });
  }

  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) syncCameraButtons();
    else setTimeout(syncCameraButtons, 0);
  });
  window.addEventListener('pagehide', () => {
    syncCameraButtons();
  });

  // PWA install prompt & fallback guide dialog
  let deferredInstallPrompt = null;
  const installBtn = document.getElementById('btn-install-app');
  const installDialog = document.getElementById('install-dialog');
  const installCloseBtn = document.getElementById('btn-install-close');
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;

  if (installBtn) {
    if (isStandalone) {
      installBtn.hidden = true;
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      installBtn.hidden = false;
    });
    installBtn.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        installBtn.hidden = true;
      } else if (installDialog && typeof installDialog.showModal === 'function') {
        installDialog.showModal();
      }
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      installBtn.hidden = true;
      if (installDialog?.open) installDialog.close();
    });
  }
  if (installCloseBtn && installDialog) {
    installCloseBtn.addEventListener('click', () => installDialog.close());
    installDialog.addEventListener('click', (e) => {
      if (e.target === installDialog) installDialog.close();
    });
  }
}

async function init() {
  bindEvents();
  syncHomeDrawerUi();
  renderEmptyState(els.resultContainer);
  renderHistory(loadHistory());

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  state.health = await fetchHealth();
  if (state.health.catalogCount > 0 && els.catalogCountLabel) {
    els.catalogCountLabel.textContent = `${state.health.catalogCount} món sẵn sàng ngoại tuyến`;
  }
  updateOnlineStatus();

  // Poll /api/health briefly while Local AI warms up so status flips green automatically
  if (state.health.ok && (state.health.provider || 'local') !== 'gemini' && !state.health.localAi?.ready) {
    let attempts = 0;
    const pollId = setInterval(async () => {
      attempts += 1;
      if (attempts > 15 || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        clearInterval(pollId);
        return;
      }
      const next = await fetchHealth();
      state.health = next;
      updateOnlineStatus();
      if (next.offline || next.localAi?.ready || (next.provider || 'local') === 'gemini') {
        clearInterval(pollId);
      }
    }, 2000);
  }
}

init();

/**
 * Blur & brightness pre-check using center-60% crop grayscale + 3x3 Laplacian variance.
 * Pure `computeBlurMetricsFromRgba` works in both Node.js (unit tests) and browser.
 */

export const BLUR_THRESHOLD = 45;
export const DARK_THRESHOLD = 45;

/**
 * Compute sharpness (Laplacian variance) and mean luminance on the center 60% of an RGBA buffer.
 * @param {Uint8ClampedArray | Uint8Array | number[]} rgba
 * @param {number} width
 * @param {number} height
 * @returns {{ blurScore: number, brightness: number, isBlurry: boolean, isTooDark: boolean }}
 */
export function computeBlurMetricsFromRgba(rgba, width, height) {
  const w = Math.floor(Number(width) || 0);
  const h = Math.floor(Number(height) || 0);

  if (!rgba || w < 3 || h < 3 || rgba.length < w * h * 4) {
    return {
      blurScore: 0,
      brightness: 0,
      isBlurry: true,
      isTooDark: true,
    };
  }

  // Center 60% crop (from 20% to 80% on each axis), guaranteeing at least 3x3 pixels
  let x0 = Math.floor(w * 0.2);
  let x1 = Math.ceil(w * 0.8);
  let y0 = Math.floor(h * 0.2);
  let y1 = Math.ceil(h * 0.8);

  if (x1 - x0 < 3) {
    x0 = 0;
    x1 = w;
  }
  if (y1 - y0 < 3) {
    y0 = 0;
    y1 = h;
  }

  const cw = x1 - x0;
  const ch = y1 - y0;
  const gray = new Float32Array(cw * ch);

  let lumSum = 0;
  for (let y = 0; y < ch; y++) {
    const srcRow = (y0 + y) * w;
    const dstRow = y * cw;
    for (let x = 0; x < cw; x++) {
      const idx = (srcRow + (x0 + x)) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      gray[dstRow + x] = lum;
      lumSum += lum;
    }
  }

  const brightness = lumSum / (cw * ch);

  // Discrete 3x3 Laplacian kernel: [0, 1, 0; 1, -4, 1; 0, 1, 0]
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;

  for (let y = 1; y < ch - 1; y++) {
    const row = y * cw;
    for (let x = 1; x < cw - 1; x++) {
      const c = row + x;
      const lap =
        gray[c - cw] +
        gray[c + cw] +
        gray[c - 1] +
        gray[c + 1] -
        4 * gray[c];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }

  const mean = count > 0 ? lapSum / count : 0;
  const variance = count > 0 ? Math.max(0, lapSqSum / count - mean * mean) : 0;

  const blurScore = Math.round(variance * 10) / 10;
  const roundedBrightness = Math.round(brightness * 10) / 10;

  return {
    blurScore,
    brightness: roundedBrightness,
    isBlurry: blurScore < BLUR_THRESHOLD,
    isTooDark: roundedBrightness < DARK_THRESHOLD,
  };
}

/**
 * Browser helper: load a data URL, resize to max 320px width on an offscreen canvas,
 * and compute blur + brightness metrics.
 * @param {string} dataUrl
 * @returns {Promise<{ blurScore: number, brightness: number, isBlurry: boolean, isTooDark: boolean }>}
 */
export async function analyzeImageBlur(dataUrl) {
  if (typeof document === 'undefined' || !dataUrl) {
    return { blurScore: 100, brightness: 128, isBlurry: false, isTooDark: false };
  }

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Không thể đọc ảnh để kiểm tra độ nét.'));
    el.src = dataUrl;
  });

  const naturalW = img.naturalWidth || img.width || 1;
  const naturalH = img.naturalHeight || img.height || 1;
  const scale = naturalW > 320 ? 320 / naturalW : 1;
  const targetW = Math.max(3, Math.round(naturalW * scale));
  const targetH = Math.max(3, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { blurScore: 100, brightness: 128, isBlurry: false, isTooDark: false };
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);
  const { data } = ctx.getImageData(0, 0, targetW, targetH);
  return computeBlurMetricsFromRgba(data, targetW, targetH);
}

/**
 * Blur & brightness pre-check using center-60% crop grayscale + 3x3 Laplacian variance.
 * Pure `computeBlurMetricsFromRgba` works in both Node.js (unit tests) and browser.
 */

export const BLUR_THRESHOLD = 45;
export const DARK_THRESHOLD = 45;

/**
 * Pure low-light gamma lift helper for RGBA buffers.
 * When `brightness < DARK_THRESHOLD`, lifts shadow detail gently via a 256-entry LUT
 * without mutating the input array. Leaves normal-brightness buffers untouched.
 *
 * @param {Uint8ClampedArray | Uint8Array | number[]} rgba
 * @param {number} brightness - Mean luminance (0..255)
 * @returns {{ data: Uint8ClampedArray, applied: boolean, gamma: number }}
 */
export function enhanceLowLightRgba(rgba, brightness) {
  const lum = Number(brightness);
  if (!rgba || rgba.length < 4 || !Number.isFinite(lum) || lum >= DARK_THRESHOLD) {
    return {
      data: rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba || 0),
      applied: false,
      gamma: 1,
    };
  }

  // Darker images get a slightly stronger lift (gamma 0.45..0.82)
  const clampedLum = Math.max(8, lum);
  const gamma = Math.round(Math.max(0.45, Math.min(0.82, (clampedLum / DARK_THRESHOLD) * 0.85)) * 100) / 100;

  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.round(255 * Math.pow(i / 255, gamma));
  }

  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = lut[rgba[i]];
    out[i + 1] = lut[rgba[i + 1]];
    out[i + 2] = lut[rgba[i + 2]];
    out[i + 3] = rgba[i + 3];
  }

  return { data: out, applied: true, gamma };
}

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

/**
 * Client-side image compression via Canvas.
 * Resizes to <= 1024px max edge, JPEG quality 0.78, and strips all EXIF/GPS metadata.
 */

export const MAX_IMAGE_EDGE = 1024;
export const JPEG_QUALITY = 0.78;

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã tệp ảnh. Hãy chọn ảnh JPEG, PNG hoặc WebP hợp lệ.'));
    img.src = src;
  });
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh.'));
    reader.readAsDataURL(blob);
  });
}

function estimateBase64Bytes(base64) {
  const clean = String(base64 || '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/**
 * Compress a File, Blob, HTMLImageElement, HTMLVideoElement, or dataUrl/URL string
 * into <= 1024px JPEG (quality 0.78) with EXIF/GPS stripped.
 */
export async function compressImageSource(
  source,
  { maxEdge = MAX_IMAGE_EDGE, quality = JPEG_QUALITY, mirror = false } = {}
) {
  let drawable = null;
  let naturalW = 0;
  let naturalH = 0;

  if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    drawable = source;
    naturalW = source.videoWidth || 1280;
    naturalH = source.videoHeight || 720;
  } else if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    drawable = source;
    naturalW = source.naturalWidth || source.width;
    naturalH = source.naturalHeight || source.height;
  } else if (typeof Blob !== 'undefined' && source instanceof Blob) {
    const rawDataUrl = await readBlobAsDataUrl(source);
    drawable = await loadImageElement(rawDataUrl);
    naturalW = drawable.naturalWidth || drawable.width;
    naturalH = drawable.naturalHeight || drawable.height;
  } else if (typeof source === 'string' && source.trim()) {
    drawable = await loadImageElement(source);
    naturalW = drawable.naturalWidth || drawable.width;
    naturalH = drawable.naturalHeight || drawable.height;
  } else {
    throw new Error('Nguồn ảnh không hợp lệ.');
  }

  if (!naturalW || !naturalH) {
    throw new Error('Không xác định được kích thước ảnh.');
  }

  const longest = Math.max(naturalW, naturalH);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');
  }

  // White background avoids dark artifacts when converting transparent PNGs to JPEG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  if (mirror) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(drawable, 0, 0, width, height);

  const mimeType = 'image/jpeg';
  const dataUrl = canvas.toDataURL(mimeType, quality);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const bytes = estimateBase64Bytes(base64);

  return {
    dataUrl,
    base64,
    mimeType,
    width,
    height,
    bytes,
  };
}

/**
 * Create a tiny thumbnail (<= 220px) for localStorage history so storage stays fast & compact.
 */
export async function createHistoryThumbnail(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return dataUrl || '';
  try {
    const thumb = await compressImageSource(dataUrl, { maxEdge: 220, quality: 0.65 });
    return thumb.dataUrl;
  } catch {
    return '';
  }
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} KB`;
  return `${Math.round((n / (1024 * 1024)) * 100) / 100} MB`;
}

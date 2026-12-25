import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BLUR_THRESHOLD,
  DARK_THRESHOLD,
  computeBlurMetricsFromRgba,
} from '../public/js/blur-check.js';

function makeSolidBuffer(width, height, r, g, b) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = 255;
  }
  return buf;
}

function makeCheckerboardBuffer(width, height, blockSize = 1) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isLight = (Math.floor(x / blockSize) + Math.floor(y / blockSize)) % 2 === 0;
      const val = isLight ? 240 : 20;
      const idx = (y * width + x) * 4;
      buf[idx] = val;
      buf[idx + 1] = val;
      buf[idx + 2] = val;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe('computeBlurMetricsFromRgba', () => {
  it('detects sharp synthetic checkerboard image as not blurry and not dark', () => {
    const rgba = makeCheckerboardBuffer(64, 64, 1);
    const metrics = computeBlurMetricsFromRgba(rgba, 64, 64);

    assert.ok(metrics.blurScore >= BLUR_THRESHOLD, `Expected blurScore >= ${BLUR_THRESHOLD}, got ${metrics.blurScore}`);
    assert.equal(metrics.isBlurry, false);
    assert.equal(metrics.isTooDark, false);
    assert.ok(metrics.brightness > 100);
  });

  it('detects flat uniform gray buffer as blurry (blurScore < 45)', () => {
    const rgba = makeSolidBuffer(64, 64, 128, 128, 128);
    const metrics = computeBlurMetricsFromRgba(rgba, 64, 64);

    assert.ok(metrics.blurScore < BLUR_THRESHOLD, `Expected blurScore < ${BLUR_THRESHOLD}, got ${metrics.blurScore}`);
    assert.equal(metrics.isBlurry, true);
    assert.equal(metrics.isTooDark, false);
    assert.equal(metrics.brightness, 128);
  });

  it('detects very dark buffer as too dark (brightness < 45)', () => {
    const rgba = makeSolidBuffer(64, 64, 15, 15, 15);
    const metrics = computeBlurMetricsFromRgba(rgba, 64, 64);

    assert.ok(metrics.brightness < DARK_THRESHOLD, `Expected brightness < ${DARK_THRESHOLD}, got ${metrics.brightness}`);
    assert.equal(metrics.isTooDark, true);
    assert.equal(metrics.isBlurry, true);
  });

  it('handles invalid or tiny dimensions safely without throwing', () => {
    const metrics = computeBlurMetricsFromRgba(new Uint8ClampedArray(4), 1, 1);
    assert.equal(metrics.isBlurry, true);
    assert.equal(metrics.isTooDark, true);
  });
});

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CameraController } from '../public/js/camera.js';
import { clearHistory, loadHistory, removeHistoryItem, saveHistoryItem } from '../public/js/history.js';
import { loadDotEnv } from '../server/core/config.mjs';
import { handleFeedbackRequest } from '../server/core/feedback.mjs';
import { createRateLimiter } from '../server/core/security.mjs';

const VALID_JPEG_B64 = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(32, 0x42),
]).toString('base64');

function createMockStream() {
  const tracks = [
    {
      stopped: false,
      stop() {
        this.stopped = true;
      },
    },
  ];
  return {
    tracks,
    getTracks() {
      return tracks;
    },
  };
}

function createMockVideo({ width = 640, height = 480, playError = null } = {}) {
  return {
    srcObject: null,
    videoWidth: width,
    videoHeight: height,
    classList: {
      classes: new Set(),
      toggle(name, force) {
        if (force) this.classes.add(name);
        else this.classes.delete(name);
      },
    },
    async play() {
      if (playError) throw playError;
    },
  };
}

function createMockStorage({ quotaAfter = Infinity, initial = {} } = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(k) {
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (v.length > quotaAfter) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      data.set(k, String(v));
    },
    removeItem(k) {
      data.delete(k);
    },
  };
}

describe('CameraController bug regressions', () => {
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');

  function setMockNavigator(nav) {
    Object.defineProperty(globalThis, 'navigator', {
      value: nav,
      configurable: true,
      writable: true,
    });
  }

  afterEach(() => {
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete globalThis.window;
    if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
    else delete globalThis.document;
  });

  it('falls back to { video: true } on OverconstrainedError for desktop webcams', async () => {
    const calls = [];
    const fallbackStream = createMockStream();
    setMockNavigator({
      mediaDevices: {
        async getUserMedia(constraints) {
          calls.push(constraints);
          if (calls.length === 1) {
            const err = new Error('Overconstrained');
            err.name = 'OverconstrainedError';
            throw err;
          }
          return fallbackStream;
        },
      },
    });
    const video = createMockVideo();
    const cam = new CameraController(video);
    await cam.start();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], { video: true, audio: false });
    assert.equal(cam.active, true);
    cam.stop();
  });

  it('does not leak first stream when start() is called twice concurrently', async () => {
    const streams = [];
    const resolvers = [];
    setMockNavigator({
      mediaDevices: {
        getUserMedia() {
          return new Promise((resolve) => {
            const s = createMockStream();
            streams.push(s);
            resolvers.push(() => resolve(s));
          });
        },
      },
    });
    const video = createMockVideo();
    const cam = new CameraController(video);
    const p1 = cam.start();
    const p2 = cam.start();

    // Resolve the second call first, then the stale first call
    resolvers[1]();
    await p2;
    resolvers[0]();
    await p1;

    assert.equal(streams[0].tracks[0].stopped, true, 'stale first stream must be stopped');
    assert.equal(streams[1].tracks[0].stopped, false, 'latest stream stays active');
    assert.equal(cam.stream, streams[1]);
    cam.stop();
    assert.equal(streams[1].tracks[0].stopped, true);
  });

  it('stops acquired stream tracks if video.play() rejects', async () => {
    const stream = createMockStream();
    setMockNavigator({
      mediaDevices: {
        async getUserMedia() {
          return stream;
        },
      },
    });
    const video = createMockVideo({ playError: new Error('AbortError') });
    const cam = new CameraController(video);
    await assert.rejects(() => cam.start());
    assert.equal(stream.tracks[0].stopped, true);
    assert.equal(cam.active, false);
    assert.equal(cam.stream, null);
  });

  it('throws clear error on NotReadableError without blind retry', async () => {
    let calls = 0;
    setMockNavigator({
      mediaDevices: {
        async getUserMedia() {
          calls += 1;
          const err = new Error('Could not start video source');
          err.name = 'NotReadableError';
          throw err;
        },
      },
    });
    const cam = new CameraController(createMockVideo());
    await assert.rejects(() => cam.start(), /ứng dụng khác|đang được sử dụng/i);
    assert.equal(calls, 1);
  });

  it('rejects capture when video has 0 height or width', async () => {
    const cam = new CameraController(createMockVideo({ width: 640, height: 0 }));
    cam.active = true;
    await assert.rejects(() => cam.capture(), /chưa sẵn sàng/i);
  });
});

describe('History localStorage bug regressions', () => {
  const origLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    globalThis.localStorage = createMockStorage();
  });

  afterEach(() => {
    globalThis.localStorage = origLocalStorage;
  });

  it('recovers from corrupted non-array and null entries in localStorage', () => {
    globalThis.localStorage = createMockStorage({
      initial: {
        foodlens_v2_history: JSON.stringify([
          null,
          42,
          { id: 'bad-nonfood', result: { dishName: 'Laptop', isFood: false } },
          { id: 'bad-url', thumbnail: 'javascript:alert(1)', result: { dishName: 'Phở', isFood: true, calories: 450 } },
        ]),
      },
    });
    const items = loadHistory();
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'bad-url');
    assert.equal(items[0].thumbnail, '');
    const afterRemove = removeHistoryItem('bad-url');
    assert.equal(afterRemove.length, 0);
  });

  it('progressively evicts oldest entries on QuotaExceededError and still saves newest dish', () => {
    // Allow ~450 chars so only ~1-2 compact items fit, definitely not 6
    globalThis.localStorage = createMockStorage({ quotaAfter: 450 });
    for (let i = 1; i <= 5; i++) {
      saveHistoryItem({
        result: { dishName: `Món ${i}`, isFood: true, calories: 300 + i },
        thumbnail: 'x'.repeat(200),
      });
    }
    const stored = loadHistory();
    assert.ok(stored.length >= 1, 'newest item must survive quota eviction');
    assert.equal(stored[0].result.dishName, 'Món 5');
    assert.equal(stored[0].thumbnail, '');
    clearHistory();
  });

  it('never stores isFood === false', () => {
    saveHistoryItem({ result: { dishName: 'Bàn phím', isFood: false, calories: 0 } });
    assert.equal(loadHistory().length, 0);
  });
});

describe('Config & Feedback bug regressions', () => {
  it('supports DOTENV_PATH and safely handles missing or directory env paths', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foodlens-env-'));
    try {
      const envFile = path.join(tmpDir, 'custom.env');
      fs.writeFileSync(envFile, 'export FOODLENS_TEST_VAR="hello_wt"\n# comment\nINVALID_LINE\n', 'utf8');
      delete process.env.FOODLENS_TEST_VAR;

      loadDotEnv(envFile);
      assert.equal(process.env.FOODLENS_TEST_VAR, 'hello_wt');

      // Should not throw when passed a directory path
      assert.doesNotThrow(() => loadDotEnv(tmpDir));
    } finally {
      delete process.env.FOODLENS_TEST_VAR;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects corrupt/unpadded base64 and prototype-pollution keys in handleFeedbackRequest', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foodlens-fb-reg-'));
    try {
      const badB64 = handleFeedbackRequest({
        body: {
          consentOptIn: true,
          correctedSlug: 'pho-bo',
          imageBase64: 'not*valid=base64',
        },
        headers: { origin: 'http://localhost:8888' },
        rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
        storageDir: tmpDir,
        env: {},
      });
      assert.equal(badB64.statusCode, 400);
      assert.equal(JSON.parse(badB64.body).code, 'INVALID_BASE64');

      const polluted = JSON.parse('{"consentOptIn":true,"correctedSlug":"pho-bo","__proto__":{"admin":true}}');
      const protoRes = handleFeedbackRequest({
        body: polluted,
        headers: { origin: 'http://localhost:8888' },
        rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
        storageDir: tmpDir,
        env: {},
      });
      assert.equal(protoRes.statusCode, 400);
      assert.equal(JSON.parse(protoRes.body).code, 'INVALID_JSON');

      // Valid JPEG still succeeds
      const okRes = handleFeedbackRequest({
        body: {
          consentOptIn: true,
          correctedSlug: 'pho-bo',
          imageBase64: VALID_JPEG_B64,
        },
        headers: { origin: 'http://localhost:8888' },
        rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
        storageDir: tmpDir,
        env: {},
      });
      assert.equal(okRes.statusCode, 200);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

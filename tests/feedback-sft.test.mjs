import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleFeedbackRequest } from '../server/core/feedback.mjs';
import { createRateLimiter } from '../server/core/security.mjs';
import { buildSftDataset } from '../scripts/export-sft-jsonl.mjs';

const VALID_JPEG_BUF = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 0x42)]);

describe('Level 3 Opt-In Feedback Queue', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foodlens-fb-'));

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects feedback without explicit consentOptIn=true', () => {
    const res = handleFeedbackRequest({
      body: { correctedName: 'Phở bò', consentOptIn: false },
      headers: { origin: 'http://localhost:8888' },
      rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
      storageDir: tmpDir,
      env: {},
    });
    assert.equal(res.statusCode, 400);
    assert.equal(JSON.parse(res.body).code, 'CONSENT_REQUIRED');
  });

  it('rejects feedback with invalid image magic bytes', () => {
    const res = handleFeedbackRequest({
      body: {
        correctedSlug: 'pho-bo',
        consentOptIn: true,
        imageBase64: Buffer.from('not-an-image').toString('base64'),
      },
      headers: { origin: 'http://localhost:8888' },
      rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
      storageDir: tmpDir,
      env: {},
    });
    assert.equal(res.statusCode, 400);
    assert.equal(JSON.parse(res.body).code, 'INVALID_IMAGE_MAGIC_BYTES');
  });

  it('stores valid opt-in feedback locally and builds clean Vertex SFT JSONL', () => {
    const res = handleFeedbackRequest({
      body: {
        predictedSlug: 'bun-bo-hue',
        correctedSlug: 'pho-bo',
        correctedName: 'Phở bò',
        angleTag: 'top-down',
        userHint: 'bánh phở dẹt trắng',
        consentOptIn: true,
        imageBase64: VALID_JPEG_BUF.toString('base64'),
      },
      headers: { origin: 'http://localhost:8888' },
      rateLimiter: createRateLimiter({ max: 10, windowMs: 60_000 }),
      storageDir: tmpDir,
      env: {},
    });
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).stored, 'local_queue');

    const sftOut = path.join(tmpDir, 'sft');
    const summary = buildSftDataset({
      feedbackDir: tmpDir,
      assetsDir: path.join(tmpDir, 'no-assets'),
      outDir: sftOut,
    });
    assert.equal(summary.totalExamples, 1);
    assert.equal(summary.trainCount, 1);
    const line = fs.readFileSync(path.join(sftOut, 'train.jsonl'), 'utf8').trim();
    const row = JSON.parse(line);
    assert.equal(row.contents[0].role, 'user');
    assert.equal(row.contents[1].role, 'model');
    const targetObj = JSON.parse(row.contents[1].parts[0].text);
    assert.equal(targetObj.matchedSlug, 'pho-bo');
    assert.equal(targetObj.isFood, true);
  });
});

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportApp } from '../scripts/export-app.mjs';

describe('App Export Bundle', () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'foodlens-export-'));

  after(() => {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  });

  it('exports runtime files cleanly and excludes .env, tests, eval, and secrets', () => {
    const { bundleDir, manifest } = exportApp({ outBaseDir: tmpOut, createArchives: false });

    assert.ok(manifest.fileCount >= 20);
    assert.equal(fs.existsSync(path.join(bundleDir, 'index.html')), true);
    assert.equal(fs.existsSync(path.join(bundleDir, 'server', 'dev-server.mjs')), true);
    assert.equal(fs.existsSync(path.join(bundleDir, 'netlify', 'functions', 'analyze.js')), true);
    assert.equal(fs.existsSync(path.join(bundleDir, 'data', 'vn-dishes.json')), true);
    assert.equal(fs.existsSync(path.join(bundleDir, '.env.example')), true);

    assert.equal(fs.existsSync(path.join(bundleDir, '.env')), false);
    assert.equal(fs.existsSync(path.join(bundleDir, 'tests')), false);
    assert.equal(fs.existsSync(path.join(bundleDir, 'eval')), false);
    assert.equal(fs.existsSync(path.join(bundleDir, '.git')), false);
  });
});

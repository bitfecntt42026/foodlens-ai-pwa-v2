import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT } from '../server/core/config.mjs';

const RUNTIME_ROOT_FILES = [
  'index.html',
  'manifest.json',
  'sw.js',
  'netlify.toml',
  'package.json',
  '.env.example',
  'README.md',
];

const RUNTIME_DIRS = [
  'assets',
  'icons',
  'public',
  'data',
  'server',
  'netlify',
  'supabase',
];

const SECRET_RE = /(AIza[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z._-]{16,})/;

function copyDirClean(srcDir, destDir, stats) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(srcPath, destPath, stats);
    } else if (entry.isFile()) {
      const buf = fs.readFileSync(srcPath);
      if (/\.(js|mjs|json|html|css|md|sql|toml|example)$/i.test(entry.name)) {
        if (SECRET_RE.test(buf.toString('utf8'))) {
          throw new Error(`Security block: potential secret found in ${srcPath}`);
        }
      }
      fs.writeFileSync(destPath, buf);
      stats.fileCount += 1;
      stats.totalBytes += buf.length;
    }
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function exportApp({
  rootDir = PROJECT_ROOT,
  outBaseDir = path.join(PROJECT_ROOT, 'dist'),
  createArchives = true,
} = {}) {
  const bundleName = 'foodlens-ai-v2';
  const bundleDir = path.join(outBaseDir, bundleName);
  const zipPath = path.join(outBaseDir, `${bundleName}.zip`);
  const tarPath = path.join(outBaseDir, `${bundleName}.tar.gz`);
  const manifestPath = path.join(outBaseDir, 'EXPORT_MANIFEST.json');

  fs.rmSync(bundleDir, { recursive: true, force: true });
  fs.mkdirSync(bundleDir, { recursive: true });

  const stats = { fileCount: 0, totalBytes: 0 };

  for (const relFile of RUNTIME_ROOT_FILES) {
    const src = path.join(rootDir, relFile);
    if (!fs.existsSync(src)) continue;
    const buf = fs.readFileSync(src);
    if (SECRET_RE.test(buf.toString('utf8'))) {
      throw new Error(`Security block: potential secret found in ${relFile}`);
    }
    fs.writeFileSync(path.join(bundleDir, relFile), buf);
    stats.fileCount += 1;
    stats.totalBytes += buf.length;
  }

  for (const relDir of RUNTIME_DIRS) {
    const srcDir = path.join(rootDir, relDir);
    if (!fs.existsSync(srcDir)) continue;
    copyDirClean(srcDir, path.join(bundleDir, relDir), stats);
  }

  const archives = {};
  if (createArchives) {
    fs.rmSync(zipPath, { force: true });
    fs.rmSync(tarPath, { force: true });
    execFileSync('zip', ['-qr', zipPath, bundleName], { cwd: outBaseDir });
    execFileSync('tar', ['-czf', tarPath, '-C', outBaseDir, bundleName]);
    archives.zip = {
      path: `${bundleName}.zip`,
      bytes: fs.statSync(zipPath).size,
      sha256: sha256File(zipPath),
    };
    archives.tarGz = {
      path: `${bundleName}.tar.gz`,
      bytes: fs.statSync(tarPath).size,
      sha256: sha256File(tarPath),
    };
  }

  const manifest = {
    name: bundleName,
    exportedAt: new Date().toISOString(),
    fileCount: stats.fileCount,
    totalUncompressedBytes: stats.totalBytes,
    excluded: ['.env', '.git', 'node_modules', 'tests', 'eval', 'design-system', 'graphify-out'],
    archives,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return { bundleDir, zipPath, tarPath, manifestPath, manifest };
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const res = exportApp();
  console.log(`Exported FoodLens AI v2 (${res.manifest.fileCount} files, ${(res.manifest.totalUncompressedBytes / 1024).toFixed(1)} KB):`);
  console.log(`  Folder : ${res.bundleDir}`);
  console.log(`  ZIP    : ${res.zipPath} (${(res.manifest.archives.zip.bytes / 1024).toFixed(1)} KB)`);
  console.log(`  TAR.GZ : ${res.tarPath} (${(res.manifest.archives.tarGz.bytes / 1024).toFixed(1)} KB)`);
}

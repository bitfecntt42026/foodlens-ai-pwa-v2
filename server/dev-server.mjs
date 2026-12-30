import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import {
  MAX_REQUEST_BODY_BYTES,
  PROJECT_ROOT,
  getLocalAiUrl,
  getRecognizerProvider,
  resolveServerModel,
} from './core/config.mjs';
import { analyzeRequest, jsonResponse } from './core/analyzer.mjs';
import { handleFeedbackRequest } from './core/feedback.mjs';
import {
  findSimilarDishes,
  getAllDishes,
  getDishBySlug,
  searchDishes,
} from './core/catalog.mjs';
import { getVectorIndexStatus, getVisualRagStatus } from './core/embeddings.mjs';
import { checkLocalAiHealth } from './core/local-ai-client.mjs';
import { isPrivateLanHostname } from './core/security.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const ALLOWED_STATIC_ROOT_FILES = new Set([
  'index.html',
  'manifest.json',
  'sw.js',
]);
const ALLOWED_STATIC_PREFIXES = ['public/', 'assets/', 'icons/'];
const ALLOWED_STATIC_EXACT = new Set(['data/vn-dishes.json']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const COMPRESS_MIN_BYTES = 1024;
const COMPRESSIBLE_RE = /^(text\/(html|css|plain|javascript)|application\/(javascript|json))/i;
const staticAssetCache = new Map();

function clientAcceptsGzip(req) {
  return /\bgzip\b/i.test(String(req?.headers?.['accept-encoding'] || ''));
}

function shouldCompress(contentType, byteLength) {
  return byteLength > COMPRESS_MIN_BYTES && COMPRESSIBLE_RE.test(String(contentType || ''));
}

function sendPayload(req, res, payload) {
  const headers = { ...SECURITY_HEADERS, ...payload.headers };
  const rawBuf = Buffer.isBuffer(payload.body)
    ? payload.body
    : Buffer.from(String(payload.body ?? ''), 'utf8');
  const contentType = headers['Content-Type'] || headers['content-type'] || '';

  if (shouldCompress(contentType, rawBuf.length)) {
    headers['Vary'] = 'Accept-Encoding';
    if (clientAcceptsGzip(req)) {
      const gzBuf = zlib.gzipSync(rawBuf, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = String(gzBuf.length);
      res.writeHead(payload.statusCode, headers);
      res.end(gzBuf);
      return;
    }
  }

  headers['Content-Length'] = String(rawBuf.length);
  res.writeHead(payload.statusCode, headers);
  res.end(rawBuf);
}

function getStaticEntry(filePath, contentType) {
  const stat = fs.statSync(filePath);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const cached = staticAssetCache.get(filePath);
  if (cached && cached.etag === etag) {
    return cached;
  }
  const raw = fs.readFileSync(filePath);
  const gzip = shouldCompress(contentType, raw.length) ? zlib.gzipSync(raw, { level: 6 }) : null;
  const entry = { raw, gzip, etag, contentType };
  staticAssetCache.set(filePath, entry);
  return entry;
}

function readJsonBody(req, maxBytes = MAX_REQUEST_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function resolveStaticFile(pathname) {
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  try {
    rel = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (rel.includes('..') || rel.includes('\0') || rel.includes('\\')) {
    return null;
  }

  const allowed =
    ALLOWED_STATIC_ROOT_FILES.has(rel) ||
    ALLOWED_STATIC_EXACT.has(rel) ||
    ALLOWED_STATIC_PREFIXES.some((prefix) => rel.startsWith(prefix));

  if (!allowed) return null;

  const fullPath = path.resolve(PROJECT_ROOT, rel);
  if (!fullPath.startsWith(PROJECT_ROOT + path.sep) && fullPath !== PROJECT_ROOT) {
    return null;
  }
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return null;
  }
  return fullPath;
}

export function createAppServer(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const localAiFetchImpl = options.localAiFetchImpl || globalThis.fetch;
  const rateLimiter = options.rateLimiter;

  const server = http.createServer(async (req, res) => {
    const method = String(req.method || 'GET').toUpperCase();
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost:8888'}`);
    } catch {
      sendPayload(req, res, jsonResponse(400, { error: 'URL không hợp lệ.' }));
      return;
    }

    const pathname = url.pathname;

    // CORS preflight for local/Netlify API routes
    if (method === 'OPTIONS' && (pathname.startsWith('/api/') || pathname.startsWith('/.netlify/functions/'))) {
      res.writeHead(204, {
        ...SECURITY_HEADERS,
        Allow: 'GET, POST, OPTIONS',
      });
      res.end();
      return;
    }

    // API: Health
    if (pathname === '/api/health' && method === 'GET') {
      const dishes = getAllDishes();
      const provider = getRecognizerProvider(env);
      const localAiUrl = getLocalAiUrl(env);
      const hasGeminiKey = Boolean(String(env.GEMINI_API_KEY || '').trim());
      const geminiModel = resolveServerModel(env);
      const shouldProbeLocal = provider !== 'gemini' || Boolean(options.localAiFetchImpl);
      const localAi = shouldProbeLocal
        ? await checkLocalAiHealth({
            baseUrl: localAiUrl,
            fetchImpl: localAiFetchImpl,
            env,
          })
        : {
            ready: false,
            url: localAiUrl,
            backend: null,
            model: null,
            device: null,
            indexSize: 0,
          };

      sendPayload(
        req,
        res,
        jsonResponse(200, {
          ok: true,
          provider,
          model: provider === 'local' ? (localAi.model || 'local-ai') : geminiModel,
          geminiModel,
          hasGeminiKey,
          hasApiKey: hasGeminiKey,
          localAi: {
            ready: Boolean(localAi.ready),
            url: localAi.url,
            backend: localAi.backend,
            model: localAi.model,
            device: localAi.device,
            indexSize: localAi.indexSize || 0,
            ...(localAi.error ? { error: localAi.error } : {}),
          },
          catalogCount: dishes.length,
          vectorIndex: getVectorIndexStatus(),
          visualRag: getVisualRagStatus(),
        })
      );
      return;
    }

    // API: Dishes list / search
    if (pathname === '/api/dishes' && method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const category = url.searchParams.get('category') || '';
      const items = searchDishes(q, category).map((d) => ({
        slug: d.slug,
        nameVi: d.nameVi,
        nameEn: d.nameEn,
        region: d.region,
        category: d.category,
        calories: d.nutrition?.calories || 0,
        servingLabel: d.nutrition?.servingLabel || '',
        sampleImage: d.sampleImage || null,
      }));
      sendPayload(req, res, jsonResponse(200, { ok: true, count: items.length, dishes: items }));
      return;
    }

    // API: Dish detail by slug (0 AI cost)
    if (pathname.startsWith('/api/dishes/') && method === 'GET') {
      let slug = '';
      try {
        slug = decodeURIComponent(pathname.slice('/api/dishes/'.length)).trim().toLowerCase();
      } catch {
        sendPayload(req, res, jsonResponse(400, { error: 'Mã món ăn không hợp lệ.', code: 'INVALID_SLUG' }));
        return;
      }
      const dish = getDishBySlug(slug);
      if (!dish) {
        sendPayload(req, res, jsonResponse(404, { error: `Không tìm thấy món "${slug}".`, code: 'DISH_NOT_FOUND' }));
        return;
      }
      const similarDishes = findSimilarDishes(dish, 4);
      sendPayload(req, res, jsonResponse(200, { ok: true, dish, similarDishes }));
      return;
    }

    // API: Similar dishes (Tier 1)
    if (pathname === '/api/similar' && method === 'POST') {
      try {
        const body = await readJsonBody(req, 64 * 1024);
        const limit = Math.max(1, Math.min(10, Number(body?.limit) || 4));
        const source = body?.slug ? getDishBySlug(String(body.slug).trim().toLowerCase()) || body : body;
        const similarDishes = findSimilarDishes(source, limit);
        sendPayload(req, res, jsonResponse(200, { ok: true, count: similarDishes.length, similarDishes }));
      } catch (err) {
        const code = err?.statusCode === 413 ? 413 : 400;
        sendPayload(req, res, jsonResponse(code, { error: 'Dữ liệu JSON không hợp lệ.' }));
      }
      return;
    }

    // API: Opt-in Active Learning Feedback (Level 3)
    if (pathname === '/api/feedback' || pathname === '/.netlify/functions/feedback') {
      if (method !== 'POST') {
        sendPayload(req, res, jsonResponse(405, { error: 'Chỉ chấp nhận phương thức POST.' }));
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_REQUEST_BODY_BYTES);
        const clientIp =
          String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
          req.socket?.remoteAddress ||
          '127.0.0.1';
        const result = handleFeedbackRequest({
          body,
          headers: req.headers,
          clientIp,
          rateLimiter,
          env,
        });
        sendPayload(req, res, result);
      } catch (err) {
        if (err?.statusCode === 413) {
          sendPayload(req, res, jsonResponse(413, { error: 'Payload vượt quá giới hạn cho phép.', code: 'PAYLOAD_TOO_LARGE' }));
        } else {
          sendPayload(req, res, jsonResponse(400, { error: 'Dữ liệu JSON đầu vào không hợp lệ.', code: 'INVALID_JSON' }));
        }
      }
      return;
    }

    // API: Analyze food image (supports both /api/analyze and legacy /.netlify/functions/analyze)
    if (pathname === '/api/analyze' || pathname === '/.netlify/functions/analyze') {
      if (method !== 'POST') {
        sendPayload(req, res, jsonResponse(405, { error: 'Chỉ chấp nhận phương thức POST.' }));
        return;
      }
      try {
        const body = await readJsonBody(req, MAX_REQUEST_BODY_BYTES);
        const clientIp =
          String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
          req.socket?.remoteAddress ||
          '127.0.0.1';
        const result = await analyzeRequest({
          body,
          headers: req.headers,
          clientIp,
          fetchImpl,
          rateLimiter,
          env,
        });
        sendPayload(req, res, result);
      } catch (err) {
        if (err?.statusCode === 413) {
          sendPayload(req, res, jsonResponse(413, { error: 'Payload vượt quá giới hạn cho phép.', code: 'PAYLOAD_TOO_LARGE' }));
        } else {
          sendPayload(req, res, jsonResponse(400, { error: 'Dữ liệu JSON đầu vào không hợp lệ.', code: 'INVALID_JSON' }));
        }
      }
      return;
    }

    // Static PWA assets
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, SECURITY_HEADERS);
      res.end('Method Not Allowed');
      return;
    }

    const filePath = resolveStaticFile(pathname);
    if (!filePath) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl =
      pathname === '/sw.js' || pathname === '/' || pathname === '/index.html'
        ? 'no-cache'
        : 'public, max-age=3600';

    const entry = getStaticEntry(filePath, contentType);
    const cacheHeaders = {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      ETag: entry.etag,
      ...(entry.gzip ? { Vary: 'Accept-Encoding' } : {}),
    };

    const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
    if (ifNoneMatch && ifNoneMatch.split(',').map((s) => s.trim()).includes(entry.etag)) {
      res.writeHead(304, cacheHeaders);
      res.end();
      return;
    }

    const useGzip = Boolean(entry.gzip) && clientAcceptsGzip(req);
    const body = useGzip ? entry.gzip : entry.raw;
    if (useGzip) {
      cacheHeaders['Content-Encoding'] = 'gzip';
    }
    cacheHeaders['Content-Length'] = String(body.length);

    res.writeHead(200, cacheHeaders);
    if (method === 'HEAD') {
      res.end();
      return;
    }
    res.end(body);
  });

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  return server;
}

function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const privateIps = [];
  const otherIps = [];
  for (const entries of Object.values(ifaces)) {
    for (const info of entries || []) {
      if (info && info.family === 'IPv4' && !info.internal && info.address) {
        if (isPrivateLanHostname(info.address)) privateIps.push(info.address);
        else otherIps.push(info.address);
      }
    }
  }
  return [...privateIps, ...otherIps];
}

function resolveLocalAiPython(env = process.env) {
  const explicit = String(env.LOCAL_AI_PYTHON || '').trim();
  if (explicit) return explicit;
  const candidates = [
    '/home/vincent/Bản tải về/foodlens-ai-pwa-v2/.venv/bin/python3',
    path.join(PROJECT_ROOT, '.venv', 'bin', 'python3'),
  ];
  for (const bin of candidates) {
    try {
      if (fs.existsSync(bin)) return bin;
    } catch {
      // ignore fs error
    }
  }
  return 'python3';
}

async function ensureLocalAiProcess(env = process.env) {
  if (env.SKIP_LOCAL_AI_SPAWN === '1') return null;
  const provider = getRecognizerProvider(env);
  if (provider === 'gemini') return null;

  const localAiUrl = getLocalAiUrl(env);
  const existing = await checkLocalAiHealth({ baseUrl: localAiUrl, env, timeoutMs: 1000 });
  if (existing.ready || existing.ok) {
    console.log(
      `Local AI already running at ${localAiUrl} (backend=${existing.backend || 'unknown'}, device=${existing.device || 'unknown'}, index=${existing.indexSize})`
    );
    return null;
  }

  const scriptPath = path.join(PROJECT_ROOT, 'local_ai', 'server.py');
  if (!fs.existsSync(scriptPath)) {
    console.warn(`Local AI server script not found at ${scriptPath}. Serving PWA + catalog only.`);
    return null;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(localAiUrl);
  } catch {
    parsedUrl = new URL('http://127.0.0.1:8889');
  }
  const childHost = parsedUrl.hostname || '127.0.0.1';
  const childPort = parsedUrl.port || '8889';
  const pythonBin = resolveLocalAiPython(env);

  console.log(`Starting Local AI server: ${pythonBin} local_ai/server.py (${childHost}:${childPort})`);
  const child = spawn(pythonBin, [scriptPath], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: {
      ...env,
      HOST: childHost,
      PORT: childPort,
    },
  });

  child.on('error', (err) => {
    console.warn(`Failed to spawn Local AI server (${pythonBin}): ${err.message}`);
  });

  // Poll health in background without blocking static PWA startup
  let stopped = false;
  child.once('exit', (code, signal) => {
    stopped = true;
    if (signal !== 'SIGTERM' && signal !== 'SIGINT' && code !== 0 && code !== null) {
      console.warn(`Local AI server exited with code ${code}`);
    }
  });

  (async () => {
    const deadline = Date.now() + 90_000;
    while (!stopped && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      if (stopped) break;
      const health = await checkLocalAiHealth({ baseUrl: localAiUrl, env, timeoutMs: 1200 });
      if (health.ready) {
        console.log(
          `Local AI sẵn sàng at ${localAiUrl} (backend=${health.backend || 'local'}, model=${health.model || 'unknown'}, device=${health.device || 'cpu'}, index=${health.indexSize})`
        );
        return;
      }
    }
  })().catch(() => {});

  return child;
}

// Start server directly when run via `npm run dev`
const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const port = Number(process.env.PORT) || 8888;
  const host = String(process.env.HOST || '0.0.0.0').trim() || '0.0.0.0';
  const server = createAppServer();
  let localAiChild = null;

  const cleanup = () => {
    if (localAiChild && !localAiChild.killed) {
      try {
        localAiChild.kill('SIGTERM');
      } catch {
        // ignore kill error
      }
    }
  };

  process.on('SIGINT', () => {
    cleanup();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
  process.on('SIGTERM', () => {
    cleanup();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
  process.on('exit', cleanup);

  server.listen(port, host, () => {
    const provider = getRecognizerProvider();
    const hasGeminiKey = Boolean(String(process.env.GEMINI_API_KEY || '').trim());
    const lanIps = getLanIpv4Addresses();
    console.log(`FoodLens AI v2 running at http://localhost:${port}`);
    if (lanIps.length > 0) {
      console.log(`Wi-Fi LAN (phone): http://${lanIps[0]}:${port}`);
    }
    console.log(
      `Provider: ${provider} | LOCAL_AI_URL: ${getLocalAiUrl()} | Gemini fallback: ${hasGeminiKey ? 'configured (opt-in)' : 'off (no key)'}`
    );
    ensureLocalAiProcess(process.env).then((child) => {
      localAiChild = child;
    });
  });
}

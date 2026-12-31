'use strict';

const CACHE_NAME = 'foodlens-ai-v2-8';
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './public/css/styles.css',
  './public/js/app.js',
  './public/js/api.js',
  './public/js/blur-check.js',
  './public/js/browser-ai.js',
  './public/js/browser-ai-worker.js',
  './public/js/home-ai-client.js',
  './public/js/image-utils.js',
  './public/js/camera.js',
  './public/js/history.js',
  './public/js/renderer.js',
  './data/vn-dishes.json',
  './public/models/foodlens-prototypes.json',
  './public/models/foodlens-prototypes.bin',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './assets/pho-bo.jpg',
  './assets/banh-mi.jpg',
  './assets/com-tam.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) =>
            key !== CACHE_NAME && !key.startsWith('foodlens-browser-ai-')
              ? caches.delete(key)
              : null
          )
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly bypass /api/*, /.netlify/functions/*, non-GET, and cross-origin requests.
  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/.netlify/functions/')
  ) {
    return;
  }

  if (
    request.mode === 'navigate' ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css')
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            const target = request.mode === 'navigate' ? './index.html' : request;
            caches.open(CACHE_NAME).then((cache) => cache.put(target, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request.mode === 'navigate' ? './index.html' : request)
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});

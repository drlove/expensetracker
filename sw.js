// Service Worker — Network First Strategy
const CACHE_NAME = 'expensetracker-v1';

const APP_SHELL = [
  '/',
  '/index.html',
  '/css/app.css',
  '/js/db.js',
  '/js/scanner.js',
  '/js/app.js',
  '/manifest.json',
  '/icon.svg',
];

// ── Install: pre-cache app shell ─────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

// ── Activate: clear old caches ───────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Fetch: network first, fall back to cache ─────────────────────────────────
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;

  // Let CDN requests (sql.js WASM, Tesseract workers) be handled normally
  // but still cache them for offline use
  event.respondWith(networkFirst(event.request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const networkResponse = await fetch(request, { credentials: 'same-origin' });
    // Cache successful responses (skip opaque/error)
    if (networkResponse.ok || networkResponse.type === 'opaque') {
      cache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (_) {
    // Network failed — try cache
    const cached = await cache.match(request);
    if (cached) return cached;

    // For page navigations fall back to app shell
    if (request.mode === 'navigate') {
      const shell = await cache.match('/index.html');
      if (shell) return shell;
    }

    return new Response(
      JSON.stringify({ error: 'You are offline and this resource is not cached.' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

// ── Push: handle background sync / push notifications ────────────────────────
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

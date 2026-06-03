// Cache-first service worker. Precaches the app shell on install and
// serves from cache on subsequent loads. Bump CACHE_VERSION whenever
// any precached asset changes — old caches are purged on activate.

const CACHE_VERSION = 'v4';
const CACHE_NAME = `quick-links-${CACHE_VERSION}`;

// All assets the app needs to render and run. Paths are relative to
// the SW's scope (which equals the directory the SW lives in: site
// root or /tools/quick-links/, depending on deployment).
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './src/css/styles.css?v=2',
  './src/js/app.js',
  './src/js/db.js',
  './src/js/ui.js',
  './src/js/search.js',
  './images/icon-192.png',
  './images/icon-512.png',
  './images/og-card.png',
  './fonts/Fraunces-Black.woff2',
  './fonts/Newsreader-Regular.woff2',
  './fonts/Newsreader-Medium.woff2',
  './fonts/JetBrainsMono-Regular.woff2',
  './fonts/JetBrainsMono-Medium.woff2',
  './fonts/JetBrainsMono-SemiBold.woff2',
  './fonts/JetBrainsMono-Bold.woff2',
];

self.addEventListener('install', (e) => {
  // skipWaiting so a new SW version activates as soon as it's installed,
  // rather than waiting for all tabs to close. Combined with the
  // client-side reload-on-activate, users get the new version on next
  // navigation.
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener('activate', (e) => {
  // Take control of any uncontrolled clients immediately, and purge
  // caches from older versions.
  e.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('quick-links-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      ),
    ])
  );
});

self.addEventListener('fetch', (e) => {
  // Only handle same-origin GET requests. External requests (when a
  // user actually navigates to a bookmark) and POST/etc. pass through
  // to the network untouched.
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      // Not in cache — try network. If that also fails the browser
      // surfaces its normal offline error.
      return fetch(e.request).catch(() => cached);
    })
  );
});

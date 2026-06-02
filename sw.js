// Minimal service worker — enables PWA install prompt.
// No caching strategy for now; just a pass-through.
self.addEventListener('fetch', (e) => {
  e.respondWith(fetch(e.request));
});

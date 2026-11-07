/* Minimal offline shell. A kitchen tablet that loses Wi-Fi mid-service should still open the app and
   show the "you are offline" banner, rather than Chrome's dinosaur page.
   - Hashed build files (/assets/*) never change, so they are cached forever.
   - Page navigations try the network first (so deploys show up immediately) and fall back to the
     last good copy of the app shell.
   - API calls and everything else are never cached here: order data must always be fresh. */

const SHELL = 'rorder-shell-v1';
const ASSETS = 'rorder-assets-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.add('/')).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL, ASSETS].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL).then((cache) => cache.put('/', copy));
          return response;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(ASSETS).then((cache) => cache.put(request, copy));
        return response;
      })),
    );
  }
});

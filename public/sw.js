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

// Background Web Push notifications for kitchen & staff devices (fires even when app is closed or on WhatsApp)
self.addEventListener('push', (event) => {
  let data = { title: 'New Order on Roder', body: 'Open your kitchen board to accept.', url: '/' };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    if (event.data) data.body = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/favicon-96.png',
      vibrate: [300, 100, 300, 100, 400],
      requireInteraction: true,
      renotify: true,
      tag: data.tag || 'roder-new-order',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(targetUrl) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});

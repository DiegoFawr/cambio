// Keeps a copy of the app on the phone so it opens without internet.
// Each launch uses that copy and quietly fetches a newer one for next time.
// Exchange rates are not handled here: the page stores them itself.
const CACHE = 'cambio-v1';
const FILES = ['./', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('cambio-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  const file = request.mode === 'navigate' ? './' : request.url;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(file);
    const update = fetch(file, { cache: 'no-cache' }).then(async response => {
      if (response.ok && !response.redirected) await cache.put(file, response.clone());
      return response;
    });
    if (!saved) return update;
    event.waitUntil(update.catch(() => {}));
    return saved;
  })());
});

// Keeps a copy of the app on the phone so it opens without internet.
// Each launch uses that copy and quietly fetches a newer one for next time.
// Exchange rates and the camera's text reader are not handled here: the page stores them itself.
// Nor is this file, which always comes from the link.
// The number is the version of the app: raise it here and in index.html with every change.
// The app reads it from the link to know whether there is a newer version than its own.
const CACHE = 'cambio-v7';
const FILES = ['./', 'purchases.js', 'camera.js', 'manifest.json', 'logo-192.png', 'logo-512.png', 'logo-maskable-512.png', 'logo-180.png'];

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
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin || /\/reader\/|\/sw\.js$/.test(pathname)) return;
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

// Service worker: приложение работает без интернета после первого открытия.
const CACHE = 'chess-v1';
const PRECACHE = ['./', './engine/stockfish-nnue-16-single.js', './engine/stockfish-nnue-16-single.wasm', './manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const isPage = req.mode === 'navigate';
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    // страница: сеть в приоритете (чтобы подтягивать обновления), остальное: из кэша
    if (!isPage && hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return hit || (await cache.match('./')) || Response.error();
    }
  })());
});

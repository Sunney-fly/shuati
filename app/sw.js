/* 刷题 · Service Worker
   策略：预缓存应用壳 → 缓存优先（命中即刻返回，同时后台静默更新）→ 断网回退 index.html
   改了 index.html / sw.js 后，把 VERSION 号 +1 再刷新一次，旧缓存才会被清掉。 */
const VERSION = 'shuati-v7';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './mock-qbank.jsonl',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(SHELL).catch(() => c.addAll(['./index.html'])))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      // 后台刷新，不阻塞本次响应
      e.waitUntil((async () => {
        try {
          const res = await fetch(req);
          if (res && res.ok) await cache.put(req, res.clone());
        } catch (_) { /* 断网：保持缓存 */ }
      })());
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch (_) {
      const fallback = await cache.match('./index.html');
      return fallback || new Response('离线，且没有缓存', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});

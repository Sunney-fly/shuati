/* 刷题 · Service Worker
   策略：预缓存应用壳 → 缓存优先（命中即刻返回，同时后台静默更新）→ 断网回退 index.html
   改了 index.html / sw.js 后，把 VERSION 号 +1 再刷新一次，旧缓存才会被清掉。 */
const VERSION = 'shuati-v11';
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
  /* v2.0（XC-08）：原来同源 GET 全部 cache-first，还 ignoreSearch。
     一旦把 app/ 部署到与 API 同源（如 /quiz/app/），/quiz/me（含解密口令）、
     /quiz/bank/mine、/quiz/bank/get?id=X 都会被 CacheStorage 持久缓存，
     跨用户/跨题库错配，退出登录后也读得到。现在只接管应用壳那几个路径，其余不拦。 */
  const base = (location.pathname.replace(/[^/]*$/, '')) || '/';
  const shellPath = (function () {
    const p = url.pathname;
    const rel = p.startsWith(base) ? './' + p.slice(base.length) : p;
    return SHELL.indexOf(rel) >= 0 || SHELL.indexOf(p) >= 0 || p === base;
  })();
  if (!shellPath) return;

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

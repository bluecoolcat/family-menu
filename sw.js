// 范围只限本应用，旧版粉色导航和新版照片不能混用同一份缓存。
const CACHE_NAME = 'family-menu-v12';
const shell = [
  '/index.html',
  '/menu.css',
  '/shopping.js',
  '/catalog.js', '/orders.js',
  '/manifest.json',
  '/icon-192.svg',
  '/icon-512.svg',
  '/images/tomato.webp'
];
const dishes = Array.from({length: 52}, (_, i) => '/images/dish-' + (i + 1) + '.webp');

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(shell.map(path => new Request(path, { cache: 'reload' })));
    // 即使个别照片暂时不可用，也不影响主界面安装。
    await Promise.allSettled(dishes.map(path => cache.add(new Request(path, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('family-menu-') && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const isHTML = request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html');
  if (isHTML) {
    // 页面优先返回已有内容，并为下次打开更新缓存。API 始终直连原服务。
    const cached = caches.open(CACHE_NAME).then(cache => cache.match(request));
    const update = fetch(request).then(async response => {
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    });
    event.waitUntil(update.catch(() => undefined));
    event.respondWith(cached.then(hit => hit || update.catch(() => caches.match('/index.html'))));
    return;
  }
  if (!shell.includes(url.pathname) && !dishes.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(request);
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});

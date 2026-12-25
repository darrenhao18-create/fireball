// 離線可用：大型模型檔快取優先，程式碼網路優先（更新後不會卡舊版）
const APP = 'app-v5', VENDOR = 'vendor-1.5.0';
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png',
  ...['main', 'renderer', 'meshes', 'flock', 'gesture', 'palm', 'item', 'itemform', 'fist', 'blackflash', 'background', 'sound', 'vision'].map((n) => `src/${n}.js`)];

self.addEventListener('install', (e) => e.waitUntil(caches.open(APP).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== APP && k !== VENDOR) await caches.delete(k);
  await self.clients.claim();
})()));

async function vendor(req) {
  const cache = await caches.open(VENDOR), hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) await cache.put(req, res.clone());
  return res;
}
async function app(req) {
  const cache = await caches.open(APP);
  try {
    const res = await fetch(req);
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(url.pathname.includes('/vendor/') ? vendor(e.request) : app(e.request));
});

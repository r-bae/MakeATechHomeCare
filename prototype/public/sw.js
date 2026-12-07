// Care Rounds offline shell (UC-35). Caches only this site's own files: the
// page, its hashed build assets and the icons. Supabase and Mapbox requests are
// never cached here; the app keeps its own team snapshot in localStorage.
const CACHE = 'care-rounds-shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    const html = await (await cache.match('/index.html'))?.text();
    const assets = [...(html ?? '').matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
    await Promise.all(assets.map(url => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(CACHE);
        await cache.put('/index.html', response.clone());
        return response;
      } catch {
        return (await caches.match('/index.html')) ?? Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    // The same build asset may send different Origin headers on preload and reuse.
    const isBuildAsset = url.pathname.startsWith('/assets/');
    const cached = await caches.match(request, { ignoreVary: isBuildAsset });
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && isBuildAsset) (await caches.open(CACHE)).put(request, response.clone());
    return response;
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const [client] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (client) return client.focus();
    return self.clients.openWindow('/#rounds');
  })());
});

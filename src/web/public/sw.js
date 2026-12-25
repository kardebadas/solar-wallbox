// Keeps the app shell so the installed app opens without a network. The network always wins
// when it answers, and /api/* is never touched: live values must never come from a cache.
// ponytail: files of older builds stay cached; rename the cache if that ever matters.
const CACHE = 'shell';

async function precache() {
  const cache = await caches.open(CACHE);
  const html = await (await fetch('/', { cache: 'no-cache' })).text();
  const assets = html.match(/\/assets\/[^"]+/g) ?? [];
  await cache.addAll(['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', ...assets]);
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    // A redirect is an authenticating proxy's login page, not the app.
    if (response.ok && !response.redirected) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  const { origin, pathname } = new URL(url);
  if (method !== 'GET' || origin !== self.location.origin || pathname.startsWith('/api/')) return;
  event.respondWith(networkFirst(event.request));
});

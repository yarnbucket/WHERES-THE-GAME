const CACHE_PREFIX = 'wtg-shell-';
const CACHE_NAME = 'wtg-shell-0.1H9g-cache-isolation1';
const APP_SHELL=[
  "./","./index.html","./app.html","./manifest.webmanifest",
  "./icons/wtg-180.png","./icons/wtg-192.png","./icons/wtg-512.png","./icons/wtg-maskable-512.png",
  "./wtg-header-art.png","./wtg-stadium-bg.png","./wtg-mlb-streaming-patch.js","./wtg-multichannel-patch.js",
  "./wtg-player-interface-patch.js","./wtg-gender-tags-patch.js","./wtg-gold-channel-patch.js","./wtg-rugby-display-patch.js"
];

const SCOPE = new URL(self.registration.scope);
const INDEX_URL = new URL('./index.html', SCOPE).href;
function inAppScope(url) {
  return url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname);
}
function matchOwn(request, options) {
  return caches.open(CACHE_NAME).then(cache => cache.match(request, options));
}
function storeOwn(event, request, response) {
  const copy = response.clone();
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {}));
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME)
    .then(cache => cache.addAll(APP_SHELL))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!inAppScope(url)) return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok) storeOwn(event, request, response);
    return response;
  }).catch(async () => {
    const cached = await matchOwn(request, {ignoreSearch: true});
    if (cached) return cached;
    if (request.mode === 'navigate') return (await matchOwn(INDEX_URL)) || Response.error();
    return Response.error();
  }));
});

const CACHE = 'anurag-visuals-ai-studio-v2';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/css/studio.css', '/js/app.js', '/manifest.json', '/assets/brand_logo.png'])));
});
self.addEventListener('fetch', (e) => {
  if (e.request.url.includes('/api/') || e.request.url.includes('/media/')) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});

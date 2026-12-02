// App-skal til Piktogrammer. Netværk først, cache kun som offline-fallback.
// Data (Supabase-kald) caches ALDRIG — de skal altid være friske.

const CACHE_NAVN = 'piktogram-v2-2';
const APP_SKAL = ['./', './index.html', './app.css', './app.js', './manifest.json',
                  './icon-192.png', './icon-512.png', './supabase-js.min.js', '../shared/tokens.css'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAVN).then((cache) => cache.addAll(APP_SKAL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((navne) =>
      Promise.all(navne.filter((n) => n !== CACHE_NAVN).map((n) => caches.delete(n)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if(event.request.method !== 'GET') return;
  // Data-kald til Supabase (inkl. billeder og funktioner) går altid direkte til nettet.
  if(url.hostname.endsWith('.supabase.co')) return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if(res.ok && url.origin === self.location.origin){
          const kopi = res.clone();
          caches.open(CACHE_NAVN).then((cache) => cache.put(event.request, kopi));
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});

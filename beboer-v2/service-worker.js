// App-skal til beboerappen. Netværk først, cache kun som offline-fallback.
// Supabase-kald caches ALDRIG (data skal være friske). Appen gemmer selv
// seneste dagsplan/programmer lokalt til en simpel offline-visning.
// Undtagelse: øvelsesbilleder uploadet af personalet (bucket ovelse-billeder).
// Filnavnene er unikke (uuid) og ændres aldrig, så de caches "cache først".
// Kalenderbilleder (Canva) har samme filnavn, når kalenderen rettes, så de
// hentes netværk først og caches kun som offline-fallback.

const CACHE_NAVN = 'beboer-v2-19';
const BILLEDE_CACHE = 'beboer-v2-billeder';
const BILLEDE_STI = '/storage/v1/object/public/ovelse-billeder/';
const KALENDER_STI = '/storage/v1/object/public/aktivitet-billeder/plakater/';
const APP_SKAL = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './scener.js',
  './manifest.json',
  './icon-192.png?v=2',
  './icon-512.png?v=2',
  './supabase-js.min.js',
  '../shared/tokens.css',
  '../shared/kost-ikoner.js',
  '../shared/tegninger.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAVN).then((cache) => cache.addAll(APP_SKAL.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((navne) =>
      Promise.all(navne.filter((n) => n !== CACHE_NAVN && n !== BILLEDE_CACHE).map((n) => caches.delete(n)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Uploadede øvelsesbilleder: cache først (kun rigtige CORS-svar, ikke opaque)
  if (url.hostname.endsWith('.supabase.co') && url.pathname.indexOf(BILLEDE_STI) === 0) {
    event.respondWith(
      caches.open(BILLEDE_CACHE).then((cache) =>
        cache.match(event.request).then((hit) => {
          if (hit) return hit;
          return fetch(event.request).then((res) => {
            if (res.ok && res.type === 'cors') cache.put(event.request, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  // Kalenderbilleder: netværk først, cache som offline-fallback (kun CORS-svar).
  // Nøglen er stien uden ?v=, så en rettet kalender overskriver den gamle.
  if (url.hostname.endsWith('.supabase.co') && url.pathname.indexOf(KALENDER_STI) === 0) {
    const noegle = new Request(url.origin + url.pathname);
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok && res.type === 'cors') {
            const kopi = res.clone();
            caches.open(BILLEDE_CACHE).then((cache) => cache.put(noegle, kopi));
          }
          return res;
        })
        .catch(() => caches.open(BILLEDE_CACHE).then((cache) => cache.match(noegle)).then((hit) => hit || Response.error()))
    );
    return;
  }

  if (url.hostname.endsWith('.supabase.co')) return;
  // Kun egne filer caches (ikke personalebilleder fra andre domæner)
  if (url.origin !== self.location.origin) return;

  // no-cache: spørg altid serveren, om filen er ny (ellers kan browseren gemme den gamle i 10 minutter)
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const kopi = res.clone();
          caches.open(CACHE_NAVN).then((cache) => cache.put(event.request, kopi));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match('./index.html')))
  );
});

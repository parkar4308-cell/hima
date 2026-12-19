// Offline shell + Leaflet + Google Fonts cache; Supabase API and Storage calls stay network-only.
// Bump CACHE whenever a shell file changes. Keep the ?v= query in step with index.html.
const CACHE = 'hima-v19';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'css/app.css?v=13',
  'rank.js',
  'js/main.js',
  'js/views.js',
  'js/views-shared.js',
  'js/views-events.js',
  'js/views-research.js',
  'js/data.js',
  'js/ui.js',
  'js/camera.js',
  'js/geo.js',
  'js/queue.js',
  'js/config.js',
  'js/export.js',
  'js/passport.js',
  'js/nearby.js', 'js/inat.js', 'js/places.js', 'js/research-links.js', 'js/views-help.js', 'data/places.json',
  'data/osm_waste_uae.json',
  'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
];

// The app cannot start offline without these: data.js imports supabase-js (and its static imports) from
// jsDelivr, and index.html loads Leaflet from there. Keep the versions in step with data.js and index.html.
// Cached best-effort, so a CDN hiccup never blocks install of the app shell.
const CDN = 'https://cdn.jsdelivr.net/npm/';
const EXTERNAL = [
  CDN + '@supabase/supabase-js@2.49.4/+esm',
  CDN + '@supabase/functions-js@2.4.4/+esm',
  CDN + '@supabase/postgrest-js@1.19.4/+esm',
  CDN + '@supabase/realtime-js@2.11.2/+esm',
  CDN + '@supabase/storage-js@2.7.1/+esm',
  CDN + '@supabase/auth-js@2.69.1/+esm',
  CDN + '@supabase/node-fetch@2.6.15/+esm',
  CDN + 'leaflet@1.9.4/dist/leaflet.css',
  CDN + 'leaflet@1.9.4/dist/leaflet.js',
];

// On a weak signal, wait this long for the network before using the cached copy of an app file.
const LOCAL_TIMEOUT_MS = 3000;

const EXTERNAL_ASSET_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
]);

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL).then(() => Promise.all(EXTERNAL.map(u => c.add(new Request(u, { mode: 'cors' })).catch(() => {})))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const isLocal = url.origin === location.origin;
  const isAssetHost = EXTERNAL_ASSET_HOSTS.has(url.hostname);
  if (!isLocal && !isAssetHost) return;

  const fromCache = () => caches.match(e.request)
    .then(r => r || (isLocal ? caches.match(e.request, { ignoreSearch: true }) : undefined))
    .then(r => r || (isLocal && e.request.mode === 'navigate' ? caches.match('index.html') : undefined));

  const network = fetch(e.request).then(res => {
    if (res && (res.ok || res.type === 'opaque')) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return res;
  });

  if (!isLocal) {
    e.respondWith(network.catch(() => fromCache()));
    return;
  }
  // Same-origin: network first, but fall back to the cache after LOCAL_TIMEOUT_MS or on failure.
  e.respondWith(new Promise(resolve => {
    let done = false;
    const useCache = () => fromCache().then(r => {
      if (r && !done) { done = true; resolve(r); }
      return r;
    });
    const timer = setTimeout(useCache, LOCAL_TIMEOUT_MS);
    network.then(res => {
      clearTimeout(timer);
      if (!done) { done = true; resolve(res); }
    }).catch(() => {
      clearTimeout(timer);
      useCache().then(r => { if (!done) { done = true; resolve(r || Response.error()); } });
    });
  }));
});

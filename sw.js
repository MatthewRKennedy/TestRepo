// Offline support: the app itself is cached; course lookups always go to the network.
const V = 'scorecard-v8';
const SHELL = ['./', 'index.html', 'app.css', 'js/core.js', 'js/osm.js', 'js/stats.js', 'js/sync.js', 'js/share.js', 'js/recap.js', 'js/app.js', 'google-sheet/Code.gs', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'scorecard-recaps').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !FONTS.test(req.url)) return; // map, search and Google Sheet calls always go to the network
  // Stale-while-revalidate: answer from cache instantly, refresh it in the background.
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(req, { ignoreSearch: same });
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

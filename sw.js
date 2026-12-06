// Offline support: the app itself is cached; course lookups always go to the network.
const V = 'scorecard-v12';
const SHELL = ['./', 'index.html', 'app.css', 'js/core.js', 'js/osm.js', 'js/stats.js', 'js/sync.js', 'js/share.js', 'js/recap.js', 'js/bets.js', 'js/app.js', 'google-sheet/Code.gs', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

// Each version caches a complete, matching set of files, fetched fresh past the browser's HTTP cache.
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== 'scorecard-recaps').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !FONTS.test(req.url)) return; // map, search and Google Sheet calls always go to the network
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(req, { ignoreSearch: same });
    // the app's own files: always this version's copy, so old and new files never mix (a new version arrives as a new sw.js)
    if (same && hit) return hit;
    // fonts (and anything not cached yet): answer from cache, refresh in the background
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

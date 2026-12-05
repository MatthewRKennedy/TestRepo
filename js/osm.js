'use strict';
/* Course lookup and scorecards from OpenStreetMap (Overpass + Nominatim). */
/* ---------- network: OpenStreetMap ---------- */
async function getJSON(url, opts = {}, ms = 35000) {
  if (navigator.onLine === false) throw new Error("You're offline. Courses you've played before still work.");
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, Object.assign({}, opts, { signal: ac.signal }));
    if (!r.ok) throw new Error('The map server is busy (' + r.status + '). Try again in a moment.');
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The map server took too long. Try again.');
    throw e;
  } finally { clearTimeout(t); }
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function overpass(q) {
  let last;
  for (const u of OVERPASS) {
    try { return await getJSON(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) }); }
    catch (e) { last = e; }
  }
  throw last;
}
function locate() {
  return new Promise((res, rej) => {
    if (!('geolocation' in navigator)) return rej(new Error('This browser cannot share your location. Search by name instead.'));
    navigator.geolocation.getCurrentPosition(
      p => res([p.coords.latitude, p.coords.longitude]),
      e => rej(new Error(e.code === 1 ? 'Location is turned off for this app. Allow location in your phone settings, or search by name below.' : 'Could not get your location. Try again, or search by name below.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  });
}
async function nearby(lat, lon) {
  const q = `[out:json][timeout:25];
is_in(${lat},${lon})->.a;
area.a["leisure"="golf_course"]->.in;
(way(pivot.in);relation(pivot.in);)->.inside;
(way["leisure"="golf_course"](around:10000,${lat},${lon});relation["leisure"="golf_course"](around:10000,${lat},${lon}););
out tags center;
make sep;
out;
.inside out tags center;`;
  const j = await overpass(q);
  const list = new Map(), inside = new Set(); let after = false;
  for (const e of j.elements || []) {
    if (e.type === 'sep') { after = true; continue; }
    const id = e.type + '/' + e.id;
    if (after) inside.add(id);
    if (!list.has(id) && e.tags) list.set(id, { id, name: e.tags.name || 'Golf course (no name on map)', lat: e.center && e.center.lat, lon: e.center && e.center.lon });
  }
  return [...list.values()]
    .map(c => Object.assign(c, { d: c.lat != null ? dist([lat, lon], [c.lat, c.lon]) : 1e9, inside: inside.has(c.id) }))
    .sort((a, b) => (b.inside - a.inside) || a.d - b.d);
}
async function searchCourses(q) {
  const base = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=25&q=';
  const pick = rs => (rs || []).filter(r => r.type === 'golf_course' || (r.category === 'leisure' && /golf/.test(r.type)));
  let rs = pick(await getJSON(base + encodeURIComponent(q)));
  if (!rs.length && !/golf/i.test(q)) rs = pick(await getJSON(base + encodeURIComponent(q + ' golf course')));
  return rs.map(r => {
    const parts = String(r.display_name || '').split(',');
    return { id: r.osm_type + '/' + r.osm_id, name: r.name || parts[0], addr: parts.slice(1, 4).join(',').trim(), lat: +r.lat, lon: +r.lon };
  });
}
async function fetchCourse(stub) {
  const [type, id] = stub.id.split('/');
  const sel = '(way["golf"="hole"](area.a);way["golf"="green"](area.a););out tags geom;';
  let els = [];
  if (type === 'way' || type === 'relation') {
    const j = await overpass(`[out:json][timeout:40];${type}(${id})->.c;.c out tags center;.c map_to_area->.a;${sel}`);
    els = j.elements || [];
  }
  if (!els.some(e => e.tags && e.tags.golf === 'hole') && stub.lat != null) {
    const j = await overpass(`[out:json][timeout:40];(way["golf"="hole"](around:1500,${stub.lat},${stub.lon});way["golf"="green"](around:1700,${stub.lat},${stub.lon}););out tags geom;`);
    els = els.concat(j.elements || []);
  }
  return buildCourse(stub, els);
}
function buildCourse(stub, els) {
  const ce = els.find(e => e.tags && e.tags.leisure === 'golf_course');
  const geomOf = e => (e.geometry || []).filter(Boolean).map(p => [p.lat, p.lon]);
  const greens = els.filter(e => e.tags && e.tags.golf === 'green' && e.geometry).map(geomOf).filter(g => g.length > 2);
  const raw = els.filter(e => e.tags && e.tags.golf === 'hole' && e.geometry).map(e => {
    const t = e.tags, geom = geomOf(e);
    if (geom.length < 2) return null;
    const lenM = pathLen(geom), end = geom[geom.length - 1];
    let green = null, best = 70;
    for (const g of greens) { const d = dist(centroid(g), end); if (d < best) { best = d; green = g; } }
    const m = {};
    for (const k in t) {
      const mm = k.match(/^dist(?::(.+))?$/); if (!mm) continue;
      const v = parseFloat(t[k]); if (!(v > 0)) continue;
      // OSM says metres, but many courses are mapped in yards: trust whichever is closer to the drawn hole
      const isYd = /y/i.test(t[k]) || (lenM > 0 && Math.abs(v - lenM * YD) < Math.abs(v - lenM));
      m[(mm[1] || 'default').toLowerCase()] = Math.round(isYd ? v / YD : v);
    }
    return { n: parseInt(t.ref, 10) || 0, par: parseInt(t.par, 10) || null, hcp: parseInt(t.handicap, 10) || null, m, lenM: Math.round(lenM), geom, green };
  }).filter(Boolean).sort((a, b) => a.n - b.n);
  const byN = new Map(), loose = [];
  for (const h of raw) { if (h.n >= 1 && h.n <= 36) { if (!byN.has(h.n)) byN.set(h.n, h); } else loose.push(h); }
  if (!byN.size) loose.forEach((h, i) => { if (i < 18) byN.set(i + 1, h); });
  const maxN = byN.size ? Math.max(...byN.keys()) : 0;
  const count = maxN > 18 ? maxN : maxN > 9 || !maxN ? 18 : 9;
  const holes = []; let missing = 0;
  for (let n = 1; n <= count; n++) {
    const h = byN.get(n);
    if (!h || !h.par) missing++;
    holes.push(h ? Object.assign({}, h, { n, par: h.par || 4 }) : { n, par: 4, hcp: null, m: {}, lenM: 0, geom: null, green: null });
  }
  const tees = [...new Set(holes.flatMap(h => Object.keys(h.m)))];
  return { id: stub.id, name: (ce && ce.tags.name) || stub.name || 'Golf course', holes, tees, mapped: byN.size, missing, lat: stub.lat, lon: stub.lon, fetched: Date.now() };
}
const holeLen = (h, tee) => (h.m && (h.m[tee] || h.m.default || Object.values(h.m)[0])) || h.lenM || null;

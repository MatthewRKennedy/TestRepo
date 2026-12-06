'use strict';
/* Course lookup and scorecards from OpenStreetMap (Overpass + Nominatim). */
/* ---------- network: OpenStreetMap ---------- */
async function getJSON(url, opts = {}, ms = 35000) {
  if (navigator.onLine === false) throw new Error("You're offline. Courses you've played before still work.");
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    let r;
    try { r = await fetch(url, Object.assign({}, opts, { signal: ac.signal })); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'The map server took too long. Try again.' : 'Could not reach the map server. Check your signal and try again.'); }
    if (!r.ok) throw new Error('The map server is busy (' + r.status + '). Try again in a moment.');
    try { return await r.json(); } catch (e) { throw new Error('The map server sent back something unexpected. Try again in a moment.'); }
  } finally { clearTimeout(t); }
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function overpass(q) {
  let last;
  for (const u of OVERPASS) {
    try {
      const j = await getJSON(u, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q) });
      // a timed-out or overloaded query still answers 200, with a remark and no data: that's not "nothing here"
      if (j && j.remark && /error|timed out|runtime|out of memory/i.test(j.remark)) throw new Error('The map server is busy. Try again in a moment.');
      return j;
    } catch (e) { last = e; }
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
  const m = String(stub.id).match(/^(way|relation)\/(\d+)$/), lat = Number(stub.lat), lon = Number(stub.lon);
  const sel = '(way["golf"="hole"](area.a);way["golf"="green"](area.a););out tags geom;';
  let els = [], near = false;
  if (m) {
    const j = await overpass(`[out:json][timeout:25];${m[1]}(${m[2]})->.c;.c out tags center;.c map_to_area->.a;${sel}`);
    els = j.elements || [];
  }
  // no holes inside the course outline (or it's only a point on the map): look around it instead
  if (!els.some(e => e.tags && e.tags.golf === 'hole') && stub.lat != null && isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
    const j = await overpass(`[out:json][timeout:25];(way["golf"="hole"](around:1500,${lat},${lon});way["golf"="green"](around:1700,${lat},${lon}););out tags geom;`);
    els = els.concat(j.elements || []); near = true;
  }
  const c = buildCourse(stub, els);
  if (near && c.mapped) c.near = true; // holes found near the course, not inside its outline: could be a neighbour's
  return c;
}
function buildCourse(stub, els) {
  const ce = els.find(e => e.tags && e.tags.leisure === 'golf_course');
  const geomOf = e => (e.geometry || []).filter(Boolean).map(p => [p.lat, p.lon]);
  const greens = els.filter(e => e.tags && e.tags.golf === 'green' && e.geometry).map(geomOf).filter(g => g.length > 2);
  const raw = els.filter(e => e.tags && e.tags.golf === 'hole' && e.geometry).map(e => {
    const t = e.tags, geom = geomOf(e);
    if (geom.length < 2) return null;
    // a hole is drawn tee → green; one drawn the other way round is turned so the green is at the end
    const nearG = p => greens.reduce((b, g) => Math.min(b, dist(centroid(g), p)), 1e9);
    if (greens.length && nearG(geom[0]) < 70 && nearG(geom[0]) < nearG(geom[geom.length - 1])) geom.reverse();
    const lenM = pathLen(geom), end = geom[geom.length - 1];
    let green = null, best = 70;
    for (const g of greens) { const d = dist(centroid(g), end); if (d < best) { best = d; green = g; } }
    const m = {};
    for (const k in t) {
      const mm = k.match(/^dist(?::(.+))?$/); if (!mm) continue;
      const v = parseFloat(t[k]); if (!(v > 0)) continue;
      // OSM says metres, but many courses are mapped in yards: trust whichever is closer to the drawn hole
      const isYd = /y/i.test(t[k]) || (!/\dm|\sm\b|metre|meter/i.test(t[k]) && lenM > 0 && Math.abs(v - lenM * YD) < Math.abs(v - lenM));
      m[(mm[1] || 'default').toLowerCase()] = Math.round(isYd ? v / YD : v);
    }
    const par = parseInt(t.par || t['golf:par'], 10), hcp = parseInt(t.handicap || t.hcp, 10);
    return { n: /^\d+$/.test(String(t.ref || '').trim()) ? parseInt(t.ref, 10) : 0, par: par >= 3 && par <= 6 ? par : null, hcp: hcp >= 1 && hcp <= 36 ? hcp : null, m, lenM: Math.round(lenM), geom, green };
  }).filter(Boolean).sort((a, b) => a.n - b.n);
  // two holes with the same number (a neighbouring course in the search area): keep the one nearer this course
  const here = stub.lat != null && isFinite(stub.lat) ? [+stub.lat, +stub.lon] : null, away = h => here ? dist(here, centroid(h.geom)) : 0;
  const byN = new Map(), loose = [];
  for (const h of raw) { if (h.n >= 1 && h.n <= 36) { const o = byN.get(h.n); if (!o || away(h) < away(o)) byN.set(h.n, h); } else loose.push(h); }
  if (!byN.size) loose.forEach((h, i) => { if (i < 18) byN.set(i + 1, h); });
  // a stray hole numbered past 18 doesn't make a 19-hole course
  if ([...byN.keys()].filter(n => n > 18).length < 5) [...byN.keys()].forEach(n => { if (n > 18) byN.delete(n); });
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

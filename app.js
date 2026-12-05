'use strict';
{
/* ---------- basics ---------- */
const app = document.getElementById('app');
const modal = document.getElementById('modal');
const topinfo = document.getElementById('topinfo');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('gs.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('gs.' + k, JSON.stringify(v)); } catch (e) { toast('Could not save on this device'); } }
};
const S = {
  courses: store.get('courses', {}),
  players: store.get('players', [{ name: 'Me', hcp: '' }]),
  round: store.get('round', null),
  rounds: store.get('rounds', []),
  setup: store.get('setup', null),
  settings: Object.assign({ units: 'yd', putts: false }, store.get('settings', {})),
  skinPrefs: Object.assign({ on: true, net: false, carry: true, birdie: true, types: 'Sandy, Greenie, Chip-in, Other', value: '' }, store.get('skinprefs', {})),
  autoPick: false,
};
const save = (...keys) => keys.forEach(k => store.set(k === 'skinPrefs' ? 'skinprefs' : k, S[k]));

let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600);
}
function ask(msg, ok = 'OK', cancel = 'Cancel') {
  return new Promise(res => {
    modal.innerHTML = `<div class="dlg" role="dialog" aria-modal="true"><p>${esc(msg)}</p><div class="row"><button class="btn" data-r="0">${esc(cancel)}</button><button class="btn pri" data-r="1">${esc(ok)}</button></div></div>`;
    modal.hidden = false;
    modal.onclick = e => {
      const b = e.target.closest('[data-r]');
      if (!b && e.target !== modal) return;
      modal.hidden = true; modal.onclick = null;
      res(!!b && b.dataset.r === '1');
    };
    modal.querySelector('[data-r="1"]').focus();
  });
}

function choose(title, opts) {
  return new Promise(res => {
    modal.innerHTML = `<div class="dlg" role="dialog" aria-modal="true"><p><b>${esc(title)}</b></p><div class="choices">${opts.map((o, i) => `<button class="btn" data-c="${i}">${esc(o)}</button>`).join('')}</div><button class="btn ghost" data-c="-1" style="width:100%;margin-top:10px">Cancel</button></div>`;
    modal.hidden = false;
    modal.onclick = e => {
      const b = e.target.closest('[data-c]');
      if (!b && e.target !== modal) return;
      modal.hidden = true; modal.onclick = null;
      res(b && +b.dataset.c >= 0 ? opts[+b.dataset.c] : null);
    };
  });
}

/* ---------- formatting & geo ---------- */
const RAD = Math.PI / 180;
function dist(a, b) {
  const dLat = (b[0] - a[0]) * RAD, dLon = (b[1] - a[1]) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(s));
}
const pathLen = pts => pts.reduce((t, p, i) => i ? t + dist(pts[i - 1], p) : 0, 0);
const centroid = pts => { let a = 0, b = 0; for (const p of pts) { a += p[0]; b += p[1]; } return [a / pts.length, b / pts.length]; };
const YD = 1.09361;
const unit = () => S.settings.units === 'm' ? 'm' : 'yd';
const conv = m => Math.round(S.settings.units === 'm' ? m : m * YD);
const fmtLen = m => m ? conv(m) + ' ' + unit() : '';
const toPar = n => n === 0 ? 'E' : n > 0 ? '+' + n : '−' + Math.abs(n);
const scoreCls = d => d <= -2 ? 'eg' : d === -1 ? 'bd' : d === 0 ? 'pr' : d === 1 ? 'bg' : 'db';
const NAMES = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double bogey', 3: 'Triple bogey' };
const scoreName = (v, par) => v === 1 ? 'Hole in one!' : NAMES[v - par] || (v - par > 0 ? '+' + (v - par) : '');
const teeName = t => !t || t === 'default' ? 'Standard' : t.charAt(0).toUpperCase() + t.slice(1);
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fmtDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); };
const kmOrMi = m => S.settings.units === 'm' ? (m / 1000).toFixed(1) + ' km' : (m / 1609.34).toFixed(1) + ' mi';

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

/* ---------- scoring ---------- */
function recv(r, pi) {
  const n = r.holes.length; let ch = parseFloat(r.players[pi].hcp);
  const out = Array(n).fill(0);
  if (!isFinite(ch)) return out;
  if (n <= 9) ch = ch / 2;
  ch = Math.round(ch);
  const sg = Math.sign(ch), a = Math.abs(ch), base = Math.floor(a / n), ex = a % n;
  r.holes.map((h, i) => ({ i, k: h.hcp || 100 + i })).sort((x, y) => x.k - y.k)
    .forEach((o, rank) => { const rr = sg > 0 ? rank : n - 1 - rank; out[o.i] = sg * (base + (rr < ex ? 1 : 0)); });
  return out;
}
function totals(r, pi, from = 0, to = r.holes.length) {
  const rc = recv(r, pi); const t = { g: 0, par: 0, thru: 0, net: 0, pts: 0, putts: 0, toPar: 0, netToPar: 0 };
  for (let i = from; i < to; i++) {
    const v = r.s[pi][i]; if (v == null) continue;
    const par = r.holes[i].par;
    t.g += v; t.par += par; t.thru++; t.net += v - rc[i];
    t.pts += Math.max(0, 2 + par + rc[i] - v); t.putts += (r.p[pi] && r.p[pi][i]) || 0;
  }
  t.toPar = t.g - t.par; t.netToPar = t.net - t.par;
  return t;
}
const hasHcp = p => isFinite(parseFloat(p.hcp));
const skinsOn = r => !!(r.skins && r.skins.on && r.players.length > 1);
const sk = n => n + ' skin' + (n === 1 ? '' : 's');
function skinsCalc(r) {
  const k = r.skins, np = r.players.length, nh = r.holes.length;
  const o = { hole: [], won: Array(np).fill(0), bonus: Array(np).fill(0), cell: r.players.map(() => Array(nh).fill(0)), tags: r.players.map(() => []), carry: 0 };
  const rc = r.players.map((_, pi) => recv(r, pi));
  let carry = 0, blocked = false;
  for (let i = 0; i < nh; i++) {
    const h = r.holes[i];
    for (let pi = 0; pi < np; pi++) {
      const v = r.s[pi][i], list = (r.bx && r.bx[pi][i]) || [];
      const bird = k.birdie && v != null ? Math.max(0, h.par - v) : 0;
      const b = list.length + bird;
      o.bonus[pi] += b; o.cell[pi][i] += b;
      if (bird) o.tags[pi].push({ n: h.n, t: v - h.par <= -2 ? 'Eagle' : 'Birdie', x: bird });
      list.forEach(t => o.tags[pi].push({ n: h.n, t, x: 1 }));
    }
    const sc = r.s.map((s, pi) => s[i] == null ? null : s[i] - (k.net ? rc[pi][i] : 0));
    if (blocked || sc.some(v => v == null)) { o.hole.push({ st: 'open', worth: blocked ? null : 1 + carry, carried: carry }); if (k.carry) blocked = true; continue; }
    const min = Math.min(...sc), win = sc.filter(v => v === min).length === 1 ? sc.indexOf(min) : -1, worth = 1 + carry;
    if (win >= 0) { o.won[win] += worth; o.cell[win][i] += worth; o.hole.push({ st: 'won', p: win, worth, carried: carry }); carry = 0; }
    else { o.hole.push({ st: 'tie', worth, carried: carry }); carry = k.carry ? worth : 0; }
  }
  o.carry = blocked ? 0 : carry;
  o.total = o.won.map((w, pi) => w + o.bonus[pi]);
  const v = parseFloat(String(k.value).replace(/[^0-9.]/g, '')), all = o.total.reduce((a, b) => a + b, 0);
  o.money = v > 0 ? o.total.map(t => v * (t * np - all)) : null;
  return o;
}
const money = n => (n < 0 ? '−$' : n > 0 ? '+$' : '$') + Math.abs(n).toFixed(Math.abs(n) % 1 ? 2 : 0);
const courseHole = (r, i) => { const c = S.courses[r.courseId]; return c && c.holes.find(h => h.n === r.holes[i].n); };

/* ---------- GPS while playing ---------- */
let watchId = null, lastFix = null;
function startWatch(fn) {
  if (!('geolocation' in navigator)) return fn(null, 'This browser cannot share your location');
  watchId = navigator.geolocation.watchPosition(
    p => { lastFix = [p.coords.latitude, p.coords.longitude]; fn(lastFix); },
    e => fn(null, e.code === 1 ? 'Location is off for this app' : 'Waiting for GPS…'),
    { enableHighAccuracy: true, maximumAge: 4000, timeout: 30000 });
}
function stopWatch() { if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null; }

function holeSVG(ch, me) {
  const g = ch.geom, o = g[0], k = Math.cos(o[0] * RAD);
  const xy = p => [(p[1] - o[1]) * k * 111320, (p[0] - o[0]) * 110540];
  const e = xy(g[g.length - 1]), a = Math.atan2(e[0], e[1]), c = Math.cos(a), s = Math.sin(a);
  const T = p => { const [x, y] = xy(p); return [x * c - y * s, -(x * s + y * c)]; };
  const line = g.map(T), grn = ch.green ? ch.green.map(T) : null, end = line[line.length - 1];
  const pts = line.concat(grn || []);
  let meP = null;
  if (me) { const p = T(me); if (Math.hypot(p[0] - end[0], p[1] - end[1]) < 750) { meP = p; pts.push(p); } }
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), pad = 36;
  const H = y1 - y0 + pad * 2, W = Math.max(x1 - x0 + pad * 2, H * 0.6), cx = (x0 + x1) / 2;
  const P = arr => arr.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  const gc = grn ? centroid(grn) : end;
  return `<svg viewBox="${(cx - W / 2).toFixed(1)} ${(y0 - pad).toFixed(1)} ${W.toFixed(1)} ${H.toFixed(1)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map of hole ${ch.n}">
<polyline points="${P(line)}" class="fw"/>
${grn ? `<polygon points="${P(grn)}" class="gr"/>` : `<circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="15" class="gr"/>`}
<rect x="${(line[0][0] - 8).toFixed(1)}" y="${(line[0][1] - 5).toFixed(1)}" width="16" height="10" rx="2" class="tee"/>
<line x1="${gc[0].toFixed(1)}" y1="${gc[1].toFixed(1)}" x2="${gc[0].toFixed(1)}" y2="${(gc[1] - 24).toFixed(1)}" class="pole"/>
<path d="M${gc[0].toFixed(1)} ${(gc[1] - 24).toFixed(1)}l15 4.5l-15 4.5z" class="flag"/>
${meP ? `<circle cx="${meP[0].toFixed(1)}" cy="${meP[1].toFixed(1)}" r="14" class="ring"/><circle cx="${meP[0].toFixed(1)}" cy="${meP[1].toFixed(1)}" r="7" class="me"/>` : ''}
</svg>`;
}
function showDist(ch, fix, err) {
  const box = document.getElementById('dist'); if (!box) return;
  if (!fix) { box.innerHTML = `<small>${esc(err || 'Waiting for GPS…')}</small>`; return; }
  const target = ch.green ? centroid(ch.green) : ch.geom[ch.geom.length - 1];
  const mid = dist(fix, target);
  if (mid > 1200) { box.innerHTML = `<small>You're ${kmOrMi(mid)}<br>from this green</small>`; }
  else {
    let fb = '';
    if (ch.green) { const ds = ch.green.map(p => dist(fix, p)); fb = `<div class="fb"><span>F ${conv(Math.min(...ds))}</span><span>B ${conv(Math.max(...ds))}</span></div>`; }
    box.innerHTML = `<b>${conv(mid)}</b><small>${unit()} to middle</small>${fb}`;
  }
  const map = document.getElementById('map');
  if (map) map.querySelector('svg').outerHTML = holeSVG(ch, fix);
}

/* ---------- router ---------- */
const go = h => { if (location.hash === '#' + h) route(); else location.hash = h; };
function route() {
  stopWatch();
  const h = location.hash.slice(1) || 'home';
  const i = h.indexOf('-'), v = i < 0 ? h : h.slice(0, i), arg = i < 0 ? '' : h.slice(i + 1);
  topinfo.textContent = S.round && v !== 'home' ? S.round.courseName : '';
  (views[v] || views.home)(arg);
  window.scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* ---------- views ---------- */
const OSM = '<p class="foot">Course maps and scorecards from <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>. Missing or wrong pars? Fix them in the app with Edit; they\'re saved for next time.</p>';
const F = { status: 'idle', list: [], msg: '', at: 0, q: '', res: null, rmsg: '' };

const views = {
  home() {
    const r = S.round;
    const recent = Object.values(S.courses).filter(c => c.used).sort((a, b) => b.used - a.used).slice(0, 5);
    let h = '<div class="wrap">';
    if (r) {
      const t = totals(r, 0);
      h += `<section class="panel"><p class="mute small">Round in progress · ${esc(fmtDate(r.date))}</p><h2>${esc(r.courseName)}</h2>
<p>${esc(r.players[0].name)}: ${t.thru ? `<b>${t.g}</b> (${toPar(t.toPar)}) thru ${t.thru}` : 'no scores yet'}</p>
<div class="row"><button class="btn pri" data-a="resume">Resume · hole ${r.holes[r.cur].n}</button><button class="btn" data-a="card">Scorecard</button></div></section>`;
    }
    h += `<section class="hero"><h1>${r ? 'New round' : 'Ready to play?'}</h1><p>We'll use your location to find the course you're on and load its scorecard.</p>
<button class="btn pri big" data-a="start">Find my course</button></section>`;
    if (recent.length) h += `<h3>Recent courses</h3><ul class="list">${recent.map(c => `<li><button class="item" data-a="recent" data-id="${esc(c.id)}"><span class="grow"><b>${esc(c.name)}</b><span class="mute small">${c.holes.length} holes · par ${c.holes.reduce((s, x) => s + x.par, 0)}</span></span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>`;
    h += `<ul class="list"><li><button class="item" data-a="history"><span class="grow"><b>Round history</b><span class="mute small">${S.rounds.length} saved round${S.rounds.length === 1 ? '' : 's'}</span></span><span aria-hidden="true">›</span></button></li></ul>
<section class="panel"><h3>Settings</h3>
<label class="f">Distances</label><div class="seg" style="margin-bottom:12px"><button data-a="units" data-v="yd" aria-pressed="${S.settings.units === 'yd'}">Yards</button><button data-a="units" data-v="m" aria-pressed="${S.settings.units === 'm'}">Metres</button></div>
<label class="f">Track putts</label><div class="seg"><button data-a="putts" data-v="1" aria-pressed="${S.settings.putts}">On</button><button data-a="putts" data-v="0" aria-pressed="${!S.settings.putts}">Off</button></div></section>
${installEvt ? '<button class="btn dark big" data-a="install" style="margin-bottom:12px">Install app on this phone</button>' : ''}
<p class="foot">${standalone() ? 'Your rounds are saved on this phone.' : 'Add this app to your home screen: in Chrome tap ⋮ → Add to home screen → Install; in Samsung Internet tap ≡ → Add page to → Home screen; on iPhone use Safari → Share → Add to Home Screen. Your rounds are saved on this phone.'}</p></div>`;
    app.innerHTML = h;
  },

  find() {
    app.innerHTML = `<div class="wrap"><h1>Pick your course</h1><section id="near"></section>
<form class="search" id="sf"><input type="search" id="q" placeholder="Course name or town" value="${esc(F.q)}" aria-label="Search courses" enterkeyhint="search"><button class="btn dark">Search</button></form>
<section id="sres"></section>
<button class="btn ghost" data-a="manual" style="width:100%">Enter a scorecard by hand</button>${OSM}</div>`;
    renderNear(); renderRes();
    if (F.status === 'idle' || F.status === 'error' || Date.now() - F.at > 120000) locateNear();
  },

  setup() {
    const su = S.setup, c = su && S.courses[su.courseId];
    if (!c) return go('home');
    su.skins = su.skins || Object.assign({}, S.skinPrefs);
    const spans = spanOpts(c);
    if (!spans.some(o => o.v === su.span)) su.span = spans[0].v;
    const idx = spanIdx(c, su.span);
    const par = idx.reduce((s, i) => s + c.holes[i].par, 0);
    const len = idx.reduce((s, i) => s + (holeLen(c.holes[i], su.tee) || 0), 0);
    const note = c.manual ? 'Scorecard entered by hand.' : c.edited ? 'Scorecard from the map, with your edits.' :
      c.mapped === 0 ? 'This course has no hole data on the map yet. Pars are set to 4; tap Edit scorecard to fix them once and they\'ll be remembered.' :
      c.missing ? `Map data is missing ${c.missing} hole${c.missing > 1 ? 's' : ''} (set to par 4). Check them with Edit scorecard.` : `Scorecard loaded from the map: ${c.mapped} holes.`;
    app.innerHTML = `<div class="wrap"><p class="mute small"><a href="#find">Not this course?</a></p><h1>${esc(c.name)}</h1>
<p><b>Par ${par}</b>${len ? ` · ${fmtLen(len)}` : ''} · ${idx.length} holes</p><p class="mute small">${esc(note)}</p>
<section class="panel">
${spans.length > 1 ? `<label class="f">Holes</label><div class="seg" style="margin-bottom:14px">${spans.map(o => `<button data-a="span" data-v="${o.v}" aria-pressed="${o.v === su.span}">${o.l}</button>`).join('')}</div>` : ''}
${c.tees.length > 1 ? `<label class="f">Tees</label><div class="seg" style="margin-bottom:14px">${c.tees.map(t => `<button data-a="tee" data-v="${esc(t)}" aria-pressed="${t === su.tee}">${esc(teeName(t))}</button>`).join('')}</div>` : ''}
<label class="f">Players · handicap is optional (for net and Stableford)</label>
<div id="plist">${su.players.map((p, i) => `<div class="prow"><input type="text" data-pf="name" data-i="${i}" value="${esc(p.name)}" placeholder="Name" aria-label="Player ${i + 1} name" autocomplete="off"><input type="text" inputmode="decimal" data-pf="hcp" data-i="${i}" value="${esc(p.hcp)}" placeholder="Hcp" aria-label="Player ${i + 1} handicap"><button class="x" data-a="delp" data-i="${i}" aria-label="Remove player" ${su.players.length < 2 ? 'disabled' : ''}>×</button></div>`).join('')}</div>
${su.players.length < 6 ? '<button class="btn ghost" data-a="addp">+ Add player</button>' : ''}
</section>
${su.players.length > 1 ? skinsPanel(su.skins) : ''}
<div class="row"><button class="btn" data-a="edit">Edit scorecard</button><button class="btn pri" data-a="begin">Start round</button></div>${OSM}</div>`;
  },

  hole() {
    const r = S.round; if (!r) return go('home');
    const i = r.cur, h = r.holes[i], ch = courseHole(r, i), hasMap = ch && ch.geom && ch.geom.length > 1;
    const last = i === r.holes.length - 1;
    const SK = skinsOn(r) ? skinsCalc(r) : null, hs = SK && SK.hole[i];
    const rows = r.players.map((p, pi) => {
      const v = r.s[pi][i], t = totals(r, pi), rc = recv(r, pi)[i], pv = r.p[pi][i];
      const sub = (v != null ? `<b style="display:inline;font-size:14px">${esc(scoreName(v, h.par))}</b> · ` : '') + (t.thru ? `${toPar(t.toPar)} thru ${t.thru}` : 'Even') + (SK ? ` · ${sk(SK.total[pi])}` : '');
      const bird = SK && r.skins.birdie && v != null && v < h.par ? h.par - v : 0;
      const skr = SK ? `<div class="skrow">${hs.st === 'won' && hs.p === pi ? `<span class="pill win">Won hole · ${sk(hs.worth)}</span>` : ''}${bird ? `<span class="pill auto">${v - h.par <= -2 ? 'Eagle' : 'Birdie'} +${bird}</span>` : ''}${((r.bx[pi] || [])[i] || []).map((b, bi) => `<button class="pill" data-a="rmsk" data-p="${pi}" data-b="${bi}" aria-label="Remove ${esc(b)} skin">${esc(b)} +1 <span aria-hidden="true">×</span></button>`).join('')}<button class="addsk" data-a="addsk" data-p="${pi}">+ Skin</button></div>` : '';
      return `<div class="pl ${hs && hs.st === 'won' && hs.p === pi ? 'winner' : ''}"><div><b>${esc(p.name)} ${rc > 0 ? `<span class="dots" title="${rc} handicap stroke${rc > 1 ? 's' : ''}">${'●'.repeat(rc)}</span>` : ''}</b><span class="sub">${sub}</span></div>
<div class="step"><button data-a="dec" data-p="${pi}" aria-label="${esc(p.name)} one fewer">−</button><button data-a="set" data-p="${pi}" class="val ${v == null ? 'unset' : scoreCls(v - h.par)}" aria-label="${esc(p.name)} score">${v ?? h.par}</button><button data-a="inc" data-p="${pi}" aria-label="${esc(p.name)} one more">+</button></div>
${S.settings.putts ? `<div class="putts"><span class="mute">Putts</span><div class="step"><button data-a="pdec" data-p="${pi}" aria-label="Fewer putts">−</button><button class="val ${pv == null ? 'unset' : ''}" data-a="pset" data-p="${pi}">${pv ?? 2}</button><button data-a="pinc" data-p="${pi}" aria-label="More putts">+</button></div></div>` : ''}${skr}</div>`;
    }).join('');
    app.innerHTML = `<div class="holev" id="hv">
<div class="hh"><div class="num"><small>HOLE</small>${h.n}</div><div class="facts"><span><small>Par</small>${h.par}</span>${h.len ? `<span><small>${unit() === 'm' ? 'Metres' : 'Yards'}</small>${conv(h.len)}</span>` : ''}<span><small>Hcp</small>${h.hcp ?? '–'}</span></div><button class="icon" data-a="edit">Edit</button></div>
${hasMap ? `<div class="map" id="map">${holeSVG(ch, lastFix)}<div class="dist" id="dist"><small>Waiting for GPS…</small></div></div>` : `<div class="nomap mute">No map of this hole yet, so no GPS yardage. Scoring works as normal.</div>`}
${SK ? `<div class="skbar">${skinStatus(r, SK, i)}</div>` : ''}
${rows}
<div class="strip" aria-label="Jump to hole">${r.holes.map((x, k) => `<button data-a="jump" data-i="${k}" class="${r.s.every(s => s[k] != null) ? 'done' : ''} ${k === i ? 'cur' : ''}" aria-label="Hole ${x.n}">${x.n}</button>`).join('')}</div>
<nav class="holenav"><button class="btn" data-a="prev" ${i === 0 ? 'disabled' : ''}>‹ ${i ? 'Hole ' + r.holes[i - 1].n : 'Prev'}</button><button class="btn" data-a="card">Card</button><button class="btn ${r.s.every(s => s[i] != null) ? 'pri' : 'dark'}" data-a="next">${last ? 'Finish' : 'Hole ' + r.holes[i + 1].n + ' ›'}</button></nav></div>`;
    if (hasMap) { if (lastFix) showDist(ch, lastFix); startWatch((fix, err) => showDist(ch, fix, err)); }
    swipe(document.getElementById('hv'));
  },

  card(id) {
    const past = id ? S.rounds.find(x => x.id === id) : null, r = past || S.round;
    if (!r) return go(id ? 'history' : 'home');
    const n = r.holes.length, nines = [];
    for (let a = 0; a < n; a += 9) nines.push([a, Math.min(a + 9, n)]);
    const lbl = k => nines.length === 2 ? (k ? 'In' : 'Out') : 'Sub';
    const row = (name, cell, tot, cls = '') => `<tr class="${cls}"><td>${name}</td>${nines.map(([a, b], k) => { let s = ''; for (let i = a; i < b; i++) s += cell(i); return s + (nines.length > 1 ? `<td class="tot">${tot(a, b, k)}</td>` : ''); }).join('')}<td class="tot">${tot(0, n)}</td></tr>`;
    const sumPar = (a, b) => r.holes.slice(a, b).reduce((s, x) => s + x.par, 0);
    const sumLen = (a, b) => { const s = r.holes.slice(a, b).reduce((t, x) => t + (x.len || 0), 0); return s ? conv(s) : ''; };
    let t = `<table class="card"><thead>${row('Hole', i => `<th>${r.holes[i].n}</th>`, (a, b, k) => k == null ? 'Tot' : lbl(k)).replace(/<td/g, '<th').replace(/<\/td>/g, '</th>')}</thead><tbody>`;
    if (r.holes.some(x => x.len)) t += row(unit() === 'm' ? 'Metres' : 'Yards', i => `<td>${r.holes[i].len ? conv(r.holes[i].len) : ''}</td>`, sumLen, 'meta');
    t += row('Hcp', i => `<td>${r.holes[i].hcp ?? ''}</td>`, () => '', 'meta');
    t += row('Par', i => `<td>${r.holes[i].par}</td>`, sumPar);
    r.players.forEach((p, pi) => {
      t += row(esc(p.name), i => { const v = r.s[pi][i]; return `<td class="sc ${v != null ? scoreCls(v - r.holes[i].par) : ''} ${past ? '' : 'go'}" ${past ? '' : `data-a="jump" data-i="${i}"`}><span>${v ?? ''}</span></td>`; },
        (a, b) => { const x = totals(r, pi, a, b); return x.thru ? x.g : ''; });
    });
    t += '</tbody></table>';
    const sums = r.players.map((p, pi) => {
      const x = totals(r, pi);
      return `<div class="panel"><b>${esc(p.name)}</b><div class="big">${x.thru ? x.g : '–'}</div><span class="mute">${x.thru ? toPar(x.toPar) + (x.thru < n ? ` thru ${x.thru}` : '') : 'No scores'}</span>
${hasHcp(p) && x.thru ? `<div class="kv"><span>Net</span><b>${x.net} (${toPar(x.netToPar)})</b></div><div class="kv"><span>Stableford</span><b>${x.pts} pts</b></div>` : ''}
${S.settings.putts && x.putts ? `<div class="kv"><span>Putts</span><b>${x.putts}</b></div>` : ''}</div>`;
    }).join('');
    app.innerHTML = `<div class="wrap"><p class="mute small">${esc(fmtDate(r.date))}${r.tee && r.tee !== 'default' ? ' · ' + esc(teeName(r.tee)) + ' tees' : ''}</p><h1>${esc(r.courseName)}</h1>
<div class="sum">${sums}</div><div class="scroll">${t}</div>${skinsOn(r) ? skinsCard(r, past) : ''}
${past ? `<div class="row"><button class="btn dark" data-a="share" data-id="${esc(r.id)}">Share scores</button><button class="btn danger" data-a="delround" data-id="${esc(r.id)}">Delete round</button></div>`
      : `<div class="row"><button class="btn" data-a="resume">Back to hole ${r.holes[r.cur].n}</button><button class="btn dark" data-a="share">Share scores</button></div><div style="height:10px"></div><button class="btn pri big" data-a="finish">Finish &amp; save round</button>`}</div>`;
  },

  edit() {
    const cid = S.round ? S.round.courseId : S.setup && S.setup.courseId, c = S.courses[cid];
    if (!c) return go('home');
    const tee = (S.round ? S.round.tee : S.setup.tee) || c.tees[0] || 'default';
    app.innerHTML = `<div class="wrap"><h1>Edit scorecard</h1><p class="mute">Changes are saved for this course on this phone${S.round ? ' and update the round you\'re playing' : ''}.</p>
<form id="ef"><label class="f" for="cn">Course name</label><input type="text" id="cn" value="${esc(c.name)}" style="margin-bottom:14px">
${c.manual ? `<label class="f">Number of holes</label><div class="seg" style="margin-bottom:14px"><button type="button" data-a="nholes" data-v="9" aria-pressed="${c.holes.length === 9}">9</button><button type="button" data-a="nholes" data-v="18" aria-pressed="${c.holes.length === 18}">18</button></div>` : ''}
<div class="panel" style="padding:8px"><table class="ed"><thead><tr><th>Hole</th><th>Par</th><th>Hcp</th><th>${c.tees.length > 1 ? esc(teeName(tee)) + ' ' : 'Length '}(${unit()})</th></tr></thead><tbody>
${c.holes.map((h, i) => { const L = holeLen(h, tee); return `<tr><td>${h.n}</td><td><input type="number" inputmode="numeric" min="3" max="6" name="par${i}" value="${h.par}" aria-label="Hole ${h.n} par"></td><td><input type="number" inputmode="numeric" min="1" max="36" name="hcp${i}" value="${h.hcp ?? ''}" aria-label="Hole ${h.n} handicap"></td><td><input type="number" inputmode="numeric" min="0" name="len${i}" value="${L ? conv(L) : ''}" aria-label="Hole ${h.n} length"></td></tr>`; }).join('')}
</tbody></table></div>
<div class="row"><button type="button" class="btn" data-a="cancel">Cancel</button><button class="btn pri">Save scorecard</button></div></form>
${c.manual ? '' : `<button class="btn ghost" data-a="reload" style="width:100%;margin-top:12px">Reload from map data</button>`}${OSM}</div>`;
  },

  history() {
    const rs = S.rounds, me = (S.players[0] && S.players[0].name) || '';
    const full = rs.map(r => ({ r, pi: Math.max(0, r.players.findIndex(p => p.name === me)) }))
      .filter(({ r, pi }) => r.holes.length === 18 && r.s[pi].every(v => v != null)).map(({ r, pi }) => totals(r, pi).g);
    const stats = full.length ? `<section class="panel"><div class="sum" style="margin:0"><div><span class="mute small">18-hole rounds</span><div class="big">${full.length}</div></div><div><span class="mute small">Average</span><div class="big">${(full.reduce((a, b) => a + b, 0) / full.length).toFixed(1)}</div></div><div><span class="mute small">Best</span><div class="big">${Math.min(...full)}</div></div></div><p class="mute small" style="margin:8px 0 0">For ${esc(me)}, complete 18-hole rounds.</p></section>` : '';
    app.innerHTML = `<div class="wrap"><h1>Round history</h1>${stats}${rs.length ? `<ul class="list">${rs.map(r => { const t = totals(r, 0); return `<li><button class="item" data-a="past" data-id="${esc(r.id)}"><span class="grow"><b>${esc(r.courseName)}</b><span class="mute small">${esc(fmtDate(r.date))} · ${r.holes.length} holes · ${esc(r.players.map(p => p.name).join(', '))}</span></span><span class="r">${t.thru ? t.g + ' <span class="mute">(' + toPar(t.toPar) + ')</span>' : '–'}</span></button></li>`; }).join('')}</ul>` : '<p class="mute">No rounds yet. Finished rounds show up here.</p>'}
<a class="btn" href="#home">Home</a></div>`;
  },
};

function skinsCard(r, past) {
  const SK = skinsCalc(r), k = r.skins;
  const lead = Math.max(...SK.total);
  const panels = r.players.map((p, pi) => `<div class="panel ${lead > 0 && SK.total[pi] === lead ? 'lead' : ''}"><b>${esc(p.name)}</b><div class="big">${SK.total[pi]}</div><span class="mute">skin${SK.total[pi] === 1 ? '' : 's'}</span>
<div class="kv"><span>Won on holes</span><b>${SK.won[pi]}</b></div><div class="kv"><span>Bonus</span><b>${SK.bonus[pi]}</b></div>${SK.money ? `<div class="kv"><span>Settle</span><b>${money(SK.money[pi])}</b></div>` : ''}</div>`).join('');
  const rows = r.holes.map((h, i) => { const hs = SK.hole[i];
    const note = hs.st === 'tie' ? ` <small class="mute">${k.carry ? 'carry' : 'tie'}</small>` : '';
    return `<tr><td${past ? '' : ` class="go" data-a="jump" data-i="${i}"`}>${h.n}${note}</td>${r.players.map((_, pi) => `<td class="${hs.st === 'won' && hs.p === pi ? 'skw' : ''}">${SK.cell[pi][i] || ''}</td>`).join('')}</tr>`; }).join('');
  const tags = r.players.map((p, pi) => SK.tags[pi].length ? `<li><b>${esc(p.name)}:</b> ${SK.tags[pi].map(x => `${esc(x.t)}${x.x > 1 ? ' ×' + x.x : ''} (${x.n})`).join(', ')}</li>` : '').join('');
  return `<h2 style="margin-top:8px">Skins</h2><p class="mute small">${k.net ? 'Net' : 'Gross'} scores · ties ${k.carry ? 'carry over' : 'are dropped'}${k.birdie ? ' · birdie bonus on' : ''}${SK.money ? ` · $${esc(String(k.value).replace(/[^0-9.]/g, ''))} a skin` : ''}</p>
<div class="sum">${panels}</div>
<div class="scroll"><table class="card skt"><thead><tr><th>Hole</th>${r.players.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${rows}
<tr class="tot"><td>Total</td>${SK.total.map(x => `<td>${x}</td>`).join('')}</tr></tbody></table></div>
${SK.carry ? `<p class="mute">${sk(SK.carry)} carried past the last hole and ${SK.carry === 1 ? 'was' : 'were'} not won.</p>` : ''}
${tags ? `<h3>Bonus skins</h3><ul class="bonus">${tags}</ul><p class="mute small">Hole number in brackets.</p>` : ''}`;
}
function skinStatus(r, SK, i) {
  const hs = SK.hole[i], c = hs.carried ? ` (${hs.carried} carried over)` : '';
  if (hs.st === 'won') return `<b>${esc(r.players[hs.p].name)}</b> wins ${sk(hs.worth)}${c}`;
  if (hs.st === 'tie') return r.skins.carry ? `Tied · ${sk(hs.worth)} carry to the next hole` : 'Tied · no skin on this hole';
  if (hs.worth == null) return 'Skin on this hole: finish scoring the earlier holes first';
  return `This hole is worth <b>${sk(hs.worth)}</b>${c}`;
}
function skinsPanel(k) {
  const seg = (key, a, b) => `<div class="seg" style="margin-bottom:14px"><button data-a="skset" data-k="${key}" data-v="1" aria-pressed="${!!k[key]}">${a}</button><button data-a="skset" data-k="${key}" data-v="0" aria-pressed="${!k[key]}">${b}</button></div>`;
  return `<section class="panel"><h3>Skins game</h3>${seg('on', 'Playing skins', 'No skins')}
${k.on ? `<label class="f">Lowest score wins the hole using</label>${seg('net', 'Net scores', 'Gross scores')}
<label class="f">When players tie a hole</label>${seg('carry', 'Skin carries over', 'Skin is dropped')}
<label class="f">Birdie bonus (+1 skin for a birdie, +2 for an eagle)</label>${seg('birdie', 'On', 'Off')}
<label class="f" for="skt">Extra skins you can add on any hole (comma separated)</label><input type="text" id="skt" data-sk="types" value="${esc(k.types)}" style="margin-bottom:14px">
<label class="f" for="skv">Value of a skin, optional (each other player pays the winner)</label><input type="text" inputmode="decimal" id="skv" data-sk="value" value="${esc(k.value)}" placeholder="$ per skin">` : ''}</section>`;
}
function renderNear() {
  const el = document.getElementById('near'); if (!el) return;
  if (F.status === 'locating' || F.status === 'searching' || F.status === 'idle') {
    el.innerHTML = `<p class="panel"><span class="spin"></span>${F.status === 'searching' ? 'Looking for golf courses around you…' : 'Getting your location…'}</p>`; return;
  }
  if (F.status === 'error') { el.innerHTML = `<div class="panel"><p>${esc(F.msg)}</p><button class="btn" data-a="relocate">Try again</button></div>`; return; }
  if (!F.list.length) { el.innerHTML = `<div class="panel"><p>No golf courses found within 10 km of you. Search by name below.</p><button class="btn" data-a="relocate">Try again</button></div>`; return; }
  el.innerHTML = `<h3>Near you</h3><ul class="list">${F.list.slice(0, 12).map((c, i) => `<li><button class="item" data-a="near" data-i="${i}"><span class="grow"><b>${esc(c.name)}</b><span class="mute small">${c.inside ? "You're on this course" : kmOrMi(c.d) + ' away'}</span></span>${c.inside ? '<span class="tag">Here</span>' : '<span aria-hidden="true">›</span>'}</button></li>`).join('')}</ul>
<p><button class="btn ghost" data-a="relocate">↻ Refresh location</button></p>`;
}
function renderRes() {
  const el = document.getElementById('sres'); if (!el) return;
  if (F.res === 'busy') { el.innerHTML = '<p class="panel"><span class="spin"></span>Searching…</p>'; return; }
  if (F.rmsg) { el.innerHTML = `<p class="panel">${esc(F.rmsg)}</p>`; return; }
  if (!F.res) { el.innerHTML = ''; return; }
  el.innerHTML = F.res.length ? `<h3>Search results</h3><ul class="list">${F.res.map((c, i) => `<li><button class="item" data-a="res" data-i="${i}"><span class="grow"><b>${esc(c.name)}</b><span class="mute small">${esc(c.addr)}</span></span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>`
    : '<p class="panel">No golf courses matched. Try the town name, or enter the scorecard by hand.</p>';
}
async function locateNear() {
  F.status = 'locating'; renderNear();
  try {
    const [la, lo] = await locate();
    F.status = 'searching'; renderNear();
    F.list = await nearby(la, lo); F.status = 'done'; F.at = Date.now();
    const inside = F.list.filter(c => c.inside);
    if (S.autoPick && inside.length === 1 && location.hash === '#find') { S.autoPick = false; return pickCourse(inside[0]); }
  } catch (e) { F.status = 'error'; F.msg = e.message || 'Something went wrong.'; }
  S.autoPick = false; renderNear();
}
async function pickCourse(stub) {
  let c = S.courses[stub.id];
  if (!c) {
    app.innerHTML = `<div class="wrap"><p class="panel"><span class="spin"></span>Loading the scorecard for <b>${esc(stub.name)}</b>…</p></div>`;
    try { c = await fetchCourse(stub); }
    catch (e) { toast(e.message || 'Could not load that course'); return route(); }
    S.courses[c.id] = c; save('courses');
  }
  S.setup = { courseId: c.id, tee: c.tees[0] || '', span: '', players: S.players.map(p => ({ name: p.name, hcp: p.hcp })), skins: Object.assign({}, S.skinPrefs) };
  save('setup');
  if (location.hash === '#setup') route(); else location.hash = 'setup';
}
function spanOpts(c) {
  const k = Math.ceil(c.holes.length / 9), o = [];
  const lab = n => `${c.holes[n * 9].n}–${c.holes[Math.min(n * 9 + 8, c.holes.length - 1)].n}`;
  if (k === 1) return [{ v: '0', l: c.holes.length + ' holes' }];
  for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) o.push({ v: a + ',' + b, l: k === 2 ? '18 holes' : `Holes ${lab(a)} + ${lab(b)}` });
  for (let a = 0; a < k; a++) o.push({ v: String(a), l: k === 2 ? (a ? 'Back 9' : 'Front 9') : `Holes ${lab(a)}` });
  return o;
}
const spanIdx = (c, v) => v.split(',').flatMap(n => { const a = +n * 9; return c.holes.slice(a, a + 9).map((_, j) => a + j); });

function swipe(el) {
  let x0 = null, y0 = 0;
  el.addEventListener('touchstart', e => { if (e.target.closest('.step,.strip,.holenav')) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener('touchend', e => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) moveHole(dx < 0 ? 1 : -1);
  }, { passive: true });
}
function moveHole(d) {
  const r = S.round, n = r.cur + d;
  if (n < 0) return;
  if (n >= r.holes.length) return go('card');
  r.cur = n; save('round'); views.hole(); window.scrollTo(0, 0);
}
function bump(pi, key, fn) {
  const r = S.round, i = r.cur; r[key][pi][i] = fn(r[key][pi][i], r.holes[i].par); save('round');
  const y = window.scrollY; views.hole(); window.scrollTo(0, y);
}
function shareText(r) {
  const lines = [`${r.courseName} · ${fmtDate(r.date)}`];
  r.players.forEach((p, pi) => {
    const t = totals(r, pi); if (!t.thru) return;
    lines.push(`${p.name}: ${t.g} (${toPar(t.toPar)})${t.thru < r.holes.length ? ` thru ${t.thru}` : ''}${hasHcp(p) ? ` · net ${t.net} · ${t.pts} pts` : ''}`);
    lines.push('  ' + r.s[pi].map(v => v ?? '-').join(' '));
  });
  if (skinsOn(r)) {
    const SK = skinsCalc(r);
    lines.push('', 'Skins: ' + r.players.map((p, pi) => `${p.name} ${SK.total[pi]}${SK.money ? ' (' + money(SK.money[pi]) + ')' : ''}`).join(', '));
  }
  return lines.join('\n');
}
async function finishRound() {
  const r = S.round, empty = r.holes.filter((_, i) => r.s.every(s => s[i] == null)).length;
  if (!r.s.some(s => s.some(v => v != null))) {
    if (!await ask('No scores entered. Discard this round?', 'Discard')) return;
    S.round = null; save('round'); return go('home');
  }
  if (empty && !await ask(`${empty} hole${empty > 1 ? 's have' : ' has'} no score. Finish and save anyway?`, 'Save round')) return;
  S.rounds.unshift(r); S.round = null; save('rounds', 'round');
  toast('Round saved'); go('card-' + r.id);
}

/* ---------- actions ---------- */
const acts = {
  async start() {
    if (S.round && !await ask('You have a round in progress. Finish and save it, then start a new one?', 'Finish it')) return;
    if (S.round) { const r = S.round; if (r.s.some(s => s.some(v => v != null))) S.rounds.unshift(r); S.round = null; save('round', 'rounds'); }
    S.autoPick = true; F.status = 'idle'; go('find');
  },
  resume: () => go('hole'), card: () => go('card'), history: () => go('history'), edit: () => go('edit'),
  past: b => go('card-' + b.dataset.id),
  recent: b => { const c = S.courses[b.dataset.id]; if (c) { if (S.round) return toast('Finish your current round first'); pickCourse(c); } },
  units: b => { S.settings.units = b.dataset.v; save('settings'); route(); },
  putts: b => { S.settings.putts = b.dataset.v === '1'; save('settings'); route(); },
  relocate: () => locateNear(),
  near: b => pickCourse(F.list[+b.dataset.i]),
  res: b => pickCourse(F.res[+b.dataset.i]),
  manual() {
    const id = 'manual/' + Date.now().toString(36);
    S.courses[id] = { id, name: 'My course', manual: true, holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4, hcp: null, m: {}, lenM: 0 })), tees: [], mapped: 0, missing: 0 };
    S.setup = { courseId: id, tee: '', span: '', players: S.players.map(p => ({ name: p.name, hcp: p.hcp })), skins: Object.assign({}, S.skinPrefs) };
    save('courses', 'setup'); go('edit');
  },
  span: b => { S.setup.span = b.dataset.v; save('setup'); views.setup(); },
  tee: b => { S.setup.tee = b.dataset.v; save('setup'); views.setup(); },
  addp: () => { S.setup.players.push({ name: '', hcp: '' }); save('setup'); views.setup(); const ins = app.querySelectorAll('[data-pf="name"]'); ins[ins.length - 1].focus(); },
  delp: b => { S.setup.players.splice(+b.dataset.i, 1); save('setup'); views.setup(); },
  begin() {
    const su = S.setup, c = S.courses[su.courseId];
    const players = su.players.map(p => ({ name: p.name.trim(), hcp: String(p.hcp).trim() })).filter(p => p.name);
    if (!players.length) players.push({ name: 'Me', hcp: '' });
    const idx = spanIdx(c, su.span || spanOpts(c)[0].v);
    S.round = {
      id: Date.now().toString(36), courseId: c.id, courseName: c.name, date: today(), tee: su.tee,
      holes: idx.map(i => { const h = c.holes[i]; return { n: h.n, par: h.par, hcp: h.hcp, len: holeLen(h, su.tee) }; }),
      players, s: players.map(() => idx.map(() => null)), p: players.map(() => idx.map(() => null)), cur: 0,
      bx: players.map(() => idx.map(() => [])),
      skins: Object.assign({}, su.skins, { types: String(su.skins.types).split(',').map(t => t.trim()).filter(Boolean).slice(0, 8) }),
    };
    if (!S.round.skins.types.length) S.round.skins.types = ['Bonus'];
    S.players = players; S.skinPrefs = su.skins; save('skinPrefs'); c.used = Date.now(); S.setup = null;
    save('round', 'players', 'courses', 'setup'); go('hole');
  },
  set: b => bump(+b.dataset.p, 's', (v, par) => v ?? par),
  inc: b => bump(+b.dataset.p, 's', (v, par) => Math.min(15, (v ?? par) + 1)),
  dec: b => bump(+b.dataset.p, 's', (v, par) => v == null ? Math.max(1, par - 1) : v <= 1 ? null : v - 1),
  pset: b => bump(+b.dataset.p, 'p', v => v ?? 2),
  pinc: b => bump(+b.dataset.p, 'p', v => Math.min(9, (v ?? 1) + 1)),
  pdec: b => bump(+b.dataset.p, 'p', v => v == null ? 1 : v <= 0 ? null : v - 1),
  prev: () => moveHole(-1), next: () => moveHole(1),
  skset: b => { S.setup.skins[b.dataset.k] = b.dataset.v === '1'; save('setup'); views.setup(); },
  async addsk(b) {
    const r = S.round, pi = +b.dataset.p, t = await choose(`Extra skin for ${r.players[pi].name} on hole ${r.holes[r.cur].n}`, r.skins.types);
    if (!t) return;
    r.bx[pi][r.cur].push(t); save('round');
    const y = window.scrollY; views.hole(); window.scrollTo(0, y); toast(`${t} skin for ${r.players[pi].name}`);
  },
  rmsk(b) {
    const r = S.round; r.bx[+b.dataset.p][r.cur].splice(+b.dataset.b, 1); save('round');
    const y = window.scrollY; views.hole(); window.scrollTo(0, y);
  },
  jump: b => { S.round.cur = +b.dataset.i; save('round'); go('hole'); },
  finish: () => finishRound(),
  share: b => { const r = b.dataset.id ? S.rounds.find(x => x.id === b.dataset.id) : S.round; share(shareText(r)); },
  async delround(b) {
    if (!await ask('Delete this round? This cannot be undone.', 'Delete')) return;
    S.rounds = S.rounds.filter(x => x.id !== b.dataset.id); save('rounds'); go('history');
  },
  cancel: () => go(S.round ? 'hole' : 'setup'),
  nholes(b) {
    const c = S.courses[S.round ? S.round.courseId : S.setup.courseId], n = +b.dataset.v;
    c.holes = Array.from({ length: n }, (_, i) => c.holes[i] || { n: i + 1, par: 4, hcp: null, m: {}, lenM: 0 });
    save('courses'); views.edit();
  },
  async reload() {
    const cid = S.round ? S.round.courseId : S.setup.courseId, c = S.courses[cid];
    if (!await ask('Replace this scorecard with fresh map data? Your edits to it will be lost.', 'Reload')) return;
    app.innerHTML = '<div class="wrap"><p class="panel"><span class="spin"></span>Reloading map data…</p></div>';
    try { const fresh = await fetchCourse(c); fresh.used = c.used; S.courses[cid] = fresh; save('courses'); toast('Scorecard reloaded'); }
    catch (e) { toast(e.message || 'Could not reload'); }
    views.edit();
  },
};
async function share(text) {
  try { if (navigator.share) { await navigator.share({ title: 'Golf scores', text }); return; } }
  catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Scores copied'); } catch (e) { toast('Could not share on this device'); }
}

app.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const f = acts[b.dataset.a]; if (f) { e.preventDefault(); f(b, e); }
});
app.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.pf && S.setup) { S.setup.players[+t.dataset.i][t.dataset.pf] = t.value; save('setup'); }
  if (t.dataset.sk && S.setup) { S.setup.skins[t.dataset.sk] = t.value; save('setup'); }
});
app.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'sf') {
    const q = document.getElementById('q').value.trim(); if (!q) return;
    F.q = q; F.res = 'busy'; F.rmsg = ''; renderRes();
    try { F.res = await searchCourses(q); } catch (err) { F.res = null; F.rmsg = err.message || 'Search failed'; }
    renderRes();
  } else if (e.target.id === 'ef') {
    const cid = S.round ? S.round.courseId : S.setup.courseId, c = S.courses[cid], fd = new FormData(e.target);
    const tee = (S.round ? S.round.tee : S.setup.tee) || c.tees[0] || 'default';
    c.name = document.getElementById('cn').value.trim() || c.name;
    c.holes.forEach((h, i) => {
      const par = parseInt(fd.get('par' + i), 10), hcp = parseInt(fd.get('hcp' + i), 10), len = parseFloat(fd.get('len' + i));
      if (par >= 2 && par <= 7) h.par = par;
      h.hcp = hcp > 0 ? hcp : null;
      h.m = h.m || {};
      if (len > 0) h.m[tee] = Math.round(S.settings.units === 'm' ? len : len / YD);
    });
    if (!c.tees.length && c.holes.some(h => h.m.default)) c.tees = ['default'];
    c.edited = true; c.missing = 0;
    if (S.round && S.round.courseId === cid) {
      S.round.courseName = c.name;
      S.round.holes.forEach(rh => { const h = c.holes.find(x => x.n === rh.n); if (h) { rh.par = h.par; rh.hcp = h.hcp; rh.len = holeLen(h, tee); } });
      save('round');
    }
    save('courses'); toast('Scorecard saved'); go(S.round ? 'hole' : 'setup');
  }
});

let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (!location.hash || location.hash === '#home') route(); });
addEventListener('appinstalled', () => { installEvt = null; toast('Installed. Open Scorecard from your home screen.'); });
acts.install = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; route(); };
if ('serviceWorker' in navigator && location.protocol === 'https:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
route();
}

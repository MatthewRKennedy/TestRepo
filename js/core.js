'use strict';
/* Shared state, storage, helpers, scoring and skins maths. */
/* ---------- basics ---------- */
const app = document.getElementById('app');
const modal = document.getElementById('modal');
const topinfo = document.getElementById('topinfo');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('gs.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('gs.' + k, JSON.stringify(v)); return true; } catch (e) { toast('Could not save on this device: its storage is full'); return false; } }
};
// ids that would reach Object.prototype if used as a plain-object key
const badId = k => k === '__proto__' || k === 'constructor' || k === 'prototype';
// Plain objects keyed by data (course ids, player names) have no prototype, so no name can collide with one.
const dict = o => Object.assign(Object.create(null), o);
const S = {
  courses: dict(store.get('courses', {})),
  players: store.get('players', [{ name: 'Me', hcp: '' }]),
  round: store.get('round', null),
  rounds: store.get('rounds', []),
  setup: store.get('setup', null),
  settings: Object.assign({ units: 'yd', stats: false }, store.get('settings', {})),
  roster: store.get('roster', []),          // [{key, name, official}] in first-seen order (sets chart colours)
  sync: Object.assign({ url: '', key: '', admin: '', last: 0, sheet: '', err: '' }, store.get('sync', {})),
  outbox: store.get('outbox', []),          // round ids waiting to upload
  delbox: store.get('delbox', []),          // round ids waiting to be deleted remotely
  skinPrefs: Object.assign({ on: true, net: true, carry: true, birdie: true, types: 'Sandy, Greenie, Chip-in, Other', value: '1' }, store.get('skinprefs', {})),
  autoPick: false,
};
// Skins are always decided after strokes now, and a skin is worth $1 unless changed.
// A phone joined to a group's shared history is view-only unless it's signed in as admin.
const canEdit = () => !(S.sync.url && S.sync.key) || !!S.sync.admin;
const VIEW_ONLY = 'This phone is view-only. Sign in as admin under Shared history to make changes.';
if (!S.skinPrefs.v2) { S.skinPrefs.net = true; if (String(S.skinPrefs.value).trim() === '') S.skinPrefs.value = '1'; S.skinPrefs.v2 = true; }
if (S.settings.putts) { S.settings.stats = true; delete S.settings.putts; }
const save = (...keys) => keys.map(k => store.set(k === 'skinPrefs' ? 'skinprefs' : k, S[k])).every(Boolean);
// A new version stamp for something that changed: never older than the copy it replaces, even if another
// phone's clock ran fast, so the edit made last always wins.
const stamp = o => { o.updated = Math.max(Date.now(), (Number(o.updated) || 0) + 1); return o.updated; };
// Numbers typed on a phone: "+2" is a plus handicap (−2), and a comma can be the decimal point ("0,50").
// Handicaps and strokes outside −20…90 aren't real and are ignored.
const numIn = v => { const t = String(v ?? '').trim().replace(/^\+/, '-').replace(',', '.'); return t === '' || t === '-' ? NaN : Number(t); };
const hval = v => { const x = numIn(v); return isFinite(x) && x >= -20 && x <= 90 ? x : NaN; };
// Rounds x.5 up even when floating point stores it as x.4999…
const roundHalf = x => Math.round(Math.round(x * 1e6) / 1e6);

let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600);
}
// One dialog at a time. The screen behind can't be reached while it's open; Escape, a tap outside or the phone's
// Back button cancel it; focus goes back where it was.
let dlgClose = null;
function openDlg(html, pick, focusSel) {
  return new Promise(res => {
    if (dlgClose) dlgClose(null);
    const prev = document.activeElement;
    modal.innerHTML = html; modal.hidden = false; app.inert = true;
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(null); } };
    const close = v => {
      if (dlgClose !== close) return;
      dlgClose = null; modal.hidden = true; modal.onclick = null; app.inert = false; removeEventListener('keydown', key);
      try { if (prev && prev.isConnected) prev.focus(); } catch (e) { }
      res(v);
    };
    dlgClose = close; addEventListener('keydown', key);
    modal.onclick = e => { const v = pick(e); if (v !== undefined) close(v); else if (e.target === modal) close(null); };
    const f = modal.querySelector(focusSel); if (f) f.focus();
  });
}
addEventListener('hashchange', () => { if (dlgClose) dlgClose(null); });
function ask(msg, ok = 'OK', cancel = 'Cancel') {
  return openDlg(`<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgt"><p id="dlgt">${esc(msg)}</p><div class="row"><button class="btn" data-r="0">${esc(cancel)}</button><button class="btn pri" data-r="1">${esc(ok)}</button></div></div>`,
    e => { const b = e.target.closest('[data-r]'); return b ? b.dataset.r === '1' : undefined; }, '[data-r="1"]').then(v => v === true);
}
function choose(title, opts) {
  return openDlg(`<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgt"><p id="dlgt"><b>${esc(title)}</b></p><div class="choices">${opts.map((o, i) => `<button class="btn" data-c="${i}">${esc(o)}</button>`).join('')}</div><button class="btn ghost" data-c="-1" style="width:100%;margin-top:10px">Cancel</button></div>`,
    e => { const b = e.target.closest('[data-c]'); return b ? (+b.dataset.c >= 0 ? opts[+b.dataset.c] : null) : undefined; }, '[data-c="0"]');
}
// Leave this screen for another without a Back-button stop here (redirects, and setup → first hole).
const redirect = h => { if (location.hash === '#' + h) route(); else location.replace('#' + h); };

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


/* ---------- scoring ---------- */
// Strokes a player gets this round: the "Strokes" box overrides the handicap (as entered, for the holes played);
// otherwise the course handicap (halved for 9 holes). useHcp ignores the override (for handicap records).
function strokeCount(r, pi, useHcp) {
  const p = r.players[pi];
  if (!useHcp && hasStrokes(p)) return roundHalf(hval(p.strokes));
  if (!hasHcp(p)) return null;
  let ch = hval(p.hcp); if (r.holes.length <= 9) ch = ch / 2;
  return roundHalf(ch);
}
// Hand out the strokes on the hardest holes first (lowest hole handicap); plus handicaps give back on the easiest.
function recv(r, pi, useHcp) {
  const n = r.holes.length, ch = strokeCount(r, pi, useHcp);
  const out = Array(n).fill(0);
  if (ch == null) return out;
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
const hasHcp = p => isFinite(hval(p.hcp));
const hasStrokes = p => isFinite(hval(p.strokes));
const hasNet = p => hasHcp(p) || hasStrokes(p);
// Net against the player's own course handicap, for history and stats. The scorecard's net uses the group's strokes.
function hcpNet(r, pi, t = totals(r, pi)) {
  if (!hasHcp(r.players[pi])) return t.net;
  const rc = recv(r, pi, true); let n = 0;
  r.holes.forEach((_, i) => { const v = r.s[pi][i]; if (v != null) n += v - rc[i]; });
  return n;
}
// Rounds and courses from the shared sheet were written by other phones: make every number a number,
// every flag a flag and every label a string before anything renders them. Returns null if it isn't a round.
const numOr = (v, d = null) => { if (v == null || v === '' || typeof v === 'boolean') return d; const x = Number(v); return isFinite(x) ? x : d; };
const intOr = (v, d = null) => { const x = numOr(v, d); return x == null ? x : Math.round(x); };
const strOf = v => v == null ? '' : String(v);
function normRound(r) {
  if (!r || typeof r !== 'object' || r.id == null || badId(String(r.id)) || !Array.isArray(r.holes) || !Array.isArray(r.players) || !r.holes.length || !r.players.length) return null;
  const holes = r.holes.slice(0, 36).map((h, i) => ({ n: intOr(h && h.n, i + 1), par: Math.min(7, Math.max(2, intOr(h && h.par, 4))), hcp: intOr(h && h.hcp), len: numOr(h && h.len, 0) }));
  const n = holes.length, players = r.players.slice(0, 8).map(p => ({ name: strOf(p && p.name).slice(0, 40), hcp: strOf(p && p.hcp).slice(0, 8), strokes: strOf(p && p.strokes).slice(0, 8), sauto: p && p.sauto === false ? false : undefined }));
  const grid = (g, f) => players.map((_, pi) => holes.map((__, i) => f(Array.isArray(g) && Array.isArray(g[pi]) ? g[pi][i] : null)));
  const rec = x => x && typeof x === 'object' && x.text != null ? { text: strOf(x.text).slice(0, 4000), narrator: strOf(x.narrator).slice(0, 20), ai: !!x.ai, audio: !!x.audio, at: numOr(x.at, 0) } : undefined;
  const k = r.skins || {}, sd = r.side;
  const out = { id: strOf(r.id).slice(0, 60), courseId: strOf(r.courseId).slice(0, 60), courseName: strOf(r.courseName).slice(0, 120), date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : '2000-01-01', tee: strOf(r.tee).slice(0, 30),
    holes, players, s: grid(r.s, v => { const x = intOr(v); return x == null || x < 1 || x > 30 ? null : x; }), p: grid(r.p, v => { const x = intOr(v); return x == null || x < 0 || x > 15 ? null : x; }),
    fw: grid(r.fw, v => v === true ? true : v === false ? false : null), bx: grid(r.bx, v => Array.isArray(v) ? v.slice(0, 10).map(t => strOf(t).slice(0, 30)) : []),
    cur: Math.min(n - 1, Math.max(0, intOr(r.cur, 0))), stats: !!r.stats, updated: numOr(r.updated, 0),
    rating: r.rating && numOr(r.rating.cr) && numOr(r.rating.slope) ? { cr: numOr(r.rating.cr), slope: numOr(r.rating.slope) } : null,
    skins: { on: !!k.on, net: k.net !== false, carry: !!k.carry, birdie: !!k.birdie, value: strOf(k.value).slice(0, 10), types: Array.isArray(k.types) ? k.types.slice(0, 8).map(t => strOf(t).slice(0, 30)) : [] } };
  if (sd && typeof sd === 'object') {
    const ctpWin = {};
    Object.entries(sd.ctpWin || {}).forEach(([i, w]) => { const a = intOr(i), b = intOr(w); if (a != null && a >= 0 && a < n && b != null && b >= 0 && b < players.length) ctpWin[a] = b; });
    out.side = { nassau: strOf(sd.nassau).slice(0, 10), ctp: strOf(sd.ctp).slice(0, 10), ctpWin,
      presses: (Array.isArray(sd.presses) ? sd.presses : []).slice(0, 20).filter(p => p && ['front', 'back', 'all'].includes(p.seg) && intOr(p.from) > 0 && intOr(p.from) < n).map(p => ({ seg: p.seg, from: intOr(p.from) })) };
  }
  if (rec(r.recap)) out.recap = rec(r.recap);
  if (rec(r.pre)) out.pre = rec(r.pre);
  if (r.hr && typeof r.hr === 'object') { out.hr = {}; Object.entries(r.hr).forEach(([i, x]) => { const k = intOr(i); if (k != null && k >= 0 && k < n && rec(x)) out.hr[k] = rec(x); }); }
  if (r.hn) out.hn = strOf(r.hn).slice(0, 20);
  return out;
}
// Only the fields the app uses are kept, so nothing else a phone uploads can ride along.
const OSM_ID = /^(way|relation|node|manual)\/[A-Za-z0-9]{1,24}$/;
function normCourse(c) {
  if (!c || typeof c !== 'object' || !OSM_ID.test(strOf(c.id)) || !Array.isArray(c.holes)) return null;
  const rating = {}, lat = numOr(c.lat), lon = numOr(c.lon);
  Object.entries(c.rating || {}).forEach(([t, v]) => { if (v && numOr(v.cr) && numOr(v.slope) && !badId(t)) rating[strOf(t).slice(0, 30)] = { cr: numOr(v.cr), slope: numOr(v.slope) }; });
  return Object.assign({}, { id: strOf(c.id), name: strOf(c.name).slice(0, 120), manual: !!c.manual, edited: !!c.edited, updated: numOr(c.updated, 0), rating,
    lat: lat != null && Math.abs(lat) <= 90 ? lat : undefined, lon: lon != null && Math.abs(lon) <= 180 ? lon : undefined, mapped: intOr(c.mapped, 0), missing: intOr(c.missing, 0),
    tees: Array.isArray(c.tees) ? c.tees.slice(0, 12).map(t => strOf(t).slice(0, 30)).filter(t => t && !badId(t)) : [],
    holes: c.holes.slice(0, 36).map((h, i) => { const m = {}; Object.entries((h && h.m) || {}).forEach(([t, v]) => { if (numOr(v) && !badId(t)) m[strOf(t).slice(0, 30)] = numOr(v); }); return { n: intOr(h && h.n, i + 1), par: Math.min(7, Math.max(2, intOr(h && h.par, 4))), hcp: intOr(h && h.hcp), m, lenM: numOr(h && h.lenM, 0) }; }) });
}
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
  const v = Math.round(amt(k.value) * 100), all = o.total.reduce((a, b) => a + b, 0); // whole cents, so it always nets to zero
  o.money = v > 0 ? o.total.map(t => v * (t * np - all) / 100) : null;
  return o;
}
const usd = n => { const a = Math.abs(n), d = Math.round(a * 100) % 100 ? 2 : 0; return '$' + a.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); };
const money = n => (n < 0 ? '−' : n > 0 ? '+' : '') + usd(n);
const courseHole = (r, i) => { const c = S.courses[r.courseId]; return c && c.holes.find(h => h.n === r.holes[i].n); };

/* ---------- players, stats and handicaps ---------- */
const pkey = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
function rosterAdd(name) {
  const k = pkey(name); if (!k || badId(k)) return null;
  let p = S.roster.find(x => x.key === k);
  if (!p) { p = { key: k, name: String(name).trim(), official: '' }; S.roster.push(p); save('roster'); }
  else if (p.removed) { p.removed = false; delete p.into; stamp(p); save('roster'); }
  return p;
}
const liveRoster = () => S.roster.filter(p => !p.removed);
// Players sorted by how often they've played (recent rounds count double), most frequent first.
function regulars() {
  const f = dict(), cut = Date.now() - 120 * 864e5;
  S.rounds.forEach(r => { const w = new Date(r.date).getTime() > cut ? 2 : 1; r.players.forEach(p => { const k = pkey(p.name); f[k] = (f[k] || 0) + w; }); });
  return liveRoster().map((p, i) => ({ p, n: f[p.key] || 0, i })).sort((a, b) => b.n - a.n || a.i - b.i).map(x => x.p);
}
// New names in rounds join the roster. A name that was renamed or merged into another player (on any phone) is
// moved over in the round too, so a round finished with the old name can't bring it back.
function rosterSync() {
  const n = S.roster.length, alias = p => {
    let o = S.roster.find(x => x.key === pkey(p.name));
    if (!o || !o.removed || !o.into) return null;
    for (let k = 0; k < 6 && o && o.removed && o.into; k++) o = S.roster.find(x => x.key === o.into); // Bo → Robert → Rob
    return o && !o.removed ? o : null;
  };
  let moved = false;
  S.rounds.slice().reverse().forEach(r => {
    let hit = false;
    r.players.forEach(p => { const to = alias(p); if (to) { p.name = to.name; hit = true; } else rosterAdd(p.name); });
    // only a phone that can upload re-dates the round; a view-only phone just shows the new name
    if (hit && canEdit()) { stamp(r); if (S.sync.url && !S.outbox.includes(r.id)) S.outbox.push(r.id); moved = true; }
  });
  if (S.round) S.round.players.forEach(p => { const to = alias(p); if (to) p.name = to.name; });
  if (moved) save('rounds', 'outbox');
  return S.roster.length !== n;
}
const colorSlot = key => { const i = S.roster.findIndex(x => x.key === key); return (i < 0 ? 0 : i) % 8 + 1; };

// Fairway hit (true/false/null) only counts on par 4s and 5s; GIR is worked out from score and putts.
function holeStats(r, pi, i) {
  const v = r.s[pi][i], pt = r.p && r.p[pi] ? r.p[pi][i] : null, par = r.holes[i].par;
  const fw = par > 3 && r.fw && r.fw[pi] ? r.fw[pi][i] : null;
  return { putts: pt, fw, gir: v != null && pt != null ? v - pt <= par - 2 : null };
}
function statTotals(r, pi) {
  const o = { putts: 0, pHoles: 0, fir: 0, firN: 0, gir: 0, girN: 0 };
  if (!r.stats) return o;
  r.holes.forEach((h, i) => {
    const x = holeStats(r, pi, i);
    if (x.putts != null) { o.putts += x.putts; o.pHoles++; }
    if (x.fw != null) { o.firN++; if (x.fw) o.fir++; }
    if (x.gir != null) { o.girN++; if (x.gir) o.gir++; }
  });
  return o;
}
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '–';

// Course rating & slope for the tee played; falls back to par / 113 (marked as estimated).
function ratingOf(r) {
  if (r.rating && r.rating.cr && r.rating.slope) return r.rating;
  const c = S.courses[r.courseId], t = c && c.rating && (c.rating[r.tee || 'default'] || c.rating.default);
  if (r.holes.length === 18 && t && t.cr && t.slope) return t;
  return { cr: r.holes.reduce((a, h) => a + h.par, 0), slope: 113, est: true };
}
// WHS-style score differential: adjusted gross (net double bogey cap) vs rating/slope. 18-hole complete rounds only.
function differential(r, pi) {
  if (r.holes.length !== 18 || r.s[pi].some(v => v == null)) return null;
  const rc = recv(r, pi, true), has = hasHcp(r.players[pi]);
  const ags = r.s[pi].reduce((t, v, i) => t + Math.min(v, r.holes[i].par + (has ? 2 + rc[i] : 5)), 0);
  const rt = ratingOf(r);
  return roundHalf(113 / rt.slope * (ags - rt.cr) * 10) / 10;
}
const WHS = { 3: [1, -2], 4: [1, -1], 5: [1, 0], 6: [2, -1], 7: [2, 0], 8: [2, 0], 9: [3, 0], 10: [3, 0], 11: [3, 0], 12: [4, 0], 13: [4, 0], 14: [4, 0], 15: [5, 0], 16: [5, 0], 17: [6, 0], 18: [6, 0], 19: [7, 0], 20: [8, 0] };
function hIndex(diffs) { // newest first
  const d = diffs.slice(0, 20); if (d.length < 3) return null;
  const [k, adj] = WHS[d.length], low = d.slice().sort((a, b) => a - b).slice(0, k);
  // in whole tenths, so the average of 12.1 and 12.2 rounds to 12.2 rather than floating point's 12.1
  const tenths = low.reduce((a, b) => a + Math.round(b * 10), 0);
  return Math.min(54, (Math.floor((2 * tenths + k) / (2 * k)) + adj * 10) / 10);
}
const sortRounds = () => S.rounds.sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
// Every round a player appears in, newest first, with the numbers the stats screens need.
function playerRecords(key) {
  const out = [];
  for (const r of S.rounds) {
    const pi = r.players.findIndex(p => pkey(p.name) === key); if (pi < 0) continue;
    const t = totals(r, pi), full = t.thru === r.holes.length, st = statTotals(r, pi);
    t.net = hcpNet(r, pi, t); t.netToPar = t.net - t.par;
    const SK = skinsOn(r) ? skinsCalc(r) : null;
    out.push({ r, pi, date: r.date, course: r.courseName, courseId: r.courseId, n: r.holes.length, full, t, st,
      diff: differential(r, pi), hcp: hasHcp(r.players[pi]) ? hval(r.players[pi].hcp) : null, netOk: hasNet(r.players[pi]), skins: SK ? SK.total[pi] : null });
  }
  return out;
}
function playerIndex(key) { const recs = playerRecords(key); return hIndex(recs.map(x => x.diff).filter(d => d != null)); }
function indexFor(key) {
  const p = S.roster.find(x => x.key === key), off = p ? numIn(p.official) : NaN;
  if (isFinite(off)) return { v: off, src: 'official' };
  const v = playerIndex(key); return v == null ? null : { v, src: 'calculated' };
}
// The 18-hole course handicap (halved later for 9 holes). On a 9-hole course the rating can be the 18-hole one
// printed on the card (over 50) or a 9-hole rating; either way it's turned into an 18-hole number.
function courseHcp(idx, c, tee, exact) {
  const t = c && c.rating && (c.rating[tee || 'default'] || c.rating.default), hs = c ? c.holes.slice(0, 18) : [], par = hs.length ? hs.reduce((a, h) => a + h.par, 0) : 72;
  let v = idx;
  if (t && t.cr && t.slope) v = hs.length <= 9 ? idx * t.slope / 113 + (t.cr > 50 ? t.cr - 2 * par : 2 * (t.cr - par)) : idx * t.slope / 113 + (t.cr - par);
  return exact ? v : roundHalf(v);
}
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const f1 = v => v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1);

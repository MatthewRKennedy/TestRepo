'use strict';
/* Screens, actions and routing. Loaded last. */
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

// Which hole of the round is this GPS fix on? Nearest hole line within 45 m; standing on a tee counts extra.
function holeAt(r, fix) {
  const c = S.courses[r.courseId]; if (!c) return -1;
  const k = Math.cos(fix[0] * RAD), xy = p => [(p[1] - fix[1]) * k * 111320, (p[0] - fix[0]) * 110540];
  let best = -1, bd = 45;
  r.holes.forEach((rh, i) => {
    const h = c.holes.find(x => x.n === rh.n); if (!h || !h.geom || h.geom.length < 2) return;
    let d = 1e9;
    for (let j = 1; j < h.geom.length; j++) {
      const a = xy(h.geom[j - 1]), b = xy(h.geom[j]), dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / L)) : 0;
      d = Math.min(d, Math.hypot(a[0] + t * dx, a[1] + t * dy));
    }
    if (dist(fix, h.geom[0]) < 30) d -= 25;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
const courseHasMap = r => { const c = S.courses[r.courseId]; return !!(c && c.holes.some(h => h.geom && h.geom.length > 1)); };
const GPS = { last: -1, seen: 0, offer: -1, dismissed: -1 };
const holeDone = (r, i) => r.s.every(s => s[i] != null);
function gpsHole(r, fix) {
  const i = holeAt(r, fix);
  if (i === GPS.last) GPS.seen++; else { GPS.last = i; GPS.seen = 1; }
  if (GPS.seen < 2 || i < 0 || i === r.cur) { if (i === r.cur && GPS.offer >= 0) { GPS.offer = -1; renderGpsBar(); } return; }
  if (holeDone(r, r.cur) && !holeDone(r, i)) {
    holeLeft(r, r.cur); r.cur = i; save('round'); GPS.offer = -1; views.hole(); window.scrollTo(0, 0); toast(`GPS: you're on hole ${r.holes[i].n}`);
    return;
  }
  if (i !== GPS.dismissed && GPS.offer !== i) { GPS.offer = i; renderGpsBar(); }
}
function renderGpsBar() {
  const el = document.getElementById('gpsbar'), r = S.round; if (!el || !r) return;
  const i = GPS.offer;
  el.innerHTML = i >= 0 && i !== r.cur ? `<div class="gpsbar"><span>You're on <b>hole ${r.holes[i].n}</b></span><button class="btn pri" data-a="gohole" data-i="${i}">Go</button><button class="x" data-a="nogo" data-i="${i}" aria-label="Stay on this hole">×</button></div>` : '';
}

// Keep the screen on while playing (Android Chrome supports this); re-acquired when the app comes back to the front.
let wakeLock = null, wantAwake = false;
async function keepAwake(on) {
  wantAwake = on && S.settings.awake !== false;
  try {
    if (wantAwake && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    else if (!wantAwake && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wantAwake) keepAwake(true); });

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
  stopWatch(); keepAwake(false); if (RC.playing) stopRecap();
  const h = location.hash.slice(1) || 'home';
  const i = h.indexOf('-'), v = i < 0 ? h : h.slice(0, i); let arg = '';
  try { arg = i < 0 ? '' : decodeURIComponent(h.slice(i + 1)); } catch (e) { location.replace('#home'); return route(); }
  if (!canEdit() && (['find', 'setup'].includes(v) || (v === 'edit' && !S.round))) { toast(VIEW_ONLY); location.replace('#home'); return route(); }
  topinfo.textContent = S.round && v !== 'home' ? S.round.courseName : '';
  if (S.updateReady && v === 'home') return location.reload();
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
<div class="row"><button class="btn pri big" data-a="resume">Resume · hole ${r.holes[r.cur].n}</button><button class="btn" data-a="card">Scorecard</button></div></section>`;
    }
    if (!canEdit()) h += `<section class="hero"><h1>Your group's golf</h1><p>This phone is view-only: every round your group's admin saves shows up here, with everyone's handicaps, stats and trends.</p>
<button class="btn pri big" data-a="history">See history &amp; stats</button></section>`;
    else if (r) h += `<p><button class="btn" data-a="start" style="width:100%">Start a different round…</button></p>`;
    else h += `<section class="hero"><h1>Ready to play?</h1><p>We'll use your location to find the course you're on and load its scorecard.</p>
<button class="btn pri big" data-a="start">Find my course</button></section>`;
    h += nextRoundPanel();
    if (recent.length && canEdit()) h += `<h3>Recent courses</h3><ul class="list">${recent.map(c => `<li><button class="item" data-a="recent" data-id="${esc(c.id)}"><span class="grow"><b>${esc(c.name)}</b><span class="mute small">${c.holes.length} holes · par ${c.holes.reduce((s, x) => s + x.par, 0)}</span></span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>`;
    const sy = S.sync.url ? (isScorer() ? 'Scorer · ' : S.sync.admin ? 'Admin · ' : 'View-only · ') + (S.sync.err ? 'not synced: ' + S.sync.err : S.sync.last ? 'synced ' + ago(S.sync.last) : 'connected') : 'Not set up: rounds stay on this phone';
    h += `<ul class="list">
<li><button class="item" data-a="history"><span class="grow"><b>History &amp; stats</b><span class="mute small">${S.rounds.length} round${S.rounds.length === 1 ? '' : 's'} · handicaps, courses, trends</span></span><span aria-hidden="true">›</span></button></li>
<li><button class="item" data-a="players"><span class="grow"><b>Players &amp; handicaps</b><span class="mute small">${S.roster.length} player${S.roster.length === 1 ? '' : 's'}</span></span><span aria-hidden="true">›</span></button></li>
<li><button class="item" data-a="syncpage"><span class="grow"><b>Shared history (Google Sheet)</b><span class="mute small">${esc(sy)}${waiting()}</span></span><span aria-hidden="true">›</span></button></li></ul>
<section class="panel"><h3>Settings</h3>
<label class="f">Distances</label><div class="seg" style="margin-bottom:12px"><button data-a="units" data-v="yd" aria-pressed="${S.settings.units === 'yd'}">Yards</button><button data-a="units" data-v="m" aria-pressed="${S.settings.units === 'm'}">Metres</button></div>
${canEdit() ? `<label class="f">Roast recap after each round (explicit)</label><div class="seg" style="margin-bottom:12px"><button data-a="roast" data-v="1" aria-pressed="${roastOn()}">On</button><button data-a="roast" data-v="0" aria-pressed="${!roastOn()}">Off</button></div>` : ''}
${canEdit() ? `<label class="f">10-second roast of each hole</label><div class="seg" style="margin-bottom:12px">${[['ai', 'AI voice'], ['phone', 'Phone voice'], ['off', 'Off']].map(([v, l]) => `<button data-a="hroast" data-v="${v}" aria-pressed="${holeMode() === v}">${l}</button>`).join('')}</div>` : ''}
<label class="f">Sunlight mode: bigger, high-contrast text</label><div class="seg" style="margin-bottom:12px"><button data-a="sun" data-v="1" aria-pressed="${!!S.settings.sun}">On</button><button data-a="sun" data-v="0" aria-pressed="${!S.settings.sun}">Off</button></div>
<label class="f">Keep the screen on during a round</label><div class="seg"><button data-a="awake" data-v="1" aria-pressed="${S.settings.awake !== false}">On</button><button data-a="awake" data-v="0" aria-pressed="${S.settings.awake === false}">Off</button></div></section>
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
    if (!c) return redirect('home');
    su.skins = su.skins || Object.assign({}, S.skinPrefs);
    const spans = spanOpts(c);
    if (!spans.some(o => o.v === su.span)) su.span = spans[0].v;
    const idx = spanIdx(c, su.span);
    const par = idx.reduce((s, i) => s + c.holes[i].par, 0);
    const len = idx.reduce((s, i) => s + (holeLen(c.holes[i], su.tee) || 0), 0);
    const note = c.manual ? 'Scorecard entered by hand.' : c.edited ? 'Scorecard from the map, with your edits.' :
      c.mapped === 0 ? 'This course has no hole data on the map yet. Pars are set to 4; tap Edit scorecard to fix them once and they\'ll be remembered.' :
      (c.missing ? `Map data is missing ${c.missing} hole${c.missing > 1 ? 's' : ''} (set to par 4). Check them with Edit scorecard.` : `Scorecard loaded from the map: ${c.mapped} holes.`)
      + (c.near ? ' The holes were found near this course rather than inside its outline on the map, so check they\'re the right ones.' : '');
    app.innerHTML = `<div class="wrap"><p class="mute small"><a href="#find">Not this course?</a></p><h1>${esc(c.name)}</h1>
<p><b>Par ${par}</b>${len ? ` · ${fmtLen(len)}` : ''} · ${idx.length} holes</p><p class="mute small">${esc(note)}</p>
<section class="panel">
${spans.length > 1 ? `<label class="f">Holes</label><div class="seg" style="margin-bottom:14px">${spans.map(o => `<button data-a="span" data-v="${o.v}" aria-pressed="${o.v === su.span}">${o.l}</button>`).join('')}</div>` : ''}
${c.tees.length > 1 ? `<label class="f">Tees</label><div class="seg" style="margin-bottom:14px">${c.tees.map(t => `<button data-a="tee" data-v="${esc(t)}" aria-pressed="${t === su.tee}">${esc(teeName(t))}</button>`).join('')}</div>` : ''}
${rosterChips(su)}
${playerRows(su.players, 'pf')}
${su.players.length < 6 ? '<button class="btn ghost" data-a="addp">+ New player</button>' : ''}
${strokesTools(su.players)}${hcpHint(su)}${rosterList()}
</section>
${statsPanel(su)}
${su.players.length > 1 ? skinsPanel(su.skins) + sidePanel(su.side = su.side || Object.assign({}, S.sidePrefs), 'sb') : ''}
${OSM}<div class="actbar"><button class="btn" data-a="edit">Edit scorecard</button><button class="btn pri" data-a="begin">Start round</button></div></div>`;
  },

  hole() {
    const r = S.round; if (!r) return redirect('home');
    const i = r.cur, h = r.holes[i], ch = courseHole(r, i), hasMap = ch && ch.geom && ch.geom.length > 1;
    const last = i === r.holes.length - 1;
    const SK = skinsOn(r) ? skinsCalc(r) : null, hs = SK && SK.hole[i];
    const rows = r.players.map((p, pi) => {
      const v = r.s[pi][i], t = totals(r, pi), rc = recv(r, pi)[i], pv = r.p[pi][i];
      const sub = (v != null ? `<b style="display:inline;font-size:14px">${esc(scoreName(v, h.par))}</b> · ` : '') + (t.thru ? `${toPar(t.toPar)} thru ${t.thru}` : 'Even') + (SK ? ` · ${sk(SK.total[pi])}` : '');
      const bird = SK && r.skins.birdie && v != null && v < h.par ? h.par - v : 0;
      const skr = SK ? `<div class="skrow">${hs.st === 'won' && hs.p === pi ? `<span class="pill win">Won hole · ${sk(hs.worth)}</span>` : ''}${bird ? `<span class="pill auto">${v - h.par <= -2 ? 'Eagle' : 'Birdie'} +${bird}</span>` : ''}${((r.bx[pi] || [])[i] || []).map((b, bi) => `<button class="pill" data-a="rmsk" data-p="${pi}" data-b="${bi}" aria-label="Remove ${esc(b)} skin">${esc(b)} +1 <span aria-hidden="true">×</span></button>`).join('')}<button class="addsk" data-a="addsk" data-p="${pi}">+ Skin</button></div>` : '';
      const dots = rc > 0 ? `<span class="dots" role="img" aria-label="${rc} handicap stroke${rc > 1 ? 's' : ''}">${'●'.repeat(Math.min(rc, 6))}</span>` : '';
      return `<div class="pl ${hs && hs.st === 'won' && hs.p === pi ? 'winner' : ''}"><div><div class="nm"><b>${esc(p.name)}</b>${dots}</div><span class="sub">${sub}</span></div>
<div class="step"><button data-a="dec" data-p="${pi}" aria-label="${esc(p.name)} one fewer">−</button><button data-a="set" data-p="${pi}" class="val ${v == null ? 'unset' : scoreCls(v - h.par)}" aria-label="${esc(p.name)} score: ${v == null ? 'not entered, tap for par ' + h.par : v + ', ' + esc(scoreName(v, h.par))}">${v ?? h.par}</button><button data-a="inc" data-p="${pi}" aria-label="${esc(p.name)} one more">+</button></div>
${r.stats ? statRow(r, pi, i, pv) : ''}${skr}</div>`;
    }).join('');
    app.innerHTML = `<div class="holev" id="hv">
<h1 class="sr">Hole ${h.n}, par ${h.par}</h1><div class="hh"><div class="num" aria-hidden="true"><small>HOLE</small>${h.n}</div><div class="facts"><span><small>Par</small>${h.par}</span>${h.len ? `<span><small>${unit() === 'm' ? 'Metres' : 'Yards'}</small>${conv(h.len)}</span>` : ''}<span><small>Hcp</small>${h.hcp ?? '–'}</span></div><div class="hbtns">${canUndo(r) ? '<button class="icon" data-a="undo" aria-label="Undo the last change">↶ Undo</button>' : ''}<button class="icon" data-a="edit">Edit pars</button></div></div>
<div id="gpsbar"></div><div id="hrbar">${holeBar(r)}</div>
${hasMap ? `<div class="map ${r.players.length > 2 ? 'compact' : ''}" id="map">${holeSVG(ch, lastFix)}<div class="dist" id="dist"><small>Waiting for GPS…</small></div></div>` : `<div class="nomap mute">No map of this hole yet, so no GPS yardage. Scoring works as normal.</div>`}
${SK ? `<div class="skbar">${skinStatus(r, SK, i)}</div>` : ''}
${rows}${ctpRow(r, i)}
<div class="strip" aria-label="Jump to hole">${r.holes.map((x, k) => { const w = SK && SK.hole[k].st === 'won' ? r.players[SK.hole[k].p] : null; return `<button data-a="jump" data-i="${k}" class="${r.s.every(s => s[k] != null) ? 'done' : ''} ${k === i ? 'cur' : ''} ${w ? 'skwin s' + colorSlot(pkey(w.name)) : ''}" aria-label="Hole ${x.n}${w ? ', skin to ' + esc(w.name) : ''}">${x.n}</button>`; }).join('')}</div>
<nav class="holenav"><button class="btn" data-a="prev" ${i === 0 ? 'disabled' : ''}>‹ ${i ? 'Hole ' + r.holes[i - 1].n : 'Prev'}</button><button class="btn" data-a="card">Card</button><button class="btn ${r.s.every(s => s[i] != null) ? 'pri' : 'dark'}" data-a="next">${last ? 'Finish' : 'Hole ' + r.holes[i + 1].n + ' ›'}</button></nav></div>`;
    stopWatch(); keepAwake(true);
    if (courseHasMap(r)) {
      if (hasMap && lastFix) showDist(ch, lastFix);
      startWatch((fix, err) => { if (hasMap) showDist(ch, fix, err); if (fix && S.round === r) gpsHole(r, fix); });
    }
    renderGpsBar();
    swipe(document.getElementById('hv'));
  },

  card(id) {
    const past = id ? S.rounds.find(x => x.id === id) : null, r = past || S.round;
    if (!r) return redirect(id ? 'history' : 'home');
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
    const SKc = skinsOn(r) ? skinsCalc(r) : null;
    r.players.forEach((p, pi) => {
      const rc = recv(r, pi), slot = colorSlot(pkey(p.name));
      t += row(`<span class="sw s${slot}"></span>${esc(p.name)}`, i => { const v = r.s[pi][i], won = SKc && SKc.hole[i].st === 'won' && SKc.hole[i].p === pi;
        return `<td class="sc ${v != null ? scoreCls(v - r.holes[i].par) : ''} ${won ? 'skw s' + slot : ''} ${past ? '' : 'go'}" ${past ? '' : `data-a="jump" data-i="${i}"`}${won ? ` title="${esc(p.name)} won ${sk(SKc.hole[i].worth)}"` : ''}><span>${v ?? ''}</span>${rc[i] > 0 ? `<i class="hd">${'•'.repeat(Math.min(rc[i], 3))}</i>` : ''}</td>`; },
        (a, b) => { const x = totals(r, pi, a, b); return x.thru ? x.g : ''; });
    });
    if (SKc) t += row('Skin', i => { const h = SKc.hole[i];
      if (h.st === 'won') { const p = r.players[h.p]; return `<td class="skc"><b class="ini s${colorSlot(pkey(p.name))}">${esc(initials(p.name, r.players))}${h.worth > 1 ? '<small>×' + h.worth + '</small>' : ''}</b></td>`; }
      return `<td class="skc mute">${h.st === 'tie' ? (r.skins.carry ? '→' : '–') : ''}</td>`; }, () => '', 'skrowc');
    t += '</tbody></table>';
    const sums = r.players.map((p, pi) => {
      const x = totals(r, pi);
      return `<div class="panel"><b>${esc(p.name)}</b><div class="big">${x.thru ? x.g : '–'}</div><span class="mute">${x.thru ? toPar(x.toPar) + (x.thru < n ? ` thru ${x.thru}` : '') : 'No scores'}</span>
${hasNet(p) && x.thru ? `<div class="kv"><span>Net${hasStrokes(p) ? ' (' + esc(p.strokes) + ' strokes)' : ''}</span><b>${x.net} (${toPar(x.netToPar)})</b></div><div class="kv"><span>Stableford</span><b>${x.pts} pts</b></div>` : ''}
${r.stats ? (st => `<div class="kv"><span>Putts</span><b>${st.pHoles ? st.putts : '–'}</b></div><div class="kv"><span>Fairways</span><b>${st.firN ? st.fir + '/' + st.firN : '–'}</b></div><div class="kv"><span>Greens</span><b>${st.girN ? st.gir + '/' + st.girN : '–'}</b></div>`)(statTotals(r, pi)) : ''}${(d => d != null ? `<div class="kv"><span>Differential</span><b>${d.toFixed(1)}</b></div>` : '')(differential(r, pi))}</div>`;
    }).join('');
    app.innerHTML = `<div class="wrap"><p class="mute small">${esc(fmtDate(r.date))}${r.tee && r.tee !== 'default' ? ' · ' + esc(teeName(r.tee)) + ' tees' : ''}</p><h1>${esc(r.courseName)}</h1>
${past ? recapPanel(r) : ''}<div class="sum">${sums}</div>${settleCard(r)}<div class="scroll">${t}</div>
<p class="mute small legendline">${skinsOn(r) ? 'Shaded score = won the skin on that hole (in that player\'s colour); → = tied, skin carried. ' : ''}${r.players.some(hasNet) ? '• = handicap stroke on that hole. ' : ''}Circle = birdie or better, square = bogey or worse.</p>${skinsOn(r) ? skinsCard(r, past) : ''}${sideOn(r) ? sideCard(r, past) : ''}
${past ? `<div class="row"><button class="btn dark" data-a="share" data-id="${esc(r.id)}">Share scores</button>${canEdit() ? `<button class="btn" data-a="reopen" data-id="${esc(r.id)}">Edit scores</button><button class="btn danger" data-a="delround" data-id="${esc(r.id)}">Delete round</button>` : ''}</div>`
      : `<div class="row"><button class="btn" data-a="resume">Back to hole ${r.holes[r.cur].n}</button><button class="btn" data-a="strokes">Strokes &amp; bets</button><button class="btn dark" data-a="share">Share scores</button></div><div style="height:10px"></div><button class="btn pri big" data-a="finish">Finish &amp; save round</button>`}</div>`;
  },

  strokes() {
    const r = S.round; if (!r) return go('home');
    if (r.players.length > 1 && !r.side) r.side = { nassau: '', ctp: '', presses: [], ctpWin: {} };
    app.innerHTML = `<div class="wrap"><h1>Strokes &amp; bets</h1><p class="mute">Changes apply to this round straight away: net, Stableford and skins are recalculated.</p>
<section class="panel">${playerRows(r.players, 'rf')}${strokesTools(r.players)}</section>
${skinsOn(r) ? `<section class="panel"><label class="f" for="rkv">Each skin is worth</label><div class="money"><span aria-hidden="true">$</span><input type="text" inputmode="decimal" id="rkv" data-rk="value" value="${esc(r.skins.value)}" placeholder="0" aria-label="Dollars per skin"></div></section>` : ''}
${r.side ? sidePanel(r.side, 'rb') : ''}
<button class="btn pri big" data-a="resume">Back to hole ${r.holes[r.cur].n}</button></div>`;
  },
  edit() {
    const cid = S.round ? S.round.courseId : S.setup && S.setup.courseId, c = S.courses[cid];
    if (!c) return redirect('home');
    const tee = (S.round ? S.round.tee : S.setup.tee) || c.tees[0] || 'default';
    app.innerHTML = `<div class="wrap"><h1>Edit scorecard</h1><p class="mute">Changes are saved for this course on this phone${S.round ? ' and update the round you\'re playing' : ''}.</p>
<form id="ef"><label class="f" for="cn">Course name</label><input type="text" id="cn" value="${esc(c.name)}" style="margin-bottom:14px">
${(rt => `<div class="two"><div><label class="f" for="cr">Course rating${c.tees.length > 1 ? ' (' + esc(teeName(tee)) + ')' : ''}</label><input type="text" inputmode="decimal" id="cr" value="${esc(rt.cr || '')}" placeholder="e.g. 71.2"></div><div><label class="f" for="sl">Slope</label><input type="text" inputmode="numeric" id="sl" value="${esc(rt.slope || '')}" placeholder="e.g. 128"></div></div>
<p class="mute small" style="margin:4px 0 14px">Printed on the scorecard for each tee. Used for handicaps; without them the app assumes rating = par and slope 113.</p>`)((c.rating && c.rating[tee]) || {})}
${c.manual ? `<label class="f">Number of holes</label><div class="seg" style="margin-bottom:14px"><button type="button" data-a="nholes" data-v="9" aria-pressed="${c.holes.length === 9}">9</button><button type="button" data-a="nholes" data-v="18" aria-pressed="${c.holes.length === 18}">18</button></div>` : ''}
<div class="panel" style="padding:8px"><table class="ed"><thead><tr><th>Hole</th><th>Par</th><th>Hcp</th><th>${c.tees.length > 1 ? esc(teeName(tee)) + ' ' : 'Length '}(${unit()})</th></tr></thead><tbody>
${c.holes.map((h, i) => { const L = holeLen(h, tee); return `<tr><td>${h.n}</td><td><input type="number" inputmode="numeric" min="3" max="6" name="par${i}" value="${h.par}" aria-label="Hole ${h.n} par"></td><td><input type="number" inputmode="numeric" min="1" max="36" name="hcp${i}" value="${h.hcp ?? ''}" aria-label="Hole ${h.n} handicap"></td><td><input type="number" inputmode="numeric" min="0" name="len${i}" value="${L ? conv(L) : ''}" aria-label="Hole ${h.n} length"></td></tr>`; }).join('')}
</tbody></table></div>
<div class="row"><button type="button" class="btn" data-a="cancel">Cancel</button><button class="btn pri">Save scorecard</button></div></form>
${c.manual ? '' : `<button class="btn ghost" data-a="reload" style="width:100%;margin-top:12px">Reload from map data</button>`}${OSM}</div>`;
  },

};

function skinsCard(r, past) {
  const SK = skinsCalc(r), k = r.skins;
  const lead = Math.max(...SK.total);
  const panels = r.players.map((p, pi) => `<div class="panel ${lead > 0 && SK.total[pi] === lead ? 'lead' : ''}"><b>${esc(p.name)}</b><div class="big">${SK.total[pi]}</div><span class="mute">skin${SK.total[pi] === 1 ? '' : 's'}</span>
<div class="kv"><span>Won on holes</span><b>${SK.won[pi]}</b></div><div class="kv"><span>Bonus</span><b>${SK.bonus[pi]}</b></div>${SK.money ? `<div class="kv"><span>Settle</span><b>${money(SK.money[pi])}</b></div>` : ''}</div>`).join('');
  const rows = r.holes.map((h, i) => { const hs = SK.hole[i];
    const note = hs.st === 'tie' ? ` <small class="mute">${k.carry ? 'carry' : 'tie'}</small>` : '';
    return `<tr><td${past ? '' : ` class="go" data-a="jump" data-i="${i}"`}>${h.n}${note}</td>${r.players.map((_, pi) => `<td class="${hs.st === 'won' && hs.p === pi ? 'skw s' + colorSlot(pkey(r.players[pi].name)) : ''}">${SK.cell[pi][i] || ''}</td>`).join('')}</tr>`; }).join('');
  const tags = r.players.map((p, pi) => SK.tags[pi].length ? `<li><b>${esc(p.name)}:</b> ${SK.tags[pi].map(x => `${esc(x.t)}${x.x > 1 ? ' ×' + x.x : ''} (${x.n})`).join(', ')}</li>` : '').join('');
  return `<h2 style="margin-top:8px">Skins</h2><p class="mute small">${k.net ? 'After strokes' : 'Gross scores'} · ties ${k.carry ? 'carry over' : 'are dropped'}${k.birdie ? ' · birdie bonus on' : ''}${SK.money ? ` · $${esc(String(k.value).replace(/[^0-9.]/g, ''))} a skin` : ''}</p>
<div class="sum">${panels}</div>
<div class="scroll" tabindex="0" aria-label="Skins by hole"><table class="card skt"><thead><tr><th>Hole</th>${r.players.map(p => `<th title="${esc(p.name)}"><span class="cut">${esc(p.name.trim().split(/\s+/)[0])}</span></th>`).join('')}</tr></thead><tbody>${rows}
<tr class="tot"><td>Total</td>${SK.total.map(x => `<td>${x}</td>`).join('')}</tr></tbody></table></div>
${SK.carry ? `<p class="mute">${sk(SK.carry)} carried past the last hole and ${SK.carry === 1 ? 'was' : 'were'} not won.</p>` : ''}
${tags ? `<h3>Bonus skins</h3><ul class="bonus">${tags}</ul><p class="mute small">Hole number in brackets.</p>` : ''}`;
}
function statRow(r, pi, i, pv) {
  const x = holeStats(r, pi, i), par = r.holes[i].par;
  return `<div class="putts">${par > 3 ? `<div class="fwy"><span class="mute">Fairway</span><button class="tg ${x.fw === true ? 'on' : ''}" data-a="fw" data-v="1" data-p="${pi}" aria-pressed="${x.fw === true}">Hit</button><button class="tg ${x.fw === false ? 'off' : ''}" data-a="fw" data-v="0" data-p="${pi}" aria-pressed="${x.fw === false}">Miss</button></div>` : '<div class="fwy mute small">Par 3</div>'}
<div class="fwy"><span class="mute">Putts</span><div class="step"><button data-a="pdec" data-p="${pi}" aria-label="Fewer putts">−</button><button class="val ${pv == null ? 'unset' : ''}" data-a="pset" data-p="${pi}" aria-label="Putts">${pv ?? 2}</button><button data-a="pinc" data-p="${pi}" aria-label="More putts">+</button></div></div>
${x.gir != null ? `<span class="girb ${x.gir ? 'yes' : ''}">${x.gir ? 'Green in reg.' : 'No GIR'}</span>` : ''}</div>`;
}
// Shortest initials that tell this round's players apart: "D", or "Da"/"Do" if two names share a letter.
function initials(name, ps) {
  const n = name.trim();
  for (let k = 1; k <= 3; k++) { const a = n.slice(0, k).toUpperCase(); if (ps.filter(p => p.name.trim().slice(0, k).toUpperCase() === a).length === 1) return n.slice(0, k); }
  return n.slice(0, 3);
}
function skinStatus(r, SK, i) {
  const hs = SK.hole[i], c = hs.carried ? ` (${hs.carried} carried over)` : '';
  if (hs.st === 'won') return `<b>${esc(r.players[hs.p].name)}</b> wins ${sk(hs.worth)}${c}`;
  if (hs.st === 'tie') return r.skins.carry ? `Tied · ${sk(hs.worth)} carry to the next hole` : 'Tied · no skin on this hole';
  if (hs.worth == null) return 'Skin on this hole: finish scoring the earlier holes first';
  return `This hole is worth <b>${sk(hs.worth)}</b>${c}`;
}
function statsPanel(su) {
  return `<section class="panel"><h3>Extra stats</h3><p class="mute small" style="margin-top:0">Putts and fairways for everyone. Greens in regulation are worked out from score and putts. Hidden unless turned on.</p>
<div class="seg"><button data-a="stset" data-v="1" aria-pressed="${!!su.stats}">Track stats</button><button data-a="stset" data-v="0" aria-pressed="${!su.stats}">Scores only</button></div></section>`;
}
// "Who's playing?" chips: regulars, most frequent first. Tap to add or remove.
function rosterChips(su) {
  const inR = new Set(su.players.map(p => pkey(p.name))), regs = regulars().slice(0, 12);
  return regs.length ? `<label class="f">Who's playing? Tap to add or remove</label><div class="seg chips" style="margin-bottom:14px">${regs.map(p => `<button data-a="rostertog" data-k="${esc(p.key)}" aria-pressed="${inR.has(p.key)}"><span class="sw s${colorSlot(p.key)}"></span>${esc(p.name)}</button>`).join('')}</div>` : '';
}
// Name / handicap / strokes rows (setup uses data-pf, the in-round strokes page uses data-rf).
function playerRows(ps, f) {
  return `<div class="prow head"><span class="f">Player</span><span class="f">Hcp</span><span class="f">Strokes</span><span></span></div>
<div id="plist">${ps.map((p, i) => `<div class="prow"><input type="text" data-${f}="name" data-i="${i}" value="${esc(p.name)}" placeholder="Name" aria-label="Player ${i + 1} name" autocomplete="off" list="rlist" ${f === 'rf' ? 'readonly' : ''}><input type="text" inputmode="decimal" data-${f}="hcp" data-i="${i}" value="${esc(p.hcp)}" placeholder="–" aria-label="${esc(p.name || 'Player ' + (i + 1))} handicap"><input type="text" inputmode="numeric" data-${f}="strokes" data-i="${i}" value="${esc(p.strokes ?? '')}" placeholder="–" aria-label="${esc(p.name || 'Player ' + (i + 1))} strokes"><button class="x" data-a="${f === 'rf' ? 'noop' : 'delp'}" data-i="${i}" aria-label="Remove ${esc(p.name || 'player ' + (i + 1))}" ${ps.length < 2 || f === 'rf' ? 'disabled' : ''}>×</button></div>`).join('')}</div>`;
}
function strokesTools(ps) {
  const typed = ps.some(p => p.sauto === false);
  return `<p class="mute small" style="margin:8px 0 6px"><b>Strokes</b> are what count for net and skins. They're filled in from the handicaps, with everyone playing off the lowest: a 7 against a 5 gets 2 strokes, on the holes with hole handicap 1 and 2 (half as many over 9 holes). Type over any number to change it.</p>
${typed ? '<div class="row"><button class="btn ghost" data-a="lowman">Reset strokes from handicaps</button></div>' : ''}`;
}
// Everyone plays off the lowest handicap in the group. Boxes the user typed over (sauto === false) are left alone.
// Over 9 holes everyone gets half the strokes (handicaps are for 18).
// Over 9 holes each player's own handicap is halved first (from the unrounded number when it came from an index),
// then the low man's comes off, as WHS does for 9-hole play. A strokes box someone cleared goes back to automatic.
function autoStrokes(ps, all) {
  const half = holesFor(ps) <= 9, ch = p => half ? (p.ch9 != null ? p.ch9 : roundHalf(hval(p.hcp) / 2)) : roundHalf(hval(p.hcp));
  const hs = ps.filter(hasHcp).map(ch), lo = hs.length ? Math.min(...hs) : 0;
  ps.forEach(p => { if (all || (p.sauto === false && String(p.strokes ?? '').trim() === '')) p.sauto = true; if (p.sauto === false) return; p.strokes = hasHcp(p) ? String(ch(p) - lo) : ''; });
}
function holesFor(ps) {
  if (S.round && S.round.players === ps) return S.round.holes.length;
  const su = S.setup, c = su && su.players === ps && S.courses[su.courseId];
  return c ? spanIdx(c, su.span || spanOpts(c)[0].v).length : 18;
}
const lowMan = ps => autoStrokes(ps, true);
function refreshStrokeBoxes(f, ps) { document.querySelectorAll(`[data-${f}="strokes"]`).forEach(el => { if (el !== document.activeElement) el.value = ps[+el.dataset.i].strokes ?? ''; }); }
// Fill each player's handicap box from their index (official, else calculated) for this course and tee.
function prefill(su) {
  const c = S.courses[su.courseId];
  su.players.forEach(p => {
    if (!p.auto && String(p.hcp).trim() !== '') return;
    const ix = indexFor(pkey(p.name));
    if (ix) { p.hcp = String(courseHcp(ix.v, c, su.tee)); p.ch9 = roundHalf(courseHcp(ix.v, c, su.tee, true) / 2); p.auto = true; p.ix = ix; } else { p.ix = null; delete p.ch9; }
  });
  autoStrokes(su.players);
}
function hcpHint(su) {
  const xs = su.players.filter(p => p.ix && p.auto).map(p => `${esc(p.name)} ${p.ix.v.toFixed(1)}${p.ix.src === 'official' ? ' (official)' : ''} → ${esc(p.hcp)}`);
  return xs.length ? `<p class="mute small" style="margin:10px 0 0">Handicaps filled in from each player's index for this course: ${xs.join(' · ')}. Change any box to override.</p>` : '';
}
const skinSummary = k => [k.carry ? 'Ties carry over' : 'Ties: no skin', k.birdie ? 'birdie bonus' : 'no birdie bonus', 'extra skins: ' + (String(k.types).trim() || 'none')].join(' · ');
function skinsPanel(k) {
  const seg = (key, a, b) => `<div class="seg" style="margin-bottom:14px"><button data-a="skset" data-k="${key}" data-v="1" aria-pressed="${!!k[key]}">${a}</button><button data-a="skset" data-k="${key}" data-v="0" aria-pressed="${!k[key]}">${b}</button></div>`;
  return `<section class="panel"><h3>Skins game</h3>${seg('on', 'Playing skins', 'No skins')}
${k.on ? `<label class="f" for="skv">Each skin is worth</label><div class="money"><span aria-hidden="true">$</span><input type="text" inputmode="decimal" id="skv" data-sk="value" value="${esc(k.value)}" placeholder="0" aria-label="Dollars per skin"></div>
<p class="mute small" style="margin:6px 0 10px">Lowest score after strokes wins each hole. Every other player pays the winner this much per skin. Leave blank to play for skins without money.</p>
<details id="skd" ${S.skinsOpen ? 'open' : ''}><summary>${esc(skinSummary(k))} · <span class="linkish">change</span></summary>
<label class="f">When players tie a hole</label>${seg('carry', 'Skin carries over', 'Skin is dropped')}
<label class="f">Birdie bonus (+1 skin for a birdie, +2 for an eagle)</label>${seg('birdie', 'On', 'Off')}
<label class="f" for="skt">Extra skins you can add on any hole (comma separated)</label><input type="text" id="skt" data-sk="types" value="${esc(k.types)}"></details>` : ''}</section>`;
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
  // A course that arrived from the shared sheet has the group's scorecard but no map yet: fetch the map, keep the scorecard.
  if (!c || (c.nogeo && navigator.onLine !== false)) {
    app.innerHTML = `<div class="wrap"><p class="panel"><span class="spin"></span>Loading the scorecard for <b>${esc(stub.name)}</b>…</p></div>`;
    const from = location.hash;
    try { const f = await fetchCourse(c ? Object.assign({}, stub, { lat: c.lat ?? stub.lat, lon: c.lon ?? stub.lon, name: c.name }) : stub); c = c ? overlayCourse(f, c) : f; }
    catch (e) { if (!c) { toast(e.message || 'Could not load that course'); return route(); } }
    // nothing on the map yet: a blank card to fill in, and the map is asked again next time
    if (!c.mapped && !c.manual) c.nogeo = true;
    S.courses[c.id] = c; save('courses');
    if (location.hash !== from) return; // they went somewhere else while it loaded
  }
  const lastHere = S.rounds.find(x => x.courseId === c.id && c.tees.includes(x.tee));
  S.setup = { courseId: c.id, tee: lastHere ? lastHere.tee : c.tees[0] || '', span: '', players: S.players.map(p => ({ name: p.name, hcp: p.hcp, auto: true })), skins: Object.assign({}, S.skinPrefs), side: Object.assign({}, S.sidePrefs), stats: !!S.settings.stats };
  prefill(S.setup);
  save('setup');
  if (location.hash === '#setup') route(); else location.hash = 'setup';
}
// The map (f) under the group's scorecard (c): the group's pars, handicaps and holes win; the map adds the drawings.
function overlayCourse(f, c) {
  if (!f.mapped) return c; // the map has nothing: keep the scorecard as it is
  Object.assign(f, { name: c.name, rating: c.rating, edited: c.edited, updated: c.updated, pushed: c.pushed, used: c.used });
  f.holes.forEach(h => { const o = c.holes.find(x => x.n === h.n); if (o) Object.assign(h, { par: o.par, hcp: o.hcp, m: Object.assign({}, h.m, o.m) }); });
  c.holes.forEach(o => { if (!f.holes.some(h => h.n === o.n)) f.holes.push(Object.assign({}, o)); });
  f.holes.sort((a, b) => a.n - b.n);
  f.tees = [...new Set([...(f.tees || []), ...(c.tees || [])])]; f.missing = 0;
  return f;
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
  holeLeft(r, r.cur);
  if (n >= r.holes.length) return go('card');
  r.cur = n; save('round'); views.hole(); window.scrollTo(0, 0);
}
function bump(pi, key, fn) {
  if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) { }
  const r = S.round, i = r.cur, prev = r[key][pi][i], v = fn(prev, r.holes[i].par);
  if (v !== prev) undoPush(r, { key, pi, i, prev });
  r[key][pi][i] = v; stamp(r); save('round');
  const act = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.a : null;
  const y = window.scrollY; views.hole(); window.scrollTo(0, y);
  // a screen reader keeps its place and hears the new number
  if (act) { const b = app.querySelector(`[data-a="${act}"][data-p="${pi}"]`); if (b) b.focus({ preventScroll: true }); }
  const sr = document.getElementById('sr'); if (sr) sr.textContent = key === 's' ? `${r.players[pi].name} ${v ?? 'cleared'}${v != null ? ', ' + scoreName(v, r.holes[i].par) : ''}` : `${r.players[pi].name} ${v ?? 'no'} putts`;
}
function shareText(r) {
  const lines = [`${r.courseName} · ${fmtDate(r.date)}`];
  r.players.forEach((p, pi) => {
    const t = totals(r, pi); if (!t.thru) return;
    lines.push(`${p.name}: ${t.g} (${toPar(t.toPar)})${t.thru < r.holes.length ? ` thru ${t.thru}` : ''}${hasNet(p) ? ` · net ${t.net} · ${t.pts} pts` : ''}`);
    lines.push('  ' + r.s[pi].map(v => v ?? '-').join(' '));
  });
  if (skinsOn(r)) {
    const SK = skinsCalc(r);
    lines.push('', 'Skins: ' + r.players.map((p, pi) => `${p.name} ${SK.total[pi]}${SK.money ? ' (' + money(SK.money[pi]) + ')' : ''}`).join(', '));
  }
  const side = sideSummary(r); if (side.length) lines.push('', 'Side bets:', ...side.map(x => '  ' + x));
  const pay = settleLines(r); if (pay.length) lines.push('', 'Settle up:', ...pay.map(x => '  ' + x));
  return lines.join('\n');
}
async function finishRound() {
  const r = S.round, empty = r.holes.filter((_, i) => r.s.every(s => s[i] == null)).length;
  if (!r.s.some(s => s.some(v => v != null))) {
    if (!await ask('No scores entered. Discard this round?', 'Discard')) return;
    S.round = null; undoReset(); save('round'); return go('home');
  }
  // holes where only some players have a score: skins can't be settled there
  const gaps = r.holes.map((h, i) => ({ n: h.n, who: r.players.filter((_, pi) => r.s[pi][i] == null).map(p => p.name) }))
    .filter((g, i) => g.who.length && g.who.length < r.players.length);
  if (gaps.length) {
    const list = gaps.slice(0, 3).map(g => `hole ${g.n} (${g.who.join(', ')})`).join(', ') + (gaps.length > 3 ? ` and ${gaps.length - 3} more` : '');
    const why = (skinsOn(r) ? (r.skins.carry ? ' Skins stop at the first of these holes, so nothing after it is paid out.' : ' Nobody wins the skin on those holes.') : '')
      + (sideOn(r) && amt(r.side.nassau) ? ' Nassau bets that include them aren\'t paid.' : '');
    if (!await ask(`Missing scores: ${list}.${why} Save the round anyway?`, 'Save round')) { r.cur = r.holes.findIndex(h => h.n === gaps[0].n); save('round'); return go('hole'); }
  } else if (empty && !await ask(`${empty} hole${empty > 1 ? 's have' : ' has'} no score. Finish and save anyway?`, 'Save round')) return;
  stamp(r); delete r.reopened; const before = S.rounds;
  S.rounds = S.rounds.filter(x => x.id !== r.id); S.rounds.unshift(r); sortRounds();
  // phone storage full: keep the round in progress (it's still saved as that) rather than lose it
  if (!save('rounds')) { S.rounds = before; return toast('This phone\'s storage is full, so the round stays open. Delete some old rounds under History, then finish again.'); }
  S.round = null; undoReset();
  if (!S.outbox.includes(r.id)) S.outbox.push(r.id);
  save('round', 'outbox');
  toast('Round saved'); go('card-' + r.id); syncNow(true);
  if (roastOn() && canEdit() && !r.recap) setTimeout(() => makeRecap(r, true), 300);
}

/* ---------- actions ---------- */
const acts = {
  async start() {
    if (S.round && !await ask('You have a round in progress. Finish and save it, then start a new one?', 'Finish it')) return;
    if (S.round) { const r = S.round; if (r.s.some(s => s.some(v => v != null))) { stamp(r); delete r.reopened; S.rounds = S.rounds.filter(x => x.id !== r.id); S.rounds.unshift(r); sortRounds(); if (!S.outbox.includes(r.id)) S.outbox.push(r.id); }
      if (!save('rounds')) return toast('This phone\'s storage is full. Delete some old rounds under History first.'); S.round = null; undoReset(); save('round', 'outbox'); syncNow(true); }
    S.autoPick = true; F.status = 'idle'; go('find');
  },
  resume: () => go('hole'), card: () => go('card'), history: () => go('history'), edit: () => go('edit'),
  past: b => go('card-' + b.dataset.id),
  recent: b => { const c = S.courses[b.dataset.id]; if (c) { if (S.round) return toast('Finish your current round first'); pickCourse(c); } },
  units: b => { S.settings.units = b.dataset.v; save('settings'); route(); },
  relocate: () => locateNear(),
  near: b => pickCourse(F.list[+b.dataset.i]),
  res: b => pickCourse(F.res[+b.dataset.i]),
  manual() {
    const id = 'manual/' + Date.now().toString(36);
    S.courses[id] = { id, name: 'My course', manual: true, holes: Array.from({ length: 18 }, (_, i) => ({ n: i + 1, par: 4, hcp: null, m: {}, lenM: 0 })), tees: [], mapped: 0, missing: 0 };
    S.setup = { courseId: id, tee: '', span: '', players: S.players.map(p => ({ name: p.name, hcp: p.hcp, auto: true })), skins: Object.assign({}, S.skinPrefs), stats: !!S.settings.stats };
    prefill(S.setup);
    save('courses', 'setup'); go('edit');
  },
  span: b => { S.setup.span = b.dataset.v; autoStrokes(S.setup.players); save('setup'); views.setup(); },
  tee: b => { S.setup.tee = b.dataset.v; prefill(S.setup); save('setup'); views.setup(); },
  stset: b => { S.setup.stats = b.dataset.v === '1'; save('setup'); views.setup(); },
  rostertog: b => {
    const su = S.setup, k = b.dataset.k, i = su.players.findIndex(p => pkey(p.name) === k);
    if (i >= 0) { if (su.players.length < 2) return toast('A round needs at least one player'); su.players.splice(i, 1); autoStrokes(su.players); }
    else { if (su.players.length >= 6) return toast('Up to 6 players'); const p = S.roster.find(x => x.key === k); su.players = su.players.filter(p => p.name.trim()); su.players.push({ name: p.name, hcp: '', strokes: '', auto: true }); prefill(su); }
    save('setup'); views.setup();
  },
  lowman: () => { const ps = S.round && location.hash === '#strokes' ? S.round.players : S.setup.players; lowMan(ps); if (S.round && location.hash === '#strokes') { stamp(S.round); save('round'); views.strokes(); } else { save('setup'); views.setup(); } },
  strokes: () => go('strokes'), noop: () => {},
  reopen(b) {
    if (S.round) return toast('Finish the round in progress first');
    const r = S.rounds.find(x => x.id === b.dataset.id); if (!r) return;
    S.rounds = S.rounds.filter(x => x !== r); r.reopened = true; r.cur = 0; S.round = r; undoReset();
    ['bx', 'fw', 'p'].forEach(k => { r[k] = r[k] || r.players.map(() => r.holes.map(() => k === 'bx' ? [] : null)); });
    save('rounds', 'round'); toast('Round reopened. Fix scores, then Finish & save.'); go('card');
  },
  hroast: b => { S.settings.holeRoast = b.dataset.v; save('settings'); route(); },
  roast: b => { S.settings.roast = b.dataset.v === '1'; save('settings'); route(); },
  awake: b => { S.settings.awake = b.dataset.v === '1'; save('settings'); route(); },
  rosteradd: b => { const p = S.roster.find(x => x.key === b.dataset.k); if (!p || S.setup.players.length >= 6) return; S.setup.players.push({ name: p.name, hcp: '', auto: true }); prefill(S.setup); save('setup'); views.setup(); },
  gohole: b => { holeLeft(S.round, S.round.cur); S.round.cur = +b.dataset.i; GPS.offer = -1; save('round'); views.hole(); window.scrollTo(0, 0); },
  nogo: b => { GPS.dismissed = +b.dataset.i; GPS.offer = -1; renderGpsBar(); },
  fw: b => bump(+b.dataset.p, 'fw', v => { const x = b.dataset.v === '1'; return v === x ? null : x; }),
  players: () => go('players'), syncpage: () => go('sync'),
  addp: () => { S.setup.players.push({ name: '', hcp: '' }); save('setup'); views.setup(); const ins = app.querySelectorAll('[data-pf="name"]'); ins[ins.length - 1].focus(); },
  delp: b => { S.setup.players.splice(+b.dataset.i, 1); autoStrokes(S.setup.players); save('setup'); views.setup(); },
  begin() {
    const su = S.setup, c = S.courses[su.courseId];
    const players = su.players.map(p => ({ name: p.name.trim(), hcp: String(p.hcp ?? '').trim(), strokes: String(p.strokes ?? '').trim(), sauto: p.sauto, ch9: p.auto && p.ch9 != null ? p.ch9 : undefined })).filter(p => p.name);
    if (!players.length) players.push({ name: 'Me', hcp: '' });
    const dup = players.find((p, i) => players.findIndex(q => pkey(q.name) === pkey(p.name)) !== i);
    if (dup) return toast(`Two players are called ${dup.name}. Give one a different name (like ${dup.name} S).`);
    if (players.some(p => badId(pkey(p.name)))) return toast('Pick another name for that player');
    const idx = spanIdx(c, su.span || spanOpts(c)[0].v);
    S.round = {
      id: Date.now().toString(36), courseId: c.id, courseName: c.name, date: today(), tee: su.tee,
      holes: idx.map(i => { const h = c.holes[i]; return { n: h.n, par: h.par, hcp: h.hcp, len: holeLen(h, su.tee) }; }),
      players, s: players.map(() => idx.map(() => null)), p: players.map(() => idx.map(() => null)), cur: 0,
      bx: players.map(() => idx.map(() => [])), fw: players.map(() => idx.map(() => null)), stats: !!su.stats,
      rating: idx.length === 18 && c.rating && c.rating[su.tee || 'default'] ? Object.assign({}, c.rating[su.tee || 'default']) : null, updated: Date.now(),
      skins: Object.assign({}, su.skins, { net: true, types: String(su.skins.types).split(',').map(t => t.trim()).filter(Boolean).slice(0, 8) }),
    };
    if (!S.round.skins.types.length) S.round.skins.types = ['Bonus'];
    const sd = (players.length > 1 && su.side) || {}; S.round.side = { nassau: String(sd.nassau || '').trim(), ctp: String(sd.ctp || '').trim(), presses: [], ctpWin: {} };
    if (players.length > 1 && su.side) { S.sidePrefs = { nassau: S.round.side.nassau, ctp: S.round.side.ctp }; save('sidePrefs'); }
    undoReset();
    S.players = players.map(p => ({ name: p.name, hcp: p.hcp })); S.skinPrefs = su.skins; S.settings.stats = !!su.stats; save('skinPrefs', 'settings');
    players.forEach(p => rosterAdd(p.name)); GPS.offer = -1; GPS.dismissed = -1; c.used = Date.now(); S.setup = null;
    save('round', 'players', 'courses', 'setup'); redirect('hole'); // Back from the first hole goes home, not to a finished setup
    preLeft(S.round);
  },
  set: b => bump(+b.dataset.p, 's', (v, par) => v ?? par),
  inc: b => bump(+b.dataset.p, 's', (v, par) => Math.min(15, (v ?? par) + 1)),
  dec: b => bump(+b.dataset.p, 's', (v, par) => v == null ? Math.max(1, par - 1) : v <= 1 ? null : v - 1),
  pset: b => bump(+b.dataset.p, 'p', v => v ?? 2),
  pinc: b => bump(+b.dataset.p, 'p', v => Math.min(9, (v ?? 1) + 1)),
  pdec: b => bump(+b.dataset.p, 'p', v => v == null ? 1 : v <= 0 ? null : v - 1),
  prev: () => moveHole(-1),
  // on the last hole, Finish saves the round (it used to only open the scorecard, which was easy to walk away from)
  async next() {
    const r = S.round; if (!r || r.cur < r.holes.length - 1) return moveHole(1);
    const gaps = r.holes.some((_, i) => r.s.some(s => s[i] == null));
    holeLeft(r, r.cur);
    if (!gaps && !await ask('Finish and save this round? You can still reopen it from the scorecard.', 'Finish & save', 'Check the card first')) { if (location.hash === '#hole') go('card'); return; }
    finishRound();
  },
  skset: b => { S.setup.skins[b.dataset.k] = b.dataset.v === '1'; if (b.dataset.k !== 'on') S.skinsOpen = true; save('setup'); views.setup(); },
  async addsk(b) {
    const r = S.round, pi = +b.dataset.p, i = r.cur, t = await choose(`Extra skin for ${r.players[pi].name} on hole ${r.holes[i].n}`, r.skins.types);
    if (!t || S.round !== r) return;
    undoPush(r, { key: 'bx', pi, i, prev: r.bx[pi][i].slice() }); r.bx[pi][i].push(t); stamp(r); save('round');
    const y = window.scrollY; views.hole(); window.scrollTo(0, y); toast(`${t} skin for ${r.players[pi].name}`);
  },
  rmsk(b) {
    const r = S.round, pi = +b.dataset.p; undoPush(r, { key: 'bx', pi, i: r.cur, prev: r.bx[pi][r.cur].slice() }); r.bx[pi][r.cur].splice(+b.dataset.b, 1); stamp(r); save('round');
    const y = window.scrollY; views.hole(); window.scrollTo(0, y);
  },
  jump: b => { holeLeft(S.round, S.round.cur); S.round.cur = +b.dataset.i; save('round'); go('hole'); },
  finish: () => finishRound(),
  share: b => { const r = b.dataset.id ? S.rounds.find(x => x.id === b.dataset.id) : S.round; shareRound(r); },
  async delround(b) {
    if (!await ask('Delete this round? This cannot be undone.', 'Delete')) return;
    const id = b.dataset.id; S.rounds = S.rounds.filter(x => x.id !== id);
    S.outbox = S.outbox.filter(x => x !== id); if (!S.delbox.includes(id)) S.delbox.push(id);
    save('rounds', 'outbox', 'delbox'); go('history'); syncNow(true);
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
    try { const fresh = await fetchCourse(c); if (!fresh.mapped) toast('The map still has no holes for this course, so your scorecard was kept'); else { fresh.used = c.used; S.courses[cid] = fresh; save('courses'); toast('Scorecard reloaded'); } }
    catch (e) { toast(e.message || 'Could not reload'); }
    views.edit();
  },
};
async function shareTextOnly(text) {
  try { if (navigator.share) { await navigator.share({ title: 'Golf scores', text }); return; } }
  catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Scores copied'); } catch (e) { toast('Could not share on this device'); }
}

// actions that change the group's data; refused on a view-only phone
const EDIT_ACTS = new Set(['start', 'recent', 'manual', 'near', 'res', 'reopen', 'delround', 'begin', 'ragain', 'roast', 'hroast']);
app.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const f = acts[b.dataset.a]; if (!f) return;
  e.preventDefault();
  if (!canEdit() && EDIT_ACTS.has(b.dataset.a)) return toast(VIEW_ONLY);
  f(b, e);
});
app.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.pf && S.setup) {
    const ps = S.setup.players, p = ps[+t.dataset.i]; p[t.dataset.pf] = t.value;
    if (t.dataset.pf === 'hcp') { p.auto = false; delete p.ch9; autoStrokes(ps); refreshStrokeBoxes('pf', ps); }
    if (t.dataset.pf === 'strokes') { p.sauto = false; if (!t.value.trim()) { autoStrokes(ps); refreshStrokeBoxes('pf', ps); } }
    save('setup');
  }
  if (t.dataset.rf && S.round) {
    const ps = S.round.players, p = ps[+t.dataset.i]; p[t.dataset.rf] = t.value;
    if (t.dataset.rf === 'hcp') { delete p.ch9; autoStrokes(ps); refreshStrokeBoxes('rf', ps); }
    if (t.dataset.rf === 'strokes') { p.sauto = false; if (!t.value.trim()) { autoStrokes(ps); refreshStrokeBoxes('rf', ps); } }
    stamp(S.round); save('round');
  }
  if (t.dataset.rk && S.round && S.round.skins) { S.round.skins[t.dataset.rk] = t.value; stamp(S.round); save('round'); }
  if (t.dataset.sk && S.setup) { S.setup.skins[t.dataset.sk] = t.value; save('setup'); }
  if (t.dataset.sb && S.setup) { S.setup.side = S.setup.side || {}; S.setup.side[t.dataset.sb] = t.value; save('setup'); }
  if (t.dataset.rb && S.round && S.round.side) { S.round.side[t.dataset.rb] = t.value; stamp(S.round); save('round'); }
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
    const cr = parseFloat(document.getElementById('cr').value), sl = parseInt(document.getElementById('sl').value, 10);
    c.rating = c.rating || {};
    if (cr > 25 && cr < 90 && sl >= 55 && sl <= 155) c.rating[tee] = { cr, slope: sl }; else if (!document.getElementById('cr').value.trim()) delete c.rating[tee];
    c.edited = true; c.missing = 0; stamp(c);
    if (S.round && S.round.courseId === cid) {
      S.round.courseName = c.name;
      if (S.round.holes.length === 18) S.round.rating = c.rating[tee] ? Object.assign({}, c.rating[tee]) : null;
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
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  // a new version took over: reload when nobody is mid-hole (on the home screen, or the app is in the background)
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) S.updateReady = true; had = true; if (document.hidden) location.reload(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.updateReady) location.reload(); });
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
Object.assign(views, statViews, syncViews, { season: seasonView });
Object.assign(acts, statActs, syncActs, recapActs, betActs);
sortRounds(); rosterSync();
addEventListener('online', () => syncNow(true));
route();
syncNow(false);

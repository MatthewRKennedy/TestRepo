'use strict';
/* History & stats: rounds list, players and handicaps, courses, and the trends chart. */

const tabs = cur => `<nav class="tabs" aria-label="History sections">${[['history', 'Rounds'], ['players', 'Players'], ['season', 'Season'], ['courses', 'Courses'], ['trends', 'Trends']]
  .map(([h, l]) => `<a href="#${h}" ${cur === h ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
const dot = key => `<span class="sw s${colorSlot(key)}" aria-hidden="true"></span>`;
const syncLine = () => S.sync.url
  ? `<p class="mute small">${S.sync.err ? 'Shared history: not synced (' + esc(S.sync.err) + ')' : 'Shared history synced ' + esc(ago(S.sync.last))}${canEdit() ? '' : ' · view-only'}${waiting()} · <button class="linkbtn" data-a="syncnow">Sync now</button></p>`
  : `<p class="mute small">Rounds are saved on this phone only. <a href="#sync">Share them with your group</a></p>`;
const LOWER_BETTER = { score: 1, net: 1, topar: 1, diff: 1, index: 1, putts: 1 };
const METRICS = [
  ['score', 'Score (18 holes)'], ['net', 'Net score (18 holes)'], ['topar', 'Strokes over par (per 18)'], ['index', 'Handicap index'],
  ['diff', 'Score differential'], ['putts', 'Putts (per 18)'], ['fir', 'Fairways hit %'], ['gir', 'Greens in regulation %'], ['skins', 'Skins won'],
];
function metricOf(rec, m) {
  const t = rec.t, st = rec.st, full = rec.full;
  switch (m) {
    case 'score': return rec.n === 18 && full ? t.g : null;
    case 'net': return rec.n === 18 && full && rec.netOk ? t.net : null;
    case 'topar': return full ? Math.round(t.toPar * 18 / rec.n * 10) / 10 : null;
    case 'diff': return rec.diff;
    case 'index': return rec.index;
    case 'putts': return rec.r.stats && st.pHoles === rec.n ? Math.round(st.putts * 18 / rec.n * 10) / 10 : null;
    case 'fir': return st.firN ? Math.round(100 * st.fir / st.firN) : null;
    case 'gir': return st.girN ? Math.round(100 * st.gir / st.girN) : null;
    case 'skins': return rec.skins;
  }
  return null;
}
// Records oldest-first with the running handicap index after each round.
function recordsWithIndex(key) {
  const recs = playerRecords(key).reverse(), diffs = [];
  for (const x of recs) { if (x.diff != null) diffs.unshift(x.diff); x.index = hIndex(diffs); }
  return recs;
}
function allPlayers() { rosterSync(); return liveRoster(); }

/* ---------- rounds ---------- */
function roundsView() {
  const rs = S.rounds;
  app.innerHTML = `<div class="wrap">${tabs('history')}<h1>Rounds</h1>${syncLine()}
${rs.length ? `<ul class="list">${rs.map(r => `<li><button class="item" data-a="past" data-id="${esc(r.id)}"><span class="grow"><b>${esc(r.courseName)}</b><span class="mute small">${esc(fmtDate(r.date))} · ${r.holes.length} holes${skinsOn(r) ? ' · skins' : ''}</span>
<span class="small">${r.players.map((p, pi) => { const t = totals(r, pi); return `${esc(p.name)} <b>${t.thru ? t.g : '–'}</b>`; }).join(' · ')}</span></span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>`
    : '<p class="panel">No rounds yet. Finished rounds show up here, and in the shared Google Sheet once it is set up.</p>'}</div>`;
}

/* ---------- players ---------- */
function playersView() {
  const ps = allPlayers();
  const rows = ps.map(p => {
    const recs = playerRecords(p.key), s18 = recs.filter(x => x.n === 18 && x.full).map(x => x.t.g), ix = indexFor(p.key);
    return `<li><a class="item" href="#player-${encodeURIComponent(p.key)}">${dot(p.key)}<span class="grow"><b>${esc(p.name)}</b><span class="mute small">${recs.length} round${recs.length === 1 ? '' : 's'}${s18.length ? ' · avg ' + f1(avg(s18)) : ''}</span></span>
<span class="r">${ix ? ix.v.toFixed(1) : '–'}<small class="mute"> ${ix ? (ix.src === 'official' ? 'official' : 'index') : 'no index'}</small></span></a></li>`;
  }).join('');
  app.innerHTML = `<div class="wrap">${tabs('players')}<h1>Players &amp; handicaps</h1>
<p class="mute">Handicap index is worked out like the World Handicap System: the best 8 of your last 20 score differentials (fewer when you have fewer rounds), using each course's rating and slope. It's an estimate, not an official index. Enter an official index on a player's page to use that instead.</p>
${ps.length ? `<ul class="list">${rows}</ul>` : ''}
${canEdit() ? '<form id="addpf" class="search"><input type="text" id="newp" placeholder="Add a player by name" aria-label="New player name" autocomplete="off"><button class="btn dark">Add</button></form>' : ''}${syncLine()}</div>`;
}
function playerView(key) {
  const p = S.roster.find(x => x.key === key && !x.removed); if (!p) return redirect('players');
  const recs = recordsWithIndex(key).reverse(); // newest first
  const s18 = recs.filter(x => x.n === 18 && x.full), ix = playerIndex(key);
  const last20 = recs.filter(x => x.diff != null).slice(0, 20), used = new Set();
  if (last20.length >= 3) last20.slice().sort((a, b) => a.diff - b.diff).slice(0, WHS[last20.length][0]).forEach(x => used.add(x));
  const st = recs.reduce((o, x) => { if (x.r.stats) { if (x.st.pHoles === x.n) o.p.push(x.st.putts * 18 / x.n); o.f += x.st.fir; o.fn += x.st.firN; o.g += x.st.gir; o.gn += x.st.girN; } return o; }, { p: [], f: 0, fn: 0, g: 0, gn: 0 });
  const skins = recs.filter(x => x.skins != null);
  const tile = (l, v, sub = '') => `<div class="panel"><span class="mute small">${l}</span><div class="big">${v}</div>${sub ? `<span class="mute small">${sub}</span>` : ''}</div>`;
  const byCourse = dict();
  recs.forEach(x => { const c = byCourse[x.courseId] = byCourse[x.courseId] || { name: x.course, id: x.courseId, n: 0, s18: [], tp: [] }; c.n++; if (x.n === 18 && x.full) c.s18.push(x.t.g); if (x.full) c.tp.push(x.t.toPar * 18 / x.n); });
  const off = p.official;
  app.innerHTML = `<div class="wrap">${tabs('players')}<p class="mute small"><a href="#players">All players</a></p><h1>${dot(key)} ${esc(p.name)}</h1>
<div class="sum">
${tile('Handicap index', ix != null ? ix.toFixed(1) : '–', ix != null ? `best ${WHS[Math.min(20, last20.length)][0]} of last ${last20.length}` : `needs 3 complete 18-hole rounds (has ${recs.filter(x => x.diff != null).length})`)}
${tile('Rounds', recs.length, s18.length + ' full 18s')}
${tile('Average 18', s18.length ? f1(avg(s18.map(x => x.t.g))) : '–', s18.length ? 'best ' + Math.min(...s18.map(x => x.t.g)) : '')}
${st.p.length ? tile('Putts / 18', f1(avg(st.p))) : ''}${st.fn ? tile('Fairways', pct(st.f, st.fn)) : ''}${st.gn ? tile('Greens in reg.', pct(st.g, st.gn)) : ''}
${skins.length ? tile('Skins won', skins.reduce((a, x) => a + x.skins, 0), `in ${skins.length} skins game${skins.length > 1 ? 's' : ''}`) : ''}
</div>
${!canEdit() ? (off ? `<p class="panel">Official handicap index: <b>${esc(off)}</b> <span class="mute small">(used for round setup instead of the calculated index)</span></p>` : '') : `<form id="offf" class="panel" data-k="${esc(key)}"><label class="f" for="offi">Official handicap index (optional)</label><div class="search" style="margin:0"><input type="text" inputmode="decimal" id="offi" value="${esc(off)}" placeholder="${ix != null ? 'Calculated: ' + ix.toFixed(1) : 'e.g. 12.4'}"><button class="btn dark">Save</button></div>
<p class="mute small" style="margin:6px 0 0">If set, round setup uses this instead of the calculated index. Leave blank to use the calculated one.</p></form>`}
<p><a class="btn" href="#trends" data-a="trendfor" data-k="${esc(key)}">See ${esc(p.name)}'s trends</a></p>
${canEdit() ? `<details class="panel"><summary>Rename or merge</summary><form id="renf" data-k="${esc(key)}"><label class="f" for="rn">New name. Use another player's name to merge the two (for example "Dave" and "Dave S").</label><div class="search" style="margin:0"><input type="text" id="rn" list="rlist" value="${esc(p.name)}" autocomplete="off"><button class="btn dark">Save</button></div></form>${rosterList()}</details>` : ''}
${Object.keys(byCourse).length ? `<h2>By course</h2><div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="grid"><thead><tr><th>Course</th><th>Rounds</th><th>Avg 18</th><th>Best</th><th>± par / 18</th></tr></thead><tbody>
${Object.values(byCourse).map(c => `<tr><td><a href="#course-${encodeURIComponent(c.id)}">${esc(c.name)}</a></td><td>${c.n}</td><td>${c.s18.length ? f1(avg(c.s18)) : '–'}</td><td>${c.s18.length ? Math.min(...c.s18) : '–'}</td><td>${c.tp.length ? toPar(Math.round(avg(c.tp))) : '–'}</td></tr>`).join('')}</tbody></table></div>` : ''}
${recs.length ? `<h2>Rounds</h2><div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="grid"><thead><tr><th>Date</th><th>Course</th><th>Score</th><th>Net</th><th>Diff.</th></tr></thead><tbody>
${recs.map(x => `<tr class="go" data-a="past" data-id="${esc(x.r.id)}"><td>${esc(shortDate(x.date))}</td><td>${esc(x.course)}${x.n === 9 ? ' (9)' : ''}</td><td>${x.t.thru ? x.t.g : '–'}${x.full ? '' : '*'}</td><td>${x.hcp != null && x.t.thru ? x.t.net : '–'}</td><td>${x.diff != null ? `${x.diff.toFixed(1)}${used.has(x) ? ' <span class="used" title="Counts toward the index">●</span>' : ''}` : '–'}</td></tr>`).join('')}</tbody></table></div>
<p class="mute small">● counts toward the handicap index. * unfinished round. Differentials use complete 18-hole rounds; rounds at courses without a rating and slope assume rating = par and slope 113.</p>` : ''}
${recs.length || !canEdit() ? '' : '<button class="btn danger" data-a="delplayer" data-k="' + esc(key) + '">Remove player</button>'}</div>`;
}

/* ---------- courses ---------- */
function coursesView() {
  const by = dict();
  S.rounds.forEach(r => { const c = by[r.courseId] = by[r.courseId] || { id: r.courseId, name: r.courseName, n: 0, last: r.date, best: null }; c.n++; if (r.date > c.last) c.last = r.date;
    r.players.forEach((p, pi) => { const t = totals(r, pi); if (r.holes.length === 18 && t.thru === 18 && (c.best == null || t.g < c.best.g)) c.best = { g: t.g, who: p.name }; }); });
  const cs = Object.values(by).sort((a, b) => b.last.localeCompare(a.last));
  app.innerHTML = `<div class="wrap">${tabs('courses')}<h1>Courses</h1>${cs.length ? `<ul class="list">${cs.map(c => `<li><a class="item" href="#course-${encodeURIComponent(c.id)}"><span class="grow"><b>${esc(c.name)}</b><span class="mute small">${c.n} round${c.n > 1 ? 's' : ''} · last ${esc(shortDate(c.last))}${c.best ? ` · best ${c.best.g} (${esc(c.best.who)})` : ''}</span></span><span aria-hidden="true">›</span></a></li>`).join('')}</ul>` : '<p class="panel">Courses you play show up here.</p>'}</div>`;
}
function courseView(id) {
  const rs = S.rounds.filter(r => r.courseId === id); if (!rs.length) return redirect('courses');
  const c = S.courses[id], name = rs[0].courseName, pl = dict(), holes = dict();
  rs.forEach(r => r.players.forEach((p, pi) => {
    const k = pkey(p.name), t = totals(r, pi), o = pl[k] = pl[k] || { name: p.name, key: k, n: 0, s: [], net: [] };
    o.n++; if (r.holes.length === 18 && t.thru === 18) { o.s.push(t.g); if (hasNet(p)) o.net.push(hcpNet(r, pi, t)); }
    r.holes.forEach((h, i) => { const v = r.s[pi][i]; if (v == null) return; const x = holes[h.n] = holes[h.n] || { n: h.n, par: h.par, v: [] }; x.v.push(v); });
  }));
  const hl = Object.values(holes).sort((a, b) => a.n - b.n).map(h => Object.assign(h, { a: avg(h.v), d: avg(h.v) - h.par, b: h.v.filter(v => v < h.par).length / h.v.length }));
  const rank = hl.slice().sort((a, b) => b.d - a.d), hard = new Set(rank.slice(0, 3).map(h => h.n)), easy = new Set(rank.slice(-3).map(h => h.n));
  const rt = c && c.rating ? Object.entries(c.rating).map(([t, v]) => `${esc(teeName(t))} ${v.cr} / ${v.slope}`).join(' · ') : '';
  app.innerHTML = `<div class="wrap">${tabs('courses')}<p class="mute small"><a href="#courses">All courses</a></p><h1>${esc(name)}</h1>
<p class="mute">${rs.length} round${rs.length > 1 ? 's' : ''} played${rt ? ' · rating / slope: ' + rt : (canEdit() ? ' · no rating or slope entered yet (add them in Edit scorecard when you next play)' : ' · no rating or slope entered yet')}</p>
<h2>Players here</h2><div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="grid"><thead><tr><th>Player</th><th>Rounds</th><th>Avg 18</th><th>Best</th><th>Avg net</th></tr></thead><tbody>
${Object.values(pl).map(o => `<tr><td>${dot(o.key)}<a href="#player-${encodeURIComponent(o.key)}">${esc(o.name)}</a></td><td>${o.n}</td><td>${o.s.length ? f1(avg(o.s)) : '–'}</td><td>${o.s.length ? Math.min(...o.s) : '–'}</td><td>${o.net.length ? f1(avg(o.net)) : '–'}</td></tr>`).join('')}</tbody></table></div>
<h2>Hole by hole</h2><p class="mute small">Average score by everyone who played it. Hardest holes flagged.</p><div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="grid"><thead><tr><th>Hole</th><th>Par</th><th>Average</th><th>± par</th><th>Birdie or better</th></tr></thead><tbody>
${hl.map(h => `<tr class="${hard.has(h.n) ? 'hard' : ''}"><td>${h.n}${hard.has(h.n) ? ' <small>hardest</small>' : easy.has(h.n) ? ' <small class="mute">easiest</small>' : ''}</td><td>${h.par}</td><td>${f1(h.a)}</td><td>${h.d >= 0 ? '+' : '−'}${f1(Math.abs(h.d))}</td><td>${Math.round(h.b * 100)}%</td></tr>`).join('')}</tbody></table></div></div>`;
}

/* ---------- trends ---------- */
const T = { metric: 'score', course: 'all', range: '20', hide: new Set() };
function trendsView() {
  const ps = allPlayers();
  const courses = [...new Map(S.rounds.map(r => [r.courseId, r.courseName])).entries()];
  let rounds = S.rounds.filter(r => T.course === 'all' || r.courseId === T.course).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id))); // oldest first
  // per player values
  const series = ps.map(p => {
    const recs = recordsWithIndex(p.key);
    const m = new Map(recs.map(x => [x.r.id, metricOf(x, T.metric)]));
    return { key: p.key, name: p.name, slot: colorSlot(p.key), m };
  }).filter(s => [...s.m.values()].some(v => v != null));
  rounds = rounds.filter(r => series.some(s => s.m.get(r.id) != null));
  if (T.range !== 'all') rounds = rounds.slice(-+T.range);
  const shown = series.filter(s => !T.hide.has(s.key));
  const sel = (id, opts, cur, label) => `<div><label class="f" for="${id}">${label}</label><select id="${id}" data-t="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  const stats = shown.map(s => {
    const v = rounds.map(r => s.m.get(r.id)).filter(x => x != null);
    const lastN = v.slice(-5), prevN = v.slice(-10, -5), ch = lastN.length >= 2 && prevN.length >= 2 ? avg(lastN) - avg(prevN) : null;
    const better = ch == null || Math.abs(ch) < 0.05 ? '' : (ch < 0) === !!LOWER_BETTER[T.metric] ? 'better' : 'worse';
    return `<tr><td>${dot(s.key)}${esc(s.name)}</td><td>${v.length}</td><td>${v.length ? f1(avg(v)) : '–'}</td><td>${v.length ? (LOWER_BETTER[T.metric] ? Math.min(...v) : Math.max(...v)) : '–'}</td><td>${v.length ? v[v.length - 1] : '–'}</td><td>${ch == null ? '<span class="mute">–</span>' : `${ch > 0 ? '+' : '−'}${f1(Math.abs(ch))} <span class="${better}">${better}</span>`}</td></tr>`;
  }).join('');
  app.innerHTML = `<div class="wrap">${tabs('trends')}<h1>Trends</h1>
<div class="filters">${sel('tm', METRICS, T.metric, 'Measure')}${sel('tc', [['all', 'All courses'], ...courses], T.course, 'Course')}${sel('tr', [['10', 'Last 10 rounds'], ['20', 'Last 20 rounds'], ['all', 'All rounds']], T.range, 'Period')}</div>
<div class="seg legend" role="group" aria-label="Players shown">${series.map(s => `<button data-a="thide" data-k="${esc(s.key)}" aria-pressed="${!T.hide.has(s.key)}"><span class="sw s${s.slot}"></span>${esc(s.name)}</button>`).join('')}</div>
${rounds.length >= 2 && shown.length ? `<div class="fig" id="tfig"><svg id="tsvg" role="img" aria-label="${esc(METRICS.find(m => m[0] === T.metric)[1])} over time"></svg><div class="tip" id="ttip" hidden></div></div>
<p class="mute small">${LOWER_BETTER[T.metric] ? 'Lower is better.' : 'Higher is better.'} Each point is one round; tap or drag across the chart to read values. Trend compares each player's last 5 rounds with the 5 before.</p>`
    : `<p class="panel">${rounds.length < 2 ? 'Trends appear once there are at least two rounds with this measure.' : 'Pick at least one player.'}${/putts|fir|gir/.test(T.metric) ? ' Putts, fairways and greens need "Track stats" turned on at round setup.' : ''}${T.metric === 'net' ? ' Net needs a handicap entered for the round.' : ''}${T.metric === 'index' || T.metric === 'diff' ? ' Handicaps need complete 18-hole rounds.' : ''}</p>`}
${shown.length ? `<h2>Summary</h2><div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="grid"><thead><tr><th>Player</th><th>Rounds</th><th>Average</th><th>Best</th><th>Latest</th><th>Trend</th></tr></thead><tbody>${stats}</tbody></table></div>` : ''}
${rounds.length && shown.length ? `<details><summary>Show data table</summary><div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="grid"><thead><tr><th>Date</th><th>Course</th>${shown.map(s => `<th>${esc(s.name)}</th>`).join('')}</tr></thead><tbody>
${rounds.slice().reverse().map(r => `<tr><td>${esc(shortDate(r.date))}</td><td>${esc(r.courseName)}</td>${shown.map(s => `<td>${s.m.get(r.id) ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>` : ''}</div>`;
  if (rounds.length >= 2 && shown.length) drawTrend(rounds, shown);
}
let trendRO = null;
function drawTrend(rounds, series) {
  const svg = document.getElementById('tsvg'), fig = document.getElementById('tfig'), tip = document.getElementById('ttip');
  if (trendRO) trendRO.disconnect();
  const pts = series.map(s => ({ s, p: rounds.map((r, i) => ({ i, v: s.m.get(r.id) })).filter(x => x.v != null) }));
  const vals = pts.flatMap(x => x.p.map(q => q.v));
  let lo = Math.min(...vals), hi = Math.max(...vals); if (lo === hi) { lo -= 1; hi += 1; }
  const step = niceStep((hi - lo) / 4), y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
  const label = series.length <= 4;
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
    const L = 40, R = label ? 74 : 14, Tp = 14, B = 26, n = rounds.length;
    const X = i => L + (n === 1 ? 0 : i * (W - L - R) / (n - 1)), Y = v => Tp + (y1 - v) / (y1 - y0) * (H - Tp - B);
    let g = '';
    for (let v = y0; v <= y1 + 1e-9; v += step) g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="ax" x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${+v.toFixed(1)}</text>`;
    const xl = W < 520 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
    xl.forEach((i, k) => { g += `<text class="ax" x="${X(i)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : k === xl.length - 1 ? 'end' : 'middle'}">${esc(shortDate(rounds[i].date))}</text>`; });
    const ends = [];
    pts.forEach(({ s, p }) => {
      g += `<polyline class="ln s${s.slot}" points="${p.map(q => X(q.i).toFixed(1) + ',' + Y(q.v).toFixed(1)).join(' ')}"/>`;
      g += p.map(q => `<circle class="pt s${s.slot}" cx="${X(q.i).toFixed(1)}" cy="${Y(q.v).toFixed(1)}" r="4"/>`).join('');
      if (label && p.length) { const q = p[p.length - 1]; ends.push({ y: Y(q.v), x: X(q.i), name: s.name }); }
    });
    ends.sort((a, b) => a.y - b.y).forEach((e, k, a) => { if (k && e.y - a[k - 1].y < 15) e.y = a[k - 1].y + 15; });
    ends.forEach(e => { g += `<text class="dl" x="${(e.x + 8).toFixed(1)}" y="${(e.y + 4).toFixed(1)}">${esc(e.name.length > 9 ? e.name.slice(0, 8) + '…' : e.name)}</text>`; });
    g += `<line id="xh" class="xh" x1="0" x2="0" y1="${Tp}" y2="${H - B}" visibility="hidden"/>`;
    svg.innerHTML = g;
    const move = e => {
      const rc = svg.getBoundingClientRect(), x = e.clientX - rc.left;
      const i = Math.max(0, Math.min(n - 1, Math.round((x - L) / ((W - L - R) / Math.max(1, n - 1)))));
      const xh = document.getElementById('xh'); xh.setAttribute('x1', X(i)); xh.setAttribute('x2', X(i)); xh.setAttribute('visibility', 'visible');
      tip.replaceChildren();
      const hd = document.createElement('div'); hd.className = 'th'; hd.textContent = `${shortDate(rounds[i].date)} · ${rounds[i].courseName}`; tip.append(hd);
      series.forEach(s => { const v = s.m.get(rounds[i].id); if (v == null) return;
        const row = document.createElement('div'), sw = document.createElement('span'), b = document.createElement('b');
        sw.className = 'sw s' + s.slot; b.textContent = v; row.append(sw, b, document.createTextNode(' ' + s.name)); tip.append(row); });
      tip.hidden = false; const tw = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(W - tw, X(i) - tw / 2)) + 'px';
    };
    svg.onpointermove = move; svg.onpointerdown = move; svg.onpointerleave = () => { tip.hidden = true; const xh = document.getElementById('xh'); if (xh) xh.setAttribute('visibility', 'hidden'); };
  };
  trendRO = new ResizeObserver(draw); trendRO.observe(fig);
}
function niceStep(x) { const p = 10 ** Math.floor(Math.log10(x || 1)), f = x / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; }
const shortDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' }); };

const rosterList = () => `<datalist id="rlist">${liveRoster().map(p => `<option value="${esc(p.name)}">`).join('')}</datalist>`;
async function renamePlayer(oldKey, name) {
  name = name.trim(); const nk = pkey(name), old = S.roster.find(p => p.key === oldKey);
  if (!nk || !old) return;
  if (nk === oldKey && name === old.name) return;
  const into = S.roster.find(p => p.key === nk && p !== old);
  if (badId(nk)) return toast('Pick another name');
  if (into && into.removed) Object.assign(into, { removed: false, name, into: undefined }); // an old, removed player of that name comes back
  else if (into && !await ask(`Merge ${old.name} into ${into.name}? All of ${old.name}'s rounds will count as ${into.name}'s.`, 'Merge')) return;
  // pick up other phones' latest copies first, so re-saving these rounds doesn't undo someone's edits
  if (S.sync.url && S.sync.admin) { toast('Syncing first…'); await syncNow(true); }
  S.rounds.forEach(r => { let hit = false; r.players.forEach(p => { if (pkey(p.name) === oldKey) { p.name = into ? into.name : name; hit = true; } }); if (hit) { stamp(r); if (!S.outbox.includes(r.id)) S.outbox.push(r.id); } });
  if (S.round) S.round.players.forEach(p => { if (pkey(p.name) === oldKey) p.name = into ? into.name : name; });
  // the old name points at the new one, so a round still carrying it (from a phone that hasn't synced) follows
  if (into) { if (!into.official && old.official) into.official = old.official; stamp(into); Object.assign(old, { removed: true, into: into.key }); stamp(old); }
  else if (nk === oldKey) { old.name = name; stamp(old); }
  else { Object.assign(old, { removed: true, into: nk }); stamp(old); S.roster.push({ key: nk, name, official: old.official || '', updated: Date.now() }); }
  S.players.forEach(p => { if (pkey(p.name) === oldKey) p.name = into ? into.name : name; });
  save('rounds', 'roster', 'outbox', 'round', 'players'); syncNow(true);
  toast(into ? 'Players merged' : 'Player renamed'); go('player-' + encodeURIComponent(into ? into.key : nk));
}
const statViews = { history: roundsView, players: playersView, player: playerView, courses: coursesView, course: courseView, trends: trendsView };
const statActs = {
  thide: b => { const k = b.dataset.k; if (T.hide.has(k)) T.hide.delete(k); else T.hide.add(k); trendsView(); },
  trendfor: b => { T.hide = new Set(S.roster.map(p => p.key).filter(k => k !== b.dataset.k)); go('trends'); },
  async delplayer(b) { if (!canEdit()) return toast(VIEW_ONLY); if (!await ask('Remove this player from the list?', 'Remove')) return; const p = S.roster.find(x => x.key === b.dataset.k); p.removed = true; stamp(p); save('roster'); syncNow(true); go('players'); },
};
document.addEventListener('change', e => {
  const t = e.target; if (!t.dataset || !t.dataset.t) return;
  if (t.dataset.t === 'tm') T.metric = t.value; if (t.dataset.t === 'tc') T.course = t.value; if (t.dataset.t === 'tr') T.range = t.value;
  trendsView();
});
document.addEventListener('submit', e => {
  if (['addpf', 'renf', 'offf'].includes(e.target.id) && !canEdit()) { e.preventDefault(); return toast(VIEW_ONLY); }
  if (e.target.id === 'addpf') { e.preventDefault(); const n = document.getElementById('newp').value.trim(); if (n) { rosterAdd(n); playersView(); } }
  if (e.target.id === 'renf') { e.preventDefault(); renamePlayer(e.target.dataset.k, document.getElementById('rn').value); }
  if (e.target.id === 'offf') {
    e.preventDefault(); const p = S.roster.find(x => x.key === e.target.dataset.k), v = document.getElementById('offi').value.trim();
    const x = numIn(v); // "+2.1" is a plus index, saved as −2.1
    if (v && !(x >= -10 && x <= 54)) return toast('Enter an index between −10 and 54 (a plus index like +2.1 is fine)');
    p.official = v ? String(x) : ''; stamp(p); save('roster'); toast(v ? 'Official index saved' : 'Using the calculated index'); syncNow(true); playerView(p.key);
  }
});

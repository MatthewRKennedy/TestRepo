'use strict';
/* Money and extras: side bets (nassau with presses, closest to the pin), settle-up, undo,
   the season leaderboard and its roast, next-round handicaps, and sunlight mode. Loaded before app.js. */

S.sidePrefs = Object.assign({ nassau: '', ctp: '' }, store.get('sidePrefs', {}));
S.seasonRoasts = store.get('seasonRoasts', {});

/* ---------- side bets ---------- */
// Dollar amounts as typed: "$2.50", "2,50" (comma as the decimal point) or "2". Anything else is 0.
const amt = v => { let t = String(v ?? '').replace(/[^0-9.,]/g, ''); if (/,\d{1,2}$/.test(t) && !t.includes('.')) t = t.replace(',', '.'); const x = parseFloat(t.replace(/,/g, '')); return x > 0 && x < 1e6 ? x : 0; };
const sideOn = r => !!(r && r.side && r.players.length > 1 && (amt(r.side.nassau) || amt(r.side.ctp)));
const dollars = n => usd(n);
const cents = n => Math.round(n * 100) / 100;
// Nassau: front 9, back 9 and overall. A 9-hole round is a single match.
function nassauSegs(r) {
  const n = r.holes.length;
  if (n <= 9) return [{ id: 'all', name: n + '-hole match', a: 0, b: n }];
  return [{ id: 'front', name: 'Front 9', a: 0, b: 9 }, { id: 'back', name: 'Back 9', a: 9, b: n }, { id: 'all', name: 'Overall', a: 0, b: n }];
}
// One stroke-play bet over holes a..b-1, after the group's strokes. Everyone puts in A; the low net takes the pot and ties split it.
function betResult(r, a, b, A) {
  const np = r.players.length;
  const rel = r.players.map((_, pi) => { const rc = recv(r, pi); let d = 0, n = 0; for (let i = a; i < b; i++) { const v = r.s[pi][i]; if (v != null) { d += v - rc[i] - r.holes[i].par; n++; } } return { d, n }; });
  const done = rel.every(x => x.n === b - a), started = rel.some(x => x.n);
  const lo = Math.min(...rel.map(x => x.d)), win = rel.map((x, pi) => x.d === lo ? pi : -1).filter(pi => pi >= 0);
  const pot = Math.round(A * 100) * np, share = Math.floor(pot / win.length), extra = pot - share * win.length;
  const money = done ? r.players.map((_, pi) => { const w = win.indexOf(pi); return w < 0 ? -A : (share + (w < extra ? 1 : 0)) / 100 - A; }).map(cents) : null;
  const second = Math.min(...rel.filter((_, pi) => !win.includes(pi)).map(x => x.d));
  return { done, started, win, by: isFinite(second) ? second - lo : 0, money, rel: rel.map(x => x.d) };
}
function sideCalc(r) {
  const np = r.players.length, A = amt(r.side && r.side.nassau), C = amt(r.side && r.side.ctp), bets = [], tot = Array(np).fill(0);
  if (A) {
    const segs = nassauSegs(r);
    segs.forEach(s => bets.push(Object.assign({ name: s.name, seg: s.id, a: s.a, b: s.b, press: false }, betResult(r, s.a, s.b, A))));
    (r.side.presses || []).forEach(p => { const s = segs.find(x => x.id === p.seg); if (s && p.from > s.a && p.from < s.b) bets.push(Object.assign({ name: `${s.name} press from hole ${r.holes[p.from].n}`, seg: s.id, a: p.from, b: s.b, press: true }, betResult(r, p.from, s.b, A))); });
  }
  const ctp = [];
  if (C) r.holes.forEach((h, i) => { if (h.par === 3) { const w = (r.side.ctpWin || {})[i]; ctp.push({ i, n: h.n, w: w == null || w >= np ? null : +w }); } });
  ctp.forEach(c => { if (c.w != null) r.players.forEach((_, pi) => { tot[pi] += pi === c.w ? C * (np - 1) : -C; }); });
  bets.forEach(b => { if (b.money) b.money.forEach((m, pi) => { tot[pi] += m; }); });
  return { A, C, bets, ctp, money: tot.map(cents) };
}
// Everything a player won or lost in a round: skins plus side bets. Null if nobody played for money.
function roundMoney(r) {
  const SK = skinsOn(r) ? skinsCalc(r) : null, sm = SK && SK.money, sd = sideOn(r) ? sideCalc(r).money : null;
  if (!sm && !sd) return null;
  return r.players.map((_, pi) => cents((sm ? sm[pi] : 0) + (sd ? sd[pi] : 0)));
}
// Who pays whom, in the fewest payments: split everyone into the most groups that square up among themselves
// (each group of k people needs k − 1 payments), then within a group the biggest loser pays the biggest winner.
function settleUp(m) {
  if (!m) return [];
  const c = m.map((v, pi) => ({ pi, v: Math.round(v * 100) })).filter(x => x.v), n = c.length, out = [];
  if (!n || n > 12) return n ? greedyPay(c) : [];
  const sum = mask => c.reduce((t, x, i) => mask >> i & 1 ? t + x.v : t, 0), memo = new Map();
  const best = mask => { // [groups, first group] for these people, who square up in total
    if (!mask) return [0, 0];
    if (memo.has(mask)) return memo.get(mask);
    const low = mask & -mask, rest = mask ^ low; let b = [1, mask];
    for (let sub = rest; sub; sub = (sub - 1) & rest) { const g = sub | low; if (g !== mask && !sum(g)) { const r = best(mask ^ g); if (r[0] + 1 > b[0]) b = [r[0] + 1, g]; } }
    memo.set(mask, b); return b;
  };
  let mask = (1 << n) - 1;
  while (mask) { const g = best(mask)[1]; out.push(...greedyPay(c.filter((_, i) => g >> i & 1).map(x => Object.assign({}, x)))); mask ^= g; }
  return out;
}
function greedyPay(c) {
  const out = [];
  for (let k = 0; k < 24; k++) {
    const cr = c.filter(x => x.v > 0).sort((a, b) => b.v - a.v)[0], db = c.filter(x => x.v < 0).sort((a, b) => a.v - b.v)[0];
    if (!cr || !db) break;
    const x = Math.min(cr.v, -db.v); out.push({ from: db.pi, to: cr.pi, amt: x / 100 }); cr.v -= x; db.v += x;
  }
  return out;
}
const settleLines = (r, m = roundMoney(r)) => settleUp(m).map(t => `${r.players[t.from].name} pays ${r.players[t.to].name} ${dollars(t.amt)}`);
// For the share text and the roast.
function sideSummary(r) {
  if (!sideOn(r)) return [];
  const X = sideCalc(r), nm = pi => r.players[pi].name, out = [];
  X.bets.forEach(b => out.push(`${b.name}: ${!b.started ? 'not started' : b.done ? (b.win.length === 1 ? `${nm(b.win[0])} won` : `${b.win.map(nm).join(' & ')} tied, pot split`) : `${b.win.map(nm).join(' & ')} ${b.win.length > 1 ? 'lead' : 'leads'}${b.by ? ' by ' + b.by : ''}`}`));
  X.ctp.forEach(c => { if (c.w != null) out.push(`Closest to the pin on ${c.n}: ${nm(c.w)}`); });
  return out;
}
function sidePanel(side, f) {
  const inp = (k, id, lab) => `<label class="f" for="${id}">${lab}</label><div class="money" style="margin-bottom:6px"><span aria-hidden="true">$</span><input type="text" inputmode="decimal" id="${id}" data-${f}="${k}" value="${esc(side[k] || '')}" placeholder="off" aria-label="${lab} in dollars"></div>`;
  return `<section class="panel"><h3>Side bets</h3>
${inp('nassau', f + 'ns', 'Nassau: each bet is worth')}
<p class="mute small" style="margin:0 0 12px">Three bets: front 9, back 9 and overall. Low score after strokes takes each pot; ties split it. Press from the scorecard when someone's behind. Blank = no nassau.</p>
${inp('ctp', f + 'ct', 'Closest to the pin, each par 3')}
<p class="mute small" style="margin:0">Tap the winner on each par 3; everyone else pays them this much. Blank = off.</p></section>`;
}
// The closest-to-the-pin picker on a par 3.
function ctpRow(r, i) {
  if (!sideOn(r) || !amt(r.side.ctp) || r.holes[i].par !== 3) return '';
  const w = (r.side.ctpWin || {})[i];
  return `<div class="panel ctp"><span class="f">Closest to the pin · ${dollars(amt(r.side.ctp))} each</span><div class="seg chips">${r.players.map((p, pi) => `<button data-a="ctp" data-p="${pi}" aria-pressed="${w === pi}"><span class="sw s${colorSlot(pkey(p.name))}"></span>${esc(p.name)}</button>`).join('')}</div></div>`;
}
function sideCard(r, past) {
  const X = sideCalc(r), nm = pi => esc(r.players[pi].name);
  const status = b => !b.started ? '<span class="mute">not started</span>'
    : b.done ? (b.win.length === 1 ? `<b>${nm(b.win[0])}</b> wins ${dollars(b.money[b.win[0]])}` : `${b.win.map(nm).join(' &amp; ')} tie, pot split`)
    : `${b.win.map(nm).join(' &amp; ')} ${b.win.length > 1 ? 'lead' : 'leads'}${b.by ? ' by ' + b.by : ''}`;
  const firstOpen = s => { for (let i = s.a; i < s.b; i++) if (r.s.some(x => x[i] == null)) return i; return -1; };
  const presses = past || !X.A ? '' : nassauSegs(r).map(s => {
    const i = firstOpen(s); if (i <= s.a || (r.side.presses || []).some(p => p.seg === s.id && p.from === i)) return '';
    return `<button class="btn ghost" data-a="press" data-seg="${esc(s.id)}" data-i="${i}">Press ${s.id === 'all' ? 'the overall' : 'the ' + s.name.toLowerCase()} from hole ${esc(r.holes[i].n)}</button>`;
  }).join('');
  return `<h2 style="margin-top:8px">Side bets</h2><p class="mute small">${X.A ? `Nassau ${dollars(X.A)} a bet, low net wins, ties split` : ''}${X.A && X.C ? ' · ' : ''}${X.C ? `closest to the pin ${dollars(X.C)}` : ''}</p>
<ul class="list bets">${X.bets.map(b => `<li class="item"><span class="grow"><b>${esc(b.name)}</b><span class="small">${status(b)}</span></span></li>`).join('')}
${X.ctp.map(c => `<li class="item"><span class="grow"><b>Closest to the pin · hole ${esc(c.n)}</b><span class="small">${c.w != null ? `<b>${nm(c.w)}</b> +${dollars(X.C * (r.players.length - 1))}` : '<span class="mute">not picked</span>'}</span></span></li>`).join('')}</ul>
${presses ? `<div class="row" style="margin-bottom:12px">${presses}</div>` : ''}`;
}
function settleCard(r) {
  const m = roundMoney(r); if (!m) return '';
  const done = r.s.every(s => s.every(v => v != null)), lines = settleLines(r, m);
  return `<section class="panel settle"><h2>Settle up${done ? '' : ' <small class="mute">so far</small>'}</h2>
${lines.length ? `<ul class="pay">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p>Everyone\'s square.</p>'}
<p class="mute small">${r.players.map((p, pi) => `${esc(p.name)} ${money(m[pi])}`).join(' · ')}${sideOn(r) && skinsOn(r) ? ' (skins and side bets)' : ''}</p></section>`;
}

/* ---------- undo ---------- */
const UNDO = { rid: null, stack: [] };
function undoPush(r, u) { if (UNDO.rid !== r.id) { UNDO.rid = r.id; UNDO.stack = []; } UNDO.stack.push(u); if (UNDO.stack.length > 40) UNDO.stack.shift(); }
const canUndo = r => !!r && UNDO.rid === r.id && UNDO.stack.length > 0;
const undoReset = () => { UNDO.rid = null; UNDO.stack = []; };
function undoLast() {
  const r = S.round; if (!canUndo(r)) return;
  const u = UNDO.stack.pop(), moved = r.cur !== u.i;
  if (u.key === 'ctp') { r.side.ctpWin = r.side.ctpWin || {}; if (u.prev == null) delete r.side.ctpWin[u.i]; else r.side.ctpWin[u.i] = u.prev; }
  else r[u.key][u.pi][u.i] = u.prev;
  r.cur = u.i; r.updated = Date.now(); save('round');
  const what = { s: 'score', p: 'putts', fw: 'fairway', bx: 'bonus skin', ctp: 'closest to the pin' }[u.key];
  const y = window.scrollY; views.hole(); window.scrollTo(0, moved ? 0 : y);
  toast(`Undone: ${u.key === 'ctp' ? what : r.players[u.pi].name + '\'s ' + what} on hole ${r.holes[u.i].n}`);
}

/* ---------- season leaderboard ---------- */
const SEA = { year: '', month: '' };
const seasonLabel = () => SEA.year === 'all' ? 'All time' : SEA.month ? new Date(+SEA.year, +SEA.month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : SEA.year;
const roastTitle = () => SEA.year === 'all' ? 'All-time roast' : SEA.month ? 'Roast of the month' : 'Roast of the year';
const seasonRounds = () => S.rounds.filter(r => (SEA.year === 'all' || r.date.startsWith(SEA.year)) && (!SEA.month || r.date.slice(5, 7) === SEA.month));
function seasonTable(rs) {
  const o = dict(), nameOf = (k, n) => ((S.roster.find(p => p.key === k && !p.removed) || {}).name) || n;
  rs.forEach(r => {
    const m = roundMoney(r), SK = skinsOn(r) ? skinsCalc(r) : null;
    const full = r.players.map((_, pi) => ({ pi, t: totals(r, pi) })).filter(x => x.t.thru === r.holes.length && x.t.thru);
    const lo = full.length > 1 ? Math.min(...full.map(x => x.t.g)) : null, lows = lo == null ? [] : full.filter(x => x.t.g === lo);
    r.players.forEach((p, pi) => {
      const k = pkey(p.name), x = o[k] = o[k] || { key: k, name: nameOf(k, p.name), n: 0, s18: [], skins: 0, money: 0, paid: false, wins: 0, birdies: 0, worst: null };
      const t = totals(r, pi); x.n++;
      if (r.holes.length === 18 && t.thru === 18) x.s18.push({ g: t.g, date: r.date, course: r.courseName });
      if (SK) x.skins += SK.total[pi];
      if (m) { x.money += m[pi]; x.paid = true; }
      if (lows.length === 1 && lows[0].pi === pi) x.wins++;
      r.holes.forEach((h, i) => { const v = r.s[pi][i]; if (v == null) return; if (v < h.par) x.birdies++; if (!x.worst || v - h.par > x.worst.over) x.worst = { over: v - h.par, score: v, par: h.par, hole: h.n, course: r.courseName }; });
    });
  });
  return Object.values(o).map(x => Object.assign(x, { money: cents(x.money), avg: x.s18.length ? avg(x.s18.map(q => q.g)) : null, best: x.s18.slice().sort((a, b) => a.g - b.g)[0] || null }))
    .sort((a, b) => (b.money - a.money) || (b.skins - a.skins) || ((a.avg ?? 999) - (b.avg ?? 999)));
}
function seasonFacts(rs, tb) {
  const courses = dict(); rs.forEach(r => { courses[r.courseName] = (courses[r.courseName] || 0) + 1; });
  return { period: seasonLabel(), rounds: rs.length, most_played_course: Object.entries(courses).sort((a, b) => b[1] - a[1])[0]?.[0],
    players: tb.map(x => ({ name: spoken(x.name), rounds: x.n, average_18: x.avg != null ? Math.round(x.avg * 10) / 10 : undefined, best_18: x.best ? x.best.g : undefined,
      worst_18: x.s18.length ? Math.max(...x.s18.map(q => q.g)) : undefined, low_rounds_won: x.wins, skins: x.skins || undefined, money: x.paid ? x.money : undefined, birdies: x.birdies,
      worst_hole: x.worst && x.worst.over >= 3 ? { score: x.worst.score, par: x.worst.par, hole: x.worst.hole, course: x.worst.course } : undefined })) };
}
const SEASON_OPEN = {
  commentator: p => `${p}. A season of golf, if one can call it that.`, shockjock: p => `${p} is in the books, people, and it was a disaster!`,
  trailer: (p, k) => `${p}. One season. ${crew(k).replace(/^./, c => c.toUpperCase())}. Zero talent.`, sergeant: p => `${p} review, maggots. Stand up straight.`, preacher: p => `Brothers, let us look back on ${p}, a season of sin.`,
};
function localSeason(f, narr) {
  const ps = f.players.slice(), lines = [], used = new Set(), cap = Math.max(5, ps.length), say = (n, t) => { if (!used.has(n) && lines.length < cap) { used.add(n); lines.push(t); } };
  const rich = ps.filter(p => p.money >= 1).sort((a, b) => b.money - a.money)[0], poor = ps.filter(p => p.money <= -1).sort((a, b) => a.money - b.money)[0];
  if (rich) say(rich.name, `${rich.name} took home ${bucks(Math.round(rich.money))}. Robbing his friends blind, every single week.`);
  if (poor) say(poor.name, `${poor.name} donated ${bucks(Math.round(poor.money))} to the cause. Golf's most generous loser.`);
  const champ = ps.filter(p => p.low_rounds_won).sort((a, b) => b.low_rounds_won - a.low_rounds_won)[0];
  if (champ) say(champ.name, `${champ.name} had the low round ${champ.low_rounds_won} time${champ.low_rounds_won > 1 ? 's' : ''}, and we've heard about every fucking one.`);
  const blow = ['That\'s not a score, that\'s a phone number.', 'Jesus wept, and so did his playing partners.', 'The groundskeeper still talks about it.', 'Somebody call his priest.'];
  const meh = ['Consistently mediocre, God bless him.', 'Not good, not terrible, just sad.', 'Steady as a drunk on a golf cart.'];
  ps.filter(p => p.worst_hole).forEach(p => say(p.name, `${p.name} made ${an(p.worst_hole.score)} on a par ${p.worst_hole.par} at ${p.worst_hole.course}. ${blow.shift() || 'Unforgettable.'}`));
  ps.filter(p => p.average_18).forEach(p => say(p.name, `${p.name} averaged ${Math.round(p.average_18)}. ${meh.shift() || 'Thrilling.'}`));
  ps.forEach(p => say(p.name, `${p.name} played ${p.rounds} round${p.rounds > 1 ? 's' : ''} and nobody noticed.`));
  const per = f.period === 'All time' ? 'the whole sorry history' : f.period;
  return capFirst([(SEASON_OPEN[narr] || SEASON_OPEN.commentator)(per, ps.length).replace(/^./, c => c.toUpperCase()), `${f.rounds} round${f.rounds === 1 ? '' : 's'}.`, ...lines, 'Same time next year, ladies.'].join(' '));
}
const seasonKey = () => 'season~' + (SEA.year || 'all') + (SEA.month ? '-' + SEA.month : '');
async function makeSeasonRoast() {
  const key = seasonKey(), rs = seasonRounds(), tb = seasonTable(rs); if (!rs.length || RC.busy[key]) return;
  const narr = pickNarrator(), f = seasonFacts(rs, tb), at = Date.now();
  RC.busy[key] = narr; seasonRefresh();
  let rec = null;
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', kind: 'season', admin: S.sync.admin, id: key, narrator: narr, voice: holeMode() !== 'phone', facts: f }, 150000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio, at };
      if (j.audio) await cacheAudio(key + '@' + at, j.audio);
    } catch (e) { if (e.code === 'nokey') toast('Add an Anthropic key under Shared history → Admin for AI roasts. Here\'s one from the joke book.'); }
  }
  if (!rec) rec = { text: localSeason(f, narr), narrator: narr, ai: false, audio: false, at };
  delete RC.busy[key]; S.seasonRoasts[key] = rec; save('seasonRoasts'); seasonRefresh();
}
function seasonRoastPanel() {
  const key = seasonKey(), rec = S.seasonRoasts[key], busy = RC.busy[key];
  let h = `<section class="panel recap" id="sroast"><div class="rh"><h2>${roastTitle()}</h2><span class="xtag">Explicit</span></div>`;
  if (busy) h += `<p><span class="spin"></span>The ${esc(narrName(busy).toLowerCase())} is going through the whole sorry season…</p>`;
  else if (rec) h += `<p class="mute small">Narrated by the ${esc(narrName(rec.narrator).toLowerCase())}${rec.ai ? '' : ' · built-in joke book'}</p>
<div class="row"><button class="btn pri big" data-a="splay" aria-pressed="${RC.playing === key}">${RC.loading === key ? '<span class="spin"></span>Loading…' : RC.playing === key ? '■ Stop' : '▶ Listen'}</button></div>
<div class="row"><button class="btn ghost" data-a="sroast">Another take</button></div><details><summary>Read it</summary><p class="rtext">${esc(rec.text.replace(/\[[^\]]{1,30}\]\s*/g, ''))}</p></details>`;
  else h += `<p class="mute">A 45-second roast of the whole ${SEA.year === 'all' ? 'history' : SEA.month ? 'month' : 'season'}: the money, the meltdowns, the worst holes.</p><button class="btn pri big" data-a="sroast">Roast the ${SEA.year === 'all' ? 'lot of them' : SEA.month ? 'month' : 'season'}</button>`;
  return h + '</section>';
}
function seasonRefresh() { const el = document.getElementById('sroast'); if (el && location.hash.startsWith('#season')) el.outerHTML = seasonRoastPanel(); }
function seasonView() {
  const years = [...new Set(S.rounds.map(r => r.date.slice(0, 4)))].sort().reverse();
  if (!SEA.year || (SEA.year !== 'all' && !years.includes(SEA.year))) SEA.year = years[0] || 'all';
  const months = SEA.year === 'all' ? [] : [...new Set(S.rounds.filter(r => r.date.startsWith(SEA.year)).map(r => r.date.slice(5, 7)))].sort();
  if (SEA.month && !months.includes(SEA.month)) SEA.month = '';
  const rs = seasonRounds(), tb = seasonTable(rs), paid = tb.some(x => x.paid);
  const top = (lab, x, v, sub = '') => x ? `<div class="panel"><span class="mute small">${lab}</span><div class="big">${v}</div><span class="small">${dot(x.key)} ${esc(x.name)}${sub ? ' · ' + sub : ''}</span></div>` : '';
  const byMoney = tb.filter(x => x.paid).sort((a, b) => b.money - a.money), bySkins = tb.filter(x => x.skins).sort((a, b) => b.skins - a.skins);
  const best = tb.filter(x => x.best).sort((a, b) => a.best.g - b.best.g)[0], wins = tb.filter(x => x.wins).sort((a, b) => b.wins - a.wins)[0];
  const mname = m => new Date(2000, +m - 1, 1).toLocaleDateString(undefined, { month: 'long' });
  app.innerHTML = `<div class="wrap">${tabs('season')}<h1>Season</h1>
<div class="two" style="margin-bottom:14px"><div><label class="f" for="sy">Season</label><select id="sy" data-se="year">${years.map(y => `<option value="${esc(y)}" ${y === SEA.year ? 'selected' : ''}>${esc(y)}</option>`).join('')}<option value="all" ${SEA.year === 'all' ? 'selected' : ''}>All time</option></select></div>
${months.length > 1 ? `<div><label class="f" for="sm">Month</label><select id="sm" data-se="month"><option value="">Whole year</option>${months.map(m => `<option value="${esc(m)}" ${m === SEA.month ? 'selected' : ''}>${esc(mname(m))}</option>`).join('')}</select></div>` : ''}</div>
${rs.length ? `<p class="mute">${esc(seasonLabel())}: ${rs.length} round${rs.length > 1 ? 's' : ''}.</p>
<div class="sum">${paid ? top('Top earner', byMoney[0], money(byMoney[0].money)) + (byMoney[byMoney.length - 1].money < 0 ? top('Biggest donor', byMoney[byMoney.length - 1], money(byMoney[byMoney.length - 1].money)) : '') : ''}
${top('Most skins', bySkins[0], bySkins[0] ? bySkins[0].skins : '')}${top('Best round', best, best ? esc(best.best.g) : '', best ? esc(shortDate(best.best.date)) : '')}${top('Low round most often', wins, wins ? wins.wins + '×' : '')}</div>
<div class="scroll" tabindex="0" aria-label="Table, scrolls sideways"><table class="card skt season"><thead><tr><th>Player</th><th>Rnds</th><th>Avg</th><th>Low</th><th>Skins</th>${paid ? '<th>$</th>' : ''}</tr></thead><tbody>
${tb.map(x => `<tr><td>${dot(x.key)} ${esc(x.name)}</td><td>${x.n}</td><td>${x.avg != null ? f1(x.avg) : '–'}</td><td>${x.wins || ''}</td><td>${x.skins || ''}</td>${paid ? `<td class="${x.money > 0 ? 'pos' : x.money < 0 ? 'neg' : ''}">${x.paid ? money(x.money) : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>
<p class="mute small">Avg = full 18-hole rounds. Low = times they had the lowest score in the group. $ = skins and side bets.</p>
${seasonRoastPanel()}` : '<p class="panel">No rounds in this period.</p>'}</div>`;
}

/* ---------- next round's handicaps ---------- */
function nextRoundPanel() {
  const last = S.rounds[0]; if (!last || S.round) return '';
  const c = S.courses[last.courseId] || { holes: last.holes, rating: last.holes.length === 18 && last.rating ? { [last.tee || 'default']: last.rating } : null };
  const ps = last.players.map(p => { const k = pkey(p.name), ix = indexFor(k), nm = ((S.roster.find(x => x.key === k && !x.removed) || {}).name) || p.name; return { k, nm, ix, ch: ix ? courseHcp(ix.v, c, last.tee) : null }; });
  if (!ps.some(p => p.ix)) return '';
  const lo = Math.min(...ps.filter(p => p.ch != null).map(p => p.ch));
  return `<section class="panel"><h3>Handicaps for next time</h3><p class="mute small" style="margin-top:0">The last group at ${esc(last.courseName)}${last.tee && last.tee !== 'default' ? ' (' + esc(teeName(last.tee)) + ')' : ''}, from today's handicap indexes. Hcp is the course handicap; strokes are off the low man over 18.</p>
<table class="card nexth"><thead><tr><th>Player</th><th>Index</th><th>Hcp</th><th>Strokes</th></tr></thead><tbody>
${ps.map(p => `<tr><td>${dot(p.k)} ${esc(p.nm)}</td><td>${p.ix ? p.ix.v.toFixed(1) + (p.ix.src === 'official' ? '<small class="mute"> off.</small>' : '') : '–'}</td><td>${p.ch ?? '–'}</td><td><b>${p.ch != null ? p.ch - lo : '–'}</b></td></tr>`).join('')}</tbody></table></section>`;
}

/* ---------- sunlight mode ---------- */
const applySun = () => document.documentElement.classList.toggle('sun', !!S.settings.sun);
applySun();

const betActs = {
  undo: () => undoLast(),
  ctp(b) {
    const r = S.round, i = r.cur, pi = +b.dataset.p; r.side.ctpWin = r.side.ctpWin || {};
    const prev = r.side.ctpWin[i] ?? null; undoPush(r, { key: 'ctp', i, prev });
    if (prev === pi) delete r.side.ctpWin[i]; else r.side.ctpWin[i] = pi;
    r.updated = Date.now(); save('round'); const y = window.scrollY; views.hole(); window.scrollTo(0, y);
  },
  async press(b) {
    const r = S.round, i = +b.dataset.i, s = nassauSegs(r).find(x => x.id === b.dataset.seg); if (!r || !s) return;
    if (!await ask(`Press the ${s.id === 'all' ? 'overall' : s.name.toLowerCase()}? A new ${dollars(amt(r.side.nassau))} bet on holes ${r.holes[i].n}–${r.holes[s.b - 1].n}.`, 'Press')) return;
    r.side.presses = r.side.presses || []; r.side.presses.push({ seg: s.id, from: i }); r.updated = Date.now(); save('round'); views.card(); toast('Pressed');
  },
  sroast: () => { if (S.seasonRoasts[seasonKey()]) return ask('Replace this roast with a new take?', 'New roast').then(y => y && makeSeasonRoast()); makeSeasonRoast(); },
  splay: () => { const key = seasonKey(), rec = S.seasonRoasts[key]; if (rec) playClip(key, rec, () => cachedBlob(key + '@' + rec.at)); },
  sun: b => { S.settings.sun = b.dataset.v === '1'; save('settings'); applySun(); route(); },
};
document.addEventListener('change', e => {
  const t = e.target; if (!t.dataset || !t.dataset.se) return;
  SEA[t.dataset.se] = t.value; if (t.dataset.se === 'year') SEA.month = '';
  seasonView();
});

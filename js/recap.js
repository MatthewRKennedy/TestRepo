'use strict';
/* Round roast: an uncensored ~30-second spoken recap of a finished round.
   With shared history and the admin's keys, Claude writes it and ElevenLabs voices it (via google-sheet/Code.gs);
   otherwise a built-in joke writer and the phone's own voice stand in. */

const NARRATORS = {
  commentator: { name: 'Hushed golf commentator', lang: 'en-GB', rate: 0.92, pitch: 0.9 },
  shockjock: { name: 'Shock-jock radio host', lang: 'en-US', rate: 1.12, pitch: 1.05 },
  trailer: { name: 'Movie-trailer voice', lang: 'en-US', rate: 0.85, pitch: 0.6 },
  sergeant: { name: 'Disgusted drill sergeant', lang: 'en-US', rate: 1.05, pitch: 0.8 },
  preacher: { name: 'Televangelist', lang: 'en-US', rate: 0.97, pitch: 0.95 },
};
const RC = { busy: {}, playing: null, audio: null, cacheName: 'scorecard-recaps' };
const roastOn = () => S.settings.roast !== false;
const narrName = id => (NARRATORS[id] || NARRATORS.commentator).name;

// A different narrator from the last two rounds.
function pickNarrator() {
  const last = S.settings.narr || [], ids = Object.keys(NARRATORS).filter(id => !last.includes(id));
  const id = ids[Math.floor(Math.random() * ids.length)];
  S.settings.narr = [id, ...last].slice(0, 2); save('settings');
  return id;
}

/* ---------- what happened, for the writer ---------- */
function roundFacts(r) {
  const SK = skinsOn(r) ? skinsCalc(r) : null, k = r.skins || {};
  const val = parseFloat(String(k.value || '').replace(/[^0-9.]/g, '')) || 0;
  const name = pi => r.players[pi].name;
  const players = r.players.map((p, pi) => {
    const t = totals(r, pi), st = statTotals(r, pi), rc = recv(r, pi), holes = [];
    const c = { eagles_or_better: 0, birdies: 0, pars: 0, bogeys: 0, double_bogeys: 0, triple_or_worse: 0 };
    r.holes.forEach((h, i) => {
      const v = r.s[pi][i]; if (v == null) return;
      const d = v - h.par; holes.push({ hole: h.n, par: h.par, score: v, d });
      c[d <= -2 ? 'eagles_or_better' : d === -1 ? 'birdies' : d === 0 ? 'pars' : d === 1 ? 'bogeys' : d === 2 ? 'double_bogeys' : 'triple_or_worse']++;
    });
    const o = { name: p.name, holes_played: t.thru, gross: t.thru ? t.g : null, to_par: t.thru ? t.toPar : null, ...c,
      worst_holes: holes.filter(x => x.d >= 2).sort((a, b) => b.d - a.d).slice(0, 3).map(({ d, ...x }) => x),
      best_holes: holes.filter(x => x.d <= -1).map(({ d, ...x }) => x) };
    if (hasNet(p)) Object.assign(o, { strokes_received: rc.reduce((a, b) => a + b, 0), net: t.net, net_to_par: t.netToPar });
    if (SK) Object.assign(o, { skins: SK.total[pi], skins_from_holes: SK.won[pi], bonus_skins: SK.tags[pi].map(x => `${x.t}${x.x > 1 ? ' x' + x.x : ''} on ${x.n}`), money: SK.money ? SK.money[pi] : undefined });
    if (r.stats && st.pHoles) Object.assign(o, { putts: st.putts, three_putts: r.p[pi].filter(v => v != null && v >= 3).length });
    if (r.stats && st.firN) o.fairways = `${st.fir} of ${st.firN}`;
    if (r.stats && st.girN) o.greens_in_regulation = `${st.gir} of ${st.girN}`;
    return o;
  });
  const hole_by_hole = r.holes.map((h, i) => {
    const o = { hole: h.n, par: h.par, scores: Object.fromEntries(r.players.map((p, pi) => [p.name, r.s[pi][i]])) };
    if (SK) { const x = SK.hole[i]; o.skin = x.st === 'won' ? `${name(x.p)} won ${sk(x.worth)}${x.carried ? ` (${x.carried} carried in)` : ''}` : x.st === 'tie' ? (k.carry ? `tied, ${sk(x.worth)} carried over` : 'tied, no skin') : 'not finished'; }
    return o;
  });
  const f = { course: r.courseName, date: r.date, holes: r.holes.length, par: r.holes.reduce((a, h) => a + h.par, 0), players, hole_by_hole };
  if (sideOn(r)) { f.side_bets = sideSummary(r); const m = roundMoney(r); players.forEach((o, pi) => { o.money_all_bets = m[pi]; }); }
  const pay = settleLines(r); if (pay.length) f.settle_up = pay;
  if (SK) {
    const big = SK.hole.map((x, i) => ({ x, i })).filter(o => o.x.st === 'won').sort((a, b) => b.x.worth - a.x.worth)[0];
    f.skins_game = { dollars_per_skin: val || 'played for pride', ties_carry_over: !!k.carry, birdie_bonus: !!k.birdie,
      biggest_pot: big && big.x.worth > 1 ? `${name(big.x.p)} won ${sk(big.x.worth)} on hole ${r.holes[big.i].n}` : undefined,
      skins_never_won: SK.carry || undefined };
  }
  return f;
}

/* ---------- built-in writer, for when there's no AI ---------- */
const INTRO = {
  commentator: ["Good evening, and welcome back to what can only loosely be described as golf.", "Ah, the course is quiet now. The crime scene has been taped off."],
  shockjock: ["OH MY GOD, callers, you will NOT believe the shitshow I just watched.", "We are LIVE and I need a drink after this fucking round."],
  trailer: ["In a world where four men thought they could play golf...", "This summer. One golf course. No fucking mercy."],
  sergeant: ["Listen up, maggots.", "I have seen some sorry-ass golf, ladies, but today was a new low."],
  preacher: ["Brothers, let us pray. Because Lord knows nothing else worked out there.", "Hallelujah, sinners! The Lord saw every single shot today. He's still not over it."],
};
const OUTRO = {
  commentator: ["Back to the clubhouse, where these gentlemen will drink to forget.", "Truly, a round the members will be discussing in hushed, disgusted tones."],
  shockjock: ["Lines are open. God help us all.", "That's the show. Somebody check on these idiots."],
  trailer: ["Rated R. For Really bad golf.", "Coming soon to a driving range near you. They need it."],
  sergeant: ["Now drop and give me twenty. Strokes. You're good at those.", "Dismissed. Get out of my sight."],
  preacher: ["Can I get an amen? And can the losers get their wallets out?", "Go in peace, and for the love of God, take a lesson."],
};
const pickOne = a => a[Math.floor(Math.random() * a.length)];
const nth = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function localRoast(f, narr) {
  const ps = f.players.filter(p => p.gross != null), cand = [];
  const say = (who, text) => cand.push({ who: who[0], text });
  const by = (key, dir = 1) => ps.slice().sort((a, b) => dir * ((a[key] ?? 0) - (b[key] ?? 0)));
  if (ps.length) {
    const lo = by('gross')[0], hi = by('gross', -1)[0];
    say([lo.name], pickOne([`${lo.name} shot ${lo.gross}, the best of a deeply shitty bunch.`, `Low man ${lo.name} with ${lo.gross}. Don't let it go to your head, it's not saying much.`]));
    if (hi !== lo) say([hi.name], pickOne([`${hi.name} shot ${hi.gross}. Somewhere a bowling alley is missing its best customer.`, `${hi.name} carded a ${hi.gross}, which isn't a golf score, it's a fucking area code.`]));
    const w = ps.flatMap(p => p.worst_holes.map(h => ({ p, h }))).sort((a, b) => (b.h.score - b.h.par) - (a.h.score - a.h.par))[0];
    if (w) say([w.p.name], pickOne([`${w.p.name} made a ${w.h.score} on the par ${w.h.par} ${nth(w.h.hole)}. Even Jesus looked away.`, `Hole ${w.h.hole}: ${w.p.name} took ${w.h.score} shots on a par ${w.h.par}. I've seen better decisions at a bachelor party.`]));
    const b = ps.find(p => p.best_holes.length);
    if (b) say([b.name], `${b.name} made a ${b.best_holes[0].score - b.best_holes[0].par <= -2 ? 'god damn eagle' : 'birdie'} on ${b.best_holes[0].hole}. Even a blind squirrel finds a nut.`);
    const tp = by('three_putts', -1)[0];
    if (tp && tp.three_putts >= 2) say([tp.name], `${tp.name} three-putted ${tp.three_putts} times. The hole isn't going to move, dumbass.`);
  }
  if (f.skins_game) {
    const top = by('skins', -1)[0], mo = ps.filter(p => p.money != null).sort((a, b) => a.money - b.money)[0];
    if (top && top.skins) say([top.name], pickOne([`${top.name} took ${sk(top.skins)} and will be insufferable about it until Christmas.`, `${top.name} grabbed ${sk(top.skins)} like a raccoon in a dumpster.`]));
    if (mo && mo.money < 0) say([mo.name], `${mo.name} paid out ${Math.abs(mo.money)} bucks. That's not golf, that's a fucking charitable donation.`);
  }
  // spread it around: everyone gets roasted, nobody gets more than two jokes, about 30 seconds in all
  const lines = [], count = {};
  const take = c => { lines.push(c.text); count[c.who] = (count[c.who] || 0) + 1; };
  ps.forEach(p => { const c = cand.find(x => x.who === p.name); if (c) { take(c); c.used = true; } });
  cand.forEach(c => { if (!c.used && lines.length < 6 && (count[c.who] || 0) < 2) take(c); });
  ps.forEach(p => { if (!count[p.name]) take({ who: p.name, text: pickOne([`${p.name}, you were also there. Allegedly.`, `And ${p.name}? Nobody will remember your round, and that's the nicest thing I can say.`]) }); });
  return [pickOne(INTRO[narr]), ...lines, pickOne(OUTRO[narr])].join(' ');
}

/* ---------- making one ---------- */
async function makeRecap(r, fresh) {
  if (!r || RC.busy[r.id]) return;
  const narr = pickNarrator(), id = r.id;
  RC.busy[id] = narr; recapRefresh(id);
  let rec = null, note = '';
  const at = Date.now();
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', admin: S.sync.admin, id, narrator: narr, facts: roundFacts(r) }, 150000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio, at };
      if (j.audio) await cacheAudio(takeKey(id, at), j.audio);
      if (j.voiceError) note = 'No AI voice this time (' + j.voiceError + '), so your phone reads it.';
    } catch (e) {
      note = e.code === 'nokey' ? 'Add an Anthropic API key under Shared history → Admin for AI-written roasts. This one is from the built-in joke book.'
        : 'The AI roast didn\'t work (' + e.message + '), so here\'s one from the built-in joke book.';
    }
  } else note = S.sync.url ? '' : 'AI-written roasts need Shared history set up with an Anthropic key. This one is from the built-in joke book.';
  if (!rec) rec = { text: localRoast(roundFacts(r), narr), narrator: narr, ai: false, audio: false, at };
  delete RC.busy[id];
  const live = S.rounds.find(x => x.id === id) || r;
  live.recap = rec; live.updated = Date.now();
  if (S.sync.url && !S.outbox.includes(id)) S.outbox.push(id);
  save('rounds', 'outbox'); syncNow(true);
  if (note) toast(note);
  recapRefresh(id);
  if (fresh) bump0();
}
const bump0 = () => { if (navigator.vibrate) try { navigator.vibrate([30, 60, 30]); } catch (e) { } };

/* ---------- audio ---------- */
const audioKey = id => new URL('recap/' + encodeURIComponent(id) + '.mp3', location.href).href;
async function cacheAudio(id, b64) {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const blob = new Blob([u], { type: 'audio/mpeg' });
  try { const c = await caches.open(RC.cacheName); await c.put(audioKey(id), new Response(blob, { headers: { 'content-type': 'audio/mpeg' } })); } catch (e) { RC.mem = RC.mem || {}; RC.mem[id] = blob; }
  return blob;
}
async function cachedBlob(key) {
  if (RC.mem && RC.mem[key]) return RC.mem[key];
  try { const c = await caches.open(RC.cacheName), hit = await c.match(audioKey(key)); if (hit) return await hit.blob(); } catch (e) { }
  return null;
}
const takeKey = (id, at) => id + '@' + (at || 0);
async function audioBlob(r) {
  if (!r.recap) return null;
  const key = takeKey(r.id, r.recap.at), hit = await cachedBlob(key);
  if (hit) return hit;
  if (!r.recap.audio || !S.sync.url) return null;
  try {
    const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recapaudio', admin: S.sync.admin || undefined, id: r.id }, 60000);
    // the sheet keeps only the latest take: if it's a different one, sync first so the words match
    if (!j.audio || (j.text && j.text !== r.recap.text)) return null;
    return await cacheAudio(key, j.audio);
  } catch (e) { return null; }
}
const refreshKey = key => String(key).startsWith('season~') ? seasonRefresh() : String(key).includes('~') ? holeBarRefresh() : recapRefresh(key);
function stopRecap() {
  if (RC.audio) { RC.audio.pause(); RC.audio = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  const was = RC.playing; RC.playing = null; if (was) refreshKey(was);
}
const playRecap = r => playClip(r.id, r.recap, () => audioBlob(r));
// Play a roast: its MP3 if there is one, otherwise the phone reads the text. Tapping again stops it.
async function playClip(key, rec, getBlob) {
  if (RC.playing === key) return stopRecap();
  stopRecap(); RC.playing = key; RC.loading = key; refreshKey(key);
  const blob = rec.audio ? await getBlob() : null; RC.loading = null;
  if (RC.playing !== key) return;
  const done = () => { if (RC.playing === key) { RC.playing = null; RC.audio = null; refreshKey(key); } };
  if (blob) {
    const a = RC.audio = new Audio(URL.createObjectURL(blob));
    a.onended = done;
    a.onerror = () => { if (RC.audio === a) { RC.audio = null; speakText(rec, done); } }; // unplayable file: the phone reads it instead
    try { await a.play(); } catch (e) { if (e.name === 'NotAllowedError') { done(); toast('Tap again to play'); } }
  } else speakText(rec, done);
  refreshKey(key);
}
function speakText(rec, done) {
  if (!window.speechSynthesis) { done(); return toast('This phone can\'t read text aloud'); }
  const n = NARRATORS[rec.narrator] || NARRATORS.commentator, u = new SpeechSynthesisUtterance(rec.text.replace(/\[[^\]]{1,30}\]\s*/g, ''));
  const v = speechSynthesis.getVoices().filter(x => x.lang && x.lang.replace('_', '-').startsWith(n.lang));
  if (v.length) u.voice = v[0];
  u.lang = n.lang; u.rate = n.rate; u.pitch = n.pitch; u.onend = done; u.onerror = done;
  speechSynthesis.speak(u);
}
async function shareRecap(r) {
  const blob = await audioBlob(r), title = `${r.courseName} roast`, text = `${title} (${fmtDate(r.date)}), narrated by the ${narrName(r.recap.narrator).toLowerCase()}:\n\n${r.recap.text.replace(/\[[^\]]{1,30}\]\s*/g, '')}`;
  const file = blob ? new File([blob], `roast-${r.date}.mp3`, { type: 'audio/mpeg' }) : null;
  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) return await navigator.share({ files: [file], title, text });
    if (navigator.share) return await navigator.share({ title, text });
  } catch (e) { if (e.name === 'AbortError') return; }
  if (file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); toast('Roast saved to Downloads'); }
  else { try { await navigator.clipboard.writeText(text); toast('Roast copied'); } catch (e) { toast('Could not share the roast'); } }
}

/* ---------- 10-second hole roasts ---------- */
// S.settings.holeRoast: 'ai' (AI voice when the keys are saved), 'phone' (AI-written, phone's voice), 'off'
const holeMode = () => S.settings.holeRoast || 'ai';
const holeKey = (r, i) => r.id + '~h' + i;
function holeFacts(r, i) {
  const h = r.holes[i], SK = skinsOn(r) ? skinsCalc(r) : null, hs = SK && SK.hole[i];
  const f = { hole: h.n, par: h.par, handicap: h.hcp, holes_left: r.holes.length - i - 1,
    scores: r.players.map((p, pi) => {
      const v = r.s[pi][i], x = holeStats(r, pi, i), o = { name: p.name, score: v, result: v == null ? 'no score' : scoreName(v, h.par) };
      const rc = recv(r, pi)[i]; if (rc) o.strokes_received_here = rc;
      if (r.stats && x.putts != null) o.putts = x.putts;
      if (r.stats && x.fw != null) o.fairway = x.fw ? 'hit' : 'missed';
      return o;
    }),
    running_totals: r.players.map((p, pi) => { const t = totals(r, pi, 0, i + 1), o = { name: p.name, to_par: t.toPar, thru: t.thru }; if (SK) { o.skins = SK.total[pi]; if (SK.money) o.money = SK.money[pi]; } return o; }) };
  if (SK) {
    f.skin = hs.st === 'won' ? `${r.players[hs.p].name} won ${sk(hs.worth)}${hs.carried ? ` (${hs.carried} carried in)` : ''}` : hs.st === 'tie' ? (r.skins.carry ? `tied, ${sk(hs.worth)} now riding on the next hole` : 'tied, no skin') : 'not decided';
    const bonus = r.players.flatMap((p, pi) => SK.tags[pi].filter(x => x.n === h.n).map(x => `${p.name}: ${x.t}`));
    if (bonus.length) f.bonus_skins = bonus;
  }
  return f;
}
const HOLE_OPEN = {
  commentator: n => `And so, the ${nth(n)}.`, shockjock: n => `Hole ${n}, people!`, trailer: n => `Hole ${n}. No hope.`,
  sergeant: n => `Hole ${n}, maggots.`, preacher: n => `Hole ${n}, brothers.`,
};
function localHoleQuip(f, narr) {
  const sc = f.scores.filter(x => x.score != null).map(x => Object.assign({ d: x.score - f.par }, x)), lines = [];
  const worst = sc.slice().sort((a, b) => b.d - a.d)[0], best = sc.slice().sort((a, b) => a.d - b.d)[0];
  if (worst && worst.d >= 2) lines.push(`${worst.name} made a ${worst.score} on a par ${f.par}. ${pickOne(['Jesus wept.', 'Somebody take his fucking clubs away.', 'That is not a score, that is a cry for help.', 'Even his ball wanted to quit.'])}`);
  const tp = sc.find(x => x.putts >= 3);
  if (tp && lines.length < 2) lines.push(`${tp.name} three-putted. The hole was right fucking there.`);
  if (best && best.d <= -1 && lines.length < 2) lines.push(`${best.name} birdied it, and now we will never hear the end of it.`);
  if (f.skin && /won/.test(f.skin) && lines.length < 2) { const w = f.skin.split(' won ')[0]; lines.push(`${w} takes ${f.skin.split(' won ')[1].replace(/ \(.*/, '')}. Lucky bastard.`); }
  if (f.skin && /riding/.test(f.skin) && lines.length < 2) lines.push(`Nobody won shit. ${f.skin.split(', ')[1].replace(' now riding on the next hole', '')} ride to the next hole.`);
  if (!lines.length) lines.push(pickOne(['Pars and bogeys all round. Riveting stuff, truly.', 'Nothing happened. Like your love lives.']));
  return [(HOLE_OPEN[narr] || HOLE_OPEN.commentator)(f.hole), ...lines.slice(0, 2)].join(' ');
}
// Called when the scorer moves off a hole. Runs in the background; never holds up scoring.
function holeLeft(r, i) {
  if (!r || holeMode() === 'off' || i < 0 || i >= r.holes.length - 1 || !holeDone(r, i)) return;
  if ((r.hr && r.hr[i]) || RC.busy[holeKey(r, i)]) return;
  makeHoleRoast(r, i);
}
async function makeHoleRoast(r, i) {
  const key = holeKey(r, i), narr = r.hn || (r.hn = pickNarrator()), f = holeFacts(r, i);
  RC.busy[key] = narr; holeBarRefresh();
  let rec = null;
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', kind: 'hole', admin: S.sync.admin, id: key, narrator: narr, voice: holeMode() === 'ai', facts: f }, 90000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio };
      if (j.audio) await cacheAudio(key, j.audio);
    } catch (e) { /* no signal or no key: the joke book covers it, quietly */ }
  }
  if (!rec) rec = { text: localHoleQuip(f, narr), narrator: narr, ai: false, audio: false };
  delete RC.busy[key];
  const live = S.round && S.round.id === r.id ? S.round : S.rounds.find(x => x.id === r.id);
  if (!live) return;
  (live.hr = live.hr || {})[i] = rec;
  save(live === S.round ? 'round' : 'rounds'); holeBarRefresh();
}
// The small button on the hole screen for the hole just played.
function holeBar(r) {
  const j = r.cur - 1; if (j < 0 || (j === 0 && !(r.hr && r.hr[0]) && !RC.busy[holeKey(r, 0)])) return preBar(r);
  if (holeMode() === 'off') return '';
  const key = holeKey(r, j), n = r.holes[j].n, rec = r.hr && r.hr[j];
  if (RC.busy[key]) return `<div class="hrbar wait"><span class="spin"></span>Hole ${n} roast coming…</div>`;
  if (!rec) return '';
  const lab = RC.loading === key ? 'Loading…' : RC.playing === key ? '■ Stop' : `▶ Play hole ${n} roast`;
  return `<button class="hrbar" data-a="hplay" data-i="${j}" aria-pressed="${RC.playing === key}">${lab}<span class="xtag">Explicit</span></button>`;
}
function holeBarRefresh() { const el = document.getElementById('hrbar'); if (el && S.round && location.hash === '#hole') el.innerHTML = holeBar(S.round); }

/* ---------- on the scorecard ---------- */
function recapPanel(r) {
  const busy = RC.busy[r.id], rec = r.recap;
  let h = '<section class="panel recap" id="recap"><div class="rh"><h2>Round roast</h2><span class="xtag" title="Explicit language">Explicit</span></div>';
  if (busy) h += `<p><span class="spin"></span>The ${esc(narrName(busy).toLowerCase())} is writing your roast… (about 30 seconds)</p>`;
  else if (rec) {
    const playing = RC.playing === r.id, loading = RC.loading === r.id;
    h += `<p class="mute small">Narrated by the ${esc(narrName(rec.narrator).toLowerCase())}${rec.ai ? '' : ' · built-in joke book'}${rec.audio ? '' : ' · read by your phone\'s voice'}</p>
<div class="row"><button class="btn pri big" data-a="rplay" data-id="${esc(r.id)}" aria-pressed="${playing}">${loading ? '<span class="spin"></span>Loading…' : playing ? '■ Stop' : '▶ Listen'}</button></div>
<div class="row"><button class="btn" data-a="rshare" data-id="${esc(r.id)}">${rec.audio ? 'Send audio' : 'Share roast'}</button>${canEdit() ? `<button class="btn ghost" data-a="ragain" data-id="${esc(r.id)}">Another take</button>` : ''}</div>
<details><summary>Read it</summary><p class="rtext">${esc(rec.text.replace(/\[[^\]]{1,30}\]\s*/g, ''))}</p></details>`;
  } else if (canEdit()) h += `<p class="mute">A filthy 30-second recap of the round, read by a random narrator.</p><button class="btn pri big" data-a="ragain" data-id="${esc(r.id)}">Make the roast</button>`;
  else h += '<p class="mute">No roast for this round yet. Only the admin can make one.</p>';
  return h + '</section>';
}
function recapRefresh(id) {
  if (location.hash !== '#card-' + encodeURIComponent(id) && location.hash !== '#card-' + id) return;
  const el = document.getElementById('recap'), r = S.rounds.find(x => x.id === id);
  if (el && r) el.outerHTML = recapPanel(r);
}
/* ---------- pre-round roast: the group's history together ---------- */
const preKey = r => r.id + '~pre';
// Everything these players have done together before, for the writer. Null if they've never played together.
function preFacts(r) {
  const keys = r.players.map(p => pkey(p.name));
  const past = S.rounds.filter(x => x.id !== r.id && x.players.filter(p => keys.includes(pkey(p.name))).length >= Math.min(2, keys.length))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!past.length) return null;
  const lowWins = {};
  past.forEach(x => {
    const g = x.players.map((p, pi) => ({ k: pkey(p.name), t: totals(x, pi) })).filter(o => keys.includes(o.k) && o.t.thru === x.holes.length);
    if (g.length < 2) return; const lo = Math.min(...g.map(o => o.t.g)), w = g.filter(o => o.t.g === lo);
    if (w.length === 1) lowWins[w[0].k] = (lowWins[w[0].k] || 0) + 1;
  });
  const players = r.players.map((p, j) => {
    const k = keys[j], recs = past.map(x => ({ x, pi: x.players.findIndex(q => pkey(q.name) === k) })).filter(o => o.pi >= 0);
    const o = { name: p.name, rounds_with_this_group: recs.length };
    if (hasStrokes(p) && parseFloat(p.strokes)) o.strokes_today = parseFloat(p.strokes);
    const ix = indexFor(k); if (ix) o.handicap_index = Math.round(ix.v * 10) / 10;
    if (!recs.length) return Object.assign(o, { note: 'new to this group' });
    const full = recs.filter(q => q.x.holes.length === 18 && totals(q.x, q.pi).thru === 18).map(q => ({ g: totals(q.x, q.pi).g, d: q.x.date }));
    if (full.length) { const gs = full.map(q => q.g); Object.assign(o, { average_18: Math.round(avg(gs) * 10) / 10, best_18: Math.min(...gs), worst_18: Math.max(...gs) }); }
    if (full.length >= 4) { const recent = avg(full.slice(0, 2).map(q => q.g)), before = avg(full.slice(2).map(q => q.g)); o.trend = recent > before + 1.5 ? `getting worse: last two average ${Math.round(recent)}, before that ${Math.round(before)}` : recent < before - 1.5 ? `getting better: last two average ${Math.round(recent)}, before that ${Math.round(before)}` : 'no change'; }
    o.lowest_score_in_group = lowWins[k] || 0;
    let skins = 0, money = 0, bucks = false, blow = null; const here = {};
    recs.forEach(({ x, pi }) => {
      if (skinsOn(x)) { const SK = skinsCalc(x); skins += SK.total[pi]; if (SK.money) { money += SK.money[pi]; bucks = true; } }
      x.holes.forEach((h, i) => {
        const v = x.s[pi][i]; if (v == null) return;
        if (!blow || v - h.par > blow.over) blow = { over: v - h.par, score: v, par: h.par, hole: h.n, course: x.courseName, date: x.date };
        if (x.courseId === r.courseId) (here[h.n] = here[h.n] || []).push(v - h.par);
      });
    });
    if (skins) o.skins_won_all_time = skins;
    if (bucks) o.money_all_time = Math.round(money * 100) / 100;
    if (blow && blow.over >= 3) { const { over, ...b } = blow; o.worst_hole_ever = b; }
    const nem = Object.entries(here).filter(([, v]) => v.length >= 2).map(([n, v]) => ({ hole: +n, avg_over_par: Math.round(avg(v) * 10) / 10, times: v.length })).sort((a, b) => b.avg_over_par - a.avg_over_par)[0];
    if (nem && nem.avg_over_par >= 1) o.nemesis_hole_today = nem;
    return o;
  });
  const last = past[0], lk = last.players.map(p => pkey(p.name)), SK = skinsOn(last) ? skinsCalc(last) : null;
  const lastRound = { date: last.date, course: last.courseName, results: last.players.map((p, pi) => { const t = totals(last, pi), x = { name: p.name, gross: t.thru ? t.g : null }; if (SK) { x.skins = SK.total[pi]; if (SK.money) x.money = SK.money[pi]; } return x; }).filter((_, pi) => keys.includes(lk[pi])) };
  return { course_today: r.courseName, holes_today: r.holes.length, rounds_together: past.length, first_round_together: past[past.length - 1].date, at_this_course_before: past.filter(x => x.courseId === r.courseId).length,
    skins_today: skinsOn(r) ? (parseFloat(String(r.skins.value).replace(/[^0-9.]/g, '')) > 0 ? `$${r.skins.value} a skin` : 'skins, no money') : 'no skins', players, last_round: lastRound };
}
const PRE_OPEN = {
  commentator: n => `Good morning, and welcome to round ${n} of this long-running tragedy.`,
  shockjock: n => `It's tee time, people, and these four idiots are back for round ${n}!`,
  trailer: n => `In a world where nobody learns anything... round ${n}.`,
  sergeant: n => `Fall in, maggots. Round ${n}. God help us all.`,
  preacher: n => `Brothers, we gather for round ${n}. Let us pray, because Lord knows your swings won't save you.`,
};
function localPre(f, narr) {
  const ps = f.players, lines = [], used = new Set(), say = (who, t) => { if (!used.has(who) && lines.length < 4) { used.add(who); lines.push(t); } };
  const payer = ps.filter(p => p.money_all_time < 0).sort((a, b) => a.money_all_time - b.money_all_time)[0];
  if (payer) say(payer.name, `${payer.name} is down ${Math.round(-payer.money_all_time)} bucks all time. Thanks for the donations, ${payer.name}.`);
  const champ = ps.filter(p => p.lowest_score_in_group).sort((a, b) => b.lowest_score_in_group - a.lowest_score_in_group)[0];
  if (champ) say(champ.name, `${champ.name} has had the low round ${champ.lowest_score_in_group} time${champ.lowest_score_in_group > 1 ? 's' : ''} and has mentioned it every single day since.`);
  ps.filter(p => p.nemesis_hole_today).forEach(p => say(p.name, `${p.name}, hole ${p.nemesis_hole_today.hole} is waiting for you. It owns your ass.`));
  ps.filter(p => /worse/.test(p.trend || '')).forEach(p => say(p.name, `${p.name}'s game is getting worse every round. Somebody stage an intervention.`));
  ps.filter(p => p.worst_hole_ever).forEach(p => say(p.name, `Remember ${p.name}'s ${p.worst_hole_ever.score} on a par ${p.worst_hole_ever.par}? We do. We always will.`));
  ps.filter(p => p.average_18).forEach(p => say(p.name, `${p.name} averages ${Math.round(p.average_18)}. Today, sadly, will be no different.`));
  ps.forEach(p => say(p.name, p.note ? `And ${p.name} is new. Welcome, sucker.` : `${p.name}, you're here too. Try not to embarrass yourself. Again.`));
  return [(PRE_OPEN[narr] || PRE_OPEN.commentator)(f.rounds_together + 1), ...lines].join(' ');
}
// Called when a round starts. Only if these players have history together; runs in the background.
function preLeft(r) {
  if (!r || !roastOn() || !canEdit() || r.pre || RC.busy[preKey(r)] || r.players.length < 2) return;
  const f = preFacts(r); if (f) makePreRoast(r, f);
}
async function makePreRoast(r, f) {
  const key = preKey(r), narr = r.hn || (r.hn = pickNarrator());
  RC.busy[key] = narr; holeBarRefresh();
  let rec = null;
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', kind: 'pre', admin: S.sync.admin, id: key, narrator: narr, voice: holeMode() !== 'phone', facts: f }, 90000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio };
      if (j.audio) await cacheAudio(key, j.audio);
    } catch (e) { /* the joke book covers it */ }
  }
  if (!rec) rec = { text: localPre(f, narr), narrator: narr, ai: false, audio: false };
  delete RC.busy[key];
  const live = S.round && S.round.id === r.id ? S.round : null; if (!live) return;
  live.pre = rec; save('round'); holeBarRefresh();
}
function preBar(r) {
  const key = preKey(r);
  if (RC.busy[key]) return `<div class="hrbar wait"><span class="spin"></span>Pre-round roast coming…</div>`;
  if (!r.pre) return '';
  const lab = RC.loading === key ? 'Loading…' : RC.playing === key ? '■ Stop' : '▶ Play pre-round roast';
  return `<button class="hrbar" data-a="pplay" aria-pressed="${RC.playing === key}">${lab}<span class="xtag">Explicit</span></button>`;
}

const recapActs = {
  pplay: () => { const r = S.round; if (r && r.pre) playClip(preKey(r), r.pre, () => cachedBlob(preKey(r))); },
  hplay: b => { const r = S.round, i = +b.dataset.i, rec = r && r.hr && r.hr[i]; if (rec) playClip(holeKey(r, i), rec, () => cachedBlob(holeKey(r, i))); },
  rplay: b => { const r = S.rounds.find(x => x.id === b.dataset.id); if (r && r.recap) playRecap(r); },
  rshare: b => { const r = S.rounds.find(x => x.id === b.dataset.id); if (r && r.recap) shareRecap(r); },
  async ragain(b) {
    const r = S.rounds.find(x => x.id === b.dataset.id); if (!r) return;
    if (!canEdit()) return toast(VIEW_ONLY);
    if (r.recap && !await ask('Replace this roast with a new one from a different narrator?', 'New roast')) return;
    stopRecap(); makeRecap(r);
  },
};

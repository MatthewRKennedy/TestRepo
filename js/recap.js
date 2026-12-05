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
  if (S.sync.url && S.sync.admin && navigator.onLine !== false) {
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recap', admin: S.sync.admin, id, narrator: narr, facts: roundFacts(r) }, 150000);
      rec = { text: j.text, narrator: j.narrator, ai: true, audio: !!j.audio, at: Date.now() };
      if (j.audio) await cacheAudio(id, j.audio);
      if (j.voiceError) note = 'No AI voice this time (' + j.voiceError + '), so your phone reads it.';
    } catch (e) {
      note = e.code === 'nokey' ? 'Add an Anthropic API key under Shared history → Admin for AI-written roasts. This one is from the built-in joke book.'
        : 'The AI roast didn\'t work (' + e.message + '), so here\'s one from the built-in joke book.';
    }
  } else note = S.sync.url ? '' : 'AI-written roasts need Shared history set up with an Anthropic key. This one is from the built-in joke book.';
  if (!rec) rec = { text: localRoast(roundFacts(r), narr), narrator: narr, ai: false, audio: false, at: Date.now() };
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
async function audioBlob(r) {
  if (RC.mem && RC.mem[r.id]) return RC.mem[r.id];
  try { const c = await caches.open(RC.cacheName), hit = await c.match(audioKey(r.id)); if (hit) return await hit.blob(); } catch (e) { }
  if (!r.recap || !r.recap.audio || !S.sync.url) return null;
  try { const j = await sheetApi(S.sync.url, S.sync.key, { action: 'recapaudio', admin: S.sync.admin || undefined, id: r.id }, 60000); return j.audio ? await cacheAudio(r.id, j.audio) : null; }
  catch (e) { return null; }
}
function stopRecap() {
  if (RC.audio) { RC.audio.pause(); RC.audio = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  const was = RC.playing; RC.playing = null; if (was) recapRefresh(was);
}
async function playRecap(r) {
  if (RC.playing === r.id) return stopRecap();
  stopRecap(); RC.playing = r.id; RC.loading = r.id; recapRefresh(r.id);
  const blob = await audioBlob(r); RC.loading = null;
  if (RC.playing !== r.id) return;
  const done = () => { if (RC.playing === r.id) { RC.playing = null; RC.audio = null; recapRefresh(r.id); } };
  if (blob) {
    const a = RC.audio = new Audio(URL.createObjectURL(blob));
    a.onended = done;
    a.onerror = () => { if (RC.audio === a) { RC.audio = null; speakRecap(r, done); } }; // unplayable file: the phone reads it instead
    try { await a.play(); } catch (e) { if (e.name === 'NotAllowedError') { done(); toast('Tap Listen again to play'); } }
  } else speakRecap(r, done);
  recapRefresh(r.id);
}
function speakRecap(r, done) {
  if (!window.speechSynthesis) { done(); return toast('This phone can\'t read text aloud'); }
  const n = NARRATORS[r.recap.narrator] || NARRATORS.commentator, u = new SpeechSynthesisUtterance(r.recap.text.replace(/\[[^\]]{1,30}\]\s*/g, ''));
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
const recapActs = {
  rplay: b => { const r = S.rounds.find(x => x.id === b.dataset.id); if (r && r.recap) playRecap(r); },
  rshare: b => { const r = S.rounds.find(x => x.id === b.dataset.id); if (r && r.recap) shareRecap(r); },
  async ragain(b) {
    const r = S.rounds.find(x => x.id === b.dataset.id); if (!r) return;
    if (!canEdit()) return toast(VIEW_ONLY);
    if (r.recap && !await ask('Replace this roast with a new one from a different narrator?', 'New roast')) return;
    stopRecap(); makeRecap(r);
  },
};

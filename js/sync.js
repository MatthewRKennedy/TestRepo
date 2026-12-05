'use strict';
/* Shared history through a Google Sheet (Apps Script web app, see google-sheet/Code.gs).
   One phone keeps score; finished rounds upload, and every phone pulls the whole group's history. */

const ago = t => { if (!t) return 'never'; const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
async function sheetApi(url, key, body) {
  if (navigator.onLine === false) throw new Error('offline');
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 45000);
  try {
    // text/plain keeps this a "simple" request, which Apps Script accepts from any site
    const r = await fetch(url, { method: 'POST', body: JSON.stringify(Object.assign({ key }, body)), signal: ac.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('the sheet answered ' + r.status);
    let j; try { j = await r.json(); } catch (e) { throw new Error('that address is not the scorecard script'); }
    if (!j.ok) throw new Error(j.error || 'sheet error');
    return j;
  } catch (e) { throw new Error(e.name === 'AbortError' ? 'the sheet took too long' : e.message === 'Failed to fetch' ? 'could not reach the sheet' : e.message); }
  finally { clearTimeout(t); }
}
const stripCourse = c => Object.assign({}, c, { nogeo: undefined, holes: c.holes.map(h => { const o = Object.assign({}, h); delete o.geom; delete o.green; return o; }) });
// Human-readable rows for the "Scores" tab: one row per player per round.
function sheetRows(r) {
  const SK = skinsOn(r) ? skinsCalc(r) : null;
  return r.players.map((p, pi) => {
    const t = totals(r, pi), st = statTotals(r, pi), d = differential(r, pi), hs = [];
    for (let k = 0; k < 18; k++) hs.push(r.s[pi][k] ?? '');
    return [r.date, r.courseName, teeName(r.tee), r.holes.length, p.name, t.thru ? t.g : '', t.thru ? t.toPar : '', hasHcp(p) ? parseFloat(p.hcp) : '',
      hasStrokes(p) ? parseFloat(p.strokes) : '', hasNet(p) && t.thru ? t.net : '', d ?? '', SK ? SK.total[pi] : '', SK && SK.money ? SK.money[pi] : '',
      r.stats && st.pHoles ? st.putts : '', r.stats && st.firN ? `${st.fir} of ${st.firN}` : '', r.stats && st.girN ? `${st.gir} of ${st.girN}` : '', ...hs, r.id];
  });
}
let syncing = null;
function syncNow(force) {
  if (!S.sync.url || !S.sync.key) return Promise.resolve();
  if (syncing) return syncing;
  if (!force && Date.now() - S.sync.last < 120000 && !S.outbox.length && !S.delbox.length) return Promise.resolve();
  syncing = (async () => {
    const sentR = S.outbox.slice(), sentD = S.delbox.slice();
    const rounds = sentR.map(id => S.rounds.find(r => r.id === id)).filter(Boolean)
      .map(r => ({ id: r.id, updated: r.updated || 0, json: JSON.stringify(Object.assign({}, r, { synced: undefined })), rows: sheetRows(r) }));
    const courses = Object.values(S.courses).filter(c => c.edited && (c.updated || 0) > (c.pushed || 0)).map(c => ({ id: c.id, updated: c.updated || 0, json: JSON.stringify(stripCourse(c)) }));
    const players = S.roster.filter(p => (p.updated || 0) > (p.pushed || 0)).map(p => ({ key: p.key, updated: p.updated, json: JSON.stringify(p) }));
    try {
      const j = await sheetApi(S.sync.url, S.sync.key, { action: 'sync', rounds, courses, players, deletes: sentD });
      S.outbox = S.outbox.filter(id => !sentR.includes(id)); S.delbox = S.delbox.filter(id => !sentD.includes(id));
      courses.forEach(x => { S.courses[x.id].pushed = x.updated; });
      players.forEach(x => { const p = S.roster.find(q => q.key === x.key); if (p) p.pushed = x.updated; });
      mergeRemote(j);
      Object.assign(S.sync, { last: Date.now(), err: '', sheet: j.sheet || S.sync.sheet });
    } catch (e) { S.sync.err = e.message || 'sync failed'; }
    save('sync', 'outbox', 'delbox', 'rounds', 'courses', 'roster');
    syncing = null;
    const v = (location.hash.slice(1) || 'home').split('-')[0];
    const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (!typing && ['home', 'history', 'players', 'player', 'courses', 'course', 'trends', 'sync'].includes(v)) route();
  })();
  return syncing;
}
function mergeRemote(j) {
  const remote = new Map((j.rounds || []).map(x => [String(x.id), x]));
  // a round this phone got from the sheet but the sheet no longer has was deleted on another phone
  S.rounds = S.rounds.filter(r => !r.synced || remote.has(String(r.id)) || S.outbox.includes(r.id));
  for (const [id, x] of remote) {
    let r; try { r = JSON.parse(x.json); } catch (e) { continue; }
    if (S.delbox.includes(id) || (S.round && String(S.round.id) === id)) continue;
    const i = S.rounds.findIndex(q => String(q.id) === id);
    if (i < 0) S.rounds.push(Object.assign(r, { synced: true }));
    else if ((r.updated || 0) >= (S.rounds[i].updated || 0)) S.rounds[i] = Object.assign(r, { synced: true });
    else S.rounds[i].synced = true;
  }
  for (const x of j.courses || []) {
    let rc; try { rc = JSON.parse(x.json); } catch (e) { continue; }
    const lc = S.courses[rc.id];
    if (!lc) { S.courses[rc.id] = Object.assign(rc, { nogeo: !rc.manual, pushed: rc.updated }); continue; }
    if ((rc.updated || 0) <= (lc.updated || 0)) continue;
    lc.name = rc.name; lc.rating = rc.rating; lc.edited = true; lc.updated = lc.pushed = rc.updated;
    rc.holes.forEach(h => { const o = lc.holes.find(q => q.n === h.n); if (o) Object.assign(o, { par: h.par, hcp: h.hcp, m: Object.assign({}, o.m, h.m) }); else lc.holes.push(h); });
    lc.tees = [...new Set([...(lc.tees || []), ...(rc.tees || [])])];
  }
  for (const x of j.players || []) {
    let rp; try { rp = JSON.parse(x.json); } catch (e) { continue; }
    const lp = S.roster.find(p => p.key === rp.key);
    if (!lp) S.roster.push({ key: rp.key, name: rp.name, official: rp.official || '', removed: !!rp.removed, updated: rp.updated, pushed: rp.updated });
    else if ((rp.updated || 0) > (lp.updated || 0)) Object.assign(lp, { name: rp.name, official: rp.official || '', removed: !!rp.removed, updated: rp.updated, pushed: rp.updated });
  }
  sortRounds(); rosterSync();
}
const b64e = s => btoa(unescape(encodeURIComponent(s))), b64d = s => decodeURIComponent(escape(atob(s)));
const inviteLink = () => location.origin + location.pathname + '#join-' + encodeURIComponent(b64e(JSON.stringify({ u: S.sync.url, k: S.sync.key })));

const SETUP_STEPS = `<ol class="steps">
<li>On a computer, create a new Google Sheet (go to <b>sheets.new</b>) and name it something like <i>Golf rounds</i>.</li>
<li>In the sheet choose <b>Extensions → Apps Script</b>. Delete the code that's there and paste in the scorecard script: <button class="btn" data-a="copyscript" type="button">Copy the script</button> <span class="mute small">(also in the app's files as <code>google-sheet/Code.gs</code>)</span></li>
<li>Near the top of the script, change <code>change-this-passphrase</code> to a passphrase for your group, then save.</li>
<li>Click <b>Deploy → New deployment</b>, choose type <b>Web app</b>, set <i>Execute as</i> <b>Me</b> and <i>Who has access</i> <b>Anyone</b>, then <b>Deploy</b>. Allow the permissions Google asks for.</li>
<li>Copy the <b>Web app URL</b> it shows and paste it below with your passphrase.</li></ol>`;
function syncView() {
  const on = S.sync.url && S.sync.key;
  app.innerHTML = `<div class="wrap"><h1>Shared history</h1>
<p>Finished rounds save to a Google Sheet your group can open, and every phone with the app shows everyone's history, handicaps and trends.</p>
${on ? `<section class="panel"><p><b>${S.sync.err ? 'Not synced' : 'Connected'}</b> · ${S.sync.err ? esc(S.sync.err) : 'last synced ' + esc(ago(S.sync.last))}${S.outbox.length ? ` · ${S.outbox.length} round${S.outbox.length > 1 ? 's' : ''} waiting to upload` : ''}</p>
<div class="row"><button class="btn dark" data-a="syncnow">Sync now</button>${S.sync.sheet ? `<a class="btn" href="${esc(S.sync.sheet)}" target="_blank" rel="noopener">Open the Google Sheet</a>` : ''}</div></section>
<section class="panel"><h3>Invite your group</h3><p class="mute">Send this link to your playing partners. Opening it on their phone connects their app to the same history. The link contains your group passphrase, so only send it to your group.</p>
<button class="btn pri" data-a="invite">Share invite link</button></section>
<details class="panel"><summary>Change or disconnect</summary>` : '<section class="panel"><h3>Set it up once (about 5 minutes)</h3>' + SETUP_STEPS}
<form id="syncf"><label class="f" for="su">Web app URL</label><input type="text" id="su" value="${esc(S.sync.url)}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" style="margin-bottom:10px">
<label class="f" for="sk">Group passphrase</label><input type="text" id="sk" value="${esc(S.sync.key)}" autocomplete="off" style="margin-bottom:12px">
<div class="row"><button class="btn pri">Connect</button>${on ? '<button class="btn danger" type="button" data-a="unsync">Disconnect this phone</button>' : ''}</div></form>
${on ? SETUP_STEPS + '</details>' : '</section>'}</div>`;
}
function joinView(arg) {
  let cfg = null; try { cfg = JSON.parse(b64d(arg)); } catch (e) { }
  if (!cfg || !cfg.u || !cfg.k) { toast('That invite link is incomplete'); return go('home'); }
  app.innerHTML = `<div class="wrap"><h1>Join your group's history</h1><p>This connects the app on this phone to your group's shared Google Sheet, so you'll see everyone's rounds, handicaps and trends.</p>
<button class="btn pri big" data-a="dojoin" data-u="${esc(cfg.u)}" data-k="${esc(cfg.k)}">Join</button><p><a href="#home">Not now</a></p></div>`;
}
async function connect(url, key) {
  url = url.trim(); key = key.trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return toast('Paste the Web app URL from Apps Script (starts with https://script.google.com/)');
  if (!key) return toast('Enter the group passphrase');
  toast('Connecting…');
  try { await sheetApi(url, key, { action: 'sync' }); }
  catch (e) { return toast('Could not connect: ' + e.message); }
  Object.assign(S.sync, { url, key, last: 0, err: '' });
  S.outbox = [...new Set([...S.outbox, ...S.rounds.filter(r => !r.synced).map(r => r.id)])];
  S.roster.forEach(p => { if (p.official) p.updated = p.updated || Date.now(); });
  save('sync', 'outbox', 'roster');
  await syncNow(true);
  toast(S.sync.err ? 'Connected, but sync failed: ' + S.sync.err : 'Connected. History is shared.');
  go('sync');
}
const syncViews = { sync: syncView, join: joinView };
const syncActs = {
  syncnow: () => { toast('Syncing…'); syncNow(true).then(() => toast(S.sync.err ? 'Sync failed: ' + S.sync.err : 'Up to date')); },
  async invite() {
    const url = inviteLink(), text = 'Join our golf scorecard history: ' + url;
    try { if (navigator.share) { await navigator.share({ title: 'Golf Scorecard', text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch (e) { toast('Could not copy the link'); }
  },
  async copyscript() {
    try { const t = await (await fetch('google-sheet/Code.gs')).text(); await navigator.clipboard.writeText(t); toast('Script copied'); }
    catch (e) { toast('Open google-sheet/Code.gs from the app files instead'); }
  },
  async unsync() {
    if (!await ask('Disconnect this phone from the shared history? Rounds already on this phone stay here.', 'Disconnect')) return;
    Object.assign(S.sync, { url: '', key: '', last: 0, err: '', sheet: '' }); S.rounds.forEach(r => { delete r.synced; }); save('sync', 'rounds'); go('sync');
  },
  dojoin: b => connect(b.dataset.u, b.dataset.k),
};
document.addEventListener('submit', e => { if (e.target.id === 'syncf') { e.preventDefault(); connect(document.getElementById('su').value, document.getElementById('sk').value); } });

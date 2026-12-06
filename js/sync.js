'use strict';
/* Shared history through a Google Sheet (Apps Script web app, see google-sheet/Code.gs).
   One phone keeps score; finished rounds upload, and every phone pulls the whole group's history. */

const ago = t => { if (!t) return 'never'; const s = (Date.now() - t) / 1000; return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
async function sheetApi(url, key, body, ms = 45000) {
  if (navigator.onLine === false) throw new Error('offline');
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    // text/plain keeps this a "simple" request, which Apps Script accepts from any site
    const r = await fetch(url, { method: 'POST', body: JSON.stringify(Object.assign({ key }, body)), signal: ac.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('the sheet answered ' + r.status);
    let j; try { j = await r.json(); } catch (e) { throw new Error('that address is not the scorecard script'); }
    if (!j.ok) { const er = new Error(j.error || 'sheet error'); er.code = j.code; throw er; }
    return j;
  } catch (e) { if (typeof e.code === 'string') throw e; throw new Error(e.name === 'AbortError' ? 'the sheet took too long' : e.message === 'Failed to fetch' ? 'could not reach the sheet' : e.message); }
  finally { clearTimeout(t); }
}
const stripCourse = c => Object.assign({}, c, { nogeo: undefined, holes: c.holes.map(h => { const o = Object.assign({}, h); delete o.geom; delete o.green; return o; }) });
// Human-readable rows for the "Scores" tab: one row per player per round.
function sheetRows(r) {
  const SK = skinsOn(r) ? skinsCalc(r) : null;
  return r.players.map((p, pi) => {
    const t = totals(r, pi), st = statTotals(r, pi), d = differential(r, pi), hs = [];
    for (let k = 0; k < 18; k++) hs.push('');
    // holes 1-18 land under their own number (a back nine under H10-H18); on a 27-hole course they go in the order played
    const nums = r.holes.map(h => h.n), own = nums.every(n => n >= 1 && n <= 18) && new Set(nums).size === nums.length;
    r.holes.forEach((h, i) => { const k = own ? h.n - 1 : i; if (k < 18 && r.s[pi][i] != null) hs[k] = r.s[pi][i]; });
    return [r.date, r.courseName, teeName(r.tee), r.holes.length, p.name, t.thru ? t.g : '', t.thru ? t.toPar : '', hasHcp(p) ? hval(p.hcp) : '',
      hasStrokes(p) ? hval(p.strokes) : '', hasNet(p) && t.thru ? hcpNet(r, pi, t) : '', d ?? '', SK ? SK.total[pi] : '', SK && SK.money ? cents(SK.money[pi]) : '',
      r.stats && st.pHoles ? st.putts : '', r.stats && st.firN ? `${st.fir} of ${st.firN}` : '', r.stats && st.girN ? `${st.gir} of ${st.girN}` : '', ...hs, r.id];
  });
}
let syncing = null;
const UP_CHUNK = 8; // rounds per request: a big backlog goes up in pieces, each well inside Apps Script's time limit
function syncNow(force) {
  if (!S.sync.url || !S.sync.key) return Promise.resolve();
  if (syncing) return syncing;
  const admin = S.sync.admin, url = S.sync.url;
  if (!force && Date.now() - S.sync.last < 120000 && !(admin && (S.outbox.length || S.delbox.length))) return Promise.resolve();
  syncing = (async () => {
    try {
      for (let pass = 0; pass < 60; pass++) if (!await syncPass(admin, url)) break;
    } catch (e) {
      // the admin password was changed on another phone: drop to view-only and keep any changes queued
      if (e.code === 'badadmin' && admin && S.sync.admin === admin) { S.sync.admin = ''; S.sync.role = 'viewer'; S.sync.err = ''; toast('The password this phone signed in with was changed. It\'s view-only until you sign in again.'); }
      else if (S.sync.url === url) S.sync.err = e.message || 'sync failed';
    } finally { syncing = null; }
    save('sync', 'outbox', 'delbox', 'rounds', 'courses', 'roster');
    const v = (location.hash.slice(1) || 'home').split('-')[0];
    const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (!typing && ['home', 'history', 'players', 'player', 'courses', 'course', 'trends', 'sync'].includes(v)) route();
  })();
  return syncing;
}
// One request: up to UP_CHUNK queued rounds plus any deletes, course and player changes. Returns true if more rounds are waiting.
async function syncPass(admin, url) {
  // view-only phones only read; anything waiting stays queued until this phone signs in as admin
  const sentD = admin ? S.delbox.slice() : [], sentR = [], rounds = [];
  let bad = 0;
  if (admin) for (const id of S.outbox) {
    if (rounds.length >= UP_CHUNK) break;
    sentR.push(id);
    const r = S.rounds.find(q => q.id === id); if (!r) continue;
    try { rounds.push({ id: r.id, updated: r.updated || 0, json: JSON.stringify(Object.assign({}, r, { synced: undefined })), rows: sheetRows(r) }); }
    catch (e) { bad++; } // a round that can't be written out stays on this phone rather than block every other one
  }
  const more = S.outbox.length > sentR.length;
  const courses = !admin ? [] : Object.values(S.courses).filter(c => c.edited && (c.updated || 0) > (c.pushed || 0)).map(c => ({ id: c.id, updated: c.updated || 0, json: JSON.stringify(stripCourse(c)) }));
  const players = !admin ? [] : S.roster.filter(p => (p.updated || 0) > (p.pushed || 0)).map(p => ({ key: p.key, updated: p.updated, json: JSON.stringify(p) }));
  // while more rounds are queued behind these, skip downloading the history: the last request fetches it once
  const j = await sheetApi(url, S.sync.key, { action: 'sync', admin: admin || undefined, rounds, courses, players, deletes: sentD, upOnly: more || undefined }, rounds.length > 2 ? 90000 : 45000);
  if (S.sync.url !== url) return false; // this phone was pointed at another sheet meanwhile
  if (admin && j.viewKey) S.sync.key = j.viewKey;
  if (j.recapKeys) S.sync.recapKeys = j.recapKeys;
  S.sync.role = j.role || (admin ? 'admin' : 'viewer'); if (j.scorerSet !== undefined) S.sync.scorerSet = j.scorerSet;
  // a round changed while this upload was on its way stays queued for the next one
  S.outbox = S.outbox.filter(id => { if (!sentR.includes(id)) return true; const x = rounds.find(q => q.id === id); if (!x) return false; const now = S.rounds.find(q => q.id === id); return !!now && (now.updated || 0) !== x.updated; });
  S.delbox = S.delbox.filter(id => !sentD.includes(id));
  courses.forEach(x => { if (S.courses[x.id]) S.courses[x.id].pushed = x.updated; });
  players.forEach(x => { const p = S.roster.find(q => q.key === x.key); if (p) p.pushed = x.updated; });
  // rounds the sheet refused: deleted on another phone, or not a valid round
  const rej = Array.isArray(j.rejected) ? j.rejected : [], gone = rej.filter(x => x && x.why === 'deleted').map(x => String(x.id));
  if (gone.length) { S.rounds = S.rounds.filter(r => !gone.includes(String(r.id))); toast(gone.length > 1 ? gone.length + ' rounds were deleted on another phone, so they were removed here too' : 'That round was deleted on another phone, so it was removed here too'); }
  if (rej.length > gone.length || bad) toast('A round couldn\'t be saved to the sheet. It\'s still on this phone.');
  if (Array.isArray(j.rounds)) mergeRemote(j); else save('rounds');
  Object.assign(S.sync, { last: Date.now(), err: '', sheet: /^https:\/\/docs\.google\.com\//.test(j.sheet || '') ? j.sheet : S.sync.sheet });
  save('sync', 'outbox', 'delbox', 'courses', 'roster');
  return more && sentR.length > 0;
}
function mergeRemote(j) {
  const remote = new Map((j.rounds || []).map(x => [String(x.id), x])), dead = new Set((Array.isArray(j.deleted) ? j.deleted : []).map(String));
  // a round this phone got from the sheet but the sheet no longer has was deleted on another phone;
  // a round the sheet lists as deleted goes even if this phone never synced it
  S.rounds = S.rounds.filter(r => !dead.has(String(r.id)) && (!r.synced || remote.has(String(r.id)) || S.outbox.includes(r.id)));
  S.outbox = S.outbox.filter(id => !dead.has(String(id)));
  for (const [id, x] of remote) {
    let r; try { r = normRound(JSON.parse(x.json)); } catch (e) { continue; }
    if (!r || r.id !== id) continue;
    if (S.delbox.includes(id) || (S.round && String(S.round.id) === id)) continue;
    const i = S.rounds.findIndex(q => String(q.id) === id);
    if (i < 0) S.rounds.push(Object.assign(r, { synced: true }));
    else if ((r.updated || 0) >= (S.rounds[i].updated || 0)) S.rounds[i] = Object.assign(r, { synced: true });
    else { S.rounds[i].synced = true; if (S.sync.admin && !S.outbox.includes(S.rounds[i].id)) S.outbox.push(S.rounds[i].id); } // ours is newer: send it back up
  }
  for (const x of j.courses || []) {
    let rc; try { rc = normCourse(JSON.parse(x.json)); } catch (e) { continue; }
    if (!rc) continue;
    const lc = S.courses[rc.id];
    if (!lc) { S.courses[rc.id] = Object.assign(rc, { nogeo: !rc.manual, pushed: rc.updated }); continue; }
    if ((rc.updated || 0) <= (lc.updated || 0)) continue;
    // the group's scorecard wins (holes and tees removed there go here too); this phone keeps its own map of each hole
    lc.name = rc.name; lc.rating = rc.rating; lc.edited = true; lc.updated = lc.pushed = rc.updated;
    lc.holes = rc.holes.map(h => { const o = lc.holes.find(q => q.n === h.n); return o ? Object.assign({}, h, { geom: o.geom, green: o.green, lenM: o.lenM || h.lenM }) : h; });
    if (rc.tees.length || !lc.tees) lc.tees = rc.tees;
  }
  for (const x of j.players || []) {
    let rp; try { rp = JSON.parse(x.json); } catch (e) { continue; }
    if (!rp || typeof rp.key !== 'string') continue;
    rp = { key: rp.key.slice(0, 40), name: strOf(rp.name).slice(0, 40), official: numOr(rp.official) == null ? '' : String(numOr(rp.official)), removed: !!rp.removed, into: strOf(rp.into).slice(0, 40), updated: numOr(rp.updated, 0) };
    if (!rp.key || badId(rp.key)) continue;
    const lp = S.roster.find(p => p.key === rp.key);
    if (!lp) S.roster.push({ key: rp.key, name: rp.name, official: rp.official || '', removed: !!rp.removed, into: rp.into || undefined, updated: rp.updated, pushed: rp.updated });
    else if ((rp.updated || 0) > (lp.updated || 0)) Object.assign(lp, { name: rp.name, official: rp.official || '', removed: !!rp.removed, into: rp.into || undefined, updated: rp.updated, pushed: rp.updated });
  }
  sortRounds(); rosterSync();
}
const waiting = () => S.outbox.length ? (S.sync.url && !S.sync.admin ? ` · ${S.outbox.length} round${S.outbox.length > 1 ? 's' : ''} on this phone only` : ` · ${S.outbox.length} round${S.outbox.length > 1 ? 's' : ''} waiting to upload`) : '';
const b64e = s => btoa(unescape(encodeURIComponent(s))), b64d = s => decodeURIComponent(escape(atob(s)));
const inviteLink = () => location.origin + location.pathname + '#join-' + encodeURIComponent(b64e(JSON.stringify({ u: S.sync.url, k: S.sync.key })));

const SETUP_STEPS = `<p class="mute small">Every screen explained, with what to do if something goes wrong: <a href="https://github.com/MatthewRKennedy/golf-scorecard/blob/claude/golf-scoring-app-klss73/SETUP.md" target="_blank" rel="noopener">the step-by-step setup guide</a>.</p>
<ol class="steps">
<li>On a computer, create a new Google Sheet (go to <b>sheets.new</b>) and name it something like <i>Golf rounds</i>.</li>
<li>In the sheet choose <b>Extensions → Apps Script</b>. Delete the code that's there and paste in the scorecard script: <button class="btn" data-a="copyscript" type="button">Copy the script</button> <span class="mute small">(also in the app's files as <code>google-sheet/Code.gs</code>)</span></li>
<li>Near the top of the script, change <code>change-this-passphrase</code> to a passphrase for your group (everyone uses it to view), and <code>change-this-admin-password</code> to your own admin password (for keeping score and making changes). At least 6 characters each; change only the text between the quote marks, and don't use an apostrophe. Then save.</li>
<li>Click <b>Deploy → New deployment</b>, choose type <b>Web app</b>, set <i>Execute as</i> <b>Me</b> and <i>Who has access</i> <b>Anyone</b> (not <i>Anyone with Google account</i>), then <b>Deploy</b>. Allow the permissions Google asks for; if it says the app isn't verified, click <b>Advanced → Go to … (unsafe)</b>.</li>
<li>Copy the <b>Web app URL</b> it shows (it ends in <code>/exec</code>; not the Deployment ID) and paste it below with the passphrase and your admin password.</li></ol>
<p class="mute small">Updating the script later? Paste the new version, then <b>Deploy → Manage deployments → Edit → Version: New version → Deploy</b> so the address stays the same.</p>`;
function roastKeysForm() {
  const k = S.sync.recapKeys || {}, st = on => on ? '<b>saved</b>' : 'not set';
  return `<p class="mute small">The roast after each round is written by Claude and read aloud by an ElevenLabs voice. Each key is saved in your Google Sheet's script, never on the phones. Without them you get the built-in joke book and the phone's own voice.</p>
<form id="keysf"><label class="f" for="ak">Anthropic API key (${st(k.claude)}): from <b>console.anthropic.com</b> → API keys. About 3¢ a roast.</label><input type="password" id="ak" autocomplete="off" placeholder="${k.claude ? 'Leave blank to keep the saved key' : 'sk-ant-…'}" style="margin-bottom:10px">
<label class="f" for="ek">ElevenLabs API key (${st(k.voice)}): from <b>elevenlabs.io</b> → Developers → API keys. The free plan covers a few roasts a month.</label><input type="password" id="ek" autocomplete="off" placeholder="${k.voice ? 'Leave blank to keep the saved key' : 'Paste the key'}" style="margin-bottom:10px">
<div class="row"><button class="btn pri">Save keys</button>${k.claude || k.voice ? '<button class="btn danger" type="button" data-a="clearkeys">Remove both</button>' : ''}</div></form>`;
}
async function saveKeys(body, done) {
  toast('Saving…');
  try { const j = await sheetApi(S.sync.url, S.sync.key, Object.assign({ action: 'setkeys', admin: S.sync.admin }, body)); S.sync.recapKeys = j.recapKeys; save('sync'); toast(done); go('sync'); }
  catch (e) { toast(e.message === 'bad request' || /not the scorecard script/.test(e.message) ? 'Update the Google Sheet script to the latest version first (see the steps below)' : 'Not saved: ' + e.message); }
}
const isScorer = () => !!S.sync.admin && S.sync.role === 'scorer';
function adminPanel() {
  if (!S.sync.admin) return `<section class="panel"><h3>Admin sign-in</h3><p class="mute">This phone is <b>view-only</b>: it shows all the group's rounds, handicaps and trends. To keep score or change anything, sign in with the admin password (or the scorer password, if the admin gave you one).</p>
<form id="admf" class="search" style="margin:0"><input type="password" id="adp" placeholder="Admin or scorer password" aria-label="Admin or scorer password" autocomplete="current-password"><button class="btn dark">Sign in</button></form></section>`;
  if (isScorer()) return `<section class="panel"><h3>Scorer</h3><p class="mute">This phone is signed in with the <b>scorer password</b>: it can keep score, edit and delete rounds, and make roasts. Passwords, the passphrase and the roast keys can only be changed on the admin's phone.</p>
<button class="btn" data-a="adminout">Sign out on this phone</button></section>`;
  return `<section class="panel"><h3>Admin</h3><p class="mute">This phone is signed in as admin: it can keep score, edit and delete rounds, and change players, handicaps and courses. Everyone who joins with the invite link can only view.</p>
<button class="btn" data-a="adminout">Sign out of admin on this phone</button>
<details ${S.sync.recapKeys && !S.sync.recapKeys.claude ? 'open' : ''}><summary>Round roast keys</summary>${roastKeysForm()}</details>
<details><summary>Scorer password (for a second phone)</summary><form id="admsc"><p class="mute small">Give this to whoever keeps score on another phone. It can keep score and edit rounds, but can't change passwords or keys, and you can take it away any time. Status: <b>${S.sync.scorerSet ? 'set' : 'not set'}</b>.</p>
<label class="f" for="nsc">New scorer password</label><input type="password" id="nsc" autocomplete="new-password" style="margin-bottom:10px">
<div class="row"><button class="btn pri">Save scorer password</button>${S.sync.scorerSet ? '<button class="btn danger" type="button" data-a="clearscorer">Remove it</button>' : ''}</div></form></details>
<details><summary>Change admin password</summary><form id="admpw"><label class="f" for="np1">New admin password</label><input type="password" id="np1" autocomplete="new-password" style="margin-bottom:10px">
<label class="f" for="np2">Type it again</label><input type="password" id="np2" autocomplete="new-password" style="margin-bottom:10px">
<p class="mute small" style="margin:0 0 10px">Any other phone signed in as admin is signed out and needs the new password.</p><button class="btn pri">Change password</button></form></details>
<details><summary>Change group passphrase</summary><form id="admkey"><label class="f" for="nk">New group passphrase</label><input type="text" id="nk" autocomplete="off" style="margin-bottom:10px">
<p class="mute small" style="margin:0 0 10px">Use this if the invite link went to someone it shouldn't have. Every view-only phone is disconnected until you send the new invite link.</p><button class="btn pri">Change passphrase</button></form></details></section>`;
}
function syncView() {
  const on = S.sync.url && S.sync.key;
  app.innerHTML = `<div class="wrap"><h1>Shared history</h1>
<p>Finished rounds save to a Google Sheet your group can open, and every phone with the app shows everyone's history, handicaps and trends.</p>
${on ? `<section class="panel"><p><b>${S.sync.err ? 'Not synced' : 'Connected'}</b> · ${isScorer() ? 'scorer' : S.sync.admin ? 'admin' : 'view-only'} · ${S.sync.err ? esc(S.sync.err) : 'last synced ' + esc(ago(S.sync.last))}${waiting()}</p>
<div class="row"><button class="btn dark" data-a="syncnow">Sync now</button>${/^https:\/\/docs\.google\.com\//.test(S.sync.sheet) ? `<a class="btn" href="${esc(S.sync.sheet)}" target="_blank" rel="noopener">Open the Google Sheet</a>` : ''}</div></section>
${adminPanel()}
<section class="panel"><h3>Invite your group</h3><p class="mute">Send this link to your playing partners. Opening it on their phone connects their app to the same history, <b>view-only</b>: they can see everything but can't change anything. The link doesn't include the admin password.</p>
<button class="btn pri" data-a="invite">Share invite link</button></section>
<details class="panel"><summary>Change or disconnect</summary>` : `<section class="panel"><h3>Got an invite link?</h3><p class="mute">If someone in your group sent you one, paste the whole link (or their whole message) here.</p>
<form id="joinf" class="search" style="margin:0"><input type="text" id="jl" placeholder="Paste the invite link" aria-label="Invite link" autocomplete="off" inputmode="url"><button class="btn pri">Join</button></form></section>
<section class="panel"><h3>Or set up your group's history</h3><p class="mute">Once, about 15 minutes, best on a computer.</p>` + SETUP_STEPS}
<form id="syncf"><label class="f" for="su">Web app URL</label><input type="text" id="su" value="${esc(S.sync.url)}" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off" style="margin-bottom:10px">
<label class="f" for="sk">Group passphrase</label><input type="text" id="sk" value="${esc(S.sync.key)}" autocomplete="off" style="margin-bottom:10px">
<label class="f" for="sa">Admin password <span class="mute">(only if this phone keeps score)</span></label><input type="password" id="sa" autocomplete="current-password" style="margin-bottom:12px">
<div class="row"><button class="btn pri">Connect</button>${on ? '<button class="btn danger" type="button" data-a="unsync">Disconnect this phone</button>' : ''}</div></form>
${on ? SETUP_STEPS + '</details>' : '</section>'}</div>`;
}
function joinView(arg) {
  let cfg = null; try { cfg = JSON.parse(b64d(arg)); } catch (e) { }
  if (!cfg || typeof cfg.u !== 'string' || typeof cfg.k !== 'string' || !cfg.u || !cfg.k) { toast('That invite link is incomplete'); return location.replace('#home'); }
  // already connected somewhere else: say so plainly, because a link can point this phone at anyone's script
  const other = S.sync.url && S.sync.url !== cfg.u.trim();
  if (!other && S.sync.url && cfg.k === S.sync.key) { toast('This phone is already connected to that group'); return location.replace('#sync'); }
  app.innerHTML = `<div class="wrap"><h1>Join ${other ? 'a different' : 'your group\'s'} history</h1>
${other ? `<section class="panel warn"><p><b>This phone is already connected to a group${S.sync.admin ? ', signed in as ' + (isScorer() ? 'scorer' : 'admin') : ''}.</b> This link points to a different script (${esc(scriptTag(cfg.u))}; yours is ${esc(scriptTag(S.sync.url))}). Only switch if you trust whoever sent it.${S.sync.admin ? ' This phone will be signed out, and <b>don\'t type your admin password</b> into the new one unless it\'s yours.' : ''}</p></section>` : ''}
<p>This connects the app on this phone to ${other ? 'another' : 'your group\'s'} shared Google Sheet, so you'll see everyone's rounds, handicaps and trends.</p>
<p class="mute">You'll be able to see everything, view-only. Only your group's admin keeps score and makes changes.</p>
<button class="btn ${other ? 'danger' : 'pri'} big" data-a="dojoin" data-u="${esc(cfg.u)}" data-k="${esc(cfg.k)}">${other ? 'Switch to this group' : 'Join'}</button><p><a href="#home">Not now</a></p></div>`;
}
// A short, readable tag for a script address, so two can be told apart.
function scriptTag(u) { const m = String(u).match(/\/s\/([\w-]+)/); return m ? 'script …' + m[1].slice(-8) : 'unknown script';
}
async function connect(url, key, admin) {
  url = url.trim(); key = key.trim(); admin = (admin || '').trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return toast('Paste the Web app URL from Apps Script (starts with https://script.google.com/)');
  if (!key) return toast('Enter the group passphrase');
  toast('Connecting…');
  try { await sheetApi(url, key, { action: 'sync', admin: admin || undefined }); }
  catch (e) { return toast('Could not connect: ' + e.message); }
  // a different sheet: nothing here has been synced to it yet, so nothing is dropped as "deleted there", and admin uploads it all
  if (url !== (S.sync.url || S.sync.home)) { S.rounds.forEach(r => { delete r.synced; }); S.delbox = []; save('rounds', 'delbox'); }
  Object.assign(S.sync, { url, key, admin, last: 0, err: '', home: url });
  if (admin) queueLocal();
  save('sync', 'outbox', 'roster');
  await syncNow(true);
  toast(S.sync.err ? 'Connected, but sync failed: ' + S.sync.err : admin ? `Connected as ${isScorer() ? 'scorer' : 'admin'}. History is shared.` : 'Connected, view-only. History is shared.');
  go('sync');
}
// rounds and player settings made on this phone before it was admin go up once it is
function queueLocal() {
  S.outbox = [...new Set([...S.outbox, ...S.rounds.filter(r => !r.synced).map(r => r.id)])];
  S.roster.forEach(p => { if (p.official) p.updated = p.updated || Date.now(); });
}
async function adminSignIn(pw) {
  pw = (pw || '').trim(); if (!pw) return toast('Enter the admin password');
  toast('Checking…');
  try { await sheetApi(S.sync.url, S.sync.key, { action: 'sync', admin: pw }); }
  catch (e) { return toast(e.code === 'badadmin' || e.code === 'locked' ? e.message.charAt(0).toUpperCase() + e.message.slice(1) : 'Could not sign in: ' + e.message); }
  S.sync.admin = pw; queueLocal(); save('sync', 'outbox', 'roster');
  await syncNow(true); toast(isScorer() ? 'Signed in as scorer' : 'Signed in as admin'); go('sync');
}
async function adminChange(body, done) {
  toast('Saving…');
  try { const j = await sheetApi(S.sync.url, S.sync.key, Object.assign({ action: 'sync', admin: S.sync.admin }, body)); if (j.viewKey) S.sync.key = j.viewKey; }
  catch (e) { return toast('Not changed: ' + e.message); }
  if (body.newAdmin) S.sync.admin = body.newAdmin;
  if (body.newScorer !== undefined) S.sync.scorerSet = !!body.newScorer;
  save('sync'); toast(done); go('sync');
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
    // rounds keep their "synced" mark: reconnecting to the same sheet then still drops rounds deleted there meanwhile
    Object.assign(S.sync, { home: S.sync.url, url: '', key: '', admin: '', last: 0, err: '', sheet: '' }); save('sync'); go('sync');
  },
  dojoin: b => connect(b.dataset.u, b.dataset.k, b.dataset.u.trim() === S.sync.url ? S.sync.admin : ''),
  async clearkeys() { if (await ask('Remove both roast keys from the Google Sheet script?', 'Remove')) saveKeys({ anthropicKey: '', elevenKey: '' }, 'Keys removed'); },
  async adminout() {
    if (!await ask(`Sign out of ${isScorer() ? 'scorer' : 'admin'} on this phone? It stays connected, view-only.`, 'Sign out')) return;
    S.sync.admin = ''; S.sync.role = 'viewer'; save('sync'); go('sync');
  },
  async clearscorer() { if (await ask('Remove the scorer password? Any phone using it becomes view-only.', 'Remove')) adminChange({ newScorer: '' }, 'Scorer password removed'); },
};
document.addEventListener('submit', e => {
  const id = e.target.id, val = x => document.getElementById(x).value;
  if (id === 'syncf') { e.preventDefault(); connect(val('su'), val('sk'), val('sa') || S.sync.admin); }
  if (id === 'joinf') {
    // the invite is everything after "#join-", wherever the app was opened from; a pasted chat message works too
    e.preventDefault(); const m = val('jl').match(/#join-([A-Za-z0-9%_.~=+\/-]+)/);
    if (!m) return toast('That isn\'t an invite link. It should contain "#join-"');
    location.hash = 'join-' + m[1];
  }
  if (id === 'keysf') {
    e.preventDefault(); const a = val('ak').trim(), k = val('ek').trim(), body = {};
    if (a) { if (!/^sk-ant-/.test(a)) return toast('Anthropic keys start with sk-ant-'); body.anthropicKey = a; }
    if (k) body.elevenKey = k;
    if (!a && !k) return toast('Paste at least one key');
    saveKeys(body, 'Keys saved. Your next round gets a roast.');
  }
  if (id === 'admf') { e.preventDefault(); adminSignIn(val('adp')); }
  if (id === 'admpw') {
    e.preventDefault(); const a = val('np1').trim();
    if (a.length < 6) return toast('Use at least 6 characters');
    if (a !== val('np2').trim()) return toast("The two passwords don't match");
    adminChange({ newAdmin: a }, 'Admin password changed');
  }
  if (id === 'admsc') {
    e.preventDefault(); const a = val('nsc').trim();
    if (a.length < 6) return toast('Use at least 6 characters');
    adminChange({ newScorer: a }, 'Scorer password saved. Give it to your scorer.');
  }
  if (id === 'admkey') {
    e.preventDefault(); const k = val('nk').trim();
    if (k.length < 4) return toast('Use at least 4 characters');
    adminChange({ newKey: k }, 'Passphrase changed. Send your group the new invite link.');
  }
});

/**
 * Golf Scorecard: shared round history for your group.
 *
 * Paste this into a Google Sheet's Extensions → Apps Script, set GROUP_KEY and ADMIN_PASSWORD below,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * Put the Web app URL, the passphrase and the admin password into the app's "Shared history" page.
 *
 * Two levels of access:
 *   Group passphrase – everyone in the group: view all rounds, handicaps and trends (it's in the invite link).
 *   Admin password   – keep score and change anything: save, edit or delete rounds, players, handicaps, courses.
 *   Scorer password  – optional, set by the admin in the app: a second phone can keep score and edit rounds,
 *                      but can't change passwords, the passphrase or the roast keys. Remove it any time.
 * Both can be changed later from the app (Shared history → Admin), signed in as admin.
 * Round roast (optional): an AI-written, uncensored 30-second recap after each round. The admin saves an
 * Anthropic API key (writes it) and an ElevenLabs API key (reads it aloud) from the app: Shared history → Admin.
 * They are kept in this script's properties and never sent back to any phone.
 * After pasting a new version of this script: Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy,
 * so the Web app URL stays the same. Google asks once to allow "connect to an external service" for the roast.
 * Forgot the admin password? In Apps Script open Project Settings → Script properties and delete
 * "adminHash"; the ADMIN_PASSWORD written below works again.
 *
 * Tabs it keeps:
 *   Scores  – one readable row per player per round (sort or filter it however you like)
 *   Data, Courses, Players – what the app reads back (hidden; leave them as they are)
 *   Deleted – ids of deleted rounds, so a phone that was offline can't bring one back (hidden)
 */
const GROUP_KEY = 'change-this-passphrase';          // everyone: view history (goes in the invite link)
const ADMIN_PASSWORD = 'change-this-admin-password';  // admin: keep score and make changes

const SCORE_HEADERS = ['Date', 'Course', 'Tees', 'Holes', 'Player', 'Gross', 'To par', 'Handicap', 'Strokes', 'Net', 'Differential',
  'Skins', 'Skins $', 'Putts', 'Fairways', 'Greens in reg.',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12', 'H13', 'H14', 'H15', 'H16', 'H17', 'H18', 'Round ID'];

function doGet(e) { return respond_((e && e.parameter) || {}); }
function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return respond_({ badJson: true }); }
  return respond_(body);
}

function respond_(req) {
  let res;
  try { res = handle_(req); } catch (err) { res = { ok: false, error: String((err && err.message) || err) }; }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  const props = PropertiesService.getScriptProperties();
  const viewKey = props.getProperty('viewKey') || GROUP_KEY;
  const adminHash = props.getProperty('adminHash') || (ADMIN_PASSWORD === 'change-this-admin-password' ? '' : hash_(ADMIN_PASSWORD));
  if (viewKey === 'change-this-passphrase') return { ok: false, error: 'set GROUP_KEY in the script, then deploy again' };
  if (req.badJson) return { ok: false, error: 'bad request' };
  ['rounds', 'courses', 'players', 'deletes'].forEach(function (k) { if (req[k] !== undefined && !Array.isArray(req[k])) req[k] = []; }); // lists or nothing
  // admin: everything. scorer (optional second password): keeps score and edits rounds, but can't change passwords or keys.
  let admin = false, role = 'viewer';
  if (req.admin) {
    if (!adminHash) return { ok: false, code: 'badadmin', error: 'set ADMIN_PASSWORD in the script, then deploy again' };
    // After 10 wrong passwords in 15 minutes, only one password is checked every 30 seconds. Guessing stays
    // hopelessly slow, but nobody can lock the real admin out for good just by typing wrong ones.
    const lk = LockService.getScriptLock(); lk.waitLock(20000);
    try {
      const cache = CacheService.getScriptCache(), fails = Number(cache.get('adminFails')) || 0;
      if (fails >= 10) {
        if (cache.get('adminSlot')) return { ok: false, code: 'locked', error: 'too many wrong admin passwords; try again in a minute' };
        cache.put('adminSlot', '1', 30);
      }
      const h = hash_(String(req.admin)), scorerHash = props.getProperty('scorerHash') || '';
      if (h === adminHash) role = 'admin';
      else if (scorerHash && h === scorerHash) role = 'scorer';
      else { cache.put('adminFails', String(fails + 1), 900); return { ok: false, code: 'badadmin', error: 'wrong admin password' }; }
    } finally { lk.releaseLock(); }
    admin = true;
  } else if (String(req.key) !== viewKey) return { ok: false, code: 'badkey', error: 'wrong group passphrase' };
  // the roast: listening is for everyone, making one or saving keys is admin-only
  if (req.action === 'recapaudio') return recapAudio_(String(req.id || ''));
  const ownerOnly = req.action === 'setkeys' || req.newAdmin !== undefined || req.newKey !== undefined || req.newScorer !== undefined;
  if (ownerOnly && role === 'scorer') return { ok: false, code: 'notadmin', error: 'only the admin can change passwords, the passphrase or the roast keys' };
  if (req.action === 'recap' || req.action === 'setkeys') {
    if (!admin) return { ok: false, code: 'viewonly', error: 'this phone is view-only; sign in as admin to make changes' };
    return req.action === 'recap' ? makeRecap_(req) : setKeys_(props, req);
  }
  const writes = ['rounds', 'courses', 'players', 'deletes'].some(function (k) { return (req[k] || []).length; }) || ownerOnly;
  if (writes && !admin) return { ok: false, code: 'viewonly', error: 'this phone is view-only; sign in as admin to make changes' };
  // password and passphrase changes: check them all first, then save, so a bad one changes nothing
  if (ownerOnly && req.action !== 'setkeys') {
    const has = function (k) { return req[k] !== undefined; };
    const nextAdmin = has('newAdmin') ? req.newAdmin : null, nextScorer = has('newScorer') ? req.newScorer : null, nextKey = has('newKey') ? req.newKey : null;
    if (has('newAdmin') && (typeof nextAdmin !== 'string' || nextAdmin.length < 6)) return { ok: false, error: 'the admin password needs at least 6 characters' };
    if (has('newScorer') && (typeof nextScorer !== 'string' || (nextScorer !== '' && nextScorer.length < 6))) return { ok: false, error: 'the scorer password needs at least 6 characters' };
    if (has('newKey') && (typeof nextKey !== 'string' || nextKey.trim().length < 4)) return { ok: false, error: 'the group passphrase needs at least 4 characters' };
    const aHash = has('newAdmin') ? hash_(nextAdmin) : adminHash;
    const sHash = has('newScorer') ? (nextScorer ? hash_(nextScorer) : '') : (props.getProperty('scorerHash') || '');
    const key = has('newKey') ? nextKey.trim() : viewKey;
    if (sHash && sHash === aHash) return { ok: false, error: 'the admin and scorer passwords must be different' };
    if (aHash === hash_(key) || (sHash && sHash === hash_(key))) return { ok: false, error: 'passwords must be different from the group passphrase, which is in the invite link' };
    if (has('newAdmin')) props.setProperty('adminHash', aHash);
    if (has('newScorer')) { if (sHash) props.setProperty('scorerHash', sHash); else props.deleteProperty('scorerHash'); }
    if (has('newKey')) props.setProperty('viewKey', key);
    // done: a password change touches no tabs, so a busy sheet can't make it look failed after it was saved
    return { ok: true, role: role, viewKey: props.getProperty('viewKey') || GROUP_KEY, recapKeys: keyStatus_(props), scorerSet: !!props.getProperty('scorerHash') };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const scores = tab_(ss, 'Scores', SCORE_HEADERS, false);
    const data = tab_(ss, 'Data', ['Round ID', 'Updated', 'JSON'], true);
    const courses = tab_(ss, 'Courses', ['Course ID', 'Updated', 'JSON'], true);
    const players = tab_(ss, 'Players', ['Player', 'Updated', 'JSON'], true);
    const deleted = tab_(ss, 'Deleted', ['Round ID', 'Deleted'], true);
    const idCol = SCORE_HEADERS.length - 1, rejected = [];

    const recaps = ss.getSheetByName('Recaps');
    (req.deletes || []).forEach(function (id) {
      if (!idOk_(id)) return;
      removeRows_(data, 0, id); removeRows_(scores, idCol, id); if (recaps) removeRows_(recaps, 0, id);
      if (!findRow_(deleted, 0, id)) deleted.appendRow([id, Date.now()]);
    });
    const gone = ids_(deleted, 0), newRows = [];
    (req.rounds || []).forEach(function (r) {
      if (!r || !idOk_(r.id)) return;
      if (gone.indexOf(String(r.id)) >= 0) return rejected.push({ id: String(r.id), why: 'deleted' });
      if (typeof r.json !== 'string' || r.json.length > 49000 || !roundOk_(r.json, r.id)) return rejected.push({ id: String(r.id), why: 'invalid' });
      const at = findRow_(data, 0, r.id);
      if (at && Number(data.getRange(at, 2, 1, 1).getValues()[0][0]) >= (Number(r.updated) || 0)) return; // the sheet already has this or a newer copy
      // readable rows first, then the round: if the script stops in between, the retry writes both again
      removeRows_(scores, idCol, r.id);
      (Array.isArray(r.rows) ? r.rows.slice(0, 8) : []).forEach(function (row) {
        const out = SCORE_HEADERS.map(function (_, i) { const v = Array.isArray(row) ? row[i] : ''; return v === null || v === undefined || typeof v === 'object' ? '' : txt_(v); });
        out[idCol] = String(r.id);
        newRows.push(out);
      });
      upsert_(data, r.id, [String(r.id), Number(r.updated) || 0, r.json], false);
    });
    if (newRows.length) scores.getRange(scores.getLastRow() + 1, 1, newRows.length, SCORE_HEADERS.length).setValues(newRows);
    (req.courses || []).forEach(function (c) { if (c && idOk_(c.id) && jsonOk_(c.json, 'id', c.id, 49000)) upsert_(courses, c.id, [String(c.id), Number(c.updated) || 0, c.json], true); });
    (req.players || []).forEach(function (p) { if (p && keyOk_(p.key) && jsonOk_(p.json, 'key', p.key, 2000)) upsert_(players, p.key, [String(p.key), Number(p.updated) || 0, p.json], true); });

    const out = { ok: true, role: role, sheet: ss.getUrl(), rejected: rejected };
    // more uploads are on their way from this phone: the history goes back with the last of them
    if (!req.upOnly) {
      const read = function (sh) { return body_(sh).map(function (v) { return { id: String(v[0]), updated: Number(v[1]) || 0, json: String(v[2]) }; }); };
      out.rounds = read(data); out.courses = read(courses); out.players = read(players); out.deleted = ids_(deleted, 0);
    }
    if (admin) out.viewKey = props.getProperty('viewKey') || GROUP_KEY;
    if (role === 'admin') { out.recapKeys = keyStatus_(props); out.scorerSet = !!props.getProperty('scorerHash'); }
    return out;
  } finally {
    lock.releaseLock();
  }
}

// Ids are short and plain (round ids, "way/123" course ids); player keys are lower-case names.
function idOk_(id) { return typeof id === 'string' && /^[A-Za-z0-9][\w\/~.:-]{0,59}$/.test(id) && ['constructor', 'prototype'].indexOf(id) < 0; }
function keyOk_(k) { return typeof k === 'string' && k.length > 0 && k.length <= 40 && !/[\u0000-\u001f]/.test(k) && ['__proto__', 'constructor', 'prototype'].indexOf(k) < 0; }
function jsonOk_(json, field, id, max) {
  if (typeof json !== 'string' || json.length > max) return false;
  let o; try { o = JSON.parse(json); } catch (e) { return false; }
  return !!o && typeof o === 'object' && !Array.isArray(o) && String(o[field]) === String(id);
}
// Text a phone sent that Sheets would read as a formula (=, +, -, @) is stored as plain text instead.
function txt_(v) { return typeof v === 'string' && /^[=+\-@\t\r\n']/.test(v) ? "'" + v : v; }

// A round from a phone must look like a round: numbers where the app expects numbers, so nothing
// a phone uploads can be drawn as anything but data on another phone.
function roundOk_(json, id) {
  let r; try { r = JSON.parse(json); } catch (e) { return false; }
  const num = function (v) { return v === null || v === undefined || (typeof v === 'number' && isFinite(v)); };
  const grid = function (g, f) { return g === undefined || (Array.isArray(g) && g.every(function (row) { return Array.isArray(row) && row.every(f); })); };
  if (!r || String(r.id) !== String(id) || !Array.isArray(r.holes) || !Array.isArray(r.players)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) return false;
  if (!r.holes.every(function (h) { return h && num(h.n) && num(h.par) && num(h.hcp) && num(h.len); })) return false;
  if (!grid(r.s, num) || !grid(r.p, num) || !grid(r.fw, function (v) { return v === null || typeof v === 'boolean'; })) return false;
  if (r.side) {
    const w = r.side.ctpWin || {};
    if (!Object.keys(w).every(function (k) { return /^\d+$/.test(k) && num(w[k]); })) return false;
    if (!(r.side.presses || []).every(function (p) { return p && ['front', 'back', 'all'].indexOf(p.seg) >= 0 && num(p.from); })) return false;
  }
  return true;
}
function hash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'golf-scorecard:' + s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function tab_(ss, name, headers, hide) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    const first = ss.getSheets()[0];
    if (name === 'Scores' && first && first.getLastRow() === 0) { sh = first; sh.setName(name); }
    else sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    if (hide) sh.hideSheet();
  }
  // the app's own tabs hold ids and JSON: keep them as plain text, so a player called "007" stays "007"
  if (hide) { const p = PropertiesService.getScriptProperties(), k = 'fmt:' + name; if (!p.getProperty(k)) { sh.getRange('A:C').setNumberFormat('@'); p.setProperty(k, '1'); } }
  return sh;
}
function body_(sh) { return sh.getLastRow() < 2 ? [] : sh.getDataRange().getValues().slice(1); }
function ids_(sh, col) { const n = sh.getLastRow() - 1; return n < 1 ? [] : sh.getRange(2, col + 1, n, 1).getValues().map(function (v) { return String(v[0]); }); }
function findRow_(sh, col, id) { const i = ids_(sh, col).indexOf(String(id)); return i < 0 ? 0 : i + 2; }
// Insert or replace a row keyed by column A. With onlyIfNewer, keep the stored row when it is newer.
// Returns true if the row was written.
function upsert_(sh, id, row, onlyIfNewer) {
  const r = findRow_(sh, 0, id);
  if (!r) { sh.appendRow(row); return true; }
  if (onlyIfNewer && Number(sh.getRange(r, 2, 1, 1).getValues()[0][0]) > Number(row[1])) return false;
  sh.getRange(r, 1, 1, row.length).setValues([row]);
  return true;
}
function removeRows_(sh, col, id) {
  const v = ids_(sh, col);
  for (let i = v.length - 1; i >= 0; i--) if (v[i] === String(id)) sh.deleteRow(i + 2);
}

/* ---------- round roast ---------- */
const NARRATORS = {
  commentator: { persona: 'A hushed, posh British TV golf commentator, whispering reverently even while saying filthy things.', voice: 'JBFqnCBsd6RMkjVDRZzb', names: ['George', 'Daniel'] },
  shockjock: { persona: 'A loud, unhinged sports-talk radio shock jock, ranting at full volume about the round he just watched.', voice: 'pNInz6obpgDQGcFmaJgB', names: ['Adam', 'Liam', 'Eric'] },
  trailer: { persona: 'The deep-voiced movie-trailer announcer ("In a world..."), treating this round as an epic disaster film.', voice: 'nPczCjzI2devNBz1zQrb', names: ['Brian', 'Bill'] },
  sergeant: { persona: 'A disgusted drill sergeant addressing his worthless recruits after watching them play.', voice: 'VR6AewLTigWG4xSOukaG', names: ['Arnold', 'Callum', 'Clyde'] },
  preacher: { persona: 'A fire-and-brimstone televangelist preaching about the sins committed on the course, and passing the collection plate for the skins money.', voice: 'pqHfZKP75CvOlQylNhV4', names: ['Bill', 'Brian'] }
};
const ROAST_RULES = [
  'You write the end-of-round roast for a group of golf buddies: a spoken recap that lasts about 30 seconds when read aloud. They asked for it uncensored, so:',
  '- Swear freely. Be crude, savage and specific. Religious jokes are fine (praying over putts, God abandoning someone on the back nine, and so on).',
  '- Roast every player by name at least once, using real facts from the round: scores, blow-up holes, three-putts, skins, money won and lost, who choked when a carry-over was on the line. The winner gets it too.',
  '- Aim everything at these guys and their golf. No slurs, and no jokes that attack people for race, ethnicity, nationality, sexuality, gender or disability.',
  '- Stay in character as the narrator for the whole piece.',
  '- 70 to 90 words, never more than 95. A text-to-speech voice reads it, so write plain spoken English: no stage directions, lists, emoji or headings. Say money like "twelve bucks" and use first names.'
].join('\n');

const HOLE_RULES = [
  'You write a quick roast of ONE golf hole that a group of golf buddies just played. It is read aloud in about 10 seconds. They asked for it uncensored, so:',
  '- Swear freely. Be crude and savage. Religious jokes are fine.',
  '- Go for the funniest thing on this hole (a blow-up, a three-putt, a lucky skin, a carry-over, a birdie nobody will shut up about) and name the guy. You do not need to mention everyone. Use the running totals only if they make the joke better.',
  '- Aim everything at these guys and their golf. No slurs, and no jokes that attack people for race, ethnicity, nationality, sexuality, gender or disability.',
  '- Stay in character as the narrator.',
  '- 20 to 30 words, never more than 35. A text-to-speech voice reads it, so write plain spoken English: no stage directions or emoji. Say money like "twelve bucks".'
].join('\n');

const PRE_RULES = [
  'You write the roast that plays before the round starts, for a group of golf buddies who have played together before. It is read aloud in about 20 seconds as they head to the first tee. They asked for it uncensored, so:',
  '- Swear freely. Be crude and savage. Religious jokes are fine (praying for a miracle on the first tee, and so on).',
  '- Use their shared history: who always loses money, who has never broken some number, the hole that owns someone, who won last time and will not shut up about it, whose game is getting worse. Make predictions for today. Name every player.',
  '- Aim everything at these guys and their golf. No slurs, and no jokes that attack people for race, ethnicity, nationality, sexuality, gender or disability.',
  '- Stay in character as the narrator.',
  '- 45 to 60 words, never more than 65. A text-to-speech voice reads it, so write plain spoken English: no stage directions or emoji. Say money like "twelve bucks".'
].join('\n');

const SEASON_RULES = [
  'You write the roast of a whole golf season (or month) for a group of golf buddies, read aloud in about 45 seconds. They asked for it uncensored, so:',
  '- Swear freely. Be crude and savage. Religious jokes are fine.',
  '- Hand out awards and verdicts from the numbers: who took everyone\'s money, who donated the most, the best and worst rounds, the most embarrassing hole, who never won a thing. Name every player.',
  '- Aim everything at these guys and their golf. No slurs, and no jokes that attack people for race, ethnicity, nationality, sexuality, gender or disability.',
  '- Stay in character as the narrator.',
  '- 100 to 125 words, never more than 130. A text-to-speech voice reads it, so write plain spoken English: no stage directions, lists or emoji. Say money like "twelve bucks".'
].join('\n');

function keyStatus_(props) { return { claude: !!props.getProperty('ANTHROPIC_API_KEY'), voice: !!props.getProperty('ELEVENLABS_API_KEY') }; }
function setKeys_(props, req) {
  [['anthropicKey', 'ANTHROPIC_API_KEY'], ['elevenKey', 'ELEVENLABS_API_KEY']].forEach(function (k) {
    if (req[k[0]] === undefined) return;
    const v = String(req[k[0]]).trim();
    if (v) props.setProperty(k[1], v); else props.deleteProperty(k[1]);
  });
  props.deleteProperty('voiceIds');
  return { ok: true, recapKeys: keyStatus_(props) };
}

function makeRecap_(req) {
  const props = PropertiesService.getScriptProperties();
  const claudeKey = props.getProperty('ANTHROPIC_API_KEY');
  if (!claudeKey) return { ok: false, code: 'nokey', error: 'no Anthropic API key saved yet' };
  const facts = JSON.stringify(req.facts || {});
  if (facts.length > 30000 || !req.id || typeof req.id !== 'string' || req.id.length > 80) return { ok: false, error: 'bad round' };
  // a stolen password shouldn't be able to run up the Anthropic and ElevenLabs bills
  const cache = CacheService.getScriptCache(), used = Number(cache.get('recaps')) || 0;
  if (used >= 80) return { ok: false, code: 'busy', error: 'lots of roasts this hour already; try again later' };
  cache.put('recaps', String(used + 1), 3600);
  const narrId = Object.prototype.hasOwnProperty.call(NARRATORS, req.narrator) ? req.narrator : 'commentator', narr = NARRATORS[narrId];
  const kind = ['hole', 'pre', 'season'].indexOf(req.kind) >= 0 ? req.kind : 'round';
  const hole = kind !== 'round'; // hole and pre-round roasts are short, not stored, voiced only if asked
  const voiceKey = req.voice === false ? '' : props.getProperty('ELEVENLABS_API_KEY'), model = props.getProperty('ELEVENLABS_MODEL') || 'eleven_v3';
  const tags = voiceKey && model === 'eleven_v3'
    ? '- You may use ' + (kind === 'hole' ? 'one audio tag' : 'up to three audio tags') + ' in square brackets to steer the delivery, such as [laughs], [sighs], [whispers], [clears throat] or [shouting].'
    : '- No square-bracket tags or sound effects.';
  const rules = { hole: HOLE_RULES, pre: PRE_RULES, season: SEASON_RULES, round: ROAST_RULES }[kind];
  const what = { hole: 'The hole', pre: 'Their history together, and today\'s lineup', season: 'The season', round: 'The round' }[kind];
  const text = writeRoast_(claudeKey, rules + '\n' + tags + '\nReply with only the words to be spoken.',
    'Narrator: ' + narr.persona + '\n\n' + what + ', as JSON:\n' + facts + '\n\nWrite the roast.');
  if (text.error) return { ok: false, code: text.code || 'claude', error: text.error };
  const out = { ok: true, kind: kind, narrator: narrId, text: text.text, audio: '', mime: '' };
  if (voiceKey) {
    // the words are already paid for: a voice problem only costs the voice, never the roast
    let a; try { a = speak_(voiceKey, props, narrId, text.text, model); } catch (e) { a = { error: 'could not reach ElevenLabs' }; }
    if (a.b64) {
      out.audio = a.b64; out.mime = 'audio/mpeg';
      // only for a round the sheet still has (it may have been deleted while this was being written)
      const data = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Data');
      if (!hole && data && findRow_(data, 0, req.id)) try { storeAudio_(req.id, narrId, text.text, a.b64); } catch (e) { out.voiceError = 'the audio could not be saved to the sheet'; }
    } else out.voiceError = a.error;
  }
  return out;
}

// Claude writes the script. Raw HTTP: Apps Script has no Anthropic SDK.
function writeRoast_(key, system, user) {
  let res;
  try { res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
    payload: JSON.stringify({
      model: 'claude-opus-5-5', max_tokens: 4000,
      output_config: { effort: 'medium' },
      fallbacks: 'default', // if a safety check declines the roast, the API retries it on a fallback model
      system: system,
      messages: [{ role: 'user', content: user }]
    })
  }); } catch (e) { return { error: 'could not reach Claude' }; }
  const code = res.getResponseCode();
  let j = null; try { j = JSON.parse(res.getContentText()); } catch (e) { }
  if (code === 401) return { code: 'badkey', error: 'Anthropic rejected the API key' };
  if (code === 429 || code === 529) return { error: 'Claude is busy right now' };
  if (code === 400 && j && j.error && /credit/i.test(String(j.error.message))) return { error: 'the Anthropic account is out of credit' };
  if (code !== 200 || !j) return { error: 'Claude error ' + code };
  if (j.stop_reason === 'refusal') return { code: 'refusal', error: 'Claude declined to write this one' };
  const text = (j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('').trim();
  return text ? { text: text } : { error: 'Claude sent back no text' };
}

// ElevenLabs reads it aloud. Falls back to an older model (without audio tags) and to finding a voice by name.
function speak_(key, props, narrId, text, model) {
  const narr = NARRATORS[narrId], saved = JSON.parse(props.getProperty('voiceIds') || '{}');
  const models = model === 'eleven_multilingual_v2' ? [model] : [model, 'eleven_multilingual_v2'];
  let voice = saved[narrId] || narr.voice, looked = false, last = '';
  for (let m = 0; m < models.length; m++) {
    const say = models[m] === 'eleven_v3' ? text : text.replace(/\[[^\]]{1,30}\]\s*/g, '');
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = UrlFetchApp.fetch('https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voice) + '?output_format=mp3_44100_64', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'xi-api-key': key, accept: 'audio/mpeg' },
        payload: JSON.stringify({ text: say, model_id: models[m] })
      });
      const code = res.getResponseCode();
      if (code === 200) { if (voice !== narr.voice) { saved[narrId] = voice; props.setProperty('voiceIds', JSON.stringify(saved)); } return { b64: Utilities.base64Encode(res.getContent()) }; }
      const body = res.getContentText().slice(0, 300);
      // a 401 is also how ElevenLabs says the credits ran out
      let st = ''; try { st = String((JSON.parse(res.getContentText()).detail || {}).status || ''); } catch (e) { }
      if (code === 401) return { error: /quota|credit/i.test(st + body) ? 'ElevenLabs is out of credits this month' : 'ElevenLabs rejected the API key' };
      last = 'ElevenLabs error ' + code + (/^[\w-]{1,40}$/.test(st) ? ' (' + st + ')' : '');
      if (!looked && /voice/i.test(body) && (code === 404 || code === 400 || code === 422)) {
        looked = true; const v = findVoice_(key, narr.names); if (v && v !== voice) { voice = v; continue; }
      }
      break; // try the next model
    }
  }
  return { error: last || 'ElevenLabs failed' };
}
function findVoice_(key, names) {
  const res = UrlFetchApp.fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return '';
  let vs = []; try { vs = JSON.parse(res.getContentText()).voices || []; } catch (e) { return ''; }
  vs = vs.filter(function (x) { return !x.category || x.category === 'premade'; }); // never someone's own cloned voice
  for (let i = 0; i < names.length; i++) { const v = vs.filter(function (x) { return String(x.name).indexOf(names[i]) === 0; })[0]; if (v) return v.voice_id; }
  return vs.length ? vs[0].voice_id : '';
}

// Audio lives in a hidden "Recaps" tab, split into cell-sized pieces, so every phone in the group can play it.
const CHUNK = 45000;
function storeAudio_(id, narrId, text, b64) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = tab_(SpreadsheetApp.getActiveSpreadsheet(), 'Recaps', ['Round ID', 'Updated', 'Narrator', 'Text', 'Audio…'], true);
    const row = [id, Date.now(), narrId, txt_(text)];
    // each piece starts with "~": base64 can start with "+", which Sheets would take for a formula
    for (let i = 0; i < b64.length; i += CHUNK) row.push('~' + b64.slice(i, i + CHUNK));
    removeRows_(sh, 0, id);
    sh.appendRow(row);
  } finally { lock.releaseLock(); }
}
function recapAudio_(id) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Recaps');
  if (!sh || !id) return { ok: false, code: 'noaudio', error: 'no audio for this round' };
  const row = findRow_(sh, 0, id);
  if (!row) return { ok: false, code: 'noaudio', error: 'no audio for this round' };
  const v = sh.getRange(row, 1, 1, sh.getLastColumn()).getValues()[0].map(function (c) { return c === null ? '' : c; });
  return { ok: true, narrator: v[2], text: v[3], audio: v.slice(4).map(function (c) { return String(c).replace(/^~/, ''); }).join(''), mime: 'audio/mpeg' };
}

/**
 * Golf Scorecard: shared round history for your group.
 *
 * Paste this into a Google Sheet's Extensions → Apps Script, set GROUP_KEY below,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * Put the Web app URL and the passphrase into the app's "Shared history" page.
 *
 * Tabs it keeps:
 *   Scores  – one readable row per player per round (sort or filter it however you like)
 *   Data, Courses, Players – what the app reads back (hidden; leave them as they are)
 */
const GROUP_KEY = 'change-this-passphrase';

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
  if (GROUP_KEY === 'change-this-passphrase') return { ok: false, error: 'set GROUP_KEY in the script, then deploy again' };
  if (req.badJson) return { ok: false, error: 'bad request' };
  if (req.key !== GROUP_KEY) return { ok: false, error: 'wrong group passphrase' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const scores = tab_(ss, 'Scores', SCORE_HEADERS, false);
    const data = tab_(ss, 'Data', ['Round ID', 'Updated', 'JSON'], true);
    const courses = tab_(ss, 'Courses', ['Course ID', 'Updated', 'JSON'], true);
    const players = tab_(ss, 'Players', ['Player', 'Updated', 'JSON'], true);
    const idCol = SCORE_HEADERS.length - 1;

    (req.deletes || []).forEach(function (id) { removeRows_(data, 0, id); removeRows_(scores, idCol, id); });
    (req.rounds || []).forEach(function (r) {
      if (!r || !r.id || typeof r.json !== 'string' || r.json.length > 49000) return;
      upsert_(data, r.id, [String(r.id), Number(r.updated) || 0, r.json], false);
      removeRows_(scores, idCol, r.id);
      (r.rows || []).forEach(function (row) {
        const out = SCORE_HEADERS.map(function (_, i) { const v = row[i]; return v === null || v === undefined ? '' : v; });
        out[idCol] = String(r.id);
        scores.appendRow(out);
      });
    });
    (req.courses || []).forEach(function (c) { if (c && c.id && typeof c.json === 'string' && c.json.length < 49000) upsert_(courses, c.id, [String(c.id), Number(c.updated) || 0, c.json], true); });
    (req.players || []).forEach(function (p) { if (p && p.key && typeof p.json === 'string') upsert_(players, p.key, [String(p.key), Number(p.updated) || 0, p.json], true); });

    const read = function (sh) { return body_(sh).map(function (v) { return { id: String(v[0]), updated: Number(v[1]) || 0, json: String(v[2]) }; }); };
    return { ok: true, sheet: ss.getUrl(), rounds: read(data), courses: read(courses), players: read(players) };
  } finally {
    lock.releaseLock();
  }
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
  return sh;
}
function body_(sh) { return sh.getLastRow() < 2 ? [] : sh.getDataRange().getValues().slice(1); }
function findRow_(sh, col, id) {
  const v = body_(sh);
  for (let i = 0; i < v.length; i++) if (String(v[i][col]) === String(id)) return i + 2;
  return 0;
}
// Insert or replace a row keyed by column A. With onlyIfNewer, keep the stored row when it is newer.
function upsert_(sh, id, row, onlyIfNewer) {
  const r = findRow_(sh, 0, id);
  if (!r) { sh.appendRow(row); return; }
  if (onlyIfNewer && Number(sh.getRange(r, 2, 1, 1).getValues()[0][0]) > Number(row[1])) return;
  sh.getRange(r, 1, 1, row.length).setValues([row]);
}
function removeRows_(sh, col, id) {
  const v = body_(sh);
  for (let i = v.length - 1; i >= 0; i--) if (String(v[i][col]) === String(id)) sh.deleteRow(i + 2);
}

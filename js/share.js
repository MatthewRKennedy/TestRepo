'use strict';
/* Share a round: a scorecard picture plus a short text summary, through the phone's share sheet. */

const CARD = { turf: '#0e4a2f', turf2: '#2c7a3e', flag: '#ffd21f', ink: '#0f1f17', mute: '#5b6b62', line: '#d5dfd8', soft: '#f1f6f2', under: '#c8102e', over: '#1f3b8a' };
const NUMF = '"Barlow Condensed","Arial Narrow",Arial,sans-serif';

async function cardImage(r) {
  try { await Promise.all([document.fonts.load(`700 40px ${NUMF}`), document.fonts.load(`600 26px ${NUMF}`)]); } catch (e) { }
  const n = r.holes.length, nines = []; for (let a = 0; a < n; a += 9) nines.push([a, Math.min(a + 9, n)]);
  const cols = []; nines.forEach(([a, b], k) => { for (let i = a; i < b; i++) cols.push({ i }); if (nines.length > 1) cols.push({ sub: [a, b], label: nines.length === 2 ? (k ? 'In' : 'Out') : 'Sub' }); });
  cols.push({ sub: [0, n], label: 'Tot' });
  const W = 1080, P = 36, NAME = 150, RH = 58, wt = c => c.sub ? 1.45 : 1;
  const unitW = (W - P * 2 - NAME) / cols.reduce((t, c) => t + wt(c), 0);
  let acc = P + NAME; cols.forEach(c => { c.w = unitW * wt(c); c.x = acc + c.w / 2; acc += c.w; });
  const CW = unitW;
  const SK = skinsOn(r) ? skinsCalc(r) : null;
  const sumLines = r.players.map((p, pi) => {
    const t = totals(r, pi), bits = [`${t.thru ? t.g : '–'}${t.thru ? ` (${toPar(t.toPar)})` : ''}${t.thru && t.thru < n ? ` thru ${t.thru}` : ''}`];
    if (hasNet(p) && t.thru) bits.push(`net ${t.net}`);
    if (SK) bits.push(`${sk(SK.total[pi])}${SK.money ? ' ' + money(SK.money[pi]) : ''}`);
    if (r.stats) { const st = statTotals(r, pi); if (st.pHoles) bits.push(`${st.putts} putts`); if (st.firN) bits.push(`FW ${st.fir}/${st.firN}`); if (st.girN) bits.push(`GIR ${st.gir}/${st.girN}`); }
    return { name: p.name, text: bits.join(' · ') };
  });
  const H = 170 + RH * (2 + r.players.length) + 40 + 64 * sumLines.length + 70;
  const cv = document.createElement('canvas'), sc = 1; cv.width = W * sc; cv.height = H * sc;
  const g = cv.getContext('2d'); g.scale(sc, sc);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  // header
  g.fillStyle = CARD.turf; g.fillRect(0, 0, W, 150);
  g.fillStyle = CARD.flag; g.beginPath(); g.moveTo(W - 92, 38); g.lineTo(W - 44, 54); g.lineTo(W - 92, 70); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.moveTo(W - 94, 36); g.lineTo(W - 94, 120); g.stroke();
  g.fillStyle = '#fff'; g.font = `700 54px ${NUMF}`; g.textBaseline = 'alphabetic';
  g.fillText(fit(g, r.courseName, W - P * 2 - 90), P, 80);
  g.font = `500 28px ${NUMF}`; g.fillStyle = '#d5eadb';
  g.fillText(`${fmtDate(r.date)}${r.tee && r.tee !== 'default' ? ' · ' + teeName(r.tee) + ' tees' : ''} · ${n} holes`, P, 124);
  // table
  let y = 170; const cx = k => cols[k].x;
  const cell = (txt, x, yy, font, color) => { g.font = font; g.fillStyle = color; g.textAlign = 'center'; g.fillText(String(txt), x, yy + RH / 2 + 10); };
  g.fillStyle = CARD.turf2; g.fillRect(P, y, W - P * 2, RH);
  g.textAlign = 'left'; g.font = `600 26px ${NUMF}`; g.fillStyle = '#fff'; g.fillText('Hole', P + 12, y + RH / 2 + 9);
  cols.forEach((c, k) => cell(c.sub ? c.label : r.holes[c.i].n, cx(k), y, `600 26px ${NUMF}`, '#fff'));
  y += RH;
  const parOf = (a, b) => r.holes.slice(a, b).reduce((t, h) => t + h.par, 0);
  g.fillStyle = CARD.soft; g.fillRect(P, y, W - P * 2, RH);
  g.textAlign = 'left'; g.font = `600 26px ${NUMF}`; g.fillStyle = CARD.mute; g.fillText('Par', P + 12, y + RH / 2 + 9);
  cols.forEach((c, k) => cell(c.sub ? parOf(...c.sub) : r.holes[c.i].par, cx(k), y, `600 26px ${NUMF}`, CARD.mute));
  y += RH;
  r.players.forEach((p, pi) => {
    g.strokeStyle = CARD.line; g.lineWidth = 1; g.beginPath(); g.moveTo(P, y + RH); g.lineTo(W - P, y + RH); g.stroke();
    g.textAlign = 'left'; g.font = `600 26px ${NUMF}`; g.fillStyle = CARD.ink; g.fillText(fit(g, p.name, NAME - 18), P + 12, y + RH / 2 + 9);
    cols.forEach((c, k) => {
      const x = cx(k);
      if (c.sub) { const t = totals(r, pi, ...c.sub); g.fillStyle = CARD.soft; g.fillRect(x - c.w / 2, y + 1, c.w, RH - 2); cell(t.thru ? t.g : '', x, y, `700 27px ${NUMF}`, CARD.ink); return; }
      const v = r.s[pi][c.i]; if (v == null) return;
      const d = v - r.holes[c.i].par, m = Math.min(CW, RH) / 2 - 6, yc = y + RH / 2;
      let color = CARD.ink;
      g.lineWidth = 2.5;
      if (d <= -2) { g.fillStyle = CARD.under; g.beginPath(); g.arc(x, yc, m, 0, 7); g.fill(); color = '#fff'; }
      else if (d === -1) { g.strokeStyle = CARD.under; g.beginPath(); g.arc(x, yc, m, 0, 7); g.stroke(); color = CARD.under; }
      else if (d === 1) { g.strokeStyle = CARD.over; g.strokeRect(x - m, yc - m, m * 2, m * 2); color = CARD.over; }
      else if (d >= 2) { g.fillStyle = CARD.over; g.fillRect(x - m, yc - m, m * 2, m * 2); color = '#fff'; }
      cell(v, x, y, `700 27px ${NUMF}`, color);
    });
    y += RH;
  });
  // summary
  y += 40; g.textAlign = 'left';
  sumLines.forEach(l => {
    g.font = `700 32px ${NUMF}`; g.fillStyle = CARD.ink; g.fillText(fit(g, l.name, 220), P, y + 30);
    g.font = `500 30px ${NUMF}`; g.fillStyle = CARD.ink; g.fillText(fit(g, l.text, W - P * 2 - 240), P + 240, y + 30);
    y += 64;
  });
  g.font = `500 22px ${NUMF}`; g.fillStyle = CARD.mute; g.fillText('Golf Scorecard', P, H - 28);
  return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('image failed')), 'image/png'));
}
function fit(g, s, w) { s = String(s); if (g.measureText(s).width <= w) return s; while (s.length > 1 && g.measureText(s + '…').width > w) s = s.slice(0, -1); return s + '…'; }

async function shareRound(r) {
  const text = shareText(r);
  let file = null;
  try { const blob = await cardImage(r); file = new File([blob], `scorecard-${r.date}.png`, { type: 'image/png' }); } catch (e) { }
  try {
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Golf scores', text }); return; }
    if (navigator.share) { await navigator.share({ title: 'Golf scores', text }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  if (file) { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
  try { await navigator.clipboard.writeText(text); toast(file ? 'Scorecard picture saved, scores copied' : 'Scores copied'); } catch (e) { toast(file ? 'Scorecard picture saved' : 'Could not share on this device'); }
}

// SVG engraving of the song: grand staff / melody staff, wrapped into systems.
// Every event is a <g class="ev" id="ev-{n}-{part}-{ei}"> so the app can highlight it.

import { spelledName } from './notation.js';
import { GCLEF } from './glyphs.js';

const S = 10;                       // staff space in px
const STAFF_H = 4 * S;
const HEAD_DX = 5.4;                // half notehead width (stem offset)
const STEM = 3.5 * S;
const SYS_TOP = 72;                 // room above first staff (labels, endings, chords)
const STAFF_GAP = 78;               // gap between staves (bottom line -> next top line)
const SYS_BOTTOM = 46;
const BOTTOM_STEP = { treble: 30, bass: 18 };   // step of bottom line (E4 / G2)
const SHARP_STEPS = [38, 35, 39, 36, 33, 37, 34];
const FLAT_STEPS = [34, 37, 33, 36, 32, 35, 31];
const SHARP_ORDER = 'FCGDAEB', FLAT_ORDER = 'BEADGCF';
const ACC_GLYPH = { 1: '♯', 2: '𝄪', '-1': '♭', '-2': '𝄫', 0: '♮' };
const EPS = 1e-4;

export const STAFF_SETS = {
  melody: [{ key: 'melody', clef: 'treble', parts: ['melody'], name: 'Melody' }],
  piano: [
    { key: 'treble', clef: 'treble', parts: ['rh', 'rh2'], name: 'R.H.', brace: true },
    { key: 'bass', clef: 'bass', parts: ['lh', 'lh2'], name: 'L.H.', brace: true },
  ],
};
STAFF_SETS.all = [...STAFF_SETS.melody, ...STAFF_SETS.piano];

export function keyAlters(fifths) {
  const a = {};
  if (fifths > 0) for (let i = 0; i < fifths; i++) a[SHARP_ORDER[i]] = 1;
  if (fifths < 0) for (let i = 0; i < -fifths; i++) a[FLAT_ORDER[i]] = -1;
  return a;
}

const gap = d => 16 + 30 * Math.sqrt(d);
const f1 = v => Math.round(v * 10) / 10;

export function renderScore(container, song, opts = {}) {
  const staves = STAFF_SETS[opts.view || 'all'].filter(st => st.parts.some(p => song.hasPart(p)));
  if (!staves.length) staves.push(STAFF_SETS.piano[0]);
  const width = Math.max(300, (opts.width || container.clientWidth || 1000) - 4);
  const kAlt = keyAlters(song.key || 0);
  const fifths = song.key || 0;
  const showNames = !!opts.showNames;

  // ---------- horizontal layout per measure ----------
  const ms = song.measures.map((m, i) => {
    const prev = song.measures[i - 1];
    const timeChange = !prev || prev.timeSig[0] !== m.timeSig[0] || prev.timeSig[1] !== m.timeSig[1];
    const starts = new Set([0]);
    const accAt = new Set();
    for (const st of staves) for (const p of st.parts) for (const e of m.voices[p]) {
      starts.add(+e.start.toFixed(4));
      if (e.notes.some(n => n.acc)) accAt.add(+e.start.toFixed(4));
    }
    const on = [...starts].sort((a, b) => a - b);
    const gaps = on.map((t, j) => gap((j + 1 < on.length ? on[j + 1] : m.len) - t) + (accAt.has(on[j + 1]) ? 13 : 0));
    const left = 14 + (accAt.has(0) ? 14 : 0) + (m.repeatStart ? 14 : 0);
    const right = 6 + (m.repeatEnd ? 12 : 0);
    const flex = Math.max(gaps.reduce((a, b) => a + b, 0), 46);
    return { m, on, gaps, left, right, flex, timeChange };
  });

  // ---------- break into systems ----------
  const headerW = (tc) => 46 + Math.abs(fifths) * 11 + (tc ? 24 : 0);
  const systems = [];
  let cur = null;
  for (const L of ms) {
    const inline = L.timeChange ? 26 : 0;
    const need = L.left + L.right + L.flex + inline;
    if (!cur || cur.used + need > width - 10 || (L.m.label && cur.items.length > 1 && cur.used > width * 0.55)) {
      cur = { items: [], used: headerW(L.timeChange) };
      systems.push(cur);
      L.inlineTime = 0;
      L.headerTime = L.timeChange;
    } else {
      L.inlineTime = inline;
    }
    cur.items.push(L);
    cur.used += L.left + L.right + L.flex + L.inlineTime;
  }

  // ---------- vertical layout ----------
  const staffTop = [];
  let y = SYS_TOP;
  staves.forEach((st, i) => { staffTop.push(y); y += STAFF_H + (i < staves.length - 1 ? STAFF_GAP : 0); });
  const sysH = y + SYS_BOTTOM;

  container.innerHTML = '';
  const out = { systems: [], measureSystem: new Map(), heads: [], fifths,
    staffs: staves.map((st, i) => ({ key: st.key, clef: st.clef, parts: st.parts, top: staffTop[i] })),
    measureX: new Map() };
  const tiesTodo = [];
  const sysParts = [];

  systems.forEach((sys, si) => {
    const isLast = si === systems.length - 1;
    const fixed = sys.items.reduce((a, L) => a + L.left + L.right + L.inlineTime, headerW(sys.items[0].headerTime));
    const flexSum = sys.items.reduce((a, L) => a + L.flex, 0);
    let scale = (width - 10 - fixed) / flexSum;
    if (isLast && scale > 1.6) scale = 1.15;
    const parts = [];
    sysParts.push(parts);

    // staff lines + header
    const xStart = 6;
    let x = xStart;
    const xEnd = fixed + flexSum * scale;
    staves.forEach((st, i) => {
      const t = staffTop[i];
      for (let l = 0; l < 5; l++) parts.push(`<line class="staff" x1="${x}" y1="${t + l * S}" x2="${f1(xEnd)}" y2="${t + l * S}"/>`);
      if (st.clef === 'treble') parts.push(trebleClef(x + 3, t));
      else parts.push(bassClef(x + 6, t));
      // key signature
      const kx = x + 36;
      const steps = fifths > 0 ? SHARP_STEPS : FLAT_STEPS;
      for (let k = 0; k < Math.abs(fifths); k++) {
        const stp = steps[k] - (st.clef === 'bass' ? 14 : 0);
        const yy = t + STAFF_H - (stp - BOTTOM_STEP[st.clef]) * S / 2;
        parts.push(`<text class="acc" x="${kx + k * 11}" y="${yy}">${fifths > 0 ? '♯' : '♭'}</text>`);
      }
      if (sys.items[0].headerTime) timeSig(parts, x + 40 + Math.abs(fifths) * 11, t, sys.items[0].m.timeSig);
    });
    // system start line
    parts.push(`<line class="bar" x1="${x}" y1="${staffTop[0]}" x2="${x}" y2="${staffTop[staves.length - 1] + STAFF_H}"/>`);
    const braceIdx = staves.findIndex(s => s.brace);
    if (braceIdx >= 0 && staves[braceIdx + 1]) {
      const t0 = staffTop[braceIdx], t1 = staffTop[braceIdx + 1] + STAFF_H;
      parts.push(`<path class="brace" d="M${x - 3},${t0} C${x - 11},${t0 + 10} ${x - 1},${(t0 + t1) / 2 - 6} ${x - 9},${(t0 + t1) / 2} C${x - 1},${(t0 + t1) / 2 + 6} ${x - 11},${t1 - 10} ${x - 3},${t1}"/>`);
    }
    x += headerW(sys.items[0].headerTime);

    // ---------- measures ----------
    for (const L of sys.items) {
      const m = L.m;
      out.measureSystem.set(m.n, si);
      if (L.inlineTime) {
        staves.forEach((st, i) => timeSig(parts, x + 4, staffTop[i], m.timeSig));
        x += L.inlineTime;
      }
      const mx = x;
      const mw = L.left + L.right + L.flex * scale;
      out.measureX.set(m.n, { x: mx, left: mx + L.left, w: mw });
      const onX = new Map();
      let acc = mx + L.left;
      L.on.forEach((t, j) => { onX.set(+t.toFixed(4), acc); acc += L.gaps[j] * scale; });
      const xAt = (t) => {
        t = +t.toFixed(4);
        if (onX.has(t)) return onX.get(t);
        let best = mx + L.left;
        for (const [tt, xx] of onX) if (tt <= t) best = xx;
        return best;
      };
      parts.push(`<rect class="mclick" data-n="${m.n}" x="${f1(mx)}" y="${staffTop[0] - 40}" width="${f1(mw)}" height="${staffTop[staves.length - 1] + STAFF_H + 40 - staffTop[0] + 40}"/>`);

      // labels / marks / endings / chords / measure number
      const top = staffTop[0];
      let lx = mx + 2;
      if (m.label) { parts.push(`<text class="label" x="${lx}" y="${top - 56}">${esc(m.label)}</text>`); lx += m.label.length * 8 + 12; }
      if (m.marks) parts.push(`<text class="marks" x="${lx}" y="${top - 56}">${esc(m.marks)}</text>`);
      if (m.ending) {
        parts.push(`<path class="ending" d="M${f1(mx + 3)},${top - 26} V${top - 40} H${f1(mx + mw - 6)}"/>`);
        parts.push(`<text class="ending-t" x="${f1(mx + 7)}" y="${top - 29}">${esc(m.ending)}.</text>`);
      }
      parts.push(`<text class="mnum" x="${f1(mx + 2)}" y="${top - 6}">${m.num ?? m.n}</text>`);
      for (const c of m.chordList) parts.push(`<text class="chord" x="${f1(xAt(c.at) - 2)}" y="${top - (m.ending ? 46 : 26)}">${esc(c.name)}</text>`);

      // staves
      staves.forEach((st, si2) => {
        const t = staffTop[si2];
        const bottomY = t + STAFF_H;
        const yOf = step => bottomY - (step - BOTTOM_STEP[st.clef]) * S / 2;
        const mid = BOTTOM_STEP[st.clef] + 4;
        const two = st.parts.filter(p => m.voices[p].length).length > 1;
        const accState = {};
        // merge events of both voices in time order so accidentals carry correctly
        const evs = [];
        st.parts.forEach((p, vi) => m.voices[p].forEach((e, ei) => evs.push({ e, p, ei, vi })));
        evs.sort((a, b) => a.e.start - b.e.start || a.vi - b.vi);
        if (!m.voices[st.parts[0]].length && !(st.parts[1] && m.voices[st.parts[1]].length)) {
          // empty bar: whole-bar rest
          parts.push(restGlyph(mx + mw / 2, t, 1, 0));
        }
        const geo = [];
        for (const { e, p, ei, vi } of evs) {
          const ex = xAt(e.start);
          const voiceDir = two ? (vi === 0 ? 'up' : 'down') : null;
          const id = `ev-${m.n}-${p}-${ei}`;
          if (e.rest) {
            const full = Math.abs(e.dur - m.len) < EPS && m.voices[p].length === 1;
            parts.push(`<g class="ev rest" id="${id}" data-x="${f1(ex)}">${restGlyph(full ? mx + mw / 2 : ex + 2, t, full ? 1 : e.base, two ? (vi === 0 ? -1 : 1) : 0)}</g>`);
            geo.push({ e, p, ei, vi, rest: true, x: ex });
            continue;
          }
          const steps = e.notes.map(n => n.step);
          let dir = voiceDir;
          if (!dir) dir = (Math.max(...steps) - mid) > (mid - Math.min(...steps)) ? 'down' : 'up';
          geo.push({ e, p, ei, vi, x: ex, dir, voiceDir, steps, id, ys: e.notes.map(n => yOf(n.step)), yOf, t, mid, accState });
        }

        // beams: decide groups, unify directions
        const groups = beamGroups(geo, m);
        for (const g of groups) {
          if (g.length < 2) continue;
          let dir = g[0].voiceDir;
          if (!dir) {
            let s = 0; for (const G of g) for (const st2 of G.steps) s += st2 - G.mid;
            dir = s > 0 ? 'down' : 'up';
          }
          g.forEach(G => { G.dir = dir; G.beamed = g; });
        }

        // draw notes
        for (const G of geo) {
          if (G.rest) continue;
          drawEvent(parts, G, { kAlt, accState: G.accState, showNames, m, st, out, si, tiesTodo });
        }
        // beams
        for (const g of groups) if (g.length >= 2) drawBeam(parts, g);
        // flags + stems for unbeamed
        for (const G of geo) if (!G.rest && !G.beamed) drawStem(parts, G, null);
        // triplet marks
        drawTriplets(parts, geo, t);
      });

      // barlines
      const bx = mx + mw;
      const isFinal = m === song.measures[song.measures.length - 1];
      staves.forEach((st, i) => {
        const t = staffTop[i];
        const connect = st.brace && staves[i + 1] && staves[i + 1].brace;
        const y2 = connect ? staffTop[i + 1] : t + STAFF_H;
        if (m.repeatStart) {
          parts.push(`<line class="bar thick" x1="${f1(mx + 2)}" y1="${t}" x2="${f1(mx + 2)}" y2="${y2}"/>`);
          parts.push(`<line class="bar" x1="${f1(mx + 7)}" y1="${t}" x2="${f1(mx + 7)}" y2="${y2}"/>`);
          parts.push(`<circle class="dot" cx="${f1(mx + 11.5)}" cy="${t + 15}" r="1.9"/><circle class="dot" cx="${f1(mx + 11.5)}" cy="${t + 25}" r="1.9"/>`);
        }
        if (m.repeatEnd || isFinal) {
          if (m.repeatEnd) parts.push(`<circle class="dot" cx="${f1(bx - 11.5)}" cy="${t + 15}" r="1.9"/><circle class="dot" cx="${f1(bx - 11.5)}" cy="${t + 25}" r="1.9"/>`);
          parts.push(`<line class="bar" x1="${f1(bx - 7)}" y1="${t}" x2="${f1(bx - 7)}" y2="${y2}"/>`);
          parts.push(`<line class="bar thick" x1="${f1(bx - 2)}" y1="${t}" x2="${f1(bx - 2)}" y2="${y2}"/>`);
        } else {
          parts.push(`<line class="bar" x1="${f1(bx)}" y1="${t}" x2="${f1(bx)}" y2="${y2}"/>`);
        }
      });
      x = bx;
    }
    sys.xEnd = x;
  });

  // ---------- ties (need all heads) ----------
  const printedNext = new Map(song.measures.map((m, i) => [m.n, song.measures[i + 1] && song.measures[i + 1].n]));
  for (const tie of tiesTodo) {
    const nextN = printedNext.get(tie.n);
    const target = out.heads.find(h => h.hand === tie.hand && h.midi === tie.midi && (
      (h.n === tie.n && Math.abs(h.start - tie.end) < EPS) || (h.n === nextN && h.start < EPS && Math.abs(tie.end - tie.len) < EPS)));
    const up = tie.dir === 'down';           // tie curves away from the stem
    const y0 = tie.y + (up ? -6 : 6);
    const parts = sysParts[tie.sys];
    const x1 = tie.x + 7;
    if (target && target.sys === tie.sys) {
      const x2 = target.x - 7;
      parts.push(tiePath(x1, x2, y0, up));
    } else {
      parts.push(tiePath(x1, systems[tie.sys].xEnd - 2, y0, up));
      if (target) sysParts[target.sys].push(tiePath(target.x - 22, target.x - 7, target.y + (up ? -6 : 6), up));
    }
  }

  systems.forEach((sys, si) => {
    const div = document.createElement('div');
    div.className = 'system';
    div.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${f1(sys.xEnd + 6)}" height="${sysH}" viewBox="0 0 ${f1(sys.xEnd + 6)} ${sysH}">${sysParts[si].join('')}</svg>`;
    container.appendChild(div);
    out.systems.push(div);
  });
  return out;
}

// ---------------------------------------------------------------------------

// F clef drawn as a path (font glyphs sit at different heights per font):
// the head and the two dots sit on/around the F3 line, the 2nd line from the top.
function bassClef(x, t) {
  const f = t + S;   // F line
  return `<g class="fclef">` +
    `<path d="M${x + 1},${f} C${x},${t - 2} ${x + 15},${t - 3} ${x + 19},${t + 6} C${x + 22},${t + 16} ${x + 13},${t + 28} ${x},${t + 34} ` +
    `C${x + 10},${t + 26} ${x + 16},${t + 16} ${x + 14},${t + 7} C${x + 12},${t + 1} ${x + 5},${t + 1} ${x + 4},${f - 2} Z"/>` +
    `<circle cx="${x + 4}" cy="${f}" r="3.4"/>` +
    `<circle cx="${x + 26}" cy="${f - 5}" r="1.9"/><circle cx="${x + 26}" cy="${f + 5}" r="1.9"/></g>`;
}

// G clef drawn as a path: the spiral curls around the G4 line (2nd line from the bottom),
// the loop reaches above the staff and the tail hangs below it.
function trebleClef(x, t) {
  // Engraving standard (SMuFL/Bravura): the G clef is ~7 staff spaces tall: it reaches ~1.4 spaces
  // above the top line and ~1.6 below the bottom line, and its spiral circles the G line.
  // Our outline is 1500 font units tall -> 70 px / 1500 = 0.0467 px per unit (S = 10 px).
  const s = 0.0467;
  const gLineY = t + 3 * S;            // G4 line
  return `<path class="gclef" transform="translate(${f1(x - GCLEF.x0 * s)},${f1(gLineY + GCLEF.gLine * s)}) scale(${s},${-s})" d="${GCLEF.d}"/>`;
}

function timeSig(parts, x, t, ts) {
  parts.push(`<text class="tsig" x="${x + 8}" y="${t + S + 1}">${ts[0]}</text><text class="tsig" x="${x + 8}" y="${t + 3 * S + 1}">${ts[1]}</text>`);
}

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function tiePath(x1, x2, y, up) {
  if (x2 - x1 < 6) x2 = x1 + 6;
  const h = Math.min(10, 4 + (x2 - x1) * 0.08) * (up ? -1 : 1);
  return `<path class="tie" d="M${f1(x1)},${f1(y)} Q${f1((x1 + x2) / 2)},${f1(y + h * 1.6)} ${f1(x2)},${f1(y)} Q${f1((x1 + x2) / 2)},${f1(y + h * 1.25)} ${f1(x1)},${f1(y)}Z"/>`;
}

function restGlyph(x, t, base, shift) {
  const off = shift * S;
  x = f1(x);
  switch (base) {
    case 1: return `<rect class="restg" x="${x - 6}" y="${t + S + off}" width="12" height="5"/>`;
    case 2: return `<rect class="restg" x="${x - 6}" y="${t + 2 * S - 5 + off}" width="12" height="5"/>`;
    case 4: {
      const y = t + 9 + off;
      return `<path class="restg" d="M${x - 2},${y} l6,7.5 c-3,2.5 -4,5 -1,8.5 l2,3 c-4,-2 -8,-1 -5,4.5 c-6,-3 -6,-8 0,-8.5 l-5,-6.5 c3,-3 4,-5 1,-9z"/>`;
    }
    default: {
      const n = base >= 16 ? 2 : 1;
      const y = t + 13 + off;
      let d = '';
      for (let i = 0; i < n; i++) {
        const yy = y + i * 8;
        d += `<circle class="restg" cx="${x - 3 - i * 2}" cy="${yy}" r="2.6"/><path class="restl" d="M${x - 3 - i * 2},${yy + 2} q4,1 6,-3"/>`;
      }
      d += `<line class="restl" x1="${x + 3}" y1="${y - 1}" x2="${x - 3 - n * 2}" y2="${y + 14 + n * 6}"/>`;
      return d;
    }
  }
}

function beamGroups(geo, m) {
  const groups = [];
  const byVoice = {};
  for (const G of geo) (byVoice[G.p] = byVoice[G.p] || []).push(G);
  for (const list of Object.values(byVoice)) {
    // chunk keys: half-bar for plain eighths, beat when 16ths/triplets are involved
    const chunk2 = G => Math.floor(G.e.start / 2 + EPS);
    const has16 = new Set(list.filter(G => G.e.base >= 16 || G.e.triplet).map(chunk2));
    const key = G => has16.has(chunk2(G)) ? 'b' + Math.floor(G.e.start + EPS) : 'h' + chunk2(G);
    let cur = null, curKey = null;
    for (const G of list) {
      const beamable = !G.rest && G.e.base >= 8;
      if (!beamable) { cur = null; continue; }
      const k = key(G);
      if (!cur || k !== curKey) { cur = []; curKey = k; groups.push(cur); }
      cur.push(G);
    }
  }
  return groups;
}

function headLayout(G) {
  // returns per-note x offsets (seconds go on the other side of the stem)
  const n = G.e.notes.length;
  const dx = new Array(n).fill(0);
  if (G.dir === 'up') {
    for (let i = 1; i < n; i++) if (G.steps[i] - G.steps[i - 1] === 1 && dx[i - 1] === 0) dx[i] = 2 * HEAD_DX - 0.6;
  } else {
    for (let i = n - 2; i >= 0; i--) if (G.steps[i + 1] - G.steps[i] === 1 && dx[i + 1] === 0) dx[i] = -(2 * HEAD_DX - 0.6);
  }
  return dx;
}

function drawEvent(parts, G, ctx) {
  const { e, x, ys, t } = G;
  const bottomY = t + STAFF_H;
  const dx = headLayout(G);
  G.dx = dx;
  const inner = [];
  // ledger lines
  const top = t;
  const lmin = Math.min(...dx) - HEAD_DX - 4, lmax = Math.max(...dx) + HEAD_DX + 4;
  for (let yy = top - S; yy >= Math.min(...ys) - 0.1; yy -= S) inner.push(`<line class="ledger" x1="${f1(x + lmin)}" y1="${yy}" x2="${f1(x + lmax)}" y2="${yy}"/>`);
  for (let yy = bottomY + S; yy <= Math.max(...ys) + 0.1; yy += S) inner.push(`<line class="ledger" x1="${f1(x + lmin)}" y1="${yy}" x2="${f1(x + lmax)}" y2="${yy}"/>`);
  // accidentals (key + measure state)
  let col = 0, lastAccStep = null;
  for (let i = e.notes.length - 1; i >= 0; i--) {
    const n = e.notes[i];
    const k = n.letter + n.oct;
    const current = k in ctx.accState ? ctx.accState[k] : (ctx.kAlt[n.letter] || 0);
    if (n.alter !== current || n.acc === 'n') {
      if (lastAccStep !== null && lastAccStep - n.step < 6) col++; else col = 0;
      lastAccStep = n.step;
      const ax = x + Math.min(...dx) - HEAD_DX - 9 - col * 10;
      inner.push(`<text class="acc" x="${f1(ax)}" y="${f1(ys[i])}">${ACC_GLYPH[n.alter]}</text>`);
      ctx.accState[k] = n.alter;
    }
  }
  // heads
  const hollow = e.base <= 2;
  const dotX = x + Math.max(...dx) + HEAD_DX + 4;
  e.notes.forEach((n, i) => {
    const cx = x + dx[i];
    inner.push(`<ellipse class="head ${hollow ? 'hollow' : 'filled'}" id="hd-${ctx.m.n}-${G.p}-${G.ei}-${i}" cx="${f1(cx)}" cy="${f1(ys[i])}" rx="${HEAD_DX + (hollow ? 0 : 0.2)}" ry="${hollow ? 3.9 : 4.1}" transform="rotate(-20 ${f1(cx)} ${f1(ys[i])})"/>`);
    for (let d = 0; d < e.dots; d++) {
      const onLine = (n.step - BOTTOM_STEP[ctx.st.clef]) % 2 === 0;
      inner.push(`<circle class="dotn" cx="${f1(dotX + d * 5)}" cy="${f1(ys[i] - (onLine ? S / 2 : 0))}" r="1.7"/>`);
    }
    if (ctx.showNames) inner.push(`<text class="nname" x="${f1(cx + HEAD_DX + 2 + (e.dots ? 7 : 0))}" y="${f1(ys[i] + 3)}">${spelledName(n)}</text>`);
    ctx.out.heads.push({ hand: G.p.replace('2', ''), midi: n.midi, n: ctx.m.n, start: e.start, x: cx, y: ys[i], sys: ctx.si });
    if (n.tie) ctx.tiesTodo.push({ hand: G.p.replace('2', ''), midi: n.midi, n: ctx.m.n, end: e.start + e.dur, len: ctx.m.len, x: cx, y: ys[i], dir: G.dir, sys: ctx.si });
  });
  G.inner = inner;
  G.parts = parts;
  G.pos = parts.length;
  parts.push(null);                   // placeholder, filled by drawStem / drawBeam
}

function stemGeom(G) {
  const up = G.dir === 'up';
  const sx = G.x + (up ? HEAD_DX - 0.6 : -HEAD_DX + 0.6);
  const yFar = up ? Math.max(...G.ys) : Math.min(...G.ys);
  const yNear = up ? Math.min(...G.ys) : Math.max(...G.ys);
  const midY = G.t + 2 * S;
  let tip = up ? yNear - STEM : yNear + STEM;
  if (up && tip > midY) tip = midY;
  if (!up && tip < midY) tip = midY;
  return { sx, yFar, tip, up };
}

function drawStem(parts, G, beamTip) {
  const { e } = G;
  const inner = G.inner;
  if (e.base > 1) {
    const g = stemGeom(G);
    const tip = beamTip ?? g.tip;
    inner.push(`<line class="stem" x1="${f1(g.sx)}" y1="${f1(g.yFar)}" x2="${f1(g.sx)}" y2="${f1(tip)}"/>`);
    if (beamTip == null && e.base >= 8) {
      const nflags = e.base >= 32 ? 3 : e.base >= 16 ? 2 : 1;
      for (let i = 0; i < nflags; i++) {
        const ty = g.up ? tip + i * 7 : tip - i * 7;
        const s = g.up ? 1 : -1;
        inner.push(`<path class="flag" d="M${f1(g.sx)},${f1(ty)} C${f1(g.sx + 1)},${f1(ty + 7 * s)} ${f1(g.sx + 10)},${f1(ty + 9 * s)} ${f1(g.sx + 7)},${f1(ty + 19 * s)} C${f1(g.sx + 8)},${f1(ty + 12 * s)} ${f1(g.sx + 4)},${f1(ty + 10 * s)} ${f1(g.sx)},${f1(ty + 7 * s)}Z"/>`);
      }
    }
  }
  G.parts[G.pos] = `<g class="ev" id="${G.id}" data-n="${G.id.split('-')[1]}" data-x="${f1(G.x)}">${inner.join('')}</g>`;
}

function drawBeam(parts, g) {
  const geoms = g.map(stemGeom);
  const up = geoms[0].up;
  const x0 = geoms[0].sx, x1 = geoms[geoms.length - 1].sx;
  let slope = x1 > x0 ? (geoms[geoms.length - 1].tip - geoms[0].tip) / (x1 - x0) : 0;
  slope = Math.max(-0.12, Math.min(0.12, slope * 0.5));
  let y0 = geoms[0].tip;
  // make every stem long enough
  g.forEach((G, i) => {
    const by = y0 + slope * (geoms[i].sx - x0);
    const near = up ? Math.min(...G.ys) : Math.max(...G.ys);
    const minLen = 27;
    if (up && by > near - minLen) y0 -= by - (near - minLen);
    if (!up && by < near + minLen) y0 += (near + minLen) - by;
  });
  const by = xx => y0 + slope * (xx - x0);
  g.forEach((G, i) => drawStem(parts, G, by(geoms[i].sx)));
  const th = 4.6, s = up ? 1 : -1;
  parts.push(`<path class="beam" d="M${f1(x0)},${f1(by(x0))} L${f1(x1)},${f1(by(x1))} L${f1(x1)},${f1(by(x1) + th * s)} L${f1(x0)},${f1(by(x0) + th * s)}Z"/>`);
  // secondary beams for 16ths
  for (let i = 0; i < g.length; i++) {
    if (g[i].e.base < 16) continue;
    const off = 7.5 * s;
    const xa = geoms[i].sx;
    if (i + 1 < g.length && g[i + 1].e.base >= 16) {
      const xb = geoms[i + 1].sx;
      parts.push(`<path class="beam" d="M${f1(xa)},${f1(by(xa) + off)} L${f1(xb)},${f1(by(xb) + off)} L${f1(xb)},${f1(by(xb) + off + th * s)} L${f1(xa)},${f1(by(xa) + off + th * s)}Z"/>`);
    } else if (!(i > 0 && g[i - 1].e.base >= 16)) {
      const xb = i + 1 < g.length ? xa + 8 : xa - 8;
      parts.push(`<path class="beam" d="M${f1(xa)},${f1(by(xa) + off)} L${f1(xb)},${f1(by(xb) + off)} L${f1(xb)},${f1(by(xb) + off + th * s)} L${f1(xa)},${f1(by(xa) + off + th * s)}Z"/>`);
    }
  }
  g.beamY = by;
  g.up = up;
}

function drawTriplets(parts, geo, t) {
  const byVoice = {};
  for (const G of geo) (byVoice[G.p] = byVoice[G.p] || []).push(G);
  for (const list of Object.values(byVoice)) {
    let run = [], sum = 0, unit = 0;
    for (const G of list) {
      if (!G.e.triplet) { run = []; sum = 0; continue; }
      if (!run.length) unit = { 1: 8, 2: 4, 4: 2, 8: 1, 16: 0.5, 32: 0.25 }[G.e.base];
      run.push(G); sum += G.e.dur;
      if (sum >= unit - EPS) {
        const xs = run.map(r => r.x);
        const notes = run.filter(r => !r.rest);
        const down = notes.length && notes.every(r => r.dir === 'down');
        let yy;
        if (down) {
          yy = Math.max(t + 4 * S + 14, ...notes.map(r => Math.max(...r.ys) + 40));
        } else {
          yy = Math.min(t - 8, ...notes.map(r => Math.min(...r.ys) - 40));
        }
        const xa = Math.min(...xs) - 4, xb = Math.max(...xs) + 8, xm = (xa + xb) / 2;
        const beamed = notes.length === run.length && run[0].beamed && run.every(r => r.beamed === run[0].beamed);
        if (!beamed) {
          const h = down ? -5 : 5;
          parts.push(`<path class="tbracket" d="M${f1(xa)},${f1(yy + h)} V${f1(yy)} H${f1(xm - 6)} M${f1(xm + 6)},${f1(yy)} H${f1(xb)} V${f1(yy + h)}"/>`);
        }
        parts.push(`<text class="tnum" x="${f1(xm)}" y="${f1(yy + 4)}">3</text>`);
        run = []; sum = 0;
      }
    }
  }
}

// A "ghost" notehead for the key the user actually played (wrong note), drawn on a staff.
const NAT = [0, 2, 4, 5, 7, 9, 11];
export function spellMidi(midi, fifths = 0) {
  const kAlt = keyAlters(fifths), pc = ((midi % 12) + 12) % 12;
  let L = -1, alter = 0;
  for (let i = 0; i < 7; i++) { const a = kAlt['CDEFGAB'[i]] || 0; if ((NAT[i] + a + 12) % 12 === pc) { L = i; alter = a; } }
  if (L < 0) for (let i = 0; i < 7; i++) if (NAT[i] === pc) { L = i; alter = 0; }
  if (L < 0) {
    // black keys: usual names (C# Eb F# G# Bb) in plain keys, else follow the key signature
    const sharp = fifths >= 2 ? true : fifths <= -2 ? false : [1, 6, 8].includes(pc);
    for (let i = 0; i < 7; i++) if ((NAT[i] + (sharp ? 1 : -1) + 12) % 12 === pc) { L = i; alter = sharp ? 1 : -1; }
  }
  const oct = Math.floor((midi - alter - NAT[L]) / 12) - 1;
  const keyAlter = kAlt['CDEFGAB'[L]] || 0;
  return { L, alter, oct, step: oct * 7 + L, keyAlter,
    name: 'CDEFGAB'[L] + ({ 1: '♯', '-1': '♭' }[alter] || '') + oct };
}

export function ghostChordSVG({ x, top, clef, midis, fifths }) {
  const bottomY = top + STAFF_H;
  const ns = [...new Set(midis)].sort((a, b) => a - b).map(m => spellMidi(m, fifths))
    .map(sp => ({ ...sp, y: bottomY - (sp.step - BOTTOM_STEP[clef]) * S / 2 }));
  // seconds side by side, like a written chord
  ns.forEach((n, i) => { n.dx = i && n.step - ns[i - 1].step <= 1 && !ns[i - 1].dx ? 2 * HEAD_DX - 0.6 : 0; });
  const out = [];
  const minY = Math.min(...ns.map(n => n.y)), maxY = Math.max(...ns.map(n => n.y));
  const lx1 = f1(x - HEAD_DX - 4), lx2 = f1(x + Math.max(...ns.map(n => n.dx)) + HEAD_DX + 4);
  for (let yy = top - S; yy >= minY - 0.1; yy -= S) out.push(`<line x1="${lx1}" y1="${yy}" x2="${lx2}" y2="${yy}"/>`);
  for (let yy = bottomY + S; yy <= maxY + 0.1; yy += S) out.push(`<line x1="${lx1}" y1="${yy}" x2="${lx2}" y2="${yy}"/>`);
  let col = 0, lastAcc = null;
  for (let i = ns.length - 1; i >= 0; i--) {
    const n = ns[i];
    if (n.alter === n.keyAlter) continue;
    col = lastAcc !== null && lastAcc - n.step < 6 ? col + 1 : 0;
    lastAcc = n.step;
    out.push(`<text class="gacc" x="${f1(x - HEAD_DX - 9 - col * 10)}" y="${f1(n.y)}">${ACC_GLYPH[n.alter]}</text>`);
  }
  const labelX0 = x + Math.max(...ns.map(n => n.dx)) + HEAD_DX + 3;
  let prevY = null, shift = 0;
  ns.forEach(n => {
    out.push(`<ellipse cx="${f1(x + n.dx)}" cy="${f1(n.y)}" rx="${HEAD_DX + 0.2}" ry="4.1" transform="rotate(-20 ${f1(x + n.dx)} ${f1(n.y)})"/>`);
    shift = prevY !== null && prevY - n.y < 10 ? shift + 1 : 0;     // close labels: put the next one further right
    prevY = n.y;
    out.push(`<text class="gname" x="${f1(labelX0 + shift * 22)}" y="${f1(n.y + 3.5)}">${n.name}</text>`);
  });
  return { svg: `<g class="ghost">${out.join('')}</g>`, names: ns.map(n => n.name) };
}

// staff step (C4 = 28) under a y position on a staff
export function stepAtY(staff, y) {
  return BOTTOM_STEP[staff.clef] + Math.round((staff.top + STAFF_H - y) / (S / 2));
}

// One marked note (edit preview): spelled pitch at a staff step.
export function noteMarkSVG({ x, top, clef, step, alter, showAcc, name, cls = 'ghost preview' }) {
  const bottomY = top + STAFF_H;
  const y = bottomY - (step - BOTTOM_STEP[clef]) * S / 2;
  const out = [];
  for (let yy = top - S; yy >= y - 0.1; yy -= S) out.push(`<line x1="${f1(x - HEAD_DX - 4)}" y1="${yy}" x2="${f1(x + HEAD_DX + 4)}" y2="${yy}"/>`);
  for (let yy = bottomY + S; yy <= y + 0.1; yy += S) out.push(`<line x1="${f1(x - HEAD_DX - 4)}" y1="${yy}" x2="${f1(x + HEAD_DX + 4)}" y2="${yy}"/>`);
  if (showAcc) out.push(`<text class="gacc" x="${f1(x - HEAD_DX - 9)}" y="${f1(y)}">${ACC_GLYPH[alter]}</text>`);
  out.push(`<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${HEAD_DX + 0.2}" ry="4.1" transform="rotate(-20 ${f1(x)} ${f1(y)})"/>`);
  if (name) out.push(`<text class="gname" x="${f1(x + HEAD_DX + 3)}" y="${f1(y + 3.5)}">${name}</text>`);
  return `<g class="${cls}">${out.join('')}</g>`;
}

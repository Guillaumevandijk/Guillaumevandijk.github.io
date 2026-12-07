// Parsing of the song format (see docs/SONG_FORMAT.md) and building of the
// playing timeline (absolute times, ties resolved, practice steps).

export const PARTS = ['melody', 'rh', 'rh2', 'lh', 'lh2'];
export const HAND_OF = { melody: 'melody', rh: 'rh', rh2: 'rh', lh: 'lh', lh2: 'lh' };

const BASE = { '1': 4, '2': 2, '4': 1, '8': 0.5, '16': 0.25, '32': 0.125 };
const LETTER_STEP = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const LETTER_SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ALTER = { '#': 1, '##': 2, b: -1, bb: -2, n: 0 };
const EPS = 1e-6;

export function parsePitch(s) {
  const m = /^([A-G])(##|bb|#|b|n)?(-?\d)(~?)$/.exec(s);
  if (!m) throw new Error(`bad pitch "${s}"`);
  const letter = m[1], acc = m[2] || null, oct = +m[3];
  const alter = acc ? ALTER[acc] : 0;
  return {
    letter, oct, alter, acc,
    step: oct * 7 + LETTER_STEP[letter],
    midi: 12 * (oct + 1) + LETTER_SEMI[letter] + alter,
    tie: m[4] === '~',
  };
}

export function parseDur(d) {
  const m = /^(1|2|4|8|16|32)(\.{0,2})(t?)$/.exec(d);
  if (!m) throw new Error(`bad duration "/${d}"`);
  let v = BASE[m[1]], add = v;
  for (let i = 0; i < m[2].length; i++) { add /= 2; v += add; }
  if (m[3]) v *= 2 / 3;
  return { dur: v, base: +m[1], dots: m[2].length, triplet: !!m[3] };
}

export function parseVoice(str) {
  const events = [];
  if (!str || !str.trim()) return events;
  let t = 0;
  for (const raw of str.match(/\[[^\]]*\]\S*|\S+/g)) {
    const tok = raw;
    let tieAll = false;
    const slash = tok.lastIndexOf('/');
    if (slash < 0) throw new Error(`missing duration in "${raw}"`);
    let head = tok.slice(0, slash), d = tok.slice(slash + 1);
    if (d.endsWith('~')) { tieAll = true; d = d.slice(0, -1); }
    const dd = parseDur(d);
    const ev = { start: t, ...dd, rest: false, notes: [] };
    if (head === 'r') ev.rest = true;
    else {
      const names = head.startsWith('[') ? head.slice(1, -1).trim().split(/\s+/) : [head];
      ev.notes = names.map(parsePitch);
      if (tieAll) ev.notes.forEach(n => (n.tie = true));
      ev.notes.sort((a, b) => a.step - b.step);
    }
    events.push(ev);
    t += dd.dur;
  }
  return events;
}

export function barLength(time) { return time[0] * 4 / time[1]; }

// Turn the raw JSON into a model with parsed voices, warnings and measure lookups.
export function loadSong(json) {
  const song = { ...json, warnings: [] };
  let time = json.time || [4, 4];
  song.measures = json.measures.map(raw => {
    const m = { ...raw };
    if (raw.time) time = raw.time;
    m.timeSig = time;
    m.len = barLength(time);
    m.voices = {};
    for (const p of PARTS) {
      try {
        m.voices[p] = parseVoice(raw[p]);
      } catch (e) {
        song.warnings.push(`m${m.n} ${p}: ${e.message}`);
        m.voices[p] = [];
      }
      const ev = m.voices[p];
      if (ev.length) {
        const end = ev[ev.length - 1].start + ev[ev.length - 1].dur;
        if (Math.abs(end - m.len) > EPS) song.warnings.push(`m${m.n} ${p}: ${+end.toFixed(3)} beats, bar needs ${m.len}`);
      }
    }
    m.chordList = (raw.chords || '').trim().split(/\s+/).filter(Boolean).map(c => {
      const [name, at] = c.split('@');
      return { name, at: at ? +at : 0 };
    });
    return m;
  });
  song.byN = new Map(song.measures.map(m => [m.n, m]));
  song.order = (json.order && json.order.length ? json.order : song.measures.map(m => m.n)).filter(n => song.byN.has(n));
  const all = [];
  for (const m of song.measures) for (const p of PARTS) for (const e of m.voices[p]) for (const n of e.notes) all.push(n.midi);
  song.range = all.length ? [Math.min(...all), Math.max(...all)] : [48, 84];
  song.hasPart = p => song.measures.some(m => m.voices[p].length);
  return song;
}

// Absolute timeline for a list of measure numbers (playing order).
// Returns { notes, measures:[{n, k, t, len}], total }
export function buildTimeline(song, order) {
  const notes = [];
  const measures = [];
  let T = 0;
  order.forEach((n, k) => {
    const m = song.byN.get(n);
    measures.push({ n, k, t: T, len: m.len });
    for (const p of PARTS) {
      m.voices[p].forEach((e, ei) => {
        if (e.rest) return;
        e.notes.forEach((nt, ni) => {
          notes.push({ hand: HAND_OF[p], part: p, midi: nt.midi, start: T + e.start, dur: e.dur, tie: nt.tie, n, k, ei, ni });
        });
      });
    }
    T += m.len;
  });
  // resolve ties: a tied note continues into the next note of the same hand + pitch that starts where it ends
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const byKey = new Map();
  for (const x of notes) {
    const key = x.hand + ':' + x.midi;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(x);
  }
  for (const list of byKey.values()) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a.tie || a.cont) continue;
      let cur = a;
      while (cur.tie) {
        const end = cur.start + cur.dur;
        const nxt = list.find(b => b !== cur && Math.abs(b.start - end) < EPS);
        if (!nxt) break;
        nxt.cont = true;
        nxt.head = a;
        a.fullDur = (a.fullDur || a.dur) + nxt.dur;
        cur = nxt;
      }
    }
  }
  for (const x of notes) if (!x.fullDur) x.fullDur = x.dur;
  return { notes, measures, total: T };
}

// Practice steps: every moment where at least one new note of the chosen hands is struck.
export function buildSteps(timeline, hands) {
  const map = new Map();
  for (const x of timeline.notes) {
    if (x.cont || !hands.includes(x.hand)) continue;
    const key = Math.round(x.start * 1e4);
    if (!map.has(key)) map.set(key, { t: x.start, k: x.k, n: x.n, notes: [] });
    map.get(key).notes.push(x);
  }
  const steps = [...map.values()].sort((a, b) => a.t - b.t);
  for (const s of steps) {
    s.midis = [...new Set(s.notes.map(x => x.midi))];
    s.refs = [...new Set(s.notes.map(x => `${x.n}-${x.part}-${x.ei}`))];
  }
  return steps;
}

const NAMES_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function midiName(m, withOct = true) {
  return NAMES_SHARP[m % 12] + (withOct ? Math.floor(m / 12) - 1 : '');
}
export function spelledName(note) {
  const acc = { 1: '♯', 2: '𝄪', '-1': '♭', '-2': '𝄫', 0: '' }[note.alter];
  return note.letter + acc;
}

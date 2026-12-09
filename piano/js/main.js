import { loadSong, buildTimeline, buildSteps, parseVoice, parsePitch, parseDur, midiName, PARTS } from './notation.js';
import { renderScore, ghostChordSVG, stepAtY, noteMarkSVG, keyAlters } from './render.js';
import { playNote, audio } from './audio.js';
import { Piano } from './piano.js';
import { backend } from './backend.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const HANDS = { melody: ['melody'], rh: ['rh'], lh: ['lh'], both: ['rh', 'lh'] };

const st = {
  slug: null, raw: null, song: null, score: null,
  mode: 'practice', hand: 'rh', view: 'all',
  tempo: 66, from: null, to: null, loop: false,
  segOrder: [], timeline: null, steps: [], i: 0,
  pressed: new Set(), mistakes: 0, startedAt: null,
  playing: null, editN: null,
};

const store = {
  get(k, d) { try { const v = localStorage.getItem('smt:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('smt:' + k, JSON.stringify(v)); },
};

// ---------------------------------------------------------------- piano
const piano = new Piano($('#piano'), { onPress: onKey });
piano.onMidiDevices = names => {
  const el = $('#midiInfo');
  if (names === null) el.textContent = 'MIDI is not available in this browser (blocked or not supported) — open http://localhost:8765 in Chrome or Edge to use a MIDI keyboard. Clicking keys and the computer keyboard (A W S E D F …) still work.';
  else if (names.length) el.textContent = `🎹 MIDI keyboard connected: ${names.join(', ')} — just play! You can also click keys or use A W S E D F … on your computer keyboard.`;
  else el.textContent = 'No MIDI keyboard found — plug it in (USB) and it is picked up automatically. Meanwhile: click keys or use your computer keyboard (A W S E D F T G Y H U J K = C…C, Z/X octave).';
};
piano.onOctave = c => setStatus(`Computer keyboard: A = ${midiName(c)}`);

// phones: one-octave keyboard (big keys), options behind the ☰ menu, any octave counts
const phoneMQ = matchMedia('(max-width: 700px)');
// keyboard on a phone: '1 octave', '2 octaves' (the octaves of the hand you play) or all keys to swipe through
function applyKeyboard() {
  if (!phoneMQ.matches) return piano.setMode('full');
  const kb = store.get('kb', 'oct1');
  const low = st.hand === 'lh' || st.hand === 'both';
  if (kb.startsWith('swipe')) piano.setMode('swipe', { keysPerScreen: +kb.slice(5) });
  else piano.setMode(kb, { octBase: low ? 48 : 60 });
}
applyKeyboard();
const anyOctave = () => piano.compact || $('#anyOctChk').checked;
function syncOctaveUI() {
  const c = $('#anyOctChk');
  c.disabled = piano.compact;
  c.checked = piano.compact || store.get('anyOct', false);
}
// phones: scrolling down through the music slides the options away, scrolling up brings them back
let quietUntil = 0;
function bar(on) {
  if (document.body.classList.contains('hidebar') === on) return;
  document.body.classList.toggle('hidebar', on);
  quietUntil = performance.now() + 350;      // the music area changes size: ignore the scroll that causes
}
// phones: once you start playing (Play, or the first key in Practice) the options go away, as if you scrolled
function hideTop() {
  if (!musicScrolls()) return;
  if (document.body.classList.contains('menu-open')) { document.body.classList.remove('menu-open'); $('#menuBtn').textContent = '☰'; }
  bar(true);
}
{
  let lastY = 0;
  const sw = document.querySelector('#scoreWrap');
  sw.addEventListener('scroll', () => {
    const y = sw.scrollTop, dy = y - lastY;
    lastY = y;
    if (!musicScrolls() || document.body.classList.contains('menu-open') || performance.now() < quietUntil) return;
    if (y < 30) bar(false);
    else if (dy > 6) bar(true);
    else if (dy < -10) bar(false);
  }, { passive: true });
}
phoneMQ.addEventListener('change', e => {
  applyKeyboard();
  syncOctaveUI();
  if (st.mode === 'practice' && st.steps.length) showTarget();
});

// ---------------------------------------------------------------- loading
async function init() {
  st.view = store.get('view', 'all');
  st.hand = store.get('hand', 'rh');
  applyKeyboard();
  $('#viewSel').value = st.view;
  $('#handSel').value = st.hand;
  $('#namesChk').checked = store.get('names', false);
  $('#labelSel').value = store.get('labels', 'c');
  $('#hintChk').checked = store.get('hint', true);
  $('#accChk').checked = store.get('acc', true);
  $('#keySoundChk').checked = store.get('keySound', true);
  syncOctaveUI();
  setPianoVisible(store.get('pianoVisible', true));
  piano.setLabels($('#labelSel').value);
  bindUI();
  await backend.ready();
  const songs = await backend.listSongs();
  const sel = $('#songSel');
  sel.innerHTML = songs.map(s => `<option value="${s.slug}">${s.title}${s.artist ? ' — ' + s.artist : ''}</option>`).join('');
  if (!songs.length) { setStatus('No songs yet. Send photos of sheet music to Claude to add one.'); return; }
  const last = store.get('song', songs[0].slug);
  sel.value = songs.some(s => s.slug === last) ? last : songs[0].slug;
  await openSong(sel.value);
}

async function openSong(slug) {
  stopPlayback();
  st.slug = slug;
  store.set('song', slug);
  st.raw = await backend.getSong(slug);
  $('#edSave').hidden = !backend.canSave(slug);
  st.tempo = store.get(`tempo:${slug}`, st.raw.tempo || 80);
  $('#tempoIn').value = st.tempo;
  $('#tempoOut').textContent = st.tempo + ' bpm';
  const r = store.get(`range:${slug}`, null);
  st.from = r ? r[0] : null; st.to = r ? r[1] : null;
  rebuildModel();
  const saved = store.get(`pos:${slug}:${st.hand}`, 0);
  st.i = Math.min(saved, Math.max(0, st.steps.length - 1));
  enterMode(st.mode);
}

function rebuildModel() {
  st.song = loadSong(st.raw);
  const w = $('#warn');
  if (st.song.warnings.length) { w.hidden = false; w.textContent = '⚠ Song file problems:\n' + st.song.warnings.join('\n'); }
  else w.hidden = true;
  if (st.song.notes) $('#songSel').title = st.song.notes;
  piano.build(st.song.range[0], st.song.range[1]);
  fixView();
  draw();
  rebuildTimeline();
}

function fixView() {
  // make sure the part we practise is visible
  const needMelody = st.hand === 'melody', needPiano = st.hand !== 'melody';
  if (needMelody && st.view === 'piano') st.view = 'all';
  if (needPiano && st.view === 'melody') st.view = 'all';
  if (!st.song.hasPart('melody') && st.view === 'melody') st.view = 'piano';
  $('#viewSel').value = st.view;
}

function draw() {
  const wrap = $('#score');
  const editorOpen = !$('#editor').hidden;
  st.score = renderScore(wrap, st.song, {
    view: st.view, showNames: $('#namesChk').checked,
    width: wrap.clientWidth - (editorOpen ? Math.min(560, innerWidth * 0.46) : 0),
  });
  if (editorOpen && st.editN != null) $$(`.mclick[data-n="${st.editN}"]`).forEach(r => r.classList.add('editing'));
  if (editorOpen) paintSelection();
}

function segmentOrder() {
  const order = st.song.order;
  let a = 0, b = order.length - 1;
  if (st.from) { const i = order.indexOf(st.from); if (i >= 0) a = i; }
  if (st.to) { const j = order.indexOf(st.to, a); if (j >= 0) b = j; }
  return order.slice(a, b + 1);
}

function rebuildTimeline() {
  st.segOrder = segmentOrder();
  st.timeline = buildTimeline(st.song, st.segOrder);
  st.steps = buildSteps(st.timeline, HANDS[st.hand]);
  if (st.i >= st.steps.length) st.i = 0;
  $('#fromIn').placeholder = st.song.measures[0].n;
  $('#toIn').placeholder = st.song.measures[st.song.measures.length - 1].n;
  $('#fromIn').value = st.from || '';
  $('#toIn').value = st.to || '';
}

// ---------------------------------------------------------------- highlighting
function clearMarks(cls) { $$('.' + cls).forEach(e => e.classList.remove(cls)); }

function markStep(step, cls, scroll = true) {
  if (!step) return;
  for (const r of step.refs) document.getElementById('ev-' + r)?.classList.add(cls);
  $$('.mclick.cur').forEach(e => e.classList.remove('cur'));
  $$(`.mclick[data-n="${step.n}"]`).forEach(e => e.classList.add('cur'));
  if (scroll) scrollToMeasure(step.n);
}

// Phones: the page itself does not scroll (Safari would hide its toolbar and paint over the piano);
// only the music area (#scoreWrap) scrolls. Computers: the page scrolls.
const musicScrolls = () => getComputedStyle($('#scoreWrap')).overflowY === 'auto';
function scrollMusicBy(dy, behavior) {
  (musicScrolls() ? $('#scoreWrap') : window).scrollBy({ top: dy, behavior });
}
function visibleBand() {      // screen y-range where the music can be seen
  if (musicScrolls()) { const r = $('#scoreWrap').getBoundingClientRect(); return { top: r.top + 6, bottom: r.bottom }; }
  return { top: Math.max(10, $('.sticky').getBoundingClientRect().bottom) + 6,
    bottom: innerHeight - (parseInt(getComputedStyle(document.body).paddingBottom) || 200) };
}

let lastSys = -1, holdScroll = false;
function scrollToMeasure(n) {
  const si = st.score.measureSystem.get(n);
  if (holdScroll) { lastSys = si; return; }
  if (si === undefined || si === lastSys) return;
  lastSys = si;
  const el = st.score.systems[si];
  const r = el.getBoundingClientRect();
  const { top: topSpace, bottom: bottomSpace } = visibleBand();
  if (r.top < topSpace || r.bottom > bottomSpace) scrollMusicBy(r.top - topSpace - 10, 'smooth');
}

function sectionOf(n) {
  let lab = '';
  for (const m of st.song.measures) { if (m.label) lab = m.label; if (m.n === n) break; }
  return lab;
}

// Re-layout (editor opens/closes, edits) without losing your place: bar n stays where it was on screen.
function keepBar(n, fn) {
  const rect = () => document.querySelector(`.mclick[data-n="${n}"]`)?.getBoundingClientRect();
  const before = n != null ? rect() : null;
  holdScroll = true;
  try { fn(); } finally { holdScroll = false; }
  const after = before && rect();
  if (after) scrollMusicBy(after.top - before.top, 'instant');
}

function setStatus(html) { $('#status').innerHTML = html; }

function setPianoVisible(on) {
  document.body.classList.toggle('nopiano', !on);
  $('#pianoBtn').textContent = on ? 'Hide keyboard ▾' : 'Show keyboard ▴';
  store.set('pianoVisible', on);
}

// ---------------------------------------------------------------- wrong note on the staff
function clearGhost() { $$('svg .ghost').forEach(g => g.remove()); }

// Wrong keys struck together (within CHORD_MS of each other) are shown together.
// Each goes on the staff where it belongs: middle C and up on the G-clef staff, below on the F-clef staff.
const CHORD_MS = 700;
let wrongNow = [], lastKeyAt = 0;

function staffFor(m, s) {
  const by = k => st.score.staffs.find(f => f.key === k);
  const high = st.hand === 'melody' ? by('melody') : by('treble') || by('melody');
  const low = by('bass');
  if (!low) return high;
  if (!high) return low;
  if (m > 60) return high;
  if (m < 60) return low;
  return s.notes.some(x => x.hand !== 'lh') ? high : low;      // middle C: the hand you are playing
}

function showGhosts(s) {
  clearGhost();
  const ev = s.refs.map(r => document.getElementById('ev-' + r)).find(Boolean);
  if (!ev) return [];
  const x = +ev.dataset.x + 18, svg = ev.ownerSVGElement;
  const groups = new Map();
  for (const m of wrongNow) { const f = staffFor(m, s); if (!f) continue; if (!groups.has(f)) groups.set(f, []); groups.get(f).push(m); }
  const names = [];
  for (const [f, ms] of groups) {
    const g = ghostChordSVG({ x, top: f.top, clef: f.clef, midis: ms, fifths: st.score.fifths });
    svg.insertAdjacentHTML('beforeend', g.svg);
    names.push(...g.names);
  }
  return names;
}

// ---------------------------------------------------------------- modes
function enterMode(mode) {
  stopPlayback();
  st.mode = mode;
  $$('#modeTabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  $$('.modebox').forEach(b => b.classList.toggle('on', b.dataset.for === mode));
  $('#floatPlay').hidden = mode !== 'listen';
  clearMarks('target'); clearMarks('playing'); clearMarks('hit'); clearGhost();
  piano.mark([], 'hint'); piano.mark([], 'playing');
  lastSys = -1;
  if (mode === 'practice') { st.pressed.clear(); st.mistakes = 0; st.startedAt = null; showTarget(); }
  if (mode === 'step') showTarget(false);
  if (mode === 'listen') {
    const s = st.steps[st.i];
    setStatus(`Press <b>Play</b> to hear ${st.segOrder.length} bars${s ? ` from bar ${s.n}` : ''}. Click any bar to start there.`);
    if (s) markStep(s, 'target');
  }
}

function showTarget(practice = true) {
  clearMarks('target'); clearMarks('hit'); clearGhost(); wrongNow = [];
  const s = st.steps[st.i];
  if (!s) { setStatus('Nothing to play for this part here. Pick another part or bar range.'); piano.mark([], 'hint'); return; }
  markStep(s, 'target');
  const hint = practice ? $('#hintChk').checked : true;
  piano.mark(hint ? s.midis.filter(m => !practice || !st.pressed.has(m)) : [], 'hint');
  piano.mark(practice ? [...st.pressed] : [], 'done');
  piano.scrollTo(s.midis);
  const what = s.midis.length > 1 ? `chord of ${s.midis.length} notes` : 'note';
  const sec = sectionOf(s.n);
  const prog = `<b>Bar ${s.n}</b>${sec ? ' · ' + sec : ''} · step ${st.i + 1}/${st.steps.length}`;
  if (practice) {
    const names = hint ? ' — ' + s.midis.map(m => midiName(m)).join(' + ') : '';
    setStatus(`${prog} · play the blue ${what}${names}${st.mistakes ? ` · <span class="bad">${st.mistakes} mistake${st.mistakes > 1 ? 's' : ''}</span>` : ''}`);
  } else {
    setStatus(`${prog} · ${s.midis.map(m => midiName(m)).join(' + ')}`);
  }
}

// ---------------------------------------------------------------- input
function onKey(m) {
  const now = performance.now();
  if (now - lastKeyAt > CHORD_MS) { wrongNow = []; clearGhost(); }
  lastKeyAt = now;
  const s = st.mode === 'practice' ? st.steps[st.i] : null;
  // which written note this key stands for: the exact pitch, or (any octave) the same letter in another octave
  let tm = m;
  if (s && !s.midis.includes(m) && anyOctave()) {
    const same = s.midis.filter(x => ((x - m) % 12 + 12) % 12 === 0);
    if (same.length) tm = same.find(x => !st.pressed.has(x)) ?? same[0];
  }
  if (phoneMQ.matches || $('#keySoundChk').checked) playNote(tm, { dur: 0.9, vel: 0.8 });   // phone: always sound
  if (s || st.mode === 'step') hideTop();
  if (!s) return;
  if (!st.startedAt) st.startedAt = Date.now();
  if (s.midis.includes(tm)) {
    piano.flash(m, 'good', 350);
    if (st.pressed.has(tm)) {           // pressed again: say what is still missing instead of staying silent
      const need = s.midis.filter(x => !st.pressed.has(x));
      setStatus(`<b>Bar ${s.n}</b> · <span class="good">${midiName(tm)} ✓ already got it</span> — still need ${need.map(x => midiName(x)).join(' + ')}`);
      piano.scrollTo(need);
      return;
    }
    st.pressed.add(tm);
    piano.keyEl(tm)?.classList.add('done');
    for (const x of s.notes) if (x.midi === tm) document.getElementById(`hd-${x.n}-${x.part}-${x.ei}-${x.ni}`)?.classList.add('hit');
    if (st.pressed.size >= s.midis.length) completeStep();
    else piano.scrollTo(s.midis.filter(x => !st.pressed.has(x)));
  } else {
    st.mistakes++;
    piano.flash(m, 'bad', 450);
    // any octave: show the wrong note in the octave of the closest written note
    let shownM = m;
    if (anyOctave()) {
      const need = s.midis.filter(x => !st.pressed.has(x)), ref = need.length ? need : s.midis;
      const near = ref.reduce((a, b) => Math.abs(b - m) < Math.abs(a - m) ? b : a);
      shownM = m + 12 * Math.round((near - m) / 12);
    }
    if (!wrongNow.includes(shownM)) wrongNow.push(shownM);
    const shown = showGhosts(s);
    const played = (shown.length ? shown : wrongNow.map(x => midiName(x))).join(' + ');
    const need = s.midis.filter(x => !st.pressed.has(x));
    const hint = $('#hintChk').checked;
    setStatus(`<b>Bar ${s.n}</b> · <span class="bad">you played ${played} (red note${wrongNow.length > 1 ? 's' : ''}) — not it</span>` +
      (hint ? ` — still need ${need.map(x => midiName(x)).join(' + ')}` : ` — read the blue note again (or press “Show me”)`) +
      ` · ${st.mistakes} mistake${st.mistakes > 1 ? 's' : ''}`);
  }
}

function accompanimentFor(i) {
  // notes of the other piano hand(s) between this step and the next one
  const s = st.steps[i];
  const next = st.steps[i + 1];
  const tEnd = next ? next.t : st.timeline.total;
  const hands = HANDS[st.hand];
  const other = ['rh', 'lh'].filter(h => !hands.includes(h));
  if (st.hand === 'melody') other.splice(0, other.length, 'lh');
  return st.timeline.notes.filter(x => !x.cont && other.includes(x.hand) && x.start >= s.t - 1e-6 && x.start < tEnd - 1e-6);
}

function playAccompaniment(i) {
  if (!$('#accChk').checked) return;
  const s = st.steps[i];
  const spb = 60 / st.tempo;
  const t0 = audio().currentTime + 0.02;
  for (const x of accompanimentFor(i)) playNote(x.midi, { when: t0 + (x.start - s.t) * spb, dur: Math.min(x.fullDur * spb, 2.5), vel: 0.55 });
}

function completeStep() {
  playAccompaniment(st.i);
  st.pressed.clear();
  piano.mark([], 'done');
  st.i++;
  store.set(`pos:${st.slug}:${st.hand}`, st.i);
  if (st.i >= st.steps.length) return finishPractice();
  setTimeout(() => showTarget(), 60);
}

function finishPractice() {
  const n = st.steps.length;
  const secs = st.startedAt ? Math.round((Date.now() - st.startedAt) / 1000) : 0;
  const acc = Math.round(100 * n / (n + st.mistakes));
  const hist = store.get(`hist:${st.slug}:${st.hand}`, []);
  hist.push({ date: new Date().toISOString().slice(0, 16), steps: n, mistakes: st.mistakes, secs, from: st.from, to: st.to });
  store.set(`hist:${st.slug}:${st.hand}`, hist.slice(-50));
  const best = Math.max(...hist.filter(h => h.steps === n).map(h => Math.round(100 * h.steps / (h.steps + h.mistakes))));
  clearMarks('target'); piano.mark([], 'hint');
  setStatus(`<span class="good">🎉 Done!</span> ${n} steps, ${st.mistakes} mistakes — <b>${acc}%</b> accuracy in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} (best for this range: ${best}%). ` +
    (st.loop ? 'Going again…' : 'Press ↺ Restart to go again.'));
  st.i = 0;
  store.set(`pos:${st.slug}:${st.hand}`, 0);
  if (st.loop) setTimeout(() => { st.mistakes = 0; st.startedAt = null; showTarget(); }, 2500);
}

function showMe() {
  const s = st.steps[st.i];
  if (!s) return;
  const spb = 60 / st.tempo;
  const t0 = audio().currentTime + 0.02;
  for (const x of s.notes) playNote(x.midi, { when: t0, dur: Math.min(x.fullDur * spb, 2), vel: 0.8 });
  piano.mark(s.midis, 'playing');
  setTimeout(() => piano.mark([], 'playing'), 700);
}

function stepMove(d) {
  if (!st.steps.length) return;
  if (d > 0) {
    const s = st.steps[st.i];
    if (s) {
      showMe();
      playAccompaniment(st.i);
    }
    st.i = Math.min(st.steps.length - 1, st.i + 1);
    setTimeout(() => showTarget(false), 40);
    // keep the just-played step visible a moment
  } else {
    st.i = Math.max(0, st.i - 1);
    showTarget(false);
  }
}

// ---------------------------------------------------------------- listen (playback)
function startPlayback() {
  if (st.playing) return pausePlayback();
  const ac = audio();
  const spb = 60 / st.tempo;
  const hear = $$('.hearChk').filter(c => c.checked).map(c => c.value);
  const startBeat = st.steps[st.i] ? st.steps[st.i].t : 0;
  const notes = st.timeline.notes.filter(x => !x.cont && hear.includes(x.hand) && x.start >= startBeat - 1e-6);
  const show = buildSteps(st.timeline, hear.length ? hear : HANDS[st.hand]).filter(s => s.t >= startBeat - 1e-6);
  const t0 = ac.currentTime + 0.15;
  const P = { t0, startBeat, spb, notes, ni: 0, show, si: -1, hear };
  P.timer = setInterval(() => {
    const horizon = ac.currentTime + 0.2;
    while (P.ni < P.notes.length) {
      const x = P.notes[P.ni];
      const when = P.t0 + (x.start - P.startBeat) * P.spb;
      if (when > horizon) break;
      playNote(x.midi, { when, dur: x.fullDur * P.spb * 0.95, vel: x.hand === 'melody' ? 0.75 : x.hand === 'lh' ? 0.6 : 0.65 });
      P.ni++;
    }
  }, 25);
  const tick = () => {
    if (st.playing !== P) return;
    const beat = P.startBeat + (ac.currentTime - P.t0) / P.spb;
    let j = P.si;
    while (j + 1 < P.show.length && P.show[j + 1].t <= beat) j++;
    if (j !== P.si && j >= 0) {
      P.si = j;
      clearMarks('playing'); clearMarks('target');
      const s = P.show[j];
      markStep(s, 'playing');
      piano.mark(s.midis, 'playing');
      const idx = st.steps.findIndex(z => z.t >= s.t - 1e-6);
      if (idx >= 0) st.i = idx;
      setStatus(`▶ <b>Bar ${s.n}</b>${sectionOf(s.n) ? ' · ' + sectionOf(s.n) : ''}`);
    }
    if (beat > st.timeline.total + 0.5) {
      stopPlayback();
      st.i = 0;
      if (st.loop) startPlayback(); else setStatus('Finished. Press Play to hear it again.');
      return;
    }
    P.raf = requestAnimationFrame(tick);
  };
  st.playing = P;
  hideTop();
  syncPlayBtns(true);
  P.raf = requestAnimationFrame(tick);
}

// the Play button in the controls + the round one that floats on the piano bar (always reachable while it scrolls)
function syncPlayBtns(on) {
  $('#playBtn').textContent = on ? '❚❚ Pause' : '▶ Play';
  $('#floatPlay').textContent = on ? '❚❚' : '▶';
  $('#floatPlay').classList.toggle('on', on);
  $('#floatPlay').title = on ? 'Pause (space)' : 'Play (space)';
}

function pausePlayback() {
  const P = st.playing;
  if (!P) return;
  clearInterval(P.timer);
  cancelAnimationFrame(P.raf);
  st.playing = null;
  syncPlayBtns(false);
  piano.mark([], 'playing');
  setStatus('Paused. Press Play to continue from here.');
}

function stopPlayback() {
  if (st.playing) pausePlayback();
  clearMarks('playing');
  piano.mark([], 'playing');
}

// ---------------------------------------------------------------- jump by clicking a bar
function jumpToMeasure(n) {
  if (document.body.classList.contains('editing')) return openEditor(n);
  const curK = st.steps[st.i] ? st.steps[st.i].k : 0;
  let k = st.segOrder.findIndex((x, idx) => x === n && idx >= curK);
  if (k < 0) k = st.segOrder.indexOf(n);
  if (k < 0) { setStatus(`Bar ${n} is outside the chosen bar range.`); return; }
  const idx = st.steps.findIndex(s => s.k >= k);
  if (idx < 0) return;
  const wasPlaying = !!st.playing;
  stopPlayback();
  st.i = idx;
  st.pressed.clear();
  lastSys = -1;
  if (st.mode === 'listen') { clearMarks('target'); markStep(st.steps[idx], 'target', false); setStatus(`Will play from bar ${n}.`); if (wasPlaying) startPlayback(); }
  else showTarget(st.mode === 'practice');
}

// ---------------------------------------------------------------- editor
function openEditor(n) {
  const raw = st.raw.measures.find(m => m.n === n);
  if (!raw) return;
  selection = [];
  st.editN = n;
  $('#editor').hidden = false;
  $('#edTitle').textContent = `Bar ${raw.num ?? n}` + (raw.page ? ` (page ${raw.page})` : '');
  const src = raw.page && st.raw.pages ? st.raw.pages[raw.page] : null;
  $('#edPhoto').hidden = !src;
  if (src) backend.photoUrl(st.slug, src).then(u => { if (st.editN === n) $('#edPhoto').src = u; });
  $('#ed-chords').value = raw.chords || '';
  $('#ed-label').value = raw.label || '';
  for (const p of PARTS) { $('#ed-' + p).value = raw[p] || ''; checkField(p); }
  $('#edMsg').textContent = '';
  keepBar(n, draw);
  $$(`.mclick[data-n="${n}"]`).forEach(r => r.classList.add('flash'));
}

function closeEditor() {
  const n = $('#editor').hidden ? null : st.editN;
  keepBar(n, () => { $('#editor').hidden = true; draw(); enterMode(st.mode); });
}

function checkField(p) {
  const ta = $('#ed-' + p), small = ta.nextElementSibling;
  const m = st.song.byN.get(st.editN);
  try {
    const ev = parseVoice(ta.value);
    const len = ev.length ? ev[ev.length - 1].start + ev[ev.length - 1].dur : 0;
    if (!ev.length) { small.textContent = 'empty (rest)'; small.className = ''; }
    else if (Math.abs(len - m.len) > 1e-4) { small.textContent = `${+len.toFixed(3)} beats — bar needs ${m.len}`; small.className = 'err'; }
    else { small.textContent = `✓ ${m.len} beats`; small.className = ''; }
  } catch (e) { small.textContent = e.message; small.className = 'err'; }
}

function applyEditor() {
  const raw = st.raw.measures.find(m => m.n === st.editN);
  const set = (k, v) => { if (v.trim()) raw[k] = v.trim(); else delete raw[k]; };
  set('chords', $('#ed-chords').value);
  set('label', $('#ed-label').value);
  for (const p of PARTS) set(p, $('#ed-' + p).value);
  const i = st.i;
  keepBar(st.editN, () => {
    rebuildModel();
    st.i = Math.min(i, st.steps.length - 1);
    if (st.mode !== 'listen') showTarget(st.mode === 'practice');
  });
  $('#edMsg').textContent = 'Applied (not saved yet).';
}

async function saveSong() {
  applyEditor();
  $('#edMsg').textContent = 'Saving…';
  const r = await backend.saveSong(st.slug, st.raw);
  $('#edMsg').textContent = r.msg;
}

// ---------------------------------------------------------------- edit by clicking on the staff
// Click empty staff = add a note. Click a note (or rest) = select / deselect it.
// The selection toolbar under the notes: length, ♯ ♭ ♮, remove. Changing the length of only some
// notes of a chord moves one group into the staff's 2nd voice (rh2 / lh2), as printed music does.
const TOKEN_RE = /\[[^\]]*\]\S*|\S+/g;
const LETTERS = 'CDEFGAB';
const ACC_SHOW = { 1: '♯', 2: '𝄪', '-1': '♭', '-2': '𝄫', 0: '' };
const ACC_TXT = { 1: '#', 2: '##', '-1': 'b', '-2': 'bb', 0: '' };
const WHOLE_BAR = { 4: '/1', 3: '/2.', 2: '/2', 1: '/4', 1.5: '/4.', 6: '/1.' };
const EPS6 = 1e-6;
const undoStack = [];
let selection = [];          // { staff: key, start, midi } or { staff, start, rest: true, part }

const editingBar = n => document.body.classList.contains('editing') && !$('#editor').hidden && st.editN === n;
const pitchStr = (step, alter) => LETTERS[step % 7] + ACC_TXT[alter] + Math.floor(step / 7);
const pitchName = (step, alter) => LETTERS[step % 7] + ACC_SHOW[alter] + Math.floor(step / 7);
const barLen = () => st.song.byN.get(st.editN).len;
const staffByKey = k => st.score.staffs.find(f => f.key === k);
const staffOfPart = part => st.score.staffs.find(f => f.parts.includes(part));

function editTarget(e) {
  const r = e.target.closest?.('.mclick');
  if (!r || !editingBar(+r.dataset.n)) return null;
  const svg = r.ownerSVGElement;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  const n = st.editN, m = st.song.byN.get(n);
  const staff = st.score.staffs.reduce((a, b) => Math.abs(b.top + 20 - p.y) < Math.abs(a.top + 20 - p.y) ? b : a);
  // on an existing notehead -> that note
  for (const el of svg.querySelectorAll(`ellipse[id^="hd-${n}-"]`)) {
    const [, , part, ei, ni] = el.id.split('-');
    if (!staff.parts.includes(part)) continue;
    const cx = +el.getAttribute('cx'), cy = +el.getAttribute('cy');
    if (Math.abs(cx - p.x) <= 7 && Math.abs(cy - p.y) <= 4.5) {
      const ev = m.voices[part][+ei];
      return { kind: 'note', svg, p, staff, part, ei: +ei, ni: +ni, x: cx, ev, note: ev.notes[+ni] };
    }
  }
  // on a rest glyph -> that rest
  for (const g of svg.querySelectorAll(`g.ev.rest[id^="ev-${n}-"]`)) {
    const [, , part, ei] = g.id.split('-');
    if (!staff.parts.includes(part)) continue;
    const b = g.getBBox();
    if (p.x >= b.x - 3 && p.x <= b.x + b.width + 3 && p.y >= b.y - 3 && p.y <= b.y + b.height + 3)
      return { kind: 'rest', svg, p, staff, part, ei: +ei, x: b.x + b.width / 2, y: b.y + b.height, ev: m.voices[part][+ei] };
  }
  return addTarget(svg, p, staff, m);
}

// where a click on empty staff would add a note: nearest event in time (2 voices at that time: the closer in pitch)
function addTarget(svg, p, staff, m) {
  const n = st.editN;
  const step = stepAtY(staff, p.y);
  const cands = [];
  for (const part of staff.parts) m.voices[part].forEach((ev, ei) => {
    const g = document.getElementById(`ev-${n}-${part}-${ei}`);
    if (g) cands.push({ part, ei, ev, x: +g.dataset.x, pd: ev.rest ? 50 : Math.min(...ev.notes.map(q => Math.abs(q.step - step))) });
  });
  let pick;
  if (cands.length) {
    const dmin = Math.min(...cands.map(c => Math.abs(c.x - p.x)));
    pick = cands.filter(c => Math.abs(c.x - p.x) <= dmin + 3).sort((a, b) => a.pd - b.pd)[0];
  } else {
    pick = { part: staff.parts[0], ei: -1, ev: null, x: st.score.measureX.get(n).left };
  }
  // accidental as it would be read: key signature, or an earlier note on the same line/space in this bar
  let alter = keyAlters(st.song.key || 0)[LETTERS[step % 7]] || 0, at = -1;
  const t0 = pick.ev ? pick.ev.start : 0;
  for (const part of staff.parts) for (const ev of m.voices[part])
    if (ev.start < t0 - EPS6 && ev.start > at) for (const q of ev.notes) if (q.step === step) { alter = q.alter; at = ev.start; }
  return { kind: 'add', svg, p, staff, ...pick, step, alter };
}

// ---- voice strings
const voiceStr = part => $('#ed-' + part).value;
const tokensOf = str => str.match(TOKEN_RE) || [];
function splitTok(t) {
  const i = t.lastIndexOf('/');
  const head = t.slice(0, i), dur = t.slice(i);
  const names = head === 'r' ? [] : head.startsWith('[') ? head.slice(1, -1).trim().split(/\s+/) : [head];
  return { names: names.map(x => ({ s: x, p: parsePitch(x) })).sort((a, b) => a.p.step - b.p.step), dur };
}
function joinTok(names, dur) {
  if (!names.length) return 'r' + dur.replace(/~$/, '');
  const ss = [...names].sort((a, b) => a.p.step - b.p.step).map(x => x.s);
  return (ss.length === 1 ? ss[0] : `[${ss.join(' ')}]`) + dur;
}
const untie = x => { const s = x.s.replace(/~$/, ''); return { s, p: parsePitch(s) }; };
function total(str) { const ev = parseVoice(str); return ev.length ? ev[ev.length - 1].start + ev[ev.length - 1].dur : 0; }

function fillTokens(amount) {           // a stretch of time as standard lengths (largest first)
  const out = [];
  for (const [v, d] of FILL) while (amount >= v - EPS6) { out.push(d); amount -= v; }
  return amount > EPS6 ? null : out;
}

// Give event ei of a voice a new length d ('/4.'): longer eats the following events, shorter leaves a rest.
// names: optional new note list for that event. Returns the new token list, or { err }.
function retime(str, ei, d, L, names) {
  const toks = tokensOf(str), evs = parseVoice(str);
  const ev = evs[ei];
  const nd = parseDur(d.slice(1)).dur, end = ev.start + nd;
  if (end > L + EPS6) return { err: 'That length does not fit in this bar.' };
  const keepTie = Math.abs(end - L) < EPS6;           // a tie only makes sense into the next bar
  const tk = splitTok(toks[ei]);
  const nm = (names || tk.names).map(x => keepTie ? x : untie(x));
  const out = toks.slice(0, ei);
  out.push(joinTok(nm, d + (keepTie && tk.dur.endsWith('~') ? '~' : '')));
  if (nd < ev.dur - EPS6) {
    const rests = fillTokens(ev.dur - nd);
    if (!rests) return { err: 'Could not fill the gap with rests here (triplets?) — use the text box.' };
    out.push(...rests.map(x => 'r' + x), ...toks.slice(ei + 1));
  } else {
    let j = ei + 1;
    while (j < evs.length && evs[j].start + evs[j].dur <= end + EPS6) j++;
    if (j < evs.length && evs[j].start < end - EPS6) {   // the next event is cut: keep what is left of it
      const left = fillTokens(evs[j].start + evs[j].dur - end);
      if (!left) return { err: 'Could not shorten the next note here (triplets?) — use the text box.' };
      const nx = splitTok(toks[j]);
      if (nx.names.length && left.length === 1) out.push(joinTok(nx.names, left[0] + (nx.dur.endsWith('~') ? '~' : '')));
      else out.push(...left.map(x => 'r' + x));
      j++;
    }
    out.push(...toks.slice(j));
  }
  if (Math.abs(total(out.join(' ')) - L) > EPS6) return { err: 'That change would break the bar length — use the text box.' };
  return out;
}

// Put notes (names, length dur) into a voice from beat t. Only over rests, or joining a chord of the same length.
function insertSpan(str, t, dur, names, L) {
  const d = parseDur(dur.replace(/~$/, '').slice(1)).dur;
  const toks = tokensOf(str), evs = parseVoice(str);
  const noteTok = joinTok(names, dur);
  let out;
  if (!evs.length) {
    const pre = fillTokens(t), post = fillTokens(L - t - d);
    if (!pre || !post) return { err: 'Could not place the notes there (triplets?) — use the text box.' };
    out = [...pre.map(x => 'r' + x), noteTok, ...post.map(x => 'r' + x)];
  } else {
    const same = evs.findIndex(e => !e.rest && Math.abs(e.start - t) < EPS6 && Math.abs(e.dur - d) < EPS6);
    if (same >= 0) {
      const tk = splitTok(toks[same]);
      for (const x of names) if (!tk.names.some(y => y.p.midi === x.p.midi)) tk.names.push(x);
      out = [...toks]; out[same] = joinTok(tk.names, tk.dur);
    } else {
      const over = evs.map((e, i) => i).filter(i => evs[i].start < t + d - EPS6 && evs[i].start + evs[i].dur > t + EPS6);
      if (!over.length || over.some(i => !evs[i].rest)) return { err: 'The other voice already has notes there — change it in the text box.' };
      const i0 = over[0], i1 = over[over.length - 1];
      const pre = fillTokens(t - evs[i0].start), post = fillTokens(evs[i1].start + evs[i1].dur - t - d);
      if (!pre || !post) return { err: 'Could not place the notes there (triplets?) — use the text box.' };
      out = [...toks.slice(0, i0), ...pre.map(x => 'r' + x), noteTok, ...post.map(x => 'r' + x), ...toks.slice(i1 + 1)];
    }
  }
  if (Math.abs(total(out.join(' ')) - L) > EPS6) return { err: 'That change would break the bar length — use the text box.' };
  return out;
}

// apply new token lists for one or more parts as ONE undo step
function setVoices(changes, msg) {
  const old = {};
  for (const p of Object.keys(changes)) old[p] = voiceStr(p);
  undoStack.push({ n: st.editN, old });
  $('#edUndo').disabled = false;
  for (let [p, toks] of Object.entries(changes)) {
    if (p.endsWith('2') && toks.every(x => x.startsWith('r/'))) toks = [];   // a 2nd voice with only rests is not needed
    $('#ed-' + p).value = toks.join(' '); checkField(p);
  }
  applyEditor();
  $('#edMsg').textContent = msg + ' — not saved yet (💾 keeps it).';
}
const editMsg = x => ($('#edMsg').textContent = x);

// ---- add (click on empty staff / right-click menu)
function addNote(t, alter = t.alter) {
  const s = pitchStr(t.step, alter), name = pitchName(t.step, alter);
  const p = parsePitch(s);
  const toks = tokensOf(voiceStr(t.part));
  if (t.ei < 0) {
    const d = WHOLE_BAR[barLen()];
    if (!d) return editMsg('Type the notes for this empty bar in the text box first.');
    toks.push(s + d);
  } else {
    const tk = splitTok(toks[t.ei]);
    if (tk.names.some(x => x.p.midi === p.midi)) return editMsg(`${name} is already there.`);
    tk.names.push({ s, p });
    toks[t.ei] = joinTok(tk.names, tk.dur);
  }
  playNote(p.midi, { dur: 0.6, vel: 0.7 });
  setVoices({ [t.part]: toks }, `Added ${name}`);
}

// ---- selection
function resolveSel(sel) {        // -> { part, ei, ni?, ev } in the current text of the voices
  const staff = staffByKey(sel.staff);
  if (!staff) return null;
  for (const part of staff.parts) {
    if (sel.rest && part !== sel.part) continue;
    const evs = parseVoice(voiceStr(part));
    for (let ei = 0; ei < evs.length; ei++) {
      const ev = evs[ei];
      if (Math.abs(ev.start - sel.start) > EPS6) continue;
      if (sel.rest && ev.rest) return { part, ei, ev, sel };
      if (!sel.rest && !ev.rest) { const ni = ev.notes.findIndex(q => q.midi === sel.midi); if (ni >= 0) return { part, ei, ni, ev, sel }; }
    }
  }
  return null;
}
const selKey = s => `${s.staff}|${+s.start.toFixed(4)}|${s.rest ? 'r' + s.part : s.midi}`;

function toggleSelect(t) {
  const s = t.kind === 'rest' ? { staff: t.staff.key, start: t.ev.start, rest: true, part: t.part }
    : { staff: t.staff.key, start: t.ev.start, midi: t.note.midi };
  const k = selKey(s), i = selection.findIndex(x => selKey(x) === k);
  if (i >= 0) selection.splice(i, 1); else { selection.push(s); if (!s.rest) playNote(s.midi, { dur: 0.4, vel: 0.5 }); }
  paintSelection();
}
function clearSelection() { selection = []; paintSelection(); }

function paintSelection() {
  $$('#score .sel').forEach(x => x.classList.remove('sel'));
  $$('.seltools').forEach(x => x.remove());
  if (!document.body.classList.contains('editing') || $('#editor').hidden) { selection = []; return; }
  const m = st.song.byN.get(st.editN);
  const els = [];
  selection = selection.filter(s => {         // keep only what still exists (drawn from the applied model)
    const staff = staffByKey(s.staff);
    if (!staff) return false;
    for (const part of staff.parts) {
      if (s.rest && part !== s.part) continue;
      const ei = m.voices[part].findIndex(ev => Math.abs(ev.start - s.start) < EPS6 && (s.rest ? ev.rest : ev.notes.some(q => q.midi === s.midi)));
      if (ei < 0) continue;
      const el = s.rest ? document.getElementById(`ev-${st.editN}-${part}-${ei}`)
        : document.getElementById(`hd-${st.editN}-${part}-${ei}-${m.voices[part][ei].notes.findIndex(q => q.midi === s.midi)}`);
      if (el) { el.classList.add('sel'); els.push(el); return true; }
    }
    return false;
  });
  if (els.length) showToolbar(els);
}

function showToolbar(els) {
  const sys = els[0].closest('.system');
  const svg = els[0].ownerSVGElement;
  const boxes = els.map(e => e.getBBox());
  const x = Math.min(...boxes.map(b => b.x)), y = Math.max(...boxes.map(b => b.y + b.height));
  const res = selection.map(resolveSel).filter(Boolean);
  const notes = res.filter(r => !r.sel.rest);
  const groups = new Set(res.map(r => r.part + ':' + r.ei));
  const oneEvent = groups.size === 1 ? res[0] : null;
  const L = barLen();
  const bar = document.createElement('div');
  bar.className = 'seltools';
  const label = notes.length ? notes.map(r => { const q = r.ev.notes[r.ni]; return pitchName(q.step, q.alter); }).join(' + ') : 'rest';
  bar.innerHTML = `<span class="sl">${label}${res.length > notes.length && notes.length ? ' + rest' : ''}</span>`;
  const btn = (html, title, fn, opts = {}) => {
    const b = document.createElement('button');
    b.innerHTML = html; b.title = title;
    if (opts.cur) b.classList.add('cur');
    if (opts.disabled) b.disabled = true;
    b.onclick = ev => { ev.stopPropagation(); fn(); };
    bar.appendChild(b);
  };
  const sep = () => bar.appendChild(Object.assign(document.createElement('span'), { className: 'ssep' }));
  for (const o of LENGTHS) {
    if (!o) continue;
    const [d, name, base, dot, beats] = o;
    const fits = oneEvent && oneEvent.ev.start + beats <= L + EPS6;
    const cur = oneEvent && !oneEvent.ev.triplet && Math.abs(oneEvent.ev.dur - beats) < EPS6;
    btn(noteIcon(base, dot), oneEvent ? (fits ? `Make it a ${name}` : `A ${name} does not fit here`) : 'Select notes that sound together (one chord) to change their length',
      () => setSelLength(d, name), { cur, disabled: !fits });
  }
  if (notes.length) {
    sep();
    for (const a of [1, -1, 0]) btn(ACC_SHOW[a] || '♮', a ? (a > 0 ? 'Sharp' : 'Flat') : 'Natural', () => setSelAlter(a), { cur: notes.every(r => r.ev.notes[r.ni].alter === a) });
    sep();
    btn('🗑', 'Remove (Delete key)', removeSelected);
  }
  btn('✕', 'Deselect (Esc)', clearSelection);
  sys.style.position = 'relative';
  sys.appendChild(bar);
  const sx = svg.getBoundingClientRect().left - sys.getBoundingClientRect().left + sys.scrollLeft;
  bar.style.left = Math.max(4, Math.min(sx + x - 10, sys.scrollWidth - bar.offsetWidth - 4)) + 'px';
  const lastStaff = st.score.staffs[st.score.staffs.length - 1];
  bar.style.top = (Math.max(y, lastStaff.top + 40) + 10) + 'px';     // under the system's last staff: never covers notes
}

// ---- actions on the selection
function removeSelected() {
  const res = selection.map(resolveSel).filter(r => r && !r.sel.rest);
  if (!res.length) return;
  const changes = {};
  const byPart = {};
  for (const r of res) (byPart[r.part] = byPart[r.part] || []).push(r);
  const names = [];
  for (const [part, rs] of Object.entries(byPart)) {
    const toks = tokensOf(voiceStr(part));
    const byEv = {};
    for (const r of rs) (byEv[r.ei] = byEv[r.ei] || []).push(r.ev.notes[r.ni].midi);
    for (const [ei, midis] of Object.entries(byEv)) {
      const tk = splitTok(toks[ei]);
      tk.names.filter(x => midis.includes(x.p.midi)).forEach(x => names.push(pitchName(x.p.step, x.p.alter)));
      toks[ei] = joinTok(tk.names.filter(x => !midis.includes(x.p.midi)), tk.dur);
    }
    changes[part] = toks;
  }
  selection = [];
  setVoices(changes, `Removed ${names.join(' + ')}`);
}

function setSelAlter(alter) {
  const res = selection.map(resolveSel).filter(r => r && !r.sel.rest);
  const changes = {};
  for (const r of res) {
    const toks = changes[r.part] || (changes[r.part] = tokensOf(voiceStr(r.part)));
    const tk = splitTok(toks[r.ei]);
    const q = r.ev.notes[r.ni];
    const i = tk.names.findIndex(x => x.p.midi === q.midi);
    const s = pitchStr(q.step, alter) + (tk.names[i].s.endsWith('~') ? '~' : '');
    tk.names[i] = { s, p: parsePitch(s) };
    toks[r.ei] = joinTok(tk.names, tk.dur);
    r.sel.midi = tk.names[i].p.midi;                      // keep it selected under its new pitch
  }
  const names = res.map(r => pitchName(r.ev.notes[r.ni].step, alter));
  res.forEach(r => playNote(r.sel.midi, { dur: 0.5, vel: 0.6 }));
  setVoices(changes, `Changed to ${names.join(' + ')}`);
}

function setSelLength(d, label) {
  const res = selection.map(resolveSel).filter(Boolean);
  if (!res.length || new Set(res.map(r => r.part + ':' + r.ei)).size !== 1) return editMsg('Select notes that sound together (one chord) to change their length.');
  const { part, ei, ev } = res[0];
  const L = barLen();
  const chosen = res.filter(r => !r.sel.rest).map(r => ev.notes[r.ni].midi);
  const what = ev.rest ? 'Rest' : chosen.map(mi => { const q = ev.notes.find(x => x.midi === mi); return pitchName(q.step, q.alter); }).join(' + ');
  // the whole event (single note, whole chord or a rest): just change its length
  if (ev.rest || chosen.length === ev.notes.length) {
    const out = retime(voiceStr(part), ei, d, L);
    if (out.err) return editMsg(out.err);
    return setVoices({ [part]: out }, `${what} is now a ${label}`);
  }
  // only some notes of a chord: split into two voices (upper group stems up, lower group stems down)
  const staff = staffOfPart(part);
  if (!staff || staff.parts.length < 2) return editMsg('This staff has only one voice — change the whole chord, or use the text box.');
  const [v1, v2] = staff.parts;
  const toks = tokensOf(voiceStr(part));
  const tk = splitTok(toks[ei]);
  const S = tk.names.filter(x => chosen.includes(x.p.midi)), R = tk.names.filter(x => !chosen.includes(x.p.midi));
  const avg = a => a.reduce((s, x) => s + x.p.step, 0) / a.length;
  const sUpper = avg(S) > avg(R);
  const stay = (part === v1) === sUpper ? S : R;         // the group that belongs in this voice
  const move = stay === S ? R : S;
  const other = part === v1 ? v2 : v1;
  const nd = parseDur(d.slice(1)).dur;
  if (ev.start + nd > L + EPS6) return editMsg('That length does not fit in this bar.');
  // 1) this voice keeps its group (new length if it is the chosen group)
  let mine;
  if (stay === S) {
    mine = retime(voiceStr(part), ei, d, L, S);
  } else {
    mine = [...toks]; mine[ei] = joinTok(R, tk.dur);
  }
  if (mine.err) return editMsg(mine.err);
  // 2) the other group goes into the other voice at the same moment
  const moveDur = move === S ? d : tk.dur;
  const moveNames = move === S && Math.abs(ev.start + nd - L) > EPS6 ? move.map(untie) : move;
  const theirs = insertSpan(voiceStr(other), ev.start, moveDur, moveNames, L);
  if (theirs.err) return editMsg(theirs.err);
  setVoices({ [part]: mine, [other]: theirs }, `${what} is now a ${label} (the other note${R.length > 1 ? 's' : ''} keep${R.length > 1 ? '' : 's'} ${R.length > 1 ? 'their' : 'its'} length — written as a 2nd voice)`);
}

// ---- mouse
function editClick(e) {
  closeMenu();
  const t = editTarget(e);
  if (!t) return;
  if (t.kind === 'note' || t.kind === 'rest') toggleSelect(t); else addNote(t);
}

function editMenu(e) {
  closeMenu();
  let t = editTarget(e);
  if (!t) return;
  if (t.kind === 'rest') t = addTarget(t.svg, t.p, t.staff, st.song.byN.get(st.editN));   // right-click on a rest: add a note there
  const menu = document.createElement('div');
  menu.className = 'notemenu';
  const item = (label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { closeMenu(); fn(); }; menu.appendChild(b); };
  if (t.kind === 'add') {
    for (const a of [1, -1, 0]) item(`Add ${pitchName(t.step, a)}  ${a ? (a > 0 ? '(sharp)' : '(flat)') : '(natural)'}`, () => addNote(t, a));
  } else {
    const q = t.note;
    const one = () => { selection = [{ staff: t.staff.key, start: t.ev.start, midi: q.midi }]; };
    for (const a of [1, -1, 0]) if (a !== q.alter) item(`Make it ${pitchName(q.step, a)}`, () => { one(); setSelAlter(a); });
    menu.appendChild(Object.assign(document.createElement('div'), { className: 'sep' }));
    item(`Remove ${pitchName(q.step, q.alter)}`, () => { one(); removeSelected(); });
  }
  document.body.appendChild(menu);
  menu.style.left = Math.min(e.clientX, innerWidth - menu.offsetWidth - 8) + 'px';
  menu.style.top = Math.min(e.clientY, innerHeight - menu.offsetHeight - 8) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', outsideMenu, true));
}
function outsideMenu(ev) { if (!ev.target.closest('.notemenu')) closeMenu(); }
function closeMenu() { $$('.notemenu').forEach(x => x.remove()); document.removeEventListener('pointerdown', outsideMenu, true); }

function clearPreview() { $$('svg .preview').forEach(g => g.remove()); }
function editHover(e) {
  if (!document.body.classList.contains('editing') || $('.notemenu')) return;
  clearPreview();
  const t = editTarget(e);
  if (!t || t.kind === 'rest') return;
  if (t.kind === 'note') {
    const on = selection.some(s => !s.rest && s.staff === t.staff.key && Math.abs(s.start - t.ev.start) < EPS6 && s.midi === t.note.midi);
    t.svg.insertAdjacentHTML('beforeend', noteMarkSVG({ x: t.x, top: t.staff.top, clef: t.staff.clef, step: t.note.step, alter: t.note.alter,
      name: (on ? 'deselect ' : 'select ') + pitchName(t.note.step, t.note.alter), cls: 'ghost preview selhint' }));
  } else {
    const keyAlt = keyAlters(st.song.key || 0)[LETTERS[t.step % 7]] || 0;
    t.svg.insertAdjacentHTML('beforeend', noteMarkSVG({ x: t.x, top: t.staff.top, clef: t.staff.clef, step: t.step, alter: t.alter,
      showAcc: t.alter !== keyAlt, name: '+ ' + pitchName(t.step, t.alter) }));
  }
}

// ---- lengths offered in the toolbar
const LENGTHS = [
  ['/1', 'whole', 1, 0, 4], ['/2.', 'dotted half', 2, 1, 3], ['/2', 'half', 2, 0, 2],
  ['/4.', 'dotted quarter', 4, 1, 1.5], ['/4', 'quarter', 4, 0, 1],
  ['/8.', 'dotted eighth', 8, 1, 0.75], ['/8', 'eighth', 8, 0, 0.5], ['/16', '16th', 16, 0, 0.25],
];
const FILL = [[4, '/1'], [3, '/2.'], [2, '/2'], [1.5, '/4.'], [1, '/4'], [0.75, '/8.'], [0.5, '/8'], [0.375, '/16.'], [0.25, '/16'], [0.125, '/32']];
function noteIcon(base, dot) {           // tiny drawn note: head, stem, flags, dot
  const hollow = base <= 2;
  let g = `<ellipse cx="7" cy="20" rx="4.6" ry="3.3" transform="rotate(-20 7 20)" fill="${hollow ? 'none' : 'currentColor'}" stroke="currentColor" stroke-width="${hollow ? 1.6 : 0.5}"/>`;
  if (base > 1) g += `<line x1="11.1" y1="19" x2="11.1" y2="3" stroke="currentColor" stroke-width="1.3"/>`;
  for (let i = 0; i < (base >= 16 ? 2 : base >= 8 ? 1 : 0); i++) g += `<path d="M11.1 ${3 + i * 5} c1 4 6 5 4 11 c0.5 -4 -2 -6 -4 -7z" fill="currentColor"/>`;
  if (dot) g += `<circle cx="16.5" cy="20" r="1.6" fill="currentColor"/>`;
  return `<svg class="sym" width="20" height="24" viewBox="0 0 20 24">${g}</svg>`;
}

function undoEdit() {
  const u = undoStack.pop();
  $('#edUndo').disabled = !undoStack.length;
  if (!u) return;
  if (st.editN !== u.n || $('#editor').hidden) openEditor(u.n);
  for (const [p, v] of Object.entries(u.old)) { $('#ed-' + p).value = v; checkField(p); }
  applyEditor();
  editMsg('Undone — not saved yet.');
}

// ---------------------------------------------------------------- wiring
function bindUI() {
  $('#songSel').onchange = e => openSong(e.target.value);
  $$('#modeTabs button').forEach(b => (b.onclick = () => enterMode(b.dataset.mode)));
  $('#handSel').onchange = e => {
    st.hand = e.target.value; store.set('hand', st.hand);
    applyKeyboard();
    const v = st.view; fixView(); if (v !== st.view) draw();
    rebuildTimeline();
    st.i = Math.min(store.get(`pos:${st.slug}:${st.hand}`, 0), Math.max(0, st.steps.length - 1));
    enterMode(st.mode);
  };
  $('#viewSel').onchange = e => { st.view = e.target.value; store.set('view', st.view); fixView(); draw(); enterMode(st.mode); };
  $('#namesChk').onchange = e => { store.set('names', e.target.checked); draw(); enterMode(st.mode); };
  $('#labelSel').onchange = e => { store.set('labels', e.target.value); piano.setLabels(e.target.value); };
  $('#hintChk').onchange = e => { store.set('hint', e.target.checked); if (st.mode === 'practice') showTarget(); };
  $('#accChk').onchange = e => store.set('acc', e.target.checked);
  $('#keySoundChk').onchange = e => store.set('keySound', e.target.checked);
  $('#anyOctChk').onchange = e => store.set('anyOct', e.target.checked);
  $('#kbSel').value = store.get('kb', 'oct1');
  $('#kbSel').onchange = e => { store.set('kb', e.target.value); applyKeyboard(); syncOctaveUI(); if (st.mode !== 'listen' && st.steps.length) showTarget(st.mode === 'practice'); };
  $('#menuBtn').onclick = () => { document.body.classList.remove('hidebar'); const on = document.body.classList.toggle('menu-open'); $('#menuBtn').textContent = on ? '✕' : '☰'; };
  $('#pianoBtn').onclick = () => setPianoVisible(document.body.classList.contains('nopiano'));
  $('#loopChk').onchange = e => (st.loop = e.target.checked);
  $('#tempoIn').oninput = e => {
    st.tempo = +e.target.value; $('#tempoOut').textContent = st.tempo + ' bpm';
    store.set(`tempo:${st.slug}`, st.tempo);
    if (st.playing) { pausePlayback(); startPlayback(); }
  };
  const rangeChange = () => {
    st.from = +$('#fromIn').value || null; st.to = +$('#toIn').value || null;
    store.set(`range:${st.slug}`, st.from || st.to ? [st.from, st.to] : null);
    st.i = 0; rebuildTimeline(); enterMode(st.mode);
  };
  $('#fromIn').onchange = rangeChange;
  $('#toIn').onchange = rangeChange;
  $('#playBtn').onclick = () => startPlayback();
  $('#floatPlay').onclick = () => startPlayback();
  $('#stopBtn').onclick = () => { stopPlayback(); st.i = 0; enterMode('listen'); };
  $('#stepNext').onclick = () => stepMove(1);
  $('#stepBack').onclick = () => stepMove(-1);
  $('#showBtn').onclick = showMe;
  $('#restartBtn').onclick = () => { st.i = 0; store.set(`pos:${st.slug}:${st.hand}`, 0); enterMode('practice'); };
  $('#score').addEventListener('click', e => {
    const r = e.target.closest('.mclick');
    if (!r) return;
    if (editingBar(+r.dataset.n)) editClick(e);
    else jumpToMeasure(+r.dataset.n);
  });
  $('#score').addEventListener('contextmenu', e => {
    const r = e.target.closest('.mclick');
    if (!r || !document.body.classList.contains('editing')) return;
    e.preventDefault();
    if (editingBar(+r.dataset.n)) editMenu(e); else openEditor(+r.dataset.n);
  });
  $('#score').addEventListener('mousemove', editHover);
  $('#score').addEventListener('mouseleave', clearPreview);
  $('#edUndo').onclick = undoEdit;
  window.addEventListener('keydown', e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    if (e.key === 'Escape') { closeMenu(); clearSelection(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selection.length) { e.preventDefault(); removeSelected(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && document.body.classList.contains('editing')) { e.preventDefault(); undoEdit(); return; }
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (st.mode === 'listen') startPlayback();
      else if (st.mode === 'practice') showMe();
      else stepMove(1);
    }
    if (e.key === 'ArrowRight') { e.preventDefault(); if (st.mode === 'practice') { st.pressed.clear(); st.i = Math.min(st.steps.length - 1, st.i + 1); showTarget(); } else stepMove(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); if (st.mode === 'practice') { st.pressed.clear(); st.i = Math.max(0, st.i - 1); showTarget(); } else stepMove(-1); }
  });
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => {
    const editing = !$('#editor').hidden;
    keepBar(editing ? st.editN : null, () => { draw(); lastSys = -1; if (st.mode !== 'listen') showTarget(st.mode === 'practice'); });
  }, 200); });

  // editor
  $('#editBtn').onclick = () => {
    const on = document.body.classList.toggle('editing');
    if (!on) closeEditor();
    else setStatus('✎ Edit mode: click a bar to edit it next to the original photo. Click ✎ Edit again to stop.');
  };
  $('#edClose').onclick = closeEditor;
  for (const p of PARTS) $('#ed-' + p).addEventListener('input', () => checkField(p));
  $('#edApply').onclick = applyEditor;
  $('#edSave').onclick = saveSong;
  $('#edPhoto').onclick = () => window.open($('#edPhoto').src, '_blank');

}

init().catch(e => setStatus('Could not start: ' + e.message + (backend.kind === 'local' ? ' — is server.py running?' : '')));

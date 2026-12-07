// On-screen piano keyboard + computer keyboard + Web MIDI input.

import { midiName } from './notation.js';

const BLACK = new Set([1, 3, 6, 8, 10]);
// computer keys -> semitone offset from the base C
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16, "'": 17 };

export class Piano {
  constructor(el, { onPress } = {}) {
    this.el = el;
    this.onPress = onPress;
    this.keys = new Map();
    this.baseC = 60;            // computer keyboard: 'a' = C4
    this.labels = 'c';          // 'c' = only C's, 'all', 'none'
    this.bindInputs();
    this.bindPointer();
  }

  // mode: 'full' (computer) | 'oct1' one octave C4-B4 | 'oct2' two octaves from octBase |
  //       'swipe' all keys, wide, slide left/right (keysPerScreen white keys fill the screen)
  setMode(mode, { octBase = this.octBase, keysPerScreen = this.keysPerScreen } = {}) {
    if (this.mode === mode && this.octBase === octBase && this.keysPerScreen === keysPerScreen) return;
    this.mode = mode; this.octBase = octBase; this.keysPerScreen = keysPerScreen;
    this.el.dataset.mode = mode;
    if (this.range) this.build(...this.range);
  }
  // compact = a fixed one/two-octave keyboard: notes outside it are shown (and count) in its octaves
  get compact() { return this.mode === 'oct1' || this.mode === 'oct2'; }

  keyEl(m) {
    if (this.compact) { while (m < this.lo) m += 12; while (m > this.hi) m -= 12; }
    return this.keys.get(m);
  }

  build(lo, hi) {
    this.range = [lo, hi];
    if (this.mode === 'oct1') { lo = 60; hi = 71; }
    else if (this.mode === 'oct2') { lo = this.octBase || 48; hi = lo + 23; }
    else {
    lo = lo - (lo % 12);                     // down to a C
    hi = hi + (11 - (hi % 12));              // up to a B
    if (hi - lo < 36) { lo -= 12; hi += 12; }
    }
    this.lo = lo; this.hi = hi;
    this.el.innerHTML = '';
    this.keys.clear();
    const whites = [];
    for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites.push(m);
    const w = 100 / whites.length;
    this.el.style.setProperty('--whites', whites.length);
    this.el.style.minWidth = this.mode === 'swipe' ? `calc(${whites.length} * (100vw - 16px) / ${this.keysPerScreen || 10})` : '';
    let wi = 0;
    for (let m = lo; m <= hi; m++) {
      const k = document.createElement('div');
      const black = BLACK.has(m % 12);
      k.className = 'key ' + (black ? 'black' : 'white');
      k.dataset.midi = m;
      if (black) {
        k.style.left = `calc(${wi * w}% - ${w * 0.3}%)`;
        k.style.width = `${w * 0.6}%`;
      } else {
        k.style.left = `${wi * w}%`;
        k.style.width = `${w}%`;
        wi++;
      }
      const lab = document.createElement('span');
      lab.className = 'klabel';
      lab.textContent = midiName(m, m % 12 === 0 && this.mode !== 'oct1');
      k.appendChild(lab);
      if (m === 60) k.classList.add('middle-c');
      if (m % 12 === 0) k.dataset.c = '1';
      this.el.appendChild(k);
      this.keys.set(m, k);
    }
    this.setLabels(this.labels);
  }

  // one listener on the whole keyboard: works for any click/tap on a key (also on its label)
  // Swipe mode (touch): a finger that slides sideways scrolls the keyboard and plays nothing;
  // a tap plays when the finger lifts, or after a short moment if it stays still.
  bindPointer() {
    let pending = null;
    const fire = () => { if (pending) { clearTimeout(pending.t); const m = pending.m; pending = null; this.press(m, 'touch'); } };
    const drop = () => { if (pending) { clearTimeout(pending.t); pending = null; } };
    this.el.addEventListener('pointerdown', ev => {
      if (ev.button > 0) return;
      const k = ev.target.closest?.('.key');
      if (!k || !this.el.contains(k)) return;
      if (this.mode === 'swipe' && ev.pointerType !== 'mouse') {
        drop();
        pending = { m: +k.dataset.midi, x: ev.clientX, y: ev.clientY, t: setTimeout(fire, 140) };
        return;
      }
      ev.preventDefault();
      this.press(+k.dataset.midi, 'mouse');
    });
    this.el.addEventListener('pointermove', ev => { if (pending && Math.hypot(ev.clientX - pending.x, ev.clientY - pending.y) > 8) drop(); });
    this.el.addEventListener('pointerup', fire);
    this.el.addEventListener('pointercancel', drop);              // the browser took over: it is a swipe
    this.el.parentElement.addEventListener('scroll', drop, { passive: true });
  }

  setLabels(mode) {
    this.labels = mode;
    this.el.dataset.labels = mode;
  }

  press(m, source) {
    this.flash(m, 'pressed', 160);
    this.onPress && this.onPress(m, source);
  }

  flash(m, cls, ms = 300) {
    const k = this.keyEl(m);
    if (!k) return;
    k.classList.add(cls);
    clearTimeout(k['_t' + cls]);
    k['_t' + cls] = setTimeout(() => k.classList.remove(cls), ms);
  }

  mark(midis, cls) {
    for (const k of this.keys.values()) k.classList.remove(cls);
    for (const m of midis) { const k = this.keyEl(m); if (k) k.classList.add(cls); }
  }

  // scroll the keyboard so ALL the given keys are visible (centred on them)
  scrollTo(midis) {
    const box = this.el.parentElement;
    if (!midis.length || box.scrollWidth <= box.clientWidth) return;
    const ks = midis.map(m => this.keyEl(m)).filter(Boolean);
    if (!ks.length) return;
    const left = Math.min(...ks.map(k => k.offsetLeft)), right = Math.max(...ks.map(k => k.offsetLeft + k.offsetWidth));
    const view = box.scrollLeft, vw = box.clientWidth;
    if (left >= view + 8 && right <= view + vw - 8) return;   // already fully visible
    box.scrollTo({ left: Math.max(0, (left + right) / 2 - vw / 2), behavior: 'smooth' });
  }

  bindInputs() {
    window.addEventListener('keydown', ev => {
      if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
      const key = ev.key.toLowerCase();
      if (key === 'z') { this.baseC = Math.max(24, this.baseC - 12); this.onOctave?.(this.baseC); return; }
      if (key === 'x') { this.baseC = Math.min(96, this.baseC + 12); this.onOctave?.(this.baseC); return; }
      if (key in KEYMAP) { ev.preventDefault(); this.press(this.baseC + KEYMAP[key], 'keyboard'); }
    });
    if (!navigator.requestMIDIAccess) setTimeout(() => this.onMidiDevices?.(null));
    else {
      navigator.requestMIDIAccess().then(access => {
        const hook = () => {
          const names = [];
          for (const input of access.inputs.values()) {
            names.push(input.name);
            input.onmidimessage = msg => {
              const [st, note, vel] = msg.data;
              if ((st & 0xf0) === 0x90 && vel > 0) this.press(note, 'midi');
            };
          }
          this.onMidiDevices?.(names);
        };
        hook();
        access.onstatechange = hook;
      }).catch(() => this.onMidiDevices?.(null));
    }
  }
}

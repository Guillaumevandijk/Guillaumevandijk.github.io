// Small Web Audio piano-like synth. No samples, works offline.

let ctx = null;
let master = null;

// iPhone/iPad: play as "media" so the ring/silent switch does not mute it (Safari 16.4+)
try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}

export function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createDynamicsCompressor();
    master.threshold.value = -18;
    master.ratio.value = 4;
    const g = ctx.createGain();
    g.gain.value = 0.8;
    master.connect(g).connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});   // 'suspended', or 'interrupted' on iOS
  return ctx;
}

// iOS only lets a page start sound on a finished tap (finger up), not on touch-down, which is when the
// piano keys react. So unlock the audio on the first tap/click/key anywhere, with a silent blip.
function unlock() {
  const ac = audio();
  const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource();
  src.buffer = b; src.connect(ac.destination); src.start(0);
  if (ac.state === 'running') for (const ev of UNLOCK_EVENTS) document.removeEventListener(ev, unlock, true);
}
const UNLOCK_EVENTS = ['touchend', 'pointerup', 'click', 'keydown'];
for (const ev of UNLOCK_EVENTS) document.addEventListener(ev, unlock, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); });

const freq = m => 440 * Math.pow(2, (m - 69) / 12);

// Play one note. when: AudioContext time (default now). dur: seconds the key is held.
export function playNote(midi, { when = 0, dur = 0.6, vel = 0.8 } = {}) {
  const ac = audio();
  const t0 = Math.max(when || ac.currentTime, ac.currentTime);
  const f = freq(midi);
  const out = ac.createGain();
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = Math.min(12000, f * (4 + 6 * vel));
  lp.Q.value = 0.4;
  out.connect(lp).connect(master);

  // partials: fundamental + a few harmonics with faster decay
  const partials = [[1, 1], [2, 0.42], [3, 0.2], [4, 0.1], [5, 0.05]];
  const lowBoost = midi < 48 ? 1.25 : 1;
  const peak = 0.22 * vel * lowBoost;
  const decay = 0.9 + Math.max(0, (84 - midi)) * 0.035;   // low notes ring longer
  const held = Math.max(0.08, dur);
  const release = 0.25;
  const end = t0 + held + release + 0.05;
  out.gain.setValueAtTime(0, t0);
  out.gain.linearRampToValueAtTime(peak, t0 + 0.006);
  out.gain.setTargetAtTime(peak * 0.35, t0 + 0.006, decay * 0.25);
  out.gain.setTargetAtTime(0.0001, t0 + held, release / 3);
  for (const [mult, amp] of partials) {
    if (f * mult > 16000) continue;
    const o = ac.createOscillator();
    o.type = mult === 1 ? 'triangle' : 'sine';
    o.frequency.value = f * mult * (1 + (mult - 1) * 0.0004);   // slight inharmonicity
    const g = ac.createGain();
    g.gain.setValueAtTime(amp, t0);
    g.gain.setTargetAtTime(amp * 0.2, t0, decay * (0.6 / mult));
    o.connect(g).connect(out);
    o.start(t0);
    o.stop(end);
  }
  return end;
}

export function now() { return audio().currentTime; }

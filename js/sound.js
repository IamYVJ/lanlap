// sound.js: what the big screen plays. Every sound is made in code with Web
// Audio, so there are no sound files. Phones stay silent and buzz instead.

import { h, store } from './ui.js';

const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
const LEVEL = 0.8;
let ctx = null, master = null, muted = store.get('muted', false) === true;

const live = () => !!ctx && ctx.state === 'running' && !muted;

// ----------------------------------------------------------- on and off ---

// Browsers keep a page silent until someone clicks it or presses a key, and a
// race started from a phone does neither. Until then the button asks for it.
const blocked = () => !muted && ctx.state !== 'running';

const button = Ctx ? h('button', {
  class: 'sound', title: 'M key',
  onclick: (e) => {
    toggleSound();
    if (e.detail) button.blur(); // or Enter would press it again instead of starting the race
  },
}) : null;

function label() {
  const asks = blocked();
  button.textContent = muted ? 'Sound off' : asks ? 'Turn on sound' : 'Sound on';
  button.classList.toggle('asks', asks);
}

async function wake() {
  if (ctx.state === 'running' || document.hidden) return;
  try { await ctx.resume(); } catch { /* not allowed yet */ }
}

export function toggleSound() {
  if (!ctx) return;
  if (!blocked()) {
    muted = !muted;
    store.set('muted', muted);
    master.gain.setTargetAtTime(muted ? 0 : LEVEL, ctx.currentTime, 0.015);
  }
  label();
  if (!muted) wake().then(() => tone(660, { d: 0.09, v: 0.2 })); // proof that it works
}

export function startSound() {
  if (!Ctx || ctx) return;
  try { ctx = new Ctx(); } catch { return; }
  master = ctx.createGain();
  master.gain.value = muted ? 0 : LEVEL;
  // Eight cars and a fanfare together would clip, so squeeze the peaks.
  const squeeze = ctx.createDynamicsCompressor();
  master.connect(squeeze);
  squeeze.connect(ctx.destination);
  ctx.onstatechange = label;
  label();
  // Any click or key will do. The button and its key, M, look after themselves.
  const poke = (e) => { if (!button.contains(e.target) && !isSoundKey(e)) wake(); };
  for (const type of ['pointerup', 'click', 'keydown']) addEventListener(type, poke, true);
  // A hidden page stops racing, so its engines must not drone on.
  document.addEventListener('visibilitychange', () => { if (document.hidden) ctx.suspend(); else wake(); });
}

export const isSoundKey = (e) => e.type === 'keydown' && (e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.altKey;

// One button, moved from screen to screen. Null if this browser has no Web Audio.
export const soundButton = () => (ctx ? button : null);

// ------------------------------------------------------------- building ---

// One note. f: pitch in Hz, sliding to `to`; t: delay; d: length; v: loudness.
function tone(f, { to = f, t = 0, d = 0.15, v = 0.3, type = 'triangle' } = {}) {
  if (!live()) return;
  const at = ctx.currentTime + t, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, at);
  if (to !== f) o.frequency.exponentialRampToValueAtTime(to, at + d);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(v, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + d);
  o.connect(g); g.connect(master);
  o.start(at); o.stop(at + d + 0.02);
}

// ----------------------------------------------------------- the moments ---

// Three short beeps, then a long one an octave up.
export function beep(go = false) {
  tone(go ? 880 : 440, { d: go ? 0.7 : 0.18, v: 0.3 });
  tone(go ? 1760 : 880, { d: go ? 0.5 : 0.12, v: 0.08, type: 'square' });
}

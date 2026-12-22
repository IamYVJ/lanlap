// sound.js: what the big screen plays. Every sound is made in code with Web
// Audio, so there are no sound files. Phones stay silent and buzz instead.

import { h, store } from './ui.js';
import { WORLD } from './tracks.js';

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

// Left or right in the speakers, from where it is on the circuit.
function panned(x) {
  if (!ctx.createStereoPanner) return ctx.createGain(); // older Safari: straight down the middle
  const p = ctx.createStereoPanner();
  p.pan.value = side(x);
  return p;
}
const side = (x) => Math.max(-0.7, Math.min(0.7, (x / WORLD.w - 0.5) * 1.4));
const ease = (param, v, slow = 0.05) => param.setTargetAtTime(v, ctx.currentTime, slow);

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

// Two seconds of noise, the raw material for bumps and tyres.
let noise = null;
function noiseSource() {
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = ctx.createBufferSource();
  s.buffer = noise; s.loop = true;
  return s;
}

// ----------------------------------------------------------- the moments ---

// Three short beeps, then a long one an octave up.
export function beep(go = false) {
  tone(go ? 880 : 440, { d: go ? 0.7 : 0.18, v: 0.3 });
  tone(go ? 1760 : 880, { d: go ? 0.5 : 0.12, v: 0.08, type: 'square' });
}

// ------------------------------------------------------------- the race ---

// Where each gear starts and ends, as a share of top speed. They overlap, so
// a car sitting on a gear change doesn't flick between two.
const GEARS = [[0, 0.3], [0.24, 0.52], [0.45, 0.76], [0.68, 1.05]];
const engines = new Map(); // car id -> voice
let tuned = 0;

function engine(k) {
  const a = ctx.createOscillator(), b = ctx.createOscillator(), low = ctx.createGain();
  const tone = ctx.createBiquadFilter(), g = ctx.createGain(), p = panned(WORLD.w / 2);
  a.type = 'sawtooth'; b.type = 'square'; low.gain.value = 0.5;
  tone.type = 'lowpass'; tone.Q.value = 2;
  g.gain.value = 0;
  a.connect(tone); b.connect(low); low.connect(tone); tone.connect(g); g.connect(p); p.connect(master);
  a.start(); b.start();
  // Tune every car a little apart, or eight of them merge into one hum.
  return { a, b, tone, g, p, gear: 0, tune: 0.88 + (k % 8) * 0.035 };
}

function stopEngine(id, e) {
  engines.delete(id);
  ease(e.g.gain, 0);
  e.a.stop(ctx.currentTime + 0.4); e.b.stop(ctx.currentTime + 0.4);
}

// Follow the race. Called every frame; no race means silence.
export function drive(race) {
  if (!ctx || (race && ctx.currentTime - tuned < 0.04)) return; // 25 times a second is plenty
  tuned = ctx.currentTime;
  if (!race) tyres([]);
  const cars = race && (race.phase === 'countdown' || race.phase === 'racing') ? race.cars : [];
  for (const [id, e] of engines) if (!cars.some((c) => c.id === id)) stopEngine(id, e);
  if (!live()) return;
  tyres(cars, race);
  const share = 1 / Math.sqrt(cars.length || 1);
  cars.forEach((c, k) => {
    let e = engines.get(c.id);
    if (!e) engines.set(c.id, e = engine(k));
    const speed = Math.min(1, Math.hypot(c.vx, c.vy) / 400), gas = c.finished ? 0 : c.gas;
    while (speed > GEARS[e.gear][1]) e.gear++;
    while (speed < GEARS[e.gear][0]) e.gear--;
    const [from, to] = GEARS[e.gear];
    let revs = (e.gear ? 0.45 : 0.1) + (e.gear ? 0.55 : 0.9) * (speed - from) / (to - from);
    if (race.phase === 'countdown') revs = 0.1 + gas * 0.6; // revving on the grid
    const pitch = (46 + 74 * revs + e.gear * 9) * e.tune;
    ease(e.a.frequency, pitch); ease(e.b.frequency, pitch / 2);
    ease(e.tone.frequency, 260 + 700 * revs + 500 * gas);
    const loud = !c.connected ? 0 : (0.06 + 0.07 * revs + 0.05 * gas) * (c.bot ? 0.6 : 1) * (c.finished ? 0.4 : 1);
    ease(e.g.gain, loud * share);
    if (e.p.pan) ease(e.p.pan, side(c.x));
  });
}

let playing = 0; // when the current tune ends
function tune(notes, { gap = 0.1, d = 0.25, v = 0.2, bass = 0 } = {}) {
  if (!live()) return;
  playing = ctx.currentTime + notes.length * gap + d;
  notes.forEach((f, k) => {
    const long = k === notes.length - 1 ? d * 2 : d;
    tone(f, { t: k * gap, d: long, v });
    if (bass) tone(f / 2, { t: k * gap, d: long, v: bass, type: 'square' });
  });
}
// Cars cross the line close together. A small chime gives way to a tune already playing.
const chime = (...a) => { if (ctx && ctx.currentTime >= playing) tune(...a); };

export const join = () => chime([523, 784], { gap: 0.08, d: 0.14 });
export const lap = () => chime([659, 988], { v: 0.18 });
export const lastLap = () => tune([784, 784, 1175], { gap: 0.13, v: 0.22, bass: 0.1 });
export const home = () => chime([659, 784, 988]);
export const win = () => tune([523, 659, 784, 1047, 784, 1047], { gap: 0.13, d: 0.4, v: 0.26, bass: 0.09 });

let bumped = 0;
// A thump and a crunch. hard: 0 to 1. Two cars that hit each other both report it, so play one.
export function bump(x, hard) {
  if (!live() || ctx.currentTime - bumped < 0.05) return;
  const at = bumped = ctx.currentTime, v = 0.15 + 0.45 * hard, d = 0.12 + 0.12 * hard;
  const p = panned(x), o = ctx.createOscillator(), og = ctx.createGain();
  p.connect(master);
  o.frequency.setValueAtTime(150, at);
  o.frequency.exponentialRampToValueAtTime(45, at + d);
  og.gain.setValueAtTime(v, at);
  og.gain.exponentialRampToValueAtTime(0.0001, at + d);
  o.connect(og); og.connect(p);
  o.start(at); o.stop(at + d + 0.02);
  const n = noiseSource(), f = ctx.createBiquadFilter(), ng = ctx.createGain();
  f.type = 'lowpass'; f.frequency.value = 500 + 1500 * hard;
  ng.gain.setValueAtTime(v * 0.7, at);
  ng.gain.exponentialRampToValueAtTime(0.0001, at + d * 0.6);
  n.connect(f); f.connect(ng); ng.connect(p);
  n.start(at, Math.random()); n.stop(at + d);
}

// All the cars share one squeal and one rumble of grass, as loud as the worst of them.
let squeal = null, grass = null;
function hiss(type, f, q) {
  const n = noiseSource(), b = ctx.createBiquadFilter(), g = ctx.createGain();
  b.type = type; b.frequency.value = f; b.Q.value = q;
  g.gain.value = 0;
  n.connect(b); b.connect(g); g.connect(master);
  n.start();
  return g.gain;
}

function tyres(cars, race) {
  if (!squeal) {
    if (!cars.length) return;
    squeal = hiss('bandpass', 1150, 7);
    grass = hiss('lowpass', 420, 1);
  }
  let slide = 0, rough = 0;
  if (race?.phase === 'racing') for (const c of cars) {
    if (c.finished) continue;
    const part = c.bot ? 0.5 : 1, speed = Math.hypot(c.vx, c.vy);
    if (c.offroad) rough = Math.max(rough, part * Math.min(1, speed / 150));
    else slide = Math.max(slide, part * Math.min(1, (Math.abs(c.vy * Math.cos(c.a) - c.vx * Math.sin(c.a)) - 28) / 50)); // full lock at speed slides at 75 to 90
  }
  ease(squeal, slide * 0.5, 0.06);
  ease(grass, rough * 0.4, 0.06);
}

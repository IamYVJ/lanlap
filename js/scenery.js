// scenery.js: turns a circuit into a landscape: road, kerbs, barriers, stands
// and one of four settings. Everything is placed clear of where cars can go.

import { ROAD, bends, corners } from './tracks.js';
import { rgb, lin, random } from './gl.js';
import * as mk from './models.js';
import { Geo, M, shade } from './models.js';

const HALF = ROAD / 2, RUNOFF = HALF + 70, WALL = RUNOFF + 10;
const CROWD = ['#ff4d3d', '#2f6bff', '#ffc928', '#ffffff', '#17a673', '#ff7fb8', '#26303f', '#ff8a2b', '#8ad0ff'].map(rgb);

// sun: direction towards it. air: light from the open sky. Colours are light, not paint.
const THEMES = {
  Baseline: {
    place: 'Lakeside park',
    sun: [-0.62, 0.78, 0.36], light: lin('#fff0d2', 3.3), air: lin('#a9cdf5', 1.25), haze: lin('#cfe4f2'), exposure: 0.62,
    mown: ['#5f9640', '#548a3a'], wild: ['#3f7434', '#6b9143'], shore: '#d9c88d', water: ['#14648a', '#3fa9b4'],
    road: '#3b3f48', kerb: ['#e5322d', '#ffffff'], dust: [0.45, 0.62, 0.25], hills: 34, cloud: 0.55, trees: 'park', lake: true,
  },
  Kerning: {
    place: 'Red desert',
    sun: [0.66, 0.66, 0.4], light: lin('#ffe0b0', 3.7), air: lin('#9fc4ef', 1.1), haze: lin('#f3d2ab'), exposure: 0.66,
    mown: ['#d9965a', '#d08b50'], wild: ['#b9693c', '#d08a52'], shore: '#d6b87c', water: ['#0c7f8c', '#4fc4b8'],
    road: '#403c42', kerb: ['#1d8f8a', '#fff6e6'], dust: [0.85, 0.62, 0.38], hills: 46, cloud: 0.3, trees: 'desert', lake: true,
  },
  Ligature: {
    place: 'City at dusk',
    sun: [-0.8, 0.42, -0.25], light: lin('#ff9a6a', 1.5), air: lin('#7d8fe0', 1.0), haze: lin('#6d5f9c'), exposure: 1.1,
    mown: ['#3f7a5e', '#387056'], wild: ['#4c5470', '#565f80'], shore: '#5b628c', water: ['#1f2f6d', '#4a5fb5'],
    road: '#31343f', kerb: ['#ff3d6e', '#ffffff'], dust: [0.5, 0.52, 0.66], hills: 0, cloud: 0, trees: 'city', lake: false, lamps: true,
  },
  Ascender: {
    place: 'Winter forest',
    sun: [-0.6, 0.62, 0.5], light: lin('#fff0dc', 2.7), air: lin('#a4c6ff', 1.2), haze: lin('#dbe8f7'), exposure: 0.62,
    mown: ['#d3e1f2', '#c8d9ee'], wild: ['#eef4fb', '#dfe9f6'], shore: '#cfe0f0', water: ['#7fb6dd', '#b9def0'],
    road: '#3c414e', kerb: ['#1f5fe0', '#ffffff'], dust: [0.93, 0.96, 1], hills: 60, cloud: 0.4, trees: 'alpine', lake: true,
  },
};

export const theme = (track) => THEMES[track.name] || THEMES.Baseline;

// ------------------------------------------------------ distance to the road ---

export const FIELD = { x: -900, z: -1000, cell: 10, w: 340, h: 280 };

function measure(t) {
  const { x: X, z: Z, cell, w, h } = FIELD, out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = X + i * cell, z = Z + j * cell;
    let b = Infinity;
    for (let k = 0; k < t.n; k += 3) { const dx = t.xs[k] - x, dz = t.ys[k] - z, d = dx * dx + dz * dz; if (d < b) b = d; }
    out[j * w + i] = Math.sqrt(b);
  }
  return out;
}

function sampler(field) {
  const { x: X, z: Z, cell, w, h } = FIELD;
  return (x, z) => {
    const u = Math.max(0, Math.min(w - 1.001, (x - X) / cell)), v = Math.max(0, Math.min(h - 1.001, (z - Z) / cell));
    const i = u | 0, j = v | 0, f = u - i, g = v - j, o = j * w + i;
    return (field[o] * (1 - f) + field[o + 1] * f) * (1 - g) + (field[o + w] * (1 - f) + field[o + w + 1] * f) * g;
  };
}

function noise2(seed) {
  const r = random(seed), T = Float32Array.from({ length: 4096 }, r);
  const at = (i, j) => T[((i & 63) << 6) | (j & 63)], s = (f) => f * f * (3 - 2 * f);
  const one = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = s(x - i), g = s(y - j); return (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g; };
  return (x, y) => one(x, y) * 0.65 + one(x * 2.1 + 7, y * 2.1 + 3) * 0.35;
}

// ---------------------------------------------------------------- building ---

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function build(track) {
  const T = theme(track), t = track, seed = [...t.name].reduce((s, c) => s * 31 + c.charCodeAt(0), 7);
  const rnd = random(seed), noise = noise2(seed), field = measure(t), dist = sampler(field);
  const g = new Geo(300000);
  const inside = (x, z) => { let c = false; for (let i = 0, j = t.n - 1; i < t.n; j = i++) if ((t.ys[i] > z) !== (t.ys[j] > z) && x < (t.xs[j] - t.xs[i]) * (z - t.ys[i]) / (t.ys[j] - t.ys[i]) + t.xs[i]) c = !c; return c; };

  // The middle of the circuit, as far from the road as you can get: a lake.
  let lake = null;
  if (T.lake) {
    let best = 0;
    for (let z = 200; z < 720; z += 20) for (let x = 200; x < 1420; x += 20) { const d = dist(x, z); if (d > best && inside(x, z)) { best = d; lake = { x, z, r: (d - WALL) * 0.62 }; } }
    if (lake.r < 34) lake = null;
  }
  const wide = 1.5; // it is longer than it is deep
  const bank = (a) => lake.r * (1 + 0.12 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 5));
  const pond = (x, z) => { // how far out from the middle; below 1 is water
    if (!lake) return 9;
    const dx = (x - lake.x) / wide, dz = z - lake.z;
    return Math.hypot(dx, dz) / bank(Math.atan2(dz, dx));
  };
  const height = (x, z) => {
    let y = smooth(WALL + 20, WALL + 330, dist(x, z)) * T.hills * (noise(x / 170 + 9, z / 170 + 4) * 1.7 - 0.35);
    if (inside(x, z)) y *= 0.35;
    const rim = Math.min(x + 1000, 2600 - x, z + 1000, 1650 - z); // flat again where the far plain takes over
    return y * smooth(1.1, 1.9, pond(x, z)) * smooth(30, 260, rim);
  };

  ground(g, height);
  const land = g.n;
  if (lake) water(g, T, lake, bank);
  road(g, t, T, dist);
  barriers(g, t, T, dist, height);

  // Would something this tall, standing here, hide any road from the camera?
  const clear = (x, z, r, h) => {
    if (dist(x, z) < WALL + r + 4) return false;
    for (let y = 0; y <= h; y += 14) if (dist(x, z - y * 0.95) < HALF + 26 + r * 0.5) return false;
    return true;
  };
  const used = [];
  const free = (x, z, r) => used.every((u) => Math.hypot(u.x - x, u.z - z) > u.r + r);
  const claim = (x, z, r) => used.push({ x, z, r });
  if (lake) for (let a = -1; a <= 1; a++) claim(lake.x + a * lake.r * 0.7, lake.z, lake.r * 1.15);

  const towers = [];
  buildings(g, t, T, { rnd, clear, free, claim, dist, inside, height, towers });
  plants(g, T, { rnd, noise, clear, free, claim, dist, height, pond, inside });
  // What stands over the road comes last, because trackside() has its own.
  const over = g.n;
  gantry(g, t, T, ROAD + 34);
  const lamps = T.lamps ? lampPosts(g, t, dist) : [];

  return { geo: g, theme: T, field, lamps, lights: startLights(t), land, over, near: () => trackside(t, T, { dist, height, pond, towers, free, seed }) };
}

// ---------------------------------------------------------- from the ground ---

// What only a driver sees: grass, markings, corner boards and flags, and the
// backs of buildings that never face the high camera. Nothing stands where a
// car can go, so nothing can hit the windscreen.
function trackside(t, T, { dist, height, pond, towers, free, seed }) {
  const g = new Geo(120000), rnd = random(seed + 1), ink = rgb('#17181d'), white = rgb('#f6f7f8'), kerbs = T.kerb.map(rgb);
  const at = (i, o, y = 0) => { i = ((i % t.n) + t.n) % t.n; return [t.xs[i] - t.ty[i] * o, y, t.ys[i] + t.tx[i] * o]; };
  gantry(g, t, T, WALL * 2 + 8);

  // Dashes down the middle, to feel the speed by.
  const gap = Math.round(40 / t.step), long = Math.max(2, Math.round(14 / t.step));
  for (let i = gap; i < t.n - long; i += gap) for (let k = 0; k < long; k++) g.quad(at(i + k, -0.9, 0.44), at(i + k, 0.9, 0.44), at(i + k + 1, 0.9, 0.44), at(i + k + 1, -0.9, 0.44), rgb('#c9ccd4'));

  // Boards round the outside of every corner, pointing the way it goes.
  for (const c of corners(t)) {
    const side = -c.side, every = Math.max(4, Math.round(46 / t.step));
    for (let k = Math.round(c.len * 0.12); k <= c.len * 0.82; k += every) {
      const i = c.from + k, p = at(i, side * (WALL + 5));
      if (dist(p[0], p[2]) < WALL + 2) continue;
      const j = i % t.n; // face back down the road, a little more than square on
      g.at(p[0], 0, p[2], Math.atan2(t.ty[j], t.tx[j]) - side * 0.5);
      for (const z of [-11, 11]) g.box(1.4, 0, z, 1, 13, 1, ink);
      g.box(0, 10, 0, 1.2, 15, 31, rgb('#6d727c'), { base: true });
      g.quad([-0.7, 10.3, -15.2], [-0.7, 10.3, 15.2], [-0.7, 24.7, 15.2], [-0.7, 24.7, -15.2], c.level > 1 ? rgb('#ffd21f') : white);
      const s = c.side, col = c.level > 1 ? ink : kerbs[0], X = -0.85;
      for (const z0 of c.level === 3 ? [-9, 0, 9] : [-5, 5]) {
        const v = (z, y) => [X, y, z0 + z * s];
        for (const [y0, y1] of [[12, 17.5], [23, 17.5]]) { const q = [v(-4, y0), v(0, y0), v(4, y1), v(0, y1)]; g.quad(...q, col); }
      }
      g.reset();
    }
  }

  // Flags in runs along the barrier, or posts of light after dark.
  for (const s of [-1, 1]) for (let i = 0; i < t.n; i += Math.round(62 / t.step)) {
    const p = at(i, s * (WALL + 6));
    if (dist(p[0], p[2]) < WALL + 3 || !free(p[0], p[2], 5)) continue;
    g.at(p[0], height(p[0], p[2]) - 1, p[2], Math.atan2(t.ty[i], t.tx[i]) + 0.3);
    if (T.lamps) { g.box(0, 0, 0, 1.6, 24, 1.6, ink); g.box(0, 24, 0, 2, 9, 2, i % 2 ? kerbs[0] : rgb('#58c8ff'), { m: M.GLOW }); continue; }
    g.cone(0, 0, 0, 0.6, 0.35, 34, rgb('#d5d9de'), { sides: 5 });
    const c = (i / 3 | 0) % 2 ? kerbs[0] : white;
    for (let k = 0; k < 5; k++) { const w = (n) => 8.5 * Math.sin(0.5 + n * 0.5), z = (n) => Math.sin(n * 1.3) * 1.1; g.quad([0, 10 + k * 4.6, z(k)], [w(k), 10 + k * 4.6, z(k) + 0.6], [w(k + 1), 14.6 + k * 4.6, z(k + 1) + 0.6], [0, 14.6 + k * 4.6, z(k + 1)], k % 2 ? shade(c, 0.94) : c); }
  }
  g.reset();

  // Lamps lean over the road from behind the barrier.
  if (T.lamps) for (let k = 0; k < 34; k++) {
    const i = Math.round(k * t.n / 34), side = k % 2 ? 1 : -1, p = at(i, side * (WALL + 4));
    if (dist(p[0], p[2]) < WALL + 1) continue;
    g.at(p[0], 0, p[2], Math.atan2(t.tx[i] * -side, -t.ty[i] * -side));
    g.cone(0, 0, 0, 2.2, 1.4, 66, ink, { sides: 7 });
    g.box(30, 64, 0, 62, 1.6, 2, ink, { base: true });
    g.box(56, 62.4, 0, 16, 1.6, 5, rgb('#ffe9bd'), { m: M.GLOW, base: true });
    g.reset();
  }

  for (const w of towers) { g.at(w.x, w.y, w.z, w.turn); mk.windows(g, w.w, w.h, w.d, w.wall, rnd); }
  g.reset();

  // Tufts of grass, scrub or snow.
  const tint = { park: ['#4f8a35', '#6aa443', '#87b552'], desert: ['#b98a4e', '#8f9a55', '#cfa466'], city: ['#417a5c', '#4d8a68', '#356a52'], alpine: ['#b7c9de', '#8fa58f', '#dfe9f6'] }[T.trees].map(rgb);
  for (let k = 0; k < 5200; k++) {
    const i = Math.floor(rnd() * t.n), s = rnd() < 0.5 ? -1 : 1, o = HALF + 13 + rnd() * rnd() * 150, p = at(i, s * o);
    const d = dist(p[0], p[2]);
    if (d < HALF + 12 || Math.abs(d - WALL) < 5 || pond(p[0], p[2]) < 1.15) continue;
    const h = 1.5 + rnd() * 2.2 + (d > WALL ? 2 : 0), y = height(p[0], p[2]), col = tint[Math.floor(rnd() * 3)];
    for (let b = 0; b < 3; b++) {
      const a = rnd() * 6.28, c = Math.cos(a), z = Math.sin(a), x0 = p[0] + (rnd() - 0.5) * 3, z0 = p[2] + (rnd() - 0.5) * 3;
      g.tri([x0 - c * 0.8, y - 0.2, z0 - z * 0.8], [x0 + c * 0.8, y - 0.2, z0 + z * 0.8], [x0 + z * 1.2, y + h, z0 + c * 1.2], col, 0, [0, 1, 0], [0, 1, 0], [0, 1, 0]);
    }
  }
  return g;
}

function ground(g, height) {
  const S = 26, x0 = -1000, x1 = 2600, z0 = -1000, z1 = 1650, white = [255, 255, 255];
  const nx = Math.floor((x1 - x0) / S), nz = Math.floor((z1 - z0) / S);
  const H = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) H[j * (nx + 1) + i] = height(x0 + i * S, z0 + j * S);
  const at = (i, j) => H[Math.max(0, Math.min(nz, j)) * (nx + 1) + Math.max(0, Math.min(nx, i))];
  const P = (i, j) => [x0 + i * S, at(i, j), z0 + j * S];
  const N = (i, j) => { const a = at(i - 1, j) - at(i + 1, j), b = at(i, j - 1) - at(i, j + 1), d = Math.hypot(a, 2 * S, b); return [a / d, 2 * S / d, b / d]; };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = P(i, j), b = P(i, j + 1), c = P(i + 1, j + 1), d = P(i + 1, j);
    g.tri(a, b, c, white, M.GROUND, N(i, j), N(i, j + 1), N(i + 1, j + 1)); g.tri(a, c, d, white, M.GROUND, N(i, j), N(i + 1, j + 1), N(i + 1, j));
  }
  // A plain out to the horizon, for the low cameras of the lobby and front page.
  const X = x0 + nx * S, Z = z0 + nz * S, F = 9000;
  for (const [a, b, c, d] of [[-F, x0, -F, F], [X, F, -F, F], [x0, X, -F, z0], [x0, X, Z, F]]) g.quad([a, 0, c], [a, 0, d], [b, 0, d], [b, 0, c], white, M.GROUND);
}

// Deep water, shallows, then a strip of sand, each a ring round the last.
function water(g, T, lake, bank) {
  const N = 120, deep = rgb(T.water[0]), pale = rgb(T.water[1]), sand = rgb(T.shore), wet = shade(sand, 0.8);
  const P = (k, m, y) => { const a = (k / N) * Math.PI * 2, r = bank(a) * m; return [lake.x + Math.cos(a) * r * 1.5, y, lake.z + Math.sin(a) * r]; };
  const up = [0, 1, 0];
  for (let k = 0; k < N; k++) {
    const ring = (m0, m1, c0, c1, m, y) => {
      const a = P(k, m0, y), b = P(k + 1, m0, y), c = P(k + 1, m1, y), d = P(k, m1, y);
      g.vert(a, up, c0, m); g.vert(b, up, c0, m); g.vert(c, up, c1, m); g.vert(a, up, c0, m); g.vert(c, up, c1, m); g.vert(d, up, c1, m);
    };
    ring(0, 0.72, deep, deep, M.WATER, 0.8); ring(0.72, 0.95, deep, pale, M.WATER, 0.8); ring(0.95, 1, pale, [235, 248, 250], M.WATER, 0.8);
    ring(1, 1.03, wet, sand, 0, 0.8); ring(1.03, 1.09, sand, sand, 0, 0.8);
  }
}

function road(g, t, T, dist) {
  const P = (i, o, y) => { i = (i + t.n) % t.n; return [t.xs[i] - t.ty[i] * o, y, t.ys[i] + t.tx[i] * o]; };
  const strip = (i, a, b, y, col, m = 0, yb = y) => g.quad(P(i, a, y), P(i, b, yb), P(i + 1, b, yb), P(i + 1, a, y), col, m);
  // On the inside of a tight bend an offset line folds over itself. Skip the fold.
  const real = (i, o) => { const p = P(i, o, 0); return dist(p[0], p[2]) > Math.abs(o) - 2.5; };
  const tar = rgb(T.road), white = rgb('#f6f7f8');
  const bend = bends(t), kerbs = T.kerb.map(rgb);
  for (let i = 0; i < t.n; i++) {
    strip(i, -HALF, HALF, 0.3, tar, M.ROAD);
    for (const s of [-1, 1]) {
      if (real(i, s * HALF) && real(i + 1, s * HALF)) strip(i, s * (HALF - 2.6), s * (HALF + 0.2), 0.42, white);
      // Kerbs: along the inside of every bend, and on the outside of sharp ones.
      let near = 0;
      for (let k = -7; k <= 7; k++) near = Math.max(near, bend[(i + k + t.n) % t.n] * s, -bend[(i + k + t.n) % t.n] * s * 0.55);
      if (near > 0.0026 && real(i, s * (HALF + 9)) && real(i + 1, s * (HALF + 9))) {
        strip(i, s * (HALF - 0.6), s * (HALF + 8.4), 0.5, kerbs[Math.floor(i / 3) % 2], 0, 1.6);
        strip(i, s * (HALF + 8.4), s * (HALF + 9.4), 1.6, kerbs[Math.floor(i / 3) % 2], 0, 0);
      }
    }
  }
  // The strip above tears where a bend is tighter than the road is wide. Discs mend it.
  for (let i = 0; i < t.n; i += 2) {
    if (Math.abs(bend[i]) < 0.014) continue;
    for (let k = 0; k < 24; k++) {
      const p = (q) => [t.xs[i] + Math.cos(q / 24 * Math.PI * 2) * (HALF - 0.5), 0.26, t.ys[i] + Math.sin(q / 24 * Math.PI * 2) * (HALF - 0.5)];
      g.tri([t.xs[i], 0.26, t.ys[i]], p(k + 1), p(k), tar, M.ROAD);
    }
  }
  // Start line and grid slots, where Race.grid() puts the cars.
  const a = Math.atan2(t.ty[0], t.tx[0]), sq = (ROAD - 8) / 12;
  g.at(t.xs[0], 0.5, t.ys[0], a);
  for (let i = 0; i < 12; i++) for (let j = 0; j < 3; j++) {
    const x = (j - 1.5) * sq, z = -ROAD / 2 + 4 + i * sq;
    g.quad([x, 0, z], [x, 0, z + sq], [x + sq, 0, z + sq], [x + sq, 0, z], (i + j) % 2 ? rgb('#14151a') : white);
  }
  for (let k = 0; k < 8; k++) {
    const back = 34 + (k >> 1) * 46 + (k % 2) * 18, i = (t.n - Math.round(back / t.step)) % t.n, side = k % 2 ? 1 : -1;
    g.at(t.xs[i] - t.ty[i] * side * 18, 0.46, t.ys[i] + t.tx[i] * side * 18, Math.atan2(t.ty[i], t.tx[i]));
    const line = (x, z, w, d) => g.quad([x - w / 2, 0, z - d / 2], [x - w / 2, 0, z + d / 2], [x + w / 2, 0, z + d / 2], [x + w / 2, 0, z - d / 2], white);
    line(20, 0, 1.8, 23); line(14, -11, 12, 1.4); line(14, 11, 12, 1.4);
  }
  g.reset();
}

function barriers(g, t, T, dist, height) {
  const white = rgb('#fbfbfc'), acc = T.kerb.map(rgb), rail = rgb('#c3c9d1');
  for (const s of [-1, 1]) for (let i = 0; i < t.n; i++) {
    const at = (k, o) => { k %= t.n; return [t.xs[k] - t.ty[k] * s * o, t.ys[k] + t.tx[k] * s * o]; };
    const a = at(i, WALL), b = at(i + 1, WALL);
    if (dist(a[0], a[1]) < WALL - 2.5 || dist(b[0], b[1]) < WALL - 2.5) continue;
    // Boards in runs, with plain rail between.
    const run = Math.floor(i / 9), board = run % 4 === 0, H = 7.5, col = board ? acc[0] : run % 4 === 2 ? white : rail;
    const c = at(i + 1, WALL + 2), d = at(i, WALL + 2), y = -3, yy = board ? H + 1.5 : H;
    const p = ([x, z], h) => [x, h, z];
    g.quad(p(a, y), p(b, y), p(b, yy), p(a, yy), col); g.quad(p(c, y), p(d, y), p(d, yy), p(c, yy), shade(col, 0.8)); g.quad(p(a, yy), p(b, yy), p(c, yy), p(d, yy), shade(col, 1.05));
    if (board) { const m = (u, v, k) => [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k]; const e = m(a, d, -0.2), f = m(b, c, -0.2); g.quad(p(e, 3), p(f, 3), p(f, 5), p(e, 5), white); }
  }
}

const GANTRY = 46;
function gantry(g, t, T, w) {
  const a = Math.atan2(t.ty[0], t.tx[0]), ink = rgb('#1b1d23');
  g.at(t.xs[0] + t.tx[0] * 14, 0, t.ys[0] + t.ty[0] * 14, a);
  for (const s of [-1, 1]) { g.box(0, 0, s * w / 2, 5, GANTRY, 5, rgb('#f4f5f7')); g.box(0, 0, s * w / 2, 9, 4, 9, ink); }
  g.box(0, GANTRY - 3, 0, 5, 11, w + 5, ink, { lid: rgb(T.kerb[0]), base: true });
  g.reset();
}

// Where the lamps sit on the back of the gantry, facing the grid.
function startLights(t) {
  return [-1, 0, 1].map((k) => { const x = 10.5, z = k * 19; return [t.xs[0] + t.tx[0] * x - t.ty[0] * z, GANTRY + 9, t.ys[0] + t.ty[0] * x + t.tx[0] * z]; });
}

function buildings(g, t, T, { rnd, clear, free, claim, dist, inside, height, towers }) {
  // Which side of the start straight is away from the camera? Stands go there.
  const far = t.tx[0] > 0 ? -1 : 1;
  const roofs = { park: '#e5322d', desert: '#1d8f8a', city: '#ff3d6e', alpine: '#1f5fe0' };
  const stand = (i, side, w, rows) => {
    const x = t.xs[i] - t.ty[i] * side * (WALL + 9), z = t.ys[i] + t.tx[i] * side * (WALL + 9);
    const D = rows * 5.4 + 10, ux = -t.ty[i] * side, uz = t.tx[i] * side, vx = t.tx[i], vz = t.ty[i];
    for (const u of [0, D / 2, D]) for (const v of [-w / 2, 0, w / 2]) if (dist(x + ux * u + vx * v, z + uz * u + vz * v) < WALL + 4) return;
    for (const v of [-w / 2, 0, w / 2]) if (!free(x + ux * D / 2 + vx * v, z + uz * D / 2 + vz * v, D * 0.6)) return;
    if (uz > 0.35) return; // it would turn its back to the camera
    // Turn so that the seats rise away from the road.
    const ang = Math.atan2(ux, -uz);
    g.at(x, -1, z, ang);
    mk.grandstand(g, w, rows, rgb(roofs[T.trees]), CROWD, rnd);
    g.reset();
    for (let v = -w / 2; v <= w / 2; v += 30) claim(x + ux * D / 2 + vx * v, z + uz * D / 2 + vz * v, D * 0.6 + 8);
  };
  const S = (d) => (Math.round(d / t.step) + t.n * 2) % t.n;
  stand(S(-150), far, 180, 9); stand(S(60), far, 180, 9); stand(S(270), far, 150, 8);
  // More seats on the outside of the sharpest corners.
  const bend = bends(t), order = [...bend.keys()].sort((a, b) => Math.abs(bend[b]) - Math.abs(bend[a]));
  const done = [];
  for (const i of order) {
    if (done.length > 4) break;
    if (done.some((j) => { const d = Math.abs(i - j); return Math.min(d, t.n - d) < 70; })) continue;
    done.push(i); stand(i, bend[i] > 0 ? -1 : 1, 110, 7);
  }
  // Garages by the start, on the near side if there is room.
  const garages = [240, 180, 140].flatMap((w) => [-60, 0, 80, -140, 160, 240].map((d) => [d, w]));
  for (const [d, w] of garages) {
    const i = S(d), side = -far, x = t.xs[i] - t.ty[i] * side * (WALL + 26), z = t.ys[i] + t.tx[i] * side * (WALL + 26);
    if (![-0.5, 0, 0.5].every((u) => dist(x + u * w, z) > WALL + 17 && dist(x + u * w, z - 30) > HALF + 34 && free(x + u * w, z, 26))) continue;
    g.at(x, 0, z, 0);
    mk.pits(g, w, rgb(T.kerb[0]));
    g.reset();
    for (let v = -w / 2; v <= w / 2; v += 30) claim(x + v, z, 30);
    break;
  }
  const put = (n, r, h, box, make) => {
    for (let k = 0, tries = 0; k < n && tries < 900; tries++) {
      const x = box[0] + rnd() * (box[1] - box[0]), z = box[2] + rnd() * (box[3] - box[2]);
      if (!clear(x, z, r, h) || !free(x, z, r)) continue;
      claim(x, z, r); g.at(x, height(x, z), z, (rnd() - 0.5) * 0.6); make(); g.reset(); k++;
    }
  };
  const wide = [-180, 1780, -330, 1150], tight = [150, 1450, 150, 780];
  if (T.trees === 'park') {
    put(9, 17, 22, tight, () => mk.tent(g, 12, mk.pick(['#ff5a48', '#ffffff', '#2f6bff', '#ffc928'].map(rgb), rnd)));
    put(5, 30, 40, wide, () => mk.cabin(g, 40, 28, 18, rgb('#f6efe0'), rgb('#c8553d')));
  } else if (T.trees === 'desert') {
    put(8, 17, 22, tight, () => mk.tent(g, 12, mk.pick(['#1d8f8a', '#ffffff', '#ff7a3d', '#ffc928'].map(rgb), rnd)));
    const bands = ['#9c4a30', '#bf6a40', '#a04c31', '#c97a4c', '#ad5638'].map(rgb);
    put(16, 64, 60, [-150, 1750, -260, 1130], () => mk.mesa(g, 34 + rnd() * 18, 34 + rnd() * 34, bands, rnd));
  } else if (T.trees === 'alpine') {
    put(11, 28, 40, wide, () => mk.cabin(g, 36, 28, 17, rgb('#9a6a45'), rgb('#ffffff')));
  } else if (T.trees === 'city') {
    const walls = ['#5a628f', '#6d6a9c', '#475078', '#7a74a8', '#8a6f9a'].map(rgb);
    const block = (h0, h1) => () => {
      const w = 34 + rnd() * 22, h = h0 + rnd() * (h1 - h0), d = 30 + rnd() * 16, wall = mk.pick(walls, rnd);
      towers.push({ x: g.x, y: g.y, z: g.z, turn: Math.atan2(g.s, g.c), w, h, d, wall });
      mk.tower(g, w, h, d, wall, rnd);
    };
    put(46, 32, 120, wide, block(60, 140));
    put(90, 30, 60, wide, block(24, 58));
    put(16, 26, 24, tight, block(14, 24));
  }
}

function lampPosts(g, t, dist) {
  const out = [], ink = rgb('#2a2f45'), glow = rgb('#ffe9bd');
  for (let k = 0; k < 34; k++) {
    const i = Math.round(k * t.n / 34), side = k % 2 ? 1 : -1, off = HALF + 26;
    const x = t.xs[i] - t.ty[i] * side * off, z = t.ys[i] + t.tx[i] * side * off;
    // Never on another stretch of road.
    if (dist(x, z) < HALF + 20) continue;
    out.push([t.xs[i] - t.ty[i] * side * 14, t.ys[i] + t.tx[i] * side * 14]);
    g.at(x, 0, z, Math.atan2(t.tx[i] * -side, -t.ty[i] * -side));
    g.cone(0, 0, 0, 1.3, 0.9, 38, ink, { sides: 6 });
    g.box(7, 37, 0, 16, 1.2, 1.4, ink, { base: true });
    g.box(14, 36, 0, 7, 1.6, 3, glow, { m: M.GLOW, base: true });
    g.reset();
  }
  return out;
}

function plants(g, T, { rnd, noise, clear, free, dist, height, pond, inside }) {
  const kinds = {
    park: { n: 680, size: [24, 46], cols: ['#3a7436', '#477f38', '#5c8f3c', '#2f6636', '#7d9c42'], make: (h, c) => (noise(g.x / 300, g.z / 300) > 0.58 ? mk.pine : mk.roundTree)(g, h, c, rnd) },
    desert: { n: 420, size: [18, 32], cols: ['#4d8b57', '#3f7a50', '#69a063'], make: (h, c) => { const v = rnd(); if (pond(g.x, g.z) < 1.9) mk.palm(g, h * 1.45, c, rnd); else if (v < 0.45) mk.cactus(g, h, c, rnd); else if (v < 0.75) mk.rock(g, h * 0.36, rgb('#c97b4c'), rnd); else g.blob(0, 1, 0, h * 0.2, rgb('#9a9b57'), { m: M.LEAF, rnd, squash: 0.7 }); } },
    city: { n: 200, size: [16, 26], cols: ['#3f7d6a', '#35705f', '#4f8f74'], make: (h, c) => mk.roundTree(g, h, c, rnd) },
    alpine: { n: 640, size: [30, 58], cols: ['#2f6b57', '#28604f', '#3d7a5f'], make: (h, c) => mk.pine(g, h, c, rnd, rgb('#f7fbff')) },
  };
  const k = kinds[T.trees], cols = k.cols.map(rgb);
  let made = 0;
  for (let tries = 0; tries < k.n * 10 && made < k.n; tries++) {
    const x = -250 + rnd() * 2100, z = -520 + rnd() * 1650;
    // Woods and clearings, thicker away from the road.
    if (noise(x / 130, z / 130) + (dist(x, z) > 260 ? 0.1 : 0) < 0.4 + rnd() * 0.16) continue;
    const h = k.size[0] + rnd() * (k.size[1] - k.size[0]), r = h * 0.3;
    if (pond(x, z) < 1.2 || !clear(x, z, r, h) || !free(x, z, r + 4)) continue;
    g.at(x, height(x, z) - 0.5, z, rnd() * 6.28);
    k.make(h, cols);
    made++;
  }
  // Something small by the lake.
  if (T.trees === 'desert') for (let a = 0; a < 60; a++) {
    const x = 150 + rnd() * 1300, z = 150 + rnd() * 650, p = pond(x, z), h = 30 + rnd() * 16;
    if (p < 1.12 || p > 1.7 || !clear(x, z, 4, h)) continue;
    g.at(x, height(x, z), z, 0); mk.palm(g, h, cols, rnd);
  }
  g.reset();
}

// models.js: shapes made in code. A Geo collects triangles; the rest of the
// file adds things to one. Units are the world's: a car is 30 long, so about
// 6.5 units make a metre. y is up.

import { cross, norm, rgb, random } from './gl.js';

// What a surface is made of. The shaders in view.js know these numbers.
export const M = { MATTE: 0, GROUND: 1, ROAD: 2, WATER: 3, PAINT: 4, TRIM: 5, GLASS: 6, WHEEL: 7, BRAKE: 8, GLOW: 9, LEAF: 10 };

const STRIDE = 20;

export class Geo {
  constructor(room = 4096) {
    this.n = 0;
    this.balls = []; // where each leafy ball starts, so that far ones can be drawn simpler
    this.grow(room);
    this.reset();
  }

  grow(room) {
    const old = this.u8;
    this.room = room;
    const b = new ArrayBuffer(room * STRIDE);
    this.f32 = new Float32Array(b); this.i8 = new Int8Array(b); this.u8 = new Uint8Array(b);
    if (old) this.u8.set(old);
  }

  bytes() { return this.u8.subarray(0, this.n * STRIDE); }

  // Where the next shapes go: moved to (x, y, z), turned about y, scaled.
  at(x, y, z, turn = 0, s = 1, sy = s) {
    this.x = x; this.y = y; this.z = z; this.c = Math.cos(turn); this.s = Math.sin(turn); this.k = s; this.ky = sy;
    return this;
  }
  reset() { return this.at(0, 0, 0); }

  vert(p, n, col, m) {
    if (this.n === this.room) this.grow(this.room * 2);
    const i = this.n++, f = i * 5, b = i * STRIDE;
    const x = p[0] * this.k, z = p[2] * this.k;
    this.f32[f] = this.x + x * this.c - z * this.s;
    this.f32[f + 1] = this.y + p[1] * this.ky;
    this.f32[f + 2] = this.z + x * this.s + z * this.c;
    this.i8[b + 12] = (n[0] * this.c - n[2] * this.s) * 127;
    this.i8[b + 13] = n[1] * 127;
    this.i8[b + 14] = (n[0] * this.s + n[2] * this.c) * 127;
    this.u8[b + 16] = col[0]; this.u8[b + 17] = col[1]; this.u8[b + 18] = col[2]; this.u8[b + 19] = m;
  }

  // Corners run anticlockwise seen from outside.
  tri(a, b, c, col, m = 0, na, nb, nc) {
    if (!na) na = nb = nc = norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
    this.vert(a, na, col, m); this.vert(b, nb, col, m); this.vert(c, nc, col, m);
  }
  quad(a, b, c, d, col, m = 0) { this.tri(a, b, c, col, m); this.tri(a, c, d, col, m); }

  // A box standing on y, w along x and d along z. top: how much the lid shrinks.
  box(x, y, z, w, h, d, col, { m = 0, top = 1, lid = col, base = false } = {}) {
    const a = w / 2, b = d / 2, A = a * top, B = b * top, Y = y + h;
    const p = [[x - a, y, z - b], [x + a, y, z - b], [x + a, y, z + b], [x - a, y, z + b]];
    const q = [[x - A, Y, z - B], [x + A, Y, z - B], [x + A, Y, z + B], [x - A, Y, z + B]];
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(p[j], p[i], q[i], q[j], col, m); }
    this.quad(q[3], q[2], q[1], q[0], lid, m);
    if (base) this.quad(p[0], p[1], p[2], p[3], col, m);
  }

  // A round, tapering post. r1 = 0 makes a cone.
  cone(x, y, z, r0, r1, h, col, { m = 0, sides = 8, lid = col } = {}) {
    const slope = (r0 - r1) / h;
    const ring = (k, r, yy) => { const a = (k / sides) * Math.PI * 2; return [x + Math.cos(a) * r, yy, z + Math.sin(a) * r]; };
    const nor = (k) => { const a = (k / sides) * Math.PI * 2; return norm([Math.cos(a), slope, Math.sin(a)]); };
    for (let k = 0; k < sides; k++) {
      const a = ring(k, r0, y), b = ring(k + 1, r0, y), c = ring(k + 1, r1, y + h), d = ring(k, r1, y + h);
      this.tri(b, a, d, col, m, nor(k + 1), nor(k), nor(k));
      if (r1 > 0) { this.tri(b, d, c, col, m, nor(k + 1), nor(k), nor(k + 1)); this.tri([x, y + h, z], c, d, lid, m); }
    }
  }

  // A lumpy ball: leaves, bushes and, with flat faces, rocks.
  blob(x, y, z, r, col, { m = 0, lump = 0.12, flat = false, squash = 1, rnd = Math.random } = {}) {
    const pts = BALL.pts.map((p) => { const k = r * (1 - lump + rnd() * lump * 2); return [x + p[0] * k, y + p[1] * k * squash, z + p[2] * k]; });
    if (m === M.LEAF && !flat) this.balls.push(this.n);
    for (const [a, b, c] of BALL.faces) {
      if (flat) this.tri(pts[a], pts[b], pts[c], col, m);
      else this.tri(pts[a], pts[b], pts[c], col, m, BALL.pts[a], BALL.pts[b], BALL.pts[c]);
    }
  }

  // Skin a row of outlines, each a closed ring of the same number of points.
  loft(rings, col, m, caps = true) {
    const N = rings[0].length, paint = typeof col === 'function' ? col : () => [col, m];
    const nors = rings.map((r) => r.map(() => [0, 0, 0]));
    const faces = [];
    const add = (i, j, n) => { const t = nors[i][j]; t[0] += n[0]; t[1] += n[1]; t[2] += n[2]; };
    for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < N; j++) {
      const k = (j + 1) % N, a = rings[i][j], b = rings[i + 1][j], c = rings[i + 1][k], d = rings[i][k];
      const n = cross([c[0] - a[0], c[1] - a[1], c[2] - a[2]], [d[0] - b[0], d[1] - b[1], d[2] - b[2]]);
      add(i, j, n); add(i + 1, j, n); add(i + 1, k, n); add(i, k, n);
      faces.push([i, j, k]);
    }
    for (const r of nors) for (let j = 0; j < N; j++) r[j] = norm(r[j]);
    for (const [i, j, k] of faces) {
      const [c, mm] = paint(i, j), v = [[i, j], [i + 1, j], [i + 1, k], [i, k]];
      const P = v.map(([p, q]) => rings[p][q]), Q = v.map(([p, q]) => nors[p][q]);
      this.tri(P[0], P[1], P[2], c, mm, Q[0], Q[1], Q[2]); this.tri(P[0], P[2], P[3], c, mm, Q[0], Q[2], Q[3]);
    }
    if (!caps) return;
    for (const [i, flip] of [[0, false], [rings.length - 1, true]]) {
      const r = rings[i], [c, mm] = paint(Math.min(i, rings.length - 2), -1);
      const mid = [0, 1, 2].map((q) => r.reduce((s, p) => s + p[q], 0) / N);
      for (let j = 0; j < N; j++) { const a = r[j], b = r[(j + 1) % N]; if (flip) this.tri(mid, b, a, c, mm); else this.tri(mid, a, b, c, mm); }
    }
  }
}

// A ball of 42 points and 80 faces. Every four faces in a row cut up one larger
// one, whose corners are the first points of the first three; seats.js relies on it.
const BALL = (() => {
  const g = (1 + Math.sqrt(5)) / 2;
  const pts = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(norm);
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const mids = new Map();
  const mid = (a, b) => {
    const k = Math.min(a, b) * 100 + Math.max(a, b);
    if (!mids.has(k)) { mids.set(k, pts.length); pts.push(norm([0, 1, 2].map((i) => pts[a][i] + pts[b][i]))); }
    return mids.get(k);
  };
  faces = faces.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [b, y, x], [c, z, y], [x, y, z]]; });
  return { pts, faces };
})();

// ---------------------------------------------------------------- the car ---

const INK = rgb('#17181c'), GREY = rgb('#3a3d44'), LAMP = rgb('#fff6dc'), RED = rgb('#ff2a1c');

// A toy touring car, nose along +x. PAINT takes the driver's colour, TRIM the
// stripe that shows up on it.
export function car() {
  const g = new Geo(8192);
  // x, half width, belly, shoulder height, top height
  const body = [
    [-15.4, 6, 2.8, 5.4, 5.8], [-14.8, 7.4, 1.9, 6.4, 6.7], [-12.4, 8.3, 1.5, 7, 7.1], [-8, 8.4, 1.5, 7, 7], [-4.6, 7.6, 1.5, 6.1, 6.6],
    [1, 7.4, 1.5, 5.8, 6.5], [5.6, 8, 1.5, 6.2, 6.4], [9.4, 8.3, 1.5, 6, 6], [12.6, 7.8, 1.5, 4.9, 5.1], [14.8, 6.2, 1.7, 3.6, 3.9], [15.6, 4.8, 2.1, 2.8, 3.1]];
  const ring = ([x, w, y0, ys, yt]) => {
    const half = [[w * 0.9, y0], [w, y0 + 0.4], [w, ys * 0.62 + y0 * 0.38], [w * 0.97, ys * 0.9], [w * 0.86, ys], [w * 0.4, yt], [w * 0.15, yt]];
    return [...half.map(([z, y]) => [x, y, z]), ...half.reverse().map(([z, y]) => [x, y, -z])];
  };
  g.loft(body.map(ring), (i, j) => {
    if (j === 6) return [INK, M.TRIM];
    if (j === 13 || j === 0 || j === 12 || (j < 0 && i)) return [INK, M.MATTE]; // belly, sills and grille
    return [INK, M.PAINT];
  });
  // Cabin: glass all round, with the roof painted.
  const cab = [[-10.6, 4.4, 6.4, 6.8], [-7.6, 5.2, 6, 9.9], [-5.6, 5.1, 5.8, 10.6], [0, 5, 5.8, 10.5], [4.8, 5.2, 5.7, 6.4]];
  g.loft(cab.map(([x, w, y0, y1]) => {
    const half = [[w * 1.2, y0], [w * 1.02, y0 + (y1 - y0) * 0.82], [w * 0.88, y1], [w * 0.24, y1 + 0.2]];
    return [...half.map(([z, y]) => [x, y, z]), ...half.reverse().map(([z, y]) => [x, y, -z])];
  }), (i, j) => (i === 2 || i === 1) && (j === 2 || j === 4) ? [INK, M.PAINT] : (i === 2 || i === 1) && j === 3 ? [INK, M.TRIM] : [INK, M.GLASS]);
  // Wing.
  for (const s of [-1, 1]) g.box(-13.4, 6, s * 4.6, 1.6, 3.4, 0.7, INK);
  g.box(-14.2, 9.3, 0, 3.6, 0.8, 15.4, INK, { m: M.PAINT, base: true });
  for (const s of [-1, 1]) g.box(-14.2, 8, s * 8, 4.6, 2.9, 0.5, INK);
  // Bumper and number plate, splitter, mirrors, lights, exhausts.
  g.box(-15.2, 1.3, 0, 1, 1.9, 12.6, INK, { base: true });
  g.box(-15.4, 3.5, 0, 0.5, 1.2, 4, rgb('#f4f5f7'), { base: true });
  g.box(14.2, 1, 0, 3, 0.7, 13.4, INK);
  for (const s of [-1, 1]) {
    g.box(3.6, 6.2, s * 7.5, 1.4, 1.3, 1.6, INK, { m: M.PAINT });
    g.quad([12.4, 5.3, s * 6.6], [14.7, 4, s * 5.6], [14.5, 4.2, s * 3.8], [12.3, 5.4, s * 4.6], LAMP, M.GLOW);
    g.box(-15.35, 4.2, s * 4.2, 0.7, 1.2, 2.9, RED, { m: M.BRAKE, base: true });
    g.box(-15.7, 1.6, s * 3, 1, 1, 1.7, GREY, { base: true });
  }
  // Wheels: the front pair is turned in the shader.
  for (const x of [-9.3, 9.3]) for (const s of [-1, 1]) wheel(g, x, 2.7, s * 7.1, 2.7, 2.9, x > 0 ? M.WHEEL : M.MATTE);
  return g;
}

function wheel(g, x, y, z, r, w, m) {
  const N = 14, tyre = rgb('#101114'), rim = rgb('#c9ccd2');
  const p = (k, rr, zz) => { const a = (k / N) * Math.PI * 2; return [x + Math.cos(a) * rr, y + Math.sin(a) * rr, zz]; };
  for (let k = 0; k < N; k++) {
    const a = p(k, r, z - w / 2), b = p(k + 1, r, z - w / 2), c = p(k + 1, r, z + w / 2), d = p(k, r, z + w / 2);
    g.quad(a, b, c, d, tyre, m);
    for (const s of [-1, 1]) {
      const zz = z + s * w / 2, mid = [x, y, zz], q = [p(k, r, zz), p(k + 1, r, zz)], i = [p(k, r * 0.6, zz + s * 0.05), p(k + 1, r * 0.6, zz + s * 0.05)];
      if (s > 0) { g.tri(mid, q[0], q[1], tyre, m); g.tri([x, y, zz + 0.05], i[0], i[1], k % 2 ? rim : GREY, m); }
      else { g.tri(mid, q[1], q[0], tyre, m); g.tri([x, y, zz - 0.05], i[1], i[0], k % 2 ? rim : GREY, m); }
    }
  }
}

// ---------------------------------------------------------------- scenery ---

const pick = (list, rnd) => list[Math.floor(rnd() * list.length)];
export const shade = (c, k) => c.map((v) => Math.max(0, Math.min(255, v * k)));

export function roundTree(g, h, cols, rnd) {
  const c = pick(cols, rnd), r = h * 0.36;
  g.cone(0, -2, 0, h * 0.06, h * 0.04, h * 0.5, rgb('#6b4a33'), { sides: 6 });
  g.blob(0, h * 0.62, 0, r, c, { m: M.LEAF, rnd });
  g.blob(r * 0.55, h * 0.5, r * 0.35, r * 0.68, shade(c, 0.92), { m: M.LEAF, rnd });
  g.blob(-r * 0.5, h * 0.54, -r * 0.4, r * 0.7, shade(c, 1.06), { m: M.LEAF, rnd });
}

export function pine(g, h, cols, rnd, snow = null) {
  const c = pick(cols, rnd);
  g.cone(0, -2, 0, h * 0.045, h * 0.035, h * 0.3, rgb('#5a4030'), { sides: 6 });
  for (let k = 0; k < 4; k++) {
    const y = h * (0.14 + k * 0.19), r = h * (0.27 - k * 0.055), t = h * 0.32;
    g.cone(0, y, 0, r, 0, t, shade(c, 0.9 + k * 0.07), { m: M.LEAF, sides: 9 });
    if (snow) g.cone(0, y + t * 0.3, 0, r * 0.74, 0, t * 0.74, snow, { sides: 9 });
  }
}

export function palm(g, h, cols, rnd) {
  const bend = 0.12 + rnd() * 0.12, turn = rnd() * 7;
  const at = (t) => [Math.cos(turn) * bend * h * t * t, h * t, Math.sin(turn) * bend * h * t * t];
  for (let k = 0; k < 6; k++) { const p = at(k / 6); g.cone(p[0], p[1] - 1, p[2], h * 0.035, h * 0.027, h / 6 + 2, rgb(k % 2 ? '#9a7350' : '#8a6545'), { sides: 6 }); }
  const [x, y, z] = at(1), c = pick(cols, rnd);
  for (let k = 0; k < 9; k++) {
    const a = turn + (k / 9) * 6.283, L = h * (0.36 + rnd() * 0.08), dx = Math.cos(a), dz = Math.sin(a), w = h * 0.055;
    const P = (t) => [x + dx * L * t, y + L * (0.42 * t - 0.8 * t * t), z + dz * L * t];
    for (let i = 0; i < 4; i++) {
      const p = P(i / 4), q = P((i + 1) / 4), wp = w * Math.sin(Math.PI * (0.15 + 0.85 * i / 4)), wq = w * Math.sin(Math.PI * (0.15 + 0.85 * (i + 1) / 4));
      const a1 = [p[0] - dz * wp, p[1] - wp * 0.5, p[2] + dx * wp], b1 = [q[0] - dz * wq, q[1] - wq * 0.5, q[2] + dx * wq];
      const a2 = [p[0] + dz * wp, p[1] - wp * 0.5, p[2] - dx * wp], b2 = [q[0] + dz * wq, q[1] - wq * 0.5, q[2] - dx * wq];
      const s = shade(c, 0.85 + 0.25 * i / 4);
      g.quad(p, a1, b1, q, s, M.LEAF); g.quad(p, q, b2, a2, shade(s, 0.93), M.LEAF);
      g.quad(q, b1, a1, p, shade(s, 0.7), M.LEAF); g.quad(a2, b2, q, p, shade(s, 0.7), M.LEAF);
    }
  }
}

export function cactus(g, h, cols, rnd) {
  const c = pick(cols, rnd), r = h * 0.1;
  const post = (x, y, z, rr, hh) => { g.cone(x, y, z, rr, rr * 0.92, hh, c, { m: M.LEAF, sides: 8 }); g.blob(x, y + hh, z, rr * 0.95, c, { m: M.LEAF, lump: 0 }); };
  post(0, -2, 0, r, h);
  for (const s of [-1, 1]) {
    if (rnd() < 0.2) continue;
    const y = h * (0.3 + rnd() * 0.2), a = s * h * 0.24;
    g.box(a / 2, y - r * 0.6, 0, Math.abs(a), r * 1.2, r * 1.2, c, { m: M.LEAF, base: true });
    post(a, y - r * 0.6, 0, r * 0.7, h * (0.28 + rnd() * 0.15));
  }
}

export function rock(g, r, col, rnd) { g.blob(0, r * 0.25, 0, r, shade(col, 0.9 + rnd() * 0.2), { flat: true, lump: 0.22, squash: 0.75, rnd }); }

// A flat-topped desert hill in bands of colour.
export function mesa(g, r, h, cols, rnd) {
  const N = 14, wob = Array.from({ length: N }, () => 0.82 + rnd() * 0.36), L = cols.length;
  const p = (k, t, y) => { const a = (k / N) * 6.283; return [Math.cos(a) * r * wob[k % N] * t, y, Math.sin(a) * r * wob[k % N] * t]; };
  let t = 1.25;
  for (let i = 0; i < L; i++) {
    const y0 = h * i / L - (i ? 0 : 6), y1 = h * (i + 1) / L, t1 = t - 0.13, t2 = i === L - 1 ? t1 : t1 - 0.05 * (i % 2);
    for (let k = 0; k < N; k++) { g.quad(p(k + 1, t, y0), p(k, t, y0), p(k, t1, y1), p(k + 1, t1, y1), cols[i]); g.quad(p(k + 1, t1, y1), p(k, t1, y1), p(k, t2, y1), p(k + 1, t2, y1), cols[i]); }
    t = t2;
  }
  for (let k = 0; k < N; k++) g.tri([0, h, 0], p(k + 1, t, h), p(k, t, h), shade(cols[L - 1], 1.08));
}

// Rows of seats rising away from the road (towards -z), full of people.
export function grandstand(g, w, rows, roof, crowd, rnd, full = 0.86) {
  const step = 5.4, rise = 3.8, seat = rgb('#e9ebee');
  for (let r = 0; r < rows; r++) {
    g.box(0, 0, -r * step - step / 2, w, 5 + r * rise, step, seat, { lid: rgb(r % 2 ? '#d7dade' : '#e4e7ea') });
    for (let x = -w / 2 + 3; x < w / 2 - 2; x += 3.7) {
      if (rnd() > full || Math.abs(((x + w / 2) % 62) - 31) > 28.5) continue; // stairs between blocks
      const y = 5 + r * rise, c = pick(crowd, rnd), px = x + rnd(), pz = -r * step - 2.6 + rnd();
      g.box(px, y, pz, 2.3, 3.2 + rnd() * 1.4, 1.8, c, { top: 0.8 });
      g.box(px, y + 4.4, pz, 1.8, 1.9, 1.8, pick(SKIN, rnd));
    }
  }
  const D = rows * step, H = 5 + rows * rise + 17;
  g.box(0, 0, -D - 2, w, H - 6, 3, rgb('#cfd3d8'));
  for (let x = -w / 2 + 4; x <= w / 2; x += (w - 8) / 4) g.cone(x, 0, -D, 1.1, 1.1, H, rgb('#f4f5f6'), { sides: 6 });
  // A roof over the back rows only, so the crowd still shows from above.
  const a = -D - 7, b = -D * 0.62;
  g.quad([-w / 2 - 4, H + 5, b], [w / 2 + 4, H + 5, b], [w / 2 + 4, H - 1, a], [-w / 2 - 4, H - 1, a], roof);
  g.quad([-w / 2 - 4, H - 2, a], [w / 2 + 4, H - 2, a], [w / 2 + 4, H + 4, b], [-w / 2 - 4, H + 4, b], shade(roof, 0.7));
  g.box(0, H + 3.4, b, w + 8, 2, 1.4, rgb('#ffffff'));
}
const SKIN = ['#f0c8a0', '#c98d5e', '#8d5a3a', '#e3b08a', '#5f3b28'].map(rgb);

// A long, low garage block with a glass front facing +z.
export function pits(g, w, accent) {
  const white = rgb('#f3f4f6'), glass = rgb('#27303c');
  g.box(0, 0, 0, w, 15, 34, white, { lid: rgb('#d9dce1') });
  g.box(0, 15, -3, w - 14, 12, 24, glass, { m: M.GLASS, lid: rgb('#c4c9d0') });
  g.box(0, 27, -2, w - 6, 2.4, 32, white, { base: true });
  g.box(0, 29.4, 13.4, w - 6, 1.8, 1.4, accent);
  const n = Math.floor(w / 22);
  for (let i = 0; i < n; i++) g.box((i - (n - 1) / 2) * 22, 0, 17.2, 16, 11, 0.8, rgb('#50565f'));
  for (let i = 0; i < n; i += 2) g.box((i - (n - 1) / 2) * 22, 29.4, -8, 9, 4, 7, rgb('#aeb4bc'));
}

export function tent(g, r, col) {
  g.cone(0, 0, 0, r, r, 7, rgb('#ffffff'), { sides: 4 });
  g.cone(0, 7, 0, r * 1.12, 0, r * 0.75, col, { sides: 4 });
}

export function cabin(g, w, d, h, wall, roof) {
  g.box(0, 0, 0, w, h, d, wall);
  g.box(0, h * 0.3, d / 2, w * 0.2, h * 0.5, 0.8, rgb('#ffd98a'), { m: M.GLOW });
  const R = h + d * 0.42, e = 3, y = h - 1.5;
  const L = -w / 2 - e, S = w / 2 + e, D = d / 2 + e;
  g.quad([L, y, D], [S, y, D], [S, R, 0], [L, R, 0], roof); g.quad([S, y, -D], [L, y, -D], [L, R, 0], [S, R, 0], roof);
  g.tri([L + e, y, D - e], [L + e, R - 1.4, 0], [L + e, y, -D + e], wall); g.tri([S - e, y, -D + e], [S - e, R - 1.4, 0], [S - e, y, D - e], wall);
  g.box(w * 0.28, h, -d * 0.2, 4, d * 0.42 + 3, 4, rgb('#8f8a86'));
}

// A tower with a grid of windows, some of them lit.
export function tower(g, w, h, d, wall, rnd, lit = 0.45) {
  g.box(0, 0, 0, w, h, d, wall, { lid: shade(wall, 1.15) });
  const warm = rgb('#ffcf7a'), cool = rgb('#bfe3ff'), dark = shade(wall, 0.6);
  for (let y = 7; y < h - 6; y += 9) {
    for (let x = -w / 2 + 6; x < w / 2 - 3; x += 8) {
      const on = rnd() < lit;
      g.box(x, y, d / 2, 4.4, 5, 0.6, on ? (rnd() < 0.8 ? warm : cool) : dark, { m: on ? M.GLOW : M.GLASS });
    }
    for (let z = -d / 2 + 6; z < d / 2 - 3; z += 8) for (const s of [-1, 1]) {
      const on = rnd() < lit;
      g.box(s * w / 2, y, z, 0.6, 5, 4.4, on ? warm : dark, { m: on ? M.GLOW : M.GLASS });
    }
  }
  g.box(0, h, 0, w - 4, 1.2, d - 4, shade(wall, 0.8));
  g.box(w * 0.12, h, -d * 0.1, w * 0.36, 7, d * 0.36, shade(wall, 1.25));
}

// The windows on the far side of a tower, which only drivers see.
export function windows(g, w, h, d, wall, rnd, lit = 0.45) {
  const warm = rgb('#ffcf7a'), dark = shade(wall, 0.6);
  for (let y = 7; y < h - 6; y += 9) for (let x = -w / 2 + 6; x < w / 2 - 3; x += 8) { const on = rnd() < lit; g.box(x, y, -d / 2, 4.4, 5, 0.6, on ? warm : dark, { m: on ? M.GLOW : M.GLASS }); }
}

// The inside of a car from the driver's eyes, which are at 0, 0, 0: the bonnet
// in the driver's colour, the dashboard, and the wheel with two gloved hands.
export const HUB = [4.3, -3, 0];
export function cockpit() {
  const g = new Geo(6000), dark = rgb('#1d1f25');
  // Bonnet: x, half width, height in the middle, height at the edge.
  const hood = [[6.2, 9.4, -4.0, -4.7], [9, 9.2, -4.15, -4.8], [13, 8.7, -4.75, -5.45], [17, 7.9, -5.65, -6.5], [20, 6.8, -6.6, -7.7], [21.6, 5.6, -7.5, -8.8]];
  g.loft(hood.map(([x, w, m, e]) => {
    const half = [[w, e - 2.4], [w, e], [w * 0.86, e + (m - e) * 0.55], [w * 0.5, m - 0.02], [w * 0.15, m]];
    return [...half.map(([z, y]) => [x, y, z]), ...half.reverse().map(([z, y]) => [x, y, -z])];
  }), (i, j) => (j === 4 ? [INK, M.TRIM] : [INK, M.PAINT]), false);
  for (const s of [-1, 1]) { // wings over the front wheels
    const arch = [[7, -0.6], [9, 0.35], [11.5, 0.85], [14, 0.8], [16.5, 0.2], [18.6, -1]], w = 1.7;
    g.loft(arch.map(([x, y]) => {
      const b = -4.7 - (x - 7) * 0.13, half = [[w, b - 1.2], [w, b + y], [w * 0.7, b + y + 0.38], [w * 0.25, b + y + 0.5]];
      return [...half.map(([z, yy]) => [x, yy, s * 8 + z]), ...half.reverse().map(([z, yy]) => [x, yy, s * 8 - z])];
    }), INK, M.PAINT, false);
  }
  // Dashboard, wide enough for the widest screen, with a hood over the dials.
  const dash = [[7, -4.3], [5.7, -3.62], [5, -3.7], [4.6, -4.6], [4.6, -8]];
  for (let k = 0; k + 1 < dash.length; k++) { const [x, y] = dash[k], [X, Y] = dash[k + 1]; g.quad([x, y, 20], [x, y, -20], [X, Y, -20], [X, Y, 20], k ? rgb('#262930') : dark); }
  g.loft([[-2.1, 0], [-1.6, 0.34], [-0.6, 0.5], [0.6, 0.5], [1.6, 0.34], [2.1, 0]].map(([z, y]) => [[6.4, -3.9, z], [6.1, -3.62 + y, z], [5.1, -3.62 + y, z], [4.9, -3.95, z]]), dark, 0);
  // The wheel turns in the shader. It leans back a little.
  const R = 1.42, N = 32, K = 8, lean = 0.32, [hx, hy] = HUB;
  const P = (a, r, x) => { const y = Math.cos(a) * r, z = Math.sin(a) * r; return [hx + x + y * lean, hy + y, z]; };
  const rings = Array.from({ length: N + 1 }, (_, i) => Array.from({ length: K }, (_, k) => { const b = -(k / K) * 6.283; return P(i / N * 6.283, R + Math.cos(b) * 0.13, Math.sin(b) * 0.13); }));
  g.loft(rings, (i) => (i < 1 || i > N - 2 ? [rgb('#ffffff'), M.WHEEL] : [rgb('#121317'), M.WHEEL]), M.WHEEL, false);
  for (const a of [1.75, -1.75, 3.1416]) { const d = 0.14; g.quad(P(a - d * 3, 0.2, 0), P(a + d * 3, 0.2, 0), P(a + d, R, 0), P(a - d, R, 0), rgb('#3a3d46'), M.WHEEL); }
  for (const s of [-1, 1]) for (const [k, r, x] of [[0, 0.32, -0.1], [-1, 0.27, 0.02], [1, 0.27, 0.02], [2, 0.22, 0.05]]) { // gloves at ten to two
    const c = P(s * (0.86 + k * 0.13), R + 0.02, x);
    g.blob(...c, r, rgb(k ? '#e6e8ec' : '#f5f6f8'), { m: M.WHEEL, lump: 0 });
  }
  return g;
}

export function balloon(g, r, a, b) {
  const N = 12, K = 9;
  const p = (i, k) => { const t = i / K * Math.PI, q = (k / N) * 6.283, s = Math.sin(t) * (t > 1.8 ? 1 - (t - 1.8) * 0.12 : 1); return [Math.cos(q) * s * r, -Math.cos(t) * -r * (t > 1.8 ? 1.12 : 1), Math.sin(q) * s * r]; };
  for (let i = 0; i < K; i++) for (let k = 0; k < N; k++) {
    const q = [p(i + 1, k + 1), p(i + 1, k), p(i, k), p(i, k + 1)];
    const n = q.map(norm), c = k % 2 ? a : b;
    g.tri(q[0], q[1], q[2], c, 0, n[0], n[1], n[2]); g.tri(q[0], q[2], q[3], c, 0, n[0], n[2], n[3]);
  }
  g.box(0, -r * 1.62, 0, r * 0.26, r * 0.22, r * 0.26, rgb('#7a5236'), { base: true });
}

export { pick, random };

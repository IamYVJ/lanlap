// tracks.js: circuits as closed Catmull-Rom splines in a 1600 x 900 world,
// resampled to evenly spaced points so progress along the lap is just an index.

export const WORLD = { w: 1600, h: 900 };
export const ROAD = 84; // road width in world units
const RUNOFF = ROAD / 2 + 70; // how far a car may stray from the centre line

// The first two points of each list form the start straight; the grid lines
// up behind the first point, facing the second.
const DEFS = [
  {
    name: 'Baseline',
    pts: [[560, 160], [900, 160], [1220, 170], [1420, 280], [1420, 560], [1260, 720],
      [940, 650], [700, 760], [380, 740], [200, 560], [220, 300], [340, 180]],
  },
  {
    name: 'Kerning',
    pts: [[500, 150], [800, 150], [1000, 230], [1060, 400], [1220, 230], [1420, 260],
      [1440, 520], [1300, 740], [1020, 720], [860, 560], [680, 720], [380, 760],
      [180, 620], [200, 330], [300, 190]],
  },
  {
    name: 'Ligature',
    pts: [[420, 140], [760, 140], [1120, 140], [1400, 200], [1450, 400], [1280, 470],
      [1000, 440], [800, 410], [720, 520], [840, 610], [1000, 620], [1260, 600], [1420, 700],
      [1300, 790], [900, 790], [500, 780], [220, 700], [160, 480], [200, 260]],
  },
  {
    name: 'Ascender',
    pts: [[600, 760], [900, 760], [1180, 760], [1400, 640], [1380, 420], [1180, 380],
      [1080, 200], [860, 150], [700, 300], [560, 460], [400, 300], [220, 260],
      [170, 520], [300, 740]],
  },
];

const SAMPLES = 720;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [0, 1].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t
    + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2
    + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3));
}

function build(def) {
  const P = def.pts, n = P.length;
  // Dense raw sampling of the spline.
  const raw = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    for (let j = 0; j < 40; j++) raw.push(catmull(p0, p1, p2, p3, j / 40));
  }
  // Cumulative length, then resample uniformly.
  const cum = [0];
  for (let i = 1; i <= raw.length; i++) {
    const a = raw[i - 1], b = raw[i % raw.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[raw.length];
  const xs = new Float32Array(SAMPLES), ys = new Float32Array(SAMPLES);
  let k = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const s = (i / SAMPLES) * length;
    while (cum[k + 1] < s) k++;
    const a = raw[k], b = raw[(k + 1) % raw.length];
    const f = (s - cum[k]) / (cum[k + 1] - cum[k] || 1);
    xs[i] = a[0] + (b[0] - a[0]) * f;
    ys[i] = a[1] + (b[1] - a[1]) * f;
  }
  // Unit tangents.
  const tx = new Float32Array(SAMPLES), ty = new Float32Array(SAMPLES);
  for (let i = 0; i < SAMPLES; i++) {
    const a = (i - 1 + SAMPLES) % SAMPLES, b = (i + 1) % SAMPLES;
    const dx = xs[b] - xs[a], dy = ys[b] - ys[a], d = Math.hypot(dx, dy) || 1;
    tx[i] = dx / d; ty[i] = dy / d;
  }
  const step = length / SAMPLES;
  return { name: def.name, n: SAMPLES, length, step, xs, ys, tx, ty,
    wallR: wall(xs, ys, tx, ty, step, 1), wallL: wall(xs, ys, tx, ty, step, -1) };
}

// Distance from the centre line to the wall, on one side, at every sample. It
// is RUNOFF, less where another stretch of the circuit runs alongside: a car
// may not cross onto a road that the lap says it isn't on yet.
function wall(xs, ys, tx, ty, step, side) {
  const n = xs.length, out = new Float32Array(n).fill(RUNOFF), gap = ROAD / 2 + 14;
  for (let i = 0; i < n; i++) {
    const others = []; // samples of other stretches close enough to matter
    for (let j = 0; j < n; j++) {
      const along = Math.abs(i - j);
      if (Math.min(along, n - along) > 80 && (xs[j] - xs[i]) ** 2 + (ys[j] - ys[i]) ** 2 < (RUNOFF + gap) ** 2) others.push(j);
    }
    for (let d = ROAD / 2; others.length && d < RUNOFF; d += 2) {
      const x = xs[i] - ty[i] * side * d, y = ys[i] + tx[i] * side * d;
      if (others.some((j) => Math.hypot(xs[j] - x, ys[j] - y) < gap)) { out[i] = Math.max(ROAD / 2 + 4, d - 2); break; }
    }
  }
  // Ease in and out, so a car sliding along the wall is never shoved sideways.
  for (let k = 0; k < 2 * n; k++) out[k % n] = Math.min(out[k % n], out[(k + n - 1) % n] + step * 0.4);
  for (let k = 2 * n; k > 0; k--) out[k % n] = Math.min(out[k % n], out[(k + 1) % n] + step * 0.4);
  return out;
}

export const TRACKS = DEFS.map(build);

// How far round the corner each stretch is turning, in radians a unit,
// smoothed. Right is positive.
export function bends(t) {
  const raw = Array.from({ length: t.n }, (_, i) => { const j = (i + 8) % t.n, k = (i + t.n - 8) % t.n; return Math.atan2(t.tx[k] * t.ty[j] - t.ty[k] * t.tx[j], t.tx[k] * t.tx[j] + t.ty[k] * t.ty[j]) / (16 * t.step); });
  return raw.map((_, i) => { let s = 0; for (let k = -6; k <= 6; k++) s += raw[(i + k + t.n) % t.n]; return s / 13; });
}

// The corners a driver should be told about: where each starts and ends, which
// way it goes (1 is right) and how hard it is, from 1 (flat out) to 3 (slow down).
export function corners(t) {
  if (t.corners) return t.corners;
  const b = bends(t), out = [], on = (i) => Math.abs(b[i % t.n]) > 0.0016;
  let from = 0;
  while (on(from) && Math.sign(b[from]) === Math.sign(b[(from + 1) % t.n])) from++; // not in the middle of one
  for (let k = 0; k < t.n; k++) {
    const i = from + k, side = Math.sign(b[i % t.n]);
    if (!on(i)) continue;
    let e = i, sum = 0, most = 0;
    while (e - from < t.n && on(e) && Math.sign(b[e % t.n]) === side) { sum += Math.abs(b[e % t.n]) * t.step; most = Math.max(most, Math.abs(b[e % t.n])); e++; }
    if (sum > 0.45) out.push({ from: i % t.n, len: e - i, side, turn: sum, level: most < 0.0042 ? 1 : most < 0.0062 ? 2 : 3 });
    k = e - from - 1;
  }
  return t.corners = out;
}

// Nearest sample to (x, y), searching a window around a hint index so a car
// that cuts across the infield cannot leap ahead in the lap.
export function nearest(track, x, y, hint, span = 40) {
  let best = hint, bd = Infinity;
  for (let o = -span; o <= span; o++) {
    const i = (hint + o + track.n) % track.n;
    const d = (track.xs[i] - x) ** 2 + (track.ys[i] - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return { i: best, d: Math.sqrt(bd) };
}

export function nearestGlobal(track, x, y) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < track.n; i++) {
    const d = (track.xs[i] - x) ** 2 + (track.ys[i] - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// Trace the centre line as a canvas path.
export function tracePath(ctx, track) {
  ctx.beginPath();
  ctx.moveTo(track.xs[0], track.ys[0]);
  for (let i = 1; i < track.n; i++) ctx.lineTo(track.xs[i], track.ys[i]);
  ctx.closePath();
}

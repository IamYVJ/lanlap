// seats.js: the race from inside the cars. The screen is cut into one
// rectangle per driver, and each shows the circuit from that driver's seat.
//
// view.js draws its landscape once, because its camera stays still. Here every
// camera moves, so the landscape is drawn afresh for every seat. To keep that
// cheap, the soft shadows on the ground are worked out once, seen from above,
// and the landscape is cut into squares so that a seat skips those behind it.

import { program, texture, target, upload, mul, lookAt, norm, lin, lightBox } from './gl.js';
import { cockpit, HUB, M } from './models.js';
import { FIELD } from './scenery.js';
import { COMMON, FIELD_AT, DEPTH_VS, DEPTH_FS, CAR_VS, CAR_FS, BIT_VS, BIT_FS, MARK_VS, MARK_FS, SHADOW } from './view.js';
import { onColor } from './ui.js';

const PASSES = 40, CHUNK = 220, STRIDE = 20;
const MAP = { x: -320, z: -370, w: 2240, h: 1640 }, MAP_W = 2048, MAP_H = Math.round(MAP_W * MAP.h / MAP.w);
const EYE = 15.6; // how high the driver's eyes are
const MARKS = 1400; // tyre marks kept

// ---------------------------------------------------------------- shaders ---

const LIGHT_VS = `
in vec3 aPos; in vec3 aNor; out vec3 vP, vN;
void main() { vP = aPos; vN = aNor; gl_Position = vec4((aPos.xz - vec2(${MAP.x}., ${MAP.z}.)) / vec2(${MAP.w}., ${MAP.h}.) * 2. - 1., 0., 1.); }`;
const LIGHT_FS = `
in vec3 vP, vN; out vec4 o; uniform vec3 uDir; uniform float uK; uniform vec4 uTo; uniform mat4 uM; uniform sampler2DShadow uS;
void main() {
  vec3 q = (uM * vec4(vP + vec3(0., 1.2, 0.), 1.)).xyz * .5 + .5;
  float s = any(greaterThan(abs(q - .5), vec3(.5))) ? 1. : texture(uS, vec3(q.xy, q.z - .0004));
  o = uTo * max(dot(normalize(vN), uDir), 0.) * uK * s;
}`;

const LAND_VS = `
in vec3 aPos; in vec3 aNor; in vec4 aCol; uniform mat4 uVP;
out vec3 vP, vN, vC; flat out int vM;
void main() { vP = aPos; vN = aNor; vC = pow(aCol.rgb, vec3(2.2)); vM = int(aCol.a * 255. + .5); gl_Position = uVP * vec4(aPos, 1.); }`;
const LAND_FS = `
in vec3 vP, vN, vC; flat in int vM; out vec4 o;
uniform vec3 uEye, uSun, uSunL, uAir, uHaze, uBounce; uniform vec3 uMown[2], uWild[2];
uniform mat4 uSunM; uniform sampler2DShadow uSunS; uniform sampler2D uField, uLamp, uLight; uniform float uFar, uShare, uLamps; uniform vec4 uBeam;
${COMMON}
float n(vec2 p) { return texture(uNoise, p).r; }
void main() {
  vec3 v = uEye - vP; float far = length(v); v /= far;
  vec3 N = normalize(vN); if (dot(N, v) < 0.) N = -N;
  vec3 c = vC, add = vec3(0.); vec2 p = vP.xz;
  float near = 1. - smoothstep(40., 420., far), F = pow(1. - max(dot(N, v), 0.), 5.);
  vec2 lm = texture(uLight, (p - vec2(${MAP.x}., ${MAP.z}.)) / vec2(${MAP.w}., ${MAP.h}.)).rg * uShare;
  float sun, sky = (.62 + .38 * N.y) * mix(min(lm.g, 1.), 1., smoothstep(0., 46., vP.y) * .8 + .2);
  bool low = vM == 1 || vM == 2 || (N.y > .9 && vP.y < 2.5);
  if (vM == 1) {
    float d = ${FIELD_AT}.r, a = n(p / 1500.), b = n(p / 420. + .3), f = n(p / 90.);
    vec3 wild = mix(uWild[0], uWild[1], smoothstep(.38, .62, a * .55 + b * .45)) * (.8 + .4 * f);
    vec3 mown = mix(uMown[0], uMown[1], smoothstep(.48, .52, abs(fract(dot(p, vec2(.6, .8)) / 58.) - .5) * 2.)) * (.93 + .14 * f);
    c = mix(mown, wild, smoothstep(121., 124., d)) * (1. - .16 * smoothstep(56., 42., d));
    if (near > 0.) c *= 1. + near * ((n(p / 31.) - .5) * .5 + (n(p / 9. + .2) - .5) * .55);
  } else if (vM == 2) {
    float d = ${FIELD_AT}.r;
    c *= (.95 + .1 * n(p / 47.)) * (.88 + .24 * n(p / 640.)) * (1. - .2 * smoothstep(27., 4., d));
    if (near > 0.) c *= 1. + near * ((n(p / 13.) - .5) * .5 + (n(p / 150.) - .5) * .25);
    add = uHaze * F * .16;
  } else if (vM == 3) {
    vec2 w = vec2(n(p / 140. + uTime * .02), n(p / 140. + .4 - uTime * .017)) - .5;
    N = normalize(vec3(w.x * .16, 1., w.y * .16));
    vec3 r = reflect(-v, N); F = .04 + .96 * pow(1. - max(dot(N, v), 0.), 5.);
    add = mix(uHaze, uAir, clamp(r.y * 1.6, 0., 1.)) * F * .9 + uSunL * pow(max(dot(r, uSun), 0.), 160.) * 1.4; low = true;
  } else if (vM == 10) c *= .78 + .44 * n((p + vP.y) / 60.);
  if (low) { sun = lm.r; sky = lm.g; }
  else {
    vec3 q = (uSunM * vec4(vP + N * 1.6, 1.)).xyz * .5 + .5; sun = 0.;
    for (int i = 0; i < 4; i++) sun += texture(uSunS, vec3(q.xy + (vec2(i & 1, i >> 1) - .5) / ${SHADOW}., q.z - .0005));
    sun = (any(greaterThan(abs(q - .5), vec3(.5))) ? 1. : sun * .25) * max(dot(N, uSun), 0.);
  }
  vec3 L = uSunL * sun + uAir * sky + uBounce * (.55 - .45 * N.y);
  if (uLamps > 0.) L += texture(uLamp, (p - vec2(${FIELD.x}., ${FIELD.z}.)) / vec2(${FIELD.w * FIELD.cell}., ${FIELD.h * FIELD.cell}.)).rgb * 5. * (.55 + .45 * N.y) * exp(-max(vP.y, 0.) / 60.);
  if (uBeam.w > 0.) { // the driver's own headlights
    vec2 e = p - uBeam.xy; float a = dot(e, vec2(cos(uBeam.z), sin(uBeam.z))), s = dot(e, vec2(-sin(uBeam.z), cos(uBeam.z)));
    L += vec3(1., .87, .64) * uBeam.w * smoothstep(8., 40., a) * exp(-a / 170.) * exp(-s * s / (120. + a * a * .16)) * exp(-vP.y / 26.);
  }
  if (vM == 9) add = vC * 2.4;
  if (vM == 6) { vec3 r = reflect(-v, N); add += mix(uHaze, uAir, clamp(r.y, 0., 1.)) * (.12 + .8 * F) + uSunL * pow(max(dot(r, uSun), 0.), 60.) * .4; }
  c = c * L + add;
  c = mix(c, uHaze, 1. - exp(-pow(far / uFar, 1.6)));
  o = vec4(shaded(tone(c), p), 1.);
}`;

// Sky, clouds, and what lies beyond the edge of the map.
const SKY_VS = `out vec3 vD; uniform vec3 uF, uR, uU;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1.; vD = uF + uR * q.x + uU * q.y; gl_Position = vec4(q, 1., 1.); }`;
const SKY_FS = `in vec3 vD; out vec4 o; uniform vec3 uSun, uSunL, uAir, uHaze, uHill[2]; uniform int uKind;
${COMMON}
float n(float a, float b) { return textureLod(uNoise, vec2(a, b), 0.).r; }
float hash(float a) { return fract(sin(a * 91.7) * 4375.5); }
void main() {
  vec3 d = normalize(vD); float up = max(d.y, 0.), az = atan(d.z, d.x) / 6.28318 + .5, s = max(dot(d, uSun), 0.);
  vec3 c = mix(uHaze, uAir * vec3(.36, .66, 1.12), 1. - exp(-up * 3.8));
  c += uSunL * (pow(s, 900.) * 6. + pow(s, 40.) * .12 + pow(s, 6.) * .07);
  vec2 q = d.xz / (up + .16);
  float w = texture(uNoise, q * .13 + uTime * .0012).r * .7 + texture(uNoise, q * .41 - uTime * .002).r * .3;
  c = mix(c, uSunL * .3 + uAir * .55, smoothstep(.52, .78, w) * smoothstep(.0, .14, up) * .75);
  for (int i = 0; i < 2; i++) { // far hills, then nearer ones
    float k = float(i), h, m = n(az * (3. + 2. * k), .13 + k * .4), f = n(az * 14., .3 + k * .3); vec3 g = uHill[i];
    if (uKind == 0) h = (.075 - .04 * k) * m + .012 * f + .012 - .004 * k;
    else if (uKind == 1) { h = .018 + (.075 - .035 * k) * smoothstep(.5, .55, m) + .02 * smoothstep(.62, .65, m) + .008 * f; g *= .85 + .3 * step(.5, fract(d.y * 70. + f)); }
    else if (uKind == 2) {
      float a = az * (150. + 60. * k), b = hash(floor(a) + k * 40.); h = .015 + (.16 - .07 * k) * b * b * (.35 + m);
      vec2 cell = vec2(fract(a) * 5., d.y * 210.); float on = step(.62, hash(dot(floor(cell), vec2(7.1, 3.7)) + floor(a))) * step(.25, fract(cell.x)) * step(.3, fract(cell.y));
      g += vec3(1., .72, .4) * on * (.25 + .35 * k);
    } else { float z = 1. - abs(m * 2. - 1.); h = .02 + (.16 - .09 * k) * z * z + .03 * f; g *= .62 + .75 * smoothstep(.35, .6, n(az * 22. + d.y * 2.5, d.y * 1.4)); }
    c = mix(c, mix(g * (uAir * .8 + uSunL * .3), uHaze, (.72 - .24 * k) * (1. - d.y * 2.)), smoothstep(h + .0015, h - .0015, d.y));
  }
  o = vec4(tone(c), 1.);
}`;

const PIT_VS = `
in vec3 aPos; in vec3 aNor; in vec4 aCol; uniform mat4 uP; uniform vec4 uPose; uniform float uTurn;
out vec3 vL, vN, vC; flat out int vM;
void main() {
  vec3 p = aPos, m = aNor; vM = int(aCol.a * 255. + .5); int q = vM;
  if (aPos.x < 6. && abs(aPos.z) < 2.4 && q == 7) { // the wheel, and the hands on it
    vec3 h = vec3(${HUB.map((v) => v.toFixed(3)).join(', ')}); p -= h; float s = sin(uPose.x), c = cos(uPose.x), l = p.x - p.y * .32;
    p = vec3(0., p.y * c - p.z * s, p.y * s + p.z * c); p.x = l + p.y * .32; p += h; m = vec3(m.x, m.y * c - m.z * s, m.y * s + m.z * c);
  }
  vL = p; vC = pow(aCol.rgb, vec3(2.2));
  float s = sin(uTurn), c = cos(uTurn); vN = vec3(m.x * c - m.z * s, m.y, m.x * s + m.z * c);
  p.z += p.x * uPose.y; p.y += p.x * uPose.z; s = sin(uPose.w); c = cos(uPose.w); p = vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
  gl_Position = uP * vec4(p.z, p.y, -p.x, 1.);
}`;
const PIT_FS = `
in vec3 vL, vN, vC; flat in int vM; out vec4 o;
uniform vec3 uSun, uSunL, uAir, uHaze, uBounce, uPaint, uTrim; uniform float uTurn, uShare; uniform vec2 uHere; uniform sampler2D uLight, uLamp;
${COMMON}
void main() {
  vec3 N = normalize(vN), l = normalize(-vL); float s = sin(uTurn), k = cos(uTurn);
  vec3 v = vec3(l.x * k - l.z * s, l.y, l.x * s + l.z * k); if (dot(N, v) < 0.) N = -N;
  vec3 c = vM == 4 ? uPaint : vM == 5 ? uTrim : vC;
  vec2 lm = texture(uLight, (uHere - vec2(${MAP.x}., ${MAP.z}.)) / vec2(${MAP.w}., ${MAP.h}.)).rg * uShare; float sun = clamp(lm.r / max(uSun.y, .1), 0., 1.);
  vec3 lamp = texture(uLamp, (uHere - vec2(${FIELD.x}., ${FIELD.z}.)) / vec2(${FIELD.w * FIELD.cell}., ${FIELD.h * FIELD.cell}.)).rgb * 4.;
  vec3 L = uSunL * max(dot(N, uSun), 0.) * sun + uAir * (.62 + .38 * N.y) + uBounce * (.6 - .4 * N.y) + lamp * (.5 + .5 * N.y);
  vec3 r = reflect(-v, N); float F = pow(1. - max(dot(N, v), 0.), 5.); vec3 col = c * L;
  if (vM == 4 || vM == 5 || vM == 6) col += mix(uHaze, uAir * 1.5, smoothstep(0., .8, r.y)) * (vM == 6 ? .5 : .015 + .22 * F) + uSunL * sun * pow(max(dot(r, uSun), 0.), 60.) * 1.2;
  o = vec4(tone(col * 1.15), 1.);
}`;

const TAG_VS = `uniform vec4 uAt, uSize; uniform mat4 uVP; uniform vec2 uRow; out vec2 vUV;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vUV = vec2(q.x * uSize.z, (uRow.x + 1. - q.y) * uRow.y); gl_Position = uVP * vec4(uAt.xyz, 1.); gl_Position.xy += (q - vec2(.5, 0.)) * uSize.xy * gl_Position.w; }`;
const TAG_FS = 'in vec2 vUV; out vec4 o; uniform sampler2D uTex; uniform vec4 uAt; void main() { o = texture(uTex, vUV) * uAt.w; }';

// ------------------------------------------------------------------ seats ---

const wrap = (a) => a - Math.round(a / 6.283185) * 6.283185;
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const still = matchMedia('(prefers-reduced-motion: reduce)');

export class Seats {
  constructor(view) {
    const gl = this.gl = view.gl;
    this.view = view;
    this.P = {
      light: program(gl, LIGHT_VS, LIGHT_FS), depth: program(gl, DEPTH_VS, DEPTH_FS), land: program(gl, LAND_VS, LAND_FS), sky: program(gl, SKY_VS, SKY_FS),
      car: program(gl, CAR_VS, CAR_FS, 'SEAT'), pit: program(gl, PIT_VS, PIT_FS), bit: program(gl, BIT_VS, BIT_FS, 'SEAT'), mark: program(gl, MARK_VS, MARK_FS), tag: program(gl, TAG_VS, TAG_FS),
    };
    this.pit = upload(gl, cockpit());
    this.light = texture(gl, MAP_W, MAP_H, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    this.fLight = target(gl, this.light, null);
    this.sun = texture(gl, SHADOW, SHADOW, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    this.fSun = target(gl, null, this.sun);
    this.paint = this.stream(MARKS * 6); // tyre marks
    this.lines = this.stream(4000);      // the little map, and what only one driver sees
    this.names = gl.createTexture();
    this.multi = gl.getExtension('WEBGL_multi_draw');
    this.cams = new Map();
  }

  stream(room) {
    const gl = this.gl, vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, room * 28, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
    return { vao, buf, room, n: 0, all: 0 };
  }

  // Get the circuit ready, a little each frame. The lobby calls this too, so
  // that there is nothing left to wait for when a race starts.
  prepare() {
    const W = this.view.world, gl = this.gl;
    if (!W) return false;
    if (this.track !== W.track) {
      this.track = W.track; this.pass = 0; this.cams.clear(); this.wipe();
      for (const o of [this.mesh, this.land]) if (o) { gl.deleteVertexArray(o.vao); gl.deleteBuffer(o.buf); }
      this.cut(W);
      this.trace(W.track);
      return false;
    }
    if (this.pass >= PASSES) return true;
    const now = performance.now(), gap = now - (this.before || 0);
    this.before = now;
    this.each = this.pass ? Math.max(1, Math.min(4, this.each + (gap < 20 ? 1 : gap > 34 ? -1 : 0))) : 2;
    for (let k = 0; k < this.each && this.pass < PASSES; k++) this.shine(W);
    return false;
  }

  // Sort the landscape's triangles into squares, and in each square by kind:
  // plain ones, tiny ones to leave out from further away, and leafy balls, once
  // in full and once with a quarter of the faces for when they are far off.
  cut(W) {
    const gl = this.gl, near = W.near(), nx = Math.ceil(3600 / CHUNK), nz = Math.ceil(2650 / CHUNK), cells = nx * nz, ALL = cells * 4;
    const parts = [[W.geo, W.over], [near, near.n]], total = parts.reduce((s, [g, n]) => s + n + g.balls.length * 60, 0) / 3;
    const key = new Uint16Array(total), from = new Uint32Array(total), count = new Uint32Array(ALL + 2), box = new Float32Array((ALL + 1) * 6);
    for (let i = 0; i < box.length; i += 6) box.set([1e9, 1e9, 1e9, -1e9, -1e9, -1e9], i);
    const cell = (x, z) => Math.min(nz - 1, Math.max(0, (z + 1000) / CHUNK | 0)) * nx + Math.min(nx - 1, Math.max(0, (x + 1000) / CHUNK | 0));
    let T = 0;
    const file = (g, t, k) => { // triangle t of a shape goes in pile k
      const f = g.f32, o = t * 15, b = k * 6;
      for (const q of [o, o + 5, o + 10]) for (let a = 0; a < 3; a++) { box[b + a] = Math.min(box[b + a], f[q + a]); box[b + 3 + a] = Math.max(box[b + 3 + a], f[q + a]); }
      key[T] = k; from[T++] = t; count[k + 1]++;
    };
    for (const [g, n] of parts) {
      const f = g.f32;
      let ball = 0;
      for (let t = 0; t < n / 3; t++) {
        const o = t * 15;
        if (g.balls[ball] === t * 3) { // all of a ball goes together
          const k = cell(f[o], f[o + 2]); ball++;
          for (let i = 0; i < 80; i++) file(g, t + i, k + cells * 2);
          for (let i = 0; i < 80; i += 4) file(g, t + i, k + cells * 3);
          t += 79;
          continue;
        }
        const wide = (a) => Math.max(f[o + a], f[o + 5 + a], f[o + 10 + a]) - Math.min(f[o + a], f[o + 5 + a], f[o + 10 + a]), w = Math.max(wide(0), wide(2)), m = g.u8[o * 4 + 19];
        const tiny = Math.max(w, wide(1)) < 5.2 && m !== M.LEAF && m !== M.GLOW;
        file(g, t, w > 1500 ? ALL : cell((f[o] + f[o + 5] + f[o + 10]) / 3, (f[o + 2] + f[o + 7] + f[o + 12]) / 3) + (tiny ? cells : 0));
      }
    }
    for (let k = 0; k <= ALL; k++) count[k + 1] += count[k];
    const at = count.slice(), out = new Uint8Array(T * STRIDE * 3), first = parts[0][1] / 3 + W.geo.balls.length * 20;
    for (let i = 0; i < T; i++) {
      const u = (i < first ? W.geo : near).u8, a = at[key[i]]++ * STRIDE * 3, o = from[i] * STRIDE * 3;
      if (key[i] >= cells * 3 && key[i] < ALL) for (let v = 0; v < 3; v++) out.set(u.subarray(o + v * STRIDE * 3, o + v * STRIDE * 3 + STRIDE), a + v * STRIDE); // the corners of four faces
      else out.set(u.subarray(o, o + STRIDE * 3), a);
    }
    this.mesh = upload(gl, { bytes: () => out, n: count[cells * 3] * 3 });
    this.cells = [];
    for (let k = 0; k <= ALL; k++) if (count[k + 1] > count[k]) this.cells.push({ from: count[k] * 3, n: (count[k + 1] - count[k]) * 3, box: box.subarray(k * 6, k * 6 + 6), kind: k === ALL ? 4 : k / cells | 0 });
    this.land = upload(gl, { bytes: () => W.geo.u8.subarray(0, W.land * STRIDE), n: W.land });
  }

  // One more point of the sun and of the sky, added to the light on the ground.
  shine(W) {
    const gl = this.gl, T = W.theme, k = this.pass++, [cx, cz] = this.view.centre, S = norm(T.sun);
    const depth = (f, dir) => {
      const m = lightBox(dir, cx, cz, 1250);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.P.depth.p); gl.uniformMatrix4fv(this.P.depth.u.uVP, false, m);
      gl.bindVertexArray(this.mesh.vao); gl.drawArrays(gl.TRIANGLES, 0, this.mesh.n);
      return m;
    };
    if (k === 0) {
      this.sunM = depth(this.fSun, S);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fLight); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    const a = halton(k + 1, 2) * 6.283, r = Math.sqrt(halton(k + 1, 3)) * 0.05;
    const e = 0.16 + 0.84 * ((k * 0.618 + 0.7) % 1), b = k * 2.39996, q = Math.sqrt(1 - e * e);
    for (const [dir, gain, to] of [[norm([S[0] + Math.cos(a) * r, S[1], S[2] + Math.sin(a) * r]), 1, [1, 0, 0, 0]], [[Math.cos(b) * q, e, Math.sin(b) * q], 2, [0, 1, 0, 0]]]) {
      const m = depth(this.view.skyMap.f, dir), P = this.P.light;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fLight);
      gl.viewport(0, 0, MAP_W, MAP_H);
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(P.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.view.skyMap.t); gl.uniform1i(P.u.uS, 0);
      gl.uniform3fv(P.u.uDir, dir); gl.uniform1f(P.u.uK, gain); gl.uniform4fv(P.u.uTo, to); gl.uniformMatrix4fv(P.u.uM, false, m);
      gl.bindVertexArray(this.land.vao); gl.drawArrays(gl.TRIANGLES, 0, this.land.n);
    }
  }

  // The circuit's outline for the little map: dark, with white on top.
  trace(t) {
    const v = [];
    for (const [w, c] of [[64, [0.05, 0.06, 0.08, 0.72]], [34, [1, 1, 1, 1]]]) for (let i = 0; i < t.n; i += 4) {
      const p = (k, s) => { k %= t.n; return [t.xs[k] - t.ty[k] * s * w / 2, t.ys[k] + t.tx[k] * s * w / 2]; };
      for (const [k, s] of [[i, -1], [i, 1], [i + 4, 1], [i, -1], [i + 4, 1], [i + 4, -1]]) { const [x, z] = p(k, s); v.push(x, 0, z, c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]); }
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lines.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(v));
    this.lines.map = v.length / 7;
    const x0 = Math.min(...t.xs), x1 = Math.max(...t.xs), z0 = Math.min(...t.ys), z1 = Math.max(...t.ys);
    this.span = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0 + 70, h: z1 - z0 + 70 };
  }

  wipe() { this.paint.n = this.paint.all = 0; }

  // Names over the other cars, kept as a picture with one row each.
  nameTags(cars) {
    const key = cars.map((c) => c.name + c.color).join('|');
    if (key === this.named) return;
    this.named = key;
    const gl = this.gl, cv = document.createElement('canvas'), H = 64; cv.width = 512; cv.height = H * Math.max(1, cars.length);
    const x = cv.getContext('2d'); x.font = '800 38px Archivo, system-ui, sans-serif'; x.textBaseline = 'middle';
    this.widths = new Map();
    cars.forEach((c, i) => {
      const w = Math.min(500, Math.ceil(x.measureText(c.name).width) + 34);
      x.fillStyle = c.color; x.beginPath(); if (x.roundRect) x.roundRect(2, i * H + 4, w - 4, H - 18, 14); else x.rect(2, i * H + 4, w - 4, H - 18); x.fill();
      x.beginPath(); x.moveTo(w / 2 - 9, i * H + H - 15); x.lineTo(w / 2 + 9, i * H + H - 15); x.lineTo(w / 2, i * H + H - 3); x.fill();
      x.fillStyle = onColor(c.color); x.fillText(c.name, 17, i * H + 28);
      this.widths.set(c.id, [w, i]);
    });
    this.rows = cars.length;
    gl.bindTexture(gl.TEXTURE_2D, this.names);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // Where a driver is looking from. The eye turns a moment after the car, so
  // that twitchy steering doesn't shake the picture, and knocks are softened.
  camera(p, dt, asp) {
    const c = p.c, home = c.finished, v = c.vx * Math.cos(c.a) + c.vy * Math.sin(c.a);
    let k = this.cams.get(c.id);
    if (!k || k.home !== home || Math.hypot(p.x - k.x, p.z - k.z) > 120) this.cams.set(c.id, k = { home, a: p.a, x: p.x, z: p.z, ox: 0, oz: 0, rush: 0, steer: 0, vx: 0, vz: 0, t: 0 });
    k.t += dt;
    const e = (r) => 1 - Math.exp(-dt * r);
    if (dt > 0) {
      const jx = p.x - k.x - (k.vx + c.vx) * dt / 2, jz = p.z - k.z - (k.vz + c.vy) * dt / 2; // moved by a knock, not by driving
      if (Math.hypot(jx, jz) > 0.6) { k.ox -= jx; k.oz -= jz; }
      k.ox -= k.ox * e(9); k.oz -= k.oz * e(9);
      k.a += wrap(p.a - k.a) * e(home ? 4 : 13);
      k.rush += (Math.min(1, Math.max(0, v) / 400) - k.rush) * e(3);
      k.steer += (c.steer - k.steer) * e(10);
      k.x = p.x; k.z = p.z; k.vx = c.vx; k.vz = c.vy;
    }
    const x = p.x + k.ox, z = p.z + k.oz, f = [Math.cos(k.a), Math.sin(k.a)], calm = still.matches;
    // Tall rectangles look further up and down, wide ones further to the sides.
    k.tan = Math.max(0.36, Math.min(0.8, 0.52 * (1.85 / asp) ** 0.6));
    const tan = k.tan * (calm ? 1.04 : 1 + 0.1 * k.rush), near = 1.5, far = 12000;
    k.lag = wrap(p.a - k.a);
    if (home) { // home: sit back and watch the car
      const d = 66 + Math.min(26, k.t * 5);
      k.eye = [x - f[0] * d, 25 + d * 0.12, z - f[1] * d]; k.to = [x + f[0] * 30, 6, z + f[1] * 30]; k.roll = 0;
    } else {
      const rough = c.offroad && !calm ? Math.min(1, Math.abs(v) / 120) * 0.16 : 0, t = this.view.time;
      const y = EYE + Math.sin(t * 47) * rough + Math.sin(t * 71) * rough * 0.6;
      k.eye = [x - f[0] * 3, y, z - f[1] * 3]; k.roll = calm ? 0 : c.look.lean * 0.35;
      k.to = [k.eye[0] + f[0] * 100, y - 9 - c.look.dive * (calm ? 0 : 24), k.eye[2] + f[1] * 100];
    }
    const s = Math.sin(k.roll);
    k.V = lookAt(k.eye, k.to, [-f[1] * s, 1, f[0] * s]);
    k.lens = [1 / (tan * asp), 0, 0, 0, 0, 1 / tan, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0];
    k.VP = mul(k.lens, k.V); k.wide = tan * asp; k.high = tan;
    return k;
  }

  // seats: [{ car, x, y, w, h }] in CSS pixels. above: where the view from
  // above goes, if it has a rectangle too. Returns nothing it hasn't drawn.
  draw(cars, alpha, dt, opts, seats, above) {
    const view = this.view, gl = this.gl;
    if (view.lost || !view.world) return;
    const ready = this.prepare();
    if (above && !view.done) view.develop(); else if (ready) view.pace();
    const at = view.move(cars, alpha, dt, opts), cv = view.canvas, sx = cv.width / cv.clientWidth, sy = cv.height / cv.clientHeight;
    const px = (r) => { const x = Math.round(r.x * sx), y = Math.round(cv.height - (r.y + r.h) * sy); return [x, y, Math.round((r.x + r.w) * sx) - x, Math.round(cv.height - r.y * sy) - y]; };
    if (view.marks) this.keep(view.markBuf.data, view.marks);
    this.nameTags(cars);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST); gl.clearColor(0.08, 0.086, 0.106, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (above) view.paint(at, px(above));
    if (!this.mesh || !this.pass) return;
    this.dots(at);
    this.drawn = 0; this.calls = 0;
    gl.enable(gl.SCISSOR_TEST);
    for (const s of seats) { const p = at.find((q) => q.c === s.car); if (p) this.seat(p, at, px(s), dt); }
    gl.disable(gl.SCISSOR_TEST);
  }

  keep(data, n) { // tyre marks go round and round in one buffer
    const gl = this.gl, B = this.paint;
    gl.bindBuffer(gl.ARRAY_BUFFER, B.buf);
    for (let k = 0; k < n; k++) { gl.bufferSubData(gl.ARRAY_BUFFER, B.n * 28, data, k * 42, 42); B.n = (B.n + 6) % B.room; B.all = Math.min(B.room, B.all + 6); }
  }

  // Every car as a dot on the little map, once small and once large.
  dots(at) {
    const gl = this.gl, N = 14, v = [];
    const disc = (x, z, r, c) => { for (let i = 0; i < N; i++) for (const q of [null, i, i + 1]) v.push(q === null ? x : x + Math.cos(q / N * 6.283) * r, 0, q === null ? z : z + Math.sin(q / N * 6.283) * r, ...c, 1); };
    for (const { c, x, z } of at) { const col = lin(c.color).map((k) => k ** (1 / 2.2)); disc(x, z, 47, [0.08, 0.09, 0.11]); disc(x, z, 36, col); disc(x, z, 92, [1, 1, 1]); disc(x, z, 74, [0.08, 0.09, 0.11]); disc(x, z, 62, col); }
    this.dot = { at: this.lines.map, small: N * 6, large: N * 9 };
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lines.buf); gl.bufferSubData(gl.ARRAY_BUFFER, this.lines.map * 28, new Float32Array(v));
  }

  use(p, k, tex) {
    const u = this.view.use(p, { uNoise: this.view.noise, ...tex }), gl = this.gl, T = this.view.world.theme;
    gl.uniform3fv(u.uEye, k.eye); gl.uniform3fv(u.uSun, norm(T.sun)); gl.uniform1f(u.uFar, T.lamps ? 1500 : 2300);
    gl.uniform1f(u.uShare, 1 / this.pass); // the light on the ground is a sum of passes
    if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, k.VP);
    if (u.uSunM) gl.uniformMatrix4fv(u.uSunM, false, this.sunM);
    return u;
  }

  seat(p, at, box, dt) {
    const gl = this.gl, view = this.view, W = view.world, T = W.theme, [, , w, h] = box, k = this.camera(p, dt, w / h);
    gl.viewport(...box); gl.scissor(...box);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND);
    gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    // The landscape: only the squares this driver can see, the nearest first.
    const m = k.VP, list = [], [ex, , ez] = k.eye, sharp = h / k.high, fine = sharp * 1.1, lite = sharp * 0.6;
    for (const c of this.cells) {
      const b = c.box;
      if (c.kind < 4) {
        const d = Math.hypot(Math.max(b[0] - ex, 0, ex - b[3]), Math.max(b[2] - ez, 0, ez - b[5]));
        if ((c.kind === 1 && d > fine) || (c.kind === 2 && d > lite) || (c.kind === 3 && d <= lite)) continue;
        let out = false;
        for (let s = 0; s < 4 && !out; s++) { // outside one of the four sides?
          const i = s >> 1, g = s & 1 ? -1 : 1, A = m[3] + g * m[i], B = m[7] + g * m[4 + i], C = m[11] + g * m[8 + i], D = m[15] + g * m[12 + i];
          out = A * b[A > 0 ? 3 : 0] + B * b[B > 0 ? 4 : 1] + C * b[C > 0 ? 5 : 2] + D < 0;
        }
        if (out) continue;
        c.d = d;
      } else c.d = 1e9;
      list.push(c);
    }
    list.sort((a, b) => a.d - b.d);
    let u = this.use(this.P.land, k, { uField: W.field, uLamp: W.lamp, uLight: this.light, uSunS: this.sun });
    for (const [n, c] of [['uMown', T.mown], ['uWild', T.wild]]) gl.uniform3fv(u[n], c.flatMap((x) => lin(x)));
    gl.uniform1f(u.uLamps, T.lamps ? 1 : 0); gl.uniform4f(u.uBeam, p.x, p.z, p.a, T.lamps && !p.c.finished ? 3.4 : 0);
    gl.bindVertexArray(this.mesh.vao);
    if (this.multi) this.multi.multiDrawArraysWEBGL(gl.TRIANGLES, list.map((c) => c.from), 0, list.map((c) => c.n), 0, list.length);
    else for (const c of list) gl.drawArrays(gl.TRIANGLES, c.from, c.n);
    this.drawn += list.reduce((s, c) => s + c.n / 3, 0); this.calls += this.multi ? 1 : list.length;

    u = this.use(this.P.sky, k, {});
    const V = k.V, dir = (r, s) => [V[r] * s, V[4 + r] * s, V[8 + r] * s];
    gl.uniform3fv(u.uF, dir(2, -1)); gl.uniform3fv(u.uR, dir(0, k.wide)); gl.uniform3fv(u.uU, dir(1, k.high));
    gl.uniform1i(u.uKind, { park: 0, desert: 1, city: 2, alpine: 3 }[T.trees]);
    const hill = { park: ['#6d9a78', '#4f8045'], desert: ['#c98a64', '#b8693f'], city: ['#4b4d86', '#31345e'], alpine: ['#eef4fd', '#7f9fae'] }[T.trees];
    gl.uniform3fv(u.uHill, hill.flatMap((c) => lin(c)));
    gl.bindVertexArray(view.empty); gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (this.paint.all) {
      gl.depthMask(false); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2);
      gl.useProgram(this.P.mark.p); gl.uniformMatrix4fv(this.P.mark.u.uVP, false, k.VP);
      gl.bindVertexArray(this.paint.vao); gl.drawArrays(gl.TRIANGLES, 0, this.paint.all);
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.depthMask(true);
    }
    const f = [k.to[0] - ex, k.to[2] - ez], seen = at.filter((q) => (q !== p || k.home) && (q.x - ex) * f[0] + (q.z - ez) * f[1] > -30 * Math.hypot(...f));
    u = this.use(this.P.car, k, { uSunS: this.sun, uLamp: W.lamp });
    view.drawCars(u, k.home ? seen : seen.map((q) => this.clear(p, q)));
    this.fence(p, k);
    view.drawBits(this.P.bit, k.VP, h / k.high / 1.6, k.eye, view.pools);
    this.callOut(seen, p, k, w, h);
    if (!k.home) this.dashboard(p, k, w / h);
    this.chart(at.indexOf(p), at.length, w, h);
  }

  // Cars touch as circles, narrower than they are long, so a car hit from
  // behind would poke through the windscreen. Show it a little further on.
  clear(p, q) {
    const f = [Math.cos(p.a), Math.sin(p.a)], x = q.x - p.x, z = q.z - p.z, on = x * f[0] + z * f[1], by = Math.abs(z * f[0] - x * f[1]);
    if (q === p || on < 6 || on > 40 || by > 21) return q;
    const s = Math.min(1, (21 - by) / 10), m = (40 - on) * s * Math.min(1, (on - 6) / 8);
    return { ...q, x: q.x + f[0] * m, z: q.z + f[1] * m };
  }

  // Where another stretch of road runs close by, cars are held back by a wall
  // that isn't there. Show the driver something to be held back by.
  fence(p, k) {
    const t = this.track, c = p.c, v = [];
    if (k.home) return;
    for (const s of [1, -1]) {
      const lim = s > 0 ? t.wallR : t.wallL, off = ((p.z - t.ys[c.idx]) * t.tx[c.idx] - (p.x - t.xs[c.idx]) * t.ty[c.idx]) * s;
      for (let n = -6; n < 60; n += 2) {
        const i = (c.idx + n + t.n) % t.n, j = (i + 2) % t.n;
        if (lim[i] > 111 || lim[j] > 111) continue;
        const a = Math.max(0, Math.min(1, 1 - (lim[i] - off - 12) / 30)) * Math.max(0, 1 - Math.abs(n) / 60) * 0.85;
        if (a < 0.05) continue;
        const q = (e, y) => { const o = (lim[e] + 11) * s; return [t.xs[e] - t.ty[e] * o, y, t.ys[e] + t.tx[e] * o]; }, col = (i >> 2) & 1 ? [1, 1, 1] : lin(this.view.world.theme.kerb[0]).map((x) => x ** (1 / 2.2));
        for (const [e, y] of [[i, 2], [j, 2], [j, 9], [i, 2], [j, 9], [i, 9]]) v.push(...q(e, y), col[0] * a, col[1] * a, col[2] * a, a);
      }
    }
    if (!v.length) return;
    this.wall ||= this.stream(1600);
    const gl = this.gl;
    gl.bindVertexArray(this.wall.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.wall.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(v));
    gl.useProgram(this.P.mark.p); gl.uniformMatrix4fv(this.P.mark.u.uVP, false, k.VP);
    gl.depthMask(false); gl.drawArrays(gl.TRIANGLES, 0, v.length / 7); gl.depthMask(true);
  }

  callOut(seen, me, k, w, h) {
    const gl = this.gl, u = this.P.tag.u;
    gl.useProgram(this.P.tag.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.names); gl.uniform1i(u.uTex, 0);
    gl.uniformMatrix4fv(u.uVP, false, k.VP);
    gl.bindVertexArray(this.view.empty); gl.depthMask(false);
    const low = Math.max(12 * this.view.dpr, h * 0.036), away = (q) => Math.hypot(q.x - k.eye[0], q.z - k.eye[2]), m = k.VP, done = [];
    for (const q of seen.filter((s) => s !== me).sort((a, b) => away(a) - away(b))) {
      const d = away(q), a = Math.min(1, (d - 26) / 20, (620 - d) / 160), Y = 15.5;
      if (a <= 0) continue;
      const [tw, row] = this.widths.get(q.c.id), hh = Math.max(low, Math.min(low * 1.9, 8 * h / (2 * d * k.high))) * 1.35, W = m[3] * q.x + m[7] * Y + m[11] * q.z + m[15];
      const X = (m[0] * q.x + m[4] * Y + m[8] * q.z + m[12]) / W, H = (m[1] * q.x + m[5] * Y + m[9] * q.z + m[13]) / W, wide = hh * tw / 64 / w, tall = 2 * hh / h;
      // The nearest name wins where two would cover each other.
      if (done.some((o) => Math.abs(o[0] - X) < o[2] + wide && H < o[1] + o[3] && o[1] < H + tall)) continue;
      done.push([X, H, wide, tall]);
      gl.uniform4f(u.uAt, q.x, Y, q.z, a * (q.c.connected ? 1 : 0.5)); gl.uniform4f(u.uSize, 2 * wide, tall, tw / 512, 0); gl.uniform2f(u.uRow, row, 1 / this.rows);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.depthMask(true);
  }

  dashboard(p, k, asp) {
    const gl = this.gl, c = p.c, near = 0.5, far = 60, t = Math.max(0.46, Math.min(0.54, k.tan)), W = this.view.world, calm = still.matches ? 0 : 1;
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND);
    const u = this.use(this.P.pit, k, { uLight: this.light, uLamp: W.lamp });
    gl.uniformMatrix4fv(u.uP, false, [1 / (t * asp), 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0]);
    gl.uniform4f(u.uPose, k.steer * 1.15, k.lag * 0.4 * calm, c.look.dive * 0.25 * calm, c.look.lean * 0.5 * calm);
    gl.uniform1f(u.uTurn, p.a); gl.uniform2f(u.uHere, p.x, p.z);
    gl.uniform3fv(u.uPaint, lin(c.color)); gl.uniform3fv(u.uTrim, lin(onColor(c.color)));
    gl.bindVertexArray(this.pit.vao); gl.drawArrays(gl.TRIANGLES, 0, this.pit.n);
    gl.enable(gl.BLEND);
  }

  // The little map in the corner: the circuit, everyone on it, and you.
  chart(me, n, w, h) {
    const gl = this.gl, S = this.span, W = Math.min(w * 0.23, h * 0.4 * S.w / S.h, 300 * this.view.dpr), z = W / S.w, H = S.h * z, pad = Math.max(8 * this.view.dpr, h * 0.03);
    const cx = pad + W / 2, cy = pad + H / 2;
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.P.mark.p);
    gl.uniformMatrix4fv(this.P.mark.u.uVP, false, [2 * z / w, 0, 0, 0, 0, 1, 0, 0, 0, -2 * z / h, 0, 0, 2 * (cx - S.x * z) / w - 1, 2 * (cy + S.z * z) / h - 1, 0, 1]);
    gl.bindVertexArray(this.lines.vao); gl.drawArrays(gl.TRIANGLES, 0, this.lines.map);
    const D = this.dot, one = D.small + D.large;
    for (let i = 0; i < n; i++) if (i !== me) gl.drawArrays(gl.TRIANGLES, D.at + i * one, D.small);
    gl.drawArrays(gl.TRIANGLES, D.at + me * one + D.small, D.large);
    gl.enable(gl.DEPTH_TEST);
  }
}

// view.js: draws a circuit and its cars in 3D.
//
// The camera never moves during a race, so the landscape is drawn once and kept
// as a picture with its depth. It is drawn many times over a second or so, each
// time lit from another point of the sun and sky, and averaged: that gives soft
// shadows and smooth edges. After that a frame costs one picture, up to eight
// cars and some dust, which even a TV's browser can manage.

import { program, texture, target, upload, mul, lookAt, lightBox, norm, lin, rgb, random } from './gl.js';
import { car as carModel } from './models.js';
import { build, FIELD } from './scenery.js';
import { Flat } from './flat.js';
import { DT } from './game.js';
import { onColor } from './ui.js';

export const SHADOW = 2048;
const PASSES = 48, BUDGET = 3, MAX_BITS = 700;
const FAR = 2700; // far off, so cars at the back aren't much smaller

// ---------------------------------------------------------------- shaders ---

export const COMMON = `
uniform float uTime, uExposure, uCloud;
uniform sampler2D uNoise;
vec3 tone(vec3 c) { // light to screen colour
  c *= uExposure;
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);
  c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1.02);
  return pow(clamp(c, 0., 1.), vec3(1. / 2.2));
}
float cloud(vec2 p) { // shadows of clouds drifting over
  float n = texture(uNoise, p / 3400. + uTime * vec2(.0052, .0021)).r;
  return 1. - uCloud * smoothstep(.46, .7, n);
}
vec3 shaded(vec3 c, vec2 p) { return c * mix(vec3(.72, .86, 1.08), vec3(1.), cloud(p)); }`;

export const FIELD_AT = `texture(uField, (p - vec2(${FIELD.x}., ${FIELD.z}.) + ${FIELD.cell / 2}.) / vec2(${FIELD.w * FIELD.cell}., ${FIELD.h * FIELD.cell}.))`;

const SOLID_VS = `
in vec3 aPos; in vec3 aNor; in vec4 aCol;
uniform mat4 uVP;
out vec3 vP, vN, vC; flat out int vM;
invariant gl_Position;
void main() { vP = aPos; vN = aNor; vC = pow(aCol.rgb, vec3(2.2)); vM = int(aCol.a * 255. + .5); gl_Position = uVP * vec4(aPos, 1.); }`;

export const DEPTH_VS = `
in vec3 aPos;
uniform mat4 uVP;
invariant gl_Position;
void main() { gl_Position = uVP * vec4(aPos, 1.); }`;
export const DEPTH_FS = 'void main() {}';

// The landscape, lit by one point of the sun and one of the sky.
const SOLID_FS = `
in vec3 vP, vN, vC; flat in int vM;
out vec4 o;
uniform vec3 uEye, uSun, uSunL, uSky, uAir, uHaze, uBounce;
uniform vec3 uMown[2], uWild[2];
uniform mat4 uSunM, uSkyM;
uniform sampler2DShadow uSunS, uSkyS;
uniform sampler2D uField, uLamp, uNoise;
float seen(sampler2DShadow s, mat4 m, vec3 p) { vec3 q = (m * vec4(p, 1.)).xyz * .5 + .5; return any(greaterThan(abs(q - .5), vec3(.5))) ? 1. : texture(s, vec3(q.xy, q.z - .0004)); }
float n(vec2 p) { return texture(uNoise, p).r; }
void main() {
  vec3 v = uEye - vP; float far = length(v); v /= far;
  vec3 N = normalize(vN); if (dot(N, v) < 0.) N = -N;
  vec3 c = vC, add = vec3(0.); float wet = 0.; vec2 p = vP.xz;
  if (vM == 1) {
    float d = ${FIELD_AT}.r, a = n(p / 1500.), b = n(p / 420. + .3), f = n(p / 90.);
    vec3 wild = mix(uWild[0], uWild[1], smoothstep(.38, .62, a * .55 + b * .45)) * (.8 + .4 * f);
    vec3 mown = mix(uMown[0], uMown[1], smoothstep(.48, .52, abs(fract(dot(p, vec2(.6, .8)) / 58.) - .5) * 2.)) * (.93 + .14 * f);
    c = mix(mown, wild, smoothstep(121., 124., d));
    c *= 1. - .16 * smoothstep(56., 42., d);
  } else if (vM == 2) {
    float d = ${FIELD_AT}.r;
    c *= (.95 + .1 * n(p / 47.)) * (.88 + .24 * n(p / 640.)) * (1. - .2 * smoothstep(27., 4., d));
  } else if (vM == 3) {
    vec2 w = vec2(n(p / 300.), n(p / 300. + .4)) - .5;
    c *= .8 + .4 * n(p / 700.);
    N = normalize(vec3(w.x * .12, 1., w.y * .12)); wet = 1.;
  } else if (vM == 10) c *= .78 + .44 * n((p + vP.y) / 60.);
  float lit = max(dot(N, uSun), 0.) * seen(uSunS, uSunM, vP + N * 1.2);
  float sky = 2. * max(dot(N, uSky), 0.) * seen(uSkyS, uSkyM, vP + N * 1.2);
  vec3 L = uSunL * lit + uAir * sky + uBounce * (.55 - .45 * N.y);
  L += texture(uLamp, (p - vec2(${FIELD.x}., ${FIELD.z}.)) / vec2(${FIELD.w * FIELD.cell}., ${FIELD.h * FIELD.cell}.)).rgb * 5. * (.55 + .45 * N.y) * exp(-max(vP.y, 0.) / 60.);
  if (vM == 9) add = vC * 2.4;
  if (vM == 6 || vM == 3) {
    vec3 r = reflect(-v, N); float F = .05 + .95 * pow(1. - max(dot(N, v), 0.), 5.);
    add += mix(uHaze, uAir, clamp(r.y, 0., 1.)) * (F + (vM == 6 ? .12 : .1)) + uSunL * pow(max(dot(r, uSun), 0.), 90.) * .5;
  }
  c = c * L + add;
  c = mix(c, uHaze, smoothstep(2900., 7000., far));
  o = vec4(c, wet);
}`;

const QUAD_VS = `out vec2 vUV; void main() { vUV = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(vUV * 2. - 1., 0., 1.); }`;

// Average the passes, blur what lies far in front of and behind the circuit, as
// a close-up photograph of a model would, and turn light into colour.
const RESOLVE_FS = `
in vec2 vUV; out vec4 o;
uniform sampler2D uSum; uniform float uN; uniform vec2 uPx, uSharp; uniform float uBlur;
${COMMON}
void main() {
  float y = vUV.y, r = uBlur * (smoothstep(uSharp.x, uSharp.x - .3, y) + smoothstep(uSharp.y, uSharp.y + .3, y));
  vec4 s = texture(uSum, vUV); float w = 1.;
  if (r > .6) for (int i = 1; i < 40; i++) {
    float a = float(i) * 2.39996, k = r * sqrt(float(i) / 40.);
    s += texture(uSum, vUV + vec2(cos(a), sin(a)) * k * uPx); w += 1.;
  }
  s /= w * uN;
  vec2 q = vUV - .5;
  o = vec4(tone(s.rgb * (1. - .55 * dot(q, q))), s.a);
}`;

const SHOW_VS = `out vec2 vUV; out vec3 vG; uniform mat3 uGround;
void main() { vUV = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; vec2 q = vUV * 2. - 1.; vG = uGround * vec3(q, 1.); gl_Position = vec4(q, 0., 1.); }`;
const SHOW_FS = `
in vec2 vUV; in vec3 vG; out vec4 o;
uniform sampler2D uPic, uZ;
${COMMON}
void main() {
  vec4 c = texture(uPic, vUV); vec2 g = vG.xy / vG.z;
  c.rgb = shaded(c.rgb, g);
  if (c.a > .02) { // sun on the ripples
    float a = texture(uNoise, g / 260. + uTime * vec2(.022, .011)).r, b = texture(uNoise, g / 190. - uTime * vec2(.014, .026)).r;
    c.rgb += c.a * (smoothstep(.62, .78, texture(uNoise, g / 74. + b * .5).r) * smoothstep(.5, .75, a) * .5 + (a - b) * .05);
  }
  o = vec4(c.rgb, 1.);
  gl_FragDepth = texture(uZ, vUV).r;
}`;

export const CAR_VS = `
in vec3 aPos; in vec3 aNor; in vec4 aCol;
uniform mat4 uVP; uniform vec4 uAt; uniform vec4 uPose; uniform vec3 uSun; uniform float uFlat;
out vec3 vP, vN, vC, vL; flat out int vM;
void main() {
  vec3 p = aPos, n = aNor; vM = int(aCol.a * 255. + .5);
  if (vM == 7) { // front wheels
    float s = sin(uPose.x), c = cos(uPose.x); vec3 h = vec3(9.3, 0., sign(p.z) * 7.1); p -= h;
    p = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c) + h; n = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
  } else if (vM != 0) p.y += p.z * uPose.y + p.x * uPose.z; // lean and dive
  vL = aPos; p *= 1.16;
  float s = sin(uAt.z), c = cos(uAt.z);
  vP = vec3(p.x * c - p.z * s + uAt.x, p.y + .3 + uAt.w, p.x * s + p.z * c + uAt.y);
  vN = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
  if (uFlat > 0.) { vP.xz -= uSun.xz / uSun.y * (vP.y - .62); vP.y = .62; }
  vC = pow(aCol.rgb, vec3(2.2));
  gl_Position = uVP * vec4(vP, 1.);
}`;
export const CAR_FS = `
in vec3 vP, vN, vC, vL; flat in int vM; out vec4 o;
uniform vec3 uEye, uSun, uSunL, uAir, uHaze, uBounce, uPaint, uTrim;
uniform vec4 uPose; uniform float uFlat, uFade;
uniform mat4 uSunM; uniform sampler2DShadow uSunS; uniform sampler2D uLamp;
${COMMON}
#ifdef SEAT
uniform float uFar;
#endif
float seen(vec3 p) {
  vec3 q = (uSunM * vec4(p, 1.)).xyz * .5 + .5; float s = 0.;
  for (int i = 0; i < 4; i++) s += texture(uSunS, vec3(q.xy + (vec2(i & 1, i >> 1) - .5) / ${SHADOW / 2}., q.z - .0006));
  return s * .25;
}
void main() {
  float sun = seen(vP + vec3(0., 2., 0.));
  if (uFlat > 0.) { o = vec4(.02, .03, .08, .52 * sun * uFade); return; }
  vec3 N = normalize(vN), v = normalize(uEye - vP); if (dot(N, v) < 0.) N = -N;
  vec3 c = vM == 4 ? uPaint : vM == 5 ? uTrim : vC;
  bool shiny = vM == 4 || vM == 5 || vM == 6;
  float low = .5 + .5 * smoothstep(0., 6., vL.y);
  vec3 lamp = texture(uLamp, (vP.xz - vec2(${FIELD.x}., ${FIELD.z}.)) / vec2(${FIELD.w * FIELD.cell}., ${FIELD.h * FIELD.cell}.)).rgb * 5.;
  vec3 L = uSunL * max(dot(N, uSun), 0.) * sun + uAir * (.62 + .38 * N.y) * low + uBounce * (.6 - .4 * N.y) + lamp * (.5 + .5 * N.y);
  vec3 r = reflect(-v, N); float F = pow(1. - max(dot(N, v), 0.), 5.);
  vec3 col = c * L;
  if (shiny) col += mix(uHaze, uAir * 1.5, smoothstep(0., .8, r.y)) * (vM == 6 ? .14 + .8 * F : .025 + .7 * F) + (uSunL * sun + lamp * .4) * (pow(max(dot(r, uSun), 0.), 70.) * 1.4 + pow(max(dot(r, uSun), 0.), 9.) * .03);
  if (vM == 8) col = vC * (.5 + 5. * uPose.w);
  if (vM == 9) col = vC * 2.;
#ifdef SEAT
  col = mix(col, uHaze, 1. - exp(-pow(length(uEye - vP) / uFar, 1.6)));
#endif
  o = vec4(shaded(tone(col * 1.2), vP.xz), 1.) * uFade;
}`;

// Tyre marks, straight onto the picture.
export const MARK_VS = `in vec3 aPos; in vec4 aCol; uniform mat4 uVP; out vec4 vC; void main() { vC = aCol; gl_Position = uVP * vec4(aPos, 1.); }`;
export const MARK_FS = 'in vec4 vC; out vec4 o; void main() { o = vC; }';

// Smoke, dust, sparks, confetti and lamps. aNor holds size and
// kind here. Each is brought forward a little, clear of the ground behind it.
export const BIT_VS = `in vec3 aPos; in vec4 aCol; in vec2 aNor; uniform mat4 uVP; uniform float uZoom; uniform vec3 uEye; out vec4 vC; flat out float vK;
void main() { vC = aCol; vK = aNor.y; gl_Position = uVP * vec4(aPos, 1.);
  vec4 q = uVP * vec4(aPos + normalize(uEye - aPos) * aNor.x, 1.); gl_Position.z = q.z / q.w * gl_Position.w; gl_PointSize = clamp(aNor.x * uZoom / gl_Position.w, 1., 200.);
#ifdef SEAT
  gl_PointSize = clamp(aNor.x * uZoom / gl_Position.w * (aNor.y == 1. && aNor.x < 20. ? .22 : 1.), 1., 1000.); vC.a *= smoothstep(12., 50., gl_Position.w);
#endif
}`;
export const BIT_FS = `in vec4 vC; flat in float vK; out vec4 o;
void main() {
  vec2 q = gl_PointCoord * 2. - 1.; float d = dot(q, q);
  if (vK > 2.) { float a = vK, s = sin(a), c = cos(a); q = vec2(q.x * c - q.y * s, q.x * s + q.y * c); if (abs(q.x) > .66 || abs(q.y) > .4) discard; o = vec4(vC.rgb * vC.a, vC.a); }
  else if (vK > .5) { float g = max(0., 1. - d); g = g * g * g + smoothstep(.12, .05, d) * 1.2; o = vec4(vC.rgb * vC.a * g, 0.); }
  else { float g = smoothstep(1., .1, d); o = vec4(vC.rgb, 1.) * vC.a * g; }
}`;

// ------------------------------------------------------------------- view ---

const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

let noiseData = null;
function makeNoise() { // 256 x 256, repeats at the edges
  if (noiseData) return noiseData;
  const N = 256, out = new Uint8Array(N * N), sum = new Float32Array(N * N), rnd = random(5);
  let lo = 9, hi = -9;
  for (let cells = 4, amp = 1; cells <= 64; cells *= 2, amp *= 0.55) {
    const g = Float32Array.from({ length: cells * cells }, rnd), s = (f) => f * f * (3 - 2 * f);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = x / N * cells, v = y / N * cells, i = u | 0, j = v | 0, f = s(u - i), k = s(v - j), i1 = (i + 1) % cells, j1 = (j + 1) % cells;
      sum[y * N + x] += amp * ((g[j * cells + i] * (1 - f) + g[j * cells + i1] * f) * (1 - k) + (g[j1 * cells + i] * (1 - f) + g[j1 * cells + i1] * f) * k);
    }
  }
  for (const v of sum) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return noiseData = out.map((_, i) => (sum[i] - lo) / (hi - lo) * 255);
}

const worlds = new Map(); // built landscapes, one per circuit

export class View {
  constructor(canvas, force = false) {
    this.canvas = canvas;
    // A browser that would fake 3D without a graphics chip is told not to bother.
    this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, stencil: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !force });
    if (!this.gl) throw new Error('no WebGL2');
    const info = this.gl.getExtension('WEBGL_debug_renderer_info');
    if (!force && info && /swiftshader|llvmpipe|software|basic render/i.test(this.gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) throw new Error('no graphics chip');
    this.time = 0;
    this.quality = 1;
    this.frames = 0;
    this.setup();
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false; this.world = null; this.size = '';
      this.sum = this.pic = this.z = this.zj = this.fSum = this.fPic = this.fZ = this.fMark = null;
      this.setup();
      if (this.shot) this.look(this.shot);
    });
  }

  setup() {
    const gl = this.gl;
    this.age = (this.age || 0) + 1; // seats.js starts afresh when this changes
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float targets');
    this.P = {
      solid: program(gl, SOLID_VS, SOLID_FS), depth: program(gl, DEPTH_VS, DEPTH_FS), resolve: program(gl, QUAD_VS, RESOLVE_FS),
      show: program(gl, SHOW_VS, SHOW_FS), car: program(gl, CAR_VS, CAR_FS), mark: program(gl, MARK_VS, MARK_FS),
    };
    this.P.bit = program(gl, BIT_VS, BIT_FS);
    this.noise = texture(gl, 256, 256, gl.R8, gl.RED, gl.UNSIGNED_BYTE, gl.LINEAR, makeNoise());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const shadow = () => {
      const t = texture(gl, SHADOW, SHADOW, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      return { t, f: target(gl, null, t) };
    };
    this.sunMap = shadow(); this.skyMap = shadow();
    this.car = upload(gl, carModel());
    this.empty = gl.createVertexArray();
    const stream = (bytes, stride, attrs) => {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
      for (const [i, n, off] of attrs) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off); }
      gl.bindVertexArray(null);
      return { vao, buf, data: new Float32Array(bytes / 4) };
    };
    this.bitBuf = stream((MAX_BITS + 40) * 36, 36, [[0, 3, 0], [2, 4, 12], [1, 2, 28]]);
    this.markBuf = stream(32 * 6 * 28, 28, [[0, 3, 0], [2, 4, 12]]);
    this.bits = [];
  }

  // Show a circuit. shot: { track, tilt (0 looks straight down), turn, dist,
  // fit: the box in CSS pixels the circuit should fill, blur, most: how many
  // pixels to draw at the very most }.
  look(shot) {
    this.shot = shot;
    const gl = this.gl;
    if (this.lost) return;
    if (this.world?.track !== shot.track) {
      if (!worlds.has(shot.track)) worlds.set(shot.track, build(shot.track));
      const w = worlds.get(shot.track), o = this.world;
      if (o) { gl.deleteVertexArray(o.mesh.vao); gl.deleteBuffer(o.mesh.buf); gl.deleteTexture(o.field); gl.deleteTexture(o.lamp); }
      const half = this.halfFloats(w.field);
      this.world = { ...w, track: shot.track, mesh: upload(gl, w.geo),
        field: texture(gl, FIELD.w, FIELD.h, gl.R16F, gl.RED, gl.HALF_FLOAT, gl.LINEAR, half), lamp: this.lampMap(w.lamps) };
    }
    this.fit();
    this.pass = 0;
    this.each = 1;
    this.spent = 0;
    this.done = false;
    this.bits.length = 0;
    this.trails = new Map();
  }

  halfFloats(a) { // distances of 0 to 2000 as 16 bit floats
    const out = new Uint16Array(a.length), f = new Float32Array(1), i = new Int32Array(f.buffer);
    a.forEach((v, k) => { f[0] = Math.max(v, 0.01); out[k] = ((i[0] >> 13) - 0x1c000) & 0x7fff; });
    return out;
  }

  lampMap(lamps) {
    const gl = this.gl, w = FIELD.w / 2, h = FIELD.h / 2, px = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = FIELD.x + (i + 0.5) * FIELD.cell * 2, z = FIELD.z + (j + 0.5) * FIELD.cell * 2;
      let s = 0;
      for (const [lx, lz] of lamps) { const d = ((lx - x) ** 2 + (lz - z) ** 2) / 4200; if (d < 30) s += 1 / (1 + d) ** 2; }
      s = Math.min(1, s * 0.5);
      px.set([255 * s, 205 * s, 140 * s, 255], (j * w + i) * 4);
    }
    return texture(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, px);
  }

  // Size the canvas, then aim and zoom so that the circuit fills its box.
  fit() {
    const gl = this.gl, cv = this.canvas, { track: t, tilt, turn = 0, fit, dist = FAR } = this.shot;
    const cw = cv.clientWidth || 1, ch = cv.clientHeight || 1;
    // No sharper than about 2560 x 1440: a 4K TV has the pixels but not the graphics chip.
    const dpr = Math.min(2, window.devicePixelRatio || 1, Math.sqrt((this.shot.most || 3.7e6) / (cw * ch))) * this.quality;
    const w = Math.max(2, Math.round(cw * dpr)), h = Math.max(2, Math.round(ch * dpr));
    this.dpr = dpr;
    if (this.size !== w + 'x' + h) {
      this.size = w + 'x' + h;
      cv.width = w; cv.height = h;
      for (const k of ['sum', 'pic', 'z', 'zj']) if (this[k]) gl.deleteTexture(this[k]);
      for (const k of ['fSum', 'fPic', 'fZ', 'fMark']) if (this[k]) gl.deleteFramebuffer(this[k]);
      this.sum = texture(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
      this.pic = texture(gl, w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
      this.z = texture(gl, w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST);
      this.zj = texture(gl, w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST);
      this.fSum = target(gl, this.sum, this.zj);
      this.fPic = target(gl, this.pic, null);
      this.fZ = target(gl, null, this.z);
      this.fMark = target(gl, this.pic, this.z);
    }
    const cx = (Math.min(...t.xs) + Math.max(...t.xs)) / 2, cz = (Math.min(...t.ys) + Math.max(...t.ys)) / 2;
    const s = Math.sin(tilt), eye = [cx + dist * s * Math.sin(turn), dist * Math.cos(tilt), cz + dist * s * Math.cos(turn)];
    const V = lookAt(eye, [cx, 0, cz], [0, 0.01, -1]);
    // Where the outside of the road lands, one unit in front of the eye.
    let u0 = 9, u1 = -9, v0 = 9, v1 = -9;
    for (let i = 0; i < t.n; i += 4) for (const o of [-58, 58]) {
      const x = t.xs[i] - t.ty[i] * o, z = t.ys[i] + t.tx[i] * o, d = -(V[2] * x + V[10] * z + V[14]);
      const u = (V[0] * x + V[8] * z + V[12]) / d, v = (V[1] * x + V[9] * z + V[13]) / d;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const k = Math.min(fit.w / (u1 - u0), fit.h / (v1 - v0)); // CSS pixels per unit
    const px = fit.x + fit.w / 2 - k * (u0 + u1) / 2, py = fit.y + fit.h / 2 + k * (v0 + v1) / 2;
    const near = dist * 0.35, far = dist * 5;
    this.eye = eye; this.zoom = k * dpr; this.view = V;
    this.lens = [2 * k / cw, 0, 0, 0, 0, 2 * k / ch, 0, 0, 1 - 2 * px / cw, 2 * py / ch - 1, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0];
    this.VP = mul(this.lens, V);
    // Screen to ground: the inverse of the camera on the plane y = 0.
    const m = this.VP, a = [m[0], m[1], m[3], m[8], m[9], m[11], m[12], m[13], m[15]];
    this.ground = new Float32Array([a[4] * a[8] - a[7] * a[5], a[7] * a[2] - a[1] * a[8], a[1] * a[5] - a[4] * a[2],
      a[6] * a[5] - a[3] * a[8], a[0] * a[8] - a[6] * a[2], a[3] * a[2] - a[0] * a[5], a[3] * a[7] - a[6] * a[4], a[6] * a[1] - a[0] * a[7], a[0] * a[4] - a[3] * a[1]]);
    this.sharpY = [1 - (py - k * v0) / ch - 0.02, 1 - (py - k * v1) / ch + 0.04];
    this.centre = [cx, cz];
  }

  // A point in the world to CSS pixels.
  spot(x, y, z) {
    const m = this.VP, w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2 * this.canvas.clientWidth, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2 * this.canvas.clientHeight, w];
  }

  use(p, tex = {}) {
    const gl = this.gl;
    gl.useProgram(p.p);
    let i = 0;
    for (const [k, t] of Object.entries(tex)) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.u[k], i++); }
    const T = this.world.theme;
    gl.uniform1f(p.u.uTime, this.time); gl.uniform1f(p.u.uExposure, T.exposure); gl.uniform1f(p.u.uCloud, T.cloud);
    gl.uniform3fv(p.u.uEye, this.eye); gl.uniform3fv(p.u.uSunL, T.light); gl.uniform3fv(p.u.uAir, T.air); gl.uniform3fv(p.u.uHaze, T.haze);
    gl.uniform3fv(p.u.uBounce, lin(T.mown[0], 0.42).map((v, i) => v * (T.light[i] * 0.4 + T.air[i])));
    return p.u;
  }

  // ------------------------------------------------ drawing the landscape ---

  shadowMap(map, dir) {
    const gl = this.gl, M = lightBox(dir, this.centre[0], this.centre[1], 1250);
    gl.bindFramebuffer(gl.FRAMEBUFFER, map.f);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.P.depth.p);
    gl.uniformMatrix4fv(this.P.depth.u.uVP, false, M);
    gl.drawArrays(gl.TRIANGLES, 0, this.world.mesh.n);
    return M;
  }

  bake() {
    const gl = this.gl, W = this.world, T = W.theme, k = this.pass, cv = this.canvas;
    gl.bindVertexArray(W.mesh.vao);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
    // A point on the sun's disc, and one of the sky's dome, spread evenly.
    const last = k >= PASSES - 1 || this.spent > BUDGET, S = norm(T.sun), a = halton(k + 1, 2) * 6.283, r = last ? 0 : Math.sqrt(halton(k + 1, 3)) * 0.05;
    const sun = norm([S[0] + Math.cos(a) * r, S[1], S[2] + Math.sin(a) * r]);
    const e = 0.16 + 0.84 * ((k * 0.618 + 0.7) % 1), b = k * 2.39996, q = Math.sqrt(1 - e * e), sky = [Math.cos(b) * q, e, Math.sin(b) * q];
    this.sunM = this.shadowMap(this.sunMap, sun);
    const skyM = this.shadowMap(this.skyMap, sky);
    gl.viewport(0, 0, cv.width, cv.height);
    if (k === 0) { // the true depth, for cars to pass behind things
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fZ);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.P.depth.p);
      gl.uniformMatrix4fv(this.P.depth.u.uVP, false, this.VP);
      gl.drawArrays(gl.TRIANGLES, 0, W.mesh.n);
    }
    // Nudge the camera by part of a pixel each time, for smooth edges.
    const L = [...this.lens]; L[8] += (halton(k + 1, 2) - 0.5) * 2 / cv.width; L[9] += (halton(k + 1, 3) - 0.5) * 2 / cv.height;
    const VP = mul(L, this.view);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fSum);
    if (k === 0) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.useProgram(this.P.depth.p);
    gl.uniformMatrix4fv(this.P.depth.u.uVP, false, VP);
    gl.drawArrays(gl.TRIANGLES, 0, W.mesh.n);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    const u = this.use(this.P.solid, { uNoise: this.noise, uField: W.field, uLamp: W.lamp, uSunS: this.sunMap.t, uSkyS: this.skyMap.t });
    gl.uniformMatrix4fv(u.uVP, false, VP); gl.uniformMatrix4fv(u.uSunM, false, this.sunM); gl.uniformMatrix4fv(u.uSkyM, false, skyM);
    gl.uniform3fv(u.uSun, sun); gl.uniform3fv(u.uSky, sky);
    for (const [n, c] of [['uMown', T.mown], ['uWild', T.wild]]) gl.uniform3fv(u[n], c.flatMap((x) => lin(x)));
    gl.drawArrays(gl.TRIANGLES, 0, W.mesh.n);
    gl.depthMask(true);
    this.pass++;
  }

  resolve() {
    const gl = this.gl, cv = this.canvas;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fPic);
    gl.viewport(0, 0, cv.width, cv.height);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    const u = this.use(this.P.resolve, { uSum: this.sum, uNoise: this.noise });
    gl.uniform1f(u.uN, this.pass); gl.uniform2f(u.uPx, 1 / cv.width, 1 / cv.height);
    gl.uniform1f(u.uBlur, cv.height * 0.009 * (this.shot.blur ?? 1)); gl.uniform2fv(u.uSharp, this.sharpY);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Wipe the tyre marks by developing the picture again.
  clean() { if (this.done && !this.lost) this.resolve(); this.trails = new Map(); this.bits.length = 0; }

  // -------------------------------------------------------- effects ---------

  add(b) { if (this.bits.length >= MAX_BITS) this.bits.shift(); this.bits.push(b); }

  sparks(x, z, hard) {
    for (let k = 0; k < 8 + hard * 16; k++) {
      const a = Math.random() * 6.283, v = 40 + Math.random() * 150 * (0.4 + hard);
      this.add({ x, y: 5, z, vx: Math.cos(a) * v, vy: 40 + Math.random() * 90, vz: Math.sin(a) * v, g: 260, drag: 1.5, t: 0, life: 0.25 + Math.random() * 0.35, r: 4 + Math.random() * 3, grow: 0, c: [1, 0.72, 0.28], a: 1, k: 1 });
    }
  }

  confetti(x, z, colors) {
    const cs = colors.map((c) => rgb(c).map((v) => v / 255));
    for (let k = 0; k < 150; k++) {
      const a = Math.random() * 6.283, v = Math.random() * 130;
      this.add({ x, y: 40, z, vx: Math.cos(a) * v, vy: 130 + Math.random() * 190, vz: Math.sin(a) * v, g: 150, drag: 1.6, t: 0, life: 2.4 + Math.random() * 1.6, r: 5 + Math.random() * 4, grow: 0, c: cs[k % cs.length], a: 1, k: 3 + Math.random() * 6 });
    }
  }

  // Smoke, dust and tyre marks from how a car is moving.
  trail(c, dt, x, z) {
    const fx = Math.cos(c.a), fz = Math.sin(c.a), sp = Math.hypot(c.vx, c.vy), lat = Math.abs(-c.vx * fz + c.vy * fx);
    const slide = !c.offroad && lat > 62, dirt = c.offroad && sp > 40, hard = c.brake > 0.5 && sp > 210 && !c.offroad;
    const was = this.trails.get(c.id), now = [-1, 1].map((s) => [x - fx * 10.6 - fz * s * 8, z - fz * 10.6 + fx * s * 8]);
    this.trails.set(c.id, slide || dirt || hard ? now : null);
    const D = this.world.theme.dust;
    if (was && (slide || dirt || hard) && Math.hypot(now[0][0] - was[0][0], now[0][1] - was[0][1]) < 60) for (const s of [0, 1]) this.mark(was[s], now[s], fx, fz, dirt ? [D[0] * 0.42, D[1] * 0.36, D[2] * 0.34, 0.2] : [0.05, 0.05, 0.07, hard ? 0.1 : 0.17]);
    const rate = dirt ? sp * 0.14 : slide ? (lat - 50) * 0.5 : hard ? 10 : 0;
    for (let n = rate * dt + Math.random(); n >= 1; n--) {
      const s = Math.random() < 0.5 ? 0 : 1, c3 = dirt ? D : [0.95, 0.95, 0.97];
      this.add({ x: now[s][0], y: 3, z: now[s][1], vx: c.vx * 0.16 + (Math.random() - 0.5) * 30, vy: 10 + Math.random() * (dirt ? 30 : 12), vz: c.vy * 0.16 + (Math.random() - 0.5) * 30, g: dirt ? 22 : -4, drag: 2, t: 0, life: 0.5 + Math.random() * 0.55, r: dirt ? 9 : 10, grow: dirt ? 26 : 34, c: c3, a: dirt ? 0.5 : 0.34, k: 0 });
    }
  }

  mark(a, b, fx, fz, col) {
    if (this.marks >= 32) return;
    const d = this.markBuf.data, w = 1.7;
    let o = this.marks++ * 42;
    const nx = -fz * w, nz = fx * w;
    for (const [p, s] of [[a, -1], [a, 1], [b, 1], [a, -1], [b, 1], [b, -1]]) { d.set([p[0] + nx * s, 0.62, p[1] + nz * s, col[0] * col[3], col[1] * col[3], col[2] * col[3], col[3]], o); o += 7; }
  }

  // Too slow for this machine? Draw fewer pixels.
  pace() {
    const now = performance.now(), gap = now - (this.tick || now);
    this.tick = now;
    if (gap > 500 || document.hidden) { this.slow = this.frames = 0; return; }
    this.slow = (this.slow || 0) + gap;
    if (++this.frames < 120 && (this.slow < 2000 || this.frames < 12)) return;
    if (this.slow / this.frames > 25) {
      if (this.quality > 0.5) { this.quality = Math.max(0.5, this.quality * 0.7); this.look(this.shot); }
      else if (this.slow / this.frames > 42) this.hopeless = true;
    }
    this.slow = this.frames = 0;
  }

  // ---------------------------------------------------------- each frame ---

  // cars from game.js; alpha: how far into the next physics step we are;
  // lamps: how many start lights are on, and whether they are green.
  draw(cars, alpha, dt, opts) {
    if (this.lost || !this.world) return;
    this.develop();
    this.paint(this.move(cars, alpha, dt, opts));
  }

  // Work on the picture of the landscape until it is finished.
  develop() {
    if (this.done) { this.pace(); return; }
    // As many passes as this machine can fit in without stuttering, and on a
    // slow one, only as many as it manages in a few seconds.
    const now = performance.now(), gap = this.pass ? Math.min(0.8, (now - this.before) / 1000) : 0;
    this.before = now;
    this.spent += gap;
    this.each = Math.max(1, Math.min(6, this.each + (gap < 0.02 ? 1 : gap > 0.034 ? -1 : 0)));
    for (let k = this.pass ? this.each : 2; k > 0 && !this.done; k--) {
      this.done = this.pass >= PASSES - 1 || (this.pass > 3 && this.spent > BUDGET);
      this.bake();
    }
    this.resolve();
    if (this.pass > 4 && this.spent / this.pass > 0.35) this.hopeless = true; // see swapIfSlow()
  }

  // Everything that changes from frame to frame, whoever is looking. Returns
  // where the cars are now.
  move(cars, alpha, dt, { lamps = 0, go = false } = {}) {
    this.time += dt;
    this.marks = 0;
    const at = cars.map((c) => ({ c, x: c.x + c.vx * DT * alpha, z: c.y + c.vy * DT * alpha, a: c.a + c.spin * DT * alpha }));
    if (dt > 0) for (const p of at) this.trail(p.c, dt, p.x, p.z);
    for (const { c } of at) { // lean out of corners, dive under braking
      const s = c.look ||= { steer: 0, lean: 0, dive: 0, v: 0 }, v = c.vx * Math.cos(c.a) + c.vy * Math.sin(c.a);
      if (dt <= 0) continue;
      const k = 1 - Math.exp(-dt * 9);
      s.lean += (-c.steer * v * 0.00026 - s.lean) * k; s.dive += (Math.max(-1, Math.min(1, (v - s.v) / dt / 700)) * 0.05 - s.dive) * k; s.v = v;
      s.steer += (c.steer * 0.5 - s.steer) * (1 - Math.exp(-dt * 20));
    }
    this.moveBits(dt, lamps, go, at);
    return at;
  }

  // The view from above. In a split screen, box is the part of the canvas it
  // may use, in canvas pixels from the bottom left.
  paint(at, box = null) {
    const gl = this.gl, cv = this.canvas;
    if (this.marks) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fMark);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.colorMask(true, true, true, false);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.depthFunc(gl.LEQUAL);
      gl.useProgram(this.P.mark.p); gl.uniformMatrix4fv(this.P.mark.u.uVP, false, this.VP);
      gl.bindVertexArray(this.markBuf.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.markBuf.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.markBuf.data, 0, this.marks * 42);
      gl.drawArrays(gl.TRIANGLES, 0, this.marks * 6);
      gl.colorMask(true, true, true, true); gl.depthMask(true);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cv.width, cv.height);
    if (box) { gl.enable(gl.SCISSOR_TEST); gl.scissor(...box); }
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.ALWAYS); gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    let u = this.use(this.P.show, { uPic: this.pic, uZ: this.z, uNoise: this.noise });
    gl.uniformMatrix3fv(u.uGround, false, this.ground);
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.depthFunc(gl.LEQUAL);
    u = this.use(this.P.car, { uNoise: this.noise, uSunS: this.sunMap.t, uLamp: this.world.lamp });
    gl.uniformMatrix4fv(u.uVP, false, this.VP); gl.uniformMatrix4fv(u.uSunM, false, this.sunM); gl.uniform3fv(u.uSun, norm(this.world.theme.sun));
    this.drawCars(u, at);
    this.drawBits(this.P.bit, this.VP, this.zoom, this.eye);
    if (box) gl.disable(gl.SCISSOR_TEST);
  }

  // Shadows, then cars, with a car program that is ready to go.
  drawCars(u, at) {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.bindVertexArray(this.car.vao);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    const place = ({ c, x, z, a }) => {
      gl.uniform4f(u.uAt, x, z, a, 0);
      gl.uniform4f(u.uPose, c.look.steer, c.look.lean, c.look.dive, c.brake > 0 ? 1 : 0);
      gl.uniform1f(u.uFade, c.connected ? 1 : 0.4);
    };
    // Shadows: each car flattened onto the road. The stencil stops overlaps going black.
    gl.polygonOffset(-2, -20); gl.depthMask(false); gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    gl.uniform1f(u.uFlat, 1);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const p of at) { place(p); gl.drawArrays(gl.TRIANGLES, 0, this.car.n); }
    gl.disable(gl.STENCIL_TEST); gl.depthMask(true); gl.polygonOffset(-1, -4);
    gl.uniform1f(u.uFlat, 0);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const p of at) {
      place(p);
      gl.uniform3fv(u.uPaint, lin(p.c.color)); gl.uniform3fv(u.uTrim, lin(onColor(p.c.color)));
      gl.drawArrays(gl.TRIANGLES, 0, this.car.n);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  moveBits(dt, lamps, go, at) {
    const gl = this.gl, d = this.bitBuf.data, live = [];
    let n = 0;
    const put = (x, y, z, r, c, a, k) => { if (n < MAX_BITS + 39) d.set([x, y, z, c[0], c[1], c[2], a, r, k], n++ * 9); };
    if (this.world.theme.lamps) for (const { c, x, z } of at) { // headlights after dark
      const fx = Math.cos(c.a), fz = Math.sin(c.a);
      put(x + fx * 44, 1.5, z + fz * 44, 84, [1, 0.88, 0.62], 0.2 * (c.connected ? 1 : 0.4), 1);
    }
    this.pools = n; // these come first, so that a driver's view can leave them out
    this.world.lights.forEach((p, i) => { if (i < lamps) { put(p[0], p[1], p[2], 42, go ? [0.2, 1, 0.45] : [1, 0.16, 0.1], 1, 1); } });
    for (const b of this.bits) {
      b.t += dt;
      if (b.t >= b.life) continue;
      const k = Math.exp(-b.drag * dt);
      b.vx *= k; b.vz *= k; b.vy = b.vy * (b.k > 2 ? k : 1) - b.g * dt;
      b.x += b.vx * dt; b.z += b.vz * dt; b.y = Math.max(1, b.y + b.vy * dt); b.r += b.grow * dt;
      if (b.k > 2) b.k += dt * 5;
      const f = 1 - b.t / b.life;
      put(b.x, b.y, b.z, b.r, b.c, b.a * (b.k > 2 ? Math.min(1, f * 4) : f), b.k);
      live.push(b);
    }
    this.bits = live;
    this.nBits = n;
    if (!n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bitBuf.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, d, 0, n * 9);
  }

  drawBits(p, VP, zoom, eye, from = 0) {
    const gl = this.gl;
    if (this.nBits <= from) return;
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(p.p);
    gl.uniformMatrix4fv(p.u.uVP, false, VP); gl.uniform1f(p.u.uZoom, zoom); gl.uniform3fv(p.u.uEye, eye);
    gl.bindVertexArray(this.bitBuf.vao);
    gl.drawArrays(gl.POINTS, from, this.nBits - from);
    gl.depthMask(true);
  }
}

const canvas = () => { const c = document.createElement('canvas'); c.className = 'stage'; document.body.prepend(c); return c; };
const want = () => new URLSearchParams(location.search).get('gfx');

// The best view this browser can manage, on a canvas behind the page.
// ?gfx=3d or ?gfx=flat insists on one of them.
export function openView() {
  if (want() !== 'flat') {
    const c = canvas();
    try { return new View(c, want() === '3d'); } catch (e) { console.warn('No 3D view:', e.message); c.remove(); }
  }
  return new Flat(canvas());
}

// Give up on 3D if it crawls even with few pixels. Returns the view to use.
export function swapIfSlow(view) {
  if (!view.hopeless || want() === '3d') return view;
  view.canvas.remove();
  const flat = new Flat(canvas());
  flat.look(view.shot);
  return flat;
}

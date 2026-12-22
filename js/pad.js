// pad.js: the phone. A steering zone on the left, pedals on the right.

import { h, mount, wordmark, store, uid, cleanName, ordinal } from './ui.js';
import * as net from './net.js';
import { fmtTime } from './game.js';

const P = {
  code: '', name: store.get('name', ''), token: store.get('token') || uid(),
  link: null, conn: null, joined: false, everConnected: false, misses: 0, retry: 0,
  st: { ph: 'connecting' },
  steer: 0, gas: 0, brake: 0, tilt: false, tiltSteer: 0, wantTilt: !!store.get('tilt', false),
  sens: clampSens(store.get('tiltSens', 50)),
  sent: '', sentAt: 0, wake: null,
};
store.set('token', P.token);
if (net.transport === 'local') {
  // Local test phones share one browser, so each tab needs an id of its own.
  P.token = store.sget('token') || uid();
  store.sset('token', P.token);
}

function clampSens(v) { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 50; }

const el = {};

// ------------------------------------------------------------- join form ---

function form(err = '') {
  const code = h('input', {
    class: 'code-input', maxLength: 4, value: P.code, placeholder: 'CODE', autocomplete: 'off',
    autocapitalize: 'characters', spellcheck: false, 'aria-label': 'Room code',
    oninput: (e) => { e.target.value = net.cleanCode(e.target.value); },
  });
  const name = h('input', {
    class: 'name-input', maxLength: 12, value: P.name, placeholder: 'Your name', autocomplete: 'nickname',
    'aria-label': 'Your name', onkeydown: (e) => { if (e.key === 'Enter') submit(); },
  });
  const submit = () => {
    const c = net.cleanCode(code.value), n = cleanName(name.value);
    if (c.length !== 4) { code.focus(); return; }
    if (!n) { name.focus(); return; }
    P.code = c; P.name = n;
    P.joined = true; P.everConnected = false; P.noRoute = false; P.misses = 0; P.retry = 0;
    store.set('name', n);
    goFull();
    buildPad(); // tilt updates the pad's labels, so it has to exist first
    if (P.wantTilt && !P.tilt) setTilt(true); // this tap is the gesture iOS needs
    connect();
  };
  mount(h('section', { class: 'pad-form' },
    h('header', {}, wordmark()),
    h('div', { class: 'fields' },
      h('label', { class: 'label' }, 'Room code'), code,
      h('label', { class: 'label' }, 'Name'), name,
      err ? h('p', { class: 'err' }, err) : null,
      h('button', { class: 'btn solid wide', onclick: submit }, 'Take the wheel')),
    h('p', { class: 'hint' }, 'The code is on the big screen.'),
  ));
  (P.code.length === 4 ? name : code).focus();
}

// ------------------------------------------------------------ networking ---

// Leave for good. Let go of the link before closing it, so that closing it is
// not mistaken for a dropped line and retried.
function leave(why) {
  const link = P.link;
  P.link = null; P.conn = null; P.joined = false;
  clearTimeout(retryTimer); retryTimer = 0;
  P.noRoute = false; P.retry = 0;
  link?.close();
  form(why);
}

function connect() {
  P.st = { ph: 'connecting' };
  buildPad();
  status();
  P.link?.close();
  P.link = net.join(P.code, {
    open: (conn) => {
      P.conn = conn; P.everConnected = true; P.noRoute = false; P.misses = 0; P.retry = 0;
      conn.onData = onMsg;
      conn.onClose = () => { if (P.conn === conn) { P.conn = null; lost(); } };
      conn.send({ t: 'hello', token: P.token, name: P.name });
    },
    error: (e) => {
      if (e?.type === 'peer-unavailable' && !P.everConnected && ++P.misses >= 3) {
        leave(`No race found for ${P.code}. Check the code on the screen.`);
        return;
      }
      if (e?.type === 'not-loaded') { leave('Part of LanLap didn’t load. Refresh this page.'); return; }
      if (e?.type === 'no-route') P.noRoute = true;
      lost();
    },
  });
}

let retryTimer = 0;
function lost() {
  if (retryTimer) return;
  P.st = { ...P.st, ph: P.everConnected ? 'reconnecting' : 'connecting' };
  status();
  const wait = Math.min(5000, 800 + P.retry++ * 700);
  retryTimer = setTimeout(() => { retryTimer = 0; connect(); }, wait);
}

function onMsg(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.t) {
    case 'hi': P.name = m.name; break;
    case 'st': {
      const prev = P.st.ph;
      P.st = m;
      if (prev !== m.ph && m.ph === 'racing') buzz(80);
      if (prev !== 'countdown' && m.ph === 'countdown') buzz(30);
      status();
      break;
    }
    case 'bump': buzz(20 + Math.round(m.s * 60)); break;
    case 'lap': buzz([30, 60, 30]); break;
    case 'finish': buzz([60, 80, 120]); break;
    case 'full': leave('That race is full (8 drivers).'); break;
    case 'kick': leave('You were removed from the race.'); break;
    default:
  }
}

const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* unsupported */ } };

// ---------------------------------------------------------------- the pad ---

function buildPad() {
  if (el.root?.isConnected) return;
  el.knob = h('div', { class: 'knob' });
  el.steer = h('div', { class: 'zone steer' },
    h('div', { class: 'rail' }, h('i'), el.knob),
    h('span', { class: 'label zl' }, 'Steer'),
    el.tiltBtn = h('button', { class: 'chip tilt', onclick: () => setTilt(!P.tilt) }, 'Tilt off'));
  el.gas = h('div', { class: 'zone gas' }, h('span', { class: 'pedal' }, 'Go'));
  el.brake = h('div', { class: 'zone brake' }, h('span', { class: 'pedal' }, 'Brake'));
  el.place = h('div', { class: 'place' });
  el.lap = h('div', { class: 'lap label' });
  el.me = h('div', { class: 'me' });
  el.overlay = h('div', { class: 'overlay' });
  el.root = h('section', { class: 'pad' },
    h('div', { class: 'bar' }, el.me, el.place, el.lap),
    h('div', { class: 'zones' }, el.steer, h('div', { class: 'pedals' }, el.gas, el.brake)),
    el.overlay);
  mount(el.root);
  bindPointers();
  layout();
}

// Tilt mode: the tilt bar runs across the top, reverse on the left half, go on the right.
function layout() {
  if (!el.root) return;
  el.root.classList.toggle('tilt-mode', P.tilt);
  el.brake.firstChild.textContent = P.tilt ? 'Reverse' : 'Brake';
  el.tiltBtn.textContent = P.tilt ? 'Tilt on' : 'Tilt off';
  el.steer.querySelector('.zl').textContent = P.tilt ? 'Tilt' : 'Steer';
}

function status() {
  const s = P.st;
  if (!el.root?.isConnected) buildPad();
  // Don't rebuild the lobby card under a thumb that's on the slider; catch up on release.
  if (sensHeld && s.ph === 'lobby' && el.root.dataset.ph === 'lobby') { sensStale = true; return; }
  document.documentElement.style.setProperty('--me', s.color || '#151515');
  el.me.replaceChildren(h('span', { class: 'swatch' }), h('span', {}, P.name));
  el.place.innerHTML = s.place ? `<em>P${s.place}</em><span>/${s.n}</span>` : '';
  el.lap.textContent = s.lap ? `Lap ${s.lap}/${s.laps}` : '';
  el.root.dataset.ph = s.ph;

  // Updates arrive several times a second. Leave a card that hasn't changed
  // alone, or its button is swapped out from under a tap.
  const card = JSON.stringify([s.ph, s.fin, s.fin && [s.place, s.time], s.ph !== 'racing' && s.best, s.lead, s.cd,
    s.ph === 'lobby' && s.n, s.track, s.laps, P.name, P.tilt, P.noRoute, P.retry > 3]);
  if (el.overlay.dataset.card === card) return;
  el.overlay.dataset.card = card;

  let ov = null;
  if (P.noRoute && (s.ph === 'connecting' || s.ph === 'reconnecting')) {
    ov = msg('Can’t reach the screen.', 'Put this phone and the screen on the same Wi-Fi, not a guest network. Still trying…');
  } else if (s.ph === 'connecting') ov = msg('Finding the screen…', P.code);
  else if (s.ph === 'reconnecting') ov = msg('Reconnecting…', P.retry > 3 ? 'No answer yet. Is LanLap still open on the screen?' : 'Hold tight, your car is waiting.');
  else if (s.ph === 'lobby') {
    ov = h('div', { class: 'card' },
      h('span', { class: 'label' }, `${s.track} · ${s.laps} ${s.laps === 1 ? 'lap' : 'laps'} · ${s.n} in`),
      h('h2', {}, h('em', {}, P.name), h('br'), 'you’re on the grid.'),
      s.lead
        ? h('button', { class: 'btn solid wide', onclick: () => send({ t: 'go' }) }, 'Start the race')
        : h('p', { class: 'hint' }, 'Waiting for the lead driver to start.'),
      h('div', { class: 'opts' },
        h('div', { class: 'pick' }, h('span', { class: 'label' }, 'Steer with'),
          h('div', { class: 'seg words' },
            h('button', { class: P.tilt ? '' : 'on', onclick: () => setTilt(false) }, 'Thumb'),
            h('button', { class: P.tilt ? 'on' : '', onclick: () => setTilt(true) }, 'Tilt'))),
        P.tilt ? sensRow() : null),
      h('p', { class: 'hint small' }, P.tilt
        ? 'Turn your phone sideways and turn it like a wheel. Right side goes, left side reverses.'
        : 'Turn your phone sideways. Left thumb steers, right thumb drives.'));
  } else if (s.ph === 'countdown') ov = h('div', { class: 'count' }, String(s.cd || ''));
  else if (s.ph === 'done' || (s.ph === 'racing' && s.fin)) {
    ov = h('div', { class: 'card' },
      h('span', { class: 'label' }, s.fin ? `Finished · ${fmtTime(s.time)}` : 'Race over'),
      h('div', { class: 'bigplace' }, s.fin ? ordinal(s.place) : 'DNF'),
      s.best ? h('p', { class: 'hint' }, `Best lap ${fmtTime(s.best)}`) : null,
      s.ph === 'done'
        ? (s.lead ? h('button', { class: 'btn solid wide', onclick: () => send({ t: 'go' }) }, 'Race again')
          : h('p', { class: 'hint' }, 'Waiting for the lead driver.'))
        : h('p', { class: 'hint' }, 'Waiting for the others to finish.'));
  }
  if ((P.noRoute || P.retry > 3) && (s.ph === 'connecting' || s.ph === 'reconnecting')) {
    ov.append(h('button', { class: 'btn ghost', onclick: () => leave('') }, 'Change code'));
  }
  el.overlay.replaceChildren(...(ov ? [ov] : []));
  el.overlay.classList.toggle('on', !!ov);
}

// Tilt sensitivity: how far you lean the phone for full lock. Built once and
// reused, so a lobby update arriving mid-drag doesn't knock the thumb off it.
function sensRow() {
  if (!el.sens) {
    el.sensDot = h('i');
    el.sensInput = h('input', {
      type: 'range', min: 0, max: 100, step: 1, value: P.sens, class: 'sens-input',
      'aria-label': 'Tilt sensitivity',
      oninput: (e) => { P.sens = clampSens(e.target.value); store.set('tiltSens', P.sens); sensLabel(); },
      onpointerdown: () => { sensHeld = true; },
    });
    el.sensVal = h('span', { class: 'label sens-val' });
    el.sens = h('div', { class: 'sens' },
      h('div', { class: 'sens-head' }, h('span', { class: 'label' }, 'Sensitivity'), el.sensVal),
      el.sensInput,
      h('div', { class: 'sens-live', 'aria-hidden': 'true' }, el.sensDot));
    const release = () => { if (!sensHeld) return; sensHeld = false; if (sensStale) { sensStale = false; status(); } };
    addEventListener('pointerup', release);
    addEventListener('pointercancel', release);
  }
  el.sensInput.value = P.sens;
  sensLabel();
  return el.sens;
}
let sensHeld = false, sensStale = false;

function sensLabel() {
  el.sensVal.textContent = `${Math.round(tiltFull() * 180 / Math.PI)}° lean · full lock`;
}

function msg(title, sub) {
  return h('div', { class: 'card' }, h('h2', {}, title), sub ? h('p', { class: 'hint' }, sub) : null);
}

function send(m) { P.conn?.send(m); }

// ------------------------------------------------------------------ input ---

const roles = new Map(); // pointerId -> { role, x0 }

function bindPointers() {
  const down = (role) => (e) => {
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    roles.set(e.pointerId, { role, x0: e.clientX });
    apply();
  };
  el.steer.addEventListener('pointerdown', (e) => { if (e.target.closest('.chip')) return; down('steer')(e); });
  el.gas.addEventListener('pointerdown', down('gas'));
  el.brake.addEventListener('pointerdown', down('brake'));
  const move = (e) => {
    const r = roles.get(e.pointerId);
    if (!r) return;
    if (r.role === 'steer') {
      const span = Math.max(60, el.steer.clientWidth * 0.28);
      r.v = Math.max(-1, Math.min(1, (e.clientX - r.x0) / span));
      apply();
    }
  };
  const up = (e) => { if (roles.delete(e.pointerId)) apply(); };
  for (const z of [el.steer, el.gas, el.brake]) {
    z.addEventListener('pointermove', move);
    z.addEventListener('pointerup', up);
    z.addEventListener('pointercancel', up);
    z.addEventListener('lostpointercapture', up);
  }
  // Stop iOS from treating a long press as text selection or a scroll.
  el.root.addEventListener('touchstart', (e) => { if (!e.target.closest('button, input')) e.preventDefault(); }, { passive: false });
  el.root.addEventListener('contextmenu', (e) => e.preventDefault());
}

function apply() {
  let touch = null, gas = 0, brake = 0;
  for (const r of roles.values()) {
    if (r.role === 'steer') touch = r.v || 0;
    if (r.role === 'gas') gas = 1;
    if (r.role === 'brake') brake = 1;
  }
  // A thumb on the steering zone always wins, so tilt players can still correct by hand.
  P.steer = touch ?? (P.tilt ? P.tiltSteer : 0);
  P.gas = gas; P.brake = brake;
  el.gas.classList.toggle('on', !!gas);
  el.brake.classList.toggle('on', !!brake);
  el.steer.classList.toggle('on', touch != null || P.tilt);
  const reach = (el.knob.parentElement.clientWidth || 0) / 2;
  el.knob.style.transform = `translateX(${(P.steer * reach).toFixed(1)}px)`;
  if (el.sensDot?.isConnected) el.sensDot.style.left = `${(50 + P.tiltSteer * 50).toFixed(1)}%`;
}

// Tilt steering: turn the phone like a wheel. We read gravity, rotate it into
// screen coordinates, and take the roll angle: level is straight ahead, and
// how far the phone leans back or forward does not matter.
// Lean for full lock comes from the sensitivity slider: 0 is 45°, 100 is 11°, 50 is 28° (the old fixed value).
const tiltFull = () => (45 - P.sens * 0.34) * Math.PI / 180;
const TILT_DEAD = 1.5 * Math.PI / 180; // ignore hand tremor around level
let tiltSign = 0, tiltSure = false, tiltSeen = 0, tiltBound = false, tiltCheck = 0;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

async function setTilt(on) {
  if (on === P.tilt) { if (P.st.ph === 'lobby') status(); return; }
  if (on) {
    // iOS (and newer Chrome) ask for motion access, only from a tap. Ask for both
    // event types, as versions differ; only a clear no stops us here.
    try {
      for (const E of [globalThis.DeviceMotionEvent, globalThis.DeviceOrientationEvent]) {
        if (E?.requestPermission && await E.requestPermission() === 'denied') return tiltFailed('Allow motion');
      }
    } catch { return tiltFailed('Allow motion'); }
    if (!('DeviceMotionEvent' in globalThis)) return tiltFailed('No sensor');
    if (!tiltBound) { addEventListener('devicemotion', onMotion); tiltBound = true; }
    tiltSign = 0; tiltSure = false; tiltSeen = 0; P.tiltSteer = 0;
    clearTimeout(tiltCheck);
    tiltCheck = setTimeout(() => { if (P.tilt && !tiltSeen) tiltFailed('No sensor'); }, 1500);
  }
  P.tilt = on; P.wantTilt = on;
  store.set('tilt', on);
  layout();
  apply();
  if (P.st.ph === 'lobby') status();
}

function tiltFailed(why) {
  P.tilt = false; P.wantTilt = false; P.tiltSteer = 0;
  store.set('tilt', false);
  layout();
  el.tiltBtn.textContent = why;
  apply();
  if (P.st.ph === 'lobby') status();
}

function onMotion(e) {
  if (!P.tilt) return;
  const g = e.accelerationIncludingGravity;
  if (!g || g.x == null || g.y == null) return;
  const th = ((screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI) / 180;
  const sx = g.x * Math.cos(th) - g.y * Math.sin(th);
  const sy = g.x * Math.sin(th) + g.y * Math.cos(th);
  const sz = g.z || 0;
  if (!tiltSure) {
    // Android reports gravity as pointing up and iOS as pointing down. Held
    // upright, "up" lies toward the top of the screen, so the sign of sy settles
    // which one we have. Held flat, face up or face down, it can't: go by the
    // kind of phone until it is held upright.
    if (Math.abs(sy) > 5 && Math.abs(sy) > Math.abs(sz)) { tiltSign = sy > 0 ? 1 : -1; tiltSure = true; } else tiltSign = IOS ? -1 : 1;
  }
  tiltSeen++;
  const roll = Math.atan2(-sx * tiltSign, Math.hypot(sy, sz));
  const mag = Math.max(0, Math.abs(roll) - TILT_DEAD) / (tiltFull() - TILT_DEAD);
  const target = Math.sign(roll) * Math.min(1, mag);
  P.tiltSteer += (target - P.tiltSteer) * 0.45;
  apply();
}

// Stream input to the TV.
setInterval(() => {
  if (!P.conn) return;
  const ph = P.st.ph;
  const now = performance.now();
  if (ph === 'racing' || ph === 'countdown') {
    const m = { t: 'in', s: Math.round(P.steer * 100) / 100, g: P.gas, b: P.brake };
    const k = m.s + ',' + m.g + ',' + m.b;
    if (k !== P.sent || now - P.sentAt > 250) { P.sent = k; P.sentAt = now; send(m); }
  } else if (now - P.sentAt > 2000) { P.sentAt = now; send({ t: 'ping' }); }
}, 33);

// ------------------------------------------------------- screen and power ---

function goFull() {
  const d = document.documentElement;
  if (matchMedia('(pointer: coarse)').matches && d.requestFullscreen && !document.fullscreenElement) {
    d.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  }
  keepAwake();
}

async function keepAwake() {
  try { P.wake = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && P.joined) {
    keepAwake();
    if (!P.conn && !retryTimer) connect();
  }
});

export function startPad(code) {
  document.body.classList.add('is-pad');
  P.code = code;
  form();
}

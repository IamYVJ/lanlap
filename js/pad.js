// pad.js: the phone. A steering zone on the left, pedals on the right.

import { h, mount, wordmark, store, uid, cleanName, ordinal } from './ui.js';
import * as net from './net.js';
import { fmtTime } from './game.js';

const P = {
  code: '', name: store.get('name', ''), token: store.get('token') || uid(),
  link: null, conn: null, everConnected: false, misses: 0, retry: 0,
  st: { ph: 'connecting' },
  steer: 0, gas: 0, brake: 0, tilt: false,
  sent: '', sentAt: 0, wake: null,
};
store.set('token', P.token);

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
    store.set('name', n);
    goFull();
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

function connect() {
  P.st = { ph: 'connecting' };
  buildPad();
  status();
  P.link?.close();
  P.link = net.join(P.code, {
    open: (conn) => {
      P.conn = conn; P.everConnected = true; P.misses = 0; P.retry = 0;
      conn.onData = onMsg;
      conn.onClose = () => { if (P.conn === conn) { P.conn = null; lost(); } };
      conn.send({ t: 'hello', token: P.token, name: P.name });
    },
    error: (e) => {
      if (e?.type === 'peer-unavailable' && !P.everConnected && ++P.misses >= 3) {
        P.link?.close();
        form(`No race found for ${P.code}. Check the code on the screen.`);
        return;
      }
      lost();
    },
  });
}

let retryTimer = 0;
function lost() {
  if (retryTimer) return;
  P.st = { ...P.st, ph: 'reconnecting' };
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
    case 'full': P.link?.close(); form('That race is full (8 drivers).'); break;
    case 'kick': P.link?.close(); P.link = null; form('You were removed from the race.'); break;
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
    el.tiltBtn = h('button', { class: 'chip tilt', onclick: toggleTilt }, 'Tilt off'));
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
}

function status() {
  const s = P.st;
  if (!el.root?.isConnected) buildPad();
  document.documentElement.style.setProperty('--me', s.color || '#151515');
  el.me.replaceChildren(h('span', { class: 'swatch' }), h('span', {}, P.name));
  el.place.innerHTML = s.place ? `<em>P${s.place}</em><span>/${s.n}</span>` : '';
  el.lap.textContent = s.lap ? `Lap ${s.lap}/${s.laps}` : '';
  el.root.dataset.ph = s.ph;

  let ov = null;
  if (s.ph === 'connecting') ov = msg('Finding the screen…', P.code);
  else if (s.ph === 'reconnecting') ov = msg('Reconnecting…', 'Hold tight, your car is waiting.');
  else if (s.ph === 'lobby') {
    ov = h('div', { class: 'card' },
      h('span', { class: 'label' }, `${s.track} · ${s.laps} ${s.laps === 1 ? 'lap' : 'laps'} · ${s.n} in`),
      h('h2', {}, h('em', {}, P.name), h('br'), 'you’re on the grid.'),
      s.lead
        ? h('button', { class: 'btn solid wide', onclick: () => send({ t: 'go' }) }, 'Start the race')
        : h('p', { class: 'hint' }, 'Waiting for the lead driver to start.'),
      h('p', { class: 'hint small' }, 'Turn your phone sideways. Left thumb steers, right thumb drives.'));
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
  el.overlay.replaceChildren(...(ov ? [ov] : []));
  el.overlay.classList.toggle('on', !!ov);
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
  el.root.addEventListener('touchstart', (e) => { if (!e.target.closest('button')) e.preventDefault(); }, { passive: false });
  el.root.addEventListener('contextmenu', (e) => e.preventDefault());
}

function apply() {
  let steer = null, gas = 0, brake = 0;
  for (const r of roles.values()) {
    if (r.role === 'steer') steer = r.v || 0;
    if (r.role === 'gas') gas = 1;
    if (r.role === 'brake') brake = 1;
  }
  if (!P.tilt) P.steer = steer ?? 0;
  P.gas = gas; P.brake = brake;
  el.gas.classList.toggle('on', !!gas);
  el.brake.classList.toggle('on', !!brake);
  el.steer.classList.toggle('on', steer != null || P.tilt);
  const reach = (el.knob.parentElement.clientWidth || 0) / 2;
  el.knob.style.transform = `translateX(${(P.steer * reach).toFixed(1)}px)`;
}

// Tilt steering: read gravity in screen coordinates and turn the phone like a
// wheel. The neutral angle is captured when tilt is switched on.
let tiltZero = 0, tiltFlip = 1, tiltLive = false;
async function toggleTilt() {
  if (P.tilt) { P.tilt = false; el.tiltBtn.textContent = 'Tilt off'; P.steer = 0; apply(); return; }
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) {
      if (await DeviceMotionEvent.requestPermission() !== 'granted') return;
    }
  } catch { return; }
  tiltLive = false;
  P.tilt = true;
  el.tiltBtn.textContent = 'Tilt on';
  if (!toggleTilt.bound) { addEventListener('devicemotion', onMotion); toggleTilt.bound = true; }
}

function screenGravity(e) {
  const g = e.accelerationIncludingGravity;
  if (!g || g.x == null) return null;
  const th = ((screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI) / 180;
  const sx = g.x * Math.cos(th) - g.y * Math.sin(th);
  const sy = g.x * Math.sin(th) + g.y * Math.cos(th);
  return { sx, sy };
}

function onMotion(e) {
  if (!P.tilt) return;
  const v = screenGravity(e);
  if (!v) return;
  if (!tiltLive) {
    // Gravity should read as "screen up" when held normally; iOS reports the
    // opposite sign, so learn it from the first reading.
    tiltFlip = v.sy < 0 ? -1 : 1;
    tiltZero = Math.atan2(-v.sx * tiltFlip, v.sy * tiltFlip);
    tiltLive = true;
  }
  let a = Math.atan2(-v.sx * tiltFlip, v.sy * tiltFlip) - tiltZero;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  const target = Math.max(-1, Math.min(1, a / (32 * Math.PI / 180)));
  P.steer += (target - P.steer) * 0.5;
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
  if (document.visibilityState === 'visible' && P.code) {
    keepAwake();
    if (!P.conn && !retryTimer) connect();
  }
});

export function startPad(code) {
  document.body.classList.add('is-pad');
  P.code = code;
  form();
}

// pad.js: the phone. A steering zone on the left, pedals on the right.

import { h, mount, wordmark, store, uid, cleanName, ordinal, onColor, rgb } from './ui.js';
import * as net from './net.js';
import { fmtTime } from './game.js';
import * as turn from './turn.js';
import { goFull, fullButton } from './full.js';

const P = {
  code: '', name: store.get('name', ''), token: store.get('token') || uid(),
  link: null, conn: null, joined: false, everConnected: false, misses: 0, retry: 0,
  st: { ph: 'connecting' },
  steer: 0, gas: 0, brake: 0, tilt: false, tiltSteer: 0, wantTilt: !!store.get('tilt', false),
  sens: clampSens(store.get('tiltSens', 50)),
  sent: '', sentAt: 0, heard: 0, beat: 0, wake: null,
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
    P.joined = true; P.everConnected = false; P.why = ''; P.misses = 0; P.retry = 0; P.since = performance.now();
    store.set('name', n); store.set('room', { code: c, at: Date.now() });
    goFull(); keepAwake();
    buildPad(); // tilt updates the pad's labels, so it has to exist first
    if (P.wantTilt && !P.tilt) setTilt(true); // this tap is the gesture iOS needs
    connect();
  };
  mount(h('section', { class: 'pad-form' },
    h('header', {}, wordmark()),
    h('div', { class: 'fields' },
      h('label', {}, 'Room code'), code,
      h('label', {}, 'Name'), name,
      err ? h('p', { class: 'err' }, err) : null,
      h('button', { class: 'btn solid wide', onclick: submit }, 'Take the wheel')),
    h('div', { class: 'foot' }, h('p', { class: 'hint' }, 'The code is on the big screen.'), fullButton(() => net.cleanCode(code.value))),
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
  P.why = ''; P.retry = 0;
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
      P.conn = conn; P.heard = performance.now(); P.everConnected = true; P.why = ''; P.misses = 0; P.retry = 0;
      conn.onData = (m) => { if (P.conn === conn) onMsg(m); };
      conn.onClose = () => { if (P.conn === conn) { P.conn = null; lost(); } };
      conn.send({ t: 'hello', token: P.token, name: P.name });
    },
    error: (e) => {
      // The broker says at once that a code is unknown, even while the TV is
      // only renewing its line or being refreshed, so give it 15 s.
      if (e?.type === 'peer-unavailable' && !P.everConnected && ++P.misses >= 3 && performance.now() - P.since > 15000) {
        store.set('room', null); // so it isn't offered again from the Home Screen
        leave(`No race found for ${P.code}. Check the code on the screen: it changes when LanLap is opened afresh.`);
        document.querySelector('.code-input').select();
        return;
      }
      if (e?.type === 'not-loaded') { leave('Part of LanLap didn’t load. Refresh this page.'); return; }
      if (e?.type === 'browser-incompatible') { leave('This browser can’t connect to the screen. Open this page in Safari or Chrome.'); return; }
      P.why = e?.type || 'broker';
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
  P.heard = performance.now();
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
    case 'moved': leave('This phone joined again in another tab. Drive from there, or take the wheel here.'); break;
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
    h('span', { class: 'zl' }, 'Steer'),
    el.tiltBtn = h('button', { class: 'chip tilt', onclick: () => setTilt(!P.tilt) }, 'Tilt off'));
  el.gas = h('div', { class: 'zone gas' }, h('span', { class: 'pedal' }, 'Go'));
  el.brake = h('div', { class: 'zone brake' }, h('span', { class: 'pedal' }, 'Brake'));
  el.place = h('div', { class: 'place' });
  el.lap = h('div', { class: 'lap' });
  el.me = h('div', { class: 'me' });
  el.overlay = h('div', { class: 'overlay' });
  el.root = h('section', { class: 'pad' },
    h('div', { class: 'bar' }, el.me, el.place, h('div', { class: 'end' }, el.lap, fullButton(() => P.code))),
    h('div', { class: 'zones' }, el.steer, h('div', { class: 'pedals' }, el.gas, el.brake)),
    el.overlay);
  const frame = h('div', { class: 'pad-frame' }, el.root);
  mount(frame);
  bindPointers();
  turn.lay(frame, el.root, () => { for (const t of roles.values()) t.p = null; });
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
  const me = s.color || '#14161b', on = onColor(me), root = document.documentElement.style;
  root.setProperty('--me', me); root.setProperty('--me-rgb', rgb(me).join());
  root.setProperty('--on', on); root.setProperty('--on-rgb', rgb(on).join());
  el.me.textContent = P.name;
  el.place.innerHTML = s.place ? `P${s.place}<span>/${s.n}</span>` : '';
  el.lap.textContent = s.lap ? `Lap ${s.lap}/${s.laps}` : '';
  el.root.dataset.ph = s.ph;
  // From the countdown to this player's finish, nothing turns the controls round.
  if (s.ph === 'racing' || s.ph === 'countdown') turn.freeze(!s.fin);
  else if (s.ph === 'lobby' || s.ph === 'done') turn.freeze(false);

  // Updates arrive several times a second. Leave a card that hasn't changed
  // alone, or its button is swapped out from under a tap.
  const card = JSON.stringify([s.ph, s.fin, s.fin && [s.place, s.time], s.ph !== 'racing' && s.best, s.lead, s.cd,
    s.ph === 'lobby' && s.n, s.track, s.laps, P.name, P.tilt, P.why, P.shown, navigator.onLine, P.retry > 2]);
  if (el.overlay.dataset.card === card) return;
  el.overlay.dataset.card = card;

  let ov = null;
  if (s.ph === 'connecting' || s.ph === 'reconnecting') ov = finding(s.ph === 'reconnecting');
  else if (s.ph === 'lobby') {
    ov = h('div', { class: 'card' },
      h('span', { class: 'meta' }, `${s.track}, ${s.laps} ${s.laps === 1 ? 'lap' : 'laps'}, ${s.n} in`),
      h('h2', {}, P.name, ', you’re on the grid.'),
      s.lead
        ? h('button', { class: 'btn solid wide', onclick: () => send({ t: 'go' }) }, 'Start the race')
        : h('p', { class: 'hint' }, 'Waiting for the lead driver to start.'),
      h('div', { class: 'opts' },
        h('div', { class: 'pick' }, h('span', {}, 'Steer with'),
          h('div', { class: 'seg' },
            h('button', { class: P.tilt ? '' : 'on', onclick: () => setTilt(false) }, 'Thumb'),
            h('button', { class: P.tilt ? 'on' : '', onclick: () => setTilt(true) }, 'Tilt'))),
        P.tilt ? sensRow() : null),
      h('p', { class: 'hint small' }, P.tilt
        ? 'Turn your phone sideways and turn it like a wheel. Right side goes, left side reverses.'
        : 'Turn your phone sideways. Left thumb steers, right thumb drives.'));
  } else if (s.ph === 'countdown') ov = h('div', { class: 'count' }, String(s.cd || ''));
  else if (s.ph === 'done' || (s.ph === 'racing' && s.fin)) {
    ov = h('div', { class: 'card' },
      h('span', { class: 'meta' }, s.fin ? `Finished in ${fmtTime(s.time)}` : 'Race over'),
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

// The card while there is no link: what is wrong, as far as we can tell, and
// what to do about it. A dropped link usually mends itself, so give it two tries
// before saying more.
function finding(again) {
  const iosApp = IOS && !(/Version\/.*Safari/.test(navigator.userAgent) || navigator.standalone);
  const say = again && P.retry <= 2 ? ['Reconnecting…', 'Hold tight, your car is waiting.']
    : !P.why ? ['Finding the screen…', P.code]
      : P.why === 'peer-unavailable' ? (again
        ? ['Can’t find the screen.', `Is LanLap still open on it, with the code ${P.code}? Still looking…`]
        : [`Can’t find ${P.code} yet.`, 'Is that the code on the screen now? Still looking…'])
      : P.why === 'no-answer' ? ['The screen isn’t answering.', 'Check that LanLap is open on it, and that it’s awake and online. Still trying…']
      : P.why === 'no-route' ? ['Can’t reach the screen.', navigator.connection?.type === 'cellular'
        ? 'This phone is on mobile data. Join the same Wi-Fi as the screen. Still trying…'
        : P.shown ? 'This Wi-Fi seems to keep devices apart. Try another one, or put the screen on a phone’s hotspot. Still trying…'
          : 'Use the same Wi-Fi as the screen, not a guest network, and turn off any VPN.' + (iosApp ? ' If it still fails, open this page in Safari.' : '') + ' Still trying…']
      : ['Can’t get online.', 'LanLap needs the internet for a moment to find the screen. Check this phone’s connection. Still trying…'];
  const card = msg(...say);
  if (P.why === 'no-route' && !P.shown && navigator.connection?.type !== 'cellular' && navigator.mediaDevices?.getUserMedia) {
    card.append(
      h('p', { class: 'hint small' }, 'Same Wi-Fi already? Then the router may hide phones from the screen. If you allow the microphone, this phone may give the screen its address. LanLap doesn’t listen, and turns it off at once.'),
      h('button', { class: 'btn solid', onclick: showAddress }, 'Allow and try again'));
  }
  if (P.why && !(again && P.retry <= 2)) card.append(h('button', { class: 'btn ghost', onclick: () => leave('') }, 'Change code'));
  return card;
}

// Browsers hide a phone's address on the Wi-Fi behind a made-up name, and some
// routers don't pass such names on. A page that has been allowed the microphone
// gets to give the address itself, so as a last resort we ask for that. Nothing
// is recorded or sent: the microphone is switched off as soon as it is allowed.
async function showAddress() {
  try {
    for (const t of (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks()) t.stop();
  } catch { /* refused: the advice changes, and we go on trying as before */ }
  P.shown = true;
  if (!P.joined || P.conn) return;
  clearTimeout(retryTimer); retryTimer = 0;
  connect();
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
      onpointerdown: (e) => { sensHeld = true; slide(e); },
      onpointermove: (e) => { if (sensHeld) slide(e); },
    });
    // On a turned page not every browser slides a slider the right way, so do it here.
    const slide = (e) => {
      const by = turn.turnedBy(), b = el.sensInput.getBoundingClientRect();
      if (!by) return;
      const from = by === 90 ? b.top : by === 180 ? -b.right : -b.bottom, w = by === 180 ? b.width : b.height;
      el.sensInput.value = 100 * (turn.along(e) - from - 15) / (w - 30);
      el.sensInput.dispatchEvent(new Event('input'));
    };
    el.sensVal = h('span', {});
    el.sens = h('div', { class: 'sens' },
      h('div', { class: 'sens-head' }, h('span', {}, 'Sensitivity'), el.sensVal),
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
  el.sensVal.textContent = `${Math.round(tiltFull() * 180 / Math.PI)}° lean for full lock`;
}

function msg(title, sub) {
  return h('div', { class: 'card' }, h('h2', {}, title), sub ? h('p', { class: 'hint' }, sub) : null);
}

function send(m) { P.conn?.send(m); }

// ------------------------------------------------------------------ input ---

const roles = new Map(); // pointerId -> { role, v, p }: what it does, how far it steers, where it last was

function bindPointers() {
  const down = (role) => (e) => {
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    roles.set(e.pointerId, { role, v: 0, p: turn.along(e), x0: turn.along(e) });
    apply();
  };
  el.steer.addEventListener('pointerdown', (e) => { if (e.target.closest('.chip')) return; down('steer')(e); });
  el.gas.addEventListener('pointerdown', down('gas'));
  el.brake.addEventListener('pointerdown', down('brake'));
  const move = (e) => {
    const r = roles.get(e.pointerId);
    if (!r) return;
    if (r.role === 'steer') {
      const span = Math.max(60, el.steer.clientWidth * 0.28), p = turn.along(e);
      // The page has turned under the thumb: carry on from the same steering.
      if (r.p == null || Math.abs(p - r.p) > 150) r.x0 = p - r.v * span;
      r.p = p;
      r.v = Math.max(-1, Math.min(1, (p - r.x0) / span));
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
  el.root.addEventListener('touchstart', (e) => { if (!e.target.closest(turn.turnedBy() ? 'button' : 'button, input')) e.preventDefault(); }, { passive: false });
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
// the controls' own coordinates, and take the roll angle: level is straight ahead, and
// how far the phone leans back or forward does not matter.
// Lean for full lock comes from the sensitivity slider: 0 is 45°, 100 is 11°, 50 is 28° (the old fixed value).
const tiltFull = () => (45 - P.sens * 0.34) * Math.PI / 180;
const TILT_DEAD = 1.5 * Math.PI / 180; // ignore hand tremor around level
let tiltSign = 0, tiltVotes = 0, tiltSeen = 0, tiltBound = false, tiltCheck = 0, up = null;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  || !!globalThis.CSS?.supports?.('-webkit-touch-callout', 'none');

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
    if (!tiltBound) { addEventListener('devicemotion', onMotion); addEventListener('deviceorientation', onOrient); tiltBound = true; }
    tiltSign = IOS ? -1 : 1; tiltVotes = 0; tiltSeen = 0; up = null; P.tiltSteer = 0;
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

// Android reports gravity as pointing up and iOS as pointing down. Both agree on
// beta and gamma, so work out "up" from those, on the phone's own axes, and see
// which way gravity is given. The screen plays no part in it, so turning the
// phone, or the page lagging behind, can't swap left and right.
function onOrient(e) {
  if (e.beta == null || e.gamma == null) return;
  const b = e.beta * Math.PI / 180, c = e.gamma * Math.PI / 180;
  up = [-Math.cos(b) * Math.sin(c), Math.sin(b), Math.cos(b) * Math.cos(c)];
}

function checkSign(g) {
  if (!up) return;
  const z = g.z || 0, dot = (g.x * up[0] + g.y * up[1] + z * up[2]) / (Math.hypot(g.x, g.y, z) || 1);
  if (Math.abs(dot) < 0.7) return; // being shaken
  if (Math.sign(dot) === tiltSign) tiltVotes = 0;
  else if (++tiltVotes >= 6) { tiltSign = Math.sign(dot); tiltVotes = 0; }
}

function onMotion(e) {
  if (!P.tilt) return;
  const g = e.accelerationIncludingGravity;
  if (!g || g.x == null || g.y == null) return;
  checkSign(g);
  const th = (turn.sheetAngle() * Math.PI) / 180;
  const sx = g.x * Math.cos(th) - g.y * Math.sin(th);
  const sy = g.x * Math.sin(th) + g.y * Math.cos(th);
  const sz = g.z || 0;
  turn.gravity(sy * tiltSign);
  tiltSeen++;
  const roll = Math.atan2(-sx * tiltSign, Math.hypot(sy, sz));
  const mag = Math.max(0, Math.abs(roll) - TILT_DEAD) / (tiltFull() - TILT_DEAD);
  const target = Math.sign(roll) * Math.min(1, mag);
  P.tiltSteer += (target - P.tiltSteer) * 0.45;
  apply();
}

// Stream input to the TV.
setInterval(() => {
  const now = performance.now(), slept = now - P.beat > 2000;
  P.beat = now;
  if (!P.conn) return;
  // The TV speaks at least every 2 s. A link that has died says nothing at all,
  // and the browser can take a minute to call it dead, so after 7 s of silence
  // start another. A phone that has just woken gives the TV 3 s to speak up.
  if (slept) P.heard = Math.max(P.heard, now - 4000);
  const quiet = now - P.heard;
  if (quiet > 7000) { P.conn.close(); return; }
  if (quiet > 2500 && now - P.sentAt > 800) { P.sentAt = now; send({ t: 'ping' }); return; }
  const ph = P.st.ph;
  if (ph === 'racing' || ph === 'countdown') {
    const m = { t: 'in', s: Math.round(P.steer * 100) / 100, g: P.gas, b: P.brake };
    const k = m.s + ',' + m.g + ',' + m.b;
    if (k !== P.sent || now - P.sentAt > 250) { P.sent = k; P.sentAt = now; send(m); }
  } else if (now - P.sentAt > 2000) { P.sentAt = now; send({ t: 'ping' }); }
}, 33);

// ----------------------------------------------------------------- power ---

async function keepAwake() {
  try { P.wake = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && P.joined) {
    keepAwake();
    if (!P.conn) { clearTimeout(retryTimer); retryTimer = 0; connect(); }
  }
});

export function startPad(code) {
  document.body.classList.add('is-pad');
  // Opened from the Home Screen there is no code. A phone may shut LanLap between
  // two races, so offer the last room again for a couple of hours.
  const last = store.get('room');
  P.code = code || (last && Date.now() - last.at < 2 * 3600e3 ? net.cleanCode(last.code) : '');
  form();
}

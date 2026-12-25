// host.js: the TV. Owns the room, the race and the rendering.

import { h, mount, wordmark, store, uid, cleanName, loadScript, ordinal, onColor } from './ui.js';
import * as net from './net.js';
import { TRACKS, ROAD } from './tracks.js';
import { Race, makeCar, COLORS, DT, fmtTime } from './game.js';
import { openView, swapIfSlow } from './view.js';
import { theme } from './scenery.js';
import { Seats } from './seats.js';
import { Tiles, split } from './tiles.js';
import * as sound from './sound.js';

const MAX = 8;
const LAP_CHOICES = [1, 3, 5, 10];
const BOT_NAMES = ['Garamond', 'Futura', 'Bodoni', 'Didot', 'Gill', 'Caslon', 'Helvetica', 'Baskerville'];

const S = {
  code: '', status: 'connecting', link: null,
  players: new Map(),          // token -> { token, name, color, conn, car, seen, bot, kb }
  trackIx: store.get('track', 0) % TRACKS.length,
  laps: store.get('laps', 3),
  race: null,
  screen: 'lobby',             // lobby | race
  inside: store.get('view') === 'inside', // race seen from inside the cars, not from above
  keys: new Set(),
};

// ------------------------------------------------------------ networking ---

let idTries = 0;
const hostToken = store.sget('hostToken') || uid(); // lets this tab have its room back after a refresh
store.sset('hostToken', hostToken);
function openRoom(code) {
  if (code !== S.code) idTries = 0;
  S.code = code;
  store.sset('code', code);
  S.status = 'connecting';
  S.link?.close();
  S.link = net.host(code, {
    token: hostToken,
    open: () => { S.status = 'online'; renderLobby(); },
    down: () => { S.status = 'offline'; renderLobby(); },
    join: onConn,
    error: (e) => {
      if (e?.type === 'unavailable-id') {
        // After a refresh the broker can hold our old id for up to a minute. If
        // phones know this code, keep asking for it before moving to a new one.
        if (store.sget('joined') === S.code && idTries++ < 25) setTimeout(() => openRoom(S.code), 3000);
        else freshRoom();
        return;
      }
      if (e?.type === 'peer-unavailable') return;
      if (e?.type === 'not-loaded') { S.status = 'broken'; renderLobby(); return; }
      if (e?.type === 'browser-incompatible') { S.status = 'broken unfit'; renderLobby(); return; }
      S.status = 'offline';
      renderLobby();
      setTimeout(() => { if (S.status === 'offline') openRoom(S.code); }, 4000);
    },
  });
  renderLobby();
}

function freshRoom() {
  const code = net.randomCode();
  net.claim(code);
  openRoom(code);
}

function onConn(conn) {
  conn.onData = (m) => onMsg(conn, m);
  conn.onClose = () => {
    for (const p of S.players.values()) {
      if (p.conn === conn) { p.conn = null; p.seen = 0; if (p.car) { p.car.connected = false; zero(p.car); } }
    }
    refresh();
  };
}

function onMsg(conn, m) {
  if (!m || typeof m !== 'object') return;
  const p = [...S.players.values()].find((x) => x.conn === conn);
  if (p) p.seen = p.heard = performance.now();
  switch (m.t) {
    case 'hello': return hello(conn, m);
    case 'in':
      if (p?.car) {
        p.car.steer = clamp(+m.s || 0, -1, 1);
        p.car.gas = clamp(+m.g || 0, 0, 1);
        p.car.brake = clamp(+m.b || 0, 0, 1);
      }
      return;
    case 'go':
      if (p && p === lead()) {
        if (S.screen === 'lobby') startRace();
        else if (S.race?.phase === 'done') startRace();
      }
      return;
    case 'ping': conn.send({ t: 'pong' }); return;
    default:
  }
}

function hello(conn, m) {
  const token = String(m.token || '').slice(0, 32);
  const name = cleanName(m.name) || 'Driver';
  let p = S.players.get(token);
  if (!p) {
    // Make room by dropping a bot, or someone whose phone has gone, before refusing a person.
    const out = S.players.size >= MAX ? bots().pop() || humans().find(gone) : null;
    if (S.players.size >= MAX && !out) { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
    if (out) S.players.delete(out.token);
    p = { token, name, color: freeColor(), conn, car: null, seen: performance.now(), heard: performance.now() };
    S.players.set(token, p);
    store.sset('joined', S.code);
    sound.join();
    if (S.screen === 'race' && S.race) { if (out) takeOver(p, out.car); else joinMidRace(p); }
  } else {
    const old = p.conn;
    // The same phone in a second tab. Tell the first to stop, or each would keep taking the car from the other.
    if (old && old !== conn) { old.send({ t: 'moved' }); setTimeout(() => old.close(), 300); }
    p.conn = conn; p.name = name; p.seen = performance.now();
    if (p.car) { p.car.connected = true; p.car.name = name; }
  }
  conn.send({ t: 'hi', name: p.name, color: p.color });
  refresh();
}

// Phones check in at least every 2 s, so a longer silence means locked or gone.
const awake = (p) => p.bot || p.kb || (!!p.conn && performance.now() - p.seen < 6000);
const gone = (p) => !p.bot && !p.kb && !awake(p) && performance.now() - p.heard > 15000;
function lead() { return humans().find((p) => !p.kb && awake(p)) || null; }
function humans() { return [...S.players.values()].filter((p) => !p.bot); }
function bots() { return [...S.players.values()].filter((p) => p.bot); }
function freeColor() {
  const used = new Set([...S.players.values()].map((p) => p.color));
  return COLORS.find((c) => !used.has(c)) || COLORS[S.players.size % COLORS.length];
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function zero(c) { c.steer = c.gas = c.brake = 0; }

function addBot() {
  if (S.players.size >= MAX) return;
  const used = new Set([...S.players.values()].map((p) => p.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
  const token = 'bot-' + name;
  S.players.set(token, { token, name, color: freeColor(), bot: true });
  renderLobby();
}

function addKeyboard() {
  if (S.players.has('kb') || S.players.size >= MAX) return;
  S.players.set('kb', { token: 'kb', name: 'Keys', color: freeColor(), kb: true, seen: Infinity, conn: { send() {}, close() {} } });
  renderLobby();
}

function removePlayer(token) {
  const p = S.players.get(token);
  if (!p) return;
  if (p.conn && !p.kb) { p.conn.send({ t: 'kick' }); setTimeout(() => p.conn?.close(), 300); }
  S.players.delete(token);
  renderLobby();
}

// Per-player status for the phones.
function sendStatus() {
  const r = S.race;
  const ld = lead();
  const st = r ? r.standings() : [];
  for (const p of S.players.values()) {
    if (!p.conn || p.kb) continue;
    const c = p.car;
    p.conn.send({
      t: 'st',
      ph: S.screen === 'lobby' ? 'lobby' : r.phase,
      lead: p === ld,
      color: p.color, name: p.name,
      n: S.screen === 'lobby' ? S.players.size : st.length,
      place: c ? c.place : 0,
      lap: c ? Math.min(r.laps, Math.max(1, c.lap + 1)) : 0,
      laps: S.laps,
      cd: r && r.phase === 'countdown' ? Math.ceil(r.countdown) : 0,
      fin: c ? c.finished : false,
      time: c?.finishTime || 0,
      best: c?.best || 0,
      track: TRACKS[S.trackIx].name,
    });
  }
}

function refresh() {
  if (S.screen === 'lobby') renderLobby();
  sendStatus();
}

// -------------------------------------------------------------- the race ---

function startRace() {
  const humansIn = [...S.players.values()].filter((p) => p.bot || p.kb || p.conn);
  if (!humansIn.length) return;
  const track = TRACKS[S.trackIx];
  const race = new Race(track, S.laps);
  // Drop players who left while in the lobby.
  for (const p of [...S.players.values()]) if (!p.bot && !p.kb && !p.conn) S.players.delete(p.token);
  const order = [...S.players.values()].sort(() => Math.random() - 0.5);
  for (const p of order) {
    p.car = makeCar(p.token, p.name, p.color, !!p.bot);
    race.cars.push(p.car);
  }
  race.start(3);
  S.race = race;
  S.screen = 'race';
  lastCount = 0;
  view.clean(); seats?.wipe();
  renderRace();
  sendStatus();
}

function joinMidRace(p) {
  const r = S.race;
  p.car = makeCar(p.token, p.name, p.color, false);
  const t = r.track;
  const i = (t.n - 20) % t.n;
  p.car.x = t.xs[i]; p.car.y = t.ys[i]; p.car.a = Math.atan2(t.ty[i], t.tx[i]); p.car.idx = i;
  p.car.lapStart = r.time;
  r.cars.push(p.car);
}

// Someone who joins a full race gets the car of a bot, or of a phone that has gone.
function takeOver(p, car) {
  const r = S.race;
  if (!car || car.finished || r.phase === 'done') {
    r.cars = r.cars.filter((c) => c !== car);
    joinMidRace(p);
  } else {
    Object.assign(car, { id: p.token, name: p.name, color: p.color, bot: false, skill: 1, connected: true });
    zero(car);
    p.car = car;
  }
  if (r.phase !== 'done') renderRace(); // names and places are written afresh
}

function toLobby() {
  S.screen = 'lobby';
  S.race = null;
  grid = [];
  sound.drive(null);
  for (const p of S.players.values()) p.car = null;
  renderLobby();
  sendStatus();
}

// -------------------------------------------------------------- lobby UI ---

let qrLib = null;
function joinURL() {
  const local = net.transport === 'local' ? '&net=local' : '';
  return location.origin + location.pathname + '?join=' + S.code + local;
}

async function drawQR(canvas) {
  try {
    if (!qrLib) { await loadScript('https://unpkg.com/qrcode-generator@1.4.4/qrcode.js'); qrLib = window.qrcode; }
  } catch { canvas.replaceWith(h('div', { class: 'qr-fallback' }, 'Open the address below')); return; }
  const qr = qrLib(0, 'M');
  qr.addData(joinURL());
  qr.make();
  const n = qr.getModuleCount(), px = 8, pad = 2;
  canvas.width = canvas.height = (n + pad * 2) * px;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#14161b';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + pad) * px, (r + pad) * px, px, px);
}

let lobbyQR = '';
function renderLobby() {
  if (S.screen !== 'lobby') return;
  const players = [...S.players.values()];
  const track = TRACKS[S.trackIx];
  const url = joinURL();
  const statusText = {
    connecting: 'Opening room…', online: 'Room open', offline: 'New phones can’t join yet. Retrying…',
    broken: 'Part of LanLap didn’t load. Refresh this page.',
    'broken unfit': 'This browser can’t host a race. Try Chrome, Edge, Firefox or Safari.',
  }[S.status];

  const slots = [];
  for (let i = 0; i < MAX; i++) {
    const p = players[i];
    if (!p) { slots.push(h('li', { class: 'slot empty' }, h('span', { class: 'num' }, String(i + 1)), h('span', { class: 'nm' }, 'Open seat'))); continue; }
    const tag = p.bot ? 'Bot' : p.kb ? 'Keyboard' : awake(p) ? (p === lead() ? 'Lead' : 'Ready') : 'Away';
    slots.push(h('li', { class: 'slot' + (awake(p) ? '' : ' away') },
      h('span', { class: 'num', style: { background: p.color, color: onColor(p.color) } }, String(i + 1)),
      h('span', { class: 'nm' }, p.name),
      h('span', { class: 'tag' }, tag),
      h('button', { class: 'x', title: 'Remove', 'aria-label': 'Remove ' + p.name, onclick: () => removePlayer(p.token) }, '×'),
    ));
  }

  const ready = players.length > 0;
  let qrCanvas = document.querySelector('.qr');
  const needQR = lobbyQR !== url || !qrCanvas;
  if (needQR) qrCanvas = h('canvas', { class: 'qr', width: 10, height: 10 });

  mount(h('section', { class: 'tv lobby' },
    h('div', { class: 'panel join' },
      h('header', {}, wordmark(), h('span', { class: 'status ' + S.status }, h('i'), statusText)),
      h('h2', {}, 'Join on your phone'),
      h('div', { class: 'code', 'aria-label': 'Room code' }, ...S.code.split('').map((ch) => h('span', {}, ch))),
      h('div', { class: 'qrwrap' }, qrCanvas,
        h('p', { class: 'how' }, 'Scan with your camera, or open ',
          h('strong', {}, location.host + location.pathname), ' and enter the code.'))),
    h('div', { class: 'middle' },
      h('div', { class: 'circuit' },
        h('button', { class: 'arrow', 'aria-label': 'Previous circuit', onclick: () => pickTrack(-1) }, '‹'),
        h('div', { class: 'tname' }, h('h1', {}, track.name), h('span', {}, theme(track).place)),
        h('button', { class: 'arrow', 'aria-label': 'Next circuit', onclick: () => pickTrack(1) }, '›')),
      h('div', { class: 'laps' },
        h('span', {}, 'Laps'),
        h('div', { class: 'seg' }, ...LAP_CHOICES.map((n) => h('button', {
          class: n === S.laps ? 'on' : '', onclick: () => { S.laps = n; store.set('laps', n); refresh(); },
        }, String(n)))),
        viewPicker())),
    h('div', { class: 'panel side' },
      h('header', {}, h('h2', {}, 'Drivers ', h('span', {}, `${players.length}/${MAX}`)), sound.soundButton()),
      h('ol', { class: 'slots' }, slots),
      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', onclick: addBot, disabled: players.length >= MAX }, 'Add a bot'),
        h('button', { class: 'btn solid', onclick: startRace, disabled: !ready }, 'Start race')),
      h('p', { class: 'hint' }, ready ? 'The lead phone can start too. Enter starts here.' : 'Waiting for drivers. Add a bot to try a lap.')),
  ));
  if (needQR) { lobbyQR = url; drawQR(qrCanvas); }
  parkCars(players);
  frameShot();
}

// From above, or a rectangle for every driver. Null where there is no 3D.
function viewPicker() {
  if (!view?.gl) return null;
  const pick = (inside, text) => h('button', { class: inside === S.inside ? 'on' : '', title: 'V key', onclick: (e) => { setInside(inside); if (e.detail) document.activeElement?.blur(); } }, text);
  return h('div', { class: 'seg views', 'aria-label': 'View' }, pick(false, 'From above'), pick(true, 'First person'));
}

function setInside(on) {
  if (!view.gl || on === S.inside) return;
  S.inside = on;
  view.quality = 1; shown = ''; // one view being too much says nothing of the other
  store.set('view', on ? 'inside' : 'above');
  if (S.screen === 'lobby') renderLobby(); else renderRace();
}

function pickTrack(d) {
  S.trackIx = (S.trackIx + d + TRACKS.length) % TRACKS.length;
  store.set('track', S.trackIx);
  refresh();
}

// --------------------------------------------------------------- race UI ---

let view = null, hud = null, shown = '', grid = [], tags = new Map();
let seats = null, tiles = null, cut = null; // first person: what draws it, what is written on it, and who sits where

function renderRace() {
  hud = {
    lap: h('div', { class: 'lapbig' }),
    board: h('ol', { class: 'board' }),
    center: h('div', { class: 'center' }),
    results: h('div', { class: 'results hidden' }),
    tags: h('div', { class: 'tags' }),
    cells: new Map(),
  };
  tiles = null; cut = null; showing = '';
  tags = new Map();
  lastBoard = ''; // the new board starts empty, so fill it even if the order is the same
  const inside = !!splitters().length;
  if (inside) tiles = new Tiles();
  mount(h('section', { class: 'tv race' + (inside ? ' inside' : '') },
    tiles?.el, hud.tags,
    h('header', { class: 'hud' },
      h('div', { class: 'left' }, hud.lap, h('div', { class: 'where' }, wordmark('small'), h('span', {}, S.race.track.name))),
      h('div', { class: 'right' }, viewButton(), sound.soundButton(), h('div', { class: 'mini-code' }, h('span', {}, 'Join'), S.code))),
    hud.board, hud.center, hud.results));
  frameShot();
  if (S.race.phase === 'done') showResults();
}

const viewButton = () => (view.gl ? h('button', { class: 'sound', title: 'V key', onclick: (e) => { setInside(!S.inside); } }, S.inside ? 'From above' : 'First person') : null);

// ---------------------------------------------------------- first person ---

// Who gets a rectangle: everyone but the bots, in the order they joined. A
// phone that has been gone for a while gives its rectangle up, and has it back
// if it returns. With nobody left to drive, the view is from above.
const GONE = 15000;
function splitters() {
  if (!S.inside || !S.race || !view.gl) return [];
  const now = performance.now();
  return humans().filter((p) => {
    if (!p.car) return false;
    if (awake(p)) p.left = 0; else p.left ||= now;
    return !p.left || now - p.left < GONE;
  });
}

let showing = '';
function arrange() {
  const who = splitters(), key = who.map((p) => p.token).join();
  if (key === showing) return;
  if (!who.length !== !tiles) { renderRace(); return; }
  frameShot();
}

function frameSeats(who) {
  const low = document.querySelector('.hud').getBoundingClientRect();
  showing = who.map((p) => p.token).join();
  cut = split(who.length, innerWidth, low.top);
  cut.seats.forEach((s, i) => { s.car = who[i].car; });
  tiles.place(cut.seats);
  hud.board.style.right = innerWidth - document.querySelector('.hud .right').getBoundingClientRect().left + 4 + 'px';
  const b = cut.spare, pad = b ? b.w * 0.05 : 0;
  hud.tags.style.clipPath = b ? `inset(${b.y}px ${innerWidth - b.x - b.w}px ${innerHeight - b.y - b.h}px ${b.x}px)` : '';
  hud.tags.classList.toggle('hidden', !b);
  // With no spare corner the view from above isn't drawn, but its shot still sets the size.
  return { track: S.race.track, tilt: 0.5, blur: 0.4, most: 2.2e6, fit: b ? { x: b.x + pad, y: b.y + pad, w: b.w - pad * 2, h: b.h - pad * 2 } : { x: 0, y: 0, w: innerWidth, h: low.top } };
}

// 3D from the seats is a good deal more work. If it is too much, go back to
// the view from above, and say why.
function tooSlow() {
  view.hopeless = false; view.quality = 1; shown = '';
  S.inside = false;
  renderRace();
  const n = h('p', { class: 'toast' }, 'First person was too slow on this screen, so here is the view from above.');
  document.querySelector('.race').append(n);
  setTimeout(() => n.remove(), 7000);
}

// In the lobby, drivers wait on the grid in the order they joined.
function parkCars(players) {
  const race = new Race(TRACKS[S.trackIx], S.laps), had = new Map(grid.map((c) => [c.id, c]));
  race.cars = players.map((p) => had.get(p.token) || makeCar(p.token, p.name, p.color, true));
  for (const c of race.cars) c.connected = awake(S.players.get(c.id));
  race.grid();
  grid = race.cars;
}

// Point the camera. The circuit fills whatever the panels leave free, so no
// road is ever hidden behind them. Only a real change draws it afresh.
function frameShot() {
  if (!view) return;
  const W = innerWidth, H = innerHeight, box = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  let shot;
  if (S.screen === 'race' && tiles) shot = frameSeats(splitters());
  else if (S.screen === 'race') {
    const top = box('.hud'), low = box('.board'), y = top.bottom + 4, pad = Math.max(10, W * 0.012);
    shot = { track: S.race.track, fit: { x: pad, y, w: W - pad * 2, h: Math.max(80, low.top - y - 10) } };
    // Lean the camera back as far as the shape of the screen allows.
    shot.tilt = Math.max(0.3, Math.min(0.68, 0.68 - (1.9 - shot.fit.w / shot.fit.h) * 0.6));
  } else {
    const a = box('.join'), b = box('.side'), c = box('.circuit');
    const beside = b.left - a.right > W * 0.2;
    const x = beside ? a.right : 0, w = beside ? b.left - x : W, y = c.bottom, end = box('.laps').top;
    shot = { track: TRACKS[S.trackIx], tilt: 0.78, dist: 2100, fit: { x: x + w * 0.05, y: y + (end - y) * 0.06, w: w * 0.9, h: (end - y) * 0.84 } };
  }
  const key = JSON.stringify([shot.track.name, shot.tilt, shot.fit, !!tiles, W, H, window.devicePixelRatio]);
  if (key === shown) return;
  shown = key;
  view.look(shot);
  if (S.screen === 'race') chooseSides(shot.track, tiles ? cut.spare || shot.fit : { x: 0, w: innerWidth, y: shot.fit.y, h: shot.fit.h });
}
let sized = 0;
addEventListener('resize', () => { clearTimeout(sized); sized = setTimeout(frameShot, 120); });

// Which side of the road the names go, all the way round: wherever there is
// room beside the road, the next stretch of it and the edges of the screen.
// Changing sides sends names across the road, so that has a price too.
let nameSide = [];
function chooseSides(t, fit) {
  const cost = [1, -1].map((s) => Array.from({ length: t.n }, (_, i) => {
    const x = t.xs[i] - t.ty[i] * s * 112, y = t.ys[i] + t.tx[i] * s * 112;
    let d = 200;
    for (let k = 0; k < t.n; k += 5) d = Math.min(d, Math.hypot(t.xs[k] - x, t.ys[k] - y));
    const [u, v] = view.spot(x, 0, y);
    return Math.max(0, 90 - d) + (u < fit.x + 60 || u > fit.x + fit.w - 60 ? 60 : 0) + (v < fit.y || v > fit.y + fit.h ? 25 : 0);
  }));
  // The cheapest way round, found by walking two laps and reading back the second.
  let sum = [0, 0];
  const from = [], N = t.n * 2;
  for (let i = 0; i < N; i++) {
    const swap = [0, 1].map((k) => (sum[1 - k] + 1500 < sum[k] ? 1 - k : k));
    from.push(swap);
    sum = swap.map((f, k) => sum[f] + (f === k ? 0 : 1500) + cost[k][i % t.n]);
  }
  let k = sum[0] < sum[1] ? 0 : 1;
  for (let i = N - 1; i >= t.n; i--) { nameSide[i - t.n] = k ? -1 : 1; k = from[i][k]; }
}

// A name beside the road for every car, on a line that leads to it, so names
// don't cover the cars.
function nameCars(cars, alpha, dt) {
  const t = S.race.track, list = [], ease = 1 - Math.exp(-dt * 9), x0 = cut?.spare ? cut.spare.x : 0, x1 = cut?.spare ? cut.spare.x + cut.spare.w : innerWidth;
  for (const c of cars) {
    let g = tags.get(c.id);
    if (!g) {
      const line = h('i', { style: { background: c.color } }), el = h('b', { style: { background: c.color, color: onColor(c.color) } }, c.name);
      hud.tags.prepend(line); hud.tags.append(el);
      g = { el, line, w: el.offsetWidth, h: el.offsetHeight, name: c.name };
      tags.set(c.id, g);
    }
    if (g.name !== c.name) { g.name = c.name; g.el.textContent = c.name; g.w = g.el.offsetWidth; }
    const i = c.idx, s = nameSide[i] || 1, nx = -t.ty[i] * s, ny = t.tx[i] * s;
    const x = c.x + c.vx * DT * alpha, y = c.y + c.vy * DT * alpha, out = ROAD / 2 + 13 - ((x - t.xs[i]) * nx + (y - t.ys[i]) * ny);
    const [cx, cy] = view.spot(x, 6, y), [ex, ey] = view.spot(x + nx * out, 0, y + ny * out), d = Math.hypot(ex - cx, ey - cy) || 1;
    const ux = (ex - cx) / d, uy = (ey - cy) / d;
    const ix = ex + ux * g.w / 2, iy = ey + uy * g.h / 2; // where it would like to be
    list.push({ g, c, cx, cy, ux, uy, ix, iy, x: ix, y: iy });
  }
  // Each name drifts to its place, measured from its car so that it keeps up,
  // and those that touch push each other apart.
  for (const a of list) {
    const g = a.g, ox = a.x - a.cx, oy = a.y - a.cy;
    g.ox = g.ox == null ? ox : g.ox + (ox - g.ox) * ease;
    g.oy = g.oy == null ? oy : g.oy + (oy - g.oy) * ease;
    a.x = a.cx + g.ox; a.y = a.cy + g.oy;
  }
  for (let n = 0, hit = true; hit && n < 14; n++) {
    hit = false;
    for (const a of list) { // and are nudged back off the road
      const k = (a.x - a.ix) * a.ux + (a.y - a.iy) * a.uy;
      if (k < -1 && n < 10) { a.x -= k * a.ux * 0.35; a.y -= k * a.uy * 0.35; hit = true; }
    }
    for (let i = 1; i < list.length; i++) for (let j = 0; j < i; j++) {
      const a = list[i], b = list[j], dx = a.x - b.x, dy = a.y - b.y;
      const px = (a.g.w + b.g.w) / 2 + 3 - Math.abs(dx), py = (a.g.h + b.g.h) / 2 + 3 - Math.abs(dy);
      if (px <= 0 || py <= 0) continue;
      hit = true;
      if (px < py) { const m = (dx < 0 ? -px : px) / 2; a.x += m; b.x -= m; } else { const m = (dy < 0 ? -py : py) / 2; a.y += m; b.y -= m; }
    }
  }
  for (const a of list) {
    const g = a.g;
    a.x = clamp(a.x, x0 + g.w / 2 + 6, x1 - g.w / 2 - 6);
    g.ox = a.x - a.cx; g.oy = a.y - a.cy;
    g.el.style.transform = `translate(${(a.x - g.w / 2).toFixed(1)}px,${(a.y - g.h / 2).toFixed(1)}px)`;
    g.line.style.transform = `translate(${a.cx.toFixed(1)}px,${a.cy.toFixed(1)}px) rotate(${Math.atan2(g.oy, g.ox).toFixed(3)}rad) scaleX(${Math.hypot(g.ox, g.oy).toFixed(1)})`;
    g.el.className = g.line.className = a.c.connected ? '' : 'away';
  }
}

let lastBoard = '';
function updateHud() {
  const r = S.race;
  if (!r || !hud) return;
  const st = r.standings();
  const leader = st[0];
  const lap = leader ? Math.min(r.laps, Math.max(1, leader.lap + 1)) : 1;
  const lapTxt = r.phase === 'done' ? 'Finish' : `<span>Lap</span>${lap}<span>/${r.laps}</span>`;
  if (hud.lapTxt !== lapTxt) hud.lap.innerHTML = hud.lapTxt = lapTxt;

  // Each driver keeps one cell, which slides along as places change.
  const sig = st.map((c) => c.id + c.name + c.finished + (c.connected ? 1 : 0)).join('|');
  if (sig !== lastBoard) {
    lastBoard = sig;
    hud.board.style.setProperty('--n', st.length);
    st.forEach((c, k) => {
      let cell = hud.cells.get(c.id);
      if (!cell) {
        cell = h('li', { style: { background: c.color, color: onColor(c.color) } }, h('span', { class: 'pos' }), h('span', { class: 'nm' }));
        hud.cells.set(c.id, cell);
        hud.board.append(cell);
      }
      cell.style.transform = `translateX(${k * 100}%)`;
      cell.firstChild.textContent = k + 1;
      cell.lastChild.textContent = c.name;
      cell.className = (c.connected ? '' : 'away ') + (c.finished ? 'home' : '');
    });
  }

  const n = r.phase === 'countdown' ? Math.ceil(r.countdown) : 0, go = r.phase === 'racing' && r.time < 0.9;
  const center = n ? `<div class="lights">${[3, 2, 1].map((k) => `<i class="${n <= k ? 'on' : ''}">${n === k ? k : ''}</i>`).join('')}</div>`
    : go ? '<div class="lights go"><i>G</i><i>O</i><i>!</i></div>' : '';
  if (!tiles && hud.centerTxt !== center) hud.center.innerHTML = hud.centerTxt = center;
}

function showResults() {
  const r = S.race;
  const st = r.standings();
  const win = st[0]?.finishTime || 0;
  const first = st[0], tint = first?.color || '#14161b';
  hud.results.replaceChildren(h('div', { class: 'panel' },
    h('div', { class: 'winner', style: { background: tint, color: onColor(tint) } },
      h('span', {}, `${r.track.name}, ${r.laps} ${r.laps === 1 ? 'lap' : 'laps'}`),
      h('h2', {}, first ? first.name : '', h('br'), first?.finished ? 'wins' : ''),
      h('strong', {}, win ? fmtTime(win) : '')),
    h('div', { class: 'rest' },
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Driver'), h('th', {}, 'Time'), h('th', {}, 'Best lap'))),
        h('tbody', {}, st.map((c, k) => h('tr', {},
          h('td', { class: 'pos' }, h('span', { style: { background: c.color, color: onColor(c.color) } }, ordinal(k + 1))),
          h('td', { class: 'nm' }, c.name),
          h('td', { class: 'num' }, c.finished ? (k === 0 ? fmtTime(c.finishTime) : '+' + fmtTime(c.finishTime - win)) : 'DNF'),
          h('td', { class: 'num' }, fmtTime(c.best)))))),
      h('div', { class: 'actions' },
        h('p', { class: 'hint' }, 'Enter to race again, Esc for the lobby'),
        h('button', { class: 'btn ghost', onclick: toLobby }, 'Lobby'),
        h('button', { class: 'btn solid', onclick: startRace }, 'Race again')))));
  hud.results.classList.remove('hidden');
}

// ------------------------------------------------------------------ loop ---

let acc = 0, last = 0, lastStatus = 0, lastAwake = '', lastCount = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (tiles && view.hopeless) tooSlow();
  view = swapIfSlow(view);
  const r = S.race;
  if (S.screen === 'race' && r) {
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    acc += dt;
    keyboardDrive();
    while (acc >= DT) { r.step(DT); acc -= DT; }
    for (const e of r.events) onEvent(e);
    r.events.length = 0;
    const count = r.phase === 'countdown' ? Math.ceil(r.countdown) : 0;
    if (count && count !== lastCount) sound.beep();
    lastCount = count;
    const alpha = r.phase === 'racing' ? acc / DT : 0;
    arrange();
    const lamps = { lamps: count ? 4 - count : r.phase === 'racing' && r.time < 3 ? 3 : 0, go: !count };
    if (tiles) seatsNow().draw(r.cars, alpha, dt, lamps, cut.seats, cut.spare); else view.draw(r.cars, alpha, dt, lamps);
    if (!tiles || cut.spare) nameCars(r.cars, alpha, dt);
    updateHud();
    tiles?.update(r, dt, S.code);
    sound.drive(r);
    // Coast a car whose phone stopped talking, and grey it out if that goes on.
    for (const p of S.players.values()) {
      if (!p.car) continue;
      p.car.connected = awake(p);
      if (p.conn && !p.kb && now - p.seen > 1500) zero(p.car);
    }
    if (now - lastStatus > 250) { lastStatus = now; sendStatus(); }
  } else {
    view.draw(grid, 0, Math.min(0.1, (now - (last || now)) / 1000));
    if (S.inside && view.done) seatsNow().prepare();
  }
  if (S.screen === 'lobby' && now - lastStatus > 2000) {
    lastStatus = now;
    const who = [...S.players.values()].filter(awake).map((p) => p.token).join();
    if (who !== lastAwake) { lastAwake = who; renderLobby(); }
    sendStatus();
  }
  last = now;
}

function seatsNow() {
  if (seats?.view !== view || seats.age !== view.age) { seats = new Seats(view); seats.age = view.age; }
  return seats;
}

function onEvent(e) {
  if (e.type === 'bump') {
    sound.bump(e.car.x, Math.min(1, e.strength / 300));
    view.sparks(e.car.x + Math.cos(e.car.a) * 8, e.car.y + Math.sin(e.car.a) * 8, Math.min(1, e.strength / 300));
    const p = S.players.get(e.car.id);
    p?.conn?.send({ t: 'bump', s: Math.min(1, e.strength / 300) });
  } else if (e.type === 'finish' || e.type === 'lap') {
    const p = S.players.get(e.car.id);
    p?.conn?.send({ t: e.type });
    lineSound(e);
    if (e.type === 'finish' && e.car.finishTime === S.race.firstFinish) view.confetti(e.car.x, e.car.y, [e.car.color, '#ffffff', '#ffc61a']);
  } else if (e.type === 'done') {
    sendStatus();
    showResults();
  } else if (e.type === 'go') { sound.beep(true); sendStatus(); }
}

// The leader's last lap and the win are for the room. Other laps and finishes
// sound only for people, or a grid of bots would chime all race long.
function lineSound({ type, car: c }) {
  const r = S.race;
  if (type === 'finish') {
    if (c.finishTime === r.firstFinish) sound.win();
    else if (!c.bot) sound.home();
  } else if (c.maxLap === r.laps - 1 && c.maxLap > 0 && !r.cars.some((o) => o !== c && o.maxLap >= c.maxLap)) sound.lastLap();
  else if (!c.bot && c.maxLap > 0) sound.lap();
}

function keyboardDrive() {
  const p = S.players.get('kb');
  if (!p?.car) return;
  const k = S.keys;
  p.car.steer = (k.has('ArrowRight') || k.has('KeyD') ? 1 : 0) - (k.has('ArrowLeft') || k.has('KeyA') ? 1 : 0);
  p.car.gas = k.has('ArrowUp') || k.has('KeyW') ? 1 : 0;
  p.car.brake = k.has('ArrowDown') || k.has('KeyS') ? 1 : 0;
}

addEventListener('keydown', (e) => {
  if (!S.code) return;
  S.keys.add(e.code);
  if (e.target.closest?.('button') && (e.key === 'Enter' || e.key === ' ')) return;
  if (sound.isSoundKey(e)) { if (!e.repeat) sound.toggleSound(); return; }
  if ((e.key === 'v' || e.key === 'V') && !e.ctrlKey && !e.metaKey && !e.altKey) { if (!e.repeat) setInside(!S.inside); return; }
  if (S.screen === 'lobby') {
    if (e.key === 'Enter') startRace();
    else if (e.key === 'b' || e.key === 'B') addBot();
    else if (e.key === 'k' || e.key === 'K') addKeyboard();
    else if (e.key === '[') pickTrack(-1);
    else if (e.key === ']') pickTrack(1);
  } else if (S.race?.phase === 'done') {
    if (e.key === 'Enter') startRace();
    else if (e.key === 'Escape') toLobby();
  } else if (e.key === 'Escape') toLobby();
});
addEventListener('keyup', (e) => S.keys.delete(e.code));
addEventListener('blur', () => S.keys.clear()); // a key let go in another window is never reported here

// Nobody touches the TV while phones drive, so ask it not to dim or sleep.
async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ }
}

export async function startHost() {
  keepAwake();
  sound.startSound();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
  document.body.classList.add('is-tv');
  const saved = net.cleanCode(store.sget('code'));
  const ours = saved.length === 4 && await net.claim(saved);
  view = openView();
  if (ours) openRoom(saved); else freshRoom();
  requestAnimationFrame(frame);
  document.fonts?.ready.then(frameShot); // the panels change size with the typeface
  addEventListener('beforeunload', () => S.link?.close());
}

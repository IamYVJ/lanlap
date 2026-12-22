// host.js: the TV. Owns the room, the race and the rendering.

import { h, mount, wordmark, store, cleanName, loadScript, ordinal } from './ui.js';
import * as net from './net.js';
import { TRACKS, WORLD, ROAD, tracePath } from './tracks.js';
import { Race, makeCar, COLORS, CAR, DT, fmtTime } from './game.js';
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
  keys: new Set(),
};

// ------------------------------------------------------------ networking ---

let idTries = 0;
function openRoom(code) {
  if (code !== S.code) idTries = 0;
  S.code = code;
  store.sset('code', code);
  S.status = 'connecting';
  S.link?.close();
  S.link = net.host(code, {
    open: () => { S.status = 'online'; renderLobby(); },
    down: () => { S.status = 'offline'; renderLobby(); },
    join: onConn,
    error: (e) => {
      if (e?.type === 'unavailable-id') {
        // After a refresh the broker can hold our old id for up to a minute. If
        // phones know this code, keep asking for it before moving to a new one.
        if (store.sget('joined') === S.code && idTries++ < 25) setTimeout(() => openRoom(S.code), 3000);
        else openRoom(net.randomCode());
        return;
      }
      if (e?.type === 'peer-unavailable') return;
      if (e?.type === 'not-loaded') { S.status = 'broken'; renderLobby(); return; }
      S.status = 'offline';
      renderLobby();
      setTimeout(() => { if (S.status === 'offline') openRoom(S.code); }, 4000);
    },
  });
  renderLobby();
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
  if (p) p.seen = performance.now();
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
    if (humans().length + bots().length >= MAX) {
      // Make room by dropping a bot before refusing a person.
      const b = bots().pop();
      if (b && S.screen === 'lobby') S.players.delete(b.token);
      else { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); return; }
    }
    p = { token, name, color: freeColor(), conn, car: null, seen: performance.now() };
    S.players.set(token, p);
    store.sset('joined', S.code);
    sound.join();
    if (S.screen === 'race' && S.race) joinMidRace(p);
  } else {
    if (p.conn && p.conn !== conn) p.conn.close();
    p.conn = conn; p.name = name; p.seen = performance.now();
    if (p.car) { p.car.connected = true; p.car.name = name; }
  }
  conn.send({ t: 'hi', name: p.name, color: p.color });
  refresh();
}

// Phones check in at least every 2 s, so a longer silence means locked or gone.
const awake = (p) => p.bot || p.kb || (!!p.conn && performance.now() - p.seen < 6000);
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
  marks = null;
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
  resize(); // the leaderboard just grew
}

function toLobby() {
  S.screen = 'lobby';
  S.race = null;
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
  ctx.fillStyle = '#f2f0eb'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + pad) * px, (r + pad) * px, px, px);
}

function trackPreview(track, size = 360) {
  const cv = h('canvas', { class: 'preview', width: size * 2, height: Math.round(size * 2 * WORLD.h / WORLD.w) });
  const ctx = cv.getContext('2d');
  const s = cv.width / WORLD.w;
  ctx.scale(s, s);
  ctx.lineJoin = ctx.lineCap = 'round';
  tracePath(ctx, track);
  ctx.strokeStyle = '#111'; ctx.lineWidth = ROAD * 0.55; ctx.stroke();
  const a = Math.atan2(track.ty[0], track.tx[0]);
  ctx.save(); ctx.translate(track.xs[0], track.ys[0]); ctx.rotate(a);
  ctx.fillStyle = '#ff4d2e'; ctx.fillRect(-5, -ROAD * 0.4, 10, ROAD * 0.8);
  ctx.restore();
  return cv;
}

let lobbyQR = '';
function renderLobby() {
  if (S.screen !== 'lobby') return;
  const players = [...S.players.values()];
  const track = TRACKS[S.trackIx];
  const url = joinURL();
  const statusText = {
    connecting: 'Opening room…', online: 'Room open', offline: 'Can’t reach the broker. Retrying…',
    broken: 'Part of LanLap didn’t load. Refresh this page.',
  }[S.status];

  const slots = [];
  for (let i = 0; i < MAX; i++) {
    const p = players[i];
    if (!p) { slots.push(h('li', { class: 'slot empty' }, h('span', { class: 'num' }, String(i + 1).padStart(2, '0')), h('span', { class: 'nm' }, 'Open seat'))); continue; }
    const tag = p.bot ? 'Bot' : p.kb ? 'Keyboard' : awake(p) ? (p === lead() ? 'Lead' : 'Ready') : 'Away';
    slots.push(h('li', { class: 'slot' + (awake(p) ? '' : ' away') },
      h('span', { class: 'num' }, String(i + 1).padStart(2, '0')),
      h('span', { class: 'swatch', style: { background: p.color } }),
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
    h('header', {},
      wordmark(),
      h('div', { class: 'right' }, sound.soundButton(),
        h('span', { class: 'label status ' + S.status }, h('i'), statusText))),
    h('div', { class: 'cols' },
      h('div', { class: 'join' },
        h('span', { class: 'label' }, 'Join on your phone'),
        h('div', { class: 'code', 'aria-label': 'Room code' }, ...S.code.split('').map((ch) => h('span', {}, ch))),
        h('div', { class: 'qrwrap' }, qrCanvas,
          h('p', { class: 'how' }, 'Scan with your camera, or open', h('br'),
            h('strong', {}, location.host + location.pathname), h('br'), 'and enter the code.')),
      ),
      h('div', { class: 'side' },
        h('div', { class: 'block' },
          h('span', { class: 'label' }, `Drivers · ${players.length}/${MAX}`),
          h('ol', { class: 'slots' }, slots)),
        h('div', { class: 'block settings' },
          h('div', { class: 'setting' },
            h('span', { class: 'label' }, 'Circuit'),
            h('div', { class: 'picker' },
              h('button', { class: 'arrow', 'aria-label': 'Previous circuit', onclick: () => pickTrack(-1) }, '‹'),
              h('div', { class: 'tname' }, h('em', {}, track.name), h('small', {}, `${(track.length / 100).toFixed(1)} units`)),
              h('button', { class: 'arrow', 'aria-label': 'Next circuit', onclick: () => pickTrack(1) }, '›')),
            trackPreview(track)),
          h('div', { class: 'setting' },
            h('span', { class: 'label' }, 'Laps'),
            h('div', { class: 'seg' }, ...LAP_CHOICES.map((n) => h('button', {
              class: n === S.laps ? 'on' : '', onclick: () => { S.laps = n; store.set('laps', n); refresh(); },
            }, String(n)))))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn ghost', onclick: addBot, disabled: players.length >= MAX }, '+ Bot'),
          h('button', { class: 'btn solid', onclick: startRace, disabled: !ready }, 'Start race'),
        ),
        h('p', { class: 'hint' }, ready ? 'The lead phone can start too. Enter starts here.' : 'Waiting for drivers. Add a bot to try a lap.'),
      ),
    ),
  ));
  if (needQR) { lobbyQR = url; drawQR(qrCanvas); }
}

function pickTrack(d) {
  S.trackIx = (S.trackIx + d + TRACKS.length) % TRACKS.length;
  store.set('track', S.trackIx);
  refresh();
}

// --------------------------------------------------------------- race UI ---

let cv, ctx, hud, marks = null, view = { s: 1, ox: 0, oy: 0 };

function renderRace() {
  cv = h('canvas', { class: 'stage' });
  hud = {
    lap: h('div', { class: 'lapbig' }),
    board: h('ol', { class: 'board' }),
    center: h('div', { class: 'center' }),
    results: h('div', { class: 'results hidden' }),
  };
  lastBoard = ''; // the new board starts empty, so fill it even if the order is the same
  mount(h('section', { class: 'tv race' },
    cv,
    h('header', { class: 'hud' },
      h('div', { class: 'left' }, wordmark('small'), h('span', { class: 'label' }, TRACKS[S.trackIx].name)),
      hud.lap,
      h('div', { class: 'right' }, sound.soundButton(), h('span', { class: 'label' }, 'Join'), h('span', { class: 'mini-code' }, S.code))),
    hud.board, hud.center, hud.results));
  ctx = cv.getContext('2d');
  resize();
}

function resize() {
  if (!cv) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = cv.clientWidth, hgt = cv.clientHeight;
  cv.width = Math.round(w * dpr); cv.height = Math.round(hgt * dpr);
  const v = fitTrack(w, hgt);
  view = { s: v.s * dpr, ox: v.ox * dpr, oy: v.oy * dpr };
  marks = null;
}
addEventListener('resize', resize);

// Centre the circuit. If the leaderboard in the bottom right corner would cover
// any road, slide the circuit left, and shrink it only if that is not enough.
function fitTrack(w, hgt) {
  const pad = 0.06, full = Math.min(w * (1 - pad * 2) / WORLD.w, hgt * (1 - pad * 2.4) / WORLD.h);
  const at = (s) => ({ s, ox: (w - WORLD.w * s) / 2, oy: (hgt - WORLD.h * s) / 2 + hgt * 0.02 });
  const r = S.race;
  if (!r) return at(full);
  const t = r.track, minX = Math.min(...t.xs), half = ROAD / 2 + 17; // road and verge
  const boardX = w - clamp(w * 0.03, 18, 48) - 200, boardY = hgt - clamp(hgt * 0.03, 16, 40) - r.cars.length * 34 - 6;
  for (let s = full; s > full * 0.5; s *= 0.98) {
    const v = at(s);
    let over = 0;
    for (let i = 0; i < t.n; i++) {
      if ((t.ys[i] + half) * s + v.oy > boardY) over = Math.max(over, (t.xs[i] + half) * s + v.ox - boardX);
    }
    if ((minX - half) * s + v.ox - over >= Math.min(12, (minX - half) * s + v.ox)) return { ...v, ox: v.ox - over };
  }
  return at(full);
}

function buildMarks() {
  marks = document.createElement('canvas');
  marks.width = cv.width; marks.height = cv.height;
}

function draw(alpha) {
  if (!ctx || !S.race) return;
  const r = S.race, t = r.track;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#f2f0eb';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(view.s, 0, 0, view.s, view.ox, view.oy);
  ctx.lineJoin = ctx.lineCap = 'round';

  // Verge, road, centre line.
  tracePath(ctx, t);
  ctx.strokeStyle = '#e4e0d7'; ctx.lineWidth = ROAD + 34; ctx.stroke();
  ctx.strokeStyle = '#151515'; ctx.lineWidth = ROAD; ctx.stroke();
  ctx.setLineDash([14, 22]);
  ctx.strokeStyle = 'rgba(242,240,235,.22)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.setLineDash([]);

  // Start line chequers.
  const a0 = Math.atan2(t.ty[0], t.tx[0]);
  ctx.save(); ctx.translate(t.xs[0], t.ys[0]); ctx.rotate(a0);
  const sq = ROAD / 8;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) {
    ctx.fillStyle = (i + j) % 2 ? '#151515' : '#f2f0eb';
    ctx.fillRect(j * sq - sq, -ROAD / 2 + i * sq, sq, sq);
  }
  ctx.restore();

  // Tyre marks.
  if (!marks) buildMarks();
  const mctx = marks.getContext('2d');
  mctx.setTransform(view.s, 0, 0, view.s, view.ox, view.oy);
  for (const c of r.cars) {
    const fx = Math.cos(c.a), fy = Math.sin(c.a);
    const lat = Math.abs(-c.vx * fy + c.vy * fx);
    if (lat > 70 || (c.offroad && Math.hypot(c.vx, c.vy) > 60)) {
      mctx.fillStyle = c.offroad ? 'rgba(120,110,95,.10)' : 'rgba(255,255,255,.06)';
      for (const s of [-1, 1]) {
        mctx.beginPath();
        mctx.arc(c.x - fx * 11 - fy * s * 6, c.y - fy * 11 + fx * s * 6, 2.2, 0, 7);
        mctx.fill();
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(marks, 0, 0);
  ctx.setTransform(view.s, 0, 0, view.s, view.ox, view.oy);

  // Cars.
  for (const c of r.cars) {
    const x = c.x + c.vx * DT * alpha, y = c.y + c.vy * DT * alpha;
    ctx.save(); ctx.translate(x + 2, y + 3); ctx.rotate(c.a);
    ctx.fillStyle = 'rgba(0,0,0,.25)'; rr(ctx, -CAR.len / 2, -CAR.wid / 2, CAR.len, CAR.wid, 5); ctx.fill();
    ctx.restore();
    ctx.save(); ctx.translate(x, y); ctx.rotate(c.a);
    ctx.globalAlpha = c.connected ? 1 : 0.4;
    ctx.fillStyle = c.color; rr(ctx, -CAR.len / 2, -CAR.wid / 2, CAR.len, CAR.wid, 5); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.55)'; rr(ctx, 1, -CAR.wid / 2 + 3, 7, CAR.wid - 6, 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(CAR.len / 2 - 2, -CAR.wid / 2 + 2, 2, 3); ctx.fillRect(CAR.len / 2 - 2, CAR.wid / 2 - 5, 2, 3);
    ctx.restore();
    // Name tag.
    ctx.font = '600 13px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    const label = c.name.toUpperCase();
    ctx.lineWidth = 4; ctx.strokeStyle = '#f2f0eb'; ctx.strokeText(label, x, y - 20);
    ctx.fillStyle = '#151515'; ctx.fillText(label, x, y - 20);
  }
}

function rr(c, x, y, w, hh, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + hh, r); c.arcTo(x + w, y + hh, x, y + hh, r);
  c.arcTo(x, y + hh, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

let lastBoard = '';
function updateHud() {
  const r = S.race;
  if (!r || !hud) return;
  const st = r.standings();
  const leader = st[0];
  const lap = leader ? Math.min(r.laps, Math.max(1, leader.lap + 1)) : 1;
  const lapTxt = r.phase === 'done' ? 'Finish' : `Lap ${lap}<span>/${r.laps}</span>`;
  if (hud.lap.innerHTML !== lapTxt) hud.lap.innerHTML = lapTxt;

  const sig = st.map((c) => c.id + c.finished + (c.connected ? 1 : 0)).join('|');
  if (sig !== lastBoard) {
    lastBoard = sig;
    hud.board.replaceChildren(...st.map((c, k) => h('li', { class: c.connected ? '' : 'away' },
      h('span', { class: 'pos' }, String(k + 1)),
      h('span', { class: 'swatch', style: { background: c.color } }),
      h('span', { class: 'nm' }, c.name),
      c.finished ? h('span', { class: 'flag' }, '◼') : null)));
  }

  let center = '';
  if (r.phase === 'countdown') center = `<b>${Math.ceil(r.countdown)}</b>`;
  else if (r.phase === 'racing' && r.time < 0.9) center = '<b class="go">Go</b>';
  if (hud.center.innerHTML !== center) hud.center.innerHTML = center;
}

function showResults() {
  const r = S.race;
  const st = r.standings();
  const win = st[0]?.finishTime || 0;
  hud.results.replaceChildren(h('div', { class: 'card' },
    h('span', { class: 'label' }, `${r.track.name} · ${r.laps} ${r.laps === 1 ? 'lap' : 'laps'}`),
    h('h2', {}, st[0] ? h('em', {}, st[0].name) : '', ' takes it.'),
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Driver'), h('th', {}, 'Time'), h('th', {}, 'Best lap'))),
      h('tbody', {}, st.map((c, k) => h('tr', {},
        h('td', { class: 'pos' }, ordinal(k + 1)),
        h('td', {}, h('span', { class: 'swatch', style: { background: c.color } }), c.name),
        h('td', { class: 'num' }, c.finished ? (k === 0 ? fmtTime(c.finishTime) : '+' + fmtTime(c.finishTime - win)) : 'DNF'),
        h('td', { class: 'num' }, fmtTime(c.best)))))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn ghost', onclick: toLobby }, 'Lobby'),
      h('button', { class: 'btn solid', onclick: startRace }, 'Race again')),
    h('p', { class: 'hint' }, 'Enter to race again · Esc for the lobby'),
  ));
  hud.results.classList.remove('hidden');
}

// ------------------------------------------------------------------ loop ---

let acc = 0, last = 0, lastStatus = 0, lastAwake = '', lastCount = 0;
function frame(now) {
  requestAnimationFrame(frame);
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
    draw(acc / DT);
    updateHud();
    sound.drive(r);
    // Coast a car whose phone stopped talking, and grey it out if that goes on.
    for (const p of S.players.values()) {
      if (!p.car) continue;
      p.car.connected = awake(p);
      if (p.conn && !p.kb && now - p.seen > 1500) zero(p.car);
    }
    if (now - lastStatus > 250) { lastStatus = now; sendStatus(); }
  } else if (now - lastStatus > 2000) {
    lastStatus = now;
    const who = [...S.players.values()].filter(awake).map((p) => p.token).join();
    if (who !== lastAwake) { lastAwake = who; renderLobby(); }
    sendStatus();
  }
  last = now;
}

function onEvent(e) {
  if (e.type === 'bump') {
    sound.bump(e.car.x, Math.min(1, e.strength / 300));
    const p = S.players.get(e.car.id);
    p?.conn?.send({ t: 'bump', s: Math.min(1, e.strength / 300) });
  } else if (e.type === 'finish' || e.type === 'lap') {
    const p = S.players.get(e.car.id);
    p?.conn?.send({ t: e.type });
    lineSound(e);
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

export function startHost() {
  keepAwake();
  sound.startSound();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
  document.body.classList.add('is-tv');
  const saved = net.cleanCode(store.sget('code'));
  openRoom(saved.length === 4 ? saved : net.randomCode());
  requestAnimationFrame(frame);
  addEventListener('beforeunload', () => S.link?.close());
}

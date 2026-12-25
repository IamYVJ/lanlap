// net.js: a tiny star network. The TV is the host; every phone connects to it.
//
// Two transports share one interface:
//   * PeerJS (default). The TV opens a Peer whose id comes from the room code,
//     so a phone only needs the code to find it. The public PeerJS broker only
//     brokers the handshake; race traffic then flows directly over the LAN.
//   * BroadcastChannel (?net=local). Same-browser tabs, for development and
//     offline testing without a broker.
//
// host(code, { token, open(), down(), join(conn), error(err) }) -> { close() }
//   token: proof to the broker that a code it still holds is ours
// join(code, { open(conn), error(err) })            -> { close() }
// conn: { id, send(msg), close(), onData, onClose }

import { uid } from './ui.js';

export const PREFIX = 'lanlap-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode() {
  const buf = new Uint32Array(4);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => CODE_CHARS[n % CODE_CHARS.length]).join('');
}

export function cleanCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

const useLocal = new URLSearchParams(location.search).get('net') === 'local';
export const transport = useLocal ? 'local' : 'peer';

function makeConn(id, sendFn, closeFn) {
  return {
    id,
    open: true,
    onData: null,
    onClose: null,
    send(msg) { if (this.open) { try { sendFn(msg); } catch { /* channel closing */ } } },
    close() { if (!this.open) return; this.open = false; try { closeFn(); } catch { /* ignore */ } this.onClose?.(); },
    _data(msg) { this.onData?.(msg); },
    _closed() { if (!this.open) return; this.open = false; this.onClose?.(); },
  };
}

// ---------------------------------------------------------------- PeerJS ---

const BROKER_WAIT = 8000; // how long the broker gets to answer

// PeerJS ships with the site, but a flaky connection can still lose the file.
// And a few browsers, some inside other apps, have no WebRTC at all.
function missing(h) {
  const type = !globalThis.RTCPeerConnection ? 'browser-incompatible' : typeof Peer === 'undefined' ? 'not-loaded' : '';
  if (!type) return null;
  const t = setTimeout(() => h.error?.({ type }), 0);
  return { close() { clearTimeout(t); } };
}

function peerHost(code, h) {
  const none = missing(h);
  if (none) return none;
  const self = PREFIX + code;
  let dead = false, wasOpen = false, up = false, tries = 0, again = 0, calling = 0;
  let asked = 0, echoes = false, mute = false, since = performance.now(), beat = since;
  const first = setTimeout(() => { if (!dead && !wasOpen) h.error?.({ type: 'broker' }); }, BROKER_WAIT);
  const peer = new Peer(self, { debug: 0, ...(h.token && { token: h.token }) });

  const online = () => { clearTimeout(first); asked = 0; tries = 0; if (up) return; up = wasOpen = true; h.open?.(); };
  peer.on('open', () => { online(); ask(); });
  peer.on('connection', (dc) => {
    const conn = makeConn(dc.peer, (m) => dc.send(m), () => dc.close());
    dc.on('open', () => h.join?.(conn));
    dc.on('data', (m) => conn._data(m));
    dc.on('close', () => conn._closed());
    dc.on('error', () => conn._closed());
  });

  // Is our line to the broker alive? After a sleep, a change of network or a
  // router's timeout it can be dead with nobody told: the room looks open here
  // while phones hear that there is no such race. So we send ourselves a note
  // by way of the broker. If it doesn't come back, the line goes down and up
  // again. A broker that has never passed on a note is not judged by it, and one
  // that objects gets no more of them.
  const ask = (patience = 6000) => {
    if (dead || mute || peer.disconnected) return;
    const now = performance.now();
    asked = Math.min(asked || Infinity, now + patience); // the note is due back by then
    since = now;
    peer.socket.send({ type: 'CANDIDATE', dst: self, payload: { echo: 1 } });
  };
  peer.socket.on('message', (m) => { if (m.src === self && m.payload?.echo) { echoes = true; online(); } });
  const drop = () => { asked = 0; try { peer.disconnect(); } catch { /* destroyed meanwhile */ } };
  const tick = setInterval(() => {
    const now = performance.now(), slept = now - beat > 8000;
    beat = now;
    if (peer.disconnected || peer.destroyed) return;
    if (!wasOpen) { ask(BROKER_WAIT); return; } // refreshed, and the broker still holds our old line
    if (slept) { asked = 0; ask(3000); } else if (!up) {
      // A broker still holding our old line takes us back without a word, so ask.
      if (now > calling + BROKER_WAIT) drop(); else ask(BROKER_WAIT);
    } else if (asked && now > asked) { if (echoes) drop(); else asked = 0; } else if (now - since > 15000) ask();
  }, 1000);

  // Losing the broker does not touch the phones already connected, so keep them
  // and go back for the same id in the background, waiting longer each time.
  const call = () => {
    clearTimeout(again);
    if (dead || peer.destroyed || !peer.disconnected) return;
    calling = performance.now();
    try { peer.reconnect(); } catch { /* destroyed meanwhile */ }
  };
  peer.on('disconnected', () => {
    asked = 0;
    if (dead || !wasOpen) return;
    if (up) { up = false; h.down?.(); }
    clearTimeout(again);
    again = setTimeout(call, Math.min(4000, 500 * 2 ** tries++));
  });
  peer.on('error', (e) => {
    if (e.type === 'server-error' && asked && !echoes) mute = true;
    if (!dead && !wasOpen) h.error?.(e);
  });
  peer.on('close', () => { if (!dead && wasOpen) h.error?.({ type: 'closed' }); }); // PeerJS gave up altogether

  // The network is back, or someone woke the screen: don't sit out the wait.
  const wake = () => {
    if (dead || !wasOpen || document.visibilityState === 'hidden') return;
    if (peer.disconnected) { tries = 0; call(); } else ask(3000);
  };
  addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  return {
    close() {
      dead = true;
      clearTimeout(first); clearTimeout(again); clearInterval(tick);
      removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      try { peer.destroy(); } catch { /* ignore */ }
    },
  };
}

// Finding the screen has three stages, and which one fails tells the player
// what to do: reach the broker, get an answer from the TV, open a direct link.
function peerJoin(code, h) {
  const none = missing(h);
  if (none) return none;
  const calls = new Set(), timers = [];
  let dead = false, live = null, heard = false;
  const after = (ms, f) => timers.push(setTimeout(f, ms));
  const stop = () => { for (const t of timers.splice(0)) clearTimeout(t); };
  const answered = () => heard ||= [...calls].some((dc) => dc.peerConnection?.remoteDescription); // by the TV
  const fail = (type) => { if (dead || live) return; stop(); h.error?.({ type }); };

  // Bring an id of our own: without one, PeerJS has to ask the broker for it first.
  const peer = new Peer(PREFIX + 'phone-' + uid(), { debug: 0 });
  const dial = () => {
    if (dead || live || peer.disconnected) return;
    const dc = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    const conn = makeConn(peer.id, (m) => dc.send(m), () => dc.close());
    calls.add(dc);
    dc.on('open', () => {
      if (dead || live) { dc.close(); return; }
      live = dc; stop();
      for (const other of calls) if (other !== dc) other.close();
      h.open?.(conn);
    });
    dc.on('data', (m) => conn._data(m));
    dc.on('close', () => conn._closed());
    dc.on('error', () => {
      const met = answered();
      conn._closed(); calls.delete(dc);
      if (met && !calls.size) fail('no-route');
    });
  };

  // Phone and TV find each other's address by calling out a made-up name on the
  // Wi-Fi, and Wi-Fi loses such calls easily. If a call is stuck there (still
  // "new" after the TV's answer) end it, because only a call from scratch gets a
  // new name called out. One that is getting somewhere goes on beside the next.
  const redial = () => {
    answered();
    for (const dc of calls) {
      const pc = dc.peerConnection;
      if (pc?.remoteDescription && pc.iceConnectionState === 'new') { calls.delete(dc); dc.close(); }
    }
    after(50, dial);
  };

  // The broker may accept the call and then say nothing, so don't wait for ever.
  after(BROKER_WAIT, () => fail('broker'));
  peer.on('open', () => {
    stop();
    dial();
    after(4500, redial);
    after(9000, redial);
    after(10000, () => { if (!answered()) fail('no-answer'); });
    after(14000, () => fail('no-route'));
  });
  peer.on('error', (e) => {
    if (e.type === 'peer-unavailable' || e.type === 'browser-incompatible') { if (!answered()) fail(e.type); return; }
    // Once the TV has answered, the broker has done its part. And a stray bad
    // address (webrtc) spoils nothing: the others may work.
    if (!answered() && e.type !== 'webrtc') fail('broker');
  });
  return { close() { dead = true; stop(); try { peer.destroy(); } catch { /* ignore */ } } };
}

// ------------------------------------------------------ BroadcastChannel ---

function localHost(code, h) {
  const ch = new BroadcastChannel(PREFIX + code);
  const conns = new Map();
  ch.onmessage = ({ data: m }) => {
    if (m.to && m.to !== 'host') return;
    if (m.k === 'hi') {
      const conn = makeConn(m.from, (d) => ch.postMessage({ k: 'd', to: m.from, d }),
        () => ch.postMessage({ k: 'x', to: m.from }));
      conns.set(m.from, conn);
      ch.postMessage({ k: 'ok', to: m.from });
      h.join?.(conn);
    } else if (m.k === 'd') conns.get(m.from)?._data(m.d);
    else if (m.k === 'x') { conns.get(m.from)?._closed(); conns.delete(m.from); }
  };
  setTimeout(() => h.open?.(), 0);
  return { close() { for (const c of conns.values()) c.close(); ch.close(); } };
}

function localJoin(code, h) {
  const ch = new BroadcastChannel(PREFIX + code);
  const me = 'l' + Math.random().toString(36).slice(2, 10);
  let conn = null;
  ch.onmessage = ({ data: m }) => {
    if (m.to !== me) return;
    if (m.k === 'ok') {
      conn = makeConn(me, (d) => ch.postMessage({ k: 'd', from: me, to: 'host', d }),
        () => ch.postMessage({ k: 'x', from: me, to: 'host' }));
      h.open?.(conn);
    } else if (m.k === 'd') conn?._data(m.d);
    else if (m.k === 'x') conn?._closed();
  };
  ch.postMessage({ k: 'hi', from: me, to: 'host' });
  const t = setTimeout(() => { if (!conn) h.error?.({ type: 'peer-unavailable' }); }, 1500);
  return { close() { clearTimeout(t); conn?.close(); ch.close(); } };
}

// A tab copied from the TV's tab knows the same code. Only one of them may have
// the room, and the browser can settle which: whoever holds the lock.
export function claim(code) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((res) => {
    const signal = AbortSignal.timeout?.(1500); // a refresh lets go of its own lock a moment late
    navigator.locks.request(PREFIX + code, { signal }, () => { res(true); return new Promise(() => {}); }).catch(() => res(false));
  });
}

export const host = useLocal ? localHost : peerHost;
export const join = useLocal ? localJoin : peerJoin;

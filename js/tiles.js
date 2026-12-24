// tiles.js: how the screen is cut up when everyone has a view of their own,
// and what is written on each rectangle. seats.js draws what is behind it.

import { h, onColor, ordinal } from './ui.js';
import { corners } from './tracks.js';
import { fmtTime } from './game.js';

// Rectangles for n drivers in a box w by h: the grid whose rectangles come
// closest to a good shape for driving, wider than they are tall: a narrow one
// shows sky and bonnet where the next corner should be.
// Returns { seats: [rect], spare: rect or null }. A spare corner of the grid
// goes to the view from above.
export function split(n, w, h, gap = 4) {
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    if (cols * rows - n >= cols && rows > 1) continue;
    const a = (w / cols) / (h / rows), cost = Math.log(a / 1.75) * (a < 1.75 ? -1.3 : 1) + (cols * rows - n) * 0.09;
    if (!best || cost < best.cost) best = { cols, rows, cost };
  }
  const { cols, rows } = best, W = (w - gap * (cols - 1)) / cols, H = (h - gap * (rows - 1)) / rows;
  const at = (i, wide = 1) => ({ x: (i % cols) * (W + gap), y: Math.floor(i / cols) * (H + gap), w: W * wide + gap * (wide - 1), h: H });
  const left = cols * rows - n;
  return { cols, rows, seats: Array.from({ length: n }, (_, i) => at(i)), spare: left ? at(n, left) : null };
}

const TURN = '<svg viewBox="0 0 24 24"><path d="M7 20V11a5 5 0 0 1 10 0v5m-4-3.5 4 4 4-4" /></svg>';
const CHEVRON = '<svg viewBox="0 0 14 24"><path d="M2 2h5l6 10-6 10H2l6-10z"/></svg>';

export class Tiles {
  constructor() {
    this.el = h('div', { class: 'seats' });
    this.tiles = new Map();
  }

  // list: [{ car, x, y, w, h }]
  place(list) {
    const seen = new Set(list.map((s) => s.car.id));
    for (const [id, t] of this.tiles) if (!seen.has(id)) { t.el.remove(); this.tiles.delete(id); }
    for (const s of list) {
      const c = s.car;
      let t = this.tiles.get(c.id);
      if (!t || t.car !== c) {
        t?.el.remove();
        t = { car: c, txt: {}, pos: h('b'), nm: h('span'), lap: h('div', { class: 'laps' }), kmh: h('b'), cue: h('div', { class: 'cue' }), note: h('div', { class: 'note' }), lost: 0, stuck: 0 };
        t.el = h('div', { class: 'seat' },
          h('div', { class: 'who' }, t.pos, t.nm), t.lap, h('div', { class: 'speed' }, t.kmh, 'km/h'), t.cue, t.note);
        t.el.style.setProperty('--c', c.color); t.el.style.setProperty('--on', onColor(c.color));
        this.tiles.set(c.id, t);
        this.el.append(t.el);
      }
      Object.assign(t.el.style, { left: s.x + 'px', top: s.y + 'px', width: s.w + 'px', height: s.h + 'px' });
      t.el.style.setProperty('--u', (innerWidth / 640 + Math.min(s.w / 100, s.h / 56) * 0.55).toFixed(3) + 'px');
    }
  }

  // Write only what has changed: there can be eight of these at 60 a second.
  put(t, key, v, el, html = false) {
    if (t.txt[key] === v) return;
    t.txt[key] = v;
    if (html) el.innerHTML = v; else el.textContent = v;
  }

  update(race, dt, code) {
    const track = race.track, count = race.phase === 'countdown' ? Math.ceil(race.countdown) : 0, go = race.phase === 'racing' && race.time < 0.9;
    for (const t of this.tiles.values()) {
      const c = t.car, fx = Math.cos(c.a), fz = Math.sin(c.a), v = c.vx * fx + c.vy * fz, racing = race.phase === 'racing' && !c.finished;
      this.put(t, 'pos', String(c.place || '–'), t.pos);
      this.put(t, 'nm', c.name, t.nm);
      this.put(t, 'lap', c.finished ? 'Finished' : `Lap <b>${Math.min(race.laps, Math.max(1, c.lap + 1))}</b>/${race.laps}`, t.lap, true);
      t.tick = (t.tick || 0) + dt;
      if (t.tick > 0.09) { t.tick = 0; this.put(t, 'kmh', String(Math.round(Math.abs(v) * 0.5)), t.kmh); }

      // The next corner, from about a second and a half before it until nearly out of it.
      const dot = fx * track.tx[c.idx] + fz * track.ty[c.idx];
      let cue = '';
      if (racing && dot > 0) {
        const far = Math.max(150, v * 1.4) / track.step;
        let near = 1e9;
        for (const k of corners(track)) {
          let d = (k.from - c.idx + track.n) % track.n;
          if (d > track.n - k.len + Math.max(6, v * 0.4 / track.step)) d = 0; // in it already
          if (d < near && d < far) { near = d; cue = k.side + ' ' + k.level; }
        }
      }
      if (t.txt.cue !== cue) {
        t.txt.cue = cue;
        const [side, level] = cue.split(' ');
        t.cue.className = 'cue' + (cue ? ' on' : '') + (level === '3' ? ' hard' : '');
        if (cue) { t.cue.innerHTML = CHEVRON.repeat(+level); t.cue.style.transform = `translateX(-50%) scaleX(${side})`; }
      }

      // One message at a time, the most pressing first.
      t.lost = racing && dot < -0.25 && (v > 20 || t.lost > 0.5) ? t.lost + dt : 0;
      t.stuck = racing && c.gas > 0.5 && Math.abs(v) < 14 && race.time > 2 ? t.stuck + dt : 0;
      const note = c.finished ? `<strong class="end">${ordinal(c.place)}</strong><em>${fmtTime(c.finishTime)}</em>`
        : !c.connected ? `<strong>Phone away</strong><em>Join again with ${code}</em>`
        : count ? `<i class="lamps">${[3, 2, 1].map((k) => `<i class="${count <= k ? 'on' : ''}"></i>`).join('')}</i>`
        : go ? '<i class="lamps go"><i></i><i></i><i></i></i>'
        : t.stuck > 1.1 ? '<strong class="turn">Hold Brake to back up</strong>'
        : t.lost > 0.5 ? `<strong class="turn">${TURN}Wrong way</strong>` : '';
      if (t.txt.note !== note) { t.txt.note = note; t.note.innerHTML = note; }
      const cls = 'seat' + (c.connected || c.finished ? '' : ' away');
      if (t.el.className !== cls) t.el.className = cls;
    }
  }
}

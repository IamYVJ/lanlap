// game.js: the race. Pure simulation with a fixed time step; the TV owns it.

import { ROAD, nearest, nearestGlobal } from './tracks.js';

export const COLORS = ['#ff3b30', '#2f66ff', '#10b364', '#ffc61a', '#8a3dff', '#ff74bb', '#1accea', '#f6f7f9'];
export const CAR = { len: 30, wid: 16, r: 12 };

const P = {
  accel: 420, brake: 900, reverse: 160, drag: 0.6, roll: 40,
  vmax: 400, vmaxGrass: 150, turn: 3.1,
  grip: 9, gripGrass: 3.5,
};

export const DT = 1 / 120;

export function makeCar(id, name, color, bot = false) {
  return {
    id, name, color, bot,
    x: 0, y: 0, a: 0, vx: 0, vy: 0, spin: 0,
    steer: 0, gas: 0, brake: 0,
    // The grid is behind the line, so a car starts in the second half of lap -1.
    idx: 0, lap: -1, maxLap: 0, passedHalf: true,
    lapStart: 0, lastLap: 0, best: 0,
    finished: false, finishTime: 0, place: 0,
    offroad: false, back: false, bump: 0, connected: true,
    skill: bot ? 0.9 + Math.random() * 0.08 : 1,
    lane: (Math.random() - 0.5) * 30,
  };
}

export class Race {
  constructor(track, laps) {
    this.track = track;
    this.laps = laps;
    this.cars = [];
    this.time = 0;          // race clock, seconds since green
    this.phase = 'grid';    // grid -> countdown -> racing -> done
    this.countdown = 0;
    this.firstFinish = 0;
    this.events = [];       // { type, car } for the host to forward
  }

  grid() {
    const t = this.track;
    this.cars.forEach((c, k) => {
      const row = Math.floor(k / 2), side = k % 2 ? 1 : -1;
      const back = 34 + row * 46 + (k % 2) * 18;
      const i = (t.n - Math.round(back / t.step)) % t.n;
      const nx = -t.ty[i], ny = t.tx[i];
      c.x = t.xs[i] + nx * side * 18;
      c.y = t.ys[i] + ny * side * 18;
      c.a = Math.atan2(t.ty[i], t.tx[i]);
      c.vx = c.vy = c.spin = 0; c.back = false;
      c.idx = i; c.lap = -1; c.maxLap = 0; c.passedHalf = true;
      c.lapStart = 0; c.lastLap = 0; c.best = 0;
      c.finished = false; c.finishTime = 0; c.place = 0;
    });
    this.time = 0;
    this.firstFinish = 0;
    this.idle = 0;
  }

  start(countdown = 3) {
    this.grid();
    this.phase = 'countdown';
    this.countdown = countdown;
  }

  step(dt) {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) { this.phase = 'racing'; this.time = 0; this.events.push({ type: 'go' }); }
      return;
    }
    if (this.phase !== 'racing') return;
    this.time += dt;
    for (const c of this.cars) {
      if (c.bot || c.finished) this.drive(c);
      this.physics(c, dt);
    }
    this.collide();
    for (const c of this.cars) this.progress(c);
    // Close the race when everyone is home, or 20 s after the winner. Cars whose
    // phone is gone get 5 s once someone has won, or 15 s to come back before that.
    const live = this.cars.filter((c) => !c.finished);
    this.idle = live.some((c) => c.connected) ? 0 : this.idle + dt;
    if (!live.length || this.idle > (this.firstFinish ? 5 : 15) || (this.firstFinish && this.time - this.firstFinish > 20)) {
      this.phase = 'done';
      this.events.push({ type: 'done' });
    }
  }

  physics(c, dt) {
    const fx = Math.cos(c.a), fy = Math.sin(c.a);
    let fwd = c.vx * fx + c.vy * fy;
    let lat = -c.vx * fy + c.vy * fx;
    const near = nearest(this.track, c.x, c.y, c.idx);
    c.offroad = near.d > ROAD / 2;
    // After the flag a car cruises round on autopilot.
    const steer = c.steer, gas = c.finished ? c.gas * 0.4 : c.gas, brake = c.brake;
    // Engine and brakes.
    if (gas > 0) fwd += P.accel * gas * dt * (c.skill || 1);
    if (brake > 0) {
      if (fwd > 5) fwd -= P.brake * brake * dt;
      else fwd -= P.reverse * brake * dt;
    }
    // Rolling resistance and air drag.
    const roll = P.roll * dt * Math.sign(fwd);
    fwd = Math.abs(roll) > Math.abs(fwd) ? 0 : fwd - roll;
    fwd -= fwd * P.drag * dt;
    const vmax = (c.offroad ? P.vmaxGrass : P.vmax) * (c.skill || 1);
    if (fwd > vmax) fwd += (vmax - fwd) * Math.min(1, 4 * dt);
    if (fwd < -vmax * 0.35) fwd = -vmax * 0.35;
    // Steering scales up with speed, then eases off a little at the top end.
    const sp = Math.abs(fwd);
    const authority = Math.min(1, sp / 120) * (1 - 0.35 * Math.min(1, sp / P.vmax));
    // Backing up swaps the turn, as in a real car, but only when the driver means
    // to back up. A car knocked backwards with a foot on Go turns the way it's asked.
    if (fwd >= 0 || gas > 0) c.back = false; else if (brake > 0) c.back = true;
    c.spin = steer * P.turn * authority * (c.back ? -1 : 1);
    c.a += c.spin * dt;
    // Tyres bleed off sideways slip.
    lat *= Math.exp(-(c.offroad ? P.gripGrass : P.grip) * dt);
    const nfx = Math.cos(c.a), nfy = Math.sin(c.a);
    c.vx = nfx * fwd - nfy * lat;
    c.vy = nfy * fwd + nfx * lat;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    // A soft wall well outside the road stops cars wandering off the map.
    const t = this.track, i = near.i;
    const right = (c.y - t.ys[i]) * t.tx[i] - (c.x - t.xs[i]) * t.ty[i] > 0;
    const lim = (right ? t.wallR : t.wallL)[i];
    if (near.d > lim) {
      const dx = c.x - t.xs[i], dy = c.y - t.ys[i], d = Math.hypot(dx, dy) || 1;
      c.x = t.xs[i] + (dx / d) * lim;
      c.y = t.ys[i] + (dy / d) * lim;
      const vn = (c.vx * dx + c.vy * dy) / d;
      if (vn > 0) { c.vx -= (dx / d) * vn * 1.4; c.vy -= (dy / d) * vn * 1.4; this.bump(c, vn); }
    }
  }

  collide() {
    const cs = this.cars, R = CAR.r * 2;
    for (let i = 0; i < cs.length; i++) {
      for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i], b = cs[j];
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 >= R * R || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, push = (R - d) / 2;
        a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const imp = -rel * 0.8;
          a.vx -= nx * imp / 2 * 1; a.vy -= ny * imp / 2;
          b.vx += nx * imp / 2; b.vy += ny * imp / 2;
          this.bump(a, -rel); this.bump(b, -rel);
        }
      }
    }
  }

  bump(c, strength) {
    if (strength < 60 || this.time - c.bump < 0.4) return;
    c.bump = this.time;
    this.events.push({ type: 'bump', car: c, strength });
  }

  progress(c) {
    const t = this.track, prev = c.idx;
    c.idx = nearest(t, c.x, c.y, c.idx).i;
    // Halfway counts only when crossed forwards, and is undone when reversed over.
    const half = t.n / 2;
    if (Math.abs(c.idx - prev) < half && (prev < half) !== (c.idx < half)) c.passedHalf = c.idx >= half;
    // Wrapped forwards past the line?
    if (prev > t.n - 60 && c.idx < 60 && c.passedHalf) {
      c.lap++;
      c.passedHalf = false;
      if (c.lap > c.maxLap) {
        c.maxLap = c.lap;
        if (c.lap >= 1) {
          c.lastLap = this.time - c.lapStart;
          if (!c.best || c.lastLap < c.best) c.best = c.lastLap;
          c.lapStart = this.time;
        }
        if (c.lap >= this.laps && !c.finished) {
          c.finished = true;
          c.finishTime = this.time;
          if (!this.firstFinish) this.firstFinish = this.time;
          this.events.push({ type: 'finish', car: c });
        } else this.events.push({ type: 'lap', car: c });
      }
    } else if (prev < 60 && c.idx > t.n - 60) {
      // Reversed back over the line.
      c.lap--;
      c.passedHalf = true;
    }
  }

  // Distance raced, for ordering cars that have not finished.
  distance(c) { return c.lap * this.track.n + c.idx; }

  standings() {
    const s = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return this.distance(b) - this.distance(a);
    });
    s.forEach((c, k) => { c.place = k + 1; });
    return s;
  }

  // Simple line-following driver for bots.
  drive(c) {
    const t = this.track;
    const sp = Math.hypot(c.vx, c.vy);
    const look = 10 + Math.round(sp / 26);
    const i = (c.idx + look) % t.n;
    const tx = t.xs[i] - t.ty[i] * c.lane, ty = t.ys[i] + t.tx[i] * c.lane;
    const ang = Math.atan2(ty - c.y, tx - c.x);
    let diff = ang - c.a;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    c.steer = Math.max(-1, Math.min(1, diff * 2.6));
    // Brake ahead of sharp corners.
    const j = (c.idx + look + 30) % t.n;
    const bend = Math.abs(Math.atan2(t.ty[j] * t.tx[c.idx] - t.tx[j] * t.ty[c.idx], t.tx[j] * t.tx[c.idx] + t.ty[j] * t.ty[c.idx]));
    const want = bend > 1.1 ? 230 : bend > 0.7 ? 320 : 999;
    c.gas = sp < want ? 1 : 0;
    c.brake = sp > want + 40 ? 0.6 : 0;
  }

  // Put a car that joined mid-race somewhere sensible.
  place(c) {
    const i = nearestGlobal(this.track, c.x, c.y);
    c.idx = i;
  }
}

export function fmtTime(s) {
  if (!s) return '–';
  const m = Math.floor(s / 60), r = s - m * 60;
  return (m ? m + ':' + (r < 10 ? '0' : '') : '') + r.toFixed(2);
}

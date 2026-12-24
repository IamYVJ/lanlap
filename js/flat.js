// flat.js: the same race seen from straight above, drawn with a plain 2D
// canvas. For browsers with no 3D graphics. Offers what view.js offers.

import { ROAD, tracePath } from './tracks.js';
import { theme } from './scenery.js';
import { CAR, DT } from './game.js';
import { onColor } from './ui.js';

export class Flat {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); canvas.dataset.view = 'flat'; }

  look(shot) {
    this.shot = shot;
    const cv = this.canvas, t = shot.track, f = shot.fit, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(cv.clientWidth * dpr); cv.height = Math.round(cv.clientHeight * dpr);
    const x0 = Math.min(...t.xs) - 58, x1 = Math.max(...t.xs) + 58, y0 = Math.min(...t.ys) - 58, y1 = Math.max(...t.ys) + 58;
    const s = Math.min(f.w / (x1 - x0), f.h / (y1 - y0));
    this.s = s; this.ox = f.x + f.w / 2 - s * (x0 + x1) / 2; this.oy = f.y + f.h / 2 - s * (y0 + y1) / 2; this.dpr = dpr;
    this.clean();
  }

  world(c) { c.setTransform(this.s * this.dpr, 0, 0, this.s * this.dpr, this.ox * this.dpr, this.oy * this.dpr); }
  spot(x, y, z) { return [x * this.s + this.ox, (z - y * 0.7) * this.s + this.oy, 1]; }

  // The circuit, kept as a picture. Tyre marks are added to it.
  clean() {
    if (!this.shot) return;
    const { shot, canvas: cv } = this, t = shot.track, T = theme(t);
    this.pic = document.createElement('canvas');
    this.pic.width = cv.width; this.pic.height = cv.height;
    const c = this.pic.getContext('2d');
    c.fillStyle = T.wild[0]; c.fillRect(0, 0, cv.width, cv.height);
    this.world(c);
    c.lineJoin = c.lineCap = 'round';
    const line = (color, w, dash = []) => { tracePath(c, t); c.setLineDash(dash); c.strokeStyle = color; c.lineWidth = w; c.stroke(); c.setLineDash([]); };
    line('#ffffff', 252); line(T.mown[0], 244); line(T.mown[1], ROAD + 60);
    c.lineCap = 'butt';
    line('#ffffff', ROAD + 16); line(T.kerb[0], ROAD + 16, [16, 16]); line('#ffffff', ROAD); line(T.road, ROAD - 6);
    c.save(); c.translate(t.xs[0], t.ys[0]); c.rotate(Math.atan2(t.ty[0], t.tx[0]));
    const sq = (ROAD - 8) / 12;
    for (let i = 0; i < 12; i++) for (let j = 0; j < 3; j++) { c.fillStyle = (i + j) % 2 ? '#14161b' : '#ffffff'; c.fillRect((j - 1.5) * sq, -ROAD / 2 + 4 + i * sq, sq, sq); }
    c.restore();
  }

  sparks() {}
  confetti() {}

  draw(cars, alpha, dt) {
    if (!this.shot) return;
    const c = this.ctx, m = this.pic.getContext('2d');
    this.world(m);
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (dt > 0) for (const k of cars) {
      const fx = Math.cos(k.a), fy = Math.sin(k.a);
      if (Math.abs(-k.vx * fy + k.vy * fx) < 62 && !(k.offroad && Math.hypot(k.vx, k.vy) > 60)) continue;
      m.fillStyle = 'rgba(20,20,26,.12)';
      for (const s of [-1, 1]) { m.beginPath(); m.arc(k.x - fx * 11 - fy * s * 6, k.y - fy * 11 + fx * s * 6, 2, 0, 7); m.fill(); }
    }
    c.drawImage(this.pic, 0, 0);
    this.world(c);
    const L = CAR.len * 1.1, W = CAR.wid * 1.1;
    const box = (x, y, w, h, r, color) => { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); c.fillStyle = color; c.fill(); };
    for (const k of cars) {
      c.save();
      c.translate(k.x + k.vx * DT * alpha, k.y + k.vy * DT * alpha);
      c.save(); c.translate(3, 4); c.rotate(k.a); box(-L / 2, -W / 2, L, W, 5, 'rgba(0,0,0,.3)'); c.restore();
      c.rotate(k.a);
      c.globalAlpha = k.connected ? 1 : 0.4;
      box(-L / 2, -W / 2, L, W, 5, k.color);
      box(-L / 2, -1.6, L, 3.2, 0, onColor(k.color));
      box(-8, -W / 2 + 2.5, 14, W - 5, 3, '#232b36');
      box(-5, -W / 2 + 3.5, 6, W - 7, 2, k.color);
      box(-L / 2, -W / 2 - 0.5, 3, W + 1, 1, k.color);
      c.restore();
    }
  }
}

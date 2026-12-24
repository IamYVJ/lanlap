// hero.js: a race between bots, going round behind the landing page.

import { TRACKS } from './tracks.js';
import { Race, makeCar, COLORS, DT } from './game.js';
import { openView, swapIfSlow } from './view.js';

export function startHero() {
  let view = openView();
  const track = TRACKS[Math.floor(Math.random() * TRACKS.length)];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const race = new Race(track, 1e6);
  race.cars = COLORS.map((c, i) => makeCar(String(i), '', c, true));
  race.start(0);
  for (let i = 0; i < 400; i++) race.step(DT);

  const aim = () => {
    const p = document.querySelector('.landing .panel').getBoundingClientRect(), W = innerWidth, H = innerHeight;
    const beside = p.left < W * 0.1 && p.right < W * 0.75;
    view.look({ track, tilt: beside ? 0.8 : 0.6, dist: 1900,
      fit: beside ? { x: p.right + W * 0.02, y: H * 0.12, w: W * 1.1 - p.right, h: H * 0.8 } : { x: 10, y: 10, w: W - 20, h: Math.max(120, p.top - 20) } });
  };
  aim();
  let timer = 0, acc = 0, last = 0;
  addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(aim, 120); });
  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    if (!still) for (acc += dt; acc >= DT; acc -= DT) race.step(DT);
    race.events.length = 0;
    view = swapIfSlow(view);
    view.draw(race.cars, still ? 0 : acc / DT, still ? 0 : dt);
  };
  requestAnimationFrame(frame);
}

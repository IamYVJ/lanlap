// full.js: full screen on the phone. Most browsers can do it from a tap. Safari
// and the other iPhone browsers can't: there, only a site opened from the Home
// Screen runs without the browser's bars, so the button shows how to put it there.

import { h } from './ui.js';
import { lock } from './turn.js';

const root = document.documentElement;
const ask = root.requestFullscreen || root.webkitRequestFullscreen;
const can = !!ask && !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const iphone = /iPhone|iPod/.test(navigator.userAgent);
// Opened from the Home Screen, so there are no bars to hide.
const app = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
let left = false; // the player chose to leave, so don't take them back unasked

async function enter() {
  try { await ask.call(root, { navigationUI: 'hide' }); lock(); } catch { /* refused */ }
}

// Joining a race is a tap, so go full screen with it where that works.
export function goFull() {
  if (can && !left && !isFull() && matchMedia('(pointer: coarse)').matches) enter();
}

const icon = (d) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p);
  return s;
};
const OUT = 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', IN = 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5';
const SHARE = 'M12 15V3M8 7l4-4 4 4M8 11H5v10h14V11h-3';

// The button, or nothing where there is nothing it could do. `code` gives the
// room code for the steps.
export function fullButton(code) {
  if (can) {
    const b = h('button', { class: 'full', onclick: () => {
      if (!isFull()) { left = false; enter(); return; }
      left = true; (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    } });
    const show = () => {
      const on = isFull();
      b.replaceChildren(icon(on ? IN : OUT), on ? '' : h('span', {}, 'Full screen'));
      b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
    };
    for (const e of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(e, show);
    show();
    return b;
  }
  if (!iphone || app) return null;
  return h('button', { class: 'full', 'aria-label': 'Full screen', onclick: (e) => steps(e.currentTarget, code()) }, icon(OUT), h('span', {}, 'Full screen'));
}

function steps(btn, code) {
  const home = btn.closest('.pad, .pad-form');
  if (home.querySelector('.guide')) return;
  const li = (...x) => h('li', {}, h('span', {}, ...x));
  const guide = h('div', { class: 'guide', role: 'dialog', 'aria-label': 'Full screen on iPhone' },
    h('div', { class: 'card' },
      h('h2', {}, 'Full screen on iPhone'),
      h('p', {}, 'iPhone browsers keep their bars on screen. Open LanLap from your Home Screen and they’re gone. You set it up once:'),
      h('ol', {},
        li('Tap ', h('b', {}, 'Share'), ' ', icon(SHARE), ' in the browser. In newer Safari it’s behind the ', h('b', {}, '•••'), ' button.'),
        li('Tap ', h('b', {}, 'Add to Home Screen'), ', leave ', h('b', {}, 'Open as Web App'), ' on if you see it, then tap ', h('b', {}, 'Add'), '.'),
        li('Open the LanLap icon and type the room code', ...(code.length === 4 ? [', now ', h('b', {}, code)] : []), '.')),
      h('button', { class: 'btn solid', onclick: () => guide.remove() }, 'Got it')));
  home.append(guide);
}

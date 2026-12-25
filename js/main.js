// main.js: routes to the landing page, the TV (host) or the phone (pad).

import { h, mount, wordmark } from './ui.js';
import { cleanCode } from './net.js';

const q = new URLSearchParams(location.search);
const keep = q.get('net') === 'local' ? '&net=local' : '';

function go(params) {
  location.href = location.pathname + '?' + params + keep;
}

async function route() {
  if (q.has('tv')) return (await import('./host.js')).startHost();
  if (q.has('join')) return (await import('./pad.js')).startPad(cleanCode(q.get('join')));
  // Opened from its icon. On a phone that means driving, so go straight to the room code.
  if (q.has('app') && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600) return (await import('./pad.js')).startPad('');
  landing();
}

function landing() {
  const touch = matchMedia('(pointer: coarse)').matches;
  const code = h('input', {
    class: 'code-input', maxLength: 4, placeholder: 'CODE', autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: false, 'aria-label': 'Room code',
    oninput: (e) => { e.target.value = cleanCode(e.target.value); },
    onkeydown: (e) => { if (e.key === 'Enter') joinBtn.click(); },
  });
  const joinBtn = h('button', {
    class: 'btn solid', onclick: () => {
      const c = cleanCode(code.value);
      if (c.length === 4) go('join=' + c); else code.focus();
    },
  }, 'Join');
  const tvBtn = h('button', { class: 'btn ' + (touch ? 'ghost' : 'solid'), onclick: () => go('tv') }, 'Open on this screen');

  mount(h('section', { class: 'landing' },
    h('div', { class: 'panel' },
      wordmark(),
      h('h1', {}, 'Race on the big screen. Steer with your phone.'),
      h('p', { class: 'lede' }, 'Open LanLap on a TV or laptop. Up to eight people scan the code and their phones become the wheels. No app, no account.'),
      h('div', { class: 'choices' + (touch ? ' touch' : '') },
        h('div', { class: 'choice' }, h('p', {}, 'Is this the screen everyone can see?'), tvBtn),
        h('div', { class: 'choice' }, h('p', {}, 'Got a code from the screen?'), h('div', { class: 'row' }, code, joinBtn))),
      h('footer', {}, h('span', {}, 'Peer to peer over your network'), h('a', { href: 'https://github.com/IamYVJ/lanlap' }, 'Source')))));
  import('./hero.js').then((m) => m.startHero()).catch(() => { /* the page works without it */ });
}

// LanLap can go on the Home Screen, but don't let the browser push it on anyone.
addEventListener('beforeinstallprompt', (e) => e.preventDefault());

route();

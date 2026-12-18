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
    h('header', {}, wordmark(), h('span', { class: 'label' }, 'Couch racing · up to 8')),
    h('div', { class: 'hero' },
      h('h1', {}, 'Race on the big screen.', h('br'), h('em', {}, 'Steer with your phone.')),
      h('p', { class: 'lede' }, 'Open LanLap on a TV or laptop. Everyone scans the code and their phone becomes the wheel. No app, no account.'),
    ),
    h('div', { class: 'choices' + (touch ? ' touch' : '') },
      h('div', { class: 'choice' },
        h('span', { class: 'label' }, '01 — The screen'),
        h('p', {}, 'Host the race on the device everyone can see.'),
        tvBtn),
      h('div', { class: 'choice' },
        h('span', { class: 'label' }, '02 — The wheel'),
        h('p', {}, 'Got a code from the screen? Enter it here.'),
        h('div', { class: 'row' }, code, joinBtn)),
    ),
    h('footer', {}, h('span', {}, 'Peer to peer over your network'), h('a', { href: 'https://github.com/IamYVJ/lanlap' }, 'Source')),
  ));
}

route();

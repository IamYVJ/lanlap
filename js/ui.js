// ui.js: small DOM and storage helpers shared by both screens.

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function mount(...kids) {
  const app = document.getElementById('app');
  app.replaceChildren(...kids);
  return app;
}

export const store = {
  get(k, d = null) { try { const v = localStorage.getItem('lanlap.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('lanlap.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  sget(k, d = null) { try { const v = sessionStorage.getItem('lanlap.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  sset(k, v) { try { sessionStorage.setItem('lanlap.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

export function uid() {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 14);
}

export function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Dark or white, whichever reads better on a driver's colour.
export function onColor(hex) {
  const [r, g, b] = rgb(hex).map((v) => (v / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#14161b' : '#ffffff';
}

export function wordmark(cls = '') {
  return h('div', { class: 'wordmark ' + cls }, 'Lan', h('em', {}, 'Lap'));
}

export function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = res; s.onerror = rej;
    document.head.append(s);
  });
}

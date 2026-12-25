// turn.js: keeps the phone controls sideways, however the phone or the browser turns.
//
// A page can only stop the browser turning on some phones (Android, in full
// screen), so that is asked for, but never relied on. The controls are drawn on
// a sheet that this file turns against the browser: when the browser stands
// upright, the sheet lies on its side. `held` is the way up the player holds the
// phone, as a screen angle: 90 has the top of the phone on the left, 270 on the
// right. In a race it is frozen, and then nothing moves the controls.

const T = { frame: null, sheet: null, changed: null, seen: null, by: 0, held: 90, known: false, frozen: false, timer: 0, flips: 0 };
const mod = (a) => ((a % 360) + 360) % 360;
const touch = () => matchMedia('(any-pointer: coarse)').matches;

// Which way the browser has turned the page. window.orientation comes first:
// iOS 16.4 gives screen.orientation.angle the wrong way round.
const screenAngle = () => mod(window.orientation ?? screen.orientation?.angle ?? 0);

export const turnedBy = () => T.by;
// The way up the controls are, on the phone itself. For reading the tilt.
export const sheetAngle = () => screenAngle() + T.by;
// How far along the controls a touch is, from their own left to right.
export const along = (e) => (T.by === 90 ? e.clientY : T.by === 180 ? -e.clientX : T.by === 270 ? -e.clientY : e.clientX);

// Lay `sheet` over `frame`, which fills the window. `changed` runs after every turn.
export function lay(frame, sheet, changed) {
  T.seen?.disconnect();
  Object.assign(T, { frame, sheet, changed, frozen: false });
  T.seen = new ResizeObserver(place);
  T.seen.observe(frame);
  place();
}

function place() {
  if (!T.frame?.isConnected) return;
  const w = T.frame.clientWidth, h = T.frame.clientHeight, tall = h > w;
  if (!w || !h) return;
  const free = !T.frozen || !T.known;
  let by = mod(T.held - screenAngle());
  if (!tall && free) by = 0; // the browser has it the right way up already
  // Mid-turn the angle and the window can disagree for a moment, and a split
  // screen can be any shape. Wider than tall matters most.
  if ((by % 180 === 90) !== tall) by = (T.by % 180 === 90) === tall ? T.by : tall ? 90 : 0;
  if (tall && !touch()) by = 0; // a narrow window on a computer
  const side = by % 180 === 90, s = T.sheet;
  s.style.width = (side ? h : w) + 'px';
  s.style.height = (side ? w : h) + 'px';
  s.style.transform = by === 90 ? `translateX(${w}px) rotate(90deg)` : by === 180 ? `translate(${w}px, ${h}px) rotate(180deg)`
    : by === 270 ? `translateY(${h}px) rotate(-90deg)` : '';
  s.dataset.by = by;
  s.classList.toggle('short', (side ? w : h) <= 460);
  s.classList.toggle('narrow', (side ? h : w) < 600);
  s.classList.toggle('tall', !side && tall);
  T.by = by;
  clearTimeout(T.timer);
  if (!tall && free) T.timer = setTimeout(learn, 300);
  T.changed?.();
}

// The browser stands sideways and has settled, so this is how the phone is held.
function learn() {
  if (!T.frame?.isConnected || T.frame.clientHeight > T.frame.clientWidth) return;
  T.held = screenAngle(); T.known = true;
  if (T.frozen) lock();
}

// Hold everything still for a race, or let the controls follow the player again.
export function freeze(on) {
  if (on === T.frozen) return;
  if (on && T.timer) { clearTimeout(T.timer); learn(); }
  T.frozen = on;
  lock();
  place();
}

// Ask the browser to stay sideways. Works in full screen on Android; anywhere
// else it is refused, and the sheet does the work.
export function lock() {
  const o = screen.orientation;
  if (!o?.lock || !document.fullscreenElement) return;
  o.lock(T.frozen && o.type.startsWith('landscape') ? o.type : 'landscape').catch(() => { /* not on this phone */ });
}

// With rotation lock on, the browser never says which way round the phone is
// held, but gravity does. `y` is how much of it says the controls are upright.
export function gravity(y) {
  if (T.by % 180 !== 90 || (T.frozen && T.known)) { T.flips = 0; return; }
  if (Math.abs(y) < 6) return;
  if (y > 0) { T.flips = 0; T.known = true; return; }
  T.flips ||= performance.now();
  if (performance.now() - T.flips < 600) return;
  T.flips = 0; T.held = mod(T.held + 180); T.known = true;
  place();
}

for (const [on, what] of [[window, 'resize'], [window, 'orientationchange'], [screen.orientation, 'change']]) on?.addEventListener?.(what, place);

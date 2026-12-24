// Village controls: keyboard (WASD / arrows, E / Enter / Space, Escape), a virtual joystick on touch
// screens and tap-to-move. Output is in screen space: x right, z toward the screen bottom; the caller
// rotates it into world space. The page keeps scrolling normally once the game is out of focus or view.

const DEAD_ZONE = 0.12;
const TAP_MAX_MOVE = 8; // px
const TAP_MAX_MS = 400;
const JOY_BASE = 132; // px
const JOY_KNOB = 56; // px
const COBALT = '#1d4ed8'; // --accent-cobalt in src/styles/main.css

/** Movement keys (KeyboardEvent.code) and the screen-space direction each one adds. */
export const MOVE_KEYS = {
  KeyW: { x: 0, z: -1 },
  ArrowUp: { x: 0, z: -1 },
  KeyS: { x: 0, z: 1 },
  ArrowDown: { x: 0, z: 1 },
  KeyA: { x: -1, z: 0 },
  ArrowLeft: { x: -1, z: 0 },
  KeyD: { x: 1, z: 0 },
  ArrowRight: { x: 1, z: 0 },
};
const INTERACT_KEYS = new Set(['KeyE', 'Enter', 'NumpadEnter']);
const RUN_KEYS = new Set(['ShiftLeft', 'ShiftRight']);
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

/**
 * Screen-space vector from the held movement keys, normalised so diagonals are not faster.
 * @param {Iterable<string>} codes held KeyboardEvent.code values
 * @returns {{x: number, z: number}}
 */
export function keyboardVector(codes) {
  let x = 0;
  let z = 0;
  const seen = new Set();
  for (const code of codes) {
    const d = MOVE_KEYS[code];
    if (!d) continue;
    const key = `${d.x},${d.z}`; // W and ArrowUp together still count once
    if (seen.has(key)) continue;
    seen.add(key);
    x += d.x;
    z += d.z;
  }
  const len = Math.hypot(x, z);
  return len > 0 ? { x: x / len, z: z / len } : { x: 0, z: 0 };
}

/**
 * Joystick output from the knob offset: dead zone, rescaled so the output still reaches 1, length <= 1.
 * @param {number} dx offset right in px
 * @param {number} dy offset down in px
 * @param {number} radius px offset that means full deflection
 * @param {number} [deadZone=0.12]
 * @returns {{x: number, z: number}}
 */
export function joystickVector(dx, dy, radius, deadZone = DEAD_ZONE) {
  const len = Math.hypot(dx, dy) / radius;
  if (len <= deadZone || !Number.isFinite(len)) return { x: 0, z: 0 };
  const out = Math.min(1, (len - deadZone) / (1 - deadZone));
  const k = out / len / radius;
  return { x: dx * k, z: dy * k };
}

/**
 * Sum two screen-space vectors and clamp the result to length 1.
 * @param {{x: number, z: number}} a
 * @param {{x: number, z: number}} b
 * @returns {{x: number, z: number}}
 */
export function combineVectors(a, b) {
  const x = a.x + b.x;
  const z = a.z + b.z;
  const len = Math.hypot(x, z);
  return len > 1 ? { x: x / len, z: z / len } : { x, z };
}

/**
 * Whether a pointer press counts as a tap (short and nearly still).
 * @param {{x: number, y: number, time: number, maxMove?: number}} down press position, time in ms and the
 *   largest distance (px) it has moved from the press so far
 * @param {{x: number, y: number, time: number}} up release position and time in ms
 * @param {{maxMove?: number, maxMs?: number}} [limits]
 * @returns {boolean}
 */
export function isTap(down, up, { maxMove = TAP_MAX_MOVE, maxMs = TAP_MAX_MS } = {}) {
  const moved = Math.max(down.maxMove || 0, Math.hypot(up.x - down.x, up.y - down.y));
  const dt = up.time - down.time;
  return moved < maxMove && dt >= 0 && dt < maxMs;
}

/**
 * Whether a key event comes from a place where typing should win over the game.
 * @param {KeyboardEvent} e
 * @returns {boolean}
 */
export function isTypingTarget(e) {
  const el = e.target;
  if (!el || typeof el !== 'object') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/**
 * @typedef {object} Controls
 * @property {() => {x: number, z: number}} moveVector screen-space movement: x right, z toward the screen
 *   bottom, length <= 1
 * @property {() => boolean} active true while any movement input (key or joystick) is held
 * @property {() => void} dispose removes every listener and the joystick element
 */

/**
 * Create the village input handler.
 * @param {object} opts
 * @param {HTMLElement} opts.container overlay for the touch UI (the joystick is appended here)
 * @param {HTMLCanvasElement} opts.canvas the game canvas (the caller sets touch-action: pan-y on it)
 * @param {() => void} [opts.onInteract] E, Enter or Space
 * @param {() => void} [opts.onEscape] Escape
 * @param {(clientX: number, clientY: number) => void} [opts.onTap] short, still tap or click on the canvas
 * @returns {Controls}
 */
export function createControls({ container, canvas, onInteract, onEscape, onTap, onStart, onJump }) {
  let playing = false;
  const held = new Set();
  let engaged = false; // pointer or focus is on the game: arrows / space may be swallowed
  let inView = true;
  let joy = { x: 0, z: 0 };
  const cleanups = [];
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };
  const inGame = (node) => !!node && (canvas?.contains(node) || container?.contains(node));
  const releaseAll = () => {
    held.clear();
  };
  const disengage = () => {
    engaged = false;
  };

  // --- engagement -------------------------------------------------------------------------------------
  const engage = () => {
    engaged = true;
  };
  for (const el of [canvas, container]) {
    if (!el) continue;
    on(el, 'pointerdown', engage);
    on(el, 'focusin', engage);
  }
  on(document, 'pointerdown', (e) => {
    if (!inGame(e.target)) disengage();
  });
  on(document, 'focusin', (e) => {
    if (!inGame(e.target)) disengage();
  });
  on(window, 'blur', () => {
    disengage();
    releaseAll();
  });
  on(document, 'visibilitychange', () => {
    if (document.hidden) releaseAll();
  });

  let observer = null;
  if (canvas && typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          inView = entry.isIntersecting && entry.intersectionRatio >= 0.25;
          if (!inView) {
            disengage();
            releaseAll();
          }
        }
      },
      { threshold: [0, 0.25, 0.5] },
    );
    observer.observe(canvas);
  }

  // --- keyboard ---------------------------------------------------------------------------------------
  const isOutsideControl = (el) => {
    if (!el || inGame(el) || !el.closest) return false;
    return !!el.closest('button, a[href], summary, [role="button"], [role="link"], [role="menuitem"]');
  };

  on(window, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e)) return;
    const code = e.code;
    if (code === 'Escape') {
      if (onEscape) onEscape();
      return;
    }
    if (RUN_KEYS.has(code)) {
      held.add(code);
      return;
    }
    if (code === 'Space') {
      // Space jumps while the game has the focus (or play mode is on); otherwise it pages the site down
      if (!inView || isOutsideControl(e.target) || (!engaged && !playing)) return;
      e.preventDefault();
      if (!e.repeat) onJump?.();
      return;
    }
    if (MOVE_KEYS[code]) {
      if (!inView || isOutsideControl(e.target)) return;
      held.add(code);
      if (engaged && SCROLL_KEYS.has(code)) e.preventDefault();
      return;
    }
    if (INTERACT_KEYS.has(code)) {
      if (!inView || isOutsideControl(e.target)) return; // let a focused page button or link act
      // Space / Enter only act while the game is engaged, so paging down with Space opens nothing.
      if (!engaged && !playing && code !== 'KeyE') return;
      if (SCROLL_KEYS.has(code)) e.preventDefault();
      if (e.repeat) return;
      if (onInteract) onInteract();
    }
  });
  on(window, 'keyup', (e) => {
    held.delete(e.code);
  });

  // --- joystick ---------------------------------------------------------------------------------------
  let joyEl = null;
  let knobEl = null;
  let joyPointer = null;
  const coarse = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
  const radius = (JOY_BASE - JOY_KNOB) / 2 + 10;

  const setKnob = (dx, dy) => {
    if (knobEl) knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const resetJoy = () => {
    joyPointer = null;
    joy = { x: 0, z: 0 };
    setKnob(0, 0);
  };
  // the stick's centre: where the thumb first landed (floating stick in play mode) or the base's centre
  let origin = { x: 0, y: 0 };
  const placeBase = (clientX, clientY) => {
    if (!joyEl || !container) return;
    const c = container.getBoundingClientRect();
    joyEl.style.left = `${clientX - c.left - JOY_BASE / 2}px`;
    joyEl.style.top = `${clientY - c.top - JOY_BASE / 2}px`;
    joyEl.style.bottom = 'auto';
  };
  const homeBase = () => {
    if (!joyEl) return;
    joyEl.style.left = 'calc(18px + env(safe-area-inset-left, 0px))';
    joyEl.style.top = 'auto';
    joyEl.style.bottom = 'calc(18px + env(safe-area-inset-bottom, 0px))';
  };
  const joyMove = (e) => {
    if (e.pointerId !== joyPointer || !joyEl) return;
    let dx = e.clientX - origin.x;
    let dy = e.clientY - origin.y;
    const len = Math.hypot(dx, dy);
    if (len > radius) {
      dx = (dx / len) * radius;
      dy = (dy / len) * radius;
    }
    setKnob(dx, dy);
    joy = joystickVector(dx, dy, radius);
  };
  const joyDown = (e) => {
    if (joyPointer !== null) return;
    e.preventDefault();
    e.stopPropagation();
    engage();
    if (!playing) onStart?.();
    const target = e.currentTarget;
    joyPointer = e.pointerId;
    try {
      target.setPointerCapture(e.pointerId);
    } catch (_) {
      /* capture is best effort */
    }
    if (target === zoneEl) {
      // floating stick: it appears under the thumb, wherever it lands on the left side
      placeBase(e.clientX, e.clientY);
      origin = { x: e.clientX, y: e.clientY };
    } else {
      const r = joyEl.getBoundingClientRect();
      origin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    joyMove(e);
  };
  const joyUp = (e) => {
    if (e.pointerId === joyPointer) {
      resetJoy();
      homeBase();
    }
  };
  // play mode: the left part of the screen is the stick zone (no page scroll there)
  let zoneEl = null;
  let jumpEl = null;
  const onJumpDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    onJump?.();
  };
  const syncZone = () => {
    if (zoneEl) zoneEl.style.pointerEvents = playing ? 'auto' : 'none';
    if (jumpEl) jumpEl.style.display = playing ? 'flex' : 'none';
  };

  const showJoystick = () => {
    if (joyEl || !container) return;
    joyEl = document.createElement('div');
    joyEl.className = 'village-joystick';
    joyEl.setAttribute('aria-hidden', 'true');
    Object.assign(joyEl.style, {
      position: 'absolute',
      left: 'calc(18px + env(safe-area-inset-left, 0px))',
      bottom: 'calc(18px + env(safe-area-inset-bottom, 0px))',
      width: `${JOY_BASE}px`,
      height: `${JOY_BASE}px`,
      borderRadius: '50%',
      background: 'rgba(255, 255, 255, 0.28)',
      border: '2px solid rgba(255, 255, 255, 0.6)',
      boxShadow: '0 4px 14px rgba(15, 23, 42, 0.18)',
      touchAction: 'none',
      pointerEvents: 'auto',
      userSelect: 'none',
      webkitUserSelect: 'none',
      webkitTapHighlightColor: 'transparent',
      zIndex: '2',
    });
    knobEl = document.createElement('div');
    Object.assign(knobEl.style, {
      position: 'absolute',
      left: `${(JOY_BASE - JOY_KNOB) / 2 - 2}px`,
      top: `${(JOY_BASE - JOY_KNOB) / 2 - 2}px`,
      width: `${JOY_KNOB}px`,
      height: `${JOY_KNOB}px`,
      borderRadius: '50%',
      background: COBALT,
      opacity: '0.9',
      boxShadow: '0 2px 8px rgba(29, 78, 216, 0.45)',
      pointerEvents: 'none',
      willChange: 'transform',
    });
    joyEl.appendChild(knobEl);
    zoneEl = document.createElement('div');
    zoneEl.className = 'village-stick-zone';
    zoneEl.setAttribute('aria-hidden', 'true');
    Object.assign(zoneEl.style, {
      position: 'absolute',
      left: '0',
      bottom: '0',
      width: '46%',
      height: '62%',
      touchAction: 'none',
      zIndex: '1',
    });
    for (const el of [joyEl, zoneEl]) {
      el.addEventListener('pointerdown', joyDown);
      el.addEventListener('pointermove', joyMove);
      el.addEventListener('pointerup', joyUp);
      el.addEventListener('pointercancel', joyUp);
      el.addEventListener('lostpointercapture', joyUp);
    }
    container.appendChild(zoneEl);
    container.appendChild(joyEl);
    jumpEl = document.createElement('button');
    jumpEl.type = 'button';
    jumpEl.className = 'village-jump';
    jumpEl.setAttribute('aria-label', 'Jump');
    jumpEl.textContent = '⤒';
    Object.assign(jumpEl.style, {
      position: 'absolute',
      right: 'calc(22px + env(safe-area-inset-right, 0px))',
      bottom: 'calc(34px + env(safe-area-inset-bottom, 0px))',
      width: '68px',
      height: '68px',
      borderRadius: '50%',
      border: '2px solid rgba(255, 255, 255, 0.75)',
      background: 'rgba(29, 78, 216, 0.82)',
      color: '#fff',
      fontSize: '30px',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      touchAction: 'none',
      pointerEvents: 'auto',
      zIndex: '3',
      boxShadow: '0 4px 14px rgba(15, 23, 42, 0.25)',
    });
    jumpEl.addEventListener('pointerdown', onJumpDown);
    container.appendChild(jumpEl);
    syncZone();
  };
  const hideJoystick = () => {
    if (!joyEl) return;
    for (const el of [joyEl, zoneEl]) {
      if (!el) continue;
      el.removeEventListener('pointerdown', joyDown);
      el.removeEventListener('pointermove', joyMove);
      el.removeEventListener('pointerup', joyUp);
      el.removeEventListener('pointercancel', joyUp);
      el.removeEventListener('lostpointercapture', joyUp);
      el.remove();
    }
    if (jumpEl) {
      jumpEl.removeEventListener('pointerdown', onJumpDown);
      jumpEl.remove();
    }
    jumpEl = null;
    joyEl = null;
    zoneEl = null;
    knobEl = null;
    resetJoy();
  };
  const syncJoystick = () => {
    if (coarse?.matches) showJoystick();
    else hideJoystick();
  };
  syncJoystick();
  if (coarse) on(coarse, 'change', syncJoystick);

  // --- tap / click to move ----------------------------------------------------------------------------
  let press = null;
  if (canvas) {
    on(canvas, 'pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) {
        press = null;
        return;
      }
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, time: performance.now(), maxMove: 0 };
    });
    on(canvas, 'pointermove', (e) => {
      if (!press || e.pointerId !== press.id) return;
      press.maxMove = Math.max(press.maxMove, Math.hypot(e.clientX - press.x, e.clientY - press.y));
    });
    on(canvas, 'pointerup', (e) => {
      if (!press || e.pointerId !== press.id) return;
      const down = press;
      press = null;
      if (onTap && isTap(down, { x: e.clientX, y: e.clientY, time: performance.now() })) {
        onTap(e.clientX, e.clientY);
      }
    });
    on(canvas, 'pointercancel', () => {
      press = null; // the browser took the gesture (vertical page scroll)
    });
  }

  let disposed = false;
  return {
    moveVector() {
      return combineVectors(keyboardVector(held), joy);
    },
    /** Play mode on or off: turns the floating stick zone on the left of the screen on or off. */
    setPlaying(v) {
      playing = Boolean(v);
      syncZone();
      if (!playing) {
        resetJoy();
        homeBase();
      }
    },
    /** Run: Shift held, or the stick pushed out to its rim. */
    running() {
      if (held.has('ShiftLeft') || held.has('ShiftRight')) return true;
      return Math.hypot(joy.x, joy.z) > 0.93;
    },
    active() {
      if (joy.x !== 0 || joy.z !== 0) return true;
      for (const code of held) if (MOVE_KEYS[code]) return true;
      return false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      if (observer) observer.disconnect();
      hideJoystick();
      releaseAll();
    },
  };
}

// Mascot sprite component. No dependencies. Pair with mascot.css.
// Usage: const m = mountMascot(el, { pose: 'front', size: 'md', greeting: 'Hai!' });
//        m.walkTo(400); m.setPose('back'); m.say('Halo'); m.hop(); m.emote('!'); m.destroy();
// Static markup (hero, contact) can be adopted: mountMascot(rootEl, { adopt: true, size: 330 }).

const POSES = {
  front: { w: 109, h: 320 },
  'three-quarter': { w: 104, h: 320 },
  back: { w: 109, h: 320 },
};
const HEIGHTS = [320, 640, 960];
const SIZES = { sm: 160, md: 240, lg: 360 }; // rendered CSS height in px
const DEFAULT_BASE = '/mascot/'; // served from public/mascot/

function widthAt(pose, h) {
  return Math.round((POSES[pose].w * h) / POSES[pose].h);
}

function buildPicture(pose, base, alt, px, lazy = true) {
  const pic = document.createElement('picture');
  for (const [type, ext] of [['image/avif', 'avif'], ['image/webp', 'webp']]) {
    const s = document.createElement('source');
    s.type = type;
    s.srcset = HEIGHTS.map((h) => `${base}${pose}-${h}.${ext} ${widthAt(pose, h)}w`).join(', ');
    s.sizes = `${widthAt(pose, px)}px`;
    pic.appendChild(s);
  }
  const img = document.createElement('img');
  img.className = 'mascot__img';
  img.src = `${base}${pose}-640.webp`;
  img.width = widthAt(pose, px);
  img.height = px;
  img.alt = alt;
  img.decoding = 'async';
  if (lazy) img.loading = 'lazy';
  img.fetchPriority = 'low';
  img.draggable = false;
  pic.appendChild(img);
  return pic;
}

/** Static picture markup (no JS instance), for server-rendered-style presenters. */
export function pictureHTML(pose, px, { alt = '', lazy = true } = {}) {
  return buildPicture(pose, DEFAULT_BASE, alt, px, lazy).outerHTML;
}

export function mountMascot(container, opts = {}) {
  const {
    pose = 'front',
    size = 'md',
    greeting,
    alt = "Abdus Salim's anime mascot",
    base = DEFAULT_BASE,
    speed = 140, // px per second while walking
    adopt = false, // container is already a .mascot root from the HTML
    preload: preloadPoses = Object.keys(POSES), // poses to warm up on idle (never the current one)
  } = opts;
  const px = typeof size === 'number' ? size : SIZES[size] || SIZES.md;
  const baseUrl = base.endsWith('/') ? base : base + '/';

  let root = container;
  if (!adopt) {
    root = document.createElement('div');
    root.className = 'mascot';
    root.style.setProperty('--mascot-h', px + 'px');
    root.innerHTML =
      '<div class="mascot__walker"><div class="mascot__bubble" role="status" hidden></div><div class="mascot__emote" aria-hidden="true"></div>' +
      '<div class="mascot__flip"><div class="mascot__bob"><div class="mascot__breath"></div></div></div></div>';
    container.appendChild(root);
  }

  const walker = root.querySelector('.mascot__walker');
  const flip = root.querySelector('.mascot__flip');
  const breath = root.querySelector('.mascot__breath');
  const bubble = root.querySelector('.mascot__bubble');
  const emoteEl = root.querySelector('.mascot__emote');
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let current = adopt ? root.dataset.pose || 'front' : null;
  let x = 0;
  let facing = 1; // 1 = right, -1 = left
  let bubbleTimer = 0;
  let walkDone = null;

  const mount = (name) => {
    const pic = buildPicture(name, baseUrl, alt, px);
    breath.replaceChildren(pic);
    current = name;
    root.dataset.pose = name;
  };
  if (!adopt) mount(pose in POSES ? pose : 'front');

  function preload(name) {
    for (const h of [640]) {
      const i = new Image();
      i.src = `${baseUrl}${name}-${h}.webp`;
    }
  }
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  idle(() => preloadPoses.forEach((n) => n !== current && POSES[n] && preload(n)));

  let wanted = current;
  async function setPose(name) {
    if (!POSES[name]) return;
    wanted = name; // latest request wins if decodes finish out of order
    if (name === current) return;
    const pic = buildPicture(name, baseUrl, alt, px);
    const img = pic.querySelector('img');
    img.loading = 'eager'; // detached lazy images never load, so decode() would hang
    try { await Promise.race([img.decode(), new Promise((r) => setTimeout(r, 400))]); } catch (_) { /* swap anyway */ }
    if (wanted !== name) return;
    breath.replaceChildren(pic);
    current = name;
    root.dataset.pose = name;
  }

  function say(text, { duration = 0 } = {}) {
    clearTimeout(bubbleTimer);
    if (!text) { bubble.hidden = true; return; }
    bubble.textContent = text;
    bubble.hidden = false;
    if (duration) bubbleTimer = setTimeout(() => { bubble.hidden = true; }, duration);
  }
  if (greeting) say(greeting);

  function setFacing(dir) {
    facing = dir;
    flip.style.transform = dir < 0 ? 'scaleX(-1)' : '';
  }

  // Walk to horizontal offset x (px, relative to container left). Resolves when arrived.
  // { into: true } shows the back pose (walking away into the scene) instead of three-quarter.
  function walkTo(target, { into = false, maxDuration = Infinity } = {}) {
    if (!walker) return Promise.resolve();
    const dist = Math.abs(target - x);
    if (!dist) return Promise.resolve();
    if (walkDone) walkDone(); // supersede previous walk
    setFacing(target > x ? 1 : -1);
    const dur = Math.min(maxDuration, Math.max(0.2, dist / speed));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.classList.add('is-walking');
    setPose(into ? 'back' : 'three-quarter');
    walker.style.transitionDuration = reduced ? '0s' : dur + 's';
    flip.style.setProperty('--mascot-step', Math.min(0.5, Math.max(0.3, 40 / speed)) + 's');
    walker.style.transform = `translateX(${target}px)`;
    x = target;
    return new Promise((resolve) => {
      const finish = () => {
        walker.removeEventListener('transitionend', onEnd);
        clearTimeout(t);
        walkDone = null;
        root.classList.remove('is-walking');
        setFacing(1);
        setPose('front');
        resolve();
      };
      const onEnd = (e) => { if (e.target === walker && e.propertyName === 'transform') finish(); };
      const t = setTimeout(finish, (reduced ? 0 : dur) * 1000 + 120);
      walker.addEventListener('transitionend', onEnd);
      walkDone = finish;
    });
  }

  // Little reactions. CSS (mascot.css) turns them off for reduced motion and the low tier; the state change stays.
  let fxTimer = 0;
  function fx(cls, ms) {
    root.classList.remove('is-hop', 'is-tilt');
    void root.offsetWidth; // restart the animation if it is already running
    root.classList.add(cls);
    clearTimeout(fxTimer);
    fxTimer = setTimeout(() => root.classList.remove(cls), ms);
  }
  const hop = () => fx('is-hop', 650);
  const tilt = () => fx('is-tilt', 900);
  let emoteTimer = 0;
  function emote(mark, ms = 1400) {
    if (!emoteEl) return;
    clearTimeout(emoteTimer);
    emoteEl.textContent = mark || '';
    emoteEl.classList.toggle('is-on', !!mark);
    if (mark && ms) emoteTimer = setTimeout(() => emoteEl.classList.remove('is-on'), ms);
  }
  // Show the three-quarter pose for a moment (as if turning to look), optionally mirrored, then face front again.
  let turnTimer = 0;
  function turn({ ms = 1400, mirror = false } = {}) {
    clearTimeout(turnTimer);
    setPose('three-quarter');
    if (flip) flip.style.transform = mirror ? 'scaleX(-1)' : '';
    turnTimer = setTimeout(() => {
      setPose('front');
      if (flip && !walkDone) flip.style.transform = '';
    }, reducedMotion() ? Math.min(ms, 900) : ms);
  }

  return {
    el: root,
    setPose,
    walkTo,
    say,
    hop,
    tilt,
    emote,
    turn,
    get pose() { return current; },
    get x() { return x; },
    destroy() { clearTimeout(bubbleTimer); clearTimeout(fxTimer); clearTimeout(emoteTimer); clearTimeout(turnTimer); root.remove(); },
  };
}

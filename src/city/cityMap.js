// Project map UI: pins, tooltip, chips, selection flow (camera fly, mascot walk, case modal).
// The Three.js scene is imported lazily; the poster + pins work without it (low tier).
import cityMap from '../data/cityMap.json';

const LED = { live: 'emerald', development: 'amber', frozen: 'slate' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

export function initCityMap({ projects, t, loc, openCase, getMascot, getDeviceTier, probeDeviceTier, getRenderQuality }) {
  const shell = $('rig-shell');
  const viewport = $('rig-viewport');
  const host = $('rig-canvas-host');
  if (!shell || !viewport || !host) return null;
  const fallback = $('rig-fallback');
  const loadBtn = $('rig-load3d');
  const tip = $('rig-tooltip');
  const tipTitle = $('rig-tooltip-title');
  const tipMeta = $('rig-tooltip-meta');
  const tipCta = $('rig-tooltip-cta');
  const moodBtn = $('rig-mood-toggle');
  const resetBtn = $('rig-reset');
  const mascotHost = $('hero-mascot');
  const chips = [...document.querySelectorAll('.city-chip')];
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const bySlug = new Map(projects.map((p) => [p.slug, p]));
  const mobileMq = window.matchMedia('(max-width: 720px)');
const slugs = Object.keys(cityMap.desktop.pins).filter((s) => bySlug.has(s));
  const pinPos = new Map();
  let city = null;
  let cityPromise = null;
  let live = false;
  let active = null;
  let busy = false;
  const hot = { chip: null, canvas: null, pin: null };

  // ---------------------------------------------------------------- pins
  const layer = document.createElement('div');
  layer.className = 'city-pins';
  layer.id = 'city-pins';
  viewport.appendChild(layer);
  const pins = new Map();
  const statusText = (p) => (p.status ? t(`status.${p.status}`) : p.category ? t(`category.${p.category}`) : '');
  const pinLabel = (p) => `${p.name}${statusText(p) ? ', ' + statusText(p) : ''}. ${t('rig.open')}`;
  for (const slug of slugs) {
    const p = bySlug.get(slug);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'city-pin';
    b.dataset.project = slug;
    b.tabIndex = -1; // keyboard users use the chips below
    b.setAttribute('aria-label', pinLabel(p));
    b.innerHTML = `<span class="city-pin__label"><i class="city-pin__dot station-led-${LED[p.status] || 'cobalt'}" aria-hidden="true"></i>${p.name.replace(' Research', '').replace(' PAI Kapuas', '')}</span><span class="city-pin__hit" aria-hidden="true"></span>`;
    layer.appendChild(b);
    pins.set(slug, b);
    b.addEventListener('click', () => select(slug));
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hot.pin = slug; refresh(); } });
    b.addEventListener('pointerleave', () => { if (hot.pin === slug) { hot.pin = null; refresh(); } });
    b.addEventListener('focus', () => { hot.pin = slug; refresh(); });
    b.addEventListener('blur', () => { if (hot.pin === slug) { hot.pin = null; refresh(); } });
  }

  function staticPositions() {
    const W = viewport.clientWidth;
    const H = viewport.clientHeight;
    if (!W || !H) return;
    const set = mobileMq.matches ? cityMap.mobile : cityMap.desktop;
    const A = set.aspect;
    const iw = Math.max(W, H * A);
    const ih = Math.max(H, W / A);
    const x0 = (W - iw) / 2;
    const y0 = (H - ih) / 2;
    for (const slug of slugs) {
      const [px, py] = set.pins[slug];
      pinPos.set(slug, { x: x0 + px * iw, y: y0 + py * ih, visible: true });
    }
  }
  function placePins() {
    const W = viewport.clientWidth;
    const H = viewport.clientHeight;
    layer.classList.toggle('is-wide', W >= 520);
    for (const [slug, b] of pins) {
      const pos = pinPos.get(slug);
      if (!pos) continue;
      const x = Math.min(Math.max(pos.x, 22), W - 22);
      const y = Math.min(Math.max(pos.y, 22), H - 22);
      b.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      b.hidden = !pos.visible;
    }
  }
  staticPositions();
  placePins();
  new ResizeObserver(() => {
    if (!live) staticPositions();
    placePins();
    positionTip();
  }).observe(viewport);

  // ---------------------------------------------------------------- highlight + tooltip
  let tipSlug = null;
  function positionTip() {
    if (!tipSlug || tip.hidden) return;
    const pos = pinPos.get(tipSlug);
    if (!pos) return;
    const W = viewport.clientWidth;
    const H = viewport.clientHeight;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const x = Math.min(Math.max(pos.x - w / 2, 8), Math.max(8, W - w - 8));
    let y = pos.y - h - 30;
    if (y < 8) y = Math.min(pos.y + 26, H - h - 8);
    tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }
  function showTip(slug) {
    const p = bySlug.get(slug);
    tipSlug = slug;
    tipTitle.textContent = p.name;
    tipMeta.textContent = loc(p.role);
    tipCta.textContent = `${statusText(p) ? statusText(p) + ' · ' : ''}${t('rig.open')} →`;
    tip.hidden = false;
    positionTip();
  }
  function refresh() {
    const slug = hot.chip || hot.canvas || hot.pin || active;
    for (const [s, b] of pins) b.classList.toggle('is-hot', s === slug);
    chips.forEach((c) => c.classList.toggle('is-active', c.dataset.project === slug));
    city?.highlight(slug);
    if (slug && !busyModal) showTip(slug);
    else { tipSlug = null; tip.hidden = true; }
  }
  let busyModal = false;

  // ---------------------------------------------------------------- mascot guide
  function walkMascot(slug) {
    const m = getMascot();
    const pos = pinPos.get(slug);
    if (!m || !pos || !mascotHost || getDeviceTier() === 'low') return Promise.resolve();
    const vr = viewport.getBoundingClientRect();
    const hr = mascotHost.getBoundingClientRect();
    const mw = mascotHost.querySelector('.mascot__img')?.offsetWidth || 50;
    const off = hr.left - vr.left;
    const x = Math.min(Math.max(pos.x - off - mw / 2, 6 - off), viewport.clientWidth - mw - 6 - off);
    return m.walkTo(x, { maxDuration: 0.8 });
  }

  // ---------------------------------------------------------------- selection
  async function select(slug) {
    if (busy || !bySlug.has(slug)) return;
    busy = true;
    active = slug;
    refresh();
    try {
      if (city) {
        const jobs = [city.focusProject(slug)];
        if (!reduced()) jobs.push(walkMascot(slug));
        await Promise.race([Promise.all(jobs), wait(1100)]);
      } else if (getDeviceTier() !== 'low') {
        loadCity();
      }
    } finally {
      busy = false;
    }
    busyModal = true;
    refresh();
    openCase(slug);
  }
  function onModalClosed() {
    busyModal = false;
    active = null;
    refresh();
    city?.returnView();
    const m = getMascot();
    if (m && m.x !== 0 && getDeviceTier() !== 'low' && !reduced()) m.walkTo(0, { maxDuration: 0.8 });
  }
  /** Modal shown from elsewhere (prev/next, hash): keep the map in sync. */
  function onCaseShown(slug) {
    if (active === slug) return;
    active = slug;
    busyModal = true;
    refresh();
    city?.focusProject(slug);
  }

  // ---------------------------------------------------------------- chips (roving tabindex toolbar)
  chips.forEach((c, i) => {
    c.tabIndex = i === 0 ? 0 : -1;
    const slug = c.dataset.project;
    c.addEventListener('click', () => select(slug));
    c.addEventListener('focus', () => {
      chips.forEach((o) => { o.tabIndex = o === c ? 0 : -1; });
      hot.chip = slug;
      refresh();
    });
    c.addEventListener('blur', () => { if (hot.chip === slug) { hot.chip = null; refresh(); } });
    c.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hot.chip = slug; refresh(); } });
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== c && hot.chip === slug) { hot.chip = null; refresh(); } });
    c.addEventListener('keydown', (e) => {
      const k = e.key;
      let n = -1;
      if (k === 'ArrowRight' || k === 'ArrowDown') n = (i + 1) % chips.length;
      else if (k === 'ArrowLeft' || k === 'ArrowUp') n = (i - 1 + chips.length) % chips.length;
      else if (k === 'Home') n = 0;
      else if (k === 'End') n = chips.length - 1;
      if (n < 0) return;
      e.preventDefault();
      chips[n].focus();
      chips[n].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  });

  // ---------------------------------------------------------------- lazy 3D (P1 deferral model)
  function loadCity() {
    if (cityPromise) return cityPromise;
    shell.classList.add('is-loading');
    if (loadBtn) loadBtn.hidden = true;
    cityPromise = import('../three/cityScene.js')
      .then(({ initCityScene }) =>
        initCityScene(host, {
          quality: getRenderQuality(probeDeviceTier()),
          onHover(slug) { hot.canvas = slug; refresh(); },
          onSelect: select,
          onModeChange(mode) { shell.dataset.mood = mode; updateMood(mode); },
          onAnchors(list) {
            live = true;
            for (const a of list) pinPos.set(a.slug, a);
            placePins();
            positionTip();
          },
        })
      )
      .then((c) => {
        city = c;
        if (c) {
          if (active) c.highlight(active);
          window.requestAnimationFrame(() => shell.classList.add('is-live'));
        } else if (fallback) fallback.hidden = false;
        return c;
      })
      .catch(() => {
        if (fallback) fallback.hidden = false;
        return null;
      })
      .finally(() => shell.classList.remove('is-loading'));
    return cityPromise;
  }
  const withCity = (fn) => (city ? fn(city) : loadCity().then((c) => c && fn(c)));

  function schedule() {
    const showLoadButton = () => { if (loadBtn && !cityPromise) loadBtn.hidden = false; };
    if (getDeviceTier() === 'low') { showLoadButton(); return; }
    const start = () => {
      if (probeDeviceTier() === 'low') showLoadButton();
      else loadCity();
    };
    ['pointerenter', 'pointerdown', 'focusin'].forEach((type) => shell.addEventListener(type, start, { once: true, passive: true }));
    ['scroll', 'wheel', 'pointermove', 'pointerdown', 'keydown', 'touchstart'].forEach((type) => window.addEventListener(type, start, { once: true, passive: true }));
    const afterLoad = new Promise((resolve) => {
      const idle = () => window.setTimeout(() => ('requestIdleCallback' in window ? window.requestIdleCallback(resolve, { timeout: 3000 }) : resolve()), 10000);
      if (document.readyState === 'complete') idle();
      else window.addEventListener('load', idle, { once: true });
    });
    const nearViewport = new Promise((resolve) => {
      if (!('IntersectionObserver' in window)) return resolve();
      const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); resolve(); } }, { rootMargin: '0px 0px 600px 0px' });
      io.observe(shell);
    });
    Promise.all([afterLoad, nearViewport]).then(start);
  }
  schedule();
  loadBtn?.addEventListener('click', loadCity);

  const moodLabel = $('rig-mood-label');
  function updateMood(mode = shell.dataset.mood || 'day') {
    const ops = mode === 'ops';
    moodBtn?.setAttribute('aria-pressed', String(ops));
    shell.dataset.mood = ops ? 'ops' : 'day';
    if (moodLabel) moodLabel.textContent = ops ? t('rig.modeDay') : t('rig.modeOps');
  }
  moodBtn?.addEventListener('click', () => withCity((c) => c.toggleMood()));
  resetBtn?.addEventListener('click', () => { active = null; hot.chip = hot.pin = hot.canvas = null; refresh(); city?.resetView(); });

  return {
    select,
    onModalClosed,
    onCaseShown,
    updateMood,
    refreshText() {
      for (const [slug, b] of pins) b.setAttribute('aria-label', pinLabel(bySlug.get(slug)));
      refresh();
    },
  };
}

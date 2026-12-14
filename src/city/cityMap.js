// Project map UI: pins, tooltip, chips, selection flow (parabolic mascot leap, landing ripple, camera fly, case modal).
// The Three.js scene is imported lazily; the poster + pins work without it (low tier).
import cityMap from '../data/cityMap.json';

const LED = { live: 'emerald', development: 'amber', frozen: 'slate' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (id) => document.getElementById(id);

export function initCityMap({ projects, t, loc, openCase, react, leapInto, leapBack, getDeviceTier, probeDeviceTier, getRenderQuality }) {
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
  const chips = [...document.querySelectorAll('.city-chip')];

  const bySlug = new Map(projects.map((p) => [p.slug, p]));
  const mobileMq = window.matchMedia('(max-width: 720px)');
  const slugs = Object.keys(cityMap.desktop.pins).filter((s) => bySlug.has(s));
  const pinPos = new Map();
  let city = null;
  let cityPromise = null;
  let live = false;
  let active = null;
  let lastLeapedSlug = null;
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
    b.tabIndex = -1;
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
  const ro = new ResizeObserver(() => {
    if (!live) staticPositions();
    placePins();
    positionTip();
  });
  ro.observe(viewport);

  function getClientPoint(slug) {
    const pos = pinPos.get(slug);
    if (!pos) return null;
    const rect = viewport.getBoundingClientRect();
    const x = Math.min(Math.max(pos.x, 22), rect.width - 22);
    const y = Math.min(Math.max(pos.y, 22), rect.height - 22);
    return { x: rect.left + x, y: rect.top + y, localX: x, localY: y };
  }

  function spawnLandingRipple(slug) {
    const pt = getClientPoint(slug);
    if (!pt) return;
    const ripple = document.createElement('span');
    ripple.className = 'city-landing-ripple';
    ripple.style.left = `${pt.localX.toFixed(1)}px`;
    ripple.style.top = `${pt.localY.toFixed(1)}px`;
    viewport.appendChild(ripple);
    window.setTimeout(() => ripple.remove(), 680);
  }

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

  // ---------------------------------------------------------------- selection (parabolic leap + camera fly + ripple)
  async function select(slug) {
    if (busy || !bySlug.has(slug)) return;
    busy = true;
    active = slug;
    lastLeapedSlug = slug;
    refresh();

    const targetPt = getClientPoint(slug);
    const onLand = () => {
      spawnLandingRipple(slug);
      city?.pulseLanding?.(slug);
    };

    const tasks = [];
    if (leapInto) {
      tasks.push(leapInto(slug, targetPt, onLand));
    } else {
      react?.(slug);
      onLand();
    }

    if (city) {
      tasks.push(Promise.race([city.focusProject(slug), wait(820)]));
    } else if (getDeviceTier() !== 'low') {
      loadCity();
    }

    try {
      await Promise.all(tasks);
      await wait(110); // brief beat to feel the landing impact before modal rises
    } finally {
      busy = false;
    }

    busyModal = true;
    refresh();
    openCase(slug);
  }

  function onModalClosed() {
    const returnSlug = lastLeapedSlug || active;
    busyModal = false;
    active = null;
    lastLeapedSlug = null;
    refresh();
    const fromPt = returnSlug ? getClientPoint(returnSlug) : null;
    city?.returnView();
    if (leapBack) {
      leapBack(fromPt);
    }
  }

  function onCaseShown(slug) {
    if (active === slug) return;
    active = slug;
    busyModal = true;
    refresh();
    city?.focusProject(slug);
  }

  const ac = new AbortController();
  const { signal } = ac;

  // ---------------------------------------------------------------- chips (roving tabindex toolbar)
  chips.forEach((c, i) => {
    c.tabIndex = i === 0 ? 0 : -1;
    const slug = c.dataset.project;
    c.addEventListener('click', () => select(slug), { signal });
    c.addEventListener('focus', () => {
      chips.forEach((o) => { o.tabIndex = o === c ? 0 : -1; });
      hot.chip = slug;
      refresh();
    }, { signal });
    c.addEventListener('blur', () => { if (hot.chip === slug) { hot.chip = null; refresh(); } }, { signal });
    c.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hot.chip = slug; refresh(); } }, { signal });
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== c && hot.chip === slug) { hot.chip = null; refresh(); } }, { signal });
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
    }, { signal });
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

  let destroyed = false;
  let scheduledCleanup = () => {};

  function schedule() {
    const showLoadButton = () => { if (loadBtn && !cityPromise && !destroyed) loadBtn.hidden = false; };
    if (getDeviceTier() === 'low') { showLoadButton(); return; }
    const start = () => {
      if (destroyed) return;
      if (probeDeviceTier() === 'low') showLoadButton();
      else loadCity();
    };
    const shellEvs = ['pointerenter', 'pointerdown', 'focusin'];
    const winEvs = ['scroll', 'wheel', 'pointermove', 'pointerdown', 'keydown', 'touchstart'];
    shellEvs.forEach((type) => shell.addEventListener(type, start, { once: true, passive: true }));
    winEvs.forEach((type) => window.addEventListener(type, start, { once: true, passive: true }));
    let idleTimer = 0;
    let io = null;
    const afterLoad = new Promise((resolve) => {
      const idle = () => {
        idleTimer = window.setTimeout(() => ('requestIdleCallback' in window ? window.requestIdleCallback(resolve, { timeout: 3000 }) : resolve()), 10000);
      };
      if (document.readyState === 'complete') idle();
      else window.addEventListener('load', idle, { once: true });
    });
    const nearViewport = new Promise((resolve) => {
      if (!('IntersectionObserver' in window)) return resolve();
      io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); resolve(); } }, { rootMargin: '0px 0px 600px 0px' });
      io.observe(shell);
    });
    Promise.all([afterLoad, nearViewport]).then(start);
    scheduledCleanup = () => {
      window.clearTimeout(idleTimer);
      io?.disconnect();
      shellEvs.forEach((type) => shell.removeEventListener(type, start));
      winEvs.forEach((type) => window.removeEventListener(type, start));
    };
  }
  loadBtn?.addEventListener('click', loadCity);
  schedule();

  // ---------------------------------------------------------------- controls + i18n
  function updateMood(mode = shell.dataset.mood || 'day') {
    if (!moodBtn) return;
    const isOps = mode === 'ops';
    moodBtn.setAttribute('aria-pressed', String(isOps));
    const lbl = $('rig-mood-label');
    if (lbl) lbl.textContent = isOps ? t('rig.modeDay') : t('rig.modeOps');
  }
  const onMoodClick = () => withCity((c) => c.toggleMood());
  const onResetClick = () => { active = null; refresh(); withCity((c) => c.resetView()); };
  moodBtn?.addEventListener('click', onMoodClick);
  resetBtn?.addEventListener('click', onResetClick);
  updateMood();

  function refreshI18n() {
    updateMood();
    for (const [slug, b] of pins) b.setAttribute('aria-label', pinLabel(bySlug.get(slug)));
    if (tipSlug && !tip.hidden) showTip(tipSlug);
  }

  function destroy() {
    destroyed = true;
    ac.abort();
    scheduledCleanup();
    ro.disconnect();
    loadBtn?.removeEventListener('click', loadCity);
    moodBtn?.removeEventListener('click', onMoodClick);
    resetBtn?.removeEventListener('click', onResetClick);
    layer.remove();
    city?.destroy?.();
    city = null;
    shell.classList.remove('is-live', 'is-loading');
  }

  return { onModalClosed, onCaseShown, updateMood: refreshI18n, destroy };
}

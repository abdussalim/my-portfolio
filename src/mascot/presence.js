// Mascot presence: hero greeter (with parabolic leap-into-city attraction), scroll companion, contact greeter.
// Loaded after window load + idle (see main.js) so it never competes with the LCP poster.
import { mountMascot } from './mascot.js';

const HIDE_KEY = 'mascot-guide-hidden';
const SECTIONS = ['works', 'experience']; // contact has its own mascot in the section
const store = {
  get() { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } },
  set() { try { localStorage.setItem(HIDE_KEY, '1'); } catch { /* storage blocked: hidden for this visit only */ } },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const easeInOut = (u) => (u < 0.5 ? 2 * u * u : 1 - ((-2 * u + 2) ** 2) / 2);

export function initPresence({ projects, t }) {
  const mobileMq = window.matchMedia('(max-width: 720px)');
  const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const nameOf = new Map(projects.map((p) => [p.slug, p.name]));
  const goLine = (slug) => t('mascot.go').replace('{name}', nameOf.get(slug) || '');

  // ---------------------------------------------------------------- hero + contact (markup already in the page)
  const adopt = (id, size, preload) => {
    const el = document.getElementById(id);
    return el ? { el, m: mountMascot(el, { adopt: true, size, alt: '', preload }) } : null;
  };
  const hero = adopt('hero-mascot', 340, ['three-quarter', 'back']);
  const contact = adopt('contact-mascot', 260, []);
  const vis = { hero: true, contact: false };
  let companionOn = false;
  let activeLeaper = null;
  let leapToken = 0;

  const observers = [];
  let greetTimer = 0;
  let heroFlipClick = null;

  if (hero) {
    const greet = () => { hero.m.hop(); hero.m.say(t('mascot.greeting'), { duration: 4500 }); };
    greetTimer = window.setTimeout(() => { hero.m.emote('!'); greet(); }, 700);
    heroFlipClick = greet;
    hero.el.querySelector('.mascot__flip')?.addEventListener('click', greet);
  }

  function clearLeaper() {
    if (activeLeaper) {
      activeLeaper.remove();
      activeLeaper = null;
    }
    hero?.el.classList.remove('is-crouching', 'is-leaping');
  }

  function canLeap() {
    if (!hero || !vis.hero) return false;
    if (reducedMq.matches) return false;
    const img = hero.el.querySelector('.mascot__img');
    if (!img) return false;
    const r = img.getBoundingClientRect();
    return r.width > 20 && r.height > 40 && r.bottom > 70 && r.top < window.innerHeight;
  }

  /**
   * Parabolic leap from the grounded hero mascot straight onto a building pin in the city map.
   * Calls `onLand()` right as he touches down on the target plot.
   */
  async function leapInto(slug, targetClient, onLand) {
    const token = ++leapToken;
    clearLeaper();

    if (!targetClient || !canLeap()) {
      react(slug);
      onLand?.();
      return;
    }

    const img = hero.el.querySelector('.mascot__img');
    const startRect = img.getBoundingClientRect();
    const sx = startRect.left + startRect.width * 0.5;
    const sy = startRect.top + startRect.height * 0.62;
    const tx = targetClient.x;
    const ty = targetClient.y;

    // Phase 1: anticipation crouch + quick callout facing the island
    hero.m.say(goLine(slug), { duration: 1500 });
    hero.m.emote('!', 750);
    hero.m.setPose('three-quarter');
    hero.el.classList.add('is-crouching');
    await wait(120);
    if (token !== leapToken) return;

    // Phase 2: spawn GPU-composited flying sprite on a quadratic Bézier arc into the city
    hero.el.classList.remove('is-crouching');
    hero.el.classList.add('is-leaping');

    const leaper = document.createElement('div');
    leaper.className = 'mascot-leaper';
    leaper.style.width = `${startRect.width}px`;
    leaper.style.height = `${startRect.height}px`;
    const flyImg = document.createElement('img');
    flyImg.src = '/mascot/three-quarter-640.webp';
    flyImg.alt = '';
    flyImg.decoding = 'sync';
    leaper.appendChild(flyImg);
    document.body.appendChild(leaper);
    activeLeaper = leaper;

    const dx = tx - sx;
    const dy = ty - sy;
    const dist = Math.hypot(dx, dy);
    const dir = dx >= 0 ? 1 : -1;
    const peakLift = Math.max(125, Math.min(230, dist * 0.44));
    const cx = sx + dx * 0.46;
    const cy = Math.min(sy, ty) - peakLift;
    const dur = 470;
    const t0 = performance.now();
    let swappedBack = false;
    let landedFired = false;

    await new Promise((resolve) => {
      const step = (now) => {
        if (token !== leapToken) {
          leaper.remove();
          if (activeLeaper === leaper) activeLeaper = null;
          resolve();
          return;
        }
        const raw = Math.min(1, (now - t0) / dur);
        const u = easeInOut(raw);
        const inv = 1 - u;

        const x = inv * inv * sx + 2 * inv * u * cx + u * u * tx;
        const y = inv * inv * sy + 2 * inv * u * cy + u * u * ty;

        // Swap to back pose once past the apex so he visibly dives INTO the miniature world
        if (!swappedBack && raw > 0.34) {
          swappedBack = true;
          flyImg.src = '/mascot/back-640.webp';
        }

        // Perspective shrink + dynamic athletic lean along the arc
        const scale = 1 - u * 0.78;
        const rot = dir * (raw < 0.45 ? 10 * (raw / 0.45) : 10 + 14 * ((raw - 0.45) / 0.55));
        const opacity = raw > 0.84 ? Math.max(0, 1 - (raw - 0.84) / 0.16) : 1;

        leaper.style.transform =
          `translate3d(${(x - startRect.width * 0.5).toFixed(1)}px, ${(y - startRect.height * 0.62).toFixed(1)}px, 0) ` +
          `scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
        leaper.style.opacity = opacity.toFixed(3);

        if (!landedFired && raw >= 0.86) {
          landedFired = true;
          onLand?.();
        }

        if (raw < 1) {
          requestAnimationFrame(step);
        } else {
          leaper.remove();
          if (activeLeaper === leaper) activeLeaper = null;
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  /** Reverse parabolic hop returning the mascot from the building pin back to his grounded Hero spot. */
  async function leapBack(fromClient) {
    const token = ++leapToken;
    if (!hero) return;

    if (!fromClient || !hero.el.classList.contains('is-leaping') || !canLeap()) {
      clearLeaper();
      hero.m.setPose('front');
      return;
    }

    const img = hero.el.querySelector('.mascot__img');
    const destRect = img.getBoundingClientRect();
    const tx = destRect.left + destRect.width * 0.5;
    const ty = destRect.top + destRect.height * 0.62;
    const sx = fromClient.x;
    const sy = fromClient.y;

    const leaper = document.createElement('div');
    leaper.className = 'mascot-leaper';
    leaper.style.width = `${destRect.width}px`;
    leaper.style.height = `${destRect.height}px`;
    const flyImg = document.createElement('img');
    flyImg.src = '/mascot/front-640.webp';
    flyImg.alt = '';
    leaper.appendChild(flyImg);
    document.body.appendChild(leaper);
    activeLeaper = leaper;

    const dx = tx - sx;
    const dy = ty - sy;
    const dist = Math.hypot(dx, dy);
    const dir = dx >= 0 ? 1 : -1;
    const peakLift = Math.max(105, Math.min(190, dist * 0.36));
    const cx = sx + dx * 0.52;
    const cy = Math.min(sy, ty) - peakLift;
    const dur = 390;
    const t0 = performance.now();

    await new Promise((resolve) => {
      const step = (now) => {
        if (token !== leapToken) {
          leaper.remove();
          if (activeLeaper === leaper) activeLeaper = null;
          resolve();
          return;
        }
        const raw = Math.min(1, (now - t0) / dur);
        const u = easeInOut(raw);
        const inv = 1 - u;

        const x = inv * inv * sx + 2 * inv * u * cx + u * u * tx;
        const y = inv * inv * sy + 2 * inv * u * cy + u * u * ty;
        const scale = 0.24 + u * 0.76;
        const rot = dir * (1 - u) * 12;
        const opacity = Math.min(1, raw * 4.5);

        leaper.style.transform =
          `translate3d(${(x - destRect.width * 0.5).toFixed(1)}px, ${(y - destRect.height * 0.62).toFixed(1)}px, 0) ` +
          `scale(${scale.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
        leaper.style.opacity = opacity.toFixed(3);

        if (raw < 1) {
          requestAnimationFrame(step);
        } else {
          leaper.remove();
          if (activeLeaper === leaper) activeLeaper = null;
          hero.el.classList.remove('is-leaping');
          hero.m.setPose('front');
          hero.m.hop();
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  // ---------------------------------------------------------------- companion
  let comp = null;
  let compMascot = null;
  let dismissed = store.get();
  let bubbleTimer = 0;

  function buildCompanion() {
    comp = document.createElement('div');
    comp.className = 'companion';
    comp.innerHTML =
      '<p class="companion__bubble" role="status" aria-live="polite" hidden></p>' +
      '<div class="companion__body">' +
      '<button type="button" class="companion__close"><span aria-hidden="true">×</span></button>' +
      '<button type="button" class="companion__tap"><span class="companion__half"></span>' +
      '<img class="companion__avatar" src="/mascot/avatar-192.webp" width="48" height="48" alt="" loading="lazy" decoding="async"></button>' +
      '</div>';
    document.body.appendChild(comp);
    void comp.offsetWidth;
    comp.querySelector('.companion__close').addEventListener('click', dismiss);
    comp.querySelector('.companion__tap').addEventListener('click', tapped);
    refreshText();
    ensureHalfBody();
    mobileMq.addEventListener('change', ensureHalfBody);
  }
  function ensureHalfBody() {
    if (compMascot || mobileMq.matches || !comp) return;
    compMascot = mountMascot(comp.querySelector('.companion__half'), { size: 400, alt: '', preload: ['three-quarter'] });
  }

  const bubble = () => comp?.querySelector('.companion__bubble');
  function companionSay(text, ms = 4000) {
    const b = bubble();
    if (!b || !text) return;
    clearTimeout(bubbleTimer);
    b.textContent = text;
    b.hidden = false;
    bubbleTimer = window.setTimeout(() => { b.hidden = true; }, ms);
  }
  function companionHush() {
    clearTimeout(bubbleTimer);
    const b = bubble();
    if (b) b.hidden = true;
  }
  function companionHop() {
    compMascot?.hop();
    comp?.classList.remove('is-hop');
    void comp?.offsetWidth;
    comp?.classList.add('is-hop');
    window.setTimeout(() => comp?.classList.remove('is-hop'), 700);
  }

  function update() {
    const show = !dismissed && !vis.hero && !vis.contact;
    if (show && !comp) buildCompanion();
    if (!comp || show === companionOn) return;
    companionOn = show;
    comp.classList.toggle('is-on', show);
    if (show) {
      window.setTimeout(companionHop, 350);
      SECTIONS.forEach((id) => inView[id] && scheduleSay(id));
    } else companionHush();
  }
  function dismiss() {
    dismissed = true;
    store.set();
    update();
  }

  const inView = { works: false, experience: false };
  const said = new Set();
  const sayTimers = {};
  function scheduleSay(id) {
    clearTimeout(sayTimers[id]);
    if (said.has(id)) return;
    sayTimers[id] = window.setTimeout(() => {
      if (!inView[id] || said.has(id) || !companionOn) return;
      said.add(id);
      companionHop();
      companionSay(t(`mascot.${id}`), 4000);
    }, 800);
  }

  function sectionLine() {
    if (inView.experience) return t('mascot.experience');
    if (inView.works) return t('mascot.works');
    return t('mascot.tip');
  }
  function tapped() {
    const b = bubble();
    if (b && !b.hidden) { companionHush(); return; }
    companionHop();
    compMascot?.emote('!');
    companionSay(sectionLine(), 5000);
  }

  function refreshText() {
    if (!comp) return;
    const close = comp.querySelector('.companion__close');
    const tap = comp.querySelector('.companion__tap');
    close.setAttribute('aria-label', t('mascot.close'));
    close.title = t('mascot.close');
    tap.setAttribute('aria-label', t('mascot.tip'));
  }

  // ---------------------------------------------------------------- visibility + section lines
  if ('IntersectionObserver' in window) {
    const watch = (el, key, rootMargin) => {
      if (!el) return;
      const obs = new IntersectionObserver((entries) => {
        vis[key] = entries[entries.length - 1].isIntersecting;
        update();
      }, { rootMargin });
      obs.observe(el);
      observers.push(obs);
    };
    // The 3D village counts as the hero: its player character is the mascot, so the 2D companion stays away there.
    const heroZone = hero?.el ?? document.getElementById('village');
    watch(heroZone, 'hero', '-72px 0px 0px 0px');
    const contactBand = document.getElementById('contact');
    watch(contact && contactBand, 'contact', '-72px 0px -35% 0px');
    if (!heroZone) { vis.hero = false; update(); }

    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = e.target.id;
        inView[id] = e.isIntersecting;
        if (e.isIntersecting) scheduleSay(id);
        else clearTimeout(sayTimers[id]);
      }
    }, { rootMargin: '-40% 0px -40% 0px' });
    SECTIONS.forEach((id) => { const s = document.getElementById(id); if (s) io.observe(s); });
    observers.push(io);

    if (contact && contactBand) {
      let spoken = false;
      const cObs = new IntersectionObserver((entries) => {
        if (spoken || !entries[entries.length - 1].isIntersecting) return;
        spoken = true;
        window.setTimeout(() => {
          contact.m.hop();
          contact.m.say(t('mascot.contact'), { duration: 6000 });
        }, 500);
      }, { threshold: 0.35 });
      cObs.observe(contactBand);
      observers.push(cObs);
    }
  }

  // ---------------------------------------------------------------- map guide + modal
  function react(slug) {
    const line = goLine(slug);
    if (vis.hero && hero) {
      hero.m.turn({ ms: 1500 });
      hero.m.hop();
      hero.m.emote('!', 1200);
      hero.m.say(line, { duration: 2500 });
    } else if (companionOn) {
      compMascot?.turn({ ms: 1500 });
      companionHop();
      compMascot?.emote('!', 1200);
      companionSay(line, 2500);
    }
  }
  function look() {
    if (vis.hero && hero) hero.m.turn({ ms: 1400 });
    else if (companionOn) compMascot?.turn({ ms: 1400 });
  }

  function destroy() {
    clearTimeout(greetTimer);
    clearTimeout(bubbleTimer);
    Object.values(sayTimers).forEach((id) => clearTimeout(id));
    observers.forEach((o) => o.disconnect());
    if (hero && heroFlipClick) hero.el.querySelector('.mascot__flip')?.removeEventListener('click', heroFlipClick);
    mobileMq.removeEventListener('change', ensureHalfBody);
    clearLeaper();
    compMascot?.destroy?.();
    comp?.remove();
    comp = null;
    compMascot = null;
  }

  return { react, leapInto, leapBack, look, refreshText, destroy };
}

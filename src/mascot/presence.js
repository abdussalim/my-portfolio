// Mascot presence: hero greeter (static HTML, adopted), scroll companion, contact greeter, map-guide reactions.
// Loaded after window load + idle (see main.js) so it never competes with the LCP poster.
import { mountMascot } from './mascot.js';

const HIDE_KEY = 'mascot-guide-hidden';
const SECTIONS = ['works', 'experience']; // contact has its own mascot in the section
const store = {
  get() { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } },
  set() { try { localStorage.setItem(HIDE_KEY, '1'); } catch { /* storage blocked: hidden for this visit only */ } },
};

export function initPresence({ projects, t }) {
  const mobileMq = window.matchMedia('(max-width: 720px)');
  const nameOf = new Map(projects.map((p) => [p.slug, p.name]));
  const goLine = (slug) => t('mascot.go').replace('{name}', nameOf.get(slug) || '');

  // ---------------------------------------------------------------- hero + contact (markup already in the page)
  const adopt = (id, size, preload) => {
    const el = document.getElementById(id);
    return el ? { el, m: mountMascot(el, { adopt: true, size, alt: '', preload }) } : null;
  };
  const hero = adopt('hero-mascot', 330, ['three-quarter']); // the only other pose it ever shows
  const contact = adopt('contact-mascot', 260, []);
  const vis = { hero: true, contact: false };
  let companionOn = false;

  if (hero) {
    const greet = () => { hero.m.hop(); hero.m.say(t('mascot.greeting'), { duration: 5000 }); };
    window.setTimeout(() => { hero.m.emote('!'); greet(); }, 700);
    hero.el.querySelector('.mascot__flip')?.addEventListener('click', greet);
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
    void comp.offsetWidth; // commit the hidden state so the first show slides in
    comp.querySelector('.companion__close').addEventListener('click', dismiss);
    comp.querySelector('.companion__tap').addEventListener('click', tapped);
    refreshText();
    ensureHalfBody();
    mobileMq.addEventListener('change', ensureHalfBody);
  }
  // The half-body sprite is desktop only: never fetch it (or its other poses) on phones.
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
      window.setTimeout(companionHop, 350); // lands with a hop after the slide-in
      SECTIONS.forEach((id) => inView[id] && scheduleSay(id)); // the section already on screen gets its line
    } else companionHush();
  }
  function dismiss() {
    dismissed = true;
    store.set();
    update();
  }

  // Each section's line plays once per session, after the visitor has actually stopped on it.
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

  // Tap/click: one line for the section in view (or a generic tip). Second tap closes the bubble (touch toggle).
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
      new IntersectionObserver((entries) => {
        vis[key] = entries[entries.length - 1].isIntersecting;
        update();
      }, { rootMargin }).observe(el);
    };
    // The sticky header covers the top ~70px: a mascot hidden behind it counts as out of view.
    watch(hero?.el, 'hero', '-72px 0px 0px 0px');
    // Observe the section box, not the mascot inside it: a child of a content-visibility:auto subtree would force that layout early.
    const contactBand = document.getElementById('contact');
    // The contact mascot sits at the top of its band, so count the band only once it has climbed into the upper part of the screen.
    watch(contact && contactBand, 'contact', '-72px 0px -35% 0px');
    if (!hero) { vis.hero = false; update(); }

    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = e.target.id;
        inView[id] = e.isIntersecting;
        if (e.isIntersecting) scheduleSay(id);
        else clearTimeout(sayTimers[id]);
      }
    }, { rootMargin: '-40% 0px -40% 0px' }); // a section is "current" while it crosses the middle of the screen
    SECTIONS.forEach((id) => { const s = document.getElementById(id); if (s) io.observe(s); });

    // Contact greeter: speaks the first time it comes into view.
    if (contact) {
      let spoken = false;
      new IntersectionObserver((entries) => {
        if (spoken || !entries[entries.length - 1].isIntersecting) return;
        spoken = true;
        window.setTimeout(() => {
          contact.m.hop();
          contact.m.say(t('mascot.contact'), { duration: 6000 });
        }, 500);
      }, { threshold: 0.35 }).observe(contactBand);
    }
  }

  // ---------------------------------------------------------------- map guide + modal
  /** A landmark or chip was picked: whichever mascot is on screen reacts while the camera flies. */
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
  /** A card was opened from the grid: the visible mascot glances over. */
  function look() {
    if (vis.hero && hero) hero.m.turn({ ms: 1400 });
    else if (companionOn) compMascot?.turn({ ms: 1400 });
  }

  return { react, look, refreshText };
}

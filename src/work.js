import './styles/main.css';
import './styles/work.css';

const LANG_KEY = 'portfolio-language';

function readStoredLang() {
  try {
    return localStorage.getItem(LANG_KEY) === 'id' ? 'id' : 'en';
  } catch {
    return 'en';
  }
}

let dict = { en: {}, id: {} };
try {
  dict = JSON.parse(document.getElementById('work-i18n')?.textContent ?? '{}');
} catch {
  /* page falls back to the English markup */
}

let currentLang = readStoredLang();
const langToggle = document.querySelector('[data-lang-toggle]');
const t = (key) => dict[currentLang]?.[key] ?? dict.en?.[key] ?? '';

function applyLanguage(lang) {
  currentLang = lang === 'id' ? 'id' : 'en';
  document.documentElement.lang = currentLang;
  try {
    localStorage.setItem(LANG_KEY, currentLang);
  } catch {
    /* storage unavailable */
  }

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const val = t(el.dataset.i18n);
    if (val) el.textContent = val;
  });
  document.querySelectorAll('[data-i18n-alt]').forEach((el) => {
    const val = t(el.dataset.i18nAlt);
    if (val) el.setAttribute('alt', val);
  });
  document.querySelectorAll('[data-i18n-label]').forEach((el) => {
    const val = t(el.dataset.i18nLabel);
    if (val) el.setAttribute('aria-label', val);
  });

  const titleKey = document.body.dataset.titleKey;
  if (titleKey && t(titleKey)) document.title = t(titleKey);

  if (langToggle) {
    langToggle.textContent = currentLang === 'en' ? 'ID' : 'EN';
    langToggle.setAttribute('aria-label', currentLang === 'en' ? 'Ganti ke Bahasa Indonesia' : 'Switch to English');
  }
}

applyLanguage(currentLang);
langToggle?.addEventListener('click', () => applyLanguage(currentLang === 'en' ? 'id' : 'en'));

const yearEl = document.getElementById('year');
if (yearEl) yearEl.textContent = String(new Date().getFullYear());

/* Mobile menu, same behaviour as the home page */
const menuBtn = document.getElementById('menu-btn');
const navList = document.getElementById('nav-list');
menuBtn?.addEventListener('click', () => {
  const expanded = menuBtn.getAttribute('aria-expanded') === 'true';
  menuBtn.setAttribute('aria-expanded', String(!expanded));
  navList?.classList.toggle('is-open', !expanded);
});
document.querySelectorAll('.nav-item').forEach((link) => {
  link.addEventListener('click', () => {
    menuBtn?.setAttribute('aria-expanded', 'false');
    navList?.classList.remove('is-open');
  });
});

/* Category filter chips on /work/ */
const chips = document.querySelectorAll('.wk-chip');
const cards = document.querySelectorAll('#wk-grid > li');
chips.forEach((chip) => {
  chip.addEventListener('click', () => {
    const f = chip.dataset.filter;
    chips.forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    cards.forEach((li) => {
      li.hidden = f !== 'all' && li.dataset.category !== f;
    });
  });
});

/* Blueprint Dark / Light diagram switcher on /work/<slug>/ */
document.querySelectorAll('[data-bp-stage]').forEach((stage) => {
  const img = stage.querySelector('[data-bp-img]');
  const zoomTriggers = stage.querySelectorAll('[data-bp-zoom]');
  const themeBtns = stage.querySelectorAll('[data-bp-theme]');
  themeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextSrc = btn.dataset.src;
      const isDark = btn.dataset.bpTheme === 'dark';
      if (!nextSrc) return;
      stage.classList.toggle('is-dark', isDark);
      stage.classList.toggle('is-light', !isDark);
      themeBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      if (img) img.src = nextSrc;
      zoomTriggers.forEach((z) => {
        z.dataset.full = nextSrc;
        z.dataset.dark = isDark ? '1' : '0';
      });
    });
  });
});

/* Lightbox on a native <dialog> */
const dialog = document.getElementById('lightbox');
if (dialog) {
  const img = dialog.querySelector('.lb-img');
  const caption = dialog.querySelector('.lb-caption');
  const prevBtn = dialog.querySelector('[data-lb-prev]');
  const nextBtn = dialog.querySelector('[data-lb-next]');
  let group = [];
  let index = 0;
  let opener = null;

  const show = () => {
    const trigger = group[index];
    const stage = trigger.closest('[data-bp-stage]');
    const thumb = trigger.querySelector('img') || stage?.querySelector('[data-bp-img]');
    const alt = thumb?.getAttribute('alt') ?? '';
    img.src = trigger.dataset.full;
    img.width = thumb?.getAttribute('width') ?? '';
    img.height = thumb?.getAttribute('height') ?? '';
    img.alt = alt;
    dialog.classList.toggle('is-dark-media', trigger.dataset.dark === '1');
    dialog.setAttribute('aria-label', alt);
    const cap = trigger.closest('figure')?.querySelector('figcaption') || stage?.querySelector('figcaption');
    caption.textContent = cap?.textContent ?? '';
    caption.hidden = !caption.textContent;
    const many = group.length > 1;
    prevBtn.hidden = !many;
    nextBtn.hidden = !many;
  };

  const step = (d) => {
    index = (index + d + group.length) % group.length;
    show();
  };

  document.querySelectorAll('[data-lightbox]').forEach((trigger) => {
    trigger.addEventListener('click', () => {
      const name = trigger.dataset.lightbox;
      // Avoid duplicate entries when a diagram has both an expand button and clickable canvas
      const all = [...document.querySelectorAll(`[data-lightbox="${name}"]`)];
      group = name === 'diagram' ? [trigger] : all;
      index = group.indexOf(trigger);
      opener = trigger;
      show();
      dialog.showModal();
      document.body.style.overflow = 'hidden';
    });
  });

  prevBtn.addEventListener('click', () => step(-1));
  nextBtn.addEventListener('click', () => step(1));
  dialog.querySelector('[data-lb-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener('keydown', (e) => {
    if (group.length < 2) return;
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
  dialog.addEventListener('close', () => {
    document.body.style.overflow = '';
    img.removeAttribute('src');
    opener?.focus();
  });
}

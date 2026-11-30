import './styles/main.css';
import { CONTACT_EMAIL, STATION_TARGETS, translations } from './data/content.js';
import { initWorkbenchScene } from './three/workbenchScene.js';

let currentLang = localStorage.getItem('portfolio-language') === 'id' ? 'id' : 'en';
let currentMood = 'day';
let highlightTimer = 0;

const langToggle = document.querySelector('[data-lang-toggle]');
const menuBtn = document.getElementById('menu-btn');
const navList = document.getElementById('nav-list');
const navItems = document.querySelectorAll('.nav-item');

const rigShell = document.getElementById('rig-shell');
const rigCanvasHost = document.getElementById('rig-canvas-host');
const rigFallback = document.getElementById('rig-fallback');
const rigTooltip = document.getElementById('rig-tooltip');
const rigTooltipTitle = document.getElementById('rig-tooltip-title');
const rigTooltipMeta = document.getElementById('rig-tooltip-meta');
const rigTooltipCta = document.getElementById('rig-tooltip-cta');
const rigMoodToggle = document.getElementById('rig-mood-toggle');
const rigMoodLabel = document.getElementById('rig-mood-label');
const rigResetBtn = document.getElementById('rig-reset');
const stationButtons = document.querySelectorAll('[data-station]');

const tabButtons = document.querySelectorAll('[data-work-tab]');
const productionPanel = document.getElementById('panel-production');
const originsPanel = document.getElementById('panel-origins');

const copyEmailBtn = document.getElementById('copy-email-btn');
const contactForm = document.getElementById('contact-form');
const formStatus = document.getElementById('form-status');
const yearEl = document.getElementById('year');

const t = (key) => translations[currentLang]?.[key] ?? translations.en[key] ?? '';

function updateMoodButtonText() {
  if (!rigMoodToggle || !rigMoodLabel) return;
  const isOps = currentMood === 'ops';
  rigMoodToggle.setAttribute('aria-pressed', String(isOps));
  rigShell?.setAttribute('data-mood', currentMood);
  rigMoodLabel.textContent = isOps ? t('rig.modeDay') : t('rig.modeOps');
}

function applyLanguage(lang) {
  currentLang = lang === 'id' ? 'id' : 'en';
  document.documentElement.lang = currentLang;
  localStorage.setItem('portfolio-language', currentLang);

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const val = t(el.dataset.i18n);
    if (val) el.textContent = val;
  });

  document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const val = t(el.dataset.i18nAria);
    if (val) el.setAttribute('aria-label', val);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const val = t(el.dataset.i18nPlaceholder);
    if (val) el.setAttribute('placeholder', val);
  });

  if (langToggle) {
    langToggle.textContent = currentLang === 'en' ? 'ID' : 'EN';
    langToggle.setAttribute(
      'aria-label',
      currentLang === 'en' ? 'Ganti ke Bahasa Indonesia' : 'Switch to English'
    );
  }

  updateMoodButtonText();
}

function switchWorkTab(tabName) {
  const isOrigins = tabName === 'origins';
  tabButtons.forEach((btn) => {
    const active = btn.dataset.workTab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  if (productionPanel) productionPanel.hidden = isOrigins;
  if (originsPanel) originsPanel.hidden = !isOrigins;
}

function jumpToStationWork(stationId) {
  const target = STATION_TARGETS[stationId];
  if (!target) return;

  if (target.href) {
    window.location.href = target.href;
    return;
  }

  switchWorkTab(target.tab);

  const card = document.getElementById(target.cardId);
  if (card) {
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.querySelectorAll('.work-card.is-highlighted').forEach((c) => {
      c.classList.remove('is-highlighted');
    });
    card.classList.add('is-highlighted');
    window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      card.classList.remove('is-highlighted');
    }, 2400);
  }
}

function setActiveStationPill(stationId) {
  stationButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.station === stationId);
  });
}

function updateTooltip(interactiveId, pos) {
  if (!rigTooltip || !interactiveId || !pos) {
    if (rigTooltip) rigTooltip.hidden = true;
    return;
  }

  if (interactiveId === 'lamp') {
    rigTooltipTitle.textContent = currentMood === 'ops' ? t('rig.modeDay') : t('rig.modeOps');
    rigTooltipMeta.textContent = t('rig.lampTip');
    rigTooltipCta.textContent = '';
  } else {
    rigTooltipTitle.textContent = t(`rig.station.${interactiveId}.name`);
    rigTooltipMeta.textContent = t(`rig.station.${interactiveId}.meta`);
    rigTooltipCta.textContent = `${t(`rig.station.${interactiveId}.cta`)} →`;
  }

  rigTooltip.hidden = false;
  const hostRect = rigCanvasHost.getBoundingClientRect();
  const tipWidth = rigTooltip.offsetWidth || 210;
  const tipHeight = rigTooltip.offsetHeight || 72;
  const x = Math.min(Math.max(pos.x + 16, 12), hostRect.width - tipWidth - 12);
  const y = Math.min(Math.max(pos.y - tipHeight - 12, 12), hostRect.height - tipHeight - 12);
  rigTooltip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

// Initialize language & year
applyLanguage(currentLang);
if (yearEl) yearEl.textContent = String(new Date().getFullYear());

langToggle?.addEventListener('click', () => {
  applyLanguage(currentLang === 'en' ? 'id' : 'en');
});

// Mobile menu
menuBtn?.addEventListener('click', () => {
  const expanded = menuBtn.getAttribute('aria-expanded') === 'true';
  menuBtn.setAttribute('aria-expanded', String(!expanded));
  navList?.classList.toggle('is-open', !expanded);
});

navItems.forEach((link) => {
  link.addEventListener('click', () => {
    menuBtn?.setAttribute('aria-expanded', 'false');
    navList?.classList.remove('is-open');
  });
});

// Works tabs
tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchWorkTab(btn.dataset.workTab));
});

// Initialize Three.js Workbench Scene
const workbench = rigCanvasHost
  ? initWorkbenchScene(rigCanvasHost, {
      onHoverChange(id, pos) {
        updateTooltip(id, pos);
        if (id && id !== 'lamp') {
          setActiveStationPill(id);
        } else if (!id) {
          setActiveStationPill(null);
        }
      },
      onSelectStation(id) {
        setActiveStationPill(id);
        jumpToStationWork(id);
      },
      onModeChange(mode) {
        currentMood = mode;
        updateMoodButtonText();
      },
    })
  : null;

if (!workbench && rigFallback) {
  rigFallback.hidden = false;
}

rigMoodToggle?.addEventListener('click', () => {
  workbench?.toggleMood();
});

rigResetBtn?.addEventListener('click', () => {
  workbench?.resetView();
  setActiveStationPill(null);
});

stationButtons.forEach((btn) => {
  const stationId = btn.dataset.station;
  btn.addEventListener('mouseenter', () => {
    workbench?.focusStation(stationId);
    setActiveStationPill(stationId);
  });
  btn.addEventListener('click', () => {
    workbench?.focusStation(stationId);
    setActiveStationPill(stationId);
    jumpToStationWork(stationId);
  });
});

// Copy email button
let copyResetTimer = 0;
copyEmailBtn?.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(CONTACT_EMAIL);
    copyEmailBtn.textContent = t('contact.copied');
    window.clearTimeout(copyResetTimer);
    copyResetTimer = window.setTimeout(() => {
      copyEmailBtn.textContent = t('contact.copyEmail');
    }, 2000);
  } catch {
    window.location.href = `mailto:${CONTACT_EMAIL}`;
  }
});

// Contact form submission (Formspree)
contactForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitBtn = contactForm.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;

  formStatus.className = 'form-status';
  formStatus.textContent = t('form.sending');

  try {
    const response = await fetch(contactForm.action, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new FormData(contactForm),
    });
    if (!response.ok) throw new Error(String(response.status));
    formStatus.classList.add('is-success');
    formStatus.textContent = t('form.success');
    contactForm.reset();
  } catch {
    formStatus.classList.add('is-error');
    formStatus.textContent = t('form.error');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

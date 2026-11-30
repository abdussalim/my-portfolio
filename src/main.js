import './styles/main.css';
import { projects } from './content/projects.ts';
import {
  CONTACT_EMAIL,
  ORIGINS_PROJECTS,
  STATION_TARGETS,
  translations,
} from './data/content.js';
import './mascot/mascot.css';
import { getDeviceTier, getRenderQuality, probeDeviceTier } from './perf/deviceTier.js';

getDeviceTier(); // sets <html data-tier> from the cheap signals right away; refined after the WebGL probe

let currentLang = localStorage.getItem('portfolio-language') === 'id' ? 'id' : 'en';
let currentMood = 'day';
let currentFilter = 'all';
let activeCaseSlug = null;
let highlightTimer = 0;

const langToggle = document.querySelector('[data-lang-toggle]');
const menuBtn = document.getElementById('menu-btn');
const navList = document.getElementById('nav-list');
const navItems = document.querySelectorAll('.nav-item');

const rigShell = document.getElementById('rig-shell');
const rigCanvasHost = document.getElementById('rig-canvas-host');
const rigFallback = document.getElementById('rig-fallback');
const rigLoadBtn = document.getElementById('rig-load3d');
const rigTooltip = document.getElementById('rig-tooltip');
const rigTooltipTitle = document.getElementById('rig-tooltip-title');
const rigTooltipMeta = document.getElementById('rig-tooltip-meta');
const rigTooltipCta = document.getElementById('rig-tooltip-cta');
const rigMoodToggle = document.getElementById('rig-mood-toggle');
const rigMoodLabel = document.getElementById('rig-mood-label');
const rigResetBtn = document.getElementById('rig-reset');
const stationButtons = document.querySelectorAll('[data-station]');

const filterButtons = document.querySelectorAll('[data-work-filter]');
const worksMount = document.getElementById('works-mount');

const caseModal = document.getElementById('case-modal');
const caseSheet = document.getElementById('case-sheet');
const caseModalTitle = document.getElementById('case-modal-title');
const caseStatusSlot = document.getElementById('case-status-slot');
const caseBody = document.getElementById('case-body');
const casePrevBtn = document.getElementById('case-prev-btn');
const caseNextBtn = document.getElementById('case-next-btn');

const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCaption = document.getElementById('lightbox-caption');

const copyEmailBtn = document.getElementById('copy-email-btn');
const contactForm = document.getElementById('contact-form');
const formStatus = document.getElementById('form-status');
const yearEl = document.getElementById('year');

const t = (key) => translations[currentLang]?.[key] ?? translations.en[key] ?? '';
const loc = (obj) => (obj ? obj[currentLang] ?? obj.en ?? '' : '');

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCategoryBucket(project) {
  if (project.category === 'product') return 'product';
  if (project.category === 'client' || project.category === 'personal') return 'client';
  return 'research'; // competition, research, or company showcase (Instrumeta)
}

function getStatusBadgeHtml(status) {
  if (!status) return '';
  const label = t(`status.${status}`) || status;
  return `<span class="status-badge status-badge-${escapeHtml(status)}"><span class="status-badge-dot" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

function getMediaFrameClass(src) {
  if (src.includes('instrumeta-card')) return 'work-media-contain media-bg-warm';
  if (src.includes('my-publication-card')) return 'work-media-contain media-bg-white';
  return 'work-media-cover';
}

function renderProjectCard(project, isFeatured) {
  const mediaClass = getMediaFrameClass(project.image.src);
  const categoryLabel = project.category ? t(`category.${project.category}`) : '';
  const visibleStack = project.stack.slice(0, 5);
  const extraStack = project.stack.length - visibleStack.length;
  const topMetrics = (project.metrics || []).slice(0, 3);
  const hasRichCase = project.caseStudy !== false;
  const ctaLabel = hasRichCase ? t('works.caseStudy') : t('works.overview');

  return `
    <article class="work-card ${isFeatured ? 'work-card-featured' : ''}" id="work-${escapeHtml(project.slug)}" data-project-slug="${escapeHtml(project.slug)}">
      <button class="work-media work-media-trigger ${mediaClass}" type="button" data-open-case="${escapeHtml(project.slug)}" aria-label="${escapeHtml(ctaLabel)}: ${escapeHtml(project.name)}">
        <img src="${escapeHtml(project.image.src)}" alt="${escapeHtml(loc(project.image.alt))}" loading="${isFeatured ? 'eager' : 'lazy'}" decoding="async">
      </button>
      <div class="work-body">
        <div class="work-meta-row">
          <div class="work-meta-badges">
            ${getStatusBadgeHtml(project.status)}
            ${categoryLabel ? `<span class="meta-pill">${escapeHtml(categoryLabel)}</span>` : ''}
          </div>
          <span class="work-year">${escapeHtml(project.year)}</span>
        </div>

        <h3 class="work-title">${escapeHtml(project.name)}</h3>
        <p class="work-role">${escapeHtml(loc(project.role))}</p>
        <p class="work-desc">${escapeHtml(loc(project.summary))}</p>

        ${
          topMetrics.length
            ? `<div class="work-metrics-row">${topMetrics
                .map(
                  (m) =>
                    `<span class="work-metric-chip"><strong>${escapeHtml(m.value)}</strong> ${escapeHtml(loc(m.label))}</span>`
                )
                .join('')}</div>`
            : ''
        }

        <div class="work-foot">
          <ul class="tag-list" aria-label="${escapeHtml(project.name)} stack">
            ${visibleStack.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
            ${extraStack > 0 ? `<li class="tag-more">+${extraStack}</li>` : ''}
          </ul>

          <div class="work-actions">
            <button class="work-case-btn" type="button" data-open-case="${escapeHtml(project.slug)}">
              <span>${escapeHtml(ctaLabel)}</span>
              <span aria-hidden="true">→</span>
            </button>
            ${
              project.url
                ? `<a class="work-link" href="${escapeHtml(project.url)}" target="_blank" rel="noopener noreferrer"><span>${escapeHtml(t('works.openLive'))}</span><span aria-hidden="true">↗</span></a>`
                : ''
            }
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderOriginCard(item) {
  const mediaInner = `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(loc(item.alt))}" loading="lazy" decoding="async">`;
  const mediaMarkup = item.url
    ? `<a class="work-media ${item.mediaClass}" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${mediaInner}</a>`
    : `<div class="work-media ${item.mediaClass}">${mediaInner}</div>`;

  return `
    <article class="work-card ${item.url ? '' : 'work-card-archive'}" id="work-${escapeHtml(item.id)}">
      ${mediaMarkup}
      <div class="work-body">
        <div class="work-meta-row">
          <span class="work-role">${escapeHtml(loc(item.kicker))}</span>
          <span class="work-year">${escapeHtml(item.code)}</span>
        </div>
        <h3 class="work-title">${escapeHtml(item.name)}</h3>
        <p class="work-desc">${escapeHtml(loc(item.desc))}</p>
        <div class="work-foot">
          <ul class="tag-list">
            ${item.tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join('')}
          </ul>
          ${
            item.url
              ? `<a class="work-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer"><span>${escapeHtml(t('works.openDemo'))}</span><span aria-hidden="true">↗</span></a>`
              : `<span class="work-archived">${escapeHtml(t('works.archived'))}</span>`
          }
        </div>
      </div>
    </article>
  `;
}

let gridRendered = false;

function renderWorksGrid() {
  if (!worksMount) return;
  gridRendered = true;

  if (currentFilter === 'origins') {
    worksMount.className = 'origins-grid';
    worksMount.innerHTML = ORIGINS_PROJECTS.map(renderOriginCard).join('');
    return;
  }

  const list =
    currentFilter === 'all'
      ? projects
      : projects.filter((p) => getCategoryBucket(p) === currentFilter);

  worksMount.className = 'works-grid';
  worksMount.innerHTML = list
    .map((project, index) => renderProjectCard(project, currentFilter === 'all' && index === 0))
    .join('');
}

function renderCaseStudyModal(slug) {
  const idx = projects.findIndex((p) => p.slug === slug);
  if (idx === -1) return;
  const project = projects[idx];
  activeCaseSlug = slug;

  caseModalTitle.textContent = project.name;
  caseStatusSlot.innerHTML = `${getStatusBadgeHtml(project.status)} <span class="work-year">${escapeHtml(project.year)}</span>`;

  const areasMarkup =
    project.areas && project.areas.length
      ? `<section class="case-section">
          <h3 class="case-section-title">${escapeHtml(t('modal.whatIBuilt'))}</h3>
          <div class="case-areas">
            ${project.areas
              .map(
                (group) => `
              <div class="case-area-card">
                <h4 class="case-area-heading">${escapeHtml(t(`area.${group.area}`) || group.area)}</h4>
                <ul class="case-bullet-list">
                  ${(loc(group.items) || []).map((li) => `<li>${escapeHtml(li)}</li>`).join('')}
                </ul>
              </div>`
              )
              .join('')}
          </div>
        </section>`
      : project.approach && loc(project.approach)?.length
        ? `<section class="case-section">
            <h3 class="case-section-title">${escapeHtml(t('modal.whatIBuilt'))}</h3>
            <ul class="case-bullet-list case-bullet-standalone">
              ${loc(project.approach).map((li) => `<li>${escapeHtml(li)}</li>`).join('')}
            </ul>
          </section>`
        : '';

  const diagramMarkup = project.diagram
    ? `<section class="case-section">
        <h3 class="case-section-title">${escapeHtml(t('modal.architecture'))}</h3>
        <figure class="case-diagram-card">
          <button class="case-zoom-trigger" type="button" data-zoom-src="${escapeHtml(project.diagram.src)}" data-zoom-caption="${escapeHtml(loc(project.diagram.caption) || loc(project.diagram.alt))}">
            <img src="${escapeHtml(project.diagram.src)}" alt="${escapeHtml(loc(project.diagram.alt))}" loading="lazy" decoding="async">
          </button>
          <figcaption>
            <span>${escapeHtml(loc(project.diagram.caption) || loc(project.diagram.alt))}</span>
            <em>${escapeHtml(t('modal.zoomHint'))}</em>
          </figcaption>
        </figure>
      </section>`
    : '';

  const mediaItems = project.media || [];
  const evidenceMarkup = mediaItems.length
    ? `<section class="case-section">
        <h3 class="case-section-title">${escapeHtml(t('modal.evidence'))}</h3>
        <div class="case-media-grid">
          ${mediaItems
            .map((item) => {
              if (item.kind === 'video') {
                return `
                  <figure class="case-media-card case-media-video">
                    <video controls preload="none" playsinline poster="${escapeHtml(item.poster)}">
                      ${item.webm ? `<source src="${escapeHtml(item.webm)}" type="video/webm">` : ''}
                      <source src="${escapeHtml(item.mp4)}" type="video/mp4">
                    </video>
                    <figcaption>${escapeHtml(loc(item.caption))}</figcaption>
                  </figure>`;
              }
              if (item.kind === 'image') {
                const cap = loc(item.caption) || loc(item.alt);
                return `
                  <figure class="case-media-card">
                    <button class="case-zoom-trigger" type="button" data-zoom-src="${escapeHtml(item.src)}" data-zoom-caption="${escapeHtml(cap)}">
                      <img src="${escapeHtml(item.src)}" alt="${escapeHtml(loc(item.alt))}" loading="lazy" decoding="async">
                    </button>
                    <figcaption>${escapeHtml(cap)}</figcaption>
                  </figure>`;
              }
              return '';
            })
            .join('')}
        </div>
      </section>`
    : '';

  const publicLinks = [];
  if (project.url) {
    publicLinks.push({ label: t('works.openLive'), href: project.url });
  }
  (project.links || []).forEach((lnk) => {
    if (!publicLinks.some((p) => p.href === lnk.href)) {
      publicLinks.push({ label: loc(lnk.label), href: lnk.href });
    }
  });

  caseBody.innerHTML = `
    <div class="case-intro">
      <p class="case-summary">${escapeHtml(loc(project.summary))}</p>
      ${project.headline ? `<p class="case-headline">${escapeHtml(project.headline)}</p>` : ''}
      ${project.statusNote ? `<p class="case-status-note">${escapeHtml(loc(project.statusNote))}</p>` : ''}

      <dl class="case-meta-grid">
        <div>
          <dt>${escapeHtml(t('modal.role'))}</dt>
          <dd>${escapeHtml(loc(project.role))}</dd>
        </div>
        ${
          project.period
            ? `<div><dt>${escapeHtml(t('modal.period'))}</dt><dd>${escapeHtml(loc(project.period))}</dd></div>`
            : ''
        }
        ${
          project.team
            ? `<div class="case-meta-wide"><dt>${escapeHtml(t('modal.team'))}</dt><dd>${escapeHtml(loc(project.team))}</dd></div>`
            : ''
        }
      </dl>

      ${
        project.caseStudy !== false
          ? `<div class="case-link-bar"><a class="btn btn-primary case-page-link" href="/work/${escapeHtml(project.slug)}/">${escapeHtml(t('modal.openPage'))} <span aria-hidden="true">→</span></a></div>`
          : ''
      }

      ${
        publicLinks.length
          ? `<div class="case-link-bar">${publicLinks
              .map(
                (l) =>
                  `<a class="btn btn-secondary case-ext-link" href="${escapeHtml(l.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.label)} ↗</a>`
              )
              .join('')}</div>`
          : ''
      }
    </div>

    ${
      project.metrics && project.metrics.length
        ? `<div class="case-metrics-grid">
            ${project.metrics
              .map(
                (m) =>
                  `<div class="case-metric-tile"><strong>${escapeHtml(m.value)}</strong><span>${escapeHtml(loc(m.label))}</span></div>`
              )
              .join('')}
          </div>`
        : ''
    }

    <div class="case-two-col">
      <div class="case-callout">
        <h3>${escapeHtml(t('modal.challenge'))}</h3>
        <p>${escapeHtml(loc(project.challenge))}</p>
      </div>
      <div class="case-callout case-callout-outcome">
        <h3>${escapeHtml(t('modal.outcome'))}</h3>
        <p>${escapeHtml(loc(project.outcome))}</p>
      </div>
    </div>

    ${areasMarkup}
    ${diagramMarkup}
    ${evidenceMarkup}

    <section class="case-section">
      <h3 class="case-section-title">${escapeHtml(t('modal.stack'))}</h3>
      <ul class="chip-grid">
        ${project.stack.map((s) => `<li class="chip">${escapeHtml(s)}</li>`).join('')}
      </ul>
    </section>
  `;

  caseSheet.scrollTop = 0;
  caseModal.hidden = false;
  document.body.classList.add('modal-open');

  if (casePrevBtn) {
    const prevProject = projects[(idx - 1 + projects.length) % projects.length];
    casePrevBtn.title = `${t('modal.prev')}: ${prevProject.name}`;
    casePrevBtn.dataset.targetSlug = prevProject.slug;
  }
  if (caseNextBtn) {
    const nextProject = projects[(idx + 1) % projects.length];
    caseNextBtn.title = `${t('modal.next')}: ${nextProject.name}`;
    caseNextBtn.dataset.targetSlug = nextProject.slug;
  }

  if (window.location.hash !== `#case/${slug}`) {
    window.history.replaceState(null, '', `#case/${slug}`);
  }
}

function closeCaseModal() {
  if (!caseModal || caseModal.hidden) return;
  caseModal.hidden = true;
  activeCaseSlug = null;
  document.body.classList.remove('modal-open');
  caseBody.querySelectorAll('video').forEach((v) => v.pause());
  if (window.location.hash.startsWith('#case/')) {
    window.history.replaceState(null, '', '#works');
  }
}

function openLightbox(src, caption) {
  if (!lightbox || !lightboxImg) return;
  lightboxImg.src = src;
  lightboxImg.alt = caption || '';
  if (lightboxCaption) lightboxCaption.textContent = caption || '';
  lightbox.hidden = false;
}

function closeLightbox() {
  if (!lightbox) return;
  lightbox.hidden = true;
  if (lightboxImg) lightboxImg.src = '';
}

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
  if (gridRendered) renderWorksGrid();
  if (activeCaseSlug) {
    renderCaseStudyModal(activeCaseSlug);
  }
}

function setWorkFilter(filterName) {
  currentFilter = filterName;
  filterButtons.forEach((btn) => {
    const active = btn.dataset.workFilter === filterName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  renderWorksGrid();
}

function jumpToStationWork(stationId) {
  const target = STATION_TARGETS[stationId];
  if (!target) return;

  setWorkFilter(target.filter);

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

// Initialize language, grid & year
// The static HTML is already the English copy, so only a stored Indonesian preference needs a first pass.
if (currentLang !== 'en') applyLanguage(currentLang);

// The works grid is below the fold: build it when it is about to scroll into view (or on first use) instead of at startup.
if (worksMount) {
  if ('IntersectionObserver' in window) {
    const gridObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          gridObserver.disconnect();
          if (!gridRendered) renderWorksGrid();
        }
      },
      { rootMargin: '300px 0px' }
    );
    gridObserver.observe(worksMount);
  } else {
    renderWorksGrid();
  }
}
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

// Works filter buttons
filterButtons.forEach((btn) => {
  btn.addEventListener('click', () => setWorkFilter(btn.dataset.workFilter));
});

// Delegated clicks for opening Case Study modal & Lightbox zoom
worksMount?.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-open-case]');
  if (!trigger) return;
  mascotLookAt();
  renderCaseStudyModal(trigger.dataset.openCase);
});

caseModal?.addEventListener('click', (event) => {
  if (event.target.closest('[data-modal-close]')) {
    closeCaseModal();
    return;
  }
  const zoomBtn = event.target.closest('[data-zoom-src]');
  if (zoomBtn) {
    openLightbox(zoomBtn.dataset.zoomSrc, zoomBtn.dataset.zoomCaption);
  }
});

casePrevBtn?.addEventListener('click', () => {
  if (casePrevBtn.dataset.targetSlug) renderCaseStudyModal(casePrevBtn.dataset.targetSlug);
});

caseNextBtn?.addEventListener('click', () => {
  if (caseNextBtn.dataset.targetSlug) renderCaseStudyModal(caseNextBtn.dataset.targetSlug);
});

lightbox?.addEventListener('click', (event) => {
  if (event.target.closest('[data-lightbox-close]')) {
    closeLightbox();
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (lightbox && !lightbox.hidden) {
      closeLightbox();
    } else if (caseModal && !caseModal.hidden) {
      closeCaseModal();
    }
  }
});

// Open deep-linked #case/<slug> on initial load & hash changes
const syncHashModal = () => {
  const match = window.location.hash.match(/^#case\/([a-z0-9-]+)$/i);
  if (match) {
    renderCaseStudyModal(match[1]);
  } else if (activeCaseSlug) {
    closeCaseModal();
  }
};
syncHashModal();
window.addEventListener('hashchange', syncHashModal);

// Hero mascot: mounted after window load + idle so it never competes with the LCP poster.
let heroMascot = null;
let turnTimer = 0;
let greetTimer = 0;

/** Briefly shows the three-quarter pose (as if turning to look), then back to front. */
function mascotLookAt() {
  if (!heroMascot) return;
  clearTimeout(turnTimer);
  heroMascot.setPose('three-quarter');
  turnTimer = window.setTimeout(() => heroMascot?.setPose('front'), 1400);
}

function initHeroMascot() {
  const host = document.getElementById('hero-mascot');
  if (!host) return;
  const low = getDeviceTier() === 'low';
  import('./mascot/mascot.js').then(({ mountMascot }) => {
    heroMascot = mountMascot(host, { size: 200, base: '/mascot/' });
    const hit = host.querySelector('.mascot__flip');
    const greet = (ms) => heroMascot.say(t('mascot.greeting'), { duration: ms });
    greetTimer = window.setTimeout(() => greet(5000), 600);
    hit?.addEventListener('pointerenter', () => greet(4000));
    hit?.addEventListener('pointerleave', () => { clearTimeout(greetTimer); });
    if (low) host.classList.add('is-static');
  });
}
{
  const go = () => ('requestIdleCallback' in window ? window.requestIdleCallback(initHeroMascot, { timeout: 2500 }) : window.setTimeout(initHeroMascot, 800));
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}

// Hero rig: a static poster is in the HTML; the Three.js scene is imported lazily (idle, first interaction, or the Load 3D button).
let workbench = null;
let workbenchPromise = null;

function loadWorkbench() {
  if (!rigCanvasHost) return Promise.resolve(null);
  if (workbenchPromise) return workbenchPromise;
  rigShell?.classList.add('is-loading');
  if (rigLoadBtn) rigLoadBtn.hidden = true;
  workbenchPromise = import('./three/workbenchScene.js')
    .then(({ initWorkbenchScene }) => {
      workbench = initWorkbenchScene(rigCanvasHost, {
        quality: getRenderQuality(probeDeviceTier()),
        onHoverChange(id, pos) {
          updateTooltip(id, pos);
          if (id && id !== 'lamp') {
            setActiveStationPill(id);
          } else if (!id) {
            setActiveStationPill(null);
          }
        },
        onSelectStation(id) {
          mascotLookAt();
          setActiveStationPill(id);
          jumpToStationWork(id);
        },
        onModeChange(mode) {
          currentMood = mode;
          updateMoodButtonText();
        },
      });
      if (workbench) {
        // The first frame is already drawn; fade the poster out on the next frame.
        window.requestAnimationFrame(() => rigShell?.classList.add('is-live'));
      } else if (rigFallback) {
        rigFallback.hidden = false;
      }
      return workbench;
    })
    .catch(() => {
      if (rigFallback) rigFallback.hidden = false;
      return null;
    })
    .finally(() => rigShell?.classList.remove('is-loading'));
  return workbenchPromise;
}

/** Runs fn once the scene exists (loading it first if needed). */
function withWorkbench(fn) {
  if (workbench) fn(workbench);
  else loadWorkbench().then((w) => w && fn(w));
}

function scheduleWorkbench() {
  if (!rigShell || !rigCanvasHost) return;
  // Low tier keeps the poster; 3D only on request. The WebGL probe is not free, so it runs at the first trigger, not at startup.
  const showLoadButton = () => {
    if (rigLoadBtn && !workbenchPromise) rigLoadBtn.hidden = false;
  };
  if (getDeviceTier() === 'low') {
    showLoadButton();
    return;
  }

  // Any interaction wins: hovering/focusing the rig, or the first scroll, wheel, tap, click or key press.
  const start = () => {
    if (probeDeviceTier() === 'low') showLoadButton();
    else loadWorkbench();
  };
  ['pointerenter', 'pointerdown', 'focusin'].forEach((type) => rigShell.addEventListener(type, start, { once: true, passive: true }));
  ['scroll', 'wheel', 'pointermove', 'pointerdown', 'keydown', 'touchstart'].forEach((type) =>
    window.addEventListener(type, start, { once: true, passive: true })
  );

  // Otherwise: 10 s after window load, once the browser is idle, and only when the rig is (nearly) on screen.
  const afterLoad = new Promise((resolve) => {
    const idle = () => window.setTimeout(() => ('requestIdleCallback' in window ? window.requestIdleCallback(resolve, { timeout: 3000 }) : resolve()), 10000);
    if (document.readyState === 'complete') idle();
    else window.addEventListener('load', idle, { once: true });
  });
  const nearViewport = new Promise((resolve) => {
    if (!('IntersectionObserver' in window)) return resolve();
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          resolve();
        }
      },
      { rootMargin: '0px 0px 600px 0px' }
    );
    io.observe(rigShell);
  });
  Promise.all([afterLoad, nearViewport]).then(start);
}

scheduleWorkbench();
rigLoadBtn?.addEventListener('click', loadWorkbench);

rigMoodToggle?.addEventListener('click', () => {
  withWorkbench((w) => w.toggleMood());
});

rigResetBtn?.addEventListener('click', () => {
  workbench?.resetView();
  setActiveStationPill(null);
});

stationButtons.forEach((btn) => {
  const stationId = btn.dataset.station;
  btn.addEventListener('mouseenter', () => {
    withWorkbench((w) => w.focusStation(stationId));
    setActiveStationPill(stationId);
  });
  btn.addEventListener('click', () => {
    mascotLookAt();
    withWorkbench((w) => w.focusStation(stationId));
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

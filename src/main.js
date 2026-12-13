import './styles/main.css';
import { projects } from './content/projects.ts';
import {
  CONTACT_EMAIL,
  ORIGINS_PROJECTS,
  translations,
} from './data/content.js';
import './mascot/mascot.css';
import './mascot/presence.css';
import { pictureHTML } from './mascot/mascot.js';
import { initCityMap } from './city/cityMap.js';
import { getDeviceTier, getRenderQuality, probeDeviceTier } from './perf/deviceTier.js';

getDeviceTier(); // sets <html data-tier> from the cheap signals right away; refined after the WebGL probe

const VALID_FILTERS = new Set(['all', 'product', 'client', 'research', 'origins']);
const initialFilterParam = new URLSearchParams(window.location.search).get('filter');
let currentLang = localStorage.getItem('portfolio-language') === 'id' ? 'id' : 'en';
let currentMood = 'day';
let currentFilter = VALID_FILTERS.has(initialFilterParam) ? initialFilterParam : 'all';
let activeCaseSlug = null;
let lastModalTrigger = null;
let lastLightboxTrigger = null;
let cityMap = null;
let showcaseHandle = null;
let showcaseToken = 0;
let presence = null; // hero/companion mascots, set once they are loaded (idle)

const langToggle = document.querySelector('[data-lang-toggle]');
const menuBtn = document.getElementById('menu-btn');
const navList = document.getElementById('nav-list');
const navItems = document.querySelectorAll('.nav-item');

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

/** The modal presenter's line: the project's existing role (the summary sits right below, so don't echo it); falls back to the summary's first sentence. */
function presenterLine(project) {
  const role = project.role && loc(project.role);
  if (role) return t('mascot.role').replace('{role}', role);
  const text = loc(project.summary);
  const m = text.match(/^.+?[.!?](?=\s|$)/);
  return m ? m[0] : text;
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

  const imgW = project.image.width || 1440;
  const imgH = project.image.height || 900;

  return `
    <article class="work-card ${isFeatured ? 'work-card-featured' : ''}" id="work-${escapeHtml(project.slug)}" data-project-slug="${escapeHtml(project.slug)}">
      <button class="work-media work-media-trigger ${mediaClass}" type="button" data-open-case="${escapeHtml(project.slug)}" aria-label="${escapeHtml(ctaLabel)}: ${escapeHtml(project.name)}">
        <img src="${escapeHtml(project.image.src)}" width="${imgW}" height="${imgH}" alt="${escapeHtml(loc(project.image.alt))}" loading="${isFeatured ? 'eager' : 'lazy'}" decoding="async">
        <span class="work-media-cue" aria-hidden="true">${escapeHtml(ctaLabel)} →</span>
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
  const mediaInner = `<img src="${escapeHtml(item.image)}" width="1280" height="800" alt="${escapeHtml(loc(item.alt))}" loading="lazy" decoding="async">`;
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

function unmountShowcase() {
  showcaseToken += 1; // invalidates any mount still awaiting
  showcaseHandle?.unmount();
  showcaseHandle = null;
}

/** Lazy 3D stage at the top of the modal. Low tier or a failed mount leaves the evidence media as the fallback. */
async function mountModalShowcase(slug) {
  const token = ++showcaseToken;
  const box = caseBody.querySelector('[data-showcase]');
  if (!box) return;
  let handle = null;
  try {
    const { mountShowcase } = await import('./showcase/index.js');
    handle = await mountShowcase(slug, box, { tier: document.documentElement.dataset.tier || getDeviceTier(), lang: currentLang });
  } catch {
    handle = null;
  }
  if (token !== showcaseToken || caseModal.hidden || !box.isConnected) {
    handle?.unmount(); // modal closed or switched during the await
    return;
  }
  if (handle) {
    showcaseHandle = handle;
    box.dataset.live = '1';
  } else {
    box.parentElement?.classList.add('is-solo'); // nothing to stand beside: compact presenter
    box.remove();
  }
}

function renderCaseStudyModal(slug) {
  const idx = projects.findIndex((p) => p.slug === slug);
  if (idx === -1) return;
  unmountShowcase();
  const project = projects[idx];
  activeCaseSlug = slug;

  caseModalTitle.textContent = project.name;
  caseStatusSlot.innerHTML = `${getStatusBadgeHtml(project.status)} <span class="work-year">${escapeHtml(project.year)}</span>`;

  const canShow3d = (document.documentElement.dataset.tier || getDeviceTier()) !== 'low';
  const hasDiagram = Boolean(project.diagram);

  const stage3dMarkup = `
    <div class="case-stage${canShow3d ? '' : ' is-solo'}">
      ${canShow3d ? '<div class="case-3d" data-showcase></div>' : ''}
      <aside class="case-presenter">
        <p class="case-presenter__bubble" role="status" aria-live="polite">${escapeHtml(presenterLine(project))}</p>
        <span class="case-presenter__pic">${pictureHTML('front', 280)}</span>
        <img class="case-presenter__avatar" src="/mascot/avatar-192.webp" width="48" height="48" alt="" loading="lazy" decoding="async">
      </aside>
    </div>`;

  const spotlightMarkup = hasDiagram
    ? (() => {
        const dg = project.diagram;
        const hasDark = Boolean(dg.srcDark);
        const initialSrc = hasDark ? dg.srcDark : dg.src;
        const cap = loc(dg.caption) || loc(dg.alt);
        return `
      <section class="bp-stage ${hasDark ? 'is-dark' : 'is-light'}" data-bp-stage aria-label="${escapeHtml(t('modal.architecture'))}">
        <div class="bp-toolbar">
          <div class="bp-toolbar-left">
            <span class="bp-label">
              <span class="bp-led" aria-hidden="true"></span>
              <span>${escapeHtml(t('modal.architecture'))}</span>
            </span>
            ${
              canShow3d
                ? `<div class="bp-mode-tabs" role="tablist" aria-label="Visual mode">
                    <button class="bp-tab is-active" type="button" role="tab" aria-selected="true" data-stage-tab="flow">${escapeHtml(t('modal.tabFlow'))}</button>
                    <button class="bp-tab" type="button" role="tab" aria-selected="false" data-stage-tab="3d">${escapeHtml(t('modal.tab3d'))}</button>
                  </div>`
                : ''
            }
          </div>

          <div class="bp-toolbar-right" data-flow-controls>
            ${
              hasDark
                ? `<div class="bp-theme-group" role="group" aria-label="Diagram theme">
                    <button class="bp-ctrl is-active" type="button" aria-pressed="true" data-bp-theme="dark" data-src="${escapeHtml(dg.srcDark)}">${escapeHtml(t('modal.themeDark'))}</button>
                    <button class="bp-ctrl" type="button" aria-pressed="false" data-bp-theme="light" data-src="${escapeHtml(dg.src)}">${escapeHtml(t('modal.themeLight'))}</button>
                  </div>`
                : ''
            }
            <button class="bp-expand-btn" type="button" data-bp-zoom data-zoom-src="${escapeHtml(initialSrc)}" data-zoom-caption="${escapeHtml(cap)}" data-zoom-dark="${hasDark ? '1' : '0'}">
              <span>${escapeHtml(t('modal.zoomBtn'))}</span>
              <span aria-hidden="true">⤢</span>
            </button>
          </div>
        </div>

        <figure class="bp-flow-view" data-stage-panel="flow">
          <button class="bp-canvas-btn" type="button" data-bp-zoom data-zoom-src="${escapeHtml(initialSrc)}" data-zoom-caption="${escapeHtml(cap)}" data-zoom-dark="${hasDark ? '1' : '0'}" aria-label="${escapeHtml(t('modal.zoomBtn'))}: ${escapeHtml(project.name)}">
            <img class="bp-img" data-bp-img src="${escapeHtml(initialSrc)}" width="${dg.width}" height="${dg.height}" alt="${escapeHtml(loc(dg.alt))}" decoding="async">
          </button>
          <figcaption class="bp-foot">
            <span>${escapeHtml(cap)}</span>
            <em>${escapeHtml(t('modal.zoomHint'))}</em>
          </figcaption>
        </figure>

        ${canShow3d ? `<div class="bp-3d-view" data-stage-panel="3d" hidden>${stage3dMarkup}</div>` : ''}
      </section>`;
      })()
    : stage3dMarkup;

  const areasMarkup =
    project.areas && project.areas.length
      ? `<section class="case-section case-breakdown">
          <div class="case-breakdown-head">
            <h3 class="case-section-title">${escapeHtml(t('modal.whatIBuilt'))}</h3>
            <div class="area-tabs" role="tablist" aria-label="${escapeHtml(t('modal.whatIBuilt'))}">
              <button class="area-tab is-active" type="button" role="tab" aria-selected="true" data-area-tab="highlights">${escapeHtml(t('modal.overviewTab'))}</button>
              ${project.areas
                .map(
                  (g) =>
                    `<button class="area-tab" type="button" role="tab" aria-selected="false" data-area-tab="${escapeHtml(g.area)}">${escapeHtml(t(`area.${g.area}`) || g.area)}</button>`
                )
                .join('')}
              <button class="area-tab" type="button" role="tab" aria-selected="false" data-area-tab="all">${escapeHtml(t('modal.allTab'))}</button>
            </div>
          </div>

          <ul class="area-ledger" data-area-panel="highlights">
            ${project.areas
              .map((g) => {
                const items = loc(g.items) || [];
                const extra = items.length - 1;
                return `
              <li class="area-ledger-row">
                <span class="area-ledger-tag">${escapeHtml(t(`area.${g.area}`) || g.area)}</span>
                <p class="area-ledger-text">${escapeHtml(items[0] || '')}</p>
                ${
                  extra > 0
                    ? `<button class="area-ledger-more" type="button" data-area-jump="${escapeHtml(g.area)}">+${extra}</button>`
                    : ''
                }
              </li>`;
              })
              .join('')}
          </ul>

          ${project.areas
            .map(
              (g) => `
          <div class="area-detail-panel" data-area-panel="${escapeHtml(g.area)}" hidden>
            <ul class="case-bullet-list">
              ${(loc(g.items) || []).map((li) => `<li>${escapeHtml(li)}</li>`).join('')}
            </ul>
          </div>`
            )
            .join('')}

          <div class="case-areas" data-area-panel="all" hidden>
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
                const mw = item.width || 1440;
                const mh = item.height || 900;
                return `
                  <figure class="case-media-card">
                    <button class="case-zoom-trigger" type="button" data-zoom-src="${escapeHtml(item.src)}" data-zoom-caption="${escapeHtml(cap)}">
                      <img src="${escapeHtml(item.src)}" width="${mw}" height="${mh}" alt="${escapeHtml(loc(item.alt))}" loading="lazy" decoding="async">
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

  const actionLinksMarkup = `
    <div class="case-action-row">
      ${
        publicLinks.length
          ? publicLinks
              .map(
                (l, i) =>
                  `<a class="btn ${i === 0 ? 'btn-primary' : 'btn-secondary'} case-ext-link" href="${escapeHtml(l.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.label)} ↗</a>`
              )
              .join('')
          : ''
      }
      ${
        project.caseStudy !== false
          ? `<a class="btn btn-secondary case-ext-link" href="/work/${escapeHtml(project.slug)}/">${escapeHtml(t('modal.openPage'))} <span aria-hidden="true">→</span></a>`
          : ''
      }
      ${project.statusNote ? `<span class="case-status-note">${escapeHtml(loc(project.statusNote))}</span>` : ''}
    </div>`;

  caseBody.innerHTML = `
    <div class="case-intro">
      <p class="case-summary">${escapeHtml(loc(project.summary))}</p>
      ${project.headline ? `<p class="case-headline">${escapeHtml(project.headline)}</p>` : ''}

      <dl class="case-facts-strip">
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
            ? `<div class="case-facts-wide"><dt>${escapeHtml(t('modal.team'))}</dt><dd>${escapeHtml(loc(project.team))}</dd></div>`
            : ''
        }
      </dl>

      ${actionLinksMarkup}
    </div>

    ${spotlightMarkup}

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
    ${evidenceMarkup}

    <section class="case-section">
      <h3 class="case-section-title">${escapeHtml(t('modal.stack'))}</h3>
      <ul class="chip-grid">
        ${project.stack.map((s) => `<li class="chip">${escapeHtml(s)}</li>`).join('')}
      </ul>
    </section>
  `;

  const wasClosed = caseModal.hidden;
  if (wasClosed && document.activeElement instanceof HTMLElement) {
    lastModalTrigger = document.activeElement;
  }
  caseSheet.scrollTop = 0;
  caseModal.hidden = false;
  document.body.classList.add('modal-open');
  if (wasClosed) {
    document.getElementById('case-close-btn')?.focus({ preventScroll: true });
  }
  // Auto-mount 3D immediately only for projects without a workflow diagram; diagram projects mount 3D lazily when the user taps the 3D tab.
  if (!hasDiagram && canShow3d) mountModalShowcase(slug);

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
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#case/${slug}`);
  }
}

function closeCaseModal() {
  if (!caseModal || caseModal.hidden) return;
  caseModal.hidden = true;
  unmountShowcase();
  activeCaseSlug = null;
  document.body.classList.remove('modal-open');
  caseBody.querySelectorAll('video').forEach((v) => v.pause());
  cityMap?.onModalClosed();
  if (window.location.hash.startsWith('#case/')) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#works`);
  }
  if (lastModalTrigger && lastModalTrigger.isConnected) {
    lastModalTrigger.focus({ preventScroll: true });
  }
  lastModalTrigger = null;
}

function openLightbox(src, caption, isDark = false) {
  if (!lightbox || !lightboxImg) return;
  if (lightbox.hidden && document.activeElement instanceof HTMLElement) {
    lastLightboxTrigger = document.activeElement;
  }
  lightboxImg.src = src;
  lightboxImg.alt = caption || '';
  lightbox.classList.toggle('is-dark-media', Boolean(isDark));
  if (lightboxCaption) lightboxCaption.textContent = caption || '';
  lightbox.hidden = false;
  document.body.classList.add('lightbox-open');
  lightbox.querySelector('.lightbox-close')?.focus({ preventScroll: true });
}

function closeLightbox() {
  if (!lightbox || lightbox.hidden) return;
  lightbox.hidden = true;
  document.body.classList.remove('lightbox-open');
  if (lightboxImg) lightboxImg.src = '';
  if (lastLightboxTrigger && lastLightboxTrigger.isConnected) {
    lastLightboxTrigger.focus({ preventScroll: true });
  }
  lastLightboxTrigger = null;
}

function updateMoodButtonText() {
  cityMap?.updateMood();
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
  presence?.refreshText();
  if (gridRendered) renderWorksGrid();
  if (activeCaseSlug) {
    renderCaseStudyModal(activeCaseSlug);
  }
}

function setWorkFilter(filterName, syncUrl = true) {
  if (!VALID_FILTERS.has(filterName)) return;
  currentFilter = filterName;
  filterButtons.forEach((btn) => {
    const active = btn.dataset.workFilter === filterName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
  if (syncUrl) {
    const url = new URL(window.location.href);
    if (filterName === 'all') url.searchParams.delete('filter');
    else url.searchParams.set('filter', filterName);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }
  renderWorksGrid();
}

// Initialize language, filter state, grid & year
// The static HTML is already the English copy, so only a stored Indonesian preference needs a first pass.
if (currentLang !== 'en') applyLanguage(currentLang);
if (currentFilter !== 'all') {
  filterButtons.forEach((btn) => {
    const active = btn.dataset.workFilter === currentFilter;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
  });
} else {
  filterButtons.forEach((btn) => {
    btn.tabIndex = btn.dataset.workFilter === 'all' ? 0 : -1;
  });
}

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

// Works filter buttons + WAI-ARIA tablist Arrow/Home/End keyboard navigation
const filterList = Array.from(filterButtons);
filterList.forEach((btn, idx) => {
  btn.addEventListener('click', () => setWorkFilter(btn.dataset.workFilter));
  btn.addEventListener('keydown', (e) => {
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % filterList.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + filterList.length) % filterList.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = filterList.length - 1;
    if (next !== -1) {
      e.preventDefault();
      filterList[next].focus();
      setWorkFilter(filterList[next].dataset.workFilter);
    }
  });
});

// Sticky header scroll elevation & active-section scroll-spy
const siteHeader = document.getElementById('site-header');
const updateHeaderScroll = () => {
  siteHeader?.classList.toggle('is-scrolled', window.scrollY > 12);
};
updateHeaderScroll();
window.addEventListener('scroll', updateHeaderScroll, { passive: true });

if ('IntersectionObserver' in window && navItems.length) {
  const sectionMap = new Map();
  navItems.forEach((link) => {
    const id = link.getAttribute('href')?.replace(/^#/, '');
    const target = id ? document.getElementById(id) : null;
    if (target) sectionMap.set(target, link);
  });
  const spy = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!visible) return;
      const activeLink = sectionMap.get(visible.target);
      navItems.forEach((lnk) => {
        const on = lnk === activeLink;
        lnk.classList.toggle('is-active', on);
        if (on) lnk.setAttribute('aria-current', 'location');
        else lnk.removeAttribute('aria-current');
      });
    },
    { rootMargin: '-32% 0px -54% 0px', threshold: [0, 0.2, 0.5] }
  );
  sectionMap.forEach((_lnk, el) => spy.observe(el));
}

// Delegated clicks for opening Case Study modal & Lightbox zoom
worksMount?.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-open-case]');
  if (!trigger) return;
  presence?.look();
  renderCaseStudyModal(trigger.dataset.openCase);
});

caseModal?.addEventListener('click', (event) => {
  if (event.target.closest('[data-modal-close]')) {
    closeCaseModal();
    return;
  }

  // Switch between Workflow Diagram and 3D Scene inside Blueprint Spotlight
  const stageTab = event.target.closest('[data-stage-tab]');
  if (stageTab) {
    const target = stageTab.dataset.stageTab;
    const stage = stageTab.closest('[data-bp-stage]');
    if (!stage) return;
    stage.querySelectorAll('[data-stage-tab]').forEach((btn) => {
      const active = btn === stageTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    stage.querySelectorAll('[data-stage-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.stagePanel !== target;
    });
    const flowCtrls = stage.querySelector('[data-flow-controls]');
    if (flowCtrls) flowCtrls.hidden = target !== 'flow';
    if (target === '3d' && activeCaseSlug && !showcaseHandle) {
      mountModalShowcase(activeCaseSlug);
    }
    return;
  }

  // Switch Dark Blueprint vs Light Sheet diagram theme
  const themeBtn = event.target.closest('[data-bp-theme]');
  if (themeBtn) {
    const stage = themeBtn.closest('[data-bp-stage]');
    const nextSrc = themeBtn.dataset.src;
    const isDark = themeBtn.dataset.bpTheme === 'dark';
    if (!stage || !nextSrc) return;
    stage.classList.toggle('is-dark', isDark);
    stage.classList.toggle('is-light', !isDark);
    stage.querySelectorAll('[data-bp-theme]').forEach((btn) => {
      const active = btn === themeBtn;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    const img = stage.querySelector('[data-bp-img]');
    if (img) img.src = nextSrc;
    stage.querySelectorAll('[data-bp-zoom]').forEach((z) => {
      z.dataset.zoomSrc = nextSrc;
      z.dataset.zoomDark = isDark ? '1' : '0';
    });
    return;
  }

  // Switch breakdown area tabs (or click "+N" row jump)
  const areaTrigger = event.target.closest('[data-area-tab], [data-area-jump]');
  if (areaTrigger) {
    const target = areaTrigger.dataset.areaTab || areaTrigger.dataset.areaJump;
    const section = areaTrigger.closest('.case-breakdown');
    if (!section || !target) return;
    section.querySelectorAll('[data-area-tab]').forEach((btn) => {
      const active = btn.dataset.areaTab === target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    section.querySelectorAll('[data-area-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.areaPanel !== target;
    });
    return;
  }

  const zoomBtn = event.target.closest('[data-zoom-src]');
  if (zoomBtn) {
    openLightbox(zoomBtn.dataset.zoomSrc, zoomBtn.dataset.zoomCaption, zoomBtn.dataset.zoomDark === '1');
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

// Mascot presence (hero greeter + parabolic leap, scroll companion, contact greeter): loaded after window load + idle, or immediately on first map selection.
let presencePromise = null;
const ensurePresence = () => {
  if (presence) return Promise.resolve(presence);
  if (!presencePromise) {
    presencePromise = import('./mascot/presence.js').then(({ initPresence }) => {
      presence = initPresence({ projects, t });
      return presence;
    });
  }
  return presencePromise;
};
{
  const go = () => ('requestIdleCallback' in window ? window.requestIdleCallback(ensurePresence, { timeout: 2200 }) : window.setTimeout(ensurePresence, 600));
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}

// Hero project map: static poster + pins in the HTML; the Three.js city is imported lazily (idle, first interaction, or the Load 3D button).
cityMap = initCityMap({
  projects,
  t,
  loc,
  openCase: (slug) => renderCaseStudyModal(slug),
  react: (slug) => presence?.react(slug),
  leapInto: async (slug, targetPt, onLand) => {
    const p = await ensurePresence();
    return p?.leapInto(slug, targetPt, onLand);
  },
  leapBack: (fromPt) => presence?.leapBack(fromPt),
  getDeviceTier,
  probeDeviceTier,
  getRenderQuality,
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

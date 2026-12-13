// Generates the static /work/ pages (index + one per case study) and public/sitemap.xml.
// Reads src/content/*.ts through Vite (already a devDependency). Run by `predev` and `prebuild`. Output in /work/ is build output (gitignored).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { labels, chromeFallback } from '../src/data/work/labels.js';
import { translations } from '../src/data/content.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Single source of truth: the TypeScript content in src/content/. Vite's ssrLoadModule strips the
// types and resolves the extensionless imports, so no copy of the data lives in this script.
const vite = await createServer({
  root: ROOT,
  configFile: false,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
let projects;
let caseStudies;
try {
  ({ projects, caseStudies } = await vite.ssrLoadModule('/src/content/projects.ts'));
} finally {
  await vite.close();
}
const SITE = 'https://www.abdussalim.my.id';
const PERSON = 'Abdus Salim';
const LANGS = ['en', 'id'];

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonScript = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
const ogFor = (p) => abs(p.ogImage ?? `/og/${p.slug}.jpg`);
const abs = (p) => (/^https?:/.test(p) ? p : SITE + p);

/** Per-page dictionary: every translatable string registers itself and returns its markup attribute. */
class Dict {
  constructor() {
    this.d = { en: {}, id: {} };
  }
  set(key, en, id) {
    this.d.en[key] = en;
    this.d.id[key] = id;
    return key;
  }
  /** data-i18n attribute for a {en,id} pair; returns [attr, escapedEnglishText]. */
  text(key, pair) {
    this.set(key, pair.en, pair.id);
    return [` data-i18n="${esc(key)}"`, esc(pair.en)];
  }
  /** data-i18n-<kind> attribute (alt, label). Returns the attribute string with the English value. */
  attr(kind, htmlAttr, key, pair) {
    this.set(key, pair.en, pair.id);
    return ` ${htmlAttr}="${esc(pair.en)}" data-i18n-${kind}="${esc(key)}"`;
  }
}

// Shared chrome strings: prefer the live home dictionary, fall back to the copy in labels.js.
const chromeKeys = Object.keys(chromeFallback.en);
function chrome(d) {
  for (const k of chromeKeys) {
    d.set(k, translations?.en?.[k] ?? chromeFallback.en[k], translations?.id?.[k] ?? chromeFallback.id[k]);
  }
}

const L = (group, key) => ({ en: labels.en[group][key], id: labels.id[group][key] });
const LN = (group, sub, key) => ({ en: labels.en[group][sub][key], id: labels.id[group][sub][key] });

/** A tagged element holding translatable text. */
function el(d, tag, cls, key, pair, extra = '') {
  const [a, t] = d.text(key, pair);
  return `<${tag}${cls ? ` class="${cls}"` : ''}${extra}${a}>${t}</${tag}>`;
}

function header(d) {
  const nav = (href, key, fallback) => `<li><a class="nav-item" href="${href}"${d.text(key, { en: d.d.en[key], id: d.d.id[key] })[0]}>${esc(d.d.en[key] ?? fallback)}</a></li>`;
  return `<a class="skip-link" href="#main-content">Skip to main content</a>
  <header class="site-header" id="site-header">
    <div class="shell header-inner">
      <a class="brand" href="/" aria-label="Abdus Salim home">
        <span class="brand-mark" aria-hidden="true"></span>
        <span class="brand-name" translate="no">Abdus Salim</span>
        <span class="brand-role" data-i18n="nav.role">${esc(d.d.en['nav.role'])}</span>
      </a>

      <nav class="header-nav" aria-label="Primary navigation">
        <ul class="nav-list" id="nav-list">
          ${nav('/#works', 'nav.works', 'Works')}
          ${nav('/#experience', 'nav.experience', 'Experience')}
          ${nav('/#contact', 'nav.contact', 'Contact')}
        </ul>

        <div class="header-controls">
          <button class="lang-btn" type="button" data-lang-toggle aria-label="Ganti ke Bahasa Indonesia">ID</button>
          <button class="menu-btn" type="button" id="menu-btn" aria-label="Toggle navigation" aria-expanded="false" aria-controls="nav-list">
            <span></span>
            <span></span>
          </button>
        </div>
      </nav>
    </div>
  </header>`;
}

function footer(d) {
  return `<footer class="site-footer">
    <div class="shell footer-inner">
      <p><span data-i18n="footer.note">${esc(d.d.en['footer.note'])}</span> · &copy; <span id="year"></span></p>
      <a class="footer-link" href="/portfolio/" data-i18n="footer.originsLink">${esc(d.d.en['footer.originsLink'])}</a>
    </div>
  </footer>`;
}

function lightboxDialog(d) {
  const lbl = (kind, key) => d.attr('label', 'aria-label', `ui.${key}`, L('work', key));
  return `<dialog class="lb" id="lightbox" aria-label="Image viewer">
    <div class="lb-bar">
      <button type="button" class="lb-btn" data-lb-prev${lbl('label', 'prev')}><span aria-hidden="true">←</span></button>
      <button type="button" class="lb-btn" data-lb-next${lbl('label', 'nextImage')}><span aria-hidden="true">→</span></button>
      <button type="button" class="lb-btn lb-close" data-lb-close${lbl('label', 'close')}><span aria-hidden="true">×</span></button>
    </div>
    <figure class="lb-figure">
      <img class="lb-img" alt="" decoding="async">
      <figcaption class="lb-caption"></figcaption>
    </figure>
  </dialog>`;
}

function page({ d, title, description, canonical, ogImage, ogImageAlt, jsonLd, body, metaTitleKey }) {
  const t = esc(title);
  const desc = esc(description);
  const dictJson = jsonScript(d.d);
  return `<!DOCTYPE html>
<!-- Generated by scripts/gen-work-pages.mjs. Do not edit. -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${desc}">
  <meta name="theme-color" content="#EEF2F7">
  <title>${t}</title>

  <link rel="canonical" href="${canonical}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${canonical}">
  <meta property="og:title" content="${t}">
  <meta property="og:description" content="${desc}">
  <meta property="og:image" content="${esc(ogImage)}">
  <meta property="og:image:alt" content="${esc(ogImageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${t}">
  <meta name="twitter:description" content="${desc}">
  <meta name="twitter:image" content="${esc(ogImage)}">

  <link rel="icon" href="/mascot/favicon-32.png" type="image/png" sizes="32x32">
  <link rel="apple-touch-icon" href="/mascot/apple-touch-icon-180.png">
  <script type="application/ld+json">${jsonScript(jsonLd)}</script>
</head>
<body data-title-key="${metaTitleKey}">
  ${header(d)}

${body}

  ${footer(d)}

  ${lightboxDialog(d)}

  <script type="application/json" id="work-i18n">${dictJson}</script>
  <script type="module" src="/src/work.js"></script>
</body>
</html>
`;
}

/* ---------- case study page ---------- */

function statusBadge(d, status) {
  const key = `ui.status.${status}`;
  const [a, t] = d.text(key, LN('work', 'statusLabel', status));
  return `<span class="cs-badge" data-status="${status}"><span class="cs-badge-dot" aria-hidden="true"></span><span${a}>${t}</span></span>`;
}

function steps(d, prefix, pair) {
  return `<ul class="cs-steps">${pair.en
    .map((_, i) => `<li>${el(d, 'span', '', `${prefix}.${i}`, { en: pair.en[i], id: pair.id[i] ?? pair.en[i] })}</li>`)
    .join('')}</ul>`;
}

function evidenceItems(p) {
  const out = [];
  for (const m of p.media ?? []) {
    if (m.kind === 'image' || m.kind === 'video') out.push(m);
  }
  if (!out.some((m) => m.kind === 'image' || m.kind === 'video')) {
    // No media: the card image is the single evidence figure.
    out.push({ kind: 'image', src: p.image.src, width: p.image.width, height: p.image.height, alt: p.image.alt, caption: undefined });
  }
  return out;
}

function evidence(d, p) {
  const items = evidenceItems(p);
  let landscape = -1;
  let eager = false;
  const lis = items.map((m, i) => {
    if (m.kind === 'video') {
      const cap = `ev-cap-${i}`;
      const [ca, ct] = d.text(`${p.slug}.media.${i}.caption`, m.caption);
      return `<li class="cs-ev cs-ev-video"><figure>
          <video controls muted playsinline preload="none" poster="${esc(m.poster)}" width="${m.width}" height="${m.height}" style="aspect-ratio:${m.width} / ${m.height}" aria-describedby="${cap}">${
            m.webm ? `<source src="${esc(m.webm)}" type="video/webm">` : ''
          }<source src="${esc(m.mp4)}" type="video/mp4"></video>
          <figcaption id="${cap}"${ca}>${ct}</figcaption>
        </figure></li>`;
    }
    const portrait = m.height > m.width;
    if (!portrait) landscape++;
    const span = portrait ? 'cs-ev-portrait' : landscape % 2 === 0 ? 'cs-ev-wide' : 'cs-ev-mid';
    const altAttr = d.attr('alt', 'alt', `${p.slug}.media.${i}.alt`, m.alt);
    const loading = eager ? 'eager' : 'lazy';
    eager = false;
    const cap = m.caption ? el(d, 'figcaption', '', `${p.slug}.media.${i}.caption`, m.caption) : '';
    return `<li class="cs-ev ${span}"><figure>
          <button type="button" class="cs-zoom" data-lightbox="evidence" data-full="${esc(m.src)}">
            <img src="${esc(m.src)}" width="${m.width}" height="${m.height}"${altAttr} loading="${loading}" decoding="async">
            <span class="cs-zoom-tag" aria-hidden="true">+</span>
          </button>
          ${cap}
        </figure></li>`;
  });
  return `<section class="cs-section" aria-labelledby="evidence">
        ${el(d, 'h2', 'cs-label', 'ui.evidence', L('work', 'evidence'), ' id="evidence"')}
        <ul class="cs-evidence">${lis.join('\n')}</ul>
      </section>`;
}

function caseStudyPage(p) {
  const d = new Dict();
  chrome(d);
  const url = `${SITE}/work/${p.slug}/`;
  const idx = caseStudies.findIndex((c) => c.slug === p.slug);
  const next = caseStudies[(idx + 1) % caseStudies.length];

  const parts = [];

  // head
  const metaBits = [];
  if (p.status) metaBits.push(statusBadge(d, p.status));
  if (p.category) metaBits.push(el(d, 'span', 'cs-category', `ui.category.${p.category}`, LN('work', 'categoryLabel', p.category)));
  parts.push(`<header class="cs-head">
        ${metaBits.length ? `<div class="cs-meta">${metaBits.join('')}</div>` : ''}
        ${p.statusNote ? el(d, 'p', 'cs-note', `${p.slug}.statusNote`, p.statusNote) : ''}
        <h1 class="cs-title">${esc(p.name)}</h1>
        ${el(d, 'p', 'cs-summary', `${p.slug}.summary`, p.summary)}
      </header>`);

  // facts
  const fact = (labelKey, labelPair, valKey, valPair) =>
    `<div class="cs-fact"><dt${d.text(labelKey, labelPair)[0]}>${esc(labelPair.en)}</dt><dd${d.text(valKey, valPair)[0]}>${esc(valPair.en)}</dd></div>`;
  const facts = [fact('ui.role', L('work', 'role'), `${p.slug}.role`, p.role)];
  const periodPair = p.period ?? { en: p.year, id: p.year };
  facts.push(fact('ui.period', L('work', 'period'), `${p.slug}.period`, periodPair));
  if (p.team) facts.push(fact('ui.team', L('work', 'team'), `${p.slug}.team`, p.team));
  const stackLabel = el(d, 'dt', '', 'ui.stack', L('work', 'stack'));
  parts.push(`<dl class="cs-facts">
        ${facts.join('\n        ')}
        <div class="cs-fact cs-fact-stack">${stackLabel}<dd><ul class="tag-list" aria-label="${esc(p.name)}">${p.stack
          .map((s) => `<li>${esc(s)}</li>`)
          .join('')}</ul></dd></div>
      </dl>`);

  // actions
  const actions = [];
  if (p.url) {
    const vis = d.text('ui.visit', L('work', 'visit'));
    actions.push(
      `<a class="btn btn-primary" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><span${vis[0]}>${vis[1]}</span> <span>${esc(p.name)}</span><span aria-hidden="true">↗</span></a>`,
    );
  }
  (p.links ?? []).forEach((l, i) => {
    const [a, t] = d.text(`${p.slug}.link.${i}`, l.label);
    actions.push(
      `<a class="btn btn-secondary" href="${esc(l.href)}" target="_blank" rel="noopener noreferrer"><span${a}>${t}</span><span aria-hidden="true">↗</span></a>`,
    );
  });
  if (actions.length) parts.push(`<div class="cs-actions">${actions.join('')}</div>`);

  // metrics
  if (p.metrics?.length) {
    parts.push(`<section class="cs-metrics" aria-label="${esc(labels.en.work.metrics)}"${d.text('ui.metrics', L('work', 'metrics'))[0].replace('data-i18n', 'data-i18n-label')}>
        <dl class="cs-metric-grid">${p.metrics
          .map((m, i) => `<div class="cs-metric"><dd>${esc(m.value)}</dd>${el(d, 'dt', '', `${p.slug}.metric.${i}`, m.label)}</div>`)
          .join('')}</dl>
      </section>`);
  }

  // diagram spotlight (promoted above narrative so system workflow is the visual centerpiece)
  if (p.diagram) {
    const dg = p.diagram;
    const hasDark = Boolean(dg.srcDark);
    const initialSrc = hasDark ? dg.srcDark : dg.src;
    const altAttr = d.attr('alt', 'alt', `${p.slug}.diagram.alt`, dg.alt);
    const archLbl = d.text('ui.architecture', L('work', 'architecture'));
    const zoomLbl = d.text('ui.zoom', L('work', 'zoom'));
    const darkLbl = d.text('ui.themeDark', L('work', 'themeDark'));
    const lightLbl = d.text('ui.themeLight', L('work', 'themeLight'));
    const cap = dg.caption ? el(d, 'span', '', `${p.slug}.diagram.caption`, dg.caption) : '';
    parts.push(`<section class="cs-section cs-section-diagram" aria-labelledby="architecture">
        <div class="bp-stage ${hasDark ? 'is-dark' : 'is-light'}" data-bp-stage>
          <div class="bp-toolbar">
            <div class="bp-toolbar-left">
              <h2 class="bp-label" id="architecture">
                <span class="bp-led" aria-hidden="true"></span>
                <span${archLbl[0]}>${archLbl[1]}</span>
              </h2>
            </div>
            <div class="bp-toolbar-right">
              ${
                hasDark
                  ? `<div class="bp-theme-group" role="group" aria-label="Diagram theme">
                      <button type="button" class="bp-ctrl is-active" aria-pressed="true" data-bp-theme="dark" data-src="${esc(dg.srcDark)}"${darkLbl[0]}>${darkLbl[1]}</button>
                      <button type="button" class="bp-ctrl" aria-pressed="false" data-bp-theme="light" data-src="${esc(dg.src)}"${lightLbl[0]}>${lightLbl[1]}</button>
                    </div>`
                  : ''
              }
              <button type="button" class="bp-expand-btn" data-bp-zoom data-lightbox="diagram" data-full="${esc(initialSrc)}" data-dark="${hasDark ? '1' : '0'}">
                <span${zoomLbl[0]}>${zoomLbl[1]}</span>
                <span aria-hidden="true">⤢</span>
              </button>
            </div>
          </div>
          <figure class="bp-flow-view">
            <button type="button" class="bp-canvas-btn" data-bp-zoom data-lightbox="diagram" data-full="${esc(initialSrc)}" data-dark="${hasDark ? '1' : '0'}">
              <img class="bp-img" data-bp-img src="${esc(initialSrc)}" width="${dg.width}" height="${dg.height}"${altAttr} loading="eager" decoding="async">
            </button>
            <figcaption class="bp-foot">${cap}</figcaption>
          </figure>
        </div>
      </section>`);
  }

  // narrative
  const body = [];
  body.push(el(d, 'h2', 'cs-label', 'ui.challenge', L('work', 'challenge')));
  body.push(el(d, 'p', 'cs-lead', `${p.slug}.challenge`, p.challenge));
  body.push(el(d, 'h2', 'cs-label', 'ui.outcome', L('work', 'outcome')));
  body.push(el(d, 'p', 'cs-outcome', `${p.slug}.outcome`, p.outcome));
  if (p.areas) {
    body.push(el(d, 'h2', 'cs-label', 'ui.did', L('work', 'did')));
    body.push(
      `<div class="cs-areas">${p.areas
        .map(
          (a) => `<section aria-labelledby="area-${a.area}">
            ${el(d, 'h3', 'cs-area-title', `ui.area.${a.area}`, LN('work', 'areaLabel', a.area), ` id="area-${a.area}"`)}
            ${steps(d, `${p.slug}.area.${a.area}`, a.items)}
          </section>`,
        )
        .join('')}</div>`,
    );
  } else if (p.approach?.en?.length) {
    body.push(el(d, 'h2', 'cs-label', 'ui.approach', L('work', 'approach')));
    body.push(steps(d, `${p.slug}.approach`, p.approach));
  }
  parts.push(`<div class="cs-story">${body.join('\n        ')}</div>`);

  parts.push(evidence(d, p));

  // next
  const nextLabel = d.text('ui.next', L('work', 'next'));
  parts.push(`<footer class="cs-next">
        <a href="/work/${next.slug}/" class="cs-next-link">
          <span class="cs-label"${nextLabel[0]}>${nextLabel[1]}</span>
          <span class="cs-next-name">${esc(next.name)} <span aria-hidden="true">→</span></span>
        </a>
      </footer>`);

  const backKey = d.text('ui.back', L('work', 'back'));
  const main = `<main id="main-content" tabindex="-1" class="cs-page">
    <article class="shell">
      <a class="cs-back" href="/work/"><span aria-hidden="true">←</span> <span${backKey[0]}>${backKey[1]}</span></a>

      ${parts.join('\n\n      ')}
    </article>
  </main>`;

  d.set('meta.title', `${p.name} | ${PERSON}`, `${p.name} | ${PERSON}`);

  const creator = { '@type': 'Person', name: PERSON, url: SITE + '/' };
  let entity;
  if (p.schemaType === 'ScholarlyArticle') {
    entity = {
      '@type': 'ScholarlyArticle',
      headline: p.headline ?? p.name,
      url,
      sameAs: p.url,
      description: p.summary.en,
      datePublished: p.year,
      publisher: { '@type': 'Organization', name: 'Elsevier (Heliyon)' },
      author: creator,
    };
  } else if (p.schemaType === 'SoftwareApplication') {
    entity = {
      '@type': 'SoftwareApplication',
      name: p.name,
      applicationCategory: 'WebApplication',
      operatingSystem: 'Web',
      url: p.url ?? url,
      description: p.summary.en,
      creator,
    };
  } else if (p.schemaType === 'CreativeWork') {
    entity = { '@type': 'CreativeWork', name: p.name, url: p.url ?? url, description: p.summary.en, dateCreated: p.year, creator };
  } else {
    entity = { '@type': 'WebSite', name: p.name, url: p.url ?? url, description: p.summary.en, creator };
  }
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: PERSON, item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: labels.en.work.allWork, item: SITE + '/work/' },
          { '@type': 'ListItem', position: 3, name: p.name, item: url },
        ],
      },
      entity,
    ],
  };

  return page({
    d,
    title: `${p.name} | ${PERSON}`,
    description: p.summary.en,
    canonical: url,
    ogImage: ogFor(p),
    ogImageAlt: p.image.alt.en,
    jsonLd,
    body: main,
    metaTitleKey: 'meta.title',
  });
}

/* ---------- /work/ index ---------- */

function indexPage() {
  const d = new Dict();
  chrome(d);
  const url = `${SITE}/work/`;
  const wi = (k) => ({ en: labels.en.workIndex[k], id: labels.id.workIndex[k] });

  const cats = [];
  for (const p of projects) if (p.category && !cats.includes(p.category)) cats.push(p.category);

  const chip = (key, pair, filter, pressed) =>
    `<button type="button" class="wk-chip" data-filter="${filter}" aria-pressed="${pressed}"${d.text(key, pair)[0]}>${esc(pair.en)}</button>`;
  const chips = [chip('ui.all', wi('all'), 'all', true), ...cats.map((c) => chip(`ui.category.${c}`, LN('work', 'categoryLabel', c), c, false))].join('\n          ');

  const cards = projects
    .map((p, i) => {
      const wide = p.image.width / p.image.height > 2.2;
      const mediaCls = wide ? 'work-media work-media-contain' : 'work-media work-media-cover';
      const altAttr = d.attr('alt', 'alt', `${p.slug}.image.alt`, p.image.alt);
      const img = `<img src="${esc(p.image.src)}" width="${p.image.width}" height="${p.image.height}"${altAttr} loading="${i === 0 ? 'eager' : 'lazy'}" decoding="async">`;
      const meta = [];
      if (p.status) meta.push(statusBadge(d, p.status));
      if (p.category) meta.push(el(d, 'span', 'cs-category', `ui.category.${p.category}`, LN('work', 'categoryLabel', p.category)));
      const hasPage = p.caseStudy !== false;
      const title = hasPage
        ? `<a class="wk-card-link" href="/work/${p.slug}/">${esc(p.name)}</a>`
        : esc(p.name);
      const foot = hasPage
        ? `<span class="work-link"><span${d.text('ui.readCaseStudy', wi('readCaseStudy'))[0]}>${esc(labels.en.workIndex.readCaseStudy)}</span><span aria-hidden="true">→</span></span>`
        : el(d, 'span', 'wk-teamcard', 'ui.teamCard', L('work', 'teamCard'));
      return `<li data-category="${p.category ?? ''}" data-slug="${p.slug}">
          <article class="work-card wk-card" id="work-${p.slug}">
            <div class="${mediaCls}${wide ? ' media-bg-white' : ''}">${img}</div>
            <div class="work-body">
              ${meta.length ? `<div class="cs-meta">${meta.join('')}</div>` : ''}
              <h2 class="work-title">${title}</h2>
              ${el(d, 'p', 'work-desc', `${p.slug}.summary`, p.summary)}
              <ul class="tag-list">${p.tags.en
                .map((t, ti) => `<li${d.text(`${p.slug}.tag.${ti}`, { en: t, id: p.tags.id[ti] ?? t })[0]}>${esc(t)}</li>`)
                .join('')}</ul>
              <div class="work-foot">${foot}</div>
            </div>
          </article>
        </li>`;
    })
    .join('\n        ');

  d.set('meta.title', labels.en.workIndex.metaTitle, labels.id.workIndex.metaTitle);

  const backKey = d.text('ui.home', { en: 'Home', id: 'Beranda' });
  const body = `<main id="main-content" tabindex="-1" class="cs-page">
    <section class="shell">
      <a class="cs-back" href="/"><span aria-hidden="true">←</span> <span${backKey[0]}>${backKey[1]}</span></a>
      <header class="wk-head">
        ${el(d, 'h1', 'wk-title', 'workIndex.title', wi('title'))}
        ${el(d, 'p', 'cs-summary', 'workIndex.lead', wi('lead'))}
      </header>

      <div class="wk-filter" role="group" aria-label="${esc(labels.en.workIndex.filter)}"${d.text('ui.filter', wi('filter'))[0].replace('data-i18n', 'data-i18n-label')}>
          ${chips}
      </div>

      <ul class="wk-grid" id="wk-grid">
        ${cards}
      </ul>
    </section>
  </main>`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: PERSON, item: SITE + '/' },
          { '@type': 'ListItem', position: 2, name: labels.en.work.allWork, item: url },
        ],
      },
      {
        '@type': 'ItemList',
        name: labels.en.workIndex.title,
        itemListElement: caseStudies.map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: p.name,
          url: `${SITE}/work/${p.slug}/`,
        })),
      },
    ],
  };

  return page({
    d,
    title: labels.en.workIndex.metaTitle,
    description: labels.en.workIndex.metaDescription,
    canonical: url,
    ogImage: ogFor(projects[0]),
    ogImageAlt: projects[0].image.alt.en,
    jsonLd,
    body,
    metaTitleKey: 'meta.title',
  });
}

/* ---------- sitemap ---------- */

function sitemap() {
  const urls = ['/', '/portfolio/', '/work/', ...caseStudies.map((p) => `/work/${p.slug}/`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${SITE}${u}</loc></url>`).join('\n')}
</urlset>
`;
}

/* ---------- run ---------- */

async function write(rel, content) {
  const file = path.join(ROOT, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
}

await rm(path.join(ROOT, 'work'), { recursive: true, force: true });
await write('work/index.html', indexPage());
for (const p of caseStudies) await write(`work/${p.slug}/index.html`, caseStudyPage(p));
await write('public/sitemap.xml', sitemap());
console.log(`gen-work-pages: wrote work/index.html + ${caseStudies.length} case studies + public/sitemap.xml`);

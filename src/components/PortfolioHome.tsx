'use client';

import Link from 'next/link';
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { initCityMap } from '@/city/cityMap.js';
import { type Project, projects } from '@/content/projects';
import { CONTACT_EMAIL, ORIGINS_PROJECTS } from '@/data/content.js';
import { getDeviceTier, getRenderQuality, probeDeviceTier } from '@/perf/deviceTier.js';
import { CaseStudyModal } from './CaseStudyModal';
import { useLanguage } from './LanguageProvider';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

type FilterName = 'all' | 'product' | 'client' | 'research' | 'origins';
const FILTER_ORDER: FilterName[] = ['all', 'product', 'client', 'research', 'origins'];
const VALID_FILTERS = new Set<string>(FILTER_ORDER);

interface CityMapApi {
  onModalClosed: () => void;
  onCaseShown: (slug: string) => void;
  updateMood: () => void;
  destroy: () => void;
}

interface PresenceApi {
  react: (slug: string) => void;
  leapInto: (slug: string, targetPt: { x: number; y: number } | null, onLand?: () => void) => Promise<void>;
  leapBack: (fromPt: { x: number; y: number } | null) => Promise<void>;
  look: () => void;
  refreshText: () => void;
  destroy: () => void;
}

interface LightboxState {
  src: string;
  caption: string;
  isDark: boolean;
}

interface OriginItem {
  id: string;
  code: string;
  name: string;
  kicker: { en: string; id: string };
  desc: { en: string; id: string };
  image: string;
  alt: { en: string; id: string };
  mediaClass: string;
  tags: string[];
  url: string | null;
}

function getCategoryBucket(project: Project): 'product' | 'client' | 'research' {
  if (project.category === 'product') return 'product';
  if (project.category === 'client' || project.category === 'personal') return 'client';
  return 'research';
}

function getMediaFrameClass(src: string): string {
  if (src.includes('my-publication-card')) return 'work-media-contain media-bg-white';
  return 'work-media-cover';
}

const CITY_CHIPS = [
  { slug: 'edunusa', label: 'EDUNUSA', led: 'emerald' },
  { slug: 'sobatpart', label: 'SobatPart', led: 'emerald' },
  { slug: 'istana-block', label: 'Istana Block', led: 'emerald' },
  { slug: 'asapify', label: 'ASAPify', led: 'slate' },
  { slug: 'mgmp', label: 'MGMP', led: 'emerald' },
  { slug: 'zaina-shop', label: 'Zaina Shop', led: 'emerald' },
  { slug: 'dkn', label: 'DKN', led: 'amber' },
  { slug: 'instrumeta', label: 'Instrumeta', led: 'cobalt' },
  { slug: 'heliyon-research', label: 'Heliyon', led: 'cobalt' },
] as const;

export function PortfolioHome() {
  const { lang, t, loc } = useLanguage();
  const [filter, setFilter] = useState<FilterName>('all');
  const [activeCaseSlug, setActiveCaseSlug] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [emailCopied, setEmailCopied] = useState(false);
  const [formState, setFormState] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');

  const tRef = useRef(t);
  const locRef = useRef(loc);
  tRef.current = t;
  locRef.current = loc;

  const cityMapRef = useRef<CityMapApi | null>(null);
  const presenceRef = useRef<PresenceApi | null>(null);
  const lastModalTriggerRef = useRef<HTMLElement | null>(null);
  const lastLightboxTriggerRef = useRef<HTMLElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const filterTabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const copyTimerRef = useRef<number>(0);

  const openCase = useCallback((slug: string) => {
    setActiveCaseSlug((prev) => {
      if (!prev && document.activeElement instanceof HTMLElement) {
        lastModalTriggerRef.current = document.activeElement;
      }
      return slug;
    });
    if (window.location.hash !== `#case/${slug}`) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}#case/${slug}`,
      );
    }
  }, []);

  const closeCase = useCallback(() => {
    setActiveCaseSlug(null);
    cityMapRef.current?.onModalClosed();
    if (window.location.hash.startsWith('#case/')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#works`);
    }
    const trigger = lastModalTriggerRef.current;
    lastModalTriggerRef.current = null;
    if (trigger?.isConnected) {
      window.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
    }
  }, []);

  const handleModalSelectSlug = useCallback((slug: string) => {
    setActiveCaseSlug(slug);
    cityMapRef.current?.onCaseShown(slug);
    if (window.location.hash !== `#case/${slug}`) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}#case/${slug}`,
      );
    }
  }, []);

  const openLightbox = useCallback((src: string, caption: string, isDark = false) => {
    if (document.activeElement instanceof HTMLElement) {
      lastLightboxTriggerRef.current = document.activeElement;
    }
    setLightbox({ src, caption, isDark });
  }, []);

  const closeLightbox = useCallback(() => {
    setLightbox(null);
    const trigger = lastLightboxTriggerRef.current;
    lastLightboxTriggerRef.current = null;
    if (trigger?.isConnected) {
      window.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
    }
  }, []);

  // Lightbox body scroll lock & initial focus
  useEffect(() => {
    document.body.classList.toggle('lightbox-open', Boolean(lightbox));
    if (lightbox) {
      lightboxCloseRef.current?.focus({ preventScroll: true });
    }
    return () => {
      document.body.classList.remove('lightbox-open');
    };
  }, [lightbox]);

  // Escape key closes lightbox first, then modal
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (lightbox) {
        closeLightbox();
      } else if (activeCaseSlug) {
        closeCase();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox, activeCaseSlug, closeLightbox, closeCase]);

  // Hydrate initial ?filter= query param and #case/<slug> deep link
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('filter');
    if (param && VALID_FILTERS.has(param)) {
      setFilter(param as FilterName);
    }

    const syncHash = () => {
      const match = window.location.hash.match(/^#case\/([a-z0-9-]+)$/i);
      if (match && projects.some((p) => p.slug === match[1])) {
        setActiveCaseSlug(match[1]);
      } else {
        setActiveCaseSlug(null);
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  // Mount interactive Hero 3D Project Island & Mascot Presence once with clean teardown
  useEffect(() => {
    getDeviceTier();
    let disposed = false;
    let presencePromise: Promise<PresenceApi | null> | null = null;
    let idleId = 0;
    let idleKind: 'ric' | 'to' | null = null;

    const stableT = (key: string) => tRef.current(key);
    const stableLoc = <T,>(obj?: Record<'en' | 'id', T> | null) => locRef.current(obj);

    const ensurePresence = (): Promise<PresenceApi | null> => {
      if (disposed) return Promise.resolve(null);
      if (presenceRef.current) return Promise.resolve(presenceRef.current);
      if (!presencePromise) {
        presencePromise = import('@/mascot/presence.js').then(({ initPresence }) => {
          if (disposed) return null;
          const p = initPresence({ projects, t: stableT }) as PresenceApi;
          presenceRef.current = p;
          return p;
        });
      }
      return presencePromise;
    };

    const schedulePresence = () => {
      if (disposed) return;
      if (typeof window.requestIdleCallback === 'function') {
        idleKind = 'ric';
        idleId = window.requestIdleCallback(
          () => {
            void ensurePresence();
          },
          { timeout: 2200 },
        );
      } else {
        idleKind = 'to';
        idleId = window.setTimeout(() => {
          void ensurePresence();
        }, 600);
      }
    };

    if (document.readyState === 'complete') schedulePresence();
    else window.addEventListener('load', schedulePresence, { once: true });

    const cm = initCityMap({
      projects,
      t: stableT,
      loc: stableLoc,
      openCase: (slug: string) => openCase(slug),
      react: (slug: string) => presenceRef.current?.react(slug),
      leapInto: async (slug: string, targetPt: { x: number; y: number } | null, onLand?: () => void) => {
        const p = await ensurePresence();
        return p?.leapInto(slug, targetPt, onLand);
      },
      leapBack: (fromPt: { x: number; y: number } | null) => presenceRef.current?.leapBack(fromPt),
      getDeviceTier,
      probeDeviceTier,
      getRenderQuality,
    }) as CityMapApi | null;

    cityMapRef.current = cm;

    return () => {
      disposed = true;
      window.removeEventListener('load', schedulePresence);
      if (idleKind === 'ric' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      } else if (idleKind === 'to') {
        window.clearTimeout(idleId);
      }
      cm?.destroy();
      cityMapRef.current = null;
      presenceRef.current?.destroy();
      presenceRef.current = null;
    };
  }, [openCase]);

  // Keep city pins, mood button & mascot labels synced when EN/ID changes
  useEffect(() => {
    void lang;
    cityMapRef.current?.updateMood();
    presenceRef.current?.refreshText();
  }, [lang]);

  useEffect(() => {
    return () => {
      window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const applyFilter = useCallback((next: FilterName) => {
    setFilter(next);
    const url = new URL(window.location.href);
    if (next === 'all') url.searchParams.delete('filter');
    else url.searchParams.set('filter', next);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const handleFilterKeyDown = (event: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % FILTER_ORDER.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + FILTER_ORDER.length) % FILTER_ORDER.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = FILTER_ORDER.length - 1;
    if (nextIdx !== -1) {
      event.preventDefault();
      filterTabRefs.current[nextIdx]?.focus();
      applyFilter(FILTER_ORDER[nextIdx]);
    }
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(CONTACT_EMAIL);
      setEmailCopied(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setEmailCopied(false), 2000);
    } catch {
      window.location.href = `mailto:${CONTACT_EMAIL}`;
    }
  };

  const handleContactSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setFormState('sending');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new FormData(form),
      });
      if (!response.ok) throw new Error(String(response.status));
      setFormState('success');
      form.reset();
    } catch {
      setFormState('error');
    }
  };

  const filteredProjects =
    filter === 'all'
      ? projects
      : filter === 'origins'
        ? []
        : projects.filter((p) => getCategoryBucket(p) === filter);

  const filterTabs: { id: FilterName; labelKey: string; count: number }[] = [
    { id: 'all', labelKey: 'works.filterAll', count: 9 },
    { id: 'product', labelKey: 'works.filterProduct', count: 3 },
    { id: 'client', labelKey: 'works.filterClient', count: 3 },
    { id: 'research', labelKey: 'works.filterResearch', count: 3 },
    { id: 'origins', labelKey: 'works.filterOrigins', count: 3 },
  ];

  const origins = ORIGINS_PROJECTS as OriginItem[];

  return (
    <>
      <SiteHeader variant="home" />

      <main id="main-content" tabIndex={-1}>
        {/* HERO: IDENTITY + METRICS + GROUNDED MASCOT & INTERACTIVE 3D PROJECT ISLAND */}
        <section className="hero-band">
          <div className="shell hero-grid">
            <div className="hero-copy">
              <p className="hero-dateline">
                <span className="status-dot" aria-hidden="true" />
                <span>{t('hero.badge')}</span>
              </p>

              <div className="hero-text">
                <span className="hero-wrap" aria-hidden="true" />
                <h1 className="hero-heading">{t('hero.title')}</h1>
                <p className="hero-lead">{t('hero.lead')}</p>
              </div>

              <dl className="metric-strip" aria-label="Key engineering metrics">
                <div className="metric-cell">
                  <dt>{t('hero.metric1Label')}</dt>
                  <dd>9</dd>
                </div>
                <div className="metric-cell">
                  <dt>{t('hero.metric2Label')}</dt>
                  <dd>133/152</dd>
                </div>
                <div className="metric-cell">
                  <dt>{t('hero.metric3Label')}</dt>
                  <dd>7</dd>
                </div>
              </dl>

              <div className="hero-actions">
                <a className="btn btn-primary" href="#works">
                  {t('hero.ctaWorks')}
                </a>
                <a className="btn btn-secondary" href="#contact">
                  {t('hero.ctaContact')}
                </a>
              </div>
            </div>

            <div className="hero-stage-col">
              <div className="mascot hero-mascot" id="hero-mascot" data-pose="front">
                <div className="mascot__bubble" role="status" aria-live="polite" hidden />
                <div className="mascot__emote" aria-hidden="true" />
                <div className="mascot__flip">
                  <div className="mascot__bob">
                    <div className="mascot__breath">
                      <picture>
                        <source
                          type="image/avif"
                          srcSet="/mascot/front-320.avif 109w, /mascot/front-640.avif 219w, /mascot/front-960.avif 328w"
                          sizes="(max-width: 720px) 106px, (max-width: 1024px) 138px, 144px"
                        />
                        <source
                          type="image/webp"
                          srcSet="/mascot/front-320.webp 109w, /mascot/front-640.webp 219w, /mascot/front-960.webp 328w"
                          sizes="(max-width: 720px) 106px, (max-width: 1024px) 138px, 144px"
                        />
                        <img
                          className="mascot__img"
                          src="/mascot/front-640.webp"
                          width={219}
                          height={640}
                          alt=""
                          decoding="async"
                          fetchPriority="low"
                        />
                      </picture>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rig-shell" id="rig-shell" data-mood="day">
                <div className="rig-topbar">
                  <div className="rig-title-group">
                    <span className="rig-kicker">{t('rig.kicker')}</span>
                    <span className="rig-coords">{t('rig.coords')}</span>
                  </div>

                  <div className="rig-controls">
                    <button className="rig-chip" type="button" id="rig-mood-toggle" aria-pressed="false">
                      <span className="rig-chip-dot" aria-hidden="true" />
                      <span id="rig-mood-label">{t('rig.modeOps')}</span>
                    </button>
                    <button className="rig-chip rig-chip-muted" type="button" id="rig-reset">
                      {t('rig.reset')}
                    </button>
                  </div>
                </div>

                <div className="rig-viewport" id="rig-viewport">
                  <div
                    className="rig-canvas-host"
                    id="rig-canvas-host"
                    role="img"
                    aria-label={t('rig.canvasLabel')}
                  >
                    <picture className="rig-poster" id="rig-poster">
                      <source
                        type="image/avif"
                        media="(max-width: 720px)"
                        srcSet="/img/city/city-poster-m-480.avif 480w, /img/city/city-poster-m-720.avif 720w, /img/city/city-poster-m-960.avif 960w"
                        sizes="calc(100vw - 1.5rem)"
                      />
                      <source
                        type="image/webp"
                        media="(max-width: 720px)"
                        srcSet="/img/city/city-poster-m-480.webp 480w, /img/city/city-poster-m-720.webp 720w, /img/city/city-poster-m-960.webp 960w"
                        sizes="calc(100vw - 1.5rem)"
                      />
                      <source
                        type="image/avif"
                        srcSet="/img/city/city-poster-640.avif 640w, /img/city/city-poster-960.avif 960w, /img/city/city-poster-1280.avif 1280w"
                        sizes="(max-width: 1024px) calc(100vw - 2rem), 640px"
                      />
                      <source
                        type="image/webp"
                        srcSet="/img/city/city-poster-640.webp 640w, /img/city/city-poster-960.webp 960w, /img/city/city-poster-1280.webp 1280w"
                        sizes="(max-width: 1024px) calc(100vw - 2rem), 640px"
                      />
                      <img
                        src="/img/city/city-poster-960.webp"
                        width={1280}
                        height={896}
                        alt=""
                        fetchPriority="high"
                        decoding="async"
                      />
                    </picture>
                  </div>

                  <div className="rig-tooltip" id="rig-tooltip" hidden>
                    <strong id="rig-tooltip-title" />
                    <span id="rig-tooltip-meta" />
                    <em id="rig-tooltip-cta" />
                  </div>

                  <button className="rig-load3d" type="button" id="rig-load3d" hidden>
                    {t('rig.load3d')}
                  </button>

                  <div className="rig-fallback" id="rig-fallback" hidden>
                    <p>{t('rig.fallback')}</p>
                  </div>
                </div>

                <div className="rig-footer">
                  <div className="city-chips" role="toolbar" aria-label={t('rig.chips')}>
                    {CITY_CHIPS.map((chip) => (
                      <button key={chip.slug} className="city-chip" type="button" data-project={chip.slug}>
                        <span className={`station-led station-led-${chip.led}`} aria-hidden="true" />
                        <span>{chip.label}</span>
                      </button>
                    ))}
                  </div>
                  <p className="rig-hint">{t('rig.hint')}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* WORKS: ALL 9 SYSTEMS + ORIGINS + INTERACTIVE CASE STUDY INSPECTOR */}
        <section className="band works-band" id="works" aria-labelledby="works-heading">
          <div className="shell">
            <div className="section-head section-head-works">
              <div>
                <p className="eyebrow">{t('works.kicker')}</p>
                <h2 className="section-heading" id="works-heading">
                  {t('works.title')}
                </h2>
              </div>

              <div
                className="segmented-tabs"
                role="tablist"
                aria-label="Work categories"
                id="works-filter-bar"
              >
                {filterTabs.map((tab, idx) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        filterTabRefs.current[idx] = el;
                      }}
                      className={`tab-btn${active ? ' is-active' : ''}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      data-work-filter={tab.id}
                      onClick={() => applyFilter(tab.id)}
                      onKeyDown={(e) => handleFilterKeyDown(e, idx)}
                    >
                      <span>{t(tab.labelKey)}</span>
                      <span className="tab-count">{tab.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              id="works-mount"
              className={filter === 'origins' ? 'origins-grid' : 'works-grid'}
              aria-live="polite"
            >
              {filter === 'origins'
                ? origins.map((item) => (
                    <article
                      key={item.id}
                      className={`work-card${item.url ? '' : ' work-card-archive'}`}
                      id={`work-${item.id}`}
                    >
                      {item.url ? (
                        <a
                          className={`work-media ${item.mediaClass}`}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <img
                            src={item.image}
                            width={1280}
                            height={800}
                            alt={loc(item.alt)}
                            loading="lazy"
                            decoding="async"
                          />
                        </a>
                      ) : (
                        <div className={`work-media ${item.mediaClass}`}>
                          <img
                            src={item.image}
                            width={1280}
                            height={800}
                            alt={loc(item.alt)}
                            loading="lazy"
                            decoding="async"
                          />
                        </div>
                      )}
                      <div className="work-body">
                        <div className="work-meta-row">
                          <span className="work-role">{loc(item.kicker)}</span>
                          <span className="work-year">{item.code}</span>
                        </div>
                        <h3 className="work-title">{item.name}</h3>
                        <p className="work-desc">{loc(item.desc)}</p>
                        <div className="work-foot">
                          <ul className="tag-list">
                            {item.tags.map((tag) => (
                              <li key={tag}>{tag}</li>
                            ))}
                          </ul>
                          {item.url ? (
                            <a
                              className="work-link"
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <span>{t('works.openDemo')}</span>
                              <span aria-hidden="true">↗</span>
                            </a>
                          ) : (
                            <span className="work-archived">{t('works.archived')}</span>
                          )}
                        </div>
                      </div>
                    </article>
                  ))
                : filteredProjects.map((project, index) => {
                    const isFeatured = filter === 'all' && index === 0;
                    const mediaClass = getMediaFrameClass(project.image.src);
                    const categoryLabel = project.category ? t(`category.${project.category}`) : '';
                    const visibleStack = project.stack.slice(0, 5);
                    const extraStack = project.stack.length - visibleStack.length;
                    const topMetrics = (project.metrics || []).slice(0, 3);
                    const hasRichCase = project.caseStudy !== false;
                    const ctaLabel = hasRichCase ? t('works.caseStudy') : t('works.overview');
                    const imgW = project.image.width || 1440;
                    const imgH = project.image.height || 900;

                    return (
                      <article
                        key={project.slug}
                        className={`work-card${isFeatured ? ' work-card-featured' : ''}`}
                        id={`work-${project.slug}`}
                        data-project-slug={project.slug}
                      >
                        <button
                          className={`work-media work-media-trigger ${mediaClass}`}
                          type="button"
                          aria-label={`${ctaLabel}: ${project.name}`}
                          onClick={() => {
                            presenceRef.current?.look();
                            openCase(project.slug);
                          }}
                        >
                          <img
                            src={project.image.src}
                            width={imgW}
                            height={imgH}
                            alt={loc(project.image.alt)}
                            loading={isFeatured ? 'eager' : 'lazy'}
                            decoding="async"
                          />
                          <span className="work-media-cue" aria-hidden="true">
                            {ctaLabel} →
                          </span>
                        </button>
                        <div className="work-body">
                          <div className="work-meta-row">
                            <div className="work-meta-badges">
                              {project.status && (
                                <span className={`status-badge status-badge-${project.status}`}>
                                  <span className="status-badge-dot" aria-hidden="true" />
                                  {t(`status.${project.status}`) || project.status}
                                </span>
                              )}
                              {categoryLabel && <span className="meta-pill">{categoryLabel}</span>}
                            </div>
                            <span className="work-year">{project.year}</span>
                          </div>

                          <h3 className="work-title">{project.name}</h3>
                          <p className="work-role">{loc(project.role)}</p>
                          <p className="work-desc">{loc(project.summary)}</p>

                          {topMetrics.length > 0 && (
                            <div className="work-metrics-row">
                              {topMetrics.map((m) => (
                                <span className="work-metric-chip" key={`${m.value}-${m.label.en}`}>
                                  <strong>{m.value}</strong> {loc(m.label)}
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="work-foot">
                            <ul className="tag-list" aria-label={`${project.name} stack`}>
                              {visibleStack.map((item) => (
                                <li key={item}>{item}</li>
                              ))}
                              {extraStack > 0 && <li className="tag-more">+{extraStack}</li>}
                            </ul>

                            <div className="work-actions">
                              <button
                                className="work-case-btn"
                                type="button"
                                onClick={() => {
                                  presenceRef.current?.look();
                                  openCase(project.slug);
                                }}
                              >
                                <span>{ctaLabel}</span>
                                <span aria-hidden="true">→</span>
                              </button>
                              {project.url && (
                                <a
                                  className="work-link"
                                  href={project.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <span>{t('works.openLive')}</span>
                                  <span aria-hidden="true">↗</span>
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
            </div>

            <p className="works-all">
              <Link className="btn btn-secondary" href="/work/">
                <span>{t('works.seeAll')}</span> <span aria-hidden="true">→</span>
              </Link>
            </p>
          </div>
        </section>

        {/* EXPERIENCE LEDGER & GROUPED CAPABILITIES */}
        <section className="band exp-band" id="experience" aria-labelledby="exp-heading">
          <div className="shell">
            <div className="section-head">
              <p className="eyebrow">{t('exp.kicker')}</p>
              <h2 className="section-heading" id="exp-heading">
                {t('exp.title')}
              </h2>
            </div>

            <div className="exp-grid">
              <ol className="timeline" aria-label="Career timeline">
                <li className="timeline-item is-current">
                  <div className="exp-logo-wrap">
                    <div className="exp-logo-tile">
                      <img
                        src="/img/logos/istanablock.png"
                        width={40}
                        height={40}
                        alt="PT Istana Block Purwakarta logo"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  </div>
                  <div className="timeline-content">
                    <div className="timeline-top">
                      <h3 className="timeline-role">{t('exp.roleIb.title')}</h3>
                      <p className="timeline-date">
                        <span className="timeline-live-dot" aria-hidden="true" />
                        <span>{t('exp.roleIb.date')}</span>
                      </p>
                    </div>
                    <p className="timeline-org">{t('exp.roleIb.org')}</p>
                    <p className="timeline-desc">{t('exp.roleIb.desc')}</p>
                  </div>
                </li>

                <li className="timeline-item is-current">
                  <div className="exp-logo-wrap">
                    <div className="exp-logo-tile">
                      <img
                        src="/img/logos/kmt.svg"
                        width={40}
                        height={40}
                        alt="PT Karya Mandiri Teknologi logo"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  </div>
                  <div className="timeline-content">
                    <div className="timeline-top">
                      <h3 className="timeline-role">{t('exp.role0.title')}</h3>
                      <p className="timeline-date">
                        <span className="timeline-live-dot" aria-hidden="true" />
                        <span>{t('exp.role0.date')}</span>
                      </p>
                    </div>
                    <p className="timeline-org">{t('exp.role0.org')}</p>
                    <p className="timeline-desc">{t('exp.role0.desc')}</p>
                  </div>
                </li>

                <li className="timeline-item is-current">
                  <div className="exp-logo-wrap">
                    <div className="exp-logo-tile">
                      <img
                        src="/img/logos/itn.png"
                        width={36}
                        height={36}
                        alt="PT Instrumeta Teknologi Nusantara logo"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  </div>
                  <div className="timeline-content">
                    <div className="timeline-top">
                      <h3 className="timeline-role">{t('exp.role1.title')}</h3>
                      <p className="timeline-date">
                        <span className="timeline-live-dot" aria-hidden="true" />
                        <span>{t('exp.role1.date')}</span>
                      </p>
                    </div>
                    <p className="timeline-org">{t('exp.role1.org')}</p>
                    <p className="timeline-desc">{t('exp.role1.desc')}</p>
                  </div>
                </li>

                <li className="timeline-item">
                  <div className="exp-logo-wrap exp-logo-dual">
                    <div className="exp-logo-tile">
                      <img
                        src="/img/logos/kemenkeu.svg"
                        width={42}
                        height={38}
                        alt="Kementerian Keuangan RI logo"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <span className="exp-logo-sub" title="via NashTa Group">
                      <img
                        src="/img/logos/nashta.png"
                        width={22}
                        height={22}
                        alt="NashTa Group logo"
                        loading="lazy"
                        decoding="async"
                      />
                    </span>
                  </div>
                  <div className="timeline-content">
                    <div className="timeline-top">
                      <h3 className="timeline-role">{t('exp.role2.title')}</h3>
                      <p className="timeline-date">{t('exp.role2.date')}</p>
                    </div>
                    <p className="timeline-org">{t('exp.role2.org')}</p>
                    <p className="timeline-desc">{t('exp.role2.desc')}</p>
                  </div>
                </li>

                <li className="timeline-item">
                  <div className="exp-logo-wrap">
                    <div className="exp-logo-tile">
                      <img
                        src="/img/logos/kapuas.png"
                        width={40}
                        height={40}
                        alt="Dinas Pertanian Kabupaten Kapuas emblem"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  </div>
                  <div className="timeline-content">
                    <div className="timeline-top">
                      <h3 className="timeline-role">{t('exp.role3.title')}</h3>
                      <p className="timeline-date">{t('exp.role3.date')}</p>
                    </div>
                    <p className="timeline-org">{t('exp.role3.org')}</p>
                    <p className="timeline-desc">{t('exp.role3.desc')}</p>
                  </div>
                </li>
              </ol>

              <aside className="stack-panel" aria-label="Technical capabilities and certifications">
                <div className="stack-group">
                  <h3 className="stack-heading">{t('stack.infra')}</h3>
                  <ul className="chip-grid" translate="no">
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/github-actions.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      GitHub Actions
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/docker.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Docker
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/proxmox.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Proxmox
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/kubernetes.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Kubernetes
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/argocd.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Argo CD
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/traefik.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Traefik
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/kong.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Kong
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/vault.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      HashiCorp Vault
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/cloudflare.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Cloudflare
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/gcp.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      GCP
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon chip-icon-wide"
                        src="/img/tech/aws.svg"
                        width={20}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      AWS
                    </li>
                    <li className="chip chip-learning">
                      <img
                        className="chip-icon"
                        src="/img/tech/terraform.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Terraform <em translate="yes">{t('stack.learning')}</em>
                    </li>
                    <li className="chip chip-learning">
                      <img
                        className="chip-icon"
                        src="/img/tech/prometheus.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Prometheus{' '}
                      <span className="chip-sep" aria-hidden="true">
                        /
                      </span>{' '}
                      <img
                        className="chip-icon"
                        src="/img/tech/grafana.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Grafana <em translate="yes">{t('stack.learning')}</em>
                    </li>
                  </ul>
                </div>

                <div className="stack-group">
                  <h3 className="stack-heading">{t('stack.fullstack')}</h3>
                  <ul className="chip-grid" translate="no">
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/react.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      React
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/nextjs.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Next.js
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/svelte.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      SvelteKit
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/typescript.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      TypeScript
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/nodejs.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Node.js
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/nestjs.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      NestJS
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/express.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Express
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon chip-icon-wide"
                        src="/img/tech/go.svg"
                        width={20}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Go
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/postgresql.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      PostgreSQL
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/mysql.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      MySQL
                    </li>
                    <li className="chip">
                      <img
                        className="chip-icon"
                        src="/img/tech/prisma.svg"
                        width={16}
                        height={16}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                      />
                      Prisma
                    </li>
                  </ul>
                </div>

                <div className="stack-group">
                  <h3 className="stack-heading">{t('stack.certs')}</h3>
                  <ul className="cert-list">
                    <li className="cert-item">
                      <img
                        className="cert-emblem"
                        src="/img/certs/aws-saa.png"
                        width={44}
                        height={44}
                        alt="AWS Certified Solutions Architect Associate emblem"
                        loading="lazy"
                        decoding="async"
                      />
                      <div className="cert-info">
                        <strong>AWS Solutions Architect Associate</strong>
                        <span className="cert-issuer">AWS Certified · Associate</span>
                      </div>
                      <span className="cert-year">2025</span>
                    </li>
                    <li className="cert-item">
                      <img
                        className="cert-emblem"
                        src="/img/certs/aws-clf.png"
                        width={44}
                        height={44}
                        alt="AWS Certified Cloud Practitioner emblem"
                        loading="lazy"
                        decoding="async"
                      />
                      <div className="cert-info">
                        <strong>AWS Cloud Practitioner</strong>
                        <span className="cert-issuer">AWS Certified · Foundational</span>
                      </div>
                      <span className="cert-year">2025</span>
                    </li>
                    <li className="cert-item">
                      <span className="cert-emblem cert-emblem-community" aria-hidden="true">
                        <svg viewBox="0 0 40 40" width="40" height="40" fill="none">
                          <polygon
                            points="20,2 36,11 36,29 20,38 4,29 4,11"
                            fill="#eef2f6"
                            stroke="#b8c4d1"
                            strokeWidth="1.6"
                          />
                          <circle cx="15.5" cy="16.5" r="3" stroke="#1d4ed8" strokeWidth="1.7" />
                          <circle cx="24.5" cy="16.5" r="3" stroke="#1d4ed8" strokeWidth="1.7" />
                          <path
                            d="M10.5 25.5c.6-2.8 2.6-4.2 5-4.2s4.4 1.4 5 4.2M19.5 25.5c.6-2.8 2.6-4.2 5-4.2s4.4 1.4 5 4.2"
                            stroke="#1d4ed8"
                            strokeWidth="1.7"
                            strokeLinecap="round"
                          />
                        </svg>
                      </span>
                      <div className="cert-info">
                        <strong>ICCom Board &amp; DF Labs</strong>
                        <span className="cert-issuer">Engineering Community</span>
                      </div>
                      <span className="cert-year">Community</span>
                    </li>
                  </ul>
                </div>
              </aside>
            </div>
          </div>
        </section>

        {/* DIRECT CONTACT */}
        <section className="band contact-band" id="contact" aria-labelledby="contact-heading">
          <div className="shell contact-stage">
            <div className="mascot contact-mascot" id="contact-mascot" data-pose="front">
              <div className="mascot__bubble" role="status" aria-live="polite" hidden />
              <div className="mascot__emote" aria-hidden="true" />
              <div className="mascot__flip">
                <div className="mascot__bob">
                  <div className="mascot__breath">
                    <picture>
                      <source
                        type="image/avif"
                        srcSet="/mascot/front-320.avif 109w, /mascot/front-640.avif 219w, /mascot/front-960.avif 328w"
                        sizes="(max-width: 720px) 104px, 132px"
                      />
                      <source
                        type="image/webp"
                        srcSet="/mascot/front-320.webp 109w, /mascot/front-640.webp 219w, /mascot/front-960.webp 328w"
                        sizes="(max-width: 720px) 104px, 132px"
                      />
                      <img
                        className="mascot__img"
                        src="/mascot/front-640.webp"
                        width={219}
                        height={640}
                        alt=""
                        decoding="async"
                        fetchPriority="low"
                        loading="lazy"
                      />
                    </picture>
                  </div>
                </div>
              </div>
            </div>

            <div className="contact-card">
              <div className="contact-info">
                <div className="contact-profile">
                  <picture>
                    <source
                      type="image/avif"
                      srcSet="/img/portraits/sarimu-1-hero-380.avif 380w, /img/portraits/sarimu-1-hero-760.avif 760w"
                      sizes="56px"
                    />
                    <source
                      type="image/webp"
                      srcSet="/img/portraits/sarimu-1-hero-380.webp 380w, /img/portraits/sarimu-1-hero-760.webp 760w"
                      sizes="56px"
                    />
                    <img
                      className="contact-avatar"
                      src="/img/portraits/sarimu-1-hero-380.webp"
                      width={380}
                      height={507}
                      alt="Portrait of Abdus Salim"
                      loading="lazy"
                      decoding="async"
                    />
                  </picture>
                  <div>
                    <p className="contact-name" translate="no">
                      Abdus Salim
                    </p>
                    <p className="contact-loc">{t('contact.location')}</p>
                  </div>
                </div>

                <p className="eyebrow">{t('contact.kicker')}</p>
                <h2 className="contact-heading" id="contact-heading">
                  {t('contact.title')}
                </h2>
                <p className="contact-lead">{t('contact.lead')}</p>

                <div className="contact-direct-row">
                  <a className="email-pill" href={`mailto:${CONTACT_EMAIL}`} translate="no">
                    {CONTACT_EMAIL}
                  </a>
                  <button className="copy-btn" type="button" id="copy-email-btn" onClick={handleCopyEmail}>
                    {emailCopied ? t('contact.copied') : t('contact.copyEmail')}
                  </button>
                </div>

                <nav className="social-row" aria-label="Social links">
                  <a
                    href="https://github.com/abdussalim"
                    target="_blank"
                    rel="noopener noreferrer"
                    translate="no"
                  >
                    GitHub <span aria-hidden="true">↗</span>
                  </a>
                  <a
                    href="https://linkedin.com/in/abdussalim"
                    target="_blank"
                    rel="noopener noreferrer"
                    translate="no"
                  >
                    LinkedIn <span aria-hidden="true">↗</span>
                  </a>
                  <a
                    href="https://www.instagram.com/karaage_sarimu/"
                    target="_blank"
                    rel="noopener noreferrer"
                    translate="no"
                  >
                    Instagram <span aria-hidden="true">↗</span>
                  </a>
                </nav>
              </div>

              <form
                className="contact-form"
                id="contact-form"
                action="https://formspree.io/f/xnjkaaky"
                method="POST"
                onSubmit={handleContactSubmit}
              >
                <div className="form-row">
                  <label className="field">
                    <span>{t('form.name')}</span>
                    <input
                      type="text"
                      name="name"
                      autoComplete="name"
                      placeholder={t('form.namePlaceholder')}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>{t('form.email')}</span>
                    <input
                      type="email"
                      name="email"
                      autoComplete="email"
                      inputMode="email"
                      spellCheck={false}
                      placeholder={t('form.emailPlaceholder')}
                      required
                    />
                  </label>
                </div>
                <label className="field">
                  <span>{t('form.message')}</span>
                  <textarea name="message" rows={4} placeholder={t('form.messagePlaceholder')} required />
                </label>
                <div className="form-foot">
                  <p
                    className={`form-status${formState === 'success' ? ' is-success' : formState === 'error' ? ' is-error' : ''}`}
                    id="form-status"
                    role="status"
                    aria-live="polite"
                  >
                    {formState === 'sending'
                      ? t('form.sending')
                      : formState === 'success'
                        ? t('form.success')
                        : formState === 'error'
                          ? t('form.error')
                          : ''}
                  </p>
                  <button className="btn btn-primary" type="submit" disabled={formState === 'sending'}>
                    {t('form.submit')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />

      <CaseStudyModal
        slug={activeCaseSlug}
        onClose={closeCase}
        onSelectSlug={handleModalSelectSlug}
        onOpenLightbox={openLightbox}
      />

      {/* IMAGE LIGHTBOX */}
      <div
        className={`lightbox${lightbox?.isDark ? ' is-dark-media' : ''}`}
        id="lightbox"
        role="dialog"
        aria-modal="true"
        aria-label="Image preview"
        hidden={!lightbox}
      >
        <div className="lightbox-backdrop" onClick={closeLightbox} aria-hidden="true" />
        <figure className="lightbox-frame">
          <button
            className="lightbox-close"
            type="button"
            ref={lightboxCloseRef}
            aria-label="Close image"
            onClick={closeLightbox}
          >
            ✕
          </button>
          {lightbox && <img id="lightbox-img" src={lightbox.src} alt={lightbox.caption} />}
          <figcaption id="lightbox-caption">{lightbox?.caption ?? ''}</figcaption>
        </figure>
      </div>
    </>
  );
}

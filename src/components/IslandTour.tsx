'use client';

import { useEffect, useRef, useState } from 'react';
import { projects } from '@/content/projects';
import { getDeviceTier, probeDeviceTier } from '@/perf/deviceTier.js';
import { useLanguage } from './LanguageProvider';

// Same slugs as PLOTS in src/island/tourScene.js. Kept here so the server-rendered chapters need no three.js.
const ON_ISLAND = new Set([
  'edunusa',
  'sobatpart',
  'dkn',
  'heliyon-research',
  'mgmp',
  'istana-block',
  'asapify',
  'zaina-shop',
  'instrumeta',
]);
const tourProjects = projects.filter((p) => ON_ISLAND.has(p.slug));

// Floating skill islets, same ids as SKILL_GROUPS in tourScene.js. Skill names come from the site's own lists.
const SKILLS = [
  {
    id: 'origins',
    tags: ['Physics', 'IoT', 'Microcontrollers', 'Sensors', 'GPS field survey', 'Spatial data'],
  },
  { id: 'servers', tags: ['Proxmox', 'Docker', 'Kubernetes', 'Argo CD', 'Cloudflare', 'AWS', 'GCP'] },
  { id: 'delivery', tags: ['GitHub Actions', 'Traefik', 'Kong', 'HashiCorp Vault', 'Terraform'] },
  {
    id: 'apps',
    tags: [
      'React',
      'Next.js',
      'SvelteKit',
      'TypeScript',
      'Go',
      'NestJS',
      'PostgreSQL',
      'Prometheus / Grafana',
    ],
  },
] as const;

const SKILL_IMAGES: Record<string, string[]> = {
  origins: ['/models/skill-microcontroller.png', '/models/skill-survey.png'],
  servers: ['/models/skill-server-rack.png', '/models/skill-containers.png'],
  delivery: ['/models/skill-pipeline.png', '/models/skill-vault.png'],
  apps: ['/models/skill-laptop.png', '/models/skill-database.png'],
};

/** Renderer settings per device tier. Phones stay 3D: no shadows or bloom, pixel ratio capped. */
function tourQuality(tier: string, forced: boolean) {
  if (tier === 'high')
    return { maxPixelRatio: 2, shadows: true, antialias: true, bloom: true, shadowMap: 2048 };
  if (tier === 'mid')
    return { maxPixelRatio: 1.5, shadows: false, antialias: true, bloom: false, shadowMap: 1024 };
  return { maxPixelRatio: forced ? 1 : 1.25, shadows: false, antialias: false, bloom: false, shadowMap: 512 };
}

type TourApi = { ready: Promise<void>; setNight: (v: boolean) => void; destroy: () => void };
type Mode = 'pending' | 'loading' | 'live' | 'poster';

export function IslandTour({ openCase }: { openCase: (slug: string) => void }) {
  const { t, loc } = useLanguage();
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<TourApi | null>(null);
  const [mode, setMode] = useState<Mode>('pending');
  const [progress, setProgress] = useState(0);
  const [active, setActive] = useState(0);
  const [night, setNight] = useState(false);
  const [want3d, setWant3d] = useState(false);

  const chapterIds = [
    'intro',
    ...tourProjects.map((p) => `island-${p.slug}`),
    ...SKILLS.map((g) => `skills-${g.id}`),
    'island-outro',
  ];
  const skillStart = 1 + tourProjects.length;

  // Mount the 3D scene after the page has loaded; low-tier devices keep the poster unless they ask for 3D.
  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    getDeviceTier();
    let disposed = false;
    let idle = 0;

    const mount = () => {
      if (disposed) return;
      const tier = probeDeviceTier();
      if (tier === 'low' && !want3d) {
        setMode('poster');
        return;
      }
      setMode('loading');
      import('@/island/tourScene.js')
        .then(({ initTourScene }) => {
          if (disposed) return;
          const sections = [...root.querySelectorAll<HTMLElement>('.tour-chapter')];
          const api = initTourScene({
            canvas,
            root,
            sections,
            quality: tourQuality(tier, want3d),
            reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
            onActive: setActive,
            onPick: (slug: string) =>
              document
                .getElementById(`island-${slug}`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
            onProgress: setProgress,
            onReady: () => setMode('live'),
          }) as TourApi;
          apiRef.current = api;
          api.ready.catch(() => setMode('poster'));
        })
        .catch(() => setMode('poster'));
    };

    const schedule = () => {
      if (typeof window.requestIdleCallback === 'function')
        idle = window.requestIdleCallback(mount, { timeout: 1500 });
      else idle = window.setTimeout(mount, 300);
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });

    return () => {
      disposed = true;
      window.removeEventListener('load', schedule);
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
      window.clearTimeout(idle);
      apiRef.current?.destroy();
      apiRef.current = null;
    };
  }, [want3d]);

  // Poster mode still marks the chapter in view, for the dots and the card fade-in.
  useEffect(() => {
    if (mode !== 'poster') return;
    const root = rootRef.current;
    if (!root) return;
    const chapters = [...root.querySelectorAll<HTMLElement>('.tour-chapter')];
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(chapters.indexOf(e.target as HTMLElement));
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    for (const c of chapters) io.observe(c);
    return () => io.disconnect();
  }, [mode]);

  useEffect(() => {
    apiRef.current?.setNight(night);
  }, [night]);

  const dotLabel = (i: number) =>
    i === 0
      ? t('tour.start')
      : i === chapterIds.length - 1
        ? t('tour.more')
        : i >= skillStart
          ? t(`skills.${SKILLS[i - skillStart].id}.short`)
          : tourProjects[i - 1].name;

  return (
    <section
      ref={rootRef}
      className={`tour is-${mode}${night ? ' is-night' : ''}`}
      id="island"
      aria-label={t('tour.label')}
    >
      <div className="tour-stage">
        <canvas ref={canvasRef} className="tour-canvas" role="img" aria-label={t('tour.canvas')} />
        <div className="tour-tools">
          <button
            className="tour-chip"
            type="button"
            aria-pressed={night}
            onClick={() => setNight((v) => !v)}
            disabled={mode !== 'live'}
          >
            <span className="tour-chip-dot" aria-hidden="true" />
            {night ? t('tour.day') : t('tour.night')}
          </button>
          {mode === 'poster' && (
            <button className="tour-chip" type="button" onClick={() => setWant3d(true)}>
              {t('rig.load3d')}
            </button>
          )}
        </div>
        {mode === 'loading' && (
          <p className="tour-loading" role="status">
            {t('tour.loading')} {Math.round(progress * 100)}%
          </p>
        )}
        <nav className="tour-dots" aria-label={t('tour.chapters')}>
          {chapterIds.map((id, i) => (
            <a
              key={id}
              href={`#${id}`}
              className={i === active ? 'is-on' : undefined}
              aria-current={i === active ? 'step' : undefined}
            >
              <span>{dotLabel(i)}</span>
              <i aria-hidden="true" />
            </a>
          ))}
        </nav>
      </div>

      <div className="tour-chapters">
        <div className={`tour-chapter tour-intro${active === 0 ? ' is-on' : ''}`} id="intro">
          <div className="tour-card tour-card-hero">
            <p className="hero-dateline">
              <span className="status-dot" aria-hidden="true" />
              <span>{t('hero.badge')}</span>
            </p>
            <h1 className="hero-heading">{t('hero.title')}</h1>
            <p className="hero-lead">{t('hero.lead')}</p>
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
              <a className="btn btn-primary" href={`#${chapterIds[1]}`}>
                {t('tour.fly')}
              </a>
              <a className="btn btn-secondary" href="#contact">
                {t('hero.ctaContact')}
              </a>
            </div>
            <p className="tour-hint">{t('tour.hint')}</p>
          </div>

          <div className="mascot hero-mascot tour-mascot" id="hero-mascot" data-pose="front">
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
        </div>

        {tourProjects.map((p, i) => (
          <div
            key={p.slug}
            className={`tour-chapter${active === i + 1 ? ' is-on' : ''}`}
            id={`island-${p.slug}`}
            data-slug={p.slug}
          >
            <article className="tour-card">
              {mode === 'poster' && (
                <div className="tour-render">
                  <img
                    src={`/models/${p.slug}.png`}
                    width={512}
                    height={512}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              )}
              <div className="tour-meta">
                {p.status && (
                  <span className={`status-badge status-badge-${p.status}`}>
                    <span className="status-badge-dot" aria-hidden="true" />
                    {t(`status.${p.status}`) || p.status}
                  </span>
                )}
                <span className="tour-year">{p.year}</span>
              </div>
              <h2 className="tour-title">{p.name}</h2>
              <p className="tour-role">{loc(p.role)}</p>
              <p className="tour-text">{loc(p.summary)}</p>
              {p.metrics && p.metrics.length > 0 && (
                <dl className="tour-metrics">
                  {p.metrics.slice(0, 3).map((m) => (
                    <div key={m.value}>
                      <dd>{m.value}</dd>
                      <dt>{loc(m.label)}</dt>
                    </div>
                  ))}
                </dl>
              )}
              <ul className="tour-stack" aria-label={`${p.name} stack`}>
                {p.stack.slice(0, 5).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <div className="tour-actions">
                <button className="btn btn-primary" type="button" onClick={() => openCase(p.slug)}>
                  {p.caseStudy === false ? t('works.overview') : t('works.caseStudy')}
                </button>
                {p.url && (
                  <a className="btn btn-secondary" href={p.url} target="_blank" rel="noopener noreferrer">
                    {t('works.openLive')} <span aria-hidden="true">↗</span>
                  </a>
                )}
              </div>
            </article>
          </div>
        ))}

        {SKILLS.map((g, k) => (
          <div
            key={g.id}
            className={`tour-chapter tour-skill${active === skillStart + k ? ' is-on' : ''}`}
            id={`skills-${g.id}`}
            data-skill={g.id}
          >
            <article className="tour-card">
              {mode === 'poster' && (
                <div className="tour-render tour-render-pair">
                  {SKILL_IMAGES[g.id].map((src) => (
                    <img
                      key={src}
                      src={src}
                      width={512}
                      height={512}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                  ))}
                </div>
              )}
              <p className="tour-kicker">{t('skills.kicker')}</p>
              <h2 className="tour-title">{t(`skills.${g.id}.title`)}</h2>
              <p className="tour-text">{t(`skills.${g.id}.text`)}</p>
              <ul className="tour-stack" aria-label={t(`skills.${g.id}.title`)}>
                {g.tags.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </article>
          </div>
        ))}

        <div
          className={`tour-chapter tour-outro${active === chapterIds.length - 1 ? ' is-on' : ''}`}
          id="island-outro"
        >
          <div className="tour-card">
            <h2 className="tour-title">{t('tour.outroTitle')}</h2>
            <p className="tour-text">{t('tour.outroText')}</p>
            <div className="tour-actions">
              <a className="btn btn-primary" href="#works">
                {t('hero.ctaWorks')}
              </a>
              <a className="btn btn-secondary" href="#contact">
                {t('hero.ctaContact')}
              </a>
            </div>
            <p className="tour-credit">{t('tour.credit')}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { type Project, type ProjectArea, projects } from '@/content/projects';
import { getDeviceTier } from '@/perf/deviceTier';
import { useLanguage } from './LanguageProvider';

interface CaseStudyModalProps {
  slug: string | null;
  onClose: () => void;
  onSelectSlug: (slug: string) => void;
  onOpenLightbox: (src: string, caption: string, isDark: boolean) => void;
}

interface ShowcaseHandle {
  unmount: () => void;
}

function MascotFrontPresenterPic() {
  return (
    <picture>
      <source
        type="image/avif"
        srcSet="/mascot/front-320.avif 109w, /mascot/front-640.avif 219w, /mascot/front-960.avif 328w"
        sizes="95px"
      />
      <source
        type="image/webp"
        srcSet="/mascot/front-320.webp 109w, /mascot/front-640.webp 219w, /mascot/front-960.webp 328w"
        sizes="95px"
      />
      <img
        className="mascot__img"
        src="/mascot/front-640.webp"
        width={95}
        height={280}
        alt=""
        decoding="async"
        loading="lazy"
        fetchPriority="low"
        draggable={false}
      />
    </picture>
  );
}

export function CaseStudyModal({ slug, onClose, onSelectSlug, onOpenLightbox }: CaseStudyModalProps) {
  const { lang, t, loc } = useLanguage();
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const showcaseBoxRef = useRef<HTMLDivElement>(null);
  const prevOpenRef = useRef(false);

  const idx = slug ? projects.findIndex((p) => p.slug === slug) : -1;
  const project: Project | null = idx !== -1 ? projects[idx] : null;
  const hasDiagram = Boolean(project?.diagram);

  const [canShow3d, setCanShow3d] = useState(true);
  const [stageTab, setStageTab] = useState<'flow' | '3d'>('flow');
  const [diagramTheme, setDiagramTheme] = useState<'dark' | 'light'>('dark');
  const [areaTab, setAreaTab] = useState<'highlights' | ProjectArea | 'all'>('highlights');
  const [showcaseFailed, setShowcaseFailed] = useState(false);
  const [showcaseLive, setShowcaseLive] = useState(false);

  useEffect(() => {
    const tier = document.documentElement.dataset.tier || getDeviceTier();
    setCanShow3d(tier !== 'low');
  }, []);

  // Reset modal internal state whenever project changes
  useEffect(() => {
    if (!project) return;
    setStageTab('flow');
    setDiagramTheme(project.diagram?.srcDark ? 'dark' : 'light');
    setAreaTab('highlights');
    setShowcaseFailed(false);
    setShowcaseLive(false);
    if (sheetRef.current) sheetRef.current.scrollTop = 0;
  }, [project]);

  // Body scroll lock & focus management on open/close
  useEffect(() => {
    const isOpen = Boolean(project);
    document.body.classList.toggle('modal-open', isOpen);
    if (isOpen && !prevOpenRef.current) {
      closeBtnRef.current?.focus({ preventScroll: true });
    }
    prevOpenRef.current = isOpen;
    return () => {
      document.body.classList.remove('modal-open');
    };
  }, [project]);

  // Lazy mount 3D mini-showcase when visible (immediately if no diagram; on 3D tab click otherwise)
  const shouldMount3d = Boolean(
    project && canShow3d && !showcaseFailed && (!hasDiagram || stageTab === '3d'),
  );

  useEffect(() => {
    if (!shouldMount3d || !project) return;
    const box = showcaseBoxRef.current;
    if (!box) return;

    let cancelled = false;
    let handle: ShowcaseHandle | null = null;
    setShowcaseLive(false);

    (async () => {
      try {
        const mod = (await import('@/showcase/index.js')) as {
          mountShowcase: (
            s: string,
            el: HTMLElement,
            opts: { tier: string; lang: string },
          ) => Promise<ShowcaseHandle | null>;
        };
        const tier = document.documentElement.dataset.tier || getDeviceTier();
        const mounted = await mod.mountShowcase(project.slug, box, { tier, lang });
        if (cancelled) {
          mounted?.unmount();
          return;
        }
        if (mounted) {
          handle = mounted;
          setShowcaseLive(true);
        } else {
          setShowcaseFailed(true);
        }
      } catch {
        if (!cancelled) setShowcaseFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      handle?.unmount();
      handle = null;
      setShowcaseLive(false);
    };
  }, [shouldMount3d, project, lang]);

  if (!project) {
    return (
      <div
        className="case-modal"
        id="case-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="case-modal-title"
        hidden
      />
    );
  }

  const prevProject = projects[(idx - 1 + projects.length) % projects.length];
  const nextProject = projects[(idx + 1) % projects.length];

  const roleText = loc(project.role);
  const summaryText = loc(project.summary);
  const presenterLine = (() => {
    if (roleText) return t('mascot.role').replace('{role}', roleText);
    const m = summaryText.match(/^.+?[.!?](?=\s|$)/);
    return m ? m[0] : summaryText;
  })();

  const statusLabel = project.status ? t(`status.${project.status}`) || project.status : '';

  const publicLinks: { label: string; href: string }[] = [];
  if (project.url) {
    publicLinks.push({ label: t('works.openLive'), href: project.url });
  }
  for (const lnk of project.links ?? []) {
    if (!publicLinks.some((p) => p.href === lnk.href)) {
      publicLinks.push({ label: loc(lnk.label), href: lnk.href });
    }
  }

  const dg = project.diagram;
  const hasDarkDiagram = Boolean(dg?.srcDark);
  const activeDiagramSrc = dg ? (diagramTheme === 'dark' && dg.srcDark ? dg.srcDark : dg.src) : '';
  const isDarkActive = diagramTheme === 'dark' && hasDarkDiagram;
  const diagramCaption = dg ? loc(dg.caption) || loc(dg.alt) : '';
  const show3dBox = canShow3d && !showcaseFailed;

  const renderStage3d = () => (
    <div className={`case-stage${show3dBox ? '' : ' is-solo'}`}>
      {show3dBox && (
        <div
          className="case-3d"
          ref={showcaseBoxRef}
          data-showcase=""
          data-live={showcaseLive ? '1' : undefined}
        />
      )}
      <aside className="case-presenter">
        <p className="case-presenter__bubble" role="status" aria-live="polite">
          {presenterLine}
        </p>
        <span className="case-presenter__pic">
          <MascotFrontPresenterPic />
        </span>
        <img
          className="case-presenter__avatar"
          src="/mascot/avatar-192.webp"
          width={48}
          height={48}
          alt=""
          loading="lazy"
          decoding="async"
        />
      </aside>
    </div>
  );

  const approachList = loc(project.approach);

  return (
    <div
      className="case-modal"
      id="case-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="case-modal-title"
    >
      <div className="case-backdrop" onClick={onClose} aria-hidden="true" />
      <div className="case-sheet" id="case-sheet" ref={sheetRef}>
        <header className="case-header">
          <div className="case-header-left">
            <span className="case-status-slot" id="case-status-slot">
              {project.status && (
                <span className={`status-badge status-badge-${project.status}`}>
                  <span className="status-badge-dot" aria-hidden="true" />
                  {statusLabel}
                </span>
              )}{' '}
              <span className="work-year">{project.year}</span>
            </span>
            <h2 className="case-modal-title" id="case-modal-title">
              {project.name}
            </h2>
          </div>
          <div className="case-header-actions">
            <button
              className="case-nav-btn"
              type="button"
              id="case-prev-btn"
              aria-label="Previous project"
              title={`${t('modal.prev')}: ${prevProject.name}`}
              onClick={() => onSelectSlug(prevProject.slug)}
            >
              ←
            </button>
            <button
              className="case-nav-btn"
              type="button"
              id="case-next-btn"
              aria-label="Next project"
              title={`${t('modal.next')}: ${nextProject.name}`}
              onClick={() => onSelectSlug(nextProject.slug)}
            >
              →
            </button>
            <button
              className="case-close-btn"
              type="button"
              id="case-close-btn"
              ref={closeBtnRef}
              aria-label="Close case study"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
        </header>

        <div className="case-body" id="case-body">
          <div className="case-intro">
            <p className="case-summary">{summaryText}</p>
            {project.headline && <p className="case-headline">{project.headline}</p>}

            <dl className="case-facts-strip">
              <div>
                <dt>{t('modal.role')}</dt>
                <dd>{roleText}</dd>
              </div>
              {project.period && (
                <div>
                  <dt>{t('modal.period')}</dt>
                  <dd>{loc(project.period)}</dd>
                </div>
              )}
              {project.team && (
                <div className="case-facts-wide">
                  <dt>{t('modal.team')}</dt>
                  <dd>{loc(project.team)}</dd>
                </div>
              )}
            </dl>

            <div className="case-action-row">
              {publicLinks.map((lnk, i) => (
                <a
                  key={lnk.href}
                  className={`btn ${i === 0 ? 'btn-primary' : 'btn-secondary'} case-ext-link`}
                  href={lnk.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {lnk.label} ↗
                </a>
              ))}
              {project.caseStudy !== false && (
                <Link className="btn btn-secondary case-ext-link" href={`/work/${project.slug}/`}>
                  {t('modal.openPage')} <span aria-hidden="true">→</span>
                </Link>
              )}
              {project.statusNote && <span className="case-status-note">{loc(project.statusNote)}</span>}
            </div>
          </div>

          {dg ? (
            <section
              className={`bp-stage ${isDarkActive ? 'is-dark' : 'is-light'}`}
              data-bp-stage=""
              aria-label={t('modal.architecture')}
            >
              <div className="bp-toolbar">
                <div className="bp-toolbar-left">
                  <span className="bp-label">
                    <span className="bp-led" aria-hidden="true" />
                    <span>{t('modal.architecture')}</span>
                  </span>
                  {canShow3d && (
                    <div className="bp-mode-tabs" role="tablist" aria-label="Visual mode">
                      <button
                        className={`bp-tab${stageTab === 'flow' ? ' is-active' : ''}`}
                        type="button"
                        role="tab"
                        aria-selected={stageTab === 'flow'}
                        onClick={() => setStageTab('flow')}
                      >
                        {t('modal.tabFlow')}
                      </button>
                      <button
                        className={`bp-tab${stageTab === '3d' ? ' is-active' : ''}`}
                        type="button"
                        role="tab"
                        aria-selected={stageTab === '3d'}
                        onClick={() => setStageTab('3d')}
                      >
                        {t('modal.tab3d')}
                      </button>
                    </div>
                  )}
                </div>

                <div className="bp-toolbar-right" hidden={stageTab !== 'flow'}>
                  {hasDarkDiagram && (
                    <div className="bp-theme-group" role="toolbar" aria-label="Diagram theme">
                      <button
                        className={`bp-ctrl${isDarkActive ? ' is-active' : ''}`}
                        type="button"
                        aria-pressed={isDarkActive}
                        onClick={() => setDiagramTheme('dark')}
                      >
                        {t('modal.themeDark')}
                      </button>
                      <button
                        className={`bp-ctrl${!isDarkActive ? ' is-active' : ''}`}
                        type="button"
                        aria-pressed={!isDarkActive}
                        onClick={() => setDiagramTheme('light')}
                      >
                        {t('modal.themeLight')}
                      </button>
                    </div>
                  )}
                  <button
                    className="bp-expand-btn"
                    type="button"
                    onClick={() => onOpenLightbox(activeDiagramSrc, diagramCaption, isDarkActive)}
                  >
                    <span>{t('modal.zoomBtn')}</span>
                    <span aria-hidden="true">⤢</span>
                  </button>
                </div>
              </div>

              <figure className="bp-flow-view" hidden={stageTab !== 'flow'}>
                <button
                  className="bp-canvas-btn"
                  type="button"
                  aria-label={`${t('modal.zoomBtn')}: ${project.name}`}
                  onClick={() => onOpenLightbox(activeDiagramSrc, diagramCaption, isDarkActive)}
                >
                  <img
                    className="bp-img"
                    src={activeDiagramSrc}
                    width={dg.width}
                    height={dg.height}
                    alt={loc(dg.alt)}
                    decoding="async"
                  />
                </button>
                <figcaption className="bp-foot">
                  <span>{diagramCaption}</span>
                  <em>{t('modal.zoomHint')}</em>
                </figcaption>
              </figure>

              {canShow3d && (
                <div className="bp-3d-view" hidden={stageTab !== '3d'}>
                  {stageTab === '3d' && renderStage3d()}
                </div>
              )}
            </section>
          ) : (
            renderStage3d()
          )}

          {project.metrics && project.metrics.length > 0 && (
            <div className="case-metrics-grid">
              {project.metrics.map((m) => (
                <div className="case-metric-tile" key={`${m.value}-${m.label.en}`}>
                  <strong>{m.value}</strong>
                  <span>{loc(m.label)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="case-two-col">
            <div className="case-callout">
              <h3>{t('modal.challenge')}</h3>
              <p>{loc(project.challenge)}</p>
            </div>
            <div className="case-callout case-callout-outcome">
              <h3>{t('modal.outcome')}</h3>
              <p>{loc(project.outcome)}</p>
            </div>
          </div>

          {project.areas && project.areas.length > 0 ? (
            <section className="case-section case-breakdown">
              <div className="case-breakdown-head">
                <h3 className="case-section-title">{t('modal.whatIBuilt')}</h3>
                <div className="area-tabs" role="tablist" aria-label={t('modal.whatIBuilt')}>
                  <button
                    className={`area-tab${areaTab === 'highlights' ? ' is-active' : ''}`}
                    type="button"
                    role="tab"
                    aria-selected={areaTab === 'highlights'}
                    onClick={() => setAreaTab('highlights')}
                  >
                    {t('modal.overviewTab')}
                  </button>
                  {project.areas.map((g) => (
                    <button
                      key={g.area}
                      className={`area-tab${areaTab === g.area ? ' is-active' : ''}`}
                      type="button"
                      role="tab"
                      aria-selected={areaTab === g.area}
                      onClick={() => setAreaTab(g.area)}
                    >
                      {t(`area.${g.area}`) || g.area}
                    </button>
                  ))}
                  <button
                    className={`area-tab${areaTab === 'all' ? ' is-active' : ''}`}
                    type="button"
                    role="tab"
                    aria-selected={areaTab === 'all'}
                    onClick={() => setAreaTab('all')}
                  >
                    {t('modal.allTab')}
                  </button>
                </div>
              </div>

              <ul className="area-ledger" hidden={areaTab !== 'highlights'}>
                {project.areas.map((g) => {
                  const items = loc(g.items) || [];
                  const extra = items.length - 1;
                  return (
                    <li className="area-ledger-row" key={g.area}>
                      <span className="area-ledger-tag">{t(`area.${g.area}`) || g.area}</span>
                      <p className="area-ledger-text">{items[0] || ''}</p>
                      {extra > 0 && (
                        <button className="area-ledger-more" type="button" onClick={() => setAreaTab(g.area)}>
                          +{extra}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>

              {project.areas.map((g) => (
                <div key={g.area} className="area-detail-panel" hidden={areaTab !== g.area}>
                  <ul className="case-bullet-list">
                    {(loc(g.items) || []).map((li) => (
                      <li key={li}>{li}</li>
                    ))}
                  </ul>
                </div>
              ))}

              <div className="case-areas" hidden={areaTab !== 'all'}>
                {project.areas.map((group) => (
                  <div className="case-area-card" key={group.area}>
                    <h4 className="case-area-heading">{t(`area.${group.area}`) || group.area}</h4>
                    <ul className="case-bullet-list">
                      {(loc(group.items) || []).map((li) => (
                        <li key={li}>{li}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ) : Array.isArray(approachList) && approachList.length > 0 ? (
            <section className="case-section">
              <h3 className="case-section-title">{t('modal.whatIBuilt')}</h3>
              <ul className="case-bullet-list case-bullet-standalone">
                {approachList.map((li) => (
                  <li key={li}>{li}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {project.media && project.media.length > 0 && (
            <section className="case-section">
              <h3 className="case-section-title">{t('modal.evidence')}</h3>
              <div className="case-media-grid">
                {project.media.map((item) => {
                  if (item.kind === 'video') {
                    return (
                      <figure className="case-media-card case-media-video" key={item.mp4}>
                        <video controls muted preload="none" playsInline poster={item.poster}>
                          {item.webm && <source src={item.webm} type="video/webm" />}
                          <source src={item.mp4} type="video/mp4" />
                        </video>
                        <figcaption>{loc(item.caption)}</figcaption>
                      </figure>
                    );
                  }
                  if (item.kind === 'image') {
                    const cap = loc(item.caption) || loc(item.alt);
                    const mw = item.width || 1440;
                    const mh = item.height || 900;
                    return (
                      <figure className="case-media-card" key={item.src}>
                        <button
                          className="case-zoom-trigger"
                          type="button"
                          onClick={() => onOpenLightbox(item.src, cap, false)}
                        >
                          <img
                            src={item.src}
                            width={mw}
                            height={mh}
                            alt={loc(item.alt)}
                            loading="lazy"
                            decoding="async"
                          />
                        </button>
                        <figcaption>{cap}</figcaption>
                      </figure>
                    );
                  }
                  return null;
                })}
              </div>
            </section>
          )}

          <section className="case-section">
            <h3 className="case-section-title">{t('modal.stack')}</h3>
            <ul className="chip-grid" translate="no">
              {project.stack.map((s) => (
                <li className="chip" key={s}>
                  {s}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

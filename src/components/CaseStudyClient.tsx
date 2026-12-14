'use client';

import Link from 'next/link';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { caseStudies, type Project } from '@/content/projects';
import { labels } from '@/data/work/labels.js';
import '@/styles/work.css';
import { useLanguage } from './LanguageProvider';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

interface CaseStudyClientProps {
  slug: string;
}

interface LightboxItem {
  src: string;
  width: number;
  height: number;
  alt: string;
  caption: string;
  isDark: boolean;
}

type EvidenceMedia =
  | {
      kind: 'image';
      src: string;
      width: number;
      height: number;
      alt: { en: string; id: string };
      caption?: { en: string; id: string };
    }
  | {
      kind: 'video';
      mp4: string;
      webm?: string;
      poster: string;
      width: number;
      height: number;
      caption: { en: string; id: string };
    };

function getEvidenceItems(project: Project): EvidenceMedia[] {
  const out: EvidenceMedia[] = [];
  for (const m of project.media ?? []) {
    if (m.kind === 'image' || m.kind === 'video') out.push(m);
  }
  if (out.length === 0) {
    out.push({
      kind: 'image',
      src: project.image.src,
      width: project.image.width,
      height: project.image.height,
      alt: project.image.alt,
    });
  }
  return out;
}

export function CaseStudyClient({ slug }: CaseStudyClientProps) {
  const { lang, loc } = useLanguage();
  const idx = caseStudies.findIndex((c) => c.slug === slug);
  const project = caseStudies[idx] ?? caseStudies[0];
  const next = caseStudies[(idx + 1) % caseStudies.length];

  const ui = labels[lang].work;
  const dg = project.diagram;
  const hasDarkDiagram = Boolean(dg?.srcDark);

  const [diagramTheme, setDiagramTheme] = useState<'dark' | 'light'>(hasDarkDiagram ? 'dark' : 'light');
  const [lbGroup, setLbGroup] = useState<LightboxItem[]>([]);
  const [lbIndex, setLbIndex] = useState(0);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setDiagramTheme(hasDarkDiagram ? 'dark' : 'light');
  }, [hasDarkDiagram]);

  const evidenceList = useMemo(() => getEvidenceItems(project), [project]);

  const evidenceImages = useMemo<LightboxItem[]>(() => {
    return evidenceList
      .filter((m): m is Extract<EvidenceMedia, { kind: 'image' }> => m.kind === 'image')
      .map((m) => ({
        src: m.src,
        width: m.width,
        height: m.height,
        alt: loc(m.alt),
        caption: m.caption ? loc(m.caption) : '',
        isDark: false,
      }));
  }, [evidenceList, loc]);

  const activeDiagramSrc = dg ? (diagramTheme === 'dark' && dg.srcDark ? dg.srcDark : dg.src) : '';
  const isDarkActive = diagramTheme === 'dark' && hasDarkDiagram;

  const openLightbox = useCallback((items: LightboxItem[], startIdx: number) => {
    if (document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement;
    }
    setLbGroup(items);
    setLbIndex(startIdx);
    const dlg = dialogRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
      document.body.style.overflow = 'hidden';
    }
  }, []);

  const closeLightbox = useCallback(() => {
    const dlg = dialogRef.current;
    if (dlg?.open) dlg.close();
  }, []);

  const stepLightbox = useCallback(
    (delta: number) => {
      if (lbGroup.length < 2) return;
      setLbIndex((prev) => (prev + delta + lbGroup.length) % lbGroup.length);
    },
    [lbGroup.length],
  );

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      document.body.style.overflow = '';
      setLbGroup([]);
      openerRef.current?.focus();
      openerRef.current = null;
    };
    dlg.addEventListener('close', onClose);
    return () => {
      dlg.removeEventListener('close', onClose);
      document.body.style.overflow = '';
    };
  }, []);

  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (lbGroup.length < 2) return;
    if (event.key === 'ArrowLeft') stepLightbox(-1);
    if (event.key === 'ArrowRight') stepLightbox(1);
  };

  const currentLb = lbGroup[lbIndex];
  const periodText = project.period ? loc(project.period) : project.year;
  const approachItems = loc(project.approach);

  // Track landscape count and image index for grid spanning + lightbox indexing
  let landscapeCount = -1;
  let imageCounter = -1;

  return (
    <>
      <SiteHeader variant="subpage" />

      <main id="main-content" tabIndex={-1} className="cs-page">
        <article className="shell">
          <Link className="cs-back" href="/work/">
            <span aria-hidden="true">←</span> <span>{ui.back}</span>
          </Link>

          <header className="cs-head">
            {(project.status || project.category) && (
              <div className="cs-meta">
                {project.status && (
                  <span className="cs-badge" data-status={project.status}>
                    <span className="cs-badge-dot" aria-hidden="true" />
                    <span>{ui.statusLabel[project.status]}</span>
                  </span>
                )}
                {project.category && (
                  <span className="cs-category">{ui.categoryLabel[project.category]}</span>
                )}
              </div>
            )}
            {project.statusNote && <p className="cs-note">{loc(project.statusNote)}</p>}
            <h1 className="cs-title">{project.name}</h1>
            <p className="cs-summary">{loc(project.summary)}</p>
          </header>

          <dl className="cs-facts">
            <div className="cs-fact">
              <dt>{ui.role}</dt>
              <dd>{loc(project.role)}</dd>
            </div>
            <div className="cs-fact">
              <dt>{ui.period}</dt>
              <dd>{periodText}</dd>
            </div>
            {project.team && (
              <div className="cs-fact">
                <dt>{ui.team}</dt>
                <dd>{loc(project.team)}</dd>
              </div>
            )}
            <div className="cs-fact cs-fact-stack">
              <dt>{ui.stack}</dt>
              <dd>
                <ul className="tag-list" aria-label={project.name} translate="no">
                  {project.stack.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>

          {(project.url || (project.links && project.links.length > 0)) && (
            <div className="cs-actions">
              {project.url && (
                <a className="btn btn-primary" href={project.url} target="_blank" rel="noopener noreferrer">
                  <span>{ui.visit}</span> <span>{project.name}</span>
                  <span aria-hidden="true">↗</span>
                </a>
              )}
              {(project.links ?? []).map((lnk) => (
                <a
                  key={lnk.href}
                  className="btn btn-secondary"
                  href={lnk.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{loc(lnk.label)}</span>
                  <span aria-hidden="true">↗</span>
                </a>
              ))}
            </div>
          )}

          {project.metrics && project.metrics.length > 0 && (
            <section className="cs-metrics" aria-label={ui.metrics}>
              <dl className="cs-metric-grid">
                {project.metrics.map((m) => (
                  <div className="cs-metric" key={`${m.value}-${m.label.en}`}>
                    <dd>{m.value}</dd>
                    <dt>{loc(m.label)}</dt>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {dg && (
            <section className="cs-section cs-section-diagram" aria-labelledby="architecture">
              <div className={`bp-stage ${isDarkActive ? 'is-dark' : 'is-light'}`} data-bp-stage="">
                <div className="bp-toolbar">
                  <div className="bp-toolbar-left">
                    <h2 className="bp-label" id="architecture">
                      <span className="bp-led" aria-hidden="true" />
                      <span>{ui.architecture}</span>
                    </h2>
                  </div>
                  <div className="bp-toolbar-right">
                    {hasDarkDiagram && (
                      <div className="bp-theme-group" role="toolbar" aria-label="Diagram theme">
                        <button
                          type="button"
                          className={`bp-ctrl${isDarkActive ? ' is-active' : ''}`}
                          aria-pressed={isDarkActive}
                          onClick={() => setDiagramTheme('dark')}
                        >
                          {ui.themeDark}
                        </button>
                        <button
                          type="button"
                          className={`bp-ctrl${!isDarkActive ? ' is-active' : ''}`}
                          aria-pressed={!isDarkActive}
                          onClick={() => setDiagramTheme('light')}
                        >
                          {ui.themeLight}
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      className="bp-expand-btn"
                      onClick={() =>
                        openLightbox(
                          [
                            {
                              src: activeDiagramSrc,
                              width: dg.width,
                              height: dg.height,
                              alt: loc(dg.alt),
                              caption: dg.caption ? loc(dg.caption) : '',
                              isDark: isDarkActive,
                            },
                          ],
                          0,
                        )
                      }
                    >
                      <span>{ui.zoom}</span>
                      <span aria-hidden="true">⤢</span>
                    </button>
                  </div>
                </div>
                <figure className="bp-flow-view">
                  <button
                    type="button"
                    className="bp-canvas-btn"
                    onClick={() =>
                      openLightbox(
                        [
                          {
                            src: activeDiagramSrc,
                            width: dg.width,
                            height: dg.height,
                            alt: loc(dg.alt),
                            caption: dg.caption ? loc(dg.caption) : '',
                            isDark: isDarkActive,
                          },
                        ],
                        0,
                      )
                    }
                  >
                    <img
                      className="bp-img"
                      src={activeDiagramSrc}
                      width={dg.width}
                      height={dg.height}
                      alt={loc(dg.alt)}
                      loading="eager"
                      decoding="async"
                    />
                  </button>
                  <figcaption className="bp-foot">{dg.caption && <span>{loc(dg.caption)}</span>}</figcaption>
                </figure>
              </div>
            </section>
          )}

          <div className="cs-story">
            <h2 className="cs-label">{ui.challenge}</h2>
            <p className="cs-lead">{loc(project.challenge)}</p>
            <h2 className="cs-label">{ui.outcome}</h2>
            <p className="cs-outcome">{loc(project.outcome)}</p>

            {project.areas && project.areas.length > 0 ? (
              <>
                <h2 className="cs-label">{ui.did}</h2>
                <div className="cs-areas">
                  {project.areas.map((a) => (
                    <section key={a.area} aria-labelledby={`area-${a.area}`}>
                      <h3 className="cs-area-title" id={`area-${a.area}`}>
                        {ui.areaLabel[a.area]}
                      </h3>
                      <ul className="cs-steps">
                        {(loc(a.items) || []).map((step) => (
                          <li key={step}>
                            <span>{step}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </>
            ) : Array.isArray(approachItems) && approachItems.length > 0 ? (
              <>
                <h2 className="cs-label">{ui.approach}</h2>
                <ul className="cs-steps">
                  {approachItems.map((step) => (
                    <li key={step}>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>

          <section className="cs-section" aria-labelledby="evidence">
            <h2 className="cs-label" id="evidence">
              {ui.evidence}
            </h2>
            <ul className="cs-evidence">
              {evidenceList.map((m, i) => {
                if (m.kind === 'video') {
                  const capId = `ev-cap-${i}`;
                  return (
                    <li className="cs-ev cs-ev-video" key={m.mp4}>
                      <figure>
                        <video
                          controls
                          muted
                          playsInline
                          preload="none"
                          poster={m.poster}
                          width={m.width}
                          height={m.height}
                          style={{ aspectRatio: `${m.width} / ${m.height}` }}
                          aria-describedby={capId}
                        >
                          {m.webm && <source src={m.webm} type="video/webm" />}
                          <source src={m.mp4} type="video/mp4" />
                        </video>
                        <figcaption id={capId}>{loc(m.caption)}</figcaption>
                      </figure>
                    </li>
                  );
                }

                const portrait = m.height > m.width;
                if (!portrait) landscapeCount += 1;
                const span = portrait
                  ? 'cs-ev-portrait'
                  : landscapeCount % 2 === 0
                    ? 'cs-ev-wide'
                    : 'cs-ev-mid';
                imageCounter += 1;
                const currentImageIdx = imageCounter;

                return (
                  <li className={`cs-ev ${span}`} key={m.src}>
                    <figure>
                      <button
                        type="button"
                        className="cs-zoom"
                        onClick={() => openLightbox(evidenceImages, currentImageIdx)}
                      >
                        <img
                          src={m.src}
                          width={m.width}
                          height={m.height}
                          alt={loc(m.alt)}
                          loading="lazy"
                          decoding="async"
                        />
                        <span className="cs-zoom-tag" aria-hidden="true">
                          +
                        </span>
                      </button>
                      {m.caption && <figcaption>{loc(m.caption)}</figcaption>}
                    </figure>
                  </li>
                );
              })}
            </ul>
          </section>

          <footer className="cs-next">
            <Link href={`/work/${next.slug}/`} className="cs-next-link">
              <span className="cs-label">{ui.next}</span>
              <span className="cs-next-name">
                {next.name} <span aria-hidden="true">→</span>
              </span>
            </Link>
          </footer>
        </article>
      </main>

      <SiteFooter />

      <dialog
        className={`lb${currentLb?.isDark ? ' is-dark-media' : ''}`}
        id="lightbox"
        ref={dialogRef}
        aria-label={currentLb?.alt || 'Image viewer'}
        onClick={(e) => {
          if (e.target === dialogRef.current) closeLightbox();
        }}
        onKeyDown={handleDialogKeyDown}
      >
        <div className="lb-bar">
          <button
            type="button"
            className="lb-btn"
            hidden={lbGroup.length < 2}
            aria-label={ui.prev}
            onClick={() => stepLightbox(-1)}
          >
            <span aria-hidden="true">←</span>
          </button>
          <button
            type="button"
            className="lb-btn"
            hidden={lbGroup.length < 2}
            aria-label={ui.nextImage}
            onClick={() => stepLightbox(1)}
          >
            <span aria-hidden="true">→</span>
          </button>
          <button type="button" className="lb-btn lb-close" aria-label={ui.close} onClick={closeLightbox}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <figure className="lb-figure">
          {currentLb && (
            <img
              className="lb-img"
              src={currentLb.src}
              width={currentLb.width}
              height={currentLb.height}
              alt={currentLb.alt}
              decoding="async"
            />
          )}
          <figcaption className="lb-caption" hidden={!currentLb?.caption}>
            {currentLb?.caption ?? ''}
          </figcaption>
        </figure>
      </dialog>
    </>
  );
}

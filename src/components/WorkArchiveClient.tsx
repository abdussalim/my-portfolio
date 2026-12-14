'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { projects } from '@/content/projects';
import { labels } from '@/data/work/labels.js';
import '@/styles/work.css';
import { useLanguage } from './LanguageProvider';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';

type CategoryKey = NonNullable<(typeof projects)[number]['category']>;

export function WorkArchiveClient() {
  const { lang, loc } = useLanguage();
  const [selectedCategory, setSelectedCategory] = useState<'all' | CategoryKey>('all');

  const ui = labels[lang];
  const categories: CategoryKey[] = [];
  for (const p of projects) {
    if (p.category && !categories.includes(p.category)) categories.push(p.category);
  }

  useEffect(() => {
    document.title = ui.workIndex.metaTitle;
  }, [ui.workIndex.metaTitle]);

  return (
    <>
      <SiteHeader variant="subpage" />

      <main id="main-content" tabIndex={-1} className="cs-page">
        <section className="shell">
          <Link className="cs-back" href="/">
            <span aria-hidden="true">←</span> <span>{lang === 'id' ? 'Beranda' : 'Home'}</span>
          </Link>

          <header className="wk-head">
            <h1 className="wk-title">{ui.workIndex.title}</h1>
            <p className="cs-summary">{ui.workIndex.lead}</p>
          </header>

          <div className="wk-filter" role="toolbar" aria-label={ui.workIndex.filter}>
            <button
              type="button"
              className="wk-chip"
              aria-pressed={selectedCategory === 'all'}
              onClick={() => setSelectedCategory('all')}
            >
              {ui.workIndex.all}
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className="wk-chip"
                aria-pressed={selectedCategory === cat}
                onClick={() => setSelectedCategory(cat)}
              >
                {ui.work.categoryLabel[cat]}
              </button>
            ))}
          </div>

          <ul className="wk-grid" id="wk-grid">
            {projects.map((p, i) => {
              const hidden = selectedCategory !== 'all' && p.category !== selectedCategory;
              const wide = p.image.width / p.image.height > 2.2;
              const mediaCls = wide
                ? 'work-media work-media-contain media-bg-white'
                : 'work-media work-media-cover';
              const hasPage = p.caseStudy !== false;
              const tags = p.tags[lang] ?? p.tags.en;

              return (
                <li key={p.slug} data-category={p.category ?? ''} data-slug={p.slug} hidden={hidden}>
                  <article className="work-card wk-card" id={`work-${p.slug}`}>
                    <div className={mediaCls}>
                      <img
                        src={p.image.src}
                        width={p.image.width}
                        height={p.image.height}
                        alt={loc(p.image.alt)}
                        loading={i === 0 ? 'eager' : 'lazy'}
                        decoding="async"
                      />
                    </div>
                    <div className="work-body">
                      {(p.status || p.category) && (
                        <div className="cs-meta">
                          {p.status && (
                            <span className="cs-badge" data-status={p.status}>
                              <span className="cs-badge-dot" aria-hidden="true" />
                              <span>{ui.work.statusLabel[p.status]}</span>
                            </span>
                          )}
                          {p.category && (
                            <span className="cs-category">{ui.work.categoryLabel[p.category]}</span>
                          )}
                        </div>
                      )}

                      <h2 className="work-title">
                        {hasPage ? (
                          <Link className="wk-card-link" href={`/work/${p.slug}/`}>
                            {p.name}
                          </Link>
                        ) : (
                          p.name
                        )}
                      </h2>

                      <p className="work-desc">{loc(p.summary)}</p>

                      <ul className="tag-list">
                        {tags.map((tag) => (
                          <li key={tag}>{tag}</li>
                        ))}
                      </ul>

                      <div className="work-foot">
                        {hasPage ? (
                          <span className="work-link">
                            <span>{ui.workIndex.readCaseStudy}</span>
                            <span aria-hidden="true">→</span>
                          </span>
                        ) : (
                          <span className="wk-teamcard">{ui.work.teamCard}</span>
                        )}
                      </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}

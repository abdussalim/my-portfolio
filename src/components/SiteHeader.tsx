'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLanguage } from './LanguageProvider';

interface SiteHeaderProps {
  variant?: 'home' | 'subpage' | 'origins' | 'minimal';
}

export function SiteHeader({ variant = 'home' }: SiteHeaderProps) {
  const { lang, toggleLang, t } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState<string>('');

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (variant !== 'home' || !('IntersectionObserver' in window)) return;
    const ids = ['works', 'experience', 'contact'];
    const els = ids.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => Boolean(el));
    if (!els.length) return;
    const spy = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target.id) setActiveSection(visible.target.id);
      },
      { rootMargin: '-32% 0px -54% 0px', threshold: [0, 0.2, 0.5] },
    );
    for (const el of els) spy.observe(el);
    return () => spy.disconnect();
  }, [variant]);

  const navPrefix = variant === 'home' ? '#' : '/#';
  const roleLabel =
    variant === 'origins' ? (lang === 'id' ? 'Arsip Origins' : 'Origins Archive') : t('nav.role');

  return (
    <>
      <a className="skip-link" href="#main-content">
        {t('nav.skip') || 'Skip to main content'}
      </a>
      <header className={`site-header${scrolled ? ' is-scrolled' : ''}`} id="site-header">
        <div className="shell header-inner">
          {variant === 'home' ? (
            <a className="brand" href="#main-content" aria-label="Abdus Salim home">
              <span className="brand-mark" aria-hidden="true" />
              <span className="brand-name" translate="no">
                Abdus Salim
              </span>
              <span className="brand-role">{roleLabel}</span>
            </a>
          ) : (
            <Link className="brand" href="/" aria-label="Abdus Salim home">
              <span className="brand-mark" aria-hidden="true" />
              <span className="brand-name" translate="no">
                Abdus Salim
              </span>
              {variant !== 'minimal' && <span className="brand-role">{roleLabel}</span>}
            </Link>
          )}

          {variant === 'minimal' ? (
            <div className="header-controls">
              <button
                className="lang-btn"
                type="button"
                onClick={toggleLang}
                aria-label={lang === 'en' ? 'Ganti ke Bahasa Indonesia' : 'Switch to English'}
              >
                {lang === 'en' ? 'ID' : 'EN'}
              </button>
            </div>
          ) : variant === 'origins' ? (
            <div className="header-controls">
              <Link className="nav-item" href="/#works">
                {lang === 'id' ? '← Kembali ke Portofolio' : '← Back to Portfolio'}
              </Link>
              <button
                className="lang-btn"
                type="button"
                onClick={toggleLang}
                aria-label={lang === 'en' ? 'Ganti ke Bahasa Indonesia' : 'Switch to English'}
              >
                {lang === 'en' ? 'ID' : 'EN'}
              </button>
            </div>
          ) : (
            <nav className="header-nav" aria-label="Primary navigation">
              <ul className={`nav-list${menuOpen ? ' is-open' : ''}`} id="nav-list">
                <li>
                  <a
                    className={`nav-item${variant === 'home' && activeSection === 'works' ? ' is-active' : ''}`}
                    href={`${navPrefix}works`}
                    aria-current={variant === 'home' && activeSection === 'works' ? 'location' : undefined}
                    onClick={() => setMenuOpen(false)}
                  >
                    {t('nav.works')}
                  </a>
                </li>
                <li>
                  <a
                    className={`nav-item${variant === 'home' && activeSection === 'experience' ? ' is-active' : ''}`}
                    href={`${navPrefix}experience`}
                    aria-current={
                      variant === 'home' && activeSection === 'experience' ? 'location' : undefined
                    }
                    onClick={() => setMenuOpen(false)}
                  >
                    {t('nav.experience')}
                  </a>
                </li>
                <li>
                  <a
                    className={`nav-item${variant === 'home' && activeSection === 'contact' ? ' is-active' : ''}`}
                    href={`${navPrefix}contact`}
                    aria-current={variant === 'home' && activeSection === 'contact' ? 'location' : undefined}
                    onClick={() => setMenuOpen(false)}
                  >
                    {t('nav.contact')}
                  </a>
                </li>
              </ul>

              <div className="header-controls">
                <button
                  className="lang-btn"
                  type="button"
                  onClick={toggleLang}
                  aria-label={lang === 'en' ? 'Ganti ke Bahasa Indonesia' : 'Switch to English'}
                >
                  {lang === 'en' ? 'ID' : 'EN'}
                </button>
                <button
                  className="menu-btn"
                  type="button"
                  id="menu-btn"
                  aria-label="Toggle navigation"
                  aria-expanded={menuOpen}
                  aria-controls="nav-list"
                  onClick={() => setMenuOpen((o) => !o)}
                >
                  <span />
                  <span />
                </button>
              </div>
            </nav>
          )}
        </div>
      </header>
    </>
  );
}

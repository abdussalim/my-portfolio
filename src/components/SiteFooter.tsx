'use client';

import Link from 'next/link';
import { useLanguage } from './LanguageProvider';

export function SiteFooter() {
  const { t } = useLanguage();
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="shell footer-inner">
        <p>
          <span>{t('footer.note')}</span> · &copy; <span>{year}</span>
        </p>
        <Link className="footer-link" href="/portfolio/">
          {t('footer.originsLink')}
        </Link>
      </div>
    </footer>
  );
}

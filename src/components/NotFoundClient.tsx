'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useLanguage } from './LanguageProvider';
import { SiteHeader } from './SiteHeader';

const COPY = {
  en: {
    title: 'This page wandered off.',
    body: 'The link may be old or mistyped. The way home is just below.',
    home: 'Back to home',
    doc: 'Page not found | Abdus Salim',
  },
  id: {
    title: 'Halaman ini tersesat.',
    body: 'Tautannya mungkin lama atau salah ketik. Jalan pulang ada di bawah.',
    home: 'Kembali ke beranda',
    doc: 'Halaman tidak ditemukan | Abdus Salim',
  },
} as const;

export function NotFoundClient() {
  const { lang } = useLanguage();
  const c = COPY[lang];

  useEffect(() => {
    document.title = c.doc;
  }, [c.doc]);

  return (
    <>
      <SiteHeader variant="minimal" />

      <main className="shell nf" id="main-content" tabIndex={-1}>
        <div className="mascot nf-mascot" data-pose="three-quarter">
          <div className="mascot__emote is-on" aria-hidden="true">
            ?
          </div>
          <div className="mascot__flip">
            <div className="mascot__bob">
              <div className="mascot__breath">
                <picture>
                  <source
                    type="image/avif"
                    srcSet="/mascot/three-quarter-320.avif 104w, /mascot/three-quarter-640.avif 208w, /mascot/three-quarter-960.avif 312w"
                    sizes="103px"
                  />
                  <source
                    type="image/webp"
                    srcSet="/mascot/three-quarter-320.webp 104w, /mascot/three-quarter-640.webp 208w, /mascot/three-quarter-960.webp 312w"
                    sizes="103px"
                  />
                  <img
                    className="mascot__img"
                    src="/mascot/three-quarter-640.webp"
                    width={208}
                    height={640}
                    alt=""
                    decoding="async"
                  />
                </picture>
              </div>
            </div>
          </div>
        </div>
        <h1 className="nf-title">{c.title}</h1>
        <p className="nf-body">{c.body}</p>
        <Link className="btn btn-primary" href="/">
          {c.home}
        </Link>
      </main>
    </>
  );
}

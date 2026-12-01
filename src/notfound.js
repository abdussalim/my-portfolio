// 404 page: EN/ID copy and the language toggle (same localStorage key as the home page).
// Deliberately self-contained: it must not share a JS chunk with the home page (that would change the home page's load graph).
// Styles are linked from 404.html.
const copy = {
  en: {
    title: 'This page wandered off.',
    body: 'The link may be old or mistyped. The way home is just below.',
    home: 'Back to home',
    doc: 'Page not found | Abdus Salim',
    toggle: ['ID', 'Ganti ke Bahasa Indonesia'],
  },
  id: {
    title: 'Halaman ini tersesat.',
    body: 'Tautannya mungkin lama atau salah ketik. Jalan pulang ada di bawah.',
    home: 'Kembali ke beranda',
    doc: 'Halaman tidak ditemukan | Abdus Salim',
    toggle: ['EN', 'Switch to English'],
  },
};
const toggle = document.querySelector('[data-lang-toggle]');

function apply(lang) {
  const c = copy[lang];
  document.documentElement.lang = lang;
  document.querySelector('[data-nf="title"]').textContent = c.title;
  document.querySelector('[data-nf="body"]').textContent = c.body;
  document.querySelector('[data-nf="home"]').textContent = c.home;
  document.title = c.doc;
  if (toggle) {
    toggle.textContent = c.toggle[0];
    toggle.setAttribute('aria-label', c.toggle[1]);
  }
}

let lang = 'en';
try { if (localStorage.getItem('portfolio-language') === 'id') lang = 'id'; } catch { /* storage blocked */ }
if (lang !== 'en') apply(lang);
toggle?.addEventListener('click', () => {
  lang = lang === 'en' ? 'id' : 'en';
  try { localStorage.setItem('portfolio-language', lang); } catch { /* storage blocked */ }
  apply(lang);
});

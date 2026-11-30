import './styles/main.css';

const dict = {
  en: {
    'nav.label': 'Origins Archive',
    'nav.back': '← Back to Portfolio',
    'hero.kicker': 'Origins · Hardware Roots',
    'hero.title': 'Early IoT prototypes that started the engineering track.',
    'bahinak.kicker': 'IoT Air Quality System',
    'bahinak.desc':
      'Hardware air-quality sensor array wired to a real-time web monitoring dashboard built during university.',
    'motobike.kicker': 'Voice-Controlled Relay',
    'motobike.desc':
      'Motorcycle ignition triggered via Google Assistant using NodeMCU ESP8266, dual relay module, IFTTT, and Adafruit IO.',
    'qr.kicker': 'Campus Utility Prototype',
    'qr.desc': 'Lightweight QR code scanner for instant goods inspection and price lookup.',
    openDemo: 'Open demo',
    archived: 'Archived prototype',
  },
  id: {
    'nav.label': 'Arsip Origins',
    'nav.back': '← Kembali ke Portofolio',
    'hero.kicker': 'Origins · Akar Hardware',
    'hero.title': 'Prototipe IoT awal yang memulai perjalanan engineering.',
    'bahinak.kicker': 'Sistem Kualitas Udara IoT',
    'bahinak.desc':
      'Rangkaian sensor kualitas udara terhubung ke dashboard pemantauan web real-time yang dibuat saat kuliah.',
    'motobike.kicker': 'Kontrol Relay Berbasis Suara',
    'motobike.desc':
      'Menyalakan sepeda motor melalui Google Assistant menggunakan NodeMCU ESP8266, modul relay, IFTTT, dan Adafruit IO.',
    'qr.kicker': 'Prototipe Utilitas Kampus',
    'qr.desc': 'Pemindai kode QR ringan untuk cek detail dan harga barang secara cepat.',
    openDemo: 'Lihat demo',
    archived: 'Arsip prototipe',
  },
};

const toggle = document.querySelector('[data-origin-lang]');

function applyLang(lang) {
  const safe = lang === 'id' ? 'id' : 'en';
  document.documentElement.lang = safe;
  localStorage.setItem('portfolio-language', safe);
  document.querySelectorAll('[data-origin-i18n]').forEach((el) => {
    const val = dict[safe][el.dataset.originI18n];
    if (val) el.textContent = val;
  });
  if (toggle) {
    toggle.textContent = safe === 'en' ? 'ID' : 'EN';
    toggle.setAttribute(
      'aria-label',
      safe === 'en' ? 'Ganti ke Bahasa Indonesia' : 'Switch to English'
    );
  }
}

applyLang(localStorage.getItem('portfolio-language') === 'id' ? 'id' : 'en');
toggle?.addEventListener('click', () => {
  applyLang(document.documentElement.lang === 'en' ? 'id' : 'en');
});

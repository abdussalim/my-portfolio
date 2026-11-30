export const CONTACT_EMAIL = 'abdussalimsan@gmail.com';

export const STATION_TARGETS = {
  rack: {
    filter: 'all',
    cardId: 'work-edunusa',
  },
  desk: {
    filter: 'all',
    cardId: 'work-istana-block',
  },
  iot: {
    filter: 'origins',
    cardId: 'work-bahinak',
  },
  topo: {
    filter: 'all',
    cardId: 'work-asapify',
  },
};

export const ORIGINS_PROJECTS = [
  {
    id: 'bahinak',
    code: 'ORIGIN · 01',
    name: 'Bahinak Project',
    image: '/img/projects/bahinak-instagram.webp',
    mediaClass: 'work-media-poster media-bg-bahinak',
    url: 'https://www.instagram.com/p/B3psNzPhYep/?img_index=2',
    tags: ['Sensors', 'IoT', 'Web Dashboard'],
    kicker: { en: 'IoT Air Quality System', id: 'Sistem Kualitas Udara IoT' },
    desc: {
      en: 'Hardware air-quality sensor array wired to a real-time web monitoring dashboard built during university.',
      id: 'Rangkaian sensor kualitas udara terhubung ke dashboard pemantauan web real-time yang dibuat saat kuliah.',
    },
    alt: {
      en: 'Bahinak Project air quality IoT poster',
      id: 'Poster sistem kualitas udara IoT Bahinak Project',
    },
  },
  {
    id: 'motobike',
    code: 'ORIGIN · 02',
    name: "Google's Motobike",
    image: '/img/projects/motorcycle-assistant.webp',
    mediaClass: 'work-media-contain media-bg-white',
    url: 'https://drive.google.com/file/d/1ZbSLP3XSisBeTnsXE7NtFlgtudwacsfF/view',
    tags: ['ESP8266', 'Relay', 'Adafruit IO'],
    kicker: { en: 'Voice-Controlled Relay', id: 'Kontrol Relay Berbasis Suara' },
    desc: {
      en: 'Motorcycle ignition triggered via Google Assistant using NodeMCU ESP8266, dual relay module, IFTTT, and Adafruit IO.',
      id: 'Menyalakan sepeda motor melalui Google Assistant menggunakan NodeMCU ESP8266, modul relay, IFTTT, dan Adafruit IO.',
    },
    alt: {
      en: 'Voice controlled motorcycle NodeMCU relay architecture diagram',
      id: 'Skema kontrol motor via suara dengan NodeMCU dan relay',
    },
  },
  {
    id: 'qr',
    code: 'ORIGIN · 03',
    name: 'QR Code Goods Scanner',
    image: '/img/projects/3.webp',
    mediaClass: 'work-media-cover',
    url: '',
    tags: ['QR Scanner', 'Prototype'],
    kicker: { en: 'Campus Utility Prototype', id: 'Prototipe Utilitas Kampus' },
    desc: {
      en: 'Lightweight QR code scanner for instant goods inspection and price lookup.',
      id: 'Pemindai kode QR ringan untuk cek detail dan harga barang secara cepat.',
    },
    alt: {
      en: 'QR Code Goods Scanner prototype',
      id: 'Prototipe QR Code Goods Scanner',
    },
  },
];

export const translations = {
  en: {
    'nav.works': 'Works',
    'nav.experience': 'Experience',
    'nav.contact': 'Contact',
    'nav.role': 'SRE · Fullstack',

    'hero.badge': 'SRE at PT Instrumeta · AWS Certified',
    'hero.title': 'Reliability engineering & fullstack systems built for production.',
    'hero.lead':
      'I build web applications and keep CI/CD, Proxmox & Kubernetes infrastructure, and real-world systems running cleanly, grounded in physics, IoT, and digital mapping.',
    'mascot.greeting': "Hi, I'm Salim. Pick a project to explore.",
    'hero.ctaWorks': 'Inspect works',
    'hero.ctaContact': 'Contact me',
    'hero.metric1Label': 'systems & case studies',
    'hero.metric2Label': 'CI/CD template commits',
    'hero.metric3Label': 'education apps in production',

    'rig.kicker': 'INTERACTIVE RIG',
    'rig.hint': 'Drag to orbit · Click any station to jump to work',
    'rig.modeDay': 'Daylight',
    'rig.modeOps': 'Ops Night',
    'rig.reset': 'Reset',
    'rig.load3d': 'Load 3D view',
    'rig.lampTip': 'Desk Lamp: Click to toggle Daylight / Ops Night',

    'rig.station.rack.name': '4U Server Rack',
    'rig.station.rack.meta': 'SRE · Proxmox · K8s · EDUNUSA & SobatPart',
    'rig.station.rack.cta': 'Jump to EDUNUSA',

    'rig.station.desk.name': 'Dev Workstation',
    'rig.station.desk.meta': 'Fullstack · Istana Block · MGMP · Zaina Shop',
    'rig.station.desk.cta': 'Jump to Istana Block',

    'rig.station.iot.name': 'IoT Prototyping Bench',
    'rig.station.iot.meta': 'Hardware · Sensors & ESP8266 · Origins',
    'rig.station.iot.cta': 'Open IoT Origins',

    'rig.station.topo.name': 'River Contour Tile',
    'rig.station.topo.meta': 'Satellite & Mapping · ASAPify & Heliyon',
    'rig.station.topo.cta': 'Jump to ASAPify',

    'works.kicker': 'Selected works',
    'works.title': '9 shipped systems, case studies, and IoT origins.',
    'works.filterAll': 'All Works',
    'works.filterProduct': 'Product',
    'works.filterClient': 'Client & Personal',
    'works.filterResearch': 'Research & Comp',
    'works.filterOrigins': 'Origins · IoT',
    'works.openLive': 'Visit site',
    'works.caseStudy': 'Case study',
    'works.overview': 'Details',
    'works.openDemo': 'Open demo',
    'works.archived': 'Archived prototype',

    'status.live': 'Live',
    'status.development': 'In dev',
    'status.frozen': 'Frozen',
    'status.internal': 'Internal',

    'category.product': 'Product',
    'category.client': 'Client',
    'category.competition': 'Competition',
    'category.personal': 'Personal',
    'category.research': 'Research',

    'area.infra': 'Infrastructure',
    'area.cicd': 'CI/CD',
    'area.backend': 'Backend',
    'area.frontend': 'Frontend',
    'area.security': 'Security',
    'area.data': 'Data',

    'modal.role': 'Role',
    'modal.period': 'Period',
    'modal.team': 'Team & ownership',
    'modal.challenge': 'The challenge',
    'modal.outcome': 'Outcome',
    'modal.whatIBuilt': 'Engineering breakdown',
    'modal.architecture': 'System architecture',
    'modal.evidence': 'Screenshots & video walkthrough',
    'modal.stack': 'Tech stack',
    'modal.links': 'Public links',
    'modal.zoomHint': 'Click image to enlarge',
    'modal.prev': 'Previous',
    'modal.next': 'Next',
    'modal.close': 'Close',
    'modal.openPage': 'Open full page',
    'works.seeAll': 'See all work',

    'exp.kicker': 'Experience & stack',
    'exp.title': 'Track record across government, EdTech, and field mapping.',

    'exp.role1.date': 'May 2025 to Present',
    'exp.role1.title': 'Site Reliability Engineer',
    'exp.role1.org': 'PT Instrumeta Teknologi Nusantara',
    'exp.role1.desc':
      'Operate and secure 7 production education applications, shipping reusable CI/CD pipelines across Proxmox, Docker, Kubernetes, Traefik, Kong, and Vault.',

    'exp.role2.date': 'Feb 2023 to Feb 2026',
    'exp.role2.title': 'Frontend Web Developer',
    'exp.role2.org': 'Kementerian Keuangan RI · via NashTa Group',
    'exp.role2.desc':
      'Engineered and maintained React interfaces powering daily operational workflows for Indonesia’s Ministry of Finance.',

    'exp.role3.date': 'Jan 2021 to Sep 2021',
    'exp.role3.title': 'Surveying Technician',
    'exp.role3.org': 'Dinas Pertanian Kabupaten Kapuas',
    'exp.role3.desc':
      'Captured and processed geospatial field survey data for regional oil palm land mapping.',

    'stack.infra': 'Infrastructure & SRE',
    'stack.fullstack': 'Fullstack & Data',
    'stack.certs': 'Certifications & Community',
    'stack.learning': 'learning',

    'contact.kicker': 'Direct contact',
    'contact.title': 'Hiring for SRE / Fullstack or shipping a system?',
    'contact.lead':
      'Reach out directly by email or leave a brief message. Every project and metric on this portfolio is something I can walk you through.',
    'contact.copyEmail': 'Copy email',
    'contact.copied': 'Email copied',
    'contact.location': 'Indonesia · Remote-ready',

    'form.name': 'Name',
    'form.namePlaceholder': 'Your name',
    'form.email': 'Email',
    'form.emailPlaceholder': 'you@company.com',
    'form.message': 'Message',
    'form.messagePlaceholder': 'Role, system scope, or project brief...',
    'form.submit': 'Send message',
    'form.sending': 'Sending…',
    'form.success': 'Message sent. I will get back to you shortly.',
    'form.error': 'Delivery failed. Email directly at abdussalimsan@gmail.com.',

    'footer.note': 'Built with Vite & Three.js · Abdus Salim',
    'footer.originsLink': 'Standalone Origins archive',
  },

  id: {
    'nav.works': 'Karya',
    'nav.experience': 'Pengalaman',
    'nav.contact': 'Kontak',
    'nav.role': 'SRE · Fullstack',

    'hero.badge': 'SRE di PT Instrumeta · Tersertifikasi AWS',
    'hero.title': 'Reliability engineering & sistem fullstack siap produksi.',
    'hero.lead':
      'Membangun aplikasi web sekaligus menjaga CI/CD, infrastruktur Proxmox & Kubernetes, dan sistem produksi tetap stabil, berakar dari fisika, IoT, dan pemetaan digital.',
    'mascot.greeting': 'Halo, saya Salim. Pilih project untuk dijelajahi.',
    'hero.ctaWorks': 'Lihat karya',
    'hero.ctaContact': 'Hubungi saya',
    'hero.metric1Label': 'sistem & studi kasus',
    'hero.metric2Label': 'commit template CI/CD',
    'hero.metric3Label': 'aplikasi pendidikan produksi',

    'rig.kicker': 'DIORAMA INTERAKTIF',
    'rig.hint': 'Geser untuk putar · Klik objek untuk lompat ke karya',
    'rig.modeDay': 'Siang',
    'rig.modeOps': 'Mode Ops',
    'rig.reset': 'Reset',
    'rig.load3d': 'Muat tampilan 3D',
    'rig.lampTip': 'Lampu Meja: Klik untuk ubah pencahayaan Siang / Ops',

    'rig.station.rack.name': 'Server Rack 4U',
    'rig.station.rack.meta': 'SRE · Proxmox · K8s · EDUNUSA & SobatPart',
    'rig.station.rack.cta': 'Buka EDUNUSA',

    'rig.station.desk.name': 'Workstation Dev',
    'rig.station.desk.meta': 'Fullstack · Istana Block · MGMP · Toko Zaina',
    'rig.station.desk.cta': 'Buka Istana Block',

    'rig.station.iot.name': 'Meja Prototipe IoT',
    'rig.station.iot.meta': 'Hardware · Sensor & ESP8266 · Origins',
    'rig.station.iot.cta': 'Buka Arsip IoT',

    'rig.station.topo.name': 'Tile Kontur Sungai',
    'rig.station.topo.meta': 'Satelit & Pemetaan · ASAPify & Heliyon',
    'rig.station.topo.cta': 'Buka ASAPify',

    'works.kicker': 'Karya pilihan',
    'works.title': '9 sistem, studi kasus, dan arsip hardware IoT.',
    'works.filterAll': 'Semua Karya',
    'works.filterProduct': 'Produk',
    'works.filterClient': 'Klien & Pribadi',
    'works.filterResearch': 'Riset & Lomba',
    'works.filterOrigins': 'Origins · IoT',
    'works.openLive': 'Kunjungi situs',
    'works.caseStudy': 'Studi kasus',
    'works.overview': 'Detail',
    'works.openDemo': 'Lihat demo',
    'works.archived': 'Arsip prototipe',

    'status.live': 'Aktif',
    'status.development': 'Pengembangan',
    'status.frozen': 'Dibekukan',
    'status.internal': 'Internal',

    'category.product': 'Produk',
    'category.client': 'Klien',
    'category.competition': 'Kompetisi',
    'category.personal': 'Pribadi',
    'category.research': 'Riset',

    'area.infra': 'Infrastruktur',
    'area.cicd': 'CI/CD',
    'area.backend': 'Backend',
    'area.frontend': 'Frontend',
    'area.security': 'Keamanan',
    'area.data': 'Data',

    'modal.role': 'Peran',
    'modal.period': 'Periode',
    'modal.team': 'Tim & kontribusi',
    'modal.challenge': 'Masalahnya',
    'modal.outcome': 'Hasil',
    'modal.whatIBuilt': 'Rincian engineering',
    'modal.architecture': 'Arsitektur sistem',
    'modal.evidence': 'Bukti layar & demo video',
    'modal.stack': 'Teknologi',
    'modal.links': 'Tautan publik',
    'modal.zoomHint': 'Klik gambar untuk perbesar',
    'modal.prev': 'Sebelumnya',
    'modal.next': 'Berikutnya',
    'modal.close': 'Tutup',
    'modal.openPage': 'Buka halaman lengkap',
    'works.seeAll': 'Lihat semua karya',

    'exp.kicker': 'Pengalaman & stack',
    'exp.title': 'Rekam jejak di pemerintahan, EdTech, dan survei lapangan.',

    'exp.role1.date': 'Mei 2025 sampai Sekarang',
    'exp.role1.title': 'Site Reliability Engineer',
    'exp.role1.org': 'PT Instrumeta Teknologi Nusantara',
    'exp.role1.desc':
      'Menjaga keandalan dan keamanan 7 aplikasi pendidikan produksi dengan template CI/CD reusable di atas Proxmox, Docker, Kubernetes, Traefik, Kong, dan Vault.',

    'exp.role2.date': 'Feb 2023 to Feb 2026',
    'exp.role2.title': 'Frontend Web Developer',
    'exp.role2.org': 'Kementerian Keuangan RI · via NashTa Group',
    'exp.role2.desc':
      'Membangun dan memelihara antarmuka React untuk mendukung alur kerja operasional harian di lingkungan Kementerian Keuangan.',

    'exp.role3.date': 'Jan 2021 to Sep 2021',
    'exp.role3.title': 'Surveying Technician',
    'exp.role3.org': 'Dinas Pertanian Kabupaten Kapuas',
    'exp.role3.desc':
      'Mengumpulkan dan mengolah data survei geospasial lapangan untuk pemetaan kawasan perkebunan sawit.',

    'stack.infra': 'Infrastruktur & SRE',
    'stack.fullstack': 'Fullstack & Data',
    'stack.certs': 'Sertifikasi & Komunitas',
    'stack.learning': 'dipelajari',

    'contact.kicker': 'Kontak langsung',
    'contact.title': 'Sedang mencari SRE / Fullstack atau butuh bangun sistem?',
    'contact.lead':
      'Kirim email langsung atau tinggalkan pesan singkat. Setiap proyek dan angka di portofolio ini siap saya jelaskan detail teknisnya.',
    'contact.copyEmail': 'Salin email',
    'contact.copied': 'Email tersalin',
    'contact.location': 'Indonesia · Siap Remote',

    'form.name': 'Nama',
    'form.namePlaceholder': 'Nama Anda',
    'form.email': 'Email',
    'form.emailPlaceholder': 'nama@perusahaan.com',
    'form.message': 'Pesan',
    'form.messagePlaceholder': 'Posisi, ruang lingkup sistem, atau detail proyek...',
    'form.submit': 'Kirim pesan',
    'form.sending': 'Mengirim…',
    'form.success': 'Pesan terkirim. Saya akan segera membalas.',
    'form.error': 'Gagal mengirim. Email langsung ke abdussalimsan@gmail.com.',

    'footer.note': 'Dibangun dengan Vite & Three.js · Abdus Salim',
    'footer.originsLink': 'Arsip Origins terpisah',
  },
};

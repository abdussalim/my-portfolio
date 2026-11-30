export const CONTACT_EMAIL = 'abdussalimsan@gmail.com';

export const STATION_TARGETS = {
  rack: {
    section: '#works',
    tab: 'production',
    cardId: 'work-edunusa',
  },
  desk: {
    href: '/work/instrumeta/',
  },
  iot: {
    section: '#works',
    tab: 'origins',
    cardId: 'work-bahinak',
  },
  topo: {
    href: '/work/heliyon-research/',
  },
};

export const translations = {
  en: {
    'nav.works': 'Works',
    'nav.experience': 'Experience',
    'nav.contact': 'Contact',
    'nav.role': 'SRE · Fullstack',

    'hero.badge': 'SRE at PT Instrumeta · AWS Certified',
    'hero.title': 'Reliability engineering & fullstack systems built for production.',
    'hero.lead':
      'I build web applications and keep CI/CD, Proxmox infrastructure, and real-world systems running cleanly, grounded in physics, IoT, and digital mapping.',
    'hero.ctaWorks': 'Inspect works',
    'hero.ctaContact': 'Contact me',
    'hero.metric1Label': 'CI/CD template commits are mine',
    'hero.metric2Label': 'node Kubernetes cluster I designed',
    'hero.metric3Label': 'education apps kept running',

    'rig.kicker': 'INTERACTIVE RIG',
    'rig.hint': 'Drag to orbit · Click any station to jump to work',
    'rig.modeDay': 'Daylight',
    'rig.modeOps': 'Ops Night',
    'rig.reset': 'Reset',
    'rig.lampTip': 'Desk Lamp: Click to toggle Daylight / Ops Night',

    'rig.station.rack.name': '4U Server Rack',
    'rig.station.rack.meta': 'SRE · Shared CI/CD templates · EDUNUSA',
    'rig.station.rack.cta': 'Jump to EDUNUSA',

    'rig.station.desk.name': 'Dev Workstation',
    'rig.station.desk.meta': 'Fullstack · React / Next / Go · Instrumeta',
    'rig.station.desk.cta': 'Open Instrumeta case study',

    'rig.station.iot.name': 'IoT Prototyping Bench',
    'rig.station.iot.meta': 'Hardware · Sensors & ESP8266 · Origins',
    'rig.station.iot.cta': 'Open IoT Origins',

    'rig.station.topo.name': 'River Contour Tile',
    'rig.station.topo.meta': 'Physics & Mapping · Heliyon Elsevier',
    'rig.station.topo.cta': 'Open Heliyon case study',

    'works.kicker': 'Selected works',
    'works.title': 'Production systems, research, and hardware roots.',
    'works.tabProduction': 'Production & Research',
    'works.tabOrigins': 'Origins · IoT Hardware',
    'works.openLive': 'Open live site',
    'works.openPaper': 'Read Elsevier paper',
    'works.openDemo': 'Open demo',
    'works.archived': 'Archived prototype',

    'works.edunusa.role': 'SRE & Fullstack Operations',
    'works.readCase': 'Read case study',
    'works.seeAll': 'See all work',
    'works.status.development': 'In development',
    'works.status.softlaunch': 'Live (soft launch)',
    'works.status.live': 'Live',
    'works.status.frozen': 'Frozen',

    'works.edunusa.aria': 'Read the EDUNUSA case study',
    'works.edunusa.desc':
      'A school platform of many modules on one login and one deploy path. I work the kitchen behind it: pipelines, gateway, and the parts I built myself.',
    'works.edunusa.impact': '7 education apps · 133 of 152 CI/CD template commits',

    'works.sobatpart.aria': 'Read the SobatPart case study',
    'works.sobatpart.role': 'Infrastructure & Backend Engineer',
    'works.sobatpart.desc':
      'A marketplace for heavy equipment parts, with the back office for stock, purchasing and vendor curation behind it. Buyers search by the machine they own.',

    'works.istana.aria': 'Read the Istana Block case study',
    'works.istana.role': 'Full-stack Developer',
    'works.istana.desc':
      'A new site for a paving block factory in Purwakarta, replacing WordPress, with a Paving Designer that turns a lot drawn on a satellite map into a 2D and 3D layout. A staff app for orders, deliveries and accounts sits behind it.',

    'works.asapify.aria': 'Read the ASAPify case study',
    'works.asapify.role': 'Frontend Engineer, main code author',
    'works.asapify.desc':
      'An early indication map for hot spots on Indonesian peatlands. Two weather satellites feed the rules, a Gemini agent checks the evidence, and a person decides what gets published.',

    'works.instrumeta.role': 'Web Platform & Infrastructure',
    'works.instrumeta.desc':
      'Digital flagship for an IoT and robotics engineering company, co-built the web presence and maintain its underlying production uptime.',

    'works.heliyon.role': 'Co-Author · Applied Physics',
    'works.heliyon.desc':
      'Peer-reviewed open-access study analyzing magnetic susceptibility and heavy metal distribution across river sediments in South Kalimantan.',

    'works.bahinak.kicker': 'IoT Air Quality System',
    'works.bahinak.desc':
      'Hardware air-quality sensor array wired to a real-time web monitoring dashboard built during university.',

    'works.motobike.kicker': 'Voice-Controlled Relay',
    'works.motobike.desc':
      'Motorcycle ignition triggered via Google Assistant using NodeMCU ESP8266, dual relay module, IFTTT, and Adafruit IO.',

    'works.qr.kicker': 'Campus Utility Prototype',
    'works.qr.desc':
      'Lightweight QR code scanner for instant goods inspection and price lookup.',

    'exp.kicker': 'Experience & stack',
    'exp.title': 'Track record across government, EdTech, and field mapping.',

    'exp.role1.date': 'May 2025 to Present',
    'exp.role1.title': 'Site Reliability Engineer',
    'exp.role1.org': 'PT Instrumeta Teknologi Nusantara',
    'exp.role1.desc':
      'Operate and secure 7 production education applications, writing the shared CI/CD templates (133 of 152 commits) across Proxmox, Docker, Kubernetes, Traefik, and Vault.',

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
      'Reach out directly by email or leave a brief message. I respond promptly to engineering roles and technical collaborations.',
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
      'Membangun aplikasi web sekaligus menjaga CI/CD, infrastruktur Proxmox, dan sistem produksi tetap stabil, berakar dari fisika, IoT, dan pemetaan digital.',
    'hero.ctaWorks': 'Lihat karya',
    'hero.ctaContact': 'Hubungi saya',
    'hero.metric1Label': 'commit template CI/CD milik saya',
    'hero.metric2Label': 'node cluster Kubernetes rancangan saya',
    'hero.metric3Label': 'aplikasi pendidikan dijaga tetap jalan',

    'rig.kicker': 'DIORAMA INTERAKTIF',
    'rig.hint': 'Geser untuk putar · Klik objek untuk lompat ke karya',
    'rig.modeDay': 'Siang',
    'rig.modeOps': 'Mode Ops',
    'rig.reset': 'Reset',
    'rig.lampTip': 'Lampu Meja: Klik untuk ubah pencahayaan Siang / Ops',

    'rig.station.rack.name': 'Server Rack 4U',
    'rig.station.rack.meta': 'SRE · Template CI/CD bersama · EDUNUSA',
    'rig.station.rack.cta': 'Buka EDUNUSA',

    'rig.station.desk.name': 'Workstation Dev',
    'rig.station.desk.meta': 'Fullstack · React / Next / Go · Instrumeta',
    'rig.station.desk.cta': 'Buka studi kasus Instrumeta',

    'rig.station.iot.name': 'Meja Prototipe IoT',
    'rig.station.iot.meta': 'Hardware · Sensor & ESP8266 · Origins',
    'rig.station.iot.cta': 'Buka Arsip IoT',

    'rig.station.topo.name': 'Tile Kontur Sungai',
    'rig.station.topo.meta': 'Fisika & Pemetaan · Heliyon Elsevier',
    'rig.station.topo.cta': 'Buka studi kasus Heliyon',

    'works.kicker': 'Karya pilihan',
    'works.title': 'Sistem produksi, riset terpublikasi, dan akar hardware.',
    'works.tabProduction': 'Produksi & Riset',
    'works.tabOrigins': 'Origins · Hardware IoT',
    'works.openLive': 'Buka situs',
    'works.openPaper': 'Baca jurnal Elsevier',
    'works.openDemo': 'Lihat demo',
    'works.archived': 'Arsip prototipe',

    'works.edunusa.role': 'SRE & Operasi Fullstack',
    'works.readCase': 'Baca studi kasus',
    'works.seeAll': 'Lihat semua karya',
    'works.status.development': 'Dalam pengembangan',
    'works.status.softlaunch': 'Live (soft launch)',
    'works.status.live': 'Aktif',
    'works.status.frozen': 'Dibekukan',

    'works.edunusa.aria': 'Baca studi kasus EDUNUSA',
    'works.edunusa.desc':
      'Platform sekolah dengan banyak modul, satu akun, dan satu jalur deploy. Saya menjaga dapur di belakangnya: pipeline, gateway, dan beberapa bagian yang saya bangun sendiri.',
    'works.edunusa.impact': '7 aplikasi edukasi · 133 dari 152 commit template CI/CD',

    'works.sobatpart.aria': 'Baca studi kasus SobatPart',
    'works.sobatpart.role': 'Engineer Infrastruktur & Backend',
    'works.sobatpart.desc':
      'Marketplace suku cadang alat berat, lengkap dengan back office untuk stok, pembelian, dan kurasi vendor. Pembeli mencari berdasarkan unit alat yang mereka punya.',

    'works.istana.aria': 'Baca studi kasus Istana Block',
    'works.istana.role': 'Developer Full-stack',
    'works.istana.desc':
      'Situs baru untuk pabrik paving block di Purwakarta, menggantikan WordPress, dengan Paving Designer yang mengubah lahan di peta satelit menjadi denah 2D dan 3D. Di belakangnya ada aplikasi staf untuk pesanan, pengiriman, dan keuangan.',

    'works.asapify.aria': 'Baca studi kasus ASAPify',
    'works.asapify.role': 'Frontend Engineer, penulis utama kode',
    'works.asapify.desc':
      'Peta indikasi dini titik panas di lahan gambut Indonesia. Dua satelit cuaca memberi data ke aturan, agen Gemini memeriksa buktinya, dan manusia yang memutuskan apa yang diterbitkan.',

    'works.instrumeta.role': 'Platform Web & Infrastruktur',
    'works.instrumeta.desc':
      'Situs utama perusahaan teknologi IoT dan robotika, ikut membangun antarmuka web dan menjaga keandalan sistem produksinya.',

    'works.heliyon.role': 'Co-Author · Fisika Terapan',
    'works.heliyon.desc':
      'Publikasi peer-reviewed open-access mengenai suseptibilitas magnetik dan kandungan logam berat pada sedimen sungai di Kalimantan Selatan.',

    'works.bahinak.kicker': 'Sistem Kualitas Udara IoT',
    'works.bahinak.desc':
      'Rangkaian sensor kualitas udara terhubung ke dashboard pemantauan web real-time yang dibuat saat kuliah.',

    'works.motobike.kicker': 'Kontrol Relay Berbasis Suara',
    'works.motobike.desc':
      'Menyalakan sepeda motor melalui Google Assistant menggunakan NodeMCU ESP8266, modul relay, IFTTT, dan Adafruit IO.',

    'works.qr.kicker': 'Prototipe Utilitas Kampus',
    'works.qr.desc':
      'Pemindai kode QR ringan untuk cek detail dan harga barang secara cepat.',

    'exp.kicker': 'Pengalaman & stack',
    'exp.title': 'Rekam jejak di pemerintahan, EdTech, dan survei lapangan.',

    'exp.role1.date': 'Mei 2025 sampai Sekarang',
    'exp.role1.title': 'Site Reliability Engineer',
    'exp.role1.org': 'PT Instrumeta Teknologi Nusantara',
    'exp.role1.desc':
      'Menjaga keandalan dan keamanan 7 aplikasi pendidikan produksi dengan template CI/CD bersama (133 dari 152 commit) di atas Proxmox, Docker, Kubernetes, Traefik, dan Vault.',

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
      'Kirim email langsung atau tinggalkan pesan singkat. Terbuka untuk peran engineering dan kolaborasi teknis.',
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

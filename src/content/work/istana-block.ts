import type { Project } from "../projects";

export const istanaBlock: Project = {
  slug: "istana-block",
  name: "Istana Block",
  url: "https://istanablock.com",
  year: "2026",
  image: {
    src: "/work/istana-block/site-home-desktop.webp",
    width: 1440,
    height: 900,
    alt: {
      en: "Live Istana Block Purwakarta homepage with paving press photo and quick product search",
      id: "Beranda live Istana Block Purwakarta dengan foto mesin paving dan pencarian cepat"
    }
  },
  tags: {
    en: ["Client", "Web", "Cloudflare"],
    id: ["Klien", "Web", "Cloudflare"]
  },
  summary: {
    en: "WordPress replacement for a paving factory in Purwakarta — featuring a satellite-map 2D/3D Paving Designer and an internal ops app.",
    id: "Website baru pabrik paving di Purwakarta pengganti WordPress, lengkap dengan Paving Designer 2D/3D di peta satelit dan aplikasi operasional staf."
  },
  role: {
    en: "Fullstack & Cloudflare Deploy",
    id: "Fullstack & Deploy Cloudflare"
  },
  stack: [
    "Next.js",
    "React",
    "TypeScript",
    "Cloudflare Workers",
    "OpenNext",
    "D1",
    "Drizzle",
    "R2",
    "Leaflet",
    "Three.js"
  ],
  challenge: {
    en: "The factory had an aging WordPress site scoring 6.4/10 on SEO during live ads, while daily orders lived in a separate legacy app.",
    id: "Website WordPress lama skor SEO-nya cuma 6,4/10 padahal iklan jalan terus, sementara operasional pabrik terpisah di aplikasi lama."
  },
  approach: { en: [], id: [] },
  outcome: {
    en: "istanablock.com runs on one Cloudflare Worker with 194/196 migrated articles and 301 redirects. Staff ops & finance are built and seeded, awaiting full cutover.",
    id: "istanablock.com sudah live di satu Cloudflare Worker dengan 194/196 artikel termigrasi. Modul operasional & keuangan sudah siap dan terisi data, menunggu cutover penuh."
  },
  schemaType: "SoftwareApplication",
  status: "live",
  statusNote: {
    en: "Public site & Paving Designer live; staff app rolling out.",
    id: "Situs publik & Paving Designer aktif; aplikasi staf tahap rollout."
  },
  category: "client",
  period: {
    en: "Oct – Nov 2026",
    id: "Okt – Nov 2026"
  },
  team: {
    en: "Mostly solo (94% of commits) replacing the site and porting legacy operations.",
    id: "Hampir solo (94% commit) membangun ulang situs dan memindahkan sistem operasional lama."
  },
  featured: 3,
  areas: [
    {
      area: "infra",
      items: {
        en: [
          "Next.js on Cloudflare Workers (OpenNext) with D1, R2, and a 5-min cron — plus page caching that strips ad params (gclid/utm).",
          "Eliminated cold-start Error 1102 (from 27/200 failures down to 100% HTTP 200 across 100 cold requests)."
        ],
        id: [
          "Next.js di Cloudflare Workers (OpenNext) + D1, R2, dan cron 5 menit, dengan cache halaman yang mengabaikan parameter iklan (gclid/utm).",
          "Bereskan error CPU 1102 saat cold-start — dari 27/200 gagal menjadi 100% HTTP 200 pada 100 request dingin."
        ]
      }
    },
    {
      area: "frontend",
      items: {
        en: [
          "Paving Designer: draw a lot on satellite imagery (or import GeoJSON/KML), compute 2D/3D pavers via Web Worker + Three.js, and send quotes to WhatsApp.",
          "Public product catalog with open price tables, toll delivery corridors, and a visual article editor."
        ],
        id: [
          "Paving Designer: gambar lahan di peta satelit (atau impor GeoJSON/KML), hitung pola 2D/3D lewat Web Worker + Three.js, lalu kirim ke WhatsApp.",
          "Katalog publik lengkap dengan tabel harga terbuka, jangkauan tol, dan editor artikel visual."
        ]
      }
    },
    {
      area: "backend",
      items: {
        en: [
          "Unified staff operations: orders, delivery notes, stock, production, GPS truck tracking, and mobile driver tasks.",
          "Double-entry accounting module (journals, P&L, balance sheet, ageing) plus Web Push alerts and PIN login for field crews."
        ],
        id: [
          "Operasional staf terpadu: pesanan, surat jalan, stok, produksi, pelacakan GPS truk, dan tugas sopir di HP.",
          "Modul akuntansi berpasangan (jurnal, laba rugi, neraca, umur piutang) plus Web Push dan login PIN untuk tim lapangan."
        ]
      }
    },
    {
      area: "data",
      items: {
        en: [
          "Migrated 5,400 legacy rows across 31 tables to D1 and 270 proof photos to R2 with row IDs preserved.",
          "Imported 194 WordPress articles, 510 images, and 195 301 redirects — passing 3,476 SEO checks and fixing 5/5 security audit items."
        ],
        id: [
          "Migrasi 5.400 baris dari 31 tabel lama ke D1 dan 270 foto bukti ke R2 tanpa mengubah ID baris.",
          "Pindahkan 194 artikel WordPress, 510 gambar, dan 195 redirect 301 — lolos 3.476 cek SEO dan tutup 5/5 temuan keamanan."
        ]
      }
    }
  ],
  metrics: [
    {
      value: "194 / 196",
      label: { en: "WP articles migrated", id: "artikel WP termigrasi" }
    },
    {
      value: "5,400",
      label: { en: "legacy rows moved to D1", id: "baris data dipindah ke D1" }
    },
    {
      value: "100%",
      label: { en: "cold-request HTTP 200", id: "HTTP 200 di request dingin" }
    },
    {
      value: "5 / 5",
      label: { en: "security findings fixed", id: "temuan keamanan ditutup" }
    }
  ],
  diagram: {
    src: "/work/istana-block/diagram-light.webp",
    srcDark: "/work/istana-block/diagram-dark.webp",
    width: 1600,
    height: 1050,
    alt: {
      en: "Istana Block Cloudflare workflow: OpenNext Worker, page cache, D1, R2, GPS ingest, and 5-minute cron",
      id: "Diagram alur Istana Block di Cloudflare: Worker OpenNext, cache halaman, D1, R2, GPS, dan cron 5 menit"
    },
    caption: {
      en: "Single Cloudflare Worker serving cached public pages, staff ops, GPS ingest, and Web Push cron on D1 & R2.",
      id: "Satu Cloudflare Worker melayani halaman publik ber-cache, aplikasi staf, GPS truk, dan cron Web Push di D1 & R2."
    }
  },
  media: [
    {
      kind: "video",
      mp4: "/work/istana-block/calculator-flow.mp4",
      webm: "/work/istana-block/calculator-flow.webm",
      poster: "/work/istana-block/calculator-flow-poster.jpg",
      width: 1280,
      height: 720,
      caption: {
        en: "Paving Designer demo (23s): plot 4 corners on Esri satellite imagery → 2D Grass Block layout → 3D view.",
        id: "Demo Paving Designer (23 dtk): tandai 4 sudut di citra satelit Esri → denah 2D Grass Block → tampilan 3D."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/site-calculator-live.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live Istana Block Paving Calculator with fixed and dynamic satellite modes",
        id: "Kalkulator pola paving live Istana Block dengan mode lahan tetap dan dinamis"
      },
      caption: {
        en: "Live Paving Calculator (istanablock.com/kalkulator) with 2D & 3D pattern preview.",
        id: "Kalkulator paving live (istanablock.com/kalkulator) lengkap dengan pratinjau 2D & 3D."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/calculator-2d-layout.webp",
      width: 1280,
      height: 720,
      alt: {
        en: "2D layout of a 1,178 m2 lot in Grass Block",
        id: "Denah 2D lahan 1.178 m2 dengan Grass Block"
      },
      caption: {
        en: "2D layout for a 1,178 m² lot — 9,202 Grass Block pieces with cut edges flagged.",
        id: "Denah 2D lahan 1.178 m² — 9.202 keping Grass Block lengkap dengan potongan tepi."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/calculator-3d-grass-block.webp",
      width: 1280,
      height: 720,
      alt: {
        en: "3D perspective preview of Grass Block pavers",
        id: "Pratinjau 3D perspektif lahan berpaving Grass Block"
      },
      caption: {
        en: "Interactive Three.js 3D preview of the same lot.",
        id: "Pratinjau 3D interaktif Three.js dari lahan yang sama."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/site-home-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Istana Block public homepage",
        id: "Beranda publik istanablock.com"
      },
      caption: {
        en: "Live homepage on istanablock.com.",
        id: "Beranda publik istanablock.com."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/site-u-ditch-price-table.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "U-Ditch open price table",
        id: "Tabel harga terbuka produk U-Ditch"
      },
      caption: {
        en: "Open U-Ditch price table by size and cover spec.",
        id: "Tabel harga terbuka U-Ditch per ukuran dan cover heavy duty."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/site-delivery-area.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Delivery area and toll corridor coverage page",
        id: "Halaman jangkauan pengiriman dan koridor tol"
      },
      caption: {
        en: "Delivery reach mapped by toll corridors from Purwakarta.",
        id: "Jangkauan pengiriman berdasarkan koridor tol dari Purwakarta."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/app-ops-dashboard.webp",
      width: 1366,
      height: 1233,
      alt: {
        en: "Operations dashboard summary",
        id: "Ringkasan dasbor operasional"
      },
      caption: {
        en: "Staff Ops dashboard: active orders, daily loads, and low-stock alerts.",
        id: "Dasbor Operasional: pesanan aktif, jadwal muatan, dan stok menipis."
      }
    },
    {
      kind: "image",
      src: "/work/istana-block/app-finance-summary.webp",
      width: 1366,
      height: 1100,
      alt: {
        en: "Finance summary dashboard",
        id: "Ringkasan dasbor keuangan"
      },
      caption: {
        en: "Staff Finance overview: cash balance, billing chart, and invoices.",
        id: "Dasbor Keuangan: saldo kas, grafik penagihan, dan daftar faktur."
      }
    }
  ]
};

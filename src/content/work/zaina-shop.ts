import type { Project } from "../projects";

export const zainaShop: Project = {
  slug: "zaina-shop",
  name: "Zaina Shop",
  url: "https://zaina-shop.pages.dev",
  year: "2026",
  image: {
    src: "/work/zaina-shop/storefront-desktop.webp",
    width: 1440,
    height: 900,
    alt: {
      en: "Live Toko Zaina public storefront catalog with search, category filters, and WhatsApp CTA",
      id: "Etalase katalog publik live Toko Zaina lengkap dengan pencarian, filter kategori, dan tombol WhatsApp"
    }
  },
  tags: {
    en: ["Personal", "POS", "PWA"],
    id: ["Pribadi", "Kasir", "PWA"]
  },
  summary: {
    en: "Phone-first POS, multi-unit inventory, and WhatsApp storefront for a household shop — paired with a camera visitor counter.",
    id: "PWA kasir, stok multi-satuan, dan katalog WhatsApp untuk toko perabot — lengkap dengan penghitung pengunjung berbasis kamera."
  },
  role: {
    en: "Solo Designer & Fullstack Engineer",
    id: "Desainer & Fullstack Engineer (Solo)"
  },
  stack: [
    "React",
    "Vite",
    "Hono",
    "TypeScript",
    "Cloudflare Pages",
    "D1",
    "R2",
    "Python",
    "OpenVINO",
    "Playwright"
  ],
  challenge: {
    en: "Items sell by the piece, dozen, and set with per-unit discounts — everything needed to run smoothly from a phone even on weak signal.",
    id: "Barang dijual per buah, lusin, dan set dengan diskon berbeda — semua harus tetap ringan dipakai dari HP walau sinyal naik-turun."
  },
  approach: { en: [], id: [] },
  outcome: {
    en: "Live Cloudflare PWA with append-only stock ledger, receipts, and WhatsApp ordering; the OpenVINO camera counter is built and packaged for the shop PC.",
    id: "PWA aktif di Cloudflare dengan ledger stok append-only, nota, dan order WhatsApp; agen kamera OpenVINO sudah dikemas siap jalan di PC toko."
  },
  schemaType: "SoftwareApplication",
  status: "live",
  category: "personal",
  period: {
    en: "Aug – Nov 2026",
    id: "Agu – Nov 2026"
  },
  team: {
    en: "Solo build end to end.",
    id: "Dikerjakan sendiri dari desain sampai deploy."
  },
  areas: [
    {
      area: "infra",
      items: {
        en: [
          "Migrated from a Docker/Postgres VPS to Cloudflare Pages + Hono Worker, D1, and R2 for zero-maintenance hosting.",
          "Pre-deploy release gate runs unit tests, typecheck, 100 KB gzip bundle budget, and Playwright layout checks."
        ],
        id: [
          "Pindah dari VPS Docker/Postgres ke Cloudflare Pages + Hono Worker, D1, dan R2 agar minim perawatan.",
          "Gerbang rilis otomatis cek tes, typecheck, batas bundle 100 KB gzip, dan uji tata letak Playwright."
        ]
      }
    },
    {
      area: "backend",
      items: {
        en: [
          "Hono API for unit-converting catalog, append-only stock ledger (no negative balances), immutable receipt snapshots, and per-unit discounts.",
          "Backed by a real-DB concurrency test verifying simultaneous sales on the same SKU never oversell."
        ],
        id: [
          "API Hono untuk konversi satuan, ledger stok append-only (saldo anti-minus), snapshot nota permanen, dan diskon per satuan.",
          "Dilengkapi tes konkurensi langsung ke database agar transaksi bersamaan pada barang yang sama tidak bentrok."
        ]
      }
    },
    {
      area: "frontend",
      items: {
        en: [
          "Phone-first React 19 PWA with safe offline mode (caches sanitized catalog & last stock snapshot only — never tokens or receipts).",
          "Public storefront with local cart that hands off pre-filled orders straight to WhatsApp."
        ],
        id: [
          "PWA React 19 dengan mode offline aman — hanya cache katalog dan snapshot stok terakhir, bukan nota atau token.",
          "Etalase publik dengan keranjang lokal yang langsung menyusun pesan pesanan ke WhatsApp."
        ]
      }
    },
    {
      area: "data",
      items: {
        en: [
          "Edge visitor counter in Python + OpenVINO: tracks enter/exit counts across 2 RTSP cameras without facial recognition.",
          "Packaged as a single Docker container posting traffic counts over HTTPS to the Cloudflare Worker."
        ],
        id: [
          "Penghitung pengunjung edge pakai Python + OpenVINO: membaca 2 kamera RTSP untuk hitung masuk-keluar tanpa pengenalan wajah.",
          "Dikemas dalam satu container Docker untuk PC toko yang mengirim statistik langsung ke Worker."
        ]
      }
    }
  ],
  metrics: [
    {
      value: "100 KB",
      label: { en: "initial JS gzip budget", id: "batas awal JS gzip" }
    },
    {
      value: "6",
      label: { en: "responsive widths tested", id: "lebar layar diuji" }
    },
    {
      value: "2 cam",
      label: { en: "OpenVINO edge tracker", id: "kamera pelacak OpenVINO" }
    }
  ],
  diagram: {
    src: "/work/zaina-shop/diagram-light.webp",
    srcDark: "/work/zaina-shop/diagram-dark.webp",
    width: 1600,
    height: 1000,
    alt: {
      en: "Zaina Shop workflow diagram: React PWA, Hono Worker on Cloudflare Pages, D1, R2, and local OpenVINO camera agent",
      id: "Diagram alur Zaina Shop: PWA React, Hono Worker di Cloudflare Pages, D1, R2, dan agen kamera OpenVINO lokal"
    },
    caption: {
      en: "Cloudflare Pages + Hono Worker on D1 & R2, receiving HTTPS foot-traffic counts from the local OpenVINO shop PC.",
      id: "Cloudflare Pages + Hono Worker di atas D1 & R2, terhubung ke agen kamera OpenVINO lokal lewat HTTPS."
    }
  },
  media: [
    {
      kind: "video",
      mp4: "/work/zaina-shop/stock-flow.mp4",
      webm: "/work/zaina-shop/stock-flow.webm",
      poster: "/work/zaina-shop/stock-flow-poster.jpg",
      width: 390,
      height: 844,
      caption: {
        en: "Mobile stock flow: receive 1 dozen plates → ledger updates → log 1 broken plate.",
        id: "Alur stok di HP: terima 1 lusin piring → saldo naik → catat 1 pecah."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/storefront-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live Toko Zaina public catalog on desktop",
        id: "Etalase katalog publik live Toko Zaina di desktop"
      },
      caption: {
        en: "Live storefront (zaina-shop.pages.dev): search, categories, and direct WhatsApp inquiry.",
        id: "Etalase live (zaina-shop.pages.dev): pencarian barang, kategori, dan tanya stok lewat WhatsApp."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/storefront-mobile.webp",
      width: 390,
      height: 844,
      alt: {
        en: "Live Toko Zaina mobile PWA storefront with install prompt",
        id: "Etalase PWA mobile live Toko Zaina dengan banner pasang aplikasi"
      },
      caption: {
        en: "Installable mobile PWA storefront (390 px).",
        id: "Etalase PWA mobile yang bisa dipasang langsung di HP (390 px)."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/storefront-wa-sheet.webp",
      width: 390,
      height: 844,
      alt: {
        en: "Public storefront product sheet with unit selector and WhatsApp inquiry button",
        id: "Lembar detail produk etalase publik dengan pilihan satuan dan tombol pesan WhatsApp"
      },
      caption: {
        en: "Live product sheet with piece/dozen pricing and pre-filled WhatsApp order.",
        id: "Detail produk live dengan harga per buah/lusin dan tombol pesan WhatsApp."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/stock-in-form.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Mobile stock receipt form converting dozen to unit cost",
        id: "Form terima stok di HP dengan konversi modal per buah"
      },
      caption: {
        en: "Stock-in form auto-calculates per-piece cost from dozen pricing.",
        id: "Form terima stok otomatis hitung modal per buah dari harga lusin."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/low-stock.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Mobile dashboard showing revenue and low-stock items",
        id: "Dasbor HP menampilkan omzet dan daftar stok tipis"
      },
      caption: {
        en: "Daily revenue summary and low-stock shelf alerts.",
        id: "Ringkasan omzet harian dan peringatan stok menipis."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/offline.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Offline snapshot banner inside the mobile catalog",
        id: "Penanda mode offline di katalog HP"
      },
      caption: {
        en: "Offline snapshot mode keeps catalog & stock browsable on weak signal.",
        id: "Mode offline tetap menampilkan katalog & stok terakhir saat sinyal hilang."
      }
    },
    {
      kind: "image",
      src: "/work/zaina-shop/monitor-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Desktop visitor counter monitor dashboard",
        id: "Halaman Monitor penghitung pengunjung di desktop"
      },
      caption: {
        en: "Shop visitor monitor with dual camera panels (seeded demo data).",
        id: "Monitor pengunjung toko dengan dua panel kamera (data simulasi)."
      }
    }
  ]
};

import type { Project } from "../projects";

export const sobatpart: Project = {
  slug: "sobatpart",
  name: "SobatPart",
  url: "https://sobatpart.com",
  year: "2026",
  image: {
    src: "/work/sobatpart/mkt-home-desktop.webp",
    width: 1440,
    height: 900,
    alt: {
      en: "Live SobatPart marketplace homepage with heavy-equipment excavator hero and part search",
      id: "Beranda live marketplace SobatPart dengan ilustrasi excavator dan pencarian nomor part"
    }
  },
  tags: {
    en: ["Marketplace", "Operations", "GitOps"],
    id: ["Marketplace", "Operasional", "GitOps"]
  },
  summary: {
    en: "Heavy-equipment parts marketplace with an Ops back office for stock, purchasing, and vendor curation — searchable by machine model.",
    id: "Marketplace suku cadang alat berat plus back office stok dan kurasi vendor. Pembeli tinggal cari part sesuai unit alatnya."
  },
  role: {
    en: "Infra, Go Backend & Marketplace",
    id: "Infra, Backend Go & Marketplace"
  },
  stack: [
    "Go",
    "PostgreSQL",
    "SvelteKit",
    "Kubernetes",
    "Argo CD",
    "Traefik",
    "Kong",
    "GitHub Actions",
    "SeaweedFS",
    "Kustomize"
  ],
  challenge: {
    en: "Imported and local spare parts from two legal entities ran on separate spreadsheets; buyers, staff, and vendors needed one unified system.",
    id: "Stok impor dan lokal dari dua badan hukum terpisah; pembeli, tim operasional, dan vendor butuh satu sistem bersama."
  },
  approach: { en: [], id: [] },
  outcome: {
    en: "Catalog and staff back office went live on 31 Oct 2026. Checkout, Duitku payments, and Biteship shipping are built and waiting on business activation.",
    id: "Katalog dan back office staf sudah live sejak 31 Okt 2026. Checkout, pembayaran Duitku, dan kurir Biteship sudah siap tunggu aktivasi bisnis."
  },
  schemaType: "SoftwareApplication",
  status: "live",
  statusNote: {
    en: "Soft launch live (catalog & Ops); checkout activates next.",
    id: "Soft launch aktif (katalog & Ops); checkout menyusul."
  },
  category: "product",
  period: {
    en: "Aug – Nov 2026",
    id: "Agu – Nov 2026"
  },
  team: {
    en: "Small team — I built the K8s cluster, GitOps, Go API, and web apps; mobile is a teammate's.",
    id: "Tim kecil — saya bangun cluster K8s, GitOps, API Go, dan aplikasi web; mobile oleh rekan tim."
  },
  featured: 2,
  areas: [
    {
      area: "infra",
      items: {
        en: [
          "Two-node kubeadm Kubernetes cluster over WireGuard & Calico, with Traefik hostPort TLS on bare VPS.",
          "Automated 35-day backup & tested restore drill (pg_dump + SeaweedFS) verifying stock triggers survive recovery."
        ],
        id: [
          "Cluster Kubernetes 2-node (kubeadm, Calico, WireGuard) dengan Traefik TLS langsung di VPS tanpa cloud LB.",
          "Backup retensi 35 hari (pg_dump + SeaweedFS) lengkap dengan gladi restore untuk memastikan trigger stok aman."
        ]
      }
    },
    {
      area: "cicd",
      items: {
        en: [
          "GitOps deploy flow: CI updates image tags in the infra repo, Argo CD runs PreSync DB migrations before rolling out.",
          "Reusable CI/CD templates supporting SSH, kubectl, and GitOps — plus fixed 113 broken template tag refs."
        ],
        id: [
          "Alur GitOps: CI tulis tag image ke repo infra, Argo CD jalankan migrasi DB PreSync sebelum rollout.",
          "Template CI/CD reusable (mode SSH, kubectl, GitOps) dan perbaikan 113 referensi tag monorepo."
        ]
      }
    },
    {
      area: "backend",
      items: {
        en: [
          "Single Go + PostgreSQL 17 (sqlc) service handling API, worker, and fail-closed startup.",
          "Append-only stock ledger with idempotency keys so retries never double-book inventory.",
          "Feature-flagged Duitku payment, Biteship shipping, invoicing, and vendor curation queue."
        ],
        id: [
          "Satu service Go + PostgreSQL 17 (sqlc) untuk API, worker, dan startup fail-closed.",
          "Ledger stok append-only dengan idempotency key agar retry tidak pernah mencatat dobel.",
          "Integrasi Duitku, Biteship, faktur, dan antrean kurasi vendor di balik feature switch."
        ]
      }
    },
    {
      area: "frontend",
      items: {
        en: [
          "SvelteKit marketplace with hyphen-insensitive part search, fit-my-machine filter, and server-verified pricing.",
          "Built 20 Ops back-office screens, 12 vendor portal screens, and shared UI packages reused by mobile."
        ],
        id: [
          "Marketplace SvelteKit dengan pencarian part fleksibel, filter cocok unit, dan kalkulasi harga di server.",
          "Garap 20 layar back office Ops, 12 layar portal vendor, dan paket UI bersama untuk web & mobile."
        ]
      }
    },
    {
      area: "security",
      items: {
        en: [
          "Kong gateway enforcing explicit CORS, 600 req/min rate limit, and aligned DB timeouts; Postgres has zero host exposure.",
          "Closed 15 confirmed security audit findings (incl. medium IDOR, CSRF nonce, atomic login lockout) across 4 PRs."
        ],
        id: [
          "Kong mengatur CORS ketat dan rate limit 600/menit; Postgres tertutup penuh tanpa port host.",
          "Tutup 15 temuan audit keamanan (termasuk IDOR medium, CSRF nonce, lockout atomik) dalam 4 PR."
        ]
      }
    }
  ],
  metrics: [
    {
      value: "20",
      label: { en: "Ops back-office screens", id: "layar back office Ops" }
    },
    {
      value: "35d",
      label: { en: "tested backup retention", id: "retensi backup teruji" }
    },
    {
      value: "15 / 15",
      label: { en: "audit findings fixed", id: "temuan audit ditutup" }
    },
    {
      value: "3",
      label: { en: "CI/CD deploy modes", id: "mode deploy CI/CD" }
    }
  ],
  diagram: {
    src: "/work/sobatpart/diagram-light.webp",
    srcDark: "/work/sobatpart/diagram-dark.webp",
    width: 1600,
    height: 1010,
    alt: {
      en: "SobatPart workflow diagram on two-node Kubernetes with Traefik, Kong, Go services, and Argo CD GitOps",
      id: "Diagram alur SobatPart di cluster Kubernetes 2-node dengan Traefik, Kong, layanan Go, dan Argo CD GitOps"
    },
    caption: {
      en: "Two-node Kubernetes traffic path (Traefik → Kong → Go API → Postgres) paired with the Argo CD GitOps deploy loop.",
      id: "Jalur trafik 2-node Kubernetes (Traefik → Kong → API Go → Postgres) bersama alur deploy GitOps Argo CD."
    }
  },
  media: [
    {
      kind: "video",
      mp4: "/work/sobatpart/sobatpart-screens-sequence.mp4",
      webm: "/work/sobatpart/sobatpart-screens-sequence.webm",
      poster: "/work/sobatpart/sobatpart-screens-sequence-poster.jpg",
      width: 1280,
      height: 720,
      caption: {
        en: "Screen walkthrough (20s, test data): unit-fit search, product detail, checkout, stock count, and vendor curation.",
        id: "Tur layar (20 dtk, data uji): cari cocok unit, detail produk, checkout, opname stok, dan kurasi vendor."
      },
      duration: 19.8
    },
    {
      kind: "image",
      src: "/work/sobatpart/mkt-home-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live SobatPart homepage with industrial excavator banner and OEM part search",
        id: "Beranda live SobatPart dengan hero excavator dan pencarian nomor OEM"
      },
      caption: {
        en: "Live sobatpart.com homepage: OEM part search and category browsing.",
        id: "Beranda live sobatpart.com: pencarian nomor OEM dan kategori part."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/mkt-catalog-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live SobatPart catalog showing standardized 4:3 brand product cards and category filters",
        id: "Katalog live SobatPart menampilkan kartu produk 4:3 berstandar merek dan filter kategori"
      },
      caption: {
        en: "Live catalog with standardized 4:3 product cards, stock badges, and brand/category filters.",
        id: "Katalog live dengan foto produk 4:3 berstandar merek, status stok, serta filter merek & kategori."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/mkt-home-mobile.webp",
      width: 390,
      height: 844,
      alt: {
        en: "Live SobatPart mobile homepage with bottom navigation",
        id: "Beranda mobile live SobatPart dengan navigasi bawah"
      },
      caption: {
        en: "Mobile storefront with bottom tab navigation (390 px).",
        id: "Tampilan mobile marketplace dengan tab navigasi bawah (390 px)."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/mkt-cari-cocok-unit.webp",
      width: 1440,
      height: 700,
      alt: {
        en: "Marketplace search filtered to Komatsu PC200-8 parts",
        id: "Pencarian marketplace disaring untuk unit Komatsu PC200-8"
      },
      caption: {
        en: "Search narrowed to parts matching the buyer's Komatsu PC200-8.",
        id: "Pencarian part langsung disaring sesuai unit Komatsu PC200-8."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/mkt-produk-detail.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live SobatPart product detail page showing zoomable 4:3 SANY Radiator Fan photo, stock status, and description",
        id: "Halaman detail produk live SobatPart dengan foto 4:3 Radiator Fan SANY yang bisa diperbesar, status stok, dan deskripsi"
      },
      caption: {
        en: "Live product detail with zoomable 4:3 multi-angle photo, stock status, and alternate part numbers.",
        id: "Detail produk live lengkap dengan foto 4:3 multi-sudut yang bisa diperbesar, stok, dan nomor pengganti."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/mkt-checkout.webp",
      width: 1440,
      height: 1150,
      alt: {
        en: "Checkout flow with shipping and payment selection",
        id: "Halaman checkout dengan pilihan kurir dan metode bayar"
      },
      caption: {
        en: "Step-by-step checkout with courier and payment options (sandbox stubs).",
        id: "Checkout bertahap dengan pilihan kurir dan pembayaran (mode simulasi)."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/ops-dashboard.webp",
      width: 1440,
      height: 1405,
      alt: {
        en: "Ops staff dashboard across two legal entities",
        id: "Dashboard staf Ops untuk dua entitas"
      },
      caption: {
        en: "Ops dashboard tracking sales per entity and pending action queues.",
        id: "Dashboard Ops memantau penjualan tiap entitas dan antrean kerja."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/ops-opname-menunggu.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Stock count approval screen comparing physical vs system quantities",
        id: "Halaman persetujuan opname stok fisik vs sistem"
      },
      caption: {
        en: "Stock-count review comparing physical vs system quantities.",
        id: "Review opname stok membandingkan jumlah fisik dan catatan sistem."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/ops-kurasi-vendor.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Vendor listing curation queue with margin checks",
        id: "Antrean kurasi listing vendor dengan perhitungan margin"
      },
      caption: {
        en: "Vendor curation queue with margin preview before publishing.",
        id: "Antrean kurasi vendor dengan hitungan margin sebelum tayang."
      }
    },
    {
      kind: "image",
      src: "/work/sobatpart/vendor-listing.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Vendor portal listing management table",
        id: "Tabel kelola listing di portal vendor"
      },
      caption: {
        en: "Vendor portal showing live, pending, and held listings.",
        id: "Portal vendor untuk memantau status listing tayang maupun tertahan."
      }
    }
  ]
};

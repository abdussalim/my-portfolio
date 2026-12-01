import type { Project } from "../projects";

export const mgmp: Project = {
  slug: "mgmp",
  name: "MGMP PAI Kapuas",
  url: "https://app.mgmppai-kapuas.my.id",
  year: "2026",
  image: {
    src: "/work/mgmp/desktop-dashboard.webp",
    width: 1440,
    height: 900,
    alt: {
      en: "MGMP PAI Kapuas desktop dashboard",
      id: "Dashboard desktop MGMP PAI Kapuas"
    }
  },
  tags: {
    en: ["Client", "PWA", "Education"],
    id: ["Klien", "PWA", "Pendidikan"]
  },
  summary: {
    en: "Mobile-first PWA for a regional teachers' forum — uniting member records, cashbooks, attendance, docs, and a question bank.",
    id: "PWA untuk forum guru PAI Kapuas — merapikan data anggota, kas, absensi, dokumen, dan bank soal langsung dari HP."
  },
  role: {
    en: "Solo Fullstack Engineer",
    id: "Solo Fullstack Engineer"
  },
  stack: [
    "React",
    "Vite",
    "Tailwind",
    "Express",
    "TypeScript",
    "Prisma",
    "PostgreSQL",
    "Docker",
    "Nginx",
    "GitHub Actions"
  ],
  challenge: {
    en: "Member rosters, forum cash, event attendance, and exam banks were scattered across chats and spreadsheets.",
    id: "Data guru, kas forum, daftar hadir kegiatan, dan bank soal ujian sebelumnya tercecer di berbagai grup dan file."
  },
  approach: { en: [], id: [] },
  outcome: {
    en: "Consolidated 5 old repos into one monorepo shipping two containers with an installable offline-shell PWA.",
    id: "Lima repo lama dilebur jadi satu monorepo yang rilis dalam dua container lengkap dengan PWA yang bisa dipasang di HP."
  },
  schemaType: "SoftwareApplication",
  status: "live",
  statusNote: {
    en: "Live for forum teachers; Cloudflare variant in progress.",
    id: "Aktif dipakai guru forum; varian Cloudflare sedang digarap."
  },
  category: "client",
  period: {
    en: "Jul – Aug 2026",
    id: "Jul – Agu 2026"
  },
  team: {
    en: "Solo build from spec to production deploy.",
    id: "Dikerjakan sendiri dari perancangan sampai deploy produksi."
  },
  areas: [
    {
      area: "infra",
      items: {
        en: [
          "Merged 5 repos into one monorepo shipping Nginx client + private Node/Prisma server containers (dropped heavy SSO).",
          "Pluggable local or MinIO S3 storage streamed via authenticated endpoints; Cloudflare variant underway."
        ],
        id: [
          "Gabungkan 5 repo ke satu monorepo (2 container: Nginx + API Node/Prisma) dan pangkas SSO yang terlalu berat.",
          "Penyimpanan file fleksibel (disk lokal / MinIO S3) lewat endpoint terautentikasi; varian Cloudflare sedang jalan."
        ]
      }
    },
    {
      area: "cicd",
      items: {
        en: [
          "Wired 6 workflows (PR checks, deploy, rollback) to shared @v2 templates after fixing misplaced nested .github folders.",
          "PR gates run gitleaks, npm audit, and build; deploys verify health checks with manual rollback."
        ],
        id: [
          "Sambungkan 6 workflow (cek PR, deploy, rollback) ke template @v2 setelah membetulkan folder .github yang salah tempat.",
          "PR otomatis cek gitleaks, npm audit, dan build; deploy dilengkapi health check dan rollback manual."
        ]
      }
    },
    {
      area: "backend",
      items: {
        en: [
          "Layered Express 5 + Zod + Prisma API covering auth, teachers, finance, attendance, docs, and question bank.",
          "Local JWT + bcrypt auth (12h tokens, login rate limits) backed by 15 Vitest/Supertest API suites."
        ],
        id: [
          "API Express 5 berlapis (Zod + Prisma) untuk auth, data guru, kas, absensi, dokumen, dan bank soal.",
          "Auth JWT lokal + bcrypt dengan rate limit login, diuji lewat 15 suite Vitest/Supertest."
        ]
      }
    },
    {
      area: "frontend",
      items: {
        en: [
          "Installable React 19 PWA with bottom tab navigation, offline shell, and tables that collapse into cards on mobile.",
          "Interactive finance dashboard with monthly income/expense charts and filterable ledgers."
        ],
        id: [
          "PWA React 19 yang bisa di-install di HP dengan tab bawah, shell offline, dan tabel otomatis jadi kartu di layar kecil.",
          "Dasbor kas bulanan lengkap dengan grafik pemasukan-pengeluaran dan filter transaksi."
        ]
      }
    },
    {
      area: "security",
      items: {
        en: [
          "Destructive DB scripts require typing the target database name before running.",
          "Helmet headers, rate limiting, and secret scanning enforced on every PR."
        ],
        id: [
          "Skrip migrasi/seed mewajibkan konfirmasi ketik nama database agar tidak salah sasaran.",
          "Header Helmet, rate limiting, dan pemindaian secret aktif di tiap PR."
        ]
      }
    }
  ],
  metrics: [
    {
      value: "5 → 1",
      label: { en: "repos merged into monorepo", id: "repo dilebur jadi satu" }
    },
    {
      value: "6",
      label: { en: "reusable CI/CD workflows", id: "workflow CI/CD aktif" }
    },
    {
      value: "15",
      label: { en: "API test suites", id: "suite tes API" }
    }
  ],
  diagram: {
    src: "/work/mgmp/diagram-light.webp",
    srcDark: "/work/mgmp/diagram-dark.webp",
    width: 1600,
    height: 1050,
    alt: {
      en: "MGMP PAI Kapuas workflow diagram: React PWA, Traefik, Nginx, Express 5, Postgres, and SSH CI/CD",
      id: "Diagram alur MGMP PAI Kapuas: PWA React, Traefik, Nginx, Express 5, Postgres, dan CI/CD"
    },
    caption: {
      en: "Offline-shell PWA behind Traefik & Nginx proxying to private Express 5 + Postgres, shipped via @v2 CI/CD.",
      id: "PWA di balik Traefik & Nginx menuju Express 5 + Postgres privat, dirilis otomatis lewat pipeline @v2."
    }
  },
  media: [
    {
      kind: "video",
      mp4: "/work/mgmp/mobile-walkthrough.mp4",
      webm: "/work/mgmp/mobile-walkthrough.webm",
      poster: "/work/mgmp/mobile-walkthrough-poster.jpg",
      width: 390,
      height: 844,
      caption: {
        en: "Mobile walkthrough (19s): dashboard, teachers, attendance, and cashbook via bottom tabs.",
        id: "Tur mobile (19 dtk): dasbor, daftar guru, absensi, dan kas lewat navigasi bawah."
      },
      duration: 19
    },
    {
      kind: "image",
      src: "/work/mgmp/desktop-login.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live MGMP PAI Kapuas login screen with PWA install button",
        id: "Halaman login live MGMP PAI Kapuas dengan tombol pasang PWA"
      },
      caption: {
        en: "Live app.mgmppai-kapuas.my.id portal login with one-tap PWA install.",
        id: "Halaman masuk live app.mgmppai-kapuas.my.id lengkap dengan tombol pasang PWA."
      }
    },
    {
      kind: "image",
      src: "/work/mgmp/desktop-dashboard.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Desktop dashboard with finance bar chart",
        id: "Dasbor desktop dengan grafik keuangan bulanan"
      },
      caption: {
        en: "Desktop dashboard with summary cards and monthly finance chart.",
        id: "Dasbor desktop dengan kartu ringkasan dan grafik kas bulanan."
      }
    },
    {
      kind: "image",
      src: "/work/mgmp/desktop-finance.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Desktop finance transaction ledger",
        id: "Tabel transaksi keuangan di desktop"
      },
      caption: {
        en: "Filterable income & expense ledger on desktop.",
        id: "Catatan pemasukan & pengeluaran lengkap dengan filter."
      }
    },
    {
      kind: "image",
      src: "/work/mgmp/mobile-dashboard.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Mobile dashboard view",
        id: "Dasbor admin di ponsel"
      },
      caption: {
        en: "Mobile dashboard with compact metrics and bottom tab bar.",
        id: "Dasbor HP dengan ringkasan cepat dan tab bar bawah."
      }
    },
    {
      kind: "image",
      src: "/work/mgmp/mobile-teachers.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Mobile teacher directory cards",
        id: "Daftar anggota guru versi kartu di ponsel"
      },
      caption: {
        en: "Teacher directory automatically adapts into cards on mobile.",
        id: "Daftar guru otomatis berubah jadi kartu rapi di layar HP."
      }
    },
    {
      kind: "image",
      src: "/work/mgmp/mobile-attendance.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Mobile attendance log",
        id: "Halaman absensi kegiatan di ponsel"
      },
      caption: {
        en: "Event attendance tracker with date filters.",
        id: "Rekap kehadiran rapat dan kegiatan forum."
      }
    },
    {
      kind: "image",
      src: "/work/mgmp/mobile-question-bank.webp",
      width: 780,
      height: 1688,
      alt: {
        en: "Mobile question bank view",
        id: "Halaman bank soal di ponsel"
      },
      caption: {
        en: "Question bank filtered by grade level.",
        id: "Bank soal tersaring per tingkat kelas."
      }
    }
  ]
};

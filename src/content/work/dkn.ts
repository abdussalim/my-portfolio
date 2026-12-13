import type { Project } from "../projects";

export const dkn: Project = {
  slug: "dkn",
  name: "DKN",
  url: "https://dkn.instrumeta.id",
  year: "2026",
  image: {
    src: "/work/dkn/dkn-landing-card.webp",
    width: 1200,
    height: 750,
    alt: {
      en: "DKN clinic SaaS landing page preview",
      id: "Pratinjau landing page SaaS klinik DKN"
    }
  },
  tags: {
    en: ["Healthtech", "SaaS", "Team"],
    id: ["Healthtech", "SaaS", "Tim"]
  },
  summary: {
    en: "Multi-tenant clinic SaaS integrated with SATUSEHAT. I laid its foundation: architecture, tenant isolation, design system, and ~100 screens.",
    id: "SaaS manajemen klinik multi-tenant terintegrasi SATUSEHAT. Saya bangun fondasinya: arsitektur, isolasi data antar klinik, design system, dan ~100 layar awal."
  },
  role: {
    en: "Founding Architecture & Core UI",
    id: "Fondasi Arsitektur & UI Inti"
  },
  stack: [
    "NestJS",
    "SvelteKit",
    "PostgreSQL",
    "Prisma",
    "Row Level Security",
    "Next.js",
    "Docker",
    "GitHub Actions"
  ],
  challenge: {
    en: "Run human and veterinary clinics on one SaaS platform with strict data separation and SATUSEHAT readiness.",
    id: "Menjalankan banyak klinik (umum & hewan) di satu SaaS dengan pemisahan data ketat dan siap terhubung ke SATUSEHAT."
  },
  approach: {
    en: [
      "Defined core architecture decisions, monorepo scaffold, and shared design system.",
      "Implemented PostgreSQL Row Level Security + deny-by-default auth and built ~100 initial screens.",
      "Wrote cross-tenant isolation tests proving one clinic can never read another's rows."
    ],
    id: [
      "Merancang keputusan arsitektur inti, kerangka monorepo, dan design system bersama.",
      "Membangun isolasi PostgreSQL Row Level Security + izin deny-by-default dan ~100 layar awal.",
      "Menambah tes isolasi lintas tenant untuk memastikan data satu klinik tak pernah bocor ke klinik lain."
    ]
  },
  outcome: {
    en: "My tenancy and permission foundation still anchors the product while the wider team handles SATUSEHAT and clinic rollout.",
    id: "Fondasi tenancy dan izin aksesnya tetap menopang produk sementara tim melanjutkan integrasi SATUSEHAT dan peluncuran klinik."
  },
  schemaType: "SoftwareApplication",
  status: "development",
  statusNote: {
    en: "Running on demo tenant; clinic onboarding in progress.",
    id: "Berjalan dengan tenant demo; peluncuran ke klinik menyusul."
  },
  category: "product",
  period: {
    en: "Aug 2026 (foundation)",
    id: "Agu 2026 (fase fondasi)"
  },
  team: {
    en: "Team project — I led the August foundation sprint (77/603 commits); the team owns ongoing rollout.",
    id: "Proyek tim — saya kerjakan sprint fondasi Agustus (77/603 commit), lalu dilanjutkan tim."
  },
  caseStudy: false,
  media: [
    {
      kind: "image",
      src: "/work/dkn/dkn-landing-card.webp",
      width: 1200,
      height: 750,
      alt: {
        en: "DKN desktop landing page",
        id: "Landing page desktop DKN"
      },
      caption: {
        en: "Live public landing page (dkn.instrumeta.id) with clinic workspace preview.",
        id: "Landing page publik live (dkn.instrumeta.id) dengan pratinjau aplikasi klinik."
      }
    },
    {
      kind: "image",
      src: "/work/dkn/dkn-landing-mobile.webp",
      width: 390,
      height: 844,
      alt: {
        en: "DKN mobile landing page",
        id: "Landing page mobile DKN"
      },
      caption: {
        en: "Mobile view (390 px).",
        id: "Tampilan ponsel (390 px)."
      }
    }
  ]
};

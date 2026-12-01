import type { Project } from "../projects";

export const asapify: Project = {
  slug: "asapify",
  name: "ASAPify",
  url: "https://hack2skill-510921.web.app",
  year: "2026",
  image: {
    src: "/work/asapify/map-desktop.webp",
    width: 1440,
    height: 900,
    alt: {
      en: "ASAPify peatland alert map with timeline player",
      id: "Peta pantau lahan gambut ASAPify dengan pemutar waktu"
    }
  },
  tags: {
    en: ["Competition", "Satellite", "AI Agent"],
    id: ["Kompetisi", "Satelit", "Agen AI"]
  },
  summary: {
    en: "Peatland heat-spot map powered by two weather satellites. A Gemini agent checks the evidence before a human publishes any alert.",
    id: "Peta pantau titik panas lahan gambut dari dua satelit cuaca. Agen Gemini bantu cek bukti, lalu operator memutuskan rilis alert-nya."
  },
  role: {
    en: "Lead Engineer (96% of commits)",
    id: "Lead Engineer (96% commit)"
  },
  stack: [
    "Python",
    "FastAPI",
    "Google ADK",
    "Gemini",
    "Cloud Run",
    "Firestore",
    "React",
    "MapLibre",
    "TypeScript",
    "Firebase"
  ],
  challenge: {
    en: "Peat fires smolder underground before smoke appears; we wanted early thermal signals across 65 regions without overclaiming calibrated fire prediction.",
    id: "Kebakaran gambut mulai dari panas di bawah permukaan sebelum asap terlihat; tim butuh sinyal termal dini di 65 wilayah secara transparan."
  },
  approach: { en: [], id: [] },
  outcome: {
    en: "Live public map, 10-minute timeline replay, and human-in-the-loop Telegram alerts built for Google Cloud AI Builder Cup 2026.",
    id: "Peta publik, pemutar arsip per 10 menit, dan alur alert Telegram dengan verifikasi operator — dibangun untuk Google Cloud AI Builder Cup 2026."
  },
  schemaType: "CreativeWork",
  status: "frozen",
  statusNote: {
    en: "Frozen after Oct 2026 competition submission; public map stays online.",
    id: "Arsip sejak pengumpulan lomba Okt 2026; situs publik masih bisa diakses."
  },
  category: "competition",
  period: {
    en: "Sep – Oct 2026",
    id: "Sep – Okt 2026"
  },
  team: {
    en: "Team of 4 — I built the satellite engine, FastAPI backend, Gemini ADK agent, and React map.",
    id: "Tim 4 orang — saya garap engine satelit, API FastAPI, agen Gemini ADK, dan seluruh peta React."
  },
  featured: 4,
  areas: [
    {
      area: "infra",
      items: {
        en: [
          "Two Jakarta Cloud Run services (public API + private worker) with scale-to-zero and a hard 20-run/day Gemini budget in Firestore.",
          "Bumped worker RAM from 512 MiB to 1 GiB after 17/144 ticks OOM'd — zero OOMs since; CI deploys via Workload Identity with auto-rollback."
        ],
        id: [
          "Dua service Cloud Run Jakarta (API publik + worker privat) dengan scale-to-zero dan batas keras 20 run Gemini/hari di Firestore.",
          "Naikkan RAM worker dari 512 MiB ke 1 GiB setelah 17/144 tick OOM hingga nol gagal; CI deploy lewat Workload Identity + auto-rollback."
        ]
      }
    },
    {
      area: "backend",
      items: {
        en: [
          "Scoring engine ingests Himawari-9 & GK2A open data across 65 regions (clouds/missing frames never default to SAFE).",
          "Google ADK + Gemini agent verifies flagged tiles against NASA FIRMS; operators approve/reject in one transaction, dispatched via Cloud Tasks to Telegram."
        ],
        id: [
          "Engine membaca data terbuka Himawari-9 & GK2A untuk 65 region (awan/data kosong tidak pernah dianggap aman).",
          "Agen Google ADK + Gemini cross-check ke NASA FIRMS; operator putuskan rilis dalam satu transaksi sebelum dikirim ke Telegram via Cloud Tasks."
        ]
      }
    },
    {
      area: "frontend",
      items: {
        en: [
          "Mobile-first React 19 + MapLibre app with 65-region choropleth, 10-min day replay bar, region charts, and operator review panel.",
          "Automated frontend deploy with typecheck, build, and live bundle smoke test."
        ],
        id: [
          "Web React 19 + MapLibre mobile-first dengan peta 65 region, pemutar waktu 10 menit, grafik suhu, dan panel operator.",
          "Auto-deploy frontend lengkap dengan typecheck, build, dan smoke test bundle live."
        ]
      }
    },
    {
      area: "security",
      items: {
        en: [
          "Firebase ID token + operator role claim verification; Firestore blocks direct browser writes.",
          "reCAPTCHA Enterprise on judge sign-up and keyless deploys via Workload Identity + Secret Manager."
        ],
        id: [
          "Verifikasi Firebase ID token + role operator; aturan Firestore menutup akses langsung dari browser.",
          "reCAPTCHA Enterprise untuk akun juri dan deploy tanpa key lewat Workload Identity + Secret Manager."
        ]
      }
    }
  ],
  metrics: [
    {
      value: "65",
      label: { en: "peat regions tracked", id: "region gambut dipantau" }
    },
    {
      value: "96%",
      label: { en: "of commits authored", id: "commit dikerjakan" }
    },
    {
      value: "10m",
      label: { en: "satellite scan cadence", id: "interval pindai satelit" }
    },
    {
      value: "20 / day",
      label: { en: "hard AI budget cap", id: "batas keras run AI" }
    }
  ],
  diagram: {
    src: "/work/asapify/diagram-light.webp",
    srcDark: "/work/asapify/diagram-dark.webp",
    width: 1600,
    height: 1010,
    alt: {
      en: "ASAPify workflow diagram: satellites, Cloud Run engine, Firestore, Gemini ADK agent, operator review, Cloud Tasks, and Telegram",
      id: "Diagram alur ASAPify: satelit, engine Cloud Run, Firestore, agen Gemini ADK, review operator, Cloud Tasks, dan Telegram"
    },
    caption: {
      en: "End-to-end alert loop: satellite ingest → rule scoring → Gemini verification → operator publish → Telegram.",
      id: "Alur peringatan penuh: data satelit → penilaian aturan → cek Gemini → persetujuan operator → Telegram."
    }
  },
  media: [
    {
      kind: "video",
      mp4: "/work/asapify/public-flow.mp4",
      webm: "/work/asapify/public-flow.webm",
      poster: "/work/asapify/public-flow-poster.jpg",
      width: 1280,
      height: 720,
      caption: {
        en: "Live site recording (23s): scrub 10-minute slots on the map and inspect a region's Gemini brief.",
        id: "Rekaman situs live (23 dtk): putar slot 10 menitan di peta dan buka analisis Gemini per region."
      },
      duration: 23
    },
    {
      kind: "image",
      src: "/work/asapify/alert-timeline.webp",
      width: 1600,
      height: 564,
      alt: {
        en: "Six-step decision timeline between rules, AI agent, operator, and auto-post fallback",
        id: "Linimasa 6 langkah keputusan antara aturan, agen AI, operator, dan fallback otomatis"
      },
      caption: {
        en: "Decision timeline: rules → Gemini check → operator review → 2h auto-post fallback.",
        id: "Linimasa keputusan: aturan → cek Gemini → review operator → rilis otomatis setelah 2 jam."
      }
    },
    {
      kind: "image",
      src: "/work/asapify/map-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "ASAPify desktop map with 65 regions",
        id: "Peta desktop ASAPify untuk 65 region gambut"
      },
      caption: {
        en: "Public map showing 65 regions, satellite footprints, and VIIRS fire marks.",
        id: "Peta publik 65 region gambut, jejak satelit, dan titik api VIIRS."
      }
    },
    {
      kind: "image",
      src: "/work/asapify/region-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Region detail view with 24-hour temperature chart",
        id: "Halaman detail region dengan grafik suhu 24 jam"
      },
      caption: {
        en: "Region detail with 24h ΔT, humidity, and cloud cover against alert bands.",
        id: "Detail region: grafik 24 jam selisih suhu, kelembapan, dan awan."
      }
    },
    {
      kind: "image",
      src: "/work/asapify/gemini-panel.webp",
      width: 555,
      height: 1678,
      alt: {
        en: "Gemini AI analysis drawer with FIRMS hotspots and NASA GIBS imagery",
        id: "Panel analisis Gemini AI dengan hotspot FIRMS dan citra NASA GIBS"
      },
      caption: {
        en: "Gemini evidence panel: FIRMS hotspots, NASA GIBS imagery, and draft alert.",
        id: "Panel bukti Gemini: hotspot FIRMS, citra NASA GIBS, dan draf peringatan."
      }
    },
    {
      kind: "image",
      src: "/work/asapify/telegram-alert.webp",
      width: 720,
      height: 1040,
      alt: {
        en: "Telegram group alert sent by ASAPify bot",
        id: "Pesan alert Telegram dari bot ASAPify"
      },
      caption: {
        en: "Formatted Telegram alert with coordinates, Maps link, and FIRMS count.",
        id: "Format pesan alert Telegram lengkap dengan koordinat, tautan Maps, dan jumlah FIRMS."
      }
    },
    {
      kind: "image",
      src: "/work/asapify/map-mobile.webp",
      width: 390,
      height: 844,
      alt: {
        en: "Live ASAPify mobile map view with bottom navigation and day player",
        id: "Tampilan peta mobile live ASAPify dengan navigasi bawah dan pemutar hari"
      },
      caption: {
        en: "Live mobile map with day player and swipeable status bar (390 px).",
        id: "Peta mobile live dengan pemutar hari dan bar status di bawah (390 px)."
      }
    }
  ]
};

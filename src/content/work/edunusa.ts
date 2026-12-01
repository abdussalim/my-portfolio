import type { Project } from "../projects";

export const edunusa: Project = {
  slug: "edunusa",
  name: "EDUNUSA",
  url: "https://edunusa.co.id",
  links: [
    {
      label: { en: "SSO Portal", id: "Portal SSO" },
      href: "https://sso.edunusa.co.id"
    }
  ],
  year: "2025",
  image: {
    src: "/work/edunusa/landing-desktop-hero.webp",
    width: 1440,
    height: 900,
    alt: {
      en: "EDUNUSA live interactive digital book cover featuring the 3D Esa mascot",
      id: "Sampul buku digital interaktif live EDUNUSA dengan maskot 3D Esa"
    }
  },
  tags: {
    en: ["EdTech", "Platform", "SRE"],
    id: ["EdTech", "Platform", "SRE"]
  },
  summary: {
    en: "Multi-module school platform under one SSO login. I own its CI/CD templates, Kong gateway, and core frontends.",
    id: "Platform sekolah terpadu dengan satu akun SSO. Saya urus template CI/CD, gateway Kong, dan beberapa frontend intinya."
  },
  role: {
    en: "SRE & Fullstack Engineer",
    id: "SRE & Fullstack Engineer"
  },
  stack: [
    "GitHub Actions",
    "Docker",
    "Traefik",
    "Kong",
    "Vault",
    "Proxmox",
    "PostgreSQL",
    "Node.js",
    "React",
    "Next.js"
  ],
  challenge: {
    en: "Attendance, grading, exams, library, and admissions had to run like one unified product on a single Docker host.",
    id: "Presensi, rapor, ujian, perpustakaan, dan PPDB harus jalan mulus seperti satu produk di satu host Docker."
  },
  approach: { en: [], id: [] },
  outcome: {
    en: "Every repo ships through shared @v2 pipelines, the library already routes through Kong to the merged backend, and face attendance is in pilot.",
    id: "Semua repo rilis lewat satu template pipeline @v2, perpustakaan sudah terhubung ke backend gabungan lewat Kong, dan absen wajah masuk tahap pilot."
  },
  schemaType: "SoftwareApplication",
  status: "live",
  statusNote: {
    en: "Live at the SSO portal; merged backend & face attendance are in pilot.",
    id: "Aktif di portal SSO; backend gabungan & absen wajah dalam tahap pilot."
  },
  category: "product",
  period: {
    en: "Aug 2025 – Nov 2026",
    id: "Agu 2025 – Nov 2026"
  },
  team: {
    en: "Large team — I own CI/CD templates, Kong config, authentic-ui, and core web apps.",
    id: "Tim besar — saya pegang template CI/CD, konfigurasi Kong, authentic-ui, dan beberapa aplikasi inti."
  },
  featured: 1,
  areas: [
    {
      area: "infra",
      items: {
        en: [
          "Single Proxmox/Docker host with Traefik at the edge, Vault for secrets, and one unified deploy path.",
          "Declarative Kong gateway configs per environment (35/77 commits) so backend cutovers are a single URL swap."
        ],
        id: [
          "Satu host Proxmox/Docker dengan Traefik di edge, Vault untuk kredensial, dan satu jalur deploy.",
          "Konfigurasi Kong deklaratif per environment (35/77 commit) supaya pindah backend cukup ubah satu URL."
        ]
      }
    },
    {
      area: "cicd",
      items: {
        en: [
          "Authored shared GitHub Actions templates (@v2, 133/152 commits) across Node, Go, Java, React, Next.js, and Kong.",
          "Added Docker, Trivy, npm, and Playwright caches on self-hosted runners plus rollback-to-tag.",
          "Caught a silently skipped CI test step in apps-be and got all 23 tests running automatically."
        ],
        id: [
          "Bangun template GitHub Actions bersama (@v2, 133/152 commit) untuk Node, Go, Java, React, Next.js, dan Kong.",
          "Tambahkan cache Docker, Trivy, npm, dan Playwright di runner self-hosted plus workflow rollback-to-tag.",
          "Temukan step tes CI di apps-be yang diam-diam terlewati hingga 23 tes kembali berjalan otomatis."
        ]
      }
    },
    {
      area: "backend",
      items: {
        en: [
          "Built apps-be (26/26 commits): Express 5 modular monolith with 10 modules and lint-enforced boundaries to merge 13 legacy services into 3.",
          "Built the PENSIL shared-content backend (36/38 commits) and collaborated on OIDC SSO + BFF.",
          "Designed the in-browser face-attendance flow and rollout (video frames never leave the device)."
        ],
        id: [
          "Bangun apps-be (26/26 commit): monolith modular Express 5 berisi 10 modul untuk melebur 13 backend lama menjadi 3.",
          "Bangun backend PENSIL untuk konten ajar lintas sekolah (36/38 commit) dan ikut garap SSO OIDC + BFF.",
          "Rancang alur dan rollout pilot absen wajah — pencocokan jalan di browser jadi video tak pernah dikirim ke server."
        ]
      }
    },
    {
      area: "frontend",
      items: {
        en: [
          "Created authentic-ui (190/190 commits, v0.3–v2.0): shared tables, filter sheets, charts, and import wizards used by 3 apps.",
          "Built PENSIL frontend (87/87 commits), TROOPS operations console, and the Next.js paper-flip landing page."
        ],
        id: [
          "Bangun design system authentic-ui (190/190 commit, v0.3–v2.0) untuk tabel, filter, grafik, dan import wizard di 3 aplikasi.",
          "Garap frontend PENSIL (87/87 commit), konsol operasional TROOPS, dan landing page buku flip Next.js."
        ]
      }
    },
    {
      area: "security",
      items: {
        en: [
          "Short-lived Vault AppRole tokens inject per-service credentials during CI/CD.",
          "Trivy container scanning and audit checks run before every image build."
        ],
        id: [
          "Pipeline mengambil kredensial layanan lewat token AppRole Vault berumur pendek.",
          "Pemindaian image Trivy dan audit dependensi jalan otomatis sebelum build."
        ]
      }
    }
  ],
  metrics: [
    {
      value: "133 / 152",
      label: { en: "CI/CD template commits", id: "commit template CI/CD" }
    },
    {
      value: "190 / 190",
      label: { en: "authentic-ui commits", id: "commit design system" }
    },
    {
      value: "10",
      label: { en: "modules in merged API", id: "modul backend gabungan" }
    },
    {
      value: "23",
      label: { en: "CI tests restored", id: "tes CI aktif kembali" }
    }
  ],
  diagram: {
    src: "/work/edunusa/diagram-light.webp",
    srcDark: "/work/edunusa/diagram-dark.webp",
    width: 1600,
    height: 1300,
    alt: {
      en: "EDUNUSA workflow diagram: Traefik, Kong, modular backends, CI/CD, and face attendance pilot",
      id: "Diagram alur EDUNUSA: Traefik, Kong, backend modular, CI/CD, dan pilot absen wajah"
    },
    caption: {
      en: "Request flow through Traefik & Kong, Vault-backed CI/CD, and on-device face scan pilot.",
      id: "Alur request lewat Traefik & Kong, CI/CD dengan Vault, hingga pilot scan wajah di browser."
    }
  },
  media: [
    {
      kind: "video",
      mp4: "/work/edunusa/face-flow.mp4",
      webm: "/work/edunusa/face-flow.webm",
      poster: "/work/edunusa/face-flow-poster.jpg",
      width: 1280,
      height: 720,
      caption: {
        en: "Face attendance pilot (18s, simulated camera & data): match in browser, queue offline, sync when back online.",
        id: "Demo pilot absen wajah (18 dtk, kamera & data simulasi): kenali di browser, antre saat offline, sinkron saat online."
      },
      duration: 18
    },
    {
      kind: "image",
      src: "/work/edunusa/face-scan-match.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Face attendance scan match screen",
        id: "Layar hasil cocok scan absen wajah"
      },
      caption: {
        en: "On-device face match ready to log attendance.",
        id: "Wajah dikenali di browser dan siap dicatat hadir."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/face-scan-offline-queue.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Offline attendance queue banner",
        id: "Tampilan antrean offline absen wajah"
      },
      caption: {
        en: "Offline queue holds records locally until connection returns.",
        id: "Saat koneksi putus, hasil scan tersimpan lokal menunggu sinkron."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/face-enroll-poses.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Three-pose student face enrolment screen",
        id: "Layar pendaftaran tiga pose wajah siswa"
      },
      caption: {
        en: "Three-pose enrolment flow before storing embeddings.",
        id: "Pendaftaran 3 pose wajah sebelum embedding disimpan."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/face-enroll-recognition-test.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Enrolment recognition verification screen",
        id: "Layar uji kenali sebelum simpan pendaftaran"
      },
      caption: {
        en: "Final recognition check before saving the profile.",
        id: "Uji kenali terakhir sebelum profil wajah disimpan."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/landing-desktop-hero.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "EDUNUSA live interactive digital book cover with 3D Esa mascot",
        id: "Sampul buku digital interaktif live EDUNUSA dengan maskot 3D Esa"
      },
      caption: {
        en: "Live edunusa.co.id cover: interactive hardcover book with 3D Esa mascot.",
        id: "Sampul live edunusa.co.id: buku digital interaktif dengan maskot 3D Esa."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/landing-desktop-products.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "EDUNUSA book-binder products spread highlighting the SSO hub",
        id: "Halaman produk bertab binder EDUNUSA menampilkan portal SSO"
      },
      caption: {
        en: "Inside the book: tabbed navigation and the SSO product showcase.",
        id: "Isi buku interaktif: navigasi tab binder dan etalase produk SSO."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/sso-login-desktop.webp",
      width: 1440,
      height: 900,
      alt: {
        en: "Live EDUNUSA SSO portal login screen",
        id: "Halaman login live Portal SSO EDUNUSA"
      },
      caption: {
        en: "Live SSO portal (sso.edunusa.co.id) — single sign-on across school modules.",
        id: "Portal SSO live (sso.edunusa.co.id) — satu login untuk semua modul sekolah."
      }
    },
    {
      kind: "image",
      src: "/work/edunusa/landing-mobile-hero.webp",
      width: 390,
      height: 844,
      alt: {
        en: "EDUNUSA digital book cover on mobile",
        id: "Sampul buku digital EDUNUSA di ponsel"
      },
      caption: {
        en: "Mobile book cover with 3D Esa mascot (390 px).",
        id: "Sampul buku digital dengan maskot 3D Esa di ponsel (390 px)."
      }
    }
  ]
};

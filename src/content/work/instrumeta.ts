import type { Project } from "../projects";

export const instrumeta: Project = {
  slug: "instrumeta",
  name: "Instrumeta",
  url: "https://instrumeta.id",
  year: "2025",
  image: {
    src: "/img/portfolio/instrumeta-card.webp",
    width: 1920,
    height: 686,
    alt: { en: "Instrumeta brand wordmark", id: "Logo dan wordmark Instrumeta" },
  },
  tags: { en: ["Company site", "SRE"], id: ["Situs perusahaan", "SRE"] },
  summary: {
    en: "Company site for an IoT and robotics studio — co-built the web app and handle its deployment and uptime.",
    id: "Website resmi perusahaan IoT dan robotik. Ikut membangun tampilannya dan pegang deployment hariannya.",
  },
  role: { en: "Developer & SRE", id: "Developer & SRE" },
  stack: ["Next.js", "React", "Docker", "Traefik", "GitHub Actions"],
  challenge: {
    en: "Keep the company site fast and reliable without pulling hardware engineers away from robotics work.",
    id: "Menjaga website perusahaan tetap cepat dan stabil tanpa menyita waktu tim hardware dan robotik.",
  },
  approach: {
    en: [
      "Co-built the Next.js company site.",
      "Wired automated Docker + Traefik deployment into our shared GitHub Actions pipeline.",
    ],
    id: [
      "Ikut membangun website perusahaan berbasis Next.js.",
      "Menyambungkan deploy Docker + Traefik ke template GitHub Actions bersama.",
    ],
  },
  outcome: {
    en: "Live on instrumeta.id and shipping through the same zero-fuss pipeline as the rest of our stack.",
    id: "Aktif di instrumeta.id dan ikut rilis lewat pipeline yang sama dengan layanan lainnya.",
  },
  schemaType: "WebSite",
};

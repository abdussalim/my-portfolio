import type { Project } from "../projects";

export const heliyonResearch: Project = {
  slug: "heliyon-research",
  name: "Heliyon Research",
  url: "https://doi.org/10.1016/j.heliyon.2023.e16425",
  year: "2023",
  image: {
    src: "/img/portfolio/my-publication-card.webp",
    width: 713,
    height: 569,
    alt: { en: "Heliyon peer-reviewed article card", id: "Artikel riset terbitan Heliyon" },
  },
  tags: { en: ["Research", "Open access"], id: ["Riset", "Open access"] },
  summary: {
    en: "Peer-reviewed study on heavy metal pollution in South Kalimantan river sediments, published open access in Heliyon (Elsevier).",
    id: "Riset fisika lingkungan soal polusi logam berat sedimen sungai di Kalimantan Selatan, terbit open access di Heliyon (Elsevier).",
  },
  role: { en: "Co-author", id: "Co-author" },
  stack: ["Field sampling", "Data analysis", "Physics"],
  challenge: {
    en: "Measure magnetic susceptibility and heavy metal concentrations across the Riam Kiwa, Riam Kanan, and Martapura riverbeds to rigorous peer-review standards.",
    id: "Mengukur suseptibilitas magnetik dan kandungan logam berat di sedimen Sungai Riam Kiwa, Riam Kanan, dan Martapura hingga lolos peer review.",
  },
  approach: {
    en: [
      "Conducted sediment field sampling and magnetic measurement analysis.",
      "Co-authored the open-access paper published in Heliyon (Elsevier).",
    ],
    id: [
      "Mengambil sampel sedimen lapangan dan menganalisis data pengukuran magnetik.",
      "Menulis bersama naskah ilmiah yang diterbitkan open access di Heliyon (Elsevier).",
    ],
  },
  outcome: {
    en: "Published open access in Heliyon (Elsevier), 2023.",
    id: "Terbit open access di jurnal Heliyon (Elsevier), 2023.",
  },
  schemaType: "ScholarlyArticle",
  headline:
    "Magnetic susceptibility and heavy metal contents in sediments of Riam Kiwa, Riam Kanan and Martapura rivers, Kalimantan Selatan province, Indonesia",
};

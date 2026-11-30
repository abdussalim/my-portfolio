# Rencana v3: kota project, showcase mini-3D, maskot, performa

Tanggal: 2026-12-01. Status: disetujui lewat grill, eksekusi bertahap.
Basis: `main` = situs Vite + Three.js dengan modal case study dan halaman statis `/work/` (PR #10).

## Keputusan terkunci (grill 2026-12-01)

| # | Keputusan |
|---|---|
| G1 | **Performa adalah batas keras**: skor Lighthouse mobile ≥ 90 dan LCP < 2,5 detik. Hero tampil lebih dulu sebagai gambar statis. 3D dimuat belakangan (saat idle, scroll, atau klik). Perangkat lemah atau mode hemat data mendapat poster/video sebagai pengganti 3D live. |
| G2 | **Rig workbench diganti "kota/peta" project**: peta kontur dengan satu landmark per project untuk 9 project. Klik landmark → kamera terbang ke sana → showcase. |
| G3 | **Showcase berupa mini-3D per project** dengan kualitas adaptif per perangkat (tier high/mid/low), terutama untuk mobile. |
| G4 | **Maskot anime** dibuat dari foto `sarimu-1-hero` lewat model image-to-image Weave. Gaya chibi anime, blazer hitam, kaos, celana panjang hitam, rambut mengikuti foto dengan sentuhan anime. Biaya ditampilkan ke pemilik sebelum setiap run. |
| G5 | **Peran maskot sebagai pemandu** (mirip annetta.dev, tapi karakternya orisinal milik pemilik). Muncul di peta, berjalan ke landmark, menyapa di hero, dan ikut di showcase. **Paket lengkap ±12 pose.** |
| G6 | **URL live**: EDUNUSA `https://sso.edunusa.co.id`; MGMP `https://app.mgmppai-kapuas.my.id` dengan badge **Live (dipakai guru)**. |

## Fase

| Fase | Isi | Selesai bila |
|---|---|---|
| **P1 Fondasi performa** (bisa dikerjakan sekarang) | Ukur Lighthouse mobile/desktop sebagai baseline. Self-host font (woff2, subset, `preload`, `font-display: swap`). LCP hero memakai webp/avif responsif. Konversi 17 MB gambar lama ke webp. Three.js di-dynamic import setelah LCP (poster statis dulu). Modul tier perangkat (GPU, `deviceMemory`, `hardwareConcurrency`, `saveData`, `prefers-reduced-motion`, mobile). Tuning renderer per tier (DPR, bayangan). Video `preload=none`. Perbarui URL dan status EDUNUSA/MGMP. | Lighthouse mobile ≥ 90, LCP < 2,5 detik, visual tidak turun |
| **P0 Maskot** (setelah Weave tertaut) | Lembar karakter dulu untuk disetujui pemilik, lalu ±12 pose konsisten. Hapus latar, potong, ekspor webp/avif dalam beberapa ukuran, sprite sheet jalan. Favicon dan OG ikut diperbarui. | Pemilik menyetujui lembar karakter dan semua pose |
| **P2 Kota project** | Scene peta kontur prosedural (geometri digabung/instanced, cahaya di-bake). 9 landmark bertema. Jalur jalan maskot berupa billboard sprite. Kamera terbang ke landmark. Fallback peta 2D/SVG untuk tier low. | Semua tier lancar, interaksi bisa diakses lewat keyboard |
| **P3 Showcase mini-3D** | 9 adegan kecil yang dimuat lazy per project. Tier low memakai video/poster. Konten tetap dari `src/content/work`. Halaman `/work/` tetap ada untuk SEO. | Tiap adegan ≤ ~150 KB gzip, 60 fps di tier high, tidak ada jank di mobile |
| **P4 Integrasi maskot** | Sapaan di hero, pemandu di peta, ikut di showcase, ikon. | — |
| **P5 QA + PR** | Lighthouse, Playwright 390/1440, cek a11y. Satu PR per fase. | — |

## Usulan landmark (bisa direvisi pemilik)
- **EDUNUSA**: gedung sekolah dengan menara SSO.
- **SobatPart**: gudang suku cadang dengan ekskavator mini dan 2 node server.
- **Istana Block**: pabrik paving dengan lapangan Grass Block.
- **ASAPify**: menara pantau gambut dengan satelit di orbit.
- **MGMP**: balai guru dengan papan pengumuman.
- **Zaina Shop**: toko dengan kamera penghitung pengunjung.
- **DKN**: klinik.
- **Instrumeta**: lab IoT.
- **Heliyon**: sungai dengan titik sampling sedimen.

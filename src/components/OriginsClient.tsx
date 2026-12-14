'use client';

import { useLanguage } from './LanguageProvider';
import { SiteHeader } from './SiteHeader';

const COPY = {
  en: {
    kicker: 'Origins · Hardware Roots',
    title: 'Early IoT prototypes that started the engineering track.',
    bahinakKicker: 'IoT Air Quality System',
    bahinakDesc:
      'Hardware air-quality sensor array wired to a real-time web monitoring dashboard built during university.',
    motobikeKicker: 'Voice-Controlled Relay',
    motobikeDesc:
      'Motorcycle ignition triggered via Google Assistant using NodeMCU ESP8266, dual relay module, IFTTT, and Adafruit IO.',
    qrKicker: 'Campus Utility Prototype',
    qrDesc: 'Lightweight QR code scanner for instant goods inspection and price lookup.',
    openDemo: 'Open demo',
    archived: 'Archived prototype',
  },
  id: {
    kicker: 'Origins · Akar Hardware',
    title: 'Prototipe IoT awal yang memulai perjalanan engineering.',
    bahinakKicker: 'Sistem Kualitas Udara IoT',
    bahinakDesc:
      'Rangkaian sensor kualitas udara terhubung ke dashboard pemantauan web real-time yang dibuat saat kuliah.',
    motobikeKicker: 'Kontrol Relay Berbasis Suara',
    motobikeDesc:
      'Menyalakan sepeda motor melalui Google Assistant menggunakan NodeMCU ESP8266, modul relay, IFTTT, dan Adafruit IO.',
    qrKicker: 'Prototipe Utilitas Kampus',
    qrDesc: 'Pemindai kode QR ringan untuk cek detail dan harga barang secara cepat.',
    openDemo: 'Lihat demo',
    archived: 'Arsip prototipe',
  },
} as const;

export function OriginsClient() {
  const { lang } = useLanguage();
  const c = COPY[lang];

  return (
    <>
      <SiteHeader variant="origins" />

      <main className="band" id="main-content" tabIndex={-1}>
        <div className="shell">
          <div className="section-head">
            <p className="eyebrow">{c.kicker}</p>
            <h1 className="section-heading">{c.title}</h1>
          </div>

          <div className="origins-grid">
            <article className="work-card">
              <a
                className="work-media work-media-cover"
                href="https://www.instagram.com/p/B3psNzPhYep/?img_index=2"
                target="_blank"
                rel="noopener noreferrer"
              >
                <img
                  src="/img/projects/bahinak-air-iot.webp"
                  width={1280}
                  height={800}
                  alt="Isometric illustration of Bahinak Project air quality sensor PCB streaming telemetry to a web dashboard"
                  loading="eager"
                  decoding="async"
                />
              </a>
              <div className="work-body">
                <div className="work-meta-row">
                  <span className="work-role">{c.bahinakKicker}</span>
                  <span className="work-year">ORIGIN · 01</span>
                </div>
                <h2 className="work-title">Bahinak Project</h2>
                <p className="work-desc">{c.bahinakDesc}</p>
                <div className="work-foot">
                  <ul className="tag-list">
                    <li>Sensors</li>
                    <li>IoT</li>
                    <li>Dashboard</li>
                  </ul>
                  <a
                    className="work-link"
                    href="https://www.instagram.com/p/B3psNzPhYep/?img_index=2"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>{c.openDemo}</span>
                    <span aria-hidden="true">↗</span>
                  </a>
                </div>
              </div>
            </article>

            <article className="work-card">
              <a
                className="work-media work-media-cover"
                href="https://drive.google.com/file/d/1ZbSLP3XSisBeTnsXE7NtFlgtudwacsfF/view"
                target="_blank"
                rel="noopener noreferrer"
              >
                <img
                  src="/img/projects/motobike-voice-iot.webp"
                  width={1280}
                  height={800}
                  alt="Isometric illustration of voice assistant triggering a NodeMCU ESP8266 and dual relay to start a motorcycle"
                  loading="lazy"
                  decoding="async"
                />
              </a>
              <div className="work-body">
                <div className="work-meta-row">
                  <span className="work-role">{c.motobikeKicker}</span>
                  <span className="work-year">ORIGIN · 02</span>
                </div>
                <h2 className="work-title">Google&apos;s Motobike</h2>
                <p className="work-desc">{c.motobikeDesc}</p>
                <div className="work-foot">
                  <ul className="tag-list">
                    <li>ESP8266</li>
                    <li>Relay</li>
                    <li>Adafruit IO</li>
                  </ul>
                  <a
                    className="work-link"
                    href="https://drive.google.com/file/d/1ZbSLP3XSisBeTnsXE7NtFlgtudwacsfF/view"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>{c.openDemo}</span>
                    <span aria-hidden="true">↗</span>
                  </a>
                </div>
              </div>
            </article>

            <article className="work-card work-card-archive">
              <div className="work-media work-media-cover">
                <img
                  src="/img/projects/qr-goods-scanner.webp"
                  width={1280}
                  height={800}
                  alt="Isometric illustration of a smartphone scanning a QR code on a goods package to show specs and price"
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <div className="work-body">
                <div className="work-meta-row">
                  <span className="work-role">{c.qrKicker}</span>
                  <span className="work-year">ORIGIN · 03</span>
                </div>
                <h2 className="work-title">QR Code Goods Scanner</h2>
                <p className="work-desc">{c.qrDesc}</p>
                <div className="work-foot">
                  <ul className="tag-list">
                    <li>QR Scanner</li>
                    <li>Prototype</li>
                  </ul>
                  <span className="work-archived">{c.archived}</span>
                </div>
              </div>
            </article>
          </div>
        </div>
      </main>
    </>
  );
}

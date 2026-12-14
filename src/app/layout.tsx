import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { LanguageProvider } from '@/components/LanguageProvider';
import '@/styles/main.css';
import '@/mascot/mascot.css';
import '@/mascot/presence.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#EEF2F7',
};

export const metadata: Metadata = {
  metadataBase: new URL('https://www.abdussalim.my.id'),
  title: 'Abdus Salim | SRE & Fullstack Engineer',
  description:
    'Abdus Salim | Site Reliability Engineer & Fullstack Developer. Proxmox, Kubernetes, CI/CD, Go, TypeScript: EDUNUSA, SobatPart, Istana Block, ASAPify, MGMP, Zaina Shop.',
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    url: 'https://www.abdussalim.my.id/',
    title: 'Abdus Salim | SRE & Fullstack Engineer',
    description:
      'Production infrastructure and fullstack web apps: EDUNUSA, SobatPart, Istana Block, ASAPify, MGMP, Zaina Shop.',
    images: [{ url: '/img/portraits/sarimu-1-og.jpg' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Abdus Salim | SRE & Fullstack Engineer',
    description:
      'Production infrastructure and fullstack web apps across Proxmox, Kubernetes, CI/CD, Go, and TypeScript.',
    images: ['/img/portraits/sarimu-1-og.jpg'],
  },
  icons: {
    icon: [{ url: '/mascot/favicon-32.png', sizes: '32x32', type: 'image/png' }],
    apple: [{ url: '/mascot/apple-touch-icon-180.png', sizes: '180x180' }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link
          rel="preload"
          as="image"
          type="image/avif"
          fetchPriority="high"
          media="(min-width: 721px)"
          imageSrcSet="/img/city/city-poster-640.avif 640w, /img/city/city-poster-960.avif 960w, /img/city/city-poster-1280.avif 1280w"
          imageSizes="(max-width: 1024px) calc(100vw - 2rem), 640px"
        />
        <link
          rel="preload"
          as="image"
          type="image/avif"
          fetchPriority="high"
          media="(max-width: 720px)"
          imageSrcSet="/img/city/city-poster-m-480.avif 480w, /img/city/city-poster-m-720.avif 720w, /img/city/city-poster-m-960.avif 960w"
          imageSizes="calc(100vw - 1.5rem)"
        />
      </head>
      <body>
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}

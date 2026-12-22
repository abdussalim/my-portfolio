import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { LanguageProvider } from '@/components/LanguageProvider';
import '@/styles/main.css';
import '@/styles/village.css';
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
      <body>
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}

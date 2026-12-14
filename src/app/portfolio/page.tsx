import type { Metadata } from 'next';
import { OriginsClient } from '@/components/OriginsClient';

export const metadata: Metadata = {
  title: 'Origins · Hardware Archive | Abdus Salim',
  description: 'Origins: early IoT and hardware experiments by Abdus Salim.',
  alternates: {
    canonical: '/portfolio/',
  },
};

export default function PortfolioOriginsPage() {
  return <OriginsClient />;
}

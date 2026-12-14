import type { Metadata } from 'next';
import { WorkArchiveClient } from '@/components/WorkArchiveClient';
import { caseStudies, projects } from '@/content/projects';
import { site } from '@/content/site';
import { labels } from '@/data/work/labels.js';

const firstProject = projects[0];
const ogImage = firstProject.ogImage ?? `/og/${firstProject.slug}.jpg`;

export const metadata: Metadata = {
  title: labels.en.workIndex.metaTitle,
  description: labels.en.workIndex.metaDescription,
  alternates: {
    canonical: '/work/',
  },
  openGraph: {
    type: 'website',
    url: `${site.url}/work/`,
    title: labels.en.workIndex.metaTitle,
    description: labels.en.workIndex.metaDescription,
    images: [{ url: ogImage, alt: firstProject.image.alt.en }],
  },
  twitter: {
    card: 'summary_large_image',
    title: labels.en.workIndex.metaTitle,
    description: labels.en.workIndex.metaDescription,
    images: [ogImage],
  },
};

export default function WorkIndexPage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: site.name, item: `${site.url}/` },
          { '@type': 'ListItem', position: 2, name: labels.en.work.allWork, item: `${site.url}/work/` },
        ],
      },
      {
        '@type': 'ItemList',
        name: labels.en.workIndex.title,
        itemListElement: caseStudies.map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: p.name,
          url: `${site.url}/work/${p.slug}/`,
        })),
      },
    ],
  };

  const safeJson = JSON.stringify(jsonLd)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJson }} />
      <WorkArchiveClient />
    </>
  );
}

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CaseStudyClient } from '@/components/CaseStudyClient';
import { caseStudies } from '@/content/projects';
import { site } from '@/content/site';
import { labels } from '@/data/work/labels.js';

export const dynamicParams = false;

export function generateStaticParams() {
  return caseStudies.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const project = caseStudies.find((p) => p.slug === slug);
  if (!project) return {};

  const title = `${project.name} | ${site.name}`;
  const description = project.summary.en;
  const ogImage = project.ogImage ?? `/og/${project.slug}.jpg`;

  return {
    title,
    description,
    alternates: {
      canonical: `/work/${project.slug}/`,
    },
    openGraph: {
      type: 'website',
      url: `${site.url}/work/${project.slug}/`,
      title,
      description,
      images: [{ url: ogImage, alt: project.image.alt.en }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImage],
    },
  };
}

export default async function CaseStudyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = caseStudies.find((c) => c.slug === slug);
  if (!p) notFound();

  const url = `${site.url}/work/${p.slug}/`;
  const creator = { '@type': 'Person', name: site.name, url: `${site.url}/` };

  let entity: Record<string, unknown>;
  if (p.schemaType === 'ScholarlyArticle') {
    entity = {
      '@type': 'ScholarlyArticle',
      headline: p.headline ?? p.name,
      url,
      sameAs: p.url,
      description: p.summary.en,
      datePublished: p.year,
      publisher: { '@type': 'Organization', name: 'Elsevier (Heliyon)' },
      author: creator,
    };
  } else if (p.schemaType === 'SoftwareApplication') {
    entity = {
      '@type': 'SoftwareApplication',
      name: p.name,
      applicationCategory: 'WebApplication',
      operatingSystem: 'Web',
      url: p.url ?? url,
      description: p.summary.en,
      creator,
    };
  } else if (p.schemaType === 'CreativeWork') {
    entity = {
      '@type': 'CreativeWork',
      name: p.name,
      url: p.url ?? url,
      description: p.summary.en,
      dateCreated: p.year,
      creator,
    };
  } else {
    entity = {
      '@type': 'WebSite',
      name: p.name,
      url: p.url ?? url,
      description: p.summary.en,
      creator,
    };
  }

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: site.name, item: `${site.url}/` },
          { '@type': 'ListItem', position: 2, name: labels.en.work.allWork, item: `${site.url}/work/` },
          { '@type': 'ListItem', position: 3, name: p.name, item: url },
        ],
      },
      entity,
    ],
  };

  const safeJson = JSON.stringify(jsonLd)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJson }} />
      <CaseStudyClient slug={p.slug} />
    </>
  );
}

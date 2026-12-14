import type { MetadataRoute } from 'next';
import { caseStudies } from '@/content/projects';
import { site } from '@/content/site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${site.url}/`, priority: 1.0 },
    { url: `${site.url}/work/`, priority: 0.9 },
    ...caseStudies.map((p) => ({
      url: `${site.url}/work/${p.slug}/`,
      priority: 0.8,
    })),
    { url: `${site.url}/portfolio/`, priority: 0.6 },
  ];
}

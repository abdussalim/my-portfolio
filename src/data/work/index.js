import { edunusa } from './edunusa.js';
import { sobatpart } from './sobatpart.js';
import { istanaBlock } from './istana-block.js';
import { asapify } from './asapify.js';
import { mgmp } from './mgmp.js';
import { zainaShop } from './zaina-shop.js';
import { instrumeta } from './instrumeta.js';
import { heliyonResearch } from './heliyon-research.js';
import { dkn } from './dkn.js';

// Order here = /work/ index order.
export const projects = [
  edunusa,
  sobatpart,
  istanaBlock,
  asapify,
  mgmp,
  zainaShop,
  instrumeta,
  heliyonResearch,
  dkn,
];

/** Projects that get their own /work/<slug>/ page. */
export const caseStudies = projects.filter((p) => p.caseStudy !== false);

/** Home selection: the first four. */
export const featured = projects.slice(0, 4);

export function getProject(slug) {
  return projects.find((p) => p.slug === slug);
}

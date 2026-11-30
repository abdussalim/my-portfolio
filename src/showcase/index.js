// Public API of the per-project 3D showcase. Everything heavy is dynamically imported.
import { getDeviceTier } from '../perf/deviceTier.js';
import { SHOWCASE_SLUGS } from './i18n.js';

export { SHOWCASE_SLUGS };

const scenes = {
  edunusa: () => import('./scenes/edunusa.js'),
  sobatpart: () => import('./scenes/sobatpart.js'),
  'istana-block': () => import('./scenes/istana-block.js'),
  asapify: () => import('./scenes/asapify.js'),
  mgmp: () => import('./scenes/mgmp.js'),
  'zaina-shop': () => import('./scenes/zaina-shop.js'),
  dkn: () => import('./scenes/dkn.js'),
  instrumeta: () => import('./scenes/instrumeta.js'),
  'heliyon-research': () => import('./scenes/heliyon-research.js'),
};

/**
 * Mounts the 3D scene for a project into `container` (any sized, positioned-or-not block).
 * Returns { unmount(), stats() } or null when the tier is low, WebGL fails, or the slug has no scene
 * (caller keeps its existing media in that case).
 */
export async function mountShowcase(slug, container, { tier = getDeviceTier(), lang = 'en' } = {}) {
  if (!container || tier === 'low' || !scenes[slug]) return null;
  try {
    const [engine, mod, THREE] = await Promise.all([import('./engine.js'), scenes[slug](), import('three')]);
    return await engine.mount({ THREE, slug, container, tier, lang, mod });
  } catch (e) {
    console.warn('[showcase] mount failed', e);
    return null;
  }
}

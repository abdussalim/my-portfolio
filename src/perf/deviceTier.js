// Device tier detection: 'high' | 'mid' | 'low'.
//
// Cheap signals (memory, cores, network, motion, pointer + viewport) are read synchronously.
// A WebGL probe then checks the renderer string, so software renderers (SwiftShader, llvmpipe,
// WARP/"Basic Render Driver") count as 'low'. The tier is written to <html data-tier="...">.
//
// Override for testing: ?tier=high|mid|low in the URL.

const TIERS = ['low', 'mid', 'high'];
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render driver|microsoft basic|mesa offscreen/i;

let tier = null;
let probed = false;
let softwareRenderer = false;

function forcedTier() {
  try {
    const t = new URLSearchParams(window.location.search).get('tier');
    return TIERS.includes(t) ? t : null;
  } catch {
    return null;
  }
}

/** Reads the cheap signals only; no WebGL context is created. */
function readSignals() {
  const nav = navigator;
  const conn = nav.connection || {};
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const smallViewport = Math.min(window.innerWidth, window.innerHeight) < 768;
  return {
    memory: nav.deviceMemory, // GB, Chromium only (rounded, max 8)
    cores: nav.hardwareConcurrency,
    saveData: conn.saveData === true,
    effectiveType: conn.effectiveType, // 'slow-2g' | '2g' | '3g' | '4g'
    reducedMotion,
    phone: coarse && smallViewport,
  };
}

function classify(s) {
  if (s.saveData || ['slow-2g', '2g', '3g'].includes(s.effectiveType)) return 'low';
  if (s.memory !== undefined && s.memory <= 2) return 'low';
  if (s.cores !== undefined && s.cores <= 2) return 'low';
  if (softwareRenderer) return 'low';
  if (s.phone || s.reducedMotion) return 'mid';
  if ((s.memory !== undefined && s.memory <= 4) || (s.cores !== undefined && s.cores <= 4)) return 'mid';
  return 'high';
}

/** Creates a throwaway WebGL context, reads the unmasked renderer, and releases it. Returns the renderer string, '' or null (no WebGL). */
function probeWebGL() {
  let canvas;
  try {
    canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return null;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return renderer;
  } catch {
    return null;
  } finally {
    canvas = null;
  }
}

function publish(value) {
  tier = value;
  document.documentElement.dataset.tier = value;
}

/** Tier from the cheap signals only (synchronous, cached). Call probeDeviceTier() for the full answer. */
export function getDeviceTier() {
  if (tier) return tier;
  publish(forcedTier() ?? classify(readSignals()));
  return tier;
}

/** Full detection including the WebGL renderer check. Cached; safe to call repeatedly. No WebGL at all counts as 'low'. */
export function probeDeviceTier() {
  const forced = forcedTier();
  if (forced) {
    publish(forced);
    return forced;
  }
  if (!probed) {
    probed = true;
    const renderer = probeWebGL();
    softwareRenderer = renderer === null || SOFTWARE_RENDERER.test(renderer);
    publish(classify(readSignals()));
  }
  return tier;
}

/** Renderer settings per tier. */
export function getRenderQuality(value = getDeviceTier()) {
  if (value === 'high') return { maxPixelRatio: 2, shadows: true, antialias: true };
  return { maxPixelRatio: 1.25, shadows: false, antialias: false };
}

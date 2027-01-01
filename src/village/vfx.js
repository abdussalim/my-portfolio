// Visual effects for the floating cliff island, scaled to the device tier. Original style (no franchise assets);
// all shapes are procedural (one 128x128 DataTexture atlas, made once: footprint, leaf, petal, soft dot).
//
//   water     spray puffs at the foot of every cascade, the spring spout and the water wheel; drops falling off
//             each cascade lip and off the big east fall (gravity arcs, widening); slow mist puffs below the
//             big fall; ripple rings where water drops; leaves and petals drifting down the stream, through
//             the pond and out to the fall; caustic light nets on the pond and the spring (procedural, additive)
//   light     soft light-shaft cones through the canopies round the village square, along the sun's light
//             direction (fresnel-faded, faded toward the canopy and the ground, faint drifting bands); none
//             at night. Lantern halos with flicker at night (high tier only; phones already get glow sprites)
//   wind      petals falling from the blossom trees (instanced quads: spin, pseudo-curl drift, wind, lit by
//             the sun with a little translucency); more while the player runs
//   player    footprints on dirt paths (ring buffer, fading), a landing shockwave ring and a dust burst
//   night     slow glowing orbs over the water, twinkling stars (atmos draws none)
//   post      (high tier, one pass placed last, after the grade): depth of field while a board is read
//             (half-res depth render + depth-weighted half-res gaussian, only while reading), a short radial
//             blur during camera flights, faint lens flare ghosts, a streak and a glint when the sun is in view
//             and unoccluded, a lens's faint edge chromatic aberration and a light sensor grain (the speed lines
//             of the older anime look stay off in the realistic look)
//
// Draw calls: 4 on both tiers (points, ground decals, petals, shafts; the shafts hide at night). Particles:
// high ~2.6k, mid ~1.1k (fewer with reduced motion). update() allocates nothing; dispose() frees everything.
// Reduced motion: far fewer particles moving at a third of the speed, no speed lines, no flight blur.
//
//   const vfx = createVfx({ THREE, scene, camera, renderer, quality, reducedMotion, layout, ground });
//   if (vfx) { for (const p of vfx.passes) composer.addPass(p); }   // after the grade pass, as the last pass
//   loop: vfx?.update(dt, t, state);
//   vfx?.dispose();
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

const TAU = Math.PI * 2;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (x, a, b) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const ease = (cur, goal, dt, rate) => cur + (goal - cur) * (1 - Math.exp(-dt * rate));

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inPoly(x, z, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) ins = !ins;
  }
  return ins;
}
function segDist(px, pz, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = clamp01(((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1));
  return Math.hypot(px - a.x - t * dx, pz - a.z - t * dz);
}
function lineDist(px, pz, pts) {
  let d = Infinity;
  for (let i = 0; i + 1 < (pts?.length || 0); i++) d = Math.min(d, segDist(px, pz, pts[i], pts[i + 1]));
  return d;
}

/** Height field sampler like world.js's groundHeight: bilinear, nearest non-void sample across cliffs. */
function fieldSampler(G) {
  if (!G || !G.heights || !(G.cell > 0)) return () => 0;
  const H = G.heights;
  const at = (ix, iz) => (ix < 0 || iz < 0 || ix >= G.nx || iz >= G.nz ? Number.NaN : H[iz * G.nx + ix]);
  return (x, z) => {
    const fx = (x - G.x0) / G.cell;
    const fz = (z - G.z0) / G.cell;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const a = at(ix, iz);
    const b = at(ix + 1, iz);
    const c = at(ix, iz + 1);
    const d = at(ix + 1, iz + 1);
    if (a === a && b === b && c === c && d === d && Math.max(a, b, c, d) - Math.min(a, b, c, d) <= 0.35)
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
    const n = at(Math.round(fx), Math.round(fz));
    if (n === n) return n;
    for (const v of [a, b, c, d]) if (v === v) return v;
    return Number.NaN;
  };
}

/** 128x128 RGBA atlas, 2x2 cells of 64: (0,0) footprint, (1,0) leaf, (0,1) petal, (1,1) soft dot. R: shade, A: mask. */
function makeAtlas(THREE) {
  const N = 128;
  const C = 64;
  const data = new Uint8Array(N * N * 4);
  const sm = (e0, e1, x) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const cx = x >= C ? 1 : 0;
      const cy = y >= C ? 1 : 0;
      // cell-local -1..1 with a 3 px margin so cells never bleed into each other
      const u = (((x % C) + 0.5) / C) * 2 * 1.1 - 1.1;
      const v = (((y % C) + 0.5) / C) * 2 * 1.1 - 1.1;
      let a = 0;
      let r = 1;
      if (cx === 0 && cy === 0) {
        // a shoe sole: ball and heel, toe at +v
        const e1 = (u / 0.5) ** 2 + ((v - 0.3) / 0.62) ** 2;
        const e2 = (u / 0.38) ** 2 + ((v + 0.58) / 0.36) ** 2;
        const e = Math.min(e1, e2);
        a = 1 - sm(0.78, 1.0, e);
        r = 0.7 + 0.3 * (Math.sin(v * 22) > 0.2 ? 1 : 0) * sm(0.2, 0.6, 1 - e);
      } else if (cx === 1 && cy === 0) {
        // a leaf: pointed ends, a darker midrib, a little stem
        const w = 0.44 * Math.max(0, 1 - v * v) ** 0.8;
        a = 1 - sm(w - 0.07, w, Math.abs(u));
        if (v < -0.88 && v > -1.08 && Math.abs(u) < 0.04) a = 1;
        r = Math.abs(u) < 0.035 ? 0.55 : 0.8 + 0.2 * (1 - Math.abs(u) / Math.max(w, 1e-3));
      } else if (cx === 0 && cy === 1) {
        // a blossom petal: an oval with a notch at the tip, lighter at the base
        const e = (u / 0.55) ** 2 + ((v + 0.05) / 0.82) ** 2;
        const notch = Math.hypot(u, v - 0.92) < 0.2;
        a = notch ? 0 : 1 - sm(0.8, 1.0, e);
        r = 0.75 + 0.25 * sm(0.6, -0.8, v);
      } else {
        const d2 = u * u + v * v;
        a = Math.exp(-d2 * 3) * (1 - sm(0.8, 1.0, d2));
      }
      const i = (y * N + x) * 4;
      data[i] = Math.round(clamp01(r) * 255);
      data[i + 1] = data[i];
      data[i + 2] = data[i];
      data[i + 3] = Math.round(clamp01(a) * 255);
    }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// the fixed lanterns from scripts/gen-village.mjs (light centre height above the ground); the path lanterns are
// placed by the generator and are left to the world's bloom and glow sprites
const LANTERNS = [
  { x: -0.86, z: 15.7, h: 1.86, s: 0.55 }, // gate
  { x: 0.86, z: 15.7, h: 1.86, s: 0.55 },
  { x: -2.4, z: 15.4, h: 0.68 * 0.8, s: 0.45 }, // arrival stone lanterns
  { x: 2.3, z: 14.6, h: 0.68 * 0.7, s: 0.42 },
  { x: 11.6, z: 8.4, h: 0.68 * 0.7, s: 0.42 }, // garden
  { x: 15.2, z: 9.8, h: 1.39, s: 0.5 },
  { x: -1.9, z: 6.0, h: 0.68 * 0.9, s: 0.48 }, // square
  { x: 2.3, z: 6.2, h: 0.68 * 0.9, s: 0.48 },
  { x: -11.6, z: -8.4, h: 1.39, s: 0.5 }, // west ledge
  { x: 2.6, z: -13.8, h: 0.68 * 0.75, s: 0.44 }, // crown
];
// the blossom trees (grove centre + offset, size) from scripts/gen-village.mjs
const BLOSSOMS = [
  [-15.7, 4.1, 0.8],
  [-4.4, 15.8, 1.15],
  [4.6, 8.0, 1.05],
  [8.8, 15.0, 0.85],
  [-4.4, 5.2, 1.1],
  [14.6, -1.2, 0.85],
  [14.4, -7.8, 0.9],
  [-5.8, -15.0, 0.85],
  [-1.2, -14.6, 0.8],
];
// canopy gaps round the village square that light shafts fall through: [x, z, height above ground]
const SHAFTS = [
  [-6.0, -1.7, 2.9], // the old tree
  [-3.9, 5.6, 2.3], // the blossom by the square
  [2.6, -4.0, 2.5],
  [4.2, 5.0, 2.4],
  [-7.2, -3.2, 3.1],
  [0.9, -4.9, 2.3],
];
const SUN_DEFAULT = { x: 18, y: 9.5, z: -11 }; // world.js SUN_POS (normalised below)

const VS_FSQ = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
// fragment ending: `col` (linear), `a` and `addv` (1 = additive) are set; tone mapping and the output colour
// space (applied only when drawing to the screen, i.e. on phones) act on the colour before it is premultiplied
const OUT =
  'gl_FragColor = vec4(col, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\ngl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - addv));\n}';

export function createVfx({ THREE, scene, camera, renderer, quality = {}, reducedMotion = false, layout = {}, ground = null } = {}) {
  if (!THREE || !scene) return null;
  const art = quality.art || (quality.bloom ? 'high' : quality.outlines ? 'mid' : 'low');
  if (art !== 'high' && art !== 'mid') return null;
  const high = art === 'high';
  const rm = Boolean(reducedMotion);
  const density = rm ? 0.4 : 1;
  const timeScale = rm ? 0.33 : 1;
  const r = rng(20270101);
  const R = (a, b) => a + r() * (b - a);

  const gAt = typeof ground?.at === 'function' ? ground.at : fieldSampler(ground);
  const W = layout.WATER || {};
  const TIERS = layout.TIERS || [0, 1.5, 3, 4.5];
  const scratch = { x: 0, z: 0 };
  const tierAt =
    typeof layout.tierAt === 'function'
      ? (x, z) => {
          scratch.x = x;
          scratch.z = z;
          return layout.tierAt(scratch);
        }
      : (x, z) => {
          const g = gAt(x, z);
          return g === g ? g : 0;
        };
  const island = layout.ISLAND_OUTLINE || null;
  // off the island (the height field is void under water too, so the ground a metre to each side decides)
  const voidAt = (x, z) => {
    if (island) return !inPoly(x, z, island);
    const a = gAt(x + 1, z);
    const b = gAt(x - 1, z);
    const c = gAt(x, z + 1);
    const d = gAt(x, z - 1);
    return a !== a && b !== b && c !== c && d !== d;
  };

  const objects = [];
  const disposables = [];
  const atlas = makeAtlas(THREE);
  disposables.push(atlas);

  // ------------------------------------------------------------ shared, per-frame uniforms
  const U = {
    uTime: { value: 0 }, // particle loops (slowed with reduced motion)
    uClock: { value: 0 }, // event times (footprints, landings)
    uScale: { value: 600 }, // pixels per metre at 1 m
    uPR: { value: 1 },
    uNight: { value: 0 },
    uLit: { value: new THREE.Color(1, 0.95, 0.88) },
    uDust: { value: new THREE.Color(0.62, 0.52, 0.4) },
    uEarth: { value: new THREE.Color(0.12, 0.08, 0.05) },
    uWarm: { value: new THREE.Color(1.6, 0.9, 0.38) },
    uOrb: { value: new THREE.Color(0.55, 1.2, 1.0) },
    uSun: { value: new THREE.Vector3(SUN_DEFAULT.x, SUN_DEFAULT.y, SUN_DEFAULT.z).normalize() },
    uWind: { value: new THREE.Vector3(0.85, 0, 0.35).normalize() },
    uGust: { value: 1 },
    uShaftI: { value: 0 },
    uShaftCol: { value: new THREE.Color(1.0, 0.86, 0.62) },
    uAtlas: { value: atlas },
  };
  const premult = (m) => {
    m.transparent = true;
    m.depthWrite = false;
    m.premultipliedAlpha = true;
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.AddEquation;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
    return m;
  };
  const add = (o, kind, count, order) => {
    o.frustumCulled = false;
    o.renderOrder = order;
    o.userData.vfx = kind;
    o.userData.count = count;
    scene.add(o);
    objects.push(o);
    disposables.push(o.geometry, o.material);
    return o;
  };

  // ------------------------------------------------------------ water sources
  const stream = Array.isArray(W.stream) ? W.stream : [];
  const outlet = Array.isArray(W.outlet) ? W.outlet : [];
  /** where the stream drops over a terrace wall: lip point, downhill direction, top and foot heights */
  const cascades = [];
  for (let i = 0; i + 1 < stream.length; i++) {
    const a = stream[i];
    const b = stream[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(2, Math.ceil(L / 0.05));
    let prev = tierAt(a.x, a.z);
    for (let k = 1; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps;
      const z = a.z + ((b.z - a.z) * k) / steps;
      const y = tierAt(x, z);
      if (y < prev - 0.5) cascades.push({ x, z, ox: (b.x - a.x) / L, oz: (b.z - a.z) / L, hi: prev, lo: y });
      prev = y;
    }
  }
  /** the big fall: where the outlet leaves the island */
  let fall = null;
  for (let i = 0; i + 1 < outlet.length && !fall; i++) {
    const a = outlet[i];
    const b = outlet[i + 1];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(2, Math.ceil(L / 0.1));
    for (let k = 1; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps;
      const z = a.z + ((b.z - a.z) * k) / steps;
      if (voidAt(x, z)) {
        fall = { x: a.x + ((b.x - a.x) * (k - 1)) / steps, z: a.z + ((b.z - a.z) * (k - 1)) / steps, ox: (b.x - a.x) / L, oz: (b.z - a.z) / L, y: (TIERS[0] || 0) - 0.07 };
        break;
      }
    }
  }
  const pond = W.pond || null;
  const spring = W.spring || null;
  const wheel = W.wheel || null;

  // ------------------------------------------------------------ points: spray, drops, mist, dust, orbs, stars, halos
  const P = { pos: [], dir: [], seed: [], kind: [] };
  const SP = { pos: [], dir: [], seed: [], kind: [] }; // stars: their own object, drawn before the clouds
  const pushTo = (B, kind, x, y, z, dx, dy, dz) => {
    B.pos.push(x, y, z);
    B.dir.push(dx, dy, dz);
    B.seed.push(r(), r(), r(), r());
    B.kind.push(kind);
  };
  const pushP = (kind, x, y, z, dx, dy, dz) => pushTo(P, kind, x, y, z, dx, dy, dz);
  const n = (v) => Math.max(1, Math.round(v * density));
  for (const c of cascades) {
    const footX = c.x + c.ox * 0.32;
    const footZ = c.z + c.oz * 0.32;
    for (let i = 0; i < n(high ? 110 : 40); i++) pushP(0, footX + R(-0.2, 0.2), c.lo - 0.05, footZ + R(-0.2, 0.2), c.ox, c.oz, 0.9);
    for (let i = 0; i < n(high ? 80 : 30); i++) {
      const s = R(-0.26, 0.26);
      pushP(1, c.x + c.ox * 0.02 - c.oz * s, c.hi - 0.08, c.z + c.oz * 0.02 + c.ox * s, c.ox * 0.6, c.oz * 0.6, c.hi - c.lo);
    }
  }
  if (fall) {
    const px = -fall.oz;
    const pz = fall.ox;
    for (let i = 0; i < n(high ? 320 : 120); i++) {
      const s = R(-0.36, 0.36);
      pushP(1, fall.x + px * s, fall.y, fall.z + pz * s, fall.ox * 0.9, fall.oz * 0.9, R(10, 18));
    }
    for (let i = 0; i < n(high ? 60 : 20); i++) pushP(0, fall.x + fall.ox * 0.2 + px * R(-0.4, 0.4), fall.y - 0.1, fall.z + fall.oz * 0.2 + pz * R(-0.4, 0.4), fall.ox, fall.oz, 0.7);
    for (let i = 0; i < n(high ? 110 : 36); i++) {
      const d = R(2, 17);
      pushP(2, fall.x + fall.ox * (0.5 + d * 0.06) + px * R(-1.2, 1.2), fall.y - d, fall.z + fall.oz * (0.5 + d * 0.06) + pz * R(-1.2, 1.2), 0, 0, 0.6 + d * 0.06);
    }
  }
  if (wheel) for (let i = 0; i < n(high ? 50 : 20); i++) pushP(0, wheel.x + R(-0.3, 0.3), (TIERS[0] || 0) - 0.05, wheel.z + R(-0.3, 0.3), 1, 0, 0.6);
  if (spring && W.springRock) {
    const dx = spring.x - W.springRock.x;
    const dz = spring.z - W.springRock.z;
    const L = Math.hypot(dx, dz) || 1;
    const sx = W.springRock.x + (dx / L) * 0.72;
    const sz = W.springRock.z + (dz / L) * 0.72;
    for (let i = 0; i < n(high ? 24 : 10); i++) pushP(0, sx, (TIERS[3] ?? 4.5) - 0.08, sz, dx / L, dz / L, 0.35);
  }
  // landing dust: bursts of DUST particles in a ring buffer
  const DUST = 16;
  const NB = high ? 4 : 2;
  const dustStart = P.kind.length;
  for (let i = 0; i < NB * DUST; i++) pushP(3, 0, -999, 0, 0, 0, -99);
  // night orbs over the water
  const orbAt = [];
  if (pond) orbAt.push([pond.x, pond.z, pond.r + 1.2, (TIERS[0] || 0) - 0.05]);
  if (spring) orbAt.push([spring.x, spring.z, spring.r + 0.8, (TIERS[3] ?? 4.5) - 0.05]);
  for (let i = 0; i < stream.length; i += 3) orbAt.push([stream[i].x, stream[i].z, 0.8, tierAt(stream[i].x, stream[i].z) - 0.05]);
  if (orbAt.length)
    for (let i = 0; i < n(high ? 48 : 20); i++) {
      const o = orbAt[i % orbAt.length];
      const a = R(0, TAU);
      const d = Math.sqrt(r()) * o[2];
      pushP(4, o[0] + Math.cos(a) * d, o[3] + R(0.25, 1.1), o[1] + Math.sin(a) * d, 0, 0, 0);
    }
  // stars on the upper sky, drawn round the camera
  for (let i = 0; i < n(high ? 520 : 240); i++) {
    const y = R(0.04, 1);
    const a = R(0, TAU);
    const h = Math.sqrt(1 - y * y);
    pushTo(SP, 5, 0, 0, 0, Math.cos(a) * h, y, Math.sin(a) * h);
  }
  if (high)
    for (const l of Array.isArray(layout.LANTERNS) ? layout.LANTERNS : LANTERNS) {
      const g = gAt(l.x, l.z);
      if (g === g) pushP(6, l.x, g + (l.h ?? 1), l.z, 0, 0, l.s ?? 0.5);
    }
  const nPoints = P.kind.length;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new THREE.Float32BufferAttribute(P.pos, 3);
  const pDir = new THREE.Float32BufferAttribute(P.dir, 3);
  pGeo.setAttribute('position', pPos);
  pGeo.setAttribute('aDir', pDir);
  pGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(P.seed, 4));
  pGeo.setAttribute('aKind', new THREE.Float32BufferAttribute(P.kind, 1));
  pPos.setUsage(THREE.DynamicDrawUsage);
  pDir.setUsage(THREE.DynamicDrawUsage);
  const pMat = premult(
    new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uClock: U.uClock, uScale: U.uScale, uPR: U.uPR, uNight: U.uNight, uLit: U.uLit, uDust: U.uDust, uWarm: U.uWarm, uOrb: U.uOrb },
      vertexShader: /* glsl */ `
attribute vec3 aDir; attribute vec4 aSeed; attribute float aKind;
uniform float uTime, uClock, uScale, uPR, uNight; uniform vec3 uLit, uDust, uWarm, uOrb;
varying vec4 vC; varying float vAdd, vSharp;
void main(){
  vec3 p = position; float size = 0.0; float a = 0.0; vec3 col = uLit; vAdd = 0.0; vSharp = 2.5;
  float k = aKind; float screenPx = 0.0;
  if (k < 0.5) { // spray puff: rises and spreads from a foot of falling water
    float life = fract(uTime * (0.35 + 0.35 * aSeed.x) + aSeed.y);
    float ang = aSeed.z * 6.2832;
    float rr = (0.08 + 0.6 * life) * aDir.z * (0.35 + 0.65 * aSeed.w);
    p += vec3(cos(ang) * rr + aDir.x * life * 0.4, (0.04 + life * (0.25 + 0.45 * aSeed.w)) * aDir.z, sin(ang) * rr + aDir.y * life * 0.4);
    size = (0.1 + 0.5 * life) * (0.6 + 0.7 * aSeed.x) * aDir.z;
    a = 0.2 * smoothstep(0.0, 0.12, life) * (1.0 - life);
    col = uLit * 1.15;
  } else if (k < 1.5) { // drop: leaves a lip and falls in a gravity arc, spreading as it goes
    float H = aDir.z; float T = sqrt(2.0 * H / 9.8) + 0.05;
    float life = fract(uTime / T * (0.8 + 0.4 * aSeed.x) + aSeed.y);
    float t = life * T;
    float spread = (aSeed.w - 0.5) * t * 0.45 * min(H, 6.0) / 6.0;
    p += vec3(aDir.x * t * (0.7 + 0.6 * aSeed.z) - aDir.y * spread, -4.9 * t * t, aDir.y * t * (0.7 + 0.6 * aSeed.z) + aDir.x * spread);
    size = (0.025 + 0.035 * aSeed.w) * (1.0 + min(H, 16.0) * 0.06 * life);
    a = 0.55 * smoothstep(0.0, 0.05, life) * (1.0 - smoothstep(0.85, 1.0, life));
    col = uLit * 1.6; vSharp = 1.2;
  } else if (k < 2.5) { // slow mist puff below the big fall
    float life = fract(uTime * (0.06 + 0.05 * aSeed.x) + aSeed.y);
    p += vec3((aSeed.z - 0.5) * 2.0 * life, life * 1.2, (aSeed.w - 0.5) * 2.0 * life);
    size = (1.2 + 1.8 * life) * aDir.z;
    a = 0.1 * sin(3.1416 * life);
    vSharp = 1.6;
  } else if (k < 3.5) { // landing dust (aDir.z: start time)
    float age = uClock - aDir.z;
    if (age >= 0.0 && age < 1.1) {
      float u = age / 1.1; float e = 1.0 - exp(-age * 5.0);
      p += vec3(aDir.x * e, 0.05 + 0.25 * e * aSeed.z, aDir.y * e);
      size = (0.12 + 0.35 * u) * (0.7 + 0.6 * aSeed.w);
      a = 0.35 * (1.0 - u) * smoothstep(0.0, 0.05, age);
      col = uDust;
    }
  } else if (k < 4.5) { // night orb drifting over the water
    float t = uTime * (0.08 + 0.06 * aSeed.x) + aSeed.y * 6.2832;
    p += vec3(sin(t) * 0.9 + sin(t * 2.3) * 0.3, sin(t * 1.7 + aSeed.z * 6.0) * 0.25, cos(t * 0.8) * 0.9);
    size = 0.07 + 0.06 * aSeed.w;
    float pulse = 0.55 + 0.45 * sin(uTime * (0.9 + aSeed.z) + aSeed.w * 20.0);
    a = smoothstep(0.3, 0.9, uNight) * pulse; col = uOrb; vAdd = 1.0; vSharp = 3.0;
  } else if (k < 5.5) { // star, inside the sky dome round the camera
    p = cameraPosition + aDir * 170.0;
    float tw = 0.55 + 0.45 * sin(uTime * (1.3 + 3.0 * aSeed.x) + aSeed.y * 40.0);
    a = smoothstep(0.55, 0.95, uNight) * tw * (0.35 + 0.65 * aSeed.z) * smoothstep(0.02, 0.2, aDir.y);
    col = vec3(0.85, 0.9, 1.0) * 2.2; vAdd = 1.0; vSharp = 5.0; screenPx = (1.0 + 1.6 * aSeed.w) * uPR;
  } else { // lantern halo with flicker
    float fl = 0.82 + 0.1 * sin(uTime * 11.0 + aSeed.x * 30.0) + 0.08 * sin(uTime * 23.0 + aSeed.y * 17.0);
    a = smoothstep(0.35, 0.9, uNight) * fl * 0.5;
    size = aDir.z * (0.95 + 0.1 * fl);
    col = uWarm; vAdd = 1.0; vSharp = 3.5;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  if (k > 5.5) mv.xyz += normalize(-mv.xyz) * 0.45; // in front of the lantern body
  gl_Position = projectionMatrix * mv;
  float px = screenPx > 0.0 ? screenPx : size * uScale / max(-mv.z, 0.05);
  if (screenPx <= 0.0) a *= smoothstep(0.25, 0.8, -mv.z) * (1.0 - smoothstep(55.0, 90.0, -mv.z));
  if (px < 1.0) { a *= px; px = 1.0; }
  if (a < 0.002) { px = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
  gl_PointSize = min(px, 256.0);
  vC = vec4(col, a);
}`,
      fragmentShader: /* glsl */ `
varying vec4 vC; varying float vAdd, vSharp;
void main(){
  vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  float a = vC.a * exp(-r2 * vSharp) * (1.0 - r2);
  vec3 col = vC.rgb; float addv = vAdd;
${OUT}`,
    }),
  );
  add(new THREE.Points(pGeo, pMat), 'points', nPoints, 5);
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(SP.pos, 3));
  starGeo.setAttribute('aDir', new THREE.Float32BufferAttribute(SP.dir, 3));
  starGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(SP.seed, 4));
  starGeo.setAttribute('aKind', new THREE.Float32BufferAttribute(SP.kind, 1));
  const stars = add(new THREE.Points(starGeo, pMat), 'stars', SP.kind.length, -1);
  disposables.pop(); // the material is shared with the points

  // ------------------------------------------------------------ ground decals: footprints, rings, ripples, floating leaves, caustics
  const NF = high ? 32 : 20;
  const NR = 2;
  const ripples = [];
  for (const c of cascades) for (let i = 0; i < 3; i++) ripples.push([c.x + c.ox * 0.34 + R(-0.12, 0.12), c.lo - 0.05, c.z + c.oz * 0.34 + R(-0.12, 0.12), R(0.55, 0.8)]);
  if (pond && stream.length) {
    const e = stream[stream.length - 1];
    for (let i = 0; i < 2; i++) ripples.push([e.x + R(-0.15, 0.15), (TIERS[0] || 0) - 0.06, e.z + R(-0.15, 0.15), R(0.6, 0.9)]);
  }
  if (wheel) for (let i = 0; i < 2; i++) ripples.push([wheel.x + R(-0.25, 0.25), (TIERS[0] || 0) - 0.06, wheel.z + R(-0.2, 0.2), R(0.7, 1.0)]);
  if (spring) ripples.push([spring.x, (TIERS[3] ?? 4.5) - 0.06, spring.z, 0.5]);
  const NS = ripples.length;
  const NLs = stream.length > 1 ? n(high ? 20 : 10) : 0; // down the stream
  const NLp = pond ? n(high ? 6 : 4) : 0; // circling in the pond
  const NL = NLs + NLp;
  const caustics = [];
  if (pond) caustics.push([pond.x, (TIERS[0] || 0) - 0.055, pond.z, pond.r * 2.05]);
  if (spring) caustics.push([spring.x, (TIERS[3] ?? 4.5) - 0.055, spring.z, spring.r * 2.05]);
  const NC = caustics.length;
  const ND = NF + NR + NS + NL + NC;
  const iA = new Float32Array(ND * 4); // x, y, z, size
  const iB = new Float32Array(ND * 4); // rotation, kind, start time, life
  const iC = new Float32Array(ND * 4); // kind params
  const setD = (i, x, y, z, s, rot, kind, t0, life, c0, c1, c2, c3) => {
    iA[i * 4] = x;
    iA[i * 4 + 1] = y;
    iA[i * 4 + 2] = z;
    iA[i * 4 + 3] = s;
    iB[i * 4] = rot;
    iB[i * 4 + 1] = kind;
    iB[i * 4 + 2] = t0;
    iB[i * 4 + 3] = life;
    iC[i * 4] = c0;
    iC[i * 4 + 1] = c1;
    iC[i * 4 + 2] = c2;
    iC[i * 4 + 3] = c3;
  };
  for (let i = 0; i < NF; i++) setD(i, 0, -999, 0, 0.27, 0, 0, -99, 6, 1, 0, 0, 0);
  for (let i = 0; i < NR; i++) setD(NF + i, 0, -999, 0, 1.5, 0, 1, -99, 0.55, 1, 0, 0, 0);
  ripples.forEach((q, i) => setD(NF + NR + i, q[0], q[1], q[2], q[3], 0, 2, 0, 1, R(0.55, 0.85), 0.16, r(), 0));
  const L0 = NF + NR + NS;
  // leaves down the stream: s (m along the path), speed, spin; in the pond: angle, radius, angular speed
  const path = [...stream, ...outlet.filter((p) => !voidAt(p.x, p.z))];
  if (fall) path.push({ x: fall.x, z: fall.z });
  const cum = new Float32Array(Math.max(1, path.length));
  for (let i = 1; i < path.length; i++) cum[i] = cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
  const pathLen = path.length > 1 ? cum[path.length - 1] : 0;
  const leafS = new Float32Array(NL);
  const leafV = new Float32Array(NL);
  const leafSpin = new Float32Array(NL);
  const leafRot = new Float32Array(NL);
  for (let i = 0; i < NL; i++) {
    leafS[i] = i < NLs ? R(0, pathLen) : R(0, TAU);
    leafV[i] = i < NLs ? R(0.16, 0.28) : R(0.04, 0.09) * (r() < 0.5 ? -1 : 1);
    leafSpin[i] = R(-0.6, 0.6);
    leafRot[i] = R(0, TAU);
    const petal = r() < 0.45 ? 1 : 0;
    setD(L0 + i, 0, -999, 0, petal ? R(0.06, 0.08) : R(0.08, 0.12), 0, 3, 0, 0, 1, 0, petal, r());
    if (i >= NLs) iC[(L0 + i) * 4] = R(0.3, 0.95) * (pond ? pond.r : 1); // pond radius
  }
  caustics.forEach((q, i) => setD(L0 + NL + i, q[0], q[1], q[2], q[3], 0, 4, 0, 1, 1, 0.2, 0, 0)); // faint: seen through the water
  const dBase = new THREE.PlaneGeometry(1, 1);
  dBase.rotateX(-Math.PI / 2);
  const dGeo = new THREE.InstancedBufferGeometry();
  dGeo.index = dBase.index;
  dGeo.setAttribute('position', dBase.getAttribute('position'));
  dGeo.setAttribute('uv', dBase.getAttribute('uv'));
  disposables.push(dBase);
  const aA = new THREE.InstancedBufferAttribute(iA, 4).setUsage(THREE.DynamicDrawUsage);
  const aB = new THREE.InstancedBufferAttribute(iB, 4).setUsage(THREE.DynamicDrawUsage);
  const aC = new THREE.InstancedBufferAttribute(iC, 4).setUsage(THREE.DynamicDrawUsage);
  dGeo.setAttribute('iA', aA);
  dGeo.setAttribute('iB', aB);
  dGeo.setAttribute('iC', aC);
  dGeo.instanceCount = ND;
  const dMat = premult(
    new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uClock: U.uClock, uNight: U.uNight, uLit: U.uLit, uDust: U.uDust, uEarth: U.uEarth, uAtlas: U.uAtlas },
      vertexShader: /* glsl */ `
attribute vec4 iA, iB, iC; uniform float uTime, uClock;
varying vec2 vUv; varying float vK, vU, vA; varying vec4 vC2; varying vec3 vW;
void main(){
  float k = iB.y; float s = iA.w; float a = 1.0; vU = 0.0;
  if (k < 0.5) { float u = (uClock - iB.z) / iB.w; a = (u < 0.0 || u > 1.0) ? 0.0 : (1.0 - smoothstep(0.55, 1.0, u)) * 0.5; }
  else if (k < 1.5) { float u = (uClock - iB.z) / iB.w; vU = u; s *= 0.3 + 1.1 * sqrt(clamp(u, 0.0, 1.0)); a = (u < 0.0 || u > 1.0) ? 0.0 : (1.0 - u) * iC.y; }
  else if (k < 2.5) { float u = fract(uTime * iC.x + iC.z); vU = u; s *= 0.25 + 0.9 * u; a = (1.0 - u) * iC.y; }
  else a = iC.y;
  vA = a; vK = k; vC2 = iC; vUv = uv;
  if (a < 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float c = cos(iB.x), sn = sin(iB.x);
  vec2 lp = position.xz * s; if (k < 0.5) lp.x *= iC.x;
  vec3 wp = vec3(iA.x + lp.x * c - lp.y * sn, iA.y, iA.z + lp.x * sn + lp.y * c);
  vW = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D uAtlas; uniform float uTime, uNight; uniform vec3 uLit, uDust, uEarth;
varying vec2 vUv; varying float vK, vU, vA; varying vec4 vC2; varying vec3 vW;
void main(){
  float k = vK; vec3 col = uLit; float a = vA; float addv = 0.0;
  vec2 q = vUv * 2.0 - 1.0; float r = length(q);
  if (k < 0.5) { vec4 t = texture2D(uAtlas, vUv * 0.5); a *= t.a; col = uEarth * (0.6 + 0.4 * t.r); }
  else if (k < 1.5) { a *= smoothstep(0.5, 0.82, r) * (1.0 - smoothstep(0.82, 1.0, r)); col = uDust; }
  else if (k < 2.5) { float w = 0.05 + 0.1 * (1.0 - vU); a *= 1.0 - smoothstep(0.0, w, abs(r - 0.8)); addv = 1.0; }
  else if (k < 3.5) {
    vec2 cell = vC2.z > 0.5 ? vec2(0.0, 0.5) : vec2(0.5, 0.0);
    vec4 t = texture2D(uAtlas, cell + vUv * 0.5); a *= t.a;
    vec3 base = vC2.z > 0.5 ? vec3(1.0, 0.6, 0.72) : mix(vec3(0.3, 0.48, 0.1), vec3(0.85, 0.6, 0.16), vC2.w);
    col = base * (0.55 + 0.45 * t.r) * uLit * 0.75;
  } else {
    vec2 p = vW.xz * 2.4; float t = uTime * 0.55;
    for (int i = 0; i < 3; i++) p += vec2(sin(p.y * 1.3 + t), cos(p.x * 1.1 - t * 0.9)) * 0.6;
    float v = pow(1.0 - abs(sin(p.x) * sin(p.y)), 6.0);
    a *= v * (1.0 - smoothstep(0.72, 1.0, r)) * (1.0 - 0.75 * uNight);
    col = uLit * 0.55; addv = 1.0;
  }
  if (a < 0.003) discard;
${OUT}`,
    }),
  );
  dMat.polygonOffset = true;
  dMat.polygonOffsetFactor = -2;
  dMat.polygonOffsetUnits = -2;
  const decals = add(new THREE.Mesh(dGeo, dMat), 'decals', ND, 1);

  // ------------------------------------------------------------ falling petals round the blossom trees
  const trees = [];
  for (const [x, z, s] of Array.isArray(layout.BLOSSOMS) ? layout.BLOSSOMS : BLOSSOMS) {
    const g = gAt(x, z);
    if (g === g) trees.push([x, g, z, s]);
  }
  const perTree = n(high ? 30 : 12);
  const baseCount = trees.length * perTree;
  const extraCount = rm ? 0 : Math.round(baseCount * 0.6);
  const NP = baseCount + extraCount;
  const anchor = new Float32Array(Math.max(1, NP) * 4);
  const pSeed = new Float32Array(Math.max(1, NP) * 4);
  for (let i = 0; i < NP; i++) {
    const t = trees[i % Math.max(1, trees.length)] || [0, 0, 0, 1];
    anchor.set([t[0], t[1], t[2], t[3]], i * 4);
    pSeed.set([r(), r(), r(), r()], i * 4);
  }
  const petBase = new THREE.PlaneGeometry(1, 0.75);
  const petGeo = new THREE.InstancedBufferGeometry();
  petGeo.index = petBase.index;
  petGeo.setAttribute('position', petBase.getAttribute('position'));
  petGeo.setAttribute('uv', petBase.getAttribute('uv'));
  petGeo.setAttribute('aAnchor', new THREE.InstancedBufferAttribute(anchor, 4));
  petGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(pSeed, 4));
  petGeo.instanceCount = baseCount;
  disposables.push(petBase);
  const petMat = premult(
    new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uLit: U.uLit, uSun: U.uSun, uWind: U.uWind, uGust: U.uGust, uNight: U.uNight, uAtlas: U.uAtlas },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
attribute vec4 aAnchor, aSeed; uniform float uTime, uGust; uniform vec3 uWind;
varying vec2 vUv; varying float vA, vL; varying vec3 vN, vW;
vec3 rot(vec3 v, vec3 ax, float a){ float c = cos(a), s = sin(a); return v * c + cross(ax, v) * s + ax * dot(ax, v) * (1.0 - c); }
void main(){
  float sc = aAnchor.w;
  float h0 = (1.5 + aSeed.z * 1.0) * sc;           // from the lower to the upper canopy
  float fallT = h0 / (0.32 + 0.2 * aSeed.x);       // seconds to the ground
  float life = fract(uTime / fallT + aSeed.y);
  float tt = life * fallT;
  float ang = aSeed.w * 6.2832; float rad = sqrt(aSeed.z) * 1.1 * sc;
  vec3 p = vec3(aAnchor.x + cos(ang) * rad, aAnchor.y + h0 * (1.0 - life), aAnchor.z + sin(ang) * rad);
  p.xz += uWind.xz * tt * (0.22 + 0.2 * aSeed.x) * uGust;
  // pseudo-curl drift: the curl of psi = sin(x + t) sin(0.9 z - 0.8 t) (divergence-free in xz)
  float t2 = uTime * 0.6 + aSeed.y * 6.0; vec2 cp = p.xz * 0.9;
  p.xz += vec2(0.9 * sin(cp.x + t2) * cos(cp.y * 0.9 - t2 * 0.8), -cos(cp.x + t2) * sin(cp.y * 0.9 - t2 * 0.8)) * 0.35;
  p.y += sin(tt * 3.0 + aSeed.x * 9.0) * 0.05;
  vec3 ax = normalize(vec3(aSeed.x - 0.5, 0.6, aSeed.w - 0.5));
  float spin = tt * (2.0 + 3.0 * aSeed.z) + aSeed.y * 6.2832;
  vec3 lp = rot(vec3(position.xy * (0.055 + 0.025 * aSeed.w), 0.0), ax, spin);
  vN = rot(vec3(0.0, 0.0, 1.0), ax, spin);
  vec3 wp = p + lp; vW = wp;
  vA = smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.9, 1.0, life));
  vL = aSeed.x;
  vUv = uv;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vA *= 1.0 - smoothstep(30.0, 45.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D uAtlas; uniform vec3 uLit, uSun; uniform float uNight;
varying vec2 vUv; varying float vA, vL; varying vec3 vN, vW;
void main(){
  vec4 t = texture2D(uAtlas, vec2(0.0, 0.5) + vUv * 0.5);
  float a = vA * t.a;
  if (a < 0.01) discard;
  vec3 V = normalize(cameraPosition - vW);
  float nl = abs(dot(normalize(vN), uSun));
  float trans = pow(max(dot(-V, uSun), 0.0), 4.0) * 0.6; // backlit petals glow
  vec3 base = mix(vec3(1.0, 0.62, 0.74), vec3(1.0, 0.86, 0.9), vL) * (0.6 + 0.4 * t.r);
  vec3 col = base * uLit * (0.45 + 0.55 * nl + trans) * (1.0 - 0.5 * uNight); float addv = 0.0;
${OUT}`,
    }),
  );
  const petals = add(new THREE.Mesh(petGeo, petMat), 'petals', NP, 4);

  // ------------------------------------------------------------ light shafts through the canopies
  const shaftList = (high ? SHAFTS : SHAFTS.slice(0, 3)).filter(([x, z]) => gAt(x, z) === gAt(x, z));
  const SEG = 10;
  const sTop = [];
  const sLoc = [];
  const sRad = [];
  const sIdx = [];
  shaftList.forEach(([x, z, h], k) => {
    const g = gAt(x, z);
    const seed = r();
    const rTop = R(0.25, 0.38);
    const rBot = rTop * R(1.8, 2.4);
    const v0 = sTop.length / 4;
    for (let ring = 0; ring < 2; ring++)
      for (let i = 0; i < SEG; i++) {
        sTop.push(x, g + h, z, g);
        sLoc.push((i / SEG) * TAU, ring, seed + k);
        sRad.push(rTop, rBot);
      }
    for (let i = 0; i < SEG; i++) {
      const a = v0 + i;
      const b = v0 + ((i + 1) % SEG);
      sIdx.push(a, b, a + SEG, b, b + SEG, a + SEG);
    }
  });
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('aTop', new THREE.Float32BufferAttribute(sTop, 4));
  sGeo.setAttribute('aLoc', new THREE.Float32BufferAttribute(sLoc, 3));
  sGeo.setAttribute('aRad', new THREE.Float32BufferAttribute(sRad, 2));
  sGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((sTop.length / 4) * 3), 3));
  sGeo.setIndex(sIdx);
  const sMat = new THREE.ShaderMaterial({
    uniforms: { uSun: U.uSun, uTime: U.uTime, uI: U.uShaftI, uCol: U.uShaftCol },
    vertexShader: /* glsl */ `
attribute vec4 aTop; attribute vec3 aLoc; attribute vec2 aRad; uniform vec3 uSun;
varying vec3 vN, vW; varying float vAlong, vSeed;
void main(){
  vec3 ax = -uSun;                                           // down the light
  float L = clamp((aTop.y - aTop.w) / max(uSun.y, 0.15), 1.5, 9.0);
  vec3 up = abs(ax.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 u = normalize(cross(ax, up)); vec3 v = cross(ax, u);
  vec3 n = cos(aLoc.x) * u + sin(aLoc.x) * v;
  vec3 wp = aTop.xyz + ax * L * aLoc.y * 1.05 + n * mix(aRad.x, aRad.y, aLoc.y);
  vN = n; vW = wp; vAlong = aLoc.y; vSeed = aLoc.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform float uTime, uI; uniform vec3 uCol;
varying vec3 vN, vW; varying float vAlong, vSeed;
void main(){
  vec3 V = cameraPosition - vW; float dv = length(V); V /= dv;
  float fres = pow(abs(dot(normalize(vN), V)), 1.6);
  // faded into the canopy and onto the ground (where a soft-particle depth fade would cut it)
  float ends = smoothstep(0.0, 0.28, vAlong) * (1.0 - smoothstep(0.62, 0.98, vAlong));
  float bands = 0.72 + 0.28 * sin(vAlong * 13.0 - uTime * 0.5 + vSeed * 7.0) * sin(vAlong * 5.0 + uTime * 0.23 + vSeed);
  float near = smoothstep(0.8, 3.0, dv);
  float a = uI * fres * ends * bands * near * 0.16; vec3 col = uCol; float addv = 1.0;
${OUT}`,
  });
  premult(sMat);
  const shafts = shaftList.length ? add(new THREE.Mesh(sGeo, sMat), 'shafts', shaftList.length, 6) : null;
  if (!shafts) disposables.push(sGeo, sMat);

  // ------------------------------------------------------------ cinematic post (high tier, one pass)
  const passes = [];
  let cinema = null;
  if (high && quality.bloom && renderer) cinema = makeCinemaPass(THREE, scene, camera);
  if (cinema) passes.push(cinema.pass);

  // ------------------------------------------------------------ per-frame state (allocated once)
  const sunDir = new THREE.Vector3(SUN_DEFAULT.x, SUN_DEFAULT.y, SUN_DEFAULT.z).normalize();
  const glowDir = sunDir.clone();
  const tmpV = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const size2 = new THREE.Vector2();
  const C_DAY = new THREE.Color(1.15, 1.08, 0.98);
  const C_GOLD = new THREE.Color(1.2, 0.86, 0.6);
  const C_NIGHT = new THREE.Color(0.32, 0.4, 0.66);
  const S_DAY = new THREE.Color(1.0, 0.9, 0.7);
  const S_GOLD = new THREE.Color(1.0, 0.66, 0.36);
  const D_DAY = new THREE.Color(0.62, 0.52, 0.4);
  const D_NIGHT = new THREE.Color(0.2, 0.22, 0.3);
  const foot = { x: 0, z: 0, has: false, travelled: 0, side: 1, dx: 0, dz: -1, next: 0 };
  let ringNext = 0;
  let burstNext = 0;
  let boost = 0;
  let wasAir = false;
  let disposed = false;

  const onDirt = (x, z) => {
    for (const s of layout.STAIRS || []) if (segDist(x, z, s.a, s.b) < s.width / 2 + 0.1) return false;
    const pc = layout.PLAZA_CENTER;
    if (pc && Math.hypot(x - pc.x, z - pc.z) < (layout.PLAZA_RADIUS || 0)) return false;
    if (lineDist(x, z, stream) < 0.7 || lineDist(x, z, outlet) < 0.8) return false; // bridges and banks
    for (const p of layout.PATHS || []) if (lineDist(x, z, p.points) < p.width / 2) return true;
    return false;
  };
  function stepFootprint(px, pz, t) {
    const side = foot.side;
    foot.side = -side;
    const lx = px + foot.dz * -side * 0.1; // the foot's side: perpendicular to the walk
    const lz = pz + foot.dx * side * 0.1;
    if (!onDirt(lx, lz)) return;
    const gy = gAt(lx, lz);
    if (gy !== gy) return;
    const i = foot.next;
    foot.next = (foot.next + 1) % NF;
    setD(i, lx, gy + 0.025, lz, 0.27, Math.atan2(foot.dx, -foot.dz), 0, t, high ? 7 : 5, side, 0, 0, 0);
  }
  function land(px, py, pz, hard, t) {
    const gy = gAt(px, pz);
    const y = gy === gy ? gy : py;
    setD(NF + ringNext, px, y + 0.03, pz, 1.1 + 1.2 * hard, 0, 1, t, 0.55, 1, 0.55 * hard, 0, 0);
    ringNext = (ringNext + 1) % NR;
    const b = burstNext;
    burstNext = (burstNext + 1) % NB;
    const o = dustStart + b * DUST;
    const pa = pPos.array;
    const da = pDir.array;
    for (let i = 0; i < DUST; i++) {
      const a = (i / DUST) * TAU + b;
      const d = (0.45 + 0.5 * ((i * 7) % 5) * 0.25) * (0.6 + 0.7 * hard);
      pa[(o + i) * 3] = px;
      pa[(o + i) * 3 + 1] = y + 0.02;
      pa[(o + i) * 3 + 2] = pz;
      da[(o + i) * 3] = Math.cos(a) * d;
      da[(o + i) * 3 + 1] = Math.sin(a) * d;
      da[(o + i) * 3 + 2] = t;
    }
    pPos.clearUpdateRanges();
    pPos.addUpdateRange(o * 3, DUST * 3);
    pPos.needsUpdate = true;
    pDir.clearUpdateRanges();
    pDir.addUpdateRange(o * 3, DUST * 3);
    pDir.needsUpdate = true;
  }
  function moveLeaves(dt) {
    const y0 = (TIERS[0] || 0) - 0.06;
    for (let i = 0; i < NL; i++) {
      const j = L0 + i;
      leafRot[i] += leafSpin[i] * dt;
      let x;
      let z;
      let y;
      let alpha;
      if (i < NLs) {
        leafS[i] += leafV[i] * dt;
        if (leafS[i] > pathLen) leafS[i] -= pathLen;
        const s = leafS[i];
        let k = 1;
        while (k < path.length - 1 && cum[k] < s) k++;
        const a = path[k - 1];
        const b = path[k];
        const u = clamp01((s - cum[k - 1]) / Math.max(1e-4, cum[k] - cum[k - 1]));
        x = a.x + (b.x - a.x) * u;
        z = a.z + (b.z - a.z) * u;
        // a little weave across the stream
        const w = Math.sin(s * 2.1 + i * 1.7) * 0.1;
        const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        x += (-(b.z - a.z) / L) * w;
        z += ((b.x - a.x) / L) * w;
        y = tierAt(x, z) - 0.06;
        alpha = smoothstep(s, 0, 0.6) * (1 - smoothstep(s, pathLen - 0.8, pathLen));
        for (let c = 0; c < cascades.length; c++) alpha *= smoothstep(Math.hypot(x - cascades[c].x, z - cascades[c].z), 0.15, 0.45);
        if (wheel) alpha *= smoothstep(Math.hypot(x - wheel.x, z - wheel.z), 0.5, 1.0);
      } else {
        leafS[i] += leafV[i] * dt;
        const rr = iC[j * 4];
        x = pond.x + Math.cos(leafS[i]) * rr;
        z = pond.z + Math.sin(leafS[i]) * rr;
        y = y0;
        alpha = 1;
      }
      iA[j * 4] = x;
      iA[j * 4 + 1] = y;
      iA[j * 4 + 2] = z;
      iB[j * 4] = leafRot[i];
      iC[j * 4 + 1] = alpha;
    }
  }

  function update(dt, t, st) {
    if (disposed) return;
    const s = st || {};
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    t = Number.isFinite(t) ? t : 0;
    const cam = s.camera || camera;
    const night = clamp01(Number.isFinite(s.night) ? s.night : 0);
    const gold = clamp01(Number.isFinite(s.gold) ? s.gold : 1 - Math.abs(night - 0.5) * 2.2);
    if (s.sunDir && Number.isFinite(s.sunDir.x)) sunDir.set(s.sunDir.x, s.sunDir.y, s.sunDir.z).normalize();
    if (s.glowDir && Number.isFinite(s.glowDir.x)) glowDir.set(s.glowDir.x, s.glowDir.y, s.glowDir.z).normalize();
    else glowDir.copy(sunDir);

    U.uTime.value = t * timeScale;
    U.uClock.value = t;
    U.uNight.value = night;
    U.uSun.value.copy(sunDir);
    U.uLit.value.lerpColors(C_DAY, C_GOLD, gold).lerp(C_NIGHT, night);
    U.uDust.value.lerpColors(D_DAY, D_NIGHT, night);
    U.uShaftCol.value.lerpColors(S_DAY, S_GOLD, gold);
    const day = (1 - night) * (1 - night);
    U.uShaftI.value = day * (0.75 + 0.55 * gold) * smoothstep(sunDir.y, 0.03, 0.15);
    if (shafts) shafts.visible = U.uShaftI.value > 0.003;
    stars.visible = night > 0.5; // stars only from the late dusk on: no draw call by day
    U.uGust.value = 0.8 + 0.4 * Math.sin(t * 0.21) * Math.sin(t * 0.13 + 1.3);
    // point sizes in metres: drawing-buffer pixels per metre at 1 m
    if (renderer) {
      let h = 0;
      if (typeof renderer.getDrawingBufferSize === 'function') h = renderer.getDrawingBufferSize(size2).y;
      else if (renderer.domElement) h = renderer.domElement.height;
      if (h > 0 && cam?.isPerspectiveCamera) U.uScale.value = h / (2 * Math.tan((cam.fov * Math.PI) / 360));
      U.uPR.value = typeof renderer.getPixelRatio === 'function' ? renderer.getPixelRatio() : 1;
    }

    // petals: more while the player runs
    const speed = Number.isFinite(s.speed) ? s.speed : 0;
    const runK = s.running ? clamp01((speed - 2.5) / 3.5) : 0;
    boost = ease(boost, runK, dt, 2);
    petGeo.instanceCount = baseCount + Math.round(extraCount * boost);

    // player: footprints on dirt, a landing ring and dust
    const p = s.player;
    const air = Boolean(s.air);
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
      if (!foot.has) {
        foot.x = p.x;
        foot.z = p.z;
        foot.has = true;
      }
      const dx = p.x - foot.x;
      const dz = p.z - foot.z;
      const d = Math.hypot(dx, dz);
      foot.x = p.x;
      foot.z = p.z;
      if (d > 2) foot.travelled = 0; // a teleport (flight, respawn)
      else if (!air && d > 1e-4) {
        foot.dx = dx / d;
        foot.dz = dz / d;
        foot.travelled += d;
        const stride = s.running || speed > 3.5 ? 0.78 : 0.5;
        if (foot.travelled >= stride) {
          foot.travelled -= stride;
          if (foot.travelled > stride) foot.travelled = 0;
          stepFootprint(p.x, p.z, t);
        }
      }
      // state.landed (true, or a hardness 0..1) marks the landing frame; without it, the end of air time does
      const landed = s.landed === undefined ? wasAir && !air : s.landed === true || (typeof s.landed === 'number' && s.landed > 0);
      if (landed) land(p.x, Number.isFinite(p.y) ? p.y : 0, p.z, typeof s.landed === 'number' ? clamp01(s.landed) : 0.7, t);
    }
    wasAir = air;
    moveLeaves(dt);
    aA.needsUpdate = true;
    aB.needsUpdate = true;
    aC.needsUpdate = true;

    if (cinema && cam) cinema.update(dt, t, s, cam, night, glowDir, speed, fwd, tmpV);
  }

  function makeCinemaPass() {
    const half = { type: THREE.UnsignedByteType, depthBuffer: false };
    const depthRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: true });
    const rtA = new THREE.WebGLRenderTarget(1, 1, half);
    const rtB = new THREE.WebGLRenderTarget(1, 1, half);
    const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    const white = new THREE.Color(1, 1, 1);
    const prevClear = new THREE.Color();
    const hidden = [];
    const hiddenWas = [];
    let hiddenAge = 1e9;
    const collect = (o) => {
      if (o === scene) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      // see-through things, points, lines and custom instancing (grass, cloud puffs: the depth material would
      // draw their base shape once at the origin) are left out of the depth render
      if (o.isPoints || o.isSprite || o.isLine || o.geometry?.isInstancedBufferGeometry || (m && (m.transparent || m.depthWrite === false)))
        hidden.push(o);
    };
    const CU = {
      tDiffuse: { value: null },
      tBlur: { value: rtA.texture },
      tDepth: { value: depthRT.texture },
      uDof: { value: 0 },
      uFocus: { value: 3 },
      uRange: { value: 5 },
      uNear: { value: 0.1 },
      uFar: { value: 400 },
      uFlight: { value: 0 },
      uSpeed: { value: 0 },
      uCA: { value: 0.0007 }, // a real lens's faint lateral colour at the edges
      uGrain: { value: 0.01 }, // a faint sensor grain
      uTime: { value: 0 },
      uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
      uFlare: { value: 0 },
      uFlareCol: { value: new THREE.Color(1.0, 0.82, 0.58) },
      uAspect: { value: 1 },
      uRes: { value: new THREE.Vector2(1, 1) },
    };
    const COC = /* glsl */ `
#include <packing>
uniform sampler2D tDepth; uniform float uFocus, uRange, uNear, uFar;
float cocAt(vec2 uv){
  float d = unpackRGBAToDepth(texture2D(tDepth, uv));
  float z = -perspectiveDepthToViewZ(d, uNear, uFar);
  return smoothstep(uFocus + 0.6, uFocus + uRange, z); // the background only: the board and the player stay sharp
}`;
    // half-res: 4 bilinear taps (a 16-texel box) premultiplied by the pixel's blur amount, the amount in alpha
    const down = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: CU.tDiffuse, tDepth: CU.tDepth, uFocus: CU.uFocus, uRange: CU.uRange, uNear: CU.uNear, uFar: CU.uFar, uTexel: { value: new THREE.Vector2(1, 1) } },
        vertexShader: VS_FSQ,
        fragmentShader: /* glsl */ `${COC}
uniform sampler2D tDiffuse; uniform vec2 uTexel; varying vec2 vUv;
void main(){
  vec3 c = texture2D(tDiffuse, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tDiffuse, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture2D(tDiffuse, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tDiffuse, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  float k = cocAt(vUv);
  gl_FragColor = vec4(c * 0.25 * k, k);
}`,
        depthTest: false,
        depthWrite: false,
      }),
    );
    // separable 9-tap gaussian in 5 linear fetches, on premultiplied colour (so sharp pixels do not bleed)
    const blurMat = (dir) =>
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, uStep: { value: new THREE.Vector2(dir === 0 ? 1 : 0, dir === 0 ? 0 : 1) } },
        vertexShader: VS_FSQ,
        fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse; uniform vec2 uStep; varying vec2 vUv;
void main(){
  vec4 c = texture2D(tDiffuse, vUv) * 0.2270;
  c += (texture2D(tDiffuse, vUv + uStep * 1.3846) + texture2D(tDiffuse, vUv - uStep * 1.3846)) * 0.3162;
  c += (texture2D(tDiffuse, vUv + uStep * 3.2308) + texture2D(tDiffuse, vUv - uStep * 3.2308)) * 0.0703;
  gl_FragColor = c;
}`,
        depthTest: false,
        depthWrite: false,
      });
    const blurH = new FullScreenQuad(blurMat(0));
    const blurV = new FullScreenQuad(blurMat(1));
    const comp = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: CU,
        vertexShader: VS_FSQ,
        fragmentShader: /* glsl */ `${COC}
uniform sampler2D tDiffuse, tBlur;
uniform float uDof, uFlight, uSpeed, uCA, uGrain, uTime, uFlare, uAspect;
uniform vec2 uSunUv, uRes; uniform vec3 uFlareCol;
varying vec2 vUv;
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 ghost(vec2 at, float s, vec3 col){ float d = length((vUv - at) * vec2(uAspect, 1.0)); return col * (1.0 - smoothstep(s * 0.55, s, d)) * (0.6 + 0.4 * smoothstep(s * 0.2, s, d)); }
void main(){
  vec2 q = vUv - 0.5;
  vec2 ca = q * uCA * dot(q, q) * 4.0;               // only toward the screen edges
  vec4 mid = texture2D(tDiffuse, vUv);
  vec3 c = vec3(texture2D(tDiffuse, vUv - ca).r, mid.g, texture2D(tDiffuse, vUv + ca).b);
  if (uDof > 0.002) {
    vec4 b = texture2D(tBlur, vUv);
    float k = cocAt(vUv) * uDof;
    if (b.a > 0.002) c = mix(c, b.rgb / b.a, k);
  }
  if (uFlight > 0.002) {                              // radial blur toward the centre
    vec3 acc = c; vec2 st = -q * (0.055 * uFlight / 6.0); vec2 uv = vUv;
    for (int i = 0; i < 6; i++) { uv += st; acc += texture2D(tDiffuse, uv).rgb; }
    c = mix(c, acc / 7.0, smoothstep(0.03, 0.3, length(q)));
  }
  if (uSpeed > 0.002) {                               // anime speed lines at the edges
    vec2 e = q * vec2(uAspect, 1.0);
    float ang = atan(e.y, e.x) / 6.2832 + 0.5;
    float bins = 120.0; float id = floor(ang * bins); float f = fract(ang * bins);
    float rnd = h12(vec2(id, floor(uTime * 14.0)));
    float w = 1.0 - smoothstep(0.0, 0.25 + 0.35 * rnd, abs(f - 0.5) * 2.0);
    float rr = length(e);
    float m = smoothstep(0.42 + 0.14 * rnd, 0.8, rr);
    c = mix(c, vec3(1.0), step(0.8, rnd) * w * m * uSpeed * 0.32);
  }
  if (uFlare > 0.002) {                               // the sun unoccluded: ghosts, a streak, a glint
    vec2 o = vec2(0.006 / uAspect, 0.006);
    float occ = lum(texture2D(tDiffuse, uSunUv).rgb) + lum(texture2D(tDiffuse, uSunUv + o).rgb) + lum(texture2D(tDiffuse, uSunUv - o).rgb)
              + lum(texture2D(tDiffuse, uSunUv + vec2(o.x, -o.y)).rgb) + lum(texture2D(tDiffuse, uSunUv + vec2(-o.x, o.y)).rgb);
    float I = uFlare * smoothstep(0.84, 0.97, occ * 0.2);
    if (I > 0.002) {
      vec2 axis = vec2(0.5) - uSunUv;
      vec3 fl = ghost(uSunUv + axis * 0.55, 0.035, vec3(0.55, 0.42, 0.25)) + ghost(uSunUv + axis * 1.25, 0.06, vec3(0.2, 0.32, 0.45))
              + ghost(uSunUv + axis * 1.6, 0.025, vec3(0.45, 0.3, 0.2)) + ghost(uSunUv + axis * 2.1, 0.11, vec3(0.12, 0.2, 0.18));
      vec2 ds = (vUv - uSunUv) * vec2(uAspect, 1.0);
      fl += uFlareCol * exp(-abs(ds.y) * 300.0) * exp(-abs(ds.x) * 4.0) * 0.35;
      fl += uFlareCol * pow(abs(cos(atan(ds.y, ds.x) * 3.0)), 40.0) * exp(-length(ds) * 12.0) * 0.35;
      c += fl * I * 0.5;
    }
  }
  c += (h12(vUv * uRes + fract(uTime * 7.13) * 417.0) - 0.5) * uGrain * (1.0 - 0.7 * lum(c));
  gl_FragColor = vec4(c, mid.a);
}`,
        depthTest: false,
        depthWrite: false,
      }),
    );

    class CinemaPass extends Pass {
      constructor() {
        super();
        this.needsSwap = true;
        this.dof = 0;
      }
      setSize(w, h) {
        const hw = Math.max(1, w >> 1);
        const hh = Math.max(1, h >> 1);
        depthRT.setSize(hw, hh);
        rtA.setSize(hw, hh);
        rtB.setSize(hw, hh);
        down.material.uniforms.uTexel.value.set(0.5 / Math.max(1, w), 0.5 / Math.max(1, h));
        blurH.material.uniforms.uStep.value.set(1.6 / hw, 0);
        blurV.material.uniforms.uStep.value.set(0, 1.6 / hh);
        CU.uAspect.value = w / Math.max(1, h);
        CU.uRes.value.set(w, h);
      }
      render(rend, writeBuffer, readBuffer) {
        CU.tDiffuse.value = readBuffer.texture;
        if (this.dof > 0.002 && this.camera) {
          // scene depth at half resolution (opaque things only), then the depth-weighted blur
          if (hiddenAge > 60) {
            hidden.length = 0;
            scene.traverseVisible(collect);
            hiddenAge = 0;
          }
          hiddenAge++;
          // hide only what is visible now and give back exactly that (owners toggle their objects too)
          for (let i = 0; i < hidden.length; i++) {
            hiddenWas[i] = hidden[i].visible;
            hidden[i].visible = false;
          }
          const bg = scene.background;
          const ov = scene.overrideMaterial;
          const au = rend.shadowMap ? rend.shadowMap.autoUpdate : false;
          const ac = rend.autoClear;
          rend.getClearColor(prevClear);
          const pa = rend.getClearAlpha();
          scene.background = null;
          scene.overrideMaterial = depthMat;
          if (rend.shadowMap) rend.shadowMap.autoUpdate = false;
          rend.autoClear = false;
          rend.setClearColor(white, 1);
          rend.setRenderTarget(depthRT);
          rend.clear();
          rend.render(scene, this.camera);
          rend.setClearColor(prevClear, pa);
          rend.autoClear = ac;
          if (rend.shadowMap) rend.shadowMap.autoUpdate = au;
          scene.overrideMaterial = ov;
          scene.background = bg;
          for (let i = 0; i < hidden.length; i++) if (hiddenWas[i]) hidden[i].visible = true;
          rend.setRenderTarget(rtA);
          down.render(rend);
          blurH.material.uniforms.tDiffuse.value = rtA.texture;
          rend.setRenderTarget(rtB);
          blurH.render(rend);
          blurV.material.uniforms.tDiffuse.value = rtB.texture;
          rend.setRenderTarget(rtA);
          blurV.render(rend);
        } else hiddenAge = 1e9;
        rend.setRenderTarget(this.renderToScreen ? null : writeBuffer);
        comp.render(rend);
      }
      dispose() {
        depthRT.dispose();
        rtA.dispose();
        rtB.dispose();
        depthMat.dispose();
        for (const f of [down, blurH, blurV, comp]) {
          f.material.dispose();
          f.dispose();
        }
        hidden.length = 0;
        hiddenWas.length = 0;
      }
    }
    const pass = new CinemaPass();
    pass.camera = camera;
    let flight = 0;
    let speedK = 0;
    return {
      pass,
      update(dt, t, s, cam, night, glow, speed, fwd, tmp) {
        pass.camera = cam;
        CU.uTime.value = t;
        CU.uNear.value = cam.near;
        CU.uFar.value = cam.far;
        cam.getWorldDirection(fwd);
        // depth of field while a board is read, focused on it
        const fp = s.focusPoint;
        const reading = s.focus != null && fp && Number.isFinite(fp.x);
        if (reading) {
          tmp.set(fp.x, fp.y, fp.z).sub(cam.position);
          CU.uFocus.value = Math.max(0.5, tmp.dot(fwd));
          CU.uRange.value = 2.5 + CU.uFocus.value * 1.2;
        }
        pass.dof = ease(pass.dof, reading ? 1 : 0, dt, reading ? 3 : 6);
        if (pass.dof < 0.002) pass.dof = 0;
        CU.uDof.value = pass.dof;
        // flight blur, speed lines (never with reduced motion)
        flight = ease(flight, s.flight && !rm ? 1 : 0, dt, s.flight ? 8 : 5);
        CU.uFlight.value = flight < 0.002 ? 0 : flight;
        const lines = !rm && s.running && !s.flight && !reading ? clamp01((speed - 4) / 3) : 0;
        speedK = ease(speedK, lines, dt, 5);
        // no anime speed lines in the realistic look (the flight blur stays)
        CU.uSpeed.value = 0;
        // the sun on screen: flare strength by facing, on-screen margin and day
        tmp.copy(cam.position).addScaledVector(glow, 150).project(cam);
        const facing = smoothstep(fwd.dot(glow), 0.35, 0.75);
        const onScreen = 1 - smoothstep(Math.max(Math.abs(tmp.x), Math.abs(tmp.y)), 0.85, 1.05);
        CU.uSunUv.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5);
        CU.uFlare.value = tmp.z < 1 ? 0.45 * facing * onScreen * (1 - night) * (1 - pass.dof) : 0; // subtle ghosts
      },
    };
  }

  return {
    passes,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const o of objects) scene.remove(o);
      for (const d of disposables) d?.dispose?.();
      cinema?.pass.dispose();
      objects.length = 0;
      passes.length = 0;
    },
  };
}

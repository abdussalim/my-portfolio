// Grass field: instanced, wind-swept blades on the flat grass of the terraces, one draw call.
//
// Placement (CPU, once): candidates are scattered over every flat, solid cell of the height field, kept with a
// clumpy noise density (thick tufts, thin turf, a few bare spots), and dropped where they would stand on the
// void, a cliff lip or terrace wall, a path or stair, water, the village square or inside an obstacle. Blades
// grow taller at the foot of terrace walls, round tree bases and rocks, by water and along the rim, and short
// at path edges. Little flower heads (white, yellow, pink, lilac) gather in a few drifts.
//
// Drawing (GPU): every blade is a 5-vertex tapered, curved card. The vertex shader bends it with travelling
// wind gusts (the waves brighten the tips, the way painted anime meadows shimmer), presses it away from the
// player's feet, and shrinks it out with distance from the camera (far blades thin out first), so the field
// lives within ~22 m of the camera and costs no fragments past that. The fragment shader is unlit toon
// colouring: dark roots, light yellow-green tips with a hard lighter band, a warm back-light glow when looking
// toward the sun, the directional light's shadow where shadows are on (desktop), blue-green and dimmer at
// night, and the scene fog.
//
//   const grass = createGrass({ THREE, scene, ground, layout, obstacles, quality, reducedMotion, wind });
//   loop: grass?.update(dt, t, camera, player /* {x,y,z} feet, or null */, night /* 0..1 */);
//   grass?.dispose();

// ---------------------------------------------------------------- tuning
/** Blade counts per tier: desktop (quality.bloom), phones / mid tier; the lowest tier gets no grass. */
const COUNT_HIGH = 52000;
const COUNT_PHONE = 15000;
/** Camera distance where the first blades / the last blades are gone (metres). */
const FADE_HIGH = [16, 24];
const FADE_PHONE = [11, 17];
/** Placement limits (metres). */
const PATH_MARGIN = 0.15; // beyond half the path width
const OBST_MARGIN = 0.1; // beyond an obstacle's radius
const FLAT_RANGE = 0.15; // the corners of a grid cell may differ by this much
const MARGIN_RANGE = 0.3; // ... and the cells round it by this much (keeps a margin at cliff lips)
const WALL_RISE = 0.5; // a sample this much higher counts as a terrace wall (taller grass at its foot)
const SEARCH = 4; // samples searched round each sample for walls and the rim

// Colours (sRGB; converted to the working colour space). Day and night pairs.
const COL = {
  root: '#3b8a4e',
  tip: '#c4e77c',
  rootN: '#10283f',
  tipN: '#3f7f8c',
  sheen: '#e9ffb0',
  sheenN: '#6fa3c8',
  back: '#ffe9a6',
  backN: '#8ea8ff',
  flowers: ['#fffaf0', '#ffd64a', '#ff9cc2', '#c6b0ff'],
};
const SUN_POS = [20, 16, -12]; // the world's sun position (relative to the origin)

/**
 * @param {object} o
 * @param {typeof import('three')} o.THREE
 * @param {import('three').Scene} o.scene
 * @param {{x0:number,z0:number,cell:number,nx:number,nz:number,heights?:Float32Array,h?:Float32Array}|null} o.ground
 *   heights in metres (NaN = void); `h` (world.js decodeGround) is accepted too
 * @param {any} o.layout the namespace of src/village/layout.js
 * @param {Array<{x:number,z:number,r:number}>} [o.obstacles]
 * @param {{bloom?:boolean,lowRes?:boolean,outlines?:boolean,shadows?:boolean}} [o.quality]
 * @param {boolean} [o.reducedMotion]
 * @param {{value:number}} [o.wind] time-like uniform for the sway (shared with the foliage)
 * @param {Array<{x:number,z:number,r:number}>} [o.exclude] optional extra keep-clear circles (baked footprints
 *   such as a vegetable plot, bridges, stepping stones)
 * @param {{x:number,y:number,z:number}} [o.sun] sun position (direction from the origin)
 * @param {number} [o.count] override the blade count (tests)
 * @returns {{ update(dt:number, t:number, camera:any, player:{x:number,y:number,z:number}|null, night:number): void,
 *   dispose(): void, mesh:any, count:number, stats:object } | null}
 */
export function createGrass(o) {
  const { THREE, scene, ground, layout, quality = {}, reducedMotion = false } = o || {};
  if (!THREE || !scene || !ground) return null;
  // high: desktop (bloom). phone: the mid tier (lowRes + outlines). low: the cheapest tier -> no grass.
  const tier = quality.bloom ? 'high' : quality.outlines || !quality.lowRes ? 'phone' : 'low';
  if (tier === 'low' && !o.count) return null;
  const target = o.count || (tier === 'high' ? COUNT_HIGH : COUNT_PHONE);

  const field = placeGrass({ ground, layout: layout || {}, obstacles: o.obstacles || [], exclude: o.exclude || [], target, seed: 1337 });
  if (!field || field.count === 0) return null;
  const { iA, iB, count, bounds } = field;

  // ------------------------------------------------------------ geometry: one blade, instanced
  // x across (-0.5..0.5), y up the blade (0..1): base pair, mid pair, tip
  const blade = new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.33, 0.55, 0, 0.33, 0.55, 0, 0, 1, 0]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(blade, 3));
  geo.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  geo.setAttribute('iA', new THREE.InstancedBufferAttribute(iA, 4));
  geo.setAttribute('iB', new THREE.InstancedBufferAttribute(iB, 4, true));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(bounds.cx, bounds.cy, bounds.cz), bounds.r + 1.2);
  geo.boundingBox = new THREE.Box3(
    new THREE.Vector3(bounds.minX - 1, bounds.minY - 0.1, bounds.minZ - 1),
    new THREE.Vector3(bounds.maxX + 1, bounds.maxY + 1.2, bounds.maxZ + 1),
  );

  const c = (hex) => new THREE.Color(hex);
  const pal = Object.fromEntries(Object.entries(COL).map(([k, v]) => [k, Array.isArray(v) ? v.map(c) : c(v)]));
  const sun = o.sun ? new THREE.Vector3(o.sun.x, o.sun.y, o.sun.z) : new THREE.Vector3(...SUN_POS);
  const ownWind = { value: 0 };
  const wind = o.wind && typeof o.wind.value === 'number' ? o.wind : ownWind;
  const fade = tier === 'high' ? FADE_HIGH : FADE_PHONE;
  const shadeDay = new THREE.Vector3(0.6, 0.64, 0.84);
  const shadeNight = new THREE.Vector3(0.82, 0.84, 0.94);
  const flowerNight = c('#5b68a8');

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.lights,
    THREE.UniformsLib.fog,
    {
      uPlayer: { value: new THREE.Vector3(1e4, -1e4, 1e4) },
      uFade: { value: new THREE.Vector2(fade[0], fade[1]) },
      uWidth: { value: tier === 'high' ? 1 : 1.55 },
      uRoot: { value: pal.root.clone() },
      uTip: { value: pal.tip.clone() },
      uSheen: { value: pal.sheen.clone() },
      uBack: { value: pal.back.clone() },
      uSunDir: { value: sun.clone().normalize() },
      uShadow: { value: shadeDay.clone() },
      uFlowerA: { value: pal.flowers[0].clone() },
      uFlowerB: { value: pal.flowers[1].clone() },
      uFlowerC: { value: pal.flowers[2].clone() },
      uFlowerD: { value: pal.flowers[3].clone() },
      uFlowerMul: { value: new THREE.Vector3(1, 1, 1) },
    },
  ]);
  uniforms.uWind = wind; // the shared object, so it follows the world's wind clock

  const mat = new THREE.ShaderMaterial({
    uniforms,
    lights: true, // for the sun's shadow map (USE_SHADOWMAP is only defined where shadows are on)
    fog: true,
    side: THREE.DoubleSide,
    vertexShader: GRASS_VERT,
    fragmentShader: GRASS_FRAG,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'grass';
  mesh.castShadow = false;
  mesh.receiveShadow = Boolean(quality.shadows);
  scene.add(mesh);

  const tmp = new THREE.Color();
  let lastNight = -1;
  function setNight(n) {
    uniforms.uRoot.value.lerpColors(pal.root, pal.rootN, n);
    uniforms.uTip.value.lerpColors(pal.tip, pal.tipN, n);
    uniforms.uSheen.value.lerpColors(pal.sheen, pal.sheenN, n).multiplyScalar(1 - n * 0.55);
    uniforms.uBack.value.lerpColors(pal.back, pal.backN, n).multiplyScalar(1 - n * 0.5);
    uniforms.uShadow.value.copy(shadeDay).lerp(shadeNight, n); // the moon casts fainter shadows
    tmp.setRGB(1, 1, 1).lerp(flowerNight, n * 0.75);
    uniforms.uFlowerMul.value.set(tmp.r, tmp.g, tmp.b);
  }
  setNight(0);

  return {
    mesh,
    count,
    stats: field.stats,
    update(dt, t, camera, player, night = 0) {
      void dt;
      void camera; // the shaders read cameraPosition
      if (wind === ownWind) ownWind.value = reducedMotion ? 0 : t;
      const n = Math.min(1, Math.max(0, night || 0));
      if (Math.abs(n - lastNight) > 1e-3) {
        setNight(n);
        lastNight = n;
      }
      if (player) uniforms.uPlayer.value.set(player.x, player.y, player.z);
      else uniforms.uPlayer.value.set(1e4, -1e4, 1e4);
    },
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}

// ---------------------------------------------------------------- shaders
const NOISE_GLSL = /* glsl */ `
float gh(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gh(i), gh(i + vec2(1.0, 0.0)), f.x), mix(gh(i + vec2(0.0, 1.0)), gh(i + vec2(1.0, 1.0)), f.x), f.y); }
`;

export const GRASS_VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
uniform float uWind; uniform vec3 uPlayer; uniform vec2 uFade; uniform float uWidth;
attribute vec4 iA; // root x, y, z, yaw
attribute vec4 iB; // height (m), width (0..1), tone (0..0.98; 251..254 of 255 = flower kinds), seed
varying float vH; varying float vTone; varying float vFlower; varying float vGust; varying vec3 vWorld;
${NOISE_GLSL}
void main(){
  vec3 root = iA.xyz;
  float seed = iB.w;
  // thin out with distance: each blade has its own cut-off, so the field gets sparser before it ends
  float d = distance(root.xz, cameraPosition.xz) + abs(root.y - cameraPosition.y) * 0.5;
  float cut = mix(uFade.x, uFade.y, fract(seed * 7.31 + 0.13));
  float k = 1.0 - smoothstep(cut - 3.0, cut, d);
  if (k < 0.002) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; } // clipped: no fragments

  float tone8 = iB.z * 255.0;
  float flower = tone8 > 250.5 ? floor(tone8 - 250.5) : -1.0;
  vFlower = flower;
  vTone = flower < 0.0 ? iB.z / 0.98 : 0.5;

  float h = iB.x * sqrt(k);
  float w = (0.025 + 0.06 * iB.y) * uWidth * mix(0.6, 1.0, k);
  float s = position.y;
  float x = position.x;
  if (flower >= 0.0) {
    // a thin stem with a small diamond head
    if (s > 0.1 && s < 0.9) { s = 0.84; x *= 2.4; } else if (s < 0.1) x *= 0.45;
  }

  float yaw = iA.w;
  vec2 across = vec2(cos(yaw), sin(yaw));
  vec2 fwd = vec2(-across.y, across.x);

  // wind: broad gusts travelling across the field, plus a quick flutter per blade
  vec2 wdir = vec2(0.94, 0.34);
  float gust = gn(root.xz * 0.085 - wdir * uWind * 0.55);
  gust = smoothstep(0.42, 0.88, gust) * 0.85 + 0.15 * gn(root.xz * 0.3 - wdir * uWind * 1.3);
  float flutter = sin(uWind * 2.3 + seed * 6.2831 + dot(root.xz, wdir) * 0.8) * 0.08
                + sin(uWind * 4.1 + seed * 19.0) * 0.03;
  vGust = gust;
  float lean = 0.12 + 0.3 * fract(seed * 3.7);
  vec2 bend = fwd * lean + wdir * (0.08 + gust * 0.55 + flutter) + fwd * flutter * 0.5;

  // the player's feet press the blades aside (only on the same terrace)
  vec2 dv = root.xz - uPlayer.xz;
  float pd = length(dv);
  float press = (1.0 - smoothstep(0.12, 0.6, pd)) * (1.0 - smoothstep(0.5, 1.0, abs(root.y - uPlayer.y)));
  bend += (dv / max(pd, 1e-3)) * press * 1.25;
  bend *= h;
  float bl = length(bend);
  float maxB = h * 0.92;
  if (bl > maxB) { bend *= maxB / bl; bl = maxB; }
  float up = sqrt(max(h * h - bl * bl, 0.0)); // keep the blade's length as it bends

  vec3 p = root;
  p.xz += across * (x * w) + bend * (s * s);
  p.y += up * s + (h - up) * s * (1.0 - s) * 0.6;

  vH = s;
  vec4 worldPosition = modelMatrix * vec4(p, 1.0);
  vWorld = worldPosition.xyz;
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  vec3 transformedNormal = normalMatrix * vec3(0.0, 1.0, 0.0); // shadow lookup as for the ground it grows from
  #include <shadowmap_vertex>
  #include <fog_vertex>
}`;

export const GRASS_FRAG = /* glsl */ `
uniform vec3 uRoot; uniform vec3 uTip; uniform vec3 uSheen; uniform vec3 uBack; uniform vec3 uSunDir;
uniform vec3 uShadow; uniform vec3 uFlowerA; uniform vec3 uFlowerB; uniform vec3 uFlowerC; uniform vec3 uFlowerD;
uniform vec3 uFlowerMul;
varying float vH; varying float vTone; varying float vFlower; varying float vGust; varying vec3 vWorld;
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
void main(){
  float s = clamp(vH, 0.0, 1.0);
  vec3 col = mix(uRoot, uTip, smoothstep(0.0, 1.0, s));
  // patches: some greener and darker, some sun-bleached yellow
  col *= 0.86 + 0.26 * vTone;
  col = mix(col, col * vec3(1.07, 1.03, 0.76), smoothstep(0.62, 1.0, vTone) * 0.55);
  // painted cel band on the upper part of the blade
  col = mix(col, uTip * 1.08, step(0.66, s) * 0.3);
  // wind waves catch the light
  col += uSheen * (vGust * s * s * 0.16);
  // back-light: tips glow warm when looking toward the sun
  vec3 V = normalize(vWorld - cameraPosition);
  float back = pow(max(dot(V, uSunDir), 0.0), 6.0);
  col += uBack * (back * s * s * 0.5);
  // dark at the roots, like contact shadow in the turf
  col *= mix(0.72, 1.0, smoothstep(0.0, 0.42, s));
  if (vFlower > -0.5 && s > 0.7) {
    vec3 fc = vFlower < 0.5 ? uFlowerA : vFlower < 1.5 ? uFlowerB : vFlower < 2.5 ? uFlowerC : uFlowerD;
    col = fc * uFlowerMul * (s > 0.95 ? 1.0 : 0.92);
  }
  col *= mix(uShadow, vec3(1.0), getShadowMask());
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// ---------------------------------------------------------------- placement (pure JS; no THREE)
/** mulberry32 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(ix, iz) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
function fbm(x, z) {
  return vnoise(x, z) * 0.57 + vnoise(x * 2.03 + 17.1, z * 2.03 - 9.3) * 0.29 + vnoise(x * 4.1 - 3.7, z * 4.1 + 5.2) * 0.14;
}
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const L2 = dx * dx + dz * dz || 1e-9;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / L2));
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

/**
 * Places the blades (deterministic for a seed). Exported for tests.
 * @returns {{ iA: Float32Array, iB: Uint8Array, count: number, bounds: object, stats: object,
 *   isGrass: (x:number, z:number) => boolean } | null}
 */
export function placeGrass({ ground, layout = {}, obstacles = [], exclude = [], target = 20000, seed = 1 }) {
  const H = ground.heights || ground.h;
  const { x0, z0, cell, nx, nz } = ground;
  if (!H || !(nx > 1) || !(nz > 1) || !(cell > 0)) return null;
  const at = (ix, iz) => (ix < 0 || iz < 0 || ix >= nx || iz >= nz ? Number.NaN : H[iz * nx + ix]);

  // ---- per quad (lower-left sample ix, iz): flat and solid, with flat solid quads all round it
  const nqx = nx - 1;
  const nqz = nz - 1;
  const qRange = new Float32Array(nqx * nqz); // corner spread, Infinity where any corner is void
  for (let iz = 0; iz < nqz; iz++)
    for (let ix = 0; ix < nqx; ix++) {
      const a = at(ix, iz);
      const b = at(ix + 1, iz);
      const c = at(ix, iz + 1);
      const d = at(ix + 1, iz + 1);
      qRange[iz * nqx + ix] = a === a && b === b && c === c && d === d ? Math.max(a, b, c, d) - Math.min(a, b, c, d) : Infinity;
    }
  const qOk = new Uint8Array(nqx * nqz);
  let okCount = 0;
  for (let iz = 0; iz < nqz; iz++)
    for (let ix = 0; ix < nqx; ix++) {
      if (!(qRange[iz * nqx + ix] <= FLAT_RANGE)) continue;
      let ok = true;
      for (let dz = -1; dz <= 1 && ok; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const jx = ix + dx;
          const jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= nqx || jz >= nqz || !(qRange[jz * nqx + jx] <= MARGIN_RANGE)) {
            ok = false;
            break;
          }
        }
      if (ok) {
        qOk[iz * nqx + ix] = 1;
        okCount++;
      }
    }

  // ---- per sample: distance to a terrace wall rising above it, and to the void (the rim); only the samples
  // at the corners of grass quads are needed
  const nO = (2 * SEARCH + 1) ** 2 - 1;
  const oDx = new Int32Array(nO);
  const oDz = new Int32Array(nO);
  const oD = new Float32Array(nO);
  for (let dz = -SEARCH, k = 0; dz <= SEARCH; dz++)
    for (let dx = -SEARCH; dx <= SEARCH; dx++) {
      if (!dx && !dz) continue;
      oDx[k] = dx;
      oDz[k] = dz;
      oD[k++] = Math.hypot(dx, dz) * cell;
    }
  const wallD = new Float32Array(nx * nz).fill(99);
  const rimD = new Float32Array(nx * nz).fill(99);
  const need = new Uint8Array(nx * nz);
  for (let iz = 0; iz < nqz; iz++)
    for (let ix = 0; ix < nqx; ix++)
      if (qOk[iz * nqx + ix]) need[iz * nx + ix] = need[iz * nx + ix + 1] = need[(iz + 1) * nx + ix] = need[(iz + 1) * nx + ix + 1] = 1;
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      const si = iz * nx + ix;
      if (!need[si]) continue;
      const h = H[si] + WALL_RISE;
      const inside = ix >= SEARCH && iz >= SEARCH && ix < nx - SEARCH && iz < nz - SEARCH;
      let w = 99;
      let r = 99;
      for (let k = 0; k < nO; k++) {
        const dd = oD[k];
        if (dd >= w && dd >= r) continue;
        const g = inside ? H[si + oDz[k] * nx + oDx[k]] : at(ix + oDx[k], iz + oDz[k]);
        if (g !== g) {
          if (dd < r) r = dd;
        } else if (g > h && dd < w) w = dd;
      }
      wallD[si] = w;
      rimD[si] = r;
    }

  // ---- keep-clear shapes in a 1 m bucket grid
  const BIN = 1;
  const INF = 1.0; // shapes reach this far past their edge (for the tall / short grading)
  const bx0 = x0 - 1;
  const bz0 = z0 - 1;
  const nbx = Math.ceil(((nx - 1) * cell + 2) / BIN) + 1;
  const nbz = Math.ceil(((nz - 1) * cell + 2) / BIN) + 1;
  const bins = Array.from({ length: nbx * nbz }, () => []);
  const addShape = (s, minX, minZ, maxX, maxZ) => {
    const i0 = Math.max(0, Math.floor((minX - INF - bx0) / BIN));
    const i1 = Math.min(nbx - 1, Math.floor((maxX + INF - bx0) / BIN));
    const j0 = Math.max(0, Math.floor((minZ - INF - bz0) / BIN));
    const j1 = Math.min(nbz - 1, Math.floor((maxZ + INF - bz0) / BIN));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bins[j * nbx + i].push(s);
  };
  // kind: 0 obstacle (tall grass round it), 1 path / stair (short grass by it), 2 water (reeds), 3 bare
  const circle = (x, z, r, kind) => {
    if (!(r > 0) || !Number.isFinite(x) || !Number.isFinite(z)) return;
    addShape({ t: 0, x, z, r, kind }, x - r, z - r, x + r, z + r);
  };
  const capsule = (a, b, hw, kind) =>
    addShape(
      { t: 1, ax: a.x, az: a.z, bx: b.x, bz: b.z, hw, kind },
      Math.min(a.x, b.x) - hw,
      Math.min(a.z, b.z) - hw,
      Math.max(a.x, b.x) + hw,
      Math.max(a.z, b.z) + hw,
    );
  const polyline = (pts, hw, kind) => {
    if (!pts || pts.length === 0) return;
    if (pts.length === 1) circle(pts[0].x, pts[0].z, hw, kind);
    for (let i = 0; i + 1 < pts.length; i++) capsule(pts[i], pts[i + 1], hw, kind);
  };

  for (const ob of obstacles) circle(ob.x, ob.z, (ob.r || 0) + OBST_MARGIN, 0);
  for (const ex of exclude) circle(ex.x, ex.z, ex.r || 0, 0);
  for (const p of layout.PATHS || []) polyline(p.points, (p.width || 1) / 2 + PATH_MARGIN, 1);
  for (const s of layout.STAIRS || []) {
    const L = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z) || 1e-6;
    const dx = (s.b.x - s.a.x) / L;
    const dz = (s.b.z - s.a.z) / L;
    // the flight plus a landing at each end
    capsule({ x: s.a.x - dx * 0.5, z: s.a.z - dz * 0.5 }, { x: s.b.x + dx * 0.5, z: s.b.z + dz * 0.5 }, (s.width || 1.5) / 2 + 0.3, 1);
  }
  const W = layout.WATER;
  if (W) {
    if (W.stream) polyline(W.stream, 0.55, 2);
    if (W.outlet) polyline(W.outlet, 0.6, 2);
    if (W.pond) circle(W.pond.x, W.pond.z, W.pond.r + 0.25, 2);
    if (W.spring) circle(W.spring.x, W.spring.z, W.spring.r + 0.25, 2);
    if (W.springRock) circle(W.springRock.x, W.springRock.z, 0.5, 0);
    if (W.wheel) circle(W.wheel.x, W.wheel.z, 0.9, 0);
  }
  if (layout.PLAZA_CENTER && layout.PLAZA_RADIUS) circle(layout.PLAZA_CENTER.x, layout.PLAZA_CENTER.z, layout.PLAZA_RADIUS + 0.2, 3);
  for (const h of layout.HOUSES || []) {
    if (h.house) circle(h.house.x, h.house.z, (h.house.radius || 1.35) + 0.15, 0);
    if (h.board) circle(h.board.x, h.board.z, (h.board.radius || 0.45) + 0.1, 0);
  }
  for (const s of layout.SKILLS || []) circle(s.x, s.z, (s.pad || s.radius || 1) + 0.08, 0);
  for (const it of Object.values(layout.PLAZA || {})) if (it && Number.isFinite(it.x)) circle(it.x, it.z, (it.radius || 0.5) + 0.1, 0);
  const D = layout.DECOR_SPOTS;
  if (D) {
    if (D.centerpiece) circle(D.centerpiece.x, D.centerpiece.z, 0.9, 0);
    if (D.gate) circle(D.gate.x, D.gate.z, 1.2, 0);
    for (const l of D.lamps || []) circle(l.x, l.z, 0.22, 0);
    for (const p of D.poles || []) circle(p.x, p.z, 0.25, 0);
  }

  /** [blocked, pathEdge, obstEdge, waterEdge, depth]: metres past the edge of the nearest such shape (9 = none
   * near); depth (< 0) how far inside the shape that blocks it */
  const q = [0, 9, 9, 9, 0];
  function query(x, z) {
    q[0] = 0;
    q[4] = 0;
    q[1] = 9;
    q[2] = 9;
    q[3] = 9;
    const i = Math.floor((x - bx0) / BIN);
    const j = Math.floor((z - bz0) / BIN);
    if (i < 0 || j < 0 || i >= nbx || j >= nbz) return q;
    const list = bins[j * nbx + i];
    for (let k = 0; k < list.length; k++) {
      const s = list[k];
      const e = s.t === 0 ? Math.hypot(x - s.x, z - s.z) - s.r : segDist(x, z, s.ax, s.az, s.bx, s.bz) - s.hw;
      if (e < 0) {
        q[0] = 1;
        q[4] = e; // how deep inside that shape
        return q;
      }
      if (s.kind === 1) q[1] = Math.min(q[1], e);
      else if (s.kind === 0) q[2] = Math.min(q[2], e);
      else if (s.kind === 2) q[3] = Math.min(q[3], e);
    }
    return q;
  }

  function heightAt(x, z) {
    const fx = (x - x0) / cell;
    const fz = (z - z0) / cell;
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const a = at(ix, iz);
    const b = at(ix + 1, iz);
    const c = at(ix, iz + 1);
    const d = at(ix + 1, iz + 1);
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }
  /** grass may grow at (x, z) (placement rules only, no density) */
  function isGrass(x, z) {
    const ix = Math.floor((x - x0) / cell);
    const iz = Math.floor((z - z0) / cell);
    if (ix < 0 || iz < 0 || ix >= nqx || iz >= nqz || !qOk[iz * nqx + ix]) return false;
    return !query(x, z)[0];
  }

  // quads wholly inside a keep-clear shape (paths, the square, houses) grow nothing
  const halfDiag = cell * Math.SQRT1_2 + 1e-3;
  for (let iz = 0; iz < nqz; iz++)
    for (let ix = 0; ix < nqx; ix++) {
      if (!qOk[iz * nqx + ix]) continue;
      const r = query(x0 + (ix + 0.5) * cell, z0 + (iz + 0.5) * cell);
      if (r[0] && r[4] < -halfDiag) {
        qOk[iz * nqx + ix] = 0;
        okCount--;
      }
    }

  // ---- scatter: candidates over the open quads, kept by density, then thinned to the target
  const rand = rng(seed);
  const area = okCount * cell * cell;
  const outX = [];
  const outY = [];
  const outZ = [];
  const outH = [];
  const outT = [];
  const stats = { flatArea: +area.toFixed(1), candidates: 0, blocked: 0, sparse: 0, flowers: 0 };
  let mult = 2.3; // about 1 in 2 candidates is kept by the density
  for (let pass = 0; pass < 4; pass++) {
    outX.length = outY.length = outZ.length = outH.length = outT.length = 0;
    stats.candidates = stats.blocked = stats.sparse = 0;
    const perQuad = ((target * mult) / Math.max(area, 1e-6)) * cell * cell;
    for (let iz = 0; iz < nqz; iz++)
      for (let ix = 0; ix < nqx; ix++) {
        if (!qOk[iz * nqx + ix]) continue;
        let n = Math.floor(perQuad);
        if (rand() < perQuad - n) n++;
        for (let k = 0; k < n; k++) {
          const x = x0 + (ix + rand()) * cell;
          const z = z0 + (iz + rand()) * cell;
          stats.candidates++;
          const r = query(x, z);
          if (r[0]) {
            stats.blocked++;
            continue;
          }
          const pathE = r[1];
          const obstE = r[2];
          const waterE = r[3];
          const si = Math.round((z - z0) / cell) * nx + Math.round((x - x0) / cell);
          const wd = wallD[si];
          const rd = rimD[si];
          // clumps: thick tufts, thin turf, a few bare spots; always thick by walls, rocks and water
          const clump = fbm(x * 0.42 + 11.3, z * 0.42 - 4.1);
          const fine = vnoise(x * 2.2 - 7.7, z * 2.2 + 3.3);
          let dens = (0.14 + 0.86 * sstep(0.3, 0.62, clump)) * (0.7 + 0.3 * fine);
          const nearWall = 1 - sstep(0.25, 1.1, wd);
          const nearObst = 1 - sstep(0, 0.6, obstE);
          const nearWater = 1 - sstep(0, 0.5, waterE);
          dens = Math.max(dens, 0.85 * Math.max(nearWall, nearObst * 0.8, nearWater));
          dens *= 0.45 + 0.55 * sstep(0, 0.5, pathE); // trodden thin at path edges
          if (rand() > dens) {
            stats.sparse++;
            continue;
          }
          let h = (0.2 + 0.2 * rand()) * (0.75 + 0.5 * clump);
          h *= 1 + 0.75 * nearWall;
          h *= 1 + 0.5 * nearObst;
          h *= 1 + 0.6 * nearWater;
          h *= 1 + 0.3 * (1 - sstep(0.3, 1.0, rd));
          h *= 0.35 + 0.65 * sstep(0, 0.9, pathE);
          h = Math.min(0.85, Math.max(0.06, h));
          // tone: broad patches plus per-blade noise (0..0.98); flowers take 251..254 of 255
          let tone = Math.min(0.98, Math.max(0, 0.65 * fbm(x * 0.13 - 40, z * 0.13 + 22) + 0.35 * rand()));
          const drift = fbm(x * 0.2 + 31, z * 0.2 - 17);
          if (pathE > 0.3 && rand() < (drift > 0.66 ? 0.09 : 0.004)) {
            const kind = Math.min(3, Math.floor(vnoise(x * 0.15 + 5, z * 0.15 - 8) * 4));
            tone = (251 + kind) / 255;
            h = Math.min(h, 0.22 + 0.18 * rand());
          }
          outX.push(x);
          outY.push(heightAt(x, z));
          outZ.push(z);
          outH.push(h);
          outT.push(tone);
        }
      }
    stats.passes = pass + 1;
    if (outX.length >= target || pass === 3) break;
    mult *= Math.min(3, (target / Math.max(outX.length, 1)) * 1.08);
  }

  // thin to the target with an even random subset (selection sampling keeps the row order, so neighbours
  // stay close in the buffer)
  const total = outX.length;
  const count = Math.min(target, total);
  const idx = new Uint32Array(count);
  for (let i = 0, n = 0; i < total && n < count; i++) if (rand() * (total - i) < count - n) idx[n++] = i;
  const iA = new Float32Array(count * 4);
  const iB = new Uint8Array(count * 4);
  const b = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  for (let n = 0; n < count; n++) {
    const i = idx[n];
    iA[n * 4] = outX[i];
    iA[n * 4 + 1] = outY[i];
    iA[n * 4 + 2] = outZ[i];
    iA[n * 4 + 3] = rand() * Math.PI * 2;
    iB[n * 4] = Math.round(Math.min(1, outH[i]) * 255);
    iB[n * 4 + 1] = Math.round(rand() * 255);
    iB[n * 4 + 2] = Math.round(outT[i] * 255);
    iB[n * 4 + 3] = Math.round(rand() * 255);
    if (iB[n * 4 + 2] > 250) stats.flowers++;
    b.minX = Math.min(b.minX, outX[i]);
    b.maxX = Math.max(b.maxX, outX[i]);
    b.minY = Math.min(b.minY, outY[i]);
    b.maxY = Math.max(b.maxY, outY[i]);
    b.minZ = Math.min(b.minZ, outZ[i]);
    b.maxZ = Math.max(b.maxZ, outZ[i]);
  }
  if (!count) Object.assign(b, { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 });
  const bounds = {
    ...b,
    cx: (b.minX + b.maxX) / 2,
    cy: (b.minY + b.maxY) / 2,
    cz: (b.minZ + b.maxZ) / 2,
    r: Math.hypot(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ) / 2,
  };
  stats.placed = total;
  stats.count = count;
  stats.perM2 = +(count / Math.max(area, 1e-6)).toFixed(1);
  return { iA, iB, count, bounds, stats, isGrass };
}

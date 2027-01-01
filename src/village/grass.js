// Grass field: instanced, wind-swept tufts of thin blades on the flat grass of the terraces, one draw call.
//
// Placement (CPU, once): candidates are scattered over every flat, solid cell of the height field, kept with a
// clumpy noise density (thick tufts, thin turf, a few bare spots), and dropped where they would stand on the
// void, a cliff lip or terrace wall, a path or stair, water, the village square or inside an obstacle. Blades
// grow taller and lusher (darker, richer green) at the foot of terrace walls, round tree bases and rocks, by
// water and along the rim, and short at path edges. A few flowers (white, yellow, pink, lilac) gather in
// drifts, and seed heads stand up out of the taller grass.
//
// Drawing (GPU): every instance is a small tuft of thin tapered, curved blades (3 on desktop, 2 on phones). The
// vertex shader bends them with travelling wind gusts, presses them away from the player's feet, and shrinks
// them out with distance from the camera (far blades thin out first), so the field lives within ~22 m of the
// camera and costs no fragments past that. The fragment shader lights them physically: the scene's sun (its
// colour, direction and shadow map, whatever tier casts shadows) as Lambert diffuse plus light through the
// blades when they are back-lit, the sky and ground fill (hemisphere / ambient lights, or a fill from the fog
// colour where the world lights with an environment map instead), occlusion toward the roots; albedo varies
// with dry straw patches, lush patches and per-blade tone; the scene's tone mapping and fog apply.
//
//   const grass = createGrass({ THREE, scene, ground, layout, obstacles, quality, reducedMotion, wind });
//   loop: grass?.update(dt, t, camera, player /* {x,y,z} feet, or null */, night /* 0..1 */);
//   grass?.dispose();

// ---------------------------------------------------------------- tuning
/** Blade counts per tier: desktop (quality.bloom), phones / mid tier; the lowest tier gets no grass. */
const COUNT_HIGH = 52000;
const COUNT_PHONE = 15000;
/** Ground cell (m) the instances are sorted into: one draw call per cell near the camera. */
const CHUNK_CELL = 8;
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

// Albedo colours (sRGB; converted to the working colour space).
const COL = {
  // measured-looking turf: dark olive at the root, a yellowish green at the tip, straw where it dries
  root: '#27391a',
  tip: '#84963f',
  dry: '#b5a062',
  lush: '#355626',
  trans: '#d9f07a', // tint of the light that comes through a back-lit blade
  seed: '#c2b48a',
  flowers: ['#f1eee4', '#e6c23c', '#d68aa5', '#a493d3'],
};
/** Blades per tuft (instance): desktop, phones. */
const BLADES_HIGH = 3;
const BLADES_PHONE = 2;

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
 * @param {any} [o.sun] unused: the blades read the scene's directional light (colour, direction, shadow)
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
  const { iA, iB, count } = field;

  // ------------------------------------------------------------ geometry: one tuft, instanced
  // per blade: x across (-0.5..0.5), y up the blade (0..1): base pair, mid pair, tip
  const nb = tier === 'high' ? BLADES_HIGH : BLADES_PHONE;
  const one = [-0.5, 0, 0, 0.5, 0, 0, -0.33, 0.55, 0, 0.33, 0.55, 0, 0, 1, 0];
  const blade = new Float32Array(nb * 15);
  const bladeId = new Float32Array(nb * 5);
  const index = [];
  for (let b = 0; b < nb; b++) {
    blade.set(one, b * 15);
    bladeId.fill(b, b * 5, b * 5 + 5);
    const o = b * 5;
    index.push(o, o + 1, o + 2, o + 2, o + 1, o + 3, o + 2, o + 3, o + 4);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(blade, 3));
  geo.setAttribute('aBlade', new THREE.BufferAttribute(bladeId, 1));
  geo.setIndex(index);
  // Instances sorted into square ground cells, one mesh per cell sharing the tuft geometry and the material:
  // the renderer culls cells outside the view, update() hides cells past the fade distance (their blades are
  // clipped in the vertex shader anyway), so only the grass near the camera costs vertex work.
  const chunks = cellChunks(iA, iB, count, o.cell > 0 ? o.cell : o.cell === 0 ? 1e4 : CHUNK_CELL);
  const posAttr = geo.getAttribute('position');
  const bladeAttr = geo.getAttribute('aBlade');
  const indexAttr = geo.getIndex();
  const c = (hex) => new THREE.Color(hex);
  const ownWind = { value: 0 };
  const wind = o.wind && typeof o.wind.value === 'number' ? o.wind : ownWind;
  const fade = tier === 'high' ? FADE_HIGH : FADE_PHONE;

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.lights,
    THREE.UniformsLib.fog,
    {
      uPlayer: { value: new THREE.Vector3(1e4, -1e4, 1e4) },
      uFade: { value: new THREE.Vector2(fade[0], fade[1]) },
      uWidth: { value: tier === 'high' ? 1 : 1.35 },
      uRoot: { value: c(COL.root) },
      uTip: { value: c(COL.tip) },
      uDry: { value: c(COL.dry) },
      uLush: { value: c(COL.lush) },
      uTrans: { value: c(COL.trans) },
      uSeedC: { value: c(COL.seed) },
      uFlowerA: { value: c(COL.flowers[0]) },
      uFlowerB: { value: c(COL.flowers[1]) },
      uFlowerC: { value: c(COL.flowers[2]) },
      uFlowerD: { value: c(COL.flowers[3]) },
      uSkyFill: { value: new THREE.Color(0, 0, 0) },
      uGroundFill: { value: new THREE.Color(0, 0, 0) },
    },
  ]);
  uniforms.uWind = wind; // the shared object, so it follows the world's wind clock

  const mat = new THREE.ShaderMaterial({
    uniforms,
    lights: true, // the sun's colour, direction and shadow map; the sky's hemisphere / ambient light
    fog: true,
    side: THREE.DoubleSide,
    vertexShader: GRASS_VERT,
    fragmentShader: GRASS_FRAG,
  });

  const mesh = new THREE.Group();
  mesh.name = 'grass';
  const parts = chunks.map((ch) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', posAttr);
    g.setAttribute('aBlade', bladeAttr);
    g.setIndex(indexAttr);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(ch.iA, 4));
    g.setAttribute('iB', new THREE.InstancedBufferAttribute(ch.iB, 4, true));
    g.instanceCount = ch.n;
    // blades lean, bend and stand up to ~1.2 m
    g.boundingBox = new THREE.Box3(new THREE.Vector3(ch.minX - 0.6, ch.minY - 0.1, ch.minZ - 0.6), new THREE.Vector3(ch.maxX + 0.6, ch.maxY + 1.2, ch.maxZ + 0.6));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, mat);
    m.name = 'grass';
    m.castShadow = false;
    m.receiveShadow = true; // the shadow map is only read where the renderer draws one
    m.matrixAutoUpdate = false;
    mesh.add(m);
    return { m, g, n: ch.n, box: g.boundingBox };
  });
  scene.add(mesh);
  let density = 1;
  /** Hide the cells whose nearest point is past the fade distance from the camera (on the ground). */
  function cullFar(camera) {
    if (!camera) return;
    const cx = camera.position.x;
    const cz = camera.position.z;
    const far = fade[1] + 0.25;
    for (const p of parts) {
      const dx = Math.max(p.box.min.x - cx, 0, cx - p.box.max.x);
      const dz = Math.max(p.box.min.z - cz, 0, cz - p.box.max.z);
      p.m.visible = dx * dx + dz * dz < far * far;
    }
  }

  // Fill light: where the world lights with an environment map instead of a hemisphere light, the blades (which
  // can't read the environment map) take a sky fill from the fog colour (the haze of the sky round the
  // island) and a warm bounce from below; checked about once a second, as the mood changes it.
  let checkIn = 0;
  const groundTint = c('#8a7a56');
  function updateFill() {
    let hemi = false;
    scene.traverseVisible((x) => {
      if ((x.isHemisphereLight || x.isAmbientLight) && x.intensity > 0.05) hemi = true;
    });
    const fogC = scene.fog?.color;
    if (hemi || !scene.environment || !fogC) {
      uniforms.uSkyFill.value.setRGB(0, 0, 0);
      uniforms.uGroundFill.value.setRGB(0, 0, 0);
      return;
    }
    const k = (scene.environmentIntensity ?? 1) * Math.PI;
    uniforms.uSkyFill.value.copy(fogC).multiplyScalar(0.55 * k);
    uniforms.uGroundFill.value.copy(fogC).multiply(groundTint).multiplyScalar(0.3 * k);
  }

  return {
    mesh,
    count,
    stats: field.stats,
    /** Share of the blades drawn (0..1): the world thins the grass on devices that stay too slow. */
    setDensity(f) {
      density = Math.min(1, Math.max(0, f));
      for (const p of parts) p.g.instanceCount = Math.round(p.n * density);
    },
    get density() {
      return density;
    },
    update(dt, t, camera, player, night = 0) {
      void night; // the scene's lights carry the mood
      cullFar(camera);
      if (wind === ownWind) ownWind.value = reducedMotion ? 0 : t;
      checkIn -= dt || 0;
      if (checkIn <= 0) {
        updateFill();
        checkIn = 1;
      }
      if (player) uniforms.uPlayer.value.set(player.x, player.y, player.z);
      else uniforms.uPlayer.value.set(1e4, -1e4, 1e4);
    },
    dispose() {
      scene.remove(mesh);
      for (const p of parts) p.g.dispose();
      mat.dispose();
    },
  };
}

/**
 * Sort the instances into square cells of `cell` metres (by root x, z), each cell's instances shuffled
 * (seeded), so that drawing the first part of a cell thins it evenly. Returns the cells with their own
 * instance arrays and bounds.
 */
export function cellChunks(iA, iB, count, cell) {
  const cells = new Map();
  for (let n = 0; n < count; n++) {
    const k = `${Math.floor(iA[n * 4] / cell)},${Math.floor(iA[n * 4 + 2] / cell)}`;
    let c = cells.get(k);
    if (!c) cells.set(k, (c = []));
    c.push(n);
  }
  let s = 0x2f6b1d3 >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [];
  for (const list of cells.values()) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    const n = list.length;
    const a = new Float32Array(n * 4);
    const b = new Uint8Array(n * 4);
    const ch = { iA: a, iB: b, n, minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
    for (let i = 0; i < n; i++) {
      const src = list[i];
      a.set(iA.subarray(src * 4, src * 4 + 4), i * 4);
      b.set(iB.subarray(src * 4, src * 4 + 4), i * 4);
      const x = iA[src * 4];
      const y = iA[src * 4 + 1];
      const z = iA[src * 4 + 2];
      if (x < ch.minX) ch.minX = x;
      if (x > ch.maxX) ch.maxX = x;
      if (y < ch.minY) ch.minY = y;
      if (y > ch.maxY) ch.maxY = y;
      if (z < ch.minZ) ch.minZ = z;
      if (z > ch.maxZ) ch.maxZ = z;
    }
    out.push(ch);
  }
  return out;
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
attribute vec4 iA; // root x, y, z, yaw + 8 * lushness step (0..15)
attribute vec4 iB; // height (m), width (0..1), tone (0..0.98; 251..254 of 255 = flower kinds, 255 = seed head), seed
attribute float aBlade; // which blade of the tuft
varying float vH; varying float vTone; varying float vFlower; varying float vGust; varying float vLush;
varying vec3 vWorld; varying vec3 vN; varying float vSeed;
${NOISE_GLSL}
void main(){
  float seed = iB.w;
  float k = aBlade;
  float hk = fract(seed * 13.71 + k * 0.618);
  vec3 root = iA.xyz;
  // the tuft: blades round the first one, a little shorter
  vec2 off = (vec2(fract(seed * 31.1 + k * 0.37), fract(seed * 17.3 + k * 0.73)) - 0.5) * (k > 0.5 ? 0.085 : 0.0);
  root.xz += off;
  // thin out with distance: each blade has its own cut-off, so the field gets sparser before it ends
  float d = distance(root.xz, cameraPosition.xz) + abs(root.y - cameraPosition.y) * 0.5;
  float cut = mix(uFade.x, uFade.y, fract(seed * 7.31 + 0.13 + k * 0.29));
  float fk = 1.0 - smoothstep(cut - 3.0, cut, d);
  if (fk < 0.002) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; } // clipped: no fragments

  float tone8 = iB.z * 255.0;
  float flower = (tone8 > 250.5 && k < 0.5) ? floor(tone8 - 250.5) : -1.0; // 0..3 flowers, 4 seed head
  vFlower = flower;
  vTone = tone8 > 250.5 ? 0.5 : iB.z / 0.98;
  vLush = floor(iA.w / 8.0) / 15.0;
  vSeed = fract(seed * 5.3 + k * 0.41);

  float h = iB.x * sqrt(fk) * (k > 0.5 ? mix(0.55, 0.95, hk) : 1.0);
  float w = (0.007 + 0.017 * iB.y) * uWidth * mix(0.6, 1.0, fk) * (k > 0.5 ? mix(0.75, 1.05, hk) : 1.0);
  float s = position.y;
  float x = position.x;
  if (flower >= 0.0) {
    if (flower > 3.5) {
      // seed head: a thin stem ending in a slim spike
      if (s > 0.1 && s < 0.9) { s = 0.7; x *= 0.55; } else if (s < 0.1) x *= 0.3; else x *= 0.8;
      h *= 1.25;
    } else if (s > 0.1 && s < 0.9) { s = 0.86; x *= 1.9; } else if (s < 0.1) x *= 0.35;
  }

  float yaw = mod(iA.w, 8.0) + k * 2.1 + hk;
  vec2 across = vec2(cos(yaw), sin(yaw));
  vec2 fwd = vec2(-across.y, across.x);

  // wind: broad gusts travelling across the field, plus a quick flutter per blade
  vec2 wdir = vec2(0.94, 0.34);
  float gust = gn(root.xz * 0.085 - wdir * uWind * 0.55);
  gust = smoothstep(0.42, 0.88, gust) * 0.85 + 0.15 * gn(root.xz * 0.3 - wdir * uWind * 1.3);
  float flutter = sin(uWind * 2.3 + seed * 6.2831 + k * 1.7 + dot(root.xz, wdir) * 0.8) * 0.08
                + sin(uWind * 4.1 + seed * 19.0 + k * 3.1) * 0.03;
  vGust = gust;
  float lean = 0.1 + 0.32 * fract(seed * 3.7 + k * 0.53);
  vec2 bend = fwd * lean + wdir * (0.08 + gust * 0.5 + flutter) + fwd * flutter * 0.5;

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
  // the blade faces fwd; tipped up so the turf lights softly like the ground it grows from
  vN = normalize(vec3(fwd.x - bend.x * 0.6, 0.55 + 0.3 * s, fwd.y - bend.y * 0.6));
  vec4 worldPosition = modelMatrix * vec4(p, 1.0);
  vWorld = worldPosition.xyz;
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  vec3 transformedNormal = normalMatrix * vec3(0.0, 1.0, 0.0); // shadow lookup as for the ground it grows from
  #include <shadowmap_vertex>
  #include <fog_vertex>
}`;

export const GRASS_FRAG = /* glsl */ `
uniform vec3 uRoot; uniform vec3 uTip; uniform vec3 uDry; uniform vec3 uLush; uniform vec3 uTrans;
uniform vec3 uFlowerA; uniform vec3 uFlowerB; uniform vec3 uFlowerC; uniform vec3 uFlowerD; uniform vec3 uSeedC;
uniform vec3 uSkyFill; uniform vec3 uGroundFill;
varying float vH; varying float vTone; varying float vFlower; varying float vGust; varying float vLush;
varying vec3 vWorld; varying vec3 vN; varying float vSeed;
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${NOISE_GLSL}
void main(){
  float s = clamp(vH, 0.0, 1.0);
  // albedo: green from root to tip, dry straw patches (broad noise + the placement's tone), lush dark green by
  // water and walls, each blade a little different
  float patchN = gn(vWorld.xz * 0.11 + 3.7) * 0.65 + gn(vWorld.xz * 0.43 - 1.3) * 0.35;
  float dry = smoothstep(0.5, 0.82, patchN * 0.6 + vTone * 0.55) * (1.0 - vLush);
  vec3 tip = mix(uTip, uDry, dry);
  vec3 root = mix(uRoot, uRoot * vec3(1.15, 1.05, 0.7), dry * 0.6);
  vec3 alb = mix(root, tip, smoothstep(0.0, 1.0, s));
  alb = mix(alb, uLush * mix(0.8, 1.1, s), vLush * 0.75);
  alb *= 0.82 + 0.36 * vSeed;
  // dry blades bleach toward the tip
  alb = mix(alb, uDry * 1.15, dry * smoothstep(0.55, 1.0, s) * 0.45 * vSeed);
  if (vFlower > -0.5 && s > 0.62) {
    if (vFlower > 3.5) alb = uSeedC * (0.85 + 0.3 * vSeed);
    else if (s > 0.78) alb = vFlower < 0.5 ? uFlowerA : vFlower < 1.5 ? uFlowerB : vFlower < 2.5 ? uFlowerC : uFlowerD;
  }

  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N.xz = -N.xz;
  vec3 Nv = normalize((viewMatrix * vec4(N, 0.0)).xyz);
  vec3 V = normalize(cameraPosition - vWorld);
  // contact shadow and occlusion in the turf
  float ao = mix(0.32, 1.0, smoothstep(0.0, 0.55, s));
  vec3 col = vec3(0.0);
  // the sun's near shadow map only (a second, far cascade is for the world's own materials)
  float shadow = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  {
    DirectionalLightShadow ds = directionalLightShadows[ 0 ];
    shadow = receiveShadow ? getShadow( directionalShadowMap[ 0 ], ds.shadowMapSize, ds.shadowIntensity, ds.shadowBias, ds.shadowRadius, vDirectionalShadowCoord[ 0 ] ) : 1.0;
  }
  #endif

  // sky and ground fill
  vec3 irr = ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
  for (int i = 0; i < NUM_HEMI_LIGHTS; i++) irr += getHemisphereLightIrradiance(hemisphereLights[i], Nv);
  #endif
  irr += mix(uGroundFill, uSkyFill, N.y * 0.5 + 0.5);
  col += irr * BRDF_Lambert(alb) * ao;

  // the sun: diffuse on the lit face, light through the blade when it comes from behind
  #if NUM_DIR_LIGHTS > 0
  vec3 Lv = directionalLights[0].direction; // view space
  vec3 Lw = normalize((vec4(Lv, 0.0) * viewMatrix).xyz);
  vec3 sunC = directionalLights[0].color;
  float ndl = max(dot(N, Lw), 0.0);
  float back = pow(max(dot(-V, Lw), 0.0), 4.0) * 0.75 + max(-dot(N, Lw), 0.0) * 0.35;
  vec3 trans = uTrans * mix(alb, vec3(dot(alb, vec3(0.33))), 0.2) * back * smoothstep(0.1, 0.9, s);
  // wind waves: the bent blades catch a little more light
  float wave = 1.0 + vGust * s * 0.12;
  col += sunC * RECIPROCAL_PI * (alb * ndl * wave * mix(0.55, 1.0, ao) + trans) * shadow;
  // the waxy blade surface: a soft highlight toward the sun (stronger at grazing view)
  vec3 Hw = normalize(Lw + V);
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  col += sunC * pow(max(dot(N, Hw), 0.0), 28.0) * fres * 0.9 * shadow * smoothstep(0.2, 0.8, s);
  #endif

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
  const outL = [];
  const stats = { flatArea: +area.toFixed(1), candidates: 0, blocked: 0, sparse: 0, flowers: 0, seeds: 0 };
  let mult = 2.3; // about 1 in 2 candidates is kept by the density
  for (let pass = 0; pass < 4; pass++) {
    outX.length = outY.length = outZ.length = outH.length = outT.length = outL.length = 0;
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
          } else if (h > 0.3 && rand() < 0.035) {
            tone = 1; // a seed head standing out of the taller grass
          }
          outX.push(x);
          outY.push(heightAt(x, z));
          outZ.push(z);
          outH.push(h);
          outT.push(tone);
          outL.push(Math.max(nearWall, nearWater, nearObst * 0.55));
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
    // yaw (0..2π) plus 8 × lushness step (0..15): decoded with mod / floor in the shader
    iA[n * 4 + 3] = rand() * Math.PI * 2 + 8 * Math.round(Math.min(1, outL[i]) * 15);
    iB[n * 4] = Math.round(Math.min(1, outH[i]) * 255);
    iB[n * 4 + 1] = Math.round(rand() * 255);
    iB[n * 4 + 2] = Math.round(outT[i] * 255);
    iB[n * 4 + 3] = Math.round(rand() * 255);
    if (iB[n * 4 + 2] === 255) stats.seeds++;
    else if (iB[n * 4 + 2] > 250) stats.flowers++;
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

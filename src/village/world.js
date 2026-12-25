// Village world: a small walkable three.js village in an original anime cel-shaded look. Every building, prop,
// skill object, the ground and the player character are modelled in SCULTA (sources in /sculta, built to
// /public/models/*.glb by `npm run models`). The player walks with keys, the touch joystick or tap-to-move;
// reading a notice board zooms the camera in and hands over to the HTML panel (onOpen).
//
// Light on phones: static meshes are baked into a handful of merged meshes with vertex colours and a surface kind
// per vertex (a few draw calls in all); the painted anime shading (soft two-tone light, cool shadows, brush noise,
// height-field contact AO, haze) lives in those few material shaders, outlines are thin tinted inverted hulls,
// shadows, bloom and the post colour grade only on high-tier devices, pixel ratio capped, and the loop sleeps
// while the village is off screen.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createControls } from './controls.js';
import * as layout from './layout.js';
import { createAtmosphere } from './atmos.js';
import { createGrass } from './grass.js';
import { createMinimap } from './minimap.js';
import { createPlayer } from './player.js';
import * as seasons from './seasons.js';
import trees from './trees.json';

// layout names; the terraced-island ones are read defensively so an older layout still loads
const { GROUND_RADIUS, HOUSES, PLAYER_VRM, PLAZA, SKILLS } = layout;
const SPAWN = layout.SPAWN || { x: 0, z: 4.4 };
const DECOR_SPOTS = layout.DECOR_SPOTS || null;

const PLAYER_R = 0.32;
const WALK_SPEED = 3.2;
const RUN_SPEED = 5.4; // Shift on a keyboard, or the stick pushed to its rim
// apex v²/2g ≈ 1.21 m; with STEP_UP that reaches a ledge ~1.6 m high, so a hop climbs one 1.5 m tier
const JUMP_V = 5.6; // m/s up
const GRAVITY = 13;

// <ground-helpers> pure height-field helpers (copied verbatim into the node tests)
/** Highest rise the feet can step onto without jumping (stairs, kerbs). */
const STEP_UP = 0.42;
/** Within one grid cell, a height spread above this is a cliff (terrace wall), not a slope. */
const CLIFF = 0.6;
/** Ground that falls away more than this under a grounded player starts a fall instead of a snap. */
const SNAP_DOWN = 0.45;
/** How far ahead of the feet a move also checks the ground, so the body stays off walls and rims. */
const LEAD = 0.26;

/**
 * trees.ground → { x0, z0, cell, nx, nz, h: Float32Array } (NaN = void), or null for flat ground at y 0.
 * data is base64 of nx*nz bytes, index iz*nx+ix, sample point (x0+ix*cell, z0+iz*cell); v → v*step m, 255 void.
 */
export function decodeGround(g) {
  if (!g || typeof g.data !== 'string' || !(g.nx > 0) || !(g.nz > 0) || !(g.cell > 0)) return null;
  let bin;
  try {
    bin = atob(g.data);
  } catch {
    return null;
  }
  const n = g.nx * g.nz;
  if (bin.length !== n) {
    console.warn('[village] ground: expected', n, 'samples, got', bin.length);
    return null;
  }
  const h = new Float32Array(n);
  const step = g.step || 0.1;
  for (let i = 0; i < n; i++) {
    const v = bin.charCodeAt(i);
    h[i] = v === 255 ? Number.NaN : v * step;
  }
  return { x0: g.x0, z0: g.z0, cell: g.cell, nx: g.nx, nz: g.nz, h };
}

function sampleAt(G, ix, iz) {
  return ix < 0 || iz < 0 || ix >= G.nx || iz >= G.nz ? Number.NaN : G.h[iz * G.nx + ix];
}

/**
 * Ground height at (x, z): bilinear over the 4 samples around it. Where one of them is void, or the 4 span a
 * cliff (a terrace wall), the nearest non-void of them, so walls stand halfway between samples. NaN: all void.
 */
export function groundHeight(G, x, z) {
  if (!G) return 0;
  const fx = (x - G.x0) / G.cell;
  const fz = (z - G.z0) / G.cell;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const a = sampleAt(G, ix, iz);
  const b = sampleAt(G, ix + 1, iz);
  const c = sampleAt(G, ix, iz + 1);
  const d = sampleAt(G, ix + 1, iz + 1);
  if (a === a && b === b && c === c && d === d) {
    const lo = Math.min(a, b, c, d);
    const hi = Math.max(a, b, c, d);
    if (hi - lo <= CLIFF) return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  }
  let best = Number.NaN;
  let bd = Infinity;
  const pick = (v, ox, oz) => {
    if (v !== v) return;
    const dd = (ox - tx) ** 2 + (oz - tz) ** 2;
    if (dd < bd) {
      bd = dd;
      best = v;
    }
  };
  pick(a, 0, 0);
  pick(b, 1, 0);
  pick(c, 0, 1);
  pick(d, 1, 1);
  return best;
}

/** True where the nearest sample is void (or off the grid). Flat ground (no field) is never void. */
export function isVoidAt(G, x, z) {
  if (!G) return false;
  const ix = Math.round((x - G.x0) / G.cell);
  const iz = Math.round((z - G.z0) / G.cell);
  const v = sampleAt(G, ix, iz);
  return v !== v;
}

/**
 * May feet at height `foot` move from (fx, fz) to (tx, tz)? The way there, and a point LEAD further on, is
 * marched in short steps: each must be land no more than STEP_UP above the highest ground met so far, so a
 * slope (stairs) climbs at any frame rate while a wall (a jump within one step) blocks. Going down is always
 * allowed (the player then falls).
 */
export function walkable(G, fx, fz, tx, tz, foot) {
  if (!G) return true;
  const dx = tx - fx;
  const dz = tz - fz;
  const d = Math.hypot(dx, dz);
  const total = d + (d > 1e-6 ? LEAD : 0);
  const n = Math.max(1, Math.ceil(total / 0.1));
  const ux = d > 1e-6 ? dx / d : 0;
  const uz = d > 1e-6 ? dz / d : 0;
  let top = foot;
  for (let i = 1; i <= n; i++) {
    const u = (total * i) / n;
    const x = fx + ux * u;
    const z = fz + uz * u;
    if (isVoidAt(G, x, z)) return false;
    const h = groundHeight(G, x, z);
    if (!(h === h) || h > top + STEP_UP) return false;
    if (h > top) top = h;
  }
  return true;
}

/**
 * Vertical step for the feet: s = { footY, vy, air }. Grounded feet follow the ground (snapping down small
 * drops like stairs); a bigger drop, or a jump, makes them airborne under gravity until they land.
 */
export function stepVertical(s, ground, dt, gravity) {
  const g = ground === ground ? ground : -Infinity;
  if (!s.air) {
    if (g === -Infinity) {
      s.air = true;
      s.vy = 0;
    } else if (g < s.footY - SNAP_DOWN) {
      s.air = true;
      s.vy = 0;
    } else {
      s.footY = g;
      s.vy = 0;
      return s;
    }
  }
  s.vy -= gravity * dt;
  s.footY += s.vy * dt;
  if (s.footY <= g) {
    s.footY = g;
    if (s.vy <= 0) {
      s.vy = 0;
      s.air = false;
    }
  }
  return s;
}

/** Critically damped follow (SmoothDamp): returns the new value, keeps its velocity in st.v. */
export function smoothDamp(cur, target, st, smoothTime, dt) {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = omega * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const temp = (st.v + omega * change) * dt;
  st.v = (st.v - omega * temp) * e;
  return target + (change + temp) * e;
}
// </ground-helpers>

const GROUND = decodeGround(trees.ground);
/** Ground height, 0 where there is no height field and for void (for placing things). */
const groundOr0 = (x, z) => {
  const h = groundHeight(GROUND, x, z);
  return h === h ? h : 0;
};
/** An item's own y if the layout gives one, else the ground under it. */
const yOf = (o) => (Number.isFinite(o?.y) ? o.y : groundOr0(o.x, o.z));
// Third-person camera behind the player: distance, height of the look point, default pitch (radians).
const CAM_DIST = 4.6;
const CAM_DIST_NARROW = 6.4;
const CAM_DIST_MIN = 2.4;
const CAM_DIST_MAX = 9;
const CAM_LOOK_Y = 1.45;
// over-the-shoulder: the look point and camera sit this far to the player's right
const CAM_SHOULDER = 0.42;
const PITCH_MIN = 0.08;
// the follow camera stays at least this high above the ground under it
const CAM_CLEAR = 0.45;
const PITCH_MAX = 0.95;

/** A colour from linear values (light multipliers, not display colours). */
const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

const MOOD = {
  // misty morning over the floating islands; night is the alternative mood
  dayTop: new THREE.Color('#6fb2e3'),
  dayBot: new THREE.Color('#eaf4f1'),
  nightTop: new THREE.Color('#07061a'),
  nightBot: new THREE.Color('#2b2263'),
  dayFog: new THREE.Color('#d6e8ea'),
  nightFog: new THREE.Color('#1d1946'),
  sun: new THREE.Color('#ffe6c2'),
  moon: new THREE.Color('#9aa8ff'),
  dayHemi: new THREE.Color('#fff3e4'),
  nightHemi: new THREE.Color('#7470e0'),
  dayGround: new THREE.Color('#7f86b8'),
  nightGround: new THREE.Color('#3a2f6e'),
  daySea: new THREE.Color('#3cc5f8'),
  nightSea: new THREE.Color('#123a6b'),
  // painted shading (linear multipliers on the albedo): cool shadow side, warm lit side, sky fill, rim
  dayShade: lin(0.43, 0.45, 0.74),
  nightShade: lin(0.16, 0.19, 0.45),
  dayLit: lin(1.02, 0.96, 0.84),
  nightLit: lin(0.42, 0.48, 0.86),
  daySkyFill: lin(0.06, 0.085, 0.14),
  nightSkyFill: lin(0.03, 0.04, 0.1),
  dayRim: lin(0.78, 0.9, 1.0),
  nightRim: lin(0.36, 0.46, 0.98),
  // atmospheric haze toward the horizon, and the cloud sea's mist under the island
  dayHaze: new THREE.Color('#dbeaf0'),
  nightHaze: new THREE.Color('#1b2152'),
  dayCloud: new THREE.Color('#eef3f7'),
  nightCloud: new THREE.Color('#2c3166'),
};
const lerp = THREE.MathUtils.lerp;

// ------------------------------------------------------------ painted anime shading (shared pieces)
/** Surface kinds (per vertex in baked meshes): how the shader paints them. */
const KIND = { plain: 0, ground: 1, cliff: 2, wood: 3, canopy: 4, plant: 5, stone: 6, water: 8 };
/** Surface kind from a material name (see the names in sculta/village.sculta). */
function kindOf(name = '') {
  if (/^(grass|moss|earth|dirt|path|sand|soil|field)/i.test(name)) return KIND.ground;
  if (/^(cliff|rock|mountain|crag)/i.test(name)) return KIND.cliff;
  if (/^(wood|trunk|rope|bark|plank|bamboo)/i.test(name)) return KIND.wood;
  if (/^leaf_(tree|sakura|olive|pine|bush|canopy|maple|palm|hedge)/i.test(name)) return KIND.canopy;
  if (/^leaf_(grass|flower|fern|reed|moss)/i.test(name)) return KIND.plant;
  if (/^(stone|cobble|pebble)/i.test(name)) return KIND.stone;
  if (/^water/i.test(name)) return KIND.water;
  return KIND.plain;
}

/**
 * The height field as an RGBA8 texture for the shaders: R ground height (R*255*step m), G baked ambient
 * occlusion on the ground (1 = open), B void, A land blurred over ~1 m (water foam near the shore).
 * info: (x0 - cell/2, z0 - cell/2, 1/(nx*cell), 1/(nz*cell)) maps world xz to texture uv.
 */
function groundTexture(G) {
  const nx = G ? G.nx : 1;
  const nz = G ? G.nz : 1;
  const step = G ? (G.step ?? 0.025) : 0.025;
  const data = new Uint8Array(nx * nz * 4);
  const land = new Float32Array(nx * nz);
  for (let i = 0; i < nx * nz; i++) {
    const h = G ? G.h[i] : 0;
    const v = h === h;
    data[i * 4] = v ? Math.max(0, Math.min(254, Math.round(h / step))) : 0;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = v ? 0 : 255;
    land[i] = v ? 1 : 0;
  }
  // land mask blurred twice with a 5x5 box: a soft ~1 m band either side of every shore
  let a = land;
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(nx * nz);
    for (let iz = 0; iz < nz; iz++)
      for (let ix = 0; ix < nx; ix++) {
        let s = 0;
        let k = 0;
        for (let dz = -2; dz <= 2; dz++)
          for (let dx = -2; dx <= 2; dx++) {
            const x = ix + dx;
            const z = iz + dz;
            if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
            s += a[z * nx + x];
            k++;
          }
        b[iz * nx + ix] = s / k;
      }
    a = b;
  }
  for (let i = 0; i < nx * nz; i++) data[i * 4 + 3] = Math.round(a[i] * 255);
  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  const cell = G ? G.cell : 1;
  const x0 = G ? G.x0 : 0;
  const z0 = G ? G.z0 : 0;
  return {
    tex,
    data,
    step: step * 255,
    info: new THREE.Vector4(x0 - cell / 2, z0 - cell / 2, 1 / (nx * cell), 1 / (nz * cell)),
  };
}

/**
 * Bake ambient occlusion into the ground texture's G channel: soft shade under tree canopies and around
 * trunks, houses and props standing on the ground, and a dark band at the foot of every terrace wall.
 * `soft` scales it down where real shadow maps already do part of the job.
 */
function bakeGroundAO(G, gt, obstacles, soft = 1) {
  if (!G) return;
  const { nx, nz, cell, x0, z0, h } = G;
  const ao = new Float32Array(nx * nz).fill(1);
  const R = Math.ceil(1.0 / cell);
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      const v = h[iz * nx + ix];
      if (v !== v) continue;
      let best = 0;
      for (let dz = -R; dz <= R; dz++)
        for (let dx = -R; dx <= R; dx++) {
          const x = ix + dx;
          const z = iz + dz;
          if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
          const w = h[z * nx + x];
          if (!(w - v > 0.6)) continue;
          const d = Math.hypot(dx, dz) * cell;
          if (d < 1.0) best = Math.max(best, 1 - d / 1.0);
        }
      ao[iz * nx + ix] = 1 - 0.45 * soft * best * best;
    }
  for (const o of obstacles) {
    const reach = o.canopy ? o.r + 1.5 : o.r + 0.75;
    const amt = (o.canopy ? 0.32 : o.edge ? 0.22 : 0.36) * soft;
    const i0 = Math.max(0, Math.floor((o.x - reach - x0) / cell));
    const i1 = Math.min(nx - 1, Math.ceil((o.x + reach - x0) / cell));
    const j0 = Math.max(0, Math.floor((o.z - reach - z0) / cell));
    const j1 = Math.min(nz - 1, Math.ceil((o.z + reach - z0) / cell));
    for (let iz = j0; iz <= j1; iz++)
      for (let ix = i0; ix <= i1; ix++) {
        const v = h[iz * nx + ix];
        if (v !== v || v < o.y0 - 0.4 || v > o.y1 + 0.4) continue;
        const d = Math.hypot(x0 + ix * cell - o.x, z0 + iz * cell - o.z);
        const k = 1 - THREE.MathUtils.smoothstep(d, o.r * 0.5, reach);
        if (k > 0) ao[iz * nx + ix] = Math.min(ao[iz * nx + ix], 1 - amt * k);
      }
  }
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      let s = 0;
      let k = 0;
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = ix + dx;
          const z = iz + dz;
          if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
          s += ao[z * nx + x];
          k++;
        }
      gt.data[(iz * nx + ix) * 4 + 1] = Math.round((s / k) * 255);
    }
  gt.tex.needsUpdate = true;
}

/** Welded copy of a geometry for an outline hull: smooth normals over shared positions, colour per vertex. */
function hullGeometry(src, fill) {
  const pos = src.getAttribute('position');
  const col = src.getAttribute('color');
  const n = pos.count;
  const map = new Map();
  const remap = new Uint32Array(n);
  const P = [];
  const C = [];
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    let j = map.get(key);
    if (j === undefined) {
      j = P.length / 3;
      map.set(key, j);
      P.push(x, y, z);
      if (col) C.push(col.getX(i), col.getY(i), col.getZ(i));
      else C.push(fill.r, fill.g, fill.b);
    }
    remap[i] = j;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  const idx = src.index ? Array.from(src.index.array, (k) => remap[k]) : Array.from(remap);
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Connected pieces of a non-indexed geometry (triangles sharing a corner), as a triangle -> piece map. */
function pieces(g) {
  const p = g.attributes.position.array;
  const tris = p.length / 9;
  const parent = new Int32Array(tris);
  for (let i = 0; i < tris; i++) parent[i] = i;
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const seen = new Map();
  for (let v = 0; v < tris * 3; v++) {
    const key = `${Math.round(p[v * 3] * 500)},${Math.round(p[v * 3 + 1] * 500)},${Math.round(p[v * 3 + 2] * 500)}`;
    const t = (v / 3) | 0;
    const o = seen.get(key);
    if (o === undefined) seen.set(key, t);
    else {
      const a = find(o);
      const b = find(t);
      if (a !== b) parent[a] = b;
    }
  }
  const id = new Int32Array(tris);
  const ids = new Map();
  for (let t = 0; t < tris; t++) {
    const r = find(t);
    if (!ids.has(r)) ids.set(r, ids.size);
    id[t] = ids.get(r);
  }
  // bounds per piece
  const count = ids.size;
  const lo = new Float32Array(count * 3).fill(Infinity);
  const hi = new Float32Array(count * 3).fill(-Infinity);
  for (let v = 0; v < tris * 3; v++) {
    const k = id[(v / 3) | 0] * 3;
    for (let a = 0; a < 3; a++) {
      lo[k + a] = Math.min(lo[k + a], p[v * 3 + a]);
      hi[k + a] = Math.max(hi[k + a], p[v * 3 + a]);
    }
  }
  return { id, lo, hi, count };
}

/**
 * Leaf canopies as soft cushions: normals bent outward from each leaf clump's centre, colour darker toward
 * the inside and the bottom, a slight hue shift per clump.
 */
function cushion(g, amount) {
  const p = g.attributes.position.array;
  const n = g.attributes.normal.array;
  const c = g.attributes.color.array;
  const { id, lo, hi, count } = pieces(g);
  const jit = new Float32Array(count);
  for (let i = 0; i < count; i++) jit[i] = Math.sin(i * 12.9898 + lo[i * 3] * 78.233) * 0.5;
  for (let v = 0; v < p.length / 3; v++) {
    const k = id[(v / 3) | 0];
    const cx = (lo[k * 3] + hi[k * 3]) / 2;
    const cy = (lo[k * 3 + 1] + hi[k * 3 + 1]) / 2;
    const cz = (lo[k * 3 + 2] + hi[k * 3 + 2]) / 2;
    const rad = Math.max(1e-3, Math.hypot(hi[k * 3] - lo[k * 3], hi[k * 3 + 1] - lo[k * 3 + 1], hi[k * 3 + 2] - lo[k * 3 + 2]) / 2);
    let dx = p[v * 3] - cx;
    let dy = p[v * 3 + 1] - cy;
    let dz = p[v * 3 + 2] - cz;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;
    let nx = n[v * 3] + (dx - n[v * 3]) * amount;
    let ny = n[v * 3 + 1] + (dy - n[v * 3 + 1]) * amount;
    let nz = n[v * 3 + 2] + (dz - n[v * 3 + 2]) * amount;
    const nl = Math.hypot(nx, ny, nz) || 1;
    n[v * 3] = nx / nl;
    n[v * 3 + 1] = ny / nl;
    n[v * 3 + 2] = nz / nl;
    const inner = Math.min(1, len / rad);
    const f = (0.8 + 0.26 * (dy * 0.5 + 0.5)) * (0.86 + 0.14 * inner);
    const j = jit[k] * 0.08;
    c[v * 3] *= f * (1 + j);
    c[v * 3 + 1] *= f * (1 + j * 0.4);
    c[v * 3 + 2] *= f * (1 - j * 0.6);
  }
}

/** Grass tufts and flowers: normals tipped up like the ground they grow from, darker at the base. */
function tufts(g) {
  const p = g.attributes.position.array;
  const n = g.attributes.normal.array;
  const c = g.attributes.color.array;
  const { id, lo, hi } = pieces(g);
  for (let v = 0; v < p.length / 3; v++) {
    const k = id[(v / 3) | 0];
    const nx = n[v * 3] * 0.35;
    const ny = n[v * 3 + 1] * 0.35 + 0.65;
    const nz = n[v * 3 + 2] * 0.35;
    const nl = Math.hypot(nx, ny, nz) || 1;
    n[v * 3] = nx / nl;
    n[v * 3 + 1] = ny / nl;
    n[v * 3 + 2] = nz / nl;
    const t = THREE.MathUtils.clamp((p[v * 3 + 1] - lo[k * 3 + 1]) / Math.max(0.05, hi[k * 3 + 1] - lo[k * 3 + 1]), 0, 1);
    const f = 0.7 + 0.36 * t;
    c[v * 3] *= f;
    c[v * 3 + 1] *= f;
    c[v * 3 + 2] *= f;
  }
}

/** Foliage sway, on world-space positions (`p` is the vec3 to move). */
const WIND_GLSL = (p) =>
  `{float wh=clamp(0.2+(${p}.y-0.3)*0.3,0.,1.);${p}.x+=sin(uWind*1.7+${p}.x*0.45+${p}.z*0.3)*0.05*wh;${p}.z+=cos(uWind*1.3+${p}.x*0.3-${p}.z*0.5)*0.04*wh;}`;

/** Colour grade (display space): shadows lifted toward blue, warm highlights, richer mid-tones. */
const GRADE_GLSL = /* glsl */ `
vec3 aGrade(vec3 c){
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c += (1.0 - smoothstep(0.0, 0.42, l)) * vec3(-0.004, 0.008, 0.032);
  c += smoothstep(0.55, 1.0, l) * vec3(0.028, 0.012, -0.02);
  float m = 1.0 - abs(l - 0.5) * 2.0;
  c = mix(vec3(l), c, 1.0 + 0.2 * m);
  // a gentle S-curve: a little more depth in the darks and sparkle in the lights
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
  return clamp(c, 0.0, 1.0);
}`;

/**
 * Outline hull: thin, tinted from the object's own colour (a darker, richer shade of it), fading out with
 * distance (none beyond ~45 m) and into the haze, so far scenery reads as painted, not inked.
 */
const outlineVS = (wind) => /* glsl */ `
uniform float thick; uniform float uWind; uniform vec4 uFog;
#ifndef USE_COLOR
uniform vec3 uLine;
#endif
varying vec3 vC; varying float vF;
void main(){
  vec3 pp = position;
  ${wind ? WIND_GLSL('pp') : ''}
  vec4 mv = modelViewMatrix * vec4(pp, 1.0);
  float dz = -mv.z;
  vec3 n = normalize(normalMatrix * normal);
  mv.xyz += n * thick * clamp(dz, 1.0, 40.0) * (1.0 - smoothstep(26.0, 45.0, dz));
  gl_Position = projectionMatrix * mv;
#ifdef USE_COLOR
  float l = dot(color, vec3(0.299, 0.587, 0.114));
  vC = max(mix(vec3(l), color, 1.45), 0.0) * mix(0.27, 0.11, clamp(l, 0.0, 1.0)) + vec3(0.006, 0.004, 0.014);
#else
  vC = uLine;
#endif
  vF = (1.0 - exp(-max(dz - uFog.x, 0.0) * uFog.y)) * uFog.z;
}`;
const OUTLINE_FS = /* glsl */ `
uniform vec3 uFogCol; varying vec3 vC; varying float vF;
void main(){ gl_FragColor = linearToOutputTexel(vec4(vC, 1.0)); gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogCol, vF); }`;

const ART_VS_HEAD = /* glsl */ `
uniform float uWind;
varying vec3 vWp;
#ifdef ART_ATTR
attribute float aKind; varying float vKind;
#endif
`;
const ART_VS_BODY = /* glsl */ `
vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
#ifdef ART_ATTR
vKind = aKind;
#endif
`;
const ART_FS_HEAD = /* glsl */ `
uniform vec3 uShade; uniform vec3 uLit; uniform vec3 uSkyFill; uniform vec3 uRim; uniform vec3 uSkyCol;
uniform vec3 uFogCol; uniform vec3 uFogLow; uniform vec4 uFog;
uniform sampler2D uGround; uniform vec4 uGInfo; uniform float uGStep; uniform vec4 uPlayer;
uniform float uWind; uniform float uKind; uniform float uCloudSh;
varying vec3 vWp;
#ifdef ART_ATTR
varying float vKind;
#endif
float gNdl = 1.0; float gShadow = 1.0; vec3 gL = vec3(0.0, 1.0, 0.0);
float aH(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float aN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(aH(i), aH(i + vec2(1.0, 0.0)), f.x), mix(aH(i + vec2(0.0, 1.0)), aH(i + vec2(1.0, 1.0)), f.x), f.y); }
vec4 aGround(vec2 xz){ return texture2D(uGround, (xz - uGInfo.xy) * uGInfo.zw); }
${GRADE_GLSL}
`;
// the toon light model replaced: the light loop only records N·L, the sun direction and the shadow-map term
const ART_LIGHTS = /* glsl */ `
varying vec3 vViewPosition;
struct ToonMaterial { vec3 diffuseColor; };
void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {
  gNdl = dot( geometryNormal, directLight.direction );
  gL = directLight.direction;
#if NUM_DIR_LIGHTS > 0
  gShadow = clamp( dot( directLight.color, vec3( 1.0 ) ) / max( dot( directionalLights[ 0 ].color, vec3( 1.0 ) ), 1e-4 ), 0.0, 1.0 );
#endif
}
void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;
const ART_SHADE = /* glsl */ `
#ifdef ART_ATTR
  float kind = floor(vKind + 0.5);
#else
  float kind = uKind;
#endif
  bool leafy = kind > 3.5 && kind < 5.5;
  vec3 wN = inverseTransformDirection(normal, viewMatrix);
  vec3 V = normalize(vViewPosition);
  vec3 albedo = diffuseColor.rgb;
#if !defined(ART_LOW) && !defined(ART_WATER)
  {
    // brush pattern: world-space value noise on the plane the surface faces most
    vec3 an = abs(wN);
    vec2 uv = an.y > max(an.x, an.z) ? vWp.xz : (an.x > an.z ? vWp.zy : vWp.xy);
    float n1 = aN(uv * 0.45);
    float paint = (n1 - 0.5) * 0.07;
    if (kind > 0.5 && kind < 1.5) {
      float n2 = aN(uv * vec2(1.7, 4.3) + n1 * 2.3);
      paint = (n1 - 0.5) * 0.18 + (n2 - 0.5) * 0.16;
      // sunny yellow-green patches and cooler blue-green ones, like a painted meadow
      albedo = mix(albedo, albedo * vec3(1.1, 1.05, 0.78), smoothstep(0.55, 0.85, n1) * 0.7);
      albedo = mix(albedo, albedo * vec3(0.88, 0.98, 1.1), smoothstep(0.45, 0.15, n1) * 0.55);
    } else if (kind > 1.5 && kind < 2.5) {
      float n2 = aN(uv * vec2(2.4, 5.5) + n1 * 1.7);
      float band = smoothstep(0.35, 0.95, sin(vWp.y * 4.4 + n1 * 3.2));
      paint = (n2 - 0.5) * 0.13 + (n1 - 0.5) * 0.06 - band * 0.09;
      albedo *= mix(vec3(1.0), vec3(0.95, 0.96, 1.05), band);
    } else if (kind > 2.5 && kind < 3.5) {
      paint = (aN(uv * vec2(8.0, 0.9)) - 0.5) * 0.16;
    } else if (kind > 5.5 && kind < 6.5) {
      paint = (aN(uv * 2.6 + n1) - 0.5) * 0.13;
    }
  #ifdef ART_HIGH
    paint += (aN(uv * 9.0 + n1) - 0.5) * 0.05;
  #endif
    albedo *= 1.0 + paint;
  }
#endif
  // two-tone light: a soft but clear edge (wider on leaves), cool shadow side, warm lit side, sky fill
  float term = leafy ? smoothstep(-0.18, 0.28, gNdl) : smoothstep(-0.02, 0.07, gNdl);
  float lit = term * gShadow;
#ifndef ART_LOW
  // slow cloud shadows drifting over the island (day only)
  float cs = sin(vWp.x * 0.11 + vWp.z * 0.05 + uWind * 0.05) * sin(vWp.z * 0.13 - vWp.x * 0.04 - uWind * 0.035 + 1.7)
    + 0.35 * sin(vWp.x * 0.31 - vWp.z * 0.23 + uWind * 0.08);
  lit *= 1.0 - uCloudSh * smoothstep(0.28, 0.62, cs);
#endif
  vec3 Lc = mix(uShade, uLit, lit) * mix(0.9, 1.0, smoothstep(0.1, 0.8, gNdl));
  Lc += uSkyFill * (0.55 + 0.45 * wN.y) * (1.0 - 0.6 * lit);
  float ao = 1.0;
#ifndef ART_WATER
  {
    // contact AO: surfaces just above the ground in front of them; terrace walls darker toward their foot
    vec4 gs = aGround(vWp.xz + wN.xz * 0.35);
    float hh = vWp.y - gs.r * uGStep;
    float cliffy = kind > 1.5 && kind < 2.5 ? 1.0 : 0.0;
    float range = mix(0.6, 1.4, cliffy);
    ao -= 0.34 * (1.0 - smoothstep(0.0, range, hh)) * smoothstep(-0.6, -0.05, hh) * (1.0 - gs.b) * (1.0 - smoothstep(0.55, 0.85, wN.y));
    // baked shade on the ground itself (under trees, around trunks and houses, at the foot of walls)
    ao *= mix(1.0, gs.g, smoothstep(0.45, 0.8, wN.y) * (1.0 - smoothstep(0.08, 0.4, abs(hh))));
    // the island's underside fades cool and dark toward the cloud sea
    Lc *= mix(vec3(0.62, 0.66, 0.92), vec3(1.0), mix(1.0, smoothstep(-9.0, 0.4, vWp.y), cliffy));
    // the player's soft blob shadow on the ground under them
    float pd = length(vWp.xz - uPlayer.xz);
    ao *= 1.0 - uPlayer.w * (1.0 - smoothstep(0.1, 0.5, pd)) * (1.0 - smoothstep(0.05, 0.4, abs(vWp.y - uPlayer.y))) * smoothstep(0.3, 0.7, wN.y);
  }
#endif
  vec3 col = albedo * Lc * ao;
  // rim: sky-coloured on the lit side, a faint one on the shadow side
  float rimF = 1.0 - clamp(dot(normal, V), 0.0, 1.0);
  col += uRim * (smoothstep(0.62, 0.82, rimF) * lit * 0.24 + smoothstep(0.75, 0.96, rimF) * (1.0 - lit) * 0.07) * ao;
  // leaves glow where the sun shines through them from behind
  if (leafy) col += albedo * uLit * vec3(1.0, 1.08, 0.5) * pow(clamp(dot(-V, gL), 0.0, 1.0), 3.0) * (1.0 - 0.55 * lit) * 0.5;
#ifdef ART_WATER
  {
    float fres = pow(rimF, 3.0);
  #ifdef ART_FALL
    fres *= 0.4;
  #endif
    col = mix(col, uSkyCol * 1.05 + uSkyFill, fres * 0.45);
  #ifdef ART_FALL
    float wv = step(0.78, fract(vWp.y * 1.4 + uWind * 1.6 + sin(vWp.x * 5.0) * 0.2));
  #else
    float wv = step(0.86, sin(vWp.x * 2.6 + uWind * 1.1) * sin(vWp.z * 2.2 - uWind * 0.9) + 0.25 * sin(vWp.x * 7.0 + vWp.z * 5.0 + uWind * 2.0));
    // foam along the shore, broken up and drifting
    float shore = aGround(vWp.xz).a;
    float fn = aN(vWp.xz * 3.2 + vec2(uWind * 0.35, -uWind * 0.2));
    wv = max(wv, smoothstep(0.22, 0.5, shore + (fn - 0.5) * 0.25));
  #endif
    col = mix(col, vec3(0.95, 0.99, 1.0), wv * 0.8);
    diffuseColor.a = mix(diffuseColor.a, 1.0, wv * 0.7 + fres * 0.2);
  }
#endif
  vec3 outgoingLight = col + totalEmissiveRadiance;
`;
// atmospheric perspective: haze toward the horizon colour with distance, the cloud sea's mist below the island
const ART_HAZE = /* glsl */ `
{
  float d = length(vWp - cameraPosition);
  float f = (1.0 - exp(-max(d - uFog.x, 0.0) * uFog.y)) * uFog.z;
  float low = (1.0 - smoothstep(-12.0, 0.3, vWp.y)) * smoothstep(5.0, 28.0, d) * uFog.w;
  f = 1.0 - (1.0 - f) * (1.0 - 0.78 * low);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(uFogCol, uFogLow, low), f);
#ifdef ART_GRADE
  gl_FragColor.rgb = aGrade(gl_FragColor.rgb);
#endif
}
`;

/** Interactable things, in the ids the panel uses. */
export function villageItems() {
  const items = [
    { id: 'about', ...PLAZA.about, y: yOf(PLAZA.about), focusY: 1.2, dist: 2.6 },
    { id: 'experience', ...PLAZA.experience, y: yOf(PLAZA.experience), focusY: 1.3, dist: 2.6 },
    { id: 'contact', ...PLAZA.contact, y: yOf(PLAZA.contact), focusY: 0.8, dist: 2.2 },
    ...HOUSES.map((h) => ({ id: `project:${h.slug}`, ...h.board, y: yOf(h.board), focusY: 1.15, dist: 2.3, label: h.house })),
  ];
  const groups = [...new Set(SKILLS.map((s) => s.group))];
  for (const g of groups) {
    const objs = SKILLS.filter((s) => s.group === g);
    for (const s of objs)
      items.push({ id: `skills:${g}`, x: s.x, z: s.z, y: yOf(s), ry: s.ry, radius: s.radius, focusY: 0.6, dist: 3.4, lift: 1.9 });
  }
  return items;
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {HTMLElement} o.root           element watched for visibility (rendering pauses off screen)
 * @param {HTMLElement} o.overlay        element for the touch joystick and the name labels
 * @param {{maxPixelRatio:number, shadows:boolean, antialias:boolean, bloom:boolean, outlines:boolean, lowRes:boolean}} o.quality
 * @param {boolean} o.reducedMotion
 * @param {Record<string,string>} o.labels   id -> label text (project names, skill group names, about/experience/contact)
 * @param {(item: {id:string}|null) => void} o.onNear
 * @param {(id: string) => void} o.onOpen
 * @param {(fraction: number) => void} o.onProgress
 * @param {() => void} o.onReady
 * @param {() => void} [o.onPlay] the player touched the joystick before play mode was on
 */
export function initVillage({ canvas, root, overlay, quality, reducedMotion, labels, onNear, onOpen, onProgress, onReady, onPlay }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance' });
  // art level from the device tier: 'high' (shadow maps, bloom, post-pass grade, 3 noise octaves), 'mid' (phones:
  // no extra passes, 2 octaves, the grade inside the materials), 'low' (forced 3D on weak devices: no brush noise)
  const art = quality.art || (quality.shadows || quality.bloom ? 'high' : quality.outlines ? 'mid' : 'low');
  const postGrade = Boolean(quality.bloom); // the high tier grades in its post pass, others in the materials
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);

  const disposables = [];
  // ------------------------------------------------------------ sky, light, sea
  const skyU = {
    top: { value: MOOD.dayTop.clone() },
    bot: { value: MOOD.dayBot.clone() },
    cloud: { value: 1 },
    time: { value: 0 },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(180, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: skyU,
      defines: postGrade ? {} : { ART_GRADE: '' },
      vertexShader: 'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      // painted gradient with a warm band at the horizon and flat, hard-edged anime clouds
      fragmentShader: [
        'uniform vec3 top;uniform vec3 bot;uniform float cloud;uniform float time;varying vec3 d;',
        GRADE_GLSL,
        'float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
        'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
        'return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}',
        'float fb(vec2 p){float a=.5,s=0.;for(int k=0;k<4;k++){s+=a*vn(p);p*=2.03;a*=.5;}return s;}',
        'void main(){float h=d.y;vec3 c=mix(bot,top,smoothstep(-.05,.55,h));',
        'c=mix(c,c*vec3(1.08,1.0,0.9),(1.-smoothstep(0.,.18,abs(h-.04)))*cloud*.6);',
        'if(h>.0&&cloud>.01){vec2 uv=d.xz/(h+.18)*1.6+vec2(time*.012,0.);float n=fb(uv);',
        'float m=smoothstep(.56,.585,n)*smoothstep(.02,.22,h);',
        'vec3 cc=mix(vec3(.83,.87,.98),vec3(1.),smoothstep(.6,.68,fb(uv+vec2(.05,.09))));',
        'c=mix(c,cc,m*cloud);}',
        '#ifdef ART_GRADE',
        'c=aGrade(c);',
        '#endif',
        'gl_FragColor=vec4(c,1.);}',
      ].join('\n'),
    }),
  );
  scene.add(sky);
  // morning haze: clear near the player, the distant islands and peaks fade into the mist
  scene.fog = new THREE.Fog(MOOD.dayFog.clone(), 38, 150);

  // distant mountains: flat, hazy silhouettes like a painted backdrop (fog fades them into the sky)
  const mountains = (() => {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: '#7fa3cf' });
    const far = new THREE.MeshBasicMaterial({ color: '#a9c3e2' });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + (i % 3) * 0.13;
      const back = i % 2 === 0;
      const r = back ? 92 : 74;
      const hgt = (back ? 26 : 16) + ((i * 37) % 11);
      const m = new THREE.Mesh(new THREE.ConeGeometry(hgt * 1.25, hgt, 6, 1), back ? far : mat);
      m.position.set(Math.cos(a) * r, hgt / 2 - 6, Math.sin(a) * r);
      m.rotation.y = i;
      g.add(m);
      disposables.push(m.geometry);
    }
    disposables.push(mat, far);
    g.visible = false; // the city model has its own skyline
    scene.add(g);
    return { g, mat, far };
  })();

  const stars = (() => {
    const n = quality.lowRes ? 500 : 1200;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 0.9 + 0.1);
      pos.set([170 * Math.sin(ph) * Math.cos(th), 170 * Math.cos(ph), 170 * Math.sin(ph) * Math.sin(th)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.9, fog: false, transparent: true, opacity: 0 }));
    scene.add(p);
    return p;
  })();

  // ground colour of the sky light is a cool lilac, so shadowed sides read as painted anime shadows, not grey
  const hemi = new THREE.HemisphereLight('#fff3e2', '#7c78b6', 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(MOOD.sun.clone(), 2.7);
  sun.position.set(20, 16, -12);
  sun.castShadow = quality.shadows;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 80 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);

  const sea = new THREE.Mesh(
    new THREE.CircleGeometry(160, 48),
    new THREE.MeshBasicMaterial({ color: MOOD.daySea.clone(), transparent: true, opacity: 0.9 }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -5;
  sea.visible = false; // the street far below the rooftops comes with the city model
  scene.add(sea);

  // ------------------------------------------------------------ life: petals, butterflies, fireflies
  const life = (() => {
    const rnd = (a, b) => a + Math.random() * (b - a);
    const dot = (draw) => {
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      draw(c.getContext('2d'));
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      disposables.push(t);
      return t;
    };
    // drifting sakura petals in a box that follows the player
    const np = quality.lowRes ? 40 : 80;
    const pp = new Float32Array(np * 3);
    const pv = [];
    for (let i = 0; i < np; i++) {
      pp.set([rnd(-12, 12), rnd(0, 7), rnd(-12, 12)], i * 3);
      pv.push({ fall: rnd(0.25, 0.5), ph: rnd(0, 6.3), sw: rnd(0.4, 0.9) });
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
    const petalTex = dot((g) => {
      g.fillStyle = '#ffc6d9';
      g.beginPath();
      g.ellipse(16, 16, 13, 7, 0.6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffe6ef';
      g.beginPath();
      g.ellipse(13, 13, 6, 3, 0.6, 0, Math.PI * 2);
      g.fill();
    });
    const petals = new THREE.Points(
      pg,
      new THREE.PointsMaterial({ map: petalTex, size: 0.16, transparent: true, alphaTest: 0.25, depthWrite: false }),
    );
    scene.add(petals);
    // fireflies at night
    const nf = quality.lowRes ? 30 : 60;
    const fp = new Float32Array(nf * 3);
    const fv = [];
    for (let i = 0; i < nf; i++) {
      const a = rnd(0, Math.PI * 2);
      const r = rnd(3.2, 14);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      fv.push({ x, z, y: groundOr0(x, z) + rnd(0.3, 1.6), ph: rnd(0, 6.3), sp: rnd(0.4, 1) });
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    const glowTex = dot((g) => {
      const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,250,190,1)');
      gr.addColorStop(0.35, 'rgba(255,230,120,0.7)');
      gr.addColorStop(1, 'rgba(255,220,90,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 32, 32);
    });
    const flies = new THREE.Points(
      fg,
      new THREE.PointsMaterial({
        map: glowTex,
        size: 0.32,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    flies.visible = false;
    scene.add(flies);
    // a few butterflies flitting between flower beds by day
    const wingGeo = new THREE.PlaneGeometry(0.13, 0.1);
    wingGeo.translate(0.065, 0, 0);
    disposables.push(wingGeo);
    const bflies = [];
    const colors = ['#ffd166', '#ff8fab', '#9bf6ff', '#ffffff', '#cdb4db', '#ffb703'];
    for (let i = 0; i < (quality.lowRes ? 4 : 7); i++) {
      const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide });
      disposables.push(mat);
      const g = new THREE.Group();
      const l = new THREE.Mesh(wingGeo, mat);
      const r = new THREE.Mesh(wingGeo, mat);
      r.scale.x = -1;
      g.add(l, r);
      const a = rnd(0, Math.PI * 2);
      const rad = rnd(3.5, 12);
      g.position.set(Math.cos(a) * rad, 0, Math.sin(a) * rad);
      g.position.y = groundOr0(g.position.x, g.position.z) + rnd(0.6, 1.4);
      scene.add(g);
      bflies.push({ g, l, r, home: g.position.clone(), ph: rnd(0, 6.3), sp: rnd(0.5, 0.9) });
    }
    return {
      update(dt, t, center, night) {
        // petals: fall, sway, wrap around inside the box around the player
        const a = pg.attributes.position.array;
        for (let i = 0; i < np; i++) {
          const v = pv[i];
          let y = a[i * 3 + 1] - v.fall * dt;
          let x = a[i * 3] + (Math.sin(t * v.sw + v.ph) * 0.35 + 0.25) * dt;
          let z = a[i * 3 + 2] + Math.cos(t * v.sw * 0.8 + v.ph) * 0.25 * dt;
          // petals fall past the player's tier and start again above it (the island is terraced)
          if (y < center.y - 1.5) y = center.y + rnd(4, 7);
          if (x - center.x > 12) x -= 24;
          else if (x - center.x < -12) x += 24;
          if (z - center.z > 12) z -= 24;
          else if (z - center.z < -12) z += 24;
          a[i * 3] = x;
          a[i * 3 + 1] = y;
          a[i * 3 + 2] = z;
        }
        pg.attributes.position.needsUpdate = true;
        petals.material.opacity = 1 - night * 0.6;
        // fireflies
        flies.visible = night > 0.05;
        if (flies.visible) {
          flies.material.opacity = night;
          const f = fg.attributes.position.array;
          for (let i = 0; i < nf; i++) {
            const v = fv[i];
            f[i * 3] = v.x + Math.sin(t * v.sp + v.ph) * 0.6;
            f[i * 3 + 1] = v.y + Math.sin(t * v.sp * 1.7 + v.ph) * 0.25;
            f[i * 3 + 2] = v.z + Math.cos(t * v.sp * 0.9 + v.ph) * 0.6;
          }
          fg.attributes.position.needsUpdate = true;
        }
        // butterflies: wander on a loop near home, wings flap
        for (const b of bflies) {
          b.g.visible = night < 0.5;
          if (!b.g.visible) continue;
          const k = t * b.sp + b.ph;
          const nx = b.home.x + Math.sin(k * 0.7) * 1.4;
          const nz = b.home.z + Math.sin(k * 0.45) * Math.cos(k * 0.3) * 1.6;
          const ny = b.home.y + Math.sin(k * 2.1) * 0.18;
          b.g.rotation.y = Math.atan2(nx - b.g.position.x, nz - b.g.position.z) - Math.PI / 2;
          b.g.position.set(nx, ny, nz);
          const flap = Math.sin(t * 18 + b.ph) * 1.1;
          b.l.rotation.y = flap;
          b.r.rotation.y = -flap;
        }
      },
      dispose() {
        pg.dispose();
        fg.dispose();
        petals.material.dispose();
        flies.material.dispose();
      },
    };
  })();

  const atmos = createAtmosphere({ scene, quality, reducedMotion, sun: new THREE.Vector3(20, 16, -12) });

  // ------------------------------------------------------------ painted anime shading
  const windU = { value: 0 }; // wind time: foliage sways, water flows
  // A two-tone anime look painted in the material shaders: a soft, clear light/shadow edge, a cool blue-violet
  // shadow side and a warm lit side (both follow the mood), sky fill, a sky-coloured rim, world-space brush
  // noise per surface kind (ground patches, cliff strata, wood grain), cushion-shaded leaves that glow when the
  // sun is behind them, contact AO and the player's blob shadow from the height field, and atmospheric haze.
  // One program per bucket; phones ('mid') get 2 noise octaves and the colour grade inside the materials.
  const ground = groundTexture(GROUND);
  disposables.push(ground.tex);
  const artU = {
    uShade: { value: MOOD.dayShade.clone() },
    uLit: { value: MOOD.dayLit.clone() },
    uSkyFill: { value: MOOD.daySkyFill.clone() },
    uRim: { value: MOOD.dayRim.clone() },
    uSkyCol: { value: MOOD.dayTop.clone() },
    uFogCol: { value: MOOD.dayHaze.clone() },
    uFogLow: { value: MOOD.dayCloud.clone() },
    // near (m), 1/scale (1/m), max, cloud-sea strength
    uFog: { value: new THREE.Vector4(12, 1 / 62, 0.86, 1) },
    uGround: { value: ground.tex },
    uGInfo: { value: ground.info },
    uGStep: { value: ground.step },
    // player feet: x, ground y, z, blob strength
    uPlayer: { value: new THREE.Vector4(0, -99, 0, 0) },
    uCloudSh: { value: 0.5 }, // how dark the drifting cloud shadows are
  };
  const artDefs = {};
  if (art === 'high') artDefs.ART_HIGH = '';
  if (art === 'low') artDefs.ART_LOW = '';
  if (!postGrade) artDefs.ART_GRADE = '';

  const LINE = new THREE.Color('#2b1a33'); // the player's dark brown-indigo line
  const outlineU = { thick: { value: 0.0029 }, uWind: windU, uFogCol: artU.uFogCol, uFog: artU.uFog };
  const outlineMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexColors: true,
    uniforms: outlineU,
    vertexShader: outlineVS(false),
    fragmentShader: OUTLINE_FS,
  });
  // wind: foliage (leaf_* materials) sways; baked geometry is in world space, so position is world position
  const outlineWind = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexColors: true,
    uniforms: outlineU,
    vertexShader: outlineVS(true),
    fragmentShader: OUTLINE_FS,
  });
  // the player gets a finer, fixed-colour line, so spiky hair keeps its points
  const outlineFine = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { ...outlineU, thick: { value: 0.0021 }, uLine: { value: LINE } },
    vertexShader: outlineVS(false),
    fragmentShader: OUTLINE_FS,
  });

  /**
   * Outline hull for one geometry: positions welded (so flat-shaded edges leave no gaps) with smooth normals,
   * and a colour per vertex (the object's own, or `fill`) that the line is tinted from.
   */
  function addOutline(mesh, mat = outlineMat, fill = null) {
    if (!quality.outlines) return;
    const welded = hullGeometry(mesh.geometry, fill || mesh.material?.color || LINE);
    const hull = new THREE.Mesh(welded, mat);
    hull.userData.hull = true;
    hull.raycast = () => {};
    hull.matrixAutoUpdate = false;
    mesh.add(hull);
    disposables.push(welded);
  }

  /**
   * The painted shading on a toon material. kind: surface kind (KIND) for unbaked meshes; baked meshes carry
   * it per vertex (aKind). glow: emissive follows the vertex colour (windows, LEDs). water/fall: moving water.
   */
  function artify(m, { attr = false, kind = 0, glow = false, wind = false, water = false, fall = false } = {}) {
    m.fog = false; // the haze is part of the art shader
    m.defines = { ...(m.defines || {}), ...artDefs };
    if (attr) m.defines.ART_ATTR = '';
    if (water) m.defines.ART_WATER = '';
    if (fall) m.defines.ART_FALL = '';
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, artU, { uWind: windU, uKind: { value: kind } });
      let vs = sh.vertexShader.replace('#include <common>', `#include <common>\n${ART_VS_HEAD}`);
      if (wind) vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_GLSL('transformed')}`);
      sh.vertexShader = vs.replace('#include <project_vertex>', `#include <project_vertex>\n${ART_VS_BODY}`);
      let fs = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${ART_FS_HEAD}`)
        .replace('#include <lights_toon_pars_fragment>', ART_LIGHTS)
        .replace(
          'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
          ART_SHADE,
        )
        .replace('#include <fog_fragment>', ART_HAZE);
      if (glow) fs = fs.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;');
      sh.fragmentShader = fs;
    };
    m.customProgramCacheKey = () =>
      `art-${art}${postGrade ? '-pg' : ''}${attr ? '-attr' : ''}${glow ? '-glow' : ''}${wind ? '-wind' : ''}${water ? (fall ? '-fall' : '-water') : ''}`;
    return m;
  }

  const toonMats = new Map();
  /** Shared vertex-colour toon material per bucket; `glow` ones light up at night, `blink` ones blink. */
  function toon(kind) {
    if (toonMats.has(kind)) return toonMats.get(kind);
    const m = new THREE.MeshToonMaterial({ vertexColors: true });
    if (kind !== 'solid' && kind !== 'sway') {
      // emissive follows the vertex colour, scaled by emissiveIntensity
      m.emissive.set('#ffffff');
      m.emissiveIntensity = 0;
    }
    artify(m, { attr: true, glow: kind === 'glow' || kind === 'blink', wind: kind === 'sway' });
    toonMats.set(kind, m);
    return m;
  }

  /**
   * Float copy of a mesh's geometry in world space, with a colour attribute from its material and the
   * surface kind per vertex. Leaf canopies get cushion normals, grass and flowers ground-like ones.
   */
  function bakePiece(mesh, color, name = '') {
    const src = mesh.geometry;
    const pos = src.getAttribute('position');
    const nor = src.getAttribute('normal');
    let g = new THREE.BufferGeometry();
    const p = new Float32Array(pos.count * 3);
    const n = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      p.set([pos.getX(i), pos.getY(i), pos.getZ(i)], i * 3);
      if (nor) n.set([nor.getX(i), nor.getY(i), nor.getZ(i)], i * 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    if (src.index) g.setIndex(Array.from(src.index.array));
    const c = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) c.set([color.r, color.g, color.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    mesh.updateWorldMatrix(true, false);
    g.applyMatrix4(mesh.matrixWorld);
    if (!nor) g.computeVertexNormals();
    if (g.index) g = g.toNonIndexed();
    const kind = kindOf(name);
    g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(kind), 1));
    if (kind === KIND.canopy) cushion(g, /pine/i.test(name) ? 0.6 : 0.82);
    else if (kind === KIND.plant) tufts(g);
    return g;
  }

  const buckets = { solid: [], glow: [], blink: [], sway: [] };
  const transparents = [];
  const mistMeshes = [];
  function bucketFor(mat) {
    if (/^glow_blink/i.test(mat.name)) return 'blink';
    if (/^glow/i.test(mat.name)) return 'glow';
    if (/^leaf_/i.test(mat.name)) return 'sway';
    return 'solid';
  }

  /** Animated parts keep their own nodes with per-part toon materials; everything else is baked. */
  const animParts = [];
  const spinners = [];
  const bobbers = [];
  const rollers = [];
  function liveToon(mesh, outline = outlineMat) {
    if (mesh.userData.hull || mesh.userData.toon) return;
    mesh.userData.toon = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((m) => {
      const kind = bucketFor(m);
      const t = artify(new THREE.MeshToonMaterial({ color: m.color, transparent: m.transparent, opacity: m.opacity }), {
        kind: kindOf(m.name),
      });
      if (kind !== 'solid') {
        t.emissive.copy(m.color);
        t.userData.kind = kind;
        liveGlow.push(t);
      }
      m.dispose();
      return t;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
    mesh.castShadow = quality.shadows;
    addOutline(mesh, outline);
  }
  const liveGlow = [];

  function absorb(model, { hide = /^islet/ } = {}) {
    model.updateWorldMatrix(true, true);
    const anim = [];
    model.traverse((o) => {
      if (/^anim_(spin|bob|roll_[xy])_/.test(o.name) && !/^anim_/.test(o.parent?.name || '')) anim.push(o);
    });
    const isAnim = (o) => {
      for (let p = o; p; p = p.parent) if (anim.includes(p)) return true;
      return false;
    };
    const hidden = (o) => {
      for (let p = o; p; p = p.parent) if (hide && hide.test(p.name)) return true;
      return false;
    };
    model.traverse((o) => {
      if (!o.isMesh || isAnim(o) || hidden(o)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.length !== 1) return;
      const m = mats[0];
      if (m.transparent && m.opacity < 0.99) {
        transparents.push({ mesh: o, mat: m });
        return;
      }
      buckets[bucketFor(m)].push(bakePiece(o, m.color, m.name));
    });
    for (const o of anim) {
      // re-parent the animated part into the scene, keeping its world transform
      scene.attach(o);
      o.traverse((c) => {
        if (c.isMesh) liveToon(c);
      });
      animParts.push(o);
      if (o.name.startsWith('anim_bob_')) bobbers.push({ o, y: o.position.y, ph: Math.random() * 6 });
      else if (o.name.startsWith('anim_roll_')) {
        const axis = o.name.startsWith('anim_roll_x_') ? 'x' : 'z';
        rollers.push({ o, axis, s: /_gear_b/.test(o.name) ? -1.44 : /_gear_/.test(o.name) ? 1.2 : 0.6 });
      } else {
        // spin around the part's own vertical axis through its centre (the ASAPify satellite orbits instead)
        let target = o;
        if (!/satellite/.test(o.name)) {
          const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
          if (Math.hypot(c.x - o.position.x, c.z - o.position.z) > 0.15) {
            const pivot = new THREE.Group();
            pivot.position.set(c.x, o.position.y, c.z);
            scene.add(pivot);
            pivot.attach(o);
            target = pivot;
          }
        }
        spinners.push({ o: target, s: /satellite/.test(o.name) ? 0.35 : 1.1 });
      }
    }
  }

  // ------------------------------------------------------------ load
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // the holiday on today's date (or null): its decorations load and bake like every other model
  const season = (() => {
    try {
      return typeof seasons.currentSeason === 'function' ? seasons.currentSeason() || null : null;
    } catch (err) {
      console.warn('[village] season:', err);
      return null;
    }
  })();
  const seasonItems = (() => {
    if (!season || !DECOR_SPOTS || typeof seasons.seasonPlacements !== 'function') return [];
    try {
      return (seasons.seasonPlacements(season, DECOR_SPOTS) || []).filter(
        (p) => p && typeof p.name === 'string' && Number.isFinite(p.x) && Number.isFinite(p.z),
      );
    } catch (err) {
      console.warn('[village] season placements:', err);
      return [];
    }
  })();
  const placements = [
    { name: 'village', x: 0, z: 0, ry: 0, y: 0 },
    ...HOUSES.map((h) => ({ name: h.slug, ...h.house, y: yOf(h.house) })),
    ...HOUSES.map((h) => ({ name: 'board-project', ...h.board, y: yOf(h.board) })),
    ...Object.values(PLAZA).map((p) => ({ name: p.model, ...p, y: yOf(p) })),
    // skill objects stand 6 cm up, on their stone pads
    ...SKILLS.map((s) => ({ name: s.model, x: s.x, z: s.z, ry: s.ry, y: yOf(s) + 0.06 })),
    ...seasonItems.map((p) => ({ name: p.name, x: p.x, z: p.z, ry: p.ry ?? 0, y: yOf(p), optional: true })),
  ];
  const optionalFiles = new Set(seasonItems.map((p) => p.name));
  for (const p of placements) if (!p.optional) optionalFiles.delete(p.name);
  const files = [...new Set(placements.map((p) => p.name))];
  const cache = new Map();
  let loaded = 0;
  let disposed = false;
  const total = files.length + 1;
  const tick = () => {
    loaded += 1;
    onProgress?.(loaded / total);
  };

  let merged = [];
  const ready = (async () => {
    await Promise.all(
      files.map(
        (f) =>
          new Promise((resolve, reject) =>
            loader.load(
              `/models/${f}.glb`,
              (g) => {
                cache.set(f, g.scene);
                tick();
                resolve();
              },
              undefined,
              (err) => {
                // a missing holiday decoration never stops the world from loading
                if (!optionalFiles.has(f)) return reject(err);
                console.warn('[village] skipped decoration', f);
                tick();
                resolve();
              },
            ),
          ),
      ),
    );
    if (disposed) return;
    const used = new Map();
    for (const p of placements) {
      const src = cache.get(p.name);
      if (!src) continue;
      const n = used.get(p.name) ?? 0;
      used.set(p.name, n + 1);
      const model = n === 0 ? src : src.clone(true);
      const holder = new THREE.Group();
      holder.position.set(p.x, p.y ?? 0, p.z);
      holder.rotation.y = p.ry ?? 0;
      holder.add(model);
      scene.add(holder);
      absorb(holder);
      scene.remove(holder);
    }
    // bake: one mesh per bucket
    for (const [kind, list] of Object.entries(buckets)) {
      if (!list.length) continue;
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(geo, toon(kind));
      mesh.castShadow = quality.shadows;
      mesh.receiveShadow = quality.shadows;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      addOutline(mesh, kind === 'sway' ? outlineWind : outlineMat);
      merged.push(mesh);
      disposables.push(geo);
    }
    for (const { mesh, mat } of transparents) {
      const t = new THREE.MeshToonMaterial({ color: mat.color, transparent: true, opacity: mat.opacity });
      const isWater = /^water_/i.test(mat.name);
      if (isWater) t.depthWrite = false;
      artify(t, { kind: kindOf(mat.name), water: isWater, fall: isWater && /fall/i.test(mat.name) });
      if (/mist/i.test(mat.name)) {
        mesh.updateWorldMatrix(true, false);
        const mm = new THREE.Mesh(
          mesh.geometry,
          new THREE.MeshBasicMaterial({ color: mat.color, transparent: true, opacity: mat.opacity * 0.85, depthWrite: false }),
        );
        mm.matrixAutoUpdate = false;
        mm.matrix.copy(mesh.matrixWorld);
        mm.userData.mist = true;
        scene.add(mm);
        mistMeshes.push(mm);
        t.dispose();
        continue;
      }
      if (/^glow/i.test(mat.name)) {
        t.emissive.copy(mat.color);
        t.userData.kind = 'glow';
        liveGlow.push(t);
      }
      mesh.updateWorldMatrix(true, false);
      const m = new THREE.Mesh(mesh.geometry, t);
      m.matrixAutoUpdate = false;
      m.matrix.copy(mesh.matrixWorld);
      scene.add(m);
    }

    if (season && typeof seasons.createSeasonFx === 'function') {
      try {
        seasonFx = seasons.createSeasonFx({ THREE, scene, season, spots: DECOR_SPOTS, quality, reducedMotion }) || null;
      } catch (err) {
        console.warn('[village] season effects:', err);
        seasonFx = null;
      }
    }

    try {
      grass =
        createGrass({
          THREE,
          scene,
          ground: GROUND ? { x0: GROUND.x0, z0: GROUND.z0, cell: GROUND.cell, nx: GROUND.nx, nz: GROUND.nz, heights: GROUND.h } : null,
          layout,
          obstacles,
          quality,
          reducedMotion,
          wind: windU,
        }) || null;
    } catch (err) {
      console.warn('[village] grass:', err);
      grass = null;
    }

    player = await createPlayer({ scene, renderer, lowRes: quality.lowRes, vrmUrl: PLAYER_VRM });
    if (disposed) return;
    player.object3d.traverse((o) => {
      if (o.isMesh && player.kind !== 'sprite' && player.kind !== 'vrm' && o.material?.isMeshStandardMaterial) {
        liveToon(o, outlineFine);
      }
    });
    placePlayer(SPAWN.x, SPAWN.z, SPAWN.y);
    tick();
    applyMood(mix);
    if (!disposed) onReady?.();
  })();

  // ------------------------------------------------------------ walking, collisions, interaction
  /** @type {null|{object3d:THREE.Object3D, kind:string, update:Function, dispose:Function}} */
  let player = null;
  /** Lowest and highest ground under a circle (an obstacle by a terrace wall may stand on either tier). */
  const baseRange = (x, z, r) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [ox, oz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const h = groundHeight(GROUND, x + ox * (r + 0.15), z + oz * (r + 0.15));
      if (h !== h) continue;
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
    return lo <= hi ? [lo, hi] : [0, 0];
  };
  /**
   * Circles the player can't walk through. y0..y1: the ground they stand on; h: how tall they are, so the
   * player on another tier passes above or below them. canopy: a tree (the camera keeps out of its leaves);
   * low: under 2 m with nothing overhead; edge: knee-high, the camera ignores it.
   */
  const solid = (x, z, r, y, h) => ({ x, z, r, y0: y, y1: y, h });
  const obstacles = [
    ...HOUSES.map((h) => solid(h.house.x, h.house.z, h.house.radius, yOf(h.house), 3.4)),
    ...HOUSES.map((h) => solid(h.board.x, h.board.z, h.board.radius, yOf(h.board), 2.4)),
    ...Object.values(PLAZA).map((p) => solid(p.x, p.z, p.radius, yOf(p), 2.4)),
    ...SKILLS.map((s) => solid(s.x, s.z, s.radius, yOf(s), 2.4)),
    // trunks, rocks, posts and fences from the island model
    ...(trees.obstacles || []).map((o) => {
      const [y0, y1] = baseRange(o.x, o.z, o.r);
      if (o.edge) return { x: o.x, z: o.z, r: o.r, y0, y1, h: 0.6, edge: true };
      if (o.low) return { x: o.x, z: o.z, r: o.r, y0, y1, h: 2.0, low: true };
      return { x: o.x, z: o.z, r: o.r, y0, y1, h: 7.5, canopy: true };
    }),
    // holiday decorations that take room on the ground
    ...seasonItems
      .filter((p) => p.r > 0)
      .map((p) => {
        const y = yOf(p);
        return { x: p.x, z: p.z, r: p.r, y0: y, y1: y, h: 2.0, low: true };
      }),
  ];
  // contact shade on the ground around everything that stands on it (real shadows do part of it on high tier)
  bakeGroundAO(GROUND, ground, obstacles, quality.shadows ? 0.6 : 1);
  const items = villageItems();
  /** @type {null|{update:Function, dispose:Function}} */
  let seasonFx = null;
  /** @type {null|{update:Function, dispose:Function}} */
  let grass = null;
  // feet: world height of the soles, vertical speed, airborne (jumping or falling)
  const feet = { footY: yOf(SPAWN), vy: 0, air: false };
  let lastGroundY = feet.footY; // ground height when the feet last stood on it
  let lookFoot = feet.footY; // the camera's smoothed foot height
  const lookVel = { v: 0 };
  const groundAt = (x, z) => groundHeight(GROUND, x, z);
  /** Put the player down at (x, z), on the ground there (or at y). */
  function placePlayer(x, z, y) {
    if (!player) return;
    const g = groundAt(x, z);
    const fy = Number.isFinite(y) ? y : g === g ? g : 0;
    player.object3d.position.set(x, fy, z);
    feet.footY = fy;
    feet.vy = 0;
    feet.air = false;
    lastGroundY = fy;
    lookFoot = fy;
    lookVel.v = 0;
  }

  // floating diamonds above every board, so players can see from afar where to go (one instanced draw)
  const markers = (() => {
    const seen = new Set();
    const spots = [];
    for (const it of items) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      const kind = it.id.split(':')[0];
      spots.push({ id: it.id, x: it.x, z: it.z, y: it.y + (kind === 'skills' ? 2.4 : 2.75), kind });
    }
    const geo = new THREE.OctahedronGeometry(0.12, 0);
    geo.scale(1, 1.5, 1);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: true });
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    const col = { project: '#3b82f6', skills: '#f59e0b', about: '#14b8a6', experience: '#14b8a6', contact: '#14b8a6' };
    spots.forEach((sp, i) => mesh.setColorAt(i, new THREE.Color(col[sp.kind] || '#3b82f6')));
    mesh.frustumCulled = false;
    scene.add(mesh);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const ps = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    return {
      spots,
      update(t, nearId, px, pz) {
        spots.forEach((sp, i) => {
          // close by, the board itself and its prompt are enough: the marker shrinks away
          const d = Math.hypot(sp.x - px, sp.z - pz);
          // and a marker right in front of the camera fades out too, so it never fills the view
          const dc = Math.hypot(sp.x - camera.position.x, sp.y - camera.position.y, sp.z - camera.position.z);
          const k =
            sp.id === nearId
              ? 0.001
              : THREE.MathUtils.clamp((d - 2.5) / 3, 0.001, 1) * THREE.MathUtils.clamp((dc - 3) / 3, 0.001, 1);
          ps.set(sp.x, sp.y + (reducedMotion ? 0 : Math.sin(t * 2 + i) * 0.08), sp.z);
          q.setFromAxisAngle(up, reducedMotion ? 0 : t * 1.4 + i);
          sc.setScalar(focus ? 0.001 : k);
          m4.compose(ps, q, sc);
          mesh.setMatrixAt(i, m4);
        });
        mesh.instanceMatrix.needsUpdate = true;
      },
      dispose() {
        geo.dispose();
        mat.dispose();
        mesh.dispose();
      },
    };
  })();
  const minimap = createMinimap({
    container: overlay,
    items: markers.spots.map((sp) => ({ id: sp.id, x: sp.x, z: sp.z, kind: sp.kind })),
  });
  minimap.setVisible(false);
  const vel = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let target = null; // { x, z, item? }
  let stuck = 0;
  let near = null;
  let focus = null; // item being read
  let focusT = 0;

  /** Push p out of the obstacle circles at the feet's height; keep it inside the island as a safety net. */
  function resolve(p, foot = feet.footY) {
    for (let k = 0; k < 2; k++) {
      for (const o of obstacles) {
        // on another tier: the obstacle is below the feet, or the terrace wall stands between them
        if (foot > o.y1 + o.h || foot < o.y0 - 1.0) continue;
        const dx = p.x - o.x;
        const dz = p.z - o.z;
        const min = o.r + PLAYER_R;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min && d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = o.x + (dx / d) * min;
          p.z = o.z + (dz / d) * min;
        }
      }
      const r = Math.hypot(p.x, p.z);
      // the height field's void is the real border; this only catches a runaway
      const max = GROUND ? GROUND_RADIUS + 2 : GROUND_RADIUS - 0.9;
      if (r > max) {
        p.x *= max / r;
        p.z *= max / r;
      }
    }
  }

  /**
   * Move the feet by (dx, dz): circle pushes first, then the height field (no void, no rise above a step);
   * blocked moves slide along x, then along z. Returns whether it moved.
   */
  const cand = new THREE.Vector3();
  function moveBy(pos, dx, dz) {
    const foot = feet.footY;
    for (const [mx, mz] of [
      [dx, dz],
      [dx, 0],
      [0, dz],
    ]) {
      if (!mx && !mz) continue;
      cand.set(pos.x + mx, pos.y, pos.z + mz);
      resolve(cand, foot);
      if (walkable(GROUND, pos.x, pos.z, cand.x, cand.z, foot)) {
        pos.x = cand.x;
        pos.z = cand.z;
        return true;
      }
    }
    return false;
  }

  /** Where to stand to read an item: in front of it. */
  const standPoint = (it) => ({
    x: it.x + Math.sin(it.ry) * (it.radius + 0.9),
    z: it.z + Math.cos(it.ry) * (it.radius + 0.9),
    y: it.y,
  });

  function findNear(p) {
    let best = null;
    let bd = Infinity;
    for (const it of items) {
      // a board on the tier above or below can't be read from here
      if (Math.abs(feet.footY - it.y) >= 1.2) continue;
      const d = Math.hypot(p.x - it.x, p.z - it.z) - it.radius;
      if (d < 1.5 && d < bd) {
        bd = d;
        best = it;
      }
    }
    return best;
  }

  function open(it) {
    if (!it) return;
    focus = it;
    focusT = 0;
    target = null;
    if (reducedMotion) onOpen?.(it.id);
  }

  const controls = createControls({
    container: overlay,
    canvas,
    onInteract: () => {
      if (focus) return;
      open(near);
    },
    onEscape: () => api.close(),
    onStart: () => onPlay?.(),
    onJump: () => {
      if (!focus && !feet.air && player && !reducedMotion) {
        feet.vy = JUMP_V;
        feet.air = true;
      }
    },
    onTap: (cx, cy) => {
      if (!player) return;
      const r = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(merged, false)[0];
      groundPlane.constant = -feet.footY;
      const pt = hit ? hit.point : ray.ray.intersectPlane(groundPlane, tmp);
      if (!pt) return;
      // a tap on (or right next to) a thing walks there and reads it
      let it = null;
      let bd = 1.6;
      for (const cand of items) {
        const d = Math.hypot(pt.x - cand.x, pt.z - cand.z) - cand.radius;
        if (d < bd) {
          bd = d;
          it = cand;
        }
      }
      if (focus) api.close();
      if (it) target = { ...standPoint(it), item: it };
      else target = { x: pt.x, z: pt.z };
      stuck = 0;
    },
  });
  const ray = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // ------------------------------------------------------------ name labels (DOM, positioned each frame)
  const labelEls = [];
  const labelLayer = document.createElement('div');
  labelLayer.className = 'village-labels';
  overlay.appendChild(labelLayer);
  function buildLabels(text) {
    labelLayer.textContent = '';
    labelEls.length = 0;
    const spots = [
      ...HOUSES.map((h) => ({ id: `project:${h.slug}`, x: h.house.x, y: yOf(h.house) + 2.9, z: h.house.z })),
      { id: 'about', x: PLAZA.about.x, y: yOf(PLAZA.about) + 2.4, z: PLAZA.about.z },
      { id: 'experience', x: PLAZA.experience.x, y: yOf(PLAZA.experience) + 2.4, z: PLAZA.experience.z },
      { id: 'contact', x: PLAZA.contact.x, y: yOf(PLAZA.contact) + 1.7, z: PLAZA.contact.z },
      ...[...new Set(SKILLS.map((s) => s.group))].map((g) => {
        const objs = SKILLS.filter((s) => s.group === g);
        return {
          id: `skills:${g}`,
          x: objs.reduce((a, s) => a + s.x, 0) / objs.length,
          y: objs.reduce((a, s) => a + yOf(s), 0) / objs.length + 2.2,
          z: objs.reduce((a, s) => a + s.z, 0) / objs.length,
        };
      }),
    ];
    for (const s of spots) {
      if (!text[s.id]) continue;
      const el = document.createElement('span');
      el.className = 'village-label';
      el.textContent = text[s.id];
      labelLayer.appendChild(el);
      labelEls.push({ el, pos: new THREE.Vector3(s.x, s.y, s.z), id: s.id });
    }
  }
  buildLabels(labels || {});
  const proj = new THREE.Vector3();
  function placeLabels() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pp = player?.object3d.position;
    for (const l of labelEls) {
      proj.copy(l.pos).project(camera);
      const far = pp ? Math.hypot(l.pos.x - pp.x, l.pos.z - pp.z) > 15 : false;
      const show = !focus && proj.z < 1 && Math.abs(proj.x) < 1.1 && Math.abs(proj.y) < 1.1 && !far;
      l.el.style.opacity = show ? '1' : '0';
      if (show) l.el.style.transform = `translate(${((proj.x + 1) / 2) * w}px, ${((1 - proj.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  }

  // ------------------------------------------------------------ bloom (high tier only)
  let composer = null;
  let bloom = null;
  if (quality.bloom) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.1, 0.32, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    // colour grade and a gentle vignette, in display space after the output pass
    composer.addPass(
      new ShaderPass({
        uniforms: { tDiffuse: { value: null }, uVig: { value: 0.2 } },
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: `uniform sampler2D tDiffuse;uniform float uVig;varying vec2 vUv;${GRADE_GLSL}
void main(){vec4 c=texture2D(tDiffuse,vUv);vec3 g=aGrade(c.rgb);vec2 q=vUv-0.5;
g*=1.0-uVig*smoothstep(0.12,0.62,dot(q,q)*2.0);gl_FragColor=vec4(g,c.a);}`,
      }),
    );
  }

  // ------------------------------------------------------------ day / night
  let night = false;
  let mix = 0;
  function applyMood(m) {
    skyU.top.value.lerpColors(MOOD.dayTop, MOOD.nightTop, m);
    skyU.bot.value.lerpColors(MOOD.dayBot, MOOD.nightBot, m);
    scene.fog.color.lerpColors(MOOD.dayFog, MOOD.nightFog, m);
    sun.color.lerpColors(MOOD.sun, MOOD.moon, m);
    sun.intensity = lerp(2.5, 0.7, m);
    hemi.intensity = lerp(1.0, 0.55, m);
    hemi.color.lerpColors(MOOD.dayHemi, MOOD.nightHemi, m);
    hemi.groundColor.lerpColors(MOOD.dayGround, MOOD.nightGround, m);
    artU.uShade.value.lerpColors(MOOD.dayShade, MOOD.nightShade, m);
    artU.uLit.value.lerpColors(MOOD.dayLit, MOOD.nightLit, m);
    artU.uSkyFill.value.lerpColors(MOOD.daySkyFill, MOOD.nightSkyFill, m);
    artU.uRim.value.lerpColors(MOOD.dayRim, MOOD.nightRim, m);
    artU.uSkyCol.value.copy(skyU.top.value);
    artU.uCloudSh.value = lerp(0.5, 0, m);
    artU.uFogCol.value.lerpColors(MOOD.dayHaze, MOOD.nightHaze, m);
    artU.uFogLow.value.lerpColors(MOOD.dayCloud, MOOD.nightCloud, m);
    scene.fog.color.copy(artU.uFogCol.value);
    skyU.cloud.value = lerp(1, 0.2, m);
    stars.material.opacity = m * 0.55;
    for (const mm of mistMeshes) mm.material.color.setRGB(1, 1, 1).lerp(MOOD.nightBot, m * 0.8);
    if (bloom) bloom.strength = lerp(0.08, 0.5, m);
    // the city's lights are on at dusk too, just less bright
    const glowI = lerp(0.15, 1.2, m);
    toon('glow').emissiveIntensity = glowI;
    for (const t of liveGlow) if (t.userData.kind === 'glow') t.emissiveIntensity = glowI;
  }

  // ------------------------------------------------------------ camera
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  const wantPos = new THREE.Vector3();
  const wantLook = new THREE.Vector3();
  let narrow = false;
  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    bloom?.resolution.set(w, h);
    camera.aspect = w / h;
    narrow = camera.aspect < 0.9;
    setOffset();
  }
  function setOffset() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    // while reading, the board sits beside the panel (right panel on wide screens, bottom sheet on narrow ones)
    if (focus && !narrow) camera.setViewOffset(w, h, w * 0.2, 0, w, h);
    else if (focus && narrow) camera.setViewOffset(w, h, 0, h * 0.22, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  function cameraGoal() {
    const p = player ? player.object3d.position : new THREE.Vector3(SPAWN.x, lookFoot, SPAWN.z);
    if (focus) {
      const fx = Math.sin(focus.ry);
      const fz = Math.cos(focus.ry);
      const d = focus.dist * (narrow ? 1.35 : 1);
      const fy = focus.y + focus.focusY;
      wantLook.set(focus.x, fy, focus.z);
      wantPos.set(focus.x + fx * d, fy + (focus.lift ?? 0.35), focus.z + fz * d);
    } else {
      const d = camDist * (narrow ? CAM_DIST_NARROW / CAM_DIST : 1);
      // camera right vector for this yaw; the shoulder offset shrinks as the camera zooms out
      const sh = CAM_SHOULDER * THREE.MathUtils.clamp(1.4 - d / 9, 0.35, 1);
      const rx = Math.cos(yaw) * sh;
      const rz = -Math.sin(yaw) * sh;
      // on phones the intro card and chips cover the top, so aim higher and keep the player low in the frame
      // the look point rides on the smoothed foot height, so stairs and drops don't jerk the view
      const ly = lookFoot + CAM_LOOK_Y + (narrow ? 0.9 : 0);
      wantLook.set(p.x + rx, ly, p.z + rz);
      wantPos.set(
        wantLook.x + Math.sin(yaw) * Math.cos(pitch) * d,
        ly + Math.sin(pitch) * d,
        wantLook.z + Math.cos(yaw) * Math.cos(pitch) * d,
      );
      keepCameraOut();
      // never under the ground (a terrace behind or a slope under the camera)
      const g = groundAt(wantPos.x, wantPos.z);
      if (g === g) wantPos.y = Math.max(wantPos.y, g + CAM_CLEAR);
    }
  }

  /**
   * Keep the camera out of houses, trees and props: walk the line from the look point to the camera and
   * stop just before the first obstacle it would pass through (houses ~3.4 m tall, the rest ~2.4 m).
   */
  // canopies hang between these heights above a trunk; below them only the trunk blocks the camera
  const CANOPY_LOW = 2.4; // leaves start about here above a tree's ground (the look point on phones is ~2.35 up)
  const CANOPY_HIGH = 7.5;
  /**
   * First blocked fraction (0..1) along look→camera, and whether a canopy blocked it (oy: that tree's base).
   * Heights are measured from each obstacle's own ground; the ground itself blocks where the line dips into
   * it (a terrace wall behind the player).
   */
  function blockedAlong() {
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = wantLook.x + (wantPos.x - wantLook.x) * t;
      const y = wantLook.y + (wantPos.y - wantLook.y) * t;
      const z = wantLook.z + (wantPos.z - wantLook.z) * t;
      const keep = (i - 1) / steps;
      const g = groundAt(x, z);
      if (g === g && y < g + 0.25) return { keep, canopy: false, ground: true };
      for (const o of obstacles) {
        if (o.edge) continue;
        const dx = x - o.x;
        const dz = z - o.z;
        const d2 = dx * dx + dz * dz;
        const ry = y - o.y0; // height above the obstacle's (lowest) ground
        if (o.canopy) {
          const rt = o.r + 0.3;
          const rc = o.r + 1.2;
          if (d2 < rt * rt && ry < CANOPY_LOW) return { keep, canopy: true, trunk: true, oy: o.y0 };
          // leaves right over the player's head don't count: only leaves between them and the camera do
          if (t > 0.3 && d2 < rc * rc && ry >= CANOPY_LOW && ry < CANOPY_HIGH) return { keep, canopy: true, oy: o.y0 };
          continue;
        }
        if (o.low) {
          const r = o.r + 0.25;
          if (d2 < r * r && ry < 2.0) return { keep, canopy: false };
          continue;
        }
        const r = o.r + 0.3;
        if (d2 < r * r && ry < o.h) return { keep, canopy: false };
      }
    }
    return { keep: 1, canopy: false };
  }
  /**
   * Keep the camera out of houses, trunks, canopies and props. A canopy in the way drops the camera to
   * shoulder height under the leaves; anything else pulls it in and, very close, lifts it over the top.
   */
  function keepCameraOut() {
    let hit = blockedAlong();
    // a tree on the player's tier: duck under its leaves; one on a tier below is just in the way
    if (hit.canopy && hit.oy + CANOPY_LOW > wantLook.y - 0.9) {
      // a tree is in the way: never climb into its leaves; drop under them, then come in short of the trunk
      wantPos.y = Math.min(wantPos.y, hit.oy + CANOPY_LOW - 0.15);
      hit = blockedAlong();
      if (hit.canopy) {
        const full = Math.hypot(wantPos.x - wantLook.x, wantPos.z - wantLook.z) || 1;
        const k = Math.max(hit.keep, Math.min(1, 1.8 / full));
        wantPos.x = wantLook.x + (wantPos.x - wantLook.x) * k;
        wantPos.z = wantLook.z + (wantPos.z - wantLook.z) * k;
        return;
      }
    }
    const keep = hit.keep;
    if (keep < 1) {
      // never closer than ~1.7 m: past that point the camera climbs over the obstacle instead
      const full = Math.hypot(wantPos.x - wantLook.x, wantPos.z - wantLook.z) || 1;
      const k = Math.max(keep, Math.min(1, 1.7 / full));
      wantPos.x = wantLook.x + (wantPos.x - wantLook.x) * k;
      wantPos.z = wantLook.z + (wantPos.z - wantLook.z) * k;
      wantPos.y = wantLook.y + (wantPos.y - wantLook.y) * k + (1 - keep) * 2.2;
    }
  }

  // ------------------------------------------------------------ camera orbit: drag to look around
  let yaw = 0; // 0: camera south of the player, looking north toward the plaza
  let pitch = 0.26;
  // drags and auto-follow move these goals; yaw and pitch ease toward them every frame (no jumps)
  let yawGoal = yaw;
  let pitchGoal = pitch;
  let lastDrag = 0;
  let playing = false;
  const moveVel = new THREE.Vector3();
  let camDist = CAM_DIST;
  const zoomBy = (f) => {
    camDist = THREE.MathUtils.clamp(camDist * f, CAM_DIST_MIN, CAM_DIST_MAX);
    start();
  };
  // two-finger pinch on the canvas zooms (the canvas only lets the page pan vertically, so pinches reach us)
  const touches = new Map();
  let pinch0 = 0;
  const onTouchDown = (e) => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      const [a, b] = [...touches.values()];
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onTouchMove = (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && pinch0 > 0 && !focus) {
      const [a, b] = [...touches.values()];
      const dd = Math.hypot(a.x - b.x, a.y - b.y);
      if (dd > 0) zoomBy(pinch0 / dd);
      pinch0 = dd;
    }
  };
  const onTouchUp = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch0 = 0;
  };
  // trackpad pinch arrives as ctrl+wheel; a plain wheel keeps scrolling the page
  const onWheel = (e) => {
    if ((!e.ctrlKey && !playing) || focus) return;
    e.preventDefault();
    zoomBy(Math.exp(e.deltaY * 0.01));
  };
  const onZoomKey = (e) => {
    if (!visible || focus || e.target?.closest?.('input,textarea,select,[contenteditable]')) return;
    if (e.key === '+' || e.key === '=') zoomBy(0.88);
    else if (e.key === '-' || e.key === '_') zoomBy(1 / 0.88);
  };
  canvas.addEventListener('pointerdown', onTouchDown);
  window.addEventListener('pointermove', onTouchMove);
  window.addEventListener('pointerup', onTouchUp);
  window.addEventListener('pointercancel', onTouchUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', onZoomKey);
  const drag = { id: -1, x: 0, y: 0, moved: false, touch: false };
  const onDown = (e) => {
    if (drag.id !== -1) return;
    drag.id = e.pointerId;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.moved = false;
    drag.touch = e.pointerType === 'touch';
  };
  const onDrag = (e) => {
    if (e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (touches.size > 1) return;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    drag.moved = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (focus) return;
    lastDrag = performance.now();
    yawGoal -= dx * (drag.touch ? 0.0055 : 0.005);
    // on touch, vertical swipes scroll the page unless the player is in play mode
    if (!drag.touch || playing) pitchGoal = THREE.MathUtils.clamp(pitchGoal + dy * 0.0035, PITCH_MIN, PITCH_MAX);
    start();
  };
  const onUp = (e) => {
    if (e.pointerId === drag.id) drag.id = -1;
  };
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onDrag);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);

  // ------------------------------------------------------------ loop
  let visible = true;
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) start();
  });
  io.observe(root);
  const onVis = () => {
    if (!document.hidden) start();
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('resize', resize);
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(root);

  const clock = new THREE.Clock();
  let raf = 0;
  let wasFocused = false;
  function frame() {
    raf = 0;
    if (disposed || !visible || document.hidden) return;
    const dt = Math.min(clock.getDelta(), 0.1);
    const t = clock.elapsedTime;
    skyU.time.value = t;
    windU.value = reducedMotion ? 0 : t;
    if (!reducedMotion) life.update(dt, t, player ? player.object3d.position : camLook, mix);
    atmos.update(dt, t, camera, mix);
    if (grass) {
      try {
        const pp = player ? player.object3d.position : null;
        grass.update(dt, t, camera, pp ? { x: pp.x, y: pp.y, z: pp.z } : null, mix);
      } catch (err) {
        console.warn('[village] grass stopped:', err);
        try {
          grass.dispose();
        } catch {}
        grass = null;
      }
    }
    if (seasonFx) {
      try {
        seasonFx.update(dt, t, camera, mix);
      } catch (err) {
        console.warn('[village] season effects stopped:', err);
        try {
          seasonFx.dispose();
        } catch {}
        seasonFx = null;
      }
    }
    markers.update(t, near?.id ?? null, player ? player.object3d.position.x : 0, player ? player.object3d.position.z : 0);
    if (player) minimap.update(player.object3d.position.x, player.object3d.position.z, yaw, near?.id ?? null);

    if (player) {
      const pos = player.object3d.position;
      const mv = controls.moveVector();
      vel.set(0, 0, 0);
      if (!focus) {
        if (mv.x || mv.z) {
          target = null;
          // screen-space input turned into world space around the camera's yaw (W walks away from the camera)
          const sy = Math.sin(yaw);
          const cy = Math.cos(yaw);
          vel.set(mv.x * cy + mv.z * sy, 0, -mv.x * sy + mv.z * cy).multiplyScalar(controls.running() ? RUN_SPEED : WALK_SPEED);
          // walking forward: the camera slowly swings round behind the player, unless they just dragged it
          if (mv.z < -0.35 && performance.now() - lastDrag > 1200 && !reducedMotion) {
            const behind = Math.atan2(-vel.x, -vel.z);
            let d = behind - yawGoal;
            d = Math.atan2(Math.sin(d), Math.cos(d));
            yawGoal += d * Math.min(1, dt * 0.9) * Math.min(1, -mv.z);
          }
        } else if (target) {
          tmp.set(target.x - pos.x, 0, target.z - pos.z);
          const d = tmp.length();
          if (d < 0.25) {
            const it = target.item;
            target = null;
            if (it) open(it);
          } else {
            vel.copy(tmp).multiplyScalar(Math.min(WALK_SPEED, d * 4) / d);
          }
        }
      }
      // ease into and out of a walk instead of snapping to full speed
      const ka = 1 - Math.exp(-dt * (vel.lengthSq() > moveVel.lengthSq() ? 11 : 16));
      moveVel.lerp(vel, reducedMotion ? 1 : ka);
      vel.copy(moveVel);
      if (vel.lengthSq() < 1e-4) {
        vel.set(0, 0, 0);
        moveVel.set(0, 0, 0);
      }
      if (vel.lengthSq() > 0) {
        const bx = pos.x;
        const bz = pos.z;
        moveBy(pos, vel.x * dt, vel.z * dt);
        const moved = Math.hypot(pos.x - bx, pos.z - bz);
        // stop a tap-walk that runs into something (a wall, the rim, a house)
        if (target && moved < WALK_SPEED * dt * 0.15) stuck += dt;
        else stuck = 0;
        if (stuck > 0.5) target = null;
        vel.set(pos.x - bx, 0, pos.z - bz).divideScalar(dt || 1);
      }
      player.update(dt, vel, camera);
      // feet: follow the ground, or fly a jump / fall arc and land on whatever ground is below
      stepVertical(feet, groundAt(pos.x, pos.z), dt, GRAVITY);
      if (feet.footY < -30) {
        // fell off the world somehow: back to the start
        placePlayer(SPAWN.x, SPAWN.z, SPAWN.y);
      }
      if (!feet.air) lastGroundY = feet.footY;
      pos.y = feet.footY;
      {
        // the blob shadow sits on the ground under the feet and fades as they rise (jumps, falls)
        const g = groundAt(pos.x, pos.z);
        const gy = g === g ? g : feet.footY;
        const k = 1 - THREE.MathUtils.clamp((feet.footY - gy) / 2.2, 0, 1);
        artU.uPlayer.value.set(pos.x, gy, pos.z, (quality.shadows ? 0.22 : 0.42) * k * (player.object3d.visible ? 1 : 0));
      }
      // the camera ignores the rise of a jump, follows falls at once and eases onto new ground
      const camFoot = feet.air ? Math.min(feet.footY, lastGroundY) : feet.footY;
      lookFoot = reducedMotion
        ? camFoot
        : smoothDamp(lookFoot, camFoot, lookVel, camFoot < lookFoot ? 0.09 : 0.17, dt);
      const n = focus ? null : findNear(pos);
      if (n?.id !== near?.id) {
        near = n;
        onNear?.(n ? { id: n.id } : null);
      }
    }

    if (focus) {
      focusT += dt;
      if (!reducedMotion && focusT >= 0.45 && focusT - dt < 0.45) onOpen?.(focus.id);
    }
    if (!!focus !== wasFocused) {
      wasFocused = !!focus;
      setOffset();
      // the player stands between the camera and the board while reading: step out of the shot
      if (player) player.object3d.visible = !focus;
    }
    // ease the camera angles toward their goals
    {
      const kr = reducedMotion ? 1 : 1 - Math.exp(-dt * 10);
      let d = yawGoal - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      yaw += d * kr;
      pitch += (pitchGoal - pitch) * kr;
    }
    cameraGoal();
    // the camera trails the player a little and catches up; the look point follows faster
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * (focus ? 5 : 4.5));
    const kl = reducedMotion ? 1 : 1 - Math.exp(-dt * (focus ? 5 : 9));
    camPos.lerp(wantPos, k);
    camLook.lerp(wantLook, kl);
    if (!focus) {
      // while it trails, the camera may swing over a terrace: keep it out of the ground there too
      const g = groundAt(camPos.x, camPos.z);
      if (g === g && camPos.y < g + CAM_CLEAR) camPos.y = g + CAM_CLEAR;
    }
    camera.position.copy(camPos);
    camera.lookAt(camLook);

    const goal = night ? 1 : 0;
    if (Math.abs(mix - goal) > 0.001) {
      mix += (goal - mix) * (reducedMotion ? 1 : Math.min(1, dt * 2.5));
      applyMood(mix);
    }
    if (!reducedMotion) {
      for (const s of spinners) s.o.rotation.y += dt * s.s;
      for (const b of bobbers) b.o.position.y = b.y + Math.sin(t * 2 + b.ph) * 0.05;
      for (const r of rollers) r.o.rotation[r.axis] += dt * r.s;
    }
    const blinkOn = reducedMotion || Math.sin(t * 3) > -0.2;
    toon('blink').emissiveIntensity = blinkOn ? 1 : 0;
    for (const m of liveGlow) if (m.userData.kind === 'blink') m.emissiveIntensity = blinkOn ? 1 : 0;

    placeLabels();
    if (composer) composer.render();
    else renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (!raf && !disposed) {
      clock.getDelta();
      raf = requestAnimationFrame(frame);
    }
  }

  resize();
  cameraGoal();
  camPos.copy(wantPos);
  camLook.copy(wantLook);
  applyMood(0);
  start();

  const api = {
    ready,
    /** Today's holiday ('christmas' | 'newyear' | 'imlek' | 'lebaran' | 'merdeka') or null, for the greeting. */
    season,
    setNight(v) {
      night = Boolean(v);
      start();
    },
    setLabels(text) {
      buildLabels(text || {});
    },
    /** Walk (or jump, under reduced motion) to an item and read it. */
    goTo(id) {
      const it = items.find((i) => i.id === id);
      if (!it || !player) return false;
      const s = standPoint(it);
      placePlayer(s.x, s.z);
      // stand on the item's own tier, even where the ground in front of it is a step lower or higher
      const g = groundAt(s.x, s.z);
      if (!(g === g) || Math.abs(g - it.y) > 1.2) placePlayer(s.x, s.z, it.y);
      resolve(player.object3d.position);
      open(it);
      onOpen?.(it.id);
      focusT = 1;
      return true;
    },
    /** Play mode: the page no longer scrolls, so plain wheel zooms and touch drags tilt the camera too. */
    setPlaying(v) {
      playing = Boolean(v);
      controls.setPlaying(playing);
      minimap.setVisible(playing);
      start();
    },
    /** Zoom the follow camera: f < 1 moves it closer. */
    zoom(f) {
      zoomBy(f);
    },
    interact() {
      if (!focus) open(near);
    },
    /** Test hook: player position, movement input and state. */
    debugState() {
      const p = player?.object3d.position;
      const g = p ? groundAt(p.x, p.z) : Number.NaN;
      return {
        player: p && { x: p.x, y: p.y, z: p.z },
        footY: feet.footY,
        ground: g === g ? g : null,
        air: feet.air,
        vy: feet.vy,
        lookFoot,
        heightField: !!GROUND,
        season,
        seasonItems: seasonItems.length,
        seasonFx: !!seasonFx,
        kind: player?.kind,
        move: controls.moveVector(),
        focus: focus?.id ?? null,
        near: near?.id ?? null,
        yaw,
        pitch,
        camDist,
        cam: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        camGround: (() => {
          const c = groundAt(camera.position.x, camera.position.z);
          return c === c ? c : null;
        })(),
      };
    },
    close() {
      if (!focus) return;
      focus = null;
      start();
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro?.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('resize', resize);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onDrag);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerdown', onTouchDown);
      window.removeEventListener('pointermove', onTouchMove);
      window.removeEventListener('pointerup', onTouchUp);
      window.removeEventListener('pointercancel', onTouchUp);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onZoomKey);
      labelLayer.remove();
      player?.dispose();
      try {
        seasonFx?.dispose();
      } catch {}
      seasonFx = null;
      try {
        grass?.dispose();
      } catch {}
      grass = null;
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.dispose?.();
      });
      for (const g of disposables) g.dispose();
      outlineMat.dispose();
      outlineFine.dispose();
      outlineWind.dispose();
      life.dispose();
      atmos.dispose();
      markers.dispose();
      minimap.dispose();
      composer?.dispose();
      renderer.dispose();
    },
  };
  return api;
}

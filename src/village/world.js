// Village world: a small walkable three.js village rendered realistically (physically based sky, sun and
// materials, soft shadows, haze). Every building, prop, skill object, the ground and the player character are modelled
// in SCULTA (sources in /sculta, built to /public/models/*.glb by `npm run models`). The player walks with keys,
// the touch joystick or tap-to-move; reading a notice board zooms the camera in and hands over to the HTML panel.
//
// Realistic rendering (see the sections below): world-space triplanar PBR texture sets per surface kind (the
// SCULTA meshes have no UVs; albedo / normal / ORM in texture arrays, loaded after the first frame and faded in),
// a physically based sky (Preetham scattering, the true sun of the Jakarta clock) that is also the image-based
// light (a PMREM remade when the sun moves) and the haze colour, contact-hardening soft shadows (PCSS) with a
// coarse second cascade over the whole island on desktops, GTAO and slow auto exposure inside the scene pass,
// instanced alpha-tested leaf cards over the canopies, a planar reflection on the pond, depth-tinted water with
// analytic ripples, baked per-vertex cavity AO, and an ACES filmic response with no stylised grade.
//
// Light on phones: static meshes are baked into a handful of merged buckets with vertex colours, a surface kind and
// roughness/metalness/cavity per vertex, cut into ground cells so the cells out of view are culled (the shadow
// pass draws each bucket whole from a welded position-only copy); phones take the 512 texture sets with one
// projection per pixel, a 64 px sky environment, one 1024 PCF shadow map round the player, leaf cards without
// shadows and no full-screen passes (glow sprites instead of bloom); pixel ratio capped, the shadow map redrawn
// only every few frames while the player stands, half rate while a board is read, features dropped step by step
// if frames stay slow at the lowest resolution, and the loop sleeps while off screen.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createControls } from './controls.js';
import * as layout from './layout.js';
import { createAtmosphere } from './atmos.js';
import { createGrass } from './grass.js';
import { createMinimap } from './minimap.js';
import { createPlayer } from './player.js';
import { createSkillFx } from './skillfx.js';
import { createVfx } from './vfx.js';
import * as seasons from './seasons.js';
import trees from './trees.json';

// layout names; the terraced-island ones are read defensively so an older layout still loads
const { GROUND_RADIUS, HOUSES, PLAYER_VRM, PLAZA, SKILLS } = layout;
const SPAWN = layout.SPAWN || { x: 0, z: 4.4 };
const DECOR_SPOTS = layout.DECOR_SPOTS || null;
const GATE = DECOR_SPOTS?.gate ? { ry: 0, ...DECOR_SPOTS.gate } : null;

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

/** The sun: late afternoon, low in the east-north-east, so shadows run long and diagonal across the paths. */
const SUN_POS = new THREE.Vector3(18, 9.5, -11);
const SUN_DIR = SUN_POS.clone().normalize();

const MOOD = {
  // warm late-afternoon sun over the floating island; night is the alternative mood (moonlight, lanterns)
  // sky radiance (linear, before tone mapping): zenith, horizon haze, the warm glow toward the sun
  dayZen: new THREE.Color('#2d6cc7').multiplyScalar(1.1),
  dayHor: new THREE.Color('#b9ccd8').multiplyScalar(1.15),
  daySunHaze: new THREE.Color('#ffbf7a').multiplyScalar(1.5),
  nightZen: new THREE.Color('#050a1f').multiplyScalar(1.0),
  nightHor: new THREE.Color('#17204a').multiplyScalar(1.0),
  nightSunHaze: new THREE.Color('#33427a').multiplyScalar(1.0),
  sun: new THREE.Color('#ffcf96'),
  moon: new THREE.Color('#8fa6ff'),
  // image-based light from the sky (one PMREM, tinted per mood) and the hemisphere fill on the low tier
  // the environment is the physical sky itself (blue light in shade); a little warmth stands in for the light
  // bounced off the ground and the walls, which the sky map does not hold
  dayEnv: lin(0.52, 0.5, 0.47),
  nightEnv: lin(5.0, 4.6, 2.6),
  dayHemi: new THREE.Color('#dfe9f5'),
  nightHemi: new THREE.Color('#4a52a8'),
  dayGround: new THREE.Color('#6b6248'),
  nightGround: new THREE.Color('#1c1a3a'),
  // the cloud sea's mist under the island
  dayCloud: new THREE.Color('#e4e8ec'),
  nightCloud: new THREE.Color('#262c5c'),
  // shore foam and waterfall spray, lit (linear)
  dayFoam: lin(0.82, 0.8, 0.74),
  nightFoam: lin(0.1, 0.13, 0.25),
  // dust motes catching the light
  dayDust: lin(1.0, 0.78, 0.5),
  nightDust: lin(0.25, 0.3, 0.6),
  daySea: new THREE.Color('#3cc5f8'),
  nightSea: new THREE.Color('#123a6b'),
  // golden hour (and dawn): a deep blue zenith over a peach horizon, an orange sun low over the cloud sea
  goldZen: new THREE.Color('#33529a').multiplyScalar(1.0),
  goldHor: new THREE.Color('#e9a982').multiplyScalar(1.0),
  goldSunHaze: new THREE.Color('#ff8338').multiplyScalar(1.55),
  goldSun: new THREE.Color('#ffa257'),
  goldEnv: lin(0.58, 0.52, 0.46),
  goldHemi: new THREE.Color('#f3cfaa'),
  goldGround: new THREE.Color('#6e5440'),
  goldCloud: new THREE.Color('#f2cdb4'),
  goldFoam: lin(0.92, 0.72, 0.56),
  goldDust: lin(1.25, 0.68, 0.32),
};
const lerp = THREE.MathUtils.lerp;
/** Half the width (m) of the coarse far shadow map over the whole island (high tier). */
const FAR_HALF = 30;

// <phys-sky> the sky model of three's Sky shader (Preetham), in JS: the horizon colours for the haze and fog,
// so distant things fade into exactly the sky behind them. toScene() applies the same tone as the sky shader.
const SKY_POW = 1.75;
const SKY_GAIN = 0.36;
function skyRadiance(dir, sun, { turbidity = 2, rayleigh = 1, mieCoefficient = 0.005, mieDirectionalG = 0.8 } = {}, out = [0, 0, 0]) {
  const e = Math.E, pi = Math.PI;
  const totalRayleigh = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
  const MieConst = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
  const cutoffAngle = 1.6110731556870734, steepness = 1.5, EE = 1000;
  const zc = Math.max(-1, Math.min(1, sun[1]));
  const sunE = EE * Math.max(0, 1 - Math.pow(e, -((cutoffAngle - Math.acos(zc)) / steepness)));
  const sunfade = 1 - Math.max(0, Math.min(1, 1 - Math.exp(sun[1] / 450000)));
  const rc = rayleigh - (1 - sunfade);
  const c = 0.2 * turbidity * 10e-18;
  const bR = totalRayleigh.map((v) => v * rc);
  const bM = MieConst.map((v) => 0.434 * c * v * mieCoefficient);
  const za = Math.acos(Math.max(0, dir[1]));
  const inv = 1 / (Math.cos(za) + 0.15 * Math.pow(93.885 - (za * 180) / pi, -1.253));
  const sR = 8.4e3 * inv, sM = 1.25e3 * inv;
  const cosT = dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2];
  const rPh = (3 / (16 * pi)) * (1 + Math.pow(cosT * 0.5 + 0.5, 2));
  const g = mieDirectionalG, g2 = g * g;
  const mPh = (1 / (4 * pi)) * ((1 - g2) / Math.pow(1 - 2 * g * cosT + g2, 1.5));
  const k = Math.max(0, Math.min(1, Math.pow(1 - sun[1], 5)));
  for (let i = 0; i < 3; i++) {
    const Fex = Math.exp(-(bR[i] * sR + bM[i] * sM));
    const ratio = (bR[i] * rPh + bM[i] * mPh) / (bR[i] + bM[i]);
    let Lin = Math.pow(sunE * ratio * (1 - Fex), 1.5);
    Lin *= 1 + (Math.pow(sunE * ratio * Fex, 0.5) - 1) * k;
    const L0 = 0.1 * Fex;
    const tex = (Lin + L0) * 0.04 + [0, 0.0003, 0.00075][i];
    out[i] = Math.pow(tex, 1 / (1.2 + 1.2 * sunfade));
  }
  return out;
}

const _skyOut = [0, 0, 0];
function skyToScene(dir, sun, p, out) {
  skyRadiance(dir, sun, p, _skyOut);
  return out.setRGB(_skyOut[0] ** SKY_POW * SKY_GAIN, _skyOut[1] ** SKY_POW * SKY_GAIN, _skyOut[2] ** SKY_POW * SKY_GAIN, THREE.LinearSRGBColorSpace);
}
/** The sun's colour after the atmosphere (the extinction of the same model along the sun's own path). */
function sunThroughAir(sun, p, out) {
  const y = Math.max(0.05, sun[1]);
  const za = Math.acos(y);
  const inv = 1 / (Math.cos(za) + 0.15 * Math.pow(93.885 - (za * 180) / Math.PI, -1.253));
  const c = 0.2 * p.turbidity * 10e-18;
  const tr = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
  const mc = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
  const f = [0, 1, 2].map((i) => Math.exp(-(tr[i] * p.rayleigh * 8.4e3 * inv + 0.434 * c * mc[i] * p.mieCoefficient * 1.25e3 * inv)));
  const m = Math.max(f[0], f[1], f[2]);
  return out.setRGB(f[0] / m, f[1] / m, f[2] / m, THREE.LinearSRGBColorSpace);
}
// </phys-sky>

// <sky-clock> pure helpers for the real-time sky (copied verbatim into the node tests)
/** Hours (0..24, fractional) on the Asia/Jakarta clock (UTC+7, no daylight saving) at epoch ms `now`. */
export function jakartaHour(now) {
  const h = (now / 3600000 + 7) % 24;
  return h < 0 ? h + 24 : h;
}
/**
 * The mood on the Jakarta clock: night 0..1 and gold 0..1 (golden hour, also used for dawn), smoothly blended
 * between keyframes: night ~19:00-05:00, dawn 05:00-06:30, day, golden hour ~16:30-18:30, dusk to 19:15.
 */
const SKY_KEYS = [
  [0, 1, 0],
  [4.9, 1, 0],
  [5.6, 0.55, 0.65],
  [6.4, 0.05, 0.45],
  [7.4, 0, 0],
  [16.0, 0, 0],
  [16.7, 0, 0.55],
  [17.6, 0, 0.95],
  [18.3, 0.2, 1],
  [18.8, 0.62, 0.62],
  [19.3, 1, 0],
  [24, 1, 0],
];
export function skyMood(hour) {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 1; i < SKY_KEYS.length; i++) {
    const [h1, n1, g1] = SKY_KEYS[i];
    if (h <= h1) {
      const [h0, n0, g0] = SKY_KEYS[i - 1];
      let u = (h - h0) / (h1 - h0 || 1);
      u = u * u * (3 - 2 * u);
      return { night: n0 + (n1 - n0) * u, gold: g0 + (g1 - g0) * u };
    }
  }
  return { night: 1, gold: 0 };
}
/**
 * Where the sun is at a Jakarta hour, as a unit vector [x, y, z] toward it (y up). It rises at ~05:45 in the
 * west of the world (-x), crosses high toward -z and sets at ~18:15 near +x; at ~16:15 it stands where the
 * island's fixed late-afternoon sun always stood (SUN_POS). Elevation in radians is returned too (< 0 below
 * the horizon).
 */
const SUN_RISE = 5.75;
const SUN_SET = 18.25;
const SUN_MAX_EL = 0.75; // ~43 degrees at noon: a high sun, still with some modelling
const SUN_AZ_SET = -0.045; // azimuth (atan2(z, x)) at sunset, so 16:15 lands on SUN_POS (-0.548)
export function sunAt(hour) {
  const u = (hour - SUN_RISE) / (SUN_SET - SUN_RISE);
  const s = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
  // a little below the horizon outside the day, so the disc sinks instead of stopping on the rim
  const el = u <= 0 || u >= 1 ? -0.08 : SUN_MAX_EL * s ** 0.7;
  const az = SUN_AZ_SET - (1 - Math.min(1, Math.max(0, u))) * Math.PI;
  const c = Math.cos(el);
  return { dir: [Math.cos(az) * c, Math.sin(el), Math.sin(az) * c], el };
}
/** Read ?hour=17.5 from a search string: a fixed Jakarta hour for testing, or NaN. */
export function forcedHourFrom(search) {
  const m = /[?&]hour=([0-9.]+)/.exec(search || '');
  const h = m ? Number.parseFloat(m[1]) : Number.NaN;
  return Number.isFinite(h) && h >= 0 && h <= 24 ? h : Number.NaN;
}
// </sky-clock>

// <dynres> dynamic resolution controller, pure (copied verbatim into the node tests)
/**
 * Lowers the pixel ratio in steps while frames are slow and raises it back slowly when they are fast again.
 * cap: the tier's pixel ratio for this screen; minFrac: lowest fraction of cap; slowMs: a ~1 s average frame
 * time above this is slow; dpr: the screen's devicePixelRatio (high-DPI screens stay at >= 1.0 unless still
 * slow there). sample(dtMs, nowMs) feeds one frame and returns the new ratio when it changes, else null.
 * reset(nowMs) starts a new warm-up (load, tab switch): frames in the 3 s after it are ignored.
 */
export function createDynRes({ cap, minFrac, slowMs, dpr = 1 }) {
  const WARMUP = 3000;
  const HOLD = 2000; // at most one change every 2 s
  const FAST_FOR = 5000; // raise only after ~5 s of fast frames
  const floor = cap * minFrac;
  // a high-DPI screen keeps >= 1.0 at the floor; only past that, if still slow there, may it go lower
  const soft = dpr >= 1.5 ? Math.max(floor, Math.min(cap, 1)) : floor;
  const hard = Math.min(soft, floor);
  const fastMs = slowMs * 0.68;
  let scale = cap;
  let avg = 0;
  let have = 0; // ms of frames in the average
  let warmUntil = -Infinity;
  let lastChange = -Infinity;
  let fastSince = -1;
  let slowAtSoft = 0; // ms spent slow while at the soft floor
  const st = {
    get scale() {
      return scale;
    },
    get avg() {
      return avg;
    },
    reset(now) {
      warmUntil = now + WARMUP;
      avg = 0;
      have = 0;
      fastSince = -1;
    },
    sample(dt, now) {
      if (!(dt > 0) || now < warmUntil) return null;
      // a hitch (GC, a tab switch the page missed) counts as at most 100 ms
      const d = Math.min(dt, 100);
      const k = 1 - Math.exp(-d / 1000);
      avg = have ? avg + (d - avg) * k : d;
      have += d;
      if (have < 1000) return null;
      const slow = avg > slowMs;
      const fast = avg < fastMs;
      if (fast) {
        if (fastSince < 0) fastSince = now;
      } else fastSince = -1;
      if (slow && scale <= soft + 1e-6) slowAtSoft += d;
      else if (!slow) slowAtSoft = 0;
      if (now - lastChange < HOLD) return null;
      let next = scale;
      if (slow && scale > soft + 1e-6) next = Math.max(soft, scale * 0.86);
      else if (slow && scale > hard + 1e-6 && slowAtSoft > 4000) next = Math.max(hard, scale * 0.88);
      else if (fast && fastSince >= 0 && now - fastSince >= FAST_FOR && scale < cap - 1e-6) {
        next = Math.min(cap, scale * 1.08 + 0.01);
        fastSince = now; // another 5 s before the next step up
      }
      if (Math.abs(next - scale) < 0.002) return null;
      scale = next;
      lastChange = now;
      // the new resolution changes the frame time: measure it afresh
      have = 0;
      return scale;
    },
  };
  return st;
}
// </dynres>

// ------------------------------------------------------------ semi-realistic shading (shared pieces)
/** Surface kinds (per vertex in baked meshes): how the shader details them (normal relief, tint, light). */
const KIND = {
  plain: 0,
  ground: 1, // grass, moss
  cliff: 2, // cliff and rock faces: cracks
  wood: 3, // boards and beams: grain
  canopy: 4, // tree leaves: clumps, light through them
  plant: 5, // grass tufts, flowers
  stone: 6, // steps, paving: grit and chips
  dirt: 7, // paths, earth: grit
  water: 8,
  bark: 9, // trunks: vertical grooves
  roof: 10, // tile rows
  cloth: 11, // flags, curtains, paper: light through them
  metal: 12,
  skin: 13,
  rock: 14, // loose rocks and boulders (textured like cliff on phones)
  plaster: 15, // rendered walls, clay, terracotta
};
const KIND_NAME = Object.fromEntries(Object.entries(KIND).map(([k, v]) => [v, k]));
/** Surface kind from a material name (see the names in sculta/*.sculta). */
function kindOf(name = '') {
  if (/^(dirt|path|sand|soil|earth|peat)/i.test(name)) return KIND.dirt;
  if (/^(grass|moss|field)/i.test(name)) return KIND.ground;
  if (/^(rock|boulder)/i.test(name)) return KIND.rock;
  if (/^(cliff|mountain|crag)/i.test(name)) return KIND.cliff;
  if (/^(trunk|bark)/i.test(name)) return KIND.bark;
  if (/^(wood|rope|plank|bamboo|cork|kraft)/i.test(name)) return KIND.wood;
  if (/^leaf_(tree|sakura|olive|pine|bush|canopy|maple|palm|hedge)/i.test(name)) return KIND.canopy;
  if (/^leaf_(grass|flower|fern|reed|moss|herbs|greens)/i.test(name)) return KIND.plant;
  if (/^(leaf_(flag|cloth|noren|ribbon|tassel)|cloth|awning|flag|paper|ribbon|wrap)/i.test(name)) return KIND.cloth;
  if (/^(stone|cobble|pebble|paver)/i.test(name) && !/metal/i.test(name)) return KIND.stone;
  if (/^roof/i.test(name)) return KIND.roof;
  if (/^water/i.test(name)) return KIND.water;
  if (/^skin/i.test(name)) return KIND.skin;
  if (/^(plaster|clay|terracotta|stucco|wall)/i.test(name)) return KIND.plaster;
  if (/(^|_)(iron|steel|chrome|brass|gold|silver|metal)|^(ringBrass|bezel|vaneIron|rail|amber_rail|rail_)/i.test(name)) return KIND.metal;
  return KIND.plain;
}
/** [roughness, metalness] for a material name (vertex colours stay the albedo). */
function pbrOf(name = '', kind = kindOf(name)) {
  if (kind === KIND.metal) {
    if (/chrome/i.test(name)) return [0.2, 1];
    if (/brass|gold/i.test(name)) return [0.34, 1];
    if (/iron/i.test(name)) return [0.62, 0.85];
    return [0.42, 0.9];
  }
  if (/glass/i.test(name)) return [0.08, 0];
  if (/^glow/i.test(name)) return [0.45, 0];
  if (kind === KIND.water) return [0.06, 0];
  if (kind === KIND.roof) return /teal/i.test(name) ? [0.5, 0] : /slate/i.test(name) ? [0.62, 0] : [0.72, 0];
  if (/^(lacquer|paint|case|keycap|key_|button|controller|chip|pcb|usb|jack|receiver|header|bauble|led_|cap_|danger|buoy)/i.test(name))
    return [0.42, 0];
  if (/^(hair)/i.test(name)) return [0.5, 0];
  if (/^(shoe|sole)/i.test(name)) return [0.66, 0];
  const byKind = {
    [KIND.ground]: [0.97, 0],
    [KIND.dirt]: [0.95, 0],
    [KIND.cliff]: [0.9, 0],
    [KIND.rock]: [0.88, 0],
    [KIND.plaster]: [0.9, 0],
    [KIND.stone]: [0.82, 0],
    [KIND.wood]: [0.8, 0],
    [KIND.bark]: [0.95, 0],
    [KIND.canopy]: [0.72, 0],
    [KIND.plant]: [0.8, 0],
    [KIND.cloth]: [0.9, 0],
    [KIND.skin]: [0.55, 0],
  };
  if (byKind[kind]) return byKind[kind];
  if (/^(plaster|clay|terracotta|sign|cream|white|blazer|tee|trousers|lapel)/i.test(name)) return [0.9, 0];
  return [0.75, 0];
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

/** Keep a fragment finite and bounded: a NaN or infinite colour on some GPUs turns into black blocks. */
const FINITE_GLSL = 'if(any(isnan(gl_FragColor))||any(isinf(gl_FragColor))) gl_FragColor=vec4(0.0,0.0,0.0,1.0); gl_FragColor.rgb=clamp(gl_FragColor.rgb,0.0,48.0);';

/** Colour grade (display space): filmic, warm highlights, slightly lifted teal shadows, a little richer. */
const GRADE_GLSL = /* glsl */ `
vec3 aGrade(vec3 c){
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c += (1.0 - smoothstep(0.0, 0.38, l)) * vec3(-0.004, 0.012, 0.016);
  c *= mix(vec3(1.0), vec3(1.045, 1.0, 0.93), smoothstep(0.42, 1.0, l));
  c = mix(vec3(l), c, 1.1);
  c = clamp(c, 0.0, 1.0);
  return mix(c, c * c * (3.0 - 2.0 * c), 0.12);
}`;

/** Sky haze toward a world direction: bluish far away, warm toward the sun. Shared by the sky and the haze. */
const HAZE_GLSL = /* glsl */ `
vec3 aHazeCol(vec3 dir){
  float s = max(dot(dir, uSunW), 0.0);
  return mix(uHor, uSunHaze, pow(s, 5.0) * 0.8 + s * s * 0.12);
}`;

const ART_VS_HEAD = /* glsl */ `
uniform float uWind;
varying vec3 vWp;
#ifdef ART_ATTR
attribute float aKind; attribute vec3 aRM; varying float vKind; varying vec3 vRM;
#endif
#ifdef ART_CARDS
attribute vec3 aCN; varying vec3 vCN;
#endif
`;
const ART_VS_BODY = /* glsl */ `
#ifndef ART_CARDS
#ifdef USE_INSTANCING
vWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#else
vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
#endif
#endif
#ifdef ART_ATTR
vKind = aKind; vRM = aRM;
#endif
`;
/**
 * Leaf cards (instanced): the card moves with the wind as one piece from its own origin (so it stays on its
 * canopy, which sways by the same rule) plus a small flutter; lit with the canopy's outward normal.
 */
const CARDS_VS = /* glsl */ `
vec4 cw = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
{
  vec3 co = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float wh = clamp(0.2 + (co.y - 0.3) * 0.3, 0.0, 1.0);
  cw.x += sin(uWind * 1.7 + co.x * 0.45 + co.z * 0.3) * 0.05 * wh;
  cw.z += cos(uWind * 1.3 + co.x * 0.3 - co.z * 0.5) * 0.04 * wh;
  cw.xyz += (cw.xyz - co) * sin(uWind * 5.3 + co.x * 7.1 + co.z * 5.3) * 0.06;
}
vec4 mvPosition = viewMatrix * cw;
gl_Position = projectionMatrix * mvPosition;
`;
const ART_FS_HEAD = /* glsl */ `
uniform vec3 uSunW; uniform vec3 uHor; uniform vec3 uSunHaze; uniform vec3 uFogLow; uniform vec4 uFog; uniform vec2 uFogH;
uniform sampler2D uGround; uniform vec4 uGInfo; uniform float uGStep; uniform vec4 uPlayer;
uniform float uWind; uniform float uKind; uniform float uCloudSh; uniform vec3 uEnvTint; uniform vec3 uFoam;
uniform vec4 uShadowC; uniform vec3 uShR; uniform vec3 uShU; uniform float uCanopyDark;
varying vec3 vWp;
#ifdef ART_ATTR
varying float vKind; varying vec3 vRM;
#endif
#ifdef ART_CARDS
varying vec3 vCN;
#endif
#ifdef ART_REFL
uniform sampler2D uRefl; uniform mat4 uReflM; uniform float uReflOn;
#endif
#ifdef ART_TEX
uniform sampler2DArray uTexA; uniform sampler2DArray uTexN; uniform sampler2DArray uTexO;
uniform vec4 uSetP[16]; uniform vec4 uSetM[16]; uniform float uTexFade; uniform float uOrmOn;
#endif
vec3 gWaterN = vec3(0.0, 1.0, 0.0);
float gKind = 0.0; float gTrans = 0.0; float gTexAO = 1.0; float gTexOn = 0.0; float gVAO = 1.0; float gFarSh = 1.0;
#define KIS(k) (abs(gKind - k) < 0.5)
float aH(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec2 aH2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float aN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(aH(i), aH(i + vec2(1.0, 0.0)), f.x), mix(aH(i + vec2(0.0, 1.0)), aH(i + vec2(1.0, 1.0)), f.x), f.y); }
// cellular (Worley) distances to the nearest and second nearest feature point: (F1, F2)
vec2 aCell(vec2 p){ vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)); vec2 o = g + aH2(i + g) * 0.9 + 0.05 - f; float d = dot(o, o);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
  return sqrt(vec2(d1, d2)); }
vec4 aGround(vec2 xz){ return texture2D(uGround, (xz - uGInfo.xy) * uGInfo.zw); }
${HAZE_GLSL}
${GRADE_GLSL}
`;
// the physical sun light, wrapped: the shadow fades out at the edge of the shadow box that follows the player,
// slow cloud shadows drift over it, and leaves, cloth and skin let some light through (when the sun is behind)
const ART_LIGHTS = /* glsl */ `
void RE_Direct_Art( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  IncidentLight L = directLight;
#if NUM_DIR_LIGHTS > 0
  vec3 full = directionalLights[ 0 ].color;
  float s = clamp( dot( L.color, vec3( 1.0 ) ) / max( dot( full, vec3( 1.0 ) ), 1e-4 ), 0.0, 1.0 );
  vec3 dc = vWp - uShadowC.xyz;
  // past the near shadow box, the coarse far map (high tier) or no shadow
  s = mix( s, gFarSh, smoothstep( uShadowC.w * 0.72, uShadowC.w * 0.97, max( abs( dot( dc, uShR ) ), abs( dot( dc, uShU ) ) ) ) );
#ifndef ART_LOW
  float cs = sin(vWp.x * 0.11 + vWp.z * 0.05 + uWind * 0.05) * sin(vWp.z * 0.13 - vWp.x * 0.04 - uWind * 0.035 + 1.7)
    + 0.35 * sin(vWp.x * 0.31 - vWp.z * 0.23 + uWind * 0.08);
  s *= 1.0 - uCloudSh * smoothstep(0.28, 0.62, cs);
#endif
  L.color = full * s;
#endif
  RE_Direct_Physical( L, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( gTrans > 0.0 ) {
    float back = pow( saturate( dot( -geometryViewDir, L.direction ) ), 4.0 );
    float through = saturate( -dot( geometryNormal, L.direction ) );
    reflectedLight.directDiffuse += material.diffuseColor * L.color * ( back * 0.85 + through * 0.28 ) * gTrans;
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Art
`;
/**
 * Contact-hardening soft shadows (high tier), as a percentage-closer soft shadow for the orthographic sun map:
 * a blocker search over ~0.6 m, then a poisson PCF whose radius grows with the distance to the blocker (the
 * sun's disc and the sky's scatter), rotated per pixel. gShWorld is the map's width in metres. The far map's
 * depth copy in the light loop (radius 0) is skipped; it is read once before the loop (gFarSh).
 */
const PCSS_GLSL = /* glsl */ `
float gShWorld = ART_NEARW; bool gFarCall = false;
const vec2 ART_PD[16] = vec2[16](vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.094184101, -0.92938870),
  vec2(0.34495938, 0.29387760), vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845),
  vec2(0.97484398, 0.75648379), vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023),
  vec2(0.79197514, 0.19090188), vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367),
  vec2(0.14383161, -0.14100790));
float artPCSS(sampler2D map, vec2 size, vec4 sc) {
  if (gFarCall) {
    // the coarse far map: a small 5-tap PCF is enough at that distance
    vec2 t = 1.5 / size;
    return (texture2DCompare(map, sc.xy, sc.z) + texture2DCompare(map, sc.xy + vec2(t.x, t.y), sc.z) + texture2DCompare(map, sc.xy + vec2(-t.x, t.y), sc.z)
      + texture2DCompare(map, sc.xy + vec2(t.x, -t.y), sc.z) + texture2DCompare(map, sc.xy - t, sc.z)) * 0.2;
  }
  float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  mat2 R = mat2(cos(a), sin(a), -sin(a), cos(a));
  float search = 0.6 / gShWorld;
  float bs = 0.0, bn = 0.0;
  for (int i = 0; i < 8; i++) {
    float d = unpackRGBAToDepth(texture2D(map, sc.xy + R * ART_PD[i * 2] * search));
    if (d < sc.z) { bs += d; bn += 1.0; }
  }
  if (bn < 0.5) return 1.0;
  float dist = (sc.z - bs / bn) * ART_SHRANGE; // metres from the receiver up to the blockers
  // the sun's disc is ~0.53 degrees: ~1 cm of penumbra per metre to the blocker, a little more for sky scatter
  float pen = max(clamp(dist * 0.011 + 0.012, 0.012, 0.2) / gShWorld, 1.25 / size.x);
  float sum = 0.0;
  for (int i = 0; i < 16; i++) sum += texture2DCompare(map, sc.xy + R * ART_PD[i] * pen, sc.z);
  return sum * (1.0 / 16.0);
}
`;
/** The shadow chunk with the PCF branch of getShadow replaced by artPCSS (high tier). */
function pcssChunk() {
  const src = THREE.ShaderChunk.shadowmap_pars_fragment;
  const at = src.indexOf('float getShadow(');
  const a = src.indexOf('#if defined( SHADOWMAP_TYPE_PCF )', at);
  const b = src.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', a);
  if (at < 0 || a < 0 || b < 0) return null;
  const body = `#if defined( SHADOWMAP_TYPE_PCF )
      if ( shadowRadius < 0.5 && !gFarCall ) shadow = 1.0; else shadow = artPCSS( shadowMap, shadowMapSize, shadowCoord );
      `;
  return `${src.slice(0, at)}${PCSS_GLSL}\n${src.slice(at, a)}${body}${src.slice(b)}`;
}
/** Before the light loop: the far (whole-island) shadow, read once. */
const FAR_SH_GLSL = /* glsl */ `
#if defined( USE_SHADOWMAP ) && defined( ART_PCSS ) && NUM_DIR_LIGHT_SHADOWS > 1
{
  gFarCall = true; gShWorld = ART_FARW;
  DirectionalLightShadow fs = directionalLightShadows[ 1 ];
  gFarSh = getShadow( directionalShadowMap[ 1 ], fs.shadowMapSize, fs.shadowIntensity, fs.shadowBias, fs.shadowRadius, vDirectionalShadowCoord[ 1 ] );
  gFarCall = false; gShWorld = ART_NEARW;
}
#endif
#include <lights_fragment_begin>
`;
/**
 * World-space triplanar PBR textures for the surface kinds (no UVs on the baked meshes): one texture array per
 * map (albedo, normal, ORM = AO / roughness / metalness), one layer per set. uSetP[kind] = (layer or -1,
 * 1 / metres per tile, tint, normal strength); uSetM[kind] = (mean albedo rgb, AO strength). High: three
 * projections blended by the normal, normals joined by whiteout blending; mid: the dominant projection only.
 * Sampled with explicit gradients (taken outside every branch), so kind seams never break the mip selection.
 */
const ART_TEX_GLSL = /* glsl */ `
    {
      int ki = int(gKind + 0.5);
      vec4 sp = uSetP[ki];
      if (uTexFade > 0.0 && sp.x >= 0.0) {
        float L = sp.x;
        vec3 P = vWp * sp.y;
        vec3 gx = dWx * sp.y, gy = dWy * sp.y;
        vec3 N = wN;
        vec3 sg = vec3(N.x < 0.0 ? -1.0 : 1.0, N.y < 0.0 ? -1.0 : 1.0, N.z < 0.0 ? -1.0 : 1.0);
        vec2 uX = vec2(P.z * sg.x, P.y), uY = vec2(P.x * sg.y, P.z), uZ = vec2(-P.x * sg.z, P.y);
        vec2 xX = vec2(gx.z * sg.x, gx.y), yX = vec2(gy.z * sg.x, gy.y);
        vec2 xY = vec2(gx.x * sg.y, gx.z), yY = vec2(gy.x * sg.y, gy.z);
        vec2 xZ = vec2(-gx.x * sg.z, gx.y), yZ = vec2(-gy.x * sg.z, gy.y);
        vec3 A; vec3 O = vec3(1.0, roughnessFactor, metalnessFactor); vec3 nW;
  #ifdef ART_TRI3
        vec3 w = pow(abs(N), vec3(4.0));
        w /= w.x + w.y + w.z;
        A = textureGrad(uTexA, vec3(uX, L), xX, yX).rgb * w.x + textureGrad(uTexA, vec3(uY, L), xY, yY).rgb * w.y
          + textureGrad(uTexA, vec3(uZ, L), xZ, yZ).rgb * w.z;
        vec3 tX = textureGrad(uTexN, vec3(uX, L), xX, yX).xyz * 2.0 - 1.0;
        vec3 tY = textureGrad(uTexN, vec3(uY, L), xY, yY).xyz * 2.0 - 1.0;
        vec3 tZ = textureGrad(uTexN, vec3(uZ, L), xZ, yZ).xyz * 2.0 - 1.0;
        tX.xy *= sp.w; tY.xy *= sp.w; tZ.xy *= sp.w;
        tX.x *= sg.x; tY.x *= sg.y; tZ.x *= -sg.z;
        tX = vec3(tX.xy + N.zy, abs(tX.z) * N.x);
        tY = vec3(tY.xy + N.xz, abs(tY.z) * N.y);
        tZ = vec3(tZ.xy + N.xy, abs(tZ.z) * N.z);
        nW = normalize(tX.zyx * w.x + tY.xzy * w.y + tZ.xyz * w.z);
        if (uOrmOn > 0.5) O = textureGrad(uTexO, vec3(uX, L), xX, yX).rgb * w.x + textureGrad(uTexO, vec3(uY, L), xY, yY).rgb * w.y
          + textureGrad(uTexO, vec3(uZ, L), xZ, yZ).rgb * w.z;
  #else
        vec3 an = abs(N);
        int ax = an.y >= max(an.x, an.z) ? 1 : (an.x >= an.z ? 0 : 2);
        vec2 u = ax == 0 ? uX : (ax == 1 ? uY : uZ);
        vec2 dx = ax == 0 ? xX : (ax == 1 ? xY : xZ);
        vec2 dy = ax == 0 ? yX : (ax == 1 ? yY : yZ);
        A = textureGrad(uTexA, vec3(u, L), dx, dy).rgb;
        vec3 t = textureGrad(uTexN, vec3(u, L), dx, dy).xyz * 2.0 - 1.0;
        t.xy *= sp.w;
        if (ax == 0) { t.x *= sg.x; t = vec3(t.xy + N.zy, abs(t.z) * N.x); nW = t.zyx; }
        else if (ax == 1) { t.x *= sg.y; t = vec3(t.xy + N.xz, abs(t.z) * N.y); nW = t.xzy; }
        else { t.x *= -sg.z; t = vec3(t.xy + N.xy, abs(t.z) * N.z); nW = t; }
        nW = normalize(nW);
        if (uOrmOn > 0.5) O = textureGrad(uTexO, vec3(u, L), dx, dy).rgb;
  #endif
        vec4 sm = uSetM[ki];
        // tint sets keep the object's own colour (the texture gives the detail); the others mostly their own
        vec3 ta = sp.z > 0.5 ? baseAlb * A / max(sm.rgb, vec3(0.03)) : mix(A, baseAlb, 0.3);
        // a broad variation over metres, so the tiles don't repeat visibly
        ta *= 0.84 + 0.3 * aN(vWp.xz * 0.09 + vec2(vWp.y * 0.05, L * 7.0));
        gTexOn = uTexFade;
        alb = mix(alb, min(ta, vec3(0.92)), gTexOn);
        nTex = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        roughnessFactor = mix(roughnessFactor, O.g, gTexOn);
        metalnessFactor = mix(metalnessFactor, O.b, gTexOn);
        gTexAO = mix(1.0, O.r, gTexOn * sm.w);
      }
    }
`;
// surface detail without textures: albedo variation and a height per surface kind, turned into a normal
// perturbation from its screen-space slope (one evaluation of the height per pixel; fades out with distance)
const ART_SURF = /* glsl */ `
#ifdef ART_ATTR
  gKind = floor(vKind + 0.5);
  roughnessFactor = vRM.x;
  metalnessFactor = vRM.y;
#else
  gKind = uKind;
#endif
#ifdef ART_ATTR
  gVAO = vRM.z;
#endif
#ifdef ART_CARDS
  // leaf cards light like the canopy volume they sit on, not like flat cards
  normal = normalize(mix(normal, normalize(vCN), 0.72));
#endif
  vec3 wN = inverseTransformDirection(normal, viewMatrix);
  vec3 baseAlb = diffuseColor.rgb;
  vec3 dWx = dFdx(vWp), dWy = dFdy(vWp);
  float camD = length(vWp - cameraPosition);
  if (KIS(4.0)) gTrans = 0.55; else if (KIS(5.0)) gTrans = 0.3; else if (KIS(11.0)) gTrans = 0.75; else if (KIS(13.0)) gTrans = 0.1;
#ifdef ART_WATER
  {
  #ifdef ART_FALL
    diffuseColor.rgb = mix(vec3(0.012, 0.045, 0.055), diffuseColor.rgb * 0.3, 0.3);
    float h = sin(vWp.y * 9.0 + uWind * 7.0 + sin(vWp.x * 6.0) * 0.8) * 0.6;
    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1) * faceDirection;
    vec2 dh = vec2(dFdx(h), dFdy(h)) * 0.018 * (1.0 - smoothstep(10.0, 30.0, camD));
    normal = normalize(max(abs(det), 1e-10) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
  #else
    // still water: light absorbed with depth (the bed from the height field shows through the shallows, the
    // deep middle goes dark blue-green), ripples as the analytic slope of a few travelling waves (no
    // derivatives, no shimmer), fading out with distance
    float wDepth = max(vWp.y - aGround(vWp.xz).r * uGStep, 0.0);
    vec3 absorb = exp(-vec3(2.4, 0.9, 0.7) * (wDepth * 3.5 + 0.3));
    diffuseColor.rgb = mix(vec3(0.003, 0.012, 0.016), diffuseColor.rgb * 0.3, 0.2) + vec3(0.035, 0.055, 0.045) * absorb;
    diffuseColor.a = clamp(1.0 - exp(-wDepth * 5.0) + 0.58, 0.58, 0.97);
    vec2 g = vec2(0.0);
    vec2 q = vWp.xz;
    g += vec2(0.8, 0.6) * 0.012 * 4.1 * cos(dot(q, vec2(0.8, 0.6)) * 4.1 + uWind * 1.9);
    g += vec2(-0.5, 0.86) * 0.009 * 6.3 * cos(dot(q, vec2(-0.5, 0.86)) * 6.3 + uWind * 2.5);
    g += vec2(0.96, -0.28) * 0.005 * 11.0 * cos(dot(q, vec2(0.96, -0.28)) * 11.0 + uWind * 3.4);
    g += vec2(-0.2, -0.98) * 0.0035 * 17.0 * cos(dot(q, vec2(-0.2, -0.98)) * 17.0 + uWind * 4.6);
    g *= 1.0 - smoothstep(12.0, 40.0, camD);
    vec3 wn = normalize(vec3(-g.x, 1.0, -g.y));
    normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
    gWaterN = wn;
  #endif
  }
#elif !defined(ART_LOW)
  {
    vec3 an = abs(wN);
    bool top = an.y > max(an.x, an.z);
    vec2 uv = top ? vWp.xz : (an.x > an.z ? vWp.zy : vWp.xy);
    float side = an.x > an.z ? vWp.z : vWp.x; // horizontal coordinate along a wall
    vec3 alb = diffuseColor.rgb;
    float lum = dot(alb, vec3(0.2126, 0.7152, 0.0722));
    float h = 0.0;
    float amp = 0.0;
    // fine detail fades with distance and once a pixel covers more than a few centimetres (no shimmer)
    float px = length(fwidth(vWp));
    float dfade = (1.0 - smoothstep(10.0, 30.0, camD)) * (1.0 - smoothstep(0.016, 0.05, px));
    if (KIS(2.0) || KIS(14.0)) {
      // cliff and rock: blocks split by cracks, weathered and a little desaturated
      float n = aN(uv * 2.7);
      vec2 c = aCell(uv * vec2(0.85, 1.4) + (n - 0.5) * 0.45);
      float crack = (1.0 - smoothstep(0.015, 0.09 + px * 3.0, c.y - c.x)) * (0.55 + 0.45 * n) * mix(0.35, 1.0, dfade);
      h = c.x * 0.55 - crack * 0.8 + n * 0.4;
  #ifdef ART_HIGH
      float n2 = aN(uv * 8.5 + n);
      h += n2 * 0.16;
      alb *= 0.94 + 0.12 * n2;
  #endif
      amp = 0.09;
      alb = mix(vec3(lum), alb, 0.82) * (0.8 + 0.28 * n) * (1.0 - crack * 0.4);
      // moss and dust settle on the tops of ledges
      alb = mix(alb, alb * vec3(0.86, 1.02, 0.78), smoothstep(0.55, 0.9, wN.y) * 0.6);
    } else if (KIS(1.0)) {
      // grass and moss: dry and lush patches, small bumps
      float n = aN(uv * 0.55);
      h = aN(uv * 5.5 + n * 2.0);
      amp = 0.02;
      alb *= mix(vec3(1.06, 1.0, 0.8), vec3(0.86, 0.95, 0.9), n) * (0.92 + 0.12 * h);
      alb = mix(vec3(lum), alb, 1.08) * 0.86;
    } else if (KIS(7.0)) {
      // paths and earth: fine grit over soft unevenness
      float n = aN(uv * 1.6);
      float g = aN(uv * 13.0 + n * 3.0);
      h = n * 0.6 + g * 0.5;
      amp = 0.025;
      alb *= 0.86 + 0.16 * n + 0.1 * g * dfade;
    } else if (KIS(6.0)) {
      // stone steps and paving: chipped edges and grit
      vec2 c = aCell(uv * 2.3);
      float chip = (1.0 - smoothstep(0.03, 0.16 + px * 3.0, c.y - c.x)) * mix(0.3, 1.0, dfade);
      float g = aN(uv * 15.0);
      h = c.x * 0.25 - chip * 0.7 + g * 0.3;
      amp = 0.035;
      alb = mix(vec3(lum), alb, 0.55) * (0.88 + 0.16 * g * dfade) * (1.0 - chip * 0.25);
    } else if (KIS(3.0)) {
      // wood: grain lines and plank seams (planks run horizontally on walls, along x on floors)
      float across = top ? vWp.z : vWp.y;
      float along = top ? vWp.x : side;
      float g = aN(vec2(along * 0.7, across * 22.0));
      float seam = 1.0 - smoothstep(0.0, 0.05, abs(fract(across * 3.4) - 0.5) * 2.0 - 0.9);
      h = g * 0.5 - seam * 0.6;
      amp = 0.012;
      alb *= (0.86 + 0.22 * g) * (1.0 - seam * 0.3);
    } else if (KIS(9.0)) {
      // bark: rough vertical grooves
      float g = aN(vec2(side * 11.0, vWp.y * 1.3));
      h = smoothstep(0.25, 0.75, g);
      amp = 0.03;
      alb = mix(alb, vec3(0.16, 0.11, 0.075), 0.35) * (0.72 + 0.36 * h);
    } else if (KIS(10.0)) {
      // roof tiles: rows down the slope, each tile's lower edge standing proud
      float r = fract(vWp.y * 6.5 + aN(vec2(side * 0.5, 0.0)) * 0.2);
      float col = step(0.5, fract(side * 3.2 + floor(vWp.y * 6.5) * 0.5));
      h = r * 0.8 + col * 0.15;
      amp = 0.012;
      alb *= (0.8 + 0.22 * r) * (0.95 + 0.08 * aH(floor(vec2(side * 3.2, vWp.y * 6.5))));
    } else if (KIS(4.0)) {
      // tree leaves: deep, saturated greens with leaf clumps in the relief
      float n = aN(vWp.xz * 2.4 + vWp.y * 1.9);
      h = n;
      amp = 0.05;
      float cdark = uCanopyDark;
  #ifdef ART_CARDS
      cdark = 0.0;
  #endif
      alb = mix(vec3(lum), alb, 1.3) * (0.58 + 0.34 * n) * mix(1.0, 0.68, cdark);
    } else if (KIS(5.0)) {
      alb = mix(vec3(lum), alb, 1.15) * 0.82;
    } else if (KIS(0.0) || KIS(11.0) || KIS(15.0)) {
      // plaster, paint, cloth: a faint unevenness
      h = aN(uv * 6.0);
      amp = 0.004;
    }
    vec3 nTex = normal;
#if defined(ART_TEX) && !defined(USE_MAP) && !defined(USE_SKINNING)
${ART_TEX_GLSL}
#endif
    diffuseColor.rgb = max(alb, 0.0);
    normal = normalize(mix(normal, nTex, gTexOn));
    // derivatives outside any branch (the kind can change inside a pixel quad)
    float fade = dfade * (1.0 - 0.8 * gTexOn);
    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
    float det = dot(sx, r1) * faceDirection;
    vec2 dh = vec2(dFdx(h), dFdy(h)) * amp * fade;
    normal = normalize(max(abs(det), 1e-10) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
  }
#endif
`;
// contact AO from the height field (and the player's soft contact shade), the sky light tinted per mood,
// and a sky-coloured fresnel rim so edges read
const ART_AO = /* glsl */ `
{
  float ao = 1.0;
#ifndef ART_WATER
  vec4 gs = aGround(vWp.xz + wN.xz * 0.35);
  float hh = vWp.y - gs.r * uGStep;
  float cliffy = (KIS(2.0) || KIS(14.0)) ? 1.0 : 0.0;
  float range = mix(0.6, 1.4, cliffy);
  ao -= 0.34 * (1.0 - smoothstep(0.0, range, hh)) * smoothstep(-0.6, -0.05, hh) * (1.0 - gs.b) * (1.0 - smoothstep(0.55, 0.85, wN.y));
  ao *= mix(1.0, gs.g, smoothstep(0.45, 0.8, wN.y) * (1.0 - smoothstep(0.08, 0.4, abs(hh))));
  float pd = length(vWp.xz - uPlayer.xz);
  ao *= 1.0 - uPlayer.w * (1.0 - smoothstep(0.1, 0.5, pd)) * (1.0 - smoothstep(0.05, 0.4, abs(vWp.y - uPlayer.y))) * smoothstep(0.3, 0.7, wN.y);
  // the island's underside fades dark toward the cloud sea
  ao *= mix(1.0, mix(0.55, 1.0, smoothstep(-9.0, 0.4, vWp.y)), cliffy);
#endif
  // texture AO and the baked per-vertex cavity term darken the sky light fully, the sun a little (micro-shadows)
  float aoS = gTexAO * gVAO;
  reflectedLight.indirectDiffuse *= ao * aoS * uEnvTint;
  reflectedLight.indirectSpecular *= ao * aoS * uEnvTint;
  reflectedLight.directDiffuse *= mix(1.0, ao, 0.5) * mix(1.0, aoS, 0.35);
  reflectedLight.directSpecular *= mix(1.0, ao, 0.5) * mix(1.0, aoS, 0.5);
#ifndef ART_LOW
  vec3 vd = normalize(vWp - cameraPosition);
  float rimF = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
  reflectedLight.indirectSpecular += aHazeCol(reflect(vd, wN)) * uEnvTint * pow(rimF, 4.0) * 0.16 * ao;
#endif
}
`;
// water foam, then atmospheric perspective: distance haze (denser low down), warm toward the sun, and the
// cloud sea's mist below the island; all in linear light before tone mapping
const ART_HAZE = /* glsl */ `
{
#ifdef ART_WATER
  {
    float rimW = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
    float fres = pow(rimW, 4.0);
  #ifdef ART_FALL
    float wv = smoothstep(0.55, 0.95, fract(vWp.y * 1.4 + uWind * 1.6 + sin(vWp.x * 5.0) * 0.2));
  #else
    float shore = aGround(vWp.xz).a;
    float fn = aN(vWp.xz * 3.2 + vec2(uWind * 0.35, -uWind * 0.2));
    // still water: only a thin, faint line of bubbles at the shore
    float wv = smoothstep(0.3, 0.6, shore + (fn - 0.5) * 0.3) * 0.22;
  #endif
  #if !defined(ART_FALL)
    {
      // fresnel (Schlick, water F0 0.02) toward the planar reflection of the sky and the island (high tier)
      vec3 V = normalize(cameraPosition - vWp);
      float F = 0.02 + 0.98 * pow(1.0 - saturate(dot(gWaterN, V)), 5.0);
    #ifdef ART_REFL
      vec4 rc = uReflM * vec4(vWp, 1.0);
      vec2 ruv = rc.xy / max(rc.w, 1e-4) + gWaterN.xz * 0.05;
      vec3 rcol = texture2D(uRefl, ruv).rgb;
      outgoingLight = mix(outgoingLight, rcol, clamp(F * 1.1, 0.0, 1.0) * uReflOn);
      diffuseColor.a = mix(diffuseColor.a, 1.0, F * uReflOn);
    #endif
    }
  #endif
    outgoingLight = mix(outgoingLight, uFoam, wv * 0.75);
    diffuseColor.a = mix(diffuseColor.a, 1.0, fres * 0.5 + wv * 0.7);
  }
#endif
  vec3 rd = vWp - cameraPosition;
  float d = length(rd);
  rd /= max(d, 1e-4);
  float f = 1.0 - exp(-max(d - uFog.x, 0.0) * uFog.y);
  f *= mix(0.55, 1.0, exp(-max(vWp.y - uFogH.x, 0.0) * uFogH.y)) * uFog.z;
  float low = (1.0 - smoothstep(-12.0, 0.3, vWp.y)) * smoothstep(5.0, 28.0, d) * uFog.w;
  f = 1.0 - (1.0 - f) * (1.0 - 0.78 * low);
  outgoingLight = mix(outgoingLight, mix(aHazeCol(rd), uFogLow, low), f);
}
#include <opaque_fragment>
`;
const ART_GRADE_FS = /* glsl */ `
#ifdef ART_GRADE
gl_FragColor.rgb = aGrade(gl_FragColor.rgb);
#endif
`;

/**
 * Sun shafts (high tier): the bright sky round the sun, blurred radially toward the sun's place on screen at
 * half resolution, so light streams past trees, roofs and the island's edge; added onto the HDR frame.
 */
class SunShaftPass extends Pass {
  constructor() {
    super();
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.sun = new THREE.Vector2(0.5, 0.5);
    this.color = new THREE.Color(1, 0.85, 0.6);
    this.strength = 0;
    const vs = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
    this.rays = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, uSun: { value: this.sun }, uAspect: { value: 1 } },
        vertexShader: vs,
        fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
void main(){
  vec2 delta = (uSun - vUv) * (0.92 / 26.0);
  vec2 uv = vUv; float w = 1.0; vec3 acc = vec3(0.0);
  for (int i = 0; i < 26; i++) {
    uv += delta;
    vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
    vec3 c = texture2D(tDiffuse, uv).rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    acc += c * smoothstep(1.1, 2.6, l) * w * inside.x * inside.y;
    w *= 0.95;
  }
  vec2 dd = (vUv - uSun) * vec2(uAspect, 1.0);
  gl_FragColor = vec4(acc * (1.0 / 26.0) / (1.0 + dot(dd, dd) * 3.0), 1.0);
}`,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.comp = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, tRays: { value: this.rt.texture }, uStrength: { value: 0 }, uCol: { value: this.color } },
        vertexShader: vs,
        fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse; uniform sampler2D tRays; uniform float uStrength; uniform vec3 uCol; varying vec2 vUv;
void main(){ vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = vec4(c.rgb + texture2D(tRays, vUv).rgb * uCol * uStrength, c.a); }`,
        depthTest: false,
        depthWrite: false,
      }),
    );
  }
  setSize(w, h) {
    this.rt.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.rays.material.uniforms.uAspect.value = w / Math.max(1, h);
  }
  render(renderer, writeBuffer, readBuffer) {
    // nothing to add (sun behind the camera, or night): leave the frame as it is
    this.needsSwap = this.strength > 0.002;
    if (!this.needsSwap) return;
    this.rays.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.rt);
    this.rays.render(renderer);
    this.comp.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.comp.material.uniforms.uStrength.value = this.strength;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.comp.render(renderer);
  }
  dispose() {
    this.rt.dispose();
    this.rays.dispose();
    this.comp.dispose();
    this.rays.material.dispose();
    this.comp.material.dispose();
  }
}

/**
 * The scene pass of the high tier: renders the scene into its own HDR target (multisampled where allowed),
 * then copies it into the composer's write buffer with every pixel made finite and capped. Some laptop GPUs
 * make a few NaN or infinite pixels from very bright specular highlights in the half-float buffer; the shaft
 * and bloom blurs would spread each one into a black block. The copy also applies, at no extra full-screen pass:
 *   - ambient occlusion: three's GTAO at half resolution from the scene's own depth (normals rebuilt from it,
 *     no second scene render), poisson-denoised, multiplied in before shafts and bloom;
 *   - auto exposure: a 64x64 log-luminance copy (centre weighted), averaged by its mipmaps, eased over ~1.5 s
 *     into a 1x1 target (no read back to the CPU), so the view opens up in shade and stops down toward the sky.
 */
class ScenePass extends Pass {
  constructor(scene, camera, samples, { ao = false, autoExposure = false } = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });
    this.rt.texture.name = 'scene';
    const vs = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
    this.gtao = null;
    if (ao) {
      this.rt.depthTexture = new THREE.DepthTexture(1, 1);
      this.rt.depthTexture.type = THREE.UnsignedIntType;
      // (three r174 needs its own normal target made first, then the scene's depth swapped in; it stays 1x1)
      this.gtao = new GTAOPass(scene, camera, 1, 1, undefined, { radius: 0.55, distanceExponent: 1.6, thickness: 1.4, scale: 1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
      this.gtao.setGBuffer(this.rt.depthTexture);
      this.gtao.normalRenderTarget.setSize = () => {};
      this.gtao.output = GTAOPass.OUTPUT.Off;
      this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    }
    this.lum = null;
    if (autoExposure) {
      this.lum = new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
      this.adapt = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
      this.adaptI = 0;
      this.fresh = true;
      this.lumQuad = new FullScreenQuad(
        new THREE.ShaderMaterial({
          uniforms: { tDiffuse: { value: this.rt.texture } },
          vertexShader: vs,
          fragmentShader: `uniform sampler2D tDiffuse;varying vec2 vUv;
void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;if(any(isnan(c))||any(isinf(c)))c=vec3(0.0);
float l=clamp(dot(c,vec3(0.2126,0.7152,0.0722)),1e-3,64.0);vec2 q=vUv-0.5;float w=exp(-dot(q,q)*5.0);
gl_FragColor=vec4(log2(l)*w,w,0.0,1.0);}`,
          depthTest: false,
          depthWrite: false,
        }),
      );
      this.adaptQuad = new FullScreenQuad(
        new THREE.ShaderMaterial({
          uniforms: { tLum: { value: this.lum.texture }, tPrev: { value: null }, uRate: { value: 1 } },
          vertexShader: vs,
          fragmentShader: `uniform sampler2D tLum;uniform sampler2D tPrev;uniform float uRate;varying vec2 vUv;
void main(){vec4 a=textureLod(tLum,vec2(0.5),6.0);float l=exp2(a.x/max(a.y,1e-4));float p=texture2D(tPrev,vec2(0.5)).r;
if(!(p>0.0)||p>1e4)p=l;gl_FragColor=vec4(mix(p,l,uRate),0.0,0.0,1.0);}`,
          depthTest: false,
          depthWrite: false,
        }),
      );
    }
    this.aoAmount = { value: ao ? 0.9 : 0 };
    this.exposureOn = { value: autoExposure ? 1 : 0 };
    // the log-average scene luminance the exposure is set for (a sunlit view from the spawn), and its limits
    this.key = { value: 0.18 };
    this.copy = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: this.rt.texture },
          tAO: { value: this.gtao ? this.gtao.pdRenderTarget.texture : null },
          tAdapt: { value: null },
          uAO: this.aoAmount,
          uExpOn: this.exposureOn,
          uKey: this.key,
        },
        vertexShader: vs,
        fragmentShader: `uniform sampler2D tDiffuse;uniform sampler2D tAO;uniform sampler2D tAdapt;uniform float uAO;uniform float uExpOn;uniform float uKey;varying vec2 vUv;
void main(){vec4 c=texture2D(tDiffuse,vUv);
if(any(isnan(c))||any(isinf(c))) c=vec4(0.0,0.0,0.0,1.0);
if(uAO>0.0){float ao=texture2D(tAO,vUv).r;c.rgb*=mix(1.0,clamp(ao,0.0,1.0),uAO);}
if(uExpOn>0.0){float a=texture2D(tAdapt,vec2(0.5)).r;float e=(a>0.0&&a<1e4)?clamp(pow(uKey/a,0.5),0.78,1.55):1.0;c.rgb*=e;}
gl_FragColor=vec4(clamp(c.rgb,0.0,48.0),clamp(c.a,0.0,1.0));}`,
        depthTest: false,
        depthWrite: false,
      }),
    );
  }
  setSize(w, h) {
    this.rt.setSize(w, h);
    this.gtao?.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
  }
  render(renderer, writeBuffer, readBuffer, deltaTime) {
    renderer.setRenderTarget(this.rt);
    renderer.render(this.scene, this.camera);
    if (this.gtao && this.aoAmount.value > 0) this.gtao.render(renderer, null, null);
    if (this.lum) {
      renderer.setRenderTarget(this.lum);
      this.lumQuad.render(renderer);
      const prev = this.adapt[this.adaptI];
      const next = this.adapt[1 - this.adaptI];
      this.adaptQuad.material.uniforms.tPrev.value = prev.texture;
      const dt = Number.isFinite(deltaTime) ? Math.min(deltaTime, 0.25) : 0.016;
      this.adaptQuad.material.uniforms.uRate.value = this.fresh ? 1 : 1 - Math.exp(-dt / 1.5);
      if (this.fresh) {
        // first frame: start from this view's own level
        this.adaptQuad.material.uniforms.tPrev.value = null;
        this.fresh = false;
      }
      renderer.setRenderTarget(next);
      this.adaptQuad.render(renderer);
      this.adaptI = 1 - this.adaptI;
      this.copy.material.uniforms.tAdapt.value = next.texture;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.copy.render(renderer);
  }
  dispose() {
    this.rt.depthTexture?.dispose();
    this.rt.dispose();
    this.gtao?.dispose();
    if (this.lum) {
      this.lum.dispose();
      for (const t of this.adapt) t.dispose();
      this.lumQuad.material.dispose();
      this.lumQuad.dispose();
      this.adaptQuad.material.dispose();
      this.adaptQuad.dispose();
    }
    this.copy.material.dispose();
    this.copy.dispose();
  }
}


/**
 * Per-vertex cavity / sky occlusion for the baked buckets (all tiers that draw the art shader): every surface
 * is splatted into a 0.5 m occupancy grid, then from each vertex 5 short rays (the normal and four at 55 degrees
 * round it) step out to 0.55, 1.2 and 2.4 m; near hits weigh more. Written into aRM.z (1 = open). Crevices,
 * eaves, the foot of walls and the ground under canopies darken; open faces stay at 1. Tens of milliseconds
 * for the whole island (typed arrays, no allocation per vertex).
 */
function bakeVertexAO(lists, skipKinds) {
  const CELL = 0.5;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const g of lists) {
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
  }
  if (!(x1 > x0)) return 0;
  // only the island itself (far backdrops and the cloud sea would blow up the grid)
  x0 = Math.max(x0, -34);
  z0 = Math.max(z0, -34);
  y0 = Math.max(y0, -16);
  x1 = Math.min(x1, 34);
  z1 = Math.min(z1, 34);
  y1 = Math.min(y1, 18);
  const nx = Math.ceil((x1 - x0) / CELL) + 2, ny = Math.ceil((y1 - y0) / CELL) + 2, nz = Math.ceil((z1 - z0) / CELL) + 2;
  if (nx * ny * nz > 6e6) return 0;
  const occ = new Uint8Array(nx * ny * nz);
  const ic = 1 / CELL;
  const mark = (x, y, z) => {
    const ix = Math.floor((x - x0) * ic), iy = Math.floor((y - y0) * ic), iz = Math.floor((z - z0) * ic);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) return;
    occ[(iy * nz + iz) * nx + ix] = 1;
  };
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const g of lists) {
    const kind = Math.round(g.attributes.aKind.array[0]);
    if (skipKinds.has(kind)) continue;
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 9) {
      const ax = p[i], ay = p[i + 1], az = p[i + 2];
      const ux = p[i + 3] - ax, uy = p[i + 4] - ay, uz = p[i + 5] - az;
      const vx = p[i + 6] - ax, vy = p[i + 7] - ay, vz = p[i + 8] - az;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      const area = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
      mark(ax, ay, az);
      mark(ax + ux, ay + uy, az + uz);
      mark(ax + vx, ay + vy, az + vz);
      const n = Math.min(400, Math.floor(area / (CELL * CELL * 0.35)));
      for (let k = 0; k < n; k++) {
        let a = rnd(), b = rnd();
        if (a + b > 1) {
          a = 1 - a;
          b = 1 - b;
        }
        mark(ax + ux * a + vx * b, ay + uy * a + vy * b, az + uz * a + vz * b);
      }
    }
  }
  const STEPS = [0.55, 1.2, 2.4];
  const W = [1, 0.7, 0.45];
  const C55 = Math.cos(0.96), S55 = Math.sin(0.96);
  const ca = [], sa = [];
  for (let k = 0; k < 4; k++) {
    ca.push(Math.cos((k / 4) * Math.PI * 2 + 0.4));
    sa.push(Math.sin((k / 4) * Math.PI * 2 + 0.4));
  }
  const hit = (x, y, z) => {
    const ix = Math.floor((x - x0) * ic), iy = Math.floor((y - y0) * ic), iz = Math.floor((z - z0) * ic);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= nx || iy >= ny || iz >= nz) return 0;
    return occ[(iy * nz + iz) * nx + ix];
  };
  let count = 0;
  for (const g of lists) {
    const p = g.attributes.position.array;
    const nr = g.attributes.normal.array;
    const rm = g.attributes.aRM.array;
    for (let v = 0, o = 0; o < p.length; v++, o += 3) {
      let mx = nr[o], my = nr[o + 1], mz = nr[o + 2];
      const ml = Math.hypot(mx, my, mz) || 1;
      mx /= ml;
      my /= ml;
      mz /= ml;
      // a tangent basis round the normal
      let tx, ty, tz;
      if (Math.abs(my) < 0.9) {
        tx = -mz;
        ty = 0;
        tz = mx;
      } else {
        tx = 0;
        ty = mz;
        tz = -my;
      }
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      const bx = my * tz - mz * ty, by = mz * tx - mx * tz, bz = mx * ty - my * tx;
      const sx = p[o] + mx * 0.45, sy = p[o + 1] + my * 0.45, sz = p[o + 2] + mz * 0.45;
      let o7 = 0;
      for (let d = 0; d < 5; d++) {
        let dx, dy, dz;
        if (d === 0) {
          dx = mx;
          dy = my;
          dz = mz;
        } else {
          const c = ca[d - 1], s = sa[d - 1];
          dx = mx * C55 + (tx * c + bx * s) * S55;
          dy = my * C55 + (ty * c + by * s) * S55;
          dz = mz * C55 + (tz * c + bz * s) * S55;
        }
        for (let k = 0; k < 3; k++) {
          if (hit(sx + dx * STEPS[k], sy + dy * STEPS[k], sz + dz * STEPS[k])) {
            o7 += W[k];
            break;
          }
        }
      }
      rm[v * 3 + 2] = Math.max(0.4, 1 - 0.62 * (o7 / 5));
      count++;
    }
    g.attributes.aRM.needsUpdate = true;
  }
  return count;
}

/** Distance from (px, pz) to the segment a-b, and how far along it (0..1). */
function segDist(px, pz, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - a.x - t * dx, pz - a.z - t * dz);
}
function lineDist(px, pz, pts) {
  let d = Infinity;
  for (let i = 0; i + 1 < (pts?.length || 0); i++) d = Math.min(d, segDist(px, pz, pts[i], pts[i + 1]));
  return d;
}
/** Where paths cross the stream or the outlet: little bridges (wood underfoot). */
function findBridges() {
  if (Array.isArray(layout.BRIDGES)) return layout.BRIDGES;
  const out = [];
  const water = [layout.WATER?.stream, layout.WATER?.outlet].filter(Boolean);
  for (const path of layout.PATHS || []) {
    const P = path.points;
    for (let i = 0; i + 1 < P.length; i++)
      for (const W of water)
        for (let j = 0; j + 1 < W.length; j++) {
          const a = P[i];
          const b = P[i + 1];
          const c = W[j];
          const d = W[j + 1];
          const den = (b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x);
          if (Math.abs(den) < 1e-9) continue;
          const t = ((c.x - a.x) * (d.z - c.z) - (c.z - a.z) * (d.x - c.x)) / den;
          const u = ((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / den;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1)
            out.push({ x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z), r: path.width / 2 + 0.7 });
        }
  }
  return out;
}
const BRIDGES = findBridges();
/** What the feet stand on at (x, z) (for footstep sounds and dust): stone, wood, water, dirt or grass. */
export function surfaceAt(x, z, y = Number.NaN) {
  for (const s of layout.STAIRS || []) if (segDist(x, z, s.a, s.b) < s.width / 2) return 'stone';
  const pc = layout.PLAZA_CENTER;
  if (pc && Math.hypot(x - pc.x, z - pc.z) < (layout.PLAZA_RADIUS || 0) && !(Math.abs(y - (pc.y ?? y)) > 0.8)) return 'stone';
  for (const b of BRIDGES) if (Math.hypot(x - b.x, z - b.z) < b.r) return 'wood';
  const W = layout.WATER;
  if (W) {
    if (W.pond && Math.hypot(x - W.pond.x, z - W.pond.z) < W.pond.r) return 'water';
    if (W.spring && Math.hypot(x - W.spring.x, z - W.spring.z) < W.spring.r) return 'water';
    if (lineDist(x, z, W.stream) < 0.42 || lineDist(x, z, W.outlet) < 0.5) return 'water';
  }
  for (const p of layout.PATHS || []) if (lineDist(x, z, p.points) < p.width / 2) return 'dirt';
  return 'grass';
}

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

/** Ground cell size (m) the baked buckets are cut into, and the smallest bucket worth cutting (triangles). */
const CHUNK_CELL = 12;
const CHUNK_MIN_TRIS = 12000;
/**
 * Cut a non-indexed geometry into square cells of `cell` metres on the ground (x, z) by each triangle's centre.
 * Every triangle keeps its exact vertices, so the cells meet without seams. Returns the new geometries.
 */
function splitCells(geo, cell) {
  const pos = geo.attributes.position.array;
  const tris = pos.length / 9;
  const cellOf = new Int32Array(tris);
  const ids = new Map();
  const counts = [];
  for (let t = 0; t < tris; t++) {
    const o = t * 9;
    const cx = (pos[o] + pos[o + 3] + pos[o + 6]) / 3;
    const cz = (pos[o + 2] + pos[o + 5] + pos[o + 8]) / 3;
    const k = (Math.floor(cx / cell) + 512) * 1024 + (Math.floor(cz / cell) + 512);
    let c = ids.get(k);
    if (c === undefined) {
      c = counts.length;
      ids.set(k, c);
      counts.push(0);
    }
    cellOf[t] = c;
    counts[c]++;
  }
  const out = counts.map(() => new THREE.BufferGeometry());
  const cur = new Int32Array(counts.length);
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.attributes[name];
    const src = a.array;
    const w = 3 * a.itemSize;
    const dst = counts.map((n, c) => {
      const arr = new src.constructor(n * w);
      out[c].setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize, a.normalized));
      return arr;
    });
    cur.fill(0);
    for (let t = 0; t < tris; t++) {
      const c = cellOf[t];
      const d = dst[c];
      const o = cur[c] * w;
      const s0 = t * w;
      for (let k = 0; k < w; k++) d[o + k] = src[s0 + k];
      cur[c]++;
    }
  }
  return out;
}

/**
 * Weld equal positions (to `q` metres) of a non-indexed position array: the unique positions and an index.
 * A typed-array hash table, so a few hundred thousand vertices take tens of milliseconds even on phones.
 */
function weldPositions(pos, q = 1e-4) {
  const n = pos.length / 3;
  let cap = 1;
  while (cap < n * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const qx = new Int32Array(n);
  const qy = new Int32Array(n);
  const qz = new Int32Array(n);
  const index = new Uint32Array(n);
  const out = new Float32Array(n * 3);
  const inv = 1 / q;
  let m = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.round(pos[i * 3] * inv);
    const y = Math.round(pos[i * 3 + 1] * inv);
    const z = Math.round(pos[i * 3 + 2] * inv);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (cap - 1);
    for (;;) {
      const e = table[h];
      if (e < 0) {
        table[h] = m;
        qx[m] = x;
        qy[m] = y;
        qz[m] = z;
        out[m * 3] = pos[i * 3];
        out[m * 3 + 1] = pos[i * 3 + 1];
        out[m * 3 + 2] = pos[i * 3 + 2];
        index[i] = m++;
        break;
      }
      if (qx[e] === x && qy[e] === y && qz[e] === z) {
        index[i] = e;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  return { position: out.slice(0, m * 3), index: m <= 65535 ? Uint16Array.from(index) : index };
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {HTMLElement} o.root           element watched for visibility (rendering pauses off screen)
 * @param {HTMLElement} o.overlay        element for the touch joystick and the name labels
 * @param {{maxPixelRatio:number, shadows:boolean, antialias:boolean, bloom:boolean, outlines:boolean, lowRes:boolean, art?:'high'|'mid'|'low', shadowMapSize?:number}} o.quality
 * @param {boolean} o.reducedMotion
 * @param {Record<string,string>} o.labels   id -> label text (project names, skill group names, about/experience/contact)
 * @param {(item: {id:string}|null) => void} o.onNear
 * @param {(id: string) => void} o.onOpen
 * @param {(fraction: number) => void} o.onProgress
 * @param {() => void} o.onReady
 * @param {() => void} [o.onPlay] the player touched the joystick before play mode was on
 */
export function initVillage({ canvas, root, overlay, quality, reducedMotion, labels, onNear, onOpen, onProgress, onReady, onPlay }) {
  /** load timeline (ms since page start), for ?debug */
  const marks = { start: performance.now() };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance' });
  // art level from the device tier: 'high' (2048 soft shadows, bloom, sun shafts, post-pass grade and vignette,
  // 2 detail octaves), 'mid' (phones: one 1024 shadow map round the player, no full-screen passes, one detail
  // evaluation per pixel, glow sprites instead of bloom, the grade inside the materials), 'low' (forced 3D on
  // weak devices: no shadows, no environment map, no surface detail)
  const art = quality.art || (quality.bloom ? 'high' : quality.outlines ? 'mid' : 'low');
  // no stylised colour grade any more (realistic look): the camera's response is the tone mapper alone
  const postGrade = true;
  const search0 = typeof location !== 'undefined' ? location.search : '';
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // ACES filmic: a film-like shoulder for the bright sky and sunlit walls, with a photographic contrast
  renderer.toneMapping = /[?&]tm=agx\b/.test(search0) ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = quality.shadows;
  // high: contact-hardening soft shadows (the PCF branch is replaced in the world's materials, see pcssChunk);
  // phones: PCF with a wider kernel (shadow.radius)
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const pcss = art === 'high' && quality.shadows && !/[?&]pcss=off\b/.test(search0) && Boolean(pcssChunk());
  // the loop decides when the sun's shadow map is redrawn (every frame while things move; see shadowFrame)
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);

  const disposables = [];
  // ------------------------------------------------------------ sky, light, sea
  const skyU = {
    uZen: { value: MOOD.dayZen.clone() },
    uHor: { value: MOOD.dayHor.clone() },
    uSunHaze: { value: MOOD.daySunHaze.clone() },
    uSunW: { value: SUN_DIR.clone() },
    uSunCol: { value: MOOD.sun.clone() },
    uDisc: { value: 1 },
    uGroundCol: { value: MOOD.dayGround.clone() },
    cloud: { value: 1 },
    time: { value: 0 },
  };
  // Physically based sky: the Preetham scattering model (three's Sky shader) lit by the true sun of the Jakarta
  // clock, toned into this scene's light levels (uSkyPow, uSkyGain), with a soft high cloud layer and the night
  // sky blended in (uNight). The same shader (env variant, no clouds, a bounce from the cloud sea below the
  // horizon) is rendered into the image-based light (PMREM) whenever the sun has moved noticeably.
  const SKY_P = { turbidity: 2.4, rayleigh: 1.5, mieCoefficient: 0.003, mieDirectionalG: 0.82 };
  const physU = {
    turbidity: { value: SKY_P.turbidity },
    rayleigh: { value: SKY_P.rayleigh },
    mieCoefficient: { value: SKY_P.mieCoefficient },
    mieDirectionalG: { value: SKY_P.mieDirectionalG },
    sunPosition: { value: SUN_DIR.clone() },
    up: { value: new THREE.Vector3(0, 1, 0) },
    uSkyGain: { value: SKY_GAIN },
    uSkyPow: { value: SKY_POW },
    uNight: { value: 0 },
  };
  const skyMatFor = (env) => {
    const sh = Sky.SkyShader;
    let fs = sh.fragmentShader
      .replace('varying vec3 vWorldPosition;', `varying vec3 vWorldPosition;\nuniform vec3 uZen;uniform vec3 uHor;uniform vec3 uSunHaze;uniform vec3 uSunW;uniform vec3 uSunCol;uniform float uDisc;\nuniform vec3 uGroundCol;uniform float cloud;uniform float time;uniform float uSkyGain;uniform float uSkyPow;uniform float uNight;\n${HAZE_GLSL}\nfloat hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}\nfloat vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hs(i),hs(i+vec2(1,0)),f.x),mix(hs(i+vec2(0,1)),hs(i+vec2(1,1)),f.x),f.y);}`)
      .replace('vec3 direction = normalize( vWorldPosition - cameraPosition );', 'vec3 direction = normalize( vWorldPosition );')
      .replace('L0 += ( vSunE * 19000.0 * Fex ) * sundisk;', '')
      .replace(
        'gl_FragColor = vec4( retColor, 1.0 );',
        [
          'vec3 c = pow( max( retColor, vec3( 0.0 ) ), vec3( uSkyPow ) ) * uSkyGain;',
          'float h = direction.y; float s = max( cosTheta, 0.0 );',
          // the night sky: deep blue zenith over a faint horizon (the moon's glow and the stars come from atmos / vfx)
          'vec3 nc = mix( uHor, uZen, pow( smoothstep( -0.02, 0.75, h ), 0.7 ) );',
          'c = mix( c, nc, uNight );',
          env
            ? 'c = mix( c, uGroundCol * 1.3 + uHor * 0.08, smoothstep( 0.0, -0.22, h ) ); c += uSunCol * pow( s, 48.0 ) * 1.2 * uDisc;'
            : [
                'c += uSunCol * ( smoothstep( 0.99955, 0.99975, s ) * 28.0 + pow( s, 350.0 ) * 2.0 ) * uDisc;',
                'if ( h > 0.0 && cloud > 0.01 ) { vec2 uv = direction.xz / ( h + 0.14 ) * 1.1 + vec2( time * 0.006, 0.0 );',
                '  float n = vn( uv ) * 0.55 + vn( uv * 2.07 + 3.1 ) * 0.3 + vn( uv * 4.3 ) * 0.15;',
                '  float m = smoothstep( 0.52, 0.8, n ) * smoothstep( 0.02, 0.3, h );',
                '  vec3 cc = mix( uHor * 1.05, uSunCol * 0.9 + uHor * 0.5, pow( s, 3.0 ) * 0.8 + 0.2 ) * ( 0.85 + 0.3 * n );',
                '  c = mix( c, cc, m * cloud * 0.7 ); }',
              ].join('\n'),
          'if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 );',
          'gl_FragColor = vec4( min( c, vec3( 40.0 ) ), 1.0 );',
        ].join('\n'),
      );
    return new THREE.ShaderMaterial({
      name: env ? 'sky-env' : 'sky',
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { ...physU, ...skyU },
      vertexShader: sh.vertexShader.replace('vWorldPosition = worldPosition.xyz;', 'vWorldPosition = position;'),
      fragmentShader: fs,
    });
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), skyMatFor(false));
  sky.name = 'sky';
  sky.frustumCulled = false;
  // drawn after every other opaque thing: only the pixels nothing covers run the sky shader
  sky.renderOrder = 10;
  scene.add(sky);
  disposables.push(sky.geometry, sky.material);
  // three's fog, for the other modules' materials (the haze of this module's materials is in their shaders)
  scene.fog = new THREE.Fog(MOOD.dayHor.clone(), 40, 160);

  // Image-based light: the sky rendered into a pre-filtered environment (PMREM), remade at runtime when the sun
  // has moved or the mood has changed noticeably (at most every few seconds; 64 px faces on phones, 128 on
  // desktops). The materials that light from it are listed in envMats; each remake swaps their map.
  let envTex = null;
  const envMats = new Set();
  const env = (() => {
    if (art === 'low') return null;
    try {
      const envScene = new THREE.Scene();
      const envMesh = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMatFor(true));
      envScene.add(envMesh);
      const pmrem = new THREE.PMREMGenerator(renderer);
      const size = art === 'high' ? 128 : 64;
      let rt = null;
      const key = new THREE.Vector4(9, 9, 9, 9);
      let at = -1e9;
      const api = {
        /** Remake the environment if the sun moved > ~1.5 degrees or the mood moved (or `force`). */
        update(now, sunDir, moodKey, force = false) {
          const moved = key.x * sunDir.x + key.y * sunDir.y + key.z * sunDir.z < 0.99966 || Math.abs(key.w - moodKey) > 0.02;
          if (!force && (!moved || now - at < 2500)) return false;
          at = now;
          key.set(sunDir.x, sunDir.y, sunDir.z, moodKey);
          const next = pmrem.fromScene(envScene, 0, 0.1, 100, { size });
          next.texture.name = 'sky-env';
          const old = rt;
          rt = next;
          envTex = rt.texture;
          scene.environment = envTex;
          for (const m of envMats) m.envMap = envTex;
          old?.dispose();
          return true;
        },
        get texture() {
          return rt?.texture ?? null;
        },
        dispose() {
          rt?.dispose();
          pmrem.dispose();
          envMesh.geometry.dispose();
          envMesh.material.dispose();
        },
      };
      api.update(0, SUN_DIR, 0, true);
      disposables.push(api);
      return api;
    } catch (err) {
      console.warn('[village] environment map:', err);
      envTex = null;
      return null;
    }
  })();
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

  // sky fill: the environment map on mid and high; a hemisphere light only where there is none
  const hemi = new THREE.HemisphereLight(MOOD.dayHemi.clone(), MOOD.dayGround.clone(), 1.0);
  if (!envTex) scene.add(hemi);
  const sun = new THREE.DirectionalLight(MOOD.sun.clone(), 3.2);
  const SUN_DIST = 45;
  sun.position.copy(SUN_DIR).multiplyScalar(SUN_DIST);
  sun.castShadow = quality.shadows;
  // high: 2048 soft shadows over a 40 m box; phones: one 1024 map over a 24 m box; both follow the player
  const shadowHalf = art === 'high' ? 20 : 12;
  const shadowRes = quality.shadowMapSize || (art === 'high' ? 2048 : 1024);
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  Object.assign(sun.shadow.camera, { left: -shadowHalf, right: shadowHalf, top: shadowHalf, bottom: -shadowHalf, near: 1, far: SUN_DIST + 40 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = art === 'high' ? 0.03 : 0.045;
  // phones: a wider PCF kernel (softer edges, same 17 taps); high: radius 1 marks the near map for pcssChunk
  sun.shadow.radius = art === 'high' ? 1 : 1.7;
  scene.add(sun);
  scene.add(sun.target);
  // High tier, second cascade: a coarse 1024 map over the whole island from a second, black light, redrawn only
  // when the sun turns; the world's materials read it once (FAR_SH_GLSL) past the edge of the near map.
  let sunFar = null;
  let farShadowDirty = true;
  if (quality.shadows && art === 'high' && !/[?&]far=off\b/.test(search0) && pcssChunk()) {
    sunFar = new THREE.DirectionalLight(0x000000, 0);
    sunFar.name = 'sun-far-shadow';
    sunFar.castShadow = true;
    sunFar.shadow.mapSize.set(1024, 1024);
    Object.assign(sunFar.shadow.camera, { left: -FAR_HALF, right: FAR_HALF, top: FAR_HALF, bottom: -FAR_HALF, near: 1, far: SUN_DIST + 40 });
    sunFar.shadow.bias = -0.0008;
    sunFar.shadow.normalBias = 0.08;
    sunFar.shadow.radius = 0; // skipped by the materials' light loop (read once before it)
    sunFar.shadow.autoUpdate = false;
    sunFar.position.copy(SUN_DIR).multiplyScalar(SUN_DIST);
    scene.add(sunFar);
    scene.add(sunFar.target);
  }
  // the shadow camera's axes in world space, for texel snapping and the edge fade; they turn with the light
  // (the sky clock moves the sun a little about once a minute)
  const lightDir = SUN_DIR.clone();
  const shF = SUN_DIR.clone().negate();
  const shR = new THREE.Vector3().crossVectors(shF, new THREE.Vector3(0, 1, 0)).normalize();
  const shU = new THREE.Vector3().crossVectors(shR, shF).normalize();
  const UP = new THREE.Vector3(0, 1, 0);
  /** Point the sun (or moon) light along `dir` (unit, toward the light). */
  function aimLight(dir) {
    if (sunFar && lightDir.angleTo(dir) > 0.004) farShadowDirty = true;
    lightDir.copy(dir);
    shF.copy(dir).negate();
    shR.crossVectors(shF, UP).normalize();
    shU.crossVectors(shR, shF).normalize();
  }
  const shadowC = new THREE.Vector4(0, 0, 0, quality.shadows ? shadowHalf : 1e5);
  let shadowTexel = (shadowHalf * 2) / shadowRes;
  const shTmp = new THREE.Vector3();
  /** Centre the shadow box on (x, y, z), snapped to whole shadow-map texels so the edges don't shimmer. */
  function fitShadow(x, y, z) {
    if (!quality.shadows) return;
    shTmp.set(x, y, z);
    const u = Math.round(shTmp.dot(shR) / shadowTexel) * shadowTexel;
    const v = Math.round(shTmp.dot(shU) / shadowTexel) * shadowTexel;
    const w = shTmp.dot(shF);
    shTmp.copy(shR).multiplyScalar(u).addScaledVector(shU, v).addScaledVector(shF, w);
    sun.target.position.copy(shTmp);
    sun.position.copy(shTmp).addScaledVector(lightDir, SUN_DIST);
    sun.target.updateMatrixWorld();
    shadowC.set(shTmp.x, shTmp.y, shTmp.z, shadowHalf);
  }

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
    const nb = quality.lowRes ? 4 : 7;
    // all wings in one instanced draw (two instances per butterfly) instead of two meshes each
    const wingMat = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    disposables.push(wingMat);
    const wings = new THREE.InstancedMesh(wingGeo, wingMat, nb * 2);
    wings.frustumCulled = false; // they roam; 14 tiny quads cost less than a bounds update
    wings.name = 'butterflies';
    const wc = new THREE.Color();
    for (let i = 0; i < nb; i++) {
      wc.set(colors[i % colors.length]);
      wings.setColorAt(i * 2, wc);
      wings.setColorAt(i * 2 + 1, wc);
      const a = rnd(0, Math.PI * 2);
      const rad = rnd(3.5, 12);
      const home = new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad);
      home.y = groundOr0(home.x, home.z) + rnd(0.6, 1.4);
      bflies.push({ p: home.clone(), ry: 0, home, ph: rnd(0, 6.3), sp: rnd(0.5, 0.9) });
    }
    scene.add(wings);
    const wq = new THREE.Quaternion();
    const wq2 = new THREE.Quaternion();
    const wm = new THREE.Matrix4();
    const wm2 = new THREE.Matrix4();
    const wUp = new THREE.Vector3(0, 1, 0);
    const wScaleL = new THREE.Vector3(1, 1, 1);
    const wScaleR = new THREE.Vector3(-1, 1, 1);
    const wZero = new THREE.Vector3();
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
        wings.visible = night < 0.5;
        if (wings.visible) {
          for (let i = 0; i < bflies.length; i++) {
            const b = bflies[i];
            const k = t * b.sp + b.ph;
            const nx = b.home.x + Math.sin(k * 0.7) * 1.4;
            const nz = b.home.z + Math.sin(k * 0.45) * Math.cos(k * 0.3) * 1.6;
            const ny = b.home.y + Math.sin(k * 2.1) * 0.18;
            b.ry = Math.atan2(nx - b.p.x, nz - b.p.z) - Math.PI / 2;
            b.p.set(nx, ny, nz);
            const flap = Math.sin(t * 18 + b.ph) * 1.1;
            wq.setFromAxisAngle(wUp, b.ry);
            wm.compose(b.p, wq, wScaleL);
            // each wing: the body's transform, then the wing's own flap (and the right one mirrored)
            wq2.setFromAxisAngle(wUp, flap);
            wm2.compose(wZero, wq2, wScaleL);
            wings.setMatrixAt(i * 2, wm2.premultiply(wm));
            wq2.setFromAxisAngle(wUp, -flap);
            wm2.compose(wZero, wq2, wScaleR);
            wings.setMatrixAt(i * 2 + 1, wm2.premultiply(wm));
          }
          wings.instanceMatrix.needsUpdate = true;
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

  const atmosFrom = scene.children.length;
  const atmos = createAtmosphere({ scene, quality, reducedMotion, sun: SUN_POS.clone() });
  // atmos draws its sun / moon glow and its light shafts toward the fixed SUN_POS; the sky clock moves the
  // glow along with the sun each frame and hides the shafts while the sun stands elsewhere
  const atmosGlow = scene.children.slice(atmosFrom).find((o) => o.material?.uniforms?.uMoonHalo && o.material.uniforms.uCenter) || null;
  const atmosShafts = scene.children.slice(atmosFrom).find((o) => o.geometry?.attributes?.aEnd) || null;

  // ------------------------------------------------------------ semi-realistic shading
  const windU = { value: 0 }; // wind time: foliage sways, water flows
  // Physically based (MeshStandardMaterial: GGX specular, image-based light from the sky, real sun shadows)
  // with per-vertex roughness and metalness by material name; the material shaders add surface relief without
  // textures (cracks, grit, grain, tiles, leaf clumps), light through leaves and cloth, contact AO from the
  // height field, a fresnel rim and atmospheric haze. One program per bucket; phones ('mid') get a single
  // noise evaluation or cell lookup per pixel, and the colour grade inside the materials.
  const ground = groundTexture(GROUND);
  disposables.push(ground.tex);
  const texArrays = (() => {
    const p = new THREE.DataArrayTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, 1);
    p.needsUpdate = true;
    const p2 = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    p2.needsUpdate = true;
    disposables.push(p, p2);
    return { placeholder: p, placeholder2d: p2 };
  })();
  const artU = {
    uSunW: skyU.uSunW,
    uHor: skyU.uHor,
    uSunHaze: skyU.uSunHaze,
    uFogLow: { value: MOOD.dayCloud.clone() },
    // near (m), 1/scale (1/m), max, cloud-sea strength
    uFog: { value: new THREE.Vector4(18, 1 / 120, 0.62, 1) },
    // height fog: base height (m), falloff (1/m)
    uFogH: { value: new THREE.Vector2(0, 0.12) },
    uGround: { value: ground.tex },
    uGInfo: { value: ground.info },
    uGStep: { value: ground.step },
    // player feet: x, ground y, z, contact shade strength
    uPlayer: { value: new THREE.Vector4(0, -99, 0, 0) },
    uCloudSh: { value: 0.35 }, // how dark the drifting cloud shadows are
    uEnvTint: { value: envTex ? MOOD.dayEnv.clone() : lin(1, 1, 1) },
    uFoam: { value: MOOD.dayFoam.clone() },
    uShadowC: { value: shadowC },
    uShR: { value: shR },
    uShU: { value: shU },
    // the canopy blobs darken into an inner volume once leaf cards cover them
    uCanopyDark: { value: 0 },
    // triplanar texture sets (see ART_TEX_GLSL and the texture loader): 1x1 placeholders until they arrive
    uTexA: { value: texArrays.placeholder },
    uTexN: { value: texArrays.placeholder },
    uTexO: { value: texArrays.placeholder },
    uSetP: { value: Array.from({ length: 16 }, () => new THREE.Vector4(-1, 0.5, 0, 1)) },
    uSetM: { value: Array.from({ length: 16 }, () => new THREE.Vector4(0.5, 0.5, 0.5, 1)) },
    uTexFade: { value: 0 },
    uOrmOn: { value: 0 },
    // the pond's planar reflection (high tier)
    uRefl: { value: texArrays.placeholder2d },
    uReflM: { value: new THREE.Matrix4() },
    uReflOn: { value: 0 },
  };
  const artDefs = {};
  if (art === 'high') artDefs.ART_HIGH = '';
  if (art === 'low') artDefs.ART_LOW = '';
  if (!postGrade) artDefs.ART_GRADE = '';
  // triplanar textures on mid and high (three projections on high, the dominant one on phones)
  const texOn = art !== 'low' && !/[?&]tex=off\b/.test(search0);
  if (texOn) artDefs.ART_TEX = '';
  if (texOn && art === 'high') artDefs.ART_TRI3 = '';
  if (pcss) {
    artDefs.ART_PCSS = '';
    artDefs.ART_NEARW = `${(art === 'high' ? 20 : 12) * 2}.0`;
    artDefs.ART_FARW = `${FAR_HALF * 2}.0`;
    artDefs.ART_SHRANGE = `${SUN_DIST + 39}.0`;
  }
  const pcssSrc = pcss ? pcssChunk() : null;

  /** Foliage sway in the shadow pass too, so leaf shadows move with the leaves. */
  const swayDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  swayDepth.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_GLSL('transformed')}`);
  };
  swayDepth.customProgramCacheKey = () => 'art-sway-depth';
  disposables.push(swayDepth);

  /**
   * The semi-realistic shading on a MeshStandardMaterial. kind: surface kind (KIND) for unbaked meshes; baked
   * meshes carry it per vertex (aKind), with roughness and metalness (aRM). glow: emissive follows the vertex
   * colour (windows, LEDs). water/fall: moving water.
   */
  function artify(m, { attr = false, kind = 0, glow = false, wind = false, water = false, fall = false, cards = false, refl = false } = {}) {
    m.fog = false; // the haze is part of the art shader
    if (envTex) {
      m.envMap = envTex;
      m.envMapIntensity = 1;
      envMats.add(m);
    }
    m.defines = { ...(m.defines || {}), ...artDefs };
    if (attr) m.defines.ART_ATTR = '';
    if (water) m.defines.ART_WATER = '';
    if (fall) m.defines.ART_FALL = '';
    if (cards) m.defines.ART_CARDS = '';
    if (refl) m.defines.ART_REFL = '';
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, artU, { uWind: windU, uKind: { value: kind } });
      let vs = sh.vertexShader.replace('#include <common>', `#include <common>\n${ART_VS_HEAD}`);
      if (wind) vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_GLSL('transformed')}`);
      if (cards) vs = vs.replace('#include <project_vertex>', `${CARDS_VS}\nvWp = cw.xyz;\nvCN = normalize((viewMatrix * vec4(aCN, 0.0)).xyz);`);
      sh.vertexShader = vs.replace('#include <project_vertex>', `#include <project_vertex>\n${ART_VS_BODY}`).replace(`${CARDS_VS}`, `${CARDS_VS}\n${ART_VS_BODY}`);
      let fs = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${ART_FS_HEAD}`)
        .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${ART_LIGHTS}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${ART_SURF}`)
        .replace('#include <aomap_fragment>', ART_AO)
        .replace('#include <opaque_fragment>', ART_HAZE)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${FINITE_GLSL}`)
        .replace('#include <fog_fragment>', ART_GRADE_FS);
      if (pcssSrc) fs = fs.replace('#include <shadowmap_pars_fragment>', pcssSrc).replace('#include <lights_fragment_begin>', FAR_SH_GLSL);
      if (glow) fs = fs.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * vColor.rgb;');
      sh.fragmentShader = fs;
    };
    m.customProgramCacheKey = () =>
      `pbr-${art}${pcssSrc ? '-pcss' : ''}${texOn ? '-tex' : ''}${attr ? '-attr' : ''}${glow ? '-glow' : ''}${wind ? '-wind' : ''}${water ? (fall ? '-fall' : '-water') : ''}${cards ? '-cards' : ''}${refl ? '-refl' : ''}`;
    return m;
  }

  const bucketMats = new Map();
  /** Shared vertex-colour material per bucket; `glow` ones light up at night, `blink` ones blink. */
  function bucketMat(kind) {
    const base = kind.replace(/NC$/, ''); // casters and non-casters share one material
    if (bucketMats.has(base)) return bucketMats.get(base);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    if (base !== 'solid' && base !== 'sway') {
      // emissive follows the vertex colour, scaled by emissiveIntensity
      m.emissive.set('#ffffff');
      m.emissiveIntensity = 0;
    }
    artify(m, { attr: true, glow: base === 'glow' || base === 'blink', wind: base === 'sway' });
    bucketMats.set(base, m);
    return m;
  }

  /**
   * Float copy of a mesh's geometry in world space, with a colour attribute from its material, the surface
   * kind and [roughness, metalness] per vertex. Leaf canopies get cushion normals, grass and flowers
   * ground-like ones.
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
    // paving and steps read cold under the sky fill: warm them toward sandstone
    const warm = /^(stone|cobble|pebble|paver)/i.test(name) && !/metal/i.test(name) ? [1.1, 1.0, 0.82] : [1, 1, 1];
    for (let i = 0; i < pos.count; i++) c.set([color.r * warm[0], color.g * warm[1], color.b * warm[2]], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    mesh.updateWorldMatrix(true, false);
    g.applyMatrix4(mesh.matrixWorld);
    if (!nor) g.computeVertexNormals();
    if (g.index) g = g.toNonIndexed();
    const kind = kindOf(name);
    const count = g.attributes.position.count;
    g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(count).fill(kind), 1));
    const [r, mt] = pbrOf(name, kind);
    // roughness, metalness and the baked cavity AO (1 = open; see bakeVertexAO)
    const rm = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      rm[i * 3] = r;
      rm[i * 3 + 1] = mt;
      rm[i * 3 + 2] = 1;
    }
    g.setAttribute('aRM', new THREE.BufferAttribute(rm, 3));
    if (kind === KIND.canopy) cushion(g, /pine/i.test(name) ? 0.6 : 0.82);
    else if (kind === KIND.plant) tufts(g);
    return g;
  }

  // solid / sway: cast sun shadows; solidNC / swayNC: small props, grass and flowers that only receive them
  const buckets = { solid: [], solidNC: [], glow: [], blink: [], sway: [], swayNC: [] };
  const transparents = [];
  const mistMeshes = [];
  /** Glowing parts (lanterns, windows, LEDs): where the phones' glow sprites go. */
  const glowSpots = [];
  function bucketFor(mat) {
    if (/^glow_blink/i.test(mat.name)) return 'blink';
    if (/^glow/i.test(mat.name)) return 'glow';
    if (/^leaf_/i.test(mat.name)) return 'sway';
    return 'solid';
  }
  // big shapes cast shadows; the ground itself, grass and flowers never do
  const CAST_NAME = /^(cliff|rock|mountain|crag|trunk|bark|leaf_(tree|sakura|olive|pine|maple|palm|canopy)|roof|plaster)/i;
  const NO_CAST = /^(grass|moss|earth|dirt|path|sand|soil|field|peat|water|mist|leaf_(grass|flower|fern|reed|moss|herbs|greens))/i;

  /** Animated parts keep their own nodes with per-part materials; everything else is baked. */
  const animParts = [];
  const spinners = [];
  const bobbers = [];
  const rollers = [];
  function liveArt(mesh, cast = quality.shadows && art === 'high') {
    if (mesh.userData.art) return;
    mesh.userData.art = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((m) => {
      const kind = bucketFor(m);
      const sk = kindOf(m.name);
      const [r, mt] = pbrOf(m.name, sk);
      const t = artify(
        new THREE.MeshStandardMaterial({ color: m.color, transparent: m.transparent, opacity: m.opacity, roughness: r, metalness: mt }),
        { kind: sk },
      );
      if (kind !== 'solid') {
        t.emissive.copy(m.color);
        t.userData.kind = kind;
        liveGlow.push(t);
      }
      m.dispose();
      return t;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
    mesh.castShadow = cast;
    mesh.receiveShadow = quality.shadows;
  }
  const liveGlow = [];

  const bb = new THREE.Vector3();
  function absorb(model, { hide = /^islet/, cast = false } = {}) {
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
      let b = bucketFor(m);
      const g = bakePiece(o, m.color, m.name);
      if (b === 'solid' || b === 'sway') {
        let big = !NO_CAST.test(m.name) && (cast || CAST_NAME.test(m.name));
        if (!big && !NO_CAST.test(m.name)) {
          g.computeBoundingBox();
          g.boundingBox.getSize(bb);
          big = Math.max(bb.x, bb.y, bb.z) > 1.6;
        }
        if (!big) b += 'NC';
      } else {
        g.computeBoundingBox();
        const ctr = g.boundingBox.getCenter(new THREE.Vector3());
        g.boundingBox.getSize(bb);
        glowSpots.push({ p: ctr, size: Math.max(bb.x, bb.y, bb.z), color: m.color.clone(), blink: b === 'blink' });
      }
      buckets[b].push(g);
    });
    for (const o of anim) {
      // re-parent the animated part into the scene, keeping its world transform
      scene.attach(o);
      o.traverse((c) => {
        if (c.isMesh) liveArt(c);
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


  // ------------------------------------------------------------ leaf cards
  /**
   * A leaf spray drawn on a canvas (the fallback until the 'leaves' texture set arrives): a few overlapping
   * pointed leaves with a midrib, alpha-cut; RGB is a light neutral green so the instance colour carries the hue.
   */
  function leafCanvasTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const rnd = (() => {
      let x = 7;
      return () => ((x = (x * 16807) % 2147483647) / 2147483647);
    })();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rnd() * 0.5;
      const r = 20 + rnd() * 18;
      const x = 64 + Math.cos(a) * r * 0.9;
      const y = 64 + Math.sin(a) * r * 0.9;
      g.save();
      g.translate(x, y);
      g.rotate(a + Math.PI / 2 + (rnd() - 0.5) * 0.6);
      const L = 26 + rnd() * 14;
      const W = 9 + rnd() * 4;
      const k = 0.78 + rnd() * 0.3;
      g.fillStyle = `rgb(${Math.round(150 * k)},${Math.round(190 * k)},${Math.round(120 * k)})`;
      g.beginPath();
      g.moveTo(0, -L);
      g.quadraticCurveTo(W, -L * 0.2, 0, L * 0.6);
      g.quadraticCurveTo(-W, -L * 0.2, 0, -L);
      g.fill();
      g.strokeStyle = 'rgba(210,225,170,0.55)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(0, -L * 0.9);
      g.lineTo(0, L * 0.55);
      g.stroke();
      g.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = art === 'high' ? 4 : 1;
    disposables.push(t);
    return t;
  }
  /** @type {{meshes: THREE.InstancedMesh[], mat: THREE.MeshStandardMaterial, depth: THREE.MeshDepthMaterial|null, setMap: Function}|null} */
  let leafCards = null;
  /**
   * Leaf cards scattered over the canopy surfaces (area weighted), facing out along the canopy's cushion normal
   * with a random tilt and roll; a few instanced meshes (one per quadrant, so the renderer culls them), the
   * canopy blob stays inside as the darker volume. High: up to 25k folded cards with alpha-to-coverage and leaf
   * shadows; phones: up to 6k flat cards, no shadows of their own (the blob casts).
   */
  function makeLeafCards(geos) {
    const high = art === 'high';
    const cap = high ? 25000 : 6000;
    const tris = [];
    let total = 0;
    for (const g of geos) {
      const k = g.attributes.aKind;
      if (!k || Math.round(k.array[0]) !== KIND.canopy) continue;
      const p = g.attributes.position.array;
      for (let i = 0; i < p.length; i += 9) {
        const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
        const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
        const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        const a = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
        if (!(a > 1e-5)) continue;
        total += a;
        tris.push(g, i, total);
      }
    }
    if (!tris.length) return null;
    const size = high ? [0.42, 0.66] : [0.55, 0.85];
    const count = Math.min(cap, Math.round(total * (high ? 22 : 6)));
    if (count < 50) return null;
    const rnd = (() => {
      let x = 12345;
      return () => ((x = (x * 16807) % 2147483647) / 2147483647);
    })();
    // one quad (phones) or a quad folded along its midline (desktops): a little volume from any side
    let cardGeo;
    if (high) {
      cardGeo = new THREE.PlaneGeometry(1, 1, 2, 1);
      const pa = cardGeo.attributes.position;
      for (let i = 0; i < pa.count; i++) if (Math.abs(pa.getX(i)) < 1e-3) pa.setZ(i, 0.14);
      cardGeo.computeVertexNormals();
    } else cardGeo = new THREE.PlaneGeometry(1, 1);
    const quads = [[], [], [], []];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const qz = new THREE.Quaternion();
    const Z = new THREE.Vector3(0, 0, 1);
    const n = new THREE.Vector3();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    for (let c = 0; c < count; c++) {
      // pick a triangle by area (binary search on the running total), then a point in it
      const r = rnd() * total;
      let lo = 0;
      let hi = tris.length / 3 - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tris[mid * 3 + 2] < r) lo = mid + 1;
        else hi = mid;
      }
      const g = tris[lo * 3];
      const i = tris[lo * 3 + 1];
      const P = g.attributes.position.array;
      const N = g.attributes.normal.array;
      const C = g.attributes.color.array;
      let u = rnd();
      let v = rnd();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      const w = 1 - u - v;
      p.set(P[i] * w + P[i + 3] * u + P[i + 6] * v, P[i + 1] * w + P[i + 4] * u + P[i + 7] * v, P[i + 2] * w + P[i + 5] * u + P[i + 8] * v);
      n.set(N[i] * w + N[i + 3] * u + N[i + 6] * v, N[i + 1] * w + N[i + 4] * u + N[i + 7] * v, N[i + 2] * w + N[i + 5] * u + N[i + 8] * v).normalize();
      const cn = n.clone();
      // out along the normal (some cards sit a little inside the blob), tilted at random
      p.addScaledVector(n, (rnd() - 0.35) * 0.16);
      n.x += (rnd() - 0.5) * 1.1;
      n.y += (rnd() - 0.5) * 1.1 + 0.15;
      n.z += (rnd() - 0.5) * 1.1;
      n.normalize();
      q.setFromUnitVectors(Z, n);
      qz.setFromAxisAngle(Z, rnd() * Math.PI * 2);
      q.multiply(qz);
      const s0 = size[0] + rnd() * (size[1] - size[0]);
      sc.set(s0, s0 * (0.85 + rnd() * 0.3), s0);
      m4.compose(p, q, sc);
      const k = 0.85 + rnd() * 0.4;
      col.setRGB(C[i] * k * (0.95 + rnd() * 0.1), C[i + 1] * k, C[i + 2] * k * (0.9 + rnd() * 0.15), THREE.LinearSRGBColorSpace);
      quads[(p.x < 0 ? 0 : 1) + (p.z < 0 ? 0 : 2)].push(m4.clone(), col.clone(), cn);
    }
    const mat = new THREE.MeshStandardMaterial({ map: leafCanvasTexture(), alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.62, metalness: 0 });
    mat.name = 'leaf-cards';
    if (high && scenePass && scenePass.rt.samples > 0) mat.alphaToCoverage = true;
    artify(mat, { kind: KIND.canopy, cards: true });
    let depth = null;
    if (high && quality.shadows) {
      depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: 0.42, side: THREE.DoubleSide });
      depth.onBeforeCompile = (sh) => {
        sh.uniforms.uWind = windU;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <project_vertex>', CARDS_VS);
      };
      depth.customProgramCacheKey = () => 'art-cards-depth';
      disposables.push(depth);
    }
    disposables.push(cardGeo, mat);
    const meshes = [];
    for (const list of quads) {
      const nInst = list.length / 3;
      if (!nInst) continue;
      const geo = cardGeo.clone();
      const cnA = new Float32Array(nInst * 3);
      const im = new THREE.InstancedMesh(geo, mat, nInst);
      for (let j = 0; j < nInst; j++) {
        im.setMatrixAt(j, list[j * 3]);
        im.setColorAt(j, list[j * 3 + 1]);
        list[j * 3 + 2].toArray(cnA, j * 3);
      }
      geo.setAttribute('aCN', new THREE.InstancedBufferAttribute(cnA, 3));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.name = 'leaf-cards';
      im.castShadow = Boolean(depth);
      im.receiveShadow = quality.shadows;
      if (depth) im.customDepthMaterial = depth;
      im.matrixAutoUpdate = false;
      scene.add(im);
      meshes.push(im);
      disposables.push(geo);
    }
    artU.uCanopyDark.value = 1;
    marks.leafCards = count;
    marks.canopyArea = Math.round(total);
    return {
      meshes,
      mat,
      depth,
      setMap(t) {
        mat.map = t;
        if (depth) depth.map = t;
      },
    };
  }



  // ------------------------------------------------------------ PBR texture sets (progressive)
  /**
   * Which texture set each surface kind takes, per tier, and the normal strength / AO strength. Phones take
   * the 512 maps and fewer sets (no metal or canvas); desktops 1k albedo and normals, 512 ORM.
   */
  const TEX_PLAN = {
    high: {
      res: { albedo: '1k', normal: '1k', orm: '512' },
      kinds: {
        [KIND.ground]: ['grass', 1, 1],
        [KIND.cliff]: ['cliff', 1, 1],
        [KIND.rock]: ['rock', 1, 1],
        [KIND.dirt]: ['dirt', 1, 1],
        [KIND.stone]: ['paving', 1, 1],
        [KIND.wood]: ['wood', 0.8, 0.8],
        [KIND.bark]: ['bark', 1, 1],
        [KIND.roof]: ['roof', 1, 1],
        [KIND.plaster]: ['plaster', 0.6, 0.7],
        [KIND.metal]: ['metal', 0.6, 0.5],
        [KIND.cloth]: ['canvas', 0.6, 0.5],
      },
    },
    mid: {
      res: { albedo: '512', normal: '512', orm: '512' },
      kinds: {
        [KIND.ground]: ['grass', 1, 1],
        [KIND.cliff]: ['cliff', 1, 1],
        [KIND.rock]: ['rock', 1, 1],
        [KIND.dirt]: ['dirt', 1, 1],
        [KIND.stone]: ['paving', 1, 1],
        [KIND.wood]: ['wood', 0.8, 0.8],
        [KIND.bark]: ['bark', 1, 1],
        [KIND.roof]: ['roof', 1, 1],
        [KIND.plaster]: ['plaster', 0.6, 0.7],
      },
    },
  };
  const texState = { loaded: [], failed: [], bytes: 0, fade: 0, started: false, done: false };
  /** The manifest, read tolerantly: { sets: { name: { scale, tint, ... } } }, an array of sets, or name -> set. */
  function readManifest(j) {
    const src = j?.sets ?? j;
    const list = Array.isArray(src) ? src : Object.entries(src || {}).map(([k, v]) => ({ name: k, ...(v && typeof v === 'object' ? v : {}) }));
    const sets = {};
    for (const e of list) {
      const name = e.name || e.id || e.set;
      if (typeof name !== 'string') continue;
      sets[name] = e;
    }
    return sets;
  }
  /** A map's address: the manifest's own file list where it has one, else <set>/<res>/<map>.webp. */
  function texUrl(entry, name, res, map) {
    const f = entry?.files?.[res]?.[map] ?? entry?.files?.[`${res}/${map}`] ?? entry?.maps?.[res]?.[map];
    if (typeof f === 'string') return f.startsWith('/') ? f : `/textures/pbr/${f}`;
    return `/textures/pbr/${name}/${res}/${map}.webp`;
  }
  const texCanvas = (() => {
    let c = null;
    return (n) => {
      if (!c) c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(n, n) : Object.assign(document.createElement('canvas'), { width: n, height: n });
      if (c.width !== n) c.width = c.height = n;
      return c.getContext('2d', { willReadFrequently: true });
    };
  })();
  /** One image as RGBA8 rows, bottom row first (like three's flipY), scaled to n x n. */
  async function texPixels(blobJob, n) {
    const blob = await blobJob;
    texState.bytes += blob.size;
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'flipY' });
    const g = texCanvas(n);
    g.clearRect(0, 0, n, n);
    g.drawImage(bmp, 0, 0, n, n);
    bmp.close?.();
    return g.getImageData(0, 0, n, n).data;
  }
  const RES_PX = { '2k': 2048, '1k': 1024, '512': 512, '256': 256 };
  /** Load the tier's sets into three texture arrays, a layer at a time, then fade them in over ~1.2 s. */
  async function loadTextureSets() {
    const plan = TEX_PLAN[art];
    if (!plan || !texOn || texState.started) return;
    texState.started = true;
    let man;
    try {
      const r = await fetch('/textures/pbr/manifest.json');
      if (!r.ok) return; // no texture sets on this site (yet): the procedural detail stays
      man = readManifest(await r.json());
    } catch {
      return;
    }
    if (disposed) return;
    // the layers: one per distinct set that the manifest has
    const layers = [];
    for (const [, [set]] of Object.entries(plan.kinds)) if (man[set] && !layers.includes(set)) layers.push(set);
    if (!layers.length) return;
    const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), art === 'high' ? 8 : 2);
    const maps = ['albedo', 'normal', ...(plan.res.orm ? ['orm'] : [])];
    const arrays = {};
    for (const map of maps) {
      const n = RES_PX[plan.res[map]] || 512;
      const data = new Uint8Array(n * n * 4 * layers.length);
      const t = new THREE.DataArrayTexture(data, n, n, layers.length);
      t.name = `pbr-${map}`;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = aniso;
      t.colorSpace = map === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      arrays[map] = { t, n, data, ok: new Array(layers.length).fill(false) };
      disposables.push(t);
    }
    const mean = layers.map(() => [0.5, 0.5, 0.5]);
    // every file is requested at once (the network works in parallel); decoding and copying go one by one,
    // yielding to the page between images
    const blobs = new Map();
    for (const set of layers) {
      for (const map of maps) {
        const url = texUrl(man[set], set, plan.res[map], map);
        const job = fetch(url).then((r) => {
          if (!r.ok) throw new Error(`${r.status} ${url}`);
          return r.blob();
        });
        job.catch(() => {});
        blobs.set(`${set}/${map}`, job);
      }
    }
    for (let li = 0; li < layers.length; li++) {
      const set = layers[li];
      for (const map of maps) {
        if (disposed) return;
        const A = arrays[map];
        try {
          const px = await texPixels(blobs.get(`${set}/${map}`), A.n);
          A.data.set(px, li * A.n * A.n * 4);
          A.ok[li] = true;
          if (map === 'albedo') {
            // mean albedo (linear), for the sets that tint by the object's own colour
            let r = 0, g = 0, b = 0, k = 0;
            for (let i = 0; i < px.length; i += 4 * 61) {
              r += (px[i] / 255) ** 2.2;
              g += (px[i + 1] / 255) ** 2.2;
              b += (px[i + 2] / 255) ** 2.2;
              k++;
            }
            mean[li] = [r / k, g / k, b / k];
          }
        } catch (err) {
          texState.failed.push(`${set}/${map}`);
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (disposed) return;
    // upload once each (one mipmap build per array, a frame apart), then switch the uniforms over and fade in
    for (const map of maps) {
      arrays[map].t.needsUpdate = true;
      renderer.initTexture(arrays[map].t);
      await new Promise((r) => requestAnimationFrame(() => r()));
      if (disposed) return;
    }
    const U = artU;
    U.uTexA.value = arrays.albedo.t;
    U.uTexN.value = arrays.normal.t;
    if (arrays.orm) U.uTexO.value = arrays.orm.t;
    U.uOrmOn.value = arrays.orm ? 1 : 0;
    for (const [k, [set, nStr, aoStr]] of Object.entries(plan.kinds)) {
      const li = layers.indexOf(set);
      const ok = li >= 0 && arrays.albedo.ok[li] && arrays.normal.ok[li];
      const e = man[set] || {};
      const scale = Number(e.scale) > 0 ? Number(e.scale) : 2;
      U.uSetP.value[k].set(ok ? li : -1, 1 / scale, e.tint ? 1 : 0, nStr);
      U.uSetM.value[k].set(...(ok ? mean[li] : [0.5, 0.5, 0.5]), arrays.orm && arrays.orm.ok[li] ? aoStr : 0);
      if (ok) texState.loaded.push(`${KIND_NAME[k] || k}:${set}`);
    }
    // free the CPU copies once the GPU has them
    for (const map of maps) {
      const A = arrays[map];
      A.t.onUpdate = () => {
        A.t.image.data = null;
        A.data = null;
      };
    }
    texState.done = true;
    marks.textures = performance.now();
    // the leaf set for the cards
    if (leafCards && man.leaves) {
      const tl = new THREE.TextureLoader();
      const res = art === 'high' ? '1k' : '512';
      tl.load(texUrl(man.leaves, 'leaves', res, 'albedo'), (t) => {
        if (disposed) return t.dispose();
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), art === 'high' ? 4 : 1);
        t.name = 'pbr-leaves';
        disposables.push(t);
        leafCards.setMap(t);
      });
    }
  }

  // ------------------------------------------------------------ pond reflection (high tier)
  /** @type {null|{refl: Reflector, water: THREE.Mesh, sphere: THREE.Sphere, inv: THREE.Matrix4, y: number, frame: number, on: number}} */
  let pondRefl = null;
  /**
   * A planar reflection of the sky and the island in the pond: three's Reflector (mirrored camera, oblique
   * clip plane) drives a half-resolution HDR target, rendered every other frame while the pond is in view and
   * near; the water's shader samples it through uReflM with the ripples' slope and weighs it by fresnel. Grass
   * and particles are left out of the mirror (small in it, costly to draw twice).
   */
  function makePondReflection(water) {
    water.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(water);
    const c = box.getCenter(new THREE.Vector3());
    const refl = new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: 256, textureHeight: 256, clipBias: 0.004, multisample: 0 });
    refl.rotation.x = -Math.PI / 2;
    refl.position.set(c.x, box.max.y, c.z);
    refl.updateMatrixWorld(true);
    refl.getRenderTarget().texture.name = 'pond-reflection';
    {
      const db = renderer.getDrawingBufferSize(new THREE.Vector2());
      refl.getRenderTarget().setSize(Math.max(64, db.x >> 1), Math.max(64, db.y >> 1));
    }
    artU.uRefl.value = refl.getRenderTarget().texture;
    disposables.push(refl.geometry, refl.material, refl.getRenderTarget());
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    return { refl, water, sphere, inv: refl.matrixWorld.clone().invert(), y: box.max.y, frame: 0, on: 0 };
  }
  const reflFrustum = new THREE.Frustum();
  const reflPV = new THREE.Matrix4();
  const reflHide = [];
  function renderPondReflection(dt) {
    if (!pondRefl) return;
    const pr = pondRefl;
    reflPV.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    reflFrustum.setFromProjectionMatrix(reflPV);
    const want = !pr.off && camera.position.y > pr.y + 0.05 && camera.position.distanceTo(pr.sphere.center) < 48 && reflFrustum.intersectsSphere(pr.sphere);
    pr.on += ((want ? 1 : 0) - pr.on) * Math.min(1, dt * 6);
    artU.uReflOn.value = pr.on;
    if (!want) return;
    pr.frame++;
    if ((pr.frame & 1) === 1 && pr.frame > 2) return;
    reflHide.length = 0;
    for (const o of scene.children) {
      if (o.visible && (o.isPoints || o.name === 'grass' || o === pr.water)) {
        reflHide.push(o);
        o.visible = false;
      }
    }
    const sd = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    pr.refl.onBeforeRender(renderer, scene, camera);
    renderer.shadowMap.needsUpdate = sd;
    for (const o of reflHide) o.visible = true;
    artU.uReflM.value.multiplyMatrices(pr.refl.material.uniforms.textureMatrix.value, pr.inv);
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
  // cell sizes (m) for the baked buckets and the grass; ?cell= / ?gcell= override them for tests (0: no cells)
  const numParam = (k) => {
    const m = new RegExp(`[?&]${k}=([0-9.]+)`).exec(typeof location !== 'undefined' ? location.search : '');
    return m ? Number.parseFloat(m[1]) : Number.NaN;
  };
  // phones take fewer, larger cells (draw calls cost them more); measured: ~20 more draw calls than one mesh
  // per bucket for ~20% fewer triangles in view
  const chunkCell = Number.isFinite(numParam('cell')) ? numParam('cell') : art === 'high' ? CHUNK_CELL : 16;
  const grassCell = Number.isFinite(numParam('gcell')) ? numParam('gcell') : art === 'high' ? undefined : 10;
  /** whole-bucket shadow casters, drawn only in the shadow pass */
  const shadowProxies = [];
  const shadowOnlyMat = new THREE.MeshBasicMaterial();
  disposables.push(shadowOnlyMat);
  // three draws the shadow pass after it has listed what the main view draws, walking the scene from its
  // first child: a gate (one empty triangle) at the head of the scene shows the copies for the shadow pass
  // only, and the scene hides them again once the frame is drawn.
  if (quality.shadows) {
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    const gate = new THREE.Mesh(gg, shadowOnlyMat);
    gate.name = 'shadow-gate';
    gate.castShadow = true;
    gate.frustumCulled = false;
    gate.matrixAutoUpdate = false;
    gate.onBeforeShadow = () => {
      for (const p of shadowProxies) p.visible = true;
    };
    scene.add(gate);
    scene.children.splice(scene.children.indexOf(gate), 1);
    scene.children.unshift(gate);
    const after = scene.onAfterRender;
    scene.onAfterRender = (...a) => {
      for (const p of shadowProxies) p.visible = false;
      after.apply(scene, a);
    };
    disposables.push(gg);
  }
  /** Have the next render of the scene redraw the sun's shadow map (and the far map, if the sun turned). */
  function renderShadows() {
    if (!quality.shadows) return;
    renderer.shadowMap.needsUpdate = true;
    if (sunFar && farShadowDirty) {
      farShadowDirty = false;
      sunFar.position.copy(lightDir).multiplyScalar(SUN_DIST);
      sunFar.target.position.set(0, 0, 0);
      sunFar.target.updateMatrixWorld();
      sunFar.shadow.needsUpdate = true;
    }
  }
  const ready = (async () => {
    // the player loads and compiles its shaders while the village models download (it needs none of them)
    const playerJob = createPlayer({ scene, renderer, lowRes: quality.lowRes, quality, vrmUrl: PLAYER_VRM });
    playerJob.catch(() => {}); // awaited below; this only keeps an early failure from being reported twice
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
    marks.loaded = performance.now();
    const used = new Map();
    const houseSlugs = new Set(HOUSES.map((h) => h.slug));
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
      absorb(holder, { cast: houseSlugs.has(p.name) });
      scene.remove(holder);
    }
    if (art !== 'low' && !/[?&]cards=off\b/.test(search)) {
      try {
        leafCards = makeLeafCards([...buckets.sway, ...buckets.swayNC]);
      } catch (err) {
        console.warn('[village] leaf cards:', err);
        leafCards = null;
      }
    }
    if (art !== 'low' && !/[?&]vao=off\b/.test(search)) {
      try {
        const t0 = performance.now();
        const all = [...buckets.solid, ...buckets.solidNC, ...buckets.sway, ...buckets.swayNC];
        marks.vaoVerts = bakeVertexAO(all, new Set([KIND.plant, KIND.water]));
        marks.vaoMs = Math.round(performance.now() - t0);
      } catch (err) {
        console.warn('[village] vertex AO:', err);
      }
    }
    // bake: each bucket merged, then cut into square cells of the ground so that the renderer's frustum
    // culling skips the cells behind the camera and outside the sun's shadow box (the shadow pass culls
    // against it too), and draws the cells of one material front to back (fewer hidden pixels shaded).
    // Small buckets stay whole: a cell of them would cost a draw call and save nothing.
    for (const [kind, list] of Object.entries(buckets)) {
      if (!list.length) continue;
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      const cast = quality.shadows && (kind === 'solid' || kind === 'sway');
      if (cast) {
        // The sun's shadow box takes in most of the island along the light, so the shadow pass draws the
        // casters of a bucket whole: one position-only, indexed copy (duplicate corners welded), drawn only
        // in the shadow pass (see renderShadows), instead of the visible cells.
        const wp = weldPositions(geo.attributes.position.array);
        const proxy = new THREE.BufferGeometry();
        proxy.setAttribute('position', new THREE.BufferAttribute(wp.position, 3));
        proxy.setIndex(new THREE.BufferAttribute(wp.index, 1));
        proxy.computeBoundingSphere();
        const pm = new THREE.Mesh(proxy, shadowOnlyMat);
        pm.name = `shadow-${kind}`;
        pm.castShadow = true;
        pm.receiveShadow = false;
        pm.visible = false;
        pm.matrixAutoUpdate = false;
        if (kind === 'sway') pm.customDepthMaterial = swayDepth;
        scene.add(pm);
        shadowProxies.push(pm);
        disposables.push(proxy);
      }
      const parts = geo.attributes.position.count / 3 > CHUNK_MIN_TRIS && chunkCell > 0 ? splitCells(geo, chunkCell) : [geo];
      if (parts[0] !== geo) geo.dispose();
      for (const part of parts) {
        part.computeBoundingSphere();
        part.computeBoundingBox();
        const mesh = new THREE.Mesh(part, bucketMat(kind));
        mesh.name = `baked-${kind}`;
        mesh.castShadow = false; // its shadow comes from the bucket's shadow copy
        mesh.receiveShadow = quality.shadows;
        if (kind === 'sway') mesh.customDepthMaterial = swayDepth;
        mesh.matrixAutoUpdate = false;
        scene.add(mesh);
        merged.push(mesh);
        disposables.push(part);
      }
    }
    for (const { mesh, mat } of transparents) {
      const [tr, tm] = pbrOf(mat.name);
      const t = new THREE.MeshStandardMaterial({ color: mat.color, transparent: true, opacity: mat.opacity, roughness: tr, metalness: tm });
      const isWater = /^water_/i.test(mat.name);
      if (isWater) t.depthWrite = false;
      const refl = isWater && art === 'high' && /pond/i.test(mat.name) && !pondRefl && !/[?&]refl=off\b/.test(search);
      artify(t, { kind: kindOf(mat.name), water: isWater, fall: isWater && /fall/i.test(mat.name), refl });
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
      m.receiveShadow = quality.shadows;
      scene.add(m);
      if (isWater && art === 'high' && /pond/i.test(mat.name) && !pondRefl && !/[?&]refl=off\b/.test(search)) {
        try {
          pondRefl = makePondReflection(m);
        } catch (err) {
          console.warn('[village] pond reflection:', err);
          pondRefl = null;
        }
      }
    }
    if (art === 'mid') glowSprites = makeGlowSprites(glowSpots);
    marks.baked = performance.now();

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
          cell: grassCell,
        }) || null;
    } catch (err) {
      console.warn('[village] grass:', err);
      grass = null;
    }

    marks.grass = performance.now();
    player = await playerJob;
    marks.player = performance.now();
    if (disposed) return;
    player.object3d.traverse((o) => {
      if (o.isMesh && player.kind !== 'sprite' && player.kind !== 'vrm' && o.material?.isMeshStandardMaterial) {
        liveArt(o, quality.shadows);
      }
    });
    placePlayer(SPAWN.x, SPAWN.z, SPAWN.y);
    // the animated skill objects (their own module; the world runs on without them)
    try {
      skillFx =
        createSkillFx({
          THREE,
          scene,
          skills: SKILLS.map((sk) => ({ ...sk, y: yOf(sk) })),
          quality,
          reducedMotion,
        }) || null;
    } catch (err) {
      console.warn('[village] skill objects:', err);
      skillFx = null;
    }
    marks.skills = performance.now();
    // ---- VFX HOOK: the effects module (src/village/vfx.js, optional; ?vfx=off skips it). Its post passes
    // (high tier) go into the composer at vfxPassAt (after the grade, as vfx.js asks; see the post set-up);
    // update() runs every frame from the loop (see "VFX HOOK" there), setFocus() follows the board read.
    if (typeof createVfx === 'function' && !/[?&]vfx=off\b/.test(search)) {
      try {
        vfx =
          createVfx({
            THREE,
            scene,
            camera,
            renderer,
            quality,
            reducedMotion,
            layout,
            ground: GROUND ? { x0: GROUND.x0, z0: GROUND.z0, cell: GROUND.cell, nx: GROUND.nx, nz: GROUND.nz, heights: GROUND.h } : null,
          }) || null;
        if (vfx && composer && Array.isArray(vfx.passes)) {
          vfx.passes.forEach((p, i) => composer.insertPass(p, vfxPassAt + i));
        }
      } catch (err) {
        console.warn('[village] vfx:', err);
        vfx = null;
      }
    }
    marks.vfx = performance.now();
    tick();
    applyMood();
    if (disposed) return;
    marks.ready = performance.now();
    if (!disposed) onReady?.();
    // the PBR texture sets load after the first frames (progressive) and fade in
    requestAnimationFrame(() => requestAnimationFrame(() => loadTextureSets().catch((err) => console.warn('[village] textures:', err))));
    // shader compiles and uploads make the first frames slow: start judging the frame time from here
    dynRes?.reset(performance.now());
    // Once the first frames are up, compile the shaders of everything not drawn yet (what is off screen or
    // hidden by day) where the browser compiles in parallel, off the page's thread (KHR_parallel_shader_compile),
    // so walking somewhere new never stalls on a compile. Without it the compile would freeze the page for the
    // whole set at once, so those browsers keep compiling each material when it first comes into view. The high
    // tier draws into its post target, whose programs differ (no tone mapping there): compile for that target.
    if (!/[?&]warm=off\b/.test(search) && renderer.extensions.has('KHR_parallel_shader_compile')) {
      // two drawn frames, then an idle moment
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(() => r()));
      await new Promise((r) => {
        const go = () => r();
        if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 2500 });
        else setTimeout(go, 600);
      });
      if (disposed) return;
      try {
        const prevRT = renderer.getRenderTarget();
        if (scenePass) renderer.setRenderTarget(scenePass.rt);
        const job = renderer.compileAsync(scene, camera);
        renderer.setRenderTarget(prevRT);
        await job;
      } catch (err) {
        console.warn('[village] shader warm-up:', err);
      }
      marks.warm = performance.now();
      dynRes?.reset(performance.now());
    }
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
      // the gate's posts are posts, not trees: the camera handles the gate's beams and roof as a box
      if (GATE && o.r < 0.25 && Math.hypot(o.x - GATE.x, o.z - GATE.z) < 2.2) return { x: o.x, z: o.z, r: o.r, y0, y1, h: 3.2, low: true };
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

  // quest hooks (the tour, another module): boards already read, and the tour's next board
  const visitedIds = new Set();
  let goalId = null;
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
    const base = spots.map((sp) => new THREE.Color(col[sp.kind] || '#3b82f6'));
    // a board already read: a small, still, pale-teal marker (done), so the unread ones stand out
    const DONE = new THREE.Color('#5eead4');
    const WHITE = new THREE.Color(1, 1, 1);
    const cc = new THREE.Color();
    let goalIdx = -1;
    function refresh() {
      goalIdx = -1;
      spots.forEach((sp, i) => {
        if (sp.id === goalId) goalIdx = i;
        mesh.setColorAt(i, visitedIds.has(sp.id) && sp.id !== goalId ? DONE : base[i]);
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    refresh();
    mesh.frustumCulled = false;
    scene.add(mesh);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const ps = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    return {
      spots,
      refresh,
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
          const goal = i === goalIdx;
          const done = !goal && visitedIds.has(sp.id);
          // the tour's next board pulses (bigger and brighter); read ones sit still and small
          const pulse = goal && !reducedMotion ? 0.5 + 0.5 * Math.sin(t * 4.2) : goal ? 0.5 : 0;
          const size = goal ? 1.3 + 0.28 * pulse : done ? 0.62 : 1;
          const bob = reducedMotion || done ? 0 : Math.sin(t * 2 + i) * (goal ? 0.12 : 0.08);
          ps.set(sp.x, sp.y + bob - (done ? 0.12 : 0), sp.z);
          q.setFromAxisAngle(up, reducedMotion || done ? 0.6 : t * (goal ? 2.2 : 1.4) + i);
          sc.setScalar(focus ? 0.001 : k * size);
          m4.compose(ps, q, sc);
          mesh.setMatrixAt(i, m4);
          if (goal) {
            // brighter than white at its peak, so the high tier's bloom catches it too
            mesh.setColorAt(i, cc.copy(base[i]).lerp(WHITE, 0.25).multiplyScalar(1.25 + 0.9 * pulse));
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          }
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

  /** Where the player should stand to read `it`, on the item's own tier. */
  function standFor(it) {
    const s = standPoint(it);
    const g = groundAt(s.x, s.z);
    if (!(g === g) || Math.abs(g - it.y) > 1.2) s.y = it.y;
    else s.y = Number.NaN;
    return s;
  }
  function moveTo(it, s) {
    placePlayer(s.x, s.z, Number.isFinite(s.y) ? s.y : undefined);
    resolve(player.object3d.position);
  }

  // ------------------------------------------------------------ travel: the "Jump to" menu flies there
  // The camera rises off its spot, sweeps over the island on an arc and settles into the board's read view.
  // On the way up the player shrinks away in a puff of dust; while the view is high they move to the board's
  // stand point, and show again there once the board is closed (as after any read).
  /** @type {null|{it:any, s:any, t:number, dur:number, s0:number, puffed?:boolean, moved:boolean, p:THREE.Vector3[], l0:THREE.Vector3, l3:THREE.Vector3}} */
  let flight = null;
  const flyPos = new THREE.Vector3();
  const flyLook = new THREE.Vector3();
  const easeInOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
  const sstep = THREE.MathUtils.smoothstep;
  // testing: ?flyscale=8 slows the flight down (software GL renders a few frames a second)
  const flyScale = (() => {
    const m = typeof location !== 'undefined' ? /[?&]flyscale=([0-9.]+)/.exec(location.search) : null;
    const v = m ? Number.parseFloat(m[1]) : 1;
    return v > 0 && v <= 20 ? v : 1;
  })();
  function startFlight(it) {
    const s = standFor(it);
    const p0 = camPos.clone();
    const l0 = camLook.clone();
    const p3 = new THREE.Vector3();
    const l3 = new THREE.Vector3();
    focusView(it, p3, l3);
    const dist = Math.hypot(p3.x - p0.x, p3.z - p0.z);
    // higher for longer trips; always clear of the trees and the tier above
    const H = THREE.MathUtils.clamp(7 + dist * 0.4, 7, 16);
    const top = Math.max(p0.y, p3.y);
    const p1 = new THREE.Vector3(p0.x, top + H, p0.z).lerp(new THREE.Vector3(p3.x, top + H, p3.z), 0.15);
    // come in over the reader's shoulder, along the read view's own axis
    const back = new THREE.Vector3(p3.x - l3.x, 0, p3.z - l3.z);
    if (back.lengthSq() < 1e-6) back.set(0, 0, 1);
    back.normalize().multiplyScalar(2.5 + dist * 0.08);
    const p2 = new THREE.Vector3(p3.x + back.x, top + H * 0.7, p3.z + back.z);
    flight = {
      it,
      s,
      t: 0,
      dur: THREE.MathUtils.clamp(1.2 + (dist / 36) * 0.8, 1.2, 2.0) * flyScale,
      // reading another board: the player is out of the shot already and stays so
      s0: !player || focus || !player.object3d.visible ? 0 : player.object3d.scale.x,
      moved: false,
      p: [p0, p1, p2, p3],
      l0,
      l3,
    };
    focus = null;
    target = null;
    moveVel.set(0, 0, 0);
    start();
  }
  const bez = (out, [a, b, c, d], u) => {
    const v = 1 - u;
    return out
      .copy(a)
      .multiplyScalar(v * v * v)
      .addScaledVector(b, 3 * v * v * u)
      .addScaledVector(c, 3 * v * u * u)
      .addScaledVector(d, u * u * u);
  };
  /** Advance the flight: places the camera (flyPos / flyLook) and the player; true once it has landed. */
  function stepFlight(dt) {
    const f = flight;
    f.t = Math.min(f.dur, f.t + dt);
    const r = f.t / f.dur;
    const e = easeInOut(r);
    bez(flyPos, f.p, e);
    // the eyes go ahead of the camera: they turn to the board on the way up, so the high part looks out over
    // the island toward it instead of straight down
    flyLook.lerpVectors(f.l0, f.l3, sstep(e, 0.02, 0.5));
    if (player) {
      const o = player.object3d;
      const pos = o.position;
      // shrink away in a puff of dust on the way up and move while high; the player stays out of the shot
      // until the board is closed (the read view looks over their shoulder, as it always did)
      const sc = f.s0 * (1 - sstep(r, 0.16, 0.3));
      if (!f.puffed && r >= 0.18) {
        f.puffed = true;
        const su = surfaceAt(pos.x, pos.z, feet.footY);
        puffs?.spawn(pos.x, feet.footY, pos.z, 8, 0.9, 0.55, su === 'water' ? 'stone' : su);
      }
      if (!f.moved && r >= 0.42) {
        f.moved = true;
        moveTo(f.it, f.s);
      }
      o.scale.setScalar(Math.max(sc, 1e-3));
      o.visible = sc > 0.01;
    }
    // the read view's offset beside the panel eases in as the camera settles
    setOffset(sstep(r, 0.7, 1));
    return r >= 1;
  }
  /** Land now: the player at the board, the read view open (also what Escape does mid-flight). */
  function finishFlight() {
    const f = flight;
    if (!f) return;
    flight = null;
    if (player) {
      if (!f.moved) moveTo(f.it, f.s);
      player.object3d.scale.setScalar(1);
    }
    camPos.copy(f.p[3]);
    camLook.copy(f.l3);
    // after reading, the follow camera stands behind the player, facing the board
    yaw = yawGoal = f.it.ry;
    open(f.it);
    focusT = 1;
    wasFocused = false; // re-run the focus change (offset, hide the player) on the next frame
    onOpen?.(f.it.id);
  }

  // ------------------------------------------------------------ skill objects (another module, optional)
  /** @type {null|{near:Function, activate:Function, deactivate:Function, update:Function, dispose:Function}} */
  let skillFx = null;
  /** the effects module (vfx.js) or null */
  let vfx = null;
  let fxActive = null;
  const fxCall = (fn) => {
    if (!skillFx) return;
    try {
      fn(skillFx);
    } catch (err) {
      console.warn('[village] skill objects stopped:', err);
      try {
        skillFx.dispose();
      } catch {}
      skillFx = null;
    }
  };
  const groupOf = (id) => (id && id.startsWith('skills:') ? id.slice(7) : null);

  const navV = new THREE.Vector3();

  const controls = createControls({
    container: overlay,
    canvas,
    onInteract: () => {
      if (focus || flight) return;
      open(near);
    },
    onEscape: () => api.close(),
    onStart: () => onPlay?.(),
    onJump: () => {
      if (!focus && !flight && !feet.air && player && !reducedMotion) {
        feet.vy = JUMP_V;
        feet.air = true;
      }
    },
    onTap: (cx, cy) => {
      if (!player || flight) return;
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
      // write the styles only when they change (a style write every frame makes the browser restyle)
      const op = show ? '1' : '0';
      if (l.op !== op) l.el.style.opacity = l.op = op;
      if (show) {
        const tr = `translate(${Math.round(((proj.x + 1) / 2) * w)}px, ${Math.round(((1 - proj.y) / 2) * h)}px) translate(-50%, -100%)`;
        if (l.tr !== tr) l.el.style.transform = l.tr = tr;
      }
    }
  }

  // ------------------------------------------------------------ post: sun shafts, bloom, grade (high tier only)
  let composer = null;
  let bloom = null;
  let shafts = null;
  let scenePass = null;
  let vfxPassAt = -1;
  if (quality.bloom) {
    // Intel integrated graphics (also what hybrid laptops like the Acer Nitro run browsers on by default) is
    // prone to broken tiles with multisampled half-float targets, so it renders without MSAA there
    let gpu = '';
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    } catch {
      gpu = '';
    }
    const intel = /intel|iris|uhd graphics/i.test(gpu);
    // The scene renders into its own (multisampled) HDR target and is copied, made finite, into the
    // composer's buffers, which need neither multisampling nor depth: one MSAA target instead of two, no
    // MSAA resolve after every full-screen pass, and the sanitize copy doubles as the scene pass.
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    composer = new EffectComposer(renderer, rt);
    scenePass = new ScenePass(scene, camera, quality.antialias && !intel ? 4 : 0, {
      ao: !/[?&]ao=off\b/.test(search0),
      autoExposure: !/[?&]autoexp=off\b/.test(search0),
    });
    composer.addPass(scenePass);
    shafts = new SunShaftPass();
    composer.addPass(shafts);
    // only what is brighter than sunlit white blooms: the sun, lanterns and lamps at night, glints on water
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.55, 1.35);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    // (no stylised colour grade or vignette any more: the tone mapper in the output pass is the camera's response)
    // ---- VFX HOOK (src/village/vfx.js): its post passes are added at vfxPassAt. vfx.js documents its pass as
    // the last one, after the grade (display-space depth of field, flares, grain), so that is where they go;
    // for passes that must see the HDR frame, set vfxPassAt = 1 (after the scene / sanitize pass, before the
    // shafts and bloom). createVfx runs once the scene is built; see "VFX HOOK" in the load code.
    vfxPassAt = composer.passes.length;
  }
  const sunScreen = new THREE.Vector3();
  const camFwd = new THREE.Vector3();

  // pixels per metre at 1 m from the camera (for points sized in metres)
  const pxScale = { value: 400 };
  const pointsTail = '#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}';

  // ------------------------------------------------------------ glow sprites (phones: bloom without a pass)
  /** @type {null|THREE.Points} */
  let glowSprites = null;
  function makeGlowSprites(spots) {
    if (!spots.length) return null;
    const n = spots.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const sz = new Float32Array(n);
    const bl = new Float32Array(n);
    spots.forEach((s, i) => {
      pos.set([s.p.x, s.p.y, s.p.z], i * 3);
      col.set([s.color.r, s.color.g, s.color.b], i * 3);
      sz[i] = THREE.MathUtils.clamp(s.size, 0.12, 0.6) * 2.4;
      bl[i] = s.blink ? 1 : 0;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('aBlink', new THREE.BufferAttribute(bl, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uI: { value: 0 }, uBlink: { value: 1 }, uScale: pxScale },
      vertexShader: `attribute vec3 aCol;attribute float aSize;attribute float aBlink;uniform float uI;uniform float uBlink;uniform float uScale;varying vec3 vC;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;
gl_PointSize=clamp(aSize*uScale/max(-mv.z,0.1),0.,180.);vC=aCol*uI*mix(1.,uBlink,aBlink);}`,
      fragmentShader: `varying vec3 vC;void main(){vec2 q=gl_PointCoord-0.5;float r=dot(q,q)*4.;float a=exp(-r*4.)*(1.-r);
if(a<=0.)discard;gl_FragColor=vec4(vC*a,1.);\n${pointsTail}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    scene.add(pts);
    return pts;
  }

  // ------------------------------------------------------------ dust: motes in the sunlight, puffs at the feet
  const dustU = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uSunW: skyU.uSunW,
    uCol: { value: MOOD.dayDust.clone() },
    uScale: pxScale,
    uBox: { value: art === 'high' ? new THREE.Vector3(10, 3.5, 10) : new THREE.Vector3(7, 3, 7) },
  };
  const dust = (() => {
    if (art === 'low' || reducedMotion) return null;
    const n = art === 'high' ? 1000 : 260;
    const B = dustU.uBox.value;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      pos.set([(Math.random() * 2 - 1) * B.x, (Math.random() * 2 - 1) * B.y, (Math.random() * 2 - 1) * B.z], i * 3);
      seed.set([Math.random(), Math.random()], i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));
    const m = new THREE.ShaderMaterial({
      uniforms: dustU,
      vertexShader: /* glsl */ `
attribute vec2 aSeed; uniform float uTime; uniform vec3 uCenter; uniform vec3 uSunW; uniform float uScale; uniform vec3 uBox;
varying float vA;
void main(){
  vec3 p = position + vec3(uTime * 0.11 + sin(uTime * (0.2 + aSeed.x * 0.3) + aSeed.y * 40.0) * 0.5,
    uTime * (aSeed.y - 0.45) * 0.06 + sin(uTime * 0.37 + aSeed.x * 20.0) * 0.2,
    uTime * 0.04 + cos(uTime * (0.17 + aSeed.y * 0.2) + aSeed.x * 30.0) * 0.5);
  p = uCenter + mod(p - uCenter + uBox, 2.0 * uBox) - uBox;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dz = -mv.z;
  gl_PointSize = clamp((0.012 + 0.016 * aSeed.x) * uScale / max(dz, 0.3), 1.0, 4.0);
  vec3 v = normalize(p - cameraPosition);
  float fwd = pow(max(dot(v, uSunW), 0.0), 5.0);
  vec3 e = abs(p - uCenter) / uBox;
  vA = (0.06 + 1.3 * fwd) * (1.0 - smoothstep(0.65, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(0.5, 1.5, dz) * (0.5 + aSeed.y);
}`,
      fragmentShader: `uniform vec3 uCol;varying float vA;void main(){float r=length(gl_PointCoord-0.5);
float a=1.-smoothstep(0.15,0.5,r);gl_FragColor=vec4(uCol*vA*a,1.);\n${pointsTail}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 4;
    scene.add(pts);
    return pts;
  })();
  /** Soft dust puffs kicked up at the feet (walking and running on paths, landing). */
  const puffs = (() => {
    if (art === 'low' || reducedMotion) return null;
    const N = 48;
    const pos = new Float32Array(N * 3).fill(0);
    const age = new Float32Array(N).fill(2);
    const size = new Float32Array(N).fill(0.3);
    const st = Array.from({ length: N }, () => ({ vx: 0, vy: 0, vz: 0, life: 1 }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aT', new THREE.BufferAttribute(age, 1));
    g.setAttribute('aS', new THREE.BufferAttribute(size, 1));
    const u = { uScale: pxScale, uCol: { value: lin(0.42, 0.34, 0.25) } };
    const m = new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: `attribute float aT;attribute float aS;uniform float uScale;varying float vT;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;
gl_PointSize=aT>=1.?0.:clamp(aS*(0.45+aT*1.4)*uScale/max(-mv.z,0.2),0.,220.);vT=aT;}`,
      fragmentShader: `uniform vec3 uCol;varying float vT;void main(){vec2 q=gl_PointCoord-0.5;float r=length(q);
float a=(1.-smoothstep(0.12,0.5,r))*(1.-vT)*smoothstep(0.,0.1,vT)*0.42;if(a<=0.003)discard;
gl_FragColor=vec4(uCol*(0.9+0.2*q.y),a);\n${pointsTail}`,
      transparent: true,
      depthWrite: false,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 2;
    scene.add(pts);
    let next = 0;
    let live = 0;
    const tint = { dirt: lin(0.5, 0.4, 0.28), stone: lin(0.55, 0.53, 0.5), grass: lin(0.38, 0.4, 0.26), wood: lin(0.45, 0.38, 0.3) };
    const light = new THREE.Color();
    return {
      spawn(x, y, z, n, spread, up, surface) {
        const tc = tint[surface];
        if (!tc) return;
        u.uCol.value.copy(tc).multiply(light);
        for (let k = 0; k < n; k++) {
          const i = next;
          next = (next + 1) % N;
          const a = Math.random() * Math.PI * 2;
          const sp = spread * (0.4 + Math.random() * 0.6);
          pos.set([x + Math.cos(a) * 0.12, y + 0.05, z + Math.sin(a) * 0.12], i * 3);
          st[i].vx = Math.cos(a) * sp;
          st[i].vz = Math.sin(a) * sp;
          st[i].vy = up * (0.5 + Math.random() * 0.5);
          st[i].life = 0.7 + Math.random() * 0.6;
          age[i] = 0;
          size[i] = 0.22 + Math.random() * 0.18;
        }
        live = N;
      },
      setLight(c) {
        light.copy(c);
      },
      update(dt) {
        if (!live) return;
        let any = 0;
        const damp = Math.exp(-dt * 3);
        for (let i = 0; i < N; i++) {
          if (age[i] >= 1) continue;
          any++;
          const s = st[i];
          age[i] = Math.min(1, age[i] + dt / s.life);
          pos[i * 3] += s.vx * dt;
          pos[i * 3 + 1] += s.vy * dt;
          pos[i * 3 + 2] += s.vz * dt;
          s.vx *= damp;
          s.vz *= damp;
          s.vy = s.vy * damp + 0.12 * dt;
        }
        g.attributes.position.needsUpdate = true;
        g.attributes.aT.needsUpdate = true;
        g.attributes.aS.needsUpdate = true;
        if (!any) live = 0;
      },
      dispose() {
        g.dispose();
        m.dispose();
      },
    };
  })();
  // footsteps, landings and what the feet stand on (dust here, footstep sounds through audioState)
  let surface = 'grass';
  let hSpeed = 0;
  let landedFlag = false;
  // the effects module's per-frame state (one object, reused)
  let vfxLanded = false;
  let vfxFocus = null;
  const vfxState = { player: { x: 0, y: 0, z: 0 }, speed: 0, air: false, landed: false, night: 0, focus: null, flight: false };
  let stepT = 0;

  // ------------------------------------------------------------ sky clock: day, golden hour, dusk, night
  // timeMode 'auto' follows the Asia/Jakarta clock (whatever the visitor's own zone): the sun moves, golden hour
  // warms and lengthens the shadows, night brings the moon and lanterns. 'day' and 'night' are the two fixed
  // moods the Night chip always had (the late-afternoon sun at SUN_POS, or moonlight from the same side).
  let timeMode = 'auto';
  const forcedHour = forcedHourFrom(typeof location !== 'undefined' ? location.search : '');
  let mix = 0; // night 0..1: what the other modules (atmos, grass, life, seasons, sound) are given
  let goldMix = 0; // golden hour / dawn 0..1
  let skyHour = Number.NaN;
  const glowDir = SUN_DIR.clone(); // the sun disc or the moon in the sky (its true place)
  const skyGoal = { night: 0, gold: 0, dir: SUN_DIR.clone(), glow: SUN_DIR.clone(), sky: SUN_DIR.clone() };
  // the true sun for the sky shader (below the horizon at night), eased like the others
  const skySun = SUN_DIR.clone();
  const NIGHT_SUN = new THREE.Vector3(0.35, -0.3, -0.89).normalize();
  const skyV = new THREE.Vector3();
  // the light (and its shadows) never grazes lower than ~12 degrees, so they stay inside the shadow box
  const LIGHT_MIN_EL = 0.21;
  function computeSkyGoal() {
    if (timeMode !== 'auto') {
      skyHour = Number.NaN;
      skyGoal.night = timeMode === 'night' ? 1 : 0;
      skyGoal.gold = 0;
      skyGoal.dir.copy(SUN_DIR);
      skyGoal.glow.copy(SUN_DIR);
      skyGoal.sky.copy(timeMode === 'night' ? NIGHT_SUN : SUN_DIR);
      return;
    }
    skyHour = forcedHour === forcedHour ? forcedHour : jakartaHour(Date.now());
    const m = skyMood(skyHour);
    const s = sunAt(skyHour);
    skyGoal.night = m.night;
    skyGoal.gold = m.gold;
    skyGoal.sky.fromArray(s.dir);
    // by night the moon takes over the light, standing where atmos draws it (SUN_POS)
    skyV.fromArray(s.dir).lerp(SUN_DIR, m.night).normalize();
    skyGoal.glow.copy(skyV);
    const el = Math.max(LIGHT_MIN_EL, s.el);
    const az = Math.atan2(s.dir[2], s.dir[0]);
    skyV.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).lerp(SUN_DIR, m.night).normalize();
    // the sun moves ~0.25 degrees a minute: turn the light (and re-snap its shadows) only every ~0.3 degrees
    if (skyV.angleTo(skyGoal.dir) > 0.005) skyGoal.dir.copy(skyV);
  }
  /** Ease the mood toward the goal; returns whether anything changed. */
  function stepSky(dt, snap) {
    const k = snap || reducedMotion ? 1 : Math.min(1, dt * 2.5);
    let changed = false;
    const ease = (cur, goal) => {
      if (Math.abs(goal - cur) <= 0.0005) {
        if (cur !== goal) changed = true;
        return goal;
      }
      changed = true;
      return cur + (goal - cur) * k;
    };
    mix = ease(mix, skyGoal.night);
    goldMix = ease(goldMix, skyGoal.gold);
    if (skySun.angleTo(skyGoal.sky) > 1e-4) {
      skySun.lerp(skyGoal.sky, k).normalize();
      changed = true;
    }
    if (glowDir.angleTo(skyGoal.glow) > 1e-4) {
      glowDir.lerp(skyGoal.glow, k).normalize();
      changed = true;
    }
    if (lightDir.angleTo(skyGoal.dir) > 1e-4) {
      skyV.copy(lightDir).lerp(skyGoal.dir, k).normalize();
      aimLight(skyV);
      changed = true;
    }
    return changed;
  }
  /** out = day → golden (by goldMix) → night (by mix). */
  const mood3 = (out, d, g, n) => out.lerpColors(d, g, goldMix).lerp(n, mix);
  const hazeA = new THREE.Color();
  const hazeB = new THREE.Color();
  const sunAir = new THREE.Color();
  function applyMood() {
    const m = mix;
    const g = goldMix;
    skyU.uSunW.value.copy(glowDir);
    physU.sunPosition.value.copy(skySun);
    physU.uNight.value = m;
    // haze and fog = the sky's own horizon (beside the sun, and toward it), then night
    {
      const sa = [skySun.x, skySun.y, skySun.z];
      const az = Math.atan2(skySun.z, skySun.x);
      skyToScene([Math.cos(az + 1.9) * 0.9995, 0.03, Math.sin(az + 1.9) * 0.9995], sa, SKY_P, hazeA);
      skyToScene([Math.cos(az) * 0.9995, 0.03, Math.sin(az) * 0.9995], sa, SKY_P, hazeB);
      hazeB.sub(hazeA).multiplyScalar(1 / 0.92).add(hazeA);
      skyU.uHor.value.copy(hazeA).lerp(MOOD.nightHor, m);
      skyU.uSunHaze.value.copy(hazeB).lerp(MOOD.nightSunHaze, m);
      skyU.uZen.value.copy(MOOD.nightZen);
      sunThroughAir([skySun.x, Math.max(skySun.y, 0.06), skySun.z], SKY_P, sunAir);
    }
    skyU.uSunCol.value.copy(sunAir).lerp(MOOD.moon, m);
    skyU.uDisc.value = lerp(1, 0.3, m);
    mood3(skyU.uGroundCol.value, MOOD.dayGround, MOOD.goldGround, MOOD.nightGround);
    skyU.cloud.value = lerp(1, 0.2, m);
    scene.fog.color.copy(skyU.uHor.value);
    sun.color.copy(sunAir).lerp(MOOD.moon, m);
    sun.intensity = lerp(lerp(4.0, 3.2, g), 0.55, m);
    hemi.intensity = lerp(1.0, 0.5, m);
    mood3(hemi.color, MOOD.dayHemi, MOOD.goldHemi, MOOD.nightHemi);
    mood3(hemi.groundColor, MOOD.dayGround, MOOD.goldGround, MOOD.nightGround);
    if (envTex) {
      mood3(artU.uEnvTint.value, MOOD.dayEnv, MOOD.goldEnv, MOOD.nightEnv);
      scene.environmentIntensity = (artU.uEnvTint.value.r + artU.uEnvTint.value.g + artU.uEnvTint.value.b) / 3;
    }
    artU.uCloudSh.value = lerp(lerp(0.35, 0.2, g), 0, m);
    mood3(artU.uFogLow.value, MOOD.dayCloud, MOOD.goldCloud, MOOD.nightCloud);
    mood3(artU.uFoam.value, MOOD.dayFoam, MOOD.goldFoam, MOOD.nightFoam);
    mood3(dustU.uCol.value, MOOD.dayDust, MOOD.goldDust, MOOD.nightDust).multiplyScalar(lerp(1, 0.5, m));
    puffs?.setLight(tmpC.lerpColors(lin(1.1, 1.0, 0.88), lin(1.15, 0.86, 0.66), g).lerp(lin(0.16, 0.19, 0.34), m));
    stars.material.opacity = m * 0.55;
    for (const mm of mistMeshes) mm.material.color.setRGB(1, 1, 1).lerp(MOOD.goldHor, g * 0.35).lerp(MOOD.nightHor, m * 0.8);
    renderer.toneMappingExposure = lerp(lerp(1.1, 1.14, g), 1.35, m);
    if (bloom) bloom.strength = lerp(lerp(0.22, 0.27, g), 0.42, m);
    // lanterns, windows and screens: faint by day, lit at dusk, bright and blooming at night
    glowI = lerp(lerp(0.25, 0.6, g), 2.1, m);
    bucketMat('glow').emissiveIntensity = glowI;
    for (const t of liveGlow) if (t.userData.kind === 'glow') t.emissiveIntensity = glowI;
    if (glowSprites) glowSprites.material.uniforms.uI.value = THREE.MathUtils.clamp((glowI - 0.4) / 1.7, 0, 1) * 0.5;
  }
  /** What atmos (clouds, mist, glow) is given: 0 day, 0.5 golden, 1 night. */
  const atmosMood = () => mix + (1 - mix) * 0.5 * goldMix;
  const tmpC = new THREE.Color();
  let glowI = 0.25;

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
    {
      const db = renderer.getDrawingBufferSize(new THREE.Vector2());
      pxScale.value = db.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    }
    bloom?.resolution.set(w, h);
    if (pondRefl) {
      const db = renderer.getDrawingBufferSize(new THREE.Vector2());
      pondRefl.refl.getRenderTarget().setSize(Math.max(64, db.x >> 1), Math.max(64, db.y >> 1));
    }
    camera.aspect = w / h;
    narrow = camera.aspect < 0.9;
    setOffset();
  }
  /** f: how far the read view's offset is in (1 while reading; a travel flight eases it in as it lands). */
  function setOffset(f = focus ? 1 : 0) {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    // while reading, the board sits beside the panel (right panel on wide screens, bottom sheet on narrow ones)
    if (f > 0 && !narrow) camera.setViewOffset(w, h, w * 0.2 * f, 0, w, h);
    else if (f > 0 && narrow) camera.setViewOffset(w, h, 0, h * 0.22 * f, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  /** The read view of an item: the camera in front of the board, looking at it. */
  function focusView(it, outPos, outLook) {
    const fx = Math.sin(it.ry);
    const fz = Math.cos(it.ry);
    const d = it.dist * (narrow ? 1.35 : 1);
    const fy = it.y + it.focusY;
    outLook.set(it.x, fy, it.z);
    outPos.set(it.x + fx * d, fy + (it.lift ?? 0.35), it.z + fz * d);
  }
  function cameraGoal() {
    const p = player ? player.object3d.position : new THREE.Vector3(SPAWN.x, lookFoot, SPAWN.z);
    if (focus) {
      focusView(focus, wantPos, wantLook);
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
      // the arrival gate's beams and roof: duck under them like under leaves (never sit inside the roof)
      if (GATE) {
        const gx = x - GATE.x;
        const gz = z - GATE.z;
        const lx = gx * Math.cos(GATE.ry) - gz * Math.sin(GATE.ry);
        const lz = gx * Math.sin(GATE.ry) + gz * Math.cos(GATE.ry);
        const gy = y - GATE.y;
        if (Math.abs(lx) < 2.3 && Math.abs(lz) < 0.6 && gy > 2.2 && gy < 3.35)
          return { keep, canopy: false };
      }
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
    if (flight) return;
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
    if (focus || flight) return;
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
  let skyCheckT = 0;
  // ------------------------------------------------------------ dynamic resolution
  const search = typeof location !== 'undefined' ? location.search : '';
  const prCap = Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio);
  const dynMinFrac = art === 'high' ? 0.6 : 0.75;
  const dynSlowMs = art === 'high' ? 19 : 22;
  const dynRes = /[?&]dynres=off\b/.test(search)
    ? null
    : createDynRes({
        cap: prCap,
        minFrac: dynMinFrac,
        slowMs: dynSlowMs,
        dpr: window.devicePixelRatio || 1,
      });
  // ------------------------------------------------------------ adaptive quality
  // Frames still slow at the lowest resolution for 4 s in a row: drop one more costly feature, a step at a
  // time, without new shaders (no compile hitch): high: the sun shafts and some grass, then the 1024 shadow
  // map; phones: half the grass, then a 512 shadow map.
  let degrade = 0;
  let slowAtFloor = 0;
  // (the realism features go first: GTAO and the pond mirror, then half the leaf cards)
  const halveCards = () => {
    for (const im of leafCards?.meshes || []) im.count = Math.floor(im.count / 2);
  };
  const degradeSteps =
    art === 'high'
      ? [
          () => {
            if (scenePass) scenePass.aoAmount.value = 0;
            if (pondRefl) pondRefl.off = true;
          },
          () => {
            if (shafts) shafts.enabled = false;
            grass?.setDensity?.(0.6);
            halveCards();
          },
          () => setShadowRes(1024),
        ]
      : [() => grass?.setDensity?.(0.5), halveCards, () => setShadowRes(512)];
  function setShadowRes(r) {
    if (!quality.shadows || sun.shadow.mapSize.x <= r) return;
    sun.shadow.mapSize.set(r, r);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    shadowTexel = (shadowHalf * 2) / r;
    shadowFrame = 99; // redraw it now
  }
  // reading a board: the view stands still behind the panel, so the loop draws every other frame
  let throttled = false;
  let skipNext = false;
  // frames since the shadow map was last drawn; whether this frame redraws it
  let shadowFrame = 99;
  let shadowDue = false;
  // testing: ?frametime=30 pretends every frame took 30 ms (headless GPUs are far too slow to judge)
  let fakeFrameMs = (() => {
    const m = /[?&]frametime=([0-9.]+)/.exec(search);
    return m ? Number.parseFloat(m[1]) || 0 : 0;
  })();
  let lastFrameAt = 0;
  function setRatio(r) {
    renderer.setPixelRatio(r);
    composer?.setPixelRatio(r);
    resize();
  }
  function frame() {
    raf = 0;
    if (disposed || !visible || document.hidden) return;
    if (focus && focusT > 1.5 && !flight) {
      // reading a board (the camera has settled): half rate
      throttled = true;
      skipNext = !skipNext;
      if (skipNext) {
        raf = requestAnimationFrame(frame);
        return;
      }
    } else if (throttled) {
      throttled = false;
      lastFrameAt = 0;
      dynRes?.reset(performance.now());
    }
    const dt = Math.min(clock.getDelta(), 0.1);
    {
      // dynamic resolution: a steady ~1 s average of slow frames lowers the pixel ratio a step at a time
      const now = performance.now();
      const fdt = lastFrameAt ? now - lastFrameAt : 0;
      lastFrameAt = now;
      if (dynRes && fdt > 0 && !throttled) {
        const ft = fakeFrameMs > 0 ? fakeFrameMs : fdt;
        const r = dynRes.sample(ft, now);
        if (r) setRatio(r);
        // adaptive quality: still slow at the lowest resolution
        if (dynRes.scale <= prCap * dynMinFrac + 1e-3 && dynRes.avg > dynSlowMs) slowAtFloor ||= now;
        else slowAtFloor = 0;
        if (slowAtFloor && now - slowAtFloor > 4000 && degrade < degradeSteps.length) {
          try {
            degradeSteps[degrade]();
          } catch (err) {
            console.warn('[village] quality step:', err);
          }
          degrade++;
          slowAtFloor = 0;
          dynRes.reset(now);
        }
      }
    }
    const t = clock.elapsedTime;
    skyU.time.value = t;
    windU.value = reducedMotion ? 0 : t;
    if (texState.done && artU.uTexFade.value < 1) artU.uTexFade.value = reducedMotion ? 1 : Math.min(1, artU.uTexFade.value + dt / 1.2);
    if (!reducedMotion) life.update(dt, t, player ? player.object3d.position : camLook, mix);
    atmos.update(dt, t, camera, atmosMood());
    if (atmosGlow) atmosGlow.material.uniforms.uCenter.value.copy(camera.position).addScaledVector(glowDir, 150);
    if (atmosShafts) atmosShafts.visible = glowDir.dot(SUN_DIR) > 0.975;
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
      if (!focus && !flight) {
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
      player.update(dt, vel, camera, feet);
      // feet: follow the ground, or fly a jump / fall arc and land on whatever ground is below
      const wasAir = feet.air;
      const fallV = feet.vy;
      stepVertical(feet, groundAt(pos.x, pos.z), dt, GRAVITY);
      hSpeed = Math.hypot(vel.x, vel.z);
      surface = surfaceAt(pos.x, pos.z, feet.footY);
      if (wasAir && !feet.air) {
        landedFlag = true;
        vfxLanded = true;
        // landing: a ring of dust (more after a long fall)
        const hard = THREE.MathUtils.clamp(-fallV / 9, 0.3, 1);
        if (surface !== 'water') puffs?.spawn(pos.x, feet.footY, pos.z, Math.round(4 + 6 * hard), 1.4 * hard, 0.3, surface);
        stepT = 0;
      } else if (!feet.air && hSpeed > 1.2 && (surface === 'dirt' || (surface === 'grass' && hSpeed > RUN_SPEED * 0.85))) {
        // footsteps on paths kick up a little dust; running more of it
        stepT -= dt;
        if (stepT <= 0) {
          const run = hSpeed > (WALK_SPEED + RUN_SPEED) / 2;
          stepT = run ? 0.3 : 0.44;
          puffs?.spawn(pos.x - (vel.x / hSpeed) * 0.15, feet.footY, pos.z - (vel.z / hSpeed) * 0.15, run ? 2 : 1, run ? 0.5 : 0.3, 0.25, surface);
        }
      }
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
        artU.uPlayer.value.set(pos.x, gy, pos.z, (quality.shadows ? 0.16 : 0.42) * k * (player.object3d.visible ? 1 : 0));
      }
      // the camera ignores the rise of a jump, follows falls at once and eases onto new ground
      const camFoot = feet.air ? Math.min(feet.footY, lastGroundY) : feet.footY;
      lookFoot = reducedMotion
        ? camFoot
        : smoothDamp(lookFoot, camFoot, lookVel, camFoot < lookFoot ? 0.09 : 0.17, dt);
      const n = focus || flight ? null : findNear(pos);
      if (n?.id !== near?.id) {
        near = n;
        onNear?.(n ? { id: n.id } : null);
        fxCall((fx) => fx.near(groupOf(n?.id)));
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
    if (flight) {
      const landed = stepFlight(dt);
      camPos.copy(flyPos);
      camLook.copy(flyLook);
      if (landed) finishFlight();
    }
    if (!focus) {
      // while it trails, the camera may swing over a terrace: keep it out of the ground there too
      const g = groundAt(camPos.x, camPos.z);
      if (g === g && camPos.y < g + CAM_CLEAR) camPos.y = g + CAM_CLEAR;
    }
    camera.position.copy(camPos);
    camera.lookAt(camLook);

    // the sky clock: a new goal about once a second, eased in; the mood only re-applies when it moved
    if (t >= skyCheckT) {
      computeSkyGoal();
      skyCheckT = t + 1;
    }
    if (stepSky(dt, false)) applyMood();
    if (env?.update(performance.now(), skySun, mix + goldMix * 0.3)) farShadowDirty = true;
    if (!reducedMotion) {
      for (const s of spinners) s.o.rotation.y += dt * s.s;
      for (const b of bobbers) b.o.position.y = b.y + Math.sin(t * 2 + b.ph) * 0.05;
      for (const r of rollers) r.o.rotation[r.axis] += dt * r.s;
    }
    // the skill objects: told when their group's board is being read, animated every frame
    if (skillFx) {
      const fg = groupOf(focus?.id);
      if (fg !== fxActive) {
        fxActive = fg;
        fxCall((fx) => (fg ? fx.activate(fg) : fx.deactivate()));
      }
      const pp = player?.object3d.position;
      fxCall((fx) => fx.update(dt, t, camera, pp ? { x: pp.x, y: pp.y, z: pp.z } : null, mix));
    }
    const blinkOn = reducedMotion || Math.sin(t * 3) > -0.2;
    const blinkI = blinkOn ? lerp(0.9, 2.0, mix) : 0;
    bucketMat('blink').emissiveIntensity = blinkI;
    for (const m of liveGlow) if (m.userData.kind === 'blink') m.emissiveIntensity = blinkI;
    if (glowSprites) glowSprites.material.uniforms.uBlink.value = blinkOn ? 1 : 0;

    // the shadow box follows the player, pushed ahead along the view so what is seen gets the texels
    camFwd.set(camLook.x - camPos.x, 0, camLook.z - camPos.z);
    if (camFwd.lengthSq() > 1e-6) camFwd.normalize();
    if (quality.shadows) {
      // The shadow map is redrawn every frame while the player moves, jumps or the camera flies (their
      // shadow must not lag); while the player stands, every 2nd frame (3rd on phones): swaying leaves and the
      // idle pose move slowly. The box moves only when the map is redrawn, so the two always match.
      const still = !flight && hSpeed < 0.05 && !feet.air;
      shadowFrame++;
      if (shadowFrame >= (still ? (art === 'high' ? 2 : 3) : 1)) {
        shadowFrame = 0;
        const c = player ? player.object3d.position : camLook;
        const ahead = shadowHalf * 0.4;
        fitShadow(c.x + camFwd.x * ahead, player ? feet.footY : c.y, c.z + camFwd.z * ahead);
        shadowDue = true;
      }
    }
    if (dust) {
      dustU.uTime.value = t;
      dustU.uCenter.value.set(camPos.x + camFwd.x * dustU.uBox.value.x * 0.6, camPos.y - 0.6, camPos.z + camFwd.z * dustU.uBox.value.z * 0.6);
    }
    puffs?.update(dt);
    if (shafts) {
      // the sun's place on screen; the shafts fade as it leaves the view and at night
      sunScreen.copy(camera.position).addScaledVector(glowDir, 150).project(camera);
      camera.getWorldDirection(tmp);
      const facing = THREE.MathUtils.smoothstep(tmp.dot(glowDir), 0.15, 0.6);
      const onScreen = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(sunScreen.x), Math.abs(sunScreen.y)), 1.0, 1.7);
      shafts.sun.set(sunScreen.x * 0.5 + 0.5, sunScreen.y * 0.5 + 0.5);
      shafts.strength = 0.9 * facing * onScreen * (1 - mix);
    }

    // ---- VFX HOOK: per-frame update of the effects module
    if (vfx) {
      try {
        const pp = player?.object3d.position;
        const fk = focus?.id ?? null;
        if (fk !== vfxFocus) {
          vfxFocus = fk;
          vfx.setFocus?.(focus ? { x: focus.x, y: (focus.y ?? 0) + (focus.focusY ?? 1), z: focus.z } : null);
        }
        vfxState.player.x = pp ? pp.x : 0;
        vfxState.player.y = pp ? feet.footY : 0;
        vfxState.player.z = pp ? pp.z : 0;
        vfxState.speed = hSpeed;
        vfxState.air = feet.air;
        vfxState.landed = vfxLanded;
        vfxState.night = mix;
        vfxState.focus = fk;
        vfxState.flight = !!flight;
        vfx.update(dt, t, vfxState);
      } catch (err) {
        console.warn('[village] vfx stopped:', err);
        try {
          vfx.dispose();
        } catch {}
        vfx = null;
      }
    }
    vfxLanded = false;
    placeLabels();
    if (shadowDue) {
      shadowDue = false;
      renderShadows();
    }
    renderPondReflection(dt);
    if (composer) composer.render();
    else renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (!raf && !disposed) {
      // the loop slept (off screen, another tab): the first frames after waking don't count
      lastFrameAt = 0;
      dynRes?.reset(performance.now());
      clock.getDelta();
      raf = requestAnimationFrame(frame);
    }
  }

  resize();
  cameraGoal();
  camPos.copy(wantPos);
  camLook.copy(wantLook);
  computeSkyGoal();
  stepSky(0, true);
  applyMood();
  env?.update(0, skySun, mix + goldMix * 0.3, true);
  start();

  const api = {
    ready,
    /** Today's holiday ('christmas' | 'newyear' | 'imlek' | 'lebaran' | 'merdeka') or null, for the greeting. */
    season,
    /** The Night chip's old switch: true = 'night', false = 'day' (fixed moods, the clock no longer drives it). */
    setNight(v) {
      api.setTimeMode(v ? 'night' : 'day');
    },
    /** 'auto' (default): the sky follows the Asia/Jakarta clock; 'day' / 'night': fixed moods. */
    setTimeMode(mode) {
      const m = mode === 'day' || mode === 'night' ? mode : 'auto';
      if (m === timeMode) return;
      timeMode = m;
      computeSkyGoal();
      skyCheckT = 0;
      start();
    },
    timeMode() {
      return timeMode;
    },
    /** The sky right now: mode, Jakarta hour (NaN unless auto), night 0..1, gold 0..1, isNight (night > 0.5). */
    skyState() {
      return { mode: timeMode, hour: skyHour, night: mix, gold: goldMix, isNight: mix > 0.5 };
    },
    setLabels(text) {
      buildLabels(text || {});
    },
    /**
     * Travel to an item and read it: a short camera flight over the island (1.2-2 s) that lands in the read
     * view and then opens it (onOpen); under reduced motion it jumps there at once. Input is ignored on the way;
     * close() (Escape) lands at once.
     */
    goTo(id) {
      const it = items.find((i) => i.id === id);
      if (!it || !player) return false;
      if (reducedMotion) {
        flight = null;
        // stand on the item's own tier, even where the ground in front of it is a step lower or higher
        moveTo(it, standFor(it));
        open(it);
        onOpen?.(it.id);
        focusT = 1;
        return true;
      }
      startFlight(it);
      return true;
    },
    /** True while a goTo flight is on its way. */
    traveling() {
      return !!flight;
    },
    /**
     * Where an item is from the player, for a compass: dist (m on the ground, to its edge), dy (its y minus the
     * feet's), angle (radians from the camera's view on the ground, 0 ahead, + to the right), onScreen.
     */
    navInfo(id) {
      if (!player) return null;
      const p = player.object3d.position;
      let best = null;
      let bd = Infinity;
      for (const it of items) {
        if (it.id !== id) continue;
        const d = Math.hypot(it.x - p.x, it.z - p.z);
        if (d < bd) {
          bd = d;
          best = it;
        }
      }
      if (!best) return null;
      let fx = camLook.x - camPos.x;
      let fz = camLook.z - camPos.z;
      const fl = Math.hypot(fx, fz);
      if (fl > 1e-6) {
        fx /= fl;
        fz /= fl;
      } else {
        fx = -Math.sin(yaw);
        fz = -Math.cos(yaw);
      }
      const vx = best.x - p.x;
      const vz = best.z - p.z;
      navV.set(best.x, best.y + 1.2, best.z).project(camera);
      return {
        dist: Math.max(0, bd - (best.radius || 0)),
        dy: best.y - feet.footY,
        angle: Math.atan2(vx * -fz + vz * fx, vx * fx + vz * fz),
        onScreen: navV.z < 1 && Math.abs(navV.x) <= 1 && Math.abs(navV.y) <= 1,
      };
    },
    /** Boards already read: their markers turn small and teal, the minimap ticks their dots. */
    setVisited(ids) {
      visitedIds.clear();
      for (const id of ids || []) visitedIds.add(id);
      markers.refresh();
      minimap.setVisited([...visitedIds]);
    },
    /** The tour's next board (or null): its marker pulses brighter and the minimap rings its dot. */
    setGoal(id) {
      goalId = id || null;
      markers.refresh();
      minimap.setGoal(goalId);
    },
    /** Testing: pretend every frame took `ms` (0 / null: measure the real frames). */
    debugFrameTime(ms) {
      fakeFrameMs = Number(ms) > 0 ? Number(ms) : 0;
    },
    /** Play mode: the page no longer scrolls, so plain wheel zooms and touch drags tilt the camera too. */
    setPlaying(v) {
      playing = Boolean(v);
      controls.setPlaying(playing);
      minimap.setVisible(playing);
      if (playing) player?.ready?.(); // a quick salute to the camera as play starts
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
    /**
     * For the footstep and ambience sounds: the player (x, y, z feet), the camera's yaw, horizontal speed
     * (m/s), running, airborne, landed (true once, on the first call after a landing), surface underfoot
     * ('grass' | 'dirt' | 'stone' | 'wood' | 'water'), night mix 0..1, play mode, the board being read.
     */
    audioState() {
      const p = player?.object3d.position;
      const landed = landedFlag;
      landedFlag = false;
      return {
        x: p ? p.x : SPAWN.x,
        y: p ? feet.footY : yOf(SPAWN),
        z: p ? p.z : SPAWN.z,
        yaw,
        speed: hSpeed,
        running: hSpeed > WALK_SPEED * 1.15 || (hSpeed > 0.5 && controls.running()),
        air: feet.air,
        landed,
        surface,
        night: mix,
        playing,
        focus: focus?.id ?? null,
      };
    },
    /**
     * Debug: what one frame costs the GPU from the current camera. Renders the scene three times (main view
     * only, with the shadow pass, the whole frame with post) and reads renderer.info; memory is an estimate
     * from the sizes of the buffers, textures and render targets in use.
     */
    perfStats() {
      const info = renderer.info;
      const sm = renderer.shadowMap;
      const au = sm.autoUpdate;
      const ar = info.autoReset;
      info.autoReset = false;
      const read = () => ({ calls: info.render.calls, triangles: info.render.triangles, points: info.render.points, lines: info.render.lines });
      const programsBefore = info.programs?.length ?? null;
      // the shadow box where the loop would put it for this view
      if (quality.shadows) {
        const c = player ? player.object3d.position : camLook;
        fitShadow(c.x + camFwd.x * shadowHalf * 0.4, player ? feet.footY : c.y, c.z + camFwd.z * shadowHalf * 0.4);
      }
      // the high tier draws the scene into its post target (other shader variants than the screen's)
      const prevRT = renderer.getRenderTarget();
      if (scenePass) renderer.setRenderTarget(scenePass.rt);
      sm.autoUpdate = false;
      sm.needsUpdate = false;
      info.reset();
      renderer.render(scene, camera);
      const main = read();
      info.reset();
      renderShadows();
      renderer.render(scene, camera);
      const withShadow = read();
      renderer.setRenderTarget(prevRT);
      sm.autoUpdate = au;
      info.reset();
      renderShadows();
      if (composer) composer.render();
      else renderer.render(scene, camera);
      const frameCost = read();
      info.autoReset = ar;
      const shadow = { calls: withShadow.calls - main.calls, triangles: withShadow.triangles - main.triangles };
      // memory estimate
      const bpp = (t) => (t === THREE.HalfFloatType ? 8 : t === THREE.FloatType ? 16 : 4);
      const geos = new Set();
      const texs = new Set();
      let shown = 0;
      scene.traverse((o) => {
        if (o.geometry) geos.add(o.geometry);
        if (o.isMesh || o.isPoints || o.isSprite || o.isLine) if (o.visible) shown++;
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
          for (const v of Object.values(m)) if (v?.isTexture) texs.add(v);
          for (const u of Object.values(m.uniforms || {})) if (u?.value?.isTexture) texs.add(u.value);
        }
      });
      for (const u of Object.values(artU)) if (u?.value?.isTexture) texs.add(u.value);
      if (scene.environment) texs.add(scene.environment);
      let geoBytes = 0;
      for (const g of geos) {
        for (const a of Object.values(g.attributes)) geoBytes += a.array?.byteLength || 0;
        if (g.index) geoBytes += g.index.array.byteLength;
        if (g.isInstancedBufferGeometry) continue;
      }
      scene.traverse((o) => {
        if (o.isInstancedMesh) geoBytes += o.instanceMatrix.array.byteLength + (o.instanceColor?.array.byteLength || 0);
      });
      let texBytes = 0;
      const texList = [];
      for (const t of texs) {
        const img = t.image;
        const w = img?.width || 0;
        const h = img?.height || 0;
        const mip = t.generateMipmaps && t.minFilter !== THREE.LinearFilter && t.minFilter !== THREE.NearestFilter ? 4 / 3 : 1;
        const b = w * h * bpp(t.type) * mip * (t.isDataArrayTexture || t.isData3DTexture ? img.depth || 1 : 1);
        texBytes += b;
        texList.push(`${t.name || t.constructor.name} ${w}x${h}`);
      }
      const rts = new Set();
      if (sun.shadow.map) rts.add(sun.shadow.map);
      if (composer) {
        rts.add(composer.renderTarget1);
        rts.add(composer.renderTarget2);
        for (const pass of composer.passes) {
          for (const v of Object.values(pass)) {
            if (v?.isWebGLRenderTarget) rts.add(v);
            if (Array.isArray(v)) for (const x of v) if (x?.isWebGLRenderTarget) rts.add(x);
          }
        }
      }
      let rtBytes = 0;
      for (const rt of rts) {
        const s = rt.samples > 0 ? rt.samples + 1 : 1;
        rtBytes += rt.width * rt.height * (bpp(rt.texture.type) + (rt.depthBuffer ? 4 : 0)) * s;
      }
      const db = renderer.getDrawingBufferSize(new THREE.Vector2());
      const fbBytes = db.x * db.y * 8 * (quality.antialias && !composer ? 5 : 1);
      const mb = (b) => +(b / 1048576).toFixed(2);
      return {
        main,
        shadow,
        frame: frameCost,
        post: { calls: frameCost.calls - withShadow.calls },
        programs: programsBefore,
        programList: (info.programs || []).map((pr) => `${pr.name || pr.cacheKey.slice(0, 18).replace(/[^\w-]/g, '')} x${pr.usedTimes}`),
        geometries: info.memory.geometries,
        textures: info.memory.textures,
        visibleObjects: shown,
        drawingBuffer: [db.x, db.y],
        memMB: { geometry: mb(geoBytes), textures: mb(texBytes), renderTargets: mb(rtBytes), framebuffer: mb(fbBytes), total: mb(geoBytes + texBytes + rtBytes + fbBytes) },
        marks,
        textures: { loaded: texState.loaded, failed: texState.failed, bytes: texState.bytes, fade: artU.uTexFade.value },
        exposure: (() => {
          if (!scenePass?.lum) return null;
          const t = scenePass.adapt[scenePass.adaptI];
          const buf = new Uint16Array(4);
          try {
            renderer.readRenderTargetPixels(t, 0, 0, 1, 1, buf);
            const a = THREE.DataUtils.fromHalfFloat(buf[0]);
            return { adapted: +a.toFixed(4), key: scenePass.key.value, factor: +Math.min(1.55, Math.max(0.78, (scenePass.key.value / a) ** 0.5)).toFixed(3) };
          } catch {
            return null;
          }
        })(),
        texList,
        rtList: [...rts].map((rt) => `${rt.texture.name || 'rt'} ${rt.width}x${rt.height} s${rt.samples} ${rt.texture.type === THREE.HalfFloatType ? 'half' : 'u8'}${rt.depthBuffer ? ' d' : ''}`),
        top: (() => {
          // what draws the most triangles from this camera (frustum-tested like the renderer does)
          const fr = new THREE.Frustum().setFromProjectionMatrix(
            new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
          );
          const rows = [];
          scene.traverseVisible((o) => {
            if (!o.isMesh || !o.geometry) return;
            const g = o.geometry;
            let n = (g.index ? g.index.count : g.attributes.position?.count || 0) / 3;
            n = Math.min(n, g.drawRange.count / 3);
            const inst = o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1;
            let inView = true;
            if (o.frustumCulled) {
              if (!g.boundingSphere) g.computeBoundingSphere();
              const sp = g.boundingSphere.clone().applyMatrix4(o.matrixWorld);
              inView = fr.intersectsSphere(sp);
            }
            rows.push({ name: o.name || o.parent?.name || o.material?.type, tris: Math.round(n * inst), inView, cast: o.castShadow, culls: o.frustumCulled, prog: o.material?.customProgramCacheKey?.() || o.material?.type });
          });
          rows.sort((a, b) => b.tris - a.tris);
          return rows.slice(0, 25);
        })(),
      };
    },
    /** Debug: stand the player at (x, z) and put the camera at yaw / pitch / distance at once (no easing). */
    debugView(x, z, y, yw, pt, dist) {
      if (flight) finishFlight();
      focus = null;
      target = null;
      placePlayer(x, z, y);
      if (Number.isFinite(yw)) yaw = yawGoal = yw;
      if (Number.isFinite(pt)) pitch = pitchGoal = pt;
      if (Number.isFinite(dist)) camDist = THREE.MathUtils.clamp(dist, CAM_DIST_MIN, CAM_DIST_MAX);
      cameraGoal();
      camPos.copy(wantPos);
      camLook.copy(wantLook);
      start();
    },
    /** Debug: the PBR texture sets (which loaded, bytes, fade 0..1). */
    debugTextures() {
      return { loaded: texState.loaded, failed: texState.failed, bytes: texState.bytes, fade: artU.uTexFade.value, started: texState.started, done: texState.done };
    },
    /** Debug: programs compiled so far and the last render's draw calls. */
    debugRenderer() {
      return { programs: renderer.info.programs?.length ?? null, calls: renderer.info.render.calls, marks };
    },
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
        flight: flight ? { id: flight.it.id, t: flight.t, dur: flight.dur, moved: flight.moved } : null,
        playerScale: player ? player.object3d.scale.x : null,
        playerVisible: player ? player.object3d.visible : null,
        sky: { mode: timeMode, hour: skyHour, night: mix, gold: goldMix, light: lightDir.toArray(), glow: glowDir.toArray() },
        // dynamic resolution: pixel ratio now, its share of the tier's cap, the ~1 s average frame time (ms)
        pixelRatio: renderer.getPixelRatio(),
        resScale: renderer.getPixelRatio() / prCap,
        frameMs: dynRes ? dynRes.avg : null,
        visited: [...visitedIds],
        goal: goalId,
        skillFx: !!skillFx,
        vfx: !!vfx,
        degrade,
        throttled,
        grassDensity: grass?.density ?? null,
        shadowRes: sun.shadow.mapSize.x,
      };
    },
    close() {
      if (flight) {
        finishFlight();
        start();
        return;
      }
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
      shafts?.dispose();
      puffs?.dispose();
      life.dispose();
      atmos.dispose();
      markers.dispose();
      minimap.dispose();
      try {
        skillFx?.dispose();
      } catch {}
      skillFx = null;
      try {
        vfx?.dispose();
      } catch {}
      vfx = null;
      composer?.dispose();
      renderer.dispose();
    },
  };
  return api;
}

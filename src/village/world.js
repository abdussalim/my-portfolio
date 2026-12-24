// Village world: a small walkable three.js village in an original anime cel-shaded look. Every building, prop,
// skill object, the ground and the player character are modelled in SCULTA (sources in /sculta, built to
// /public/models/*.glb by `npm run models`). The player walks with keys, the touch joystick or tap-to-move;
// reading a notice board zooms the camera in and hands over to the HTML panel (onOpen).
//
// Light on phones: static meshes are baked into a handful of merged meshes with vertex colours (a few draw calls
// in all), cel-shading uses one shared 3-step gradient, outlines are inverted hulls, shadows and bloom only on
// high-tier devices, pixel ratio capped, and the loop sleeps while the village is off screen.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createControls } from './controls.js';
import * as layout from './layout.js';
import { createAtmosphere } from './atmos.js';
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
};
const lerp = THREE.MathUtils.lerp;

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
      vertexShader: 'varying vec3 d;void main(){d=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      // painted gradient with a warm band at the horizon and flat, hard-edged anime clouds
      fragmentShader: [
        'uniform vec3 top;uniform vec3 bot;uniform float cloud;uniform float time;varying vec3 d;',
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

  // ------------------------------------------------------------ cel-shading
  // hard two-tone anime ramp with a thin bright band where the sun hits straight on
  const gradient = new THREE.DataTexture(
    new Uint8Array([110, 110, 110, 255, 110, 110, 110, 255, 228, 228, 228, 255, 228, 228, 228, 255, 255, 255, 255, 255]),
    5,
    1,
  );
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.needsUpdate = true;

  const outlineMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { color: { value: new THREE.Color('#1a1626') }, thick: { value: 0.0048 } },
    vertexShader:
      'uniform float thick;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vec3 n=normalize(normalMatrix*normal);' +
      'mv.xyz+=n*thick*clamp(-mv.z,1.,40.);gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'uniform vec3 color;void main(){gl_FragColor=vec4(color,1.);}',
  });

  // wind: foliage (leaf_* materials) sways; baked geometry is in world space, so position is world position
  const windU = { value: 0 };
  const outlineWind = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { color: outlineMat.uniforms.color, thick: outlineMat.uniforms.thick, uWind: windU },
    vertexShader:
      'uniform float thick;uniform float uWind;void main(){vec3 pp=position;float wh=clamp(0.2+(pp.y-0.3)*0.3,0.,1.);pp.x+=sin(uWind*1.7+pp.x*0.45+pp.z*0.3)*0.05*wh;pp.z+=cos(uWind*1.3+pp.x*0.3-pp.z*0.5)*0.04*wh;' +
      'vec4 mv=modelViewMatrix*vec4(pp,1.);vec3 n=normalize(normalMatrix*normal);' +
      'mv.xyz+=n*thick*clamp(-mv.z,1.,40.);gl_Position=projectionMatrix*mv;}',
    fragmentShader: outlineMat.fragmentShader,
  });

  /** Outline hull for one geometry: smooth normals over welded positions, so flat-shaded edges leave no gaps. */
  // the player gets a finer line, so spiky hair keeps its points
  const outlineFine = outlineMat.clone();
  outlineFine.uniforms.thick.value = 0.0028;
  function addOutline(mesh, mat = outlineMat) {
    if (!quality.outlines) return;
    // plain float copy: decoded meshopt attributes can be interleaved or quantised, which mergeVertices can't take
    const src = mesh.geometry.getAttribute('position');
    const p = new Float32Array(src.count * 3);
    for (let i = 0; i < src.count; i++) p.set([src.getX(i), src.getY(i), src.getZ(i)], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    if (mesh.geometry.index) g.setIndex(Array.from(mesh.geometry.index.array));
    const welded = mergeVertices(g, 1e-3);
    welded.computeVertexNormals();
    const hull = new THREE.Mesh(welded, mat);
    hull.userData.hull = true;
    hull.raycast = () => {};
    hull.matrixAutoUpdate = false;
    mesh.add(hull);
    disposables.push(welded);
  }

  /**
   * Anime-style rim: a hard-edged light band on the silhouette, on top of the 3-step toon ramp.
   * `emissiveFromColor` makes emissive follow the vertex colour (glowing windows, LEDs).
   */
  function patchToon(m, { emissiveFromColor = false, wind = false } = {}) {
    m.onBeforeCompile = (sh) => {
      if (wind) {
        sh.uniforms.uWind = windU;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform float uWind;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat wh=clamp(0.2+(transformed.y-0.3)*0.3,0.,1.);transformed.x+=sin(uWind*1.7+transformed.x*0.45+transformed.z*0.3)*0.05*wh;transformed.z+=cos(uWind*1.3+transformed.x*0.3-transformed.z*0.5)*0.04*wh;');
      }
      if (emissiveFromColor) {
        sh.fragmentShader = sh.fragmentShader.replace(
          'vec3 totalEmissiveRadiance = emissive;',
          'vec3 totalEmissiveRadiance = emissive * vColor.rgb;',
        );
      }
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <opaque_fragment>',
        'float rimF = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);\n' +
          'outgoingLight += vec3(1.0, 0.95, 0.86) * smoothstep(0.6, 0.66, rimF) * 0.2;\n' +
          '#include <opaque_fragment>',
      );
    };
    m.customProgramCacheKey = () => `toon-rim${emissiveFromColor ? '-glow' : ''}${wind ? '-wind' : ''}`;
    return m;
  }

  /** Moving anime water: bright foam ripples drift across ponds and streams, streaks run down falls. */
  function waterize(m, fall) {
    m.depthWrite = false;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uWind = windU;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWp=(modelMatrix*vec4(transformed,1.)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uWind;varying vec3 vWp;')
        .replace(
          '#include <opaque_fragment>',
          (fall
            ? 'float wv=step(0.78,fract(vWp.y*1.4+uWind*1.6+sin(vWp.x*5.)*0.2));'
            : 'float wv=step(0.86,sin(vWp.x*2.6+uWind*1.1)*sin(vWp.z*2.2-uWind*0.9)+0.25*sin(vWp.x*7.+vWp.z*5.+uWind*2.));') +
            'outgoingLight=mix(outgoingLight,vec3(0.94,0.98,1.),wv*0.7);\n#include <opaque_fragment>',
        );
    };
    m.customProgramCacheKey = () => (fall ? 'water-fall' : 'water');
  }

  const toonMats = new Map();
  /** Shared vertex-colour toon material; `glow` ones light up at night, `blink` ones blink. */
  function toon(kind) {
    if (toonMats.has(kind)) return toonMats.get(kind);
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: gradient });
    if (kind !== 'solid' && kind !== 'sway') {
      // emissive follows the vertex colour, scaled by emissiveIntensity
      m.emissive.set('#ffffff');
      m.emissiveIntensity = 0;
    }
    patchToon(m, { emissiveFromColor: kind === 'glow' || kind === 'blink', wind: kind === 'sway' });
    toonMats.set(kind, m);
    return m;
  }

  /** Float copy of a mesh's geometry in world space, with a colour attribute from its material. */
  function bakePiece(mesh, color) {
    const src = mesh.geometry;
    const pos = src.getAttribute('position');
    const nor = src.getAttribute('normal');
    const g = new THREE.BufferGeometry();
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
    return g.index ? g.toNonIndexed() : g;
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
      const t = patchToon(
        new THREE.MeshToonMaterial({ color: m.color, gradientMap: gradient, transparent: m.transparent, opacity: m.opacity }),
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
      buckets[bucketFor(m)].push(bakePiece(o, m.color));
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
      const t = new THREE.MeshToonMaterial({ color: mat.color, gradientMap: gradient, transparent: true, opacity: mat.opacity });
      if (/^water_/i.test(mat.name)) waterize(t, /fall/i.test(mat.name));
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
  const items = villageItems();
  /** @type {null|{update:Function, dispose:Function}} */
  let seasonFx = null;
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
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.dispose?.();
      });
      for (const g of disposables) g.dispose();
      gradient.dispose();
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

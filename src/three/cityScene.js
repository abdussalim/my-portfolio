// Project city: Shinkai / Modern Japanese Anime Town island with one cel-shaded landmark per project.
// Procedural Three.js scene using 4-step MeshToonMaterial, crisp anime ink outlines, day/starry-night sky domes,
// blooming sakura groves + drifting petals, vermilion arched bridge, torii gate, utility poles, and 9 interactive builds.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------- layout
export const POSTER_ASPECT = 1280 / 896;
const FOV = 28;
const AZ0 = 0.3;
const EL0 = 0.92;
const D_DESK = 24.5; // island fills ~81% of a poster-aspect (desktop) viewport
const D_MOBILE = 27.5; // island fills ~90% of a 10:9 (mobile) viewport
const MOBILE_ASPECT = 10 / 9;
const TARGET = new THREE.Vector3(0, -0.15, 0);
const PAD_TOP = 0.14;

// x/z in world units; top = landmark height above the pad (pin anchor).
export const PLOTS = [
  { slug: 'edunusa', x: -4.3, z: -1.5, top: 1.75 },
  { slug: 'sobatpart', x: -3.9, z: 1.6, top: 1.0 },
  { slug: 'dkn', x: -1.9, z: 0.1, top: 1.0 },
  { slug: 'heliyon-research', x: -1.4, z: 2.9, top: 0.72 },
  { slug: 'mgmp', x: 0.9, z: -2.6, top: 1.0 },
  { slug: 'istana-block', x: 2.7, z: -0.9, top: 1.2 },
  { slug: 'asapify', x: 4.2, z: -2.6, top: 2.05 },
  { slug: 'zaina-shop', x: 2.7, z: 1.6, top: 1.0 },
  { slug: 'instrumeta', x: 5.0, z: 0.6, top: 1.75 },
];

// Vibrant Shinkai / Modern Anime Town palette
const COL = {
  white: '#FFFDF7',
  cream: '#FAF2E1',
  stone: '#E8E3D8',
  mid: '#A7B4C9',
  dark: '#2D3A54',
  slate: '#1C2538',
  ink: '#1E2942',
  cobalt: '#2B64F0',
  cobaltDark: '#1C3F9E',
  cobaltSoft: '#7BB6FF',
  skyGlass: '#FFFFFF',
  glassTint: '#89D6FF',
  amber: '#F7B731',
  yellow: '#FACC15',
  gold: '#EAB308',
  emerald: '#149B68',
  emeraldDark: '#0C6F4C',
  red: '#E6463B',
  vermilion: '#E84738',
  wood: '#C78E54',
  woodDark: '#6D4730',
  brick: '#DF7A5E',
  grass: '#7CD672',
  leaf: '#3FA45B',
  leaf2: '#5ECA6E',
  leafDeep: '#2C824B',
  sakura1: '#FFB6D5',
  sakura2: '#FF8FC0',
  sakura3: '#FFD8EA',
  peat: '#7A543E',
  water: '#3CC5F8',
  clay: '#D98664',
};

// ---------------------------------------------------------------- tiny helpers
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const _c = new THREE.Color();

function add(list, geo, color, x, y, z, rx = 0, ry = 0, rz = 0) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  _p.set(x, y, z);
  _m.compose(_p, _q, _s);
  geo.applyMatrix4(_m);
  geo.deleteAttribute('uv');
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) {
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  list.push(g);
}
const box = (l, w, h, d, x, y, z, c, ry = 0, rx = 0, rz = 0) => add(l, new THREE.BoxGeometry(w, h, d), c, x, y + h / 2, z, rx, ry, rz);
const cyl = (l, rt, rb, h, x, y, z, c, seg = 10) => add(l, new THREE.CylinderGeometry(rt, rb, h, seg), c, x, y + h / 2, z);
const cone = (l, r, h, x, y, z, c, seg = 8) => add(l, new THREE.ConeGeometry(r, h, seg), c, x, y + h / 2, z);
const ico = (l, r, x, y, z, c, detail = 1) => add(l, new THREE.IcosahedronGeometry(r, detail), c, x, y + r, z);
function prism(l, w, h, d, x, y, z, c, ry = 0) {
  const sh = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  add(l, g, c, x, y, z, 0, ry, 0);
}
function paint(geo, color) {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
const mesh = (list, mat) => (list.length ? new THREE.Mesh(mergeGeometries(list), mat) : null);

function addInkOutline(parent, geo, inkMat, threshold = 27) {
  if (!geo) return null;
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, threshold), inkMat);
  lines.renderOrder = 2;
  parent.add(lines);
  return lines;
}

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

// ---------------------------------------------------------------- anime shaders / procedural textures
function makeToonRamp() {
  // 4 clean anime cel bands: luminous cool shadow -> soft midtone -> bright sunlit -> crisp highlight
  const tones = [132, 186, 228, 255];
  const data = new Uint8Array(tones.length * 4);
  for (let i = 0; i < tones.length; i++) {
    const v = tones[i];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, tones.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function makeSkyTexture(isNight) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);

  if (!isNight) {
    // Shinkai sky tuned for the elevated 53-deg diorama camera (which looks into y=130..256)
    g.addColorStop(0.0, '#2B8AE8');
    g.addColorStop(0.45, '#59B4FF');
    g.addColorStop(0.64, '#88CEFF');
    g.addColorStop(0.80, '#BCE5FF');
    g.addColorStop(0.92, '#E0F3FF');
    g.addColorStop(1.0, '#EDF8FF');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Painterly anime clouds sweeping softly across the visible upper-backdrop band
    const r = rng(42);
    for (let i = 0; i < 32; i++) {
      const cx = r() * 512;
      const cy = 128 + r() * 72;
      const rx = 28 + r() * 48;
      const ry = 10 + r() * 16;
      ctx.fillStyle = 'rgba(130, 192, 245, 0.32)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 5, rx, ry * 0.78, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.ellipse(cx - 2, cy - 2, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Shinkai starry twilight-midnight sky across the full visible hemisphere
    g.addColorStop(0.0, '#050918');
    g.addColorStop(0.42, '#0B163A');
    g.addColorStop(0.66, '#152254');
    g.addColorStop(0.84, '#242964');
    g.addColorStop(0.95, '#352A6B');
    g.addColorStop(1.0, '#201F4D');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Soft Milky Way twilight glow behind the island (crisp stars are rendered as 3D Points)
    const mw = ctx.createRadialGradient(290, 175, 16, 290, 175, 195);
    mw.addColorStop(0, 'rgba(124, 174, 255, 0.26)');
    mw.addColorStop(0.52, 'rgba(192, 132, 252, 0.12)');
    mw.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = mw;
    ctx.fillRect(0, 0, 512, 256);

    const mw2 = ctx.createRadialGradient(140, 210, 10, 140, 210, 155);
    mw2.addColorStop(0, 'rgba(244, 143, 177, 0.14)');
    mw2.addColorStop(0.6, 'rgba(99, 102, 241, 0.08)');
    mw2.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = mw2;
    ctx.fillRect(0, 0, 512, 256);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStarSpriteTexture(sparkle) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const cx = 32;
  const cy = 32;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, sparkle ? 14 : 24);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(224,242,254,0.85)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);

  if (sparkle) {
    // Delicate 4-point Makoto Shinkai star glint
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.moveTo(cx, 3);
    ctx.quadraticCurveTo(cx + 2, cy - 2, 61, cy);
    ctx.quadraticCurveTo(cx + 2, cy + 2, cx, 61);
    ctx.quadraticCurveTo(cx - 2, cy + 2, 3, cy);
    ctx.quadraticCurveTo(cx - 2, cy - 2, cx, 3);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeStarfieldGeometry(count, radius, seed) {
  const r = rng(seed);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const palette = ['#FFFDF2', '#E0F2FE', '#BAE6FD', '#FDE68A', '#F5D0FE'];
  for (let i = 0; i < count; i++) {
    const u = r();
    const v = r();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const rad = radius * (0.94 + r() * 0.12);
    pos[i * 3] = rad * Math.sin(phi) * Math.cos(theta);
    pos[i * 3 + 1] = rad * Math.cos(phi);
    pos[i * 3 + 2] = rad * Math.sin(phi) * Math.sin(theta);
    _c.set(palette[Math.floor(r() * palette.length)]);
    col[i * 3] = _c.r;
    col[i * 3 + 1] = _c.g;
    col[i * 3 + 2] = _c.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function makeAnimeWaterTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const x = c.getContext('2d');
  // Sparkling anime cerulean water with cel-shaded ripples & white sun glints
  const g = x.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, '#28B8F5');
  g.addColorStop(0.5, '#4DD3FF');
  g.addColorStop(1, '#28B8F5');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 64);

  // Edge shallow foam stripes
  x.fillStyle = 'rgba(255,255,255,0.48)';
  x.fillRect(0, 0, 128, 4);
  x.fillRect(0, 60, 128, 4);

  // Flowing anime ripple streaks
  x.strokeStyle = 'rgba(255,255,255,0.72)';
  x.lineWidth = 2.0;
  x.lineCap = 'round';
  const r = rng(17);
  for (let i = 0; i < 14; i++) {
    const y = 8 + r() * 48;
    const s = r() * 105;
    x.beginPath();
    x.moveTo(s, y);
    x.lineTo(s + 9 + r() * 18, y);
    x.stroke();
  }
  // Tiny sparkling glints
  x.fillStyle = '#FFFFFF';
  for (let i = 0; i < 8; i++) {
    x.fillRect(r() * 124, 10 + r() * 44, 3, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBlobTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0, 'rgba(30, 58, 108, 0.36)');
  g.addColorStop(0.58, 'rgba(30, 58, 108, 0.14)');
  g.addColorStop(1, 'rgba(30, 58, 108, 0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------- terrain layers (anime stepped island)
const WOB = [3, 5, 8];
function layerRadius(l, a) {
  return 1 + l.amp * (0.5 * Math.sin(WOB[0] * a + l.ph[0]) + 0.3 * Math.sin(WOB[1] * a + l.ph[1]) + 0.2 * Math.sin(WOB[2] * a + l.ph[2]));
}
function layerInside(l, x, z) {
  const dx = (x - l.cx) / l.rx;
  const dz = (z - l.cz) / l.rz;
  return Math.hypot(dx, dz) < layerRadius(l, Math.atan2(dz, dx));
}
function layerShape(l, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = layerRadius(l, a);
    pts.push(new THREE.Vector2(l.cx + l.rx * r * Math.cos(a), -(l.cz + l.rz * r * Math.sin(a))));
  }
  return new THREE.Shape(pts);
}

function buildLayers() {
  const L = [];
  const mk = (cx, cz, rx, rz, y0, y1, top, side, amp, ph, kind) => L.push({ cx, cz, rx, rz, y0, y1, top, side, amp, ph, kind });
  const baseWob = [0.7, 2.1, 0.4];
  // Warm Japanese coastal cliff + vibrant Shinkai summer grass rim
  mk(0, 0, 7.25, 4.85, -0.58, -0.38, '#B8AA92', '#978A74', 0.05, baseWob, 'base');
  mk(0, 0, 7.08, 4.68, -0.38, -0.18, '#6BC36A', '#519B55', 0.05, baseWob, 'base');
  mk(0, 0, 6.92, 4.52, -0.18, 0, '#8BE27F', '#61B663', 0.05, baseWob, 'base');
  // Plot plazas: sunlit stone terrace + warm cream paved pad
  PLOTS.forEach((p, i) => {
    const ph = [i * 1.3, i * 0.7 + 1, i * 2.1];
    mk(p.x, p.z, 1.42, 1.42, 0, 0.07, '#E9F4C9', '#B9CE98', 0.05, ph, 'pad');
    mk(p.x, p.z, 1.05, 1.05, 0.07, PAD_TOP, '#FFFDF5', '#D9D2C0', 0.04, ph, 'pad');
  });
  // Lush terraced Ghibli/Shinkai green hills
  [[-3.5, -3.4, 1.0], [3.0, -3.7, 0.95], [4.2, 3.1, 0.95], [-3.2, 3.4, 0.9]].forEach(([x, z, r], i) => {
    const ph = [i * 1.9 + 0.4, i + 2, i * 0.6];
    const tops = ['#7CD874', '#69C968', '#55B85C', '#43A552'];
    for (let k = 0; k < 4; k++) {
      mk(x, z, r * (1.15 - k * 0.27), r * (1.15 - k * 0.27) * 0.9, k * 0.095, (k + 1) * 0.095, tops[k], '#3D8C4C', 0.07, ph, 'hill');
    }
  });
  return L;
}
const LAYERS = buildLayers();
function heightAt(x, z) {
  let h = 0;
  for (const l of LAYERS) if (l.kind !== 'base' && l.y1 > h && layerInside(l, x, z)) h = l.y1;
  return h;
}
function insideIsland(x, z, k = 1) {
  const l = LAYERS[2];
  const dx = (x - l.cx) / (l.rx * k);
  const dz = (z - l.cz) / (l.rz * k);
  return Math.hypot(dx, dz) < layerRadius(l, Math.atan2(dz, dx));
}

function terrainGeometry(layers) {
  const list = [];
  const top = new THREE.Color();
  const side = new THREE.Color();
  for (const l of layers) {
    const g = new THREE.ExtrudeGeometry(layerShape(l, l.kind === 'base' ? 96 : 40), { depth: l.y1 - l.y0, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, l.y0, 0);
    g.deleteAttribute('uv');
    top.set(l.top);
    side.set(l.side);
    const nor = g.attributes.normal;
    const col = new Float32Array(nor.count * 3);
    for (let i = 0; i < nor.count; i++) {
      const c = nor.getY(i) > 0.5 ? top : side;
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    list.push(g);
  }
  return list;
}

// ---------------------------------------------------------------- river + Japanese town roads
const riverCurve = new THREE.CatmullRomCurve3(
  [[-2.1, -5.0], [-1.9, -2.7], [-0.9, -1.2], [0.2, 0.2], [0.75, 1.7], [0.6, 3.1], [1.5, 5.2]].map(([x, z]) => new THREE.Vector3(x, 0, z)),
  false,
  'centripetal'
);
const riverPts = riverCurve.getSpacedPoints(120).filter((p) => insideIsland(p.x, p.z, 0.93));
function riverNearest(x, z) {
  let best = riverPts[0];
  let bd = Infinity;
  for (const p of riverPts) {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function riverGeometry() {
  const n = riverPts.length;
  const pos = [];
  const uv = [];
  const idx = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const p = riverPts[i];
    const a = riverPts[Math.max(0, i - 1)];
    const b = riverPts[Math.min(n - 1, i + 1)];
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    const w = (0.82 + 0.16 * Math.sin(i * 0.17)) * Math.min(1, 0.45 + Math.min(i, n - 1 - i) / 6) * 0.5;
    const nx = -tz / len;
    const nz = tx / len;
    if (i) acc += Math.hypot(p.x - riverPts[i - 1].x, p.z - riverPts[i - 1].z);
    pos.push(p.x + nx * w, 0.014, p.z + nz * w, p.x - nx * w, 0.014, p.z - nz * w);
    uv.push(acc * 0.52, 0, acc * 0.52, 1);
    if (i < n - 1) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const plot = (slug) => PLOTS.find((p) => p.slug === slug);
const at = (slug) => { const p = plot(slug); return [p.x, p.z]; };
const ROAD_DEFS = [
  [at('edunusa'), [-3.2, -0.8], at('dkn')],
  [at('sobatpart'), [-3.0, 0.9], at('dkn')],
  [at('heliyon-research'), [-1.4, 1.6], at('dkn')],
  [at('dkn'), [-0.9, 0.35], [0.2, 0.12], [0.95, 0.1], [1.45, -0.2]],
  [[1.45, -0.2], at('istana-block')],
  [[1.45, -0.2], [2.0, 0.8], at('zaina-shop')],
  [[1.45, -0.2], [1.4, -1.5], at('mgmp')],
  [at('istana-block'), [3.6, -1.7], at('asapify')],
  [at('zaina-shop'), [3.9, 1.1], at('instrumeta')],
];
function roadCurves() {
  return ROAD_DEFS.map((pts) => {
    const v = pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const trim = (end, other) => {
      const pl = PLOTS.find((p) => Math.hypot(p.x - end.x, p.z - end.z) < 0.01);
      if (!pl) return;
      const dx = other.x - pl.x;
      const dz = other.z - pl.z;
      const l = Math.hypot(dx, dz) || 1;
      end.x = pl.x + (dx / l) * 1.02;
      end.z = pl.z + (dz / l) * 1.02;
    };
    trim(v[0], v[1]);
    trim(v[v.length - 1], v[v.length - 2]);
    return new THREE.CatmullRomCurve3(v, false, 'centripetal');
  });
}
function roadGeometry(curves) {
  const pos = [];
  const col = [];
  const idx = [];
  // Clean cream sidewalk border + cool Japanese blue-slate anime street + bright center markings
  const curb = new THREE.Color('#FAF6EE');
  const asphalt = new THREE.Color('#5A6780');
  const stripeCol = new THREE.Color('#F8FAFC');
  let base = 0;
  for (const c of curves) {
    const pts = c.getSpacedPoints(Math.max(12, Math.round(c.getLength() / 0.12)));
    for (const [w, color, lift] of [[0.34, curb, 0], [0.22, asphalt, 0.004]]) {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        const tx = b.x - a.x;
        const tz = b.z - a.z;
        const l = Math.hypot(tx, tz) || 1;
        const nx = (-tz / l) * (w / 2);
        const nz = (tx / l) * (w / 2);
        const y = heightAt(p.x, p.z) + 0.017 + lift;
        pos.push(p.x + nx, y, p.z + nz, p.x - nx, y, p.z - nz);
        col.push(color.r, color.g, color.b, color.r, color.g, color.b);
        if (i < pts.length - 1) idx.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 3);
      }
      base += pts.length * 2;
    }
    // Crisp white anime road dashes
    for (let i = 1; i < pts.length - 2; i += 3) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const tx = p1.x - p0.x;
      const tz = p1.z - p0.z;
      const l = Math.hypot(tx, tz) || 1;
      const nx = (-tz / l) * 0.015;
      const nz = (tx / l) * 0.015;
      const y0 = heightAt(p0.x, p0.z) + 0.025;
      const y1 = heightAt(p1.x, p1.z) + 0.025;
      pos.push(p0.x + nx, y0, p0.z + nz, p0.x - nx, y0, p0.z - nz, p1.x + nx, y1, p1.z + nz, p1.x - nx, y1, p1.z - nz);
      for (let k = 0; k < 4; k++) col.push(stripeCol.r, stripeCol.g, stripeCol.b);
      idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      base += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- Japanese anime town landmarks
// Local origin = pad top, +z toward the default camera.
const LANDMARKS = {
  // EDUNUSA: Classic Japanese Anime High School + Rooftop Clock + SSO Observation Tower + Courtyard Sakura
  edunusa(L, ctx) {
    const b = L.body, g = L.glow;
    // Left, right & taller central school wing in warm cream stucco
    box(b, 0.66, 0.44, 0.62, -0.56, 0, 0.05, COL.cream);
    box(b, 0.66, 0.44, 0.62, 0.56, 0, 0.05, COL.cream);
    box(b, 0.7, 0.68, 0.66, 0, 0, 0.05, COL.white);
    // Cobalt tiled Japanese school roofs
    prism(b, 1.94, 0.16, 0.72, 0, 0.44, 0.05, COL.cobaltDark);
    prism(b, 0.76, 0.2, 0.72, 0, 0.68, 0.05, COL.cobalt);
    // Entrance canopy & door
    box(b, 0.26, 0.28, 0.04, 0, 0, 0.39, COL.dark);
    box(b, 0.54, 0.045, 0.24, 0, 0.28, 0.47, COL.cobaltSoft);
    // Iconic anime school rooftop clock
    cyl(b, 0.11, 0.11, 0.05, 0, 0.52, 0.39, COL.white, 12);
    box(b, 0.018, 0.07, 0.02, 0, 0.54, 0.425, COL.ink);
    box(b, 0.06, 0.018, 0.02, 0.025, 0.52, 0.425, COL.ink);
    // Bright classroom windows (sky blue by day, warm golden at night)
    for (const x of [-0.72, -0.42, 0.42, 0.72]) box(g, 0.16, 0.13, 0.022, x, 0.18, 0.37, COL.skyGlass);
    for (const x of [-0.2, 0.2]) box(g, 0.12, 0.13, 0.022, x, 0.38, 0.385, COL.skyGlass);
    // Gleaming SSO Tower
    cyl(b, 0.13, 0.18, 1.18, 0.96, 0, -0.35, COL.white, 10);
    box(b, 0.42, 0.11, 0.42, 0.96, 1.18, -0.35, COL.cobalt);
    cyl(g, 0.07, 0.07, 0.28, 0.96, 1.29, -0.35, COL.cobaltSoft, 8);
    cone(b, 0.08, 0.16, 0.96, 1.57, -0.35, COL.cobaltDark, 8);
    // School flag + courtyard sakura tree
    cyl(b, 0.016, 0.016, 0.74, -1.04, 0, 0.46, COL.mid, 6);
    box(b, 0.22, 0.065, 0.016, -0.93, 0.63, 0.46, COL.red);
    box(b, 0.22, 0.065, 0.016, -0.93, 0.565, 0.46, COL.white);
    cyl(ctx.scenery, 0.028, 0.036, 0.18, ctx.plot.x + 0.98, PAD_TOP, ctx.plot.z + 0.52, COL.woodDark, 6);
    ico(ctx.scenery, 0.19, ctx.plot.x + 0.98, PAD_TOP + 0.15, ctx.plot.z + 0.52, COL.sakura1);
    ico(ctx.scenery, 0.13, ctx.plot.x + 1.1, PAD_TOP + 0.2, ctx.plot.z + 0.46, COL.sakura3);
    // Rotating SSO halo ring
    const ring = new THREE.Mesh(paint(new THREE.TorusGeometry(0.28, 0.026, 8, 24), '#38BDF8'), ctx.accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0.96, 1.42, -0.35);
    L.group.add(ring);
    L.anim.push((t) => { ring.rotation.z = t * 1.6; ring.position.y = 1.42 + Math.sin(t * 2) * 0.05; });
  },

  // SOBATPART: Bold Industrial-Yellow & Navy Anime Parts Depot + Animated Excavator + K8s Twin Nodes
  sobatpart(L, ctx) {
    const b = L.body, g = L.glow, l = L.led;
    box(b, 1.34, 0.46, 0.82, 0.05, 0, -0.15, COL.cream);
    // Signature SobatPart industrial yellow signage band
    box(b, 1.38, 0.11, 0.85, 0.05, 0.36, -0.15, COL.yellow);
    prism(b, 1.0, 0.32, 1.42, 0.05, 0.47, -0.15, COL.dark, Math.PI / 2);
    // Shutter door
    box(b, 0.48, 0.34, 0.03, 0.05, 0, 0.27, COL.slate);
    for (let i = 0; i < 4; i++) box(b, 0.48, 0.014, 0.038, 0.05, 0.05 + i * 0.075, 0.285, COL.mid);
    box(g, 0.2, 0.11, 0.022, -0.45, 0.2, 0.27, COL.skyGlass);
    // Shipping crates
    box(b, 0.24, 0.2, 0.24, 0.86, 0, 0.35, COL.wood);
    box(b, 0.24, 0.2, 0.24, 1.13, 0, 0.35, COL.wood);
    box(b, 0.24, 0.2, 0.24, 0.99, 0.2, 0.35, COL.yellow, 0.25);
    // Twin Kubernetes server racks with glowing emerald LEDs
    for (const x of [0.5, 0.78]) {
      box(b, 0.22, 0.54, 0.26, x, 0, -0.78, COL.slate);
      for (let i = 0; i < 4; i++) box(l, 0.14, 0.028, 0.02, x, 0.1 + i * 0.1, -0.64, COL.emerald);
    }
    // Cel-shaded anime yellow excavator
    const ex = new THREE.Group();
    ex.position.set(-0.7, 0, 0.6);
    ex.rotation.y = 0.5;
    const eb = [];
    box(eb, 0.52, 0.1, 0.22, 0, 0, 0, COL.slate);
    box(eb, 0.32, 0.15, 0.25, 0, 0.1, 0, COL.yellow);
    box(eb, 0.16, 0.17, 0.17, -0.06, 0.25, 0, COL.glassTint);
    const exGeo = mergeGeometries(eb);
    ex.add(new THREE.Mesh(exGeo, ctx.bodyMat));
    addInkOutline(ex, exGeo, ctx.inkMat);
    const arm = new THREE.Group();
    arm.position.set(0.12, 0.21, 0);
    const ab = [];
    box(ab, 0.44, 0.065, 0.075, 0.2, 0, 0, COL.yellow, 0, 0, 0.5);
    box(ab, 0.075, 0.31, 0.075, 0.46, 0.1, 0, COL.amber);
    box(ab, 0.13, 0.085, 0.11, 0.46, 0.04, 0, COL.dark);
    const armGeo = mergeGeometries(ab);
    arm.add(new THREE.Mesh(armGeo, ctx.bodyMat));
    addInkOutline(arm, armGeo, ctx.inkMat);
    ex.add(arm);
    L.group.add(ex);
    L.anim.push((t) => { arm.rotation.z = Math.sin(t * 1.2) * 0.22; });
  },

  // ISTANA BLOCK: Anime Precast Factory + Terracotta Smokestack with Steam Puffs + Grass-Block Courtyard
  'istana-block'(L, ctx) {
    const b = L.body, g = L.glow;
    box(b, 0.98, 0.44, 0.64, -0.2, 0, -0.2, COL.white);
    for (let i = 0; i < 3; i++) prism(b, 0.33, 0.22, 0.64, -0.51 + i * 0.31, 0.44, -0.2, COL.cobaltDark);
    cyl(b, 0.075, 0.095, 0.84, -0.58, 0.44, -0.38, COL.brick, 10);
    cyl(b, 0.09, 0.09, 0.06, -0.58, 1.24, -0.38, COL.cream, 10);
    box(b, 0.3, 0.3, 0.03, -0.1, 0, 0.13, COL.dark);
    box(g, 0.18, 0.11, 0.022, -0.5, 0.26, 0.13, COL.skyGlass);
    // Conveyor + precast pavers
    box(b, 0.82, 0.06, 0.13, 0.35, 0.18, 0.35, COL.mid);
    for (const x of [0.1, 0.35, 0.6]) box(b, 0.11, 0.055, 0.085, x, 0.24, 0.35, COL.clay);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 3; k++) {
      box(b, 0.13, 0.045, 0.09, 0.82 + j * 0.15, k * 0.05, -0.1 + i * 0.11, (i + j + k) % 2 ? '#9AA6B8' : '#D5DCE6');
    }
    // Lush Grass-block yard
    box(b, 1.04, 0.03, 0.76, -0.25, 0, 0.62, COL.stone);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const x = -0.6 + i * 0.23;
      const z = 0.4 + j * 0.2;
      box(b, 0.2, 0.05, 0.17, x, 0.03, z, '#CBD4DF');
      box(b, 0.062, 0.054, 0.1, x - 0.045, 0.03, z, COL.leaf2);
      box(b, 0.062, 0.054, 0.1, x + 0.045, 0.03, z, COL.leaf2);
    }
    // Cute rising anime steam puffs from the smokestack
    const puffs = [0, 1, 2].map(() => {
      const m = new THREE.Mesh(paint(new THREE.IcosahedronGeometry(0.08, 1), '#FFFFFF'), ctx.steamMat);
      L.group.add(m);
      return m;
    });
    L.anim.push((t) => {
      puffs.forEach((m, i) => {
        const u = (t * 0.35 + i / 3) % 1;
        m.position.set(-0.58 + Math.sin(u * 3 + i) * 0.07, 1.32 + u * 0.65, -0.38 - u * 0.12);
        const s = 0.5 + u * 1.15;
        m.scale.setScalar(s);
        m.visible = u < 0.92;
      });
    });
  },

  // ASAPIFY: Peatland Pagoda Lookout Tower + Turquoise Pond + Orbiting Weather Satellite
  asapify(L, ctx) {
    const b = L.body;
    cyl(b, 1.02, 1.06, 0.04, 0, 0, 0, COL.peat, 18);
    cyl(b, 0.34, 0.36, 0.05, 0.55, 0.04, 0.38, COL.water, 14);
    ico(b, 0.11, -0.6, 0.04, 0.4, COL.leaf2);
    ico(b, 0.09, -0.45, 0.04, -0.5, COL.leaf);
    for (const [x, z] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]]) {
      box(b, 0.055, 1.02, 0.055, x * 0.9, 0.04, z * 0.9, COL.woodDark);
    }
    for (const y of [0.32, 0.64]) {
      box(b, 0.5, 0.028, 0.028, 0, y, 0.2, COL.woodDark);
      box(b, 0.5, 0.028, 0.028, 0, y, -0.2, COL.woodDark);
    }
    box(b, 0.66, 0.055, 0.66, 0, 1.06, 0, COL.wood);
    box(b, 0.46, 0.3, 0.46, 0, 1.11, 0, COL.cream);
    box(L.glow, 0.32, 0.13, 0.024, 0, 1.22, 0.235, COL.skyGlass);
    // Anime pagoda-flared vermilion lookout roof
    cone(b, 0.45, 0.28, 0, 1.41, 0, COL.vermilion, 4);
    cyl(b, 0.015, 0.015, 0.34, 0, 1.69, 0, COL.mid, 6);
    // Orbiting satellite
    const ringGeo = paint(new THREE.TorusGeometry(0.96, 0.01, 4, 64), '#38BDF8');
    const ring = new THREE.Mesh(ringGeo, ctx.orbitMat);
    ring.rotation.set(Math.PI / 2 - 0.5, 0.3, 0);
    ring.position.set(0, 1.78, 0);
    L.group.add(ring);
    const sb = [];
    box(sb, 0.11, 0.075, 0.075, 0, 0, 0, COL.white);
    box(sb, 0.18, 0.014, 0.075, -0.15, 0.03, 0, COL.cobalt);
    box(sb, 0.18, 0.014, 0.075, 0.15, 0.03, 0, COL.cobalt);
    const satGeo = mergeGeometries(sb);
    const sat = new THREE.Mesh(satGeo, ctx.bodyMat);
    addInkOutline(sat, satGeo, ctx.inkMat);
    ring.add(sat);
    L.anim.push((t) => { const a = t * 0.7; sat.position.set(Math.cos(a) * 0.96, Math.sin(a) * 0.96, 0); sat.rotation.z = a; });
    if (ctx.reduced) { sat.position.set(0.96 * Math.cos(0.9), 0.96 * Math.sin(0.9), 0); }
  },

  // MGMP PAI KAPUAS: Emerald-Roofed Japanese Community Hall + Colorful Wooden Noticeboard
  mgmp(L) {
    const b = L.body, g = L.glow;
    box(b, 1.32, 0.44, 0.64, 0, 0, -0.1, COL.cream);
    prism(b, 1.5, 0.32, 0.74, 0, 0.44, -0.1, COL.emerald);
    box(b, 1.38, 0.045, 0.28, 0, 0, 0.32, COL.stone);
    for (const x of [-0.5, -0.17, 0.17, 0.5]) cyl(b, 0.038, 0.038, 0.42, x, 0.04, 0.32, COL.white, 8);
    prism(b, 1.32, 0.16, 0.065, 0, 0.46, 0.32, COL.white);
    box(b, 0.23, 0.29, 0.03, 0, 0.04, 0.22, COL.woodDark);
    for (const x of [-0.5, 0.5]) box(g, 0.21, 0.15, 0.022, x, 0.16, 0.225, COL.skyGlass);
    // Japanese town wooden noticeboard (Keijiban) with tiny roof & colorful flyers
    for (const x of [0.72, 1.18]) cyl(b, 0.022, 0.022, 0.56, x, 0, 0.55, COL.woodDark, 6);
    box(b, 0.6, 0.33, 0.035, 0.95, 0.3, 0.55, COL.wood);
    prism(b, 0.68, 0.09, 0.12, 0.95, 0.63, 0.55, COL.emeraldDark);
    box(b, 0.14, 0.12, 0.012, 0.8, 0.45, 0.58, COL.white, 0.05);
    box(b, 0.14, 0.12, 0.012, 0.97, 0.4, 0.58, COL.yellow, -0.05);
    box(b, 0.14, 0.12, 0.012, 1.1, 0.46, 0.58, COL.sakura1, 0.04);
    box(b, 0.14, 0.1, 0.012, 0.88, 0.33, 0.58, COL.white);
    box(b, 0.14, 0.1, 0.012, 1.06, 0.33, 0.58, COL.cobaltSoft, 0.06);
  },

  // ZAINA SHOP: Cozy Japanese Shotengai Corner Shop (Forest-Green Awning + Noren Curtains + Visitor Camera)
  'zaina-shop'(L, ctx) {
    const b = L.body, g = L.glow;
    box(b, 0.98, 0.52, 0.68, 0, 0, -0.05, COL.cream);
    box(b, 1.04, 0.055, 0.72, 0, 0.52, -0.05, COL.emeraldDark);
    // Shop signboard in Toko Zaina forest green
    box(b, 0.8, 0.16, 0.055, 0, 0.57, 0.29, COL.emerald);
    box(b, 0.52, 0.055, 0.022, 0, 0.62, 0.325, COL.white);
    // Forest-green & cream striped shotengai awning
    for (let i = 0; i < 6; i++) {
      box(b, 0.165, 0.038, 0.32, -0.41 + i * 0.165, 0.39, 0.41, i % 2 ? COL.white : COL.emerald, 0, -0.38);
    }
    // Hanging fabric noren curtains over doorway
    for (let i = 0; i < 3; i++) {
      box(b, 0.068, 0.11, 0.016, -0.075 + i * 0.075, 0.23, 0.325, COL.emeraldDark);
    }
    for (const x of [-0.29, 0.29]) box(g, 0.28, 0.22, 0.022, x, 0.09, 0.3, COL.skyGlass);
    box(b, 0.22, 0.3, 0.025, 0, 0, 0.3, COL.woodDark);
    // Door camera + digital visitor counter
    box(b, 0.05, 0.05, 0.1, 0.1, 0.34, 0.35, COL.slate);
    cone(b, 0.025, 0.05, 0.1, 0.34, 0.41, COL.mid, 6);
    box(b, 0.04, 0.42, 0.04, 0.64, 0, 0.46, COL.mid);
    box(b, 0.22, 0.13, 0.04, 0.64, 0.42, 0.46, COL.slate);
    box(L.led, 0.15, 0.065, 0.02, 0.64, 0.45, 0.485, COL.emerald);
    const led = new THREE.Mesh(paint(new THREE.SphereGeometry(0.024, 6, 4), '#FF4D4F'), ctx.redMat);
    led.position.set(0.1, 0.41, 0.415);
    L.group.add(led);
    L.anim.push((t) => { led.visible = Math.floor(t * 1.6) % 2 === 0; });
    // Potted sakura & lush shrub outside shop
    ico(ctx.scenery, 0.16, ctx.plot.x - 0.72, PAD_TOP, ctx.plot.z + 0.5, COL.sakura1);
    ico(ctx.scenery, 0.13, ctx.plot.x - 0.56, PAD_TOP, ctx.plot.z + 0.7, COL.leaf2);
  },

  // DKN: Modern Bright Anime Clinic + Pulsing Emerald Cross + Mini Ambulance
  dkn(L, ctx) {
    const b = L.body, g = L.glow;
    box(b, 1.02, 0.46, 0.64, -0.1, 0, -0.05, COL.white);
    box(b, 1.08, 0.045, 0.7, -0.1, 0.46, -0.05, COL.cobaltSoft);
    box(b, 0.52, 0.32, 0.52, 0.63, 0, 0.1, COL.white);
    box(b, 0.56, 0.045, 0.56, 0.63, 0.32, 0.1, COL.cobaltSoft);
    box(b, 0.46, 0.045, 0.25, -0.1, 0.29, 0.41, COL.cobalt);
    box(b, 0.21, 0.27, 0.03, -0.1, 0, 0.28, COL.glassTint);
    for (const x of [-0.46, 0.26]) box(g, 0.17, 0.14, 0.022, x, 0.2, 0.28, COL.skyGlass);
    box(g, 0.17, 0.12, 0.022, 0.63, 0.13, 0.375, COL.skyGlass);
    // Pulsing emerald cross on roof
    const cb = [];
    box(cb, 0.36, 0.11, 0.11, 0, 0, 0, COL.emerald);
    box(cb, 0.11, 0.36, 0.11, 0, -0.125, 0, COL.emerald);
    const crossGeo = mergeGeometries(cb);
    const cross = new THREE.Mesh(crossGeo, ctx.crossMat);
    addInkOutline(cross, crossGeo, ctx.inkMat);
    cross.position.set(-0.1, 0.78, -0.05);
    L.group.add(cross);
    cyl(b, 0.025, 0.025, 0.25, -0.1, 0.48, -0.05, COL.mid, 6);
    L.anim.push((t) => { const s = 1 + Math.sin(t * 2.4) * 0.07; cross.scale.set(s, s, s); });
    // Mini cel-shaded ambulance
    box(b, 0.36, 0.15, 0.18, -0.65, 0.02, 0.72, COL.white);
    box(b, 0.13, 0.11, 0.17, -0.45, 0.02, 0.72, COL.glassTint);
    box(b, 0.36, 0.034, 0.185, -0.65, 0.085, 0.72, COL.red);
    box(b, 0.045, 0.035, 0.045, -0.65, 0.17, 0.72, COL.red);
    ico(ctx.scenery, 0.15, ctx.plot.x + 0.85, PAD_TOP, ctx.plot.z + 0.7, COL.leaf2);
  },

  // INSTRUMETA: Sleek Anime Robotics & IoT Lab with Golden Brand Trim + Solar + RF Wave Antenna
  instrumeta(L, ctx) {
    const b = L.body, g = L.glow, l = L.led;
    box(b, 0.98, 0.48, 0.68, -0.15, 0, -0.1, COL.dark);
    box(b, 1.04, 0.05, 0.72, -0.15, 0.48, -0.1, COL.gold);
    box(g, 0.82, 0.13, 0.022, -0.15, 0.2, 0.245, COL.skyGlass);
    box(b, 0.19, 0.29, 0.03, -0.15, 0, 0.245, COL.cobaltDark);
    box(b, 0.32, 0.085, 0.045, -0.15, 0.38, 0.25, COL.gold);
    // Roof solar panels
    for (const x of [-0.42, -0.05]) {
      box(b, 0.31, 0.024, 0.23, x, 0.55, -0.1, '#1E40AF', 0, -0.35);
    }
    // Tall RF mast + expanding anime signal ring
    cyl(b, 0.022, 0.032, 1.02, 0.5, 0.48, -0.3, COL.mid, 6);
    cyl(l, 0.055, 0.055, 0.055, 0.5, 1.5, -0.3, COL.red, 8);
    box(b, 0.24, 0.018, 0.018, 0.5, 1.24, -0.3, COL.mid);
    const rf = new THREE.Mesh(paint(new THREE.TorusGeometry(0.16, 0.015, 4, 24), '#38BDF8'), ctx.rfMat);
    rf.rotation.x = Math.PI / 2;
    rf.position.set(0.5, 1.48, -0.3);
    L.group.add(rf);
    L.anim.push((t) => { const p = (t * 0.8) % 1; const s = 0.6 + p * 2.3; rf.scale.set(s, s, s); rf.material.opacity = (1 - p) * 0.75; });
    // IoT PCB garden
    box(b, 0.64, 0.03, 0.42, 0.15, 0, 0.62, COL.emerald);
    box(b, 0.16, 0.045, 0.16, 0.05, 0.03, 0.62, COL.slate);
    box(b, 0.1, 0.04, 0.1, 0.28, 0.03, 0.55, COL.slate);
    box(b, 0.065, 0.035, 0.065, 0.33, 0.03, 0.72, COL.gold);
    box(l, 0.045, 0.035, 0.045, -0.08, 0.03, 0.74, COL.yellow);
    for (const [x, z] of [[-0.75, 0.5], [-0.6, 0.78], [0.75, 0.3]]) {
      cyl(b, 0.016, 0.016, 0.32, x, 0, z, COL.mid, 5);
      box(l, 0.055, 0.055, 0.055, x, 0.32, z, COL.cobaltSoft);
    }
  },

  // HELIYON RESEARCH: Cozy Riverside Cedar Boathouse + Wooden Pier + Sediment Core Rack + Bobbing Buoy
  'heliyon-research'(L, ctx) {
    const b = L.body, g = L.glow, l = L.led;
    box(b, 0.56, 0.34, 0.44, -0.45, 0, -0.2, COL.wood);
    prism(b, 0.68, 0.22, 0.52, -0.45, 0.34, -0.2, COL.cobalt);
    box(b, 0.15, 0.23, 0.03, -0.45, 0, 0.03, COL.woodDark);
    box(g, 0.13, 0.11, 0.022, -0.62, 0.15, 0.03, COL.skyGlass);
    // Sediment core rack
    for (let i = 0; i < 3; i++) {
      const x = -0.86 + i * 0.12;
      cyl(b, 0.042, 0.042, 0.1, x, 0, 0.4, '#DEC29B', 8);
      cyl(b, 0.042, 0.042, 0.1, x, 0.1, 0.4, '#9B724B', 8);
      cyl(b, 0.042, 0.042, 0.1, x, 0.2, 0.4, '#6B7E8C', 8);
    }
    box(b, 0.52, 0.028, 0.13, -0.74, 0.3, 0.4, COL.woodDark);
    // Wooden pier into the sparkling anime river
    const r = riverNearest(ctx.plot.x + 1.5, ctx.plot.z);
    const dx = r.x - ctx.plot.x;
    const dz = r.z - ctx.plot.z;
    const len = Math.max(1.0, dx - 0.28);
    for (let i = 0; i < Math.round(len / 0.18); i++) box(b, 0.16, 0.038, 0.28, 0.45 + i * 0.18, -0.07, dz * 0.4, COL.wood);
    for (const x of [0.5, 0.5 + len * 0.5, 0.35 + len]) for (const z of [-0.1, 0.1]) {
      cyl(b, 0.028, 0.028, 0.42, x, -0.3, dz * 0.4 + z * 1.2, COL.woodDark, 6);
    }
    const rv = [[dx + 0.05, dz - 0.45, COL.yellow], [dx + 0.28, dz + 0.1, COL.cobaltSoft], [dx - 0.05, dz + 0.6, COL.emerald]];
    rv.forEach(([x, z, c]) => {
      cyl(b, 0.015, 0.015, 0.5, x, -0.15, z, COL.mid, 5);
      box(l, 0.065, 0.065, 0.065, x - 0.03, 0.2, z - 0.03, c);
    });
    const buoy = new THREE.Group();
    const bb = [];
    ico(bb, 0.075, 0, -0.04, 0, COL.vermilion, 1);
    cyl(bb, 0.012, 0.012, 0.16, 0, 0.05, 0, COL.white, 5);
    const bGeo = mergeGeometries(bb);
    buoy.add(new THREE.Mesh(bGeo, ctx.bodyMat));
    addInkOutline(buoy, bGeo, ctx.inkMat);
    buoy.position.set(dx - 0.35, -0.12, dz + 0.1);
    L.group.add(buoy);
    L.anim.push((t) => { buoy.position.y = -0.12 + Math.sin(t * 2.1) * 0.018; buoy.rotation.z = Math.sin(t * 1.6) * 0.14; });
  },
};

// ---------------------------------------------------------------- scene
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const tick = () => new Promise((r) => setTimeout(r, 0));

const DAY_BG = new THREE.Color('#9ED7FF');
const NIGHT_BG = new THREE.Color('#0E1938');

function fitDistance(aspect) {
  if (aspect >= 1.3) return D_DESK;
  return D_MOBILE * Math.max(1, MOBILE_ASPECT / aspect);
}
function fitFov(aspect) {
  if (aspect <= POSTER_ASPECT) return FOV;
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(FOV) / 2) * (POSTER_ASPECT / aspect)));
}

export async function initCityScene(container, options = {}) {
  const {
    onHover = () => {},
    onSelect = () => {},
    onModeChange = () => {},
    onAnchors = () => {},
    quality = { maxPixelRatio: 2, shadows: true, antialias: true },
    reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  } = options;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: quality.antialias, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = DAY_BG.clone();
  const camera = new THREE.PerspectiveCamera(FOV, POSTER_ASPECT, 1, 110);

  // ---- Shinkai Day & Starry-Night Sky Domes
  const daySkyTex = makeSkyTexture(false);
  const nightSkyTex = makeSkyTexture(true);
  const skyGeo = new THREE.SphereGeometry(52, 28, 18);
  const daySkyMat = new THREE.MeshBasicMaterial({ map: daySkyTex, side: THREE.BackSide, depthWrite: false, toneMapped: false });
  const nightSkyMat = new THREE.MeshBasicMaterial({ map: nightSkyTex, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
  const daySky = new THREE.Mesh(skyGeo, daySkyMat);
  const nightSky = new THREE.Mesh(skyGeo, nightSkyMat);
  daySky.rotation.y = 0.6;
  nightSky.rotation.y = 0.6;
  scene.add(daySky, nightSky);

  // Crisp 3D Shinkai starfield (resolution-independent Points, no pole stretching)
  const dotStarTex = makeStarSpriteTexture(false);
  const sparkleStarTex = makeStarSpriteTexture(true);
  const fineStarMat = new THREE.PointsMaterial({
    map: dotStarTex,
    size: 0.44,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    vertexColors: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const sparkleStarMat = new THREE.PointsMaterial({
    map: sparkleStarTex,
    size: 1.15,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    vertexColors: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const fineStars = new THREE.Points(makeStarfieldGeometry(1100, 44, 131), fineStarMat);
  const sparkleStars = new THREE.Points(makeStarfieldGeometry(240, 42, 277), sparkleStarMat);
  fineStars.visible = false;
  sparkleStars.visible = false;
  scene.add(fineStars, sparkleStars);

  // ---- Anime Lighting (bright sunlit key + luminous sky bounce + cool rim)
  const hemi = new THREE.HemisphereLight(0xd9f2ff, 0x7a96b8, 1.15);
  const key = new THREE.DirectionalLight(0xfff4df, 1.95);
  key.position.set(7.5, 14.5, 8.5);
  if (quality.shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -10.5;
    key.shadow.camera.right = 10.5;
    key.shadow.camera.top = 8.5;
    key.shadow.camera.bottom = -8.5;
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 36;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 2.4;
  }
  const rim = new THREE.DirectionalLight(0x7cc8ff, 0.55);
  rim.position.set(-8.5, 6, -7.5);
  scene.add(hemi, key, rim);

  // ---- Cel-Shaded Anime Materials + Ink Line Material
  const toonRamp = makeToonRamp();
  const bodyMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp });
  const cloudMat = new THREE.MeshToonMaterial({
    vertexColors: true,
    gradientMap: toonRamp,
    emissive: new THREE.Color('#DDF2FF'),
    emissiveIntensity: 0.42,
    transparent: true,
    opacity: 0.94,
  });
  const steamMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.72 });
  const inkMat = new THREE.LineBasicMaterial({ color: 0x1e2942, transparent: true, opacity: 0.44 });
  const terrainInkMat = new THREE.LineBasicMaterial({ color: 0x2d5e48, transparent: true, opacity: 0.22 });
  const wireMat = new THREE.LineBasicMaterial({ color: 0x1e2942, transparent: true, opacity: 0.36 });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color('#8ED8FF') });
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
  const ledMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const accentMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp, emissive: new THREE.Color(0x38bdf8), emissiveIntensity: 0.55 });
  const orbitMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42 });
  const rfMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.65, depthWrite: false });
  const redMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const crossMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp, emissive: new THREE.Color(0x149b68), emissiveIntensity: 0.35 });
  const waterTex = makeAnimeWaterTexture();
  const riverMat = new THREE.MeshToonMaterial({
    map: waterTex,
    gradientMap: toonRamp,
    color: 0xffffff,
    emissive: new THREE.Color(0x1d8cf8),
    emissiveIntensity: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const roadMat = bodyMat.clone();
  roadMat.polygonOffset = true;
  roadMat.polygonOffsetFactor = roadMat.polygonOffsetUnits = -2;
  const ringMat = (op = 0) => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: op, depthWrite: false });

  const root = new THREE.Group();
  scene.add(root);

  // Soft sky-tinted drop shadow under the floating anime diorama island
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(22.5, 15.5), new THREE.MeshBasicMaterial({ map: makeBlobTexture(), transparent: true, depthWrite: false, opacity: 0.85 }));
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = -0.6;
  root.add(blob);

  await tick();

  // ---- terrain, river, roads
  const tparts = [];
  for (const kind of [['base'], ['pad'], ['hill']]) {
    tparts.push(...terrainGeometry(LAYERS.filter((l) => kind.includes(l.kind))));
    await tick();
  }
  const terrainGeo = mergeGeometries(tparts);
  const terrain = new THREE.Mesh(terrainGeo, bodyMat);
  terrain.castShadow = terrain.receiveShadow = quality.shadows;
  root.add(terrain);
  addInkOutline(root, terrainGeo, terrainInkMat, 35);
  await tick();

  const river = new THREE.Mesh(riverGeometry(), riverMat);
  river.receiveShadow = quality.shadows;
  root.add(river);
  const curves = roadCurves();
  root.add(new THREE.Mesh(roadGeometry(curves), roadMat));

  // ---- Iconic Vermilion Japanese Arched Bridge (Taiko-bashi) + Hanging Paper Lanterns
  {
    const bl = [];
    const c = curves[3];
    const pts = c.getSpacedPoints(200);
    let bi = 0;
    let bd = Infinity;
    pts.forEach((p, i) => {
      const d = Math.hypot(p.x - riverNearest(p.x, p.z).x, p.z - riverNearest(p.x, p.z).z);
      if (d < bd) { bd = d; bi = i; }
    });
    const p = pts[bi];
    const tan = pts[Math.min(pts.length - 1, bi + 1)].clone().sub(pts[Math.max(0, bi - 1)]);
    const ry = -Math.atan2(tan.z, tan.x);
    const cs = Math.cos(ry);
    const sn = Math.sin(ry);
    // Warm timber bridge deck
    box(bl, 1.24, 0.045, 0.38, p.x, 0.025, p.z, COL.wood, ry);
    // Vermilion rails + corner posts with golden giboshi finials + 4 hanging lanterns
    for (const o of [-0.185, 0.185]) {
      box(bl, 1.28, 0.045, 0.032, p.x - o * sn, 0.14, p.z - o * cs, COL.vermilion, ry);
      box(bl, 1.24, 0.028, 0.024, p.x - o * sn, 0.085, p.z - o * cs, COL.vermilion, ry);
      for (const s of [-0.56, 0, 0.56]) {
        const px = p.x + s * cs - o * sn;
        const pz = p.z - s * sn - o * cs;
        box(bl, 0.045, 0.19, 0.045, px, 0.03, pz, COL.vermilion, ry);
        cyl(bl, 0.028, 0.022, 0.04, px, 0.22, pz, COL.gold, 8);
      }
      // Paper lanterns at both ends of the bridge
      for (const s of [-0.56, 0.56]) {
        const lx = p.x + s * cs - o * sn;
        const lz = p.z - s * sn - o * cs;
        const lMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.026, 0.068, 8), lanternMat);
        lMesh.position.set(lx, 0.19, lz);
        root.add(lMesh);
      }
    }
    const bridgeGeo = mergeGeometries(bl);
    const bm = new THREE.Mesh(bridgeGeo, bodyMat);
    bm.castShadow = bm.receiveShadow = quality.shadows;
    root.add(bm);
    addInkOutline(root, bridgeGeo, inkMat, 28);
  }

  // ---- Scenic Vermilion Torii Gate by the northern riverbank
  {
    const tl = [];
    const tx = -0.32, tz = -2.05, ty = heightAt(tx, tz);
    const tryRot = -0.35;
    const cs = Math.cos(tryRot), sn = Math.sin(tryRot);
    for (const side of [-0.26, 0.26]) {
      const px = tx + side * cs;
      const pz = tz - side * sn;
      cyl(tl, 0.034, 0.042, 0.72, px, ty, pz, COL.vermilion, 8);
      cyl(tl, 0.052, 0.058, 0.08, px, ty, pz, COL.slate, 8);
    }
    // Lower nuki tie beam + curved upper kasagi cap
    box(tl, 0.7, 0.048, 0.046, tx, ty + 0.54, tz, COL.vermilion, tryRot);
    box(tl, 0.84, 0.062, 0.072, tx, ty + 0.69, tz, COL.vermilion, tryRot);
    box(tl, 0.88, 0.032, 0.086, tx, ty + 0.75, tz, COL.ink, tryRot);
    box(tl, 0.07, 0.12, 0.055, tx, ty + 0.57, tz, COL.gold, tryRot);
    const toriiGeo = mergeGeometries(tl);
    const tm = new THREE.Mesh(toriiGeo, bodyMat);
    tm.castShadow = tm.receiveShadow = quality.shadows;
    root.add(tm);
    addInkOutline(root, toriiGeo, inkMat, 26);
  }

  // ---- Iconic Japanese Utility Poles (Denchuu) + Thin Catenary Wires along town street
  {
    const pl = [];
    const poleCoords = [[-2.65, -0.55], [-0.85, -0.15], [1.45, -0.68], [2.45, 0.45]];
    const tops = [];
    for (const [x, z] of poleCoords) {
      const y = heightAt(x, z);
      cyl(pl, 0.02, 0.028, 0.96, x, y, z, COL.mid, 6);
      box(pl, 0.24, 0.022, 0.024, x, y + 0.84, z, COL.dark, 0.4);
      box(pl, 0.18, 0.02, 0.02, x, y + 0.72, z, COL.dark, 0.4);
      cyl(pl, 0.042, 0.042, 0.11, x + 0.045, y + 0.56, z, COL.stone, 8);
      tops.push(new THREE.Vector3(x, y + 0.85, z));
    }
    const poleMesh = mesh(pl, bodyMat);
    poleMesh.castShadow = quality.shadows;
    root.add(poleMesh);
    // Sagging catenary power wires connecting consecutive poles
    for (let i = 0; i < tops.length - 1; i++) {
      const a = tops[i], b = tops[i + 1];
      const midPt = a.clone().lerp(b, 0.5);
      midPt.y -= 0.14;
      const wireCurve = new THREE.QuadraticBezierCurve3(a, midPt, b);
      const wireGeo = new THREE.BufferGeometry().setFromPoints(wireCurve.getPoints(12));
      root.add(new THREE.Line(wireGeo, wireMat));
    }
  }

  await tick();

  // ---- landmarks
  const ctx = { bodyMat, cloudMat, steamMat, inkMat, accentMat, orbitMat, rfMat, redMat, crossMat, reduced: reducedMotion, scenery: [], plot: null };
  const plots = [];
  const anims = [];
  const pickers = [];
  const ringGeo = new THREE.RingGeometry(1.5, 1.66, 48);
  ringGeo.rotateX(-Math.PI / 2);
  paint(ringGeo, '#38BDF8');

  const build = (p) => {
    const L = { body: [], glow: [], led: [], group: new THREE.Group(), anim: [] };
    ctx.plot = p;
    LANDMARKS[p.slug](L, ctx);
    const gr = L.group;
    gr.position.set(p.x, PAD_TOP, p.z);
    for (const [list, mat, shadow, outlined] of [
      [L.body, bodyMat, true, true],
      [L.glow, glowMat, false, false],
      [L.led, ledMat, false, false],
    ]) {
      if (!list.length) continue;
      const merged = mergeGeometries(list);
      const m = new THREE.Mesh(merged, mat);
      m.castShadow = shadow && quality.shadows;
      m.receiveShadow = shadow && quality.shadows;
      gr.add(m);
      if (outlined) addInkOutline(gr, merged, inkMat, 27);
    }
    gr.traverse((o) => { if (o.isMesh && o.material === bodyMat) { o.castShadow = quality.shadows; o.receiveShadow = quality.shadows; } });
    root.add(gr);
    const ring = new THREE.Mesh(ringGeo, ringMat(0));
    ring.position.set(p.x, 0.032, p.z);
    ring.visible = false;
    root.add(ring);
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, p.top + 0.32, 8), new THREE.MeshBasicMaterial({ visible: false }));
    pick.position.set(p.x, PAD_TOP + (p.top + 0.32) / 2, p.z);
    pick.userData.slug = p.slug;
    root.add(pick);
    pickers.push(pick);
    anims.push(...L.anim);
    plots.push({ ...p, group: gr, ring, hl: 0, target: 0 });
  };
  for (let i = 0; i < PLOTS.length; i += 3) {
    PLOTS.slice(i, i + 3).forEach(build);
    await tick();
  }

  // ---- Anime Scenery: Blooming Sakura Groves + Lush Emerald Pines
  {
    const sc = ctx.scenery;
    const r = rng(13);
    const placed = [];
    const roadPts = curves.flatMap((c) => c.getSpacedPoints(Math.max(2, Math.round(c.getLength() / 0.3))));
    for (let tries = 0; tries < 780 && placed.length < 52; tries++) {
      const x = (r() * 2 - 1) * 6.65;
      const z = (r() * 2 - 1) * 4.35;
      if (!insideIsland(x, z, 0.91)) continue;
      if (PLOTS.some((p) => Math.hypot(p.x - x, p.z - z) < 1.65)) continue;
      if (Math.hypot(x + 0.32, z + 2.05) < 0.72) continue; // keep torii clear
      const rn = riverNearest(x, z);
      if (Math.hypot(rn.x - x, rn.z - z) < 0.85) continue;
      if (roadPts.some((p) => Math.hypot(p.x - x, p.z - z) < 0.5)) continue;
      if (placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < 0.52)) continue;
      placed.push([x, z]);
      const y = heightAt(x, z);
      const s = 0.82 + r() * 0.52;
      const pickTree = r();
      if (pickTree < 0.46) {
        // Fluffy multi-puff blooming Sakura tree
        cyl(sc, 0.028 * s, 0.042 * s, 0.2 * s, x, y, z, COL.woodDark, 6);
        ico(sc, 0.21 * s, x, y + 0.17 * s, z, r() < 0.5 ? COL.sakura1 : COL.sakura2, 1);
        ico(sc, 0.14 * s, x + 0.12 * s, y + 0.23 * s, z + 0.07 * s, COL.sakura3, 1);
        ico(sc, 0.13 * s, x - 0.11 * s, y + 0.21 * s, z - 0.06 * s, COL.sakura1, 1);
      } else if (pickTree < 0.78) {
        // Stylized anime tiered pine
        cyl(sc, 0.028 * s, 0.04 * s, 0.16 * s, x, y, z, COL.woodDark, 6);
        cone(sc, 0.21 * s, 0.34 * s, x, y + 0.14 * s, z, COL.leafDeep, 7);
        cone(sc, 0.16 * s, 0.28 * s, x, y + 0.33 * s, z, COL.leaf, 7);
      } else {
        // Round Ghibli broadleaf tree
        cyl(sc, 0.028 * s, 0.04 * s, 0.18 * s, x, y, z, COL.woodDark, 6);
        ico(sc, 0.21 * s, x, y + 0.16 * s, z, r() < 0.5 ? COL.leaf2 : COL.grass, 1);
      }
    }
    const m = mesh(sc, bodyMat);
    m.castShadow = m.receiveShadow = quality.shadows;
    root.add(m);
  }

  // ---- Floating 3D Anime Cumulus Clouds around island horizon rim
  const cloudGroups = [];
  {
    const cloudDefs = [
      [-8.8, 1.2, -4.2, 1.15],
      [8.4, 1.5, -4.6, 1.05],
      [9.0, 0.8, 2.8, 0.95],
      [-8.5, 0.7, 3.6, 0.9],
      [0.4, 1.7, -6.6, 1.25],
    ];
    cloudDefs.forEach(([x, y, z, sc], idx) => {
      const cl = [];
      ico(cl, 0.62 * sc, 0, 0, 0, '#FFFFFF', 1);
      ico(cl, 0.48 * sc, 0.52 * sc, -0.08 * sc, 0.1 * sc, '#F5FAFF', 1);
      ico(cl, 0.44 * sc, -0.5 * sc, -0.1 * sc, -0.08 * sc, '#EEF7FF', 1);
      ico(cl, 0.36 * sc, 0.18 * sc, 0.22 * sc, -0.12 * sc, '#FFFFFF', 1);
      const cg = new THREE.Mesh(mergeGeometries(cl), cloudMat);
      cg.position.set(x, y, z);
      root.add(cg);
      cloudGroups.push({ mesh: cg, x0: x, y0: y, phase: idx * 1.4 });
    });
  }

  // ---- Drifting Sakura Petals (56 instanced fluttering cherry blossom petals!)
  const PETALS = 56;
  const petalGeo = new THREE.PlaneGeometry(0.11, 0.075);
  const petalMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.9 });
  const petalMesh = new THREE.InstancedMesh(petalGeo, petalMat, PETALS);
  const petals = [];
  {
    const r = rng(73);
    const pCols = [new THREE.Color('#FFB8D8'), new THREE.Color('#FFD9EC'), new THREE.Color('#FF96C4')];
    for (let i = 0; i < PETALS; i++) {
      petals.push({
        x0: (r() * 2 - 1) * 7.2,
        y0: 0.8 + r() * 3.2,
        z0: (r() * 2 - 1) * 4.8,
        vx: 0.28 + r() * 0.22,
        vy: 0.16 + r() * 0.12,
        vz: 0.08 + r() * 0.14,
        phase: r() * Math.PI * 2,
      });
      petalMesh.setColorAt(i, pCols[i % pCols.length]);
    }
  }
  const _ptMat = new THREE.Matrix4();
  const _ptPos = new THREE.Vector3();
  const _ptQuat = new THREE.Quaternion();
  const _ptEuler = new THREE.Euler();
  const _ptScale = new THREE.Vector3(1, 1, 1);
  function movePetals(t) {
    petals.forEach((p, i) => {
      const wrap = (v, min, max) => min + ((((v - min) % (max - min)) + (max - min)) % (max - min));
      const x = wrap(p.x0 + t * p.vx + Math.sin(t * 1.4 + p.phase) * 0.28, -7.4, 7.4);
      const y = wrap(p.y0 - t * p.vy, 0.25, 3.9);
      const z = wrap(p.z0 + t * p.vz + Math.cos(t * 1.1 + p.phase) * 0.22, -5.0, 5.0);
      _ptPos.set(x, y, z);
      _ptEuler.set(t * 2.1 + p.phase, t * 1.5 + p.phase, Math.sin(t * 2.5 + p.phase) * 0.9);
      _ptQuat.setFromEuler(_ptEuler);
      _ptMat.compose(_ptPos, _ptQuat, _ptScale);
      petalMesh.setMatrixAt(i, _ptMat);
    });
    petalMesh.instanceMatrix.needsUpdate = true;
  }
  movePetals(1.2);
  petalMesh.frustumCulled = false;
  root.add(petalMesh);

  // ---- Cute Anime Mini Cars / Data Shuttles gliding on the town streets
  const PACKETS = 14;
  const packetMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 0.075, 0.095), new THREE.MeshBasicMaterial({ color: 0xffffff }), PACKETS);
  const packets = [];
  {
    const r = rng(5);
    const carCols = ['#38BDF8', '#FACC15', '#FF8FC0', '#FFFFFF'];
    for (let i = 0; i < PACKETS; i++) {
      packets.push({ c: curves[Math.floor(r() * curves.length)], t: r(), v: 0.045 + r() * 0.045, dir: r() < 0.5 ? 1 : -1 });
      packetMesh.setColorAt(i, new THREE.Color(carCols[i % carCols.length]));
    }
  }
  const _pt = new THREE.Vector3();
  const _ptNext = new THREE.Vector3();
  const _pm = new THREE.Matrix4();
  const _pq = new THREE.Quaternion();
  const _pe = new THREE.Euler();
  function movePackets(t) {
    packets.forEach((p, i) => {
      const u = (((p.t + p.dir * t * p.v) % 1) + 1) % 1;
      const u2 = (((u + p.dir * 0.015) % 1) + 1) % 1;
      p.c.getPointAt(u, _pt);
      p.c.getPointAt(u2, _ptNext);
      const yaw = Math.atan2(_ptNext.x - _pt.x, _ptNext.z - _pt.z);
      _pt.y = heightAt(_pt.x, _pt.z) + 0.075;
      _pe.set(0, yaw + Math.PI / 2, 0);
      _pq.setFromEuler(_pe);
      _pm.compose(_pt, _pq, _ptScale);
      packetMesh.setMatrixAt(i, _pm);
    });
    packetMesh.instanceMatrix.needsUpdate = true;
  }
  movePackets(0.35);
  packetMesh.frustumCulled = false;
  root.add(packetMesh);

  await tick();

  // ---- camera + controls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.7;
  controls.minPolarAngle = 0.42;
  controls.maxPolarAngle = 1.08;
  controls.minAzimuthAngle = AZ0 - 0.95;
  controls.maxAzimuthAngle = AZ0 + 0.95;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.target.copy(TARGET);
  renderer.domElement.style.touchAction = 'pan-y';
  const onWheelCapture = (e) => { if (!e.ctrlKey && !e.metaKey) e.stopImmediatePropagation(); };
  container.addEventListener('wheel', onWheelCapture, { capture: true, passive: true });

  let fitD = D_DESK;
  let width = 1;
  let height = 1;
  const sph = new THREE.Spherical();
  const _v = new THREE.Vector3();
  const setLimits = () => {
    controls.minDistance = fitD * 0.4;
    controls.maxDistance = fitD * 1.15;
  };
  const place = (target, radius, theta, phi) => {
    controls.target.copy(target);
    sph.set(radius, phi, theta);
    camera.position.setFromSpherical(sph).add(target);
    camera.lookAt(target);
  };
  const defaultState = () => ({ target: TARGET.clone(), radius: fitD, theta: AZ0, phi: Math.PI / 2 - EL0 });
  const readState = () => {
    _v.copy(camera.position).sub(controls.target);
    sph.setFromVector3(_v);
    return { target: controls.target.clone(), radius: sph.radius, theta: sph.theta, phi: sph.phi };
  };

  let dirty = true;
  let anchorsDirty = true;
  const handleResize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    const prevD = fitD;
    width = w;
    height = h;
    camera.aspect = w / h;
    camera.fov = fitFov(w / h);
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    fitD = fitDistance(w / h);
    setLimits();
    const s = readState();
    place(s.target, s.radius * (fitD / prevD), s.theta, s.phi);
    dirty = anchorsDirty = true;
  };
  place(TARGET, D_DESK, AZ0, Math.PI / 2 - EL0);
  handleResize();
  const ro = new ResizeObserver(handleResize);
  ro.observe(container);

  // ---- fly / return
  let fly = null;
  let home = null;
  let focused = null;
  const cancelFly = () => {
    if (!fly) return;
    const done = fly.done;
    fly = null;
    done();
  };
  function flyTo(state, dur = 0.8) {
    cancelFly();
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    if (reducedMotion || dur <= 0) {
      place(state.target, state.radius, state.theta, state.phi);
      dirty = anchorsDirty = true;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      fly = { from: readState(), to: state, t0: performance.now(), dur: dur * 1000, done: resolve };
      controls.enabled = false;
      dirty = true;
    });
  }
  const stepFly = (now) => {
    const f = fly;
    const u = Math.min(1, (now - f.t0) / f.dur);
    const k = ease(u);
    _v.lerpVectors(f.from.target, f.to.target, k);
    place(_v, THREE.MathUtils.lerp(f.from.radius, f.to.radius, k), THREE.MathUtils.lerp(f.from.theta, f.to.theta, k), THREE.MathUtils.lerp(f.from.phi, f.to.phi, k));
    if (u >= 1) {
      fly = null;
      controls.enabled = true;
      f.done();
    }
    dirty = anchorsDirty = true;
  };
  const bySlug = (slug) => plots.find((p) => p.slug === slug);
  const api = {
    focusProject(slug) {
      const p = bySlug(slug);
      if (!p) return Promise.resolve();
      if (!focused) home = { ...readState(), radius: readState().radius / fitD };
      focused = slug;
      const s = readState();
      return flyTo({ target: new THREE.Vector3(p.x, PAD_TOP + 0.35, p.z), radius: fitD * 0.5, theta: s.theta, phi: Math.min(s.phi, 0.95) });
    },
    returnView() {
      if (!focused) return Promise.resolve();
      focused = null;
      const h = home || { ...defaultState(), radius: 1 };
      home = null;
      return flyTo({ ...h, radius: h.radius * fitD });
    },
    resetView() {
      focused = null;
      home = null;
      return flyTo(defaultState(), 0.7);
    },
    highlight(slug) {
      plots.forEach((p) => { p.target = p.slug === slug ? 1 : 0; });
      dirty = true;
    },
    pulseLanding(slug) {
      const p = bySlug(slug);
      if (!p || reducedMotion) return;
      p.bounce = 1;
      dirty = true;
    },
    setMood(mode) {
      moodTarget = mode === 'ops' ? 1 : 0;
      onModeChange(mode === 'ops' ? 'ops' : 'day');
      dirty = true;
    },
    toggleMood() {
      api.setMood(moodTarget > 0.5 ? 'day' : 'ops');
    },
    anchors() {
      camera.updateMatrixWorld();
      return plots.map((p) => {
        _v.set(p.x, PAD_TOP + p.top + 0.1 + p.hl * 0.08, p.z).project(camera);
        return { slug: p.slug, x: (_v.x * 0.5 + 0.5) * width, y: (-_v.y * 0.5 + 0.5) * height, visible: _v.z < 1 };
      });
    },
    renderNow() {
      renderer.render(scene, camera);
    },
    get size() { return { width, height }; },
  };

  // ---- pointer picking
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hovered = null;
  let pickPending = null;
  let down = null;
  const pick = (cx, cy) => {
    const r = renderer.domElement.getBoundingClientRect();
    if (!r.width) return null;
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(pickers, false)[0];
    return hit ? hit.object.userData.slug : null;
  };
  const el = renderer.domElement;
  el.style.cursor = 'grab';
  const onMove = (e) => { if (e.pointerType === 'mouse') pickPending = [e.clientX, e.clientY]; };
  const onDown = (e) => { down = [e.clientX, e.clientY]; if (fly) { cancelFly(); controls.enabled = true; } el.style.cursor = 'grabbing'; };
  const onUp = (e) => {
    el.style.cursor = hovered ? 'pointer' : 'grab';
    if (!down) return;
    const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
    down = null;
    if (moved > 8) return;
    const slug = pick(e.clientX, e.clientY);
    if (slug) onSelect(slug);
  };
  const onLeave = () => { pickPending = null; if (hovered) { hovered = null; onHover(null); } };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointerleave', onLeave);

  // ---- loop
  let moodTarget = 0;
  let mood = 0;
  let visible = true;
  let raf = 0;
  let lastNow = performance.now();
  const clock = { t: 0 };
  const tmpBg = new THREE.Color();
  const dayWin = new THREE.Color('#8ED8FF');
  const nightWin = new THREE.Color('#FFE074');
  const dayCloudTint = new THREE.Color('#FFFFFF');
  const nightCloudTint = new THREE.Color('#475A9B');
  const dayCloudEm = new THREE.Color('#DDF2FF');
  const nightCloudEm = new THREE.Color('#1D2B5C');

  const frame = (now) => {
    raf = 0;
    if (!visible) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - lastNow) / 1000);
    lastNow = now;
    if (!reducedMotion) clock.t += dt;

    if (pickPending) {
      const s = pick(pickPending[0], pickPending[1]);
      pickPending = null;
      if (s !== hovered) { hovered = s; el.style.cursor = s ? 'pointer' : 'grab'; onHover(s); }
    }
    if (fly) stepFly(now);
    if (!fly && controls.update()) dirty = anchorsDirty = true;

    if (Math.abs(moodTarget - mood) > 0.002) {
      mood += (moodTarget - mood) * Math.min(1, dt * 5);
      dirty = true;
      tmpBg.copy(DAY_BG).lerp(NIGHT_BG, mood);
      scene.background.copy(tmpBg);
      nightSkyMat.opacity = mood;
      fineStars.visible = sparkleStars.visible = mood > 0.02;
      fineStarMat.opacity = mood * 0.92;
      sparkleStarMat.opacity = mood * 0.96;
      hemi.intensity = THREE.MathUtils.lerp(1.15, 0.36, mood);
      key.intensity = THREE.MathUtils.lerp(1.95, 0.34, mood);
      rim.intensity = THREE.MathUtils.lerp(0.55, 1.05, mood);
      // Warm golden anime interior windows at night (bright luminous amber!)
      glowMat.color.copy(dayWin).lerp(nightWin, mood).multiplyScalar(THREE.MathUtils.lerp(1.0, 1.35, mood));
      lanternMat.color.setRGB(
        THREE.MathUtils.lerp(1.0, 1.9, mood),
        THREE.MathUtils.lerp(0.82, 1.3, mood),
        THREE.MathUtils.lerp(0.4, 0.45, mood)
      );
      cloudMat.color.copy(dayCloudTint).lerp(nightCloudTint, mood);
      cloudMat.emissive.copy(dayCloudEm).lerp(nightCloudEm, mood);
      steamMat.opacity = THREE.MathUtils.lerp(0.72, 0.35, mood);
      inkMat.opacity = THREE.MathUtils.lerp(0.44, 0.62, mood);
      blob.material.opacity = THREE.MathUtils.lerp(0.85, 0.45, mood);
      riverMat.emissiveIntensity = THREE.MathUtils.lerp(0.1, 0.58, mood);
      crossMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 1.45, mood);
    }

    for (const p of plots) {
      if (Math.abs(p.target - p.hl) > 0.002) {
        p.hl += (p.target - p.hl) * Math.min(1, dt * 10);
        p.group.position.y = PAD_TOP + p.hl * 0.08;
        p.ring.material.opacity = p.hl * 0.92;
        p.ring.visible = p.hl > 0.01;
        dirty = anchorsDirty = true;
      }
      if (p.bounce && p.bounce > 0.005) {
        p.bounce = Math.max(0, p.bounce - dt * 2.8);
        const w = Math.sin((1 - p.bounce) * Math.PI * 2.5) * p.bounce;
        const sxz = 1 + w * 0.14;
        const sy = 1 - w * 0.16;
        p.group.scale.set(sxz, sy, sxz);
        p.ring.visible = true;
        const rScale = 1 + (1 - p.bounce) * 0.55;
        p.ring.scale.set(rScale, rScale, 1);
        p.ring.material.opacity = Math.max(p.hl * 0.92, p.bounce * 0.95);
        if (p.bounce <= 0.005) {
          p.bounce = 0;
          p.group.scale.set(1, 1, 1);
          p.ring.scale.set(1, 1, 1);
          p.ring.material.opacity = p.hl * 0.92;
          p.ring.visible = p.hl > 0.01;
        }
        dirty = true;
      }
    }

    if (!reducedMotion) {
      const t = clock.t;
      waterTex.offset.x = -t * 0.14;
      movePackets(t);
      movePetals(t);
      cloudGroups.forEach((c) => {
        c.mesh.position.x = c.x0 + Math.sin(t * 0.18 + c.phase) * 0.45;
        c.mesh.position.y = c.y0 + Math.cos(t * 0.28 + c.phase) * 0.08;
      });
      anims.forEach((fn) => fn(t));
      if (sparkleStars.visible) {
        sparkleStarMat.opacity = mood * (0.76 + 0.24 * Math.sin(t * 2.2));
      }
      const pulse = 0.65 + 0.35 * Math.sin(t * 3);
      ledMat.color.setScalar(0.65 + pulse * 0.85);
      dirty = true;
    }

    if (dirty) {
      dirty = false;
      renderer.render(scene, camera);
    }
    if (anchorsDirty) {
      anchorsDirty = false;
      onAnchors(api.anchors(), width, height);
    }
  };
  const start = () => { if (!raf && visible) { lastNow = performance.now(); raf = requestAnimationFrame(frame); } };
  const vis = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
    if (visible) { dirty = anchorsDirty = true; start(); }
  }, { threshold: 0.02 });
  vis.observe(container);

  try { await renderer.compileAsync(scene, camera); } catch { /* first render compiles */ }
  anims.forEach((fn) => fn(0.4));
  dirty = anchorsDirty = true;
  start();

  return Object.assign(api, {
    destroy() {
      cancelAnimationFrame(raf);
      visible = false;
      ro.disconnect();
      vis.disconnect();
      container.removeEventListener('wheel', onWheelCapture, { capture: true });
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointerleave', onLeave);
      controls.dispose();
      daySkyTex.dispose();
      nightSkyTex.dispose();
      dotStarTex.dispose();
      sparkleStarTex.dispose();
      toonRamp.dispose();
      waterTex.dispose();
      scene.traverse((o) => { o.geometry?.dispose?.(); });
      renderer.dispose();
      el.remove();
    },
  });
}

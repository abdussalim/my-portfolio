// Project city: a low-poly contour-map island with one landmark per project.
// Everything is procedural. Static geometry is merged (vertex colors, shared materials), so the whole
// island is a few dozen draw calls. Ambient motion only runs while visible and never under reduced motion.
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
  { slug: 'edunusa', x: -4.3, z: -1.5, top: 1.7 },
  { slug: 'sobatpart', x: -3.9, z: 1.6, top: 0.95 },
  { slug: 'dkn', x: -1.9, z: 0.1, top: 0.95 },
  { slug: 'heliyon-research', x: -1.4, z: 2.9, top: 0.7 },
  { slug: 'mgmp', x: 0.9, z: -2.6, top: 0.95 },
  { slug: 'istana-block', x: 2.7, z: -0.9, top: 1.15 },
  { slug: 'asapify', x: 4.2, z: -2.6, top: 2.0 },
  { slug: 'zaina-shop', x: 2.7, z: 1.6, top: 0.95 },
  { slug: 'instrumeta', x: 5.0, z: 0.6, top: 1.7 },
];

const COL = {
  white: '#F7F8FA', stone: '#DCE1E8', mid: '#B4BDCA', dark: '#3A4455', slate: '#1F2937',
  cobalt: '#2F62EA', cobaltDark: '#1D3FA8', cobaltSoft: '#9DB7F5', amber: '#F2A33A', emerald: '#1FA36B',
  red: '#E5484D', wood: '#B58A5C', woodDark: '#7E5F3E', brick: '#D49A82', glass: '#7FA4D6',
  grass: '#7DBB6A', leaf: '#5DA55A', leaf2: '#78BC6C', peat: '#6B4F3A', water: '#8CC0F5', clay: '#C98B6B',
  cream: '#FBF3E4',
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
const ico = (l, r, x, y, z, c) => add(l, new THREE.IcosahedronGeometry(r, 0), c, x, y + r, z);
// Gable prism: triangle (w x h) extruded along z (d). ry turns the ridge.
function prism(l, w, h, d, x, y, z, c, ry = 0) {
  const sh = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false });
  g.translate(0, 0, -d / 2);
  add(l, g, c, x, y, z, 0, ry, 0);
}
// Vertex-color a standalone geometry so it can share a shader program with the merged meshes.
function paint(geo, color) {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
const mesh = (list, mat) => (list.length ? new THREE.Mesh(mergeGeometries(list), mat) : null);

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

// ---------------------------------------------------------------- terrain layers (contour slabs)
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
  mk(0, 0, 7.2, 4.8, -0.54, -0.36, '#9FB38C', '#8DA27A', 0.05, baseWob, 'base');
  mk(0, 0, 7.05, 4.65, -0.36, -0.18, '#B3C79F', '#9DB289', 0.05, baseWob, 'base');
  mk(0, 0, 6.9, 4.5, -0.18, 0, '#D3E1BD', '#B4C69F', 0.05, baseWob, 'base');
  // plot pads: two concentric steps
  PLOTS.forEach((p, i) => {
    const ph = [i * 1.3, i * 0.7 + 1, i * 2.1];
    mk(p.x, p.z, 1.42, 1.42, 0, 0.07, '#E9F0D8', '#C6D4B0', 0.05, ph, 'pad');
    mk(p.x, p.z, 1.04, 1.04, 0.07, PAD_TOP, '#F6F8EA', '#D3DDC0', 0.04, ph, 'pad');
  });
  // contour hills
  [[-3.5, -3.4, 1.0], [3.0, -3.7, 0.95], [4.2, 3.1, 0.95], [-3.2, 3.4, 0.9]].forEach(([x, z, r], i) => {
    const ph = [i * 1.9 + 0.4, i + 2, i * 0.6];
    const tops = ['#C2D9A8', '#B3D098', '#A4C78A', '#96BD7C'];
    for (let k = 0; k < 4; k++) mk(x, z, r * (1.15 - k * 0.27), r * (1.15 - k * 0.27) * 0.9, k * 0.09, (k + 1) * 0.09, tops[k], '#7F9C6C', 0.07, ph, 'hill');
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

// ---------------------------------------------------------------- river + roads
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
    const w = (0.78 + 0.16 * Math.sin(i * 0.17)) * Math.min(1, 0.45 + Math.min(i, n - 1 - i) / 6) * 0.5;
    const nx = -tz / len;
    const nz = tx / len;
    if (i) acc += Math.hypot(p.x - riverPts[i - 1].x, p.z - riverPts[i - 1].z);
    pos.push(p.x + nx * w, 0.012, p.z + nz * w, p.x - nx * w, 0.012, p.z - nz * w);
    uv.push(acc * 0.5, 0, acc * 0.5, 1);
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
    // stop at the pad edge instead of the plot centre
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
  const edge = new THREE.Color('#98A48A');
  const face = new THREE.Color('#FFFFFF');
  let base = 0;
  for (const c of curves) {
    const pts = c.getSpacedPoints(Math.max(10, Math.round(c.getLength() / 0.12)));
    for (const [w, color, lift] of [[0.3, edge, 0], [0.2, face, 0.004]]) {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        const tx = b.x - a.x;
        const tz = b.z - a.z;
        const l = Math.hypot(tx, tz) || 1;
        const nx = (-tz / l) * (w / 2);
        const nz = (tx / l) * (w / 2);
        const y = heightAt(p.x, p.z) + 0.016 + lift;
        pos.push(p.x + nx, y, p.z + nz, p.x - nx, y, p.z - nz);
        col.push(color.r, color.g, color.b, color.r, color.g, color.b);
        if (i < pts.length - 1) idx.push(base + i * 2, base + i * 2 + 2, base + i * 2 + 1, base + i * 2 + 1, base + i * 2 + 2, base + i * 2 + 3);
      }
      base += pts.length * 2;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- landmarks
// Local origin = pad top, +z toward the default camera.
const LANDMARKS = {
  edunusa(L, ctx) {
    const b = L.body, g = L.glow;
    box(b, 0.62, 0.42, 0.6, -0.55, 0, 0.05, COL.white);
    box(b, 0.62, 0.42, 0.6, 0.55, 0, 0.05, COL.white);
    box(b, 0.66, 0.62, 0.62, 0, 0, 0.05, COL.white);
    box(b, 1.86, 0.05, 0.72, 0, 0.42, 0.05, COL.mid);
    box(b, 0.7, 0.05, 0.68, 0, 0.62, 0.05, COL.cobalt);
    box(b, 0.24, 0.26, 0.04, 0, 0, 0.38, COL.dark);
    box(b, 0.5, 0.04, 0.2, 0, 0.26, 0.45, COL.cobaltSoft);
    for (const x of [-0.7, -0.4, 0.4, 0.7]) box(g, 0.14, 0.12, 0.02, x, 0.18, 0.355, COL.glass);
    for (const x of [-0.18, 0.18]) box(g, 0.1, 0.12, 0.02, x, 0.38, 0.365, COL.glass);
    // SSO tower
    cyl(b, 0.12, 0.17, 1.15, 0.95, 0, -0.35, COL.stone, 8);
    box(b, 0.38, 0.1, 0.38, 0.95, 1.15, -0.35, COL.cobalt);
    cyl(g, 0.06, 0.06, 0.28, 0.95, 1.25, -0.35, COL.cobaltSoft, 8);
    cone(b, 0.07, 0.14, 0.95, 1.53, -0.35, COL.cobalt, 8);
    // flag
    cyl(b, 0.015, 0.015, 0.7, -1.05, 0, 0.45, COL.mid, 5);
    box(b, 0.2, 0.12, 0.015, -0.95, 0.56, 0.45, COL.red);
    ico(ctx.scenery, 0.2, 1.0, 0, 0.55, COL.leaf);
    const ring = new THREE.Mesh(paint(new THREE.TorusGeometry(0.26, 0.022, 6, 20), '#3B6FEA'), ctx.accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0.95, 1.38, -0.35);
    L.group.add(ring);
    L.anim.push((t) => { ring.rotation.z = t * 1.6; ring.position.y = 1.38 + Math.sin(t * 2) * 0.05; });
  },

  sobatpart(L, ctx) {
    const b = L.body, g = L.glow, l = L.led;
    box(b, 1.3, 0.45, 0.8, 0.05, 0, -0.15, COL.stone);
    prism(b, 0.96, 0.3, 1.4, 0.05, 0.45, -0.15, COL.cobaltDark, Math.PI / 2);
    box(b, 0.46, 0.34, 0.03, 0.05, 0, 0.26, COL.dark);
    for (let i = 0; i < 4; i++) box(b, 0.46, 0.012, 0.035, 0.05, 0.05 + i * 0.075, 0.275, COL.mid);
    box(g, 0.16, 0.1, 0.02, -0.45, 0.28, 0.26, COL.glass);
    // crates
    box(b, 0.24, 0.2, 0.24, 0.85, 0, 0.35, COL.wood);
    box(b, 0.24, 0.2, 0.24, 1.12, 0, 0.35, COL.wood);
    box(b, 0.24, 0.2, 0.24, 0.98, 0.2, 0.35, COL.amber, 0.25);
    // server nodes
    for (const x of [0.5, 0.78]) {
      box(b, 0.22, 0.52, 0.26, x, 0, -0.78, COL.slate);
      for (let i = 0; i < 4; i++) box(l, 0.14, 0.025, 0.02, x, 0.1 + i * 0.1, -0.64, COL.emerald);
    }
    // mini excavator
    const ex = new THREE.Group();
    ex.position.set(-0.7, 0, 0.6);
    ex.rotation.y = 0.5;
    const eb = [];
    box(eb, 0.5, 0.1, 0.2, 0, 0, 0, COL.slate);
    box(eb, 0.3, 0.14, 0.24, 0, 0.1, 0, COL.amber);
    box(eb, 0.14, 0.16, 0.16, -0.06, 0.24, 0, COL.glass);
    ex.add(new THREE.Mesh(mergeGeometries(eb), ctx.bodyMat));
    const arm = new THREE.Group();
    arm.position.set(0.12, 0.2, 0);
    const ab = [];
    box(ab, 0.42, 0.06, 0.07, 0.2, 0, 0, COL.amber, 0, 0, 0.5);
    box(ab, 0.07, 0.3, 0.07, 0.46, 0.1, 0, COL.amber);
    box(ab, 0.12, 0.08, 0.1, 0.46, 0.04, 0, COL.dark);
    arm.add(new THREE.Mesh(mergeGeometries(ab), ctx.bodyMat));
    ex.add(arm);
    L.group.add(ex);
    L.anim.push((t) => { arm.rotation.z = Math.sin(t * 1.2) * 0.22; });
  },

  'istana-block'(L) {
    const b = L.body, g = L.glow;
    box(b, 0.95, 0.42, 0.62, -0.2, 0, -0.2, COL.stone);
    for (let i = 0; i < 3; i++) prism(b, 0.32, 0.2, 0.62, -0.5 + i * 0.3, 0.42, -0.2, COL.dark);
    cyl(b, 0.07, 0.085, 0.8, -0.58, 0.42, -0.38, COL.brick, 8);
    box(b, 0.3, 0.3, 0.03, -0.1, 0, 0.12, COL.dark);
    box(g, 0.16, 0.1, 0.02, -0.5, 0.26, 0.12, COL.glass);
    // conveyor + paver pallet
    box(b, 0.8, 0.06, 0.12, 0.35, 0.18, 0.35, COL.mid, 0.0);
    for (const x of [0.1, 0.35, 0.6]) box(b, 0.1, 0.05, 0.08, x, 0.24, 0.35, COL.clay);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 3; k++) box(b, 0.13, 0.045, 0.09, 0.82 + j * 0.15, k * 0.05, -0.1 + i * 0.11, (i + j + k) % 2 ? '#9AA3AE' : '#C2C8D0');
    // grass-block yard
    box(b, 1.02, 0.03, 0.74, -0.25, 0, 0.62, COL.stone);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const x = -0.6 + i * 0.23;
      const z = 0.4 + j * 0.2;
      box(b, 0.2, 0.05, 0.17, x, 0.03, z, '#B9C0C9');
      box(b, 0.06, 0.052, 0.1, x - 0.045, 0.03, z, COL.grass);
      box(b, 0.06, 0.052, 0.1, x + 0.045, 0.03, z, COL.grass);
    }
  },

  asapify(L, ctx) {
    const b = L.body;
    cyl(b, 1.0, 1.04, 0.04, 0, 0, 0, COL.peat, 18);
    cyl(b, 0.32, 0.34, 0.05, 0.55, 0.04, 0.38, COL.water, 12);
    ico(b, 0.1, -0.6, 0.04, 0.4, COL.leaf2);
    ico(b, 0.08, -0.45, 0.04, -0.5, COL.leaf2);
    for (const [x, z] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]]) box(b, 0.05, 1.0, 0.05, x * 0.9, 0.04, z * 0.9, COL.woodDark);
    for (const y of [0.3, 0.62]) {
      box(b, 0.5, 0.025, 0.025, 0, y, 0.2, COL.woodDark, 0, 0, 0.0);
      box(b, 0.5, 0.025, 0.025, 0, y, -0.2, COL.woodDark);
    }
    box(b, 0.62, 0.05, 0.62, 0, 1.04, 0, COL.wood);
    box(b, 0.44, 0.3, 0.44, 0, 1.09, 0, COL.white);
    box(L.glow, 0.3, 0.12, 0.02, 0, 1.2, 0.225, COL.glass);
    cone(b, 0.4, 0.26, 0, 1.39, 0, COL.red, 4);
    cyl(b, 0.012, 0.012, 0.34, 0, 1.65, 0, COL.mid, 4);
    // orbiting satellite
    const ringGeo = paint(new THREE.TorusGeometry(0.95, 0.008, 4, 64), '#2F62EA');
    const ring = new THREE.Mesh(ringGeo, ctx.orbitMat);
    ring.rotation.set(Math.PI / 2 - 0.5, 0.3, 0);
    ring.position.set(0, 1.75, 0);
    L.group.add(ring);
    const sb = [];
    box(sb, 0.1, 0.07, 0.07, 0, 0, 0, COL.white);
    box(sb, 0.17, 0.012, 0.07, -0.14, 0.03, 0, COL.cobalt);
    box(sb, 0.17, 0.012, 0.07, 0.14, 0.03, 0, COL.cobalt);
    const sat = new THREE.Mesh(mergeGeometries(sb), ctx.bodyMat);
    ring.add(sat);
    L.anim.push((t) => { const a = t * 0.7; sat.position.set(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0); sat.rotation.z = a; });
    if (ctx.reduced) { sat.position.set(0.95 * Math.cos(0.9), 0.95 * Math.sin(0.9), 0); }
  },

  mgmp(L) {
    const b = L.body, g = L.glow;
    box(b, 1.3, 0.42, 0.62, 0, 0, -0.1, COL.white);
    prism(b, 1.46, 0.3, 0.7, 0, 0.42, -0.1, COL.cobalt);
    box(b, 1.36, 0.04, 0.26, 0, 0, 0.32, COL.stone);
    for (const x of [-0.5, -0.17, 0.17, 0.5]) cyl(b, 0.036, 0.036, 0.4, x, 0.04, 0.32, COL.white, 8);
    prism(b, 1.3, 0.16, 0.06, 0, 0.44, 0.32, COL.white);
    box(b, 0.22, 0.28, 0.03, 0, 0.04, 0.21, COL.dark);
    for (const x of [-0.5, 0.5]) box(g, 0.2, 0.14, 0.02, x, 0.15, 0.215, COL.glass);
    // notice board
    for (const x of [0.72, 1.18]) cyl(b, 0.02, 0.02, 0.5, x, 0, 0.55, COL.woodDark, 5);
    box(b, 0.58, 0.32, 0.03, 0.95, 0.3, 0.55, COL.woodDark);
    box(b, 0.14, 0.12, 0.012, 0.8, 0.45, 0.575, COL.white, 0.05);
    box(b, 0.14, 0.12, 0.012, 0.97, 0.4, 0.575, COL.amber, -0.05);
    box(b, 0.14, 0.12, 0.012, 1.1, 0.46, 0.575, COL.cobaltSoft, 0.04);
    box(b, 0.14, 0.1, 0.012, 0.88, 0.33, 0.575, COL.white);
    box(b, 0.14, 0.1, 0.012, 1.06, 0.33, 0.575, COL.emerald, 0.06);
  },

  'zaina-shop'(L, ctx) {
    const b = L.body, g = L.glow;
    box(b, 0.95, 0.5, 0.66, 0, 0, -0.05, COL.cream);
    box(b, 1.0, 0.05, 0.7, 0, 0.5, -0.05, COL.mid);
    box(b, 0.76, 0.14, 0.05, 0, 0.55, 0.28, COL.cobalt);
    box(b, 0.5, 0.05, 0.02, 0, 0.6, 0.31, COL.white);
    for (let i = 0; i < 6; i++) box(b, 0.16, 0.035, 0.3, -0.4 + i * 0.16, 0.38, 0.5 - 0.1, i % 2 ? COL.white : COL.cobalt, 0, -0.4);
    for (const x of [-0.28, 0.28]) box(g, 0.28, 0.22, 0.02, x, 0.08, 0.29, COL.glass);
    box(b, 0.16, 0.3, 0.025, 0.0, 0, 0.29, COL.dark);
    // door camera + visitor counter
    box(b, 0.05, 0.05, 0.1, 0.1, 0.33, 0.34, COL.slate);
    cone(b, 0.025, 0.05, 0.1, 0.33, 0.4, COL.mid, 6);
    box(b, 0.04, 0.4, 0.04, 0.62, 0, 0.45, COL.mid);
    box(b, 0.2, 0.12, 0.04, 0.62, 0.4, 0.45, COL.slate);
    box(L.led, 0.14, 0.06, 0.02, 0.62, 0.43, 0.475, COL.emerald);
    const led = new THREE.Mesh(paint(new THREE.SphereGeometry(0.022, 6, 4), '#FF4D4F'), ctx.redMat);
    led.position.set(0.1, 0.4, 0.405);
    L.group.add(led);
    L.anim.push((t) => { led.visible = Math.floor(t * 1.6) % 2 === 0; });
    ico(ctx.scenery, 0.16, -0.7, 0, 0.5, COL.leaf);
    ico(ctx.scenery, 0.13, -0.55, 0, 0.7, COL.leaf2);
  },

  dkn(L, ctx) {
    const b = L.body, g = L.glow;
    box(b, 1.0, 0.44, 0.62, -0.1, 0, -0.05, COL.white);
    box(b, 1.06, 0.04, 0.68, -0.1, 0.44, -0.05, COL.mid);
    box(b, 0.5, 0.3, 0.5, 0.62, 0, 0.1, COL.white);
    box(b, 0.54, 0.04, 0.54, 0.62, 0.3, 0.1, COL.mid);
    box(b, 0.44, 0.04, 0.24, -0.1, 0.28, 0.4, COL.cobalt);
    box(b, 0.2, 0.26, 0.03, -0.1, 0, 0.27, COL.glass);
    for (const x of [-0.45, 0.25]) box(g, 0.16, 0.14, 0.02, x, 0.2, 0.27, COL.glass);
    box(g, 0.16, 0.12, 0.02, 0.62, 0.12, 0.365, COL.glass);
    // pulsing green cross on the roof
    const cb = [];
    box(cb, 0.34, 0.1, 0.1, 0, 0, 0, COL.emerald);
    box(cb, 0.1, 0.34, 0.1, 0, -0.12, 0, COL.emerald);
    const cross = new THREE.Mesh(mergeGeometries(cb), ctx.crossMat);
    cross.position.set(-0.1, 0.75, -0.05);
    L.group.add(cross);
    cyl(b, 0.025, 0.025, 0.25, -0.1, 0.46, -0.05, COL.mid, 5);
    L.anim.push((t) => { const s = 1 + Math.sin(t * 2.4) * 0.07; cross.scale.set(s, s, s); });
    // ambulance
    box(b, 0.34, 0.14, 0.17, -0.65, 0.02, 0.72, COL.white);
    box(b, 0.12, 0.11, 0.16, -0.46, 0.02, 0.72, COL.cobaltSoft);
    box(b, 0.34, 0.03, 0.175, -0.65, 0.08, 0.72, COL.red);
    box(b, 0.04, 0.03, 0.04, -0.65, 0.16, 0.72, COL.red);
    ico(ctx.scenery, 0.15, 0.85, 0, 0.7, COL.leaf2);
  },

  instrumeta(L, ctx) {
    const b = L.body, g = L.glow, l = L.led;
    box(b, 0.95, 0.46, 0.66, -0.15, 0, -0.1, COL.dark);
    box(b, 1.0, 0.04, 0.7, -0.15, 0.46, -0.1, COL.mid);
    box(g, 0.8, 0.12, 0.02, -0.15, 0.2, 0.235, COL.glass);
    box(b, 0.18, 0.28, 0.03, -0.15, 0, 0.235, COL.cobaltDark);
    box(b, 0.3, 0.08, 0.04, -0.15, 0.37, 0.24, COL.cobalt);
    // roof solar panels
    for (const x of [-0.4, -0.05]) {
      box(b, 0.3, 0.02, 0.22, x, 0.52, -0.1, '#223A86', 0, -0.35);
    }
    // antenna mast + RF ring
    cyl(b, 0.02, 0.03, 1.0, 0.5, 0.46, -0.3, COL.mid, 6);
    cyl(l, 0.05, 0.05, 0.05, 0.5, 1.46, -0.3, COL.red, 8);
    box(b, 0.22, 0.015, 0.015, 0.5, 1.2, -0.3, COL.mid);
    const rf = new THREE.Mesh(paint(new THREE.TorusGeometry(0.16, 0.012, 4, 24), '#2F62EA'), ctx.rfMat);
    rf.rotation.x = Math.PI / 2;
    rf.position.set(0.5, 1.44, -0.3);
    L.group.add(rf);
    L.anim.push((t) => { const p = (t * 0.8) % 1; const s = 0.6 + p * 2.2; rf.scale.set(s, s, s); rf.material.opacity = (1 - p) * 0.6; });
    // IoT PCB with chips
    box(b, 0.62, 0.025, 0.4, 0.15, 0, 0.62, '#2F8F5B');
    box(b, 0.16, 0.04, 0.16, 0.05, 0.025, 0.62, COL.slate);
    box(b, 0.1, 0.035, 0.1, 0.28, 0.025, 0.55, COL.slate);
    box(b, 0.06, 0.03, 0.06, 0.33, 0.025, 0.72, COL.amber);
    box(l, 0.04, 0.03, 0.04, -0.08, 0.025, 0.74, COL.emerald);
    // sensor posts
    for (const [x, z] of [[-0.75, 0.5], [-0.6, 0.78], [0.75, 0.3]]) {
      cyl(b, 0.014, 0.014, 0.3, x, 0, z, COL.mid, 4);
      box(l, 0.05, 0.05, 0.05, x, 0.3, z, COL.cobaltSoft);
    }
  },

  'heliyon-research'(L, ctx) {
    const b = L.body, g = L.glow, l = L.led;
    box(b, 0.52, 0.32, 0.42, -0.45, 0, -0.2, COL.wood);
    box(b, 0.62, 0.04, 0.5, -0.45, 0.32, -0.2, COL.cobalt, 0, 0.18);
    box(b, 0.14, 0.22, 0.03, -0.45, 0, 0.02, COL.woodDark);
    box(g, 0.12, 0.1, 0.02, -0.6, 0.15, 0.02, COL.glass);
    // sediment core rack
    for (let i = 0; i < 3; i++) {
      const x = -0.85 + i * 0.12;
      cyl(b, 0.04, 0.04, 0.1, x, 0, 0.4, '#C9B08A', 8);
      cyl(b, 0.04, 0.04, 0.1, x, 0.1, 0.4, '#8A6A45', 8);
      cyl(b, 0.04, 0.04, 0.1, x, 0.2, 0.4, '#6E7B86', 8);
    }
    box(b, 0.5, 0.025, 0.12, -0.74, 0.3, 0.4, COL.woodDark);
    // pier + probes into the river
    const r = riverNearest(ctx.plot.x + 1.5, ctx.plot.z);
    const dx = r.x - ctx.plot.x;
    const dz = r.z - ctx.plot.z;
    const len = Math.max(1.0, dx - 0.28);
    for (let i = 0; i < Math.round(len / 0.18); i++) box(b, 0.16, 0.035, 0.26, 0.45 + i * 0.18, -0.07, dz * 0.4, COL.wood);
    for (const x of [0.5, 0.5 + len * 0.5, 0.35 + len]) for (const z of [-0.1, 0.1]) cyl(b, 0.025, 0.025, 0.4, x, -0.3, dz * 0.4 + z * 1.2, COL.woodDark, 5);
    const rv = [[dx + 0.05, dz - 0.45, COL.amber], [dx + 0.28, dz + 0.1, COL.cobaltSoft], [dx - 0.05, dz + 0.6, COL.emerald]];
    rv.forEach(([x, z, c], i) => {
      cyl(b, 0.014, 0.014, 0.5, x, -0.15, z, COL.mid, 4);
      box(l, 0.06, 0.06, 0.06, x - 0.03, 0.35 - 0.15, z - 0.03, c);
      L.anim.push((t) => { void i; void t; });
    });
    const buoy = new THREE.Group();
    const bb = [];
    ico(bb, 0.07, 0, -0.04, 0, COL.red);
    cyl(bb, 0.01, 0.01, 0.16, 0, 0.05, 0, COL.white, 4);
    buoy.add(new THREE.Mesh(mergeGeometries(bb), ctx.bodyMat));
    buoy.position.set(dx - 0.35, -0.12, dz + 0.1);
    L.group.add(buoy);
    L.anim.push((t) => { buoy.position.y = -0.12 + Math.sin(t * 2.1) * 0.015; buoy.rotation.z = Math.sin(t * 1.6) * 0.12; });
  },
};

// ---------------------------------------------------------------- scene
function makeStripeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 32;
  const x = c.getContext('2d');
  x.fillStyle = '#7DB6F2';
  x.fillRect(0, 0, 128, 32);
  x.strokeStyle = 'rgba(255,255,255,0.55)';
  x.lineWidth = 1.6;
  const r = rng(7);
  for (let i = 0; i < 12; i++) {
    const y = 3 + r() * 26;
    const s = r() * 110;
    x.beginPath();
    x.moveTo(s, y);
    x.lineTo(s + 10 + r() * 22, y);
    x.stroke();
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
  const g = x.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(20,28,40,0.5)');
  g.addColorStop(0.6, 'rgba(20,28,40,0.2)');
  g.addColorStop(1, 'rgba(20,28,40,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const tick = () => new Promise((r) => setTimeout(r, 0));

const DAY_BG = new THREE.Color('#E3E8EE');
const NIGHT_BG = new THREE.Color('#131922');

/** Camera distance for a viewport aspect. Two framings: desktop poster and mobile poster (object-fit: cover keeps them in sync). */
function fitDistance(aspect) {
  if (aspect >= 1.3) return D_DESK;
  return D_MOBILE * Math.max(1, MOBILE_ASPECT / aspect);
}
/** Wider than the poster: zoom (fov) instead of moving, exactly what cover does to the poster. */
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
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = DAY_BG.clone();
  const camera = new THREE.PerspectiveCamera(FOV, POSTER_ASPECT, 1, 90);

  // ---- lights
  const hemi = new THREE.HemisphereLight(0xeef5ff, 0xb5bca8, 1.25);
  const key = new THREE.DirectionalLight(0xfff6e8, 2.3);
  key.position.set(7, 14, 9);
  if (quality.shadows) {
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -10;
    key.shadow.camera.right = 10;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 34;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 3;
  }
  const rim = new THREE.DirectionalLight(0x7aa7ff, 0.5);
  rim.position.set(-8, 5, -7);
  scene.add(hemi, key, rim);

  // ---- materials
  const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const ledMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const accentMat = bodyMat.clone();
  accentMat.emissive.set(0x2f62ea);
  accentMat.emissiveIntensity = 0.5;
  const orbitMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.32 });
  const rfMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false });
  const redMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const crossMat = bodyMat.clone();
  crossMat.emissive.set(0x1fa36b);
  crossMat.emissiveIntensity = 0.35;
  const stripe = makeStripeTexture();
  const riverMat = new THREE.MeshStandardMaterial({ map: stripe, color: 0xffffff, roughness: 0.3, emissive: 0x2f62ea, emissiveIntensity: 0.04, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const roadMat = bodyMat.clone();
  roadMat.polygonOffset = true;
  roadMat.polygonOffsetFactor = roadMat.polygonOffsetUnits = -2;
  const ringMat = (op = 0) => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: op, depthWrite: false });

  const root = new THREE.Group();
  scene.add(root);

  // soft blob under the island (all tiers)
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(22, 15), new THREE.MeshBasicMaterial({ map: makeBlobTexture(), transparent: true, depthWrite: false, opacity: 0.9 }));
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = -0.56;
  root.add(blob);

  await tick();

  // ---- terrain, river, roads
  const tparts = [];
  for (const kind of [['base'], ['pad'], ['hill']]) {
    tparts.push(...terrainGeometry(LAYERS.filter((l) => kind.includes(l.kind))));
    await tick();
  }
  const terrain = new THREE.Mesh(mergeGeometries(tparts), bodyMat);
  terrain.castShadow = terrain.receiveShadow = quality.shadows;
  root.add(terrain);
  await tick();
  const river = new THREE.Mesh(riverGeometry(), riverMat);
  river.receiveShadow = quality.shadows;
  root.add(river);
  const curves = roadCurves();
  root.add(new THREE.Mesh(roadGeometry(curves), roadMat));

  // bridge where the main road crosses the river
  {
    const bl = [];
    const c = curves[3];
    const pts = c.getSpacedPoints(200);
    let bi = 0;
    let bd = Infinity;
    pts.forEach((p, i) => { const d = Math.hypot(p.x - riverNearest(p.x, p.z).x, p.z - riverNearest(p.x, p.z).z); if (d < bd) { bd = d; bi = i; } });
    const p = pts[bi];
    const t = pts[Math.min(pts.length - 1, bi + 1)].clone().sub(pts[Math.max(0, bi - 1)]);
    const ry = -Math.atan2(t.z, t.x);
    const cs = Math.cos(ry);
    const sn = Math.sin(ry);
    for (const o of [-0.17, 0.17]) {
      // rails run along the road; (x,z) offset is rotated into place
      box(bl, 1.2, 0.07, 0.03, p.x - o * sn, 0.05, p.z - o * cs, COL.stone, ry);
    }
    box(bl, 1.15, 0.025, 0.34, p.x, 0.012, p.z, COL.mid, ry);
    const bm = mesh(bl, bodyMat);
    root.add(bm);
  }

  await tick();

  // ---- landmarks
  const ctx = { bodyMat, accentMat, orbitMat, rfMat, redMat, crossMat, reduced: reducedMotion, scenery: [], plot: null };
  const plots = [];
  const anims = [];
  const pickers = [];
  const ringGeo = new THREE.RingGeometry(1.5, 1.66, 48);
  ringGeo.rotateX(-Math.PI / 2);
  paint(ringGeo, '#2F62EA');
  const build = (p) => {
    const L = { body: [], glow: [], led: [], group: new THREE.Group(), anim: [] };
    ctx.plot = p;
    LANDMARKS[p.slug](L, ctx);
    const gr = L.group;
    gr.position.set(p.x, PAD_TOP, p.z);
    for (const [list, mat, shadow] of [[L.body, bodyMat, true], [L.glow, glowMat, false], [L.led, ledMat, false]]) {
      const m = mesh(list, mat);
      if (m) {
        m.castShadow = shadow && quality.shadows;
        m.receiveShadow = shadow && quality.shadows;
        gr.add(m);
      }
    }
    gr.traverse((o) => { if (o.isMesh && o.material === bodyMat) { o.castShadow = quality.shadows; o.receiveShadow = quality.shadows; } });
    root.add(gr);
    const ring = new THREE.Mesh(ringGeo, ringMat(0));
    ring.position.set(p.x, 0.03, p.z);
    ring.visible = false;
    root.add(ring);
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, p.top + 0.3, 8), new THREE.MeshBasicMaterial({ visible: false }));
    pick.position.set(p.x, PAD_TOP + (p.top + 0.3) / 2, p.z);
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

  // ---- scenery (trees on free ground), seeded
  {
    const sc = ctx.scenery;
    const r = rng(11);
    const placed = [];
    const roadPts = curves.flatMap((c) => c.getSpacedPoints(Math.max(2, Math.round(c.getLength() / 0.3))));
    for (let tries = 0; tries < 700 && placed.length < 46; tries++) {
      const x = (r() * 2 - 1) * 6.6;
      const z = (r() * 2 - 1) * 4.3;
      if (!insideIsland(x, z, 0.9)) continue;
      if (PLOTS.some((p) => Math.hypot(p.x - x, p.z - z) < 1.7)) continue;
      const rn = riverNearest(x, z);
      if (Math.hypot(rn.x - x, rn.z - z) < 0.85) continue;
      if (roadPts.some((p) => Math.hypot(p.x - x, p.z - z) < 0.5)) continue;
      if (placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < 0.55)) continue;
      placed.push([x, z]);
      const y = heightAt(x, z);
      const s = 0.8 + r() * 0.5;
      if (r() < 0.62) {
        cyl(sc, 0.03 * s, 0.04 * s, 0.14 * s, x, y, z, COL.woodDark, 5);
        cone(sc, 0.2 * s, 0.34 * s, x, y + 0.12 * s, z, r() < 0.5 ? COL.leaf : '#4F9A55', 7);
        cone(sc, 0.15 * s, 0.26 * s, x, y + 0.32 * s, z, COL.leaf2, 7);
      } else {
        cyl(sc, 0.03 * s, 0.04 * s, 0.14 * s, x, y, z, COL.woodDark, 5);
        ico(sc, 0.2 * s, x, y + 0.12 * s, z, r() < 0.5 ? COL.leaf2 : COL.grass);
      }
    }
    const m = mesh(sc, bodyMat);
    m.castShadow = m.receiveShadow = quality.shadows;
    root.add(m);
  }

  // ---- data packets on the roads (instanced)
  const PACKETS = 16;
  const packetMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.06, 0.1), new THREE.MeshBasicMaterial({ color: 0xffffff }), PACKETS);
  const packets = [];
  {
    const r = rng(5);
    for (let i = 0; i < PACKETS; i++) {
      packets.push({ c: curves[Math.floor(r() * curves.length)], t: r(), v: 0.05 + r() * 0.05, dir: r() < 0.5 ? 1 : -1 });
      packetMesh.setColorAt(i, new THREE.Color(i % 3 ? '#2F62EA' : '#F2A33A'));
    }
  }
  const _pt = new THREE.Vector3();
  const _pm = new THREE.Matrix4();
  function movePackets(t) {
    packets.forEach((p, i) => {
      const u = (((p.t + p.dir * t * p.v) % 1) + 1) % 1;
      p.c.getPointAt(u, _pt);
      _pm.makeTranslation(_pt.x, heightAt(_pt.x, _pt.z) + 0.08, _pt.z);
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
  // Vertical swipes must keep scrolling the page: OrbitControls sets touch-action none by default.
  renderer.domElement.style.touchAction = 'pan-y';
  // Wheel zooms the map only with Ctrl/Cmd (trackpad pinch sends Ctrl+wheel); a plain wheel scrolls the page.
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
    // flush leftover damping inertia so it cannot drift the camera after the move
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
    /** Pin anchors in container pixels for the current camera. */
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

  // ---- pointer picking (mouse hover + click; touch taps land on the DOM pins or here)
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
      hemi.intensity = THREE.MathUtils.lerp(1.25, 0.35, mood);
      key.intensity = THREE.MathUtils.lerp(2.3, 0.45, mood);
      rim.intensity = THREE.MathUtils.lerp(0.5, 0.9, mood);
      glowMat.color.setRGB(THREE.MathUtils.lerp(0.78, 2.6, mood), THREE.MathUtils.lerp(0.82, 2.0, mood), THREE.MathUtils.lerp(0.9, 0.95, mood));
      blob.material.opacity = THREE.MathUtils.lerp(0.9, 0.5, mood);
      riverMat.emissiveIntensity = THREE.MathUtils.lerp(0.04, 0.55, mood);
      crossMat.emissiveIntensity = THREE.MathUtils.lerp(0.35, 1.4, mood);
    }

    for (const p of plots) {
      if (Math.abs(p.target - p.hl) > 0.002) {
        p.hl += (p.target - p.hl) * Math.min(1, dt * 10);
        p.group.position.y = PAD_TOP + p.hl * 0.08;
        p.ring.material.opacity = p.hl * 0.9;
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
        p.ring.material.opacity = Math.max(p.hl * 0.9, p.bounce * 0.95);
        if (p.bounce <= 0.005) {
          p.bounce = 0;
          p.group.scale.set(1, 1, 1);
          p.ring.scale.set(1, 1, 1);
          p.ring.material.opacity = p.hl * 0.9;
          p.ring.visible = p.hl > 0.01;
        }
        dirty = true;
      }
    }

    if (!reducedMotion) {
      const t = clock.t;
      stripe.offset.x = -t * 0.12;
      movePackets(t);
      anims.forEach((fn) => fn(t));
      const pulse = 0.65 + 0.35 * Math.sin(t * 3);
      ledMat.color.setScalar(0.6 + pulse * 0.9);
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

  // compile shaders off the main thread when possible, then draw the first frame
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
      scene.traverse((o) => { o.geometry?.dispose?.(); });
      renderer.dispose();
      el.remove();
    },
  });
}

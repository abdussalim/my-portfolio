// Generates the village ground model (sculta/village.sculta) and its collision list
// (src/village/trees.json) from src/village/layout.js.
//   node scripts/gen-village.mjs
// three.js space: x east, z south, y up. SCULTA space: Z-up, and its GLB export maps
// SCULTA (x, y, z) to three.js (x, z, -y), so a three.js ground point (x, z) is SCULTA (x, -z).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUND_RADIUS, HOUSES, PATHS, PLAZA, PLAZA_RADIUS, SKILLS } from '../src/village/layout.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = GROUND_RADIUS;
const f = (n) => (Math.abs(n) < 5e-4 ? '0' : n.toFixed(3).replace(/\.?0+$/, ''));
const deg = (d) => (d * Math.PI) / 180;
const polar = (r, a) => ({ x: Math.cos(deg(a)) * r, z: Math.sin(deg(a)) * r });
/** three.js (x, z) at height h -> SCULTA tuple string */
const P = (p, h = 0) => `(${f(p.x)},${f(-p.z)},${f(h)})`;
const list = (pts, h = 0) => `[${pts.map((p) => P(p, p.h ?? h)).join(', ')}]`;

// Seeded random (mulberry32) so the village is the same on every run.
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

/** Distance from point p to segment a-b (three.js x/z). */
function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const angleOf = (p) => ((Math.atan2(p.z, p.x) * 180) / Math.PI + 360) % 360;
const angDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

// ---------------------------------------------------------------- fixed props
const BED_RING = 2.25;
const BED_R = 0.4;
const BEDS = [45, 135, 225, 315].map((a) => ({ ...polar(BED_RING, a), r: BED_R }));

// Lanterns: one beside each house path (alternating sides), three along the workshop path.
const LANTERNS = [];
for (const p of PATHS) {
  const dx = p.to.x - p.from.x;
  const dz = p.to.z - p.from.z;
  const len = Math.hypot(dx, dz);
  const nx = -dz / len;
  const nz = dx / len;
  const off = p.width / 2 + 0.38;
  const ts = p.width > 1 ? [0.22, 0.55, 0.88] : [0.5];
  ts.forEach((t, j) => {
    // house paths: always on the clockwise side so lanterns spread evenly round the plaza;
    // workshop path: alternate sides
    const side = p.width > 1 ? (j % 2 ? 1 : -1) : 1;
    LANTERNS.push({ x: p.from.x + dx * t + nx * off * side, z: p.from.z + dz * t + nz * off * side, r: 0.2 });
  });
}

// Keep-out tests shared by trees.
const blockers = [
  ...HOUSES.map((h) => ({ ...h.house, keep: h.house.radius + 1.0 })),
  ...HOUSES.map((h) => ({ ...h.house, keep: 1.6 + 0.5 })), // house dirt pad
  ...HOUSES.map((h) => ({ ...h.board, keep: h.board.radius + 0.9 })),
  ...SKILLS.map((s) => ({ x: s.x, z: s.z, keep: s.pad + 0.7 })),
  ...Object.values(PLAZA).map((p) => ({ ...p, keep: p.radius + 0.6 })),
  ...LANTERNS.map((l) => ({ ...l, keep: 0.9 })),
  ...BEDS.map((b) => ({ ...b, keep: b.r + 0.6 })),
  { x: 0, z: 0, keep: PLAZA_RADIUS + 0.7 },
];
const workshopEnd = PATHS[PATHS.length - 1].to;
function clear(p, trees, minGap) {
  for (const b of blockers) if (dist(p, b) < b.keep) return false;
  for (const path of PATHS) if (segDist(p, path.from, path.to) < 0.9 + path.width / 2) return false;
  if (dist(p, workshopEnd) < 2.2) return false;
  for (const t of trees) if (dist(p, t) < minGap) return false;
  return true;
}

// ---------------------------------------------------------------- trees
const rand = rng(20261223);
const trees = [];
function scatter(count, rMin, rMax, minGap, extra = () => true, tries = 4000) {
  let placed = 0;
  for (let k = 0; k < tries && placed < count; k++) {
    const a = rand() * 360;
    const r = Math.sqrt(rMin * rMin + rand() * (rMax * rMax - rMin * rMin));
    const p = polar(r, a);
    if (!extra(p) || !clear(p, trees, minGap)) continue;
    trees.push({ ...p, s: 0.85 + rand() * 0.4, rz: Math.round(rand() * 360), kind: 0 });
    placed++;
  }
}
// Denser edge ring first, leaving the view from the workshop path end open.
scatter(26, 13.5, 15, 1.25, (p) => angDiff(angleOf(p), 90) > 13);
scatter(26, 3.5, 13.5, 1.5);
// Kinds: 0 round green, 1 sakura, 2 pine. A few sakura near the plaza and the houses.
trees.forEach((t, i) => {
  const rr = Math.hypot(t.x, t.z);
  t.kind = i % 5 === 2 || (rr < 9 && i % 3 === 0) ? 1 : i % 4 === 1 && rr > 12 ? 2 : 0;
});

// ---------------------------------------------------------------- landmarks (data)
// A landmark in every direction from the plaza:
//   E  (a≈14)  sakura tree on a hill        SE (a=44)  giant tree with swing, bench, stone lanterns
//   S  (a=90)  skills workshop (layout.js)  SW (a=142) pond with an arched bridge, reeds, lily pads
//   W  (a=198) wooden watchtower on a hill  N  (a=255) windmill on the highest hill
//   NE (a=306..322) spring at a hill foot -> stream -> plank bridge -> waterfall off the cliff, lookout
// plus grassy hills all round the outer band, a well near the spawn, fences, flower patches and
// stepping-stone trails from the paths out to the landmarks. Ground stays flat for walking: every
// hill part taller than ~0.3 m, the water and the big props are obstacles.
const RAD = (a) => ({ x: Math.cos(deg(a)), z: Math.sin(deg(a)) }); // outward unit at angle a
const TAN = (a) => ({ x: -Math.sin(deg(a)), z: Math.cos(deg(a)) }); // tangent unit (toward larger a)
const add2 = (p, v, k = 1) => ({ x: p.x + v.x * k, z: p.z + v.z * k });
const dot2 = (a, b) => a.x * b.x + a.z * b.z;
const unit = (v) => {
  const l = Math.hypot(v.x, v.z);
  return { x: v.x / l, z: v.z / l };
};
/** SCULTA rot-z angle (degrees) that turns local +x toward three.js direction v */
const yawOf = (v) => (Math.atan2(-v.z, v.x) * 180) / Math.PI;
const lrand = rng(4401); // landmark stream: never disturbs the tree scatter or the decor stream

// Hills: unit prototypes scaled per instance (tangential half-width, radial half-width, height).
const PROF = {
  bell: (d) => (d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d)),
  plateau: (d) => (d <= 0.32 ? 1 : d >= 1 ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (d - 0.32)) / 0.68)),
  soft: (d) => (d >= 1 ? 0 : (1 - d * d) ** 1.6),
};
const HILL_PROTOS = { bell_a: 'bell', bell_b: 'bell', soft: 'soft', plateau: 'plateau' };
const HILLS = [
  // a, r, half-width along the ring, half-width across it, height, prototype
  [172, 13.7, 2.3, 1.7, 0.9, 'bell_a'],
  [198, 14.0, 1.9, 1.5, 1.3, 'plateau'], // watchtower
  [223, 13.7, 2.0, 1.5, 0.6, 'bell_b'],
  [255, 13.2, 2.6, 2.4, 1.9, 'plateau'], // windmill
  [281, 14.3, 1.5, 1.2, 0.8, 'bell_a'],
  [299, 14.0, 1.9, 1.6, 1.4, 'soft'], // spring hill
  [343, 13.8, 2.1, 1.6, 1.1, 'bell_b'],
  [14, 13.6, 2.2, 1.8, 1.6, 'soft'], // sakura hill
  [29, 14.9, 1.3, 0.9, 0.5, 'bell_a'],
  [156, 14.9, 1.5, 0.9, 0.5, 'bell_b'],
  [70, 14.9, 1.4, 0.9, 0.5, 'bell_b'],
  [111, 14.9, 1.4, 0.9, 0.45, 'bell_a'],
].map(([a, r, st, sr, h, proto]) => ({ a, ...polar(r, a), st, sr, h, proto, t: TAN(a), u: RAD(a) }));
const hillD = (hl, p) => {
  const d = { x: p.x - hl.x, z: p.z - hl.z };
  return Math.hypot(dot2(d, hl.t) / hl.st, dot2(d, hl.u) / hl.sr);
};
/** ground height (m) at a three.js ground point: the hills, 0 elsewhere */
const groundH = (p) => Math.max(0, ...HILLS.map((hl) => hl.h * PROF[HILL_PROTOS[hl.proto]](hillD(hl, p))));
const HILL_TOWER = HILLS[1];
const HILL_MILL = HILLS[3];
const HILL_SPRING = HILLS[5];
const HILL_SAKURA = HILLS[7];

const keepOut = []; // { x, z, keep }: trees and decor stay out
const keepSegs = []; // { a, b, keep }
const newObstacles = [];
const obstacle = (p, r) => newObstacles.push({ x: p.x, z: p.z, r });

// hill obstacles: the footprint above 0.3 m, as a row of circles along the long axis
for (const hl of HILLS) {
  if (hl.h < 0.35) continue;
  const prof = PROF[HILL_PROTOS[hl.proto]];
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (hl.h * prof(mid) > 0.3) lo = mid;
    else hi = mid;
  }
  const A = hl.st * lo;
  const B = hl.sr * lo;
  const axis = A >= B ? hl.t : hl.u;
  const r0 = Math.min(A, B);
  const half = Math.max(A, B) - r0;
  const n = Math.ceil(half / (r0 * 0.6));
  for (let i = 0; i <= n; i++) obstacle(add2(hl, axis, n ? -half + (2 * half * i) / n : 0), r0);
}

// Pond (south-west): an organic ellipse, long side along the ring.
const POND = { ...polar(11.8, 142), t: TAN(142), u: RAD(142), rt: 2.2, ru: 1.5 };
const pondPt = (th, extra = 0) => {
  const w = 1 + 0.06 * Math.sin(3 * th + 1.3) + 0.04 * Math.sin(5 * th + 0.4);
  return add2(add2(POND, POND.t, Math.cos(th) * (POND.rt * w + extra)), POND.u, Math.sin(th) * (POND.ru * w + extra));
};
const pondPoly = (extra, n = 40) => Array.from({ length: n }, (_, i) => pondPt((i / n) * Math.PI * 2, extra));
const BRIDGE_HALF = 2.05; // arched bridge spans the short axis (across the ring)
for (const k of [-0.75, 0, 0.75]) {
  obstacle(add2(POND, POND.t, k * POND.rt), 1.62);
  keepOut.push({ ...add2(POND, POND.t, k * POND.rt), keep: 2.1 });
}
for (const s of [-1, 1]) obstacle(add2(POND, POND.u, s * 1.85), 0.5);

// Stream (north-east): spring at the foot of the spring hill, to the cliff edge.
const catmull = (pts, k = 4) => {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];
    for (let s = 0; s < k; s++) {
      const t = s / k;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a, b, cc, d) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
      out.push({ x: c(p0.x, p1.x, p2.x, p3.x), z: c(p0.z, p1.z, p2.z, p3.z) });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
};
const SPRING = polar(12.85, 306.5);
const STREAM0 = catmull(
  [[306.5, 12.85], [309.5, 13.3], [313, 13.75], [316, 14.4], [318.6, 15.05], [320.6, 15.7], [321.6, 16.14]].map(([a, r]) =>
    polar(r, a),
  ),
);
const STREAM = STREAM0.filter((p) => dist(p, SPRING) > 0.45);
STREAM.unshift(add2(SPRING, unit({ x: STREAM[0].x - SPRING.x, z: STREAM[0].z - SPRING.z }), 0.3));
const streamW = (i) => 0.34 + (0.26 * i) / (STREAM.length - 1);
const streamDir = (i) =>
  unit({ x: STREAM[Math.min(i + 1, STREAM.length - 1)].x - STREAM[Math.max(i - 1, 0)].x, z: STREAM[Math.min(i + 1, STREAM.length - 1)].z - STREAM[Math.max(i - 1, 0)].z });
const streamN = (i) => {
  const d = streamDir(i);
  return { x: -d.z, z: d.x };
};
// plank bridge where the waterfall trail (a=315) crosses
let bi = 0;
STREAM.forEach((p, i) => {
  if (angDiff(angleOf(p), 315) < angDiff(angleOf(STREAM[bi]), 315)) bi = i;
});
const SBRIDGE = STREAM[bi];
let SB_N = streamN(bi);
if (dot2(SB_N, RAD(315)) < 0) SB_N = { x: -SB_N.x, z: -SB_N.z };
const SB_T = streamDir(bi);
for (let s = 0; s < STREAM.length - 1; s++) {
  const a = STREAM[s];
  const b = STREAM[s + 1];
  const n = Math.max(1, Math.round(dist(a, b) / 0.4));
  for (let k = 0; k < n; k++) {
    const p = add2(a, { x: b.x - a.x, z: b.z - a.z }, k / n);
    if (dist(p, SBRIDGE) > 0.95 && dist(p, SPRING) > 0.45) obstacle(p, streamW(s) / 2 + 0.12);
  }
  keepSegs.push({ a, b, keep: 0.75 });
}
obstacle(SPRING, 0.6);
keepOut.push({ ...SPRING, keep: 1.2 });
const FALL = STREAM[STREAM.length - 1];
const FALL_A = angleOf(FALL);

// Giant tree (south-east).
const GT = polar(11.5, 44);
const GT_U = RAD(44);
const GT_T = TAN(44);
const SWING = add2(GT, GT_U, -1.78);
const BENCHES = [
  { ...add2(add2(GT, GT_U, -1.15), GT_T, 2.05), face: { x: -GT_U.x, z: -GT_U.z } },
];
const STONE_LANTERNS = [
  add2(add2(GT, GT_U, -2.5), GT_T, -1.55),
  add2(add2(GT, GT_U, -2.25), GT_T, 3.15),
  add2(add2(GT, GT_U, 0.9), GT_T, -2.75),
  add2(add2(GT, GT_U, 1.9), GT_T, 2.2),
];
obstacle(GT, 1.15);
obstacle(SWING, 0.38);
for (const l of STONE_LANTERNS) obstacle(l, 0.26);
keepOut.push({ ...GT, keep: 3.6 }, { ...SWING, keep: 0.9 });
for (const l of STONE_LANTERNS) keepOut.push({ ...l, keep: 0.6 });

// Well near the spawn.
const WELL = polar(5.0, 120);
obstacle(WELL, 0.6);
keepOut.push({ ...WELL, keep: 1.3 });

// Hilltop builds: keep their hill tops clear of trees.
for (const hl of [HILL_TOWER, HILL_MILL, HILL_SAKURA]) keepOut.push({ ...hl, keep: hl === HILL_MILL ? 2.2 : 1.6 });

// Lookout beyond the plank bridge, beside the falls: fence along the cliff and a bench facing the waterfall.
const LOOKOUT = polar(14.6, 310.5);
BENCHES.push({ ...LOOKOUT, face: unit({ x: FALL.x - LOOKOUT.x, z: FALL.z - LOOKOUT.z }) });
const FENCES = [
  { r: 15.42, a0: 304.5, a1: 317.5, n: 3 }, // lookout, west of the falls
  { r: 15.42, a0: 325, a1: 335, n: 2 }, // east of the falls
  { r: 15.35, a0: 37, a1: 51, n: 3 }, // behind the giant tree
  { r: 15.3, a0: 130, a1: 146, n: 3 }, // behind the pond
];
const fencePosts = [];
const fenceRails = [];
for (const fe of FENCES) {
  const pts = Array.from({ length: fe.n + 1 }, (_, i) => polar(fe.r, fe.a0 + ((fe.a1 - fe.a0) * i) / fe.n));
  pts.forEach((p) => fencePosts.push({ ...p, rz: Math.round(lrand() * 40) }));
  for (let i = 0; i < fe.n; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = dist(a, b);
    fenceRails.push({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, rz: yawOf({ x: b.x - a.x, z: b.z - a.z }), sx: len / 1.2 });
    const m = Math.ceil(len / 0.5);
    for (let k = 0; k <= m; k++) obstacle(add2(a, { x: b.x - a.x, z: b.z - a.z }, k / m), 0.22);
    keepSegs.push({ a, b, keep: 0.5 });
  }
}
for (const b of BENCHES) {
  obstacle(b, 0.5);
  keepOut.push({ ...b, keep: 0.9 });
}

// Stepping-stone trails from the paths out to the landmarks.
const TRAILS = [
  [polar(5.1, 37), polar(7.0, 41), polar(8.85, 43.5)], // giant tree
  [polar(5.1, 131), polar(7.6, 133.5), polar(9.75, 139.5)], // pond
  [polar(5.1, 255), polar(10.55, 255)], // windmill hill
  [polar(5.1, 315), add2(SBRIDGE, SB_N, -1.7), add2(SBRIDGE, SB_N, -0.78)], // stream bridge
  [add2(SBRIDGE, SB_N, 0.78), add2(LOOKOUT, unit({ x: FALL.x - LOOKOUT.x, z: FALL.z - LOOKOUT.z }), 0.85)], // lookout (in front of the bench)
  [polar(5.1, 198), polar(11.7, 198)], // watchtower hill
];
for (const tr of TRAILS) for (let i = 0; i < tr.length - 1; i++) keepSegs.push({ a: tr[i], b: tr[i + 1], keep: 0.6 });

// Flower patches.
const PATCHES = [
  { ...add2(add2(GT, GT_T, 3.1), GT_U, -0.2), r: 0.85 },
  { ...add2(add2(POND, POND.u, -1.8), POND.t, 1.75), r: 0.75 },
  { ...add2(add2(HILL_MILL, HILL_MILL.u, -2.75), HILL_MILL.t, 1.55), r: 0.75 },
  { ...polar(12.1, 301), r: 0.65 },
  { ...add2(WELL, { x: 0.95, z: 0.55 }), r: 0.55 },
  { ...add2(add2(HILL_TOWER, HILL_TOWER.u, -2.0), HILL_TOWER.t, -1.3), r: 0.7 },
];
for (const p of PATCHES) keepOut.push({ ...p, keep: p.r + 0.35 });

const landFree = (p, pad = 0) =>
  keepOut.every((k) => dist(p, k) > k.keep + pad) && keepSegs.every((s) => segDist(p, s.a, s.b) > s.keep + pad);

// Move trees that stand in a landmark's way (only those; the others keep their places).
const trand = rng(9157);
for (const t of trees) {
  if (landFree(t)) continue;
  for (let k = 0; k < 4000; k++) {
    const p = polar(Math.sqrt(3.5 * 3.5 + trand() * (15 * 15 - 3.5 * 3.5)), trand() * 360);
    if (!landFree(p) || !clear(p, trees.filter((o) => o !== t), 1.4)) continue;
    t.x = p.x;
    t.z = p.z;
    t.moved = true;
    break;
  }
}
const lift = (p, sink = 0.04) => {
  const g = groundH(p);
  return g > 0.02 ? g - sink : 0;
};
for (const t of trees) t.h = lift(t, 0.06);


// ---------------------------------------------------------------- look
// Painted anime countryside: soft rounded shapes, smooth normals (the toon shader bands them),
// warm sunny palette. Visual only; collisions come from the obstacle list below.
const vrand = rng(77031); // separate stream so the scatter above (and the obstacles) never move
const C = {
  grass: '(0.42,0.72,0.36)',
  grassMid: '(0.49,0.76,0.39)',
  grassWarm: '(0.56,0.80,0.42)',
  tuft: '(0.36,0.64,0.31)',
  dirt: '(0.86,0.74,0.56)',
  stone: '(0.78,0.75,0.70)',
  stoneDark: '(0.70,0.67,0.62)',
  paving: '(0.88,0.85,0.78)',
  inlay: '(0.80,0.76,0.69)',
  cliff: '(0.84,0.69,0.54)',
  rock: '(0.63,0.56,0.51)',
  trunk: '(0.47,0.33,0.24)',
  trunkSakura: '(0.42,0.30,0.28)',
  wood: '(0.47,0.33,0.24)',
  roof: '(0.26,0.29,0.36)',
  soil: '(0.46,0.33,0.25)',
};
const M = (name, col, rough = 0.9) => `mat("${name}", color=${col}, roughness=${rough})`;
const S = (deg) => `smooth(angle=${deg})`;

// ---------------------------------------------------------------- pebbles (plaza curb + path edges)
const pebbles = [];
const PEB_RING = PLAZA_RADIUS + 0.02;
for (let i = 0; i < 20; i++) {
  const a = (360 / 20) * i + 4 + (vrand() - 0.5) * 5;
  pebbles.push({ ...polar(PEB_RING, a), rz: Math.round(-a + (vrand() - 0.5) * 30), k: i % 2 });
}
const pebbleOk = (p) =>
  LANTERNS.every((l) => dist(p, l) > 0.4) &&
  SKILLS.every((s) => dist(p, s) > s.pad + 0.15) &&
  PATHS.every((q) => segDist(p, q.from, q.to) > q.width / 2 + 0.05);
PATHS.forEach((p, i) => {
  const dx = p.to.x - p.from.x;
  const dz = p.to.z - p.from.z;
  const len = Math.hypot(dx, dz);
  const nx = -dz / len;
  const nz = dx / len;
  const off = p.width / 2 + 0.13;
  const marks = p.width > 1
    ? [[0.12, -1], [0.3, 1], [0.42, -1], [0.66, 1], [0.76, -1], [0.97, 1]]
    : [[0.62, i % 2 ? 1 : -1]];
  for (const [t, side] of marks) {
    const q = { x: p.from.x + dx * t + nx * off * side, z: p.from.z + dz * t + nz * off * side };
    if (pebbleOk(q)) pebbles.push({ ...q, rz: Math.round(vrand() * 180), k: pebbles.length % 2 });
  }
});

// ---------------------------------------------------------------- bushes, flowers, grass tufts (not obstacles)
const decor = [...trees.map((t) => ({ ...t, keep: 0.75 })), ...LANTERNS.map((l) => ({ ...l, keep: 0.45 })), ...BEDS.map((b) => ({ ...b, keep: 0.6 }))];
const decorOk = (p, keep = 0.35) =>
  dist(p, { x: 0, z: 0 }) > PLAZA_RADIUS + 0.3 &&
  Math.hypot(p.x, p.z) < R - 0.8 &&
  decor.every((d) => dist(p, d) > d.keep) &&
  PATHS.every((q) => segDist(p, q.from, q.to) > q.width / 2 + keep) &&
  SKILLS.every((s) => dist(p, s) > s.pad + 0.3) &&
  HOUSES.every((h) => dist(p, h.board) > 1.0 && dist(p, h.house) > 1.55) &&
  dist(p, workshopEnd) > 1.0 &&
  landFree(p, 0.05) &&
  groundH(p) < 1.2;
const bushes = [];
HOUSES.forEach((h, i) => {
  // beside and a little behind each house, alternating sides
  const hr = Math.hypot(h.house.x, h.house.z);
  const out = { x: h.house.x / hr, z: h.house.z / hr };
  const tan = { x: -out.z, z: out.x };
  const sides = i % 3 === 1 ? [1, -1] : [i % 2 ? 1 : -1];
  for (const sd of sides) {
    const p = { x: h.house.x + out.x * 0.7 + tan.x * 1.85 * sd, z: h.house.z + out.z * 0.7 + tan.z * 1.85 * sd };
    if (decorOk(p, 0.4)) {
      bushes.push({ ...p, s: 0.85 + vrand() * 0.35, rz: Math.round(vrand() * 360), k: bushes.length % 2 });
      decor.push({ ...p, keep: 0.7 });
    }
  }
});
function sprinkle(count, rMin, rMax, keep, out, extra = {}) {
  for (let k = 0; k < 3000 && out.length < count; k++) {
    const p = polar(rMin + vrand() * (rMax - rMin), vrand() * 360);
    if (!decorOk(p, 0.15)) continue;
    out.push({ ...p, rz: Math.round(vrand() * 360), s: 0.8 + vrand() * 0.5, k: out.length % 2, ...extra });
    decor.push({ ...p, keep });
  }
}
const flowers = [];
// flowers at the house pads' rims first, then a few in the meadow
HOUSES.forEach((h, i) => {
  const hr = Math.hypot(h.house.x, h.house.z);
  const out = { x: h.house.x / hr, z: h.house.z / hr };
  const tan = { x: -out.z, z: out.x };
  const sd = i % 2 ? -1 : 1;
  const p = { x: h.house.x - out.x * 1.05 + tan.x * 1.35 * sd, z: h.house.z - out.z * 1.05 + tan.z * 1.35 * sd };
  if (decorOk(p, 0.15)) {
    flowers.push({ ...p, rz: Math.round(vrand() * 360), s: 0.9 + vrand() * 0.3, k: i % 2 });
    decor.push({ ...p, keep: 0.5 });
  }
});
sprinkle(flowers.length + 1, 3.4, 13, 0.6, flowers);
const tufts = [];
sprinkle(16, 3.2, 14.5, 0.45, tufts);
for (const d of [...bushes, ...flowers, ...tufts]) d.h = lift(d);

// ---------------------------------------------------------------- script
const L = [];
const push = (s) => L.push(s);
const instLine = (proto, pts, name, h = 0) =>
  `inst(${proto}, at=${list(pts, h)}, rot=[${pts.map((t) => `(0,0,${f(t.rz ?? 0)})`).join(', ')}], scale=[${pts.map((t) => `(${f(t.s ?? 1)},${f(t.s ?? 1)},${f(t.s ?? 1)})`).join(', ')}], name="${name}")`;
push('# Village ground: generated by scripts/gen-village.mjs from src/village/layout.js. Do not edit by hand.');
push('# SCULTA is Z-up; a three.js ground point (x, z) is SCULTA (x, -z).');
push('');
push('# --- floating island: rounded grass lip over a soft sandstone cliff');
push(
  `grass = revolve([(0,0),(${f(R - 0.3)},0),(${f(R - 0.05)},-0.03),(${f(R + 0.07)},-0.1),(${f(R + 0.03)},-0.19),(${f(R - 0.12)},-0.23),(0,-0.23)], segs=56) | ${S(50)} | ${M('grass', C.grass)}`,
);
push(
  `cliff = revolve([(0,-1.95),(${f(R * 0.66)},-1.95),(${f(R * 0.82)},-1.7),(${f(R * 0.92)},-1.25),(${f(R * 0.975)},-0.7),(${f(R + 0.02)},-0.3),(${f(R - 0.06)},-0.16),(0,-0.16)], segs=56) | ${S(45)} | ${M('cliff', C.cliff, 0.95)}`,
);
push(
  `rock = revolve([(0,-3.9),(${f(R * 0.12)},-3.82),(${f(R * 0.3)},-3.45),(${f(R * 0.48)},-2.85),(${f(R * 0.66)},-2.05),(0,-1.9)], segs=40) | ${S(50)} | ${M('rock', C.rock, 1.0)}`,
);
push(`_chunk = icosphere(0.9, subdiv=1) | scale(1, 1, 1.5) | ${S(70)} | ${M('rock', C.rock, 1.0)}`);
push('inst(_chunk, at=[(6.5,4.0,-3.1), (-5.2,5.8,-2.9), (2.0,-7.4,-2.8), (-7.6,-2.6,-2.7)], scale=[(1,1,1),(0.8,0.8,0.7),(1.1,1.1,0.8),(0.7,0.7,0.6)], name="rock_chunks")');
push('');
push('# --- meadow: two warmer greens toward the centre, soft wobbly edges');
const blob = (cx, cz, r0, n, wob, seed) => {
  const pr = rng(seed);
  const ph = [pr() * 6.28, pr() * 6.28, pr() * 6.28];
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = r0 * (1 + wob * (0.55 * Math.sin(3 * a + ph[0]) + 0.3 * Math.sin(5 * a + ph[1]) + 0.15 * Math.sin(8 * a + ph[2])));
    pts.push(`(${f(cx + Math.cos(a) * r)},${f(-(cz + Math.sin(a) * r))})`);
  }
  return `[${pts.join(',')}]`;
};
push(`meadow = extrude2d(${blob(0, 0, 11.6, 56, 0.06, 11)}, z0=-0.02, z1=0.006) | ${M('grass_mid', C.grassMid)}`);
const patches = [
  [-11.8, 6.5, 1.5], [12.6, -4.5, 1.3], [-6.5, -12.2, 1.4], [8.5, 11.2, 1.2],
];
push(
  `meadow_patches = union([\n  ${patches.map(([x, z, r], i) => `extrude2d(${blob(x, z, r, 14, 0.18, 40 + i)}, z0=-0.02, z1=0.006)`).join(',\n  ')}\n]) | ${M('grass_mid', C.grassMid)}`,
);
push(`meadow_centre = extrude2d(${blob(0, 0, 7.2, 48, 0.07, 23)}, z0=-0.015, z1=0.012) | ${M('grass_warm', C.grassWarm)}`);
push('');
push('# --- plaza');
push(`plaza = cyl(${f(PLAZA_RADIUS)}, 0.064, segs=56, z0=-0.03) | ${M('plaza_stone', C.paving, 0.85)}`);
push(`plaza_inlay = cyl(0.95, 0.02, segs=40, z0=0.03) | ${M('plaza_inlay', C.inlay, 0.85)}`);
push(`_pebble_a = sphere(0.15, segs=7, rings=3) | scale(1.35, 1, 0.42) | move(0,0,0.03) | ${S(80)} | ${M('pebble', C.stone)}`);
push(`_pebble_b = sphere(0.11, segs=7, rings=3) | scale(1.2, 1, 0.5) | move(0,0,0.025) | ${S(80)} | ${M('pebble_dark', C.stoneDark)}`);
for (const k of [0, 1]) {
  const ps = pebbles.filter((p) => p.k === k);
  push(instLine(k ? '_pebble_b' : '_pebble_a', ps, k ? 'pebbles_small' : 'pebbles'));
}
push('');
push('# --- sandy dirt paths and pads');
const strips = PATHS.map((p) => {
  // start a little inside the plaza so the joint hides under the plaza stones
  const dx = p.to.x - p.from.x;
  const dz = p.to.z - p.from.z;
  const len = Math.hypot(dx, dz);
  const a = { x: p.from.x - (dx / len) * 0.35, z: p.from.z - (dz / len) * 0.35 };
  const L2 = len + 0.35;
  const cx = (a.x + p.to.x) / 2;
  const cz = (a.z + p.to.z) / 2;
  // direction in SCULTA xy: (dx, -dz)
  const rz = (Math.atan2(-dz, dx) * 180) / Math.PI;
  return `box(${f(L2)}, ${f(p.width)}, 0.05, z0=-0.03) | rot(0,0,${f(rz)}) | move(${f(cx)},${f(-cz)},0)`;
});
// round end where the workshop path stops
strips.push(`cyl(${f(PATHS[PATHS.length - 1].width / 2)}, 0.05, segs=20, z0=-0.03, at=${P(workshopEnd)})`);
push(`paths = union([\n  ${strips.join(',\n  ')}\n]) | ${M('dirt', C.dirt, 0.95)}`);
push(`_house_pad = cyl(1.6, 0.056, segs=18, z0=-0.03) | ${M('dirt', C.dirt, 0.95)}`);
push(`inst(_house_pad, at=${list(HOUSES.map((h) => h.house))}, name="house_pads")`);
push(`_board_pad = cyl(0.8, 0.06, segs=16, z0=-0.03) | ${M('dirt', C.dirt, 0.95)}`);
push(`inst(_board_pad, at=${list(HOUSES.map((h) => h.board))}, name="board_pads")`);
const pad = SKILLS[0].pad;
push(
  `_skill_pad = cyl(${f(pad)}, 0.09, segs=16, z0=-0.03) | bevel(top_rim, 0.035) | ${S(40)} | ${M('pad_stone', C.stone, 0.85)}`,
);
push(`inst(_skill_pad, at=${list(SKILLS)}, name="skill_pads")`);
push('');
// Props made of several pieces are placed as one instance set per piece (same transforms), so the
// pieces never get boolean-merged: merging adds seam triangles for nothing.
const multi = (name, pieces, pts) => {
  for (const [sfx, expr] of pieces) {
    push(`_${name}_${sfx} = ${expr}`);
    push(instLine(`_${name}_${sfx}`, pts, sfx ? `${name}_${sfx}` : name));
  }
};
push('# --- flower beds on the plaza rim (obstacles)');
multi('flower_beds', [
  ['stone', `cyl(0.4, 0.2, segs=16, z0=0) | bevel(top_rim, 0.04) | ${S(40)} | ${M('bed_stone', C.stone, 0.85)}`],
  ['leaves', `sphere(0.3, segs=9, rings=4) | scale(1.15,1.15,0.38) | move(0,0,0.2) | ${S(80)} | ${M('leaf_bed', C.tuft, 0.85)}`],
  ['pink', `union([icosphere(0.075, subdiv=0, at=(0.16,0.05,0.3)), icosphere(0.065, subdiv=0, at=(-0.1,-0.17,0.29))]) | ${S(80)} | ${M('flower_pink', '(1.0,0.74,0.84)', 0.7)}`],
  ['amber', `icosphere(0.07, subdiv=0, at=(-0.14,0.12,0.29)) | ${S(80)} | ${M('flower_amber', '(0.98,0.80,0.36)', 0.7)}`],
  ['white', `union([icosphere(0.07, subdiv=0, at=(0.03,0.02,0.34)), icosphere(0.06, subdiv=0, at=(0.12,-0.14,0.28))]) | ${S(80)} | ${M('flower_white', '(1.0,0.97,0.92)', 0.7)}`],
], BEDS);
push('');
push('# --- lantern posts (glow_ lights up at night; obstacles)');
multi('lanterns', [
  ['', `cyl(0.045, 0.98, segs=8, z0=0.04) | ${S(60)} | ${M('lantern_post', C.wood)}`],
  ['base', `cyl(0.13, 0.07, segs=8, z0=0) | ${S(60)} | ${M('lantern_base', C.stoneDark)}`],
  ['lamp', `cyl(0.11, 0.22, segs=8, z0=1.0) | ${S(50)} | mat("glow_lantern", color=(1.0,0.86,0.55), emissive=(1.0,0.78,0.45), emissive_strength=1.0, roughness=0.6)`],
  ['roof', `revolve([(0,1.2),(0.2,1.225),(0.07,1.33),(0,1.39)], segs=8) | ${S(55)} | ${M('lantern_roof', C.roof, 0.7)}`],
], LANTERNS);
push('');
push('# --- bushes, flower clusters, grass tufts');
const bushProto = (n, seed, col, colLight) => {
  const pr = rng(seed);
  const lobes = [];
  lobes.push(`icosphere(0.3, subdiv=2) | scale(1.15,1.05,0.75) | move(0,0,0.2) | ${M(`leaf_bush_${n}`, col, 0.85)}`);
  for (let j = 0; j < 2; j++) {
    const a = j * 160 + pr() * 40;
    lobes.push(`icosphere(${f(0.2 + pr() * 0.05)}, subdiv=2) | scale(1,1,0.8) | move(${f(Math.cos(deg(a)) * 0.27)},${f(Math.sin(deg(a)) * 0.22)},0.16) | ${M(`leaf_bush_${n}`, col, 0.85)}`);
  }
  lobes.push(`icosphere(0.17, subdiv=2) | scale(1,1,0.8) | move(0.04,-0.02,0.36) | ${M(`leaf_bush_${n}_light`, colLight, 0.85)}`);
  return `union([\n  ${lobes.join(',\n  ')}\n]) | decimate(ratio=0.1) | ${S(75)}`;
};
for (const k of [0, 1]) {
  const bs = bushes.filter((b) => b.k === k);
  const col = k ? ['(0.40,0.68,0.33)', '(0.56,0.80,0.42)'] : ['(0.36,0.64,0.32)', '(0.50,0.76,0.39)'];
  if (bs.length) multi(`bushes_${k}`, [['', bushProto(k, 5 + k, ...col)]], bs);
}
const flowerCols = [['(1.0,0.76,0.86)', '(1.0,0.97,0.92)'], ['(0.98,0.84,0.40)', '(1.0,0.97,0.92)']];
for (const k of [0, 1]) {
  const fs = flowers.filter((b) => b.k === k);
  if (!fs.length) continue;
  const [c1, c2] = flowerCols[k];
  multi(`flowers_${k}`, [
    ['', `sphere(0.13, segs=8, rings=4) | scale(1.3,1.1,0.45) | ${S(80)} | ${M('leaf_flower', '(0.40,0.70,0.35)', 0.85)}`],
    ['a', `union([icosphere(0.05, subdiv=0, at=(0.07,0.03,0.07)), icosphere(0.045, subdiv=0, at=(0.0,-0.075,0.06))]) | ${S(80)} | ${M(`flower_${k}a`, c1, 0.7)}`],
    ['b', `icosphere(0.045, subdiv=0, at=(-0.08,0.04,0.06)) | ${S(80)} | ${M(`flower_${k}b`, c2, 0.7)}`],
  ], fs);
}
multi('grass_tufts', [
  ['', `cone(0.05, 0, 0.26, segs=3) | rot(12,0,0) | ${S(60)} | ${M('leaf_grass_tuft', C.tuft, 0.9)}`],
  ['b', `cone(0.045, 0, 0.2, segs=3) | rot(-14,8,0) | move(0.06,0.04,0) | ${S(60)} | ${M('leaf_grass_tuft', C.tuft, 0.9)}`],
  ['c', `cone(0.045, 0, 0.22, segs=3) | rot(-6,-16,0) | move(-0.06,0.03,0) | ${S(60)} | ${M('leaf_grass_tuft', C.tuft, 0.9)}`],
], tufts);
push('');
push('# --- trees: cloud-like canopies of overlapping smooth lobes on slender curved trunks');
/** curved, tapering trunk: hexagon sections drifting toward +x */
const trunkLoft = (h, r0, r1, lean, name, col) => {
  const secs = [0, 0.55, 1].map((u) => {
    const r = r0 + (r1 - r0) * u;
    const cx = lean * u * u;
    const pts = [0, 60, 120, 180, 240, 300].map((a) => `(${f(cx + Math.cos(deg(a)) * r)},${f(Math.sin(deg(a)) * r)})`);
    return `(${f(h * u)}, [${pts.join(',')}])`;
  });
  return `loft([${secs.join(', ')}], segs=8) | ${S(70)} | ${M(name, col)}`;
};
const canopy = (seed, cz, size, tones, flat = 0.8) => {
  const pr = rng(seed);
  const [main, dark, light] = tones;
  const lobes = [`icosphere(${f(0.5 * size)}, subdiv=2) | scale(1,1,${f(flat)}) | move(0,0,${f(cz)}) | ${main}`];
  const n = 3;
  for (let j = 0; j < n; j++) {
    const a = (360 / n) * j + pr() * 50;
    const rr = (0.3 + pr() * 0.08) * size;
    const tone = j === 1 ? dark : main;
    lobes.push(
      `icosphere(${f(rr)}, subdiv=2) | scale(1,1,${f(flat)}) | move(${f(Math.cos(deg(a)) * 0.36 * size)},${f(Math.sin(deg(a)) * 0.32 * size)},${f(cz + (pr() - 0.6) * 0.22 * size)}) | ${tone}`,
    );
  }
  lobes.push(`icosphere(${f(0.31 * size)}, subdiv=2) | scale(1,1,${f(flat + 0.05)}) | move(${f(0.06 * size)},${f(-0.04 * size)},${f(cz + 0.38 * size)}) | ${light}`);
  return lobes;
};
const leafTones = [
  ['(0.42,0.72,0.36)', '(0.33,0.60,0.31)', '(0.56,0.80,0.42)'],
  ['(0.38,0.66,0.33)', '(0.30,0.55,0.30)', '(0.50,0.76,0.39)'],
  ['(0.48,0.76,0.38)', '(0.38,0.64,0.32)', '(0.62,0.83,0.45)'],
];
const sakuraTones = [
  ['(1.0,0.74,0.84)', '(0.93,0.62,0.74)', '(1.0,0.87,0.92)'],
  ['(0.99,0.80,0.87)', '(0.95,0.68,0.78)', '(1.0,0.91,0.94)'],
];
const pineTones = ['(0.27,0.53,0.36)', '(0.32,0.60,0.38)'];
const variants = []; // { kind, name, pieces }
leafTones.forEach((t, v) => {
  const mats = t.map((c, j) => M(`leaf_green_${v}_${j}`, c, 0.85));
  variants.push({
    kind: 0,
    name: `trees_green_${v}`,
    pieces: [
      ['', `union([\n  ${canopy(100 + v, 1.02, 1.0 + v * 0.06, mats).join(',\n  ')}\n]) | decimate(ratio=0.12) | ${S(75)}`],
      ['trunk', trunkLoft(0.78, 0.085, 0.05, 0.06 + v * 0.03, 'trunk', C.trunk)],
    ],
  });
});
sakuraTones.forEach((t, v) => {
  const mats = t.map((c, j) => M(`leaf_sakura_${v}_${j}`, c, 0.8));
  variants.push({
    kind: 1,
    name: `trees_sakura_${v}`,
    pieces: [
      ['', `union([\n  ${canopy(200 + v, 0.94, 1.05, mats, 0.72).join(',\n  ')}\n]) | decimate(ratio=0.12) | ${S(75)}`],
      ['trunk', trunkLoft(0.72, 0.08, 0.045, 0.1, 'trunk_sakura', C.trunkSakura)],
    ],
  });
});
pineTones.forEach((c, v) => {
  const k = 1 + v * 0.1;
  // three stacked soft cones in one lathe profile, slightly drooping tier rims
  const prof = [
    [0, 0.32], [0.56, 0.44], [0.3, 0.72],
    [0.44, 0.8], [0.2, 1.08],
    [0.31, 1.15], [0.03, 1.64], [0, 1.66],
  ].map(([r, z]) => `(${f(r * k)},${f(z * k)})`);
  variants.push({
    kind: 2,
    name: `trees_pine_${v}`,
    pieces: [
      ['', `revolve([${prof.join(',')}], segs=11) | ${S(50)} | ${M(`leaf_pine_${v}`, c, 0.85)}`],
      ['trunk', `cyl(0.075, 0.45, segs=7, z0=0) | ${S(60)} | ${M('trunk', C.trunk)}`],
    ],
  });
});
trees.forEach((t) => {
  const opts = variants.filter((v) => v.kind === t.kind);
  t.variant = opts[Math.floor(vrand() * opts.length)].name;
});
for (const v of variants) {
  const ts = trees.filter((t) => t.variant === v.name);
  if (!ts.length) continue;
  multi(v.name, v.pieces, ts);
}
push('');

// ================================================================ landmarks (geometry)
const MA = (name, col, alpha, rough = 0.25) => `mat("${name}", color=${col}, alpha=${alpha}, roughness=${rough})`;
const GLOW = (name, col, em, k = 1.0) => `mat("${name}", color=${col}, emissive=${em}, emissive_strength=${k}, roughness=0.6)`;
const poly2 = (pts) => `[${pts.map((p) => `(${f(p.x)},${f(-p.z)})`).join(',')}]`;
const T3 = (p, h = 0) => P(p, h);
const instRot = (proto, pts, name) =>
  `inst(${proto}, at=${list(pts)}, rot=[${pts.map((t) => `(0,0,${f(t.rz ?? 0)})`).join(', ')}], scale=[${pts
    .map((t) => `(${f(t.sx ?? t.s ?? 1)},${f(t.sy ?? t.s ?? 1)},${f(t.sz ?? t.s ?? 1)})`)
    .join(', ')}], name="${name}")`;
const multiRot = (name, pieces, pts) => {
  for (const [sfx, expr] of pieces) {
    push(`_${name}_${sfx} = ${expr}`);
    push(instRot(`_${name}_${sfx}`, pts, sfx ? `${name}_${sfx}` : name));
  }
};

push('# --- hills round the outer band (unit prototypes, scaled per instance)');
const hillCols = { bell_a: ['hill_a', '(0.45,0.74,0.37)'], bell_b: ['hill_b', '(0.40,0.69,0.34)'], soft: ['hill_a', '(0.45,0.74,0.37)'], plateau: ['hill_b', '(0.40,0.69,0.34)'] };
for (const [proto, prof] of Object.entries(HILL_PROTOS)) {
  const hs = HILLS.filter((h) => h.proto === proto);
  if (!hs.length) continue;
  const ds = prof === 'plateau' ? [0, 0.32, 0.45, 0.6, 0.75, 0.88, 1] : [0, 0.2, 0.38, 0.55, 0.7, 0.85, 1];
  const pts = ds.map((d) => `(${f(d)},${f(PROF[prof](d))})`);
  const [mn, mc] = hillCols[proto];
  push(`_hill_${proto} = revolve([(0,${f(PROF[prof](0))}),${pts.slice(1).join(',')},(1.04,-0.06),(0,-0.06)], segs=18) | ${S(60)} | ${M(mn, mc)}`);
  push(
    `inst(_hill_${proto}, at=${list(hs.map((h) => ({ x: h.x, z: h.z })))}, rot=[${hs.map((h) => `(0,0,${f(yawOf(h.t))})`).join(', ')}], scale=[${hs
      .map((h) => `(${f(h.st)},${f(h.sr)},${f(h.h)})`)
      .join(', ')}], name="hills_${proto}")`,
  );
}
push('');

push('# --- pond (south-west): stone rim, water below the rim, arched bridge, reeds, lily pads');
push(`pond_floor = extrude2d(${poly2(pondPoly(0.02))}, z0=-0.03, z1=0.0) | ${M('pond_floor', '(0.22,0.44,0.46)')}`);
push(`pond_water = extrude2d(${poly2(pondPoly(0.05))}, z0=-0.012, z1=0.026) | ${MA('water_pond', '(0.40,0.75,0.88)', 0.86)}`);
push(`pond_rim = extrude2d(${poly2(pondPoly(0.3))}, z0=-0.02, z1=0.06, holes=[${poly2(pondPoly(0))}]) | ${S(40)} | ${M('pond_rim', '(0.66,0.60,0.52)')}`);
{
  // bridge profile in its own (x along the bridge, y up) plane, extruded across, then stood up
  const arch = (x) => 0.07 + 0.52 * Math.cos((Math.PI * x) / (2 * BRIDGE_HALF));
  const xs = Array.from({ length: 11 }, (_, i) => -BRIDGE_HALF + (2 * BRIDGE_HALF * i) / 10);
  const slab = (lo, hi) =>
    `[${[...xs.map((x) => `(${f(x)},${f(arch(x) + hi)})`), ...[...xs].reverse().map((x) => `(${f(x)},${f(arch(x) + lo)})`)].join(',')}]`;
  const place = `rot(90,0,0) | rot(0,0,${f(yawOf(POND.u))}) | move(${f(POND.x)},${f(-POND.z)},0)`;
  push(`pond_bridge = extrude2d(${slab(-0.1, 0)}, z0=-0.43, z1=0.43) | ${place} | ${M('bridge_wood', '(0.70,0.48,0.32)')}`);
  push(
    `pond_bridge_rails = union([extrude2d(${slab(0.46, 0.53)}, z0=0.37, z1=0.44), extrude2d(${slab(0.46, 0.53)}, z0=-0.44, z1=-0.37)]) | ${place} | ${M('bridge_red', '(0.86,0.33,0.25)', 0.7)}`,
  );
  const posts = [];
  for (const x of [-1.8, -0.9, 0, 0.9, 1.8])
    for (const s of [-1, 1]) {
      const p = add2(add2(POND, POND.u, x), POND.t, s * 0.405);
      posts.push(`cyl(0.035, ${f(0.6)}, segs=6, at=${T3(p)}, z0=${f(arch(x) - 0.05)})`);
    }
  push(`pond_bridge_posts = union([${posts.join(', ')}]) | ${M('bridge_red', '(0.86,0.33,0.25)', 0.7)}`);
}
{
  const reeds = [0.45, 1.05, 2.3, 2.75, 3.55, 4.25, 5.35, 5.85].map((th) => ({ ...pondPt(th, -0.08), rz: Math.round(lrand() * 360), s: 0.8 + lrand() * 0.4 }));
  const blades = [];
  const heads = [];
  for (let j = 0; j < 5; j++) {
    const a = j * 72 + lrand() * 30;
    const h = 0.55 + lrand() * 0.35;
    const lx = Math.cos(deg(a)) * 0.07;
    const ly = Math.sin(deg(a)) * 0.07;
    const tilt = 6 + lrand() * 10;
    blades.push(`cone(0.035, 0, ${f(h)}, segs=3) | align_z0(0) | rot(${f(Math.sin(deg(a)) * tilt)},${f(-Math.cos(deg(a)) * tilt)},0) | move(${f(lx)},${f(ly)},0)`);
    if (j % 2 === 0) heads.push(`cyl(0.028, 0.13, segs=5, at=(${f(lx * 1.6)},${f(ly * 1.6)},0), z0=${f(h * 0.72)})`);
  }
  multiRot('reeds', [
    ['', `union([${blades.join(', ')}]) | ${S(50)} | ${M('leaf_reed', '(0.46,0.64,0.30)')}`],
    ['heads', `union([${heads.join(', ')}]) | ${S(50)} | ${M('leaf_reed_head', '(0.48,0.32,0.22)')}`],
  ], reeds);
  const pads = [];
  for (let k = 0; k < 400 && pads.length < 9; k++) {
    const th = lrand() * Math.PI * 2;
    const rr = 0.35 + lrand() * 0.5;
    const q = add2(add2(POND, POND.t, Math.cos(th) * POND.rt * rr), POND.u, Math.sin(th) * POND.ru * rr);
    if (Math.abs(dot2({ x: q.x - POND.x, z: q.z - POND.z }, POND.t)) < 0.65) continue;
    if (pads.some((o) => dist(o, q) < 0.42)) continue;
    pads.push({ ...q, h: 0.026, rz: Math.round(lrand() * 360), s: 0.75 + lrand() * 0.5 });
  }
  multiRot('lily_pads', [['', `cyl(0.17, 0.014, segs=10, z0=0) | cut(box(0.2, 0.045, 0.1, at=(0.11,0,0))) | ${M('lily_pad', '(0.36,0.66,0.33)', 0.8)}`]], pads);
  multiRot('lily_flowers', [['', `icosphere(0.055, subdiv=1) | scale(1,1,0.6) | move(-0.04,0.03,0.025) | ${S(80)} | ${M('lily_flower', '(1.0,0.80,0.88)', 0.7)}`]], pads.filter((_, i) => i % 3 === 0));
  const stones = [];
  for (let i = 0; i < 16; i++) {
    const th = (i / 16) * Math.PI * 2 + lrand() * 0.25;
    if (Math.abs(Math.sin(th)) > 0.93) continue; // bridge ends
    stones.push({ ...pondPt(th, 0.2 + lrand() * 0.1), rz: Math.round(lrand() * 360), s: 0.6 + lrand() * 0.7, k: i % 3 === 0 ? 1 : 0 });
  }
  push(`_rock_a = icosphere(0.2, subdiv=1) | scale(1.3,1,0.62) | ${S(70)} | ${M('stone_round', '(0.74,0.71,0.66)')}`);
  push(`_rock_b = icosphere(0.2, subdiv=1) | scale(1.1,1.2,0.75) | ${S(70)} | ${M('stone_dark', '(0.58,0.55,0.52)')}`);
  push(instRot('_rock_a', stones.filter((s) => !s.k), 'pond_stones'));
  push(instRot('_rock_b', stones.filter((s) => s.k), 'pond_stones_dark'));
}
push('');

push('# --- stream: spring at the hill foot, stone banks, plank bridge, waterfall off the cliff');
{
  const ribbon = (pts, o0, o1) => {
    const left = pts.map((p, i) => add2(p, streamN(STREAM.indexOf(p)), o1(STREAM.indexOf(p))));
    const right = pts.map((p, i) => add2(p, streamN(STREAM.indexOf(p)), o0(STREAM.indexOf(p))));
    return [...left, ...right.reverse()];
  };
  push(`stream_water = extrude2d(${poly2(ribbon(STREAM, (i) => -streamW(i) / 2, (i) => streamW(i) / 2))}, z0=-0.012, z1=0.026) | ${MA('water_stream', '(0.45,0.80,0.92)', 0.88)}`);
  const onIsland = STREAM.filter((p, i) => i > 0 && Math.hypot(p.x, p.z) < 15.93);
  push(
    `stream_banks = union([extrude2d(${poly2(ribbon(onIsland, (i) => streamW(i) / 2 - 0.05, (i) => streamW(i) / 2 + 0.16))}, z0=-0.02, z1=0.05), extrude2d(${poly2(
      ribbon(onIsland, (i) => -streamW(i) / 2 - 0.16, (i) => -streamW(i) / 2 + 0.05),
    )}, z0=-0.02, z1=0.05)]) | ${M('pond_rim', '(0.66,0.60,0.52)')}`,
  );
  // spring: a stone basin with a little cascade from rocks on the hill flank
  const back = unit({ x: HILL_SPRING.x - SPRING.x, z: HILL_SPRING.z - SPRING.z });
  const side = { x: -back.z, z: back.x };
  const circ = (c, r, n = 12) => Array.from({ length: n }, (_, i) => add2(add2(c, { x: 1, z: 0 }, Math.cos((i / n) * 6.2832) * r), { x: 0, z: 1 }, Math.sin((i / n) * 6.2832) * r));
  push(`spring_basin = extrude2d(${poly2(circ(SPRING, 0.52))}, z0=-0.02, z1=0.16, holes=[${poly2(circ(SPRING, 0.36))}]) | ${S(40)} | ${M('spring_stone', '(0.70,0.67,0.62)')}`);
  push(`spring_water = cyl(0.38, 0.12, segs=12, at=${T3(SPRING)}, z0=-0.01) | ${MA('water_stream', '(0.45,0.80,0.92)', 0.88)}`);
  const rocks = [
    { ...add2(add2(SPRING, back, 0.78), side, 0.1), s: 2.6, h: 0.1 },
    { ...add2(add2(SPRING, back, 0.55), side, -0.62), s: 1.9, h: 0.05 },
    { ...add2(add2(SPRING, back, 0.62), side, 0.72), s: 1.6, h: 0.04 },
  ].map((r) => ({ ...r, rz: Math.round(lrand() * 360), s: r.s }));
  push(instRot('_rock_b', rocks, 'spring_rocks'));
  const cas = add2(SPRING, back, 0.33);
  push(`spring_cascade = box(0.22, 0.04, 0.42, z0=0.1) | rot(0,0,${f(yawOf(side))}) | move(${f(cas.x)},${f(-cas.z)},0) | ${MA('water_fall', '(0.78,0.92,0.98)', 0.75)}`);
  // plank bridge
  const planks = [-0.5, -0.25, 0, 0.25, 0.5].map((k) => ({ ...add2(SBRIDGE, SB_N, k), rz: yawOf(SB_N) + (lrand() - 0.5) * 4 }));
  push(`_plank = box(0.21, 0.86, 0.05, z0=0.05) | bevel(vertical, 0.015) | ${M('plank', '(0.72,0.53,0.35)')}`);
  push(instRot('_plank', planks, 'stream_bridge'));
  push(`_stringer = box(1.32, 0.08, 0.07, z0=0.0) | ${M('plank_dark', '(0.50,0.35,0.24)')}`);
  push(instRot('_stringer', [-1, 1].map((s) => ({ ...add2(SBRIDGE, SB_T, s * 0.33), rz: yawOf(SB_N) })), 'stream_bridge_beams'));
  // waterfall: a lip over the edge and four stacked sheets drifting out as they fall
  const fu = RAD(FALL_A);
  const ft = TAN(FALL_A);
  const fy = yawOf(ft);
  const sheets = [
    [0.64, 0.03, -1.25, 0.08],
    [0.72, -1.12, -2.42, 0.15],
    [0.82, -2.28, -3.6, 0.23],
    [0.92, -3.45, -4.75, 0.31],
  ];
  const lip = add2(FALL, fu, -0.02);
  const sheetExpr = sheets.map(([w, top, bot, off]) => {
    const p = add2(FALL, fu, off);
    return `box(${f(w)}, 0.05, ${f(top - bot)}, z0=${f(bot)}) | rot(0,0,${f(fy)}) | move(${f(p.x)},${f(-p.z)},0)`;
  });
  push(`waterfall = union([box(0.6, 0.32, 0.05, z0=-0.025) | rot(-52,0,0) | rot(0,0,${f(fy)}) | move(${f(lip.x)},${f(-lip.z)},-0.05),\n  ${sheetExpr.join(',\n  ')}]) | ${MA('water_fall', '(0.78,0.92,0.98)', 0.75)}`);
  const foam = [
    ...sheets.map(([w, top, , off], i) => ({ ...add2(FALL, fu, off + 0.02), h: top - 0.04, rz: fy, sx: w * 1.9, sy: 1, sz: 1 })),
    { ...add2(SPRING, back, 0.12), h: 0.1, rz: yawOf(side), sx: 0.9, sy: 0.8, sz: 0.8 },
  ];
  push(`_foam = icosphere(0.12, subdiv=1) | scale(1,1,0.7) | ${S(80)} | ${M('foam', '(1.0,1.0,1.0)', 0.6)}`);
  push(instRot('_foam', foam, 'waterfall_foam'));
  const mist = [0, 1, 2].map((i) => ({ ...add2(add2(FALL, fu, 0.35 + i * 0.1), ft, (i - 1) * 0.5), h: -4.8 + i * 0.12, rz: 0, s: 1.4 - i * 0.25 }));
  push(`_mist = icosphere(0.4, subdiv=1) | scale(1,1,0.6) | ${S(80)} | ${MA('mist', '(1.0,1.0,1.0)', 0.6, 0.9)}`);
  push(instRot('_mist', mist, 'waterfall_mist'));
}
push('');

push('# --- giant tree (south-east): root flare, branches, three canopy tiers, swing, paper lanterns');
{
  const CC = add2(GT, GT_U, 0.55); // canopy centre: a little outward, so it shades the plaza side less
  const g = (dx, dy, z) => `(${f(CC.x + dx)},${f(-CC.z + dy)},${f(z)})`;
  const oct = (r, cx = 0, cy = 0) => `[${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `(${f(cx + Math.cos(deg(a + 10)) * r)},${f(cy + Math.sin(deg(a + 10)) * r)})`).join(',')}]`;
  const secs = [[0, 0.95], [0.35, 0.7], [1.3, 0.54], [2.6, 0.47], [3.7, 0.41], [4.7, 0.3]];
  push(`giant_trunk = loft([${secs.map(([z, r], i) => `(${f(z)}, ${oct(r, 0.04 * i, -0.03 * i)})`).join(', ')}], segs=8) | ${S(70)} | move(${f(GT.x)},${f(-GT.z)},-0.05) | ${M('giant_bark', '(0.44,0.31,0.23)')}`);
  const roots = [0, 62, 128, 185, 245, 300].map((a, i) => `cone(${f(0.3 - (i % 2) * 0.05)}, 0.04, ${f(1.5 - (i % 3) * 0.2)}, segs=6, z0=0) | rot(0,97,0) | rot(0,0,${a + 17}) | move(${f(GT.x)},${f(-GT.z)},0.34)`);
  const toPlaza = yawOf({ x: -GT_U.x, z: -GT_U.z });
  const branches = [
    `cone(0.24, 0.07, 2.35, segs=6, z0=0) | rot(0,80,0) | rot(0,0,${f(toPlaza)}) | move(${f(GT.x)},${f(-GT.z)},2.9)`,
    `cone(0.22, 0.07, 2.2, segs=6, z0=0) | rot(0,55,0) | rot(0,0,${f(toPlaza + 125)}) | move(${f(GT.x)},${f(-GT.z)},3.1)`,
    `cone(0.22, 0.07, 2.2, segs=6, z0=0) | rot(0,52,0) | rot(0,0,${f(toPlaza - 120)}) | move(${f(GT.x)},${f(-GT.z)},3.3)`,
  ];
  push(`giant_roots = union([\n  ${[...roots, ...branches].join(',\n  ')}\n]) | ${S(60)} | ${M('giant_bark', '(0.44,0.31,0.23)')}`);
  const tier = (name, z, ringR, n, lobeR, flat, centreR, phase, col, ratio) => {
    const lobes = [`icosphere(${f(centreR)}, subdiv=2, at=${g(0, 0, z + 0.25)}) | scale(1,1,1)`];
    for (let j = 0; j < n; j++) {
      const a = (360 / n) * j + phase;
      const rr = ringR * (0.9 + lrand() * 0.2);
      lobes.push(`icosphere(${f(lobeR * (0.88 + lrand() * 0.24))}, subdiv=2) | scale(1,1,${f(flat)}) | move(${f(CC.x + Math.cos(deg(a)) * rr)},${f(-CC.z + Math.sin(deg(a)) * rr)},${f(z + (lrand() - 0.5) * 0.3)})`);
    }
    push(`${name} = union([\n  ${lobes.join(',\n  ')}\n]) | decimate(ratio=${ratio}) | ${S(75)} | ${M(name.replace('giant_canopy', 'leaf_giant'), col, 0.85)}`);
  };
  tier('giant_canopy_a', 4.35, 2.05, 6, 1.22, 0.62, 1.5, 15, '(0.31,0.57,0.31)', 0.3);
  tier('giant_canopy_b', 5.35, 1.35, 5, 1.1, 0.68, 1.25, 50, '(0.39,0.67,0.34)', 0.32);
  tier('giant_canopy_c', 6.35, 0.65, 3, 0.8, 0.75, 1.1, 20, '(0.52,0.78,0.40)', 0.36);
  // swing: two ropes from the low branch, a plank seat
  const sy = yawOf(GT_T);
  const ropes = [-1, 1].map((s) => add2(SWING, GT_T, s * 0.24));
  push(`giant_swing_ropes = union([${ropes.map((p) => `cyl(0.016, 2.62, segs=5, at=${T3(p)}, z0=0.52)`).join(', ')}]) | ${M('rope', '(0.86,0.78,0.60)', 0.9)}`);
  push(`giant_swing_seat = box(0.6, 0.24, 0.05, z0=0.5) | bevel(vertical, 0.02) | rot(0,0,${f(sy)}) | move(${f(SWING.x)},${f(-SWING.z)},0) | ${M('plank', '(0.72,0.53,0.35)')}`);
  // paper lanterns hanging under the lowest tier (glow at night)
  const hang = [[-1.25, 0.9, 3.55], [0.75, -1.25, 3.65], [1.25, 1.05, 3.5]].map(([a, b, hz]) => ({ ...add2(add2(GT, GT_U, a), GT_T, b), hz }));
  push(`giant_lantern_strings = union([${hang.map((p) => `cyl(0.01, 1.1, segs=4, at=${T3(p)}, z0=${f(p.hz + 0.12)})`).join(', ')}]) | ${M('rope', '(0.86,0.78,0.60)', 0.9)}`);
  push(`giant_lanterns = union([${hang.map((p) => `icosphere(0.15, subdiv=1, at=${T3(p, p.hz)}) | scale(1,1,1)`).join(', ')}]) | ${S(70)} | ${GLOW('glow_paper', '(1.0,0.72,0.45)', '(1.0,0.62,0.35)', 1.2)}`);
}
push('');

push('# --- benches (giant tree, waterfall lookout) and stone lanterns');
multiRot('benches', [
  ['', `box(1.15, 0.36, 0.06, z0=0.4) | bevel(vertical, 0.02) | ${M('plank', '(0.72,0.53,0.35)')}`],
  ['back', `box(1.15, 0.05, 0.24, at=(0,0.17,0), z0=0.56) | bevel(vertical, 0.015) | ${M('plank', '(0.72,0.53,0.35)')}`],
  ['legs', `union([box(0.07, 0.3, 0.4, at=(-0.48,0,0), z0=0), box(0.07, 0.3, 0.4, at=(0.48,0,0), z0=0), box(0.05, 0.05, 0.4, at=(-0.48,0.17,0), z0=0.42), box(0.05, 0.05, 0.4, at=(0.48,0.17,0), z0=0.42)]) | ${M('plank_dark', '(0.50,0.35,0.24)')}`],
], BENCHES.map((b) => ({ ...b, h: lift(b), rz: yawOf(b.face) - 90 + 180 })));
multiRot('stone_lanterns', [
  ['', `union([cyl(0.22, 0.1, segs=6, z0=0), cyl(0.085, 0.44, segs=6, z0=0.1), cyl(0.2, 0.06, segs=6, z0=0.53)]) | ${M('stone_lantern', '(0.76,0.74,0.69)')}`],
  ['light', `box(0.24, 0.24, 0.22, z0=0.59) | ${GLOW('glow_stone_lantern', '(1.0,0.85,0.55)', '(1.0,0.75,0.40)')}`],
  ['cap', `union([revolve([(0,0.97),(0.08,0.95),(0.3,0.84),(0.27,0.8),(0,0.8)], segs=6), icosphere(0.055, subdiv=1, at=(0,0,1.0))]) | ${M('stone_lantern', '(0.76,0.74,0.69)')}`],
], STONE_LANTERNS.map((p) => ({ ...p, rz: Math.round(lrand() * 60) })));
push('');

push('# --- windmill on the north hill (blades turn: anim_roll_y_ = around the axis facing south)');
{
  const zb = HILL_MILL.h - 0.04;
  const W = { x: HILL_MILL.x, y: -HILL_MILL.z };
  const oct = (r) => `[${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `(${f(Math.cos(deg(a + 22.5)) * r)},${f(Math.sin(deg(a + 22.5)) * r)})`).join(',')}]`;
  const at = (x, y, z) => `(${f(W.x + x)},${f(W.y + y)},${f(zb + z)})`;
  push(`windmill_base = cyl(0.98, 0.28, segs=8, at=${at(0, 0, 0)}, z0=${f(zb - 0.05)}) | ${S(30)} | ${M('mill_stone', '(0.74,0.71,0.66)')}`);
  push(`windmill_tower = loft([(0, ${oct(0.88)}), (1.5, ${oct(0.76)}), (2.75, ${oct(0.62)})], segs=8) | move(${f(W.x)},${f(W.y)},${f(zb + 0.2)}) | ${M('mill_wall', '(0.97,0.94,0.87)')}`);
  push(`windmill_trim = union([cyl(0.8, 0.09, segs=8, at=${at(0, 0, 0)}, z0=${f(zb + 1.45)}), cyl(0.7, 0.1, segs=8, at=${at(0, 0, 0)}, z0=${f(zb + 2.9)}), box(0.42, 0.1, 0.72, at=${at(0, -0.79, 0)}, z0=${f(zb + 0.2)})]) | ${M('mill_wood', '(0.55,0.37,0.25)')}`);
  push(`windmill_windows = union([box(0.22, 0.1, 0.28, at=${at(0, -0.74, 0)}, z0=${f(zb + 1.75)}), box(0.18, 0.1, 0.24, at=${at(0.47, -0.52, 0)}, z0=${f(zb + 2.3)}) | rot(0,0,0)]) | ${GLOW('glow_window_mill', '(1.0,0.86,0.55)', '(1.0,0.78,0.45)')}`);
  push(`windmill_roof = revolve([(0,1.3),(0.12,1.22),(0.46,0.82),(0.84,0.14),(0.8,0.0),(0,0.0)], segs=8) | ${S(40)} | move(${f(W.x)},${f(W.y)},${f(zb + 2.98)}) | ${M('mill_roof', '(0.80,0.35,0.28)', 0.7)}`);
  const hub = { x: W.x, y: W.y - 0.86, z: zb + 3.28 };
  const H = `(${f(hub.x)},${f(hub.y)},${f(hub.z)})`;
  const arms = [];
  const sails = [];
  for (let k = 0; k < 4; k++) {
    const r = k * 90 + 20;
    arms.push(`box(0.09, 0.06, 2.05, z0=0.12) | rot(0,${r},0) | move(${f(hub.x)},${f(hub.y - 0.12)},${f(hub.z)})`);
    sails.push(`box(0.5, 0.025, 1.45, at=(0.31,0,0), z0=0.55) | rot(0,${r},0) | move(${f(hub.x)},${f(hub.y - 0.12)},${f(hub.z)})`);
  }
  push(
    `anim_roll_y_windmill = union([\n  cyl(0.16, 0.36, segs=8, axis=y, at=(${f(hub.x)},${f(hub.y)},${f(hub.z)})) | ${M('mill_wood', '(0.55,0.37,0.25)')},\n  ${arms
      .map((a) => `${a} | ${M('mill_wood', '(0.55,0.37,0.25)')}`)
      .join(',\n  ')},\n  ${sails.map((a) => `${a} | ${M('mill_sail', '(0.99,0.97,0.92)')}`).join(',\n  ')}\n]) | pivot(${H})`,
  );
}
push('');

push('# --- wooden watchtower on the west hill');
{
  const zb = HILL_TOWER.h - 0.05;
  const T = { x: HILL_TOWER.x, y: -HILL_TOWER.z };
  const ry = yawOf(HILL_TOWER.t);
  const pl = `rot(0,0,${f(ry)}) | move(${f(T.x)},${f(T.y)},${f(zb)})`;
  const legs = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  push(`watchtower_frame = union([\n  ${legs.map(([x, y]) => `box(0.15, 0.15, 2.25, at=(${x},${y},0), z0=0)`).join(',\n  ')},\n  ${legs.map(([x, y]) => `box(0.06, 0.06, 0.82, at=(${x * 0.95},${y * 0.95},0), z0=2.3)`).join(',\n  ')},\n  box(0.08, 1.05, 0.06, at=(-0.5,0,0), z0=0.95), box(0.08, 1.05, 0.06, at=(0.5,0,0), z0=0.95), box(1.05, 0.08, 0.06, at=(0,0.5,0), z0=0.95)\n]) | ${pl} | ${M('tower_wood', '(0.55,0.38,0.26)')}`);
  push(`watchtower_deck = union([box(1.4, 1.4, 0.1, z0=2.2), box(1.4, 0.06, 0.36, at=(0,-0.67,0), z0=2.3), box(1.4, 0.06, 0.36, at=(0,0.67,0), z0=2.3), box(0.06, 1.4, 0.36, at=(-0.67,0,0), z0=2.3), box(0.06, 1.4, 0.36, at=(0.67,0,0), z0=2.3)]) | ${pl} | ${M('plank', '(0.72,0.53,0.35)')}`);
  push(`watchtower_roof = cone(1.08, 0.02, 0.72, segs=4) | align_z0(3.08) | rot(0,0,45) | ${pl} | ${M('mill_roof', '(0.80,0.35,0.28)', 0.7)}`);
  push(`watchtower_ladder = union([box(0.05, 0.05, 2.35, at=(-0.2,-0.95,0), z0=0) | rot(-18,0,0), box(0.05, 0.05, 2.35, at=(0.2,-0.95,0), z0=0) | rot(-18,0,0)]) | ${pl} | ${M('tower_wood', '(0.55,0.38,0.26)')}`);
  push(`watchtower_lamp = icosphere(0.14, subdiv=1, at=(0,0,2.85)) | scale(1,1,1.25) | ${pl} | ${GLOW('glow_tower', '(1.0,0.80,0.45)', '(1.0,0.70,0.35)', 1.3)}`);
}
push('');

push('# --- sakura tree on the east hill');
{
  const zb = HILL_SAKURA.h - 0.08;
  const sx = HILL_SAKURA.x;
  const sy = -HILL_SAKURA.z;
  push(`sakura_big_trunk = union([cone(0.34, 0.16, 2.0, segs=7, z0=0) | rot(0,8,0), cone(0.13, 0.05, 1.5, segs=6, z0=0) | rot(0,58,40) | move(0.1,0,1.4), cone(0.12, 0.05, 1.4, segs=6, z0=0) | rot(0,-52,-30) | move(0.1,0,1.6)]) | ${S(60)} | move(${f(sx)},${f(sy)},${f(zb)}) | ${M('trunk_sakura', C.trunkSakura)}`);
  const lobes = [];
  const centres = [[0.25, 0, 2.3, 1.2], [1.2, 0.35, 2.05, 0.9], [-0.8, 0.45, 2.15, 0.9], [0.35, -1.0, 2.1, 0.85], [0.1, 0.95, 2.3, 0.85], [0.3, 0.1, 3.0, 0.9]];
  for (const [x, y, z, r] of centres) lobes.push(`icosphere(${f(r)}, subdiv=2) | scale(1,1,0.72) | move(${f(sx + x)},${f(sy + y)},${f(zb + z)})`);
  push(`sakura_big = union([\n  ${lobes.join(',\n  ')}\n]) | decimate(ratio=0.32) | ${S(75)} | ${M('leaf_sakura_big', '(1.0,0.76,0.86)', 0.8)}`);
  push(`sakura_big_top = icosphere(0.7, subdiv=2) | scale(1,1,0.7) | move(${f(sx + 0.15)},${f(sy + 0.15)},${f(zb + 3.45)}) | decimate(ratio=0.5) | ${S(75)} | ${M('leaf_sakura_big_light', '(1.0,0.88,0.93)', 0.8)}`);
  // fallen petals ring on the hill top
  const petals = [];
  for (let i = 0; i < 9; i++) {
    const a = i * 40 + lrand() * 20;
    const rr = 1.0 + lrand() * 0.6;
    const p = { x: HILL_SAKURA.x + Math.cos(deg(a)) * rr, z: HILL_SAKURA.z + Math.sin(deg(a)) * rr };
    petals.push({ ...p, h: groundH(p) - 0.01, rz: Math.round(lrand() * 360), s: 0.7 + lrand() * 0.6 });
  }
  multiRot('sakura_petals', [['', `cyl(0.16, 0.02, segs=7, z0=0) | scale(1.4,1,1) | ${M('petal', '(1.0,0.82,0.89)', 0.8)}`]], petals);
}
push('');

push('# --- well by the spawn');
{
  const at = (x, y) => `(${f(WELL.x + x)},${f(-WELL.z + y)},0)`;
  push(`well_stone = pipe(0.52, 0.38, 0.58, segs=12) | align_z0(-0.02) | move(${f(WELL.x)},${f(-WELL.z)},0) | ${S(40)} | ${M('well_stone', '(0.72,0.69,0.64)')}`);
  push(`well_water = cyl(0.39, 0.1, segs=12, at=${at(0, 0)}, z0=0.34) | ${MA('water_well', '(0.30,0.62,0.78)', 0.9)}`);
  push(`well_frame = union([cyl(0.045, 1.5, segs=6, at=${at(-0.47, 0)}, z0=0), cyl(0.045, 1.5, segs=6, at=${at(0.47, 0)}, z0=0), cyl(0.03, 1.0, segs=6, axis=x, at=(${f(WELL.x)},${f(-WELL.z)},1.22))]) | ${M('well_wood', '(0.55,0.38,0.26)')}`);
  push(`well_roof = union([box(1.25, 0.55, 0.045, at=(0,0.21,0), z0=0) | rot(32,0,0) | move(${f(WELL.x)},${f(-WELL.z)},1.42), box(1.25, 0.55, 0.045, at=(0,-0.21,0), z0=0) | rot(-32,0,0) | move(${f(WELL.x)},${f(-WELL.z)},1.42)]) | ${M('well_roof', '(0.34,0.40,0.50)', 0.7)}`);
  push(`well_bucket = union([cyl(0.1, 0.15, segs=8, at=${at(0.12, 0)}, z0=0.82), cyl(0.008, 0.28, segs=4, at=${at(0.12, 0)}, z0=0.96)]) | ${M('well_wood', '(0.55,0.38,0.26)')}`);
}
push('');

push('# --- fences, flower patches, stepping stones');
multiRot('fence_posts', [['', `cyl(0.05, 0.62, segs=6, z0=0) | union(cone(0.06, 0.0, 0.08, segs=6) | align_z0(0.62)) | ${M('fence_wood', '(0.66,0.48,0.32)')}`]], fencePosts);
multiRot('fence_rails', [['', `union([box(1.2, 0.05, 0.07, z0=0.26), box(1.2, 0.05, 0.07, z0=0.47)]) | ${M('fence_wood', '(0.66,0.48,0.32)')}`]], fenceRails.map((r) => ({ ...r, sy: 1, sz: 1 })));
{
  const fl = [];
  for (const pt of PATCHES) {
    let n = 0;
    for (let k = 0; k < 300 && n < Math.round(pt.r * 18); k++) {
      const a = lrand() * 360;
      const rr = Math.sqrt(lrand()) * pt.r;
      const q = { x: pt.x + Math.cos(deg(a)) * rr, z: pt.z + Math.sin(deg(a)) * rr };
      if (fl.some((o) => dist(o, q) < 0.15)) continue;
      if (PATHS.some((p) => segDist(q, p.from, p.to) < p.width / 2 + 0.05)) continue;
      fl.push({ ...q, h: lift(q, 0.02), rz: Math.round(lrand() * 360), s: 0.8 + lrand() * 0.5, k: Math.floor(lrand() * 4) });
      n++;
    }
  }
  push(`_patch_stem = cyl(0.012, 0.28, segs=3, z0=0) | ${M('stem', '(0.36,0.62,0.30)')}`);
  push(instRot('_patch_stem', fl, 'patch_stems'));
  push(`_patch_leaf = sphere(0.09, segs=6, rings=3) | scale(1.4,1,0.35) | move(0.04,0,0.05) | ${S(80)} | ${M('leaf_flower', '(0.40,0.70,0.35)', 0.85)}`);
  push(instRot('_patch_leaf', fl.filter((_, i) => i % 2 === 0), 'patch_leaves'));
  const cols = [['patch_pink', '(1.0,0.66,0.80)'], ['patch_white', '(1.0,0.97,0.93)'], ['patch_yellow', '(1.0,0.84,0.32)'], ['patch_blue', '(0.62,0.72,1.0)']];
  cols.forEach(([n, c], k) => {
    const pts = fl.filter((o) => o.k === k);
    if (!pts.length) return;
    push(`_${n} = icosphere(0.062, subdiv=0) | scale(1,1,0.65) | move(0,0,0.29) | ${S(80)} | ${M(n, c, 0.7)}`);
    push(instRot(`_${n}`, pts, `${n}_flowers`));
  });
}
{
  const stones = [];
  const stoneOk = (q) =>
    PATHS.every((p) => segDist(q, p.from, p.to) > p.width / 2 + 0.12) &&
    HOUSES.every((h) => dist(q, h.house) > h.house.radius + 0.2 && dist(q, h.board) > h.board.radius + 0.25) &&
    SKILLS.every((s) => dist(q, s) > s.pad + 0.1) &&
    LANTERNS.every((l) => dist(q, l) > 0.35) &&
    trees.every((t) => dist(q, t) > 0.5) &&
    keepOut.filter((k) => k.keep < 2).every((k) => dist(q, k) > Math.min(k.keep, 0.75));
  for (const tr of TRAILS) {
    for (let i = 0; i < tr.length - 1; i++) {
      const a = tr[i];
      const b = tr[i + 1];
      const len = dist(a, b);
      const d = unit({ x: b.x - a.x, z: b.z - a.z });
      const n = Math.max(1, Math.round(len / 0.62));
      for (let k = i ? 1 : 0; k <= n; k++) {
        const side = (k % 2 ? 1 : -1) * (0.08 + lrand() * 0.06);
        const q = add2(add2(a, d, (len * k) / n), { x: -d.z, z: d.x }, side);
        if (!stoneOk(q)) continue;
        stones.push({ ...q, h: lift(q, 0.01), rz: Math.round(lrand() * 360), sx: 0.9 + lrand() * 0.35, sy: 0.75 + lrand() * 0.3, sz: 1 });
      }
    }
  }
  push(`_step_stone = cyl(0.21, 0.05, segs=7, z0=-0.015) | ${S(40)} | ${M('step_stone', '(0.84,0.81,0.75)', 0.85)}`);
  push(instRot('_step_stone', stones, 'stepping_stones'));
}
push('');

writeFileSync(join(root, 'sculta/village.sculta'), L.join('\n'));

const r2 = (n) => +n.toFixed(3);
const obstacles = [
  ...trees.map((t) => ({ x: r2(t.x), z: r2(t.z), r: 0.35 })),
  ...LANTERNS.map((l) => ({ x: r2(l.x), z: r2(l.z), r: 0.2 })),
  ...BEDS.map((b) => ({ x: r2(b.x), z: r2(b.z), r: b.r })),
  ...newObstacles.map((o) => ({ x: r2(o.x), z: r2(o.z), r: r2(o.r) })),
];
writeFileSync(
  join(root, 'src/village/trees.json'),
  `{ "obstacles": [\n${obstacles.map((o) => `  ${JSON.stringify(o)}`).join(',\n')}\n] }\n`,
);

// Self-check: nothing listed as an obstacle may sit on a path.
let bad = 0;
for (const o of obstacles) {
  for (const p of PATHS) {
    const d = segDist(o, p.from, p.to);
    if (d < p.width / 2 + o.r) {
      bad++;
      console.warn('obstacle on path', o, d.toFixed(2));
    }
  }
}
// Self-check: the player (r 0.32) fits along every stepping-stone trail and over the plank bridge.
for (const tr of TRAILS) {
  for (let i = 0; i < tr.length - 1; i++) {
    const len = dist(tr[i], tr[i + 1]);
    for (let k = 0; k <= len / 0.2; k++) {
      const q = add2(tr[i], unit({ x: tr[i + 1].x - tr[i].x, z: tr[i + 1].z - tr[i].z }), k * 0.2);
      const hit = obstacles.find((o) => dist(q, o) < o.r + 0.3);
      if (hit && dist(q, tr[tr.length - 1]) > 0.5) {
        bad++;
        console.warn('trail blocked', { x: r2(q.x), z: r2(q.z) }, hit);
        break;
      }
    }
  }
}
console.log(
  `village: ${trees.filter((t) => t.moved).length} trees moved for landmarks, ${newObstacles.length} landmark obstacles; ${trees.length} trees (${[0, 1, 2].map((k) => trees.filter((t) => t.kind === k).length).join('/')}), ${LANTERNS.length} lanterns, ${BEDS.length} beds, ${pebbles.length} pebbles, ${bushes.length} bushes, ${flowers.length} flower clusters, ${tufts.length} tufts, ${obstacles.length} obstacles, ${bad} on paths`,
);

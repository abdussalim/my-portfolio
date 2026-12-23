// Generates the world ground model (sculta/village.sculta) and its collision list (src/village/trees.json)
// from src/village/layout.js.
//   node scripts/gen-village.mjs
// three.js space: x east, z south, y up. SCULTA is Z-up and its GLB export maps SCULTA (x, y, z) to
// three.js (x, z, -y), so a three.js ground point (x, z) is SCULTA (x, -z).
//
// Rooftop night city (original design, no brands). The walk surface (height 0) is a patchwork of
// neighbouring rooftops joined into one district: a concrete core round the plaza deck, then a tar roof, a
// wooden terrace, a concrete roof, a tiled roof with a small shrine garden, a second tar roof, a second
// deck and a green sports court for the skills. Expansion joints and low lips run between them, two light
// wells (open slots down to the street) are crossed by grating bridges, and parapets or railings run round
// the outer edge. Below, the building faces drop to the street at -30 with rows of lit windows; round the
// outside stand a skyline of towers, neon billboards and an elevated train.
// Everything walkable is at 0; only props rise above it. Props taller than ~0.3 m are collision circles.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUND_RADIUS, HOUSES, PATHS, PLAZA, PLAZA_RADIUS, SKILLS, SPAWN } from '../src/village/layout.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const WALK_R = GROUND_RADIUS - 0.9; // the player's centre never goes past this (world.js)
const PLAYER_R = 0.32;

// ---------------------------------------------------------------- maths helpers
const f = (n) => (Math.abs(n) < 5e-4 ? '0' : n.toFixed(3).replace(/\.?0+$/, ''));
const deg = (d) => (d * Math.PI) / 180;
const polar = (r, a) => ({ x: Math.cos(deg(a)) * r, z: Math.sin(deg(a)) * r });
const RAD = (a) => polar(1, a); // outward unit at angle a
const TAN = (a) => ({ x: -Math.sin(deg(a)), z: Math.cos(deg(a)) }); // tangent unit toward larger a
const add2 = (p, v, k = 1) => ({ x: p.x + v.x * k, z: p.z + v.z * k });
const sub2 = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const len2 = (v) => Math.hypot(v.x, v.z);
const unit = (v) => {
  const l = len2(v);
  return { x: v.x / l, z: v.z / l };
};
const lerp2 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const norm360 = (a) => ((a % 360) + 360) % 360;
const angDiff = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}
// Seeded random (mulberry32) so the city is the same on every run.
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
/** SCULTA yaw (deg) that turns local +x toward three.js direction d */
const yawAlong = (d) => (Math.atan2(-d.z, d.x) * 180) / Math.PI;
/** SCULTA yaw (deg) that turns a prop's front (local -y) toward three.js direction d */
const yawFace = (d) => (Math.atan2(d.x, d.z) * 180) / Math.PI;
const XY = (p) => `${f(p.x)},${f(-p.z)}`;
/** placement tail: rotate round the vertical axis, then move to three.js ground point p at height z */
const TF = (p, yaw = 0, z = 0) => `${Math.abs(yaw) > 1e-3 ? ` | rot(0,0,${f(yaw)})` : ''} | move(${XY(p)},${f(z)})`;
const poly2 = (pts) => `[${pts.map((p) => `(${XY(p)})`).join(',')}]`;
const P3 = (p, h) => `(${XY(p)},${f(h)})`;
/** box from a to b (three.js points) of width w between heights z0..z1, shifted sideways by off */
const boxAB = (a, b, w, z0, z1, off = 0) => {
  const d = unit(sub2(b, a));
  const n = { x: -d.z, z: d.x };
  const c = add2(lerp2(a, b, 0.5), n, off);
  return `box(${f(dist(a, b))}, ${f(w)}, ${f(z1 - z0)}, z0=${f(z0)})${TF(c, yawAlong(d))}`;
};

// ---------------------------------------------------------------- materials
const MAT = {};
const solid = (n, c, r = 0.88) => (MAT[n] = `mat("${n}", color=${c}, roughness=${r})`);
const glow = (n, c, k = 1.0) => (MAT[n] = `mat("${n}", color=${c}, emissive=${c}, emissive_strength=${f(k)}, roughness=0.6)`);
const clear = (n, c, a, r = 0.25) => (MAT[n] = `mat("${n}", color=${c}, alpha=${a}, roughness=${r})`);
// floors
solid('roof_concrete_light', '(0.42,0.43,0.50)');
solid('roof_concrete', '(0.36,0.38,0.46)');
solid('roof_seam', '(0.25,0.26,0.33)');
solid('roof_tar', '(0.17,0.17,0.22)', 0.95);
solid('roof_tar_b', '(0.19,0.18,0.25)', 0.95);
solid('roof_tar_patch', '(0.24,0.23,0.30)', 0.95);
solid('roof_tar_seam', '(0.11,0.11,0.15)', 0.95);
solid('roof_tile', '(0.30,0.33,0.42)', 0.8);
solid('roof_tile_grout', '(0.21,0.23,0.30)');
solid('deck_wood', '(0.55,0.38,0.26)');
solid('deck_wood_b', '(0.50,0.35,0.25)');
solid('deck_gap', '(0.29,0.19,0.14)');
solid('court_green', '(0.18,0.38,0.34)');
solid('court_green_light', '(0.22,0.45,0.38)');
solid('court_line', '(0.74,0.76,0.70)', 0.95);
solid('walkway_paint', '(0.80,0.58,0.28)', 0.8);
solid('walkway_chevron', '(0.92,0.88,0.80)', 0.8);
solid('gravel', '(0.52,0.52,0.56)', 0.95);
// structure
solid('facade_a', '(0.22,0.23,0.31)');
solid('facade_b', '(0.27,0.24,0.32)');
solid('facade_c', '(0.20,0.24,0.30)');
solid('ledge_roof', '(0.24,0.25,0.32)');
solid('parapet', '(0.33,0.34,0.43)');
solid('coping', '(0.46,0.48,0.56)');
solid('steel', '(0.52,0.56,0.64)', 0.55);
solid('steel_dark', '(0.30,0.32,0.38)', 0.6);
solid('grating', '(0.40,0.43,0.50)', 0.6);
solid('cable', '(0.09,0.09,0.11)');
solid('street', '(0.07,0.07,0.10)', 0.95);
solid('tower_a', '(0.13,0.14,0.21)');
solid('tower_b', '(0.17,0.16,0.25)');
solid('tower_c', '(0.11,0.13,0.18)');
solid('tower_cap', '(0.24,0.25,0.33)');
solid('track', '(0.28,0.29,0.36)');
solid('train', '(0.74,0.76,0.82)', 0.5);
solid('billboard_back', '(0.07,0.07,0.10)');
// props
solid('ac_body', '(0.66,0.69,0.74)', 0.6);
solid('tank_wood', '(0.48,0.33,0.24)');
solid('tank_roof', '(0.55,0.33,0.26)');
solid('hut_wall', '(0.60,0.58,0.57)');
solid('vend_red', '(0.80,0.26,0.30)', 0.5);
solid('vend_blue', '(0.25,0.42,0.75)', 0.5);
solid('wood', '(0.55,0.38,0.26)');
solid('wood_dark', '(0.36,0.25,0.19)');
solid('crate', '(0.62,0.47,0.31)');
solid('pot_clay', '(0.58,0.34,0.26)');
solid('planter', '(0.30,0.31,0.38)');
solid('soil', '(0.17,0.13,0.12)');
solid('pipe_rust', '(0.55,0.33,0.26)', 0.7);
solid('shrine_red', '(0.66,0.22,0.19)', 0.7);
solid('stone', '(0.58,0.58,0.60)', 0.95);
solid('rope', '(0.86,0.78,0.58)');
solid('paper', '(0.95,0.93,0.88)');
solid('hoop_rim', '(1.0,0.45,0.20)', 0.5);
clear('court_net', '(0.70,0.76,0.88)', 0.28, 0.6);
clear('water_puddle', '(0.28,0.33,0.52)', 0.8);
// lights (glow_* are emissive; glow_blink* blink)
glow('glow_window_warm', '(1.0,0.80,0.45)');
glow('glow_window_cool', '(0.62,0.82,1.0)');
glow('glow_street', '(0.95,0.62,0.30)', 0.8);
glow('glow_car_red', '(1.0,0.30,0.30)');
glow('glow_car_white', '(1.0,0.95,0.85)');
glow('glow_blink_beacon', '(1.0,0.30,0.30)', 1.4);
glow('glow_neon_pink', '(1.0,0.32,0.65)', 1.3);
glow('glow_neon_cyan', '(0.22,0.90,0.95)', 1.3);
glow('glow_neon_violet', '(0.66,0.48,1.0)', 1.3);
glow('glow_neon_amber', '(1.0,0.70,0.22)', 1.3);
glow('glow_neon_lime', '(0.62,1.0,0.35)', 1.3);
glow('glow_led_cyan', '(0.22,0.90,0.95)', 1.1);
glow('glow_bulb', '(1.0,0.84,0.52)', 1.3);
glow('glow_lamp', '(1.0,0.92,0.75)', 1.2);
glow('glow_door', '(1.0,0.80,0.48)', 1.1);
glow('glow_vending', '(0.80,0.92,1.0)', 1.1);
glow('glow_lantern', '(1.0,0.62,0.35)', 1.2);
glow('glow_train', '(0.75,0.90,1.0)', 1.2);
// sway in the wind (plants, and the washing on the lines)
solid('leaf_planter', '(0.30,0.55,0.36)', 0.85);
solid('leaf_shrub', '(0.36,0.62,0.40)', 0.85);
solid('leaf_pine', '(0.20,0.43,0.33)', 0.85);
solid('leaf_cloth_pink', '(1.0,0.62,0.74)', 0.9);
solid('leaf_cloth_white', '(0.95,0.94,0.90)', 0.9);
solid('leaf_cloth_blue', '(0.45,0.62,0.92)', 0.9);

// ---------------------------------------------------------------- parts, obstacles, footprints
const PARTS = new Map(); // part name -> { mat, items: [expr] }
const add = (part, mat, expr) => {
  if (!MAT[mat]) throw new Error(`unknown material ${mat}`);
  const name = `${part}_${mat}`;
  let p = PARTS.get(name);
  if (!p) PARTS.set(name, (p = { mat, items: [] }));
  p.items.push(expr);
};
const ANIM = []; // complete statements of animated parts (kept separate)
const OB = []; // collision circles { x, z, r }
const obst = (p, r) => OB.push({ x: p.x, z: p.z, r });
const FP = []; // prop footprints, for the placement check
let bad = 0;

const LIGHTWELLS = [
  { a: 195, sb: 12.6 }, // between the tar roof and the wooden terrace
  { a: 315, sb: 12.4 }, // between the shrine roof and the second tar roof
].map((w) => ({ ...w, p0: polar(10, w.a), p1: polar(16.4, w.a), u: RAD(w.a), t: TAN(w.a) }));
const LW_HALF = 0.5;

/** where world.js stands the player to read an item: in front of it */
const standPoint = (it) => ({ x: it.x + Math.sin(it.ry) * (it.radius + 0.9), z: it.z + Math.cos(it.ry) * (it.radius + 0.9) });
/** Checks a prop spot against the layout (paths, houses, boards, skills, plaza, spawn, edge, light wells). */
function spot(p, r, tag, { edge = false, plaza = false } = {}) {
  const issues = [];
  for (const path of PATHS) if (segDist(p, path.from, path.to) < path.width / 2 + r + 0.12) issues.push('path');
  for (const h of HOUSES) {
    if (dist(p, h.house) < h.house.radius + r + 0.45) issues.push(`house ${h.slug}`);
    if (dist(p, h.board) < h.board.radius + r + 0.75) issues.push(`board ${h.slug}`);
    if (dist(p, standPoint(h.board)) < r + 0.6) issues.push(`board stand ${h.slug}`);
  }
  for (const s of SKILLS) {
    if (dist(p, s) < s.pad + r + 0.45) issues.push(`skill ${s.model}`);
    if (dist(p, standPoint(s)) < r + 0.6) issues.push(`skill stand ${s.model}`);
  }
  for (const q of Object.values(PLAZA)) {
    if (dist(p, q) < q.radius + r + (plaza ? 0.15 : 0.6)) issues.push(`plaza ${q.model}`);
    if (dist(p, standPoint(q)) < r + 0.5) issues.push(`plaza stand ${q.model}`);
  }
  if (dist(p, SPAWN) < r + (plaza ? 0.5 : 1.0)) issues.push('spawn');
  const rr = len2(p);
  if (!plaza && rr - r < PLAZA_RADIUS + 0.45) issues.push('plaza ring');
  if (rr + r > (edge ? 15.5 : WALK_R + 0.25)) issues.push('edge');
  for (const lw of LIGHTWELLS) if (segDist(p, lw.p0, lw.p1) < LW_HALF + r + 0.3) issues.push('light well');
  for (const o of FP) if (dist(p, o) < o.r + r + 0.05) issues.push(`overlaps ${o.tag}`);
  if (issues.length) {
    bad++;
    console.warn(`spot ${tag} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}): ${[...new Set(issues)].join(', ')}`);
  }
  FP.push({ ...p, r, tag });
}
/** adder for one prop: local pieces (front = local -y) placed at p, turned by yaw */
const placer = (p, yaw, z = 0) => (part, mat, expr) => add(part, mat, `${expr}${TF(p, yaw, z)}`);
/** world point of a prop-local offset (lx along local x, ly along local y) */
const local = (p, yaw, lx, ly) => {
  const c = Math.cos(deg(yaw));
  const s = Math.sin(deg(yaw));
  const X = lx * c - ly * s; // SCULTA world offset; three.js z = -SCULTA y
  const Y = lx * s + ly * c;
  return { x: p.x + X, z: p.z - Y };
};

// ---------------------------------------------------------------- the district plan
// Two 12-gons (vertices at 15 + 30k degrees): the core round the plaza and the outer facade line.
const CORE_APO = 6.45;
const OUT_APO = 15.74; // outer face of the facades and parapets
const PARA_IN = 15.5; // inner face of the parapets (the player's body reaches 15.42 at most)
const vtx = (apo, a) => polar(apo / Math.cos(deg(15)), a);
const BUILDINGS = [
  { id: 'A', a0: 135, a1: 195, floor: 'roof_tar', look: 'tar', facade: 'facade_a', para: 1.0, win: 'warm' },
  { id: 'B', a0: 195, a1: 225, floor: 'deck_wood', look: 'deck', facade: 'facade_b', para: 'rail', win: 'mixed' },
  { id: 'C', a0: 225, a1: 285, floor: 'roof_concrete', look: 'grid', grid: 2.1, facade: 'facade_c', para: 1.15, win: 'cool' },
  { id: 'D', a0: 285, a1: 315, floor: 'roof_tile', look: 'tile', grid: 1.25, facade: 'facade_a', para: 'rail', win: 'warm' },
  { id: 'E', a0: 315, a1: 375, floor: 'roof_tar_b', look: 'tar', facade: 'facade_b', para: 1.05, win: 'mixed' },
  { id: 'F', a0: 375, a1: 405, floor: 'deck_wood_b', look: 'deck', facade: 'facade_c', para: 0.95, win: 'warm' },
  { id: 'G', a0: 45, a1: 135, floor: 'court_green', look: 'court', facade: 'facade_a', para: 1.0, win: 'cool' },
];
const seamMat = { tar: 'roof_tar_seam', deck: 'deck_gap', grid: 'roof_seam', tile: 'roof_tile_grout' };
const RAIL_MID = new Set([270]); // wall edges that open into a railing in the middle (edge centre angle)
const LEDGES = { 30: [-6, 2.6], 90: [-9, 3.0], 150: [-4.5, 2.2], 240: [-7, 2.8], 300: [-5.2, 2.4], 0: [-10, 3.2] };
const bOf = (a) => BUILDINGS.find((b) => norm360(a - b.a0) < b.a1 - b.a0);
const isWell = (a) => LIGHTWELLS.find((w) => angDiff(w.a, a) < 0.01);
const wellCut = (w, z0, z1) => `box(7.6, ${f(2 * LW_HALF)}, ${f(z1 - z0)}, z0=${f(z0)})${TF(polar(13.8, w.a), yawAlong(w.u))}`;
const bPoly = (b, apoOut = OUT_APO) => {
  const pts = [];
  for (let a = b.a0; a <= b.a1; a += 30) pts.push(vtx(CORE_APO, a));
  for (let a = b.a1; a >= b.a0; a -= 30) pts.push(vtx(apoOut, a));
  return pts;
};
const bCuts = (b, z0, z1) =>
  LIGHTWELLS.filter((w) => angDiff(w.a, b.a0) < 0.01 || angDiff(w.a, b.a1) < 0.01)
    .map((w) => ` | cut(${wellCut(w, z0, z1)})`)
    .join('');
const corePoly = (apo) => Array.from({ length: 12 }, (_, k) => vtx(apo, 15 + 30 * k));

// buildings: a prism from the street to just under the roof, and a roof slab of its own floor material
for (const b of BUILDINGS) {
  add(`bldg_${b.id}`, b.facade, `extrude2d(${poly2(bPoly(b))}, z0=-30, z1=-0.02)${bCuts(b, -31, 1)}`);
  add(`roof_${b.id}`, b.floor, `extrude2d(${poly2(bPoly(b))}, z0=-0.02, z1=0)${bCuts(b, -1, 1)}`);
}
add('core', 'facade_a', `extrude2d(${poly2(corePoly(CORE_APO))}, z0=-30, z1=-0.02)`);
add('core_roof', 'roof_concrete_light', `extrude2d(${poly2(corePoly(CORE_APO))}, z0=-0.02, z1=0)`);
// the core's edge: a flush coping band round the 12-gon
add('core_coping', 'coping', `extrude2d(${poly2(corePoly(CORE_APO + 0.12))}, z0=-0.01, z1=0.004, holes=[${poly2(corePoly(CORE_APO - 0.16))}])`);

// ---------------------------------------------------------------- floor patterns (seams, planks, tiles, court)
const clip = (b) => `intersect(extrude2d(${poly2(bPoly(b, PARA_IN))}, z0=-1, z1=1)${bCuts(b, -2, 2)})`;
const prand = rng(5501);
/** parallel lines across a building, along direction `along`, spaced `gap` apart, `w` wide, top at `top` */
function lineSet(centre, along, gap, w, top, span, n) {
  const d = unit(along);
  const nrm = { x: -d.z, z: d.x };
  const out = [];
  for (let i = -n; i <= n; i++) out.push(`box(${f(span)}, ${f(w)}, ${f(top + 0.004)}, z0=-0.004)${TF(add2(centre, nrm, i * gap), yawAlong(d))}`);
  return out;
}
for (const b of BUILDINGS) {
  const c = (b.a0 + b.a1) / 2;
  const mid = polar(11.2, c);
  const lines = [];
  if (b.look === 'tar') {
    // roll-roofing seams parallel to the facade, plus a few darker patches
    lines.push(...lineSet(mid, TAN(c), 1.15, 0.05, 0.003, 18, 5));
    for (let i = 0; i < 7; i++) {
      const p = polar(7.6 + prand() * 7, b.a0 + 5 + prand() * (b.a1 - b.a0 - 10));
      if (HOUSES.some((h) => dist(p, h.house) < 1.9) || LIGHTWELLS.some((w) => segDist(p, w.p0, w.p1) < 1.8)) continue;
      add(`patch_${b.id}`, 'roof_tar_patch', `box(${f(0.8 + prand() * 1.3)}, ${f(0.6 + prand() * 0.8)}, 0.004, z0=-0.001)${TF(p, prand() * 180)}`);
    }
  } else if (b.look === 'deck') {
    lines.push(...lineSet(mid, TAN(c), 0.36, 0.025, 0.003, 14, 15));
  } else if (b.look === 'grid' || b.look === 'tile') {
    const g = b.grid;
    lines.push(...lineSet(mid, TAN(c), g, 0.035, 0.003, b.look === 'tile' ? 10 : 18, Math.ceil(5.4 / g)));
    lines.push(...lineSet(mid, RAD(c), g, 0.035, 0.0036, 12, Math.ceil((b.look === 'tile' ? 4.6 : 8.6) / g)));
  }
  if (lines.length) add(`seams_${b.id}`, seamMat[b.look], `union([\n  ${lines.join(',\n  ')}\n]) | ${clip(b)}`);
}
// core: square slabs
{
  const ls = [];
  for (let i = -4; i <= 3; i++) {
    ls.push(`box(14, 0.035, 0.007, z0=-0.004)${TF({ x: 0, z: i * 1.75 + 0.875 })}`);
    ls.push(`box(0.035, 14, 0.0076, z0=-0.004)${TF({ x: i * 1.75 + 0.875, z: 0 })}`);
  }
  add('seams_core', 'roof_seam', `union([\n  ${ls.join(',\n  ')}\n]) | intersect(extrude2d(${poly2(corePoly(CORE_APO - 0.17))}, z0=-1, z1=1))`); // the plaza deck covers the middle
}
// court: lighter inner field, faded lines, centre circle and two end arcs
{
  const X = 6.3;
  const Z0 = 7.1;
  const Z1 = 13.45;
  const W = 0.07;
  const rect = (x0, z0, x1, z1) => [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
  add('court', 'court_green_light', `extrude2d(${poly2(rect(-X + W, Z0 + W, X - W, Z1 - W))}, z0=-0.004, z1=0.002)`);
  add('court_lines', 'court_line', `extrude2d(${poly2(rect(-X, Z0, X, Z1))}, z0=-0.004, z1=0.004, holes=[${poly2(rect(-X + W, Z0 + W, X - W, Z1 - W))}])`);
  const zc = (Z0 + Z1) / 2;
  add('court_lines_b', 'court_line', `box(${f(2 * (X - W) - 0.04)}, 0.06, 0.008, z0=-0.004)${TF({ x: 0, z: zc })}`);
  add('court_lines_c', 'court_line', `pipe(1.55, 1.49, 0.0085, segs=28) | align_z0(-0.004)${TF({ x: 0, z: zc })}`);
  for (const s of [-1, 1]) {
    const arc = [];
    for (let i = 0; i <= 10; i++) arc.push(polar(2.3, 90 + s * 90 + (i - 5) * 16));
    const inner = arc.map((q) => ({ x: q.x * 0.97, z: q.z * 0.97 })).reverse();
    const shift = (q) => ({ x: q.x + s * (X - W - 0.01), z: q.z + zc });
    add('court_lines_d', 'court_line', `extrude2d(${poly2([...arc, ...inner].map(shift))}, z0=-0.004, z1=0.0045)`);
  }
}

// ---------------------------------------------------------------- joints between the rooftops
for (const b of BUILDINGS) {
  const a = b.a0;
  const w = isWell(a);
  const from = polar(6.95, a);
  const to = w ? polar(9.95, a) : polar(PARA_IN / Math.cos(deg(15)) - 0.3, a);
  add('joints', 'grating', boxAB(from, to, 0.22, -0.01, 0.005));
  for (const s of [-1, 1]) add('joint_lips', 'coping', boxAB(from, to, 0.09, -0.01, 0.025, s * 0.17));
}

// ---------------------------------------------------------------- plaza deck with a ring of string lights
add('plaza', 'deck_wood', 'cyl(2.92, 0.016, segs=40, z0=-0.01)');
{
  const ls = [];
  for (let i = -9; i <= 9; i++) ls.push(`box(6, 0.025, 0.005, z0=0.004)${TF({ x: 0, z: i * 0.3 + 0.15 })}`);
  add('plaza_gaps', 'deck_gap', `union([\n  ${ls.join(',\n  ')}\n]) | intersect(cyl(2.88, 1, segs=40, z0=-0.5))`);
}
add('plaza_rim', 'steel_dark', 'pipe(3.08, 2.92, 0.024, segs=40) | align_z0(-0.01)');
add('plaza_led', 'glow_led_cyan', 'pipe(3.03, 2.98, 0.024, segs=40) | align_z0(-0.006)');
add('plaza_inlay', 'walkway_chevron', 'pipe(1.02, 0.94, 0.008, segs=32) | align_z0(0.004)');
for (const a of [0, 90, 180, 270]) {
  add('plaza_inlay_b', 'walkway_chevron', `extrude2d([(0.22,0),(0,0.09),(-0.22,0),(0,-0.09)], z0=0.004, z1=0.0115)${TF(polar(1.32, a), yawAlong(RAD(a)))}`);
}
const POLE_ANGLES = [15, 60, 135, 195, 255, 315];
const POLE_R = 3.28;
const POLE_H = 2.55;
/** a sagging cable between two points (with bulbs) */
function cable(group, a, ha, b, hb, sag, bulbs) {
  const n = dist(a, b) > 3 ? 6 : 4;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(P3(lerp2(a, b, t), ha + (hb - ha) * t - sag * 4 * t * (1 - t)));
  }
  add(group, 'cable', `tube([${pts.join(', ')}], r=0.011, segs=6)`);
  if (!bulbs) return;
  const at = [];
  for (let i = 1; i <= bulbs; i++) {
    const t = i / (bulbs + 1);
    at.push(P3(lerp2(a, b, t), ha + (hb - ha) * t - sag * 4 * t * (1 - t) - 0.07));
  }
  add(group, 'glow_bulb', `icosphere(0.05, subdiv=0, at=[${at.join(', ')}])`);
}
function pole(group, p, h) {
  add(group, 'steel_dark', `cyl(0.045, ${f(h)}, segs=6, at=(${XY(p)},0), z0=0)`);
  add(group, 'steel_dark', `cyl(0.09, 0.05, segs=6, at=(${XY(p)},0), z0=0.001)`);
  add(group, 'glow_bulb', `icosphere(0.06, subdiv=0, at=(${XY(p)},${f(h + 0.04)}))`);
  obst(p, 0.12);
}
POLE_ANGLES.forEach((a, i) => {
  const p = polar(POLE_R, a);
  spot(p, 0.1, `plaza pole ${a}`, { plaza: true });
  pole('plaza_lights', p, POLE_H);
  const q = polar(POLE_R, POLE_ANGLES[(i + 1) % POLE_ANGLES.length]);
  const n = Math.max(3, Math.round(dist(p, q) / 0.5));
  cable('plaza_lights', p, POLE_H - 0.05, q, POLE_H - 0.05, 0.32, n);
});

// ---------------------------------------------------------------- paths: wooden boardwalks and a painted walkway
const BOARD_PAD = 0.85;
for (const h of HOUSES) {
  const a = polar(3.06, h.angle);
  const b = polar(5.7, h.angle);
  add('boardwalk', 'deck_wood', boxAB(a, b, 0.9, -0.01, 0.008));
  for (const s of [-1, 1]) add('boardwalk_edge', 'wood_dark', boxAB(a, polar(5.7 - BOARD_PAD + 0.05, h.angle), 0.06, -0.01, 0.016, s * 0.45));
  const gaps = [];
  for (let r = 3.35; r < 5.7 - BOARD_PAD; r += 0.36) gaps.push(`box(0.025, 0.84, 0.006, z0=0.005)${TF(polar(r, h.angle), yawAlong(RAD(h.angle)))}`);
  add('boardwalk_gaps', 'deck_gap', `union([${gaps.join(', ')}])`);
  add('board_pads', 'deck_wood_b', `cyl(${f(BOARD_PAD)}, 0.02, segs=14, at=(${XY(h.board)},0), z0=-0.011)`);
  // the house stands on a darker foundation plate
  add('house_plates', 'ledge_roof', `cyl(1.55, 0.03, segs=12, at=(${XY(h.house)},0), z0=-0.022)`);
}
{
  // painted walkway down to the court: one outline with a round end, chevrons pointing south
  const p = PATHS[PATHS.length - 1];
  const w = p.width / 2;
  const z0 = 3.0;
  const z1 = p.to.z;
  const pts = [{ x: -w, z: z0 }, { x: w, z: z0 }, { x: w, z: z1 }];
  for (let i = 1; i < 10; i++) pts.push(add2(p.to, polar(w, (i / 10) * 180)));
  pts.push({ x: -w, z: z1 });
  add('walkway', 'walkway_paint', `extrude2d(${poly2(pts)}, z0=-0.004, z1=0.006)`);
  const chev = [];
  for (let z = 4.4; z < z1 - 0.6; z += 1.5) {
    if (Math.abs(z - CORE_APO) < 0.6) continue;
    const c = [{ x: -0.42, z: z - 0.2 }, { x: -0.3, z: z - 0.2 }, { x: 0, z: z + 0.1 }, { x: 0.3, z: z - 0.2 }, { x: 0.42, z: z - 0.2 }, { x: 0, z: z + 0.22 }];
    chev.push(`extrude2d(${poly2(c)}, z0=0.004, z1=0.0085)`);
  }
  add('walkway_chevrons', 'walkway_chevron', `union([${chev.join(', ')}])`);
  // grating plate where the walkway crosses from the core onto the court roof
  add('walkway_plate', 'grating', `box(1.6, 0.9, 0.022, z0=-0.01)${TF({ x: 0, z: CORE_APO })}`);
  const bars = [];
  for (let i = -3; i <= 3; i++) bars.push(`box(1.5, 0.035, 0.005, z0=0.011)${TF({ x: 0, z: CORE_APO + i * 0.11 })}`);
  add('walkway_plate_bars', 'steel_dark', `union([${bars.join(', ')}])`);
}
// skill pads: steel discs with an amber light ring (the skill models stand at 0.06)
for (const s of SKILLS) {
  add('skill_pads', 'grating', `cyl(${f(s.pad)}, 0.09, segs=16, at=(${XY(s)},0), z0=-0.03)`);
  add('skill_pads_ring', 'glow_neon_amber', `pipe(${f(s.pad + 0.04)}, ${f(s.pad - 0.02)}, 0.02, segs=16) | align_z0(0.045)${TF(s)}`);
}

// ---------------------------------------------------------------- outer edge: parapets, railings, court net
const EDGE_APO = (PARA_IN + OUT_APO) / 2;
const paraT = OUT_APO - PARA_IN;
function wallRun(c, s0, s1, h, dir, base) {
  const p0 = add2(base, dir, s0);
  const p1 = add2(base, dir, s1);
  add('parapet', 'parapet', boxAB(p0, p1, paraT, 0, h));
  add('parapet_coping', 'coping', boxAB(p0, p1, paraT + 0.1, h, h + 0.06));
  if (s1 - s0 > 2.6) {
    const m = lerp2(p0, p1, 0.5);
    add('parapet_lamps', 'glow_lamp', `box(0.24, 0.08, 0.12, z0=0.68)${TF(add2(m, RAD(c), -paraT / 2 - 0.02), yawAlong(dir))}`);
  }
}
function railRun(s0, s1, dir, base) {
  const p0 = add2(base, dir, s0);
  const p1 = add2(base, dir, s1);
  add('railing', 'parapet', boxAB(p0, p1, paraT, 0, 0.14));
  add('railing', 'steel', boxAB(p0, p1, 0.07, 1.04, 1.1));
  add('railing_mid', 'steel', boxAB(p0, p1, 0.04, 0.56, 0.6));
  const n = Math.max(1, Math.round((s1 - s0) / 1.0));
  const posts = [];
  for (let i = 0; i <= n; i++) posts.push(`box(0.06, 0.06, 0.92, z0=0.13)${TF(lerp2(p0, p1, i / n), yawAlong(dir))}`);
  add('railing_posts', 'steel', `union([${posts.join(', ')}])`);
}
const pillar = (p, yaw, h) => {
  add('parapet_pillars', 'parapet', `box(0.46, 0.46, ${f(h + 0.16)}, z0=0)${TF(p, yaw)}`);
  add('parapet_pillars_cap', 'coping', `box(0.54, 0.54, 0.06, z0=${f(h + 0.16)})${TF(p, yaw)}`);
};
const EDGES = [];
for (let k = 0; k < 12; k++) {
  const a0 = 15 + 30 * k;
  const c = norm360(a0 + 15);
  const b = bOf(c);
  const base = vtx(EDGE_APO, a0);
  const end = vtx(EDGE_APO, a0 + 30);
  const dir = unit(sub2(end, base));
  const L = dist(base, end);
  const s0 = isWell(a0) ? 0.95 : 0.22;
  const s1 = L - (isWell(a0 + 30) ? 0.95 : 0.22);
  const h = typeof b.para === 'number' ? b.para : 1.0;
  EDGES.push({ k, a0, c, b, base, end, dir, L, h });
  if (b.para === 'rail') railRun(s0, s1, dir, base);
  else if (RAIL_MID.has(c)) {
    wallRun(c, s0, L / 2 - 1.7, h, dir, base);
    railRun(L / 2 - 1.5, L / 2 + 1.5, dir, base);
    wallRun(c, L / 2 + 1.7, s1, h, dir, base);
    pillar(add2(base, dir, L / 2 - 1.6), yawAlong(dir), h);
    pillar(add2(base, dir, L / 2 + 1.6), yawAlong(dir), h);
  } else wallRun(c, s0, s1, h, dir, base);
  // court: a tall net fence above the wall
  if (b.id === 'G') {
    const p0 = add2(base, dir, s0 + 0.1);
    const p1 = add2(base, dir, s1 - 0.1);
    add('court_net', 'court_net', boxAB(p0, p1, 0.02, h + 0.1, h + 2.2));
    add('court_net_rail', 'steel_dark', boxAB(p0, p1, 0.06, h + 2.2, h + 2.26));
    const posts = [0, 0.5, 1].map((t) => `box(0.08, 0.08, 2.2, z0=${f(h + 0.06)})${TF(lerp2(p0, p1, t), yawAlong(dir))}`);
    add('court_net_posts', 'steel_dark', `union([${posts.join(', ')}])`);
  }
}
// pillars at the corners (and either side of the light wells)
for (let k = 0; k < 12; k++) {
  const a = 15 + 30 * k;
  const e0 = EDGES[(k + 11) % 12];
  const e1 = EDGES[k];
  const h = Math.max(e0.b.para === 'rail' ? 1.05 : e0.h, e1.b.para === 'rail' ? 1.05 : e1.h);
  if (isWell(a)) {
    pillar(add2(e0.end, e0.dir, -0.75), yawAlong(e0.dir), h);
    pillar(add2(e1.base, e1.dir, 0.75), yawAlong(e1.dir), h);
  } else pillar(vtx(EDGE_APO, a), yawAlong(TAN(a)), h);
}
// low pipe runs along some parapets (inside, below 0.3 m: not obstacles)
for (const c of [180, 240, 330, 0]) {
  const e = EDGES.find((q) => q.c === c);
  const p0 = add2(add2(e.base, e.dir, 1.0), RAD(c), -0.2);
  const p1 = add2(add2(e.base, e.dir, e.L - 1.0), RAD(c), -0.2);
  add('pipes', 'pipe_rust', `cyl(0.07, ${f(dist(p0, p1))}, segs=8, axis=x) | rot(0,0,${f(yawAlong(e.dir))})${TF(lerp2(p0, p1, 0.5), 0, 0.2)}`);
  for (const t of [0.15, 0.5, 0.85]) add('pipes_feet', 'steel_dark', `box(0.12, 0.2, 0.14, z0=0)${TF(lerp2(p0, p1, t), yawAlong(e.dir))}`);
}

// ---------------------------------------------------------------- light wells: railings, a grating bridge, a glimpse down
for (const w of LIGHTWELLS) {
  const at = (s, side) => add2(polar(s, w.a), w.t, side);
  const s0 = 10;
  const s1 = 16.05;
  const b0 = w.sb - 0.7;
  const b1 = w.sb + 0.7;
  for (const side of [-1, 1]) {
    const o = side * (LW_HALF + 0.05);
    for (const [r0, r1] of [
      [s0, b0],
      [b1, s1],
    ]) {
      add('well_rail', 'steel', boxAB(at(r0, o), at(r1, o), 0.06, 1.04, 1.1));
      add('well_rail_mid', 'steel', boxAB(at(r0, o), at(r1, o), 0.04, 0.56, 0.6));
      add('well_curb', 'coping', boxAB(at(r0, o), at(r1, o), 0.12, -0.01, 0.08));
      const n = Math.max(1, Math.round((r1 - r0) / 1.0));
      const posts = [];
      for (let i = 0; i <= n; i++) posts.push(`box(0.06, 0.06, 0.98, z0=0.07)${TF(at(r0 + ((r1 - r0) * i) / n, o), yawAlong(w.u))}`);
      add('well_posts', 'steel', `union([${posts.join(', ')}])`);
    }
  }
  // railing across the inner end
  add('well_rail_end', 'steel', boxAB(at(s0 - 0.04, -LW_HALF - 0.08), at(s0 - 0.04, LW_HALF + 0.08), 0.06, 1.04, 1.1));
  add('well_rail_end', 'steel', boxAB(at(s0 - 0.04, -LW_HALF), at(s0 - 0.04, LW_HALF), 0.04, 0.56, 0.6));
  // bridge: grating deck across the slot, with rails on both sides
  const bc = polar(w.sb, w.a);
  add('well_bridge', 'grating', `box(1.4, ${f(2 * LW_HALF + 0.4)}, 0.07, z0=-0.058)${TF(bc, yawAlong(w.u))}`);
  const bars = [];
  for (let i = -5; i <= 5; i++) bars.push(`box(0.03, ${f(2 * LW_HALF + 0.36)}, 0.006, z0=0.011)${TF(add2(bc, w.u, i * 0.12), yawAlong(w.u))}`);
  add('well_bridge_bars', 'steel_dark', `union([${bars.join(', ')}])`);
  for (const s of [-1, 1]) {
    const e = w.sb + s * 0.68;
    add('well_bridge_rail', 'steel', boxAB(at(e, -LW_HALF - 0.12), at(e, LW_HALF + 0.12), 0.06, 1.04, 1.1));
    add('well_bridge_rail_mid', 'steel', boxAB(at(e, -LW_HALF), at(e, LW_HALF), 0.04, 0.56, 0.6));
    add('well_bridge_posts', 'steel', `union([box(0.06,0.06,1.0, z0=0.06)${TF(at(e, -LW_HALF - 0.1), yawAlong(w.u))}, box(0.06,0.06,1.0, z0=0.06)${TF(at(e, LW_HALF + 0.1), yawAlong(w.u))}])`);
  }
  // inside the slot: lit windows on both walls, a drain pipe, a cable with one bulb
  const lit = [];
  [
    [11.0, -2.4, -1],
    [13.8, -2.6, 1],
    [12.2, -5.8, -1],
    [14.9, -9.2, 1],
    [11.4, -12.4, 1],
    [14.6, -15.6, -1],
  ].forEach(([s, z, side]) => lit.push(`box(0.9, 0.1, 0.8, z0=${f(z)})${TF(at(s, side * LW_HALF), yawAlong(w.u))}`));
  add('well_windows', 'glow_window_warm', `union([${lit.join(', ')}])`);
  add('well_pipe', 'pipe_rust', `cyl(0.07, 29.5, segs=6, at=(${XY(at(10.9, -LW_HALF + 0.08))},0), z0=-30)`);
  cable('well_cable', at(14.2, -LW_HALF), -1.6, at(14.4, LW_HALF), -1.4, 0.25, 1);
  // collision: a chain of circles over the slot, with the bridge left open
  for (let s = 10.25; s <= 15.7; s += 0.45) if (Math.abs(s - w.sb) >= 1.25) obst(polar(s, w.a), 0.55);
}

// ---------------------------------------------------------------- facades: lit windows down to the street, lower blocks
const wrand = rng(8803);
const winMat = (b, warmish) => (b.win === 'warm' ? 'glow_window_warm' : b.win === 'cool' ? 'glow_window_cool' : warmish ? 'glow_window_warm' : 'glow_window_cool');
for (const e of EDGES) {
  const base = vtx(OUT_APO, e.a0);
  const end = vtx(OUT_APO, e.a0 + 30);
  const dir = unit(sub2(end, base));
  const L = dist(base, end);
  const ledge = LEDGES[e.c];
  const sStart = isWell(e.a0) ? 1.1 : 0.4;
  const sEnd = L - (isWell(e.a0 + 30) ? 1.1 : 0.4);
  const slot = 1.25;
  const n = Math.floor((sEnd - sStart) / slot);
  const off = sStart + (sEnd - sStart - n * slot) / 2;
  for (let row = 0; row < 9; row++) {
    const z = -1.75 - row * 3.1;
    if (ledge && z < ledge[0] + 0.2) break;
    const pLit = 0.62 - row * 0.03;
    let run = 0;
    for (let i = 0; i <= n; i++) {
      const on = i < n && wrand() < pLit;
      if (on) run++;
      else if (run) {
        const sa = off + (i - run) * slot + 0.18;
        const sb = off + i * slot - 0.18;
        add('facade_windows', winMat(e.b, wrand() < 0.7), boxAB(add2(base, dir, sa), add2(base, dir, sb), 0.12, z, z + 0.95));
        run = 0;
      }
    }
  }
  if (ledge) {
    // a wider, lower block below this facade, with its own lit windows and roof clutter
    const [top, depth] = ledge;
    const out = RAD(e.c);
    const p0 = add2(add2(base, dir, -0.3), out, depth / 2 - 0.05);
    const p1 = add2(add2(end, dir, 0.3), out, depth / 2 - 0.05);
    add('ledges', e.b.facade, boxAB(p0, p1, depth, -30, top - 0.1));
    add('ledges_roof', 'ledge_roof', boxAB(p0, p1, depth + 0.12, top - 0.1, top));
    const fp0 = add2(p0, out, depth / 2);
    const fp1 = add2(p1, out, depth / 2);
    for (let row = 0; row < 3; row++) {
      const z = top - 2.0 - row * 3.1;
      for (const [ta, tb] of [
        [0.08, 0.32],
        [0.4, 0.55],
        [0.62, 0.93],
      ])
        if (wrand() < 0.7) add('ledge_windows', winMat(e.b, wrand() < 0.6), boxAB(lerp2(fp0, fp1, ta), lerp2(fp0, fp1, tb), 0.12, z, z + 0.9));
    }
    for (const t of [0.25, 0.7]) {
      const q = add2(lerp2(p0, p1, t), out, (wrand() - 0.5) * depth * 0.4);
      add('ledge_clutter', 'ac_body', `box(1.0, 0.7, 0.7, z0=${f(top)})${TF(q, yawAlong(dir))}`);
    }
  }
}
// drain pipes down the outer faces, and a few vertical neon strips on the corners
for (const a of [168, 252, 292, 342, 28, 72, 112]) {
  const p = polar(OUT_APO / Math.cos(deg(a - 15 - 30 * Math.floor((a - 15) / 30) - 15)) + 0.09, a);
  add('drainpipes', 'pipe_rust', `cyl(0.08, 30.3, segs=6, at=(${XY(p)},0), z0=-30)`);
}
for (const [a, m] of [
  [75, 'glow_neon_cyan'],
  [255, 'glow_neon_pink'],
  [345, 'glow_neon_violet'],
]) {
  add('corner_neon', m, `box(0.12, 0.12, 13.5, z0=-14)${TF(vtx(OUT_APO + 0.2, a), yawAlong(TAN(a)))}`);
}

// ---------------------------------------------------------------- the street far below
add('street', 'street', 'cyl(96, 0.3, segs=32, z0=-30.3)');
for (const apo of [19.4, 21.6]) add('street_glow', 'glow_street', `extrude2d(${poly2(corePoly(apo + 0.14))}, z0=-30, z1=-29.9, holes=[${poly2(corePoly(apo))}])`);
const STREET_ANGLES = [0, 60, 120, 180, 240, 300];
for (const a of STREET_ANGLES) for (const s of [-1.4, 1.4]) add('street_glow_b', 'glow_street', `box(56, 0.16, 0.1, z0=-30)${TF(add2(polar(51, a), TAN(a), s), yawAlong(RAD(a)))}`);
{
  const crand = rng(1207);
  const reds = [];
  const whites = [];
  for (let i = 0; i < 26; i++) {
    const p = polar(20.5 + (crand() - 0.5) * 1.2, crand() * 360);
    (i % 2 ? reds : whites).push(`(${XY(p)},0)`);
  }
  add('street_cars', 'glow_car_red', `box(0.5, 0.5, 0.18, at=[${reds.join(', ')}], z0=-29.85)`);
  add('street_cars', 'glow_car_white', `box(0.5, 0.5, 0.18, at=[${whites.join(', ')}], z0=-29.85)`);
}

// ---------------------------------------------------------------- skyline
const srand = rng(31415);
const TRACK_R = 34;
const TRACK_A0 = 160;
const TRACK_A1 = 380;
const onTrackArc = (a) => norm360(a - TRACK_A0) <= TRACK_A1 - TRACK_A0;
const TOWERS = [];
const HERO = [
  { r: 26.5, a: 236, w: 7.5, d: 6.5, H: 11, sign: 'circle' },
  { r: 27.5, a: 302, w: 8, d: 7, H: 14, sign: 'zigzag' },
  { r: 25, a: 42, w: 7, d: 6.5, H: 9, sign: 'chevron' },
];
for (const h of HERO) {
  const p = polar(h.r, h.a);
  TOWERS.push({ ...p, a: h.a, r: h.r, w: h.w, d: h.d, H: h.H, yaw: yawFace({ x: -p.x, z: -p.z }), sign: h.sign, hero: true });
}
const towerR = (t) => 0.5 * Math.hypot(t.w, t.d);
for (let k = 0; k < 9000 && TOWERS.length < 60; k++) {
  const r = 22 + 50 * Math.sqrt(srand());
  const a = srand() * 360;
  const p = polar(r, a);
  const t = { ...p, a, r, w: 4.5 + srand() * 5.5, d: 4.5 + srand() * 5.5 };
  const tr = towerR(t);
  if (Math.abs(r - TRACK_R) < tr + 1.8 && onTrackArc(a)) continue;
  if (STREET_ANGLES.some((sa) => segDist(p, polar(22, sa), polar(80, sa)) < tr + 2.2)) continue;
  if (TOWERS.some((o) => dist(o, p) < towerR(o) + tr + 1.6)) continue;
  t.H = r < 31 ? 3 + srand() * 12 : r < 46 ? 9 + srand() * 24 : 18 + srand() * 42;
  t.yaw = r < 32 ? yawFace({ x: -p.x, z: -p.z }) + (srand() - 0.5) * 10 : (srand() < 0.5 ? 0 : 90) + (srand() - 0.5) * 16;
  TOWERS.push(t);
}
TOWERS.forEach((t, i) => {
  const tone = ['tower_a', 'tower_b', 'tower_c'][i % 3];
  const tf = TF(t, t.yaw);
  add('sky_towers', tone, `box(${f(t.w)}, ${f(t.d)}, ${f(t.H + 30)}, z0=-30)${tf}`);
  if (t.r < 46) add('sky_caps', 'tower_cap', `box(${f(t.w + 0.3)}, ${f(t.d + 0.3)}, 0.45, z0=${f(t.H - 0.25)})${tf}`);
  let top = t.H + 0.2;
  if (!t.hero && srand() < 0.6) {
    const hs = 2 + srand() * (t.H > 20 ? 9 : 4);
    add('sky_towers', tone, `box(${f(t.w * 0.62)}, ${f(t.d * 0.62)}, ${f(hs + 0.3)}, z0=${f(t.H - 0.1)})${tf}`);
    top = t.H + hs + 0.2;
    if (t.H > 25 && srand() < 0.5) {
      const hs2 = 2 + srand() * 6;
      add('sky_towers', tone, `box(${f(t.w * 0.3)}, ${f(t.d * 0.3)}, ${f(hs2 + 0.3)}, z0=${f(top - 0.3)})${tf}`);
      top += hs2;
    }
  }
  if (!t.hero && t.H > 16 && srand() < 0.45) {
    const mh = 3 + srand() * 7;
    add('sky_masts', 'steel_dark', `box(0.3, 0.3, ${f(mh)}, z0=${f(top - 0.3)})${tf}`);
    add('sky_beacons', 'glow_blink_beacon', `box(0.55, 0.55, 0.45, z0=${f(top + mh - 0.3)})${tf}`);
  }
  // windows: ribbon bands, per-face strips or tall columns
  const wm = srand() < 0.62 ? 'glow_window_warm' : 'glow_window_cool';
  const style = t.hero ? 'ribbon' : srand() < 0.45 ? 'ribbon' : t.r < 42 && srand() < 0.6 ? 'strips' : 'columns';
  const zLow = Math.max(-14, t.H - 30);
  if (style === 'ribbon') {
    for (let z = t.H - 2.3; z > zLow; z -= 3.2) if (srand() < 0.75) add('sky_windows', wm, `box(${f(t.w + 0.1)}, ${f(t.d + 0.1)}, 0.55, z0=${f(z)})${tf}`);
  } else if (style === 'strips') {
    let rows = 0;
    for (let z = t.H - 2.3; z > zLow && rows < 6; z -= 3.2, rows++)
      for (const [fx, fy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        if (srand() > 0.5) continue;
        const span = (fx ? t.d : t.w) - 0.8;
        const len = span * (0.3 + srand() * 0.5);
        const o = (srand() - 0.5) * (span - len);
        const lx = fx ? (fx * t.w) / 2 : o;
        const ly = fy ? (fy * t.d) / 2 : o;
        add('sky_windows', wm, `box(${f(fx ? 0.12 : len)}, ${f(fx ? len : 0.12)}, 0.6, at=(${f(lx)},${f(ly)},0), z0=${f(z)})${tf}`);
      }
  } else {
    const h0 = Math.max(zLow, -10);
    const hh = t.H - 1.5 - h0;
    for (const [lx, ly, sx, sy] of [
      [t.w / 2, t.d / 4, 0.12, 0.45],
      [t.w / 2, -t.d / 4, 0.12, 0.45],
      [-t.w / 2, 0, 0.12, 0.45],
      [t.w / 4, t.d / 2, 0.45, 0.12],
      [-t.w / 4, -t.d / 2, 0.45, 0.12],
    ])
      add('sky_windows', 'glow_window_cool', `box(${f(sx)}, ${f(sy)}, ${f(hh)}, at=(${f(lx)},${f(ly)},0), z0=${f(h0)})${tf}`);
  }
  if (!t.hero && srand() < 0.3) {
    const m = ['glow_neon_cyan', 'glow_neon_violet', 'glow_neon_pink'][i % 3];
    add('sky_crowns', m, `box(${f(t.w + 0.16)}, ${f(t.d + 0.16)}, 0.22, z0=${f(t.H - 0.85)})${tf}`);
  }
  // vertical sign stacks on some near towers (facing the district)
  if (!t.hero && t.r < 33 && i % 3 === 0) {
    const zb = Math.max(-6, t.H - 7);
    const lx = t.w / 2 - 0.7;
    const ly = -t.d / 2 - 0.25;
    add('sky_sign_back', 'billboard_back', `box(1.0, 0.3, 4.1, at=(${f(lx)},${f(ly)},0), z0=${f(zb)})${tf}`);
    for (let j = 0; j < 4; j++) add('sky_sign', j % 2 ? 'glow_neon_amber' : 'glow_neon_pink', `box(0.8, 0.12, 0.82, at=(${f(lx)},${f(ly - 0.18)},0), z0=${f(zb + 0.12 + j * 0.98)})${tf}`);
  }
});
// neon billboards on the three hero towers (abstract shapes, no text)
for (const t of TOWERS.filter((q) => q.hero)) {
  const tf = TF(t, t.yaw);
  const z = t.H + 1.2;
  const y = -t.d / 2 + 1.0;
  add('billboard_legs', 'steel_dark', `union([box(0.25,0.25,1.5, at=(-2.6,${f(y + 0.2)},0), z0=${f(t.H - 0.2)}), box(0.25,0.25,1.5, at=(2.6,${f(y + 0.2)},0), z0=${f(t.H - 0.2)})])${tf}`);
  add('billboard', 'billboard_back', `box(8, 0.3, 4.3, at=(0,${f(y)},0), z0=${f(z)})${tf}`);
  const fy = y - 0.2;
  add('billboard_frame', 'glow_neon_pink', `union([box(8.1,0.12,0.12, at=(0,${f(fy)},0), z0=${f(z + 4.22)}), box(8.1,0.12,0.12, at=(0,${f(fy)},0), z0=${f(z - 0.04)}), box(0.12,0.1,4.4, at=(-4.0,${f(fy)},0), z0=${f(z - 0.06)}), box(0.12,0.1,4.4, at=(4.0,${f(fy)},0), z0=${f(z - 0.06)})])${tf}`);
  const sy = y - 0.22;
  if (t.sign === 'circle') {
    add('billboard_art', 'glow_neon_cyan', `torus(1.35, 0.08, segs=20, rings=5) | rot(90,0,0) | move(-1.6,${f(sy)},${f(z + 2.15)})${tf}`);
    for (let j = 0; j < 3; j++) add('billboard_art', 'glow_neon_amber', `box(2.6, 0.1, 0.22, at=(1.9,${f(sy)},0), z0=${f(z + 1.1 + j * 0.85)})${tf}`);
  } else if (t.sign === 'zigzag') {
    const zz = [];
    for (let j = 0; j <= 6; j++) zz.push(`(${f(-3.2 + j * 1.07)},${f(sy)},${f(z + (j % 2 ? 3.3 : 1.0))})`);
    add('billboard_art', 'glow_neon_lime', `tube([${zz.join(', ')}], r=0.09, segs=6)${tf}`);
    add('billboard_art', 'glow_neon_violet', `torus(0.5, 0.07, segs=16, rings=4) | rot(90,0,0) | move(2.6,${f(sy)},${f(z + 3.3)})${tf}`);
  } else {
    for (let j = 0; j < 3; j++) {
      const cx = -2.4 + j * 1.7;
      add('billboard_art', 'glow_neon_pink', `extrude2d([(${f(cx)},${f(z + 0.9)}),(${f(cx + 0.35)},${f(z + 0.9)}),(${f(cx + 1.2)},${f(z + 2.15)}),(${f(cx + 0.35)},${f(z + 3.4)}),(${f(cx)},${f(z + 3.4)}),(${f(cx + 0.85)},${f(z + 2.15)})], z0=0, z1=0.1) | rot(90,0,0) | move(0,${f(sy + 0.05)},0)${tf}`);
    }
    add('billboard_art', 'glow_neon_amber', `icosphere(0.28, subdiv=1, at=[(3.0,${f(sy)},${f(z + 1.4)}), (3.0,${f(sy)},${f(z + 2.9)})])${tf}`);
  }
}
// elevated train: an arc of track on pillars, cyan edge light, and a three-car train
{
  const arc = (r) => {
    const pts = [];
    for (let a = TRACK_A0; a <= TRACK_A1 + 1e-6; a += 5) pts.push(polar(r, a));
    return pts;
  };
  const band = (r0, r1) => [...arc(r1), ...arc(r0).reverse()];
  const zt = 2.6;
  add('train_track', 'track', `extrude2d(${poly2(band(TRACK_R - 1.3, TRACK_R + 1.3))}, z0=${f(zt - 0.7)}, z1=${f(zt)})`);
  add('train_track_edge', 'glow_neon_cyan', `extrude2d(${poly2(band(TRACK_R + 1.3, TRACK_R + 1.42))}, z0=${f(zt - 0.45)}, z1=${f(zt - 0.3)})`);
  add('train_rails', 'steel', `extrude2d(${poly2(band(TRACK_R - 0.62, TRACK_R - 0.5))}, z0=${f(zt - 0.01)}, z1=${f(zt + 0.12)})`);
  add('train_rails_b', 'steel', `extrude2d(${poly2(band(TRACK_R + 0.5, TRACK_R + 0.62))}, z0=${f(zt - 0.01)}, z1=${f(zt + 0.12)})`);
  const pil = [];
  for (let a = TRACK_A0 + 5; a < TRACK_A1; a += 15) pil.push(`box(1.2, 1.0, ${f(zt - 0.6 + 30)}, z0=-30)${TF(polar(TRACK_R, a), yawAlong(TAN(a)))}`);
  add('train_pillars', 'track', `union([${pil.join(', ')}])`);
  for (const a of [279, 292.5, 306]) {
    const p = polar(TRACK_R, a);
    const y = yawAlong(TAN(a));
    add('train', 'train', `box(7.8, 2.5, 2.5, z0=${f(zt + 0.18)})${TF(p, y)}`);
    add('train_windows', 'glow_train', `box(7.2, 2.58, 0.62, z0=${f(zt + 1.25)})${TF(p, y)}`);
  }
  add('train_lamp', 'glow_lamp', `box(0.12, 1.6, 0.3, z0=${f(zt + 0.6)})${TF(add2(polar(TRACK_R, 306), TAN(306), 3.95), yawAlong(TAN(306)))}`);
}

// ---------------------------------------------------------------- rooftop props
let fanId = 0;
function acUnit(p, yaw) {
  spot(p, 0.72, 'ac unit');
  const a = placer(p, yaw);
  a('props', 'ac_body', 'box(1.1, 0.8, 0.76, z0=0.1)');
  a('props', 'steel_dark', 'union([box(1.22, 0.12, 0.1, at=(0,-0.3,0), z0=0), box(1.22, 0.12, 0.1, at=(0,0.3,0), z0=0)])');
  a('props_grille', 'steel_dark', 'union([box(0.05, 0.6, 0.48, at=(0.56,0,0), z0=0.24), box(0.05, 0.6, 0.48, at=(-0.56,0,0), z0=0.24)])');
  a('props_guard', 'steel_dark', 'pipe(0.36, 0.31, 0.06, segs=12) | align_z0(0.85)');
  fanId++;
  ANIM.push(
    `anim_spin_fan_${fanId} = union([box(0.27, 0.09, 0.014, at=(0.16,0,0), z0=0.865), box(0.27, 0.09, 0.014, at=(0.16,0,0), z0=0.866) | rot(0,0,120), box(0.27, 0.09, 0.014, at=(0.16,0,0), z0=0.867) | rot(0,0,240), cyl(0.07, 0.05, segs=8, z0=0.85)])${TF(p, yaw)} | ${MAT.steel_dark}`,
  );
  obst(p, 0.72);
}
function waterTank(p) {
  spot(p, 1.02, 'water tank');
  const a = placer(p, 0);
  const legs = [];
  for (const [x, y] of [
    [-0.62, -0.62],
    [0.62, -0.62],
    [0.62, 0.62],
    [-0.62, 0.62],
  ])
    legs.push(`box(0.12, 0.12, 1.5, at=(${x},${y},0), z0=0)`);
  legs.push('box(1.24, 0.05, 0.05, at=(0,-0.62,0), z0=0.7)', 'box(1.24, 0.05, 0.05, at=(0,0.62,0), z0=0.72)', 'box(0.05, 1.24, 0.05, at=(-0.62,0,0), z0=0.74)', 'box(0.05, 1.24, 0.05, at=(0.62,0,0), z0=0.76)');
  a('props', 'steel_dark', `union([${legs.join(', ')}])`);
  a('props', 'steel', 'box(1.75, 1.75, 0.1, z0=1.46)');
  a('props', 'tank_wood', 'cyl(0.82, 1.9, segs=14, z0=1.56)');
  a('props_hoops', 'steel_dark', 'union([pipe(0.86, 0.8, 0.07, segs=14) | align_z0(1.9), pipe(0.86, 0.8, 0.07, segs=14) | align_z0(2.6), pipe(0.86, 0.8, 0.07, segs=14) | align_z0(3.2)])');
  a('props', 'tank_roof', 'cone(0.9, 0.06, 0.55, segs=14, z0=3.44)');
  a('props', 'glow_lamp', 'box(0.14, 0.08, 0.09, at=(0,-0.88,0), z0=1.33)');
  obst(p, 1.0);
}
function antenna(p, h) {
  spot(p, 0.95, 'antenna');
  const a = placer(p, 20);
  a('props', 'roof_seam', 'box(0.6, 0.6, 0.25, z0=0)');
  a('props', 'steel', `union([box(0.14, 0.14, ${f(h)}, z0=0.2), box(1.1, 0.06, 0.06, z0=${f(h * 0.55)}), box(0.06, 0.8, 0.06, z0=${f(h * 0.8)})])`);
  a('props', 'steel_dark', `union([box(0.08, 0.28, 0.55, at=(0.52,0,0), z0=${f(h * 0.55 - 0.25)}), box(0.08, 0.28, 0.55, at=(-0.52,0,0), z0=${f(h * 0.55 - 0.25)})])`);
  a('props', 'glow_blink_beacon', `union([box(0.2, 0.2, 0.2, z0=${f(h + 0.2)}), box(0.13, 0.13, 0.13, at=(0,0.42,0), z0=${f(h * 0.8 - 0.04)})])`);
  for (const r of [0, 120, 240]) {
    const x = Math.cos(deg(r)) * 0.9;
    const y = Math.sin(deg(r)) * 0.9;
    a('props_wires', 'cable', `tube([(0,0,${f(h * 0.85)}), (${f(x)},${f(y)},0.08)], r=0.01, segs=6)`);
    a('props', 'roof_seam', `box(0.16, 0.16, 0.1, at=(${f(x)},${f(y)},0), z0=0)`);
  }
  obst(p, 0.95);
}
function dish(p, yaw, z = 0, ground = true) {
  if (ground) spot(p, 0.45, 'dish');
  const a = placer(p, yaw, z);
  a('props', 'steel_dark', 'union([box(0.36, 0.36, 0.1, z0=0), cyl(0.05, 0.85, segs=6, z0=0.08)])');
  a('props_dish', 'steel', 'revolve([(0,0),(0.5,0.14),(0.53,0.18),(0,0.05)], segs=12) | rot(-55,0,0) | move(0,0,0.95)');
  a('props', 'steel_dark', 'box(0.03, 0.03, 0.45, z0=0) | rot(-55,0,0) | move(0,0.02,1.0)');
  if (ground) obst(p, 0.45);
}
function vending(p, yaw, body, sign) {
  const a = placer(p, yaw);
  a('props', body, 'box(0.78, 0.68, 1.82, z0=0)');
  a('props', 'glow_vending', 'box(0.6, 0.05, 1.02, at=(0,-0.35,0), z0=0.7)');
  a('props', 'steel_dark', 'union([box(0.62, 0.07, 0.035, at=(0,-0.35,0), z0=1.02), box(0.62, 0.07, 0.035, at=(0,-0.35,0), z0=1.36), box(0.5, 0.07, 0.17, at=(0,-0.35,0), z0=0.2), box(0.84, 0.74, 0.05, z0=1.82)])');
  a('props', sign, 'box(0.68, 0.05, 0.15, at=(0,-0.35,0), z0=1.6)');
}
function bench(p, yaw, len = 1.1) {
  spot(p, len / 2 + 0.05, 'bench');
  const a = placer(p, yaw);
  a('props', 'wood', `union([box(${f(len)}, 0.42, 0.06, z0=0.42), box(${f(len)}, 0.05, 0.34, at=(0,0.2,0), z0=0.56)])`);
  a('props', 'steel_dark', `union([box(0.06, 0.42, 0.42, at=(${f(len / 2 - 0.12)},0,0), z0=0), box(0.06, 0.42, 0.42, at=(${f(-len / 2 + 0.12)},0,0), z0=0)])`);
  for (const s of [-1, 1]) obst(local(p, yaw, (s * len) / 4, 0), 0.3);
}
function planter(p, yaw, len = 1.0, edge = false) {
  spot(p, len / 2 + 0.05, 'planter', { edge });
  const a = placer(p, yaw);
  a('props', 'planter', `box(${f(len)}, 0.5, 0.42, z0=0)`);
  a('props', 'soil', `box(${f(len - 0.08)}, 0.42, 0.04, z0=0.41)`);
  const lobes = [];
  const n = len > 0.95 ? 2 : 1;
  for (let i = 0; i < n; i++) lobes.push(`icosphere(0.32, subdiv=1) | scale(1.15,0.85,0.75) | move(${f(n > 1 ? (i - 0.5) * len * 0.5 : 0)},0,0.56)`);
  a('props', 'leaf_planter', `union([${lobes.join(', ')}])`);
  obst(p, len / 2);
}
function pot(p, big = false) {
  spot(p, 0.3, 'pot');
  const a = placer(p, 0);
  a('props', 'pot_clay', 'cone(0.18, 0.25, 0.36, segs=8, z0=0)');
  a('props', 'soil', 'cyl(0.23, 0.03, segs=8, z0=0.34)');
  if (big) a('props', 'leaf_shrub', 'union([icosphere(0.28, subdiv=1) | scale(1,1,1.2) | move(0,0,0.64), icosphere(0.2, subdiv=1) | move(0.12,0.05,0.98)])');
  else a('props', 'leaf_shrub', 'icosphere(0.27, subdiv=1) | scale(1,1,0.9) | move(0,0,0.58)');
  obst(p, 0.3);
}
function crates(p, yaw) {
  spot(p, 0.65, 'crates');
  const a = placer(p, yaw);
  a('props', 'crate', 'union([box(0.7, 0.7, 0.62, at=(-0.22,0,0), z0=0), box(0.55, 0.55, 0.5, at=(0.42,0.08,0), z0=0.001)])');
  a('props', 'crate', 'box(0.5, 0.5, 0.45, z0=0.62) | rot(0,0,20) | move(-0.22,0,0)');
  a('props', 'wood_dark', 'union([box(0.74, 0.04, 0.06, at=(-0.22,-0.36,0), z0=0.28), box(0.59, 0.04, 0.05, at=(0.42,-0.215,0), z0=0.22)])');
  obst(p, 0.62);
}
function laundry(pa, pb, seed) {
  const r = rng(seed);
  for (const q of [pa, pb]) {
    spot(q, 0.15, 'laundry pole');
    add('props', 'steel', `cyl(0.035, 2.0, segs=6, at=(${XY(q)},0), z0=0)`);
    obst(q, 0.15);
  }
  cable('props_laundry', pa, 1.95, pb, 1.95, 0.12, 0);
  const cols = ['leaf_cloth_pink', 'leaf_cloth_white', 'leaf_cloth_blue'];
  const d = unit(sub2(pb, pa));
  const L = dist(pa, pb);
  for (let x = 0.4; x < L - 0.35; x += 0.5) {
    const t = x / L;
    const zl = 1.95 - 0.12 * 4 * t * (1 - t) - 0.02;
    const shirt = r() < 0.5;
    const shape = shirt
      ? 'extrude2d([(-0.16,-0.48),(0.16,-0.48),(0.16,-0.16),(0.27,-0.2),(0.3,-0.08),(0.12,0),(-0.12,0),(-0.3,-0.08),(-0.27,-0.2),(-0.16,-0.16)], z0=0, z1=0.012) | rot(90,0,0)'
      : `box(0.32, 0.012, ${f(0.35 + r() * 0.2)}) | align_z0(-0.46)`;
    add('props_washing', cols[Math.floor(r() * 3)], `${shape} | rot(0,0,${f(yawAlong(d))}) | move(${XY(add2(pa, d, x))},${f(zl)})`);
  }
}
function stairHut(p, yaw, w, d, h) {
  spot(p, Math.hypot(w, d) / 2 + 0.05, 'stair hut');
  const a = placer(p, yaw);
  a('props', 'hut_wall', `box(${f(w)}, ${f(d)}, ${f(h)}, z0=0)`);
  a('props', 'coping', `box(${f(w + 0.3)}, ${f(d + 0.3)}, 0.14, z0=${f(h)})`);
  a('props', 'steel_dark', `box(1.0, 0.07, 2.05, at=(0,${f(-d / 2)},0), z0=0)`);
  a('props', 'glow_door', `box(0.8, 0.1, 1.86, at=(0,${f(-d / 2)},0), z0=0.04)`);
  a('props', 'glow_lamp', `box(0.32, 0.18, 0.1, at=(0,${f(-d / 2 - 0.09)},0), z0=2.18)`);
  a('props', 'glow_window_warm', `box(0.07, 0.5, 0.36, at=(${f(w / 2)},${f(d * 0.15)},0), z0=1.45)`);
  a('props', 'steel', `cyl(0.1, 0.6, segs=8, at=(${f(w / 2 - 0.35)},${f(d / 2 - 0.3)},0), z0=${f(h + 0.14)})`);
  for (const s of [-1, 1]) obst(local(p, yaw, (s * w) / 4, 0), Math.hypot(w / 4, d / 2) + 0.03);
}
/** neon sign on a post (or on a wall when post = false): arrow pointing local +x (dir 1) or -x (dir -1) */
function neonSign(p, yaw, color, dir, z = 1.55, post = true) {
  if (post) spot(p, 0.22, 'sign');
  const a = placer(p, yaw);
  const fy = post ? -0.06 : 0;
  if (post) a('props', 'steel_dark', `cyl(0.05, ${f(z + 0.5)}, segs=6, z0=0)`);
  a('props', 'billboard_back', `box(1.3, 0.08, 0.5, at=(0,${f(fy)},0), z0=${f(z)})`);
  let ar = [
    [-0.45, -0.065],
    [0.13, -0.065],
    [0.13, -0.17],
    [0.45, 0],
    [0.13, 0.17],
    [0.13, 0.065],
    [-0.45, 0.065],
  ].map(([x, y]) => `(${f(x * dir)},${f(y)})`);
  if (dir < 0) ar = ar.reverse();
  a('props', color, `extrude2d([${ar.join(',')}], z0=0, z1=0.03) | rot(90,0,0) | move(0,${f(fy - 0.04)},${f(z + 0.25)})`);
  a('props', color, `union([box(1.34, 0.03, 0.03, at=(0,${f(fy - 0.055)},0), z0=${f(z + 0.47)}), box(1.34, 0.03, 0.03, at=(0,${f(fy - 0.055)},0), z0=${f(z)})])`);
  if (post) obst(p, 0.2);
}
function puddle(p, s, seed) {
  const r = rng(seed);
  const ph = [r() * 6.28, r() * 6.28];
  const pts = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * 360;
    const k = s * (1 + 0.18 * Math.sin(deg(a) * 2 + ph[0]) + 0.1 * Math.sin(deg(a) * 3 + ph[1]));
    pts.push(add2(p, { x: Math.cos(deg(a)) * k * 1.35, z: Math.sin(deg(a)) * k * 0.8 }));
  }
  add('puddles', 'water_puddle', `extrude2d(${poly2(pts)}, z0=0.001, z1=0.003)`);
}
const coreFace = (a) => yawFace({ x: -RAD(a).x, z: -RAD(a).z }); // front toward the plaza

// --- core: vending machines by the walkway, planters, benches and pots between the boardwalks
spot({ x: 3.1, z: 4.1 }, 0.85, 'vending pair');
vending({ x: 3.1, z: 3.7 }, yawFace({ x: -1, z: 0 }), 'vend_red', 'glow_neon_pink');
vending({ x: 3.1, z: 4.5 }, yawFace({ x: -1, z: 0 }), 'vend_blue', 'glow_neon_cyan');
obst({ x: 3.1, z: 3.7 }, 0.48);
obst({ x: 3.1, z: 4.5 }, 0.48);
bench({ x: -3.1, z: 4.1 }, yawFace({ x: 1, z: 0 }));
pot({ x: -3.15, z: 3.05 }, true);
planter(polar(4.4, 195), yawAlong(TAN(195)), 0.9);
bench(polar(4.4, 225), coreFace(225), 0.95);
planter(polar(4.4, 255), yawAlong(TAN(255)), 0.9);
bench(polar(4.4, 285), coreFace(285), 0.95);
planter(polar(4.4, 315), yawAlong(TAN(315)), 0.9);
pot(polar(4.5, 345));
pot(polar(4.5, 165));
pot(polar(4.5, 15), true);

// --- A (tar roof): water tank, two AC units, crates
waterTank(polar(13.0, 157));
acUnit(polar(12.1, 175), yawAlong(TAN(175)));
acUnit(polar(13.9, 184.5), yawAlong(TAN(184)));
crates(polar(14.3, 167), 12);
pot(polar(10.9, 141));

// --- B (wooden terrace with a railing): benches facing the drop, pots, a canopy of bulbs
bench(polar(13.75, 205.5), yawFace(RAD(205.5)), 1.2);
bench(polar(13.75, 216.5), yawFace(RAD(216.5)), 1.2);
pot(polar(14.75, 222), true);
pot(polar(14.75, 199.5));
{
  const q0 = polar(11.2, 201.5);
  const q1 = polar(11.3, 220);
  const q2 = polar(14.95, 211);
  for (const q of [q0, q1, q2]) spot(q, 0.12, 'terrace pole');
  for (const q of [q0, q1, q2]) pole('terrace_lights', q, 2.7);
  cable('terrace_lights', q0, 2.65, q2, 2.65, 0.3, 9);
  cable('terrace_lights', q1, 2.65, q2, 2.65, 0.3, 9);
  cable('terrace_lights', q0, 2.65, q1, 2.65, 0.25, 9);
}

// --- C (concrete): stair hut with a dish on its roof, tall antenna, AC unit, washing line, sign
{
  const hp = polar(12.7, 240);
  const hy = coreFace(240);
  stairHut(hp, hy, 2.2, 1.7, 2.5);
  dish(local(hp, hy, -0.5, 0.2), hy + 160, 2.64, false);
  neonSign(local(hp, hy, 0, -0.87), hy, 'glow_neon_cyan', 1, 2.6, false);
}
antenna(polar(13.9, 259), 7.5);
acUnit(polar(14.3, 248.5), yawAlong(TAN(248)));
laundry(polar(14.1, 270.5), polar(14.1, 282.5), 71);
neonSign(polar(10.6, 254), coreFace(254), 'glow_neon_violet', -1);

// --- D (tiles, railing behind): a small shrine garden corner
{
  const c = 300;
  const t = TAN(c);
  const at = (r, s) => add2(polar(r, c), t, s);
  const yw = coreFace(c);
  const rect = (r0, r1, s0, s1) => [at(r0, s0), at(r0, s1), at(r1, s1), at(r1, s0)];
  add('shrine_gravel', 'gravel', `extrude2d(${poly2(rect(11.9, 15.15, -1.45, 1.45))}, z0=-0.004, z1=0.005)`);
  add('shrine_border', 'stone', `extrude2d(${poly2(rect(11.75, 15.3, -1.6, 1.6))}, z0=-0.004, z1=0.04, holes=[${poly2(rect(11.9, 15.15, -1.45, 1.45))}])`);
  // gate: two red posts, two beams, a straw rope with paper strips and two paper lanterns
  const gp = polar(11.95, c);
  spot(gp, 1.0, 'shrine gate');
  const g = placer(gp, yw);
  g('shrine', 'shrine_red', 'union([cyl(0.075, 1.95, segs=8, at=(-0.82,0,0), z0=0), cyl(0.075, 1.95, segs=8, at=(0.82,0,0), z0=0.001), box(1.9, 0.13, 0.12, z0=1.62)])');
  g('shrine', 'wood_dark', 'union([box(2.25, 0.18, 0.1, z0=1.95), box(0.1, 0.12, 0.3, z0=1.69)])');
  g('shrine_beam', 'shrine_red', 'box(2.05, 0.15, 0.08, z0=1.88)');
  g('shrine_rope', 'rope', 'tube([(-0.78,0,1.5), (-0.4,0,1.42), (0,0,1.4), (0.4,0,1.42), (0.78,0,1.5)], r=0.035, segs=6)');
  g('shrine_paper', 'paper', 'box(0.07, 0.01, 0.2, at=[(-0.4,-0.04,1.12), (0,-0.04,1.1), (0.4,-0.04,1.12)])');
  for (const s of [-1, 1]) {
    obst(local(gp, yw, s * 0.82, 0), 0.16);
    const lp = local(gp, yw, s * 1.25, -0.05);
    add('shrine_posts', 'wood_dark', `cyl(0.03, 1.55, segs=5, at=(${XY(lp)},0), z0=0)`);
    add('shrine_lanterns', 'glow_lantern', `icosphere(0.14, subdiv=1) | scale(1,1,1.3) | move(${XY(lp)},1.38)`);
    add('shrine_posts_cap', 'wood_dark', `cyl(0.09, 0.05, segs=6, at=(${XY(lp)},0), z0=1.56)`);
    obst(lp, 0.16);
  }
  // the little shrine at the back on a stone base, with an offering light
  const sp = polar(14.45, c);
  spot(sp, 0.62, 'shrine house', { edge: true });
  const s = placer(sp, yw);
  s('shrine', 'stone', 'box(0.95, 0.75, 0.6, z0=0)');
  s('shrine', 'wood', 'box(0.66, 0.5, 0.52, z0=0.6)');
  s('shrine_roof', 'wood_dark', 'union([box(0.92, 0.42, 0.04, at=(0,-0.15,0), z0=0) | rot(32,0,0) | move(0,0,1.08), box(0.92, 0.42, 0.04, at=(0,0.15,0), z0=0) | rot(-32,0,0) | move(0,0,1.08), box(0.96, 0.06, 0.06, z0=1.3)])');
  s('shrine', 'glow_lantern', 'box(0.28, 0.06, 0.3, at=(0,-0.25,0), z0=0.68)');
  s('shrine', 'paper', 'box(0.2, 0.2, 0.12, at=(0,-0.5,0), z0=0.6)');
  obst(sp, 0.6);
  // stone lantern, cloud-pruned pine, water basin, shrubs, stepping stones
  const lp = at(13.35, -1.05);
  spot(lp, 0.25, 'stone lantern');
  const l = placer(lp, yw);
  l('shrine', 'stone', 'union([cyl(0.2, 0.12, segs=6, z0=0), cyl(0.07, 0.5, segs=6, z0=0.1), box(0.3, 0.3, 0.26, z0=0.58), cone(0.3, 0.02, 0.22, segs=6, z0=0.84)])');
  l('shrine', 'glow_lantern', 'box(0.2, 0.32, 0.14, z0=0.64)');
  obst(lp, 0.25);
  const pp = at(13.7, 1.0);
  spot(pp, 0.5, 'pine');
  const pn = placer(pp, 0);
  pn('shrine', 'wood_dark', 'union([cone(0.11, 0.06, 1.3, segs=6, z0=0) | rot(0,10,0), cone(0.05, 0.03, 0.6, segs=5, z0=0) | rot(0,-60,0) | move(0.05,0,0.9)])');
  pn('shrine_pine', 'leaf_pine', 'union([icosphere(0.42, subdiv=1) | scale(1.3,1.1,0.5) | move(0.15,0,1.32), icosphere(0.34, subdiv=1) | scale(1.3,1.1,0.5) | move(-0.45,0.05,1.0), icosphere(0.26, subdiv=1) | scale(1.2,1,0.55) | move(0.05,0,1.68)])');
  obst(pp, 0.4);
  const bp = at(12.75, 1.1);
  spot(bp, 0.3, 'basin');
  const bs = placer(bp, yw + 15);
  bs('shrine', 'stone', 'box(0.5, 0.36, 0.34, z0=0)');
  bs('shrine_water', 'water_puddle', 'box(0.4, 0.26, 0.02, z0=0.33)');
  obst(bp, 0.3);
  for (const [r, sd] of [
    [12.0, -1.05],
    [14.6, 1.0],
    [14.7, -1.0],
  ])
    add('shrine_shrubs', 'leaf_shrub', `icosphere(0.24, subdiv=1) | scale(1.2,1.2,0.7) | move(${XY(at(r, sd))},0.12)`);
  const steps = [12.55, 13.05, 13.55, 14.0].map((r, i) => `(${XY(at(r, i % 2 ? 0.08 : -0.08))},0)`);
  add('shrine_steps', 'stone', `cyl(0.2, 0.02, segs=8, at=[${steps.join(', ')}], z0=0.004)`);
}

// --- E (tar): water tank, stair hut with an arrow sign, two AC units, crates
waterTank(polar(13.15, 339));
{
  const hp = polar(12.75, 3);
  const hy = coreFace(3);
  stairHut(hp, hy, 2.0, 1.6, 2.45);
  neonSign(local(hp, hy, 0, -0.82), hy, 'glow_neon_pink', -1, 2.55, false);
}
acUnit(polar(11.7, 351.5), yawAlong(TAN(351)));
acUnit(polar(14.3, 325), yawAlong(TAN(325)));
crates(polar(14.4, 350), -18);

// --- F (second deck): washing line, dish, pots, planter
laundry(polar(13.9, 21), polar(13.9, 37.5), 93);
dish(polar(11.9, 39.5), yawFace(RAD(220)));
pot(polar(11.2, 19));
pot(polar(14.85, 41.5), true);
planter(polar(14.85, 19.5), yawAlong(TAN(19.5)), 1.1, true);

// --- G (court): hoop with a neon backboard, two floodlights, benches
{
  const hp = { x: 0, z: 14.78 };
  spot(hp, 0.3, 'hoop', { edge: true });
  const h = placer(hp, 180);
  h('court_hoop', 'steel_dark', 'union([cyl(0.08, 3.05, segs=8, z0=0), box(0.08, 0.6, 0.08, at=(0,-0.3,0), z0=2.82)])');
  h('court_hoop', 'billboard_back', 'box(1.55, 0.06, 0.95, at=(0,-0.6,0), z0=2.45)');
  h('court_hoop', 'glow_neon_pink', 'union([box(1.6, 0.03, 0.04, at=(0,-0.645,0), z0=3.38), box(1.6, 0.03, 0.04, at=(0,-0.645,0), z0=2.43), box(0.04, 0.025, 0.95, at=(-0.78,-0.645,0), z0=2.45), box(0.04, 0.025, 0.95, at=(0.78,-0.645,0), z0=2.45)])');
  h('court_hoop', 'glow_neon_cyan', 'text3d("SKILLS", height=0.2, depth=0.02) | rot(90,0,0) | move(0,-0.635,3.05)');
  h('court_hoop', 'hoop_rim', 'torus(0.23, 0.018, segs=16, rings=4) | move(0,-0.9,2.62)');
  obst(hp, 0.25);
  for (const a of [51, 129]) {
    const q = polar(14.75, a);
    spot(q, 0.25, 'floodlight', { edge: true });
    add('court_flood', 'steel_dark', `cyl(0.07, 4.4, segs=6, at=(${XY(q)},0), z0=0)`);
    add('court_flood_head', 'steel_dark', `box(0.7, 0.2, 0.3, z0=4.3)${TF(q, yawAlong(TAN(a)))}`);
    add('court_flood', 'glow_lamp', `box(0.62, 0.06, 0.22, z0=4.34)${TF(add2(q, RAD(a), -0.12), yawAlong(TAN(a)))}`);
    obst(q, 0.22);
  }
  bench(polar(14.3, 71.5), coreFace(71.5));
  bench(polar(14.3, 108.5), coreFace(108.5));
}
// arrow signs on posts at the light-well bridges, pointing across
for (const w of LIGHTWELLS) {
  const p = add2(polar(w.sb + 1.05, w.a), w.t, -1.15);
  neonSign(p, yawFace({ x: -w.u.x, z: -w.u.z }), w.a === 195 ? 'glow_neon_amber' : 'glow_neon_lime', -1, 1.4);
}

// --- puddles after the rain (flat, not obstacles)
[
  [4.2, 210, 0.32],
  [4.3, 300, 0.26],
  [5.2, 100, 0.3],
  [10.8, 165, 0.42],
  [12.4, 145, 0.34],
  [11.0, 208, 0.3],
  [11.0, 233, 0.38],
  [12.2, 279, 0.3],
  [11.3, 323, 0.36],
  [11.2, 4, 0.3],
  [10.8, 28, 0.34],
  [8.0, 68, 0.3],
  [13.4, 98, 0.36],
].forEach(([r, a, s], i) => puddle(polar(r, a), s, 300 + i));

// ---------------------------------------------------------------- write the SCULTA script
const L = [];
L.push('# Rooftop night city: generated by scripts/gen-village.mjs from src/village/layout.js. Do not edit by hand.');
L.push('# SCULTA is Z-up; a three.js ground point (x, z) is SCULTA (x, -z). Walk surface at z = 0.');
// Shared normals keep the file small: lights and plants are smoothed right through (their shading hardly
// matters), cables round their tubes; everything else only across shallow creases (< 28 degrees), so boxes
// and the 12-sided facades stay crisp while cylinders lose their seams.
const smoothFor = (name, mat) =>
  /^glow/.test(mat) ? 'smooth(angle=100)' : /^leaf_/.test(mat) ? 'smooth(angle=80)' : mat === 'cable' ? 'smooth(angle=70)' : /^water_/.test(mat) ? 'flat()' : 'smooth(angle=28)';
for (const [name, { mat, items }] of PARTS) L.push(`${name} = union([\n  ${items.join(',\n  ')}\n]) | ${smoothFor(name, mat)} | ${MAT[mat]}`);
L.push(...ANIM);
L.push('');
writeFileSync(join(root, 'sculta/village.sculta'), L.join('\n'));

const r3 = (n) => +n.toFixed(3);
const obstacles = OB.map((o) => ({ x: r3(o.x), z: r3(o.z), r: r3(o.r) }));
writeFileSync(join(root, 'src/village/trees.json'), `{ "obstacles": [\n${obstacles.map((o) => `  ${JSON.stringify(o)}`).join(',\n')}\n] }\n`);

// ---------------------------------------------------------------- self-checks
// 1. nothing listed as an obstacle may sit on a path
for (const o of obstacles) {
  for (const p of PATHS) {
    const d = segDist(o, p.from, p.to);
    if (d < p.width / 2 + o.r) {
      bad++;
      console.warn('obstacle on path', o, d.toFixed(2));
    }
  }
}
// 2. the player (r 0.32) fits along every path and over both light-well bridges
const layoutObs = [
  ...HOUSES.map((h) => ({ x: h.house.x, z: h.house.z, r: h.house.radius })),
  ...HOUSES.map((h) => ({ x: h.board.x, z: h.board.z, r: h.board.radius })),
  ...Object.values(PLAZA).map((p) => ({ x: p.x, z: p.z, r: p.radius })),
  ...SKILLS.map((s) => ({ x: s.x, z: s.z, r: s.radius })),
];
const lanes = [
  ...PATHS.map((p) => [p.from, p.to]),
  ...LIGHTWELLS.map((w) => [add2(polar(w.sb, w.a), w.t, -1.3), add2(polar(w.sb, w.a), w.t, 1.3)]),
];
for (const [a, b] of lanes) {
  const n = Math.ceil(dist(a, b) / 0.1);
  for (let i = 0; i <= n; i++) {
    const q = lerp2(a, b, i / n);
    if (dist(q, b) < 0.6) continue; // a path ends at its board
    const hit = obstacles.find((o) => dist(q, o) < o.r + PLAYER_R);
    if (hit) {
      bad++;
      console.warn('lane blocked', { x: r3(q.x), z: r3(q.z) }, hit);
      break;
    }
  }
}
// 3. every place the player needs is reachable from the spawn (grid flood fill, 0.1 m)
{
  const all = [...obstacles, ...layoutObs];
  const S = 0.1;
  const N = Math.ceil((WALK_R * 2) / S) + 3;
  const idx = (x, z) => Math.round((z + WALK_R) / S + 1) * N + Math.round((x + WALK_R) / S + 1);
  const free = new Uint8Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = (i - 1) * S - WALK_R;
      const z = (j - 1) * S - WALK_R;
      if (Math.hypot(x, z) > WALK_R) continue;
      if (all.some((o) => Math.hypot(x - o.x, z - o.z) < o.r + PLAYER_R - 0.03)) continue;
      free[j * N + i] = 1;
    }
  const seen = new Uint8Array(N * N);
  const q = [idx(SPAWN.x, SPAWN.z)];
  seen[q[0]] = 1;
  while (q.length) {
    const c = q.pop();
    for (const d of [1, -1, N, -N]) {
      const n = c + d;
      if (free[n] && !seen[n]) {
        seen[n] = 1;
        q.push(n);
      }
    }
  }
  let nFree = 0;
  let nSeen = 0;
  for (let k = 0; k < N * N; k++) {
    nFree += free[k];
    nSeen += seen[k];
  }
  const targets = [
    ...HOUSES.map((h) => [`board ${h.slug}`, standPoint(h.board)]),
    ...SKILLS.map((s) => [s.model, standPoint(s)]),
    ...Object.values(PLAZA).map((p) => [p.model, standPoint(p)]),
    ...HOUSES.map((h) => [`behind ${h.slug}`, polar(10.9, h.angle)]),
    ...LIGHTWELLS.flatMap((w) => [-1, 1].map((s) => [`bridge ${w.a} ${s}`, add2(polar(w.sb, w.a), w.t, s * 1.2)])),
  ];
  for (const [name, p] of targets) {
    const k = idx(p.x, p.z);
    if (!seen[k]) {
      bad++;
      console.warn(`unreachable: ${name} (${p.x.toFixed(2)}, ${p.z.toFixed(2)})${free[k] ? '' : ' [blocked]'}`);
    }
  }
  console.log(`reachability: ${nSeen}/${nFree} free cells reached (${((100 * nSeen) / nFree).toFixed(1)}%)`);
}
console.log(`city: ${PARTS.size + ANIM.length} parts (${ANIM.length} spinning fans), ${TOWERS.length} towers, ${FP.length} prop spots, ${obstacles.length} obstacles, ${bad} problems`);

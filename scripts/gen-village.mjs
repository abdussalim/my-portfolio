// Generates the world ground model (sculta/village.sculta) and its collision list (src/village/trees.json)
// from src/village/layout.js.
//   node scripts/gen-village.mjs
// three.js space: x east, z south, y up. SCULTA is Z-up and its GLB export maps SCULTA (x, y, z) to
// three.js (x, z, -y), so a three.js ground point (x, z) is SCULTA (x, -z).
//
// Misty floating cliff islands (original design, see sculta/CLIFF-STYLE.md). Every island top is at height 0:
//   - the plaza island in the middle (stone plaza, an old tree and a sakura framing the spawn),
//   - three house islands (three houses and their boards each), reached by short rope bridges,
//   - the skill island in the south, reached by a wide rope bridge between two red pillars,
//   - two islets behind the west and north house islands: a lookout with a pavilion, and a spring whose
//     stream falls off the edge. Two more streams run off the west and east islands, one past a water wheel.
// Every island, bridge, landing and prop position derives from layout.js (rings, angles, path widths), so the
// world follows when the layout changes. Gaps between islands are about GAP metres.
// The undersides are tall tapering rock cliffs that fall to about -30 and vanish into a cloud sea at -18.
// Far away float more islands, and mountain peaks rise out of the mist.
// Collision: the renderer knows only trees.json (plus the layout items and the walk circle at GROUND_RADIUS
// - 0.9), so every island rim carries a chain of circles except where a bridge lands, and every bridge has
// circles along both rails. Rim, rail, pond and stream circles carry "edge": 1 (knee-high at most: the camera
// ignores them and the player slides along them). Small things (grass, flowers, bushes, low lanterns, small
// rocks) have no circle at all; tall ones keep a clear zone round every lane and every place the player stands.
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
const add2 = (p, v, k = 1) => ({ x: p.x + v.x * k, z: p.z + v.z * k });
const sub2 = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const len2 = (v) => Math.hypot(v.x, v.z);
const unit = (v) => {
  const l = len2(v) || 1;
  return { x: v.x / l, z: v.z / l };
};
const lerp2 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const angDiff = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);
function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}
// Seeded random (mulberry32) so the world is the same on every run.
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
const gauss = (a, c, w) => Math.exp(-((angDiff(a, c) / w) ** 2));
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
/** world point of a prop-local offset (lx along local x, ly along local y) */
const local = (p, yaw, lx, ly) => {
  const c = Math.cos(deg(yaw));
  const s = Math.sin(deg(yaw));
  return { x: p.x + lx * c - ly * s, z: p.z - (lx * s + ly * c) };
};

// ---------------------------------------------------------------- polygons (three.js x/z points)
function area(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}
function centroid(poly) {
  let x = 0;
  let z = 0;
  for (const p of poly) {
    x += p.x;
    z += p.z;
  }
  return { x: x / poly.length, z: z / poly.length };
}
function inPoly(p, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) ins = !ins;
  }
  return ins;
}
function edgeDist(p, poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}
/** outward unit normals at the vertices */
function normals(poly) {
  const sgn = area(poly) > 0 ? 1 : -1;
  return poly.map((_, i) => {
    const a = poly[(i + poly.length - 1) % poly.length];
    const b = poly[(i + 1) % poly.length];
    const d = unit(sub2(b, a));
    return { x: d.z * sgn, z: -d.x * sgn };
  });
}
const offsetPoly = (poly, d) => {
  const n = normals(poly);
  return poly.map((p, i) => add2(p, n[i], d));
};
function resample(poly, step) {
  const L = [];
  let tot = 0;
  for (let i = 0; i < poly.length; i++) {
    const l = dist(poly[i], poly[(i + 1) % poly.length]);
    L.push(l);
    tot += l;
  }
  const n = Math.max(8, Math.round(tot / step));
  const out = [];
  let seg = 0;
  let acc = 0;
  for (let k = 0; k < n; k++) {
    const s = (k / n) * tot;
    while (acc + L[seg] < s) acc += L[seg++];
    out.push(lerp2(poly[seg], poly[(seg + 1) % poly.length], (s - acc) / L[seg]));
  }
  return out;
}
const perimeter = (poly) => poly.reduce((s, p, i) => s + dist(p, poly[(i + 1) % poly.length]), 0);

// ---------------------------------------------------------------- materials (sculta/CLIFF-STYLE.md palette)
const MAT = {};
const solid = (n, c, r = 0.88) => (MAT[n] = `mat("${n}", color=${c}, roughness=${r})`);
const glow = (n, c, k = 1.0) => (MAT[n] = `mat("${n}", color=${c}, emissive=${c}, emissive_strength=${f(k)}, roughness=0.6)`);
const clear = (n, c, a, r = 0.3) => (MAT[n] = `mat("${n}", color=${c}, alpha=${a}, roughness=${r})`);
solid('grass', '(0.47,0.74,0.45)', 0.92);
solid('grass_light', '(0.60,0.82,0.50)', 0.92);
solid('moss', '(0.36,0.58,0.38)', 0.92);
solid('cliff', '(0.62,0.58,0.55)', 0.95);
solid('cliff_dark', '(0.45,0.43,0.45)', 0.95);
solid('cliff_warm', '(0.74,0.64,0.54)', 0.95);
solid('earth', '(0.58,0.45,0.34)', 0.95);
solid('dirt', '(0.76,0.64,0.47)', 0.95);
solid('wood', '(0.66,0.48,0.32)');
solid('wood_dark', '(0.40,0.28,0.20)');
solid('rope', '(0.80,0.70,0.52)');
solid('roof_teal', '(0.27,0.50,0.56)', 0.8);
solid('roof_red', '(0.72,0.33,0.28)', 0.8);
solid('plaster', '(0.94,0.91,0.84)');
solid('stone', '(0.80,0.78,0.73)', 0.9);
solid('stone_dark', '(0.62,0.60,0.57)', 0.9);
solid('trunk', '(0.50,0.36,0.26)');
solid('trunk_sakura', '(0.42,0.30,0.28)');
solid('far_grass', '(0.52,0.74,0.55)', 0.95);
solid('far_cliff', '(0.64,0.62,0.64)', 0.95);
solid('far_tree', '(0.36,0.60,0.42)', 0.95);
solid('far_sakura', '(0.98,0.78,0.86)', 0.95);
solid('mountain', '(0.55,0.60,0.68)', 0.95);
solid('mountain_dark', '(0.46,0.51,0.60)', 0.95);
solid('snow', '(0.95,0.96,0.98)', 0.95);
// sway in the wind
solid('leaf_tree', '(0.42,0.72,0.36)', 0.85);
solid('leaf_tree_dark', '(0.33,0.60,0.31)', 0.85);
solid('leaf_tree_light', '(0.56,0.80,0.42)', 0.85);
solid('leaf_sakura', '(1.0,0.76,0.86)', 0.8);
solid('leaf_sakura_dark', '(0.93,0.62,0.74)', 0.8);
solid('leaf_sakura_light', '(1.0,0.88,0.93)', 0.8);
solid('leaf_pine', '(0.27,0.53,0.36)', 0.85);
solid('leaf_bush', '(0.40,0.68,0.38)', 0.85);
solid('leaf_grass', '(0.55,0.80,0.44)', 0.9);
solid('leaf_vine', '(0.33,0.55,0.32)', 0.9);
solid('leaf_flower_pink', '(1.0,0.70,0.80)', 0.8);
solid('leaf_flower_yellow', '(0.98,0.84,0.40)', 0.8);
solid('leaf_flower_white', '(1.0,0.97,0.92)', 0.8);
solid('leaf_flag_red', '(0.88,0.35,0.30)', 0.9);
solid('leaf_flag_yellow', '(0.97,0.80,0.36)', 0.9);
solid('leaf_flag_blue', '(0.36,0.58,0.88)', 0.9);
solid('leaf_flag_white', '(0.96,0.94,0.88)', 0.9);
solid('leaf_flag_green', '(0.44,0.74,0.46)', 0.9);
// light
glow('glow_lantern', '(1.0,0.78,0.45)', 1.1);
// water and mist (alpha < 1: the renderer animates water_* and keeps these transparent)
clear('water_pond', '(0.45,0.78,0.92)', 0.85);
clear('water_stream', '(0.50,0.82,0.94)', 0.85);
clear('water_fall', '(0.78,0.92,0.98)', 0.75);
clear('mist_sea', '(0.93,0.96,0.98)', 0.9, 0.95);
clear('mist_puff', '(1.0,1.0,1.0)', 0.55, 0.95);

// ---------------------------------------------------------------- parts, obstacles, footprints
const PARTS = new Map(); // part name -> { mat, items: [expr] }
const add = (part, mat, expr) => {
  if (!MAT[mat]) throw new Error(`unknown material ${mat}`);
  const name = `${part}_${mat}`;
  let p = PARTS.get(name);
  if (!p) PARTS.set(name, (p = { mat, items: [] }));
  p.items.push(expr);
};
const RAW = []; // complete statements (custom parts, the water wheel)
const OB = []; // collision circles { x, z, r, edge? }
const obst = (p, r, edge = false) => OB.push({ x: p.x, z: p.z, r, ...(edge ? { edge: 1 } : {}) });
const FP = []; // prop footprints, for the placement check
let bad = 0;
const warn = (...a) => {
  bad++;
  console.warn(...a);
};
const placer = (p, yaw, z = 0) => (part, mat, expr) => add(part, mat, `${expr}${TF(p, yaw, z)}`);

// ---------------------------------------------------------------- islands
/** island built as a rounded "polar rectangle" (a rounded square in angle x radius) between the angles lo..hi,
 * its straight sides kept gap/2 metres off the dividing lines (lo, hi and the gaps may be functions of the
 * radius), its outline wobbling a little */
const val = (v, r) => (typeof v === 'function' ? v(r) : v);
function sectorPoly({ lo, hi, gapLo, gapHi, rin, rout, round = 0.22, n = 3000, seed, amp = 0.12 }) {
  const r = rng(seed);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  const c = (val(lo, 10) + val(hi, 10)) / 2;
  const half = (rr, s) => (s < 0 ? c - (val(lo, rr) + ((val(gapLo, rr) / 2 / rr) * 180) / Math.PI) : val(hi, rr) - ((val(gapHi, rr) / 2 / rr) * 180) / Math.PI - c);
  // a square [-1,1]^2 with corners rounded by `round`, walked by arc length
  const k = round;
  const straight = 2 - 2 * k;
  const segs = [];
  for (let q = 0; q < 4; q++) segs.push({ kind: 'line', q }, { kind: 'arc', q });
  const segLen = (sg) => (sg.kind === 'line' ? straight : (Math.PI / 2) * k);
  const total = segs.reduce((acc, sg) => acc + segLen(sg), 0);
  const rot = (q, x, y) => [
    [x, y],
    [-y, x],
    [-x, -y],
    [y, -x],
  ][q];
  const at = (d) => {
    for (const sg of segs) {
      const L = segLen(sg);
      if (d <= L) {
        const u = d / L;
        // quarter q: the right side (s = 1) going up, then the corner to the top
        if (sg.kind === 'line') return rot(sg.q, 1, -1 + k + u * straight);
        const th = (u * Math.PI) / 2;
        return rot(sg.q, 1 - k + k * Math.cos(th), 1 - k + k * Math.sin(th));
      }
      d -= L;
    }
    return rot(0, 1, -1 + k);
  };
  const pts = [];
  for (let i = 0; i < n; i++) {
    const th = (i / n) * 2 * Math.PI;
    const [s, t] = at((i / n) * total);
    let a0 = c + s * half((val(rin, c) + val(rout, c)) / 2, s);
    let rr = 0;
    for (let it = 0; it < 4; it++) {
      const ri = rin(a0);
      const ro = rout(a0);
      rr = (ri + ro) / 2 + (t * (ro - ri)) / 2;
      a0 = c + s * half(rr, s);
    }
    const ri = rin(a0);
    const ro = rout(a0);
    rr = (ri + ro) / 2 + (t * (ro - ri)) / 2;
    const w = amp * (0.55 * Math.sin(13 * th + ph[0]) + 0.3 * Math.sin(29 * th + ph[1]) + 0.15 * Math.sin(53 * th + ph[2]));
    rr += w * Math.abs(t) ** 2;
    const a = a0 + ((amp * 0.8 * Math.sin(17 * th + ph[3])) / rr) * (180 / Math.PI) * Math.abs(s) ** 2;
    pts.push(polar(rr, a));
  }
  return resample(pts, 0.45);
}
/** island round a centre: radius as a function of the angle */
function blobPoly(cen, rFn, n, seed, amp) {
  const r = rng(seed);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 360;
    const k = rFn(a) + amp * (0.55 * Math.sin(deg(a) * 3 + ph[0]) + 0.3 * Math.sin(deg(a) * 7 + ph[1]) + 0.15 * Math.sin(deg(a) * 13 + ph[2]));
    pts.push(add2(cen, polar(k, a)));
  }
  return resample(pts, 0.4);
}
// ---------------------------------------------------------------- the plan: every size derives from layout.js
const angleOf = (p) => (((Math.atan2(p.z, p.x) * 180) / Math.PI) % 360 + 360) % 360;
/** where world.js stands the player to read an item: in front of it */
const standPoint = (it) => ({ x: it.x + Math.sin(it.ry) * (it.radius + 0.9), z: it.z + Math.cos(it.ry) * (it.radius + 0.9) });
const HOUSE_R = len2(HOUSES[0].house); // ring of the houses
const HOUSE_FP = Math.max(...HOUSES.map((h) => h.house.radius)); // house footprint radius
const BOARD_R = len2(HOUSES[0].board); // ring of the boards
const BOARD_STAND_R = len2(standPoint(HOUSES[0].board)); // where the player reads a board
/** where the player stands to look at a house: just in front of its footprint */
const houseFront = (h) => polar(len2(h.house) - h.house.radius - 0.15, h.angle);
const SKILL_PATH = PATHS.find((p) => !HOUSES.some((h) => dist(p.to, h.board) < 0.01));
const HOUSE_PATHS = PATHS.filter((p) => p !== SKILL_PATH);
const SKILL_A = angleOf(SKILL_PATH.to);
const SKILL_W = SKILL_PATH.width;
const SKILL_END = len2(SKILL_PATH.to);
const SKILL_AMIN = Math.min(...SKILLS.map((s) => s.angle));
const SKILL_AMAX = Math.max(...SKILLS.map((s) => s.angle));
const SKILL_RMIN = Math.min(...SKILLS.map((s) => len2(s)));
const SKILL_RMAX = Math.max(...SKILLS.map((s) => len2(s)));
const SKILL_PAD = Math.max(...SKILLS.map((s) => s.pad));
const SKILL_STAND_R = Math.min(...SKILLS.map((s) => len2(standPoint(s))));
// three house islands (west, north, east), three houses each, in layout order (angles increasing)
const PER = Math.ceil(HOUSES.length / 3);
const GROUPS = [0, 1, 2].map((g) => HOUSES.slice(g * PER, g * PER + PER));
const unwrap = (a, ref) => ref + ((((a - ref) % 360) + 540) % 360) - 180;
const G_A = GROUPS.map((g) => {
  const first = g[0].angle;
  return g.map((h) => unwrap(h.angle, first));
});
// sector boundaries: half way between neighbouring houses / skills
// the skills | house boundaries lean toward the skills near the plaza, where the end houses' bridges land
// and the skill island has nothing to stand on
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lean = (r) => 6 * clamp01((SKILL_STAND_R + 1.4 - r) / 3);
const B_SW0 = (SKILL_AMAX + G_A[0][0]) / 2;
const B_SW = (r) => B_SW0 - lean(r); // skills | west
const B_WN = (G_A[0][G_A[0].length - 1] + unwrap(G_A[1][0], G_A[0][0])) / 2;
const B_NE = (unwrap(G_A[1][G_A[1].length - 1], B_WN) + unwrap(G_A[2][0], B_WN)) / 2;
const B_ES0 = (unwrap(G_A[2][G_A[2].length - 1], B_NE) + unwrap(SKILL_AMIN, B_NE + 45)) / 2;
const B_ES = (r) => B_ES0 + lean(r); // east | skills
const GAP = 2.3; // between islands, metres
// between two house islands: their end houses are only 30 degrees apart, so the gap narrows where the bridges land
const HOUSE_GAP = (r) => 1.8 + 0.5 * Math.max(0, Math.min(1, (r - 8) / 2));
const SKILL_GAP = 2.2; // between a house island and the skill island
const BRIDGE_GAP = 2.1; // plaza to house island, where the bridges cross
const TONGUE_R = BOARD_STAND_R - 0.5; // a house island's edge where its bridge lands (rock tongue)
const HOUSE_IN = TONGUE_R + 1.25; // a house island's inner edge between the tongues
const HOUSE_OUT = HOUSE_R + HOUSE_FP + 2.65; // its outer edge
const PLAZA_ISL = PLAZA_RADIUS + 2.4; // plaza island, mean radius
const PLAZA_N = PLAZA_ISL - 0.25; // plaza island edge toward the houses
const PLAZA_DIP = PLAZA_N - (TONGUE_R - BRIDGE_GAP); // dip where a house bridge leaves the plaza
const SKILL_IN = SKILL_STAND_R - 1.1; // skill island inner edge
const SKILL_TONGUE = SKILL_STAND_R - 1.6; // ... where the skill bridge lands
const SKILL_OUT = Math.max(SKILL_RMAX + SKILL_PAD + 1.85, SKILL_END + SKILL_W / 2 + 0.75); // ... outer edge
const PLAZA_S = SKILL_TONGUE - GAP; // plaza island edge at the skill bridge
const TREE_OFF = 32; // the old tree and the sakura stand this many degrees either side of the skill bridge
const PLAZA_TREE_R = PLAZA_RADIUS + 1.8;
// islets: between the 2nd and 3rd house of the west and north islands, just inside the walk circle's reach
const LOOKOUT_A = (G_A[0][1] + G_A[0][2]) / 2;
const SPRING_A = (G_A[1][1] + G_A[1][2]) / 2;
const ISLET_OUT = WALK_R + 0.35;
const LOOKOUT_RAD = 2.3;
const SPRING_RAD = 2.0;
const LOOKOUT_C = polar(ISLET_OUT - LOOKOUT_RAD, LOOKOUT_A);
const SPRING_C = polar(ISLET_OUT - SPRING_RAD, SPRING_A);
const LOOKOUT_IN = ISLET_OUT - 2 * LOOKOUT_RAD;
const SPRING_IN = ISLET_OUT - 2 * SPRING_RAD;
const ISLET_LANE_W = 1.2;
const sgauss = (a, c, w) => Math.exp(-((angDiff(a, c) / w) ** 4)); // flat-topped bump
const houseTongue = (a) => Math.max(...HOUSES.map((h) => sgauss(a, h.angle, 13)));
const houseIn = (a) => HOUSE_IN - (HOUSE_IN - TONGUE_R) * houseTongue(a);
/** outer edge of a house island where an islet (centre C, radius R) lies beyond it: a round bay GAP off it */
function bay(a, C, R) {
  const u = RAD(a);
  const along = u.x * C.x + u.z * C.z;
  const perp = Math.abs(u.x * C.z - u.z * C.x);
  const R2 = R + GAP;
  return perp < R2 ? along - Math.sqrt(R2 * R2 - perp * perp) : Infinity;
}
const ISLANDS = [
  {
    id: 'plaza',
    depth: 26,
    poly: blobPoly(
      { x: 0, z: 0 },
      (a) => {
        const south = Math.max(0, Math.min(1, (TREE_OFF + 12 - angDiff(a, SKILL_A)) / 10));
        const trees = 0.5 * (gauss(a, SKILL_A - TREE_OFF, 10) + gauss(a, SKILL_A + TREE_OFF, 10));
        const dip = PLAZA_DIP * Math.max(...HOUSES.map((h) => sgauss(a, h.angle, 12)));
        return PLAZA_N + (PLAZA_S - PLAZA_N) * south + trees - dip;
      },
      144,
      11,
      0.06,
    ),
  },
  {
    id: 'west',
    depth: 29,
    poly: sectorPoly({ lo: B_SW, hi: B_WN, gapLo: SKILL_GAP, gapHi: HOUSE_GAP, rin: houseIn, rout: (a) => Math.min(HOUSE_OUT + 0.25 * Math.sin(deg(a) * 9), bay(a, LOOKOUT_C, LOOKOUT_RAD)), seed: 21 }),
  },
  {
    id: 'north',
    depth: 30,
    poly: sectorPoly({ lo: B_WN, hi: B_NE, gapLo: HOUSE_GAP, gapHi: HOUSE_GAP, rin: houseIn, rout: (a) => Math.min(HOUSE_OUT + 0.25 * Math.sin(deg(a) * 7 + 1), bay(a, SPRING_C, SPRING_RAD)), seed: 22 }),
  },
  {
    id: 'east',
    depth: 28,
    poly: sectorPoly({ lo: B_NE, hi: B_ES, gapLo: HOUSE_GAP, gapHi: SKILL_GAP, rin: houseIn, rout: (a) => HOUSE_OUT + 0.25 * Math.sin(deg(a) * 8 + 2), seed: 23 }),
  },
  {
    id: 'skills',
    depth: 29,
    poly: sectorPoly({
      lo: (r) => B_ES(r) - 360,
      hi: B_SW,
      gapLo: SKILL_GAP,
      gapHi: SKILL_GAP,
      round: 0.3,
      rin: (a) => SKILL_IN - (SKILL_IN - SKILL_TONGUE) * sgauss(a, SKILL_A, 13),
      rout: (a) => SKILL_OUT + 0.45 * gauss(a, SKILL_A, 12),
      seed: 24,
      amp: 0.1,
    }),
  },
  { id: 'lookout', depth: 15, poly: blobPoly(LOOKOUT_C, () => LOOKOUT_RAD, 44, 31, 0.07) },
  { id: 'spring', depth: 16, poly: blobPoly(SPRING_C, () => SPRING_RAD, 40, 32, 0.07) },
];
for (const isl of ISLANDS) isl.cen = centroid(isl.poly);
const ISL = Object.fromEntries(ISLANDS.map((i) => [i.id, i]));
const islandAt = (p) => ISLANDS.find((i) => inPoly(p, i.poly));
/** how far inside the land p is (negative when over the void); bridge decks count as land */
function landDepth(p) {
  let best = -Infinity;
  for (const i of ISLANDS) {
    const d = edgeDist(p, i.poly);
    best = Math.max(best, inPoly(p, i.poly) ? d : -d);
  }
  for (const b of BRIDGES) {
    const u = (p.x - b.a.x) * b.d.x + (p.z - b.a.z) * b.d.z;
    const v = Math.abs((p.x - b.a.x) * b.n.x + (p.z - b.a.z) * b.n.z);
    if (u > 0 && u < b.len) best = Math.max(best, b.half - v);
  }
  return best;
}
/** smallest distance between two outlines (they must not touch) */
function polyGap(A, B) {
  let d = Infinity;
  for (const p of A) d = Math.min(d, edgeDist(p, B));
  for (const p of B) d = Math.min(d, edgeDist(p, A));
  return A.some((p) => inPoly(p, B)) || B.some((p) => inPoly(p, A)) ? -d : d;
}

// ---------------------------------------------------------------- bridges (where a lane crosses a gap)
const LANES = [
  ...PATHS.map((p) => ({ from: p.from, to: p.to, width: p.width })),
  { from: polar(BOARD_R + 2.6, LOOKOUT_A), to: polar(LOOKOUT_IN + 0.25, LOOKOUT_A), width: ISLET_LANE_W, extra: 'lookout' },
  { from: polar(BOARD_R + 2.6, SPRING_A), to: polar(SPRING_IN + 0.25, SPRING_A), width: ISLET_LANE_W, extra: 'spring' },
];
/** first and last t (0..1) along a->b over the void */
function gapOn(a, b) {
  const n = 600;
  let t0 = -1;
  let t1 = -1;
  for (let i = 0; i <= n; i++) {
    if (!islandAt(lerp2(a, b, i / n))) {
      if (t0 < 0) t0 = i / n;
      t1 = i / n;
    }
  }
  return t0 < 0 ? null : [t0, t1];
}
const RAIL_R = 0.22;
const RAIL_RUN = 0.5; // rail circles run this far onto the land past both edges
const BRIDGES = [];
for (const lane of LANES) {
  const g = gapOn(lane.from, lane.to);
  if (!g) continue;
  const L = dist(lane.from, lane.to);
  const d = unit(sub2(lane.to, lane.from));
  const e0 = add2(lane.from, d, g[0] * L); // edge crossings
  const e1 = add2(lane.from, d, g[1] * L);
  const a = add2(e0, d, -0.5);
  const b = add2(e1, d, 0.6);
  const wide = lane.width >= SKILL_W;
  const half = Math.max(0.9, lane.width / 2 + (wide ? 0.4 : 0.35)); // deck half width (deck >= 1.8 m, skills 2.4 m)
  const railOff = half + 0.3; // rail collision circles (r RAIL_R) just outside the posts
  BRIDGES.push({ lane, a, b, d, n: { x: -d.z, z: d.x }, len: dist(a, b), half, railOff, wide, e0, e1, gap: dist(e0, e1) });
}

// ---------------------------------------------------------------- props: placement check
// Anything the player collides with (a "solid": trunk, big rock, post, wheel) keeps LANE_CLEAR metres off
// both sides of every lane and STAND_CLEAR metres off every place the player stops to read or look.
const LANE_CLEAR = 1.2;
const STAND_CLEAR = 1.6;
const STANDS = [
  ...HOUSES.map((h) => ({ tag: `board stand ${h.slug}`, p: standPoint(h.board) })),
  ...HOUSES.map((h) => ({ tag: `house front ${h.slug}`, p: houseFront(h) })),
  ...SKILLS.map((s) => ({ tag: `skill stand ${s.model}`, p: standPoint(s) })),
  ...Object.values(PLAZA).map((q) => ({ tag: `plaza stand ${q.model}`, p: standPoint(q) })),
];
function clearance(p, r) {
  const issues = [];
  for (const l of LANES) if (segDist(p, l.from, l.to) - r < l.width / 2 + LANE_CLEAR) issues.push('lane clear zone');
  for (const s of STANDS) if (dist(p, s.p) - r < STAND_CLEAR) issues.push(`${s.tag} clear zone`);
  return issues;
}
function spotIssues(p, r, { plaza = false, edge = false, lane = true, solid = false, depth = 0 } = {}) {
  const issues = solid ? clearance(p, r) : [];
  if (lane) for (const l of LANES) if (segDist(p, l.from, l.to) < l.width / 2 + r + 0.12) issues.push('path');
  for (const h of HOUSES) {
    if (dist(p, h.house) < h.house.radius + r + 0.45) issues.push(`house ${h.slug}`);
    if (dist(p, h.board) < h.board.radius + r + 0.75) issues.push(`board ${h.slug}`);
    if (dist(p, standPoint(h.board)) < r + 0.6) issues.push(`board stand ${h.slug}`);
  }
  for (const s of SKILLS) {
    if (dist(p, s) < s.pad + r + 0.4) issues.push(`skill ${s.model}`);
    if (dist(p, standPoint(s)) < r + 0.45) issues.push(`skill stand ${s.model}`);
  }
  for (const q of Object.values(PLAZA)) {
    if (dist(p, q) < q.radius + r + (plaza ? 0.15 : 0.6)) issues.push(`plaza ${q.model}`);
    if (dist(p, standPoint(q)) < r + 0.5) issues.push(`plaza stand ${q.model}`);
  }
  if (dist(p, SPAWN) < r + (plaza ? 0.5 : 1.0)) issues.push('spawn');
  if (!plaza && len2(p) - r < PLAZA_RADIUS + 0.3) issues.push('plaza ring');
  const ld = landDepth(p);
  if (ld < (edge ? 0.05 : r * 0.7 + 0.1)) issues.push(`off land (${ld.toFixed(2)})`);
  if (depth && ld < depth) issues.push('too near the edge');
  for (const o of FP) if (dist(p, o) < o.r + r + 0.05) issues.push(`overlaps ${o.tag}`);
  return issues;
}
function spot(p, r, tag, opts = {}) {
  const issues = spotIssues(p, r, opts);
  if (issues.length) warn(`spot ${tag} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}): ${[...new Set(issues)].join(', ')}`);
  FP.push({ ...p, r, tag });
}

// ---------------------------------------------------------------- streams and ponds (cut into the island tops)
const CUTS = Object.fromEntries(ISLANDS.map((i) => [i.id, []]));
const STREAMS = [];
const MIST = [];
function waterfall(edge, dir, w, seed) {
  const r = rng(seed + 7);
  const yaw = yawAlong({ x: -dir.z, z: dir.x });
  const sheets = [
    [w + 0.06, -0.05, -2.6, 0.06],
    [w + 0.2, -2.45, -6.2, 0.2],
    [w + 0.38, -6.0, -10.6, 0.38],
    [w + 0.6, -10.4, -15.0, 0.58],
    [w + 0.85, -14.8, -18.4, 0.8],
  ];
  const parts = [`box(${f(w + 0.02)}, 0.3, 0.035, z0=-0.06) | rot(-58,0,0) | rot(0,0,${f(yaw)}) | move(${XY(add2(edge, dir, 0.02))},-0.02)`];
  for (const [ww, top, bot, off] of sheets) parts.push(`box(${f(ww)}, 0.045, ${f(top - bot)}, z0=${f(bot)})${TF(add2(edge, dir, off), yaw)}`);
  add('waterfalls', 'water_fall', `union([${parts.join(', ')}])`);
  for (let i = 0; i < 3; i++) MIST.push({ ...add2(add2(edge, dir, 0.9 + r() * 0.4), { x: -dir.z, z: dir.x }, (i - 1) * 0.7), h: -17.8 + r() * 0.4, s: 1.3 - i * 0.2 + r() * 0.2 });
}
/** pond (blob) and a stream from it to the island edge along direction dir; the water falls from there */
function stream(isl, pond, pr, dir, seed) {
  const r = rng(seed);
  const pondPts = blobPoly(pond, () => pr, 18, seed, pr * 0.12);
  let edge = pond;
  for (let s = pr * 0.6; s < 6; s += 0.02) {
    const q = add2(pond, dir, s);
    if (!inPoly(q, ISL[isl].poly)) {
      edge = q;
      break;
    }
  }
  const start = add2(pond, dir, pr * 0.7);
  const over = add2(edge, dir, 0.45);
  const w = 0.42;
  const n = { x: -dir.z, z: dir.x };
  const ch = [add2(start, n, w / 2 + 0.04), add2(over, n, w / 2 + 0.1), add2(over, n, -w / 2 - 0.1), add2(start, n, -w / 2 - 0.04)];
  CUTS[isl].push(`extrude2d(${poly2(pondPts)}, z0=-0.16, z1=0.3)`, `extrude2d(${poly2(ch)}, z0=-0.12, z1=0.3)`);
  add('ponds', 'water_pond', `extrude2d(${poly2(offsetPoly(pondPts, -0.02))}, z0=-0.07, z1=-0.045)`);
  add('ponds_bed', 'cliff_dark', `extrude2d(${poly2(offsetPoly(pondPts, 0.01))}, z0=-0.2, z1=-0.15)`);
  const tip = add2(edge, dir, 0.03);
  add('streams', 'water_stream', `extrude2d(${poly2([add2(start, n, w / 2), add2(tip, n, w / 2), add2(tip, n, -w / 2), add2(start, n, -w / 2)])}, z0=-0.075, z1=-0.05)`);
  add('streams_bed', 'cliff_dark', boxAB(start, add2(edge, dir, 0.02), w + 0.2, -0.16, -0.11));
  // stones round the pond and along the banks
  const stones = [];
  const K = Math.round((2 * Math.PI * pr) / 0.44);
  for (let i = 0; i < K; i++) {
    const q = add2(pond, polar(pr + 0.06, (i / K) * 360));
    if (segDist(q, start, edge) < w / 2 + 0.12) continue;
    stones.push(`icosphere(${f(0.11 + r() * 0.07)}, subdiv=0) | scale(1.3,1,0.6) | rot(0,0,${f(r() * 180)}) | move(${XY(q)},0.02)`);
  }
  const L = dist(start, edge);
  for (let x = 0.15; x < L - 0.15; x += 0.6)
    for (const sd of [-1, 1]) {
      const q = add2(add2(start, dir, x + (r() - 0.5) * 0.1), n, sd * (w / 2 + 0.1));
      stones.push(`icosphere(${f(0.09 + r() * 0.05)}, subdiv=0) | scale(1.3,1,0.6) | rot(0,0,${f(r() * 180)}) | move(${XY(q)},0.01)`);
    }
  add('pond_stones', 'stone', `union([${stones.join(', ')}])`);
  // collision: the pond and the stream (ground level, so "edge": the camera ignores them, the player slides)
  obst(pond, pr + 0.12, true);
  for (let x = 0.2; x < L + 0.1; x += 0.35) obst(add2(start, dir, x), w / 2 + 0.12, true);
  FP.push({ ...pond, r: pr + 0.15, tag: 'pond' });
  for (let x = 0; x < L; x += 0.4) FP.push({ ...add2(start, dir, x), r: w / 2 + 0.15, tag: 'stream' });
  const st = { isl, pond, pr, dir, n, edge, start, w };
  STREAMS.push(st);
  waterfall(edge, dir, w, seed);
  return st;
}
// ponds behind the houses, between the first two houses of the west and east islands
const POND_R = HOUSE_R + HOUSE_FP + 0.35;
const ST_W = stream('west', polar(POND_R, (G_A[0][0] + G_A[0][1]) / 2), 0.62, { x: -1, z: 0 }, 41); // due west: the wheel's axle runs north-south
stream('east', polar(POND_R, (G_A[2][0] + G_A[2][1]) / 2), 0.58, RAD((G_A[2][0] + G_A[2][1]) / 2), 43);
const ST_S = stream('spring', add2(SPRING_C, RAD(SPRING_A), 0.35), 0.56, RAD(SPRING_A - 18), 45);
{
  // water wheel by the west stream, its lower paddles dipping into the channel; anim_roll_y_ turns it about
  // SCULTA y (three.js z) through its pivot
  const s = ST_W;
  const c = add2(s.edge, s.dir, -0.75);
  const C = `${XY(c)},0.5`;
  const paddles = []; // eight radial boards: spoke and paddle in one
  for (let k = 0; k < 8; k++) paddles.push(`box(0.44, 0.28, 0.035) | move(0.325,0,0) | rot(0,${k * 45 + 22.5},0)`);
  RAW.push(
    `anim_roll_y_wheel = union([torus(0.58, 0.032, segs=12, rings=3) | rot(90,0,0) | move(0,-0.12,0) | ${MAT.wood_dark}, torus(0.58, 0.032, segs=12, rings=3) | rot(90,0,0) | move(0,0.12,0) | ${MAT.wood_dark}, union([${paddles.join(', ')}]) | ${MAT.wood}, cyl(0.1, 0.34, segs=8, axis=y) | ${MAT.wood_dark}, cyl(0.035, 0.62, segs=6, axis=y) | ${MAT.wood_dark}]) | smooth(angle=40) | move(${C}) | pivot((${C}))`,
  );
  for (const sd of [-1, 1]) {
    const q = add2(c, { x: 0, z: 1 }, sd * 0.34);
    add('wheel_frame', 'wood_dark', `box(0.09, 0.09, 0.62, z0=-0.1)${TF(q)}`);
    add('wheel_frame', 'wood', `box(0.16, 0.12, 0.07, z0=0.47)${TF(q)}`);
  }
  obst(c, 0.66);
  FP.push({ ...c, r: 0.66, tag: 'wheel' });
}

// ---------------------------------------------------------------- island tops, earth band, cliffs
const CLIFF_MATS = ['cliff', 'cliff_warm', 'cliff', 'cliff_dark', 'cliff_warm', 'cliff', 'cliff_warm'];
const vrand = rng(777);
ISLANDS.forEach((isl, ii) => {
  const top = isl.poly;
  const cuts = CUTS[isl.id].length ? ` | cut(union([${CUTS[isl.id].join(', ')}]))` : '';
  add(`top_${isl.id}`, 'grass', `extrude2d(${poly2(top)}, z0=-0.24, z1=0)${cuts}`);
  add(`band_${isl.id}`, 'earth', `extrude2d(${poly2(resample(offsetPoly(top, -0.07), 0.62))}, z0=-0.72, z1=-0.2)`);
  // cliff: a loft through shrinking, wobbling rings down to a point deep in the mist
  const big = perimeter(top) > 20;
  const ring = resample(offsetPoly(top, -0.13), big ? 0.9 : 0.55);
  const N = Math.min(84, ring.length);
  const base = resample(ring, perimeter(ring) / N).slice(0, N);
  const nrm = normals(base);
  const cen = centroid(base);
  const r = rng(100 + ii);
  const ph = [r() * 6.28, r() * 6.28];
  const D = isl.depth;
  // [z, shrink toward the centre, inward offset, ridge strength]; pairs of rings close together make the
  // rock strata (a lip, then a step in), the upper cliff in one stone tone and the long taper in another
  const secs = [
    [-0.6, 1.0, 0, 0.05],
    [-1.35, 1.0, -0.04, 0.2],
    [-1.6, 0.985, -0.32, 0.24],
    [-3.3, 0.965, -0.24, 0.34],
    [-3.6, 0.935, -0.55, 0.36],
    [-6.4, 0.85, -0.45, 0.46],
    [-6.8, 0.8, -0.8, 0.46],
    [-D * 0.5, 0.6, -0.6, 0.5],
    [-D * 0.68, 0.42, -0.45, 0.4],
    [-D * 0.86, 0.22, -0.25, 0.26],
    [-D, 0.04, 0, 0.04],
  ];
  const drift = { x: (r() - 0.5) * 1.4, z: (r() - 0.5) * 1.4 };
  const jit = base.map(() => r() - 0.5); // the same bumps all the way down: vertical buttresses
  const rings = secs.map(([z, k, off, rs], si) => {
    const c = add2(cen, drift, si / secs.length);
    const pts = base.map((q, i) => {
      const u = i / N;
      const ridge = 0.5 * Math.sin(2 * Math.PI * u * (big ? 9 : 4) + ph[0]) + 0.3 * Math.sin(2 * Math.PI * u * (big ? 17 : 7) + ph[1] + si * 0.3) + 0.45 * jit[i] + 0.15 * (r() - 0.5);
      return add2(lerp2(c, q, k), nrm[i], (off + rs * ridge) * Math.max(0.25, k));
    });
    return `(${f(z)}, ${poly2(pts)})`;
  });
  const [mUp, mLow] = [CLIFF_MATS[ii % CLIFF_MATS.length], ii % 2 ? 'cliff' : 'cliff_dark'];
  add(`cliff_${isl.id}`, mUp === mLow ? 'cliff_warm' : mUp, `loft([${rings.slice(0, 7).join(', ')}], segs=${N})`);
  const spurs = [];
  if (big)
    for (let k = 0; k < 2; k++) {
      // a hanging rock spike beside the main taper
      const q = lerp2(cen, base[Math.floor(((k + 0.25 + r() * 0.4) / 2) * N)], 0.55);
      const R0 = 1.1 + r() * 0.7;
      const z0 = -6.6;
      const Ls = 6 + r() * 6;
      const spr = (kk, z) => `(${f(z)}, ${poly2(Array.from({ length: 9 }, (_, j) => add2(q, polar(R0 * kk * (0.8 + r() * 0.35), j * 40))))})`;
      spurs.push(`loft([${spr(1, z0)}, ${spr(0.7, z0 - Ls * 0.4)}, ${spr(0.35, z0 - Ls * 0.75)}, ${spr(0.05, z0 - Ls)}], segs=9)`);
    }
  add(`cliff_${isl.id}_low`, mLow, spurs.length ? `union([loft([${rings.slice(6).join(', ')}], segs=${N}), ${spurs.join(', ')}])` : `loft([${rings.slice(6).join(', ')}], segs=${N})`);
  isl.base = base;
  // ledges: low-poly rock shelves with moss on top, stuck to the cliff a few metres down
  const nLedge = big ? 6 : 2;
  for (let k = 0; k < nLedge; k++) {
    const i = Math.floor(((k + r() * 0.6) / nLedge) * N);
    const z = -1.6 - r() * 4.5;
    const p = add2(lerp2(cen, base[i], z > -3.8 ? 0.96 : 0.88), nrm[i], 0.15);
    const yaw = yawAlong({ x: -nrm[i].z, z: nrm[i].x });
    const s = big ? 0.55 + r() * 0.35 : 0.4 + r() * 0.2;
    add('ledges', r() < 0.5 ? 'cliff_warm' : 'cliff', `icosphere(${f(s)}, subdiv=0) | scale(1.35,0.95,0.62) | rot(0,0,${f(r() * 40)})${TF(p, yaw, z)}`);
    add('ledges_moss', 'moss', `icosphere(${f(s * 0.85)}, subdiv=0) | scale(1.2,0.85,0.22)${TF(p, yaw, z + s * 0.4)}`);
  }
  // hanging roots and vines under the grass lip
  const lip = resample(top, big ? 2.2 : 1.4);
  const ln = normals(lip);
  lip.forEach((q, i) => {
    if (r() < 0.62) return;
    if (BRIDGES.some((b) => segDist(q, b.a, b.b) < b.half + 0.5)) return;
    if (STREAMS.some((s) => dist(q, s.edge) < 1.0)) return;
    const L = 0.7 + r() * 2.2;
    const a = add2(q, ln[i], -0.06);
    const pts = [P3(a, -0.15), P3(add2(a, ln[i], 0.12), -0.15 - L * 0.4), P3(add2(a, ln[i], 0.06 + r() * 0.1), -0.15 - L)];
    add('vines', r() < 0.72 ? 'leaf_vine' : 'trunk', `tube([${pts.join(', ')}], r=${f(0.022 + r() * 0.015)}, segs=6)`);
  });
});

// ---------------------------------------------------------------- rim collision (open where a bridge lands)
// Overlapping circles (r RIM_R, centres <= RIM_STEP apart) just outside the edge: the player's centre stays
// about RIM_IN inside it and slides along a smooth wall. A bridge opening removes every rim circle that would
// reach into the deck; the bridge's rail circles run on past both edges and close the gap.
const RIM_R = 0.6;
const RIM_OUT = 0.5; // circle centre outside the edge
const RIM_STEP = 0.55;
const RIM_IN = RIM_R + PLAYER_R - RIM_OUT;
for (const isl of ISLANDS) {
  const rim = resample(isl.poly, RIM_STEP);
  const nn = normals(rim);
  rim.forEach((q, i) => {
    const c = add2(q, nn[i], RIM_OUT);
    // by a bridge, shrink the circle so it never reaches a player on the deck (drop it when it gets too small)
    let rr = RIM_R;
    for (const b of BRIDGES) {
      const u = (c.x - b.e0.x) * b.d.x + (c.z - b.e0.z) * b.d.z;
      const v = Math.abs((c.x - b.e0.x) * b.n.x + (c.z - b.e0.z) * b.n.z);
      if (u > -RAIL_RUN && u < b.gap + RAIL_RUN) rr = Math.min(rr, v - (b.railOff - RAIL_R - PLAYER_R) - PLAYER_R - 0.02);
    }
    if (rr >= 0.15) obst(c, rr, true);
  });
}

// ---------------------------------------------------------------- paths, pads, plaza
/** pieces (t ranges) of segment a->b that lie on islands */
function onLand(a, b) {
  const out = [];
  const n = 300;
  let t0 = null;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const ins = !!islandAt(lerp2(a, b, t));
    if (ins && t0 === null) t0 = t;
    if ((!ins || i === n) && t0 !== null) {
      out.push([t0, ins ? t : (i - 1) / n]);
      t0 = null;
    }
  }
  return out;
}
const isOverStream = (p, m = 0) => STREAMS.some((s) => segDist(p, s.start, s.edge) < s.w / 2 + 0.15 + m || dist(p, s.pond) < s.pr + 0.15 + m);
function dirtStrip(a, b, w) {
  const L = dist(a, b);
  const d = unit(sub2(b, a));
  for (const [t0, t1] of onLand(a, b)) {
    const p0 = add2(a, d, t0 * L + (t0 > 0 ? 0.12 : 0));
    const p1 = add2(a, d, t1 * L - (t1 < 1 ? 0.12 : 0));
    if (dist(p0, p1) > 0.05) add('paths', 'dirt', boxAB(p0, p1, w, -0.03, 0.006));
  }
}
HOUSES.forEach((h, i) => {
  const p = HOUSE_PATHS[i];
  dirtStrip(add2(p.from, RAD(h.angle), -0.1), houseFront(h), p.width * 0.85);
  add('pads', 'dirt', `cyl(0.8, 0.036, segs=10, at=(${XY(h.board)},0), z0=-0.03)`);
  add('pads', 'dirt', `cyl(${f(h.house.radius + 0.3)}, 0.034, segs=12, at=(${XY(h.house)},0), z0=-0.028)`);
});
{
  const p = SKILL_PATH;
  dirtStrip(p.from, p.to, p.width * 0.9);
  add('pads', 'dirt', `cyl(${f(p.width * 0.55)}, 0.036, segs=14, at=(${XY(p.to)},0), z0=-0.03)`);
}
for (const s of SKILLS) {
  add('skill_pads', 'stone', `cyl(${f(s.pad)}, 0.09, segs=14, at=(${XY(s)},0), z0=-0.03) | bevel(top_rim, 0.03)`);
}
for (const l of LANES.filter((q) => q.extra)) dirtStrip(l.from, l.to, l.width * 0.8);
// plaza: round stone paving with a ring and spokes, a darker curb
add('plaza', 'stone', `cyl(${f(PLAZA_RADIUS + 0.05)}, 0.05, segs=48, z0=-0.03)`);
add('plaza_curb', 'stone_dark', `pipe(${f(PLAZA_RADIUS + 0.2)}, ${f(PLAZA_RADIUS + 0.02)}, 0.06, segs=36) | align_z0(-0.035)`);
add('plaza_ring', 'cliff_warm', `pipe(${f(PLAZA_RADIUS * 0.32)}, ${f(PLAZA_RADIUS * 0.32 - 0.14)}, 0.012, segs=28) | align_z0(0.016)`);
add('plaza_ring', 'cliff_warm', 'cyl(0.32, 0.012, segs=16, z0=0.016)');
{
  const sp = [];
  for (let k = 0; k < 12; k++) sp.push(boxAB(polar(PLAZA_RADIUS * 0.34, k * 30 + 15), polar(PLAZA_RADIUS - 0.08, k * 30 + 15), 0.035, 0.016, 0.026));
  sp.push(`pipe(${f(PLAZA_RADIUS * 0.6)}, ${f(PLAZA_RADIUS * 0.6 - 0.04)}, 0.01, segs=32) | align_z0(0.016)`);
  add('plaza_seams', 'stone_dark', `union([${sp.join(', ')}])`);
}

// ---------------------------------------------------------------- rope bridges
const brand = rng(4242);
const FLAG_MATS = ['leaf_flag_red', 'leaf_flag_yellow', 'leaf_flag_blue', 'leaf_flag_white', 'leaf_flag_green'];
/** sagging rope between two points, optionally with prayer flags hanging off it */
function rope(group, a, ha, b, hb, sag, r = 0.022, flags = 0) {
  const n = dist(a, b) > 2.5 ? 5 : 3;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(P3(lerp2(a, b, t), ha + (hb - ha) * t - sag * 4 * t * (1 - t)));
  }
  add(group, 'rope', `tube([${pts.join(', ')}], r=${f(r)}, segs=6)`);
  if (!flags) return;
  const yaw = yawAlong(unit(sub2(b, a)));
  const k = Math.max(2, Math.round(dist(a, b) / 0.42));
  for (let i = 1; i < k; i++) {
    const t = i / k;
    const z = ha + (hb - ha) * t - sag * 4 * t * (1 - t);
    add('flags', FLAG_MATS[(i + flags) % FLAG_MATS.length], `extrude2d([(-0.1,0),(0.1,0),(0.1,-0.2),(0,-0.26),(-0.1,-0.2)], z0=-0.006, z1=0.006) | rot(90,0,0) | rot(0,0,${f(yaw)}) | move(${XY(lerp2(a, b, t))},${f(z - 0.02)})`);
  }
}
const post = (group, p, h, yaw, r = 0.065) => {
  add(group, 'wood_dark', `box(${f(2 * r)}, ${f(2 * r)}, ${f(h)}, z0=-0.35)${TF(p, yaw)}`);
  add(group, 'wood', `cone(${f(r * 1.3)}, 0.01, 0.1, segs=4, z0=${f(h - 0.35)}) | rot(0,0,45)${TF(p, yaw)}`);
};
for (const br of BRIDGES) {
  const { a, b, d, n, len, half, railOff, wide } = br;
  const yaw = yawAlong(n);
  const planks = [];
  const step = 0.3;
  const k = Math.floor(len / step);
  const off = (len - k * step) / 2;
  for (let i = 0; i <= k; i++) {
    const q = add2(a, d, off + i * step);
    planks.push(`box(${f(2 * half + (brand() - 0.5) * 0.06)}, 0.25, 0.05, z0=-0.035) | rot(0,0,${f(yaw + (brand() - 0.5) * 3)}) | move(${XY(add2(q, n, (brand() - 0.5) * 0.04))},0)`);
  }
  add('bridge_planks', 'wood', `union([${planks.join(', ')}])`);
  for (const s of wide ? [-1, 0, 1] : [-1, 1]) add('bridge_beams', 'wood_dark', boxAB(add2(a, d, -0.05), add2(b, d, 0.05), 0.09, -0.15, -0.035, s * (half - 0.12)));
  // posts at both ends, a hand rope and a lower rope along each side, hangers down to the deck
  const ph = wide ? 1.3 : 1.12;
  const sag = len > 2 ? 0.12 : 0.06;
  for (const s of [-1, 1]) {
    const p0 = add2(a, n, s * (half + 0.1));
    const p1 = add2(b, n, s * (half + 0.1));
    post('bridge_posts', p0, ph + 0.35, yaw);
    post('bridge_posts', p1, ph + 0.35, yaw);
    rope('bridge_ropes', p0, ph - 0.06, p1, ph - 0.06, sag, 0.022, wide || br.lane.extra ? 1 + (s > 0 ? 2 : 0) : 0);
    if (wide) rope('bridge_ropes', p0, 0.5, p1, 0.5, sag * 0.7, 0.018);
    // hangers stop just under the hand rope (touching shapes would be cut into many more triangles)
    const hn = len > 2.4 ? Math.round(len / 0.75) : 1;
    const hang = [];
    for (let i = 1; i < hn; i++) {
      const t = i / hn;
      hang.push(`box(0.022, 0.022, ${f(ph - 0.06 - sag * 4 * t * (1 - t) - 0.035)}, z0=0)${TF(lerp2(p0, p1, t))}`);
    }
    if (hang.length) add('bridge_ropes', 'rope', `union([${hang.join(', ')}])`);
    // collision along this side, from land to land: outside the posts, so the player never scrapes them
    const c0 = add2(br.e0, d, -RAIL_RUN);
    const c1 = add2(br.e1, d, RAIL_RUN);
    const m = Math.ceil(dist(c0, c1) / 0.3);
    for (let i = 0; i <= m; i++) obst(add2(lerp2(c0, c1, i / m), n, s * railOff), RAIL_R, true);
  }
  br.postTop = ph;
}

// ---------------------------------------------------------------- props
/** stone lantern, 1.12 * s m tall: only a tall one (over ~0.9 m) gets a collision circle */
function lantern(p, s = 1, tag = 'lantern') {
  const tall = 1.12 * s > 0.92;
  spot(p, 0.24 * s, tag, { solid: tall });
  const a = placer(p, 15);
  a('lanterns', 'stone', `union([cyl(${f(0.21 * s)}, ${f(0.1 * s)}, segs=6, z0=0), cyl(${f(0.075 * s)}, ${f(0.46 * s)}, segs=6, z0=${f(0.09 * s)}), box(${f(0.36 * s)}, ${f(0.36 * s)}, ${f(0.06 * s)}, z0=${f(0.54 * s)})])`);
  a('lanterns', 'stone_dark', `union([cone(${f(0.33 * s)}, ${f(0.04 * s)}, ${f(0.2 * s)}, segs=6, z0=${f(0.84 * s)}), icosphere(${f(0.055 * s)}, subdiv=0) | move(0,0,${f(1.07 * s)})])`);
  a('lanterns', 'glow_lantern', `box(${f(0.22 * s)}, ${f(0.22 * s)}, ${f(0.25 * s)}, z0=${f(0.6 * s)})`);
  if (tall) obst(p, 0.24 * s);
}
/** tall wooden pole with a little paper lantern hanging from a bracket */
function flagPole(p, h, yaw) {
  spot(p, 0.15, 'flag pole', { solid: true });
  add('flag_poles', 'wood_dark', `cyl(0.05, ${f(h)}, segs=6, at=(${XY(p)},0), z0=0)`);
  add('flag_poles', 'wood', `cyl(0.08, 0.06, segs=6, at=(${XY(p)},0), z0=${f(h)})`);
  const a = placer(p, yaw);
  a('flag_poles', 'wood_dark', `box(0.34, 0.04, 0.04, at=(0.15,0,0), z0=${f(h - 0.25)})`);
  a('paper_lanterns', 'glow_lantern', `icosphere(0.11, subdiv=1) | scale(1,1,1.25) | move(0.28,0,${f(h - 0.48)})`);
  a('paper_lanterns_cap', 'wood_dark', `cyl(0.06, 0.04, segs=6, at=(0.28,0,0), z0=${f(h - 0.36)})`);
  obst(p, 0.15);
}

// --- trees: a few prototypes placed as instances (turned, scaled)
const TREES = { round: [], roundB: [], sakura: [], pine: [], pineTall: [] };
const treeR = (s) => Math.max(0.24, 0.3 * s);
function tree(kind, p, s = 1, opts = {}) {
  spot(p, treeR(s), `tree ${kind}`, { solid: true, ...opts });
  TREES[kind].push({ ...p, s, rz: Math.round(vrand() * 360) });
  obst(p, treeR(s));
}
const trunkLoft = (h, r0, r1, lean) => {
  const secs = [0, 0.55, 1].map((u) => {
    const r = r0 + (r1 - r0) * u;
    const cx = lean * u * u;
    const pts = [0, 60, 120, 180, 240, 300].map((a) => `(${f(cx + Math.cos(deg(a)) * r)},${f(Math.sin(deg(a)) * r)})`);
    return `(${f(h * u - 0.05)}, [${pts.join(',')}])`;
  });
  return `loft([${secs.join(', ')}], segs=8)`;
};
const canopy = (seed, cz, size, mats, flat = 0.82) => {
  const pr = rng(seed);
  const [main, dark, light] = mats.map((m) => MAT[m]);
  const lobes = [`icosphere(${f(0.56 * size)}, subdiv=1) | scale(1,1,${f(flat)}) | move(0,0,${f(cz)}) | ${main}`];
  for (let j = 0; j < 3; j++) {
    const a = 120 * j + pr() * 50;
    const rr = (0.36 + pr() * 0.08) * size;
    lobes.push(`icosphere(${f(rr)}, subdiv=1) | scale(1,1,${f(flat)}) | move(${f(Math.cos(deg(a)) * 0.42 * size)},${f(Math.sin(deg(a)) * 0.38 * size)},${f(cz + (pr() - 0.65) * 0.26 * size)}) | ${j === 1 ? dark : main}`);
  }
  lobes.push(`icosphere(${f(0.36 * size)}, subdiv=1) | scale(1,1,${f(flat + 0.05)}) | move(${f(0.06 * size)},${f(-0.05 * size)},${f(cz + 0.44 * size)}) | ${light}`);
  return `union([${lobes.join(', ')}]) | decimate(ratio=0.5) | smooth(angle=80)`;
};
const PROTOS = {
  round: [
    ['canopy', canopy(101, 1.75, 1.15, ['leaf_tree', 'leaf_tree_dark', 'leaf_tree_light'])],
    ['trunk', `${trunkLoft(1.45, 0.13, 0.07, 0.1)} | smooth(angle=70) | ${MAT.trunk}`],
  ],
  roundB: [
    ['canopy', canopy(117, 1.6, 1.0, ['leaf_tree_dark', 'leaf_tree', 'leaf_tree_light'], 0.9)],
    ['trunk', `${trunkLoft(1.3, 0.12, 0.065, -0.12)} | smooth(angle=70) | ${MAT.trunk}`],
  ],
  sakura: [
    ['canopy', canopy(203, 1.62, 1.12, ['leaf_sakura', 'leaf_sakura_dark', 'leaf_sakura_light'], 0.72)],
    ['trunk', `${trunkLoft(1.35, 0.12, 0.06, 0.16)} | smooth(angle=70) | ${MAT.trunk_sakura}`],
  ],
  pine: [
    ['canopy', `revolve([(0,0.5),(0.78,0.62),(0.42,1.05),(0.62,1.12),(0.3,1.6),(0.46,1.66),(0.04,2.45),(0,2.47)], segs=9) | smooth(angle=50) | ${MAT.leaf_pine}`],
    ['trunk', `cyl(0.09, 0.62, segs=6, z0=-0.05) | smooth(angle=60) | ${MAT.trunk}`],
  ],
  pineTall: [
    ['canopy', `revolve([(0,0.6),(0.72,0.72),(0.4,1.25),(0.6,1.32),(0.32,1.95),(0.48,2.02),(0.22,2.6),(0.34,2.66),(0.03,3.45),(0,3.47)], segs=9) | smooth(angle=50) | ${MAT.leaf_pine}`],
    ['trunk', `cyl(0.1, 0.75, segs=6, z0=-0.05) | smooth(angle=60) | ${MAT.trunk}`],
  ],
};
const ROCK_SOLID = 0.32; // rocks bigger than this (radius) block the player
const bush = (p, s) => {
  const r = rng(Math.round(Math.abs(p.x * 131 + p.z * 71) * 10));
  add('bushes', r() < 0.3 ? 'leaf_tree_dark' : 'leaf_bush', `icosphere(${f(0.34 * s)}, subdiv=1) | decimate(ratio=0.6) | scale(1.25,1.1,0.78) | move(0,0,${f(0.19 * s)}) | rot(0,0,${f(r() * 360)})${TF(p)}`);
  FP.push({ ...p, r: 0.35 * s, tag: 'bush' });
};
function rock(p, s) {
  const r = rng(Math.round(Math.abs(p.x * 17 + p.z * 29) * 100));
  add('rocks', r() < 0.5 ? 'cliff' : 'cliff_warm', `icosphere(${f(s)}, subdiv=0) | scale(1.25,1,0.75) | rot(${f(r() * 20)},0,${f(r() * 360)})${TF(p, 0, s * 0.3)}`);
  add('rocks_moss', 'moss', `icosphere(${f(s * 0.75)}, subdiv=0) | scale(1.2,1,0.3)${TF(p, 0, s * 0.85)}`);
  if (s > ROCK_SOLID) obst(p, s * 1.05);
  FP.push({ ...p, r: s * 1.1, tag: 'rock' });
}

// --- plaza island: an old tree and a sakura either side of the spawn, red pillars at the skill bridge
const OLD_TREE = polar(PLAZA_TREE_R, SKILL_A - TREE_OFF);
const SAKURA = polar(PLAZA_TREE_R - 0.1, SKILL_A + TREE_OFF);
const SKILL_BRIDGE = BRIDGES.find((b) => b.lane.to === SKILL_PATH.to);
{
  const p = OLD_TREE;
  spot(p, 0.48, 'old tree', { plaza: true, solid: true });
  const g = placer(p, 0);
  g('old_tree', 'trunk', 'loft([(-0.1, [(0.5,0),(0.25,0.42),(-0.25,0.45),(-0.52,0),(-0.24,-0.44),(0.27,-0.4)]), (0.5, [(0.3,0),(0.15,0.27),(-0.15,0.28),(-0.32,0),(-0.15,-0.27),(0.16,-0.26)]), (1.9, [(0.3,0.1),(0.17,0.34),(-0.12,0.32),(-0.24,0.08),(-0.1,-0.17),(0.18,-0.15)]), (2.9, [(0.42,0.25),(0.3,0.42),(0.08,0.4),(0,0.22),(0.12,0.06),(0.32,0.08)])], segs=12)');
  g('old_tree', 'trunk', 'union([cone(0.15, 0.06, 1.6, segs=6) | rot(0,46,25) | move(0.2,0.2,2.3), cone(0.13, 0.05, 1.4, segs=6) | rot(0,-44,-35) | move(0.1,0.15,2.4), cone(0.12, 0.05, 1.2, segs=6) | rot(40,0,0) | move(0.2,0.3,2.5)])');
  g('old_tree_rope', 'rope', 'pipe(0.36, 0.28, 0.08, segs=10) | align_z0(1.35)');
  for (const [a, m] of [
    [200, 'leaf_flag_white'],
    [250, 'leaf_flag_red'],
    [300, 'leaf_flag_white'],
  ])
    g('old_tree_cloth', m, `box(0.08, 0.012, 0.3, z0=1.05) | move(0.37,0,0) | rot(0,0,${a})`);
  const lobes = [];
  const pr = rng(909);
  for (const [z, rr, n, s, m] of [
    [3.25, 1.3, 6, 0.95, 'leaf_tree_dark'],
    [3.95, 0.9, 5, 0.82, 'leaf_tree'],
    [4.6, 0.4, 3, 0.66, 'leaf_tree_light'],
  ]) {
    const out = RAD(angleOf(OLD_TREE)); // the crown leans out, away from the spawn and the camera
    for (let k = 0; k < n; k++) {
      const a = (360 / n) * k + pr() * 30;
      lobes.push(`icosphere(${f(s * (0.9 + pr() * 0.2))}, subdiv=1) | scale(1.1,1.1,0.72) | move(${f(out.x * 0.45 + Math.cos(deg(a)) * rr)},${f(-out.z * 0.45 + Math.sin(deg(a)) * rr)},${f(z + (pr() - 0.5) * 0.3)}) | ${MAT[m]}`);
    }
  }
  RAW.push(`old_tree_canopy = union([${lobes.join(', ')}]) | decimate(ratio=0.5) | smooth(angle=80)${TF(p)}`);
  obst(p, 0.48);
  tree('sakura', SAKURA, 1.25, { plaza: true });
  // two red pillars at the head of the skill bridge, in line with its rails (no beam: the camera follows the
  // player through here), a signboard on the west pillar's outer side, paper lanterns hanging off the outer sides
  const SB = SKILL_BRIDGE;
  const gp = add2(SB.a, SB.d, -0.2);
  const side = { x: -SB.n.x, z: -SB.n.z }; // local +x of the gate (east when the bridge runs south)
  const gy = yawAlong(side);
  const pil = [-1, 1].map((sx) => add2(gp, side, sx * SB.railOff));
  pil.forEach((q, k) => {
    const sx = k ? 1 : -1;
    spot(q, 0.2, 'pillar', { plaza: true });
    add('pillars', 'roof_red', `cyl(0.11, 2.45, segs=8, at=(${XY(q)},0), z0=-0.05)`);
    add('pillars', 'stone', `cyl(0.19, 0.2, segs=8, at=(${XY(q)},0), z0=-0.03)`);
    add('pillars_cap', 'roof_teal', `cone(0.26, 0.02, 0.22, segs=4, z0=2.4) | rot(0,0,45)${TF(q)}`);
    const a = placer(q, gy + (sx < 0 ? 180 : 0));
    a('pillars', 'wood_dark', 'box(0.4, 0.05, 0.05, at=(0.2,0,0), z0=2.15)');
    a('paper_lanterns', 'glow_lantern', 'icosphere(0.12, subdiv=1) | scale(1,1,1.25) | move(0.34,0,1.88)');
    a('paper_lanterns_cap', 'wood_dark', 'cyl(0.065, 0.04, segs=6, at=(0.34,0,0), z0=2.02)');
    obst(q, 0.2, true); // part of the bridge rail line
  });
  const sg = placer(add2(pil[0], side, -0.5), gy);
  sg('skill_sign', 'wood_dark', 'union([box(0.82, 0.06, 0.3, z0=1.52), box(0.04, 0.04, 0.22, at=(-0.3,0,0), z0=1.8), box(0.04, 0.04, 0.22, at=(0.3,0,0), z0=1.8), box(0.92, 0.04, 0.04, at=(0.06,0,0), z0=2.0)])');
  sg('skill_sign', 'plaster', 'text3d("SKILLS", height=0.15, depth=0.02) | rot(90,0,0) | move(0,-0.03,1.59)');
  lantern(polar(PLAZA_RADIUS + 0.6, SKILL_A - 25), 0.8, 'plaza lantern');
  lantern(polar(PLAZA_RADIUS + 0.6, SKILL_A + 25), 0.8, 'plaza lantern');
  const near = (t) => (dist(pil[0], t) < dist(pil[1], t) ? pil[0] : pil[1]);
  rope('plaza_flags', near(OLD_TREE), 2.4, add2(OLD_TREE, unit(sub2(near(OLD_TREE), OLD_TREE)), 0.25), 2.75, 0.3, 0.014, 2);
  rope('plaza_flags', near(SAKURA), 2.4, add2(SAKURA, unit(sub2(near(SAKURA), SAKURA)), 0.2), 2.2, 0.26, 0.014, 4);
  bush(polar(PLAZA_RADIUS + 1.0, (G_A[0][1] + G_A[0][2]) / 2), 0.9);
  bush(polar(PLAZA_RADIUS + 1.0, (G_A[2][0] + G_A[2][1]) / 2), 0.85);
}

// --- house islands: a pole with a paper lantern either side of the middle board, prayer flags strung over it,
// stone lanterns flanking the middle house, trees behind the houses and in the gaps between them
const TREE_KINDS = {
  west: ['pineTall', 'round', 'sakura', 'roundB', 'pineTall'],
  north: ['sakura', 'pineTall', 'round', 'pineTall', 'roundB'],
  east: ['round', 'pineTall', 'sakura', 'roundB', 'round'],
  skills: ['round', 'sakura', 'pineTall', 'roundB', 'pine', 'sakura', 'pineTall', 'round'],
};
const PLACED = []; // trees, to keep them apart
/** plant a tree at the first candidate that keeps every clear zone; quiet when none fits */
function tryTree(kind, cands, s) {
  const r = treeR(s);
  for (const p of cands) {
    if (PLACED.some((q) => dist(p, q) < 2.2)) continue;
    if (spotIssues(p, r, { solid: true, depth: 0.9 }).length) continue;
    tree(kind, p, s);
    PLACED.push(p);
    return true;
  }
  return false;
}
const BACK_R = HOUSE_R + HOUSE_FP + 1.35;
const degAt = (m, r) => (m / r) * (180 / Math.PI);
let nTreeMiss = 0;
GROUPS.forEach((g, gi) => {
  const id = ['west', 'north', 'east'][gi];
  const mid = g[Math.floor(g.length / 2)];
  for (const d of [-15, 15]) flagPole(polar(BOARD_R, mid.angle + d), 2.85, yawAlong(RAD(mid.angle + d + 180)));
  rope('house_flags', polar(BOARD_R, mid.angle - 15), 2.72, polar(BOARD_R, mid.angle + 15), 2.72, 0.34, 0.013, mid.angle);
  for (const d of [-8.5, 8.5]) lantern(polar(HOUSE_R - HOUSE_FP - 0.2, mid.angle + d), 0.8, 'house lantern');
  const kinds = TREE_KINDS[id];
  let k = 0;
  g.forEach((h, i) => {
    const sgn = i % 2 ? 1 : -1;
    const offs = [8, -8, 11, -11, 0].map((o) => o * sgn * (degAt(2.1, BACK_R) / 8));
    const cands = offs.flatMap((o) => [polar(BACK_R, h.angle + o), polar(BACK_R - 0.3, h.angle + o)]);
    if (tryTree(kinds[k % kinds.length], cands, 1 + 0.08 * ((i + gi) % 3))) k++;
    else nTreeMiss++;
  });
  // the gaps between neighbouring houses that no islet or pond uses
  for (let i = 0; i + 1 < g.length; i++) {
    const m = (G_A[gi][i] + G_A[gi][i + 1]) / 2;
    const cands = [HOUSE_R + 1.2, HOUSE_R + 0.6, HOUSE_R + 1.8].map((r) => polar(r, m));
    if (tryTree(kinds[k % kinds.length], cands, 1.05)) k++;
  }
});

// --- skill island: trees round the far rim and the corners, low lanterns at the bridge landing
{
  const cands = []; // far rim first, each ring in a seeded shuffle
  const kr = rng(77);
  for (const r of [SKILL_OUT - 1.0, SKILL_OUT - 1.7, (SKILL_RMIN + SKILL_RMAX) / 2, SKILL_IN + 1.0]) {
    const ring = [];
    for (let a = B_ES0 - 360 + 2; a <= B_SW0 - 2; a += 3.5) ring.push(polar(r, a));
    for (let i = ring.length - 1; i > 0; i--) {
      const j = Math.floor(kr() * (i + 1));
      [ring[i], ring[j]] = [ring[j], ring[i]];
    }
    cands.push(...ring);
  }
  const kinds = TREE_KINDS.skills;
  for (let k = 0; k < 7; k++) if (!tryTree(kinds[k % kinds.length], cands, 0.95 + 0.1 * (k % 3))) break;
  lantern(polar(SKILL_IN + 0.75, SKILL_A - 22), 0.8, 'skill lantern');
  lantern(polar(SKILL_IN + 0.75, SKILL_A + 22), 0.8, 'skill lantern');
}

// --- lookout islet: a square pavilion with a teal roof and a bench looking out over the mist. Its open side
// faces the bridge, its posts keep the lane's clear zone, so it sits toward the islet's outer side.
const LOOKOUT_LANE = LANES.find((l) => l.extra === 'lookout');
const GZ_R = 1.0; // centre to post
const GZ_POST = 0.14;
const GZ_C = (() => {
  const need = LOOKOUT_LANE.width / 2 + LANE_CLEAR + GZ_POST + 0.03;
  const lat = GZ_R * Math.SQRT1_2;
  return polar(len2(LOOKOUT_LANE.to) + Math.sqrt(need * need - lat * lat) + lat, LOOKOUT_A);
})();
{
  const c = GZ_C;
  const gr = GZ_R;
  const inA = LOOKOUT_A + 180; // toward the bridge
  spot(c, 0.3, 'pavilion', { lane: false });
  if (len2(c) + gr + 0.2 > ISLET_OUT - 0.3) warn(`pavilion too near the islet's far edge (${(ISLET_OUT - len2(c) - gr).toFixed(2)} m)`);
  const sq = `rot(0,0,${f(-(inA + 45))})`; // square corners on the posts
  const g = placer(c, 0);
  g('gazebo', 'wood', `cyl(${f(gr + 0.32)}, 0.07, segs=4, z0=-0.05) | ${sq}`);
  const posts = [];
  for (const d of [45, -45, 135, -135]) {
    const q = polar(gr, inA + d);
    posts.push(`cyl(0.075, 2.05, segs=6, at=(${XY(q)},0), z0=0)`);
    spot(add2(c, q), GZ_POST, 'pavilion post', { lane: false, solid: true });
    obst(add2(c, q), GZ_POST);
  }
  g('gazebo', 'wood_dark', `union([${posts.join(', ')}])`);
  g('gazebo', 'wood_dark', `pipe(${f(gr + 0.12)}, ${f(gr - 0.08)}, 0.12, segs=4) | ${sq} | align_z0(1.95)`);
  g('gazebo_roof', 'roof_teal', `revolve([(0,2.95),(0.12,2.9),(0.8,2.42),(${f(gr + 0.62)},1.98),(${f(gr + 0.62)},1.91),(0.8,2.34),(0.12,2.8),(0,2.84)], segs=4) | ${sq}`);
  g('gazebo_roof', 'wood_dark', 'union([cyl(0.07, 0.25, segs=6, z0=2.9), icosphere(0.08, subdiv=0) | move(0,0,3.2)])');
  g('gazebo_light', 'glow_lantern', 'icosphere(0.12, subdiv=1) | scale(1,1,1.3) | move(0,0,1.72)');
  g('gazebo_light', 'rope', 'cyl(0.012, 0.25, segs=4, z0=1.85)');
  const out = RAD(LOOKOUT_A);
  const bq = add2(c, out, 0.45);
  const by = yawFace(out);
  const b = placer(bq, by);
  b('gazebo_bench', 'wood', 'union([box(1.0, 0.36, 0.05, z0=0.4), box(1.0, 0.05, 0.3, at=(0,0.17,0), z0=0.5)])');
  b('gazebo_bench', 'wood_dark', 'union([box(0.06, 0.34, 0.4, at=(0.42,0,0), z0=0), box(0.06, 0.34, 0.4, at=(-0.42,0,0), z0=0)])');
  for (const s of [-1, 1]) obst(local(bq, by, s * 0.3, 0), 0.26);
  FP.push({ ...c, r: gr + 0.3, tag: 'pavilion' });
}
// --- spring islet: pond and stream cut above; a low lantern and a small pine
{
  const cands = [];
  for (const rr of [1.0, 0.8, 1.15])
    for (const da of [100, 80, 120, -100, -80, -120, 60, -60]) cands.push(add2(SPRING_C, polar(rr, SPRING_A + da)));
  if (!tryTree('pine', cands, 0.75)) warn('no room for the spring pine');
  const lc = [];
  for (const da of [-95, -110, -80, 95, 110]) lc.push(add2(SPRING_C, polar(1.15, SPRING_A + da)));
  const lp = lc.find((p) => !spotIssues(p, 0.2, { depth: 0.4 }).length) || lc[0];
  lantern(lp, 0.8, 'spring lantern');
}

// --- rocks on the rims, bushes, flowers, grass tufts (scattered, seeded)
const srand = rng(9090);
const keepClear = (p, r) => {
  for (const l of LANES) if (segDist(p, l.from, l.to) < l.width / 2 + r + 0.05) return false;
  for (const h of HOUSES) if (dist(p, h.house) < 1.62 + r || dist(p, h.board) < 0.82 + r || dist(p, standPoint(h.board)) < 0.5 + r) return false;
  for (const s of SKILLS) if (dist(p, s) < s.pad + 0.15 + r || dist(p, standPoint(s)) < 0.5 + r) return false;
  for (const q of Object.values(PLAZA)) if (dist(p, q) < q.radius + 0.2 + r || dist(p, standPoint(q)) < 0.5 + r) return false;
  if (len2(p) < PLAZA_RADIUS + 0.25 + r || dist(p, SPAWN) < 0.7 + r) return false;
  if (isOverStream(p, r)) return false;
  if (BRIDGES.some((b) => segDist(p, b.a, b.b) < b.half + 0.15 + r)) return false;
  for (const o of FP) if (dist(p, o) < o.r + r) return false;
  if (r > ROCK_SOLID && clearance(p, r * 1.05).length) return false; // a rock the player bumps into
  return true;
};
const PERIM = ISLANDS.map((i) => perimeter(i.poly));
const PERIM_SUM = PERIM.reduce((a, b) => a + b, 0);
/** an island picked with odds by its rim length */
function pickIsland() {
  let x = srand() * PERIM_SUM;
  for (let i = 0; i < ISLANDS.length; i++) if ((x -= PERIM[i]) <= 0) return ISLANDS[i];
  return ISLANDS[ISLANDS.length - 1];
}
function scatter(count, rMin, rMax, edgeMin, edgeMax, place, tries = 8000) {
  let n = 0;
  for (let k = 0; k < tries && n < count; k++) {
    const isl = pickIsland();
    const p = isl.poly[Math.floor(srand() * isl.poly.length)];
    const q = add2(add2(p, unit(sub2(isl.cen, p)), edgeMin + srand() * (edgeMax - edgeMin)), { x: srand() - 0.5, z: srand() - 0.5 }, 0.6);
    const r = rMin + srand() * (rMax - rMin);
    const ld = landDepth(q);
    if (ld < edgeMin * 0.6 || ld > edgeMax + 0.4) continue;
    if (!keepClear(q, r)) continue;
    place(q, r);
    n++;
  }
  return n;
}
const nRocks = scatter(32, 0.16, 0.44, 0.25, 0.8, (q, r) => rock(q, r));
const nBush = scatter(24, 0.26, 0.37, 0.35, 1.5, (q, r) => bush(q, r / 0.35));
const flowers = { leaf_flower_pink: [], leaf_flower_yellow: [], leaf_flower_white: [] };
const fm = Object.keys(flowers);
const nFlow = scatter(44, 0.12, 0.12, 0.3, 4.0, (q) => {
  const m = fm[Math.floor(srand() * 3)];
  for (let i = 0; i < 2; i++) flowers[m].push(`box(0.065, 0.065, 0.04) | rot(0,0,45) | move(${XY(add2(q, polar(0.06 + srand() * 0.1, srand() * 360)))},${f(0.09 + srand() * 0.06)})`);
  add('flower_stems', 'leaf_grass', `cone(0.07, 0, 0.14, segs=3) | rot(0,0,${f(srand() * 120)})${TF(q)}`);
  FP.push({ ...q, r: 0.12, tag: 'flowers' });
});
for (const [m, list] of Object.entries(flowers)) if (list.length) add('flowers', m, `union([${list.join(', ')}])`);
const tufts = [];
const nTuft = scatter(120, 0.1, 0.1, 0.22, 5.5, (q) => {
  tufts.push(`union([cone(0.05, 0, 0.24, segs=3) | rot(12,0,0), cone(0.045, 0, 0.19, segs=3) | rot(-14,8,0) | move(0.11,0.05,0)]) | rot(0,0,${f(srand() * 360)})${TF(q)}`);
  FP.push({ ...q, r: 0.08, tag: 'tuft' });
});
for (let i = 0; i < tufts.length; i += 60) add(`tufts${i ? `_${i / 60}` : ''}`, 'leaf_grass', `union([${tufts.slice(i, i + 60).join(', ')}])`);
// lighter grass patches
for (const isl of ISLANDS) {
  if (perimeter(isl.poly) < 12) continue;
  const r = rng(isl.id.length * 97 + isl.poly.length);
  const A = Math.abs(area(isl.poly));
  const span = Math.sqrt(A) * 0.75;
  const big = A > 60;
  for (let k = 0; k < (big ? 9 : 2); k++) {
    const p = add2(isl.cen, { x: (r() - 0.5) * span, z: (r() - 0.5) * span });
    if (!inPoly(p, isl.poly) || edgeDist(p, isl.poly) < 1.5 || isOverStream(p, 0.9) || len2(p) < PLAZA_RADIUS + 1.2) continue;
    const pr = big ? 0.9 + r() * 0.8 : 0.6 + r() * 0.3;
    add('grass_patches', 'grass_light', `extrude2d(${poly2(blobPoly(p, () => pr, 11, 500 + k, pr * 0.28).filter((_, i) => i % 3 === 0))}, z0=-0.01, z1=0.003)`);
  }
}

// ---------------------------------------------------------------- backdrop: distant islands, peaks, cloud sea
const brng = rng(2024);
const FAR = [];
for (let k = 0; k < 9000 && FAR.length < 11; k++) {
  const r = ISLET_OUT + 12 + 55 * Math.sqrt(brng()); // from just past the islets out into the fog
  const p = polar(r, brng() * 360);
  const R = 1.6 + (r / 80) * 5 * (0.6 + brng() * 0.6);
  if (FAR.some((o) => dist(o, p) < o.R + R + 6)) continue;
  FAR.push({ ...p, r, R, top: -7 + brng() * 13 + (r > 50 ? 3 : 0) });
}
FAR.forEach((o, i) => {
  const r = rng(3000 + i);
  const top = blobPoly(o, () => o.R, 14, 3000 + i, o.R * 0.12);
  const ring14 = resample(top, perimeter(top) / 12).slice(0, 12);
  add('far_tops', 'far_grass', `extrude2d(${poly2(ring14)}, z0=${f(o.top - 0.35)}, z1=${f(o.top)})`);
  const cen = centroid(top);
  const secs = [
    [o.top - 0.3, 0.98],
    [o.top - o.R * 0.7, 0.8],
    [o.top - o.R * 1.8, 0.5],
    [o.top - o.R * 3.2, 0.2],
    [o.top - o.R * 4.6, 0.03],
  ].map(([z, k]) => `(${f(z)}, ${poly2(ring14.map((q) => add2(lerp2(cen, q, k), { x: (r() - 0.5) * o.R * 0.12 * k, z: (r() - 0.5) * o.R * 0.12 * k })))})`);
  add('far_cliffs', i % 3 ? 'far_cliff' : 'cliff_warm', `loft([${secs.join(', ')}], segs=12)`);
  const nt = Math.round(1 + o.R * 0.55);
  const pines = [];
  const rounds = [];
  for (let t = 0; t < nt; t++) {
    const q = add2(o, polar(o.R * 0.65 * Math.sqrt(r()), r() * 360));
    const s = 0.7 + r() * 0.7;
    if (r() < 0.5) pines.push(`cone(${f(0.6 * s)}, 0, ${f(2.2 * s)}, segs=6, z0=${f(o.top + 0.3 * s)}) | move(${XY(q)},0)`);
    else rounds.push(`icosphere(${f(0.75 * s)}, subdiv=0) | scale(1,1,0.85) | move(${XY(q)},${f(o.top + 1.0 * s)})`);
  }
  if (pines.length) add('far_trees', 'far_tree', `union([${pines.join(', ')}])`);
  if (rounds.length) add('far_trees', i % 4 === 1 ? 'far_sakura' : 'leaf_tree_dark', `union([${rounds.join(', ')}])`);
  if (i % 5 === 2) {
    const d = unit(o);
    const e = add2(o, d, -o.R * 0.98);
    add('far_falls', 'water_fall', `box(${f(o.R * 0.18)}, 0.08, ${f(o.top + 18)}, z0=-18)${TF(add2(e, d, -0.4), yawAlong({ x: -d.z, z: d.x }))}`);
  }
});
const PEAKS = [
  [84, 205, 22, 16],
  [104, 236, 32, 22],
  [78, 265, 18, 13],
  [98, 292, 27, 19],
  [116, 324, 35, 25],
  [90, 22, 20, 15],
  [110, 150, 26, 20],
  [118, 62, 22, 18],
];
PEAKS.forEach(([r, a, h, w], i) => {
  const pr = rng(6000 + i);
  const c = polar(r, a);
  const J = Array.from({ length: 9 }, (_, j) => ({ k: 0.75 + pr() * 0.5, a: j * 40 + pr() * 16 }));
  const top = add2(c, { x: (pr() - 0.5) * w * 0.3, z: (pr() - 0.5) * w * 0.3 });
  const ring = (k, z, t = 0, grow = 1) => `(${f(z)}, ${poly2(J.map((q) => add2(lerp2(c, top, t), polar(w * k * q.k * grow, q.a))))})`;
  const H = h + 22;
  add('peaks', i % 2 ? 'mountain' : 'mountain_dark', `loft([${ring(1, -22)}, ${ring(0.62, -22 + H * 0.4, 0.4)}, ${ring(0.3, -22 + H * 0.75, 0.75)}, ${ring(0.15, -22 + H * 0.92, 0.92)}, ${ring(0.05, h, 1)}], segs=9)`);
  add('peaks_snow', 'snow', `loft([${ring(0.24, -22 + H * 0.8, 0.8, 1.04)}, ${ring(0.15, -22 + H * 0.92, 0.92, 1.1)}, ${ring(0.055, h + 0.25, 1, 1.15)}], segs=9)`);
  if (i % 2 === 0) {
    // a lower shoulder peak beside it
    const c2 = add2(c, polar(w * 0.8, a + 90 + pr() * 40));
    const J2 = Array.from({ length: 7 }, (_, j) => ({ k: 0.75 + pr() * 0.5, a: j * 51 }));
    const r2 = (k, z) => `(${f(z)}, ${poly2(J2.map((q) => add2(c2, polar(w * 0.6 * k * q.k, q.a))))})`;
    add('peaks', 'mountain', `loft([${r2(1, -22)}, ${r2(0.55, -22 + H * 0.35)}, ${r2(0.03, h * 0.45)}], segs=7)`);
  }
});
add('cloud_sea', 'mist_sea', `cyl(${f(Math.round(ISLET_OUT * 8))}, 0.06, segs=48, z0=-18)`);
{
  const mr = rng(5151);
  for (const isl of ISLANDS) {
    const n = perimeter(isl.poly) > 20 ? 3 : 2;
    for (let k = 0; k < n; k++) {
      const q = isl.base[Math.floor(mr() * isl.base.length)];
      MIST.push({ ...add2(lerp2(isl.cen, q, 0.7), unit(sub2(q, isl.cen)), 0.6), h: -9 - mr() * 7, s: 1.4 + mr() * 1.2 });
    }
  }
  for (const o of FAR) MIST.push({ ...o, h: o.top - o.R * 2.4, s: o.R * 0.8, far: true });
  const puffs = MIST.map((m) => `icosphere(${f(m.s)}, subdiv=0) | scale(1.6,1.2,0.45) | rot(0,0,${f(mr() * 180)}) | move(${XY(m)},${f(m.h)})`);
  add('mist_puffs', 'mist_puff', `union([${puffs.join(', ')}])`);
}

// ---------------------------------------------------------------- write the SCULTA script
const L = [];
L.push('# Misty floating cliff islands: generated by scripts/gen-village.mjs from src/village/layout.js. Do not edit by hand.');
L.push('# SCULTA is Z-up; a three.js ground point (x, z) is SCULTA (x, -z). Walk surface at z = 0.');
const smoothFor = (mat) =>
  /^glow/.test(mat)
    ? 'smooth(angle=100)'
    : /^leaf_flag|^water_/.test(mat)
      ? 'flat()'
      : /^leaf_|^mist/.test(mat)
        ? 'smooth(angle=80)'
        : mat === 'rope'
          ? 'smooth(angle=70)'
          : 'smooth(angle=32)';
for (const [name, { mat, items }] of PARTS) L.push(`${name} = union([\n  ${items.join(',\n  ')}\n]) | ${smoothFor(mat)} | ${MAT[mat]}`);
L.push(...RAW);
for (const [kind, list] of Object.entries(TREES)) {
  if (!list.length) continue;
  for (const [sfx, expr] of PROTOS[kind]) {
    L.push(`_tree_${kind}_${sfx} = ${expr}`);
    const at = list.map((t) => `(${XY(t)},0)`).join(', ');
    const rot = list.map((t) => `(0,0,${t.rz})`).join(', ');
    const sc = list.map((t) => `(${f(t.s)},${f(t.s)},${f(t.s)})`).join(', ');
    L.push(`inst(_tree_${kind}_${sfx}, at=[${at}], rot=[${rot}], scale=[${sc}], name="trees_${kind}_${sfx}")`);
  }
}
L.push('');
writeFileSync(join(root, 'sculta/village.sculta'), L.join('\n'));

const r3 = (n) => +n.toFixed(3);
const obstacles = OB.map((o) => ({ x: r3(o.x), z: r3(o.z), r: r3(o.r), ...(o.edge ? { edge: 1 } : {}) }));
writeFileSync(join(root, 'src/village/trees.json'), `{ "obstacles": [\n${obstacles.map((o) => `  ${JSON.stringify(o)}`).join(',\n')}\n] }\n`);

// ---------------------------------------------------------------- self-checks
// 1. nothing listed as an obstacle may sit on a path or bridge lane
for (const o of obstacles)
  for (const p of LANES) {
    const d = segDist(o, p.from, p.to);
    if (d < p.width / 2 + o.r - 1e-6) warn('obstacle on path', o, d.toFixed(2));
  }
// 2. the player (r 0.32) fits along every lane, and every lane is over land or a bridge deck
const layoutObs = [
  ...HOUSES.map((h) => ({ x: h.house.x, z: h.house.z, r: h.house.radius })),
  ...HOUSES.map((h) => ({ x: h.board.x, z: h.board.z, r: h.board.radius })),
  ...Object.values(PLAZA).map((p) => ({ x: p.x, z: p.z, r: p.radius })),
  ...SKILLS.map((s) => ({ x: s.x, z: s.z, r: s.radius })),
];
//    (its centre anywhere across the lane's width, not just on the centre line)
for (const { from: a, to: b, width } of LANES) {
  const n = Math.ceil(dist(a, b) / 0.1);
  const nn = { x: -(b.z - a.z) / dist(a, b), z: (b.x - a.x) / dist(a, b) };
  for (const off of [-width / 2, 0, width / 2]) {
    for (let i = 0; i <= n; i++) {
      const q = add2(lerp2(a, b, i / n), nn, off);
      if (dist(q, b) < 0.6) continue; // a path ends at its board
      const hit = obstacles.find((o) => dist(q, o) < o.r + PLAYER_R);
      if (hit) {
        warn('lane blocked', { x: r3(q.x), z: r3(q.z), off }, hit);
        break;
      }
      if (landDepth(q) < 0.1) {
        warn('lane over the void', { x: r3(q.x), z: r3(q.z), off });
        break;
      }
    }
  }
}
// 4. clear zones: how close a solid (non-edge) obstacle comes to a lane's side and to a place the player
//    stands; how far apart the islands are
const solids = obstacles.filter((o) => !o.edge);
let laneClear = { d: Infinity };
for (const o of solids)
  for (const l of LANES) {
    const d = segDist(o, l.from, l.to) - o.r;
    if (d < laneClear.d) laneClear = { d, o, l };
  }
let standClear = { d: Infinity };
for (const o of solids)
  for (const st of STANDS) {
    const d = dist(o, st.p) - o.r;
    if (d < standClear.d) standClear = { d, o, tag: st.tag };
  }
if (laneClear.d - laneClear.l.width / 2 < LANE_CLEAR - 1e-3) warn(`solid ${JSON.stringify(laneClear.o)} only ${(laneClear.d - laneClear.l.width / 2).toFixed(2)} m off a lane side`);
if (standClear.d < STAND_CLEAR - 1e-3) warn(`solid ${JSON.stringify(standClear.o)} only ${standClear.d.toFixed(2)} m from ${standClear.tag}`);
let layoutLane = Infinity; // for information: the layout's own items (houses, boards, skills, plaza props)
for (const o of layoutObs)
  for (const l of LANES) {
    const d = segDist(o, l.from, l.to) - o.r - l.width / 2;
    if (d > -0.01 && dist(o, l.to) > o.r + 0.05) layoutLane = Math.min(layoutLane, d);
  }
const gaps = [];
for (let i = 0; i < ISLANDS.length; i++)
  for (let j = i + 1; j < ISLANDS.length; j++) {
    const g = polyGap(ISLANDS[i].poly, ISLANDS[j].poly);
    if (g < 5) gaps.push(`${ISLANDS[i].id}-${ISLANDS[j].id} ${g.toFixed(2)}`);
    if (g < 1.8) warn(`islands ${ISLANDS[i].id} and ${ISLANDS[j].id} only ${g.toFixed(2)} m apart`);
  }
console.log(
  `lane clearance (centre line to nearest solid): ${laneClear.d.toFixed(2)} m, i.e. ${(laneClear.d - laneClear.l.width / 2).toFixed(2)} m off the lane side (want >= ${LANE_CLEAR}); stand clearance ${standClear.d.toFixed(2)} m (${standClear.tag}; want >= ${STAND_CLEAR}); layout items off lane sides >= ${layoutLane.toFixed(2)} m`,
);
console.log(`island gaps: ${gaps.join(', ')}`);
console.log(
  `bridges: ${BRIDGES.map((b) => `${b.lane.extra || angleOf(b.lane.to).toFixed(0)} gap ${b.gap.toFixed(2)} deck ${(2 * b.half).toFixed(1)}x${b.len.toFixed(1)}`).join('; ')}`,
);
const ext = (id) => {
  const rs = ISL[id].poly.map(len2);
  return `${Math.min(...rs).toFixed(1)}..${Math.max(...rs).toFixed(1)}`;
};
console.log(`island radii: plaza ${ext('plaza')}, west ${ext('west')}, north ${ext('north')}, east ${ext('east')}, skills ${ext('skills')}, lookout ${ext('lookout')}, spring ${ext('spring')}`);
// 3. flood fill from the spawn with the renderer's collision model (obstacles + layout items + walk circle):
//    every place the player needs must be reached, and nothing reached may hang over the void.
{
  const all = [...obstacles, ...layoutObs];
  const S = 0.1;
  const N = Math.ceil((WALK_R * 2) / S) + 3;
  const cx = (i) => (i - 1) * S - WALK_R;
  const idx = (x, z) => Math.round((z + WALK_R) / S + 1) * N + Math.round((x + WALK_R) / S + 1);
  const G = 1.0;
  const GN = Math.ceil((WALK_R * 2 + 4) / G);
  const grid = Array.from({ length: GN * GN }, () => []);
  for (const o of all) {
    const reach = o.r + PLAYER_R;
    for (let gx = Math.floor((o.x - reach + WALK_R + 2) / G); gx <= Math.floor((o.x + reach + WALK_R + 2) / G); gx++)
      for (let gz = Math.floor((o.z - reach + WALK_R + 2) / G); gz <= Math.floor((o.z + reach + WALK_R + 2) / G); gz++)
        if (gx >= 0 && gz >= 0 && gx < GN && gz < GN) grid[gz * GN + gx].push(o);
  }
  const free = new Uint8Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = cx(i);
      const z = cx(j);
      if (Math.hypot(x, z) > WALK_R) continue;
      const cell = grid[Math.floor((z + WALK_R + 2) / G) * GN + Math.floor((x + WALK_R + 2) / G)];
      if (cell.some((o) => Math.hypot(x - o.x, z - o.z) < o.r + PLAYER_R - 0.03)) continue;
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
  if (process.env.MAP) {
    // debug: MAP=x0,z0,x1,z1 prints reached (o), free (.), blocked (#) cells; blank/, = over the void
    const [x0, z0, x1, z1] = process.env.MAP.split(',').map(Number);
    for (let z = z0; z <= z1 + 1e-6; z += 0.1) {
      let line = '';
      for (let x = x0; x <= x1 + 1e-6; x += 0.1) {
        const k = idx(x, z);
        const ld = landDepth({ x, z });
        line += seen[k] ? 'o' : free[k] ? (ld > 0 ? '.' : ',') : ld > 0 ? '#' : ' ';
      }
      console.log(line);
    }
  }
  let nSeen = 0;
  let nVoid = 0;
  let minDepth = Infinity;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      if (!seen[j * N + i]) continue;
      nSeen++;
      const p = { x: cx(i), z: cx(j) };
      const ld = landDepth(p);
      minDepth = Math.min(minDepth, ld);
      if (ld < 0.12) {
        if (nVoid < 6) console.warn(`reachable near the void: (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) depth ${ld.toFixed(2)}`);
        nVoid++;
      }
    }
  if (nVoid) warn(`${nVoid} reachable cells within 0.12 m of an edge (the player would hang over the void)`);
  const reached = (p, rad = 0) => {
    for (let j = Math.round((p.z - rad - 0.1 + WALK_R) / S + 1); j <= Math.round((p.z + rad + 0.1 + WALK_R) / S + 1); j++)
      for (let i = Math.round((p.x - rad - 0.1 + WALK_R) / S + 1); i <= Math.round((p.x + rad + 0.1 + WALK_R) / S + 1); i++)
        if (seen[j * N + i] && Math.hypot(cx(i) - p.x, cx(j) - p.z) <= rad + 0.07) return true;
    return false;
  };
  const targets = [
    ...HOUSES.map((h) => [`board ${h.slug}`, standPoint(h.board), 0]),
    ...HOUSES.map((h) => [`house front ${h.slug}`, houseFront(h), 0.75]),
    ...SKILLS.map((s) => [s.model, standPoint(s), 0]),
    ...Object.values(PLAZA).map((p) => [p.model, standPoint(p), 0]),
    ['lookout', LOOKOUT_LANE.to, 0.2],
    ['pavilion', add2(GZ_C, RAD(LOOKOUT_A), -0.3), 0.3],
    ['spring pond', add2(ST_S.pond, RAD(SPRING_A + 180), ST_S.pr + 0.45), 0.25],
    ['wheel', add2(add2(ST_W.edge, ST_W.dir, -1.2), { x: 0, z: 1 }, 1.0), 0.4],
  ];
  for (const [name, p, rad] of targets) if (!reached(p, rad)) warn(`unreachable: ${name} (${p.x.toFixed(2)}, ${p.z.toFixed(2)})${free[idx(p.x, p.z)] ? '' : ' [blocked]'}`);
  console.log(`reachability: ${nSeen} cells reached, closest to an edge ${minDepth.toFixed(2)} m`);
}
console.log(
  `islands: ${ISLANDS.length}, bridges ${BRIDGES.length}, ${Object.values(TREES).reduce((s, l) => s + l.length, 0)} trees, ${nRocks} rocks, ${nBush} bushes, ${nFlow} flower clusters, ${nTuft} tufts, ${FAR.length} far islands, ${PARTS.size + RAW.length} parts, ${obstacles.length} obstacles (${obstacles.filter((o) => o.edge).length} edge, ${solids.length} solid), ${nTreeMiss} tree spots skipped, ${bad} problems`,
);

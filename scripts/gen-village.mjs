// Generates the island ground model (sculta/village.sculta) and its collision data (src/village/trees.json:
// obstacle circles and the walkable height field) from src/village/layout.js.
//   node scripts/gen-village.mjs     (writes a top-down review map to /tmp/isl/plan.png;
//                                     BUILD=1 also evaluates the model and packs public/models/village.glb)
// three.js space: x east, z south, y up. SCULTA is Z-up and its GLB export maps SCULTA (x, y, z) to three.js
// (x, z, -y), so a three.js ground point (x, z) at height h is SCULTA (x, -z, h).
//
// One hand-made floating cliff island (sculta/CLIFF-STYLE.md) in four flat terraces (layout TIERS), joined by
// stone stairs set into notches in the terrace walls. Walls are layered strata under an overhanging grass lip,
// with moss, roots and little planted ledges; the underside tapers into the cloud sea. The spring's stream is
// cut into each terrace top and drops down every wall as a small cascade, into the pond, then off the east
// edge. Props are placed by hand in small stories (the arrival gate and the lookout, meadow cottages with a
// laundry line and a vegetable plot, the workshop yard, the square under the old tree, ledge gardens, the
// crown watchtower); trees stand in groves (a big one with smaller ones round it) with open meadows between.
// The script exits 1 when a self-check fails: reachability from the spawn, lane clearance, item heights,
// placement, budget.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import {
  DECOR_SPOTS,
  GROUND_RADIUS,
  HOUSES,
  ISLAND_OUTLINE,
  PATHS,
  PLAZA,
  PLAZA_CENTER,
  PLAZA_RADIUS,
  SKILLS,
  SPAWN,
  STAIRS,
  TIER_SHAPES,
  TIERS,
  WATER,
} from '../src/village/layout.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLAYER_R = 0.32;
const STEP_UP = 0.42;
let bad = 0;
const fail = (...a) => {
  bad++;
  console.error('FAIL', ...a);
};

// ---------------------------------------------------------------- maths helpers
const f = (n) => (Math.abs(n) < 5e-4 ? '0' : n.toFixed(3).replace(/\.?0+$/, ''));
const deg = (d) => (d * Math.PI) / 180;
const polar = (r, a) => ({ x: Math.cos(deg(a)) * r, z: Math.sin(deg(a)) * r });
const add2 = (p, v, k = 1) => ({ x: p.x + v.x * k, z: p.z + v.z * k });
const sub2 = (a, b) => ({ x: a.x - b.x, z: a.z - b.z });
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const len2 = (v) => Math.hypot(v.x, v.z);
const unit = (v) => {
  const l = len2(v) || 1;
  return { x: v.x / l, z: v.z / l };
};
const perp = (d) => ({ x: -d.z, z: d.x });
const lerp2 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function segDist(p, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}
const lineDist = (p, pts) => {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, segDist(p, pts[i], pts[i + 1]));
  return d;
};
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
/** SCULTA yaw (deg) of a layout item whose three.js rotation.y is ry (its front, local -y, faces (sin ry, cos ry)) */
const yawRy = (ry) => (ry * 180) / Math.PI;
const XY = (p) => `${f(p.x)},${f(-p.z)}`;
/** placement tail: turn about the vertical axis, then move to three.js ground point p at height z */
const TF = (p, yaw = 0, z = 0) => `${Math.abs(yaw) > 1e-3 ? ` | rot(0,0,${f(yaw)})` : ''} | move(${XY(p)},${f(z)})`;
const poly2 = (pts) => `[${pts.map((p) => `(${XY(p)})`).join(',')}]`;
const P3 = (p, h) => `(${XY(p)},${f(h)})`;
/** box from a to b (three.js points) of width w between heights z0..z1, shifted sideways by off */
const boxAB = (a, b, w, z0, z1, off = 0) => {
  const d = unit(sub2(b, a));
  const c = add2(lerp2(a, b, 0.5), perp(d), off);
  return `box(${f(dist(a, b))}, ${f(w)}, ${f(z1 - z0)}, z0=${f(z0)})${TF(c, yawAlong(d))}`;
};
/** world point of a prop-local offset: lx along the prop's local +x, ly toward its front (local -y) */
const local = (p, yaw, lx, ly) => {
  const c = Math.cos(deg(yaw));
  const s = Math.sin(deg(yaw));
  const X = lx * c + ly * s;
  const Y = lx * s - ly * c;
  return { x: p.x + X, z: p.z - Y };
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
/** signed distance to an outline: positive inside */
const sdPoly = (p, poly) => (inPoly(p, poly) ? 1 : -1) * edgeDist(p, poly);
function normals(poly) {
  const sgn = area(poly) > 0 ? 1 : -1;
  return poly.map((_, i) => {
    const a = poly[(i + poly.length - 1) % poly.length];
    const b = poly[(i + 1) % poly.length];
    const d = unit(sub2(b, a));
    return { x: d.z * sgn, z: -d.x * sgn };
  });
}
/** offset outward by d (a number or a function of the vertex index) */
const offsetPoly = (poly, d) => {
  const n = normals(poly);
  return poly.map((p, i) => add2(p, n[i], typeof d === 'function' ? d(i) : d));
};
/** does a closed outline cross itself? */
function selfCrosses(poly) {
  const n = poly.length;
  const cr = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (cr(a, b, c) * cr(a, b, d) < 0 && cr(c, d, a) * cr(c, d, b) < 0) return true;
    }
  }
  return false;
}
const perimeter = (poly) => poly.reduce((s, p, i) => s + dist(p, poly[(i + 1) % poly.length]), 0);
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
/** split every edge longer than step, keeping every vertex (so notch corners stay sharp) */
function densify(poly, step) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.round(dist(a, b) / step));
    for (let k = 0; k < n; k++) out.push(k ? lerp2(a, b, k / n) : a);
  }
  return out;
}
function chaikin(poly, it = 2) {
  let p = poly;
  for (let k = 0; k < it; k++) {
    const q = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      q.push(lerp2(a, b, 0.25), lerp2(a, b, 0.75));
    }
    p = q;
  }
  return p;
}
/** open polyline resample (keeps the end points) */
function resampleLine(pts, step) {
  const out = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const n = Math.max(1, Math.round(dist(pts[i], pts[i + 1]) / step));
    for (let k = 1; k <= n; k++) out.push(lerp2(pts[i], pts[i + 1], k / n));
  }
  return out;
}
/** an open polyline rounded off (end points kept) */
function smoothLine(pts, it = 2) {
  let p = pts;
  for (let k = 0; k < it; k++) {
    const q = [p[0]];
    for (let i = 0; i + 1 < p.length; i++) q.push(lerp2(p[i], p[i + 1], 0.25), lerp2(p[i], p[i + 1], 0.75));
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}
/** ribbon outline round an open polyline, half width hw (a number or a function of the point index) */
function ribbon(pts, hw) {
  const L = [];
  const R = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const n = perp(unit(sub2(b, a)));
    const w = typeof hw === 'function' ? hw(i) : hw;
    L.push(add2(p, n, w));
    R.push(add2(p, n, -w));
  });
  return [...L, ...R.reverse()];
}

// ---------------------------------------------------------------- terrain shapes
const ccw = (poly) => (area(poly) < 0 ? poly.slice().reverse() : poly);
const OUTLINE = ccw(resample(chaikin(ISLAND_OUTLINE, 3), 0.7));
const STAIR = STAIRS.map((s) => {
  const d = unit(sub2(s.b, s.a));
  return { ...s, d, n: perp(d), L: dist(s.a, s.b) };
});
/** stair-local coordinates: u along the stair from its foot, v across */
const stairUV = (s, p) => ({ u: (p.x - s.a.x) * s.d.x + (p.z - s.a.z) * s.d.z, v: (p.x - s.a.x) * s.n.x + (p.z - s.a.z) * s.n.z });
const NOTCH_PAD = 0.14; // the notch in the terrace wall is this much wider than the stair on each side
/** cut a rectangular notch for stair s (foot outside the outline, top inside) into the outline */
function notch(poly, s) {
  const hw = s.width / 2 + NOTCH_PAD;
  const inBand = poly.map((p) => {
    const { u, v } = stairUV(s, p);
    return Math.abs(v) < hw && u > -1.5 && u < s.L + 0.01;
  });
  const N = poly.length;
  if (!inBand.some(Boolean)) {
    fail(`stair ${s.name}: its band never crosses the wall`);
    return poly;
  }
  const start = inBand.indexOf(false);
  const idx = Array.from({ length: N }, (_, k) => (start + k) % N);
  const run = idx.filter((i) => inBand[i]);
  const first = idx.indexOf(run[0]);
  const last = idx.indexOf(run[run.length - 1]);
  if (last - first + 1 !== run.length) fail(`stair ${s.name}: the wall crosses its band more than once`);
  const before = poly[idx[first - 1]];
  const after = poly[idx[last + 1]];
  const cross = (p, q) => {
    const vp = stairUV(s, p).v;
    const vq = stairUV(s, q).v;
    const side = Math.sign(vp) || 1;
    const t = clamp((side * hw - vp) / (vq - vp || 1e-9), 0, 1);
    return { pt: lerp2(p, q, t), side };
  };
  const c1 = cross(before, poly[run[0]]);
  const c2 = cross(after, poly[run[run.length - 1]]);
  if (c1.side === c2.side) fail(`stair ${s.name}: the wall leaves its band on the side it entered`);
  const tip = (side) => ({ ...add2(add2(s.a, s.d, s.L), s.n, side * hw), corner: true });
  const ins = [{ ...c1.pt, corner: true }, tip(c1.side), tip(c2.side), { ...c2.pt, corner: true }];
  // the foot must stand outside the wall, the top well inside
  const uWall = Math.min(stairUV(s, c1.pt).u, stairUV(s, c2.pt).u);
  s.uWall = Math.max(stairUV(s, c1.pt).u, stairUV(s, c2.pt).u);
  if (uWall < 0.6) fail(`stair ${s.name}: only ${uWall.toFixed(2)} m of steps before the wall`);
  if (s.L - s.uWall < 0.3) fail(`stair ${s.name}: the top is not inside the terrace (${(s.L - s.uWall).toFixed(2)} m)`);
  const out = [];
  for (let k = 0; k < N; k++) {
    if (k === first) out.push(...ins);
    if (k >= first && k <= last) continue;
    out.push(poly[idx[k]]);
  }
  // drop outline points crowding a notch corner (tiny edges make offsets fold over)
  return out.filter((p, i) => p.corner || !out.some((q, j) => j !== i && q.corner && dist(p, q) < 0.3));
}
const TOPS = []; // [tier] -> outline of that terrace's top (stair notches cut in); tier 0 is the island
TOPS[0] = OUTLINE;
for (const s of TIER_SHAPES) {
  let poly = ccw(resample(chaikin(s.outline, 3), 0.55));
  for (const st of STAIR) if (Math.abs(st.yb - TIERS[s.tier]) < 1e-6) poly = notch(poly, st);
  TOPS[s.tier] = poly;
}
const tierOf = (p) => {
  let k = -1;
  for (let i = 0; i < TOPS.length; i++) if (inPoly(p, TOPS[i])) k = i;
  return k;
};
{
  const rmax = Math.max(...OUTLINE.map(len2));
  if (rmax > GROUND_RADIUS) fail(`outline reaches ${rmax.toFixed(2)} m > GROUND_RADIUS`);
  console.log(`island ${Math.abs(area(OUTLINE)).toFixed(0)} m², max radius ${rmax.toFixed(2)} m`);
  for (let k = 1; k < TOPS.length; k++) {
    let m = Infinity;
    for (const p of TOPS[k]) m = Math.min(m, sdPoly(p, TOPS[k - 1]));
    if (m < 0.75) fail(`terrace T${k} only ${m.toFixed(2)} m inside T${k - 1}`);
    console.log(`terrace T${k}: ${Math.abs(area(TOPS[k])).toFixed(0)} m², at least ${m.toFixed(2)} m inside T${k - 1}`);
  }
}

// ---------------------------------------------------------------- water geometry
const STREAM = resampleLine(smoothLine(WATER.stream, 2), 0.25);
const OUTLET = resampleLine(WATER.outlet, 0.25);
const STREAM_W = 0.56;
const OUTLET_W = 0.72;
const waterDist = (p) =>
  Math.min(lineDist(p, STREAM) - STREAM_W / 2, lineDist(p, OUTLET) - OUTLET_W / 2, dist(p, WATER.pond) - WATER.pond.r, dist(p, WATER.spring) - WATER.spring.r);
/** where a path crosses water: a little plank bridge (main or wide paths) or stepping stones */
const CROSSINGS = [];
for (const path of PATHS) {
  const pts = resampleLine(path.points, 0.05);
  let inW = false;
  let enter = null;
  for (const p of pts) {
    const w = waterDist(p) < 0.2;
    if (w && !inW) enter = p;
    if (!w && inW) {
      const c = lerp2(enter, p, 0.5);
      if (!CROSSINGS.some((q) => dist(q, c) < 1)) {
        CROSSINGS.push({ ...c, d: unit(sub2(p, enter)), len: dist(enter, p) + 0.9, width: clamp(path.width, 1.2, 1.7), bridge: !!path.main || path.width >= 1.5 });
      }
    }
    inW = w;
  }
}
const crossUV = (c, p) => ({ u: (p.x - c.x) * c.d.x + (p.z - c.z) * c.d.z, v: (p.x - c.x) * -c.d.z + (p.z - c.z) * c.d.x });
const crossingAt = (p) =>
  CROSSINGS.find((c) => {
    const { u, v } = crossUV(c, p);
    return Math.abs(u) <= c.len / 2 && Math.abs(v) <= c.width / 2;
  });
/** where the stream drops over a terrace wall: { p (on the wall), out (downhill), hi, lo } */
const CASCADES = [];
for (let i = 0; i + 1 < STREAM.length; i++) {
  const ka = tierOf(STREAM[i]);
  const kb = tierOf(STREAM[i + 1]);
  if (ka === kb) continue;
  let a = STREAM[i];
  let b = STREAM[i + 1];
  for (let it = 0; it < 20; it++) {
    const m = lerp2(a, b, 0.5);
    if (tierOf(m) === ka) a = m;
    else b = m;
  }
  CASCADES.push({ p: lerp2(a, b, 0.5), out: unit(sub2(STREAM[i + 1], STREAM[i])), hi: ka, lo: kb, i });
}

// ---------------------------------------------------------------- the height field
const CELL = 0.25;
const HSTEP = 0.025;
const GX0 = -22.5;
const GZ0 = -22.5;
const NX = Math.round((22.5 - GX0) / CELL) + 1;
const NZ = Math.round((22.5 - GZ0) / CELL) + 1;
const RIM_VOID = 0.6; // rim rocks: the player stays this far inside the outline
const stairAt = (p) => {
  for (const s of STAIR) {
    const { u, v } = stairUV(s, p);
    if (u >= -0.05 && u <= s.L && Math.abs(v) <= s.width / 2) return { s, h: s.ya + (clamp(u, 0, s.L) / s.L) * (s.yb - s.ya) };
  }
  return null;
};
/** the terrace height under a point (ignoring water and the rim) */
const hAt = (p) => {
  const st = stairAt(p);
  return st ? st.h : TIERS[Math.max(0, tierOf(p))];
};
function groundAtExact(p) {
  if (!inPoly(p, OUTLINE) || edgeDist(p, OUTLINE) < RIM_VOID) return Number.NaN;
  const st = stairAt(p);
  if (st) return st.h;
  if (waterDist(p) < 0.1 && !crossingAt(p)) return Number.NaN;
  return TIERS[Math.max(0, tierOf(p))];
}
const HF = new Float32Array(NX * NZ);
for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) HF[iz * NX + ix] = groundAtExact({ x: GX0 + ix * CELL, z: GZ0 + iz * CELL });
// the walker reads the quantised field: quantise now so every check below sees exactly what it will see
const HBYTES = new Uint8Array(NX * NZ);
for (let i = 0; i < HF.length; i++) {
  HBYTES[i] = HF[i] === HF[i] ? Math.round(HF[i] / HSTEP) : 255;
  HF[i] = HBYTES[i] === 255 ? Number.NaN : HBYTES[i] * HSTEP;
}
/** the walker's view of the height field, as in world.js (bilinear; across a wall the nearest sample) */
function hfAt(x, z) {
  const fx = (x - GX0) / CELL;
  const fz = (z - GZ0) / CELL;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const s = (i, j) => (i < 0 || j < 0 || i >= NX || j >= NZ ? Number.NaN : HF[j * NX + i]);
  const a = s(ix, iz);
  const b = s(ix + 1, iz);
  const c = s(ix, iz + 1);
  const d = s(ix + 1, iz + 1);
  if (a === a && b === b && c === c && d === d && Math.max(a, b, c, d) - Math.min(a, b, c, d) <= 0.6) return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  let best = Number.NaN;
  let bd = Infinity;
  for (const [v, ox, oz] of [
    [a, 0, 0],
    [b, 1, 0],
    [c, 0, 1],
    [d, 1, 1],
  ]) {
    if (v !== v) continue;
    const dd = (ox - tx) ** 2 + (oz - tz) ** 2;
    if (dd < bd) {
      bd = dd;
      best = v;
    }
  }
  return best;
}
const voidAt = (x, z) => {
  const ix = Math.round((x - GX0) / CELL);
  const iz = Math.round((z - GZ0) / CELL);
  return ix < 0 || iz < 0 || ix >= NX || iz >= NZ || HF[iz * NX + ix] !== HF[iz * NX + ix];
};

// ---------------------------------------------------------------- items, stand points, reserved spots
const standPoint = (it) => ({ x: it.x + Math.sin(it.ry) * (it.radius + 0.9), z: it.z + Math.cos(it.ry) * (it.radius + 0.9) });
const ITEMS = [
  ...HOUSES.map((h) => ({ tag: `house ${h.slug}`, ...h.house })),
  ...HOUSES.map((h) => ({ tag: `board ${h.slug}`, ...h.board, stand: true })),
  ...SKILLS.map((s) => ({ tag: `skill ${s.model}`, ...s, stand: true })),
  ...Object.values(PLAZA).map((q) => ({ tag: `plaza ${q.model}`, ...q, stand: true })),
];
const STANDS = ITEMS.filter((i) => i.stand).map((i) => ({ tag: i.tag, ...standPoint(i) }));
const MAIN = PATHS.filter((p) => p.main);
const TOWER_DOOR = MAIN[MAIN.length - 1].points[MAIN[MAIN.length - 1].points.length - 1];
const CROWN = { tag: 'crown (watchtower door)', ...TOWER_DOOR };

const OB = []; // collision circles { x, z, r, edge?, low? }
const obst = (p, r, kind = '') => OB.push({ x: p.x, z: p.z, r, ...(kind === 'edge' ? { edge: 1 } : kind === 'low' ? { low: 1 } : {}) });
const FP = []; // footprints of placed props
const RESERVED = [
  ...ITEMS.map((i) => ({ x: i.x, z: i.z, r: (i.pad || i.radius) + 0.12, tag: i.tag })),
  ...STANDS.map((s) => ({ ...s, r: 0.75, tag: `stand ${s.tag}` })),
  { ...DECOR_SPOTS.centerpiece, r: 1.75, tag: 'decor centerpiece' },
  ...DECOR_SPOTS.lamps.map((p) => ({ ...p, r: 0.32, tag: 'decor lamp' })),
  ...DECOR_SPOTS.poles.map((p) => ({ ...p, r: 0.35, tag: 'decor pole' })),
  { x: SPAWN.x, z: SPAWN.z, r: 0.9, tag: 'spawn' },
];
/** on a walk lane: within half width (+m) of a path centre line, or on a stair */
function onLane(p, m = 0) {
  for (const path of PATHS) if (lineDist(p, path.points) < path.width / 2 + m) return true;
  for (const s of STAIR) {
    const { u, v } = stairUV(s, p);
    if (u > -0.4 - m && u < s.L + 0.4 + m && Math.abs(v) < s.width / 2 + 0.1 + m) return true;
  }
  return false;
}
const nearStair = (p, m) =>
  STAIR.some((s) => {
    const { u, v } = stairUV(s, p);
    return u > -m && u < s.L + m && Math.abs(v) < s.width / 2 + NOTCH_PAD + m;
  });
/** a solid (taller than knee height) keeps this far from every path centre line point and stand point */
const LANE_CLEAR = 1.0;
const solidLaneOk = (p, r) => PATHS.every((q) => lineDist(p, q.points) - r >= LANE_CLEAR + 0.02) && STANDS.every((s) => dist(p, s) - r >= LANE_CLEAR + 0.02);
/** why a prop circle (p, r) may not stand here ([] = fine) */
function spotIssues(p, r, { solid = false, lane = true, water = true, reserved = true, fp = true, wall = false, rim = 0.25 } = {}) {
  const out = [];
  if (!inPoly(p, OUTLINE) || edgeDist(p, OUTLINE) < r + rim) out.push('off the island');
  if (lane && onLane(p, r + 0.06)) out.push('on a lane');
  if (solid && !solidLaneOk(p, r)) out.push('lane/stand clearance');
  if (water && waterDist(p) < r + 0.12) out.push('in water');
  if (reserved) for (const q of RESERVED) if (dist(p, q) < q.r + r) out.push(`reserved: ${q.tag}`);
  if (fp) for (const q of FP) if (dist(p, q) < q.r + r) out.push(`overlaps ${q.tag}`);
  if (!wall) {
    const k = tierOf(p);
    for (let i = 0; i < 8; i++) if (tierOf(add2(p, polar(r + 0.12, i * 45))) !== k) out.push('across a terrace wall');
    if (nearStair(p, r + 0.1)) out.push('on a stair');
  }
  return [...new Set(out)];
}
/** place a prop by hand: a failed check is an error */
function claim(p, r, tag, opts = {}) {
  const issues = spotIssues(p, r, opts);
  if (issues.length) fail(`prop ${tag} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}): ${issues.join(', ')}`);
  FP.push({ x: p.x, z: p.z, r, tag });
  return true;
}
/** place a prop if it fits (set dressing that may give way) */
function tryClaim(p, r, tag, opts = {}) {
  if (spotIssues(p, r, opts).length) return false;
  FP.push({ x: p.x, z: p.z, r, tag });
  return true;
}

// ---------------------------------------------------------------- set dressing: hand-placed spots, by area
// (three.js x/z; every spot is checked against lanes, stand points, reserved decor spots, water and walls)
const LOOKOUT = [
  { kind: 'bench', x: 1.6, z: 18.0, face: { x: 0.15, z: 1 } }, // looking south over the cloud sea
  { kind: 'fence', a: { x: -2.7, z: 18.1 }, b: { x: -0.6, z: 18.8 } },
  { kind: 'fence', a: { x: 2.7, z: 18.0 }, b: { x: 4.7, z: 17.4 } },
  { kind: 'spyglass', x: -1.5, z: 17.3, yaw: 12 },
];
const ARRIVAL_LANTERNS = [
  [{ x: -2.4, z: 15.4 }, 0.8],
  [{ x: 2.3, z: 14.6 }, 0.7],
];
const SIGNPOST = { x: -1.9, z: 13.9 }; // at the first fork: meadow, square, workshop
const LAUNDRY = [
  { x: -10.9, z: 12.0 },
  { x: -8.6, z: 10.4 },
];
const VEG_PLOT = { c: { x: -15.2, z: 10.6 }, yaw: 24 };
const WINDMILL = { x: -17.4, z: 6.0 };
const SHED_PROPS = [
  // round the workshop shed: along the pair (from its centre), toward its front (negative = behind)
  { kind: 'barrel', along: -3.0, front: -0.8 },
  { kind: 'barrel', along: -3.05, front: -0.15 },
  { kind: 'crate', along: 2.85, front: -1.0, s: 1.0, yaw: 10 },
  { kind: 'crate', along: 2.85, front: -1.0, s: 0.75, yaw: 35, z: 0.42 },
];
const GARDEN_GATE = { p: { x: 3.8, z: 11.72 }, d: { x: 2.0, z: -1.0 } };
const GARDEN_PROPS = [
  { kind: 'crate', x: 14.0, z: 3.3, s: 0.9, yaw: 14 },
  { kind: 'crate', x: 15.8, z: 2.3, s: 1.0, yaw: -8 },
  { kind: 'crate', x: 15.8, z: 2.3, s: 0.75, yaw: 20, z: 0.42 },
  { kind: 'barrel', x: 9.6, z: 4.0 },
  { kind: 'stoneLantern', x: 11.6, z: 8.4, s: 0.7 },
  { kind: 'lanternPost', x: 15.2, z: 9.8, yaw: 30 },
];
const OLD_TREE = { x: -6.6, z: -2.4 }; // west of the square, clear of the sightline from the spawn to the watchtower
const SQUARE_PROPS = [
  { kind: 'bench', x: -0.9, z: -2.75, face: { x: 0.2, z: 1 } },
  { kind: 'pot', x: -3.2, z: -0.6 },
  { kind: 'pot', x: 2.6, z: 4.7 },
  { kind: 'pot', x: -2.5, z: 4.6 },
  { kind: 'flag', x: -3.9, z: 0.0, mat: 'leaf_flag_red', yaw: 30 },
  { kind: 'stoneLantern', x: -1.9, z: 6.0, s: 0.9 },
  { kind: 'stoneLantern', x: 2.3, z: 6.2, s: 0.9 },
];
const HOUSE_DRESS = {
  edunusa: { bench: [-1.9, 0.6, 20] },
  sobatpart: { firewood: [2.1, -0.3] },
  'istana-block': { barrel: [1.75, 0.5] },
  asapify: { crate: [-1.8, 0.2] },
  mgmp: {},
  'zaina-shop': { crate: [1.8, 0.4], crate2: [1.8, 0.4], barrel: [-1.75, 0.2] },
  instrumeta: {},
  'heliyon-research': {},
  dkn: {},
};
const LEDGE_PROPS = [
  { kind: 'bench', x: 13.4, z: -12.6, face: { x: 0.6, z: -0.8 } }, // looking north-east over the sea
  { kind: 'lanternPost', x: -11.6, z: -8.4, yaw: 90 },
];
const TOWER = { x: -3.4, z: -14.4 };
const TOWER_R = 1.15;
const BUNTING_POLE = { x: -0.9, z: -15.3 };
const CROWN_PROPS = [
  { kind: 'bench', x: 3.0, z: -12.9, face: { x: 0.2, z: 1 } }, // looking south over the village
  { kind: 'stoneLantern', x: 2.6, z: -13.8, s: 0.75 },
];
const STANDING_STONES = [
  // [x, z, size]: little groups on the lookout lip, the meadow headland, the ledges and the crown rim
  [-3.2, 17.3, 0.8], [-2.5, 17.8, 0.5],
  [-8.6, 5.2, 0.9], [-7.9, 4.6, 0.55], [-9.3, 4.5, 0.45], // a little ring of stones in the meadow
  [19.0, -4.6, 0.75],
  [15.0, -9.4, 0.7],
  [-15.2, -9.8, 0.6],
  [3.0, -15.3, 0.55],
];
const SWING_DIR = 100; // the swing hangs on the old tree's south limb (angle, degrees, atan2(z, x))
// groves: [centre, [[kind, dx, dz, size], ...]] (the first is the big one); bush = a mixed bush
const GROVES = [
  // south-west meadow
  [[-17.6, 3.2], [['oakA', 0, 0, 1.25], ['oakC', 1.6, -1.6, 0.85], ['sakuraB', 1.9, 0.9, 0.8], ['bush', -0.6, 1.4, 1.0], ['bushB', 1.0, 2.2, 0.8]]],
  [[-13.2, 13.2], [['cypress', 0, 0, 1.1], ['cypress', 0.9, 0.5, 0.85], ['oakB', -1.8, -1.0, 0.95], ['bush', 0.6, -1.0, 0.8]]],
  [[-4.4, 15.8], [['sakuraA', 0, 0, 1.15], ['bushFlower', 1.2, 0.5, 0.9], ['bush', -1.0, 0.6, 0.8]]],
  [[-9.6, 15.0], [['oakB', 0, 0, 0.9], ['bushB', 1.0, -0.7, 0.9]]],
  [[-18.2, 9.2], [['windswept', 0, 0, 1.05], ['bush', 0.9, -0.8, 0.8]]],
  // workshop garden
  [[4.6, 8.0], [['sakuraA', 0, 0, 1.05]]],
  [[18.6, 1.0], [['oakA', 0, 0, 1.15], ['bush', -1.2, 0.8, 0.9]]],
  [[11.8, 14.4], [['cypress', 0, 0, 1.0], ['cypress', 1.2, -0.5, 0.8], ['bushFlower', -1.1, -0.4, 0.9]]],
  [[6.8, 15.6], [['oakC', 0, 0, 1.0], ['sakuraB', 2.0, -0.6, 0.85], ['bush', -1.2, -0.7, 0.85]]],
  [[19.0, 9.6], [['windswept', 0, 0, 0.9]]],
  [[3.0, 9.0], [['bushB', 0, 0, 1.0], ['bush', 0.9, 0.5, 0.8]]],
  // round the square
  [[-4.4, 5.2], [['sakuraA', 0, 0, 1.1], ['bushFlower', 1.0, 0.6, 0.85]]],
  [[4.6, 5.4], [['oakB', 0, 0, 0.95], ['bush', -0.7, 1.0, 0.8]]],
  [[3.0, -4.4], [['oakA', 0, 0, 1.0], ['oakC', -1.8, -0.4, 0.8], ['bushB', 1.4, -0.2, 0.9]]],
  [[-1.4, -4.7], [['cypress', 0, 0, 0.9]]],
  // T1 west and east
  [[-13.4, -2.6], [['pine', 0, 0, 1.0], ['oakB', 1.0, 2.4, 0.85]]],
  [[-12.2, 3.4], [['oakC', 0, 0, 0.9], ['bush', 1.1, 0.5, 0.8]]],
  [[15.8, -3.8], [['oakA', 0, 0, 1.05], ['sakuraB', -1.2, 2.6, 0.85], ['bushB', 0.4, 1.6, 0.8]]],
  // T2 ledges
  [[-14.4, -9.0], [['cypress', 0, 0, 1.0], ['cypress', 0.7, 1.1, 0.8], ['bush', 1.0, -0.6, 0.85]]],
  [[-12.6, -13.0], [['cypress', 0, 0, 1.0], ['cypress', 0.7, 0.6, 0.8], ['bush', -0.8, 0.5, 0.8]]],
  [[14.4, -7.8], [['sakuraB', 0, 0, 0.9]]],
  [[8.4, -15.0], [['oakC', 0, 0, 0.95], ['bushB', 1.4, 0.3, 0.8]]],
  [[14.0, -13.2], [['pine', 0, 0, 0.8]]],
  [[-4.6, -6.6], [['bushFlower', 0, 0, 0.85]]],
  [[2.0, -6.5], [['bush', 0, 0, 0.8]]],
  // crown
  [[-7.6, -14.4], [['pine', 0, 0, 0.9]]],
  [[6.8, -14.6], [['windswept', 0, 0, 0.8]]],
  [[-5.8, -15.0], [['sakuraA', 0, 0, 0.85]]],
  [[-1.2, -14.6], [['sakuraB', 0, 0, 0.8]]],
  // rims and corners: windswept trees on the edges, a few more by the walls
  [[19.6, -6.4], [['windswept', 0, 0, 0.9]]],
  [[16.8, -5.2], [['oakB', 0, 0, 0.9], ['bush', 0.6, 1.0, 0.8]]],
  [[-13.6, -0.4], [['pine', 0, 0, 0.9]]],
  [[-17.9, -9.2], [['windswept', 0, 0, 0.95]]],
  [[-19.0, 5.8], [['bushB', 0, 0, 0.9]]],
  [[8.6, 16.0], [['bushFlower', 0, 0, 0.9]]],
  [[16.4, -9.8], [['cypress', 0, 0, 0.9]]],
  [[-7.6, 4.2], [['oakA', 0, 0, 0.85]]],
  [[10.6, -5.0], [['bush', 0, 0, 0.8]]],
];
const FP_PINK = ['leaf_flower_pink', 'leaf_flower_white'];
const FP_YELLOW = ['leaf_flower_yellow', 'leaf_flower_white'];
const FLOWER_PATCHES = [
  // [centre, radius, count, colours]: along paths and fences
  [[-2.6, 15.6], 0.8, 10, FP_YELLOW],
  [[2.7, 16.0], 0.7, 8, FP_PINK],
  [[-11.4, 5.6], 1.4, 22, FP_YELLOW],
  [[-6.4, 7.8], 1.1, 14, FP_PINK],
  [[9.6, 12.9], 1.1, 14, ['leaf_flower_yellow', 'leaf_flower_pink']],
  [[15.8, 6.6], 0.6, 8, FP_YELLOW],
  [[-4.6, 3.0], 0.9, 12, ['leaf_flower_pink', 'leaf_flower_yellow']],
  [[5.0, 2.0], 0.8, 10, FP_YELLOW],
  [[-6.6, -0.6], 0.8, 10, FP_PINK],
  [[12.0, 1.8], 0.7, 8, ['leaf_flower_yellow']],
  [[-12.6, -4.8], 0.6, 7, FP_YELLOW],
  [[12.4, -7.1], 0.7, 8, ['leaf_flower_pink']],
  [[0.2, -9.8], 0.8, 10, FP_YELLOW],
];
const TUFT_PATCHES = [
  [[0, 17.2], 2.2, 14],
  [[-9.0, 6.2], 2.6, 18],
  [[-14.6, 6.8], 1.8, 10],
  [[10.2, 9.4], 2.0, 14],
  [[17.4, 6.0], 1.4, 10],
  [[5.6, -0.2], 1.4, 12],
  [[-0.6, -7.0], 3.0, 12],
  [[9.0, -10.6], 1.6, 12],
  [[2.0, -14.6], 1.2, 10],
  [[-6.0, -10.6], 1.2, 10],
];

// ---------------------------------------------------------------- materials (sculta/CLIFF-STYLE.md palette)
const MAT = {};
const solidM = (n, c, r = 0.88) => (MAT[n] = `mat("${n}", color=${c}, roughness=${r})`);
const glowM = (n, c, k = 1.0) => (MAT[n] = `mat("${n}", color=${c}, emissive=${c}, emissive_strength=${f(k)}, roughness=0.6)`);
const clearM = (n, c, a, r = 0.3) => (MAT[n] = `mat("${n}", color=${c}, alpha=${a}, roughness=${r})`);
solidM('grass', '(0.47,0.74,0.45)', 0.92);
solidM('grass_light', '(0.60,0.82,0.50)', 0.92);
solidM('moss', '(0.36,0.58,0.38)', 0.92);
solidM('cliff', '(0.62,0.58,0.55)', 0.95);
solidM('cliff_dark', '(0.45,0.43,0.45)', 0.95);
solidM('cliff_warm', '(0.74,0.64,0.54)', 0.95);
solidM('earth', '(0.58,0.45,0.34)', 0.95);
solidM('dirt', '(0.76,0.64,0.47)', 0.95);
solidM('wood', '(0.66,0.48,0.32)');
solidM('wood_dark', '(0.40,0.28,0.20)');
solidM('rope', '(0.80,0.70,0.52)');
solidM('roof_teal', '(0.27,0.50,0.56)', 0.8);
solidM('roof_red', '(0.72,0.33,0.28)', 0.8);
solidM('plaster', '(0.94,0.91,0.84)');
solidM('stone', '(0.80,0.78,0.73)', 0.9);
solidM('stone_dark', '(0.62,0.60,0.57)', 0.9);
solidM('trunk', '(0.50,0.36,0.26)');
solidM('mountain', '(0.55,0.60,0.68)', 0.95);
// sway in the wind
solidM('leaf_tree', '(0.42,0.72,0.36)', 0.85);
solidM('leaf_tree_dark', '(0.31,0.57,0.31)', 0.85);
solidM('leaf_tree_light', '(0.58,0.81,0.42)', 0.85);
solidM('leaf_olive', '(0.60,0.70,0.36)', 0.85);
solidM('leaf_pine', '(0.25,0.50,0.36)', 0.85);
solidM('leaf_sakura', '(1.0,0.74,0.85)', 0.8);
solidM('leaf_sakura_light', '(1.0,0.87,0.92)', 0.8);
solidM('leaf_bush', '(0.40,0.66,0.38)', 0.85);
solidM('leaf_grass', '(0.55,0.80,0.44)', 0.9);
solidM('leaf_flower_pink', '(1.0,0.66,0.76)', 0.8);
solidM('leaf_flower_yellow', '(0.98,0.84,0.40)', 0.8);
solidM('leaf_flower_white', '(1.0,0.97,0.92)', 0.8);
solidM('leaf_cloth', '(0.96,0.94,0.88)', 0.9);
solidM('leaf_flag_red', '(0.88,0.35,0.30)', 0.9);
solidM('leaf_flag_yellow', '(0.97,0.80,0.36)', 0.9);
solidM('leaf_flag_blue', '(0.36,0.58,0.88)', 0.9);
glowM('glow_lantern', '(1.0,0.78,0.45)', 1.1);
clearM('water_pond', '(0.45,0.78,0.92)', 0.85);
clearM('water_fall', '(0.78,0.92,0.98)', 0.75);
clearM('mist_sea', '(0.93,0.96,0.98)', 0.9, 0.95);
clearM('mist_puff', '(1.0,1.0,1.0)', 0.55, 0.95);

// ---------------------------------------------------------------- parts
const PARTS = new Map(); // part name -> { mat, items: [expr] }
const add = (part, mat, expr) => {
  if (!MAT[mat]) throw new Error(`unknown material ${mat}`);
  const name = `${part}_${mat}`;
  let p = PARTS.get(name);
  if (!p) PARTS.set(name, (p = { mat, items: [] }));
  p.items.push(expr);
};
const RAW = []; // complete statements (multi-material parts, animated parts)
/** a placer: add(part, mat, expr) with expr in prop-local coordinates (front = local -y) */
const placer = (p, yaw, z = 0) => (part, mat, expr) => add(part, mat, `${expr}${TF(p, yaw, z)}`);
const MIST = []; // mist puffs { x, z, h, s }
const nearCascade = (p, m) => CASCADES.some((c) => dist(p, c.p) < m);

// ---------------------------------------------------------------- terrain: underside, terrace tops and walls
const WATER_CUTS = TOPS.map(() => []);
{
  // the underside: a loft through shrinking, wobbling rings down into the mist; ring pairs close together
  // make the strata (a lip, then a step in)
  const tr = rng(1234);
  const base = resample(offsetPoly(OUTLINE, -0.14), perimeter(OUTLINE) / 80);
  const N = base.length;
  const nrm = normals(base);
  const cen = centroid(base);
  const ph = [tr() * 6.28, tr() * 6.28];
  const D = 31;
  const secs = [
    // [z, shrink toward the centre, inward offset, ridge strength]
    [-0.55, 1.0, 0, 0.04],
    [-1.25, 1.0, 0.06, 0.34],
    [-1.55, 0.985, -0.3, 0.38],
    [-3.1, 0.965, -0.2, 0.48],
    [-3.45, 0.94, -0.55, 0.5],
    [-6.1, 0.86, -0.4, 0.58],
    [-6.6, 0.81, -0.8, 0.6],
    [-10.4, 0.7, -0.5, 0.75],
    [-D * 0.47, 0.6, -0.9, 0.7],
    [-D * 0.66, 0.44, -0.45, 0.42],
    [-D * 0.84, 0.24, -0.25, 0.28],
    [-D, 0.04, 0, 0.04],
  ];
  const drift = { x: 1.6, z: -1.2 }; // the deepest point hangs a little north-east of the centre
  const jit = base.map(() => tr() - 0.5);
  const rings = secs.map(([z, k, off, rs], si) => {
    const c = add2(cen, drift, si / secs.length);
    const pts = base.map((q, i) => {
      const u = i / N;
      const ridge = 0.5 * Math.sin(2 * Math.PI * u * 11 + ph[0]) + 0.3 * Math.sin(2 * Math.PI * u * 23 + ph[1] + si * 0.3) + 0.45 * jit[i] + 0.15 * (tr() - 0.5);
      return add2(lerp2(c, q, k), nrm[i], (off + rs * ridge) * Math.max(0.25, k));
    });
    return `(${f(z)}, ${poly2(pts)})`;
  });
  add('underside', 'cliff_warm', `loft([${rings.slice(0, 5).join(', ')}], segs=${N})`);
  add('underside_mid', 'cliff', `loft([${rings.slice(4, 9).join(', ')}], segs=${N})`);
  add('underside_low', 'cliff_dark', `loft([${rings.slice(8).join(', ')}], segs=${N})`);
  // hanging rock spikes beside the main taper
  const spurs = [];
  for (const [k, uu, Ls] of [
    [0.55, 0.08, 9],
    [0.66, 0.2, 5],
    [0.6, 0.41, 13],
    [0.72, 0.52, 6],
    [0.5, 0.63, 7],
    [0.7, 0.74, 4.5],
    [0.62, 0.86, 11],
    [0.74, 0.95, 5.5],
  ]) {
    const q = lerp2(cen, base[Math.floor(uu * N)], k);
    const R0 = (k > 0.65 ? 0.9 : 1.4) + tr() * 0.8;
    const z0 = k > 0.65 ? -3.2 : -6.4;
    const spr = (kk, z) => `(${f(z)}, ${poly2(Array.from({ length: 9 }, (_, j) => add2(q, polar(R0 * kk * (0.8 + tr() * 0.35), j * 40))))})`;
    spurs.push(`loft([${spr(1, z0)}, ${spr(0.7, z0 - Ls * 0.4)}, ${spr(0.35, z0 - Ls * 0.75)}, ${spr(0.05, z0 - Ls)}], segs=9)`);
  }
  add('underside_spurs', 'cliff', `union([${spurs.join(', ')}])`);
  // a ring of shorter rock fangs hanging just under the rim, so the skirt never reads as one smooth band
  const fangs = [];
  for (let k = 0; k < 11; k++) {
    const i = Math.floor(((k + 0.2 + tr() * 0.6) / 11) * N);
    const q = add2(base[i], nrm[i], -0.55 - tr() * 0.5);
    const R0 = 0.55 + tr() * 0.45;
    const Ls = 2.2 + tr() * 3.2;
    const z0 = -1.0 - tr() * 0.6;
    const fr = (kk, z) => `(${f(z)}, ${poly2(Array.from({ length: 7 }, (_, j) => add2(q, polar(R0 * kk * (0.8 + tr() * 0.35), j * 51.4))))})`;
    fangs.push(`loft([${fr(1, z0)}, ${fr(0.55, z0 - Ls * 0.55)}, ${fr(0.06, z0 - Ls)}], segs=7)`);
  }
  add('underside_fangs', 'cliff_warm', `union([${fangs.join(', ')}])`);
  // ledges with moss a few metres down
  for (let k = 0; k < 9; k++) {
    const i = Math.floor(((k + tr() * 0.6) / 9) * N);
    const z = -1.7 - tr() * 4.2;
    const p = add2(lerp2(cen, base[i], z > -3.4 ? 0.965 : 0.9), nrm[i], 0.12);
    const yaw = yawAlong(perp(nrm[i]));
    const s = 0.55 + tr() * 0.4;
    add('ledges', tr() < 0.5 ? 'cliff_warm' : 'cliff', `icosphere(${f(s)}, subdiv=0) | scale(1.4,0.95,0.6) | rot(0,0,${f(tr() * 40)})${TF(p, yaw, z)}`);
    add('ledges_moss', 'moss', `icosphere(${f(s * 0.85)}, subdiv=0) | scale(1.25,0.85,0.22)${TF(p, yaw, z + s * 0.38)}`);
  }
  // roots and vines hanging under the rim
  const lip = resample(OUTLINE, 1.6);
  const ln = normals(lip);
  lip.forEach((q, i) => {
    if (tr() < 0.75) return;
    const L = 0.7 + tr() * 1.8;
    const a = add2(q, ln[i], -0.1);
    const pts = [P3(a, -0.2), P3(add2(a, ln[i], 0.16), -0.2 - L * 0.4), P3(add2(a, ln[i], 0.1 + tr() * 0.1), -0.2 - L)];
    add('vines', tr() < 0.65 ? 'leaf_bush' : 'trunk', `tube([${pts.join(', ')}], r=${f(0.04 + tr() * 0.025)}, segs=4)`);
  });
  for (let i = 0; i < N; i += 4) if (tr() < 0.4) MIST.push({ ...add2(lerp2(cen, base[i], 0.72), nrm[i], 0.6), h: -9 - tr() * 8, s: 1.6 + tr() * 1.4 });
}
/** split the stream into runs on one terrace; each run reaches the lip it falls over */
function waterRuns() {
  const runs = [];
  let cur = null;
  STREAM.forEach((p) => {
    const k = tierOf(p);
    if (!cur || cur.k !== k) {
      if (cur) runs.push(cur);
      cur = { k, pts: [] };
    }
    cur.pts.push(p);
  });
  runs.push(cur);
  for (const c of CASCADES) {
    const hi = runs.find((r) => r.k === c.hi && r.pts.includes(STREAM[c.i]));
    const lo = runs.find((r) => r.k === c.lo && r.pts.includes(STREAM[c.i + 1]));
    // no point of a run may lie past the lip (or the ribbon folds back on itself)
    if (hi) {
      while (hi.pts.length > 1 && dist(hi.pts[hi.pts.length - 1], c.p) < 0.22) hi.pts.pop();
      hi.pts.push(add2(c.p, c.out, 0.12));
    }
    if (lo) {
      while (lo.pts.length > 1 && dist(lo.pts[0], c.p) < 0.35) lo.pts.shift();
      lo.pts.unshift(add2(c.p, c.out, 0.15));
    }
  }
  // the last run reaches into the pond
  const last = runs[runs.length - 1];
  while (last.pts.length > 2 && dist(last.pts[last.pts.length - 1], WATER.pond) < WATER.pond.r + 0.3) last.pts.pop();
  last.pts.push(add2(WATER.pond, unit(sub2(last.pts[last.pts.length - 1], WATER.pond)), WATER.pond.r * 0.6));
  return runs.filter((r) => r.pts.length > 1 && r.k >= 0);
}
const RUNS = waterRuns();
for (const r of RUNS) WATER_CUTS[r.k].push(`extrude2d(${poly2(ribbon(r.pts, STREAM_W / 2 + 0.08))}, z0=${f(TIERS[r.k] - 0.22)}, z1=${f(TIERS[r.k] + 0.3)})`);
WATER_CUTS[3].push(`cyl(${f(WATER.spring.r + 0.06)}, 0.6, segs=16, at=(${XY(WATER.spring)},0), z0=${f(TIERS[3] - 0.22)})`);
WATER_CUTS[0].push(`cyl(${f(WATER.pond.r + 0.06)}, 0.6, segs=20, at=(${XY(WATER.pond)},0), z0=-0.24)`);
const OUTLET_IN = OUTLET.filter((p) => inPoly(p, OUTLINE));
const OUTLET_EDGE = (() => {
  let a = OUTLET_IN[OUTLET_IN.length - 1];
  let b = OUTLET[OUTLET.indexOf(a) + 1];
  for (let it = 0; it < 20; it++) {
    const m = lerp2(a, b, 0.5);
    if (inPoly(m, OUTLINE)) a = m;
    else b = m;
  }
  return a;
})();
const OUTLET_DIR = unit(sub2(OUTLET[OUTLET.length - 1], OUTLET[OUTLET.length - 2]));
const OUTLET_RUN = [...OUTLET_IN, add2(OUTLET_EDGE, OUTLET_DIR, 0.35)];
WATER_CUTS[0].push(`extrude2d(${poly2(ribbon(OUTLET_RUN, OUTLET_W / 2 + 0.08))}, z0=-0.22, z1=0.3)`);

// the tops: a grass slab (water cut in) whose lip rolls out over the wall and droops in soft tongues, over an
// earth band that sits back under it. The walkable top is the outline itself; only the lip's sides reach past.
TOPS.forEach((poly, k) => {
  const top = TIERS[k];
  const cuts = WATER_CUTS[k].length ? ` | cut(union([${WATER_CUTS[k].join(', ')}]))` : '';
  const r = rng(700 + k);
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  const arc = [0];
  for (let i = 1; i < poly.length; i++) arc.push(arc[i - 1] + dist(poly[i - 1], poly[i]));
  // near a stair the lip keeps back (it may not cover the steps); by a cascade it stays tight
  const hold = poly.map((p) => (nearStair(p, 0.4) ? 1 : nearCascade(p, 0.7) ? 2 : 0));
  const mid = (i) => (hold[i] === 1 ? -0.01 : hold[i] === 2 ? 0.02 : 0.075 + 0.025 * Math.sin(arc[i] / 0.9 + ph[0]));
  const tongue = (i) => Math.max(0, Math.sin(arc[i] / 0.62 + ph[1]) * 0.7 + Math.sin(arc[i] / 1.7 + ph[2]) * 0.5);
  const low = (i) => (hold[i] ? -0.04 : -0.13 + 0.17 * Math.min(1, tongue(i)));
  const ring = (z, d) => `(${f(z)}, ${poly2(d ? offsetPoly(poly, d) : poly)})`;
  add(`top${k}`, 'grass', `loft([${ring(top - 0.34, low)}, ${ring(top - 0.1, mid)}, ${ring(top, 0)}], segs=${poly.length})${cuts}`);
  const band = resample(offsetPoly(poly, -0.08), k === 0 ? 0.9 : 1.0);
  add(`band${k}`, 'earth', `extrude2d(${poly2(band)}, z0=${f(top - (k ? 0.46 : 0.72))}, z1=${f(top - 0.2)})`);
});
// terrace walls: a dark core with rounded rock slabs stood against it, each its own width, height and depth
// (some jut out, some sit back; about half the columns are two slabs stacked), so the wall breaks into
// blocks with cracks between them instead of long horizontal bands
const WALLS = []; // { k, pts, nrm, face } dense wall outlines (face: how far the rock stands out there), for dressing
const SLAB_MATS = [
  ['cliff_warm', 'cliff', 'cliff_dark'],
  ['cliff', 'cliff_warm', 'cliff_dark'],
  ['cliff_warm', 'cliff', 'cliff_dark'],
];
const WALL_CRACKS = []; // { k, p, n, face } crack points between slab columns (vines, tufts)
const WALL_STEPS = []; // { k, p, n, z, o } ledges where a stacked slab sits back on the one below (moss)
for (let k = 1; k < TOPS.length; k++) {
  const Q = densify(TOPS[k], 0.75);
  const N = Q.length;
  const nrm = normals(Q);
  const r = rng(300 + k);
  const arc = [0];
  for (let i = 1; i < N; i++) arc.push(arc[i - 1] + dist(Q[i - 1], Q[i]));
  const total = arc[N - 1] + dist(Q[N - 1], Q[0]);
  // stairs and cascades: the rock keeps back (a cleft) so it never pokes into a stair or a waterfall
  const keep = Q.map((p) => (nearStair(p, 0.45) ? 1 : nearCascade(p, 0.9) ? 2 : 0));
  // how thick the terrace is behind each wall point (to the nearest wall more than 1.5 m round the outline):
  // offsets stay well under it, so no ring folds over in a narrow corner
  const thick = Q.map((p, i) => {
    let d = Infinity;
    for (let j = 0; j < N; j++) {
      const da = Math.abs(arc[j] - arc[i]);
      if (Math.min(da, total - da) < 1.5) continue;
      d = Math.min(d, segDist(p, Q[j], Q[(j + 1) % N]));
    }
    return d;
  });
  const face = Q.map(() => -0.14);
  WALLS.push({ k, pts: Q, nrm, face });
  const z0 = TIERS[k - 1] - 0.3;
  const zt = TIERS[k] - 0.38;
  const h = zt - z0;
  // the core: one recessed loft (dark, shows in the cracks), tight in the clefts
  const coreOff = (i) => Math.max(keep[i] === 1 ? -0.06 : keep[i] === 2 ? -0.18 : -0.13, -0.3 * thick[i]);
  const cring = (z) => `(${f(z)}, ${poly2(offsetPoly(Q, coreOff))})`;
  add(`wall${k}_core`, 'cliff_dark', `loft([${cring(z0)}, ${cring(zt + 0.04)}], segs=${N})`);
  // a point (and normal) at arc length s round the outline
  const at = (s) => {
    s = ((s % total) + total) % total;
    let i = 0;
    while (i + 1 < N && arc[i + 1] <= s) i++;
    const j = (i + 1) % N;
    const L = (i + 1 < N ? arc[i + 1] : total) - arc[i];
    const t = L > 1e-6 ? (s - arc[i]) / L : 0;
    return { p: lerp2(Q[i], Q[j], t), n: unit(lerp2(nrm[i], nrm[j], t)), i: t < 0.5 ? i : j };
  };
  const idxIn = (s0, s1) => {
    const out = [];
    for (let i = 0; i < N; i++) {
      let s = arc[i];
      if (s < s0) s += total;
      if (s <= s1) out.push(i);
    }
    return out;
  };
  /** one slab between arc s0..s1 and heights za..zb: outer face offset o (rounded ends, bulge at zm) */
  const slab = (s0, s1, za, zb, o, m, inset = 0) => {
    const g = 0.03 + inset;
    const w = s1 - s0 - 2 * g;
    const ii = idxIn(s0, s1).concat([at(s0).i, at(s1).i]);
    const din = -Math.min(0.42, ...ii.map((i) => 0.3 * thick[i]));
    const us = w > 1.35 ? [0.13, 0.4, 0.6, 0.87] : [0.16, 0.5, 0.84];
    const prof = (oo) => {
      const pts = [];
      pts.push(add2(at(s0 + g).p, at(s0 + g).n, oo - 0.11));
      us.forEach((u, j) => {
        const e = j === 0 || j === us.length - 1 ? 0.035 : 0;
        const q = at(s0 + g + u * w);
        pts.push(add2(q.p, q.n, oo - e));
      });
      pts.push(add2(at(s1 - g).p, at(s1 - g).n, oo - 0.11));
      pts.push(add2(at(s1 - g - 0.05).p, at(s1 - g - 0.05).n, din));
      pts.push(add2(at(s0 + g + 0.05).p, at(s0 + g + 0.05).n, din));
      return area(pts) < 0 ? pts.reverse() : pts;
    };
    const zm = za + (zb - za) * (0.38 + r() * 0.3);
    const ob = o - 0.03 - r() * 0.04;
    const ot = o - 0.09 - r() * 0.06;
    if ([ob, o, ot].some((oo) => selfCrosses(prof(oo)))) return null;
    add(`wall${k}_slabs`, m, `loft([(${f(za)}, ${poly2(prof(ob))}), (${f(zm)}, ${poly2(prof(o))}), (${f(zb)}, ${poly2(prof(ot))})], segs=${us.length + 4})`);
    for (const i of idxIn(s0 + g, s1 - g)) face[i] = Math.max(face[i], o);
    return { zm, o };
  };
  const pick = () => {
    const x = r();
    return SLAB_MATS[k - 1][x < 0.5 ? 0 : x < 0.93 ? 1 : 2];
  };
  // columns: start just after a cleft so a column never straddles one
  let s = arc[Math.max(0, keep.findIndex((v, i) => v && !keep[(i + 1) % N]))] + 0.3;
  const s1end = s + total - 0.2;
  while (s < s1end - 0.5) {
    const w = Math.min(0.8 + r() * 0.85, s1end - s);
    const s1 = s + w;
    const ii = idxIn(s, s1).concat([at(s).i, at(s1).i]);
    if (ii.some((i) => keep[i])) {
      s += 0.35;
      continue;
    }
    // how far this column stands out: mostly a little in or out, now and then a jutting buttress
    const o = clamp(r() < 0.14 ? 0.08 + r() * 0.04 : -0.06 + r() * 0.12, -0.07, 0.12);
    const topZ = zt + 0.03 - (r() < 0.16 ? 0.06 + r() * 0.08 : 0);
    if (r() < 0.48 && h > 1) {
      const zs = z0 + 0.3 + (h - 0.3) * (0.3 + r() * 0.35);
      const lo = slab(s, s1, z0, zs + 0.03, o, pick());
      const o2 = clamp(o + (r() - 0.62) * 0.14, -0.07, 0.12);
      slab(s, s1, zs, topZ, o2, pick(), 0.04 + r() * 0.08);
      if (lo && lo.o - o2 > 0.03) WALL_STEPS.push({ k, ...at((s + s1) / 2), z: zs + 0.03, o: (lo.o + o2) / 2 });
    } else slab(s, s1, z0, topZ, o, pick());
    const c = at(s1);
    WALL_CRACKS.push({ k, p: c.p, n: c.n, face: face[c.i], zt });
    s = s1;
  }
}

// ---------------------------------------------------------------- shared prototypes (placed with inst())
const PROTO = new Map(); // name -> { expr, at: [], rot: [], scale: [] }
const proto = (name, expr) => PROTO.set(name, { expr, at: [], rot: [], scale: [] });
const place = (name, p, h, yaw = 0, s = [1, 1, 1], tilt = [0, 0]) => {
  const q = PROTO.get(name);
  if (!q) throw new Error(`no prototype ${name}`);
  q.at.push(`(${XY(p)},${f(h)})`);
  q.rot.push(`(${f(tilt[0])},${f(tilt[1])},${f(yaw)})`);
  q.scale.push(`(${f(s[0])},${f(s[1])},${f(s[2])})`);
};

// rocks: four rounded shapes (two lobes or one, cut flat on top and softened) with a moss cap on the flat top
// (unit size; scaled per rock). Organic parts keep smooth normals; the crease at the moss rim stays crisp.
const ROCK_SM = 'smooth(angle=56)';
/** a rounded rock: union of lobes [r, sx, sy, sz, x, y, z], cut flat at height top (tilted by tilt deg), softened */
const rockShape = (lobes, top, tilt, m, dec) =>
  `union([${lobes.map(([rr, sx, sy, sz, x, y, z]) => `icosphere(${f(rr)}, subdiv=1) | scale(${f(sx)},${f(sy)},${f(sz)}) | move(${f(x)},${f(y)},${f(z)})`).join(', ')}]) | cut(box(6, 6, 3, z0=0) | rot(${f(tilt)},0,0) | move(0,0,${f(top)})) | subsurf(levels=1) | decimate(ratio=${f(dec)}) | ${MAT[m]}`;
const mossCap = (rr, sx, sy, x, y, z, tilt = 0) => `icosphere(${f(rr)}, subdiv=1) | scale(${f(sx)},${f(sy)},0.3) | rot(${f(tilt)},0,0) | move(${f(x)},${f(y)},${f(z - rr * 0.08)}) | decimate(ratio=0.45) | ${MAT.moss}`;
proto('rock_boulder', `union([${rockShape([[1, 1.2, 1, 0.82, 0, 0, 0.3], [0.62, 1.1, 1, 0.9, 0.62, 0.28, 0.2]], 0.86, 0, 'cliff', 0.065)}, ${mossCap(0.78, 1.15, 0.95, 0.08, 0.04, 0.86)}]) | ${ROCK_SM}`);
proto('rock_warm', `union([${rockShape([[0.95, 1.1, 0.95, 0.85, 0, 0, 0.26], [0.7, 1, 1.1, 0.8, -0.55, -0.3, 0.16], [0.5, 1, 1, 0.9, 0.5, -0.35, 0.1]], 0.74, -7, 'cliff_warm', 0.06)}, ${mossCap(0.66, 1.2, 1.0, -0.1, -0.05, 0.75, -7)}]) | ${ROCK_SM}`);
proto('rock_slab', `union([${rockShape([[1, 1.25, 1, 0.5, 0, 0, 0.1], [0.7, 1, 1.15, 0.5, -0.55, 0.35, 0.06]], 0.36, 4, 'stone_dark', 0.07)}, ${mossCap(0.62, 1.35, 1.0, -0.15, 0.12, 0.37, 4)}]) | ${ROCK_SM}`);
proto('rock_small', `union([${rockShape([[1, 1.2, 1, 0.8, 0, 0, 0.26]], 0.78, 5, 'cliff', 0.12)}, ${mossCap(0.66, 1.15, 0.95, 0.04, 0.02, 0.79, 5).replace('subdiv=1', 'subdiv=0').replace(' | decimate(ratio=0.45)', '')}]) | ${ROCK_SM}`);
proto('rock_small_warm', `union([${rockShape([[1, 1.1, 1, 0.78, 0, 0, 0.24]], 0.72, -6, 'cliff_warm', 0.12)}, ${mossCap(0.6, 1.2, 1.0, -0.04, 0, 0.73, -6).replace('subdiv=1', 'subdiv=0').replace(' | decimate(ratio=0.45)', '')}]) | ${ROCK_SM}`);
proto('rock_tall', `union([${rockShape([[0.5, 1.05, 0.72, 2.2, 0, 0, 0.55], [0.38, 1, 0.8, 1.9, 0.26, 0.12, 0.35]], 1.42, 18, 'cliff', 0.08)}, ${mossCap(0.32, 1.25, 0.85, 0.04, 0, 1.44, 18)}]) | ${ROCK_SM}`);

/** a rock of size s (about its radius in metres); rocks over ~0.34 m block the player */
function rock(p, s, kind, r, { quiet = true, h } = {}) {
  const rr = kind === 'rock_tall' ? s * 0.55 : s * 1.15;
  const solid = rr > 0.34 && kind !== 'rock_slab';
  const ok = (quiet ? tryClaim : claim)(p, rr, kind, { solid });
  if (!ok) return false;
  // small rocks share a lighter shape (one lobe) in their kind's colour
  const shape = s < 0.25 && kind !== 'rock_tall' ? (kind === 'rock_warm' ? 'rock_small_warm' : 'rock_small') : kind;
  place(shape, p, (h ?? hAt(p)) - 0.04, r() * 360, [s * (0.9 + r() * 0.2), s * (0.9 + r() * 0.2), s * (0.8 + r() * 0.4)], [(r() - 0.5) * 10, (r() - 0.5) * 10]);
  if (solid) obst(p, rr * 0.92, 'low');
  else if (rr > 0.22) obst(p, rr * 0.9, 'edge');
  return true;
}

// trees: broadleaf (three colour mixes), cypress, layered pine, blossom (two), windswept; bushes (three)
/**
 * a tapered, slightly bent trunk (loft) with branches reaching up under the crown and root flares at the
 * base. bend: sideways bow at mid height; lean: how far the top sits off the base (local +x)
 */
const trunkGeo = (seed, { h, r0, r1, lean = 0, bend = 0.06, branches = [], roots = 4, m = 'trunk', dec = 0.3 }) => {
  const r = rng(seed);
  const cx = (u) => lean * u * u + bend * Math.sin(Math.PI * u);
  const cy = (u) => bend * 0.6 * Math.sin(Math.PI * u * 1.3);
  const secs = [0, 0.3, 0.68, 1].map((u) => {
    const rr = (r0 + (r1 - r0) * Math.pow(u, 0.8)) * (u === 0 ? 1.12 : 1);
    const pts = Array.from({ length: 7 }, (_, j) => {
      const a = (j / 7) * 360 + u * 20;
      const k = 0.92 + r() * 0.16;
      return `(${f(cx(u) + Math.cos(deg(a)) * rr * k)},${f(cy(u) + Math.sin(deg(a)) * rr * k)})`;
    });
    return `(${f(h * u - 0.08)}, [${pts.join(',')}])`;
  });
  const out = [`loft([${secs.join(', ')}], segs=7)`];
  for (const [u, yaw, len, up, rb] of branches) {
    const rr = rb ?? r1 * 1.05;
    out.push(`cone(${f(rr)}, ${f(rr * 0.35)}, ${f(len)}, segs=5) | rot(0,${f(90 - up)},0) | rot(0,0,${f(yaw)}) | move(${f(cx(u))},${f(cy(u))},${f(h * u - 0.04)})`);
  }
  for (let k = 0; k < roots; k++) {
    const a = (360 / roots) * k + r() * 40;
    out.push(`cone(${f(r0 * 0.7)}, 0.015, ${f(r0 * (2.6 + r() * 1.4))}, segs=4) | scale(1.7,0.75,1) | rot(0,97,0) | rot(0,0,${f(a)}) | move(0,0,0.14)`);
  }
  return `union([${out.join(', ')}]) | decimate(ratio=${f(dec)}) | ${MAT[m]}`;
};
/**
 * a soft crown: a core and n rounded clumps on a lumpy dome (golden-angle spiral from the top down past the
 * middle), with a few clumps hanging lower at the rim. Light clumps on top, darker underneath (painted
 * light). stretch: the crown streams out toward local +x (windswept)
 */
const clumpCrown = (seed, { cz, rx, ry = rx, rz, n, mats, hang = 3, cr = 0.6, flat = 0.84, lx = 0, stretch = 0, dec = 0.29, sub = 1 }) => {
  const r = rng(seed);
  const M = mats.map((m) => MAT[m]);
  const mn = Math.min(rx, ry);
  const out = [`icosphere(${f(mn * 0.78)}, subdiv=${sub}) | scale(${f(rx / mn)},${f(ry / mn)},${f((rz / mn) * 0.82)}) | move(${f(lx)},0,${f(cz)}) | ${M[1]}`];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const zc = 1 - t * 1.3;
    const rad = Math.sqrt(Math.max(0, 1 - zc * zc)) * (0.88 + r() * 0.24);
    const a = i * ga + r() * 0.6;
    const ca = Math.cos(a);
    const px = lx + ca * rad * rx * 0.62 + stretch * Math.max(0, ca) * rad;
    const s = cr * Math.min(rx, rz) * (0.72 + r() * 0.5) * (zc > 0.6 ? 0.82 : 1);
    const m = zc > 0.42 ? M[2] : zc < -0.05 ? M[0] : i % 2 ? M[1] : M[0];
    out.push(`icosphere(${f(s)}, subdiv=${sub}) | scale(1,${f(0.9 + r() * 0.2)},${f(flat)}) | rot(0,0,${f(r() * 360)}) | move(${f(px)},${f(Math.sin(a) * rad * ry * 0.62)},${f(cz + zc * rz * 0.5 + (r() - 0.5) * 0.08)}) | ${m}`);
  }
  for (let j = 0; j < hang; j++) {
    const a = (j / hang) * 2 * Math.PI + r() * 0.9;
    const s = cr * Math.min(rx, rz) * (0.62 + r() * 0.28);
    const ca = Math.cos(a);
    out.push(`icosphere(${f(s)}, subdiv=${sub}) | scale(1.1,1,${f(flat * 0.88)}) | move(${f(lx + ca * rx * 0.8 + stretch * Math.max(0, ca))},${f(Math.sin(a) * ry * 0.8)},${f(cz - rz * (0.36 + r() * 0.16))}) | ${M[0]}`);
  }
  return `union([${out.join(', ')}]) | decimate(ratio=${f(dec)}) | smooth(angle=60)`;
};
/** stacked soft cones (cypress) or drooping tiers (pine): revolved profiles, each tier its own turn and tilt */
const tiers = (seed, specs, dec = 1) => {
  const r = rng(seed);
  const out = specs.map(([prof, m, segs = 9, dx = 0, dy = 0]) => `revolve([${prof.map(([a, b]) => `(${f(a)},${f(b)})`).join(',')}], segs=${segs}) | rot(${f((r() - 0.5) * 7)},${f((r() - 0.5) * 7)},${f(r() * 40)}) | move(${f(dx)},${f(dy)},0) | ${MAT[m]}`);
  return `union([${out.join(', ')}])${dec < 1 ? ` | decimate(ratio=${f(dec)})` : ''} | smooth(angle=58)`;
};
/** one drooping pine tier at height z, radius R: a hat whose rim hangs below its base */
const pineTier = (z, R, H) => [
  [0, z + H],
  [R * 0.3, z + H * 0.74],
  [R * 0.7, z + H * 0.28],
  [R * 0.97, z - H * 0.1],
  [R * 0.9, z - H * 0.26],
  [R * 0.66, z - H * 0.18],
  [R * 0.3, z - H * 0.02],
  [0, z + H * 0.05],
];
const OAK = ['leaf_tree_dark', 'leaf_tree', 'leaf_tree_light'];
const TREE_PROTOS = {
  oakA: [
    clumpCrown(101, { cz: 2.15, rx: 1.15, rz: 1.0, n: 11, hang: 3, mats: OAK, cr: 0.58 }),
    trunkGeo(11, { h: 1.85, r0: 0.17, r1: 0.08, lean: 0.1, branches: [[0.64, 30, 0.6, 50], [0.72, 200, 0.55, 55], [0.8, 115, 0.42, 62]] }),
  ],
  oakB: [
    clumpCrown(117, { cz: 2.0, rx: 1.0, ry: 1.08, rz: 1.05, n: 10, hang: 3, mats: ['leaf_tree_dark', 'leaf_tree', 'leaf_olive'], cr: 0.62, flat: 0.88 }),
    trunkGeo(12, { h: 1.75, r0: 0.16, r1: 0.08, lean: -0.14, bend: 0.08, branches: [[0.66, 150, 0.58, 50], [0.76, 330, 0.48, 56]] }),
  ],
  oakC: [
    clumpCrown(131, { cz: 1.95, rx: 1.02, rz: 0.88, n: 9, hang: 4, mats: ['leaf_olive', 'leaf_tree', 'leaf_tree_light'], cr: 0.6, flat: 0.8 }),
    trunkGeo(13, { h: 1.65, r0: 0.15, r1: 0.07, lean: 0.12, bend: -0.06, branches: [[0.62, 80, 0.58, 48], [0.74, 250, 0.5, 55]] }),
  ],
  cypress: [
    tiers(141, [
      [[[0, 0.42], [0.3, 0.5], [0.46, 0.72], [0.5, 1.08], [0.4, 1.48], [0.46, 1.62], [0.43, 2.05], [0.3, 2.5], [0.35, 2.62], [0.27, 3.05], [0.14, 3.45], [0, 3.68]], 'leaf_pine', 10],
      [[[0, 1.15], [0.2, 1.22], [0.31, 1.45], [0.32, 1.85], [0.2, 2.2], [0, 2.32]], 'leaf_tree_dark', 8, 0.22, -0.12],
      [[[0, 2.15], [0.15, 2.22], [0.22, 2.45], [0.2, 2.75], [0, 2.92]], 'leaf_tree_dark', 7, -0.16, 0.12],
    ], 0.68),
    trunkGeo(14, { h: 0.65, r0: 0.09, r1: 0.07, bend: 0.01, roots: 3, dec: 0.22 }),
  ],
  pine: [
    tiers(151, [
      [pineTier(0.62, 0.86, 0.62), 'leaf_pine', 10],
      [pineTier(1.18, 0.7, 0.56), 'leaf_pine', 10],
      [pineTier(1.7, 0.54, 0.52), 'leaf_pine', 9],
      [pineTier(2.18, 0.38, 0.5), 'leaf_pine', 8],
      [[[0, 3.15], [0.12, 2.9], [0.24, 2.6], [0.2, 2.5], [0, 2.55]], 'leaf_pine', 7],
    ], 0.72),
    trunkGeo(15, { h: 0.9, r0: 0.11, r1: 0.08, bend: 0.02, roots: 3, dec: 0.25 }),
  ],
  sakuraA: [
    clumpCrown(203, { cz: 1.85, rx: 1.12, rz: 0.82, n: 13, hang: 4, mats: ['leaf_sakura', 'leaf_sakura', 'leaf_sakura_light'], cr: 0.5, flat: 0.8, dec: 0.29 }),
    trunkGeo(16, { h: 1.5, r0: 0.13, r1: 0.06, lean: 0.22, bend: 0.1, m: 'wood_dark', branches: [[0.58, 20, 0.62, 48, 0.07], [0.68, 170, 0.55, 52, 0.06], [0.78, 280, 0.42, 60, 0.05]] }),
  ],
  sakuraB: [
    clumpCrown(227, { cz: 1.7, rx: 0.98, rz: 0.78, n: 12, hang: 3, mats: ['leaf_sakura', 'leaf_sakura_light', 'leaf_sakura_light'], cr: 0.52, flat: 0.82, dec: 0.3 }),
    trunkGeo(17, { h: 1.35, r0: 0.12, r1: 0.06, lean: -0.18, bend: -0.08, m: 'wood_dark', branches: [[0.6, 190, 0.55, 50, 0.06], [0.72, 40, 0.45, 56, 0.05]] }),
  ],
  windswept: [
    clumpCrown(251, { cz: 1.6, rx: 1.0, ry: 0.78, rz: 0.55, n: 9, hang: 2, mats: ['leaf_tree_dark', 'leaf_olive', 'leaf_olive'], cr: 0.62, flat: 0.62, lx: 0.62, stretch: 0.35 }),
    `union([tube([(0,0,-0.08),(0.1,0,0.55),(0.38,0,1.05),(0.74,0,1.38)], r=0.1, segs=6), cone(0.06, 0.02, 0.7, segs=5) | rot(0,62,0) | move(0.38,0,1.05), ${Array.from({ length: 3 }, (_, k) => `cone(0.08, 0.015, 0.36, segs=4) | scale(1,1.5,1) | rot(0,76,0) | rot(0,0,${k * 120 + 50}) | move(0,0,0.04)`).join(', ')}]) | decimate(ratio=0.4) | ${MAT.trunk}`,
  ],
};
/** a bush: a few rounded clumps, darker at the base */
const bushGeo = (seed, n, rr, mats, extra = []) => {
  const r = rng(seed);
  const out = [`icosphere(${f(rr)}, subdiv=1) | scale(1.2,1.05,0.78) | move(0,0,${f(rr * 0.62)}) | ${MAT[mats[0]]}`];
  for (let j = 0; j < n; j++) {
    const a = (360 / n) * j + r() * 40;
    const s = rr * (0.55 + r() * 0.25);
    const top = j === n - 1;
    out.push(`icosphere(${f(s)}, subdiv=1) | scale(1,1,0.82) | move(${f(top ? 0.05 : Math.cos(deg(a)) * rr * 0.72)},${f(top ? -0.04 : Math.sin(deg(a)) * rr * 0.62)},${f(top ? rr * 1.05 : rr * (0.42 + r() * 0.2))}) | ${MAT[mats[top ? 2 : 1 + (j % 2)]]}`);
  }
  return `union([${[...out, ...extra].join(', ')}]) | decimate(ratio=0.26) | smooth(angle=60)`;
};
const BUSHES = {
  bushA: bushGeo(301, 4, 0.4, ['leaf_bush', 'leaf_tree_dark', 'leaf_tree_light']),
  bushB: bushGeo(311, 5, 0.34, ['leaf_tree_dark', 'leaf_bush', 'leaf_bush']),
  bushFlower: bushGeo(321, 4, 0.38, ['leaf_bush', 'leaf_tree_dark', 'leaf_bush'], [
    ...[[0.22, -0.3, 0.42], [-0.26, -0.22, 0.44], [0.05, -0.1, 0.56], [0.3, 0.2, 0.44]].map(([x, y, z], j) => `icosphere(0.08, subdiv=0) | scale(1,1,0.7) | move(${x},${y},${z}) | ${MAT[j === 2 ? 'leaf_flower_white' : 'leaf_flower_pink']}`),
  ]),
};
for (const [k, [c, t]] of Object.entries(TREE_PROTOS)) {
  proto(`tree_${k}_canopy`, c);
  proto(`tree_${k}_trunk`, `${t} | smooth(angle=60)`);
}
for (const [k, e] of Object.entries(BUSHES)) proto(k, e);
if (process.env.GALLERY) {
  // a review sheet of every prototype (rocks, trees, bushes) in rows, for close-up renders
  const G = [];
  let col = 0;
  for (const [name, q] of PROTO) {
    const row = name.startsWith('rock') ? 0 : name.startsWith('tree') ? (col < 4 ? 1 : 2) : 3;
    if (name.startsWith('tree') && name.endsWith('_trunk')) {
      G.push(`g_${name} = ${q.expr} | move(${f((col % 4) * 3)},0,${f(-row * 4)})`);
      col++;
      continue;
    }
    if (name.startsWith('tree')) {
      G.push(`g_${name} = ${q.expr} | move(${f((col % 4) * 3)},0,${f(-row * 4)})`);
      continue;
    }
    const i = G.filter((g) => g.startsWith(name.startsWith('rock') ? 'g_rock' : 'g_bush')).length;
    G.push(`g_${name} = ${q.expr} | move(${f(i * 3)},0,${f(-row * 4)})`);
  }
  mkdirSync('/tmp/isl', { recursive: true });
  writeFileSync('/tmp/isl/gallery.sculta', `${G.join('\n')}\n`);
}
const TREE_R = { oakA: 0.3, oakB: 0.28, oakC: 0.26, cypress: 0.22, pine: 0.24, sakuraA: 0.26, sakuraB: 0.24, windswept: 0.2 };
/** canopy radius at size 1: two trees keep their crowns from merging into one blob */
const CANOPY_R = { oakA: 1.35, oakB: 1.2, oakC: 1.15, cypress: 0.55, pine: 0.8, sakuraA: 1.25, sakuraB: 1.1, windswept: 1.0 };
const crowds = (kind, p, s) => TREES_PLACED.find((q) => dist(q, p) < 0.62 * (CANOPY_R[q.kind] * q.s + CANOPY_R[kind] * s));
const TREES_PLACED = [];
/** a tree at p, size s, its own height, lean and turn; its trunk blocks the player */
function tree(kind, p, s, r, { quiet = true, yaw, lean = 5 } = {}) {
  const tr0 = TREE_R[kind] * Math.max(0.85, s);
  if (crowds(kind, p, s)) {
    if (!quiet) fail(`tree ${kind} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) crowds another`);
    return false;
  }
  const ok = (quiet ? tryClaim : claim)(p, tr0 + 0.05, `tree ${kind}`, { solid: true });
  if (!ok) return false;
  const y = yaw ?? r() * 360;
  const sc = [s * (0.9 + r() * 0.2), s * (0.9 + r() * 0.2), s * (0.88 + r() * 0.3)];
  const tilt = [(r() - 0.5) * lean, (r() - 0.5) * lean];
  place(`tree_${kind}_canopy`, p, hAt(p), y, sc, tilt);
  place(`tree_${kind}_trunk`, p, hAt(p), y, sc, tilt);
  obst(p, tr0);
  TREES_PLACED.push({ ...p, s, kind });
  return true;
}
function bush(p, s, r, kind) {
  const k = kind || ['bushA', 'bushB', 'bushA', 'bushFlower'][Math.floor(r() * 4)];
  if (!tryClaim(p, 0.42 * s, k)) return false;
  place(k, p, hAt(p) - 0.03, r() * 360, [s * (0.9 + r() * 0.2), s * (0.9 + r() * 0.2), s * (0.85 + r() * 0.3)]);
  if (s > 1.15) obst(p, 0.38 * s, 'edge');
  return true;
}
/**
 * a grove: the first tree is the big one, the rest smaller round it, each at its own offset; spots that do
 * not fit are skipped (a grove gives way to paths and the village). Returns how many were planted.
 */
function grove(c, seed, spec) {
  const r = rng(seed);
  let n = 0;
  for (const [kind, dx, dz, s] of spec) {
    const p0 = { x: c.x + dx + (r() - 0.5) * 0.3, z: c.z + dz + (r() - 0.5) * 0.3 };
    // the hand-placed spot first, then a few nearby ones: a grove gives way a little to what is already there
    const spots = [p0];
    for (const rad of [0.35, 0.7]) for (let k = 0; k < 8; k++) spots.push(add2(p0, polar(rad, k * 45 + rad * 50)));
    let ok = false;
    for (const p of spots) {
      ok = kind.startsWith('bush') ? bush(p, s, r, kind === 'bush' ? undefined : kind) : tree(kind, p, s, r);
      if (ok) break;
    }
    n += ok ? 1 : 0;
    if (!ok && process.env.DEBUG_GROVES) {
      const rr = kind.startsWith('bush') ? 0.42 * s : TREE_R[kind] * Math.max(0.85, s) + 0.05;
      const crowd = !kind.startsWith('bush') && crowds(kind, p0, s);
      console.log(`   ${kind} at (${p0.x.toFixed(1)}, ${p0.z.toFixed(1)}): ${crowd ? `crowds ${crowd.kind}` : spotIssues(p0, rr, { solid: !kind.startsWith('bush') }).join(', ')}`);
    }
  }
  return n;
}

// small things baked into merged parts (no instances): grass tufts, flowers, reeds
const TUFTS = [];
const tuft = (p, h, r) => TUFTS.push(`union([cone(0.05, 0, ${f(0.22 * (0.8 + r() * 0.5))}, segs=3) | rot(12,0,0), cone(0.045, 0, ${f(0.18 * (0.8 + r() * 0.5))}, segs=3) | rot(-14,8,0) | move(0.1,0.05,0)]) | rot(0,0,${f(r() * 360)})${TF(p, 0, h)}`);
const FLOWERS = { leaf_flower_pink: [], leaf_flower_yellow: [], leaf_flower_white: [] };
const STEMS = [];
function flowerPatch(c, rad, n, mats, r) {
  let k = 0;
  for (let i = 0; i < n * 3 && k < n; i++) {
    const p = add2(c, polar(rad * Math.sqrt(r()), r() * 360));
    if (spotIssues(p, 0.08, { reserved: false, fp: false }).length || RESERVED.some((q) => dist(p, q) < q.r * 0.6)) continue;
    const h = hAt(p);
    const m = mats[Math.floor(r() * mats.length)];
    FLOWERS[m].push(`box(0.07, 0.07, 0.045) | rot(0,0,${f(r() * 90)}) | move(${XY(p)},${f(h + 0.12 + r() * 0.06)})`);
    if (k % 2 === 0) STEMS.push(`cone(0.06, 0, 0.15, segs=3) | rot(0,0,${f(r() * 120)})${TF(p, 0, h)}`);
    k++;
  }
}
function tuftPatch(c, rad, n, r, opts = {}) {
  for (let i = 0; i < n; i++) {
    const p = add2(c, polar(rad * Math.sqrt(r()), r() * 360));
    if (spotIssues(p, 0.06, { reserved: false, fp: false, ...opts }).length) continue;
    tuft(p, hAt(p) - 0.02, r);
  }
}
const REEDS = [];
function reeds(c, n, r) {
  for (let i = 0; i < n; i++) {
    const p = add2(c, polar(0.25 * r(), r() * 360));
    const h = 0.45 + r() * 0.35;
    REEDS.push(`cone(0.025, 0.008, ${f(h)}, segs=3) | rot(${f((r() - 0.5) * 16)},${f((r() - 0.5) * 16)},0)${TF(p, 0, hAt(p) - 0.08)}`);
  }
}

// ---------------------------------------------------------------- water: stream, cascades, spring, pond, outlet,
// the big fall, crossings, the water wheel
{
  const r = rng(808);
  const banks = [];
  for (const run of RUNS) {
    const h = TIERS[run.k];
    add('stream', 'water_pond', `extrude2d(${poly2(ribbon(run.pts, STREAM_W / 2))}, z0=${f(h - 0.1)}, z1=${f(h - 0.07)})`);
    add('stream_bed', 'cliff_dark', `extrude2d(${poly2(ribbon(run.pts, STREAM_W / 2 + 0.06))}, z0=${f(h - 0.24)}, z1=${f(h - 0.18)})`);
    for (let i = 1; i < run.pts.length - 1; i += 2) {
      const n = perp(unit(sub2(run.pts[i + 1], run.pts[i - 1])));
      for (const sd of [-1, 1]) {
        const q = add2(run.pts[i], n, sd * (STREAM_W / 2 + 0.1 + r() * 0.08));
        if (crossingAt(q) || r() < 0.5 || tierOf(q) !== run.k) continue;
        banks.push(`icosphere(${f(0.09 + r() * 0.07)}, subdiv=0) | scale(1.35,1,0.6) | rot(0,0,${f(r() * 180)}) | move(${XY(q)},${f(h)})`);
        if (run.k <= 1 && r() < 0.18) reeds(add2(q, n, sd * 0.14), 4, r);
        else if (r() < 0.25) tuft(add2(q, n, sd * 0.2), h - 0.02, r);
      }
    }
  }
  add('bank_stones', 'stone', `union([${banks.join(', ')}])`);
  // cascades: a lip, a thin sheet down the wall and foam at its foot
  CASCADES.forEach((c) => {
    const hi = TIERS[c.hi];
    const lo = TIERS[c.lo];
    const n = c.out;
    const yaw = yawAlong(perp(n));
    const q = add2(c.p, n, 0.16);
    add('cascades', 'water_fall', `union([box(${f(STREAM_W + 0.02)}, 0.26, 0.035, z0=-0.02) | rot(-50,0,0)${TF(add2(c.p, n, 0.02), yaw, hi - 0.1)}, box(${f(STREAM_W - 0.04)}, 0.05, ${f(hi - lo + 0.02)}, z0=${f(lo - 0.12)})${TF(q, yaw)}])`);
    add('cascade_foam', 'mist_puff', `icosphere(0.36, subdiv=1) | scale(1.5,1.1,0.45)${TF(add2(q, n, 0.22), yaw, lo - 0.05)}`);
    for (const sd of [-1, 1]) {
      const sq = add2(add2(q, perp(n), sd * (STREAM_W / 2 + 0.22)), n, 0.1);
      add('cascade_stones', 'stone_dark', `icosphere(0.2, subdiv=0) | scale(1.2,1,0.9) | rot(0,0,${f(r() * 90)})${TF(sq, 0, lo + 0.05)}`);
    }
  });
  // spring: a pool in a ring of stones, a bamboo spout from a mossy boulder behind it
  {
    const s = WATER.spring;
    const h = TIERS[3];
    add('spring', 'water_pond', `cyl(${f(s.r)}, 0.03, segs=16, at=(${XY(s)},0), z0=${f(h - 0.1)})`);
    add('spring_bed', 'cliff_dark', `cyl(${f(s.r + 0.05)}, 0.06, segs=16, at=(${XY(s)},0), z0=${f(h - 0.24)})`);
    const ring = [];
    for (let k = 0; k < 13; k++) {
      const a = (k / 13) * 360;
      const q = add2(s, polar(s.r + 0.08, a));
      if (lineDist(q, STREAM.slice(0, 6)) < STREAM_W / 2 + 0.06) continue;
      ring.push(`icosphere(${f(0.13 + r() * 0.06)}, subdiv=0) | scale(1.3,1,0.65) | rot(0,0,${f(a)}) | move(${XY(q)},${f(h)})`);
    }
    add('spring_stones', 'stone', `union([${ring.join(', ')}])`);
    const back = WATER.springRock;
    claim(back, 0.32, 'spring boulder', { water: false });
    place('rock_boulder', back, h - 0.05, 30, [0.42, 0.4, 0.5]);
    obst(back, 0.32, 'low');
    const sd = unit(sub2(s, back));
    add('spring_spout', 'leaf_olive', `cyl(0.035, 0.62, segs=6, axis=y) | rot(0,0,${f(yawAlong(sd) + 90)})${TF(add2(back, sd, 0.42), 0, h + 0.4)}`);
    add('spring_fall', 'water_fall', `box(0.05, 0.05, 0.42, z0=${f(h - 0.08)})${TF(add2(back, sd, 0.72))}`);
  }
  // pond: water, bed, a ring of stones (open where the stream comes in and the outlet leaves), lily pads, reeds
  {
    const pd = WATER.pond;
    add('pond', 'water_pond', `cyl(${f(pd.r)}, 0.03, segs=22, at=(${XY(pd)},0), z0=-0.1)`);
    add('pond_bed', 'cliff_dark', `cyl(${f(pd.r + 0.05)}, 0.06, segs=22, at=(${XY(pd)},0), z0=-0.24)`);
    const ring = [];
    const K = Math.round((2 * Math.PI * pd.r) / 0.42);
    for (let k = 0; k < K; k++) {
      const a = (k / K) * 360;
      const q = add2(pd, polar(pd.r + 0.08, a));
      if (lineDist(q, STREAM) < STREAM_W / 2 + 0.1 || lineDist(q, OUTLET) < OUTLET_W / 2 + 0.1) continue;
      ring.push(`icosphere(${f(0.12 + r() * 0.07)}, subdiv=0) | scale(1.35,1,0.6) | rot(0,0,${f(a)}) | move(${XY(q)},0.01)`);
    }
    add('pond_stones', 'stone', `union([${ring.join(', ')}])`);
    const pads = [];
    for (const [a, rr, s] of [
      [40, 0.7, 0.16],
      [70, 0.95, 0.12],
      [200, 0.55, 0.14],
      [235, 1.0, 0.18],
      [300, 0.8, 0.13],
    ])
      pads.push(`cyl(${f(s)}, 0.015, segs=7) | move(${XY(add2(pd, polar(rr, a)))},-0.07)`);
    add('lily_pads', 'leaf_tree_light', `union([${pads.join(', ')}])`);
    add('lily_flowers', 'leaf_flower_pink', `union([icosphere(0.045, subdiv=0) | move(${XY(add2(pd, polar(0.7, 40)))},-0.04), icosphere(0.04, subdiv=0) | move(${XY(add2(pd, polar(1.0, 235)))},-0.04)])`);
    for (const a of [120, 150, 330]) reeds(add2(pd, polar(pd.r + 0.22, a)), 6, r);
    add('outlet', 'water_pond', `extrude2d(${poly2(ribbon(OUTLET_RUN, OUTLET_W / 2))}, z0=-0.1, z1=-0.07)`);
    add('outlet_bed', 'cliff_dark', `extrude2d(${poly2(ribbon(OUTLET_RUN, OUTLET_W / 2 + 0.06))}, z0=-0.24, z1=-0.18)`);
    const ob = [];
    for (let i = 2; i < OUTLET_RUN.length - 2; i += 2) {
      const n = perp(unit(sub2(OUTLET_RUN[i + 1], OUTLET_RUN[i - 1])));
      for (const sd of [-1, 1]) {
        const q = add2(OUTLET_RUN[i], n, sd * (OUTLET_W / 2 + 0.1));
        if (crossingAt(q) || r() < 0.3) continue;
        ob.push(`icosphere(${f(0.1 + r() * 0.07)}, subdiv=0) | scale(1.35,1,0.6) | rot(0,0,${f(r() * 180)}) | move(${XY(q)},0)`);
      }
    }
    add('bank_stones', 'stone_dark', `union([${ob.join(', ')}])`);
  }
  // the big waterfall off the east edge (sheets widening as they fall into the mist)
  {
    const e = OUTLET_EDGE;
    const d = OUTLET_DIR;
    const w = OUTLET_W;
    const yaw = yawAlong(perp(d));
    const sheets = [
      [w + 0.06, -0.05, -2.6, 0.08],
      [w + 0.22, -2.45, -6.2, 0.24],
      [w + 0.42, -6.0, -10.6, 0.44],
      [w + 0.66, -10.4, -15.0, 0.66],
      [w + 0.95, -14.8, -18.4, 0.9],
    ];
    const parts = [`box(${f(w + 0.02)}, 0.32, 0.035, z0=-0.06) | rot(-58,0,0)${TF(add2(e, d, 0.04), yaw, -0.03)}`];
    for (const [ww, top, bot, off] of sheets) parts.push(`box(${f(ww)}, 0.05, ${f(top - bot)}, z0=${f(bot)})${TF(add2(e, d, off), yaw)}`);
    add('waterfall', 'water_fall', `union([${parts.join(', ')}])`);
    for (let i = 0; i < 3; i++) MIST.push({ ...add2(add2(e, d, 1.0 + i * 0.3), perp(d), (i - 1) * 0.8), h: -17.8 + i * 0.3, s: 1.4 - i * 0.2 });
  }
  // crossings: a little plank bridge with hand rails, or stepping stones
  for (const c of CROSSINGS) {
    const h = hAt(c);
    const yaw = yawAlong(c.d);
    const n = perp(c.d);
    if (c.bridge) {
      const planks = [];
      const k = Math.floor(c.len / 0.22);
      for (let i = 0; i <= k; i++) {
        const u = -c.len / 2 + (i / k) * c.len;
        const lift = 0.05 * (1 - (2 * u) / c.len) * (1 + (2 * u) / c.len);
        planks.push(`box(0.2, ${f(c.width + 0.1 + (r() - 0.5) * 0.06)}, 0.05, z0=${f(h - 0.02 + lift)}) | rot(0,0,${f(yaw + (r() - 0.5) * 3)}) | move(${XY(add2(c, c.d, u))},0)`);
      }
      add('bridges', 'wood', `union([${planks.join(', ')}])`);
      for (const sd of [-1, 1]) {
        add('bridges', 'wood_dark', boxAB(add2(c, c.d, -c.len / 2 - 0.1), add2(c, c.d, c.len / 2 + 0.1), 0.1, h - 0.16, h - 0.02, sd * (c.width / 2 - 0.08)));
        const rail = [];
        for (const u of [-c.len / 2 + 0.08, 0, c.len / 2 - 0.08]) rail.push(`box(0.08, 0.08, 0.66, z0=${f(h - 0.05)}) | move(${XY(add2(add2(c, c.d, u), n, sd * (c.width / 2 + 0.06)))},0)`);
        add('bridge_rails', 'wood_dark', `union([${rail.join(', ')}])`);
        add('bridge_rails', 'wood', boxAB(add2(add2(c, c.d, -c.len / 2), n, sd * (c.width / 2 + 0.06)), add2(add2(c, c.d, c.len / 2), n, sd * (c.width / 2 + 0.06)), 0.07, h + 0.56, h + 0.64));
      }
      FP.push({ ...c, r: c.len / 2, tag: 'bridge' });
    } else {
      const st = [];
      const k = Math.max(2, Math.round(c.len / 0.5));
      for (let i = 0; i < k; i++) {
        const u = -c.len / 2 + ((i + 0.5) / k) * c.len;
        const q = add2(add2(c, c.d, u), n, (i % 2 ? 0.12 : -0.12) + (r() - 0.5) * 0.08);
        st.push(`cyl(${f(0.24 + r() * 0.05)}, 0.14, segs=7, z0=${f(h - 0.16)}) | scale(1.15,1,1) | rot(0,0,${f(yaw + r() * 60)}) | move(${XY(q)},0)`);
      }
      add('stepping_stones', 'stone', `union([${st.join(', ')}])`);
      FP.push({ ...c, r: c.len / 2, tag: 'stepping stones' });
    }
  }
  // the water wheel on the outlet, its lower paddles in the water; anim_roll_y_ turns it about SCULTA y
  // (three.js z): the axle lies across the flow, which runs east here
  {
    const c = WATER.wheel;
    const R = 0.78;
    const C = `${XY(c)},0.74`;
    const paddles = [];
    for (let k = 0; k < 10; k++) paddles.push(`box(${f(R * 0.72)}, 0.34, 0.04) | move(${f(R * 0.58)},0,0) | rot(0,${k * 36 + 18},0)`);
    RAW.push(
      `anim_roll_y_wheel = union([torus(${f(R)}, 0.035, segs=14, rings=3) | rot(90,0,0) | move(0,-0.15,0) | ${MAT.wood_dark}, torus(${f(R)}, 0.035, segs=14, rings=3) | rot(90,0,0) | move(0,0.15,0) | ${MAT.wood_dark}, union([${paddles.join(', ')}]) | ${MAT.wood}, cyl(0.12, 0.4, segs=8, axis=y) | ${MAT.wood_dark}, cyl(0.04, 0.9, segs=6, axis=y) | ${MAT.wood_dark}]) | smooth(angle=40) | move(${C}) | pivot((${C}))`,
    );
    for (const sd of [-1, 1]) {
      const q = add2(c, { x: 0, z: 1 }, sd * (OUTLET_W / 2 + 0.12));
      add('wheel_frame', 'wood_dark', `box(0.12, 0.12, 0.98, z0=-0.1)${TF(q)}`);
      add('wheel_frame', 'wood', `box(0.22, 0.16, 0.08, z0=0.86)${TF(q)}`);
      claim(q, 0.12, 'wheel frame post', { water: false });
      obst(q, 0.12, 'low');
    }
    const fa = add2(c, { x: -1, z: 0 }, 1.05);
    const fb = add2(c, { x: -1, z: 0 }, 0.55);
    add('wheel_flume', 'wood', boxAB(fa, fb, 0.34, 0.86, 0.9));
    add('wheel_flume', 'wood_dark', boxAB(fa, fb, 0.05, 0.86, 1.0, 0.17));
    add('wheel_flume', 'wood_dark', boxAB(fa, fb, 0.05, 0.86, 1.0, -0.17));
    add('wheel_flume', 'wood_dark', `box(0.08, 0.08, 0.92, z0=-0.05)${TF(add2(fa, { x: 1, z: 0 }, 0.05))}`);
    add('wheel_fall', 'water_fall', `box(0.05, 0.28, 0.2, z0=0.68)${TF(fb)}`);
  }
}

// ---------------------------------------------------------------- stone stairs (steps in a notch, mossy)
const STAIR_FEET = []; // a rock and grass either side of every stair foot (placed with the other dressing)
{
  const r = rng(909);
  for (const s of STAIR) {
    const rise = s.yb - s.ya;
    const N = Math.max(4, Math.round(rise / 0.15));
    const t = s.L / N;
    const yaw = yawAlong(s.n);
    const steps = { stone: [], stone_dark: [] };
    const moss = [];
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) * t;
      const top = s.ya + ((i + 0.5) / N) * rise;
      const q = add2(add2(s.a, s.d, u), s.n, (r() - 0.5) * 0.05);
      const w = s.width + 0.12 + (r() - 0.5) * 0.1;
      // worn steps: rounded nosing, each a touch out of square, tilted and a centimetre high or low
      const wear = (r() - 0.5) * 0.024;
      steps[i % 3 === 1 ? 'stone_dark' : 'stone'].push(`box(${f(w)}, ${f(t + 0.03)}, ${f(top - s.ya + 0.3 + wear)}, z0=${f(s.ya - 0.3)}) | bevel(top_rim, 0.045, segs=2) | rot(${f((r() - 0.5) * 2.2)},${f((r() - 0.5) * 2.2)},0) | rot(0,0,${f(yaw + (r() - 0.5) * 4)}) | move(${XY(q)},0)`);
      if (r() < 0.45) {
        const sd = r() < 0.5 ? -1 : 1;
        const mq = add2(add2(s.a, s.d, u - t * 0.3), s.n, sd * (s.width / 2 - 0.12 - r() * 0.2));
        moss.push(`icosphere(${f(0.12 + r() * 0.08)}, subdiv=0) | scale(1.6,1,0.18) | rot(0,0,${f(yaw)}) | move(${XY(mq)},${f(top - 0.005)})`);
      }
    }
    for (const [m, list] of Object.entries(steps)) add(`stairs_${s.name}`, m, `union([${list.join(', ')}])`);
    if (moss.length) add('stair_moss', 'moss', `union([${moss.join(', ')}])`);
    // the flight's outside part sits between rubble cheeks; a rock and grass at the foot
    const uw = s.uWall ?? s.L * 0.5;
    for (const sd of [-1, 1]) {
      const a = add2(add2(s.a, s.n, sd * (s.width / 2 + 0.16)), s.d, 0.1);
      const b = add2(add2(s.a, s.n, sd * (s.width / 2 + 0.16)), s.d, uw + 0.2);
      add('stair_cheeks', 'stone_dark', `loft([(${f(s.ya - 0.2)}, ${poly2(ribbon([a, b], 0.16))}), (${f(s.ya + rise * 0.12)}, ${poly2(ribbon([add2(a, s.d, 0.3), b], 0.13))}), (${f(s.ya + (uw / s.L) * rise + 0.1)}, ${poly2(ribbon([add2(b, s.d, -0.2), b], 0.1))})], segs=4)`);
      const L = dist(a, b);
      for (let u = 0.2; u < L; u += 0.4) obst(add2(a, s.d, u), 0.14, 'edge');
    }
    for (const sd of [-1, 1]) STAIR_FEET.push({ ...add2(add2(s.a, s.n, sd * (s.width / 2 + 0.6)), s.d, 0.1), kind: sd > 0 ? 'rock_boulder' : 'rock_slab' });
  }
}

// ---------------------------------------------------------------- paths: dirt lanes, a boardwalk, stepping
// stones, the stone square
const SPAN = (a, b) => [
  { x: a[0], z: a[1] },
  { x: b[0], z: b[1] },
];
const BOARDWALK = SPAN([5.2, -2.3], [9.9, -3.05]); // across the damp ground by the stream (T1)
const STONEWALK = SPAN([10.9, -7.9], [9.7, -10.6]); // stepping stones up the north-east ledge
const inSpan = (p, span, m) => segDist(p, span[0], span[1]) < m;
{
  const r = rng(1111);
  for (const [pi, path] of PATHS.entries()) {
    const pts = resampleLine(smoothLine(path.points, 2), 0.95);
    const runs = [];
    let cur = [];
    const flush = () => {
      if (cur.length > 1) runs.push(cur);
      cur = [];
    };
    for (const p of pts) {
      const skip =
        stairAt(p) ||
        nearStair(p, 0.05) ||
        crossingAt(p) ||
        dist(p, PLAZA_CENTER) < PLAZA_RADIUS - 0.05 ||
        (path.main && (inSpan(p, BOARDWALK, 0.05) || inSpan(p, STONEWALK, 0.05))) ||
        (cur.length && Math.abs(hAt(p) - hAt(cur[cur.length - 1])) > 0.01);
      if (skip) flush();
      else cur.push(p);
    }
    flush();
    for (const run of runs) {
      const h = hAt(run[0]);
      const wv = run.map(() => (path.width / 2) * (0.9 + r() * 0.12));
      // a soft, rounded edge: the dirt slopes down into the grass, a little wider at its foot
      add('paths', 'dirt', `loft([(${f(h - 0.035)}, ${poly2(ribbon(run, (i) => wv[i] + 0.1))}), (${f(h + 0.008)}, ${poly2(ribbon(run, (i) => wv[i]))})], segs=${run.length * 2})`);
      // pebbles scattered along both borders, in little twos and threes
      for (let i = 1; i < run.length - 1; i += 2) {
        if (r() < 0.45) continue;
        const d = unit(sub2(run[i + 1], run[i - 1]));
        const n = perp(d);
        const sd = r() < 0.5 ? -1 : 1;
        const k = r() < 0.35 ? 2 : 1;
        for (let j = 0; j < k; j++) {
          const q = add2(add2(run[i], n, sd * (wv[i] + 0.05 + r() * 0.08)), d, (j - 0.5) * 0.16 * (k - 1));
          if (!spotIssues(q, 0.08, { lane: false, reserved: false, fp: false }).length) add('path_pebbles', j ? 'stone_dark' : 'stone', `icosphere(${f(0.045 + r() * 0.05)}, subdiv=0) | scale(${f(1.2 + r() * 0.4)},1,0.55) | rot(0,0,${f(r() * 180)}) | move(${XY(q)},${f(h - 0.005)})`);
        }
      }
    }
  }
  // the boardwalk: planks on two beams
  {
    const [a, b] = BOARDWALK;
    const d = unit(sub2(b, a));
    const L = dist(a, b);
    const h = hAt(a);
    const planks = [];
    for (let u = 0.1; u < L; u += 0.24) {
      const q = add2(a, d, u);
      if (crossingAt(q)) continue;
      planks.push(`box(0.21, ${f(1.6 + (r() - 0.5) * 0.08)}, 0.05, z0=${f(h - 0.03)}) | rot(0,0,${f(yawAlong(d) + (r() - 0.5) * 2)}) | move(${XY(q)},0)`);
    }
    add('boardwalk', 'wood', `union([${planks.join(', ')}])`);
    for (const sd of [-1, 1]) add('boardwalk', 'wood_dark', boxAB(a, b, 0.09, h - 0.12, h - 0.02, sd * 0.62));
  }
  // stepping stones through the grass
  {
    const [a, b] = STONEWALK;
    const n = perp(unit(sub2(b, a)));
    const st = [];
    for (let u = 0; u <= dist(a, b) + 1e-6; u += 0.55) {
      const q = add2(add2(a, unit(sub2(b, a)), u), n, (r() - 0.5) * 0.3);
      st.push(`cyl(${f(0.3 + r() * 0.08)}, 0.06, segs=8, z0=${f(hAt(q) - 0.03)}) | scale(1.2,1,1) | rot(0,0,${f(r() * 90)}) | move(${XY(q)},0)`);
      if (r() < 0.6) tuft(add2(q, n, (r() < 0.5 ? -1 : 1) * 0.5), hAt(q) - 0.02, r);
    }
    add('path_stones', 'stone', `union([${st.join(', ')}])`);
  }
  // the village square: round paving with a darker curb and setts, a sun inlay where the centrepiece goes
  {
    const c = PLAZA_CENTER;
    const h = c.y;
    add('plaza', 'stone', `cyl(${f(PLAZA_RADIUS + 0.05)}, 0.05, segs=40, at=(${XY(c)},0), z0=${f(h - 0.03)})`);
    add('plaza_curb', 'stone_dark', `pipe(${f(PLAZA_RADIUS + 0.2)}, ${f(PLAZA_RADIUS + 0.02)}, 0.07, segs=36) | align_z0(${f(h - 0.035)}) | move(${XY(c)},0)`);
    const seams = [];
    for (let k = 0; k < 10; k++) {
      const a = k * 36 + 7;
      seams.push(boxAB(add2(c, polar(PLAZA_RADIUS * 0.5, a)), add2(c, polar(PLAZA_RADIUS - 0.1, a)), 0.035, h + 0.016, h + 0.026));
    }
    seams.push(`pipe(${f(PLAZA_RADIUS * 0.5)}, ${f(PLAZA_RADIUS * 0.5 - 0.04)}, 0.01, segs=30) | align_z0(${f(h + 0.016)}) | move(${XY(c)},0)`);
    add('plaza_seams', 'stone_dark', `union([${seams.join(', ')}])`);
    const cp = DECOR_SPOTS.centerpiece;
    add('plaza_inlay', 'cliff_warm', `union([pipe(1.25, 1.1, 0.012, segs=24) | align_z0(${f(h + 0.018)}) | move(${XY(cp)},0), cyl(0.42, 0.012, segs=12, at=(${XY(cp)},0), z0=${f(h + 0.018)})])`);
  }
}

// ---------------------------------------------------------------- small props
const LAMPS_OURS = [];
/** a wooden lantern post with a little roofed lamp box, 1.55 m tall */
function lanternPost(p, yaw, tag = 'lantern post', quiet = false) {
  if (!(quiet ? tryClaim : claim)(p, 0.14, tag, { solid: true })) return false;
  const a = placer(p, yaw, hAt(p));
  a('lantern_posts', 'wood_dark', 'union([box(0.1, 0.1, 1.3, z0=-0.05), box(0.24, 0.24, 0.05, z0=1.24)])');
  a('lantern_posts', 'glow_lantern', 'box(0.17, 0.17, 0.2, z0=1.29)');
  a('lantern_posts', 'roof_teal', 'cone(0.22, 0.02, 0.14, segs=4, z0=1.48) | rot(0,0,45)');
  a('lantern_posts', 'stone', 'cyl(0.13, 0.1, segs=6, z0=-0.03)');
  obst(p, 0.14, 'low');
  LAMPS_OURS.push(p);
  return true;
}
/** stone lantern, 1.05 m (s 1) tall */
function stoneLantern(p, s, tag = 'stone lantern') {
  const tall = s > 0.85;
  claim(p, 0.24 * s, tag, { solid: tall });
  const a = placer(p, 15, hAt(p));
  a('stone_lanterns', 'stone', `union([cyl(${f(0.21 * s)}, ${f(0.1 * s)}, segs=6, z0=0), cyl(${f(0.075 * s)}, ${f(0.42 * s)}, segs=6, z0=${f(0.09 * s)}), box(${f(0.36 * s)}, ${f(0.36 * s)}, ${f(0.06 * s)}, z0=${f(0.5 * s)})])`);
  a('stone_lanterns', 'stone_dark', `union([cone(${f(0.33 * s)}, ${f(0.04 * s)}, ${f(0.2 * s)}, segs=6, z0=${f(0.8 * s)}), icosphere(${f(0.055 * s)}, subdiv=0) | move(0,0,${f(1.03 * s)})])`);
  a('stone_lanterns', 'glow_lantern', `box(${f(0.2 * s)}, ${f(0.2 * s)}, ${f(0.24 * s)}, z0=${f(0.56 * s)})`);
  obst(p, 0.24 * s, tall ? 'low' : 'edge');
}
/** a wooden fence from a to b (posts every ~1.1 m, one or two rails), knee-to-hip high: edge circles */
function fence(a, b, r, { gapAt = [], rails = 2, tag = 'fence' } = {}) {
  const L = dist(a, b);
  const n = Math.max(1, Math.round(L / 1.1));
  const d = unit(sub2(b, a));
  const posts = [];
  const railsE = [];
  const ok = [];
  for (let i = 0; i <= n; i++) {
    const q = add2(lerp2(a, b, i / n), perp(d), (r() - 0.5) * 0.05);
    ok[i] = !gapAt.some((g) => Math.abs(i / n - g) < 0.5 / n) && !spotIssues(q, 0.1, {}).length;
    if (!ok[i]) continue;
    const h = hAt(q);
    posts.push(`box(0.08, 0.08, ${f(0.82 + (r() - 0.5) * 0.1)}, z0=-0.05) | rot(${f((r() - 0.5) * 6)},${f((r() - 0.5) * 6)},${f(yawAlong(d))}) | move(${XY(q)},${f(h)})`);
    FP.push({ ...q, r: 0.1, tag });
    obst(q, 0.12, 'edge');
    ok[i] = q;
  }
  for (let i = 0; i < n; i++) {
    if (!ok[i] || !ok[i + 1]) continue;
    const h = hAt(ok[i]);
    for (let k = 0; k < rails; k++) railsE.push(boxAB(ok[i], ok[i + 1], 0.05, h + 0.32 + k * 0.3, h + 0.38 + k * 0.3));
    obst(lerp2(ok[i], ok[i + 1], 0.5), 0.12, 'edge');
  }
  if (posts.length) add('fences', 'wood_dark', `union([${posts.join(', ')}])`);
  if (railsE.length) add('fences', 'wood', `union([${railsE.join(', ')}])`);
}
function bench(p, yaw, tag = 'bench') {
  claim(p, 0.5, tag);
  const a = placer(p, yaw, hAt(p));
  a('benches', 'wood', 'union([box(1.2, 0.36, 0.06, z0=0.4), box(1.2, 0.05, 0.3, at=(0,0.17,0), z0=0.52)])');
  a('benches', 'wood_dark', 'union([box(0.07, 0.34, 0.42, at=(0.5,0,0), z0=0), box(0.07, 0.34, 0.42, at=(-0.5,0,0), z0=0), box(0.07, 0.05, 0.5, at=(0.5,0.17,0), z0=0.4), box(0.07, 0.05, 0.5, at=(-0.5,0.17,0), z0=0.4)])');
  obst(local(p, yaw, 0.35, 0), 0.3, 'edge');
  obst(local(p, yaw, -0.35, 0), 0.3, 'edge');
}
function barrel(p, r, tag = 'barrel') {
  if (!tryClaim(p, 0.27, tag, { solid: true })) return fail(`prop ${tag} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)}): ${spotIssues(p, 0.27, { solid: true }).join(', ')}`);
  const a = placer(p, r() * 360, hAt(p));
  a('barrels', 'wood', 'revolve([(0,0),(0.22,0),(0.27,0.35),(0.22,0.7),(0,0.7)], segs=8)');
  a('barrels', 'wood_dark', 'pipe(0.265, 0.21, 0.05, segs=8) | align_z0(0.5)');
  obst(p, 0.27, 'low');
}
function crate(p, s, yaw, z = null, tag = 'crate') {
  if (z === null) {
    claim(p, 0.34 * s, tag, { solid: true });
    obst(p, 0.32 * s, 'low');
  }
  const a = placer(p, yaw, (z ?? 0) + hAt(p));
  a('crates', 'wood', `box(${f(0.46 * s)}, ${f(0.46 * s)}, ${f(0.42 * s)}, z0=0) | bevel(all, 0.015)`);
  a('crates', 'wood_dark', `union([box(${f(0.48 * s)}, 0.04, 0.05, at=(0,${f(-0.215 * s)},0), z0=${f(0.19 * s)}), box(${f(0.48 * s)}, 0.04, 0.05, at=(0,${f(0.215 * s)},0), z0=${f(0.19 * s)})])`);
}
function firewood(p, yaw, tag = 'firewood') {
  claim(p, 0.45, tag, { solid: true });
  const a = placer(p, yaw, hAt(p));
  const logs = [];
  for (let row = 0; row < 3; row++) for (let i = 0; i < 4 - row; i++) logs.push(`cyl(0.075, 0.62, segs=6, axis=y) | move(${f(-0.24 + i * 0.16 + row * 0.08)},0,${f(0.075 + row * 0.13)})`);
  a('firewood', 'trunk', `union([${logs.join(', ')}])`);
  a('firewood', 'wood_dark', 'union([box(0.05, 0.05, 0.6, at=(-0.36,0,0), z0=0), box(0.05, 0.05, 0.6, at=(0.36,0,0), z0=0)])');
  obst(p, 0.42, 'low');
}
function pot(p, r, tag = 'pot') {
  if (!tryClaim(p, 0.18, tag)) return false;
  const a = placer(p, r() * 360, hAt(p));
  a('pots', 'roof_red', 'revolve([(0,0),(0.12,0),(0.16,0.24),(0.14,0.26),(0,0.26)], segs=6)');
  a('pots', r() < 0.5 ? 'leaf_bush' : 'leaf_tree_light', `icosphere(${f(0.15 + r() * 0.05)}, subdiv=0) | scale(1,1,0.9) | move(0,0,0.36)`);
  if (r() < 0.5) a('pots', 'leaf_flower_yellow', 'icosphere(0.05, subdiv=0) | move(0.06,-0.1,0.48)');
  return true;
}
function flagPole(p, h, m, yaw) {
  claim(p, 0.12, 'flag pole', { solid: true });
  const a = placer(p, yaw, hAt(p));
  a('flag_poles', 'wood_dark', `cyl(0.045, ${f(h)}, segs=6, z0=-0.05)`);
  a('flag_poles', 'wood', `icosphere(0.07, subdiv=0) | move(0,0,${f(h)})`);
  a('flags', m, `extrude2d([(0,0),(0.62,0.02),(0.52,-0.17),(0.6,-0.36),(0,-0.36)], z0=-0.008, z1=0.008) | rot(90,0,0) | move(0.05,0,${f(h - 0.06)})`);
  obst(p, 0.12, 'low');
}
/** rope between two 3D points with an optional row of hanging cloth (laundry) or little flags */
function rope(a, ha, b, hb, sag, hang = null, r = rng(5)) {
  const n = 5;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(P3(lerp2(a, b, t), ha + (hb - ha) * t - sag * 4 * t * (1 - t)));
  }
  add('ropes', 'rope', `tube([${pts.join(', ')}], r=0.014, segs=5)`);
  if (!hang) return;
  const yaw = yawAlong(unit(sub2(b, a)));
  const k = Math.max(2, Math.round(dist(a, b) / hang.step));
  for (let i = 1; i < k; i++) {
    const t = i / k;
    const z = ha + (hb - ha) * t - sag * 4 * t * (1 - t);
    const m = hang.mats[(i + hang.off) % hang.mats.length];
    const [w, hh] = hang.size(i, r);
    add('hangings', m, `box(${f(w)}, 0.012, ${f(hh)}, z0=${f(-hh)}) | rot(0,0,${f(yaw)}) | move(${XY(lerp2(a, b, t))},${f(z - 0.01)})`);
  }
}
function signpost(p, yaw, arms) {
  claim(p, 0.13, 'signpost', { solid: true });
  const a = placer(p, yaw, hAt(p));
  a('signposts', 'wood_dark', 'union([box(0.1, 0.1, 1.75, z0=-0.05), cone(0.09, 0.01, 0.1, segs=4, z0=1.7) | rot(0,0,45)])');
  const boards = arms.map(([dir, z]) => `extrude2d([(0.04,0),(0.52,0),(0.62,0.07),(0.52,0.14),(0.04,0.14)], z0=-0.02, z1=0.02) | rot(90,0,0) | move(0,0,${f(z)}) | rot(0,0,${f(dir)})`);
  a('signposts', 'plaster', `union([${boards.join(', ')}])`);
  obst(p, 0.13, 'low');
}
function lowWall(a, b, tag = 'low wall') {
  const h = hAt(a);
  const r = rng(Math.round(Math.abs(a.x * 100 + b.z * 7)));
  const L = dist(a, b);
  const st = [];
  for (let u = 0.15; u < L; u += 0.34) {
    const q = add2(lerp2(a, b, u / L), perp(unit(sub2(b, a))), (r() - 0.5) * 0.05);
    st.push(`icosphere(${f(0.17 + r() * 0.05)}, subdiv=0) | scale(1.3,1,0.85) | rot(0,0,${f(r() * 60)}) | move(${XY(q)},${f(h + 0.1)})`);
    obst(q, 0.2, 'edge');
  }
  add('low_walls', 'stone_dark', `union([${st.join(', ')}])`);
  FP.push({ ...lerp2(a, b, 0.5), r: L / 2, tag });
}

// ---------------------------------------------------------------- the arrival: gate, lanterns, lookout lip
{
  const r = rng(2001);
  const g = DECOR_SPOTS.gate;
  const yaw = yawRy(g.ry);
  const hw = 1.42;
  for (const sd of [-1, 1]) {
    const q = local(g, yaw, sd * hw, 0);
    claim(q, 0.18, 'gate post', { solid: true, reserved: false });
    obst(q, 0.18);
  }
  const G = placer(g, yaw, 0);
  G('gate', 'wood_dark', `union([cyl(0.13, 2.95, segs=8, at=(${f(-hw)},0,0), z0=-0.05), cyl(0.13, 2.95, segs=8, at=(${f(hw)},0,0), z0=-0.05)])`);
  G('gate', 'stone', `union([cyl(0.22, 0.22, segs=8, at=(${f(-hw)},0,0), z0=-0.04), cyl(0.22, 0.22, segs=8, at=(${f(hw)},0,0), z0=-0.04)])`);
  G('gate', 'wood', `union([box(${f(2 * hw + 0.5)}, 0.16, 0.14, z0=2.3), box(0.06, 0.12, 0.42, z0=2.44)])`);
  G('gate_roof', 'roof_teal', 'loft([(2.86, [(-2.05,-0.42),(2.05,-0.42),(2.05,0.42),(-2.05,0.42)]), (3.0, [(-1.96,-0.34),(1.96,-0.34),(1.96,0.34),(-1.96,0.34)]), (3.18, [(-1.7,-0.05),(1.7,-0.05),(1.7,0.05),(-1.7,0.05)])], segs=4)');
  G('gate', 'wood_dark', `union([box(${f(2 * hw + 0.62)}, 0.2, 0.16, z0=2.72), box(0.2, 0.22, 0.24, at=(${f(-hw - 0.4)},0,0), z0=2.7), box(0.2, 0.22, 0.24, at=(${f(hw + 0.4)},0,0), z0=2.7)])`);
  G('gate_sign', 'plaster', 'box(0.6, 0.05, 0.3, at=(0,-0.1,0), z0=2.38)');
  G('gate_sign', 'roof_red', 'box(0.66, 0.04, 0.04, at=(0,-0.13,0), z0=2.68)');
  for (const sd of [-1, 1]) {
    G('gate_lanterns', 'rope', `box(0.015, 0.015, 0.3, at=(${f(sd * 0.86)},0,0), z0=2.0)`);
    G('gate_lanterns', 'glow_lantern', `icosphere(0.15, subdiv=1) | scale(1,1,1.3) | move(${f(sd * 0.86)},0,1.86)`);
    G('gate_lanterns', 'wood_dark', `union([cyl(0.08, 0.04, segs=6, at=(${f(sd * 0.86)},0,0), z0=2.03), cyl(0.07, 0.03, segs=6, at=(${f(sd * 0.86)},0,0), z0=1.66)])`);
  }
  // the lookout lip behind the gate: a bench over the cloud sea, a fence with gaps, a spyglass on a post
  for (const it of LOOKOUT) {
    if (it.kind === 'bench') bench(it, yawFace(it.face), 'lookout bench');
    if (it.kind === 'fence') fence(it.a, it.b, r, { tag: 'lookout fence', gapAt: it.gap || [] });
    if (it.kind === 'spyglass') {
      claim(it, 0.14, 'spyglass', { solid: true });
      const a = placer(it, it.yaw, 0);
      a('spyglass', 'wood_dark', 'box(0.08, 0.08, 1.15, z0=-0.05)');
      a('spyglass', 'stone_dark', 'cyl(0.045, 0.5, segs=8, axis=y) | rot(-12,0,0) | move(0,-0.05,1.2)');
      a('spyglass', 'wood', 'cyl(0.06, 0.12, segs=8, axis=y) | rot(-12,0,0) | move(0,-0.3,1.25)');
      obst(it, 0.14, 'low');
    }
  }
  for (const [p, s] of ARRIVAL_LANTERNS) stoneLantern(p, s, 'arrival lantern');
  flowerPatch({ x: -2.6, z: 15.6 }, 0.8, 10, ['leaf_flower_yellow', 'leaf_flower_white'], r);
  flowerPatch({ x: 2.7, z: 16.0 }, 0.7, 8, ['leaf_flower_pink', 'leaf_flower_white'], r);
  tuftPatch({ x: 0, z: 17.2 }, 2.2, 14, r);
  // the first fork: a signpost pointing to the meadow, the square and the workshop
  signpost(SIGNPOST, 0, [
    [150, 1.42],
    [80, 1.22],
    [-20, 1.02],
  ]);
}

// ---------------------------------------------------------------- set dressing, by area. Spots are hand-placed.
function dressHouse(h, r, extras = {}) {
  const yaw = yawRy(h.house.ry);
  for (const sd of [-1, 1]) pot(local(h.house, yaw, sd * 0.88, h.house.radius + 0.3), r);
  if (extras.crate) crate(local(h.house, yaw, extras.crate[0], extras.crate[1]), 1.0, yaw + 10);
  if (extras.crate2) crate(local(h.house, yaw, extras.crate2[0], extras.crate2[1]), 0.8, yaw + 35, 0.42);
  if (extras.barrel) barrel(local(h.house, yaw, extras.barrel[0], extras.barrel[1]), r);
  if (extras.firewood) firewood(local(h.house, yaw, extras.firewood[0], extras.firewood[1]), yaw + 90);
  if (extras.bench) bench(local(h.house, yaw, extras.bench[0], extras.bench[1]), yaw + (extras.bench[2] || 0), 'house bench');
}
const HOUSE_BY = (slug) => HOUSES.find((h) => h.slug === slug);
{
  // south-west meadow: laundry between the cottages, a vegetable plot, a windmill on the headland
  const r = rng(3001);
  const [la, lb] = LAUNDRY;
  for (const q of [la, lb]) {
    claim(q, 0.1, 'laundry pole', { solid: true });
    add('laundry_poles', 'wood_dark', `box(0.07, 0.07, 1.85, z0=-0.05)${TF(q, 0, hAt(q))}`);
    obst(q, 0.1, 'low');
  }
  rope(la, 1.74, lb, 1.74, 0.18, { step: 0.38, off: 0, mats: ['leaf_cloth', 'leaf_flag_blue', 'leaf_cloth', 'leaf_flag_yellow', 'leaf_cloth'], size: (i, rr) => [0.26 + rr() * 0.12, 0.34 + rr() * 0.22] }, r);
  {
    const { c, yaw } = VEG_PLOT;
    claim(c, 1.45, 'vegetable plot');
    const a = placer(c, yaw, 0);
    a('veg_plot', 'earth', 'union([box(2.4, 0.7, 0.08, at=(0,-0.5,0), z0=-0.03), box(2.4, 0.7, 0.08, at=(0,0.45,0), z0=-0.03)])');
    const greens = [];
    const pumpkins = [];
    for (const ry of [-0.5, 0.45])
      for (let i = 0; i < 6; i++) {
        const x = -1.0 + i * 0.4;
        if (ry > 0 && i % 3 === 2) pumpkins.push(`icosphere(0.12, subdiv=1) | scale(1.2,1.2,0.85) | move(${f(x)},${f(ry)},0.1)`);
        else greens.push(`icosphere(${f(0.12 + r() * 0.05)}, subdiv=0) | scale(1,1,0.8) | move(${f(x)},${f(ry + (r() - 0.5) * 0.1)},0.12)`);
      }
    a('veg_greens', 'leaf_tree_light', `union([${greens.join(', ')}])`);
    a('veg_pumpkins', 'leaf_flower_yellow', `union([${pumpkins.join(', ')}])`);
    a('scarecrow', 'wood_dark', 'union([box(0.06, 0.06, 1.5, at=(1.45,0,0), z0=-0.05), box(0.86, 0.05, 0.05, at=(1.45,0,0), z0=1.12)])');
    a('scarecrow', 'leaf_flag_red', 'box(0.4, 0.14, 0.42, at=(1.45,0,0), z0=0.8)');
    a('scarecrow', 'rope', 'cone(0.3, 0.06, 0.16, segs=8, at=(1.45,0,0), z0=1.42)');
    obst(local(c, yaw, 1.45, 0), 0.25, 'low');
    fence(local(c, yaw, -1.55, -1.05), local(c, yaw, 1.3, -1.05), r, { rails: 1, gapAt: [0.5], tag: 'plot fence' });
    fence(local(c, yaw, -1.55, 1.0), local(c, yaw, -1.55, -1.05), r, { rails: 1, tag: 'plot fence' });
  }
  {
    // windmill, blades facing south (anim_roll_y_: they turn about SCULTA y = three.js z)
    const c = WINDMILL;
    claim(c, 0.62, 'windmill', { solid: true });
    obst(c, 0.6);
    const a = placer(c, 0, 0);
    a('windmill', 'plaster', 'loft([(0, [(-0.55,-0.55),(0.55,-0.55),(0.55,0.55),(-0.55,0.55)]), (2.2, [(-0.38,-0.38),(0.38,-0.38),(0.38,0.38),(-0.38,0.38)])], segs=4)');
    a('windmill', 'wood_dark', 'union([box(0.34, 0.06, 0.6, at=(0,-0.53,0), z0=0), box(0.2, 0.05, 0.24, at=(0,-0.47,0), z0=1.3)])');
    a('windmill_roof', 'roof_red', 'cone(0.6, 0.04, 0.6, segs=4, z0=2.15) | rot(0,0,45)');
    const hub = local(c, 0, 0, 0.62);
    const H = `${XY(hub)},2.05`;
    const blades = [];
    for (let k = 0; k < 4; k++) blades.push(`union([box(0.06, 0.04, 1.15, z0=0.12), box(0.22, 0.02, 0.8, at=(0.12,0,0), z0=0.42)]) | rot(0,${k * 90 + 20},0)`);
    RAW.push(`anim_roll_y_windmill = union([union([${blades.join(', ')}]) | ${MAT.wood}, cyl(0.09, 0.16, segs=8, axis=y) | ${MAT.wood_dark}]) | move(${H}) | pivot((${H}))`);
  }
}
{
  // the workshop garden: the open-sided shed over the origins pair, a bench terrace for the apps pair, the
  // garden gate, crates and barrels where the work is
  const r = rng(4001);
  const sk = (m) => SKILLS.find((s) => s.model === m);
  {
    const a0 = sk('skill-microcontroller');
    const b0 = sk('skill-survey');
    const c = lerp2(a0, b0, 0.5);
    const along = unit(sub2(b0, a0));
    const yaw = yawAlong(along);
    const W = dist(a0, b0) / 2 + 1.3;
    const D = 1.35;
    const facing = { x: Math.sin((a0.ry + b0.ry) / 2), z: Math.cos((a0.ry + b0.ry) / 2) }; // where the skills face
    const fsgn = perp(along).x * facing.x + perp(along).z * facing.z > 0 ? 1 : -1; // +perp(along) is the front?
    const front = { x: perp(along).x * fsgn, z: perp(along).z * fsgn };
    // a lean-to: the roof slopes from the back wall (where its posts stand) down toward the open front,
    // held by braces, so nothing stands between the skills and the lane in front of them
    for (const sx of [-1, 1]) {
      const q = add2(add2(c, along, sx * W), front, -D);
      claim(q, 0.12, 'shed post', { solid: true, reserved: false });
      obst(q, 0.12); // under the roof: the camera keeps out as it does under a canopy
    }
    const sy = yawFace(front);
    const S = placer(c, sy, 0);
    // local frame: +x along the pair (or against it: the shed is symmetric), -y toward the front
    S('shed', 'wood_dark', `union([box(0.16, 0.16, 3.1, at=(${f(-W)},${f(D)},0), z0=-0.05), box(0.16, 0.16, 3.1, at=(${f(W)},${f(D)},0), z0=-0.05), box(${f(2 * W + 0.3)}, 0.14, 0.14, at=(0,${f(D)},0), z0=2.95)])`);
    S('shed', 'wood', `union([box(${f(2 * W - 0.1)}, 0.08, 1.05, at=(0,${f(D + 0.02)},0), z0=0), box(${f(2 * W - 0.1)}, 0.3, 0.05, at=(0,${f(D - 0.1)},0), z0=1.7)])`);
    S('shed', 'wood_dark', `union([box(${f(2 * W - 0.1)}, 0.1, 0.06, at=(0,${f(D + 0.03)},0), z0=1.02), box(${f(2 * W - 0.1)}, 0.1, 0.06, at=(0,${f(D + 0.03)},0), z0=0.48)])`);
    S('shed', 'wood', `union([box(0.08, ${f(D)}, 0.9, at=(${f(-W)},${f(D / 2)},0), z0=0), box(0.08, ${f(D)}, 0.9, at=(${f(W)},${f(D / 2)},0), z0=0)])`);
    S('shed_roof', 'roof_teal', `box(${f(2 * W + 0.6)}, ${f(2 * D + 0.5)}, 0.08, z0=-0.04) | rot(11,0,0) | move(0,0,2.88)`);
    S('shed_braces', 'wood_dark', `union([box(0.08, 1.57, 0.08) | rot(-26.6,0,0) | move(${f(-W)},${f(D - 0.7)},2.35), box(0.08, 1.57, 0.08) | rot(-26.6,0,0) | move(${f(W)},${f(D - 0.7)},2.35)])`);
    S('shed_tools', 'stone_dark', `box(0.42, 0.18, 0.12, at=(-0.6,${f(D - 0.1)},0), z0=1.75)`);
    S('shed_tools', 'roof_red', `box(0.26, 0.2, 0.22, at=(0.5,${f(D - 0.1)},0), z0=1.75)`);
    S('shed_tools', 'rope', `torus(0.14, 0.035, segs=10, rings=4) | move(1.2,${f(D - 0.1)},1.79)`);
    S('shed_light', 'glow_lantern', 'icosphere(0.12, subdiv=1) | scale(1,1,1.3) | move(0,0,2.25)');
    S('shed_light', 'rope', 'box(0.015, 0.015, 0.45, z0=2.38)');
    for (const sx of [-1, 1]) obst(add2(add2(c, along, sx * W), front, -D / 2), 0.14, 'edge');
    // crates and barrels round the shed's back corner
    for (const it of SHED_PROPS) {
      const q = add2(add2(c, along, it.along), front, it.front);
      if (it.kind === 'barrel') barrel(q, r);
      else crate(q, it.s, yaw + it.yaw, it.z ?? null);
    }
  }
  {
    const a0 = sk('skill-laptop');
    const b0 = sk('skill-database');
    const along = unit(sub2(b0, a0));
    const facing = { x: Math.sin(a0.ry), z: Math.cos(a0.ry) };
    const bc = add2(lerp2(a0, b0, 0.5), facing, -2.0);
    for (const sd of [-0.78, 0.78]) bench(add2(bc, along, sd), yawFace(facing), 'apps bench');
  }
  {
    const { p: gp, d: gdir } = GARDEN_GATE;
    const gd = unit(gdir);
    for (const sd of [-1, 1]) {
      const q = add2(gp, perp(gd), sd * 1.22);
      claim(q, 0.1, 'garden gate post', { solid: true });
      obst(q, 0.1);
      add('garden_gate', 'wood_dark', `box(0.12, 0.12, 2.05, z0=-0.05)${TF(q)}`);
    }
    add('garden_gate', 'wood', `box(2.75, 0.12, 0.1, z0=1.95)${TF(gp, yawAlong(perp(gd)))}`);
    add('garden_gate', 'leaf_tree_dark', `union([icosphere(0.22, subdiv=1) | scale(1.6,0.8,0.6) | move(-0.9,0,2.03), icosphere(0.2, subdiv=1) | scale(1.4,0.8,0.6) | move(0.7,0,2.04)])${TF(gp, yawAlong(perp(gd)))}`);
    fence(add2(gp, perp(gd), 1.45), add2(add2(gp, perp(gd), 1.7), gd, 2.6), r, { tag: 'garden fence' });
    fence(add2(gp, perp(gd), -1.45), add2(add2(gp, perp(gd), -1.9), gd, -2.2), r, { tag: 'garden fence' });
  }
  for (const it of GARDEN_PROPS) {
    if (it.kind === 'crate') crate(it, it.s, it.yaw, it.z ?? null);
    if (it.kind === 'barrel') barrel(it, r);
    if (it.kind === 'stoneLantern') stoneLantern(it, it.s, 'garden lantern');
    if (it.kind === 'lanternPost') lanternPost(it, it.yaw, 'garden lantern');
  }
}
{
  // the village square: the old giant tree with a swing, benches, a flag pole, planters, stair-head lanterns
  const r = rng(5001);
  const OT = OLD_TREE;
  claim(OT, 0.8, 'old tree', { solid: true });
  obst(OT, 0.8);
  const h = hAt(OT);
  const g = placer(OT, 0, h);
  g('old_tree', 'trunk', 'loft([(-0.1, [(0.85,0),(0.4,0.7),(-0.42,0.74),(-0.88,0),(-0.4,-0.72),(0.46,-0.66)]), (0.6, [(0.5,0),(0.25,0.44),(-0.26,0.46),(-0.54,0),(-0.25,-0.44),(0.27,-0.42)]), (2.4, [(0.46,0.12),(0.25,0.5),(-0.2,0.48),(-0.38,0.1),(-0.16,-0.28),(0.28,-0.24)]), (3.5, [(0.62,0.38),(0.44,0.62),(0.12,0.6),(0,0.34),(0.18,0.1),(0.48,0.12)])], segs=12)');
  const out = unit(sub2(PLAZA_CENTER, OT)); // the crown leans out over the square
  const limbs = [
    // the swing limb reaches toward the square (local +x after the turn), others up and back
    `cone(0.2, 0.07, 2.4, segs=6) | rot(0,62,0) | move(0.15,0,2.4) | rot(0,0,${f(yawAlong(polar(1, SWING_DIR)))})`,
    `cone(0.2, 0.07, 2.0, segs=6) | rot(0,-48,-30) | move(0.1,0.2,3.0)`,
    `cone(0.18, 0.07, 1.7, segs=6) | rot(46,0,0) | move(0.2,0.4,3.1)`,
    `cone(0.16, 0.06, 1.8, segs=6) | rot(-50,0,8) | move(0.15,-0.1,2.9)`,
  ];
  const roots = [];
  for (let k = 0; k < 7; k++) roots.push(`cone(0.2, 0.03, ${f(1.1 + r() * 0.8)}, segs=5) | scale(1,1.6,1) | rot(0,82,${f(k * 51 + r() * 20)}) | move(0,0,0.08)`);
  g('old_tree', 'trunk', `union([${limbs.join(', ')}, ${roots.join(', ')}])`);
  // the crown: one big cloud of clumps (light on top, dark under the rim) leaning out over the square
  const crownE = clumpCrown(5003, { cz: 4.85, rx: 2.9, rz: 1.75, n: 18, hang: 6, mats: OAK, cr: 0.48, flat: 0.8, dec: 0.28 });
  RAW.push(`old_tree_canopy = ${crownE} | move(${f(out.x * 0.3)},${f(-out.z * 0.3)},0)${TF(OT, 0, h)}`);
  // the swing hangs from the limb toward the square
  const sdir = polar(1, SWING_DIR);
  const sw = add2(OT, sdir, 1.85);
  const swy = yawAlong(perp(sdir));
  claim(sw, 0.35, 'swing');
  add('swing', 'rope', `union([box(0.02, 0.02, 2.75, at=(-0.28,0,0), z0=0.48), box(0.02, 0.02, 2.75, at=(0.28,0,0), z0=0.48)])${TF(sw, swy, h)}`);
  add('swing', 'wood', `box(0.7, 0.24, 0.05, z0=0.45)${TF(sw, swy, h)}`);
  obst(sw, 0.3, 'low');
  lowWall(add2(OT, polar(1.35, 200)), add2(OT, polar(1.35, 300)));
  tuftPatch(OT, 1.8, 10, r, { reserved: false });
  for (const it of SQUARE_PROPS) {
    if (it.kind === 'bench') bench(it, yawFace(it.face), 'square bench');
    if (it.kind === 'pot') pot(it, r);
    if (it.kind === 'flag') flagPole(it, 3.2, it.mat, it.yaw);
    if (it.kind === 'stoneLantern') stoneLantern(it, it.s, 'square lantern');
    if (it.kind === 'lanternPost') lanternPost(it, it.yaw, 'square lantern');
  }
}
{
  // houses: pots by every door, a few working props where they belong
  const r = rng(6001);
  for (const [slug, ex] of Object.entries(HOUSE_DRESS)) dressHouse(HOUSE_BY(slug), r, ex);
  for (const it of LEDGE_PROPS) {
    if (it.kind === 'bench') bench(it, yawFace(it.face), 'ledge bench');
    if (it.kind === 'lanternPost') lanternPost(it, it.yaw, 'ledge lantern');
    if (it.kind === 'stoneLantern') stoneLantern(it, it.s, 'ledge lantern');
  }
}
{
  // the crown: the watchtower (stone base, timber frame with a railed lookout deck, two-tier roof, a weather
  // vane), its door facing the end of the main path; bunting from the deck to a pole by the spring
  const r = rng(8001);
  const TC = TOWER;
  const yaw = yawFace(unit(sub2(TOWER_DOOR, TC)));
  claim(TC, TOWER_R, 'watchtower', { solid: true });
  obst(TC, TOWER_R);
  const h = hAt(TC);
  const T = placer(TC, yaw, h);
  T('tower_base', 'stone', 'loft([(-0.1, [(-1.15,-1.15),(1.15,-1.15),(1.15,1.15),(-1.15,1.15)]), (1.0, [(-1.04,-1.04),(1.04,-1.04),(1.04,1.04),(-1.04,1.04)]), (2.1, [(-0.94,-0.94),(0.94,-0.94),(0.94,0.94),(-0.94,0.94)])], segs=4)');
  T('tower_base', 'stone_dark', 'union([box(2.0, 2.0, 0.14, z0=2.05), box(0.66, 0.1, 1.2, at=(0,-1.08,0), z0=-0.02)])');
  T('tower_door', 'wood_dark', 'box(0.52, 0.06, 1.05, at=(0,-1.14,0), z0=0.02)');
  const posts = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) posts.push(`box(0.14, 0.14, 2.6, at=(${f(sx * 0.78)},${f(sy * 0.78)},0), z0=2.15)`);
  T('tower_frame', 'wood_dark', `union([${posts.join(', ')}, box(1.86, 1.86, 0.1, z0=3.25), box(1.9, 0.06, 0.06, at=(0,-0.93,0), z0=3.85), box(1.9, 0.06, 0.06, at=(0,0.93,0), z0=3.85), box(0.06, 1.9, 0.06, at=(-0.93,0,0), z0=3.85), box(0.06, 1.9, 0.06, at=(0.93,0,0), z0=3.85), cyl(0.03, 0.55, segs=6, z0=6.1)])`);
  T('tower_frame', 'wood', 'union([box(1.7, 0.05, 0.36, at=(0,-0.9,0), z0=3.36), box(1.7, 0.05, 0.36, at=(0,0.9,0), z0=3.36), box(0.05, 1.7, 0.36, at=(-0.9,0,0), z0=3.36), box(0.05, 1.7, 0.36, at=(0.9,0,0), z0=3.36)])');
  T('tower_roof', 'roof_red', 'union([loft([(4.65, [(-1.35,-1.35),(1.35,-1.35),(1.35,1.35),(-1.35,1.35)]), (4.78, [(-1.25,-1.25),(1.25,-1.25),(1.25,1.25),(-1.25,1.25)]), (5.35, [(-0.42,-0.42),(0.42,-0.42),(0.42,0.42),(-0.42,0.42)])], segs=4), loft([(5.3, [(-0.62,-0.62),(0.62,-0.62),(0.62,0.62),(-0.62,0.62)]), (5.4, [(-0.55,-0.55),(0.55,-0.55),(0.55,0.55),(-0.55,0.55)]), (6.15, [(-0.04,-0.04),(0.04,-0.04),(0.04,0.04),(-0.04,0.04)])], segs=4)])');
  T('tower_bell', 'glow_lantern', 'icosphere(0.2, subdiv=1) | scale(1,1,1.25) | move(0,0,4.25)');
  T('tower_bell', 'rope', 'cyl(0.015, 0.3, segs=4, z0=4.4)');
  RAW.push(`anim_spin_vane = union([box(0.5, 0.03, 0.12, at=(0.12,0,0), z0=0) | ${MAT.leaf_flag_yellow}, cone(0.06, 0.0, 0.14, segs=4) | rot(0,90,0) | move(-0.16,0,0.06) | ${MAT.wood_dark}]) | move(${XY(TC)},${f(h + 6.62)}) | pivot((${XY(TC)},${f(h + 6.62)}))`);
  const fp = BUNTING_POLE;
  claim(fp, 0.1, 'bunting pole', { solid: true });
  add('flag_poles', 'wood_dark', `cyl(0.045, 2.9, segs=6, z0=${f(h - 0.05)})${TF(fp)}`);
  obst(fp, 0.1, 'low');
  rope(local(TC, yaw, 0.95, 0.0), h + 3.9, fp, h + 2.8, 0.35, { step: 0.4, off: 1, mats: ['leaf_flag_red', 'leaf_flag_yellow', 'leaf_flag_blue'], size: () => [0.16, 0.2] }, r);
  for (const it of CROWN_PROPS) {
    if (it.kind === 'bench') bench(it, yawFace(it.face), 'crown bench');
    if (it.kind === 'stoneLantern') stoneLantern(it, it.s, 'crown lantern');
  }
}
// yards and pads: a dirt yard in front of every door, a stone pad under every board and skill
for (const h of HOUSES) {
  const yaw = yawRy(h.house.ry);
  const fr = local(h.house, yaw, 0, h.house.radius + 0.1);
  add('yards', 'dirt', `cyl(0.85, 0.035, segs=10, z0=${f(h.house.y - 0.026)}) | scale(1.35,1,1)${TF(fr, yaw)}`);
  add('board_pads', 'stone_dark', `cyl(0.62, 0.04, segs=9, at=(${XY(h.board)},0), z0=${f(h.board.y - 0.028)})`);
}
for (const s of SKILLS) add('skill_pads', 'stone', `cyl(${f(s.pad)}, 0.1, segs=12, at=(${XY(s)},0), z0=${f(s.y - 0.04)}) | bevel(top_rim, 0.03)`);

// ---------------------------------------------------------------- vegetation: groves (hand-placed centres; the
// big tree first) with open meadows between, flower patches along paths and fences, tufts
{
  const miss = [];
  for (const [i, [c, spec]] of GROVES.entries()) {
    const n = grove({ x: c[0], z: c[1] }, 100 + i, spec);
    if (n < spec.length) miss.push(`(${c[0]}, ${c[1]}) ${n}/${spec.length}`);
  }
  if (miss.length) console.log(`   groves only partly planted: ${miss.join('; ')}`);
  const r = rng(9001);
  for (const [c, rad, n, mats] of FLOWER_PATCHES) flowerPatch({ x: c[0], z: c[1] }, rad, n, mats, r);
  for (const [c, rad, n] of TUFT_PATCHES) tuftPatch({ x: c[0], z: c[1] }, rad, n, r);
}
// ---------------------------------------------------------------- terrace wall dressing: rocks at the foot,
// planted ledges, moss, roots and vines hanging from the lip
{
  const r = rng(555);
  for (const w of WALLS) {
    const { k, pts, nrm, face } = w;
    const lo = TIERS[k - 1];
    const hi = TIERS[k];
    for (let i = 0; i < pts.length; i += 2) {
      const p = pts[i];
      if (nearStair(p, 0.7) || nearCascade(p, 1.0)) continue;
      const n = nrm[i];
      const roll = r();
      if (roll < 0.07) {
        const L = 0.35 + r() * (hi - lo) * 0.45;
        const a = add2(p, n, face[i] + 0.03);
        const pts3 = [P3(a, hi - 0.2), P3(add2(a, n, 0.1), hi - 0.2 - L * 0.45), P3(add2(a, n, 0.05 + r() * 0.08), hi - 0.2 - L)];
        add('vines', r() < 0.7 ? 'leaf_bush' : 'trunk', `tube([${pts3.join(', ')}], r=${f(0.035 + r() * 0.02)}, segs=4)`);
      }
      if (roll > 0.9) {
        const q = add2(p, n, face[i] + 0.1);
        const z = lo + (hi - lo) * (0.35 + r() * 0.3);
        const yaw = yawAlong(perp(n));
        add('wall_ledges', r() < 0.5 ? 'cliff_warm' : 'stone_dark', `icosphere(0.34, subdiv=0) | scale(1.4,0.9,0.42) | rot(0,0,${f(r() * 30)})${TF(q, yaw, z)}`);
        if (r() < 0.6) add('wall_ledges', 'leaf_bush', `icosphere(0.2, subdiv=0) | scale(1.3,1,0.8)${TF(add2(q, n, 0.05), yaw, z + 0.2)}`);
        else add('wall_ledges', 'leaf_grass', `union([cone(0.06,0,0.28,segs=3) | rot(14,0,0), cone(0.05,0,0.22,segs=3) | rot(-12,0,0) | move(0.12,0,0)])${TF(q, yaw, z + 0.12)}`);
      }
      if (roll > 0.8 && roll <= 0.845 && !onLane(add2(p, n, 0.35), 0.4)) {
        const q = add2(p, n, face[i] + 0.06);
        place(r() < 0.5 ? 'rock_boulder' : 'rock_warm', q, lo + (hi - lo) * (0.15 + r() * 0.3), r() * 360, [0.5 + r() * 0.25, 0.45 + r() * 0.2, 0.55 + r() * 0.2], [(r() - 0.5) * 20, (r() - 0.5) * 20]);
        obst(add2(p, n, 0.32), 0.22, 'edge');
      }
      if (roll > 0.5 && roll < 0.62) add('wall_moss', 'moss', `icosphere(0.3, subdiv=0) | scale(1.5,0.5,1.1)${TF(add2(p, n, face[i] - 0.03), yawAlong(perp(n)), hi - 0.55 - r() * 0.3)}`);
      // a group of rocks at the foot (two or three)
      if (i % 5 === 0 && r() < 0.42) {
        const base = add2(p, n, 0.45 + r() * 0.25);
        if (tierOf(base) !== k - 1) continue;
        const kinds = r() < 0.5 ? ['rock_boulder', 'rock_slab'] : ['rock_warm', 'rock_boulder', 'rock_slab'];
        kinds.forEach((kind, j) => {
          const q = add2(add2(base, perp(n), (j - 0.8) * 0.55), n, j * 0.12 * (r() - 0.3));
          rock(q, j === 0 ? 0.3 + r() * 0.14 : 0.15 + r() * 0.12, kind, r);
        });
        tuftPatch(base, 0.7, 2, r);
      }
    }
  }
}
// cracks between the wall slabs: vines hanging from the lip, grass tufts growing out; moss on slab ledges
{
  const r = rng(556);
  const tufts = [];
  for (const c of WALL_CRACKS) {
    if (nearStair(c.p, 0.8) || nearCascade(c.p, 1.1)) continue;
    const lo = TIERS[c.k - 1];
    const hi = TIERS[c.k];
    if (r() < 0.16) {
      const L = 0.3 + r() * (hi - lo) * 0.5;
      const a = add2(c.p, c.n, -0.03);
      add('vines', r() < 0.75 ? 'leaf_bush' : 'trunk', `tube([${P3(a, hi - 0.22)}, ${P3(add2(a, c.n, 0.06), hi - 0.22 - L * 0.5)}, ${P3(add2(a, c.n, 0.04 + r() * 0.05), hi - 0.22 - L)}], r=${f(0.03 + r() * 0.015)}, segs=6)`);
    }
    if (r() < 0.3) {
      const z = lo + 0.15 + r() * (hi - lo - 0.75);
      tufts.push(`union([cone(0.05, 0, ${f(0.2 + r() * 0.1)}, segs=3) | rot(38,0,0), cone(0.04, 0, ${f(0.16 + r() * 0.08)}, segs=3) | rot(26,0,24) | move(0.05,0,0)])${TF(add2(c.p, c.n, -0.02), yawFace(c.n), z)}`);
    }
  }
  if (tufts.length) add('wall_ledges', 'leaf_grass', `union([${tufts.join(', ')}])`);
  for (const st of WALL_STEPS) {
    if (nearStair(st.p, 0.8) || nearCascade(st.p, 1.1) || r() < 0.35) continue;
    add('wall_moss', 'moss', `icosphere(${f(0.2 + r() * 0.08)}, subdiv=0) | scale(1.9,0.75,0.32)${TF(add2(st.p, st.n, st.o - 0.02), yawAlong(perp(st.n)), st.z)}`);
  }
}
// the island rim: a lip of rocks and grass tufts along the outline
{
  const r = rng(777);
  const rim = resample(OUTLINE, 1.55);
  const rn = normals(rim);
  const rocks = { cliff: [], cliff_warm: [], stone_dark: [] };
  rim.forEach((p, i) => {
    if (dist(p, OUTLET_EDGE) < 1.0) return;
    const q = add2(p, rn[i], -0.24 - r() * 0.08);
    const s = 0.18 + r() * 0.16;
    const m = ['cliff', 'cliff_warm', 'stone_dark'][Math.floor(r() * 3)];
    rocks[m].push(`icosphere(${f(s * 1.08)}, subdiv=1) | scale(${f(1.3 + r() * 0.4)},1,${f(0.55 + r() * 0.3)}) | decimate(ratio=0.45) | rot(0,0,${f(yawAlong(perp(rn[i])) + (r() - 0.5) * 40)}) | move(${XY(q)},${f(s * 0.18)})`);
    if (r() < 0.35) tuft(add2(q, rn[i], -0.25), -0.02, r);
  });
  for (const [m, list] of Object.entries(rocks)) add('rim_rocks', m, `union([${list.join(', ')}])`);
}

{
  const r = rng(919);
  let nStones = 0;
  for (const [x, z, sz] of STANDING_STONES) {
    const spots = [{ x, z }];
    for (const rad of [0.3, 0.6, 0.9]) for (let k = 0; k < 8; k++) spots.push(add2({ x, z }, polar(rad, k * 45 + rad * 40)));
    const at = spots.find((q) => rock(q, sz, 'rock_tall', r));
    if (!at) console.log(`   standing stone at (${x}, ${z}) skipped: ${spotIssues({ x, z }, sz * 0.55, { solid: sz * 0.55 > 0.34 }).join(', ')}`);
    else {
      nStones++;
      tuftPatch(at, 0.7, 2, r);
    }
  }
  if (nStones < 6) fail(`only ${nStones} standing stones`);
  for (const q of STAIR_FEET) {
    rock(q, 0.2 + r() * 0.08, q.kind, r);
    tuftPatch(q, 0.5, 4, r);
  }
}
// our own lantern posts along the main path, every ~6 m on alternating sides (the seasonal lamp spots stay free)
{
  let side = 1;
  for (const path of MAIN) {
    const pts = resampleLine(path.points, 0.1);
    let run = 3;
    for (let k = 1; k < pts.length; k++) {
      run += dist(pts[k], pts[k - 1]);
      if (run < 6) continue;
      const d = unit(sub2(pts[k], pts[k - 1]));
      for (const sd of [side, -side]) {
        const q = add2(pts[k], perp(d), sd * (path.width / 2 + 1.1));
        if (LAMPS_OURS.some((l) => dist(l, q) < 4.5)) continue;
        if (lanternPost(q, yawAlong(d), 'path lantern', true)) {
          run = 0;
          side = -sd;
          break;
        }
      }
    }
  }
}

// ---------------------------------------------------------------- backdrop: distant islands, peaks, cloud sea
{
  const brng = rng(2024);
  const FAR = [];
  for (let k = 0; k < 9000 && FAR.length < 7; k++) {
    const rr = 36 + 50 * Math.sqrt(brng());
    const a = brng() * 360;
    const p = polar(rr, a);
    const R = 1.8 + (rr / 80) * 5 * (0.6 + brng() * 0.6);
    if (FAR.some((o) => dist(o, p) < o.R + R + 7)) continue;
    if (dist(p, DECOR_SPOTS.sky) < R + 12) continue; // keep the fireworks' sky clear
    FAR.push({ ...p, r: rr, R, top: -7 + brng() * 13 + (rr > 55 ? 3 : 0) });
  }
  const blob = (c, R, n, seed) => {
    const q = rng(seed);
    return Array.from({ length: n }, (_, i) => add2(c, polar(R * (0.88 + q() * 0.24), (i / n) * 360)));
  };
  FAR.forEach((o, i) => {
    const r = rng(3000 + i);
    const ring = blob(o, o.R, 11, 3000 + i);
    add('far_tops', 'grass_light', `extrude2d(${poly2(ring)}, z0=${f(o.top - 0.35)}, z1=${f(o.top)})`);
    const cen = centroid(ring);
    const secs = [
      [o.top - 0.3, 0.98],
      [o.top - o.R * 0.7, 0.8],
      [o.top - o.R * 1.8, 0.5],
      [o.top - o.R * 3.2, 0.2],
      [o.top - o.R * 4.6, 0.03],
    ].map(([z, k]) => `(${f(z)}, ${poly2(ring.map((q) => add2(lerp2(cen, q, k), { x: (r() - 0.5) * o.R * 0.12 * k, z: (r() - 0.5) * o.R * 0.12 * k })))})`);
    add('far_cliffs', i % 3 ? 'cliff' : 'cliff_warm', `loft([${secs.join(', ')}], segs=11)`);
    const pines = [];
    const rounds = [];
    for (let t = 0; t < Math.round(1 + o.R * 0.5); t++) {
      const q = add2(o, polar(o.R * 0.62 * Math.sqrt(r()), r() * 360));
      const s = 0.7 + r() * 0.7;
      if (r() < 0.5) pines.push(`cone(${f(0.6 * s)}, 0, ${f(2.2 * s)}, segs=6, z0=${f(o.top + 0.3 * s)}) | move(${XY(q)},0)`);
      else rounds.push(`icosphere(${f(0.75 * s)}, subdiv=0) | scale(1,1,0.85) | move(${XY(q)},${f(o.top + 1.0 * s)})`);
    }
    if (pines.length) add('far_trees', 'leaf_pine', `union([${pines.join(', ')}])`);
    if (rounds.length) add('far_trees', i % 4 === 1 ? 'leaf_sakura' : 'leaf_tree_dark', `union([${rounds.join(', ')}])`);
    if (i % 4 === 2) {
      const d = unit(o);
      const e = add2(o, d, -o.R * 0.98);
      add('far_falls', 'water_fall', `box(${f(o.R * 0.18)}, 0.08, ${f(o.top + 18)}, z0=-18)${TF(add2(e, d, -0.4), yawAlong(perp(d)))}`);
    }
    MIST.push({ ...o, h: o.top - o.R * 2.4, s: o.R * 0.8 });
  });
  const PEAKS = [
    [84, 205, 22, 16],
    [104, 236, 32, 22],
    [78, 300, 18, 13],
    [116, 324, 35, 25],
    [90, 22, 20, 15],
    [110, 150, 26, 20],
    [118, 62, 22, 18],
  ];
  PEAKS.forEach(([rr, a, hh, w], i) => {
    const pr = rng(6000 + i);
    const c = polar(rr, a);
    const J = Array.from({ length: 8 }, (_, j) => ({ k: 0.75 + pr() * 0.5, a: j * 45 + pr() * 16 }));
    const top = add2(c, { x: (pr() - 0.5) * w * 0.3, z: (pr() - 0.5) * w * 0.3 });
    const ring = (k, z, t = 0, grow = 1) => `(${f(z)}, ${poly2(J.map((q) => add2(lerp2(c, top, t), polar(w * k * q.k * grow, q.a))))})`;
    const H = hh + 22;
    add('peaks', 'mountain', `loft([${ring(1, -22)}, ${ring(0.62, -22 + H * 0.4, 0.4)}, ${ring(0.3, -22 + H * 0.75, 0.75)}, ${ring(0.15, -22 + H * 0.92, 0.92)}, ${ring(0.05, hh, 1)}], segs=8)`);
    add('peaks_snow', 'plaster', `loft([${ring(0.24, -22 + H * 0.8, 0.8, 1.04)}, ${ring(0.15, -22 + H * 0.92, 0.92, 1.1)}, ${ring(0.055, hh + 0.25, 1, 1.15)}], segs=8)`);
  });
  add('cloud_sea', 'mist_sea', 'cyl(180, 0.06, segs=48, z0=-18)');
  const mr = rng(5151);
  const puffs = MIST.map((m) => `icosphere(${f(m.s)}, subdiv=0) | scale(1.6,1.2,0.45) | rot(0,0,${f(mr() * 180)}) | move(${XY(m)},${f(m.h)})`);
  add('mist_puffs', 'mist_puff', `union([${puffs.join(', ')}])`);
}
for (let i = 0; i < TUFTS.length; i += 80) add(`tufts${i / 80}`, 'leaf_grass', `union([${TUFTS.slice(i, i + 80).join(', ')}])`);
for (const [m, list] of Object.entries(FLOWERS)) if (list.length) add('flowers', m, `union([${list.join(', ')}])`);
if (STEMS.length) add('flower_stems', 'leaf_grass', `union([${STEMS.join(', ')}])`);
if (REEDS.length) add('reeds', 'leaf_olive', `union([${REEDS.join(', ')}])`);

// ---------------------------------------------------------------- write the SCULTA script
{
  const L = [];
  L.push('# One floating cliff island in four terraces: generated by scripts/gen-village.mjs from src/village/layout.js.');
  L.push('# Do not edit by hand. SCULTA is Z-up; a three.js ground point (x, z) at height h is SCULTA (x, -z, h).');
  // organic ground (cliffs, rocks, earth, grass lips, beds, pebbles) gets soft normals; built things keep crisp ones
  const ORGANIC = /^(underside|ledges|wall\d|wall_ledges|wall_moss|rim_rocks|bank_stones|pond_stones|spring_stones|cascade_stones|path_pebbles|stair_moss|band\d|top\d|stream_bed|pond_bed|spring_bed|outlet_bed|paths|yards|far_cliffs|far_tops|peaks|old_tree)/;
  const smoothFor = (mat, name = '') =>
    /^glow/.test(mat) ? 'smooth(angle=100)' : /^leaf_flag|^leaf_cloth|^water_/.test(mat) ? 'flat()' : /^leaf_|^mist/.test(mat) ? 'smooth(angle=80)' : ORGANIC.test(name) ? 'smooth(angle=56)' : mat === 'rope' ? 'smooth(angle=70)' : 'smooth(angle=32)';
  for (const [name, { mat, items }] of PARTS) L.push(`${name} = union([\n  ${items.join(',\n  ')}\n]) | ${smoothFor(mat, name)} | ${MAT[mat]}`);
  L.push(...RAW);
  for (const [name, q] of PROTO) {
    if (!q.at.length) continue;
    L.push(`_${name} = ${q.expr}`);
    L.push(`inst(_${name}, at=[${q.at.join(', ')}], rot=[${q.rot.join(', ')}], scale=[${q.scale.join(', ')}], name="${name}")`);
  }
  L.push('');
  writeFileSync(join(root, 'sculta/village.sculta'), L.join('\n'));
  // a review scene for renders (REVIEW=1): no backdrop, plain stand-ins for the houses, boards and skills
  if (process.env.REVIEW) {
    const backdrop = /^(cloud_sea|peaks|far_|mist_puffs)/;
    const R = [];
    for (const [name, { mat, items }] of PARTS) if (!backdrop.test(name)) R.push(`${name} = union([\n  ${items.join(',\n  ')}\n]) | ${smoothFor(mat, name)} | ${MAT[mat]}`);
    R.push(...RAW);
    for (const [name, q] of PROTO) {
      if (!q.at.length) continue;
      R.push(`_${name} = ${q.expr}`);
      R.push(`inst(_${name}, at=[${q.at.join(', ')}], rot=[${q.rot.join(', ')}], scale=[${q.scale.join(', ')}], name="${name}")`);
    }
    const hs = HOUSES.map((h) => `union([box(2.1, 1.9, 1.6, z0=0) | ${MAT.plaster}, cone(1.75, 0.05, 1.0, segs=4, z0=1.6) | rot(0,0,45) | ${MAT.roof_red}, box(0.5, 0.1, 0.9, at=(0,-0.95,0), z0=0) | ${MAT.wood_dark}])${TF(h.house, yawRy(h.house.ry), h.house.y)}`);
    const bs = HOUSES.map((h) => `union([box(0.9, 0.08, 0.6, z0=0.9) | ${MAT.wood}, box(0.08, 0.08, 1.5, at=(-0.35,0,0), z0=0) | ${MAT.wood_dark}, box(0.08, 0.08, 1.5, at=(0.35,0,0), z0=0) | ${MAT.wood_dark}])${TF(h.board, yawRy(h.board.ry), h.board.y)}`);
    const ss = SKILLS.map((k) => `union([cyl(0.7, 1.3, segs=10, z0=0.05) | ${MAT.roof_teal}, box(0.6, 0.1, 0.4, at=(0,-0.7,0), z0=0.8) | ${MAT.glow_lantern}])${TF(k, yawRy(k.ry), k.y)}`);
    const ps = Object.values(PLAZA).map((q) => `union([box(1.0, 0.1, 0.8, z0=0.8) | ${MAT.wood}, box(0.1, 0.1, 1.6, z0=0) | ${MAT.wood_dark}])${TF(q, yawRy(q.ry), q.y)}`);
    R.push(`review_houses = union([${hs.join(', ')}])`, `review_boards = union([${[...bs, ...ps].join(', ')}])`, `review_skills = union([${ss.join(', ')}])`, '');
    writeFileSync('/tmp/isl/review.sculta', R.join('\n'));
  }
}

// ---------------------------------------------------------------- collision data
const r3 = (n) => +n.toFixed(3);
const obstacles = OB.map((o) => ({ x: r3(o.x), z: r3(o.z), r: r3(o.r), ...(o.edge ? { edge: 1 } : {}), ...(o.low ? { low: 1 } : {}) }));
{
  const ground = { x0: GX0, z0: GZ0, cell: CELL, nx: NX, nz: NZ, step: HSTEP, data: Buffer.from(HBYTES).toString('base64') };
  writeFileSync(join(root, 'src/village/trees.json'), `{ "obstacles": [\n${obstacles.map((o) => `  ${JSON.stringify(o)}`).join(',\n')}\n],\n"ground": ${JSON.stringify(ground)}\n}\n`);
}

// ---------------------------------------------------------------- self-checks
const layoutSolids = [
  ...HOUSES.map((h) => ({ x: h.house.x, z: h.house.z, r: h.house.radius })),
  ...HOUSES.map((h) => ({ x: h.board.x, z: h.board.z, r: h.board.radius })),
  ...Object.values(PLAZA).map((p) => ({ x: p.x, z: p.z, r: p.radius })),
  ...SKILLS.map((s) => ({ x: s.x, z: s.z, r: s.radius })),
];
// 3. every item stands on one terrace at its own y, on ground (not water, not void); so do the decor spots
for (const it of ITEMS) {
  const g = hfAt(it.x, it.z);
  if (!(Math.abs(g - it.y) <= 0.05)) fail(`${it.tag}: y ${it.y} but the ground is ${g}`);
  const R = it.pad || it.radius;
  for (let a = 0; a < 360; a += 22.5) {
    const q = add2(it, polar(R, a));
    const gq = hfAt(q.x, q.z);
    if (!(Math.abs(gq - it.y) <= 0.05)) {
      fail(`${it.tag}: its footprint hangs over ${gq === gq ? `ground at ${gq.toFixed(2)}` : 'the void'} at ${a}°`);
      break;
    }
  }
}
for (const [tag, list] of [
  ['lamp', DECOR_SPOTS.lamps],
  ['pole', DECOR_SPOTS.poles],
  ['centerpiece', [DECOR_SPOTS.centerpiece]],
  ['gate', [DECOR_SPOTS.gate]],
  ['spawn', [SPAWN]],
])
  for (const p of list) {
    const g = hfAt(p.x, p.z);
    if (!(Math.abs(g - p.y) <= 0.05)) fail(`${tag} (${p.x}, ${p.z}): y ${p.y} but the ground is ${g}`);
  }
// 2. lane clearance: every path point and stand point >= 1.0 m from any non-edge obstacle; decor spots free
const solids = obstacles.filter((o) => !o.edge);
let laneMin = { d: Infinity };
for (const p of [...PATHS.flatMap((q) => resampleLine(q.points, 0.2)), ...STANDS.map((s) => ({ ...s, stand: true }))])
  for (const o of solids) {
    const d = dist(p, o) - o.r;
    if (d < laneMin.d) laneMin = { d, p, o };
  }
if (laneMin.d < LANE_CLEAR - 1e-3) fail(`lane clearance ${laneMin.d.toFixed(2)} m < ${LANE_CLEAR} (obstacle ${JSON.stringify(laneMin.o)} by ${laneMin.p.stand ? laneMin.p.tag : `path point (${laneMin.p.x.toFixed(2)}, ${laneMin.p.z.toFixed(2)})`})`);
{
  const cp = DECOR_SPOTS.centerpiece;
  for (const path of PATHS) if (lineDist(cp, path.points) - path.width / 2 < 1.7 - 1e-3) fail(`decor centerpiece is ${(lineDist(cp, path.points) - path.width / 2).toFixed(2)} m from a lane`);
  for (const it of [...layoutSolids, ...STANDS.map((s) => ({ ...s, r: 0.32 }))]) if (dist(cp, it) < 1.7 + it.r) fail(`decor centerpiece crowds an item or stand point at (${it.x}, ${it.z})`);
  if (Math.abs(hfAt(cp.x, cp.z) - TIERS[1]) > 0.01) fail('decor centerpiece is not on the plaza terrace');
  for (const [tag, list] of [
    ['lamp', DECOR_SPOTS.lamps],
    ['pole', DECOR_SPOTS.poles],
    ['centerpiece', [cp]],
  ])
    for (const p of list) {
      for (const o of [...obstacles, ...layoutSolids]) if (dist(p, o) < o.r + (tag === 'pole' ? 0.15 : 0.05)) fail(`decor ${tag} (${p.x}, ${p.z}) inside an obstacle ${JSON.stringify(o)}`);
      if (tag !== 'centerpiece' && onLane(p, tag === 'pole' ? 0.15 : 0.02)) fail(`decor ${tag} (${p.x}, ${p.z}) on a walk lane`);
      if (voidAt(p.x, p.z)) fail(`decor ${tag} (${p.x}, ${p.z}) over the void or water`);
    }
  if (DECOR_SPOTS.lamps.length < 12 || DECOR_SPOTS.lamps.length > 18) fail(`${DECOR_SPOTS.lamps.length} lamp spots (want 12-18)`);
  const poleTiers = new Set(DECOR_SPOTS.poles.map((p) => p.y));
  if (DECOR_SPOTS.poles.length < 6 || DECOR_SPOTS.poles.length > 10 || poleTiers.size < 3) fail('pole spots: want 6-10 on 3+ terraces');
  if (Math.abs(len2(DECOR_SPOTS.sky) - 40) > 4) fail(`sky spot ${len2(DECOR_SPOTS.sky).toFixed(1)} m out (want ~40)`);
}
// 1. flood fill from the spawn over the height field (no jumping: up at most STEP_UP between neighbours,
//    never into an obstacle grown by the player's radius)
const FLOOD = (() => {
  const S = 0.125;
  const n = Math.round(45 / S) + 1;
  const X = (i) => -22.5 + i * S;
  const all = [...obstacles, ...layoutSolids];
  const GN = 46;
  const grid = Array.from({ length: GN * GN }, () => []);
  for (const o of all) {
    const reach = o.r + PLAYER_R;
    for (let gx = Math.floor(o.x - reach + 23); gx <= Math.floor(o.x + reach + 23); gx++)
      for (let gz = Math.floor(o.z - reach + 23); gz <= Math.floor(o.z + reach + 23); gz++) if (gx >= 0 && gz >= 0 && gx < GN && gz < GN) grid[gz * GN + gx].push(o);
  }
  const H = new Float32Array(n * n);
  const free = new Uint8Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = X(i);
      const z = X(j);
      H[j * n + i] = hfAt(x, z);
      if (voidAt(x, z)) continue;
      const cell = grid[Math.floor(z + 23) * GN + Math.floor(x + 23)];
      if (cell.some((o) => Math.hypot(x - o.x, z - o.z) < o.r + PLAYER_R)) continue;
      free[j * n + i] = 1;
    }
  const seen = new Uint8Array(n * n);
  const id = (x, z) => Math.round((z + 22.5) / S) * n + Math.round((x + 22.5) / S);
  const s0 = id(SPAWN.x, SPAWN.z);
  if (!free[s0]) fail('the spawn itself is blocked');
  const q = [s0];
  seen[s0] = 1;
  while (q.length) {
    const c = q.pop();
    for (const d of [1, -1, n, -n]) {
      const m = c + d;
      if (m < 0 || m >= n * n || seen[m] || !free[m]) continue;
      if (H[m] - H[c] > STEP_UP) continue;
      seen[m] = 1;
      q.push(m);
    }
  }
  // a stand point counts when a reached sample lies within 0.25 m of it
  const reached = (p) => {
    for (let dz = -0.25; dz <= 0.25 + 1e-6; dz += S) for (let dx = -0.25; dx <= 0.25 + 1e-6; dx += S) if (seen[id(p.x + dx, p.z + dz)]) return true;
    return false;
  };
  let nReached = 0;
  for (let i = 0; i < seen.length; i++) nReached += seen[i];
  return { reached, seen, id, nReached, S };
})();
const unreached = [...STANDS, CROWN].filter((p) => !FLOOD.reached(p));
for (const p of unreached) fail(`unreachable from the spawn without jumping: ${p.tag} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
for (const p of MAIN.flatMap((m) => resampleLine(m.points, 0.5)))
  if (!FLOOD.reached(p)) {
    fail(`main path point (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) unreachable`);
    break;
  }
console.log(
  `1. reachability: ${STANDS.filter((p) => FLOOD.reached(p)).length}/${STANDS.length} stand points (9 boards, 8 skills, 3 square items) ${FLOOD.reached(CROWN) ? 'and the crown ' : ''}reached from the spawn without jumping; ${(FLOOD.nReached * FLOOD.S * FLOOD.S).toFixed(0)} m² walkable`,
);
console.log(`2. lane clearance: nearest non-edge obstacle ${laneMin.d.toFixed(2)} m from a path or stand point (want >= ${LANE_CLEAR}); decor spots clear`);
console.log(`3. item heights: ${ITEMS.length} items and ${DECOR_SPOTS.lamps.length + DECOR_SPOTS.poles.length + 2} decor spots on the height field (±0.05)`);
console.log(`   obstacles ${obstacles.length} (${solids.length} solid, ${obstacles.length - solids.length} edge); crossings: ${CROSSINGS.map((c) => (c.bridge ? 'bridge' : 'stones')).join(', ')}; cascades ${CASCADES.length}; lantern posts ${LAMPS_OURS.length}`);
console.log(`   trees ${TREES_PLACED.length} (${Object.entries(TREES_PLACED.reduce((a, t) => ((a[t.kind] = (a[t.kind] || 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', ')}); materials ${Object.keys(MAT).length}; parts ${PARTS.size + RAW.length}`);

// ---------------------------------------------------------------- plan.png: the height field and the items
{
  mkdirSync('/tmp/isl', { recursive: true });
  const PX = 4;
  const W = NX * PX;
  const Hh = NZ * PX;
  const img = new Uint8Array(W * Hh * 3);
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= W || y >= Hh) return;
    const k = (y * W + x) * 3;
    img[k] = c[0];
    img[k + 1] = c[1];
    img[k + 2] = c[2];
  };
  const tierCol = [
    [158, 210, 128],
    [120, 180, 104],
    [86, 150, 92],
    [58, 118, 82],
  ];
  for (let iz = 0; iz < NZ; iz++)
    for (let ix = 0; ix < NX; ix++) {
      const x = GX0 + ix * CELL;
      const z = GZ0 + iz * CELL;
      const v = HF[iz * NX + ix];
      let c;
      if (v !== v) c = inPoly({ x, z }, OUTLINE) ? (waterDist({ x, z }) < 0.15 ? [70, 150, 225] : [115, 105, 95]) : [26, 32, 50];
      else {
        const k = TIERS.findIndex((t) => Math.abs(t - v) < 0.02);
        c = k >= 0 ? tierCol[k] : [205, 195, 150];
        if (!FLOOD.seen[FLOOD.id(x, z)]) c = [Math.min(255, c[0] * 0.6 + 100), c[1] * 0.45, c[2] * 0.45];
      }
      for (let dy = 0; dy < PX; dy++) for (let dx = 0; dx < PX; dx++) set(ix * PX + dx, iz * PX + dy, c);
    }
  const toPx = (p) => [Math.round(((p.x - GX0) / CELL) * PX), Math.round(((p.z - GZ0) / CELL) * PX)];
  const disc = (p, r, c, ring = false) => {
    const [cx, cy] = toPx(p);
    const R = (r / CELL) * PX;
    for (let y = Math.floor(-R - 1); y <= R + 1; y++)
      for (let x = Math.floor(-R - 1); x <= R + 1; x++) {
        const d = Math.hypot(x, y);
        if (ring ? Math.abs(d - R) < 0.8 : d <= R) set(cx + x, cy + y, c);
      }
  };
  const line = (a, b, c) => {
    const n = Math.ceil((dist(a, b) / CELL) * PX);
    for (let i = 0; i <= n; i++) {
      const [x, y] = toPx(lerp2(a, b, i / n));
      set(x, y, c);
    }
  };
  for (let g = -20; g <= 20; g += 5) {
    line({ x: g, z: -22 }, { x: g, z: 22 }, g ? [70, 80, 100] : [120, 130, 160]);
    line({ x: -22, z: g }, { x: 22, z: g }, g ? [70, 80, 100] : [120, 130, 160]);
  }
  for (const p of PATHS) for (let i = 0; i + 1 < p.points.length; i++) line(p.points[i], p.points[i + 1], p.main ? [255, 240, 110] : [245, 225, 185]);
  for (const t of TREES_PLACED) disc(t, 0.55 * t.s, [30, 90, 40], true);
  for (const o of obstacles) disc(o, o.r, o.edge ? [235, 150, 60] : o.low ? [205, 60, 60] : [140, 25, 25], !!o.edge);
  for (const h of HOUSES) {
    disc(h.house, h.house.radius, [150, 100, 60]);
    disc(add2(h.house, { x: Math.sin(h.house.ry), z: Math.cos(h.house.ry) }, 1.05), 0.22, [255, 255, 255]);
    disc(h.board, h.board.radius, [250, 200, 40]);
  }
  for (const s of SKILLS) {
    disc(s, s.pad, [185, 175, 205], true);
    disc(s, s.radius, [140, 90, 200]);
  }
  for (const q of Object.values(PLAZA)) disc(q, q.radius, [40, 200, 220]);
  for (const s of STANDS) disc(s, 0.18, [255, 255, 255]);
  disc(DECOR_SPOTS.centerpiece, 1.7, [255, 60, 220], true);
  for (const p of DECOR_SPOTS.lamps) disc(p, 0.16, [255, 60, 220]);
  for (const p of DECOR_SPOTS.poles) disc(p, 0.22, [120, 40, 255]);
  disc(DECOR_SPOTS.gate, 0.3, [255, 60, 220], true);
  disc(SPAWN, 0.35, [255, 255, 255], true);
  disc(CROWN, 0.3, [255, 255, 255], true);
  const raw = Buffer.alloc((W * 3 + 1) * Hh);
  for (let y = 0; y < Hh; y++) Buffer.from(img.buffer, y * W * 3, W * 3).copy(raw, y * (W * 3 + 1) + 1);
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, d) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const cc = Buffer.alloc(4);
    cc.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, cc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(Hh, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  writeFileSync('/tmp/isl/plan.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// ---------------------------------------------------------------- 4. build: triangles and size (BUILD=1)
if (process.env.BUILD) {
  const bin = (n) => join(root, 'node_modules/.bin', n);
  let out = '';
  try {
    out = execFileSync(bin('sculta'), ['eval', '--strict', '--scene', '--out', '/tmp/isl/raw.glb', '--render', '/tmp/isl/iso.png', '--view', 'iso', join(root, 'sculta/village.sculta')], { encoding: 'utf8', maxBuffer: 1 << 28 });
  } catch (e) {
    out = `${e.stdout || ''}${e.stderr || ''}`;
  }
  const head = out.split('\n')[0];
  if (!/^OK/.test(head)) fail(`sculta eval: ${out.slice(0, 2000)}`);
  for (const l of out.split('\n')) if (/WT=(?!ok)/.test(l)) fail(`not watertight: ${l.slice(0, 140)}`);
  if (/^OK/.test(head)) {
    execFileSync(bin('gltfpack'), ['-i', '/tmp/isl/raw.glb', '-o', join(root, 'public/models/village.glb'), '-cc', '-kn', '-km']);
    const glb = readFileSync('/tmp/isl/raw.glb');
    const jl = glb.readUInt32LE(12);
    const gj = JSON.parse(glb.subarray(20, 20 + jl).toString('utf8'));
    const meshTris = gj.meshes.map((m) => m.primitives.reduce((s, p) => s + (p.indices !== undefined ? gj.accessors[p.indices].count : gj.accessors[p.attributes.POSITION].count) / 3, 0));
    let tris = 0;
    for (const nd of gj.nodes) if (nd.mesh !== undefined) tris += meshTris[nd.mesh];
    const kb = statSync(join(root, 'public/models/village.glb')).size / 1024;
    console.log(`4. budget: ${Math.round(tris)} triangles (want <= 90000), ${gj.materials.length} materials, village.glb ${kb.toFixed(0)} KB after gltfpack (want <= 650); ${head}`);
    if (tris > 90000) fail(`${Math.round(tris)} triangles > 90k`);
    if (kb > 650) fail(`village.glb ${kb.toFixed(0)} KB > 650 KB`);
  }
}

if (bad) {
  console.error(`${bad} check(s) failed`);
  process.exit(1);
}
console.log('all checks passed');

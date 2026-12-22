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
const list = (pts, h = 0) => `[${pts.map((p) => P(p, h)).join(', ')}]`;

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
  dist(p, workshopEnd) > 1.0;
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
  ['leaves', `sphere(0.3, segs=9, rings=4) | scale(1.15,1.15,0.38) | move(0,0,0.2) | ${S(80)} | ${M('bush', C.tuft, 0.85)}`],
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
  lobes.push(`icosphere(0.3, subdiv=2) | scale(1.15,1.05,0.75) | move(0,0,0.2) | ${M(`bush_${n}`, col, 0.85)}`);
  for (let j = 0; j < 2; j++) {
    const a = j * 160 + pr() * 40;
    lobes.push(`icosphere(${f(0.2 + pr() * 0.05)}, subdiv=2) | scale(1,1,0.8) | move(${f(Math.cos(deg(a)) * 0.27)},${f(Math.sin(deg(a)) * 0.22)},0.16) | ${M(`bush_${n}`, col, 0.85)}`);
  }
  lobes.push(`icosphere(0.17, subdiv=2) | scale(1,1,0.8) | move(0.04,-0.02,0.36) | ${M(`bush_${n}_light`, colLight, 0.85)}`);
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
    ['', `sphere(0.13, segs=8, rings=4) | scale(1.3,1.1,0.45) | ${S(80)} | ${M('flower_leaf', '(0.40,0.70,0.35)', 0.85)}`],
    ['a', `union([icosphere(0.05, subdiv=0, at=(0.07,0.03,0.07)), icosphere(0.045, subdiv=0, at=(0.0,-0.075,0.06))]) | ${S(80)} | ${M(`flower_${k}a`, c1, 0.7)}`],
    ['b', `icosphere(0.045, subdiv=0, at=(-0.08,0.04,0.06)) | ${S(80)} | ${M(`flower_${k}b`, c2, 0.7)}`],
  ], fs);
}
multi('grass_tufts', [
  ['', `cone(0.05, 0, 0.26, segs=3) | rot(12,0,0) | ${S(60)} | ${M('grass_tuft', C.tuft, 0.9)}`],
  ['b', `cone(0.045, 0, 0.2, segs=3) | rot(-14,8,0) | move(0.06,0.04,0) | ${S(60)} | ${M('grass_tuft', C.tuft, 0.9)}`],
  ['c', `cone(0.045, 0, 0.22, segs=3) | rot(-6,-16,0) | move(-0.06,0.03,0) | ${S(60)} | ${M('grass_tuft', C.tuft, 0.9)}`],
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
  const mats = t.map((c, j) => M(`leaf_${v}_${j}`, c, 0.85));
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
  const mats = t.map((c, j) => M(`sakura_${v}_${j}`, c, 0.8));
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
      ['', `revolve([${prof.join(',')}], segs=11) | ${S(50)} | ${M(`pine_${v}`, c, 0.85)}`],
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

writeFileSync(join(root, 'sculta/village.sculta'), L.join('\n'));

const r2 = (n) => +n.toFixed(3);
const obstacles = [
  ...trees.map((t) => ({ x: r2(t.x), z: r2(t.z), r: 0.35 })),
  ...LANTERNS.map((l) => ({ x: r2(l.x), z: r2(l.z), r: 0.2 })),
  ...BEDS.map((b) => ({ x: r2(b.x), z: r2(b.z), r: b.r })),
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
console.log(
  `village: ${trees.length} trees (${[0, 1, 2].map((k) => trees.filter((t) => t.kind === k).length).join('/')}), ${LANTERNS.length} lanterns, ${BEDS.length} beds, ${pebbles.length} pebbles, ${bushes.length} bushes, ${flowers.length} flower clusters, ${tufts.length} tufts, ${obstacles.length} obstacles, ${bad} on paths`,
);

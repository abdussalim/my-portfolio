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

// ---------------------------------------------------------------- edging stones
const STONE_RING = PLAZA_RADIUS - 0.05;
const stoneCount = 44;
const stones = [];
for (let i = 0; i < stoneCount; i++) {
  const a = (360 / stoneCount) * i + 2;
  const p = polar(STONE_RING, a);
  stones.push({ ...p, rz: -a }); // low curb (top 0.07), walkable, also across path mouths
}

// ---------------------------------------------------------------- script
const L = [];
const push = (s) => L.push(s);
push('# Village ground: generated by scripts/gen-village.mjs from src/village/layout.js. Do not edit by hand.');
push('# SCULTA is Z-up; a three.js ground point (x, z) is SCULTA (x, -z).');
push('');
push('# --- floating island base');
push(
  `cliff = revolve([(0,-1.9),(${f(R * 0.7)},-1.9),(${f(R * 0.9)},-1.3),(${f(R * 0.975)},-0.55),(${f(R + 0.05)},-0.12),(0,-0.12)], segs=72) | mat("cliff", color=(0.87,0.70,0.52), roughness=0.95)`,
);
push(
  `rock = revolve([(0,-3.8),(${f(R * 0.18)},-3.65),(${f(R * 0.45)},-3.0),(${f(R * 0.67)},-1.9),(0,-1.9)], segs=48) | mat("rock", color=(0.55,0.47,0.42), roughness=1.0)`,
);
push(`grass = cyl(${f(R - 0.03)}, 0.12, segs=72, z0=-0.12) | mat("grass", color=(0.49,0.84,0.45), roughness=0.9)`);
push(
  `_chunk = icosphere(0.9, subdiv=1) | scale(1, 1, 1.6) | mat("rock", color=(0.55,0.47,0.42), roughness=1.0)`,
);
push('inst(_chunk, at=[(6.5,4.0,-3.1), (-5.2,5.8,-2.9), (2.0,-7.4,-2.8), (-7.6,-2.6,-2.7)], scale=[(1,1,1),(0.8,0.8,0.7),(1.1,1.1,0.8),(0.7,0.7,0.6)], name="rock_chunks")');
push('');
push('# --- plaza');
push(`plaza = cyl(${f(PLAZA_RADIUS)}, 0.06, segs=56, z0=-0.03) | mat("plaza_stone", color=(0.91,0.89,0.85), roughness=0.85)`);
push('plaza_inlay = cyl(0.95, 0.02, segs=32, z0=0.025) | mat("plaza_inlay", color=(0.84,0.81,0.76), roughness=0.85)');
push('_edge = cyl(0.17, 0.07, segs=6, z0=0.0) | scale(1.25, 0.8, 1) | mat("edge_stone", color=(0.65,0.62,0.6), roughness=0.9)');
push(
  `inst(_edge, at=${list(stones)}, rot=[${stones.map((s) => `(0,0,${f(s.rz)})`).join(', ')}], name="plaza_edging")`,
);
push('');
push('# --- dirt paths (flat strips, top at 0.018) and pads');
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
  return `box(${f(L2)}, ${f(p.width)}, 0.048, z0=-0.03) | rot(0,0,${f(rz)}) | move(${f(cx)},${f(-cz)},0)`;
});
push(`paths = union([\n  ${strips.join(',\n  ')}\n]) | mat("dirt", color=(0.89,0.76,0.55), roughness=0.95)`);
push('_house_pad = cyl(1.6, 0.05, segs=28, z0=-0.028) | mat("dirt", color=(0.89,0.76,0.55), roughness=0.95)');
push(`inst(_house_pad, at=${list(HOUSES.map((h) => h.house))}, name="house_pads")`);
push('_board_pad = cyl(0.8, 0.056, segs=20, z0=-0.03) | mat("dirt", color=(0.89,0.76,0.55), roughness=0.95)');
push(`inst(_board_pad, at=${list(HOUSES.map((h) => h.board))}, name="board_pads")`);
const pad = SKILLS[0].pad;
push(
  `_skill_pad = cyl(${f(pad)}, 0.09, segs=24, z0=-0.03) | bevel(top_rim, 0.02) | mat("pad_stone", color=(0.80,0.78,0.74), roughness=0.85)`,
);
push(`inst(_skill_pad, at=${list(SKILLS)}, name="skill_pads")`);
push('');
push('# --- flower beds on the plaza rim (obstacles)');
push('_bed = union([');
push('  cyl(0.4, 0.2, segs=12, z0=0) | mat("bed_stone", color=(0.65,0.71,0.79), roughness=0.85),');
push('  cyl(0.33, 0.06, segs=12, z0=0.18) | mat("soil", color=(0.43,0.28,0.19), roughness=1.0),');
push('  icosphere(0.13, subdiv=0, at=(0.15,0.05,0.27)) | mat("flower_pink", color=(1.0,0.71,0.84), roughness=0.7),');
push('  icosphere(0.12, subdiv=0, at=(-0.12,0.13,0.27)) | mat("flower_amber", color=(0.97,0.72,0.19), roughness=0.7),');
push('  icosphere(0.12, subdiv=0, at=(-0.06,-0.16,0.27)) | mat("flower_red", color=(0.90,0.27,0.23), roughness=0.7),');
push('  icosphere(0.14, subdiv=0, at=(0.0,0.0,0.3)) | mat("leaf2", color=(0.37,0.79,0.43), roughness=0.85)');
push('])');
push(`inst(_bed, at=${list(BEDS)}, name="flower_beds")`);
push('');
push('# --- lantern posts (glow_ lights up at night; obstacles)');
push('_lantern = union([');
push('  cyl(0.13, 0.08, segs=6, z0=0) | mat("lantern_base", color=(0.65,0.62,0.6), roughness=0.9),');
push('  box(0.08, 0.08, 1.0, z0=0.05) | mat("lantern_post", color=(0.43,0.28,0.19), roughness=0.9),');
push('  box(0.2, 0.2, 0.24, z0=1.02) | mat("glow_lantern", color=(1.0,0.86,0.55), emissive=(1.0,0.78,0.45), emissive_strength=1.0, roughness=0.6),');
push('  cone(0.2, 0.02, 0.14, segs=4) | rot(0,0,45) | move(0,0,1.33) | mat("lantern_roof", color=(0.18,0.23,0.33), roughness=0.7)');
push('])');
push(`inst(_lantern, at=${list(LANTERNS)}, name="lanterns")`);
push('');
push('# --- trees');
const protos = [
  [
    '_tree_green = union([',
    '  cyl(0.09, 0.62, segs=6, z0=0) | mat("trunk", color=(0.43,0.28,0.19), roughness=0.9),',
    '  icosphere(0.55, subdiv=1, at=(0,0,0.95)) | mat("leaf", color=(0.25,0.64,0.36), roughness=0.85),',
    '  icosphere(0.36, subdiv=1, at=(0.16,0.08,1.42)) | mat("leaf2", color=(0.37,0.79,0.43), roughness=0.85)',
    '])',
  ],
  [
    '_tree_sakura = union([',
    '  cyl(0.085, 0.6, segs=6, z0=0) | mat("trunk", color=(0.43,0.28,0.19), roughness=0.9),',
    '  icosphere(0.52, subdiv=1, at=(0,0,0.92)) | mat("sakura", color=(1.0,0.71,0.84), roughness=0.8),',
    '  icosphere(0.34, subdiv=1, at=(-0.18,0.1,1.36)) | mat("sakura_light", color=(1.0,0.84,0.91), roughness=0.8)',
    '])',
  ],
  [
    '_tree_pine = union([',
    '  cyl(0.08, 0.4, segs=6, z0=0) | mat("trunk", color=(0.43,0.28,0.19), roughness=0.9),',
    '  cone(0.58, 0.05, 1.0, segs=7) | move(0,0,0.85) | mat("pine", color=(0.13,0.50,0.34), roughness=0.85),',
    '  cone(0.4, 0.02, 0.75, segs=7) | move(0,0,1.45) | mat("pine", color=(0.13,0.50,0.34), roughness=0.85)',
    '])',
  ],
];
const kindNames = ['trees_green', 'trees_sakura', 'trees_pine'];
protos.forEach((proto, k) => {
  const ts = trees.filter((t) => t.kind === k);
  if (!ts.length) return;
  L.push(...proto);
  push(
    `inst(_${kindNames[k].replace('trees_', 'tree_')}, at=${list(ts)}, rot=[${ts.map((t) => `(0,0,${t.rz})`).join(', ')}], scale=[${ts.map((t) => `(${f(t.s)},${f(t.s)},${f(t.s)})`).join(', ')}], name="${kindNames[k]}")`,
  );
});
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
  `village: ${trees.length} trees (${[0, 1, 2].map((k) => trees.filter((t) => t.kind === k).length).join('/')}), ${LANTERNS.length} lanterns, ${BEDS.length} beds, ${stones.length} edging stones, ${obstacles.length} obstacles, ${bad} on paths`,
);

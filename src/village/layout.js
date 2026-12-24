// Village layout, shared by the world (src/village/world.js), the minimap and the ground model generator
// (scripts/gen-village.mjs -> sculta/village.sculta, src/village/trees.json). Units: metres. three.js axes:
// x east, z south (the camera starts south of the spawn looking north), y up. Angles: degrees, atan2(z, x).
//
// One hand-made floating cliff island in four terraces (TIERS):
//   T0 (south rim)    arrival gate and lookout lip, the south-west meadow (2 houses), the skills workshop
//                     garden by the pond and the water wheel (south-east)
//   T1 (centre)       the village square with the old giant tree, the About and Experience boards and the
//                     mailbox; one house west, one east across the stream
//   T2 (west and      a crescent of ledges: two houses on the west ledge, one on the north-east ledge
//       north-east)
//   T3 (north crown)  the watchtower (tallest landmark), the spring, two houses
// The spring's stream runs down the terraces in little cascades into the pond and falls off the east edge.
// Every position below is placed by hand; the generator only checks it and builds the ground around it.

export const TIERS = [0, 1.5, 3.0, 4.5];
const [T0, T1, T2, T3] = TIERS;

export const GROUND_RADIUS = 22.5;
export const PLAZA_RADIUS = 3.6;
export const PLAZA_CENTER = { x: 0, z: 1, y: T1 };
export const SPAWN = { x: 0, z: 12.4, y: T0 }; // just inside the gate, so the camera frames the square through it
/** Set to '/models/player.vrm' once a VRoid (VRM) export of the character is added to public/models. */
export const PLAYER_VRM = null;

/** rotation.y that turns an object's front (+z) toward point t */
const faceTo = (p, t) => +Math.atan2(t.x - p.x, t.z - p.z).toFixed(4);
const angleOf = (p) => +((Math.atan2(p.z, p.x) * 180) / Math.PI).toFixed(1);
const P = (list) => list.map(([x, z]) => ({ x, z }));

// ---------------------------------------------------------------- terrain outlines (sparse; the generator
// rounds them off). Each tier's top is the inside of its outline; T0 is the whole island.
export const ISLAND_OUTLINE = P([
  [0, 19.8], [3.2, 18.7], [6.2, 18.0], [9.6, 17.6], [14.2, 15.6], [17.4, 11.8], [19.4, 7.6], [20.6, 3.0],
  [18.6, -1.0], [21.0, -6.4], [19.2, -11.2], [15.8, -14.8], [11.2, -17.8], [5.6, -19.4], [0, -19.0],
  [-4.6, -19.8], [-9.6, -17.8], [-13.8, -14.4], [-17.8, -11.6], [-19.8, -7.0], [-17.4, -3.4], [-16.0, -0.8],
  [-18.0, 2.2], [-20.6, 5.2], [-19.4, 9.6], [-16.0, 13.2], [-11.2, 15.8], [-7.0, 16.0], [-3.4, 18.6],
]);

export const TIER_SHAPES = [
  {
    tier: 1,
    outline: P([
      [-3.2, 7.6], [0.4, 7.2], [3.8, 7.5], [5.6, 6.0], [6.4, 3.8], [8.8, 3.3], [12.4, 2.9], [15.6, 1.0],
      [18.0, -3.4], [18.4, -7.8], [16.9, -12.2], [13.2, -15.4], [8.2, -17.4], [3.0, -18.0], [-2.0, -18.1],
      [-6.6, -17.6], [-11.4, -15.2], [-15.2, -12.0], [-16.8, -8.0], [-16.4, -4.6], [-14.4, -1.6],
      [-15.2, 1.6], [-13.0, 4.4], [-9.2, 5.1], [-6.0, 5.8],
    ]),
  },
  {
    tier: 2,
    outline: P([
      [-15.0, -4.6], [-12.0, -3.6], [-8.6, -4.2], [-6.4, -5.6], [-3.4, -6.0], [0.2, -5.6], [3.4, -6.0],
      [6.6, -6.8], [9.6, -6.4], [13.0, -6.0], [16.0, -8.6], [15.8, -11.8], [12.6, -14.6], [7.6, -16.4],
      [2.8, -17.0], [-2.0, -17.1], [-6.4, -16.6], [-10.6, -14.4], [-14.4, -11.4], [-15.8, -7.8],
    ]),
  },
  {
    tier: 3,
    outline: P([
      [-9.0, -10.6], [-6.0, -9.2], [-2.0, -8.8], [2.0, -9.0], [5.2, -9.6], [7.6, -11.4], [7.8, -13.6],
      [6.0, -15.6], [2.0, -16.0], [-2.6, -16.0], [-6.6, -15.3], [-9.2, -13.0],
    ]),
  },
];

function inPoly(p, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) ins = !ins;
  }
  return ins;
}
/** Terrace height at a point well inside a terrace (near walls and stairs the height field decides). */
export function tierAt(p) {
  let y = T0;
  for (const s of TIER_SHAPES) if (inPoly(p, s.outline)) y = TIERS[s.tier];
  return y;
}
const withY = (p) => ({ ...p, y: tierAt(p) });

// ---------------------------------------------------------------- water
/** The spring on the crown, its stream down the terraces (a cascade where it crosses a terrace wall), the
 * workshop pond and the outlet that falls off the east edge. Points run downstream. */
export const WATER = {
  spring: { x: 4.9, z: -13.9, r: 0.85, y: T3 },
  stream: P([
    [4.9, -13.1], [5.3, -11.6], [4.9, -10.2], [5.0, -8.6], // crown -> T2
    [5.7, -7.6], [6.2, -6.0], // T2 -> T1
    [7.0, -4.6], [7.8, -2.6], [8.0, -0.4], [7.8, 1.8], [7.9, 4.4], // T1 -> T0
    [8.7, 5.4],
  ]),
  pond: { x: 10.2, z: 6.8, r: 1.55, y: T0 },
  outlet: P([[11.6, 7.6], [13.2, 8.0], [19.4, 8.0]]),
  wheel: { x: 15.0, z: 8.0 }, // the water wheel on the outlet (it runs due east there)
  springRock: { x: 5.7, z: -14.7 }, // the mossy boulder with the bamboo spout behind the spring
};

// ---------------------------------------------------------------- houses and their boards
const HOUSE_SPEC = {
  // slug: house centre, board centre, the point on the path the board faces, terrace
  edunusa: { h: [-12.6, 8.8], b: [-10.1, 7.2], r: [-8.6, 7.6], t: T0 }, // south-west meadow, by the vegetable plot
  sobatpart: { h: [-7.8, 13.4], b: [-5.4, 11.8], r: [-4.2, 11.0], t: T0 }, // south-west meadow, near the arrival
  'istana-block': { h: [-11.4, 1.0], b: [-8.4, 1.9], r: [-7.0, 1.8], t: T1 }, // T1 west, below the west ledge
  asapify: { h: [12.8, -0.4], b: [10.3, 0.8], r: [9.6, 2.0], t: T1 }, // T1 east, across the stream
  mgmp: { h: [-13.2, -6.4], b: [-10.6, -7.4], r: [-9.4, -7.6], t: T2 }, // west ledge, by the west stair
  'zaina-shop': { h: [-12.0, -10.8], b: [-10.0, -8.8], r: [-9.0, -9.6], t: T2 }, // west ledge, under the crown
  instrumeta: { h: [13.8, -10.4], b: [11.0, -10.8], r: [9.8, -10.6], t: T2 }, // north-east ledge
  'heliyon-research': { h: [-7.0, -12.4], b: [-4.8, -10.8], r: [-3.6, -10.3], t: T3 }, // crown, west end
  dkn: { h: [0.9, -14.2], b: [1.1, -11.4], r: [1.1, -10.0], t: T3 }, // crown, beside the watchtower
};
const HOUSE_ORDER = ['edunusa', 'sobatpart', 'istana-block', 'asapify', 'mgmp', 'zaina-shop', 'instrumeta', 'heliyon-research', 'dkn'];

/** Project houses (models /models/<slug>.glb, footprint radius about 1.35) and their notice boards. */
export const HOUSES = HOUSE_ORDER.map((slug) => {
  const s = HOUSE_SPEC[slug];
  const h = { x: s.h[0], z: s.h[1] };
  const b = { x: s.b[0], z: s.b[1] };
  const r = { x: s.r[0], z: s.r[1] };
  return {
    slug,
    angle: angleOf(h),
    house: { ...h, y: s.t, ry: faceTo(h, b), radius: 1.35 },
    board: { ...b, y: s.t, ry: faceTo(b, r), radius: 0.45 },
  };
});

// ---------------------------------------------------------------- skills workshop garden (T0, south-east)
const SKILL_SPEC = [
  // model, group, position, the point it faces
  ['skill-microcontroller', 'origins', [12.0, 12.4], [10.8, 10.6]], // under the workshop shed roof
  ['skill-survey', 'origins', [14.3, 11.6], [13.4, 9.8]],
  ['skill-server-rack', 'servers', [12.6, 4.4], [11.0, 4.9]], // at the foot of the terrace, north of the pond
  ['skill-containers', 'servers', [15.0, 4.6], [14.0, 6.2]],
  ['skill-pipeline', 'delivery', [18.0, 3.2], [16.9, 4.8]], // east of the pond, by the water wheel
  ['skill-vault', 'delivery', [17.5, 6.5], [15.8, 5.9]],
  ['skill-laptop', 'apps', [5.6, 9.2], [6.0, 11.0]], // on the bench terrace by the garden gate
  ['skill-database', 'apps', [8.2, 9.8], [7.8, 11.4]],
];
/** Skill objects (models /models/skill-*.glb with their islet_* parts hidden), each on a round stone pad. */
export const SKILLS = SKILL_SPEC.map(([model, group, [x, z], [tx, tz]]) => ({
  model,
  group,
  angle: angleOf({ x, z }),
  x,
  z,
  y: T0,
  ry: faceTo({ x, z }, { x: tx, z: tz }),
  radius: 1.0,
  pad: 1.15,
}));

// ---------------------------------------------------------------- the village square (T1)
const ARRIVE = { x: 0.6, z: 5.2 }; // where the main stair brings you onto the square
const plazaItem = (model, x, z, t, radius) => ({ model, x, z, y: T1, ry: faceTo({ x, z }, t), radius });
export const PLAZA = {
  about: plazaItem('board-about', 1.0, -2.1, ARRIVE, 0.55),
  experience: plazaItem('board-experience', -3.0, 2.6, { x: 0.4, z: 4.2 }, 0.55),
  contact: plazaItem('mailbox', 3.8, 3.4, { x: 1.4, z: 4.6 }, 0.4),
};

// ---------------------------------------------------------------- stairs (stone; a: foot at ya, b: top at yb)
const st = (name, a, b, width, ya, yb) => ({ name, a: { x: a[0], z: a[1] }, b: { x: b[0], z: b[1] }, width, ya, yb });
export const STAIRS = [
  st('main', [0.4, 11.2], [0.2, 6.6], 2.4, T0, T1), // arrival -> village square
  st('east', [10.8, -3.6], [11.2, -7.3], 2.0, T1, T2), // T1 east -> north-east ledge
  st('crown', [9.6, -12.4], [6.3, -12.5], 2.0, T2, T3), // north-east ledge -> crown
  st('west', [-8.4, -1.2], [-9.2, -5.0], 1.9, T1, T2), // T1 west -> west ledge
];

// ---------------------------------------------------------------- paths (centre lines; main: the main path)
export const PATHS = [
  // the main path: arrival gate -> main stair -> square -> bridge -> east stair -> crown stair -> tower
  { main: true, width: 1.9, points: P([[0, 15.2], [-0.6, 13.6], [0.3, 12.2], [0.4, 11.2]]) },
  { main: true, width: 2.4, points: P([[0.4, 11.2], [0.2, 6.6]]) },
  { main: true, width: 2.2, points: P([[0.2, 6.6], [0.6, 5.2], [1.4, 2.6], [2.6, 0.0], [4.0, -1.8]]) },
  { main: true, width: 1.6, points: P([[4.0, -1.8], [6.0, -2.5], [7.8, -2.7], [9.6, -3.0], [10.8, -3.6]]) },
  { main: true, width: 2.0, points: P([[10.8, -3.6], [11.2, -7.3]]) },
  { main: true, width: 1.5, points: P([[11.2, -7.3], [10.4, -8.8], [9.8, -10.6], [9.6, -12.4]]) },
  { main: true, width: 2.0, points: P([[9.6, -12.4], [6.3, -12.5]]) },
  { main: true, width: 1.7, points: P([[6.3, -12.5], [5.4, -12.0], [3.2, -10.7], [1.0, -10.5], [-1.4, -10.6], [-2.6, -11.1], [-3.3, -12.2]]) },
  // side paths
  { width: 1.4, points: P([[0.4, 17.3], [0, 15.2]]) }, // lookout lip
  { width: 1.5, points: P([[0.0, 12.8], [-2.4, 12.2], [-4.2, 11.0], [-6.4, 9.6], [-8.6, 7.6]]) }, // meadow
  { width: 1.5, points: P([[0.3, 12.4], [2.8, 12.2], [4.8, 11.3], [6.6, 11.5], [8.4, 11.9], [9.8, 11.2], [11.0, 10.7], [12.4, 9.6], [13.0, 7.8], [13.6, 6.4], [15.4, 6.4]]) }, // workshop garden
  { width: 1.4, points: P([[-3.4, 1.8], [-5.6, 1.9], [-7.0, 1.8], [-8.1, 0.4], [-8.4, -1.2]]) }, // square -> west house, west stair
  { width: 1.9, points: P([[-8.4, -1.2], [-9.2, -5.0]]) }, // west stair
  { width: 1.4, points: P([[-9.2, -5.0], [-9.2, -6.6], [-9.4, -7.6], [-9.0, -9.6]]) }, // west ledge
  { width: 1.3, points: P([[-9.2, -6.6], [-6.4, -7.4], [-3.0, -7.4], [0.4, -7.6], [3.4, -7.6], [5.4, -8.1], [7.4, -8.4], [9.0, -8.6], [10.4, -8.8]]) }, // T2 terrace walk
  { width: 1.3, points: P([[9.6, -3.0], [9.4, -1.0], [9.6, 2.0]]) }, // asapify
  { width: 1.3, points: P([[-2.6, -11.1], [-3.6, -10.4]]) }, // heliyon
  { width: 1.2, points: P([[-2.8, -1.3], [-4.7, -2.1]]) }, // under the old tree
];

// ---------------------------------------------------------------- spots kept free for seasonal decorations
/** Every 3-5 m (apart) along the main path (not on stairs or bridges), 0.5 m past the lane's side, sides alternating. */
const segD = (p, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
};
const lineD = (p, pts) => Math.min(...pts.slice(1).map((b, i) => segD(p, pts[i], b)));
/** a spot too near another lane, an item, a place where the player stands, or water */
function crowded(q) {
  if (PATHS.some((p) => lineD(q, p.points) < p.width / 2 + 0.3)) return true;
  const items = [...HOUSES.flatMap((h) => [h.house, h.board]), ...SKILLS, ...Object.values(PLAZA)];
  for (const it of items) {
    const st = { x: it.x + Math.sin(it.ry) * (it.radius + 0.9), z: it.z + Math.cos(it.ry) * (it.radius + 0.9) };
    if (Math.hypot(q.x - it.x, q.z - it.z) < (it.pad || it.radius) + 0.5 || Math.hypot(q.x - st.x, q.z - st.z) < 0.9) return true;
  }
  if (lineD(q, WATER.stream) < 0.8 || lineD(q, WATER.outlet) < 0.9 || Math.hypot(q.x - WATER.pond.x, q.z - WATER.pond.z) < WATER.pond.r + 0.6 || Math.hypot(q.x - WATER.spring.x, q.z - WATER.spring.z) < WATER.spring.r + 0.6) return true;
  return false;
}
function lampSpots() {
  const out = [];
  let side = 1;
  let next = 1.0;
  let run = 0;
  const onStair = (p) =>
    STAIRS.some((s) => {
      const L = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
      const dx = (s.b.x - s.a.x) / L;
      const dz = (s.b.z - s.a.z) / L;
      const u = (p.x - s.a.x) * dx + (p.z - s.a.z) * dz;
      const v = Math.abs((p.x - s.a.x) * -dz + (p.z - s.a.z) * dx);
      return u > -0.4 && u < L + 0.4 && v < s.width / 2 + 0.7;
    });
  for (const path of PATHS.filter((q) => q.main)) {
    for (let i = 0; i + 1 < path.points.length; i++) {
      const a = path.points[i];
      const b = path.points[i + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const dx = (b.x - a.x) / L;
      const dz = (b.z - a.z) / L;
      for (let t = 0; t < L; t += 0.1) {
        run += 0.1;
        if (run < next) continue;
        const c = { x: a.x + dx * t, z: a.z + dz * t };
        const y = tierAt(c);
        for (const sd of [side, -side]) {
          const off = (k) => ({ x: +(c.x - dz * sd * k).toFixed(2), z: +(c.z + dx * sd * k).toFixed(2) });
          const q = off(path.width / 2 + 0.5);
          if (tierAt(q) !== y || tierAt(off(path.width / 2 + 1.3)) !== y) continue;
          if (onStair(q) || LAMP_SKIP.some((s) => Math.hypot(s.x - q.x, s.z - q.z) < s.r) || crowded(q)) continue;
          if (out.some((o) => Math.hypot(o.x - q.x, o.z - q.z) < 3.0)) continue;
          out.push(withY(q));
          side = -sd;
          next = run + 2.2;
          break;
        }
      }
    }
  }
  return out;
}
const LAMP_SKIP = [
  { x: 0, z: 15.7, r: 1.8 }, // the gate
  { x: 0, z: 1, r: 2.2 }, // the square itself
  { x: 7.8, z: -2.7, r: 1.3 }, // bridges
  { x: 5.25, z: -11.6, r: 1.4 },
];
export const DECOR_SPOTS = {
  centerpiece: { x: -1.0, z: 0.6, y: T1 },
  gate: { x: 0, z: 15.7, y: T0, ry: 0 },
  lamps: lampSpots(),
  poles: P([
    [2.1, 16.4], [-3.4, 10.0], [9.4, 13.6], // T0: by the gate, the meadow, the workshop garden
    [-4.6, 3.6], [5.0, 0.6], // T1: the square
    [13.6, -7.4], [-11.4, -4.9], // T2: the ledges
    [-0.4, -12.6], // T3: the crown
  ]).map(withY),
  sky: { x: 8, z: -40 },
};

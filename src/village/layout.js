// Village layout, shared by the world (src/village/world.js) and the ground model generator
// (scripts/gen-village.mjs -> sculta/village.sculta). Units: metres. three.js axes: x east, z south
// (toward the default camera), y up. Angles: degrees, measured as atan2(z, x).
//
// Plaza at the centre with the About board, the Experience board and the Contact mailbox.
// Nine project houses on a ring, each with a notice board (mading) in front, facing the plaza.
// The skills workshop yard lies south of the plaza: eight skill objects in two rows.

export const GROUND_RADIUS = 22;
export const PLAZA_RADIUS = 3.6;
export const SPAWN = { x: 0, z: 4.4 };
/** Set to '/models/player.vrm' once a VRoid (VRM) export of the character is added to public/models. */
export const PLAYER_VRM = null;

const deg = (d) => (d * Math.PI) / 180;
const polar = (r, a) => ({ x: +(Math.cos(deg(a)) * r).toFixed(3), z: +(Math.sin(deg(a)) * r).toFixed(3) });
/** rotation.y that turns an object's front (+z) toward point (tx, tz) */
const faceTo = (x, z, tx = 0, tz = 0) => +Math.atan2(tx - x, tz - z).toFixed(4);

const HOUSE_RING = 12.5;
const BOARD_RING = 9.2;
const HOUSE_ORDER = ['edunusa', 'sobatpart', 'istana-block', 'asapify', 'mgmp', 'zaina-shop', 'instrumeta', 'heliyon-research', 'dkn'];

/** Project houses (models /models/<slug>.glb, footprint radius about 1.25) and their boards. */
export const HOUSES = HOUSE_ORDER.map((slug, i) => {
  const a = 150 + i * 30; // 150° (west-southwest) round the north to 30° (east-southeast)
  const h = polar(HOUSE_RING, a);
  const b = polar(BOARD_RING, a);
  return {
    slug,
    angle: a,
    house: { ...h, ry: faceTo(h.x, h.z), radius: 1.35 },
    board: { ...b, ry: faceTo(b.x, b.z), radius: 0.45 },
  };
});

const SKILL_ROWS = [
  { r: 12.5, angles: [58, 78, 102, 122] },
  { r: 17, angles: [63, 81, 99, 117] },
];
const SKILL_ORDER = [
  ['skill-microcontroller', 'origins'],
  ['skill-survey', 'origins'],
  ['skill-server-rack', 'servers'],
  ['skill-containers', 'servers'],
  ['skill-pipeline', 'delivery'],
  ['skill-vault', 'delivery'],
  ['skill-laptop', 'apps'],
  ['skill-database', 'apps'],
];

/** Skill objects (models /models/skill-*.glb with their islet_* parts hidden), each on a round stone pad. */
export const SKILLS = SKILL_ORDER.map(([model, group], i) => {
  const row = SKILL_ROWS[i % 2];
  const a = row.angles[Math.floor(i / 2)];
  const p = polar(row.r, a);
  return { model, group, angle: a, ...p, ry: faceTo(p.x, p.z), radius: 1.0, pad: 1.15 };
});

/** Plaza props. */
export const PLAZA = {
  about: { model: 'board-about', x: 0, z: -2.3, ry: 0, radius: 0.55 },
  experience: { model: 'board-experience', x: -3.1, z: 0.5, ry: faceTo(-3.1, 0.5, 0, 4.4), radius: 0.55 },
  contact: { model: 'mailbox', x: 3.1, z: 0.5, ry: faceTo(3.1, 0.5, 0, 4.4), radius: 0.4 },
};

/** Paths (centre lines) from the plaza edge to each house board and to the workshop yard. */
export const PATHS = [
  ...HOUSES.map((h) => ({ from: polar(PLAZA_RADIUS, h.angle), to: { x: h.board.x, z: h.board.z }, width: 1.3 })),
  { from: polar(PLAZA_RADIUS, 90), to: polar(18.6, 90), width: 1.6 },
];

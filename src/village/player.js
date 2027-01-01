// Village player: the site owner's mascot walking around the village.
// Tries a VRM model first (/models/player.vrm, procedural idle + walk), then the SCULTA model (/models/player.glb,
// built from sculta/player.sculta and reworked in Blender: the owner as a realistic figure in a technician
// jacket, pivoted parts animated procedurally: a relaxed idle with a wave and a stretch, walk, run, jump tuck and
// landing, with secondary motion in the hair and the jacket's hem; physically based shading made here (PBR sets
// sampled triplanar, skin scattering, hair highlights, cloth sheen); face and sleeve emblem drawn on canvases),
// and falls back to the 2D cut-out sprites from /mascot/ drawn on a camera-facing plane (cylindrical billboard)
// with pose switching.
// Axes as in layout.js: x east, z south (toward the default camera), y up. Units: metres.
//
// The three-quarter sprite faces the viewer's LEFT in the image, so it is mirrored (scale.x = -1) to walk
// toward screen-right.

import * as THREE from 'three';

const SPRITE_HEIGHT = 1.75;
const VRM_HEIGHT = 1.7;
/** Sprite aspect ratios (width / height), from src/mascot/mascot.js POSES. */
export const POSE_ASPECT = { front: 109 / 320, 'three-quarter': 104 / 320, back: 109 / 320 };
const POSE_NAMES = Object.keys(POSE_ASPECT);
const IDLE_FRONT_AFTER = 2; // seconds idle before turning back to the front pose
const MOVING_SPEED = 0.15; // m/s above which the player counts as walking
const STRIDE = 1.4; // metres per full walk cycle (two steps)
const BOB = 0.04; // walk bounce in metres

/**
 * Choose the sprite pose from the movement direction and the camera's view direction, both on the ground.
 * Moving away from the camera -> 'back', toward it -> 'front', sideways -> 'three-quarter' mirrored so it
 * faces the way it walks (the unmirrored image faces screen-left). A little hysteresis keeps it steady
 * near the 60° boundaries.
 * @param {{x: number, z: number}} moveDir movement direction in world space (any length, y ignored)
 * @param {{x: number, z: number}} camDir camera forward direction in world space (any length, y ignored)
 * @param {string} [prevPose] the current pose, for hysteresis
 * @returns {{pose: 'front' | 'three-quarter' | 'back', mirror: boolean}}
 */
export function choosePose(moveDir, camDir, prevPose) {
  const ml = Math.hypot(moveDir.x, moveDir.z);
  const cl = Math.hypot(camDir.x, camDir.z);
  if (ml < 1e-6 || cl < 1e-6) return { pose: prevPose || 'front', mirror: false };
  const mx = moveDir.x / ml;
  const mz = moveDir.z / ml;
  const fx = camDir.x / cl;
  const fz = camDir.z / cl;
  const along = mx * fx + mz * fz; // +1 = straight away from the camera
  const side = mx * -fz + mz * fx; // +1 = toward screen-right (camera right on the ground = (-fz, fx))
  const enter = 0.5; // cos 60°
  const stay = 0.38; // keep the current pose a bit longer
  const backT = prevPose === 'back' ? stay : enter;
  const frontT = prevPose === 'front' ? stay : enter;
  if (along > backT) return { pose: 'back', mirror: false };
  if (along < -frontT) return { pose: 'front', mirror: false };
  return { pose: 'three-quarter', mirror: side > 0 };
}

/**
 * Yaw (rotation.y) that turns an object's +z front toward a ground direction.
 * @param {number} x
 * @param {number} z
 * @returns {number}
 */
export function yawFromDir(x, z) {
  return Math.atan2(x, z);
}

/**
 * Move angle `from` toward `to` along the shortest arc by at most a fraction `t` (0..1).
 * @param {number} from
 * @param {number} to
 * @param {number} t
 * @returns {number}
 */
export function lerpAngle(from, to, t) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d * Math.min(1, Math.max(0, t));
}

function makeBlobShadow() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(20, 24, 40, 0.42)');
  g.addColorStop(0.55, 'rgba(20, 24, 40, 0.22)');
  g.addColorStop(1, 'rgba(20, 24, 40, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const geo = new THREE.CircleGeometry(0.42, 24);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.015;
  mesh.renderOrder = 1;
  mesh.name = 'player-blob-shadow';
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

const tmpV = new THREE.Vector3();
const tmpCam = new THREE.Vector3();

// ---------------------------------------------------------------------------------------------------------
// VRM player

/** True when `url` answers HEAD 200 with a non-HTML body (a static host may answer 200 with index.html). */
async function vrmAvailable(url) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    const type = res.headers.get('content-type') || '';
    return res.status === 200 && !type.includes('text/html');
  } catch (_) {
    return false;
  }
}

async function createVrmPlayer({ group, renderer, vrmUrl }) {
  const [{ GLTFLoader }, { VRMLoaderPlugin, VRMUtils }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('@pixiv/three-vrm'),
  ]);
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(vrmUrl);
  const vrm = gltf.userData.vrm;
  if (!vrm?.humanoid) throw new Error('not a VRM');
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -z; after this every model faces +z

  // No shadow-map work for the model: the blob shadow stands in for it.
  vrm.scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
    }
  });

  // Scale to 1.7 m and stand the feet on y = 0.
  const holder = new THREE.Group(); // yaw + bob
  const fit = new THREE.Group(); // scale + foot offset
  fit.add(vrm.scene);
  holder.add(fit);
  vrm.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const h = box.max.y - box.min.y;
  const s = h > 0.01 ? VRM_HEIGHT / h : 1;
  fit.scale.setScalar(s);
  fit.position.y = -box.min.y * s;
  group.add(holder);
  if (renderer?.compile) {
    try {
      renderer.compile(holder, new THREE.PerspectiveCamera());
    } catch (_) {
      /* compile is only a warm-up */
    }
  }

  const bone = (name) => vrm.humanoid.getNormalizedBoneNode(name);
  const b = {
    hips: bone('hips'),
    spine: bone('spine'),
    chest: bone('chest') || bone('upperChest'),
    neck: bone('neck'),
    lUpLeg: bone('leftUpperLeg'),
    rUpLeg: bone('rightUpperLeg'),
    lLeg: bone('leftLowerLeg'),
    rLeg: bone('rightLowerLeg'),
    lArm: bone('leftUpperArm'),
    rArm: bone('rightUpperArm'),
    lFore: bone('leftLowerArm'),
    rFore: bone('rightLowerArm'),
  };
  const em = vrm.expressionManager;

  let t = 0;
  let phase = 0;
  let walk = 0; // 0 idle .. 1 full walk, smoothed
  let yaw = 0;
  let blinkIn = 2 + Math.random() * 3;
  let blinkT = -1;

  return {
    kind: 'vrm',
    update(dt, velocity) {
      t += dt;
      const vx = velocity ? velocity.x : 0;
      const vz = velocity ? velocity.z : 0;
      const speed = Math.hypot(vx, vz);
      const target = Math.min(1, speed / 2.6);
      walk += (target - walk) * Math.min(1, dt * 8);
      if (speed > MOVING_SPEED) {
        phase += (dt * speed * Math.PI * 2) / STRIDE;
        yaw = lerpAngle(yaw, yawFromDir(vx, vz), dt * 10);
      } else {
        phase += dt * walk * 4; // let the legs settle instead of freezing mid-stride
      }
      holder.rotation.y = yaw;

      const sw = Math.sin(phase) * walk;
      const legA = 0.6;
      const armA = 0.45;
      const breath = Math.sin(t * 2.1) * (1 - walk);
      // Normalized bones: rest is a T-pose facing +z; +x rotation swings a limb backward.
      if (b.lUpLeg) b.lUpLeg.rotation.x = -sw * legA;
      if (b.rUpLeg) b.rUpLeg.rotation.x = sw * legA;
      if (b.lLeg) b.lLeg.rotation.x = Math.max(0, Math.sin(phase - 1.2)) * walk * 0.9;
      if (b.rLeg) b.rLeg.rotation.x = Math.max(0, Math.sin(phase + Math.PI - 1.2)) * walk * 0.9;
      if (b.lArm) {
        b.lArm.rotation.z = -1.22 + breath * 0.02;
        b.lArm.rotation.x = sw * armA;
      }
      if (b.rArm) {
        b.rArm.rotation.z = 1.22 - breath * 0.02;
        b.rArm.rotation.x = -sw * armA;
      }
      // Elbows bend forward: the left forearm lies along +x, so a negative y turn swings it toward +z.
      if (b.lFore) b.lFore.rotation.y = -0.25 - walk * 0.2;
      if (b.rFore) b.rFore.rotation.y = 0.25 + walk * 0.2;
      if (b.spine) {
        b.spine.rotation.x = breath * 0.015 + walk * 0.06;
        b.spine.rotation.y = -sw * 0.08;
      }
      if (b.chest) b.chest.rotation.x = breath * 0.025;
      if (b.neck) b.neck.rotation.y = sw * 0.05;
      holder.position.y = Math.abs(Math.sin(phase)) * walk * 0.025;

      if (em) {
        blinkIn -= dt;
        if (blinkIn <= 0 && blinkT < 0) blinkT = 0;
        if (blinkT >= 0) {
          blinkT += dt;
          const v = blinkT < 0.07 ? blinkT / 0.07 : Math.max(0, 1 - (blinkT - 0.07) / 0.09);
          em.setValue('blink', v);
          if (blinkT > 0.16) {
            blinkT = -1;
            blinkIn = 2.5 + Math.random() * 3.5;
            em.setValue('blink', 0);
          }
        }
      }
      vrm.update(dt);
    },
    dispose() {
      group.remove(holder);
      VRMUtils.deepDispose(vrm.scene);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// SCULTA player: the mascot as a realistic 3D figure, from sculta/player.sculta (reworked in Blender, see
// scripts/blender/player.py). Named nodes, each with its origin at its joint: player_body (hips), player_head
// (neck), player_arm_l/r (shoulders), player_leg_l/r (hip joints), and player_fore_l/r (elbows) and
// player_shin_l/r (knees). The model faces +z with its feet on y = 0. Left/right are the character's own
// (left = +x).
//
// The realistic look, all made here (the GLB has no UVs and no textures, only named materials):
// - each part's glTF primitives are merged into one geometry in the part's own space, one draw group per
//   texture set (skin, hair, canvas, cotton, denim, leather), the material's colour as a per-vertex tint and a
//   small per-vertex code (metal, thin skin, wrinkle weight, roughness);
// - one physically based shader for every group (a MeshStandardMaterial lit by the world's sun, its shadow map,
//   and scene.environment): PBR sets sampled triplanar in the part's object space (so the grain moves with the
//   limb), albedo normalised to its mean and tinted, ORM (ao, roughness, metalness) and OpenGL normal maps;
//   cloth sheen (Charlie), skin scattering (wrap light reddened at the terminator, warm transmission through the
//   ears, an oilier T-zone), Kajiya-Kay hair (two shifted lobes round a strand flow from the crown's
//   whorl, darker roots, light through the tips), procedural wrinkle normals at the elbows and knees, polished
//   metal for the zip, snaps and piercings. Until the textures arrive (after the first frame; they may be
//   missing altogether) the same shader runs on flat colours;
// - secondary motion in the vertex shader from springs driven by the body's motion: the hair's loose ends and
//   the jacket's hem sway, the chest breathes;
// - the face is a canvas decal shaded like the skin: human eyes (shaded sclera, a radial brown iris with a
//   catchlight that makes small saccades, lids and lashes, a wet low roughness), brows in hair strokes, nose and
//   lip shading, the light moustache and goatee as stubble; blinks go through a half-closed frame;
// - the sleeve emblem (a gear round a ">_" prompt) is printed by the sleeve's own shader (no extra draw).

const SCULTA_PARTS = ['player_body', 'player_head', 'player_arm_l', 'player_arm_r', 'player_leg_l', 'player_leg_r'];
const SCULTA_OPTIONAL = ['player_fore_l', 'player_fore_r', 'player_shin_l', 'player_shin_r'];
const SCULTA_WALK_STRIDE = 1.45; // metres per full cycle (two steps) at a walk
const SCULTA_RUN_STRIDE = 2.5; // ... and at a run (RUN_SPEED in world.js is ~5.4 m/s)
export const SCULTA_LEG = 0.93; // hip-joint height above the soles
export const SCULTA_THIGH = 0.43; // hip joint to knee
export const SCULTA_SHIN = 0.5; // knee to sole
const SOLE_TOE = 0.198; // boot toe ahead of the shin's axis
const SOLE_HEEL = 0.094; // boot heel behind it
const BLINK_EVERY = 4; // seconds between blinks, on average
const JUMP_KICK = 4.2; // m/s: a rise of the feet this sudden is a jump (stairs at a run stay below ~3.2)
const IDLE_FLOURISH = 6; // seconds standing still before a flourish (then every ~14 s)

/** First node (closest to the root) whose name starts with `name`; GLTFLoader may sanitise or suffix names. */
function findPart(root, name) {
  let found = null;
  root.traverse((o) => {
    if (!found && o.name && o.name.startsWith(name)) found = o;
  });
  return found;
}

// ------------------------------------------------------------------ looks by glTF material name
/** Shading kind of a draw group (the shader's uKind). */
export const KIND = { cloth: 0, skin: 1, hair: 2, leather: 3 };
/** Per-vertex code within a group (aMat.x). */
export const SUB = { base: 0, metal: 1 };
/**
 * Texture sets: kind, metres per tile without a manifest (the manifest's `scale` wins), how much of the albedo's
 * variation shows (it is normalised to its mean and tinted by the part's colour), normal strength, roughness x
 * the ORM's, sheen (strength, roughness, tint as a mix toward white).
 */
export const SETS = {
  skin: { kind: KIND.skin, scale: 0.03, alb: 0.45, nrm: 0.55, rough: 1.0, sheen: [0.22, 0.35, 0.7] },
  hair: { kind: KIND.hair, scale: 0.035, alb: 0.6, nrm: 0.6, rough: 1.0, sheen: null },
  canvas: { kind: KIND.cloth, scale: 0.05, alb: 0.8, nrm: 0.85, rough: 1.0, sheen: [0.3, 0.55, 0.15] },
  cotton: { kind: KIND.cloth, scale: 0.04, alb: 0.8, nrm: 0.7, rough: 1.0, sheen: [0.5, 0.6, 0.2] },
  denim: { kind: KIND.cloth, scale: 0.07, alb: 0.9, nrm: 0.8, rough: 1.0, sheen: [0.25, 0.6, 0.15] },
  leather: { kind: KIND.leather, scale: 0.05, alb: 0.6, nrm: 0.7, rough: 0.9, sheen: null },
};
/** The order of the draw groups in a part (and of their materials). */
const SET_ORDER = ['skin', 'hair', 'canvas', 'cotton', 'denim', 'leather'];
/**
 * Look of each glTF material: texture set (null: metal, drawn in the part's largest group), colour (sRGB albedo;
 * the skin tone from the owner's photo), roughness without textures, per-vertex code, thinness (light shows through).
 */
export const LOOKS = {
  skin: { set: 'skin', color: [0.78, 0.6, 0.5], rough: 0.5 },
  skin_nose: { set: 'skin', color: [0.79, 0.59, 0.49], rough: 0.44 },
  skin_ear: { set: 'skin', color: [0.79, 0.59, 0.49], rough: 0.5, thin: 1 }, // light shows through the ears
  hair: { set: 'hair', color: [0.092, 0.084, 0.083], rough: 0.55 },
  jacket: { set: 'canvas', color: [0.235, 0.245, 0.28], rough: 0.82 },
  jacket_dark: { set: 'canvas', color: [0.165, 0.172, 0.195], rough: 0.84 },
  accent: { set: 'canvas', color: [0.114, 0.306, 0.847], rough: 0.62 }, // the cobalt zip tape and piping
  tee: { set: 'cotton', color: [0.1, 0.1, 0.11], rough: 0.9 },
  trousers: { set: 'denim', color: [0.125, 0.13, 0.155], rough: 0.86 }, // dark charcoal-navy
  boot: { set: 'leather', color: [0.1, 0.085, 0.078], rough: 0.5 },
  boot_cap: { set: 'leather', color: [0.13, 0.112, 0.102], rough: 0.4 },
  sole: { set: 'leather', color: [0.5, 0.465, 0.42], rough: 0.88 }, // warm-grey rubber
  lace: { set: 'leather', color: [0.07, 0.065, 0.06], rough: 0.8 },
  metal: { set: null, color: [0.78, 0.79, 0.81], rough: 0.34, sub: SUB.metal },
  metal_teeth: { set: null, color: [0.62, 0.63, 0.66], rough: 0.38, sub: SUB.metal },
  metal_fine: { set: null, color: [0.88, 0.88, 0.9], rough: 0.32, sub: SUB.metal },
};

/** Look of a glTF material name: exact, else by prefix; `null` for the drawn ink pieces of older builds. */
export function lookOf(name) {
  const n = (name || '').toLowerCase().replace(/\.\d+$/, '');
  if (n.startsWith('ink')) return null;
  if (LOOKS[n]) return LOOKS[n];
  for (const k of Object.keys(LOOKS).sort((a, b) => b.length - a.length)) if (n.startsWith(k)) return LOOKS[k];
  return LOOKS.jacket;
}

/** smoothstep(a, b, v) (a > b runs downhill). */
const ss = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Wrinkle weight (0..1) of a cloth vertex at part-local position p: folds gather in the crook of the elbow,
 * behind the knee, at the cuffs and over the boots, and a little at the waist above the hem band.
 * @param {string} part node name
 * @param {number} x
 * @param {number} y
 * @param {number} z
 */
export function wrinkleWeight(part, x, y, z) {
  if (/arm/.test(part)) return ss(-0.18, -0.29, y) * (0.55 + 0.45 * ss(0.0, 0.04, z));
  if (/fore/.test(part)) return Math.max(ss(-0.12, -0.02, y) * (0.5 + 0.5 * ss(0.0, 0.04, z)), ss(-0.44, -0.52, y) * 0.6);
  if (/leg/.test(part)) return ss(-0.3, -0.42, y) * (0.45 + 0.55 * ss(0.01, -0.04, z));
  if (/shin/.test(part)) return Math.max(ss(-0.12, -0.01, y) * (0.45 + 0.55 * ss(0.01, -0.04, z)), ss(-0.3, -0.36, y) * 0.8);
  if (/body/.test(part)) return ss(0.2, 0.02, y) * ss(-0.03, 0.0, y) * 0.5;
  return 0;
}

// ------------------------------------------------------------------ merging a part's primitives
/**
 * Merge every mesh under a part node (not crossing into another player_ part) into one indexed geometry in the
 * part's own space, with one draw group per texture set (in SET_ORDER). Attributes: position, normal, color (the
 * look's linear colour), aMat (x: metal 0/1, y: wrinkle weight on cloth or thinness on skin, z: roughness). The drawn ink pieces of older builds are left out.
 * @param {THREE.Object3D} part
 * @returns {{geometry: THREE.BufferGeometry, sets: string[], meshes: THREE.Mesh[]}} sets: the set of each group
 */
export function bakePart(part) {
  const meshes = [];
  part.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  part.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(part.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  const isHead = /head/.test(part.name);
  const items = [];
  const tris = {};
  for (const mesh of meshes) {
    const look = lookOf(mesh.material?.name);
    if (!look) continue;
    const g = mesh.geometry;
    const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (look.set) tris[look.set] = (tris[look.set] || 0) + n;
    items.push({ mesh, look });
  }
  const oldEars = isHead && !items.some((it) => it.look === LOOKS.skin_ear);
  // metal rides in the part's largest group
  const host = Object.keys(tris).sort((a, b) => tris[b] - tris[a])[0] || 'canvas';
  for (const it of items) it.set = it.look.set || host;
  items.sort((a, b) => SET_ORDER.indexOf(a.set) - SET_ORDER.indexOf(b.set));
  let nv = 0;
  let ni = 0;
  for (const it of items) {
    const g = it.mesh.geometry;
    nv += g.attributes.position.count;
    ni += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(nv * 3);
  const nrm = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const mat = new Float32Array(nv * 3);
  const index = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
  const geometry = new THREE.BufferGeometry();
  const sets = [];
  let vo = 0;
  let io = 0;
  let groupStart = 0;
  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    const g = it.mesh.geometry;
    const P = g.attributes.position;
    const N = g.attributes.normal;
    m.multiplyMatrices(inv, it.mesh.matrixWorld);
    nm.getNormalMatrix(m);
    c.setRGB(it.look.color[0], it.look.color[1], it.look.color[2], THREE.SRGBColorSpace);
    const cloth = SETS[it.set]?.kind === KIND.cloth && it.look.sub !== SUB.metal;
    for (let i = 0; i < P.count; i++) {
      const j = vo + i;
      v.fromBufferAttribute(P, i).applyMatrix4(m);
      pos[j * 3] = v.x;
      pos[j * 3 + 1] = v.y;
      pos[j * 3 + 2] = v.z;
      const sub = it.look.sub || SUB.base;
      // thin skin lets light through (the ears); older builds have no skin_ear: by their place on the head
      let thin = it.look.thin || 0;
      if (oldEars && isHead && it.look === LOOKS.skin) thin = ss(0.074, 0.082, Math.abs(v.x)) * ss(0.04, 0.06, v.y) * ss(0.14, 0.12, v.y);
      // x: metal; y: the wrinkle weight on cloth, thinness on skin (separate channels: they interpolate)
      mat[j * 3] = sub === SUB.metal ? 1 : 0;
      mat[j * 3 + 1] = cloth ? wrinkleWeight(part.name, v.x, v.y, v.z) : thin;
      mat[j * 3 + 2] = it.look.rough;
      if (N) v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      else v.set(0, 1, 0);
      nrm[j * 3] = v.x;
      nrm[j * 3 + 1] = v.y;
      nrm[j * 3 + 2] = v.z;
      col[j * 3] = c.r;
      col[j * 3 + 1] = c.g;
      col[j * 3 + 2] = c.b;
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index[io + i] = g.index.getX(i) + vo;
    else for (let i = 0; i < P.count; i++) index[io + i] = i + vo;
    io += g.index ? g.index.count : P.count;
    vo += P.count;
    if (k === items.length - 1 || items[k + 1].set !== it.set) {
      geometry.addGroup(groupStart, io - groupStart, sets.length);
      sets.push(it.set);
      groupStart = io;
    }
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aMat', new THREE.BufferAttribute(mat, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, sets, meshes };
}

// ------------------------------------------------------------------ the shader
const PBR_VERT_PARS = /* glsl */ `
attribute vec3 aMat;
uniform float uKind;
uniform vec3 uSway;
uniform float uSwayMode;
uniform float uBreath;
varying vec3 vObjP;
varying vec3 vObjN;
varying vec3 vMat;
varying float vTip;
// the hair shell (head space): loose ends lie outside it
float playerHairE( vec3 p ) {
  return length( ( p - vec3( 0.0, 0.182, -0.004 ) ) / vec3( 0.0977, 0.1263, 0.110 ) );
}
`;

const PBR_VERT_MAIN = /* glsl */ `
vObjP = position;
vObjN = objectNormal;
vMat = aMat;
vTip = 0.0;
if ( uKind > 1.5 && uKind < 2.5 ) vTip = smoothstep( 1.0, 1.2, playerHairE( position ) );
if ( uSwayMode > 0.5 ) {
  float sw;
  if ( uSwayMode < 1.5 ) {
    // hair: the loose ends, the low ones most (the fringe and the nape)
    sw = vTip * ( 0.35 + 0.65 * smoothstep( 0.24, 0.1, position.y ) );
  } else {
    // the jacket's hem, never pushed inward (it lies over the trousers)
    sw = smoothstep( 0.03, -0.07, position.y );
  }
  vec3 so = uSway * sw;
  if ( uSwayMode > 1.5 ) {
    vec2 nh = normalize( objectNormal.xz + vec2( 1e-4 ) );
    so.xz -= nh * min( 0.0, dot( so.xz, nh ) );
  } else {
    // nor the hair into the head: no motion toward the skull's centre
    vec3 nc = normalize( position - vec3( 0.0, 0.16, -0.004 ) );
    so -= nc * min( 0.0, dot( so, nc ) );
  }
  transformed += so;
}
if ( uBreath != 0.0 ) {
  // the chest rises and falls (the body part's front, between the waist and the collar)
  float ch = smoothstep( 0.2, 0.3, position.y ) * smoothstep( 0.5, 0.38, position.y ) * smoothstep( -0.02, 0.07, position.z );
  transformed += objectNormal * uBreath * ch;
}
`;

const PBR_FRAG_PARS = /* glsl */ `
uniform mat3 normalMatrix;
uniform float uKind;
uniform float uTexOn;
uniform sampler2D uAlb;
uniform sampler2D uNrm;
uniform sampler2D uOrm;
uniform float uTile;
uniform vec3 uAlbMean;
uniform float uAlbAmt;
uniform float uNrmAmt;
uniform float uRoughMul;
uniform float uOrmMean;
uniform vec3 uSheen; // strength, roughness, 0..1 tint toward white
uniform float uWrinkle;
uniform float uHead;
uniform float uEmbOn;
uniform sampler2D uEmb;
uniform vec3 uEmbPos;
uniform vec3 uEmbN;
uniform vec3 uEmbU;
uniform float uEmbSize;
#ifdef PLAYER_DECAL
  uniform sampler2D uMask;
  uniform sampler2D uIris;
  uniform vec2 uEyeOff;
  uniform float uEyeOpen;
#endif
varying vec3 vObjP;
varying vec3 vObjN;
varying vec3 vMat;
varying float vTip;
vec3 pTint = vec3( 0.0 );
vec3 pHairT = vec3( 0.0, 1.0, 0.0 );
float pHairShift = 0.0;
float pThin = 0.0;

vec3 pTriW( vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  return w / ( w.x + w.y + w.z );
}
vec4 pTri( sampler2D t, vec3 p, vec3 w ) {
  return texture2D( t, p.zy ) * w.x + texture2D( t, p.xz ) * w.y + texture2D( t, p.xy ) * w.z;
}
// triplanar normal mapping, whiteout blend (object space in, object space out)
vec3 pTriN( vec3 p, vec3 n, vec3 w, float amt ) {
  vec3 tx = texture2D( uNrm, p.zy ).xyz * 2.0 - 1.0;
  vec3 ty = texture2D( uNrm, p.xz ).xyz * 2.0 - 1.0;
  vec3 tz = texture2D( uNrm, p.xy ).xyz * 2.0 - 1.0;
  tx.xy *= amt; ty.xy *= amt; tz.xy *= amt;
  tx = vec3( tx.xy + n.zy, abs( tx.z ) * n.x );
  ty = vec3( ty.xy + n.xz, abs( ty.z ) * n.y );
  tz = vec3( tz.xy + n.xy, abs( tz.z ) * n.z );
  return normalize( tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z );
}
float pCharlieD( float r, float NoH ) {
  float inv = 1.0 / max( r * r, 0.07 );
  return ( 2.0 + inv ) * pow( max( 1.0 - NoH * NoH, 1e-4 ), inv * 0.5 ) / ( 2.0 * PI );
}
float pNeubeltV( float NoV, float NoL ) {
  return saturate( 1.0 / ( 4.0 * ( NoL + NoV - NoL * NoV ) ) );
}
`;

// the per-light term: three's physical BRDF plus sheen and skin scattering, or Kajiya-Kay for hair
const PBR_DIRECT = /* glsl */ `
void RE_Direct_Player( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 L = directLight.direction;
  float NoL = dot( geometryNormal, L );
  vec3 H = normalize( L + geometryViewDir );
  if ( uKind > 1.5 && uKind < 2.5 ) {
    // hair: light scatters through the strands (a soft wrap), two shifted highlights along the strand flow
    float wrap = saturate( ( NoL + 0.3 ) / 1.3 );
    reflectedLight.directDiffuse += directLight.color * wrap * BRDF_Lambert( material.diffuseColor );
    vec3 T1 = normalize( pHairT + geometryNormal * ( pHairShift - 0.06 ) );
    vec3 T2 = normalize( pHairT + geometryNormal * ( pHairShift + 0.14 ) );
    float th1 = dot( T1, H );
    float th2 = dot( T2, H );
    float s1 = pow( max( 1.0 - th1 * th1, 0.0 ), 90.0 );
    float s2 = pow( max( 1.0 - th2 * th2, 0.0 ), 22.0 );
    float vis = smoothstep( -0.1, 0.3, NoL );
    // the primary lobe white, the secondary (through the strand) tinted by the hair's own colour
    vec3 tipT = normalize( material.diffuseColor + 1e-3 ) * 1.7;
    reflectedLight.directSpecular += directLight.color * vis * ( s1 * 0.02 + s2 * 0.007 * tipT );
    return;
  }
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float nl = saturate( NoL );
  if ( uKind > 0.5 && uKind < 1.5 ) {
    // skin: light bleeds past the terminator, reddened (a wrap-lighting stand-in for subsurface scattering)
    float w = 0.5;
    float wrap = saturate( ( NoL + w ) / ( 1.0 + w ) );
    float extra = max( wrap * wrap - nl, 0.0 );
    reflectedLight.directDiffuse += directLight.color * extra * vec3( 0.55, 0.16, 0.09 ) * BRDF_Lambert( material.diffuseColor ) * 2.0;
  }
  if ( uSheen.x > 0.0 ) {
    float NoV = saturate( dot( geometryNormal, geometryViewDir ) );
    float NoH = saturate( dot( geometryNormal, H ) );
    vec3 sc = mix( material.diffuseColor * 3.0, vec3( 1.0 ), uSheen.z );
    reflectedLight.directSpecular += directLight.color * nl * sc * uSheen.x * pCharlieD( uSheen.y, NoH ) * pNeubeltV( NoV, nl );
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Player
`;

// after the map: triplanar albedo (tinted by the vertex colour), the printed emblem; the decal's eyes
const PBR_FRAG_MAP = /* glsl */ `
vec3 pN0 = normalize( vObjN );
vec3 pP = vObjP / uTile;
vec3 pW = pTriW( pN0 );
float pMetal = step( 0.5, vMat.x );
pThin = ( uKind > 0.5 && uKind < 1.5 ) ? vMat.y : 0.0;
float pTex = uTexOn * ( 1.0 - pMetal );
vec4 pOrm = pTri( uOrm, pP, pW );
vec4 pAlbT = pTri( uAlb, pP, pW );
#ifdef PLAYER_DECAL
  vec4 pMk = texture2D( uMask, vMapUv );
  vec4 pIr = texture2D( uIris, vMapUv - uEyeOff );
  float pEo = pMk.g * uEyeOpen;
  diffuseColor.rgb = mix( diffuseColor.rgb, pIr.rgb, pIr.a * pEo );
  diffuseColor.rgb *= 1.0 - pMk.b * 0.6;
  diffuseColor.rgb *= mix( vec3( 1.0 ), pAlbT.rgb / max( uAlbMean, vec3( 1e-3 ) ), pTex * uAlbAmt * 0.5 );
#else
  diffuseColor.rgb *= mix( vec3( 1.0 ), pAlbT.rgb / max( uAlbMean, vec3( 1e-3 ) ), pTex * uAlbAmt );
#endif
if ( uKind > 0.5 && uKind < 1.5 && uHead > 0.5 ) {
  // a little warmth over the nose and the cheeks
  float red = exp( -pow( length( ( vObjP.xy - vec2( 0.0, 0.118 ) ) / vec2( 0.016, 0.022 ) ), 2.0 ) )
    + 0.6 * exp( -pow( length( ( vec2( abs( vObjP.x ), vObjP.y ) - vec2( 0.045, 0.118 ) ) / vec2( 0.02, 0.016 ) ), 2.0 ) );
  diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.04, 0.9, 0.88 ), saturate( red ) * 0.6 );
}
if ( uKind > 1.5 && uKind < 2.5 ) {
  // black hair: dark at the roots, a touch lighter and warmer toward the ends
  diffuseColor.rgb *= mix( 0.6, 1.05, vTip );
  pHairShift = ( dot( pAlbT.rgb / max( uAlbMean, vec3( 1e-3 ) ), vec3( 0.333 ) ) - 1.0 ) * 0.25 * uTexOn
    + sin( vObjP.x * 310.0 + vObjP.z * 170.0 ) * 0.05;
}
if ( uEmbOn > 0.5 ) {
  vec3 pEd = vObjP - uEmbPos;
  vec2 pEuv = vec2( dot( pEd, uEmbU ), dot( pEd, cross( uEmbN, uEmbU ) ) ) / uEmbSize + 0.5;
  vec4 pE = texture2D( uEmb, pEuv );
  float pEm = pE.a * step( abs( dot( pEd, uEmbN ) ), 0.003 ) * step( 0.0, pEuv.x ) * step( pEuv.x, 1.0 ) * step( 0.0, pEuv.y ) * step( pEuv.y, 1.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, pE.rgb, pEm );
}
`;

const PBR_FRAG_ROUGH = /* glsl */ `
roughnessFactor = mix( vMat.z, clamp( vMat.z * pOrm.g / max( uOrmMean, 0.05 ) * uRoughMul, 0.04, 1.0 ), pTex );
#ifdef PLAYER_DECAL
  // the face's own roughness: wet eyes, softer lips (the decal carries no per-vertex roughness)
  roughnessFactor = pMk.r * mix( 1.0, pOrm.g / max( uOrmMean, 0.05 ), pTex * 0.5 );
#endif
if ( uKind > 0.5 && uKind < 1.5 && uHead > 0.5 ) {
  // the T-zone is a little oilier: forehead, the bridge and tip of the nose, the chin
  float tz = smoothstep( 0.05, 0.02, abs( vObjP.x ) ) * smoothstep( 0.17, 0.19, vObjP.y ) * smoothstep( 0.26, 0.22, vObjP.y )
    + smoothstep( 0.013, 0.004, abs( vObjP.x ) ) * smoothstep( 0.1, 0.11, vObjP.y ) * smoothstep( 0.165, 0.15, vObjP.y )
    + smoothstep( 0.018, 0.006, abs( vObjP.x ) ) * smoothstep( 0.045, 0.055, vObjP.y ) * smoothstep( 0.075, 0.065, vObjP.y );
  roughnessFactor *= mix( 1.0, 0.68, saturate( tz ) );
}
roughnessFactor = mix( roughnessFactor, vMat.z, pMetal );
`;

const PBR_FRAG_METAL = /* glsl */ `
metalnessFactor = max( mix( 0.0, pOrm.b, pTex ), pMetal );
`;

const PBR_FRAG_NORMAL = /* glsl */ `
vec3 pNo = pTriN( pP, pN0, pW, uNrmAmt * pTex );
float pWk = vMat.y * uWrinkle; // uWrinkle is 0 off cloth
if ( pWk > 0.0 ) {
  // soft folds round the limb (it hangs along -y in its own space), wavering round it
  float pAng = atan( vObjP.x, vObjP.z );
  float pPh = vObjP.y * 165.0 + sin( pAng * 3.0 + vObjP.y * 45.0 ) * 1.9 + sin( pAng * 7.0 ) * 0.6;
  float pSl = cos( pPh ) * 0.55 * pWk;
  pNo = normalize( pNo - vec3( 0.0, pSl, 0.0 ) + pN0 * 0.0 );
}
pNo = mix( pNo, pN0, pMetal );
normal = normalize( normalMatrix * pNo );
if ( uKind > 1.5 && uKind < 2.5 ) {
  // strands run away from the whorl at the back of the crown, over and down the head
  vec3 pD = vObjP - vec3( 0.0, 0.31, -0.035 );
  vec3 pT = normalize( pD - pN0 * dot( pD, pN0 ) + vec3( 0.0, -1e-3, 0.0 ) );
  pHairT = normalize( normalMatrix * pT );
}
`;

// after the light loops: ambient occlusion from the ORM, light through thin skin and the hair's ends
const PBR_FRAG_AO = /* glsl */ `
float pAo = mix( 1.0, pOrm.r, pTex );
reflectedLight.indirectDiffuse *= pAo;
reflectedLight.indirectSpecular *= pAo * ( ( uKind > 1.5 && uKind < 2.5 ) ? 0.45 : 1.0 );
#if ( NUM_DIR_LIGHTS > 0 )
{
  float pTr = ( uKind > 0.5 && uKind < 1.5 ) ? pThin : ( ( uKind > 1.5 && uKind < 2.5 ) ? vTip * 0.6 : 0.0 );
  if ( pTr > 0.0 ) {
    // only where the light comes from behind the thin part (its far side lit, this side turned away)
    float pBack = pow( saturate( dot( geometryViewDir, - directionalLights[ 0 ].direction ) ), 3.0 ) * saturate( 0.3 - dot( geometryNormal, directionalLights[ 0 ].direction ) );
    vec3 pTc = ( uKind < 1.5 ) ? vec3( 1.0, 0.32, 0.18 ) : vec3( 0.5, 0.36, 0.28 );
    reflectedLight.directDiffuse += directionalLights[ 0 ].color * pBack * pTr * pTc * diffuseColor.rgb * 0.25;
  }
}
#endif
`;

/** 1x1 placeholder textures (shared): the shader runs on flat colours until the real sets arrive. */
let FLAT = null;
function flatTextures() {
  if (FLAT) return FLAT;
  const px = (r, g, b, a) => {
    const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
    t.needsUpdate = true;
    return t;
  };
  FLAT = { alb: px(255, 255, 255, 255), nrm: px(128, 128, 255, 255), orm: px(255, 255, 0, 255), clear: px(0, 0, 0, 0) };
  return FLAT;
}

/**
 * The player's physically based material for one texture set (one shader program for all of them; the decal
 * adds the eyes and the face's roughness map).
 * @param {string} set key of SETS
 * @param {object} [o]
 * @param {boolean} [o.decal] the face decal (map + mask + iris textures, transparent)
 * @param {object} [o.extra] more MeshStandardMaterial parameters
 */
function pbrMaterial(set, { decal = false, extra = {} } = {}) {
  const S = SETS[set];
  const F = flatTextures();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: !decal, roughness: 1, metalness: 0, ...extra });
  mat.name = `player-${set}${decal ? '-face' : ''}`;
  mat.userData.keepMaterial = true;
  const sheen = S.sheen || [0, 0.5, 0];
  const u = {
    uKind: { value: S.kind },
    uTexOn: { value: 0 },
    uAlb: { value: F.alb },
    uNrm: { value: F.nrm },
    uOrm: { value: F.orm },
    uTile: { value: S.scale },
    uAlbMean: { value: new THREE.Vector3(1, 1, 1) },
    uAlbAmt: { value: S.alb },
    uNrmAmt: { value: S.nrm },
    uOrmMean: { value: 0.5 },
    uRoughMul: { value: S.rough },
    uSheen: { value: new THREE.Vector3(...sheen) },
    uWrinkle: { value: S.kind === KIND.cloth ? 1 : 0 },
    uHead: { value: 0 },
    uSway: { value: new THREE.Vector3() },
    uSwayMode: { value: 0 },
    uBreath: { value: 0 },
    uEmbOn: { value: 0 },
    uEmb: { value: F.clear },
    uEmbPos: { value: new THREE.Vector3() },
    uEmbN: { value: new THREE.Vector3(1, 0, 0) },
    uEmbU: { value: new THREE.Vector3(0, 0, -1) },
    uEmbSize: { value: 0.044 },
    uMask: { value: F.orm },
    uIris: { value: F.clear },
    uEyeOff: { value: new THREE.Vector2() },
    uEyeOpen: { value: 1 },
  };
  mat.userData.u = u;
  mat.userData.set = set;
  if (decal) mat.defines = { PLAYER_DECAL: '' };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PBR_VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${PBR_VERT_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PBR_FRAG_PARS}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${PBR_DIRECT}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${PBR_FRAG_MAP}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${PBR_FRAG_ROUGH}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${PBR_FRAG_METAL}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${PBR_FRAG_NORMAL}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${PBR_FRAG_AO}`)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nif(any(isnan(gl_FragColor))||any(isinf(gl_FragColor))) gl_FragColor=vec4(0.0,0.0,0.0,1.0); gl_FragColor.rgb=clamp(gl_FragColor.rgb,0.0,48.0);');
  };
  mat.customProgramCacheKey = () => `player-pbr-1-${decal ? 'd' : 'm'}`;
  return mat;
}

// ------------------------------------------------------------------ PBR texture sets
/**
 * Read public/textures/pbr/manifest.json into {set: {scale}}: accepts {sets: {...}}, a plain object keyed by set,
 * or an array of {name|id|set, scale}.
 */
export function parseManifest(man) {
  const out = {};
  const raw = man && (man.sets || man.textures || man);
  if (Array.isArray(raw)) {
    for (const e of raw) {
      const k = e && (e.name || e.id || e.set);
      if (k) out[k] = e;
    }
  } else if (raw && typeof raw === 'object') {
    for (const [k, e] of Object.entries(raw)) if (e && typeof e === 'object') out[k] = e;
  }
  for (const k of Object.keys(out)) {
    const s = Number(out[k].scale ?? out[k].metresPerTile ?? out[k].tile);
    out[k] = { ...out[k], scale: Number.isFinite(s) && s > 0 ? s : null };
  }
  return out;
}

/** Mean colour of an image (drawn small; linearised from sRGB unless `srgb` is false), to normalise a map. */
function imageMean(img, srgb = true) {
  try {
    const cv = document.createElement('canvas');
    cv.width = 8;
    cv.height = 8;
    const x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data;
    const acc = [0, 0, 0];
    const lin = (v) => {
      const c = v / 255;
      if (!srgb) return c;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) acc[k] += lin(d[i + k]);
    return new THREE.Vector3(acc[0] / 64, acc[1] / 64, acc[2] / 64);
  } catch (_) {
    return new THREE.Vector3(0.5, 0.5, 0.5);
  }
}

/**
 * Load the PBR sets the materials use and hand them to the materials (no shader recompiles: the samplers swap).
 * Missing files or a missing manifest leave those sets on flat colours, silently.
 * @returns {Promise<string[]>} the sets that loaded
 */
async function loadSets(materials, { base, res, renderer, isDisposed, keep }) {
  let man = {};
  try {
    const r = await fetch(`${base}/manifest.json`);
    const type = r.headers.get('content-type') || '';
    if (!r.ok || type.includes('text/html')) return [];
    man = parseManifest(await r.json());
  } catch (_) {
    return [];
  }
  const want = [...new Set(materials.map((m) => m.userData.set))].filter((s) => man[s] || SETS[s]);
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  const loader = new THREE.TextureLoader();
  const done = [];
  await Promise.all(
    want.map(async (set) => {
      if (!man[set]) return;
      // the big, close-up surfaces get 1k on the high tier; the rest stay at 512
      const r = res === '1k' && ['skin', 'canvas', 'denim'].includes(set) ? '1k' : '512';
      const url = (n) => `${base}/${set}/${r}/${n}.webp`;
      try {
        const [alb, nrm, orm] = await Promise.all(['albedo', 'normal', 'orm'].map((n) => loader.loadAsync(url(n))));
        if (isDisposed()) {
          alb.dispose();
          nrm.dispose();
          orm.dispose();
          return;
        }
        alb.colorSpace = THREE.SRGBColorSpace;
        for (const t of [alb, nrm, orm]) {
          t.wrapS = THREE.RepeatWrapping;
          t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = Math.min(4, maxAniso);
        }
        const mean = imageMean(alb.image);
        const ormMean = imageMean(orm.image, false).y;
        const scale = man[set].scale || SETS[set].scale;
        for (const m of materials) {
          if (m.userData.set !== set) continue;
          const u = m.userData.u;
          u.uAlb.value = alb;
          u.uNrm.value = nrm;
          u.uOrm.value = orm;
          u.uAlbMean.value.copy(mean);
          u.uOrmMean.value = ormMean;
          u.uTile.value = scale;
          u.uTexOn.value = 1;
        }
        keep.push(alb, nrm, orm);
        done.push(set);
      } catch (_) {
        /* this set stays flat */
      }
    }),
  );
  return done;
}

// ------------------------------------------------------------------ face decal
// Face decal area in the head node's local space (metres; +y up from the neck joint, +z out of the face). From
// sculta/player.sculta and scripts/blender/player.py: eyes at y ≈ 0.150 (x ±0.032), brows ≈ 0.170, nose tip
// ≈ 0.112, mouth ≈ 0.085, chin ≈ 0.05.
const FACE = { x0: -0.083, x1: 0.083, y0: 0.04, y1: 0.205 };
/** The eyes (head space, metres): centre, corners and lids of his left eye (x > 0); the right one mirrors it. */
const EYE = {
  cx: 0.0318,
  cy: 0.1496,
  inner: [0.0172, 0.1489], // the inner corner a touch lower than the outer: a slight upward tilt
  outer: [0.0462, 0.1504],
  up: [[0.0222, 0.1546], [0.0385, 0.1553]], // hooded: a low, fairly flat upper lid over the top of the iris
  low: [[0.0405, 0.1458], [0.0232, 0.1455]],
  iris: 0.0055,
  pupil: 0.0021,
};
/** Saccade range of the iris, in decal uv (it stays inside the eye opening). */
const SACCADE = { x: 0.0065, y: 0.0028 };

/**
 * A deterministic random stream (the same face every load).
 * @param {number} seed
 */
function rng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/**
 * Canvas helpers over FACE for a px-square canvas: X/Y map head-space metres to pixels, L a length; soft()
 * fills a path blurred by `blur` metres (through an offset shadow, so it works where ctx.filter doesn't).
 */
function faceCanvas(px) {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  const PX = px / (FACE.x1 - FACE.x0);
  const X = (m) => (m - FACE.x0) * PX;
  const Y = (m) => (FACE.y1 - m) * PX;
  const L = (m) => m * PX;
  const soft = (path, color, blur) => {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = Math.max(0.5, L(blur));
    ctx.shadowOffsetX = px * 4;
    ctx.translate(-px * 4, 0);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    path();
    ctx.fill();
    ctx.restore();
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  return { canvas, ctx, X, Y, L, soft };
}

/** Trace one eye's opening (side +1 his left, -1 his right), optionally with the upper lid lowered by `drop` (0..1). */
function eyePath(c, side, drop = 0) {
  const { ctx, X, Y } = c;
  const p = ([x, y]) => [X(side * x), Y(y)];
  const lid = (y, y0) => y + (y0 - y) * drop;
  const mid = (EYE.low[0][1] + EYE.low[1][1]) / 2 + 0.0012;
  ctx.moveTo(...p(EYE.inner));
  ctx.bezierCurveTo(...p([EYE.up[0][0], lid(EYE.up[0][1], mid)]), ...p([EYE.up[1][0], lid(EYE.up[1][1], mid)]), ...p(EYE.outer));
  ctx.bezierCurveTo(...p(EYE.low[0]), ...p(EYE.low[1]), ...p(EYE.inner));
  ctx.closePath();
}

/** The upper lid's line (a polyline of n points along the bezier), for lashes. */
function lidPoints(side, drop, n, lower = false) {
  const mid = (EYE.low[0][1] + EYE.low[1][1]) / 2 + 0.0012;
  const a = lower ? EYE.outer : EYE.inner;
  const b = lower ? EYE.low[0] : [EYE.up[0][0], EYE.up[0][1] + (mid - EYE.up[0][1]) * drop];
  const cc = lower ? EYE.low[1] : [EYE.up[1][0], EYE.up[1][1] + (mid - EYE.up[1][1]) * drop];
  const d = lower ? EYE.inner : EYE.outer;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const x = u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * cc[0] + t * t * t * d[0];
    const y = u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * cc[1] + t * t * t * d[1];
    out.push([side * x, y]);
  }
  return out;
}

/** Paint the irises (both eyes, at their centres): a radial brown iris, a dark limbal ring, the pupil, a catchlight. */
function paintIrises(c, clipDrop = null) {
  const { ctx, X, Y, L } = c;
  const r = rng(11);
  for (const side of [-1, 1]) {
    ctx.save();
    if (clipDrop !== null) {
      ctx.beginPath();
      eyePath(c, side, clipDrop);
      ctx.clip();
    }
    const cx = X(side * EYE.cx);
    const cy = Y(EYE.cy - 0.0004);
    const R = L(EYE.iris);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, '#1e130d');
    g.addColorStop(0.35, '#362217');
    g.addColorStop(0.7, '#45291a');
    g.addColorStop(0.9, '#2a1a11');
    g.addColorStop(1, '#120b08');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    // radial fibres, lighter and darker
    ctx.lineWidth = Math.max(0.6, L(0.00018));
    for (let k = 0; k < 110; k++) {
      const a = (k / 110) * Math.PI * 2 + r() * 0.05;
      const r0 = R * (0.38 + r() * 0.1);
      const r1 = R * (0.75 + r() * 0.2);
      ctx.strokeStyle = k % 2 ? `rgba(110, 72, 44, ${0.2 + r() * 0.18})` : `rgba(24, 14, 10, ${0.2 + r() * 0.2})`;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a + 0.04) * r1, cy + Math.sin(a + 0.04) * r1);
      ctx.stroke();
    }
    // a warm collarette round the pupil
    ctx.strokeStyle = 'rgba(150, 100, 60, 0.35)';
    ctx.lineWidth = Math.max(0.6, L(0.0003));
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.45, 0, Math.PI * 2);
    ctx.stroke();
    // limbal ring
    ctx.strokeStyle = 'rgba(14, 8, 6, 0.8)';
    ctx.lineWidth = L(0.0005);
    ctx.beginPath();
    ctx.arc(cx, cy, R - L(0.00025), 0, Math.PI * 2);
    ctx.stroke();
    // pupil
    const pg = ctx.createRadialGradient(cx, cy, 0, cx, cy, L(EYE.pupil));
    pg.addColorStop(0, '#060404');
    pg.addColorStop(0.85, '#0a0706');
    pg.addColorStop(1, 'rgba(10, 7, 6, 0)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(cx, cy, L(EYE.pupil), 0, Math.PI * 2);
    ctx.fill();
    // the catchlight (the sky, up and to the side) and a faint lower reflection
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.ellipse(cx - L(0.0017), cy - L(0.0016), L(0.00085), L(0.0007), -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 240, 225, 0.25)';
    ctx.beginPath();
    ctx.ellipse(cx + L(0.0022), cy + L(0.0024), L(0.0012), L(0.0005), 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Draw the owner's face, realistic, on a square canvas mapped onto FACE (transparent where the modelled skin
 * shows): calm, slightly hooded dark brown eyes (a shaded sclera; the irises are a separate layer, drawIris(),
 * so they can move), lids with soft lashes, thick fairly straight brows in hair strokes, soft nose shading and
 * nostrils, full closed lips in a muted rose-brown with a soft highlight, the light moustache and goatee as
 * stubble. `state` 'half' draws the lids half closed (with the irises), 'shut' closed.
 * @param {'open' | 'half' | 'shut' | boolean} [state='open'] (true = 'shut', for older callers)
 * @param {number} [px=512] canvas size
 * @returns {HTMLCanvasElement}
 */
export function drawFace(state = 'open', px = 512) {
  const st = state === true ? 'shut' : state === false ? 'open' : state;
  const c = faceCanvas(px);
  const { ctx, X, Y, L, soft } = c;
  const r = rng(7);

  // ---- around the eyes: a soft shadow in the hood of the upper lid, a faint tear trough
  for (const side of [-1, 1]) {
    const sx = (m) => X(side * m);
    soft(
      () => {
        ctx.moveTo(sx(0.0165), Y(0.1495));
        ctx.bezierCurveTo(sx(0.022), Y(0.1565), sx(0.039), Y(0.1575), sx(0.0475), Y(0.1508));
        ctx.bezierCurveTo(sx(0.039), Y(0.1548), sx(0.022), Y(0.1542), sx(0.0165), Y(0.1495));
      },
      'rgba(92, 52, 44, 0.42)',
      0.0012,
    );
    soft(
      () => {
        ctx.ellipse(sx(0.033), Y(0.1432), L(0.012), L(0.0022), side * -0.08, 0, Math.PI * 2);
      },
      'rgba(96, 60, 70, 0.14)',
      0.0018,
    );
  }

  // ---- eyes
  for (const side of [-1, 1]) {
    const drop = st === 'shut' ? 1 : st === 'half' ? 0.62 : 0;
    if (st !== 'shut') {
      ctx.save();
      ctx.beginPath();
      eyePath(c, side, drop);
      ctx.clip();
      // the sclera: off-white, shaded toward the corners (the eyeball's curve), pink at the inner corner
      const cx = X(side * EYE.cx);
      const cy = Y(EYE.cy);
      const g = ctx.createRadialGradient(cx, cy, L(0.002), cx, cy, L(0.016));
      g.addColorStop(0, '#d3c7bd');
      g.addColorStop(0.55, '#c0b1a6');
      g.addColorStop(1, '#9c877d');
      ctx.fillStyle = g;
      ctx.fillRect(X(-0.06), Y(0.16), L(0.12), L(0.02));
      soft(() => ctx.ellipse(X(side * 0.0185), Y(0.1491), L(0.0016), L(0.0016), 0, 0, Math.PI * 2), 'rgba(196, 116, 112, 0.75)', 0.0008);
      // faint vessels toward the corners
      ctx.strokeStyle = 'rgba(170, 90, 90, 0.18)';
      ctx.lineWidth = Math.max(0.5, L(0.00012));
      for (let k = 0; k < 6; k++) {
        const x0 = side * (k < 3 ? 0.019 + r() * 0.004 : 0.042 + r() * 0.003);
        ctx.beginPath();
        ctx.moveTo(X(x0), Y(0.1492 + (r() - 0.5) * 0.002));
        ctx.quadraticCurveTo(X(x0 + side * (k < 3 ? 0.003 : -0.003)), Y(0.1495 + (r() - 0.5) * 0.003), X(x0 + side * (k < 3 ? 0.005 : -0.005)), Y(0.1494 + (r() - 0.5) * 0.002));
        ctx.stroke();
      }
      ctx.restore();
    }
    if (st === 'half') {
      paintIrises(c, drop);
      // the lid's shadow on the eye
      ctx.save();
      ctx.beginPath();
      eyePath(c, side, drop);
      ctx.clip();
      const lg = ctx.createLinearGradient(0, Y(0.1512), 0, Y(0.1478));
      lg.addColorStop(0, 'rgba(40, 20, 18, 0.55)');
      lg.addColorStop(1, 'rgba(40, 20, 18, 0)');
      ctx.fillStyle = lg;
      ctx.fillRect(X(-0.06), Y(0.16), L(0.12), L(0.02));
      ctx.restore();
    }
    // the upper lash line and lashes
    const pts = lidPoints(side, drop, 24);
    ctx.strokeStyle = 'rgba(20, 12, 12, 0.92)';
    for (let i = 0; i < pts.length - 1; i++) {
      const t = i / (pts.length - 1);
      ctx.lineWidth = L(0.00035 + 0.00055 * Math.sin(Math.PI * Math.min(1, t * 1.2)) + 0.0003 * t);
      ctx.beginPath();
      ctx.moveTo(X(pts[i][0]), Y(pts[i][1]));
      ctx.lineTo(X(pts[i + 1][0]), Y(pts[i + 1][1]));
      ctx.stroke();
    }
    ctx.lineWidth = Math.max(0.6, L(0.00016));
    for (let k = 0; k < 46; k++) {
      const t = 0.08 + 0.92 * (k / 45);
      const i = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1)));
      const [x, y] = pts[i];
      const len = (st === 'shut' ? 0.0016 : 0.0012) + 0.0011 * t + r() * 0.0004;
      // lashes point out and (seen from the front, from under the hood) a little down past the lid, more at the outer corner
      const ax = side * (0.25 + 0.6 * t);
      const ay = st === 'shut' ? -0.9 : -0.35 + 0.15 * t;
      ctx.strokeStyle = `rgba(18, 10, 10, ${0.55 + r() * 0.35})`;
      ctx.beginPath();
      ctx.moveTo(X(x), Y(y));
      ctx.quadraticCurveTo(X(x + ax * len * 0.5), Y(y + ay * len * 0.2), X(x + ax * len), Y(y + ay * len));
      ctx.stroke();
    }
    if (st !== 'shut') {
      // the lower lid: a soft line and a few fine lashes
      const lo = lidPoints(side, 0, 16, true);
      ctx.strokeStyle = 'rgba(70, 40, 38, 0.45)';
      ctx.lineWidth = L(0.00028);
      ctx.beginPath();
      lo.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y - 0.0002)) : ctx.moveTo(X(x), Y(y - 0.0002))));
      ctx.stroke();
      ctx.lineWidth = Math.max(0.5, L(0.00012));
      for (let k = 2; k < 14; k++) {
        const [x, y] = lo[k];
        ctx.strokeStyle = `rgba(30, 18, 16, ${0.25 + r() * 0.2})`;
        ctx.beginPath();
        ctx.moveTo(X(x), Y(y - 0.0003));
        ctx.lineTo(X(x + side * 0.0003 * (1 - k / 16)), Y(y - 0.0009 - r() * 0.0003));
        ctx.stroke();
      }
    } else {
      // closed: the lid's skin over the eye, a slightly rosier, a soft crease above the lash line
      soft(() => eyePath(c, side, 0), 'rgba(170, 104, 90, 0.3)', 0.0009);
    }
  }

  // ---- brows: hair strokes over a faint base; thick, fairly straight, the outer third easing down
  for (const side of [-1, 1]) {
    const br = (u, v) => {
      // u along the brow (0 inner .. 1 outer), v across (0 lower edge .. 1 upper edge)
      const x = 0.0098 + u * 0.0452;
      const lo = 0.1646 + 0.0022 * Math.sin(Math.PI * Math.min(1, u * 1.2)) - 0.0018 * u * u;
      const th = (0.0076 - 0.0054 * u ** 1.5) * (1 - 0.3 * (1 - u) ** 8);
      return [side * x, lo + v * th];
    };
    soft(
      () => {
        for (let i = 0; i <= 20; i++) {
          const [x, y] = br(i / 20, 0.1);
          i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y));
        }
        for (let i = 20; i >= 0; i--) {
          const [x, y] = br(i / 20, 0.9);
          ctx.lineTo(X(x), Y(y));
        }
        ctx.closePath();
      },
      'rgba(28, 20, 19, 0.5)',
      0.0008,
    );
    ctx.lineWidth = Math.max(0.6, L(0.0002));
    for (let k = 0; k < 340; k++) {
      const u = r() ** 0.9;
      const v = r();
      const [x, y] = br(u, v);
      // inner hairs stand up, the rest lie outward; the lower ones rise a little, the upper ones fall
      const ang = (1 - u) ** 2 * 1.25 + 0.18 + (0.5 - v) * 0.5 - u * 0.2;
      const len = 0.0028 + r() * 0.0022;
      const dx = side * Math.cos(ang) * len;
      const dy = Math.sin(ang) * len;
      const sh = 14 + Math.floor(r() * 14);
      ctx.strokeStyle = `rgba(${sh}, ${sh - 4}, ${sh - 5}, ${0.55 + r() * 0.4})`;
      ctx.beginPath();
      ctx.moveTo(X(x), Y(y));
      ctx.quadraticCurveTo(X(x + dx * 0.6), Y(y + dy * 0.7), X(x + dx), Y(y + dy * 0.8));
      ctx.stroke();
    }
  }

  // ---- nose: the alar creases and the nostrils (the geometry's own shading does the rest)
  for (const side of [-1, 1]) {
    soft(
      () => {
        ctx.moveTo(X(side * 0.0178), Y(0.1175));
        ctx.quadraticCurveTo(X(side * 0.0222), Y(0.1105), X(side * 0.0172), Y(0.1035));
        ctx.quadraticCurveTo(X(side * 0.0198), Y(0.1105), X(side * 0.0178), Y(0.1175));
      },
      'rgba(110, 58, 50, 0.42)',
      0.0008,
    );
    soft(() => ctx.ellipse(X(side * 0.0074), Y(0.1043), L(0.0028), L(0.0011), side * 0.3, 0, Math.PI * 2), 'rgba(52, 26, 24, 0.55)', 0.0006);
  }
  soft(() => ctx.ellipse(X(0), Y(0.1022), L(0.0095), L(0.0016), 0, 0, Math.PI * 2), 'rgba(110, 60, 52, 0.22)', 0.0012);

  // ---- mouth: full closed lips, the upper a little darker (it faces down), the lower fuller with a highlight
  const mY = 0.0848;
  const cornerX = 0.0228;
  const upper = () => {
    ctx.moveTo(X(-cornerX), Y(mY + 0.0002));
    ctx.bezierCurveTo(X(-0.016), Y(0.0876), X(-0.0098), Y(0.0918), X(-0.0054), Y(0.092));
    ctx.quadraticCurveTo(X(-0.0018), Y(0.092), X(0), Y(0.0906));
    ctx.quadraticCurveTo(X(0.0018), Y(0.092), X(0.0054), Y(0.092));
    ctx.bezierCurveTo(X(0.0098), Y(0.0918), X(0.016), Y(0.0876), X(cornerX), Y(mY + 0.0002));
    ctx.bezierCurveTo(X(0.012), Y(0.0846), X(-0.012), Y(0.0846), X(-cornerX), Y(mY + 0.0002));
  };
  const lower = () => {
    ctx.moveTo(X(-cornerX + 0.001), Y(mY - 0.0002));
    ctx.bezierCurveTo(X(-0.016), Y(0.0792), X(-0.008), Y(0.0758), X(0), Y(0.0757));
    ctx.bezierCurveTo(X(0.008), Y(0.0758), X(0.016), Y(0.0792), X(cornerX - 0.001), Y(mY - 0.0002));
    ctx.bezierCurveTo(X(0.012), Y(0.0842), X(-0.012), Y(0.0842), X(-cornerX + 0.001), Y(mY - 0.0002));
  };
  soft(upper, 'rgba(126, 74, 72, 0.72)', 0.0006);
  soft(lower, 'rgba(150, 94, 88, 0.62)', 0.0007);
  // fine vertical lip lines
  ctx.lineWidth = Math.max(0.5, L(0.00012));
  for (let k = 0; k < 36; k++) {
    const x = (r() - 0.5) * 0.03;
    const lo = k % 2 === 0;
    ctx.strokeStyle = `rgba(110, 56, 52, ${0.12 + r() * 0.1})`;
    ctx.beginPath();
    ctx.moveTo(X(x), Y(lo ? mY - 0.0008 : mY + 0.0008));
    ctx.lineTo(X(x * 1.04), Y(lo ? mY - 0.0035 - r() * 0.002 : mY + 0.0025 + r() * 0.0015));
    ctx.stroke();
  }
  soft(() => ctx.ellipse(X(0.0015), Y(0.0797), L(0.0068), L(0.0017), 0, 0, Math.PI * 2), 'rgba(255, 228, 218, 0.22)', 0.0012);
  // the mouth line, darkest at the corners
  ctx.strokeStyle = 'rgba(72, 34, 34, 0.85)';
  ctx.lineWidth = L(0.00045);
  ctx.beginPath();
  ctx.moveTo(X(-cornerX), Y(mY));
  ctx.bezierCurveTo(X(-0.012), Y(mY - 0.0009), X(0.012), Y(mY - 0.0009), X(cornerX), Y(mY));
  ctx.stroke();
  for (const side of [-1, 1]) soft(() => ctx.ellipse(X(side * cornerX), Y(mY), L(0.0014), L(0.0012), 0, 0, Math.PI * 2), 'rgba(70, 36, 34, 0.45)', 0.0008);
  // the shadow under the lower lip
  soft(() => ctx.ellipse(X(0), Y(0.0728), L(0.011), L(0.0016), 0, 0, Math.PI * 2), 'rgba(90, 52, 46, 0.2)', 0.0014);

  // ---- stubble: a light moustache over the upper lip and a soft goatee on the chin, with a faint shadow
  soft(() => ctx.ellipse(X(0), Y(0.0955), L(0.019), L(0.0042), 0, 0, Math.PI * 2), 'rgba(58, 56, 66, 0.1)', 0.003);
  soft(() => ctx.ellipse(X(0), Y(0.063), L(0.0145), L(0.011), 0, 0, Math.PI * 2), 'rgba(54, 52, 62, 0.13)', 0.004);
  const hair = (x, y, len, ang, a) => {
    ctx.strokeStyle = `rgba(24, 20, 22, ${a})`;
    ctx.beginPath();
    ctx.moveTo(X(x), Y(y));
    ctx.lineTo(X(x + Math.cos(ang) * len), Y(y + Math.sin(ang) * len));
    ctx.stroke();
  };
  ctx.lineWidth = Math.max(0.5, L(0.00013));
  for (let k = 0; k < 320; k++) {
    // the moustache: denser near the lip and toward the corners, thin in the philtrum
    const x = (r() * 2 - 1) * 0.0215;
    const y = 0.0912 + r() ** 1.6 * 0.0085 - Math.abs(x) * 0.08;
    const dens = 0.35 + 0.65 * Math.min(1, Math.abs(x) / 0.008);
    if (r() > dens) continue;
    hair(x, y, 0.0004 + r() * 0.0004, -Math.PI / 2 + Math.sign(x) * (0.5 + r() * 0.4), 0.15 + r() * 0.25);
  }
  for (let k = 0; k < 480; k++) {
    // the goatee: the chin and a small patch under the lower lip
    const a = r() * Math.PI * 2;
    const rr = Math.sqrt(r());
    const patch = k < 110;
    const x = Math.cos(a) * rr * (patch ? 0.0045 : 0.0135);
    const y = (patch ? 0.0722 : 0.0618) + Math.sin(a) * rr * (patch ? 0.0022 : 0.0095);
    hair(x, y, 0.0003 + r() * 0.0004, -Math.PI / 2 + x * 30 + (r() - 0.5) * 0.6, 0.14 + r() * 0.26 * (1 - rr * 0.6));
  }
  return c.canvas;
}

/** The irises alone (transparent elsewhere), mapped as drawFace(): the decal's shader moves them (saccades). */
export function drawIris(px = 512) {
  const c = faceCanvas(px);
  paintIrises(c);
  return c.canvas;
}

/**
 * The face's mask (opaque): R roughness (wet eyes, lips, brows, skin), G the eye openings (where the irises
 * show), B the upper lids' shadow on the eyes.
 */
export function drawFaceMask(px = 512) {
  const c = faceCanvas(px);
  const { ctx, X, Y, L, soft } = c;
  ctx.fillStyle = 'rgb(128, 0, 0)';
  ctx.fillRect(0, 0, px, px);
  ctx.globalCompositeOperation = 'lighter';
  for (const side of [-1, 1]) {
    ctx.fillStyle = 'rgb(0, 255, 0)';
    ctx.beginPath();
    eyePath(c, side, 0);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.beginPath();
    eyePath(c, side, 0);
    ctx.clip();
    // wet (R 0.1) with the lid's shadow (B) fading down from the upper lid
    const g = ctx.createLinearGradient(0, Y(0.1545), 0, Y(0.1478));
    g.addColorStop(0, 'rgb(26, 255, 200)');
    g.addColorStop(0.55, 'rgb(26, 255, 60)');
    g.addColorStop(1, 'rgb(26, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(X(-0.06), Y(0.16), L(0.12), L(0.02));
    ctx.restore();
  }
  // lips a little glossier, brows matte
  soft(() => ctx.ellipse(X(0), Y(0.0838), L(0.021), L(0.0062), 0, 0, Math.PI * 2), 'rgb(92, 0, 0)', 0.0008);
  for (const side of [-1, 1]) soft(() => ctx.ellipse(X(side * 0.032), Y(0.169), L(0.023), L(0.0035), side * -0.05, 0, Math.PI * 2), 'rgb(165, 0, 0)', 0.001);
  return c.canvas;
}

/**
 * Face decal: a grid over FACE, each vertex dropped onto the head's skin by a ray along -z (head space) and
 * lifted 1.5 mm off it, so the drawn face hugs the modelled face. Shaded like the skin (the same shader, the
 * skin's texture set), drawn after the opaque head with a polygon offset so it never z-fights.
 * @param {THREE.Object3D} head the player_head node, world matrices up to date (before its parts are merged)
 */
function makeFaceDecal(head, renderer, px) {
  const skin = [];
  const all = [];
  head.traverse((o) => {
    if (!o.isMesh) return;
    all.push(o);
    if (/skin/i.test(o.material?.name || '')) skin.push(o);
  });
  const targets = skin.length ? skin : all;
  const w = FACE.x1 - FACE.x0;
  const h = FACE.y1 - FACE.y0;
  const geo = new THREE.PlaneGeometry(w, h, 32, 32);
  geo.translate((FACE.x0 + FACE.x1) / 2, (FACE.y0 + FACE.y1) / 2, 0);
  const pos = geo.getAttribute('position');
  const ray = new THREE.Raycaster();
  const o = new THREE.Vector3();
  const d = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    o.set(pos.getX(i), pos.getY(i), 0.5);
    head.localToWorld(o);
    d.set(0, 0, -1).transformDirection(head.matrixWorld);
    ray.set(o, d);
    ray.far = 1;
    const hit = ray.intersectObjects(targets, false)[0];
    if (hit) {
      head.worldToLocal(hit.point);
      pos.setZ(i, hit.point.z + 0.0015);
    } else {
      pos.setZ(i, 0); // off the face: tucked inside the head, and transparent there anyway
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  // the shader's per-vertex code: not metal, not thin, skin roughness (the mask refines it)
  const am = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) am[i * 3 + 2] = 0.5;
  geo.setAttribute('aMat', new THREE.BufferAttribute(am, 3));

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  const tex = (canvas, srgb = true) => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = Math.min(4, maxAniso);
    return t;
  };
  const frames = { open: tex(drawFace('open', px)), half: tex(drawFace('half', px)), shut: tex(drawFace('shut', px)) };
  const iris = tex(drawIris(px));
  const mask = tex(drawFaceMask(px), false);
  const mat = pbrMaterial('skin', {
    decal: true,
    extra: { map: frames.open, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
  });
  const u = mat.userData.u;
  u.uHead.value = 1;
  u.uMask.value = mask;
  u.uIris.value = iris;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'player-face';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.art = true; // keep this material (world.js restyles meshes it hasn't marked)
  mesh.raycast = () => {};

  const show = (f) => {
    if (mat.map !== frames[f]) mat.map = frames[f];
    u.uEyeOpen.value = f === 'open' ? 1 : 0;
  };
  let blinkIn = 1.5 + Math.random() * BLINK_EVERY;
  let blinkT = -1;
  let twice = false;
  let held = false; // eyes kept shut (the stretch)
  let lookIn = 0.6;
  const look = new THREE.Vector2();
  return {
    mesh,
    material: mat,
    /** Keep the eyes shut (true) or let them blink again (false). */
    hold(v) {
      if (v === held) return;
      held = v;
      show(v ? 'shut' : 'open');
    },
    update(dt) {
      // saccades: the gaze jumps to a new point now and then (fast), with a tiny drift between
      lookIn -= dt;
      if (lookIn <= 0) {
        lookIn = 0.5 + Math.random() * 2.2;
        const back = Math.random() < 0.45; // often back to the middle
        look.set(back ? 0 : (Math.random() * 2 - 1) * SACCADE.x, back ? 0 : (Math.random() * 2 - 1) * SACCADE.y);
      }
      const e = u.uEyeOff.value;
      const k = Math.min(1, dt * 30);
      e.x += (look.x - e.x) * k;
      e.y += (look.y - e.y) * k;
      if (held) return;
      if (blinkT < 0) {
        blinkIn -= dt;
        if (blinkIn > 0) return;
        blinkT = 0;
      }
      blinkT += dt;
      // open -> half -> shut -> half -> open over ~0.17 s (the lid closes faster than it opens)
      show(blinkT < 0.035 ? 'half' : blinkT < 0.09 ? 'shut' : blinkT < 0.17 ? 'half' : 'open');
      if (blinkT > 0.17) {
        blinkT = -1;
        show('open');
        // now and then a quick double blink
        twice = !twice && Math.random() < 0.2;
        blinkIn = twice ? 0.16 : BLINK_EVERY * (0.6 + Math.random() * 0.8);
      }
    },
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
      for (const t of [...Object.values(frames), iris, mask]) t.dispose();
    },
  };
}

// ------------------------------------------------------------------ sleeve emblem
// The round patch on the left sleeve, in player_arm_l's local space (from sculta/player.sculta: the patch is a
// disc of radius 0.024 whose outer face sits 0.0637 out from the sleeve's axis, 0.105 below the shoulder, and
// the arm is tilted out 5°). The sleeve's shader prints the emblem there.
export const EMBLEM = (() => {
  const a = (-5 * Math.PI) / 180; // rot(0, -5, 0) in SCULTA's Z-up space
  const sx = 0.0637;
  const sz = -0.105;
  // SCULTA (x, y, z) -> three (x, z, -y); a rotation about SCULTA's y: x' = x cos a + z sin a, z' = -x sin a + z cos a
  const px = sx * Math.cos(a) + sz * Math.sin(a);
  const pz = -sx * Math.sin(a) + sz * Math.cos(a);
  const nx = Math.cos(a);
  const nz = -Math.sin(a);
  return { pos: [px, pz, 0], normal: [nx, nz, 0], size: 0.044 };
})();

/** The emblem: a cobalt gear (eight teeth) round a terminal prompt ">_", on a transparent square canvas. */
export function drawEmblem(px = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  const c = px / 2;
  const s = px / 2 / 1.0; // unit = half the canvas
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // the gear: a ring with eight square teeth
  ctx.fillStyle = '#3d6cf0';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI * 2;
    for (const [da, r] of [
      [-0.2, 0.74],
      [-0.13, 0.9],
      [0.13, 0.9],
      [0.2, 0.74],
      [0.39 - 0.2, 0.74],
    ]) {
      const a = a0 + da;
      const x = c + Math.cos(a) * r * s;
      const y = c + Math.sin(a) * r * s;
      if (i === 0 && da === -0.2) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
  ctx.arc(c, c, 0.56 * s, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
  // the prompt
  ctx.strokeStyle = '#3d6cf0';
  ctx.lineWidth = 0.12 * s;
  ctx.beginPath();
  ctx.moveTo(c - 0.3 * s, c - 0.24 * s);
  ctx.lineTo(c - 0.04 * s, c);
  ctx.lineTo(c - 0.3 * s, c + 0.24 * s);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(c + 0.06 * s, c + 0.26 * s);
  ctx.lineTo(c + 0.32 * s, c + 0.26 * s);
  ctx.stroke();
  return canvas;
}

/** Print the emblem on a sleeve material (its uniforms), in the arm's own space. */
function printEmblem(mat) {
  const tex = new THREE.CanvasTexture(drawEmblem(128));
  tex.colorSpace = THREE.SRGBColorSpace;
  const u = mat.userData.u;
  const n = new THREE.Vector3(...EMBLEM.normal).normalize();
  u.uEmbOn.value = 1;
  u.uEmb.value = tex;
  u.uEmbPos.value.set(...EMBLEM.pos);
  u.uEmbN.value.copy(n);
  u.uEmbU.value.crossVectors(new THREE.Vector3(0, 1, 0), n).normalize(); // the viewer's right, seen from outside
  u.uEmbSize.value = EMBLEM.size;
  return tex;
}

// ------------------------------------------------------------------ poses (pure maths)
const smooth01 = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
/** 0 -> 1 -> 0 over a flourish of `dur` seconds: eases in over `inT`, holds, eases out over `outT`. */
export function flourishEnvelope(t, dur, inT = 0.3, outT = 0.4) {
  if (t <= 0 || t >= dur) return 0;
  return Math.min(smooth01(t / inT), smooth01((dur - t) / outT));
}
export const FLOURISHES = {
  // a natural wave to the camera: turn to it, the right hand up beside the head, a few easy waves
  ready: { dur: 2.2, face: true },
  // a big stretch: arms up overhead, lean back, eyes shut
  stretch: { dur: 2.4, face: false },
};
/** The wave's arm angles (radians, over the rest pose; fitted so the hand comes up beside the head, palm out). */
export const WAVE = { armX: -0.25, armY: 0.0, armZ: -0.9, foreX: -0.4, foreY: 1.3, foreZ: -1.9, wave: 0.45 };

const POSE_KEYS = ['legL', 'legR', 'shinL', 'shinR', 'armL', 'armR', 'foreL', 'foreR', 'body', 'head'];
/** An empty pose (scultaPose fills it; reused every frame, so the loop allocates nothing). */
export function newPose() {
  return {
    legL: { x: 0, z: 0 },
    legR: { x: 0, z: 0 },
    shinL: { x: 0 },
    shinR: { x: 0 },
    armL: { x: 0, y: 0, z: 0 },
    armR: { x: 0, y: 0, z: 0 },
    foreL: { x: 0, z: 0 },
    foreR: { x: 0, y: 0, z: 0 },
    body: { x: 0, y: 0, z: 0, sy: 1 },
    head: { x: 0, y: 0, z: 0 },
    eyesShut: false,
    flourish: 0,
  };
}

/**
 * Joint angles (radians, added to the rest pose) for one frame.
 * @param {object} s state: t (s), phase (walk cycle), walk 0..1, run 0..1, air 0..1, rise -1..1, land 0..1,
 *   fl: null | {name, t} (a flourish and its time)
 * @param {object} [out] a newPose() to fill in place of a new one
 * @returns {object} legL/legR {x, z}, shinL/shinR {x}, armL/armR {x, y, z}, foreL {x, z}, foreR {x, y, z}, body {x, y, z, sy},
 *   head {x, y, z}, eyesShut, flourish 0..1
 */
export function scultaPose(s, out = null) {
  const { t, phase, walk, run, air, rise, land } = s;
  const ground = 1 - air;
  const sn = Math.sin(phase);
  const idle = (1 - walk) * ground;
  const breath = Math.sin(t * 2.1) * idle;
  const shift = Math.sin(t * 0.45) * idle; // slow weight shift between the legs
  const p = out || newPose();
  for (let i = 0; i < POSE_KEYS.length; i++) {
    const j = p[POSE_KEYS[i]];
    j.x = 0;
    if ('y' in j) j.y = 0;
    if ('z' in j) j.z = 0;
  }
  p.body.sy = 1;
  p.eyesShut = false;
  p.flourish = 0;

  // legs: stride, tuck in the air, knees giving on landing; standing, a relaxed contrapposto (weight on his
  // right leg, the left a little out and forward with the knee soft)
  const legA = walk * (0.42 + 0.2 * run) * ground;
  const tuck = air * (0.75 + 0.25 * Math.max(0, rise));
  const lead = sn >= 0 ? 1 : -1;
  p.legL.x = -sn * legA - tuck * (lead > 0 ? 1.1 : 0.7) - land * 0.35 - idle * (0.07 + 0.02 * shift);
  p.legR.x = sn * legA - tuck * (lead > 0 ? 0.7 : 1.1) - land * 0.35 + idle * 0.02;
  p.legL.z = idle * (0.075 + 0.015 * shift) + air * 0.05;
  p.legR.z = -idle * 0.025 - air * 0.05;
  const kneeMax = 0.55 + 1.15 * run;
  const swing = (ph) => Math.max(0, Math.cos(ph + 0.3)) ** 1.4;
  const knee = (ph) => walk * ground * (0.06 + kneeMax * swing(ph));
  p.shinL.x = knee(phase) + tuck * 1.55 + land * 0.7 + idle * (0.13 + 0.03 * shift);
  p.shinR.x = knee(phase + Math.PI) + tuck * 1.4 + land * 0.7;

  // arms: swing against the legs, elbows pumping at a run, up and out in the air. Standing: the right fist on
  // the hip with the elbow out (angles found by fitting the wrist and knuckles to the hip), the left arm loose
  // with a soft elbow.
  const armA = walk * (0.34 + 0.62 * run) * ground;
  const pocket = idle;
  // in the air: the left arm swings back and out, the right one forward and up (a dynamic leap)
  p.armL.x = sn * armA + air * (0.35 + 0.15 * Math.max(0, rise)) + idle * 0.04;
  p.armR.x = -sn * armA - air * (0.75 + 0.35 * Math.max(0, rise)) + pocket * 0.5;
  p.armL.z = 0.035 + breath * 0.012 + walk * run * 0.12 + air * 0.5 + idle * 0.03;
  p.armR.z = -0.035 - breath * 0.012 - walk * run * 0.12 - air * 0.3 - pocket * 0.465;
  const elbow = 0.12 + walk * ground * (0.2 + 1.2 * run) + air * 0.45;
  const pump = walk * ground * (0.15 + 0.4 * run);
  p.foreL.x = -elbow - pump * Math.max(0, -sn) - idle * 0.12;
  p.foreR.x = -elbow - pump * Math.max(0, sn) - pocket * 1.18;
  p.foreR.z = pocket * 0.8;
  p.armR.y = pocket * 0.1;

  // the body: leans into the move (more at a run), counter-twists, sways at a walk; standing tall with the
  // chest up and the shoulders back, breathing, the hips tilting with the weight shift
  const lean = walk * ground * (0.06 + 0.22 * run) + air * 0.12 + land * 0.14;
  p.body.x = lean + breath * 0.008 - idle * 0.035;
  p.body.y = -sn * walk * ground * (0.08 + 0.07 * run) + idle * 0.06;
  p.body.z = sn * walk * ground * 0.025 * (1 - run) + idle * (-0.03 + shift * 0.012);
  p.body.sy = 1 + breath * 0.006;
  p.head.x = -lean * 0.7 + Math.sin(t * 0.9) * 0.02 * idle + idle * 0.02;
  p.head.y = Math.sin(t * 0.55) * 0.12 * idle + sn * walk * ground * 0.05 - idle * 0.05;
  p.head.z = Math.sin(t * 0.4 + 1.3) * 0.03 * idle + idle * 0.035;

  // flourishes (only from a stand): blended over the idle pose
  if (s.fl && FLOURISHES[s.fl.name]) {
    const f = FLOURISHES[s.fl.name];
    const e = flourishEnvelope(s.fl.t, f.dur) * idle;
    p.flourish = e;
    const mix = (a, b) => a + (b - a) * e;
    if (s.fl.name === 'ready') {
      // a natural wave: the right arm lifts out to the side with the elbow bent so the hand comes up beside the
      // head, palm out, and waves from the elbow a few times; the head tilts a little, the weight settles
      const up = smooth01((s.fl.t - 0.05) / 0.45) * (1 - smooth01((s.fl.t - 1.75) / 0.4));
      const wv = Math.sin(Math.max(0, s.fl.t - 0.45) * 10.5) * smooth01((s.fl.t - 0.4) / 0.2) * (1 - smooth01((s.fl.t - 1.5) / 0.3));
      p.armR.x = mix(p.armR.x, WAVE.armX * up);
      p.armR.y = mix(p.armR.y, WAVE.armY * up);
      p.armR.z = mix(p.armR.z, WAVE.armZ * up + wv * 0.06);
      p.foreR.x = mix(p.foreR.x, WAVE.foreX * up);
      p.foreR.y = mix(p.foreR.y, WAVE.foreY * up);
      p.foreR.z = mix(p.foreR.z, WAVE.foreZ * up + wv * WAVE.wave);
      p.armL.x = mix(p.armL.x, 0.04);
      p.foreL.x = mix(p.foreL.x, -0.18);
      p.body.x = mix(p.body.x, -0.02);
      p.body.y = mix(p.body.y, 0.06 * up);
      p.body.z = mix(p.body.z, 0.015 * up);
      p.head.x = mix(p.head.x, 0.03 * up);
      p.head.y = mix(p.head.y, -0.03);
      p.head.z = mix(p.head.z, -0.05 * up);
    } else {
      // reach up overhead, lean back and look up, eyes shut at the top
      const up = smooth01((s.fl.t - 0.05) / 0.6);
      p.armL.x = mix(p.armL.x, -2.75 * up);
      p.armR.x = mix(p.armR.x, -2.75 * up);
      p.armL.z = mix(p.armL.z, 0.18);
      p.armR.z = mix(p.armR.z, -0.18);
      p.armR.y = mix(p.armR.y, 0);
      p.foreL.x = mix(p.foreL.x, -0.45 * up);
      p.foreR.x = mix(p.foreR.x, -0.45 * up);
      p.foreR.z = mix(p.foreR.z, 0);
      p.body.x = mix(p.body.x, -0.07 * up);
      p.body.y = mix(p.body.y, 0);
      p.body.sy = mix(p.body.sy, 1 + 0.012 * up);
      p.head.x = mix(p.head.x, -0.2 * up);
      p.head.y = mix(p.head.y, 0);
      p.legL.x = mix(p.legL.x, 0);
      p.legL.z = mix(p.legL.z, 0.04);
      p.shinL.x = mix(p.shinL.x, 0.02);
      p.eyesShut = e > 0.6 && up > 0.8;
    }
  }
  return p;
}

/**
 * Height of the hips above the lowest sole for given thigh and shin angles (pitch x, splay z): the hips sit so
 * that sole touches the ground. The boot's toe and heel ends sit a little higher than its middle.
 */
export function legReach(thighX, thighZ, shinX) {
  const th = thighX + shinX; // the boot's pitch (+ = toe down)
  const c = Math.cos(th);
  const s = Math.sin(th);
  const s2 = SCULTA_SHIN - 0.02;
  const down = SCULTA_THIGH * Math.cos(thighX) + Math.max(SCULTA_SHIN * c, s2 * c + SOLE_TOE * 0.86 * s, s2 * c - SOLE_HEEL * 0.86 * s);
  return down * Math.cos(thighZ);
}

/** A damped spring toward a target (per axis), no allocations: x'' = k (target - x) - c x'. */
function spring(k, c) {
  const s = { x: new THREE.Vector3(), v: new THREE.Vector3() };
  s.step = (target, dt, max) => {
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      s.v.x += (k * (target.x - s.x.x) - c * s.v.x) * h;
      s.v.y += (k * (target.y - s.x.y) - c * s.v.y) * h;
      s.v.z += (k * (target.z - s.x.z) - c * s.v.z) * h;
      s.x.addScaledVector(s.v, h);
    }
    if (s.x.length() > max) s.x.setLength(max);
    return s.x;
  };
  return s;
}

async function createScultaPlayer({ group, scene, renderer, scultaUrl, lowRes, texRes, textureBase }) {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(scultaUrl);
  const model = gltf.scene;
  model.updateMatrixWorld(true);

  const p = {};
  for (const name of SCULTA_PARTS) {
    p[name] = findPart(model, name);
    if (!p[name]) throw new Error(`player.glb has no ${name}`);
  }
  for (const name of SCULTA_OPTIONAL) p[name] = findPart(model, name);

  // the face decal is fitted to the head's skin before the head's primitives are merged
  let face = null;
  try {
    face = makeFaceDecal(p.player_head, renderer, lowRes ? 384 : 512);
  } catch (err) {
    console.warn('[village] player face decal failed:', err);
  }

  // materials: one per texture set (the same shader program for all); the body's canvas sways at the hem and
  // breathes, the left sleeve's prints the emblem, the head's skin has the T-zone and the face's warmth
  const mats = {};
  const matFor = (set, partName) => {
    const special = (set === 'canvas' && /body|arm_l/.test(partName)) || (set === 'skin' && /head/.test(partName)) || (set === 'cotton' && /body/.test(partName));
    const key = special ? `${set}:${partName}` : set;
    if (!mats[key]) {
      const m = pbrMaterial(set);
      const u = m.userData.u;
      if (set === 'skin' && /head/.test(partName)) u.uHead.value = 1;
      if (set === 'hair') u.uSwayMode.value = 1;
      if (set === 'canvas' && /body/.test(partName)) u.uSwayMode.value = 2;
      mats[key] = m;
    }
    return mats[key];
  };
  const extraTex = [];
  const geos = [];
  for (const name of [...SCULTA_PARTS, ...SCULTA_OPTIONAL]) {
    const part = p[name];
    if (!part) continue;
    const { geometry, sets, meshes } = bakePart(part);
    for (const m of meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      const mm = Array.isArray(m.material) ? m.material : [m.material];
      for (const x of mm) x?.dispose?.();
    }
    const material = sets.map((s) => matFor(s, name));
    const mesh = new THREE.Mesh(geometry, material.length === 1 ? material[0] : material);
    if (material.length === 1) geometry.clearGroups();
    mesh.name = `${name}-pbr`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.art = true; // keep these materials (world.js restyles meshes it hasn't marked)
    part.add(mesh);
    geos.push(geometry);
  }
  const sleeve = mats['canvas:player_arm_l'];
  if (sleeve) {
    try {
      extraTex.push(printEmblem(sleeve));
    } catch (err) {
      console.warn('[village] player emblem failed:', err);
    }
  }
  const allMats = Object.values(mats);
  if (face) {
    p.player_head.add(face.mesh);
    allMats.push(face.material);
  }
  const hairU = mats.hair?.userData.u;
  const hemU = mats['canvas:player_body']?.userData.u;
  const teeU = mats['cotton:player_body']?.userData.u;

  const body = p.player_body;
  const head = p.player_head;
  const armL = p.player_arm_l;
  const armR = p.player_arm_r;
  const legL = p.player_leg_l;
  const legR = p.player_leg_r;
  const foreL = p.player_fore_l;
  const foreR = p.player_fore_r;
  const shinL = p.player_shin_l;
  const shinR = p.player_shin_r;
  // Forearms ride on the upper arms, shins on the thighs; head and arms on the body so they follow its lean
  // and breathing. attach() keeps the world placement.
  if (foreL) armL.attach(foreL);
  if (foreR) armR.attach(foreR);
  if (shinL) legL.attach(shinL);
  if (shinR) legR.attach(shinR);
  body.attach(head);
  body.attach(armL);
  body.attach(armR);

  const holder = new THREE.Group(); // yaw + bob
  holder.name = 'player-sculta';
  holder.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  if (Number.isFinite(box.min.y)) model.position.y -= box.min.y; // feet on y = 0
  group.add(holder);
  group.updateMatrixWorld(true);
  if (renderer?.compile) {
    try {
      renderer.compile(holder, new THREE.PerspectiveCamera(), scene || undefined);
    } catch (_) {
      /* compile is only a warm-up */
    }
  }

  // PBR textures: after the first frame (the character shows at once on flat colours)
  let disposed = false;
  let texJob = null;
  const startTextures = () => {
    if (texJob || !textureBase) return;
    texJob = new Promise((r) => setTimeout(r, 0))
      .then(() => loadSets(allMats, { base: textureBase, res: texRes, renderer, isDisposed: () => disposed, keep: extraTex }))
      .catch(() => []);
  };

  // Rest poses to animate around.
  const rest = {};
  for (const [k, o] of Object.entries({ body, head, armL, armR, legL, legR, foreL, foreR, shinL, shinR })) {
    if (o) rest[k] = { rot: o.rotation.clone(), scale: o.scale.clone() };
  }
  const setRot = (o, k, r) => {
    if (!o) return;
    o.rotation.set(rest[k].rot.x + (r.x || 0), rest[k].rot.y + (r.y || 0), rest[k].rot.z + (r.z || 0));
  };

  let t = 0;
  let phase = 0;
  let walk = 0; // 0 idle .. 1 moving, smoothed
  let run = 0; // 0 walk .. 1 run, smoothed
  let yaw = 0;
  // jumps: from the feet state when world.js passes it, else read off the group's own height
  let lastY = null;
  let lastVy = 0;
  let still = 0; // frames the feet kept their height
  let airborne = false;
  let airT = 0;
  let air = 0; // 0 grounded .. 1 tucked, smoothed
  let rise = 0; // +1 going up .. -1 coming down
  let land = 0; // landing dip, decays
  let idleT = 0; // seconds standing still
  let nextFlourish = IDLE_FLOURISH;
  let flCount = 0;
  let fl = null; // { name, t }
  let wantReady = false;
  // secondary motion: the velocity last frame (world), springs for the hair's ends and the jacket's hem
  const lastVel = new THREE.Vector3();
  const acc = new THREE.Vector3();
  const drive = new THREE.Vector3();
  let lastYaw = 0;
  let lastHolderY = 0;
  let holderVy = 0;
  const poseIn = { t: 0, phase: 0, walk: 0, run: 0, air: 0, rise: 0, land: 0, fl: null };
  const poseOut = newPose();
  const hairS = spring(70, 7);
  const hemS = spring(110, 9);

  return {
    kind: 'sculta',
    /** Textures in use: a promise of the sets that loaded (after the first frame), for tests. */
    get textures() {
      return texJob;
    },
    /** Play the "ready" flourish (a natural wave to the camera) as soon as the player stands still. */
    ready() {
      wantReady = true;
    },
    update(dt, velocity, camera, feet) {
      startTextures();
      t += dt;
      const vx = velocity ? velocity.x : 0;
      const vz = velocity ? velocity.z : 0;
      const speed = Math.hypot(vx, vz) || 0;
      walk += (Math.min(1, speed / 1.2) - walk) * Math.min(1, dt * 8);
      run += (Math.min(1, Math.max(0, (speed - 2.6) / 2.2)) - run) * Math.min(1, dt * 6);

      // airborne?
      const y = group.position.y;
      const vy = lastY === null || dt <= 0 ? 0 : (y - lastY) / dt;
      lastY = y;
      let nowAir;
      let vyNow = vy;
      if (feet && typeof feet.air === 'boolean') {
        nowAir = feet.air;
        vyNow = Number.isFinite(feet.vy) ? feet.vy : vy;
      } else {
        nowAir = airborne;
        still = Math.abs(vy) < 0.3 ? still + 1 : 0;
        if (!airborne && (vy - lastVy > JUMP_KICK || vy < -3.5)) nowAir = true;
        // landed: the fall stopped short, or the feet have kept still for a few frames (the apex never does)
        else if (airborne && (airT > 2.5 || (airT > 0.1 && vy - lastVy > 2.5) || still > 3)) nowAir = false;
      }
      lastVy = vy;
      if (airborne && !nowAir) land = 1;
      airborne = nowAir;
      airT = airborne ? airT + dt : 0;
      air += ((airborne ? 1 : 0) - air) * Math.min(1, dt * (airborne ? 14 : 18));
      rise += (Math.max(-1, Math.min(1, vyNow / 4)) - rise) * Math.min(1, dt * 10);
      land = Math.max(0, land - dt * 5.5);

      if (speed > MOVING_SPEED && !airborne) {
        const stride = SCULTA_WALK_STRIDE + (SCULTA_RUN_STRIDE - SCULTA_WALK_STRIDE) * run;
        phase += (dt * speed * Math.PI * 2) / stride;
      } else if (!airborne) {
        phase += dt * walk * 4; // let the limbs settle instead of freezing mid-stride
      }
      if (speed > MOVING_SPEED) yaw = lerpAngle(yaw, yawFromDir(vx, vz), dt * 10);

      // flourishes: on ready(), or after standing still a while; any move or jump cuts them short
      const standing = speed < MOVING_SPEED && !airborne && walk < 0.05;
      if (!standing) {
        idleT = 0;
        nextFlourish = IDLE_FLOURISH;
        if (fl) fl = null;
      } else {
        idleT += dt;
        if (!fl && (wantReady || idleT > nextFlourish)) {
          fl = { name: wantReady || flCount % 2 === 0 ? 'ready' : 'stretch', t: 0 };
          wantReady = false;
          flCount++;
          nextFlourish = idleT + FLOURISHES[fl.name].dur + 12 + Math.random() * 5;
        }
      }
      if (fl) {
        fl.t += dt;
        // turn to face the camera for the wave
        if (FLOURISHES[fl.name].face && camera) {
          camera.getWorldPosition(tmpCam);
          group.getWorldPosition(tmpV);
          const toCam = Math.atan2(tmpCam.x - tmpV.x, tmpCam.z - tmpV.z);
          yaw = lerpAngle(yaw, toCam, dt * 7 * flourishEnvelope(fl.t, FLOURISHES[fl.name].dur, 0.15, 0.4));
        }
        if (fl.t > FLOURISHES[fl.name].dur) fl = null;
      }
      holder.rotation.y = yaw;

      poseIn.t = t;
      poseIn.phase = phase;
      poseIn.walk = walk;
      poseIn.run = run;
      poseIn.air = air;
      poseIn.rise = rise;
      poseIn.land = land;
      poseIn.fl = fl;
      const pose = scultaPose(poseIn, poseOut);
      setRot(legL, 'legL', pose.legL);
      setRot(legR, 'legR', pose.legR);
      setRot(shinL, 'shinL', pose.shinL);
      setRot(shinR, 'shinR', pose.shinR);
      setRot(armL, 'armL', pose.armL);
      setRot(armR, 'armR', pose.armR);
      setRot(foreL, 'foreL', pose.foreL);
      setRot(foreR, 'foreR', pose.foreR);
      setRot(body, 'body', pose.body);
      setRot(head, 'head', pose.head);
      body.scale.y = rest.body.scale.y * pose.body.sy;
      face?.hold(pose.eyesShut);

      // on the ground the hips sit so the lower sole touches it (the walk bob, the run's crouch, the knees giving
      // on landing, the stance), plus a little flight at a run; in the air they ride the jump arc
      const ground = 1 - air;
      const lowest = Math.max(
        legReach(legL.rotation.x, legL.rotation.z, shinL ? shinL.rotation.x : 0),
        legReach(legR.rotation.x, legR.rotation.z, shinR ? shinR.rotation.x : 0),
      );
      holder.position.y = (lowest - SCULTA_LEG) * ground + walk * run * ground * 0.05 * Math.abs(Math.sin(phase));

      // secondary motion: the body's acceleration (world, turned into the body's frame), its turning and its
      // bounce drive springs that the hair's ends and the jacket's hem follow (they trail the motion)
      if (dt > 0) {
        acc.set(vx - lastVel.x, 0, vz - lastVel.z).divideScalar(dt);
        const hy = holder.position.y + group.position.y;
        const nvy = (hy - lastHolderY) / dt;
        acc.y = Math.max(-30, Math.min(30, (nvy - holderVy) / dt));
        holderVy = nvy;
        lastHolderY = hy;
        let yawRate = (yaw - lastYaw) / dt;
        if (!Number.isFinite(yawRate) || Math.abs(yawRate) > 40) yawRate = 0;
        lastYaw = yaw;
        lastVel.set(vx, 0, vz);
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        // world -> the body's frame (yaw only)
        const ax = acc.x * cy - acc.z * sy;
        const az = acc.x * sy + acc.z * cy;
        const fwd = speed * Math.min(1, walk);
        // trailing: back against speed and acceleration, out against the turn, down against a rise
        drive.set(-ax * 0.0009 + yawRate * fwd * 0.0012, -acc.y * 0.0004, -az * 0.0009 - fwd * 0.0022);
        const hs = hairS.step(drive, dt, 0.016);
        if (hairU) hairU.uSway.value.copy(hs);
        drive.multiplyScalar(0.7);
        drive.y *= 0.5;
        const ms = hemS.step(drive, dt, 0.011);
        if (hemU) hemU.uSway.value.copy(ms);
      }
      // breathing in the chest (the body's scale already lifts it a touch)
      const breath = Math.sin(t * 2.1) * (1 - walk) * 0.0028 + Math.sin(t * 4.8) * walk * run * 0.0016;
      if (hemU) hemU.uBreath.value = breath;
      if (teeU) teeU.uBreath.value = breath;
      face?.update(dt);
    },
    dispose() {
      disposed = true;
      face?.dispose();
      group.remove(holder);
      for (const g of geos) g.dispose();
      model.traverse((o) => {
        if (o.isMesh && !geos.includes(o.geometry)) o.geometry?.dispose();
      });
      for (const m of Object.values(mats)) m.dispose();
      for (const x of extraTex) x.dispose();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Sprite player

async function createSpritePlayer({ group, renderer, lowRes }) {
  const res = lowRes ? 320 : 640;
  const loader = new THREE.TextureLoader();
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  const textures = {};
  await Promise.all(
    POSE_NAMES.map(async (name) => {
      const tex = await loader.loadAsync(`/mascot/${name}-${res}.webp`);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(4, maxAniso);
      textures[name] = tex;
    }),
  );

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0); // pivot at the feet
  const mat = new THREE.MeshBasicMaterial({
    map: textures.front,
    transparent: true,
    alphaTest: 0.5,
    depthWrite: true,
    toneMapped: false,
  });
  const billboard = new THREE.Group(); // yaw toward the camera
  const body = new THREE.Mesh(geo, mat); // pose aspect, mirror, bob, squash
  body.name = 'player-sprite';
  billboard.add(body);
  group.add(billboard);

  let pose = 'front';
  let mirror = false;
  let idle = 0;
  let t = 0;
  let phase = 0;
  let walk = 0;

  const applyPose = (name, flip) => {
    if (name !== pose) {
      pose = name;
      mat.map = textures[name];
      mat.needsUpdate = true;
    }
    mirror = flip;
  };

  return {
    kind: 'sprite',
    update(dt, velocity, camera) {
      t += dt;
      const vx = velocity ? velocity.x : 0;
      const vz = velocity ? velocity.z : 0;
      const speed = Math.hypot(vx, vz);
      const moving = speed > MOVING_SPEED;

      if (camera) {
        camera.getWorldPosition(tmpCam);
        group.getWorldPosition(tmpV);
        billboard.rotation.y = Math.atan2(tmpCam.x - tmpV.x, tmpCam.z - tmpV.z) - group.rotation.y;
        if (moving) {
          camera.getWorldDirection(tmpV);
          const next = choosePose({ x: vx, z: vz }, { x: tmpV.x, z: tmpV.z }, pose);
          applyPose(next.pose, next.mirror);
        }
      }
      if (moving) {
        idle = 0;
      } else {
        idle += dt;
        if (idle > IDLE_FRONT_AFTER && pose !== 'front') applyPose('front', false);
      }

      walk += ((moving ? 1 : 0) - walk) * Math.min(1, dt * 10);
      if (moving) phase += (dt * speed * Math.PI * 2) / STRIDE;
      const step = Math.abs(Math.sin(phase)); // 0 at foot contact, 1 mid-stride
      const breath = Math.sin(t * 2.2) * (1 - walk);
      const squash = (1 - step) * walk * 0.035; // squash at contact, stretch mid-air
      const sy = 1 + breath * 0.008 - squash + step * walk * 0.015;
      const sx = 1 - breath * 0.004 + squash * 0.6;
      const w = SPRITE_HEIGHT * POSE_ASPECT[pose];
      body.scale.set(w * sx * (mirror ? -1 : 1), SPRITE_HEIGHT * sy, 1);
      body.position.y = step * walk * BOB;
    },
    dispose() {
      group.remove(billboard);
      geo.dispose();
      mat.dispose();
      for (const tex of Object.values(textures)) tex.dispose();
    },
  };
}

function createPlaceholderPlayer({ group }) {
  // Last resort when even the sprites fail to load: a simple capsule so the game stays playable.
  const geo = new THREE.CapsuleGeometry(0.28, 1.1, 4, 12);
  geo.translate(0, 0.83, 0);
  const mat = new THREE.MeshBasicMaterial({ color: 0x1d4ed8 });
  const mesh = new THREE.Mesh(geo, mat);
  group.add(mesh);
  return {
    kind: 'sprite',
    update() {},
    dispose() {
      group.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * @typedef {object} Player
 * @property {THREE.Group} object3d group at the player's feet; already added to `scene`. Move it to move the
 *   player (position.x / position.z); keep its rotation at zero, facing is handled inside.
 * @property {'vrm' | 'sculta' | 'sprite'} kind which body loaded
 * @property {(dt: number, velocity: THREE.Vector3, camera: THREE.Camera, feet?: {air: boolean, vy: number}) => void}
 *   update call once per frame with the frame time in seconds and the world velocity in m/s (y ignored);
 *   `feet` (optional: world.js's feet state) says when the player is airborne for the jump tuck, otherwise
 *   the SCULTA body reads jumps off the rise and fall of `object3d`
 * @property {() => void} ready plays a short "ready" flourish when the body has one (a wave; call when play mode starts)
 * @property {() => void} dispose removes the player from the scene and frees its GPU resources
 */

/**
 * Create the village player. Uses `vrmUrl` when the file exists (HEAD answers 200), otherwise the SCULTA
 * model at `scultaUrl` (same check), otherwise the 2D mascot sprites. Never throws: on any failure it
 * falls back to the next body, ending with a plain capsule.
 * @param {object} opts
 * @param {THREE.Scene} opts.scene scene to add the player to
 * @param {THREE.WebGLRenderer} [opts.renderer] used for texture anisotropy and shader warm-up
 * @param {boolean} [opts.lowRes=false] use the 320 px sprites (phones, low-end devices)
 * @param {{bloom?: boolean, lowRes?: boolean}} [opts.quality] the world's quality: `bloom` (the high tier) loads
 *   the player's PBR textures at 1k, otherwise 512
 * @param {string | null} [opts.textureBase='/textures/pbr'] where the PBR sets and their manifest.json live (null: none)
 * @param {string} [opts.vrmUrl='/models/player.vrm']
 * @param {string} [opts.scultaUrl='/models/player.glb'] GLB built from sculta/player.sculta
 * @returns {Promise<Player>}
 */
export async function createPlayer({
  scene,
  renderer,
  lowRes = false,
  quality = null,
  vrmUrl = '/models/player.vrm',
  scultaUrl = '/models/player.glb',
  textureBase = '/textures/pbr',
} = {}) {
  const texRes = quality ? (quality.bloom ? '1k' : '512') : lowRes ? '512' : '1k';
  const group = new THREE.Group();
  group.name = 'player';
  let shadow = null;
  try {
    shadow = makeBlobShadow();
    group.add(shadow.mesh);
  } catch (_) {
    shadow = null;
  }

  let impl = null;
  if (vrmUrl && (await vrmAvailable(vrmUrl))) {
    try {
      impl = await createVrmPlayer({ group, renderer, vrmUrl });
    } catch (err) {
      console.warn('[village] VRM player failed, trying the SCULTA model:', err);
      impl = null;
    }
  }
  if (!impl && scultaUrl && (await vrmAvailable(scultaUrl))) {
    try {
      impl = await createScultaPlayer({ group, scene, renderer, scultaUrl, lowRes, texRes, textureBase });
    } catch (err) {
      console.warn('[village] SCULTA player failed, using sprites:', err);
      impl = null;
    }
  }
  if (!impl) {
    try {
      impl = await createSpritePlayer({ group, renderer, lowRes });
    } catch (err) {
      console.warn('[village] sprite player failed, using a placeholder:', err);
      impl = createPlaceholderPlayer({ group });
    }
  }
  // the SCULTA body casts a real shadow where the renderer has shadow maps; the blob is for the others
  if (shadow && impl.kind === 'sculta' && renderer?.shadowMap?.enabled) shadow.mesh.visible = false;
  if (scene) scene.add(group);

  let disposed = false;
  return {
    object3d: group,
    kind: impl.kind,
    /** A promise of the PBR sets that loaded (once the first update has started their load), or null. */
    get textures() {
      return impl.textures || null;
    },
    update(dt, velocity, camera, feet) {
      if (disposed) return;
      try {
        impl.update(Math.min(dt, 0.1), velocity, camera, feet);
      } catch (err) {
        console.warn('[village] player update failed:', err);
      }
    },
    /** Play a short "ready" flourish (the SCULTA body: a natural wave to the camera); call when play mode starts. */
    ready() {
      if (!disposed) impl.ready?.();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      impl.dispose();
      if (shadow) shadow.dispose();
      group.removeFromParent();
    },
  };
}

// Village player: the site owner's mascot walking around the village.
// Tries a VRM model first (/models/player.vrm, procedural idle + walk), then the SCULTA model (/models/player.glb,
// built from sculta/player.sculta: the mascot as an anime hero in a technician jacket, pivoted parts animated
// procedurally: a confident idle with flourishes, walk, run, jump tuck and landing; cel shading with ink
// outlines made here, so the character reads as anime inside the semi-realistic world; face and sleeve emblem
// drawn as canvas decals), and falls back to the 2D cut-out sprites from /mascot/ drawn on a camera-facing plane
// (cylindrical billboard) with pose switching.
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
// SCULTA player: the mascot as a 3D anime hero, from sculta/player.sculta. Named nodes, each with its origin at
// its joint: player_body (hips), player_head (neck), player_arm_l/r (shoulders), player_leg_l/r (hip joints), and
// player_fore_l/r (elbows) and player_shin_l/r (knees). The model faces +z with its feet on y = 0. Left/right are
// the character's own (left = +x).
//
// The anime look, all made here:
// - each part's glTF primitives are merged into one geometry (one draw call per part) carrying the material's
//   colour, a shading kind (cloth, skin, hair, ink, metal) and an outline weight per vertex;
// - one cel material for all of them: a hard terminator with a thin soft band from the world's sun (and its
//   shadow map, hardened), a shadow tone that is a cooler, more saturated version of the base colour (rosy on
//   skin), flat ambient from the scene's sky environment / hemisphere light, a thin warm rim on the lit side,
//   crisp jagged "angel ring" bands on the hair and a hard glint on metal. The result is a designed display
//   colour, pushed through the inverse of three's ACES curve so the renderer's tone mapping (in the material
//   or in the world's output pass) gives it back unwashed;
// - inverted-hull ink outlines per part that share the part's geometry (smoothed normals as an attribute, so
//   hard edges don't crack), with weights by material (hair heaviest, jacket, then face and hands thinnest)
//   and a width that grows a little with camera distance;
// - drawn line accents (folds, seams, knuckles, laces, zip teeth) are modelled ink pieces drawn flat in ink
//   and kept out of the hulls; the face (calm hooded anime eyes, thick brows, a soft nose, full lips with a
//   subtle smirk, faint stubble) and the sleeve emblem (a gear round a ">_" prompt) are canvas decals; the
//   piercings are small modelled metal pieces with no outline.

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

// ------------------------------------------------------------------ shading kinds and outline weights
export const CEL_KIND = { cloth: 0, skin: 1, hair: 2, ink: 3, metal: 4, face: 5 };

/** Shading kind of a glTF material name. */
export function celKindOf(name) {
  const n = (name || '').toLowerCase();
  if (n.startsWith('skin')) return CEL_KIND.skin;
  if (n.startsWith('hair')) return CEL_KIND.hair;
  if (n.startsWith('ink')) return CEL_KIND.ink;
  if (n.startsWith('metal')) return CEL_KIND.metal;
  return CEL_KIND.cloth;
}

/**
 * Ink outline weight (x the base width) for a material: heavy on the hair and the big shapes of the clothes,
 * light on the face and neck, lightest on the hands; none on the drawn ink pieces, the nose or the piercings.
 * @param {string} name glTF material name
 * @param {boolean} [hand] the material is on a forearm part (the hands)
 */
export function outlineWeight(name, hand = false) {
  const n = (name || '').toLowerCase();
  if (n.startsWith('ink') || n.startsWith('skin_nose') || n.startsWith('metal_fine')) return 0;
  if (n.startsWith('hair')) return 1.3;
  if (n.startsWith('skin')) return hand ? 0.42 : 0.55;
  if (n.startsWith('metal')) return 0.5;
  if (n.startsWith('accent')) return 0.7;
  if (n.startsWith('tee')) return 0.8;
  return 1;
}

/**
 * The outline's width multiplier at a view distance d (metres): grows slowly with distance so the ink stays
 * visible far away without turning cartoonish close up. Same formula as the outline vertex shader.
 */
export function outlineDistanceScale(d) {
  return Math.min(2.6, Math.max(0.55, (Math.max(d, 0.1) / OUTLINE_REF) ** 0.6));
}
const OUTLINE_BASE = 0.0058; // metres at OUTLINE_REF for weight 1
const OUTLINE_REF = 4.6; // the follow camera's distance

// ------------------------------------------------------------------ the cel look, in plain maths (mirrored in GLSL)
const LUMA = [0.2126, 0.7152, 0.0722];
/**
 * Shadow tone of a linear base colour: cooler and more saturated (rosy on skin), never grey.
 * @param {number[]} c linear rgb
 * @param {number} kind CEL_KIND
 */
export function celShadowTone(c, kind) {
  const tint = kind === CEL_KIND.skin || kind === CEL_KIND.face ? [0.93, 0.66, 0.7] : kind === CEL_KIND.hair ? [0.8, 0.8, 1.0] : [0.86, 0.84, 0.94];
  const t = c.map((v, i) => v * tint[i]);
  const l = t[0] * LUMA[0] + t[1] * LUMA[1] + t[2] * LUMA[2];
  return t.map((v) => Math.max(0, l + (v - l) * 1.3));
}

/** The soft shoulder that keeps designed colours under 0.85 (display linear) so nothing clips or blooms much. */
export function celShoulder(x) {
  return x < 0.7 ? x : 0.85 - 0.15 * Math.exp(-(x - 0.7) / 0.15);
}

// three's ACESFilmicToneMapping matrices (GLSL column vectors), as THREE.Matrix3 (row-major set)
const ACES_IN = new THREE.Matrix3().set(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777);
const ACES_OUT = new THREE.Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
const ACES_IN_INV = ACES_IN.clone().invert();
const ACES_OUT_INV = ACES_OUT.clone().invert();
const rrtFit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const rrtInv = (y) => {
  const a = 0.983729 * y - 1;
  const b = 0.432951 * y - 0.0245786;
  const c = 0.238081 * y + 0.000090537;
  return (-b - Math.sqrt(Math.max(b * b - 4 * a * c, 0))) / (2 * a);
};
/** three's ACES filmic curve on a linear rgb (exposure included), for tests. */
export function acesFilmic(rgb, exposure = 1) {
  const v = new THREE.Vector3(...rgb).multiplyScalar(exposure / 0.6).applyMatrix3(ACES_IN);
  v.set(rrtFit(v.x), rrtFit(v.y), rrtFit(v.z)).applyMatrix3(ACES_OUT);
  return [v.x, v.y, v.z].map((x) => Math.min(1, Math.max(0, x)));
}
/** Scene radiance that three's ACES curve maps to the display-linear colour d (the shader's celInvACES). */
export function acesInverse(d, exposure = 1) {
  const v = new THREE.Vector3(...d.map((x) => Math.min(0.85, Math.max(0, x)))).applyMatrix3(ACES_OUT_INV);
  v.set(rrtInv(Math.min(0.92, Math.max(0, v.x))), rrtInv(Math.min(0.92, Math.max(0, v.y))), rrtInv(Math.min(0.92, Math.max(0, v.z))));
  v.applyMatrix3(ACES_IN_INV).multiplyScalar(0.6 / exposure);
  return [v.x, v.y, v.z].map((x) => Math.max(0, x));
}

/** Uniforms shared by every cel and outline material of one player (one object, updated once a frame). */
function makeCelUniforms() {
  return {
    uCelTerm: { value: 0.04 }, // terminator: N·L where the light starts
    uCelSoft: { value: 0.035 }, // half-width of the soft band at the terminator
    uCelDirect: { value: 0.66 }, // sun on the lit side (x sun irradiance / π)
    uCelAmbLit: { value: 0.32 }, // sky on the lit side
    uCelFill: { value: 0.16 }, // sun bounce in the shadow tone
    uCelAmbShade: { value: 0.62 }, // sky in the shadow tone
    uCelRim: { value: 0.55 }, // warm rim on the lit side
    uCelRimCol: { value: new THREE.Color(1.0, 0.82, 0.62) },
    uCelHairSpec: { value: new THREE.Color(0.2, 0.21, 0.26) }, // angel ring on black hair: kept dim so the hair reads black, not grey
    uCelExposure: { value: 1 }, // renderer.toneMappingExposure
    uCelGain: { value: 1 }, // follows the world's exposure changes (night)
    uCelInvOut: { value: ACES_OUT_INV.clone() },
    uCelInvIn: { value: ACES_IN_INV.clone() },
    uCelFloor: { value: new THREE.Color(0.3, 0.34, 0.5) }, // least sky irradiance (night)
    uInk: { value: new THREE.Color(0.016, 0.01, 0.014) }, // dark warm ink (linear)
    uOutW: { value: OUTLINE_BASE },
    uOutRef: { value: OUTLINE_REF },
  };
}

const CEL_VERT = /* glsl */ `
#ifdef CEL_KIND_UNIFORM
  uniform float uCelKind;
#else
  attribute float aKind;
#endif
varying float vKind;
varying vec3 vCelObj;
varying vec3 vHairT;
`;

const CEL_FRAG = /* glsl */ `
uniform float uCelTerm; uniform float uCelSoft; uniform float uCelDirect; uniform float uCelAmbLit;
uniform float uCelFill; uniform float uCelAmbShade; uniform float uCelRim; uniform vec3 uCelRimCol;
uniform vec3 uCelHairSpec; uniform float uCelExposure; uniform float uCelGain; uniform mat3 uCelInvOut;
uniform mat3 uCelInvIn; uniform vec3 uInk; uniform vec3 uCelFloor;
varying float vKind;
varying vec3 vCelObj;
varying vec3 vHairT;

vec3 celShadowTone( vec3 c, float k ) {
  vec3 tint = vec3( 0.86, 0.84, 0.94 );
  if ( abs( k - 1.0 ) < 0.5 || k > 4.5 ) tint = vec3( 0.93, 0.66, 0.7 );
  else if ( k > 1.5 && k < 2.5 ) tint = vec3( 0.8, 0.8, 1.0 );
  vec3 t = c * tint;
  float l = dot( t, vec3( 0.2126, 0.7152, 0.0722 ) );
  return max( vec3( l ) + ( t - vec3( l ) ) * 1.3, vec3( 0.0 ) );
}
void celAccum( vec3 L, vec3 col, float sh, vec3 N, inout vec3 sun, inout float lit, inout float litNs, inout vec3 Ld, inout float lmax ) {
  float m = max( col.r, max( col.g, col.b ) );
  float band = smoothstep( uCelTerm - uCelSoft, uCelTerm + uCelSoft, dot( N, L ) );
  // a third of the light's tint: a warm sun warms the character without turning it all orange
  sun += mix( vec3( dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) ), col, 0.33 );
  if ( m > lmax ) {
    lmax = m;
    Ld = L;
    litNs = band;
    lit = band * smoothstep( 0.3, 0.7, sh );
  }
}
vec3 celShoulder( vec3 x ) {
  return mix( x, vec3( 0.85 ) - 0.15 * exp( -( x - vec3( 0.7 ) ) / 0.15 ), step( vec3( 0.7 ), x ) );
}
vec3 celInvACES( vec3 d ) {
  vec3 y = clamp( uCelInvOut * clamp( d, 0.0, 0.85 ), 0.0, 0.92 );
  vec3 a = 0.983729 * y - 1.0;
  vec3 b = 0.4329510 * y - 0.0245786;
  vec3 c = 0.238081 * y + 0.000090537;
  vec3 x = ( -b - sqrt( max( b * b - 4.0 * a * c, 0.0 ) ) ) / ( 2.0 * a );
  return max( uCelInvIn * x, 0.0 ) * 0.6 / max( uCelExposure, 1e-3 );
}
`;

// replaces three's light loops: everything the cel look needs, into celOut (a designed display colour)
const CEL_LIGHTS = /* glsl */ `
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );
float celK = floor( vKind + 0.5 );
vec3 celBase = diffuseColor.rgb;
vec3 celSun = vec3( 0.0 );
float celLit = 0.0;
float celLitNs = 0.0;
vec3 celL = vec3( 0.0, 1.0, 0.0 );
float celLmax = -1.0;
IncidentLight directLight;
#if ( NUM_DIR_LIGHTS > 0 )
  DirectionalLight directionalLight;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow directionalLightShadow;
  #endif
  float celSh;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    directionalLight = directionalLights[ i ];
    getDirectionalLightInfo( directionalLight, directLight );
    celSh = 1.0;
    #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
    directionalLightShadow = directionalLightShadows[ i ];
    celSh = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
    #endif
    celAccum( directLight.direction, directLight.color, celSh, geometryNormal, celSun, celLit, celLitNs, celL, celLmax );
  }
  #pragma unroll_loop_end
#endif
// flat sky light: the irradiance for a normal bent most of the way up, so the shadow side reads as one tone
vec3 celUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
vec3 celFlatN = normalize( mix( geometryNormal, celUp, 0.7 ) );
vec3 celAmb = getAmbientLightIrradiance( ambientLightColor );
#if ( NUM_HEMI_LIGHTS > 0 )
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
    celAmb += getHemisphereLightIrradiance( hemisphereLights[ i ], celFlatN );
  }
  #pragma unroll_loop_end
#endif
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
  celAmb += getIBLIrradiance( celFlatN );
#endif
celAmb = mix( vec3( dot( celAmb, vec3( 0.2126, 0.7152, 0.0722 ) ) ), celAmb, 0.5 );
// a cool floor, so the character still reads on a dark night
celAmb = max( celAmb, uCelFloor );
vec3 celSunD = celSun * RECIPROCAL_PI;
vec3 celAmbD = celAmb * RECIPROCAL_PI;
vec3 celLitC = celBase * ( celSunD * uCelDirect + celAmbD * uCelAmbLit );
vec3 celShdC = celShadowTone( celBase, celK ) * ( celSunD * uCelFill + celAmbD * uCelAmbShade );
vec3 celOut = mix( celShdC, celLitC, celLit );
// thin warm rim where the surface turns away on the lit side
float celNV = saturate( dot( geometryNormal, geometryViewDir ) );
float celRim = smoothstep( 0.68, 0.74, 1.0 - celNV ) * celLitNs * smoothstep( 0.0, 0.3, dot( geometryNormal, celL ) );
celOut += celRim * uCelRim * celSunD * uCelRimCol * ( 0.35 + 0.65 * celLit ) * ( 0.3 + celBase );
// hair: the "angel ring", a crisp jagged band of shine round the crown (head space: a band of polar angle round
// the skull's centre), where the hair faces the camera; brighter on the lit side
if ( celK > 1.5 && celK < 2.5 ) {
  vec3 celHc = vCelObj - vec3( 0.0, 0.165, 0.0 );
  float celPolar = acos( clamp( celHc.y / max( length( celHc ), 1e-4 ), -1.0, 1.0 ) );
  float celAng = atan( celHc.x, celHc.z );
  float celJag = sin( celAng * 19.0 ) * 0.6 + sin( celAng * 7.0 + 1.7 ) * 0.4;
  float celMid = 0.74 + celJag * 0.045;
  float celRing = smoothstep( 0.075, 0.06, abs( celPolar - celMid ) ) * smoothstep( 0.25, 0.5, celNV );
  celOut += celRing * uCelHairSpec * ( 0.4 + 0.6 * celLit ) * ( celSunD * 0.5 + celAmbD * 0.5 );
}
// metal: a hard glint
if ( abs( celK - 4.0 ) < 0.5 ) {
  float celG = step( 0.93, dot( geometryNormal, normalize( celL + geometryViewDir ) ) );
  celOut += celG * celSunD * 0.6 * celLit;
}
if ( celK > 2.5 && celK < 3.5 ) celOut = uInk;
`;

const CEL_TAIL = /* glsl */ `
celOut = celShoulder( celOut * uCelGain );
#ifdef CEL_INV_ACES
  outgoingLight = celInvACES( celOut );
#else
  outgoingLight = celOut;
#endif
#include <opaque_fragment>`;

/**
 * The cel material (a MeshStandardMaterial with its lighting replaced). Base colour from the vertex colours
 * (merged parts) or from a map (decals, kind fixed by `kind`).
 * @param {object} U makeCelUniforms()
 * @param {object} [o]
 * @param {THREE.Texture} [o.map]
 * @param {number} [o.kind] shading kind for a material without the aKind attribute
 * @param {boolean} [o.invAces] the renderer tone-maps with ACES filmic
 * @param {object} [o.extra] more MeshStandardMaterial parameters
 */
function celMaterial(U, { map = null, kind = null, invAces = true, extra = {} } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: !map,
    map,
    roughness: 1,
    metalness: 0,
    ...extra,
  });
  mat.name = 'player-cel';
  mat.userData.keepMaterial = true;
  mat.defines = {};
  if (kind !== null) mat.defines.CEL_KIND_UNIFORM = '';
  if (invAces) mat.defines.CEL_INV_ACES = '';
  const kindU = { value: kind ?? 0 };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, U, { uCelKind: kindU });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${CEL_VERT}`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        // the face and neck shade as one smooth round form (no nose or lip terminators): normals bent toward a
        // sphere round the head
        #ifdef CEL_KIND_UNIFORM
          if ( uCelKind > 4.5 ) objectNormal = normalize( mix( objectNormal, normalize( position - vec3( 0.0, 0.13, -0.01 ) ), 0.78 ) );
        #else
          if ( aKind > 4.5 ) objectNormal = normalize( mix( objectNormal, normalize( position - vec3( 0.0, 0.13, -0.01 ) ), 0.78 ) );
        #endif`,
      )
      .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef CEL_KIND_UNIFORM
        vKind = uCelKind;
      #else
        vKind = aKind;
      #endif
      vCelObj = position;
      // hair strands run down the head and back over the crown (head space: +y up, +z front)
      vec3 celHairD = vec3( 0.0, -0.857, -0.514 );
      vHairT = normalize( normalMatrix * ( celHairD - objectNormal * dot( celHairD, objectNormal ) + vec3( 0.0, 0.0, -1e-3 ) ) );`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CEL_FRAG}`)
      .replace('#include <lights_fragment_begin>', CEL_LIGHTS)
      .replace('#include <lights_fragment_maps>', '')
      .replace('#include <lights_fragment_end>', '')
      .replace('#include <opaque_fragment>', CEL_TAIL)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nif(any(isnan(gl_FragColor))||any(isinf(gl_FragColor))) gl_FragColor=vec4(0.0,0.0,0.0,1.0); gl_FragColor.rgb=clamp(gl_FragColor.rgb,0.0,48.0);');
  };
  mat.customProgramCacheKey = () => `player-cel-${kind === null ? 'v' : 'u'}-${invAces ? 1 : 0}-${map ? 1 : 0}`;
  return mat;
}

/** Inverted-hull outline: back faces pushed out along the smoothed normals, flat dark ink, fogged. */
function outlineMaterial(U) {
  const mat = new THREE.ShaderMaterial({
    name: 'player-outline',
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uInk: U.uInk, uOutW: U.uOutW, uOutRef: U.uOutRef },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      attribute vec3 aOutN;
      attribute float aOutW;
      uniform float uOutW;
      uniform float uOutRef;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
        vec3 n = normalize( normalMatrix * aOutN );
        float d = isOrthographic ? uOutRef : max( -mvPosition.z, 0.1 );
        float w = uOutW * aOutW * clamp( pow( d / uOutRef, 0.6 ), 0.55, 2.6 );
        mvPosition.xyz += n * w;
        mvPosition.z -= w * 0.6; // sit a little behind, so the hull never pokes through nearby surfaces
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uInk;
      void main() {
        gl_FragColor = vec4( uInk, 1.0 );
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    side: THREE.BackSide,
    fog: true,
  });
  mat.toneMapped = false;
  mat.userData.keepMaterial = true;
  return mat;
}

// ------------------------------------------------------------------ merging a part's primitives
/**
 * Normals averaged over every vertex at the same position (to 0.1 mm), for the outline hull: split normals
 * at hard edges would tear it open.
 * @param {Float32Array} pos xyz
 * @param {Float32Array} nrm xyz
 * @param {number} count vertices to smooth (the rest keep their own normal)
 * @returns {Float32Array}
 */
export function smoothNormals(pos, nrm, count = pos.length / 3) {
  const out = new Float32Array(nrm.length);
  out.set(nrm);
  const key = (i) => `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`;
  const acc = new Map();
  for (let i = 0; i < count; i++) {
    const k = key(i);
    let a = acc.get(k);
    if (!a) {
      a = [0, 0, 0];
      acc.set(k, a);
    }
    a[0] += nrm[i * 3];
    a[1] += nrm[i * 3 + 1];
    a[2] += nrm[i * 3 + 2];
  }
  for (let i = 0; i < count; i++) {
    const a = acc.get(key(i));
    const l = Math.hypot(a[0], a[1], a[2]);
    if (l > 1e-6) {
      out[i * 3] = a[0] / l;
      out[i * 3 + 1] = a[1] / l;
      out[i * 3 + 2] = a[2] / l;
    }
  }
  return out;
}

/**
 * Merge every mesh under a part node (not crossing into another player_ part) into one indexed geometry in
 * the part's own space, ink pieces last. Attributes: position, normal, color (the material's linear colour),
 * aKind, aOutW (outline weight), aOutN (smoothed normal).
 * @param {THREE.Object3D} part
 * @returns {{geometry: THREE.BufferGeometry, inkStart: number, meshes: THREE.Mesh[]}} inkStart: index count
 *   before the first ink triangle (the outline's draw range)
 */
export function bakePart(part) {
  const hand = /fore/.test(part.name);
  const meshes = [];
  part.traverse((o) => {
    if (o.isMesh) meshes.push(o);
  });
  part.updateWorldMatrix(true, true);
  const inv = new THREE.Matrix4().copy(part.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const items = meshes.map((mesh) => {
    const name = mesh.material?.name || '';
    let kind = celKindOf(name);
    if (kind === CEL_KIND.skin && /head/.test(part.name)) kind = CEL_KIND.face;
    return { mesh, name, kind, w: outlineWeight(name, hand) };
  });
  items.sort((a, b) => (a.w === 0) - (b.w === 0));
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
  const kind = new Float32Array(nv);
  const outW = new Float32Array(nv);
  const index = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
  let vo = 0;
  let io = 0;
  let inkStart = -1;
  let inkVerts = nv;
  for (const it of items) {
    const g = it.mesh.geometry;
    const P = g.attributes.position;
    const N = g.attributes.normal;
    if (it.w === 0 && inkStart < 0) {
      inkStart = io;
      inkVerts = vo;
    }
    m.multiplyMatrices(inv, it.mesh.matrixWorld);
    nm.getNormalMatrix(m);
    const c = it.mesh.material?.color || new THREE.Color(0.5, 0.5, 0.5);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m);
      pos.set([v.x, v.y, v.z], (vo + i) * 3);
      if (N) v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      else v.set(0, 1, 0);
      nrm.set([v.x, v.y, v.z], (vo + i) * 3);
      col.set([c.r, c.g, c.b], (vo + i) * 3);
      kind[vo + i] = it.kind;
      outW[vo + i] = it.w;
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) index[io + i] = g.index.getX(i) + vo;
    else for (let i = 0; i < P.count; i++) index[io + i] = i + vo;
    io += g.index ? g.index.count : P.count;
    vo += P.count;
  }
  if (inkStart < 0) inkStart = io;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geometry.setAttribute('aOutW', new THREE.BufferAttribute(outW, 1));
  geometry.setAttribute('aOutN', new THREE.BufferAttribute(smoothNormals(pos, nrm, inkVerts), 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, inkStart, meshes };
}

// ------------------------------------------------------------------ face decal
// Face decal area in the head node's local space (metres; +y up from the neck joint, +z out of the face). From
// sculta/player.sculta (head built with the chin at z 1.50, moved up 0.055, pivot at 1.505): eyes at y ≈ 0.150
// (x ±0.031), brows ≈ 0.171, nose tip ≈ 0.112, mouth ≈ 0.084, chin ≈ 0.05.
const FACE = { x0: -0.083, x1: 0.083, y0: 0.04, y1: 0.205 };

/**
 * Draw the owner's face, anime style, on a square canvas mapped onto FACE: calm, slightly hooded dark brown eyes
 * (a heavy, fairly flat upper lash line that sits over the top of the iris, a close lid crease with a soft lid
 * shadow, a small highlight), thick fairly straight dark brows, a broad soft nose (a bridge line, a tip shadow
 * and both nostrils), full closed lips with a subtle smirk (his left corner, canvas right, a touch higher), a
 * faint thin moustache and light chin stubble. `closed` draws the blink frame (heavy closed lids).
 * @param {boolean} closed
 * @param {number} [px=512] canvas size
 * @returns {HTMLCanvasElement}
 */
export function drawFace(closed, px = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  const PX = px / (FACE.x1 - FACE.x0); // canvas px per metre
  const X = (m) => (m - FACE.x0) * PX;
  const Y = (m) => (FACE.y1 - m) * PX;
  const L = (m) => m * PX; // a length
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const INK = '#1b1216';
  // a deterministic jitter for the stubble (the same face every load)
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  // very light warmth on the cheeks
  ctx.strokeStyle = 'rgba(200, 104, 96, 0.22)';
  ctx.lineWidth = L(0.0007);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const x = s * (0.042 + k * 0.0045);
      ctx.beginPath();
      ctx.moveTo(X(x - s * 0.0012), Y(0.1265));
      ctx.lineTo(X(x + s * 0.0016), Y(0.1315));
      ctx.stroke();
    }
  }

  // eyes; side -1 = the eye on the canvas' left (his right eye), +1 = his left eye; the outer corner points to `side`
  const W = L(0.0385);
  const H = L(0.0205);
  const eye = (side) => {
    const cx = X(side * 0.0315);
    const cy = Y(0.1495);
    const p = (dx, dy) => [cx + side * dx * W, cy + dy * H];
    const inner = p(-0.5, 0.1);
    const outer = p(0.52, 0.02);
    // hooded upper lid: a low, nearly flat line from the inner corner that droops a little to the outer corner
    const upper = (c) => {
      c.moveTo(...inner);
      c.bezierCurveTo(...p(-0.3, -0.42), ...p(0.22, -0.46), ...outer);
    };
    const lower = (c) => c.bezierCurveTo(...p(0.34, 0.44), ...p(-0.2, 0.5), ...inner);
    // the lid crease close over the lash line and a soft shadow on the hooded lid between them
    ctx.fillStyle = 'rgba(150, 86, 78, 0.22)';
    ctx.beginPath();
    ctx.moveTo(...p(-0.48, 0.02));
    ctx.bezierCurveTo(...p(-0.3, -0.78), ...p(0.28, -0.82), ...p(0.58, -0.08));
    ctx.bezierCurveTo(...p(0.22, -0.5), ...p(-0.3, -0.46), ...p(-0.48, 0.02));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(78, 44, 44, 0.75)';
    ctx.lineWidth = L(0.0007);
    ctx.beginPath();
    ctx.moveTo(...p(-0.34, -0.5));
    ctx.bezierCurveTo(...p(-0.12, -0.8), ...p(0.3, -0.82), ...p(0.56, -0.18));
    ctx.stroke();
    if (closed) {
      // closed: a heavy lid line that sags gently, with the lashes at the outer corner
      ctx.strokeStyle = INK;
      ctx.lineWidth = L(0.0019);
      ctx.beginPath();
      ctx.moveTo(...p(-0.5, 0.06));
      ctx.bezierCurveTo(...p(-0.2, 0.3), ...p(0.25, 0.3), ...p(0.54, 0.08));
      ctx.stroke();
      ctx.lineWidth = L(0.0011);
      ctx.beginPath();
      ctx.moveTo(...p(0.5, 0.1));
      ctx.lineTo(...p(0.64, 0.02));
      ctx.stroke();
      return;
    }
    // the white of the eye, then the iris clipped to it
    ctx.save();
    ctx.beginPath();
    upper(ctx);
    lower(ctx);
    ctx.closePath();
    ctx.fillStyle = '#f7f0ea';
    ctx.fill();
    ctx.clip();
    // the lid's shadow on the white and the top of the iris
    const ix = cx + side * 0.04 * W;
    const iy = cy + 0.14 * H;
    const irx = L(0.0088);
    const iry = L(0.0104);
    const ig = ctx.createLinearGradient(0, iy - iry, 0, iy + iry);
    ig.addColorStop(0, '#120a07');
    ig.addColorStop(0.5, '#2a1810');
    ig.addColorStop(0.85, '#53321f');
    ig.addColorStop(1, '#6a4128');
    ctx.fillStyle = ig;
    ctx.beginPath();
    ctx.ellipse(ix, iy, irx, iry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0e0705';
    ctx.lineWidth = L(0.0007);
    ctx.stroke();
    ctx.fillStyle = '#080404';
    ctx.beginPath();
    ctx.ellipse(ix, iy - iry * 0.04, irx * 0.44, iry * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(90, 50, 60, 0.42)';
    ctx.fillRect(cx - W, cy - H, W * 2, H * 0.78);
    // a small highlight under the lid and a faint warm glint low in the iris
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(ix - side * irx * 0.34, iy - iry * 0.18, L(0.0021), L(0.0024), -0.4 * side, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 170, 110, 0.45)';
    ctx.lineWidth = L(0.0007);
    ctx.beginPath();
    ctx.arc(ix, iy, iry * 0.72, Math.PI * 0.28, Math.PI * 0.72);
    ctx.stroke();
    ctx.restore();
    // heavy upper lash line along the hooded lid, thickest toward the outer corner, a short soft flick
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(...p(-0.52, 0.12));
    ctx.bezierCurveTo(...p(-0.3, -0.5), ...p(0.22, -0.56), ...p(0.56, 0.0));
    ctx.lineTo(...p(0.66, -0.06));
    ctx.lineTo(...p(0.58, 0.12));
    ctx.bezierCurveTo(...p(0.22, -0.3), ...p(-0.28, -0.3), ...p(-0.52, 0.12));
    ctx.closePath();
    ctx.fill();
    // a soft lower lid line
    ctx.strokeStyle = 'rgba(60, 34, 34, 0.7)';
    ctx.lineWidth = L(0.0007);
    ctx.beginPath();
    ctx.moveTo(...p(0.5, 0.12));
    ctx.bezierCurveTo(...p(0.36, 0.44), ...p(0.0, 0.52), ...p(-0.3, 0.42));
    ctx.stroke();
  };
  eye(-1);
  eye(1);

  // brows: thick and fairly straight, low over the eyes, the inner ends a little feathered, the outer ends
  // easing down; his left one a touch higher (the smirk side)
  for (const side of [-1, 1]) {
    const lift = side > 0 ? 0.0008 : 0;
    const bx = (m) => X(side * m);
    ctx.fillStyle = '#17100f';
    ctx.beginPath();
    ctx.moveTo(bx(0.0095), Y(0.1655 + lift));
    ctx.quadraticCurveTo(bx(0.0092), Y(0.1715 + lift), bx(0.016), Y(0.1728 + lift));
    ctx.quadraticCurveTo(bx(0.036), Y(0.1752 + lift), bx(0.0525), Y(0.1688 + lift));
    ctx.quadraticCurveTo(bx(0.040), Y(0.1694 + lift), bx(0.020), Y(0.1668 + lift));
    ctx.quadraticCurveTo(bx(0.013), Y(0.1658 + lift), bx(0.0095), Y(0.1655 + lift));
    ctx.closePath();
    ctx.fill();
    // a few hairs at the inner end
    ctx.strokeStyle = 'rgba(23, 16, 15, 0.7)';
    ctx.lineWidth = L(0.0006);
    for (let k = 0; k < 3; k++) {
      const x = 0.0085 + k * 0.0022;
      ctx.beginPath();
      ctx.moveTo(bx(x), Y(0.1652 + lift));
      ctx.lineTo(bx(x + 0.0012), Y(0.1712 + lift + k * 0.0004));
      ctx.stroke();
    }
  }

  // nose: a soft bridge line on the shadow side, a shadow under the broad tip and both nostrils
  ctx.strokeStyle = 'rgba(120, 62, 58, 0.55)';
  ctx.lineWidth = L(0.0007);
  ctx.beginPath();
  ctx.moveTo(X(-0.0045), Y(0.136));
  ctx.quadraticCurveTo(X(-0.0068), Y(0.122), X(-0.0062), Y(0.1135));
  ctx.stroke();
  ctx.fillStyle = 'rgba(150, 78, 70, 0.28)';
  ctx.beginPath();
  ctx.ellipse(X(0.0), Y(0.1048), L(0.0085), L(0.0018), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(96, 46, 44, 0.85)';
  ctx.lineWidth = L(0.0008);
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(X(s * 0.0108), Y(0.1095));
    ctx.quadraticCurveTo(X(s * 0.0098), Y(0.1052), X(s * 0.0046), Y(0.1056));
    ctx.stroke();
  }

  // a faint thin moustache over the upper lip
  ctx.strokeStyle = 'rgba(52, 34, 32, 0.24)';
  ctx.lineWidth = L(0.0006);
  for (let k = 0; k < 26; k++) {
    const t = k / 25;
    const x = -0.0195 + t * 0.039;
    const y = 0.0935 + 0.0028 * Math.sin(t * Math.PI) + (rnd() - 0.5) * 0.0012;
    ctx.beginPath();
    ctx.moveTo(X(x), Y(y + 0.0018));
    ctx.lineTo(X(x + Math.sign(x) * 0.0012), Y(y - 0.0006));
    ctx.stroke();
  }
  // light stubble on the chin (a soft goatee shadow) and a little under the lower lip
  const gt = ctx.createRadialGradient(X(0), Y(0.064), 0, X(0), Y(0.064), L(0.014));
  gt.addColorStop(0, 'rgba(60, 38, 36, 0.1)');
  gt.addColorStop(0.7, 'rgba(60, 38, 36, 0.06)');
  gt.addColorStop(1, 'rgba(60, 38, 36, 0)');
  ctx.fillStyle = gt;
  ctx.beginPath();
  ctx.ellipse(X(0), Y(0.0645), L(0.0145), L(0.0115), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(52, 34, 32, 0.13)';
  for (let k = 0; k < 70; k++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd());
    ctx.fillRect(X(Math.cos(a) * r * 0.012), Y(0.064 + Math.sin(a) * r * 0.0085), L(0.0005), L(0.0009));
  }
  for (let k = 0; k < 14; k++) ctx.fillRect(X((rnd() - 0.5) * 0.007), Y(0.0695 + rnd() * 0.003), L(0.0005), L(0.0009));

  // full closed lips: the lower lip a soft rosy-brown shape with a shadow under it, the upper lip a thinner tint
  // over the lip line; the mouth line sits level with his left corner (canvas right) a touch higher: a smirk
  const mL = [X(-0.0215), Y(0.0868)];
  const mR = [X(0.0225), Y(0.0886)];
  ctx.fillStyle = 'rgba(176, 92, 86, 0.44)';
  ctx.beginPath();
  ctx.moveTo(X(-0.0195), Y(0.0866));
  ctx.bezierCurveTo(X(-0.012), Y(0.0762), X(0.012), Y(0.0762), X(0.0205), Y(0.0880));
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(160, 84, 80, 0.34)';
  ctx.beginPath();
  ctx.moveTo(X(-0.0205), Y(0.0868));
  ctx.bezierCurveTo(X(-0.012), Y(0.0912), X(-0.005), Y(0.0922), X(0.0), Y(0.0906));
  ctx.bezierCurveTo(X(0.005), Y(0.0924), X(0.013), Y(0.0916), X(0.0215), Y(0.0884));
  ctx.closePath();
  ctx.fill();
  // the mouth line
  ctx.strokeStyle = 'rgba(70, 30, 32, 0.95)';
  ctx.lineWidth = L(0.0009);
  ctx.beginPath();
  ctx.moveTo(...mL);
  ctx.bezierCurveTo(X(-0.009), Y(0.0856), X(0.008), Y(0.0866), ...mR);
  ctx.stroke();
  // the shadow under the lower lip and a small highlight on it
  ctx.strokeStyle = 'rgba(110, 56, 52, 0.55)';
  ctx.lineWidth = L(0.0008);
  ctx.beginPath();
  ctx.moveTo(X(-0.0095), Y(0.0754));
  ctx.quadraticCurveTo(X(0.0), Y(0.0738), X(0.0095), Y(0.0754));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 226, 214, 0.45)';
  ctx.lineWidth = L(0.0007);
  ctx.beginPath();
  ctx.moveTo(X(-0.005), Y(0.0812));
  ctx.lineTo(X(0.004), Y(0.0812));
  ctx.stroke();
  // the corners: a small tick up at his left (the smirk), a plain one at his right
  ctx.strokeStyle = INK;
  ctx.lineWidth = L(0.0008);
  ctx.beginPath();
  ctx.moveTo(...mR);
  ctx.quadraticCurveTo(X(0.0245), Y(0.0894), X(0.0252), Y(0.0910));
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(...mL);
  ctx.lineTo(X(-0.0228), Y(0.0874));
  ctx.stroke();
  return canvas;
}

/**
 * Face decal: a grid over FACE, each vertex dropped onto the head's skin by a ray along -z (head space) and
 * lifted 1.5 mm off it, so the drawn face hugs the modelled face. Cel shaded like the skin, drawn after the
 * opaque head with a polygon offset so it never z-fights.
 * @param {THREE.Object3D} head the player_head node, world matrices up to date (before its parts are merged)
 */
function makeFaceDecal(head, renderer, px, U, invAces) {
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
  const geo = new THREE.PlaneGeometry(w, h, 40, 40);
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

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  const makeTex = (closed) => {
    const tex = new THREE.CanvasTexture(drawFace(closed, px));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, maxAniso);
    return tex;
  };
  const open = makeTex(false);
  const shut = makeTex(true);
  const mat = celMaterial(U, {
    map: open,
    kind: CEL_KIND.face,
    invAces,
    extra: { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'player-face';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.art = true; // keep this material (world.js restyles meshes it hasn't marked)
  mesh.raycast = () => {};

  let blinkIn = 1.5 + Math.random() * BLINK_EVERY;
  let blinkT = -1;
  let twice = false;
  let held = false; // eyes kept shut (the stretch)
  return {
    mesh,
    /** Keep the eyes shut (true) or let them blink again (false). */
    hold(v) {
      held = v;
      mat.map = v ? shut : open;
    },
    update(dt) {
      if (held) return;
      if (blinkT < 0) {
        blinkIn -= dt;
        if (blinkIn > 0) return;
        blinkT = 0;
        mat.map = shut;
      }
      blinkT += dt;
      if (blinkT > 0.12) {
        blinkT = -1;
        mat.map = open;
        // now and then a quick double blink
        twice = !twice && Math.random() < 0.2;
        blinkIn = twice ? 0.18 : BLINK_EVERY * (0.6 + Math.random() * 0.8);
      }
    },
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
      open.dispose();
      shut.dispose();
    },
  };
}

// ------------------------------------------------------------------ sleeve emblem decal
// The round patch on the left sleeve, in player_arm_l's local space (from sculta/player.sculta: the patch is a
// disc of radius 0.024 whose outer face sits 0.0637 out from the sleeve's axis, 0.105 below the shoulder, and
// the arm is tilted out 5°).
export const EMBLEM = (() => {
  const a = (-5 * Math.PI) / 180; // rot(0, -5, 0) in SCULTA's Z-up space
  const sx = 0.0637 + 0.0007;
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

function makeEmblemDecal(U, invAces) {
  const tex = new THREE.CanvasTexture(drawEmblem(128));
  tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.PlaneGeometry(EMBLEM.size, EMBLEM.size);
  const mat = celMaterial(U, {
    map: tex,
    kind: CEL_KIND.cloth,
    invAces,
    extra: { transparent: true, alphaTest: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'player-emblem';
  mesh.position.set(...EMBLEM.pos);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...EMBLEM.normal));
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.art = true;
  mesh.raycast = () => {};
  return {
    mesh,
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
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
  // a two-finger salute to the camera: turn to it, hand to the temple, a nod, a flick out
  ready: { dur: 1.8, face: true },
  // a big stretch: arms up overhead, lean back, eyes shut
  stretch: { dur: 2.4, face: false },
};

/**
 * Joint angles (radians, added to the rest pose) for one frame.
 * @param {object} s state: t (s), phase (walk cycle), walk 0..1, run 0..1, air 0..1, rise -1..1, land 0..1,
 *   fl: null | {name, t} (a flourish and its time)
 * @returns {object} legL/legR {x, z}, shinL/shinR {x}, armL/armR {x, y, z}, foreL/foreR {x, z}, body {x, y, z, sy},
 *   head {x, y, z}, eyesShut, flourish 0..1
 */
export function scultaPose(s) {
  const { t, phase, walk, run, air, rise, land } = s;
  const ground = 1 - air;
  const sn = Math.sin(phase);
  const idle = (1 - walk) * ground;
  const breath = Math.sin(t * 2.1) * idle;
  const shift = Math.sin(t * 0.45) * idle; // slow weight shift between the legs
  const p = {
    legL: { x: 0, z: 0 },
    legR: { x: 0, z: 0 },
    shinL: { x: 0 },
    shinR: { x: 0 },
    armL: { x: 0, y: 0, z: 0 },
    armR: { x: 0, y: 0, z: 0 },
    foreL: { x: 0, z: 0 },
    foreR: { x: 0, z: 0 },
    body: { x: 0, y: 0, z: 0, sy: 1 },
    head: { x: 0, y: 0, z: 0 },
    eyesShut: false,
    flourish: 0,
  };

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
      // a casual two-finger salute to the camera: the right hand up to the temple (angles fitted to put the
      // wrist and knuckles there, the elbow out), a nod, then a flick out and away
      const up = smooth01((s.fl.t - 0.1) / 0.35);
      const flick = smooth01((s.fl.t - 0.95) / 0.25);
      p.armR.x = mix(p.armR.x, -1.4 * up + 0.2 * flick);
      p.armR.y = mix(p.armR.y, 0.7 * up - 0.2 * flick);
      p.armR.z = mix(p.armR.z, -1.1 * up - 0.3 * flick);
      p.foreR.x = mix(p.foreR.x, -2.0 * up + 0.75 * flick);
      p.foreR.z = mix(p.foreR.z, 0.2 * up);
      p.armL.x = mix(p.armL.x, 0.05);
      p.foreL.x = mix(p.foreL.x, -0.25);
      p.body.x = mix(p.body.x, -0.045);
      p.body.y = mix(p.body.y, 0.1 * up);
      p.head.x = mix(p.head.x, 0.07 * Math.sin(Math.min(1, Math.max(0, (s.fl.t - 0.45) / 0.5)) * Math.PI) - 0.03);
      p.head.y = mix(p.head.y, -0.04);
      p.head.z = mix(p.head.z, -0.07 * up + 0.04 * flick);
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

async function createScultaPlayer({ group, scene, renderer, scultaUrl, lowRes }) {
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

  const U = makeCelUniforms();
  const invAces = !renderer || renderer.toneMapping === THREE.ACESFilmicToneMapping;
  const cel = celMaterial(U, { invAces });
  const ink = outlineMaterial(U);

  // the face decal is fitted to the head's skin before the head's primitives are merged
  let face = null;
  try {
    face = makeFaceDecal(p.player_head, renderer, lowRes ? 320 : 512, U, invAces);
  } catch (err) {
    console.warn('[village] player face decal failed:', err);
  }

  // one merged mesh (one draw call) per part, plus its outline hull on the same geometry
  const geos = [];
  for (const name of [...SCULTA_PARTS, ...SCULTA_OPTIONAL]) {
    const part = p[name];
    if (!part) continue;
    const { geometry, inkStart, meshes } = bakePart(part);
    for (const m of meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mm of mats) mm?.dispose?.();
    }
    const mesh = new THREE.Mesh(geometry, cel);
    mesh.name = `${name}-cel`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.art = true; // keep these materials (world.js restyles meshes it hasn't marked)
    const og = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(geometry.attributes)) og.setAttribute(k, a);
    og.setIndex(geometry.index);
    og.setDrawRange(0, inkStart);
    og.boundingBox = geometry.boundingBox.clone().expandByScalar(0.02);
    og.boundingSphere = geometry.boundingSphere.clone();
    og.boundingSphere.radius += 0.02;
    const hull = new THREE.Mesh(og, ink);
    hull.name = `${name}-ink`;
    hull.castShadow = false;
    hull.receiveShadow = false;
    hull.userData.art = true;
    hull.raycast = () => {};
    mesh.add(hull);
    part.add(mesh);
    geos.push(geometry, og);
  }
  if (face) p.player_head.add(face.mesh);
  let emblem = null;
  try {
    emblem = makeEmblemDecal(U, invAces);
    p.player_arm_l.add(emblem.mesh);
  } catch (err) {
    console.warn('[village] player emblem failed:', err);
  }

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

  return {
    kind: 'sculta',
    /** Play the "ready" flourish (a two-finger salute to the camera) as soon as the player stands still. */
    ready() {
      wantReady = true;
    },
    update(dt, velocity, camera, feet) {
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
        // turn to face the camera for the salute
        if (FLOURISHES[fl.name].face && camera) {
          camera.getWorldPosition(tmpCam);
          group.getWorldPosition(tmpV);
          const toCam = Math.atan2(tmpCam.x - tmpV.x, tmpCam.z - tmpV.z);
          yaw = lerpAngle(yaw, toCam, dt * 7 * flourishEnvelope(fl.t, FLOURISHES[fl.name].dur, 0.15, 0.4));
        }
        if (fl.t > FLOURISHES[fl.name].dur) fl = null;
      }
      holder.rotation.y = yaw;

      const pose = scultaPose({ t, phase, walk, run, air, rise, land, fl });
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

      // the world's light: exposure (the inverse tone curve needs it) and its night boost
      if (renderer) {
        const ex = renderer.toneMappingExposure || 1;
        U.uCelExposure.value = ex;
        U.uCelGain.value = ex / 1.1;
      }
      face?.update(dt);
    },
    dispose() {
      face?.dispose();
      emblem?.dispose();
      group.remove(holder);
      for (const g of geos) g.dispose();
      model.traverse((o) => {
        if (o.isMesh && !geos.includes(o.geometry)) o.geometry?.dispose();
      });
      cel.dispose();
      ink.dispose();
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
 * @property {() => void} ready plays a short "ready" flourish when the body has one (call when play mode starts)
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
 * @param {string} [opts.vrmUrl='/models/player.vrm']
 * @param {string} [opts.scultaUrl='/models/player.glb'] GLB built from sculta/player.sculta
 * @returns {Promise<Player>}
 */
export async function createPlayer({
  scene,
  renderer,
  lowRes = false,
  vrmUrl = '/models/player.vrm',
  scultaUrl = '/models/player.glb',
} = {}) {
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
      impl = await createScultaPlayer({ group, scene, renderer, scultaUrl, lowRes });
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
  if (scene) scene.add(group);

  let disposed = false;
  return {
    object3d: group,
    kind: impl.kind,
    update(dt, velocity, camera, feet) {
      if (disposed) return;
      try {
        impl.update(Math.min(dt, 0.1), velocity, camera, feet);
      } catch (err) {
        console.warn('[village] player update failed:', err);
      }
    },
    /** Play a short "ready" flourish (the SCULTA body: a two-finger salute to the camera); call when play mode starts. */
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

// Village player: the site owner's mascot walking around the village.
// Tries a VRM model first (/models/player.vrm, procedural idle + walk), then the semi-realistic SCULTA model
// (/models/player.glb, built from sculta/player.sculta, pivoted parts animated procedurally: walk, run, jump
// tuck and landing, idle breathing; physically based materials; face drawn as a lit canvas decal), and falls
// back to the 2D cut-out sprites from /mascot/ drawn on a camera-facing plane (cylindrical billboard) with
// pose switching.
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
// SCULTA player: the semi-realistic mascot from sculta/player.sculta. Named nodes, each with its origin at its
// joint: player_body (hips), player_head (neck), player_arm_l/r (shoulders), player_leg_l/r (hip joints), and
// player_fore_l/r (elbows) and player_shin_l/r (knees). The model faces +z with its feet on y = 0. Left/right
// are the character's own (left = +x). Materials are physically based (MeshStandardMaterial) with a strand
// highlight on the hair, a little light bleeding through the skin past the terminator and a soft sheen on the
// cloth; the face (eyes, brows, lip line, skin shading) is a lit canvas decal made here.

const SCULTA_PARTS = ['player_body', 'player_head', 'player_arm_l', 'player_arm_r', 'player_leg_l', 'player_leg_r'];
const SCULTA_OPTIONAL = ['player_fore_l', 'player_fore_r', 'player_shin_l', 'player_shin_r'];
const SCULTA_WALK_STRIDE = 1.35; // metres per full cycle (two steps) at a walk
const SCULTA_RUN_STRIDE = 2.3; // ... and at a run (RUN_SPEED in world.js is ~5.4 m/s)
const SCULTA_LEG = 0.88; // hip-joint height above the soles
const SCULTA_THIGH = 0.41; // hip joint to knee
const SCULTA_SHIN = 0.47; // knee to sole
const BLINK_EVERY = 4; // seconds between blinks, on average
const JUMP_KICK = 4.2; // m/s: a rise of the feet this sudden is a jump (stairs at a run stay below ~3.2)

/** First node (closest to the root) whose name starts with `name`; GLTFLoader may sanitise or suffix names. */
function findPart(root, name) {
  let found = null;
  root.traverse((o) => {
    if (!found && o.name && o.name.startsWith(name)) found = o;
  });
  return found;
}

// ------------------------------------------------------------------ materials
/** Roughness by glTF material name (cloth is matte, leather and buttons have a soft shine). */
const ROUGH = {
  skin: 0.6,
  hair: 0.45,
  blazer: 0.9,
  tee: 0.9,
  trousers: 0.9,
  crease: 0.9,
  seam: 0.9,
  lapel: 0.8,
  shoe: 0.5,
  sole: 0.6,
  heel: 0.55,
  button: 0.35,
};
const kindOfMat = (name) => {
  const n = (name || '').toLowerCase();
  if (n.startsWith('skin')) return 'skin';
  if (n.startsWith('hair')) return 'hair';
  if (/^(blazer|tee|trousers|crease|seam|lapel)/.test(n)) return 'cloth';
  return 'plain';
};

// One extra term per directional light, added inside three's light loop (so it is shadowed like the rest):
// hair gets two shifted Kajiya-Kay strand highlights (a white primary, a warm secondary) along the strands, which
// run down the head and back over the crown; skin gets a red-shifted wrap past the terminator (the cheap look of
// light scattering under the skin); cloth a faint sheen at grazing angles so black fabric keeps its form.
const EXTRA_GLSL = {
  hair: /* glsl */ `
    uniform vec2 uHairSpec; uniform vec3 uHairTint; varying vec3 vHairT;
    void extraDirect(const in IncidentLight dl, const in vec3 N, const in vec3 V, const in PhysicalMaterial m, inout ReflectedLight rl) {
      vec3 L = dl.direction;
      vec3 H = normalize(L + V);
      vec3 T = normalize(vHairT);
      float vis = smoothstep(-0.1, 0.35, dot(N, L));
      float a = dot(normalize(T + N * 0.12), H);
      float b = dot(normalize(T - N * 0.16), H);
      float s1 = pow(max(1.0 - a * a, 0.0), 280.0);
      float s2 = pow(max(1.0 - b * b, 0.0), 70.0);
      rl.directSpecular += dl.color * vis * (s1 * uHairSpec.x + s2 * uHairSpec.y * uHairTint);
    }`,
  skin: /* glsl */ `
    void extraDirect(const in IncidentLight dl, const in vec3 N, const in vec3 V, const in PhysicalMaterial m, inout ReflectedLight rl) {
      float ndl = dot(N, dl.direction);
      float scatter = max(saturate((ndl + 0.4) / 1.4) - saturate(ndl), 0.0);
      rl.directDiffuse += dl.color * m.diffuseColor * RECIPROCAL_PI * scatter * vec3(0.62, 0.2, 0.12);
    }`,
  cloth: /* glsl */ `
    void extraDirect(const in IncidentLight dl, const in vec3 N, const in vec3 V, const in PhysicalMaterial m, inout ReflectedLight rl) {
      float rim = pow(1.0 - saturate(dot(N, V)), 4.0);
      rl.directSpecular += dl.color * rim * saturate(dot(N, dl.direction) + 0.25) * 0.05;
    }`,
};

let litChunk = null;
/** lights_fragment_begin with extraDirect() called after each directional light's RE_Direct. */
function lightsWithExtra() {
  if (litChunk) return litChunk;
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const at = src.indexOf('NUM_DIR_LIGHTS > 0');
  const call = at < 0 ? -1 : src.indexOf('RE_Direct(', at);
  const end = call < 0 ? -1 : src.indexOf(';', call);
  litChunk =
    end < 0
      ? src
      : `${src.slice(0, end + 1)}\n\t\textraDirect( directLight, geometryNormal, geometryViewDir, material, reflectedLight );${src.slice(end + 1)}`;
  return litChunk;
}

/**
 * A MeshStandardMaterial for one of the model's materials, with the extra light term for its kind.
 * @param {string} name glTF material name
 * @param {THREE.Color} color
 * @param {object} [extra] more MeshStandardMaterial parameters (map, transparent, ...)
 */
function pbrMaterial(name, color, extra = {}) {
  const base = (name || '').toLowerCase().replace(/[^a-z].*$/, '');
  const kind = kindOfMat(name);
  const mat = new THREE.MeshStandardMaterial({
    name,
    color,
    roughness: ROUGH[base] ?? 0.7,
    metalness: 0,
    ...extra,
  });
  mat.userData.keepMaterial = true;
  if (!EXTRA_GLSL[kind]) return mat;
  mat.onBeforeCompile = (shader) => {
    if (kind === 'hair') {
      shader.uniforms.uHairSpec = { value: new THREE.Vector2(0.06, 0.018) };
      shader.uniforms.uHairTint = { value: new THREE.Color(0.75, 0.55, 0.42) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vHairT;')
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          // strands run down the head, and back over the crown (head space: +y up, +z front)
          vec3 hairD = vec3(0.0, -0.857, -0.514);
          vHairT = normalize(normalMatrix * (hairD - objectNormal * dot(hairD, objectNormal) + vec3(0.0, 0.0, -1e-3)));`,
        );
    }
    if (kind === 'hair') {
      // most of hair's shine runs along the strands (extraDirect); keep only a little of the round GGX lobe
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\nmaterial.specularColor *= 0.3;\nmaterial.specularF90 = 0.3;',
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${EXTRA_GLSL[kind]}`)
      .replace('#include <lights_fragment_begin>', lightsWithExtra());
  };
  mat.customProgramCacheKey = () => `player-${kind}`;
  return mat;
}

// ------------------------------------------------------------------ face decal
// Face decal area in the head node's local space (metres; +y up from the neck joint, +z out of the face).
// From sculta/player.sculta (the head is scaled x1.06 about the chin): eyes at y ≈ 0.156 (x ±0.033), brows
// ≈ 0.180, nose tip ≈ 0.114, nostrils ≈ 0.105, lips 0.082..0.092 (mouth line 0.0866), chin ≈ 0.05.
const FACE = { x0: -0.088, x1: 0.088, y0: 0.042, y1: 0.218 };
const SKIN_SRGB = '#e7c5b2'; // the skin material's colour (linear 0.80, 0.56, 0.45) in sRGB

/** Small deterministic random numbers for the brow hairs. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Draw the mascot's face on a square canvas mapped onto FACE, in a natural, lightly stylised way: almond eyes
 * of real size with a brown iris, pupil, limbal ring and catch-light, lid crease, upper lash line and a soft
 * lower lid; soft socket and under-eye shading; brows built from a soft base and short hair strokes; nostrils
 * and soft shading beside the bridge (the nose itself is modelled); a closed mouth with a lip tint, a calm line
 * lifting a touch at the corners and a shade under the lower lip; warm cheeks. `closed` draws the blink frame.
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
  const soft = (r, x, y, rx, ry, color, alpha) => {
    // a soft elliptical shade: radial gradient from color at alpha to transparent
    ctx.save();
    ctx.translate(X(x), Y(y));
    ctx.scale(L(rx), L(ry));
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${color},${alpha})`);
    g.addColorStop(r, `rgba(${color},${alpha * 0.55})`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // skin shading first: warm cheeks, eye sockets, the sides of the bridge, under the nose and the lower lip
  for (const s of [-1, 1]) {
    soft(0.4, s * 0.047, 0.121, 0.026, 0.02, '214,112,100', 0.16);
    soft(0.5, s * 0.034, 0.161, 0.026, 0.017, '128,82,74', 0.16);
    soft(0.5, s * 0.033, 0.146, 0.02, 0.007, '128,86,84', 0.09);
    soft(0.5, s * 0.011, 0.136, 0.006, 0.02, '140,92,80', 0.12);
  }
  soft(0.5, 0, 0.101, 0.012, 0.004, '130,82,72', 0.18);
  soft(0.5, 0, 0.0782, 0.014, 0.0035, '130,82,74', 0.15);
  soft(0.6, 0, 0.0955, 0.004, 0.0055, '150,100,90', 0.07); // philtrum

  // eyes; side -1 = the eye on the canvas' left (his right eye), +1 = his left eye; the outer corner points to `side`
  const W = L(0.031);
  const H = L(0.0115);
  const eye = (side) => {
    const cx = X(side * 0.033);
    const cy = Y(0.156);
    const p = (dx, dy) => [cx + side * dx * W, cy + dy * H];
    const inner = p(-0.5, 0.06);
    const outer = p(0.5, -0.1);
    const upper = (c) => {
      c.moveTo(...inner);
      c.bezierCurveTo(...p(-0.26, -0.6), ...p(0.22, -0.66), ...outer);
    };
    const lower = (c) => c.bezierCurveTo(...p(0.26, 0.5), ...p(-0.22, 0.52), ...inner);
    // lid crease and the slightly darker lid skin above the lash line
    ctx.strokeStyle = 'rgba(120, 78, 68, 0.42)';
    ctx.lineWidth = L(0.0005);
    ctx.beginPath();
    ctx.moveTo(...p(-0.34, -0.66));
    ctx.bezierCurveTo(...p(-0.1, -1.18), ...p(0.32, -1.12), ...p(0.56, -0.48));
    ctx.stroke();
    if (closed) {
      ctx.fillStyle = SKIN_SRGB;
      ctx.beginPath();
      upper(ctx);
      lower(ctx);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(40, 26, 24, 0.9)';
      ctx.lineWidth = L(0.0009);
      ctx.beginPath();
      ctx.moveTo(...p(-0.5, 0.08));
      ctx.bezierCurveTo(...p(-0.2, 0.42), ...p(0.22, 0.4), ...p(0.52, -0.04));
      ctx.stroke();
      return;
    }
    // the white of the eye (shaded toward the corners and under the upper lid), then the iris clipped to it
    ctx.save();
    ctx.beginPath();
    upper(ctx);
    lower(ctx);
    ctx.closePath();
    const sg = ctx.createRadialGradient(cx, cy, 0, cx, cy, W * 0.55);
    sg.addColorStop(0, '#e8e0da');
    sg.addColorStop(0.7, '#d8cac2');
    sg.addColorStop(1, '#bfa196');
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.clip();
    const ix = cx + side * 0.03 * W;
    const iy = cy + 0.02 * H;
    const ir = L(0.0058);
    const ig = ctx.createRadialGradient(ix, iy, ir * 0.15, ix, iy, ir);
    ig.addColorStop(0, '#6e4a33');
    ig.addColorStop(0.55, '#4b3121');
    ig.addColorStop(0.88, '#2e1e16');
    ig.addColorStop(1, '#1a110d');
    ctx.fillStyle = ig;
    ctx.beginPath();
    ctx.arc(ix, iy, ir, 0, Math.PI * 2);
    ctx.fill();
    // a few lighter fibres in the iris
    ctx.strokeStyle = 'rgba(160, 120, 84, 0.22)';
    ctx.lineWidth = L(0.00025);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(ix + Math.cos(a) * ir * 0.42, iy + Math.sin(a) * ir * 0.42);
      ctx.lineTo(ix + Math.cos(a) * ir * 0.85, iy + Math.sin(a) * ir * 0.85);
      ctx.stroke();
    }
    ctx.fillStyle = '#0b0807';
    ctx.beginPath();
    ctx.arc(ix, iy, L(0.0023), 0, Math.PI * 2);
    ctx.fill();
    // the upper lid's shadow on the eyeball
    const lg = ctx.createLinearGradient(0, cy - H * 0.62, 0, cy - H * 0.05);
    lg.addColorStop(0, 'rgba(50, 32, 30, 0.55)');
    lg.addColorStop(1, 'rgba(50, 32, 30, 0)');
    ctx.fillStyle = lg;
    ctx.fillRect(cx - W, cy - H, W * 2, H);
    // catch-light
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.ellipse(ix - side * ir * 0.32, iy - ir * 0.38, L(0.0011), L(0.0009), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // upper lash line, heavier toward the outer corner
    ctx.strokeStyle = '#211716';
    ctx.lineWidth = L(0.0011);
    ctx.beginPath();
    upper(ctx);
    ctx.stroke();
    ctx.lineWidth = L(0.0016);
    ctx.strokeStyle = 'rgba(33, 23, 22, 0.7)';
    ctx.beginPath();
    ctx.moveTo(...p(0.1, -0.6));
    ctx.bezierCurveTo(...p(0.3, -0.56), ...p(0.44, -0.36), ...p(0.54, -0.14));
    ctx.stroke();
    // lower lid: a soft line and a light rim
    ctx.strokeStyle = 'rgba(110, 72, 66, 0.45)';
    ctx.lineWidth = L(0.0005);
    ctx.beginPath();
    ctx.moveTo(...p(0.48, -0.06));
    ctx.bezierCurveTo(...p(0.26, 0.56), ...p(-0.22, 0.58), ...p(-0.44, 0.14));
    ctx.stroke();
  };
  eye(-1);
  eye(1);

  // brows: a soft base, then short hairs growing up at the inner end and outward along the rest
  const rnd = seeded(7);
  for (const side of [-1, 1]) {
    const bx = (m) => X(side * m);
    ctx.save();
    ctx.filter = `blur(${Math.max(0.5, L(0.0004)).toFixed(2)}px)`;
    ctx.fillStyle = 'rgba(30, 23, 21, 0.8)';
    ctx.beginPath();
    ctx.moveTo(bx(0.011), Y(0.1748));
    ctx.quadraticCurveTo(bx(0.009), Y(0.1815), bx(0.014), Y(0.1832));
    ctx.quadraticCurveTo(bx(0.036), Y(0.1872), bx(0.057), Y(0.1808));
    ctx.quadraticCurveTo(bx(0.041), Y(0.1802), bx(0.030), Y(0.1785));
    ctx.quadraticCurveTo(bx(0.018), Y(0.1762), bx(0.011), Y(0.1748));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(24, 18, 16, 0.38)';
    ctx.lineWidth = L(0.0003);
    for (let k = 0; k < 40; k++) {
      const u = rnd();
      const m = 0.012 + u * 0.042;
      const top = 0.1828 + Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.75) * 0.0035 - Math.max(0, u - 0.7) * 0.012;
      const bot = 0.1762 + u * 0.004;
      const yy = bot + (top - bot) * rnd();
      const ang = u < 0.18 ? 1.25 : 0.32 - u * 0.25; // up at the head, then flatter toward the tail
      const len = 0.0028 + rnd() * 0.0018;
      ctx.beginPath();
      ctx.moveTo(bx(m), Y(yy));
      ctx.lineTo(bx(m + Math.cos(ang) * len), Y(yy + Math.sin(ang) * len));
      ctx.stroke();
    }
  }

  // nostrils under the modelled tip
  ctx.save();
  ctx.filter = `blur(${Math.max(0.5, L(0.0004)).toFixed(2)}px)`;
  ctx.fillStyle = 'rgba(86, 46, 42, 0.75)';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(X(s * 0.0066), Y(0.1048), L(0.0031), L(0.0014), s * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // lips: a soft tint over both lips, then the mouth line with its corners lifting a touch
  ctx.save();
  ctx.filter = `blur(${Math.max(0.6, L(0.0006)).toFixed(2)}px)`;
  ctx.fillStyle = 'rgba(186, 104, 96, 0.36)';
  ctx.beginPath();
  ctx.moveTo(X(-0.0188), Y(0.0872));
  ctx.quadraticCurveTo(X(-0.010), Y(0.0915), X(-0.003), Y(0.0912));
  ctx.quadraticCurveTo(X(0.0), Y(0.0905), X(0.003), Y(0.0912));
  ctx.quadraticCurveTo(X(0.010), Y(0.0915), X(0.0188), Y(0.0872));
  ctx.quadraticCurveTo(X(0.010), Y(0.0792), X(0.0), Y(0.0790));
  ctx.quadraticCurveTo(X(-0.010), Y(0.0792), X(-0.0188), Y(0.0872));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(98, 50, 48, 0.85)';
  ctx.lineWidth = L(0.0007);
  ctx.beginPath();
  ctx.moveTo(X(-0.0185), Y(0.0874));
  ctx.bezierCurveTo(X(-0.008), Y(0.0862), X(0.008), Y(0.0862), X(0.0185), Y(0.0874));
  ctx.stroke();
  for (const s of [-1, 1]) soft(0.4, s * 0.0188, 0.0872, 0.0016, 0.0014, '90,48,46', 0.4);
  return canvas;
}

/**
 * Face decal: a grid over FACE, each vertex dropped onto the head's skin by a ray along -z (head space) and
 * lifted 1.5 mm off it, so the drawn face hugs the modelled face. Lit like the skin (the same material kind),
 * drawn after the opaque head with a polygon offset so it never z-fights.
 * @param {THREE.Object3D} head the player_head node, world matrices up to date
 */
function makeFaceDecal(head, renderer, px) {
  const skin = [];
  const all = [];
  head.traverse((o) => {
    if (!o.isMesh) return;
    all.push(o);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.some((m) => /skin/i.test(m?.name || ''))) skin.push(o);
  });
  const targets = skin.length ? skin : all;
  const w = FACE.x1 - FACE.x0;
  const h = FACE.y1 - FACE.y0;
  const geo = new THREE.PlaneGeometry(w, h, 44, 44);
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
  const mat = pbrMaterial('skin_face', new THREE.Color(1, 1, 1), {
    map: open,
    transparent: true,
    depthWrite: false,
    roughness: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'player-face';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.art = true; // keep this material (world.js restyles meshes it hasn't marked)
  mesh.raycast = () => {};
  head.add(mesh);

  let blinkIn = 1.5 + Math.random() * BLINK_EVERY;
  let blinkT = -1;
  let twice = false;
  return {
    update(dt) {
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
      head.remove(mesh);
      geo.dispose();
      mat.dispose();
      open.dispose();
      shut.dispose();
    },
  };
}

async function createScultaPlayer({ group, renderer, scultaUrl, lowRes }) {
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

  // physically based materials, one per glTF material (shared by the meshes that use it)
  const made = new Map();
  model.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    // an older build's painted shine band over the hair has no place in this look
    if (/^hair_hi/i.test(src?.name || '')) {
      o.visible = false;
      return;
    }
    let mat = made.get(src);
    if (!mat) {
      mat = pbrMaterial(src?.name || '', src?.color ? src.color.clone() : new THREE.Color(0.5, 0.5, 0.5));
      made.set(src, mat);
      src?.dispose?.();
    }
    o.material = mat;
    o.castShadow = true;
    o.receiveShadow = true;
    o.userData.art = true; // keep these materials (world.js restyles meshes it hasn't marked)
  });

  const holder = new THREE.Group(); // yaw + bob
  holder.name = 'player-sculta';
  holder.add(model);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  if (Number.isFinite(box.min.y)) model.position.y -= box.min.y; // feet on y = 0
  group.add(holder);
  group.updateMatrixWorld(true);

  let face = null;
  try {
    face = makeFaceDecal(head, renderer, lowRes ? 320 : 512);
  } catch (err) {
    console.warn('[village] player face decal failed:', err);
  }
  if (renderer?.compile) {
    try {
      renderer.compile(holder, new THREE.PerspectiveCamera());
    } catch (_) {
      /* compile is only a warm-up */
    }
  }

  // Rest poses to animate around.
  const rest = {};
  for (const [k, o] of Object.entries({ body, head, armL, armR, legL, legR, foreL, foreR, shinL, shinR })) {
    if (o) rest[k] = { pos: o.position.clone(), rot: o.rotation.clone(), scale: o.scale.clone() };
  }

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

  return {
    kind: 'sculta',
    update(dt, velocity, _camera, feet) {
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
      const ground = 1 - air;

      if (speed > MOVING_SPEED && !airborne) {
        const stride = SCULTA_WALK_STRIDE + (SCULTA_RUN_STRIDE - SCULTA_WALK_STRIDE) * run;
        phase += (dt * speed * Math.PI * 2) / stride;
      } else if (!airborne) {
        phase += dt * walk * 4; // let the limbs settle instead of freezing mid-stride
      }
      if (speed > MOVING_SPEED) yaw = lerpAngle(yaw, yawFromDir(vx, vz), dt * 10);
      holder.rotation.y = yaw;

      // +x rotation swings a hanging limb backward (toward -z). Left leg forward while sin(phase) > 0.
      const s = Math.sin(phase);
      const idle = (1 - walk) * ground;
      const breath = Math.sin(t * 2.1) * idle;
      const legA = walk * (0.42 + 0.38 * run) * ground;
      // tuck: thighs up, knees folded (the leading leg higher), easing open toward the ground on the way down
      const tuck = air * (0.75 + 0.25 * Math.max(0, rise));
      const lead = s >= 0 ? 1 : -1;
      legL.rotation.x = rest.legL.rot.x - s * legA - tuck * (lead > 0 ? 1.1 : 0.7) - land * 0.35;
      legR.rotation.x = rest.legR.rot.x + s * legA - tuck * (lead > 0 ? 0.7 : 1.1) - land * 0.35;
      // knees fold while the leg swings through (most just after push-off), much deeper at a run
      const kneeMax = 0.55 + 0.95 * run;
      const swing = (ph) => Math.max(0, Math.cos(ph + 0.3)) ** 1.4;
      const knee = (ph) => walk * ground * (0.06 + kneeMax * swing(ph));
      if (shinL) shinL.rotation.x = rest.shinL.rot.x + knee(phase) + tuck * 1.55 + land * 0.7;
      if (shinR) shinR.rotation.x = rest.shinR.rot.x + knee(phase + Math.PI) + tuck * 1.4 + land * 0.7;

      // arms swing against the legs; elbows bend into a pumping run; up and out for balance in the air
      const armA = walk * (0.32 + 0.5 * run) * ground;
      armL.rotation.x = rest.armL.rot.x + s * armA - air * (0.55 + 0.35 * Math.max(0, rise));
      armR.rotation.x = rest.armR.rot.x - s * armA - air * (0.45 + 0.35 * Math.max(0, rise));
      armL.rotation.z = rest.armL.rot.z + 0.035 + breath * 0.012 + walk * run * 0.1 + air * 0.35;
      armR.rotation.z = rest.armR.rot.z - 0.035 - breath * 0.012 - walk * run * 0.1 - air * 0.35;
      const elbow = 0.12 + walk * ground * (0.18 + 1.05 * run) + air * 0.7;
      const pump = walk * ground * (0.15 + 0.35 * run);
      if (foreL) foreL.rotation.x = rest.foreL.rot.x - elbow - pump * Math.max(0, -s);
      if (foreR) foreR.rotation.x = rest.foreR.rot.x - elbow - pump * Math.max(0, s);

      // on the ground the hips sit so the lower sole touches it (from the thigh and shin angles: the walk bob,
      // the run's crouch, the knees giving on landing), plus a little flight at a run; in the air they ride the
      // jump arc and the tucked feet hang where the legs put them
      const reach = (thigh, shin) => {
        const th = thigh.rotation.x + (shin ? shin.rotation.x : 0); // the shoe's pitch (+ = toe down)
        const c = Math.cos(th);
        const sn = Math.sin(th);
        const s2 = SCULTA_SHIN - 0.02; // the sole's ends sit a little higher than its middle
        return SCULTA_THIGH * Math.cos(thigh.rotation.x) + Math.max(SCULTA_SHIN * c, s2 * c + 0.17 * sn, s2 * c - 0.08 * sn);
      };
      const lowest = Math.max(reach(legL, shinL), reach(legR, shinR));
      holder.position.y = (lowest - SCULTA_LEG) * ground + walk * run * ground * 0.05 * Math.abs(s);

      // lean into the move, counter-twist the torso, sway a touch at a walk; idle breathing and weight shift
      const lean = walk * ground * (0.05 + 0.17 * run) + air * 0.12 + land * 0.12;
      body.rotation.x = rest.body.rot.x + lean + breath * 0.008;
      body.rotation.y = rest.body.rot.y - s * walk * ground * (0.07 + 0.06 * run);
      body.rotation.z = rest.body.rot.z + s * walk * ground * 0.025 * (1 - run) + Math.sin(t * 0.7) * 0.012 * idle;
      body.scale.y = rest.body.scale.y * (1 + breath * 0.006);

      // head: keeps looking ahead through the lean; slow look-around when idle
      head.rotation.x = rest.head.rot.x - lean * 0.7 + Math.sin(t * 0.9) * 0.02 * idle;
      head.rotation.y = rest.head.rot.y + Math.sin(t * 0.55) * 0.14 * idle + s * walk * ground * 0.05;
      head.rotation.z = rest.head.rot.z + Math.sin(t * 0.4 + 1.3) * 0.035 * idle;

      face?.update(dt);
    },
    dispose() {
      face?.dispose();
      group.remove(holder);
      model.traverse((o) => {
        if (o.isMesh) o.geometry?.dispose();
      });
      for (const m of made.values()) m.dispose();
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
      impl = await createScultaPlayer({ group, renderer, scultaUrl, lowRes });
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
    dispose() {
      if (disposed) return;
      disposed = true;
      impl.dispose();
      if (shadow) shadow.dispose();
      group.removeFromParent();
    },
  };
}

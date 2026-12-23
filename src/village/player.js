// Village player: the site owner's anime mascot walking around the village.
// Tries a VRM model first (/models/player.vrm, procedural idle + walk), then the anime SCULTA model
// (/models/player.glb, built from sculta/player.sculta, pivoted parts animated procedurally, face drawn as a
// canvas decal), and falls back to the 2D cut-out sprites from /mascot/ drawn on a camera-facing plane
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
// SCULTA player: the anime hero from sculta/player.sculta. Named nodes, each with its origin at its joint:
// player_body (hips), player_head (neck), player_arm_l/r (shoulders), player_leg_l/r (hip joints), and,
// in newer builds, player_fore_l/r (elbows) and player_shin_l/r (knees). The model faces +z with its feet
// on y = 0. Left/right are the character's own (left = +x). The face is a canvas decal made here.

const SCULTA_PARTS = ['player_body', 'player_head', 'player_arm_l', 'player_arm_r', 'player_leg_l', 'player_leg_r'];
const SCULTA_OPTIONAL = ['player_fore_l', 'player_fore_r', 'player_shin_l', 'player_shin_r'];
const SCULTA_WALK_STRIDE = 1.35; // metres per full cycle (two steps) at a walk
const SCULTA_RUN_STRIDE = 2.1; // ... and at a run (WALK_SPEED in world.js is a jog of ~3.3 m/s)
const SCULTA_LEG = 0.88; // hip-joint height: how far the hips drop when a straight leg swings out
const BLINK_EVERY = 4; // seconds between blinks, on average

/** First node (closest to the root) whose name starts with `name`; GLTFLoader may sanitise or suffix names. */
function findPart(root, name) {
  let found = null;
  root.traverse((o) => {
    if (!found && o.name && o.name.startsWith(name)) found = o;
  });
  return found;
}

// Face decal area in the head node's local space (metres; +y up from the neck joint, +z out of the face).
// Eyes sit at y ≈ 0.137, brows ≈ 0.166, nose tip ≈ 0.103, mouth ≈ 0.074, chin ≈ 0.048 (sculta/player.sculta).
const FACE = { x0: -0.085, x1: 0.085, y0: 0.035, y1: 0.205 };
const FACE_PX = 256;

/**
 * Draw the mascot's face on a 256×256 canvas mapped onto FACE: calm almond eyes (dark upper lash line, double
 * lid crease, dark grey-brown iris with one highlight), straight defined brows rising a little outward, a small
 * nose drawn as a shadow line with a tip, and a gentle closed smile. `closed` draws the blink frame.
 * @param {boolean} closed
 * @returns {HTMLCanvasElement}
 */
function drawFace(closed) {
  const canvas = document.createElement('canvas');
  canvas.width = FACE_PX;
  canvas.height = FACE_PX;
  const ctx = canvas.getContext('2d');
  const X = (m) => ((m - FACE.x0) / (FACE.x1 - FACE.x0)) * FACE_PX;
  const Y = (m) => ((FACE.y1 - m) / (FACE.y1 - FACE.y0)) * FACE_PX;
  const PX = FACE_PX / (FACE.x1 - FACE.x0); // canvas px per metre
  const LASH = '#16131a';
  const W = 0.045 * PX; // eye width
  const H = 0.0195 * PX; // eye height
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // side: -1 = the eye on the canvas' left (his right eye), +1 = his left eye; the outer corner points to `side`
  const eye = (side) => {
    const cx = X(side * 0.036);
    const cy = Y(0.137);
    const p = (dx, dy) => [cx + side * dx * W, cy + dy * H];
    const inner = p(-0.5, 0.12);
    const outer = p(0.5, -0.1);
    // almond: the upper lid peaks a little past the middle, the lower lid is flatter
    const upper = (c) => {
      c.moveTo(...inner);
      c.bezierCurveTo(...p(-0.3, -0.5), ...p(0.22, -0.62), ...outer);
    };
    const lower = (c) => c.bezierCurveTo(...p(0.3, 0.42), ...p(-0.22, 0.5), ...inner);
    if (closed) {
      ctx.strokeStyle = LASH;
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(...p(-0.5, 0.1));
      ctx.quadraticCurveTo(...p(0.0, 0.42), ...p(0.52, 0.0));
      ctx.stroke();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(120, 78, 66, 0.6)';
      ctx.beginPath();
      ctx.moveTo(...p(-0.3, -0.35));
      ctx.quadraticCurveTo(...p(0.1, -0.6), ...p(0.42, -0.36));
      ctx.stroke();
      return;
    }
    // white of the eye, then the iris clipped to it (the lids cover its top and bottom)
    ctx.save();
    ctx.beginPath();
    upper(ctx);
    lower(ctx);
    ctx.closePath();
    ctx.fillStyle = '#f7f5f2';
    ctx.fill();
    ctx.clip();
    const ix = cx + side * 0.02 * W;
    const iy = cy + 0.04 * H;
    const ir = 0.3 * W;
    const g = ctx.createLinearGradient(0, iy - ir, 0, iy + ir);
    g.addColorStop(0, '#1e1a19');
    g.addColorStop(0.55, '#3d3532');
    g.addColorStop(1, '#6e625b');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(ix, iy, ir, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#141011';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#0e0b0b';
    ctx.beginPath();
    ctx.arc(ix, iy, 0.12 * W, 0, Math.PI * 2);
    ctx.fill();
    // shadow of the upper lid on the eyeball
    ctx.fillStyle = 'rgba(60, 50, 60, 0.3)';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 0.62 * H, 0.62 * W, 0.42 * H, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ix - side * 0.1 * W, iy - 0.28 * H, 0.06 * W, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(ix + side * 0.12 * W, iy + 0.3 * H, 0.03 * W, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();
    // upper lash line: heavier toward the outer corner, with a short flick
    ctx.strokeStyle = LASH;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    upper(ctx);
    ctx.stroke();
    ctx.fillStyle = LASH;
    ctx.beginPath();
    ctx.moveTo(...p(0.12, -0.6));
    ctx.quadraticCurveTo(...p(0.45, -0.45), ...p(0.6, -0.2));
    ctx.lineTo(...p(0.47, -0.02));
    ctx.quadraticCurveTo(...p(0.36, -0.32), ...p(0.1, -0.46));
    ctx.closePath();
    ctx.fill();
    // lower lid: a light line over the outer two thirds
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(70, 48, 44, 0.75)';
    ctx.beginPath();
    ctx.moveTo(...p(0.46, 0.02));
    ctx.bezierCurveTo(...p(0.3, 0.42), ...p(-0.05, 0.5), ...p(-0.25, 0.44));
    ctx.stroke();
    // double-lid crease
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(122, 80, 66, 0.6)';
    ctx.beginPath();
    ctx.moveTo(...p(-0.24, -0.72));
    ctx.bezierCurveTo(...p(0.0, -0.98), ...p(0.32, -0.9), ...p(0.5, -0.5));
    ctx.stroke();
  };
  eye(-1);
  eye(1);

  // brows: straight and defined, rising a little toward the outer end, which tapers
  ctx.fillStyle = '#1a1a22';
  for (const side of [-1, 1]) {
    const bx = (m) => X(side * m);
    ctx.beginPath();
    ctx.moveTo(bx(0.013), Y(0.1655));
    ctx.lineTo(bx(0.014), Y(0.1610));
    ctx.quadraticCurveTo(bx(0.040), Y(0.1655), bx(0.064), Y(0.1680));
    ctx.quadraticCurveTo(bx(0.045), Y(0.1735), bx(0.016), Y(0.1680));
    ctx.closePath();
    ctx.fill();
  }

  // nose: a soft shadow down his left side of the bridge, then a small tip and nostril tick
  const ng = ctx.createLinearGradient(X(0.0), 0, X(0.012), 0);
  ng.addColorStop(0, 'rgba(196, 136, 116, 0.0)');
  ng.addColorStop(1, 'rgba(196, 136, 116, 0.35)');
  ctx.fillStyle = ng;
  ctx.beginPath();
  ctx.moveTo(X(0.004), Y(0.132));
  ctx.lineTo(X(0.010), Y(0.112));
  ctx.lineTo(X(0.008), Y(0.102));
  ctx.lineTo(X(0.001), Y(0.104));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#b77c69';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(X(0.006), Y(0.124));
  ctx.quadraticCurveTo(X(0.009), Y(0.110), X(0.007), Y(0.103));
  ctx.quadraticCurveTo(X(0.002), Y(0.0995), X(-0.004), Y(0.1015));
  ctx.stroke();

  // mouth: a gentle closed smile, corners lifted, a faint lower-lip shade
  ctx.strokeStyle = '#8a4c44';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.moveTo(X(-0.0175), Y(0.0765));
  ctx.quadraticCurveTo(X(0.0), Y(0.0705), X(0.0175), Y(0.0765));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(176, 112, 98, 0.45)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(X(-0.007), Y(0.0655));
  ctx.quadraticCurveTo(X(0.0), Y(0.0635), X(0.007), Y(0.0655));
  ctx.stroke();
  return canvas;
}

/**
 * Face decal: a grid over FACE, each vertex dropped onto the head's skin by a ray along -z (head space) and
 * lifted 2.5 mm off it, so the drawn face hugs the narrow face shape. Unlit MeshBasicMaterial (the world
 * leaves those alone), drawn after the opaque head with a polygon offset so it never z-fights.
 * @param {THREE.Object3D} head the player_head node, world matrices up to date
 */
function makeFaceDecal(head, renderer) {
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
  const geo = new THREE.PlaneGeometry(w, h, 24, 24);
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
      pos.setZ(i, hit.point.z + 0.0025);
    } else {
      pos.setZ(i, 0); // off the face: tucked inside the head, and transparent there anyway
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const maxAniso = renderer?.capabilities?.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  const makeTex = (closed) => {
    const tex = new THREE.CanvasTexture(drawFace(closed));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(4, maxAniso);
    return tex;
  };
  const open = makeTex(false);
  const shut = makeTex(true);
  const mat = new THREE.MeshBasicMaterial({
    map: open,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'player-face';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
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

async function createScultaPlayer({ group, renderer, scultaUrl }) {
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

  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = false;
    // The hair shine is a thin band just over the hair: give it its own lit toon material, so the world
    // (which converts MeshStandard materials and outlines them) leaves it alone; an outline would swallow it.
    if (/^hair_hi/i.test(o.material?.name || '')) {
      const shine = new THREE.MeshToonMaterial({ color: o.material.color, name: o.material.name });
      o.material.dispose();
      o.material = shine;
      o.castShadow = false;
    }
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
    face = makeFaceDecal(head, renderer);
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

  return {
    kind: 'sculta',
    update(dt, velocity) {
      t += dt;
      const vx = velocity ? velocity.x : 0;
      const vz = velocity ? velocity.z : 0;
      const speed = Math.hypot(vx, vz) || 0;
      walk += (Math.min(1, speed / 1.2) - walk) * Math.min(1, dt * 8);
      run += (Math.min(1, Math.max(0, (speed - 1.5) / 1.5)) - run) * Math.min(1, dt * 6);
      if (speed > MOVING_SPEED) {
        const stride = SCULTA_WALK_STRIDE + (SCULTA_RUN_STRIDE - SCULTA_WALK_STRIDE) * run;
        phase += (dt * speed * Math.PI * 2) / stride;
        yaw = lerpAngle(yaw, yawFromDir(vx, vz), dt * 10);
      } else {
        phase += dt * walk * 4; // let the limbs settle instead of freezing mid-stride
      }
      holder.rotation.y = yaw;

      // +x rotation swings a hanging limb backward (toward -z). Left leg forward while sin(phase) > 0.
      const s = Math.sin(phase);
      const idle = 1 - walk;
      const breath = Math.sin(t * 2.1) * idle;
      const legA = walk * (0.42 + 0.3 * run);
      legL.rotation.x = rest.legL.rot.x - s * legA;
      legR.rotation.x = rest.legR.rot.x + s * legA;
      // knees fold while the leg swings through (most just after push-off), much deeper at a run
      const kneeMax = 0.55 + 0.8 * run;
      const swing = (ph) => Math.max(0, Math.cos(ph + 0.3)) ** 1.4;
      if (shinL) shinL.rotation.x = rest.shinL.rot.x + walk * (0.06 + kneeMax * swing(phase));
      if (shinR) shinR.rotation.x = rest.shinR.rot.x + walk * (0.06 + kneeMax * swing(phase + Math.PI));

      // arms swing against the legs; elbows bend into a pumping run
      const armA = walk * (0.32 + 0.38 * run);
      armL.rotation.x = rest.armL.rot.x + s * armA;
      armR.rotation.x = rest.armR.rot.x - s * armA;
      armL.rotation.z = rest.armL.rot.z + 0.035 + breath * 0.012 + walk * run * 0.1;
      armR.rotation.z = rest.armR.rot.z - 0.035 - breath * 0.012 - walk * run * 0.1;
      const elbow = 0.12 + walk * (0.18 + 0.85 * run);
      const pump = walk * (0.15 + 0.3 * run);
      if (foreL) foreL.rotation.x = rest.foreL.rot.x - elbow - pump * Math.max(0, -s);
      if (foreR) foreR.rotation.x = rest.foreR.rot.x - elbow - pump * Math.max(0, s);

      // hips drop as a straight leg swings out (the natural walk bob); a run adds a little flight
      holder.position.y =
        -SCULTA_LEG * (1 - Math.cos(legA * s)) * (1 - 0.5 * run) + walk * run * 0.045 * Math.abs(s);

      // lean into the move, counter-twist the torso, sway a touch at a walk; idle breathing and weight shift
      const lean = walk * (0.05 + 0.15 * run);
      body.rotation.x = rest.body.rot.x + lean + breath * 0.008;
      body.rotation.y = rest.body.rot.y - s * walk * (0.07 + 0.05 * run);
      body.rotation.z = rest.body.rot.z + s * walk * 0.025 * (1 - run) + Math.sin(t * 0.7) * 0.012 * idle;
      body.scale.y = rest.body.scale.y * (1 + breath * 0.006);

      // head: keeps looking ahead through the lean; slow look-around when idle
      head.rotation.x = rest.head.rot.x - lean * 0.7 + Math.sin(t * 0.9) * 0.02 * idle;
      head.rotation.y = rest.head.rot.y + Math.sin(t * 0.55) * 0.14 * idle + s * walk * 0.05;
      head.rotation.z = rest.head.rot.z + Math.sin(t * 0.4 + 1.3) * 0.035 * idle;

      face?.update(dt);
    },
    dispose() {
      face?.dispose();
      group.remove(holder);
      model.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) m?.dispose?.();
        }
      });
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
 * @property {(dt: number, velocity: THREE.Vector3, camera: THREE.Camera) => void} update call once per
 *   frame with the frame time in seconds and the world velocity in m/s (y ignored)
 * @property {() => void} dispose removes the player from the scene and frees its GPU resources
 */

/**
 * Create the village player. Uses `vrmUrl` when the file exists (HEAD answers 200), otherwise the SCULTA
 * anime model at `scultaUrl` (same check), otherwise the 2D mascot sprites. Never throws: on any failure it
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
      impl = await createScultaPlayer({ group, renderer, scultaUrl });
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
    update(dt, velocity, camera) {
      if (disposed) return;
      try {
        impl.update(Math.min(dt, 0.1), velocity, camera);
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

// Village world: a small walkable three.js village in an original anime cel-shaded look. Every building, prop,
// skill object, the ground and the player character are modelled in SCULTA (sources in /sculta, built to
// /public/models/*.glb by `npm run models`). The player walks with keys, the touch joystick or tap-to-move;
// reading a notice board zooms the camera in and hands over to the HTML panel (onOpen).
//
// Light on phones: static meshes are baked into a handful of merged meshes with vertex colours (a few draw calls
// in all), cel-shading uses one shared 3-step gradient, outlines are inverted hulls, shadows and bloom only on
// high-tier devices, pixel ratio capped, and the loop sleeps while the village is off screen.
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createControls } from './controls.js';
import { GROUND_RADIUS, HOUSES, PLAYER_VRM, PLAZA, SKILLS, SPAWN } from './layout.js';
import { createPlayer } from './player.js';
import trees from './trees.json';

const PLAYER_R = 0.32;
const WALK_SPEED = 3.3;
const CAM_OFFSET = new THREE.Vector3(0, 7.6, 10.4);
const CAM_OFFSET_NARROW = new THREE.Vector3(0, 10, 13);

const MOOD = {
  dayTop: new THREE.Color('#58b0ff'),
  dayBot: new THREE.Color('#e6f5ff'),
  nightTop: new THREE.Color('#050a1f'),
  nightBot: new THREE.Color('#1b2a5a'),
  dayFog: new THREE.Color('#dff1ff'),
  nightFog: new THREE.Color('#0f1a3a'),
  sun: new THREE.Color('#fff1d6'),
  moon: new THREE.Color('#9fb6ff'),
  daySea: new THREE.Color('#3cc5f8'),
  nightSea: new THREE.Color('#123a6b'),
};
const lerp = THREE.MathUtils.lerp;

/** Interactable things, in the ids the panel uses. */
export function villageItems() {
  const items = [
    { id: 'about', ...PLAZA.about, focusY: 1.2, dist: 2.6 },
    { id: 'experience', ...PLAZA.experience, focusY: 1.3, dist: 2.6 },
    { id: 'contact', ...PLAZA.contact, focusY: 0.8, dist: 2.2 },
    ...HOUSES.map((h) => ({ id: `project:${h.slug}`, ...h.board, focusY: 1.15, dist: 2.3, label: h.house })),
  ];
  const groups = [...new Set(SKILLS.map((s) => s.group))];
  for (const g of groups) {
    const objs = SKILLS.filter((s) => s.group === g);
    for (const s of objs) items.push({ id: `skills:${g}`, x: s.x, z: s.z, ry: s.ry, radius: s.radius, focusY: 0.6, dist: 3.4, lift: 1.9 });
  }
  return items;
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {HTMLElement} o.root           element watched for visibility (rendering pauses off screen)
 * @param {HTMLElement} o.overlay        element for the touch joystick and the name labels
 * @param {{maxPixelRatio:number, shadows:boolean, antialias:boolean, bloom:boolean, outlines:boolean, lowRes:boolean}} o.quality
 * @param {boolean} o.reducedMotion
 * @param {Record<string,string>} o.labels   id -> label text (project names, skill group names, about/experience/contact)
 * @param {(item: {id:string}|null) => void} o.onNear
 * @param {(id: string) => void} o.onOpen
 * @param {(fraction: number) => void} o.onProgress
 * @param {() => void} o.onReady
 */
export function initVillage({ canvas, root, overlay, quality, reducedMotion, labels, onNear, onOpen, onProgress, onReady }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 400);

  // ------------------------------------------------------------ sky, light, sea
  const skyU = { top: { value: MOOD.dayTop.clone() }, bot: { value: MOOD.dayBot.clone() } };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(180, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: skyU,
      vertexShader: 'varying float h;void main(){h=normalize(position).y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'uniform vec3 top;uniform vec3 bot;varying float h;void main(){gl_FragColor=vec4(mix(bot,top,smoothstep(-.1,.6,h)),1.);}',
    }),
  );
  scene.add(sky);
  scene.fog = new THREE.Fog(MOOD.dayFog.clone(), 40, 120);

  const stars = (() => {
    const n = quality.lowRes ? 500 : 1200;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 0.9 + 0.1);
      pos.set([170 * Math.sin(ph) * Math.cos(th), 170 * Math.cos(ph), 170 * Math.sin(ph) * Math.sin(th)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.9, fog: false, transparent: true, opacity: 0 }));
    scene.add(p);
    return p;
  })();

  const hemi = new THREE.HemisphereLight('#e3f3ff', '#7a9a62', 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(MOOD.sun.clone(), 2.4);
  sun.position.set(-14, 24, 12);
  sun.castShadow = quality.shadows;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 80 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);

  const sea = new THREE.Mesh(
    new THREE.CircleGeometry(160, 48),
    new THREE.MeshBasicMaterial({ color: MOOD.daySea.clone(), transparent: true, opacity: 0.9 }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -5;
  scene.add(sea);

  // ------------------------------------------------------------ cel-shading
  const gradient = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
  gradient.minFilter = THREE.NearestFilter;
  gradient.magFilter = THREE.NearestFilter;
  gradient.needsUpdate = true;

  const outlineMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { color: { value: new THREE.Color('#1a1d2b') }, thick: { value: 0.0035 } },
    vertexShader:
      'uniform float thick;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vec3 n=normalize(normalMatrix*normal);' +
      'mv.xyz+=n*thick*clamp(-mv.z,1.,40.);gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'uniform vec3 color;void main(){gl_FragColor=vec4(color,1.);}',
  });

  /** Outline hull for one geometry: smooth normals over welded positions, so flat-shaded edges leave no gaps. */
  function addOutline(mesh) {
    if (!quality.outlines) return;
    // plain float copy: decoded meshopt attributes can be interleaved or quantised, which mergeVertices can't take
    const src = mesh.geometry.getAttribute('position');
    const p = new Float32Array(src.count * 3);
    for (let i = 0; i < src.count; i++) p.set([src.getX(i), src.getY(i), src.getZ(i)], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    if (mesh.geometry.index) g.setIndex(Array.from(mesh.geometry.index.array));
    const welded = mergeVertices(g, 1e-3);
    welded.computeVertexNormals();
    const hull = new THREE.Mesh(welded, outlineMat);
    hull.userData.hull = true;
    hull.raycast = () => {};
    hull.matrixAutoUpdate = false;
    mesh.add(hull);
    disposables.push(welded);
  }

  const toonMats = new Map();
  /** Shared vertex-colour toon material; `glow` ones light up at night, `blink` ones blink. */
  function toon(kind) {
    if (toonMats.has(kind)) return toonMats.get(kind);
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: gradient });
    if (kind !== 'solid') {
      // emissive follows the vertex colour, scaled by emissiveIntensity
      m.emissive.set('#ffffff');
      m.emissiveIntensity = 0;
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace(
          'vec3 totalEmissiveRadiance = emissive;',
          'vec3 totalEmissiveRadiance = emissive * vColor.rgb;',
        );
      };
      m.customProgramCacheKey = () => 'toon-glow';
    }
    toonMats.set(kind, m);
    return m;
  }

  /** Float copy of a mesh's geometry in world space, with a colour attribute from its material. */
  function bakePiece(mesh, color) {
    const src = mesh.geometry;
    const pos = src.getAttribute('position');
    const nor = src.getAttribute('normal');
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(pos.count * 3);
    const n = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      p.set([pos.getX(i), pos.getY(i), pos.getZ(i)], i * 3);
      if (nor) n.set([nor.getX(i), nor.getY(i), nor.getZ(i)], i * 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    if (src.index) g.setIndex(Array.from(src.index.array));
    const c = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) c.set([color.r, color.g, color.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    mesh.updateWorldMatrix(true, false);
    g.applyMatrix4(mesh.matrixWorld);
    if (!nor) g.computeVertexNormals();
    return g.index ? g.toNonIndexed() : g;
  }

  const buckets = { solid: [], glow: [], blink: [] };
  const transparents = [];
  function bucketFor(mat) {
    if (/^glow_blink/i.test(mat.name)) return 'blink';
    if (/^glow/i.test(mat.name)) return 'glow';
    return 'solid';
  }

  /** Animated parts keep their own nodes with per-part toon materials; everything else is baked. */
  const animParts = [];
  const spinners = [];
  const bobbers = [];
  const rollers = [];
  function liveToon(mesh) {
    if (mesh.userData.hull || mesh.userData.toon) return;
    mesh.userData.toon = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((m) => {
      const kind = bucketFor(m);
      const t = new THREE.MeshToonMaterial({ color: m.color, gradientMap: gradient, transparent: m.transparent, opacity: m.opacity });
      if (kind !== 'solid') {
        t.emissive.copy(m.color);
        t.userData.kind = kind;
        liveGlow.push(t);
      }
      m.dispose();
      return t;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
    mesh.castShadow = quality.shadows;
    addOutline(mesh);
  }
  const liveGlow = [];

  function absorb(model, { hide = /^islet/ } = {}) {
    model.updateWorldMatrix(true, true);
    const anim = [];
    model.traverse((o) => {
      if (/^anim_(spin|bob|roll_[xy])_/.test(o.name) && !/^anim_/.test(o.parent?.name || '')) anim.push(o);
    });
    const isAnim = (o) => {
      for (let p = o; p; p = p.parent) if (anim.includes(p)) return true;
      return false;
    };
    const hidden = (o) => {
      for (let p = o; p; p = p.parent) if (hide && hide.test(p.name)) return true;
      return false;
    };
    model.traverse((o) => {
      if (!o.isMesh || isAnim(o) || hidden(o)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.length !== 1) return;
      const m = mats[0];
      if (m.transparent && m.opacity < 0.99) {
        transparents.push({ mesh: o, mat: m });
        return;
      }
      buckets[bucketFor(m)].push(bakePiece(o, m.color));
    });
    for (const o of anim) {
      // re-parent the animated part into the scene, keeping its world transform
      scene.attach(o);
      o.traverse((c) => {
        if (c.isMesh) liveToon(c);
      });
      animParts.push(o);
      if (o.name.startsWith('anim_bob_')) bobbers.push({ o, y: o.position.y, ph: Math.random() * 6 });
      else if (o.name.startsWith('anim_roll_')) {
        const axis = o.name.startsWith('anim_roll_x_') ? 'x' : 'z';
        rollers.push({ o, axis, s: /_gear_b/.test(o.name) ? -1.44 : /_gear_/.test(o.name) ? 1.2 : 0.6 });
      } else {
        // spin around the part's own vertical axis through its centre (the ASAPify satellite orbits instead)
        let target = o;
        if (!/satellite/.test(o.name)) {
          const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
          if (Math.hypot(c.x - o.position.x, c.z - o.position.z) > 0.15) {
            const pivot = new THREE.Group();
            pivot.position.set(c.x, o.position.y, c.z);
            scene.add(pivot);
            pivot.attach(o);
            target = pivot;
          }
        }
        spinners.push({ o: target, s: /satellite/.test(o.name) ? 0.35 : 1.1 });
      }
    }
  }

  // ------------------------------------------------------------ load
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const disposables = [];
  const placements = [
    { name: 'village', x: 0, z: 0, ry: 0 },
    ...HOUSES.map((h) => ({ name: h.slug, ...h.house })),
    ...HOUSES.map((h) => ({ name: 'board-project', ...h.board })),
    ...Object.values(PLAZA).map((p) => ({ name: p.model, ...p })),
    ...SKILLS.map((s) => ({ name: s.model, x: s.x, z: s.z, ry: s.ry, y: 0.06 })),
  ];
  const files = [...new Set(placements.map((p) => p.name))];
  const cache = new Map();
  let loaded = 0;
  let disposed = false;
  const total = files.length + 1;
  const tick = () => {
    loaded += 1;
    onProgress?.(loaded / total);
  };

  let merged = [];
  const ready = (async () => {
    await Promise.all(
      files.map(
        (f) =>
          new Promise((resolve, reject) =>
            loader.load(
              `/models/${f}.glb`,
              (g) => {
                cache.set(f, g.scene);
                tick();
                resolve();
              },
              undefined,
              reject,
            ),
          ),
      ),
    );
    if (disposed) return;
    const used = new Map();
    for (const p of placements) {
      const src = cache.get(p.name);
      const n = used.get(p.name) ?? 0;
      used.set(p.name, n + 1);
      const model = n === 0 ? src : src.clone(true);
      const holder = new THREE.Group();
      holder.position.set(p.x, p.y ?? 0, p.z);
      holder.rotation.y = p.ry ?? 0;
      holder.add(model);
      scene.add(holder);
      absorb(holder);
      scene.remove(holder);
    }
    // bake: one mesh per bucket
    for (const [kind, list] of Object.entries(buckets)) {
      if (!list.length) continue;
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      const mesh = new THREE.Mesh(geo, toon(kind));
      mesh.castShadow = quality.shadows;
      mesh.receiveShadow = quality.shadows;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      addOutline(mesh);
      merged.push(mesh);
      disposables.push(geo);
    }
    for (const { mesh, mat } of transparents) {
      const t = new THREE.MeshToonMaterial({ color: mat.color, gradientMap: gradient, transparent: true, opacity: mat.opacity });
      if (/^glow/i.test(mat.name)) {
        t.emissive.copy(mat.color);
        t.userData.kind = 'glow';
        liveGlow.push(t);
      }
      mesh.updateWorldMatrix(true, false);
      const m = new THREE.Mesh(mesh.geometry, t);
      m.matrixAutoUpdate = false;
      m.matrix.copy(mesh.matrixWorld);
      scene.add(m);
    }

    player = await createPlayer({ scene, renderer, lowRes: quality.lowRes, vrmUrl: PLAYER_VRM });
    if (disposed) return;
    player.object3d.traverse((o) => {
      if (o.isMesh && player.kind !== 'sprite' && player.kind !== 'vrm' && o.material?.isMeshStandardMaterial) {
        liveToon(o);
      }
    });
    player.object3d.position.set(SPAWN.x, 0, SPAWN.z);
    tick();
    applyMood(mix);
    if (!disposed) onReady?.();
  })();

  // ------------------------------------------------------------ walking, collisions, interaction
  /** @type {null|{object3d:THREE.Object3D, kind:string, update:Function, dispose:Function}} */
  let player = null;
  const obstacles = [
    ...HOUSES.map((h) => ({ x: h.house.x, z: h.house.z, r: h.house.radius })),
    ...HOUSES.map((h) => ({ x: h.board.x, z: h.board.z, r: h.board.radius })),
    ...Object.values(PLAZA).map((p) => ({ x: p.x, z: p.z, r: p.radius })),
    ...SKILLS.map((s) => ({ x: s.x, z: s.z, r: s.radius })),
    ...trees.obstacles,
  ];
  const items = villageItems();
  const vel = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let target = null; // { x, z, item? }
  let stuck = 0;
  let near = null;
  let focus = null; // item being read
  let focusT = 0;

  function resolve(p) {
    for (let k = 0; k < 2; k++) {
      for (const o of obstacles) {
        const dx = p.x - o.x;
        const dz = p.z - o.z;
        const min = o.r + PLAYER_R;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min && d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = o.x + (dx / d) * min;
          p.z = o.z + (dz / d) * min;
        }
      }
      const r = Math.hypot(p.x, p.z);
      const max = GROUND_RADIUS - 0.9;
      if (r > max) {
        p.x *= max / r;
        p.z *= max / r;
      }
    }
  }

  /** Where to stand to read an item: in front of it. */
  const standPoint = (it) => ({ x: it.x + Math.sin(it.ry) * (it.radius + 0.9), z: it.z + Math.cos(it.ry) * (it.radius + 0.9) });

  function findNear(p) {
    let best = null;
    let bd = Infinity;
    for (const it of items) {
      const d = Math.hypot(p.x - it.x, p.z - it.z) - it.radius;
      if (d < 1.5 && d < bd) {
        bd = d;
        best = it;
      }
    }
    return best;
  }

  function open(it) {
    if (!it) return;
    focus = it;
    focusT = 0;
    target = null;
    if (reducedMotion) onOpen?.(it.id);
  }

  const controls = createControls({
    container: overlay,
    canvas,
    onInteract: () => {
      if (focus) return;
      open(near);
    },
    onEscape: () => api.close(),
    onTap: (cx, cy) => {
      if (!player) return;
      const r = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(merged, false)[0];
      const pt = hit ? hit.point : ray.ray.intersectPlane(groundPlane, tmp);
      if (!pt) return;
      // a tap on (or right next to) a thing walks there and reads it
      let it = null;
      let bd = 1.6;
      for (const cand of items) {
        const d = Math.hypot(pt.x - cand.x, pt.z - cand.z) - cand.radius;
        if (d < bd) {
          bd = d;
          it = cand;
        }
      }
      if (focus) api.close();
      if (it) target = { ...standPoint(it), item: it };
      else target = { x: pt.x, z: pt.z };
      stuck = 0;
    },
  });
  const ray = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // ------------------------------------------------------------ name labels (DOM, positioned each frame)
  const labelEls = [];
  const labelLayer = document.createElement('div');
  labelLayer.className = 'village-labels';
  overlay.appendChild(labelLayer);
  function buildLabels(text) {
    labelLayer.textContent = '';
    labelEls.length = 0;
    const spots = [
      ...HOUSES.map((h) => ({ id: `project:${h.slug}`, x: h.house.x, y: 2.9, z: h.house.z })),
      { id: 'about', x: PLAZA.about.x, y: 2.4, z: PLAZA.about.z },
      { id: 'experience', x: PLAZA.experience.x, y: 2.4, z: PLAZA.experience.z },
      { id: 'contact', x: PLAZA.contact.x, y: 1.7, z: PLAZA.contact.z },
      ...[...new Set(SKILLS.map((s) => s.group))].map((g) => {
        const objs = SKILLS.filter((s) => s.group === g);
        return {
          id: `skills:${g}`,
          x: objs.reduce((a, s) => a + s.x, 0) / objs.length,
          y: 2.2,
          z: objs.reduce((a, s) => a + s.z, 0) / objs.length,
        };
      }),
    ];
    for (const s of spots) {
      if (!text[s.id]) continue;
      const el = document.createElement('span');
      el.className = 'village-label';
      el.textContent = text[s.id];
      labelLayer.appendChild(el);
      labelEls.push({ el, pos: new THREE.Vector3(s.x, s.y, s.z), id: s.id });
    }
  }
  buildLabels(labels || {});
  const proj = new THREE.Vector3();
  function placeLabels() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pp = player?.object3d.position;
    for (const l of labelEls) {
      proj.copy(l.pos).project(camera);
      const far = pp ? Math.hypot(l.pos.x - pp.x, l.pos.z - pp.z) > 15 : false;
      const show = !focus && proj.z < 1 && Math.abs(proj.x) < 1.1 && Math.abs(proj.y) < 1.1 && !far;
      l.el.style.opacity = show ? '1' : '0';
      if (show) l.el.style.transform = `translate(${((proj.x + 1) / 2) * w}px, ${((1 - proj.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  }

  // ------------------------------------------------------------ bloom (high tier only)
  let composer = null;
  let bloom = null;
  if (quality.bloom) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.1, 0.55, 0.9);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }

  // ------------------------------------------------------------ day / night
  let night = false;
  let mix = 0;
  function applyMood(m) {
    skyU.top.value.lerpColors(MOOD.dayTop, MOOD.nightTop, m);
    skyU.bot.value.lerpColors(MOOD.dayBot, MOOD.nightBot, m);
    scene.fog.color.lerpColors(MOOD.dayFog, MOOD.nightFog, m);
    sun.color.lerpColors(MOOD.sun, MOOD.moon, m);
    sun.intensity = lerp(2.4, 0.5, m);
    hemi.intensity = lerp(1.25, 0.35, m);
    sea.material.color.lerpColors(MOOD.daySea, MOOD.nightSea, m);
    stars.material.opacity = m;
    if (bloom) bloom.strength = lerp(0.1, 0.9, m);
    toon('glow').emissiveIntensity = m * 1.6;
    for (const t of liveGlow) if (t.userData.kind === 'glow') t.emissiveIntensity = m * 1.6;
  }

  // ------------------------------------------------------------ camera
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  const wantPos = new THREE.Vector3();
  const wantLook = new THREE.Vector3();
  let narrow = false;
  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    bloom?.resolution.set(w, h);
    camera.aspect = w / h;
    narrow = camera.aspect < 0.9;
    setOffset();
  }
  function setOffset() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    // while reading, the board sits beside the panel (right panel on wide screens, bottom sheet on narrow ones)
    if (focus && !narrow) camera.setViewOffset(w, h, w * 0.2, 0, w, h);
    else if (focus && narrow) camera.setViewOffset(w, h, 0, h * 0.22, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  function cameraGoal() {
    const p = player ? player.object3d.position : new THREE.Vector3(SPAWN.x, 0, SPAWN.z);
    if (focus) {
      const fx = Math.sin(focus.ry);
      const fz = Math.cos(focus.ry);
      const d = focus.dist * (narrow ? 1.35 : 1);
      wantLook.set(focus.x, focus.focusY, focus.z);
      wantPos.set(focus.x + fx * d, focus.focusY + (focus.lift ?? 0.35), focus.z + fz * d);
    } else {
      const off = narrow ? CAM_OFFSET_NARROW : CAM_OFFSET;
      wantLook.set(p.x, 0.9, p.z);
      wantPos.set(p.x + off.x, off.y, p.z + off.z);
    }
  }

  // ------------------------------------------------------------ loop
  let visible = true;
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) start();
  });
  io.observe(root);
  const onVis = () => {
    if (!document.hidden) start();
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('resize', resize);

  const clock = new THREE.Clock();
  let raf = 0;
  let wasFocused = false;
  function frame() {
    raf = 0;
    if (disposed || !visible || document.hidden) return;
    const dt = Math.min(clock.getDelta(), 0.1);
    const t = clock.elapsedTime;

    if (player) {
      const pos = player.object3d.position;
      const mv = controls.moveVector();
      vel.set(0, 0, 0);
      if (!focus) {
        if (mv.x || mv.z) {
          target = null;
          vel.set(mv.x, 0, mv.z).multiplyScalar(WALK_SPEED);
        } else if (target) {
          tmp.set(target.x - pos.x, 0, target.z - pos.z);
          const d = tmp.length();
          if (d < 0.25) {
            const it = target.item;
            target = null;
            if (it) open(it);
          } else {
            vel.copy(tmp).multiplyScalar(Math.min(WALK_SPEED, d * 4) / d);
          }
        }
      }
      if (vel.lengthSq() > 0) {
        const before = pos.clone();
        pos.addScaledVector(vel, dt);
        resolve(pos);
        // stop a tap-walk that runs into something
        if (target && before.distanceTo(pos) < WALK_SPEED * dt * 0.15) stuck += dt;
        else stuck = 0;
        if (stuck > 0.5) target = null;
        vel.set(pos.x - before.x, 0, pos.z - before.z).divideScalar(dt || 1);
      }
      player.update(dt, vel, camera);
      const n = focus ? null : findNear(pos);
      if (n?.id !== near?.id) {
        near = n;
        onNear?.(n ? { id: n.id } : null);
      }
    }

    if (focus) {
      focusT += dt;
      if (!reducedMotion && focusT >= 0.45 && focusT - dt < 0.45) onOpen?.(focus.id);
    }
    if (!!focus !== wasFocused) {
      wasFocused = !!focus;
      setOffset();
      // the player stands between the camera and the board while reading: step out of the shot
      if (player) player.object3d.visible = !focus;
    }
    cameraGoal();
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * (focus ? 5 : 4));
    camPos.lerp(wantPos, k);
    camLook.lerp(wantLook, k);
    camera.position.copy(camPos);
    camera.lookAt(camLook);

    const goal = night ? 1 : 0;
    if (Math.abs(mix - goal) > 0.001) {
      mix += (goal - mix) * (reducedMotion ? 1 : Math.min(1, dt * 2.5));
      applyMood(mix);
    }
    if (!reducedMotion) {
      for (const s of spinners) s.o.rotation.y += dt * s.s;
      for (const b of bobbers) b.o.position.y = b.y + Math.sin(t * 2 + b.ph) * 0.05;
      for (const r of rollers) r.o.rotation[r.axis] += dt * r.s;
    }
    const blinkOn = reducedMotion || Math.sin(t * 3) > -0.2;
    toon('blink').emissiveIntensity = blinkOn ? Math.max(1, mix * 1.6) : 0;
    for (const m of liveGlow) if (m.userData.kind === 'blink') m.emissiveIntensity = blinkOn ? Math.max(1, mix * 1.6) : 0;

    placeLabels();
    if (composer) composer.render();
    else renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (!raf && !disposed) {
      clock.getDelta();
      raf = requestAnimationFrame(frame);
    }
  }

  resize();
  cameraGoal();
  camPos.copy(wantPos);
  camLook.copy(wantLook);
  applyMood(0);
  start();

  const api = {
    ready,
    setNight(v) {
      night = Boolean(v);
      start();
    },
    setLabels(text) {
      buildLabels(text || {});
    },
    /** Walk (or jump, under reduced motion) to an item and read it. */
    goTo(id) {
      const it = items.find((i) => i.id === id);
      if (!it || !player) return false;
      const s = standPoint(it);
      player.object3d.position.set(s.x, 0, s.z);
      resolve(player.object3d.position);
      open(it);
      onOpen?.(it.id);
      focusT = 1;
      return true;
    },
    interact() {
      if (!focus) open(near);
    },
    /** Test hook: player position, movement input and state. */
    debugState() {
      const p = player?.object3d.position;
      return { player: p && { x: p.x, z: p.z }, kind: player?.kind, move: controls.moveVector(), focus: focus?.id ?? null, near: near?.id ?? null };
    },
    close() {
      if (!focus) return;
      focus = null;
      start();
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('resize', resize);
      controls.dispose();
      labelLayer.remove();
      player?.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.dispose?.();
      });
      for (const g of disposables) g.dispose();
      gradient.dispose();
      outlineMat.dispose();
      composer?.dispose();
      renderer.dispose();
    },
  };
  return api;
}

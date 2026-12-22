// Island tour: a full-screen three.js scene of the project island. Every building and the island itself are
// modelled in SCULTA (sources in /sculta, built to /public/models/*.glb by `npm run models`).
// Scrolling through the tour chapters flies the camera from one landmark to the next.
//
// Model conventions (see sculta/STYLE.md and sculta/SKILLS-STYLE.md): materials named glow_* light up at night,
// glow_blink* blink; parts named anim_spin_* spin, anim_bob_* bob, anim_roll_x_* / anim_roll_y_* turn like wheels.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** Plot centres (x, z) in world units. Same layout as the earlier island, spread 1.45x; matches sculta/island.sculta pads. */
export const PLOTS = {
  edunusa: [-6.235, -2.175],
  sobatpart: [-5.655, 2.32],
  dkn: [-2.755, 0.145],
  'heliyon-research': [-2.03, 4.205],
  mgmp: [1.305, -3.77],
  'istana-block': [3.915, -1.305],
  asapify: [6.09, -3.77],
  'zaina-shop': [3.915, 2.32],
  instrumeta: [7.25, 0.87],
};

/**
 * Skill objects, each on a floating islet, in pairs around the island (angle in degrees, around the y axis).
 * The second islet of a pair floats higher and a little further out, so a pair also fits a portrait screen.
 */
export const SKILL_GROUPS = [
  { id: 'origins', angle: 200, items: ['skill-microcontroller', 'skill-survey'] },
  { id: 'servers', angle: 245, items: ['skill-server-rack', 'skill-containers'] },
  { id: 'delivery', angle: 295, items: ['skill-pipeline', 'skill-vault'] },
  { id: 'apps', angle: 340, items: ['skill-laptop', 'skill-database'] },
];
const ISLET_SLOTS = [
  { da: -0.11, r: 16, y: 1.4 },
  { da: 0.11, r: 17.2, y: 3.2 },
];

const MOOD = {
  dayTop: new THREE.Color('#5fb4ff'),
  dayBot: new THREE.Color('#e8f6ff'),
  nightTop: new THREE.Color('#050a1f'),
  nightBot: new THREE.Color('#1b2a5a'),
  dayFog: new THREE.Color('#dff1ff'),
  nightFog: new THREE.Color('#101b3d'),
  sun: new THREE.Color('#fff3dc'),
  moon: new THREE.Color('#9fb6ff'),
  daySea: new THREE.Color('#3cc5f8'),
  nightSea: new THREE.Color('#123a6b'),
};

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ease = (t) => t * t * (3 - 2 * t);
const lerp = THREE.MathUtils.lerp;

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {HTMLElement} o.root            tour element; rendering pauses while it is off screen
 * @param {HTMLElement[]} o.sections      chapters in order; each project chapter has data-slug
 * @param {{maxPixelRatio:number, shadows:boolean, antialias:boolean, bloom:boolean, shadowMap:number}} o.quality
 * @param {boolean} o.reducedMotion
 * @param {(i:number)=>void} o.onActive   chapter index nearest the middle of the screen
 * @param {(slug:string)=>void} o.onPick  a building was clicked
 * @param {(fraction:number)=>void} o.onProgress
 * @param {()=>void} o.onReady
 */
export function initTourScene({ canvas, root, sections, quality, reducedMotion, onActive, onPick, onProgress, onReady }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);

  // sky dome with a vertical gradient
  const skyU = { top: { value: MOOD.dayTop.clone() }, bot: { value: MOOD.dayBot.clone() } };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(180, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: skyU,
      vertexShader: 'varying float h;void main(){h=normalize(position).y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform vec3 top;uniform vec3 bot;varying float h;void main(){gl_FragColor=vec4(mix(bot,top,smoothstep(-.1,.6,h)),1.);}',
    }),
  );
  scene.add(sky);
  scene.fog = new THREE.Fog(MOOD.dayFog.clone(), 45, 140);

  const stars = (() => {
    const n = 1400;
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

  const hemi = new THREE.HemisphereLight('#dff1ff', '#6b8f5a', 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(MOOD.sun.clone(), 2.6);
  sun.position.set(-12, 22, 14);
  sun.castShadow = quality.shadows;
  sun.shadow.mapSize.set(quality.shadowMap, quality.shadowMap);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 70 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const sea = new THREE.Mesh(
    new THREE.CircleGeometry(160, 64),
    new THREE.MeshStandardMaterial({ color: MOOD.daySea.clone(), roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.92 }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -2.6;
  sea.receiveShadow = true;
  scene.add(sea);

  const clouds = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, transparent: true, opacity: 0.95 });
  {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 9; i++) {
      const c = new THREE.Group();
      for (let k = 0; k < 4; k++) {
        const s = new THREE.Mesh(geo, cloudMat);
        const r = 1 + Math.random() * 1.2;
        s.scale.set(r * 1.4, r, r);
        s.position.set(k * 1.6 - 2.4, Math.random() * 0.6, Math.random() - 0.5);
        c.add(s);
      }
      const a = (i / 9) * Math.PI * 2;
      const r = 18 + (i % 3) * 6;
      c.position.set(Math.cos(a) * r, 6 + (i % 4) * 2.2, Math.sin(a) * r);
      c.userData.speed = 0.01 + Math.random() * 0.015;
      clouds.add(c);
    }
    scene.add(clouds);
  }

  // Bloom only where the GPU has room for it. Elsewhere glow_* materials still light up, without the halo.
  let composer = null;
  let bloom = null;
  if (quality.bloom) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.12, 0.6, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }

  // ------------------------------------------------------------ models
  const glowMats = new Set();
  let glowLevel = 0; // 0 by day, 1 at night
  const blinkMats = new Set();
  const spinners = [];
  const bobbers = [];
  const rollers = [];
  const islets = [];
  const pickables = [];

  function prepare(model) {
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = quality.shadows;
      o.receiveShadow = quality.shadows;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (/^glow/i.test(m.name)) {
          m.userData.base = m.color.clone();
          m.emissive.copy(m.color);
          m.emissiveIntensity = glowLevel * 2.2;
          glowMats.add(m);
          if (/^glow_blink/i.test(m.name)) {
            m.userData.phase = Math.random() * 6;
            blinkMats.add(m);
          }
        }
        if (m.metalness > 0.6) m.roughness = Math.max(m.roughness, 0.3);
      }
    });
    // A multi-material part loads as a group whose child meshes repeat its name: animate the top node only.
    const anim = [];
    model.traverse((o) => {
      if (/^anim_(spin|bob|roll_[xy])_/.test(o.name) && !/^anim_/.test(o.parent?.name || '')) anim.push(o);
    });
    for (const o of anim) {
      if (o.name.startsWith('anim_roll_')) {
        // SCULTA's Y axis is glTF's -Z. Meshed gears turn opposite ways, the smaller one faster.
        const axis = o.name.startsWith('anim_roll_x_') ? 'x' : 'z';
        const s = /_gear_b/.test(o.name) ? -1.44 : /_gear_/.test(o.name) ? 1.2 : 0.6;
        rollers.push({ o, axis, s });
        continue;
      }
      if (o.name.startsWith('anim_bob_')) {
        bobbers.push({ o, y: o.position.y, ph: Math.random() * 6 });
        continue;
      }
      const orbit = /satellite/.test(o.name); // the ASAPify satellite orbits the tower: keep its origin pivot
      let target = o;
      if (!orbit) {
        const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
        if (Math.hypot(c.x - o.position.x, c.z - o.position.z) > 0.15) {
          const pivot = new THREE.Group();
          pivot.position.set(c.x, o.position.y, c.z);
          o.parent.add(pivot);
          pivot.add(o);
          o.position.set(o.position.x - c.x, 0, o.position.z - c.z);
          target = pivot;
        }
      }
      spinners.push({ o: target, s: orbit ? 0.35 : 1.1 });
    }
  }

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const skillPlace = {};
  for (const g of SKILL_GROUPS) {
    const th = (g.angle * Math.PI) / 180;
    g.items.forEach((name, k) => {
      const slot = ISLET_SLOTS[k];
      const a = th + slot.da;
      // turn the object's front (+z) outward, toward the camera that visits it
      skillPlace[name] = { x: Math.cos(a) * slot.r, y: slot.y, z: Math.sin(a) * slot.r, ry: Math.atan2(Math.cos(th), Math.sin(th)) };
    });
  }
  const names = ['island', ...Object.keys(PLOTS), ...Object.keys(skillPlace)];
  let loaded = 0;
  let disposed = false;
  const ready = Promise.all(
    names.map(
      (name) =>
        new Promise((resolve, reject) => {
          loader.load(
            `/models/${name}.glb`,
            (gltf) => {
              if (disposed) return resolve();
              prepare(gltf.scene);
              if (name === 'island') scene.add(gltf.scene);
              else if (skillPlace[name]) {
                const p = skillPlace[name];
                const g = new THREE.Group();
                g.add(gltf.scene);
                g.position.set(p.x, p.y, p.z);
                g.rotation.y = p.ry;
                gltf.scene.traverse((o) => {
                  o.castShadow = false; // outside the sun's shadow box
                });
                scene.add(g);
                islets.push({ o: g, y: p.y, ph: Math.random() * 6 });
              } else {
                const g = new THREE.Group();
                g.add(gltf.scene);
                const [x, z] = PLOTS[name];
                g.position.set(x, 0.04, z);
                g.userData.slug = name;
                scene.add(g);
                pickables.push(g);
              }
              loaded += 1;
              onProgress?.(loaded / names.length);
              resolve();
            },
            undefined,
            reject,
          );
        }),
    ),
  ).then(() => {
    if (!disposed) onReady?.();
  });

  // ------------------------------------------------------------ camera path
  const wide = { cam: V(15, 15.5, 21), tgt: V(0.6, -0.4, 0.2) };
  const outro = { cam: V(-21, 15, 21), tgt: V(0, 0.5, -2) };
  let poses = [];
  function buildPoses(aspect) {
    const narrow = aspect < 0.9;
    poses = sections.map((el, i) => {
      const slug = el.dataset.slug;
      const skill = SKILL_GROUPS.find((g) => g.id === el.dataset.skill);
      if (skill) {
        const [a, b] = skill.items.map((n) => skillPlace[n]);
        const tgt = V((a.x + b.x) / 2, (a.y + b.y) / 2 + 0.5, (a.z + b.z) / 2);
        const th = (skill.angle * Math.PI) / 180;
        const d = narrow ? 11.5 : 8.5;
        return { cam: V(tgt.x + Math.cos(th) * d, tgt.y + 1.8, tgt.z + Math.sin(th) * d), tgt };
      }
      if (!slug || !PLOTS[slug]) return i === 0 ? wide : outro;
      const [x, z] = PLOTS[slug];
      const a = -0.55 + (i % 3) * 0.42; // vary the viewing angle a little
      const d = narrow ? 7.4 : 6.4;
      return { cam: V(x + Math.sin(a) * d, 3.4 + (i % 2) * 0.8, z + Math.cos(a) * d), tgt: V(x, 0.9, z) };
    });
  }

  const desired = { cam: new THREE.Vector3(), tgt: new THREE.Vector3() };
  const current = { cam: new THREE.Vector3(), tgt: new THREE.Vector3() };
  let active = -1;

  function updateDesired() {
    const mid = window.scrollY + window.innerHeight * 0.5;
    const centre = (el) => {
      const r = el.getBoundingClientRect();
      return window.scrollY + r.top + r.height * 0.5;
    };
    const centres = sections.map(centre);
    let i = 0;
    for (let k = 0; k < centres.length; k++) if (centres[k] <= mid) i = k;
    const j = Math.min(i + 1, sections.length - 1);
    const f = i === j ? 0 : ease(THREE.MathUtils.clamp((mid - centres[i]) / (centres[j] - centres[i]), 0, 1));
    desired.cam.lerpVectors(poses[i].cam, poses[j].cam, f);
    desired.tgt.lerpVectors(poses[i].tgt, poses[j].tgt, f);
    desired.cam.y += Math.sin(Math.PI * f) * 3.2; // rise between buildings
    const on = f < 0.5 ? i : j;
    if (on !== active) {
      active = on;
      onActive?.(on);
    }
  }

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    bloom?.resolution.set(w, h);
    camera.aspect = w / h;
    buildPoses(camera.aspect);
    // Leave room for the chapter card: building to the right of it on wide screens, above it on narrow ones.
    if (w > 900) camera.setViewOffset(w, h, -w * 0.16, 0, w, h);
    else camera.setViewOffset(w, h, 0, h * 0.2, w, h);
    camera.updateProjectionMatrix();
    updateDesired();
  }

  // ------------------------------------------------------------ picking
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(pickables, true)[0];
    let o = hit?.object;
    while (o && !o.userData.slug) o = o.parent;
    return o?.userData.slug ?? null;
  }
  const onClick = (e) => {
    const slug = pick(e);
    if (slug) onPick?.(slug);
  };
  const onMove = (e) => {
    canvas.style.cursor = pick(e) ? 'pointer' : '';
  };
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('pointermove', onMove);

  // ------------------------------------------------------------ day / night
  let night = false;
  let mix = 0;
  function applyMood(m) {
    skyU.top.value.lerpColors(MOOD.dayTop, MOOD.nightTop, m);
    skyU.bot.value.lerpColors(MOOD.dayBot, MOOD.nightBot, m);
    scene.fog.color.lerpColors(MOOD.dayFog, MOOD.nightFog, m);
    sun.color.lerpColors(MOOD.sun, MOOD.moon, m);
    sun.intensity = lerp(2.6, 0.55, m);
    hemi.intensity = lerp(1.1, 0.28, m);
    scene.environmentIntensity = lerp(0.55, 0.12, m);
    sea.material.color.lerpColors(MOOD.daySea, MOOD.nightSea, m);
    stars.material.opacity = m;
    if (bloom) bloom.strength = lerp(0.12, 0.95, m);
    for (const mat of glowMats) {
      mat.emissive.copy(mat.userData.base);
      mat.emissiveIntensity = m * 2.2;
    }
    glowLevel = m;
    cloudMat.color.setScalar(lerp(1, 0.32, m));
  }

  // ------------------------------------------------------------ loop (paused off screen and in hidden tabs)
  let visible = true;
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
  });
  io.observe(root);
  const onVis = () => {
    if (!document.hidden) start();
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('scroll', updateDesired, { passive: true });
  window.addEventListener('resize', resize);

  const clock = new THREE.Clock();
  let raf = 0;
  function frame() {
    raf = 0;
    if (disposed || !visible || document.hidden) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 3.2);
    current.cam.lerp(desired.cam, k);
    current.tgt.lerp(desired.tgt, k);
    camera.position.copy(current.cam);
    if (!reducedMotion) {
      camera.position.x += Math.sin(t * 0.25) * 0.25;
      camera.position.y += Math.sin(t * 0.33) * 0.12;
    }
    camera.lookAt(current.tgt);
    const goal = night ? 1 : 0;
    if (Math.abs(mix - goal) > 0.001) {
      mix += (goal - mix) * (reducedMotion ? 1 : Math.min(1, dt * 2.5));
      applyMood(mix);
    }
    if (!reducedMotion) {
      for (const s of spinners) s.o.rotation.y += dt * s.s;
      for (const b of bobbers) b.o.position.y = b.y + Math.sin(t * 2 + b.ph) * 0.05;
      for (const r of rollers) r.o.rotation[r.axis] += dt * r.s;
      for (const it of islets) it.o.position.y = it.y + Math.sin(t * 0.6 + it.ph) * 0.12;
      for (const c of clouds.children) {
        const a = Math.atan2(c.position.z, c.position.x) + dt * c.userData.speed;
        const r = Math.hypot(c.position.x, c.position.z);
        c.position.x = Math.cos(a) * r;
        c.position.z = Math.sin(a) * r;
      }
    }
    // status LEDs blink in both moods (steady under reduced motion)
    for (const m of blinkMats) {
      const on = reducedMotion || Math.sin(t * 3 + m.userData.phase) > -0.2;
      m.emissiveIntensity = on ? Math.max(1.2, glowLevel * 2.2) : 0;
    }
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
  current.cam.copy(desired.cam);
  current.tgt.copy(desired.tgt);
  applyMood(0);
  start();

  return {
    ready,
    setNight(v) {
      night = Boolean(v);
      start();
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('scroll', updateDesired);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('pointermove', onMove);
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) m.dispose();
      });
      envTex.dispose();
      pmrem.dispose();
      composer?.dispose();
      renderer.dispose();
    },
  };
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ---------------------------------------------------------------- content (from the current site)
const PROJECTS = [
  { slug: 'edunusa', name: 'EDUNUSA', status: 'Live', year: '2025', role: 'SRE & Fullstack Engineer',
    text: 'Multi-module school platform under one SSO login. I own its CI/CD templates, Kong gateway, and core frontends.',
    metrics: [['133/152', 'CI/CD template commits'], ['190/190', 'authentic-ui commits'], ['10', 'modules in merged API']],
    stack: ['GitHub Actions', 'Docker', 'Traefik', 'Kong', 'Vault'], url: 'https://edunusa.co.id' },
  { slug: 'sobatpart', name: 'SobatPart', status: 'Live', year: '2026', role: 'Infra, Go Backend & Marketplace',
    text: 'Heavy-equipment parts marketplace with an Ops back office for stock, purchasing, and vendor curation, searchable by machine model.',
    metrics: [['20', 'Ops back-office screens'], ['35d', 'tested backup retention'], ['15/15', 'audit findings fixed']],
    stack: ['Go', 'PostgreSQL', 'SvelteKit', 'Kubernetes', 'Argo CD'], url: 'https://sobatpart.com' },
  { slug: 'istana-block', name: 'Istana Block', status: 'Live', year: '2026', role: 'Fullstack & Cloudflare Deploy',
    text: 'WordPress replacement for a paving factory in Purwakarta, with a satellite-map 2D/3D Paving Designer and an internal ops app.',
    metrics: [['194/196', 'WP articles migrated'], ['5,400', 'legacy rows moved to D1'], ['100%', 'cold-request HTTP 200']],
    stack: ['Next.js', 'React', 'TypeScript', 'Cloudflare Workers', 'OpenNext'], url: 'https://istanablock.com' },
  { slug: 'asapify', name: 'ASAPify', status: 'Frozen', year: '2026', role: 'Lead Engineer (96% of commits)',
    text: 'Peatland heat-spot map powered by two weather satellites. A Gemini agent checks the evidence before a human publishes any alert.',
    metrics: [['65', 'peat regions tracked'], ['96%', 'of commits authored'], ['10m', 'satellite scan cadence']],
    stack: ['Python', 'FastAPI', 'Google ADK', 'Gemini', 'Cloud Run'], url: 'https://hack2skill-510921.web.app' },
  { slug: 'mgmp', name: 'MGMP PAI Kapuas', status: 'Live', year: '2026', role: 'Solo Fullstack Engineer',
    text: "Mobile-first PWA for a regional teachers' forum, uniting member records, cashbooks, attendance, docs, and a question bank.",
    metrics: [['5 → 1', 'repos merged into monorepo'], ['6', 'reusable CI/CD workflows'], ['15', 'API test suites']],
    stack: ['React', 'Vite', 'Tailwind', 'Express', 'TypeScript'], url: 'https://app.mgmppai-kapuas.my.id' },
  { slug: 'zaina-shop', name: 'Zaina Shop', status: 'Live', year: '2026', role: 'Solo Designer & Fullstack Engineer',
    text: 'Phone-first POS, multi-unit inventory, and WhatsApp storefront for a household shop, paired with a camera visitor counter.',
    metrics: [['100 KB', 'initial JS gzip budget'], ['6', 'responsive widths tested'], ['2 cam', 'OpenVINO edge tracker']],
    stack: ['React', 'Vite', 'Hono', 'TypeScript', 'Cloudflare Pages'], url: 'https://zaina-shop.pages.dev' },
  { slug: 'instrumeta', name: 'Instrumeta', status: '', year: '2025', role: 'Developer & SRE',
    text: 'Company site for an IoT and robotics studio. I co-built the web app and handle its deployment and uptime.',
    metrics: [], stack: ['Next.js', 'React', 'Docker', 'Traefik', 'GitHub Actions'], url: 'https://instrumeta.id' },
  { slug: 'heliyon-research', name: 'Heliyon Research', status: '', year: '2023', role: 'Co-author',
    text: 'Peer-reviewed study on heavy metal pollution in South Kalimantan river sediments, published open access in Heliyon (Elsevier).',
    metrics: [], stack: ['Field sampling', 'Data analysis', 'Physics'], url: 'https://doi.org/10.1016/j.heliyon.2023.e16425' },
  { slug: 'dkn', name: 'DKN', status: 'In dev', year: '2026', role: 'Founding Architecture & Core UI',
    text: 'Multi-tenant clinic SaaS integrated with SATUSEHAT. I laid its foundation: architecture, tenant isolation, design system, and about 100 screens.',
    metrics: [], stack: ['NestJS', 'SvelteKit', 'PostgreSQL', 'Prisma', 'Row Level Security'], url: 'https://dkn.instrumeta.id' },
];
// Plot centres (three.js x, z), same layout as the current island, spread 1.45x.
const PLOTS = { edunusa: [-6.235, -2.175], sobatpart: [-5.655, 2.32], dkn: [-2.755, 0.145], 'heliyon-research': [-2.03, 4.205],
  mgmp: [1.305, -3.77], 'istana-block': [3.915, -1.305], asapify: [6.09, -3.77], 'zaina-shop': [3.915, 2.32], instrumeta: [7.25, 0.87] };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const badge = (s) => (s ? `<span class="badge ${s === 'In dev' ? 'dev' : s === 'Frozen' ? 'frozen' : ''}">${esc(s)}</span> ` : '');

{
  const main = document.getElementById('chapters');
  main.insertAdjacentHTML('beforeend', PROJECTS.map((p) => `
  <section id="${p.slug}" data-slug="${p.slug}">
    <div class="card">
      <div>${badge(p.status)}<span class="badge frozen">${esc(p.year)}</span></div>
      <h2>${esc(p.name)}</h2>
      <p class="role">${esc(p.role)}</p>
      <p>${esc(p.text)}</p>
      ${p.metrics.length ? `<div class="metrics">${p.metrics.map(([v, l]) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>` : ''}
      <div class="stack">${p.stack.map((s) => `<span>${esc(s)}</span>`).join('')}</div>
      <a class="cta" href="${esc(p.url)}" target="_blank" rel="noopener">Open project</a>
    </div>
  </section>`).join('') + `
  <section id="contact">
    <div class="card">
      <h2>Looking for an SRE or fullstack engineer?</h2>
      <p>Open to full-time roles and hands-on system builds. Email abdussalimsan@gmail.com.</p>
      <a class="cta" href="mailto:abdussalimsan@gmail.com">Email me</a>
    </div>
  </section>`);
  const dots = document.getElementById('dots');
  const labels = [['intro', 'Start'], ...PROJECTS.map((p) => [p.slug, p.name]), ['contact', 'Contact']];
  dots.innerHTML = labels.map(([id, l]) => `<a href="#${id}" data-id="${id}"><span>${esc(l)}</span><i></i></a>`).join('');
}

const sections = [...document.querySelectorAll('main section')];
const dotLinks = [...document.querySelectorAll('nav.dots a')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- renderer + scene
const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
const small = Math.min(innerWidth, innerHeight) < 700;
renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;

const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 400);

// sky dome with a vertical gradient
const skyU = { top: { value: new THREE.Color('#5fb4ff') }, bot: { value: new THREE.Color('#e8f6ff') } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: skyU,
  vertexShader: 'varying float h;void main(){h=normalize(position).y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'uniform vec3 top;uniform vec3 bot;varying float h;void main(){gl_FragColor=vec4(mix(bot,top,smoothstep(-.1,.6,h)),1.);}',
}));
scene.add(sky);
scene.fog = new THREE.Fog('#dff1ff', 45, 140);

// stars (night only)
const stars = (() => {
  const n = 1400, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = Math.random(), v = Math.random() * 0.9 + 0.1, th = u * Math.PI * 2, ph = Math.acos(v);
    pos.set([170 * Math.sin(ph) * Math.cos(th), 170 * Math.cos(ph), 170 * Math.sin(ph) * Math.sin(th)], i * 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const p = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: 0.9, sizeAttenuation: true, fog: false, transparent: true, opacity: 0 }));
  scene.add(p); return p;
})();

const hemi = new THREE.HemisphereLight('#dff1ff', '#6b8f5a', 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff3dc', 2.6);
sun.position.set(-12, 22, 14);
sun.castShadow = true;
sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 70 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun);

// sea
const sea = new THREE.Mesh(new THREE.CircleGeometry(160, 64), new THREE.MeshStandardMaterial({ color: '#3cc5f8', roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.92 }));
sea.rotation.x = -Math.PI / 2; sea.position.y = -2.6; sea.receiveShadow = true;
scene.add(sea);

// drifting clouds
const clouds = new THREE.Group();
{
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, transparent: true, opacity: 0.95 });
  const geo = new THREE.IcosahedronGeometry(1, 1);
  for (let i = 0; i < 9; i++) {
    const c = new THREE.Group();
    for (let k = 0; k < 4; k++) {
      const s = new THREE.Mesh(geo, m); const r = 1 + Math.random() * 1.2;
      s.scale.set(r * 1.4, r, r); s.position.set(k * 1.6 - 2.4, Math.random() * 0.6, Math.random() - 0.5); c.add(s);
    }
    const a = (i / 9) * Math.PI * 2;
    c.position.set(Math.cos(a) * (18 + (i % 3) * 6), 6 + (i % 4) * 2.2, Math.sin(a) * (18 + (i % 3) * 6));
    c.userData.speed = 0.01 + Math.random() * 0.015;
    clouds.add(c);
  }
  scene.add(clouds);
}

// bloom
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.12, 0.6, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- load SCULTA GLBs with byte progress
const loadEl = document.getElementById('load');
const files = ['island', ...PROJECTS.map((p) => p.slug)];
let got = 0;
async function fetchBytes(name) {
  const res = await fetch(`../../public/models/${name}.glb`);
  if (!res.ok || !res.body) throw new Error(`${name}: ${res.status}`);
  const reader = res.body.getReader(); const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    parts.push(value); n += value.length; got += value.length;
    loadEl.textContent = `Loading the island… ${Math.round(got / 1024)} KB`;
  }
  const buf = new Uint8Array(n); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
  return buf.buffer;
}
const loader = new GLTFLoader();
const parse = (buf) => new Promise((ok, bad) => loader.parse(buf, './', ok, bad));

const glowMats = new Set();
const spinners = [];
const bobbers = [];
const pickables = [];
const landmarkBySlug = {};

function prepare(root, slug) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (/^glow/i.test(m.name)) { m.userData.base = m.color.clone(); glowMats.add(m); }
        if (m.metalness > 0.6) m.roughness = Math.max(m.roughness, 0.3);
      }
    }
  });
  // animated parts: recentre spinners whose pivot is the world origin (except the orbiting satellite)
  const anim = [];
  // a multi-material part loads as a group whose child meshes repeat its name: animate only the top node
  root.traverse((o) => { if (/^anim_(spin|bob)_/.test(o.name) && !/^anim_/.test(o.parent?.name || '')) anim.push(o); });
  for (const o of anim) {
    if (o.name.startsWith('anim_spin_')) {
      let target = o;
      if (!/satellite/.test(o.name)) {
        const box = new THREE.Box3().setFromObject(o); const c = box.getCenter(new THREE.Vector3());
        if (Math.hypot(c.x - o.position.x, c.z - o.position.z) > 0.15) {
          const pivot = new THREE.Group(); pivot.position.set(c.x, o.position.y, c.z);
          o.parent.add(pivot); pivot.add(o); o.position.x -= c.x; o.position.z -= c.z; o.position.y = 0;
          target = pivot;
        }
      }
      spinners.push({ o: target, s: /satellite/.test(o.name) ? 0.35 : 1.1 });
    } else bobbers.push({ o, y: o.position.y, ph: Math.random() * 6 });
  }
}

async function loadAll() {
  const bufs = await Promise.all(files.map(fetchBytes));
  for (let i = 0; i < files.length; i++) {
    const gltf = await parse(bufs[i]);
    const name = files[i];
    prepare(gltf.scene, name);
    if (name === 'island') { scene.add(gltf.scene); continue; }
    const g = new THREE.Group(); g.add(gltf.scene);
    const [x, z] = PLOTS[name]; g.position.set(x, 0.04, z);
    g.userData.slug = name; landmarkBySlug[name] = g;
    scene.add(g); pickables.push(g);
  }
  loadEl.style.opacity = '0'; setTimeout(() => loadEl.remove(), 500);
}

// ---------------------------------------------------------------- camera poses per chapter
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const poses = [{ cam: V(15, 15.5, 21), tgt: V(0.6, -0.4, 0.2) }];
PROJECTS.forEach((p, i) => {
  const [x, z] = PLOTS[p.slug];
  const a = -0.55 + (i % 3) * 0.42; // vary the viewing angle a little
  poses.push({ cam: V(x + Math.sin(a) * 6.4, 3.4 + (i % 2) * 0.8, z + Math.cos(a) * 6.4), tgt: V(x, 0.9, z) });
});
poses.push({ cam: V(-17, 9, 17), tgt: V(0.5, 0, 0) });

const ease = (t) => t * t * (3 - 2 * t);
const desired = { cam: new THREE.Vector3(), tgt: new THREE.Vector3() };
const current = { cam: poses[0].cam.clone(), tgt: poses[0].tgt.clone() };
let activeIdx = 0;

function updateDesired() {
  const mid = scrollY + innerHeight * 0.5;
  let i = 0;
  for (let k = 0; k < sections.length; k++) if (sections[k].offsetTop + sections[k].offsetHeight * 0.5 <= mid) i = k;
  const a = sections[i], b = sections[Math.min(i + 1, sections.length - 1)];
  const ca = a.offsetTop + a.offsetHeight * 0.5, cb = b.offsetTop + b.offsetHeight * 0.5;
  const f = b === a ? 0 : ease(THREE.MathUtils.clamp((mid - ca) / (cb - ca), 0, 1));
  const pa = poses[i], pb = poses[Math.min(i + 1, poses.length - 1)];
  desired.cam.lerpVectors(pa.cam, pb.cam, f);
  desired.tgt.lerpVectors(pa.tgt, pb.tgt, f);
  desired.cam.y += Math.sin(Math.PI * f) * 3.2; // lift between buildings
  const on = f < 0.5 ? i : Math.min(i + 1, sections.length - 1);
  if (on !== activeIdx || !sections[on].classList.contains('on')) {
    activeIdx = on;
    sections.forEach((s, k) => s.classList.toggle('on', k === on));
    dotLinks.forEach((d, k) => d.classList.toggle('on', k === on));
  }
}
addEventListener('scroll', updateDesired, { passive: true });

function viewOffset() {
  const w = innerWidth, h = innerHeight;
  if (w > 900) camera.setViewOffset(w, h, -w * 0.16, 0, w, h); // building sits right of the text card
  else camera.setViewOffset(w, h, 0, h * 0.2, w, h); // building sits above the bottom card
}
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; viewOffset(); camera.updateProjectionMatrix(); updateDesired();
});
viewOffset(); camera.updateProjectionMatrix();

// click a building to jump to its chapter
const ray = new THREE.Raycaster(); const ptr = new THREE.Vector2();
function pick(e) {
  const r = canvas.getBoundingClientRect();
  ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const hit = ray.intersectObjects(pickables, true)[0];
  if (!hit) return null;
  let o = hit.object; while (o && !o.userData.slug) o = o.parent; return o;
}
// the canvas sits under the text layer, so listen on the window and ignore clicks on cards and controls
addEventListener('click', (e) => {
  if (e.target.closest('.card,button,a,nav')) return;
  const o = pick(e); if (o) document.getElementById(o.userData.slug).scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
});
addEventListener('pointermove', (e) => {
  document.body.style.cursor = !e.target.closest('.card,button,a,nav') && pick(e) ? 'pointer' : '';
});

// ---------------------------------------------------------------- day / night
const modeBtn = document.getElementById('mode');
let night = false, nightMix = 0;
modeBtn.addEventListener('click', () => {
  night = !night; document.body.classList.toggle('night', night);
  modeBtn.textContent = night ? 'Day' : 'Night'; modeBtn.setAttribute('aria-pressed', String(night));
});
const C = { dayTop: new THREE.Color('#5fb4ff'), dayBot: new THREE.Color('#e8f6ff'), nightTop: new THREE.Color('#050a1f'), nightBot: new THREE.Color('#1b2a5a'),
  dayFog: new THREE.Color('#dff1ff'), nightFog: new THREE.Color('#101b3d'), daySun: new THREE.Color('#fff3dc'), moon: new THREE.Color('#9fb6ff'),
  daySea: new THREE.Color('#3cc5f8'), nightSea: new THREE.Color('#123a6b') };
function applyMood(m) {
  skyU.top.value.lerpColors(C.dayTop, C.nightTop, m); skyU.bot.value.lerpColors(C.dayBot, C.nightBot, m);
  scene.fog.color.lerpColors(C.dayFog, C.nightFog, m);
  sun.color.lerpColors(C.daySun, C.moon, m); sun.intensity = THREE.MathUtils.lerp(2.6, 0.55, m);
  hemi.intensity = THREE.MathUtils.lerp(1.1, 0.28, m);
  scene.environmentIntensity = THREE.MathUtils.lerp(0.55, 0.12, m);
  sea.material.color.lerpColors(C.daySea, C.nightSea, m);
  stars.material.opacity = m;
  bloom.strength = THREE.MathUtils.lerp(0.12, 0.95, m);
  for (const mat of glowMats) { mat.emissive.copy(mat.userData.base); mat.emissiveIntensity = m * 2.2; }
  for (const c of clouds.children) for (const s of c.children) s.material.color.setScalar(THREE.MathUtils.lerp(1, 0.32, m));
}

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  const k = reduced ? 1 : 1 - Math.exp(-dt * 3.2);
  current.cam.lerp(desired.cam, k); current.tgt.lerp(desired.tgt, k);
  camera.position.copy(current.cam);
  if (!reduced) camera.position.x += Math.sin(t * 0.25) * 0.25, camera.position.y += Math.sin(t * 0.33) * 0.12;
  camera.lookAt(current.tgt);
  const target = night ? 1 : 0;
  if (Math.abs(nightMix - target) > 0.001) { nightMix += (target - nightMix) * Math.min(1, dt * 2.5); applyMood(nightMix); }
  if (!reduced) {
    for (const s of spinners) s.o.rotation.y += dt * s.s;
    for (const b of bobbers) b.o.position.y = b.y + Math.sin(t * 2 + b.ph) * 0.05;
    for (const c of clouds.children) { const a = Math.atan2(c.position.z, c.position.x) + dt * c.userData.speed, r = Math.hypot(c.position.x, c.position.z); c.position.x = Math.cos(a) * r; c.position.z = Math.sin(a) * r; }
  }
  composer.render();
  requestAnimationFrame(frame);
}

updateDesired();
current.cam.copy(desired.cam); current.tgt.copy(desired.tgt);
applyMood(0);
frame();
loadAll().catch((e) => { loadEl.textContent = 'Could not load the 3D island. The text still works.'; console.error(e); });

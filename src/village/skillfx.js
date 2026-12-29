// Skill objects come alive: small game-style effects laid over the baked skill models in the workshop garden
// (layout.SKILLS). The models themselves are merged into the world's buckets, so nothing here moves their parts;
// every effect is its own little mesh, placed from model-local positions measured on the SCULTA sources
// (sculta/skill-*.sculta: SCULTA x, y, z -> three x, z, -y, front +z; then the skill's x, y + 0.06, z and ry,
// exactly as world.js places the models).
//
//   always   status LEDs on the server rack (disk activity, switch ports), the dev board's heartbeat, the GNSS
//            rover's fix LED, the vault keypad and the database disk LEDs
//   servers  near: the rack LEDs ripple. active: a holo console above the rack (pods, nodes, a latency
//            sparkline) and pods flying from the rack onto the container boat, with a scheduler readout
//   delivery near: the gate lights breathe. active: packets run the belt stage by stage (build, test, scan,
//            deploy) with the stage lights turning green and a "deployed" pulse on the tick sign; the vault's
//            lock ring spins, locks and sends a "secrets sealed" pulse
//   origins  near: faster heartbeat, a slow ping on the ground. active: serial chatter on the board's TX/RX, a
//            serial-plotter screen (sine + sensor), the rover's laser sweep, GPS ping rings and a fix readout
//   apps     near: the disk LEDs chase. active: the laptop types code, then builds a UI wireframe; query packets
//            fly laptop -> database and back, disk rows light up and the monitor lists the result rows
//
// Draw calls: 1 idle (the LED instances), 2 near, at most 6 active (LEDs, glow boxes, rings, pods, 2 panels).
// Canvas textures 256x128, redrawn only while their group is shown and the panel is in front of the camera,
// 15/s on desktops, 8/s on phones. Reduced motion: steady "on" states, panels drawn once, nothing travels.
// update() allocates nothing; dispose() frees everything.

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const W = 256;
const H = 128;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
/** deterministic 0..1 hash of two numbers */
const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const pulse = (p, c, w) => {
  const d = (p - c) / w;
  return Math.exp(-d * d);
};

// ------------------------------------------------------------------ canvas text (constants only)
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const FONT = `600 12px ${MONO}`;
const FONT_S = `600 10px ${MONO}`;
const FONT_B = `700 15px ${MONO}`;
const C = {
  bg: 'rgba(7,13,28,0.84)',
  screen: '#0b1222',
  edge: 'rgba(110,205,255,0.95)',
  head: 'rgba(60,150,255,0.28)',
  text: '#d8e6ff',
  dim: '#6f84a8',
  cyan: '#5fd4ff',
  green: '#3ee08a',
  amber: '#ffb23e',
  pink: '#ff6fae',
  red: '#ff5a4a',
  grid: 'rgba(110,160,230,0.18)',
  box: 'rgba(120,170,255,0.55)',
  boxFill: 'rgba(80,140,255,0.16)',
  okFill: 'rgba(62,224,138,0.22)',
  runFill: 'rgba(255,178,62,0.22)',
  sweep: 'rgba(62,224,138,0.7)',
  sideBar: '#141c30',
  tabBar: '#18233c',
  white: '#ffffff',
};

const K8S_LINES = [
  ['$ kubectl get pods', C.cyan],
  ['NAME        READY  STATUS', C.dim],
  ['api-6d8f    1/1    Running', C.text],
  ['web-7c2b    1/1    Running', C.text],
  ['worker-9a1  1/1    Running', C.text],
  ['$ kubectl get nodes', C.cyan],
  ['node-1  Ready   cpu 34%', C.green],
  ['node-2  Ready   cpu 41%', C.green],
  ['$ uptime -> 99.98% (30d)', C.amber],
];
const SCHED_LINES = ['pod/api-1    -> node-1', 'pod/web-1    -> node-2', 'pod/worker-1 -> node-1', 'pod/cache-1  -> node-2'];
const STAGES = ['build', 'test', 'scan', 'deploy'];
const CODE = [
  ['export function Projects() {', C.pink],
  ["  const { data } = useQuery('/api/p')", C.cyan],
  ['  if (!data) return <Spinner />', C.amber],
  ['  return (', C.text],
  ['    <Grid cols={3}>', C.green],
  ['      {data.map((p) => (', C.cyan],
  ['        <Card key={p.id} {...p} />', C.green],
  ['      ))}', C.cyan],
  ['    </Grid>', C.green],
  ['  )', C.text],
  ['}', C.pink],
];
const DB_ROWS = [
  ' 1  sobatpart        live',
  ' 2  asapify-ews      live',
  ' 3  nalaryo          beta',
  ' 4  portfolio        live',
  ' 5  gis-maps         live',
  ' 6  homelab          live',
];
const NUM = Array.from({ length: 64 }, (_, i) => String(i));
const A0_STR = Array.from({ length: 32 }, (_, i) => `A0 ${String(Math.round(512 + 380 * Math.sin((i / 32) * TAU))).padStart(4)}`);
const DIST_STR = Array.from({ length: 32 }, (_, i) => `dist ${String(18 + ((i * 7) % 11)).padStart(2)}cm`);
const SIGMA_STR = ['σH 1.1cm σV 1.9cm', 'σH 1.2cm σV 2.0cm', 'σH 0.9cm σV 1.8cm', 'σH 1.0cm σV 2.1cm'];

const GROUPS = ['servers', 'delivery', 'origins', 'apps'];

/**
 * @param {object} o
 * @param {typeof import('three')} o.THREE
 * @param {import('three').Scene} o.scene
 * @param {{model:string, group:string, x:number, z:number, y?:number, ry?:number}[]} o.skills  layout.SKILLS (y = ground height)
 * @param {{bloom?:boolean, outlines?:boolean, lowRes?:boolean}} o.quality
 * @param {boolean} [o.reducedMotion]
 */
export function createSkillFx({ THREE, scene, skills, quality, reducedMotion } = {}) {
  if (!THREE || !scene || !Array.isArray(skills) || !skills.length) return null;
  const q = quality || {};
  if (q.lowRes && !q.outlines) return null; // lowest tier: the static models are enough
  const hi = Boolean(q.bloom);
  const rm = Boolean(reducedMotion);

  const S = {};
  for (const s of skills) if (s && typeof s.model === 'string' && Number.isFinite(s.x) && Number.isFinite(s.z)) S[s.model.replace(/^skill-/, '')] = s;
  const has = (k) => Boolean(S[k]);
  if (!Object.keys(S).length) return null;

  // ---------------------------------------------------------------- transforms
  const Y_AXIS = new THREE.Vector3(0, 1, 0);
  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const Z_FWD = new THREE.Vector3(0, 0, 1);
  const anchorQ = {};
  for (const k of Object.keys(S)) anchorQ[k] = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, S[k].ry || 0);
  /** model-local point (three axes, origin on the model's pad) -> world */
  const W3 = (k, lx, ly, lz) => {
    const s = S[k];
    const c = Math.cos(s.ry || 0);
    const sn = Math.sin(s.ry || 0);
    return new THREE.Vector3(s.x + lx * c + lz * sn, (Number.isFinite(s.y) ? s.y : 0) + 0.06 + ly, s.z - lx * sn + lz * c);
  };

  // scratch objects
  const tv = new THREE.Vector3();
  const tv2 = new THREE.Vector3();
  const tq = new THREE.Quaternion();
  const tq2 = new THREE.Quaternion();
  const ts = new THREE.Vector3();
  const tm = new THREE.Matrix4();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const camDir = new THREE.Vector3();
  const qUp = new THREE.Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2); // a ring lying on the ground

  const disposables = [];
  const meshes = [];
  const add = (m, order) => {
    m.renderOrder = order;
    m.castShadow = false;
    m.receiveShadow = false;
    scene.add(m);
    meshes.push(m);
    return m;
  };

  // ---------------------------------------------------------------- shared geometry
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(boxGeo);
  // a dashed ring (4 arcs, unit outer radius) flat in XY facing +z: a lock ring, a radar ping or a halo
  const ringGeo = new THREE.BufferGeometry();
  {
    const pos = [];
    const idx = [];
    const seg = 10;
    for (let a = 0; a < 4; a++) {
      const a0 = (a / 4) * TAU;
      const a1 = a0 + (TAU / 4) * 0.78;
      const base = pos.length / 3;
      for (let i = 0; i <= seg; i++) {
        const ang = a0 + ((a1 - a0) * i) / seg;
        pos.push(Math.cos(ang) * 0.88, Math.sin(ang) * 0.88, 0, Math.cos(ang), Math.sin(ang), 0);
      }
      for (let i = 0; i < seg; i++) {
        const v = base + i * 2;
        idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ringGeo.setIndex(idx);
  }
  disposables.push(ringGeo);

  // ---------------------------------------------------------------- LEDs (always: 1 draw call)
  const GREEN = [0.25, 1.0, 0.5];
  const AMBER = [1.0, 0.66, 0.15];
  const BLUE = [0.45, 0.72, 1.0];
  const RED = [1.0, 0.25, 0.18];
  const leds = [];
  const led = (k, kind, lx, ly, lz, sx, sy, sz, col, row = 0, col2 = 0) => {
    if (has(k)) leds.push({ k, kind, p: W3(k, lx, ly, lz), sx, sy, sz, col, row, cx: col2, i: leds.length });
  };
  // server rack: a 4 x 5 grid over the server bezels' LEDs (model LEDs' fronts at z 0.28), the blue column, switch ports
  const RACK_ROWS = [0.45, 0.56, 0.74, 0.85, 1.03];
  const RACK_AMBER = ['2,2', '3,0', '3,3', '3,4'];
  for (let r = 0; r < RACK_ROWS.length; r++)
    for (let c = 0; c < 4; c++) {
      const amber = RACK_AMBER.includes(`${c},${r}`);
      led('server-rack', amber ? 'rackAmber' : 'rack', 0.17 + c * 0.04, RACK_ROWS[r], 0.287, 0.034, 0.034, 0.01, amber ? AMBER : GREEN, r, c);
    }
  for (const z of [0.36, 0.56, 0.65, 0.85, 0.94]) led('server-rack', 'rackBlue', -0.29, z, 0.287, 0.016, 0.03, 0.01, BLUE);
  for (let i = 0; i < 8; i++) led('server-rack', 'port', -0.27 + i * 0.06, 1.166, 0.222, 0.016, 0.01, 0.01, GREEN, 0, i);
  led('server-rack', 'port', 0.27, 1.17, 0.222, 0.034, 0.034, 0.01, GREEN, 0, 8);
  // dev board: power (heartbeat), TX, RX, on top of the model's LEDs (tops at 0.155)
  led('microcontroller', 'mcuPower', -0.03, 0.16, -0.06, 0.044, 0.01, 0.034, GREEN);
  led('microcontroller', 'mcuTx', 0.03, 0.16, -0.06, 0.044, 0.01, 0.034, AMBER);
  led('microcontroller', 'mcuRx', 0.09, 0.16, -0.06, 0.044, 0.01, 0.034, RED);
  led('survey', 'gnss', 0.1, 1.465, -0.034, 0.034, 0.018, 0.01, GREEN); // the receiver's fix LED
  led('vault', 'keypad', 0.03, 0.685, 0.301, 0.104, 0.029, 0.01, GREEN);
  for (let d = 0; d < 3; d++) led('database', 'db', -0.186, 0.115 + d * 0.225, 0.21, 0.045, 0.036, 0.045, GREEN, d);

  let ledMesh = null;
  if (leds.length) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    disposables.push(mat);
    ledMesh = add(new THREE.InstancedMesh(boxGeo, mat, leds.length), 1);
    ledMesh.name = 'skillfx-leds';
    const col = new THREE.Color();
    for (const L of leds) {
      ts.set(L.sx, L.sy, L.sz);
      tm.compose(L.p, anchorQ[L.k], ts);
      ledMesh.setMatrixAt(L.i, tm);
      ledMesh.setColorAt(L.i, col.setRGB(L.col[0], L.col[1], L.col[2]));
    }
    ledMesh.instanceMatrix.needsUpdate = true;
    ledMesh.computeBoundingSphere();
  }

  // ---------------------------------------------------------------- glow boxes (packets, laser)
  const G_PIPE = 0; // 0..5 pipeline packets
  const G_LASER = 6; // 6 beam, 7 spot
  const G_QUERY = 8; // 8..11 query packets
  const G_N = 12;
  const nPipe = hi ? 6 : 3;
  const nQuery = hi ? 4 : 2;
  const white = new THREE.Color(1, 1, 1);
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false });
  disposables.push(glowMat);
  const glow = add(new THREE.InstancedMesh(boxGeo, glowMat, G_N), 2);
  glow.name = 'skillfx-glow';
  glow.frustumCulled = false;
  glow.setColorAt(0, white);

  // ---------------------------------------------------------------- rings
  const R_STAGE = 0; // 0..3 stage halos (build, test, scan, the deploy sign)
  const R_DEPLOY = 4;
  const R_LOCK = 5;
  const R_SEAL = 6;
  const R_PING = 7; // 7..9
  const R_DISK = 10; // 10..12
  const R_N = 13;
  const nPing = hi ? 3 : 2;
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  disposables.push(ringMat);
  const rings = add(new THREE.InstancedMesh(ringGeo, ringMat, R_N), 3);
  rings.name = 'skillfx-rings';
  rings.frustumCulled = false;
  rings.setColorAt(0, white);

  // ---------------------------------------------------------------- pods scheduled onto the container boat
  const podMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.1, emissive: new THREE.Color(0.04, 0.06, 0.1) });
  disposables.push(podMat);
  const pods = add(new THREE.InstancedMesh(boxGeo, podMat, 4), 1);
  pods.name = 'skillfx-pods';
  pods.frustumCulled = false;
  {
    const POD_COL = [0x2b63f0, 0x149c69, 0xf7b830, 0x7ab5ff];
    const col = new THREE.Color();
    for (let i = 0; i < 4; i++) pods.setColorAt(i, col.setHex(POD_COL[i]));
  }

  // ---------------------------------------------------------------- panels (canvas textures)
  const makeCanvas = () => {
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        return c;
      }
      if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(W, H);
    } catch {
      // no canvas: the effects run without panels
    }
    return null;
  };
  const makePanel = (name) => {
    const canvas = makeCanvas();
    const ctx = canvas?.getContext?.('2d');
    if (!ctx) return null;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide });
    const geo = new THREE.PlaneGeometry(1, 1);
    disposables.push(tex, mat, geo);
    const mesh = add(new THREE.Mesh(geo, mat), 4);
    mesh.name = name;
    mesh.visible = false;
    mesh.frustumCulled = false;
    ctx.font = FONT_S;
    const cw = ctx.measureText?.('M')?.width || 6;
    return { ctx, tex, mat, mesh, cw, acc: 1, drawn: false, spec: null };
  };
  const panelA = makePanel('skillfx-panel-a');
  const panelB = makePanel('skillfx-panel-b');

  // per group: what each panel shows and where (billboard above a model, or fixed onto a model's screen)
  const fixedQ = (k, axis, ang) => anchorQ[k].clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis, ang));
  const spec = (k, p, w, h, draw, qq) => (has(k) ? { p: p(), w, h, draw, q: qq ? qq() : null } : null);
  const PANELS = {
    servers: [
      spec('server-rack', () => W3('server-rack', 0, 1.95, 0.15), 1.15, 0.575, drawK8s),
      spec('containers', () => W3('containers', -0.1, 1.6, 0), 0.95, 0.475, drawSched),
    ],
    delivery: [
      spec('pipeline', () => W3('pipeline', -0.05, 1.55, 0.1), 1.15, 0.575, drawPipeline),
      spec('vault', () => W3('vault', -0.1, 1.6, 0.05), 0.95, 0.475, drawVault),
    ],
    origins: [
      spec('microcontroller', () => W3('microcontroller', 0, 1.05, 0), 1.0, 0.5, drawScope),
      spec('survey', () => W3('survey', 0.1, 2.05, -0.2), 0.95, 0.475, drawGnss),
    ],
    apps: [
      // on the laptop's screen (its lid leans back 14 degrees) and on the monitor (turned 22 degrees)
      spec('laptop', () => W3('laptop', -0.13, 0.7661, -0.3297), 0.84, 0.5, drawLaptop, () => fixedQ('laptop', X_AXIS, -14 * DEG)),
      spec('database', () => W3('database', 0.5165, 0.53, -0.0792), 0.54, 0.34, drawDbScreen, () => fixedQ('database', Y_AXIS, 22 * DEG)),
    ],
  };

  // ---------------------------------------------------------------- fixed points of the animations
  const P = {};
  if (has('server-rack') && has('containers')) {
    P.rackTop = W3('server-rack', 0, 1.5, 0);
    P.slots = [
      W3('containers', -0.21, 0.93, 0.1),
      W3('containers', -0.21, 0.93, -0.1),
      W3('containers', -0.21, 1.1, 0.1),
      W3('containers', -0.21, 1.1, -0.1),
    ];
  }
  if (has('pipeline')) {
    P.beltA = W3('pipeline', -0.78, 0.58, 0.12);
    P.beltB = W3('pipeline', 0.62, 0.58, 0.12);
    P.stage = [W3('pipeline', -0.85, 0.27, 0.29), W3('pipeline', -0.42, 0.79, 0.12), W3('pipeline', 0.05, 0.79, 0.12), W3('pipeline', 0.78, 0.76, 0.185)];
    P.stageR = [0.07, 0.085, 0.085, 0.2];
  }
  if (has('vault')) P.door = W3('vault', -0.44, 0.5, 0.372);
  if (has('survey')) {
    P.head = W3('survey', 0.1, 0.86, -0.2);
    P.mark = W3('survey', 0.1, 0.014, -0.2);
  }
  if (has('laptop') && has('database')) {
    P.qA = W3('laptop', -0.13, 1.06, -0.4);
    P.qB = W3('database', -0.34, 0.97, -0.06);
  }
  if (has('database')) P.disk = [0, 1, 2].map((d) => W3('database', -0.34, 0.16 + d * 0.225, -0.06));

  // ---------------------------------------------------------------- state
  const fade = { servers: 0, delivery: 0, origins: 0, apps: 0 };
  const nearF = { servers: 0, delivery: 0, origins: 0, apps: 0 };
  const t0 = { servers: 0, delivery: 0, origins: 0, apps: 0 };
  let nearG = null;
  let activeG = null;
  let restart = null;
  let shown = null; // the group whose panels are up
  let now = 0;
  let kGlow = 1;
  const diskHit = new Float64Array(3).fill(-99);
  const prevU = new Float64Array(G_N);
  let dbArrivals = 0;
  let ringUsed = false;
  let glowUsed = false;
  let disposed = false;

  const setRing = (i, p, quat, r, cr, cg, cb) => {
    ts.set(r, r, r);
    tm.compose(p, quat, ts);
    rings.setMatrixAt(i, tm);
    rings.instanceColor.setXYZ(i, cr, cg, cb);
    ringUsed = true;
  };
  const hideRing = (i) => rings.setMatrixAt(i, ZERO);
  const setGlow = (i, p, quat, sx, sy, sz, cr, cg, cb) => {
    ts.set(sx, sy, sz);
    tm.compose(p, quat, ts);
    glow.setMatrixAt(i, tm);
    glow.instanceColor.setXYZ(i, cr, cg, cb);
    glowUsed = true;
  };
  const hideGlow = (i) => glow.setMatrixAt(i, ZERO);
  /** a point on a hop from a to b with an arc of height h */
  const hop = (a, b, u, h, out) => {
    out.lerpVectors(a, b, u);
    out.y += h * 4 * u * (1 - u);
    return out;
  };
  const pipeStage = (tg) => (rm ? 4 : Math.min(4, Math.floor((tg % 10) / 1.7))); // 0..3 running, 4 deployed
  const vaultSealed = (tg) => rm || tg % 6 >= 2.2;
  const podsLanded = (tg) => {
    if (rm) return 4;
    const c = tg % 9;
    let n = 0;
    for (let i = 0; i < 4; i++) if (c >= i * 1.4 + 1.35 && c < 7.6) n++;
    return n;
  };

  // ---------------------------------------------------------------- LED patterns
  const ledLevel = (L, t) => {
    switch (L.kind) {
      case 'rack': {
        if (rm) return 1;
        const a = fade.servers;
        const idle = hash(L.i, Math.floor(t * (2 + (L.i % 5)))) > 0.35 ? 1 : 0.18;
        const busy = hash(L.i + 7, Math.floor(t * 12)) > 0.2 ? 1.15 : 0.5;
        const rip = Math.max(0, 1 - Math.abs(L.row - ((t * 5) % 8)) * 1.4) * Math.max(nearF.servers, a * 0.5);
        return idle * (1 - a) + busy * a + rip * 1.2;
      }
      case 'rackAmber': {
        if (rm) return 0.2;
        const a = fade.servers;
        const idle = hash(L.i, Math.floor(t * 1.3)) > 0.8 ? 1 : 0.15;
        const rip = Math.max(0, 1 - Math.abs(L.row - ((t * 5) % 8)) * 1.4) * nearF.servers;
        return idle * (1 - a) + a * (hash(L.i + 7, Math.floor(t * 12)) > 0.2 ? 1.15 : 0.5) + rip;
      }
      case 'rackBlue':
        return rm ? 0.8 : 0.55 + 0.35 * Math.sin(t * 1.5 + L.i);
      case 'port': {
        if (rm) return 0.8;
        const a = fade.servers;
        const idle = hash(L.i, Math.floor(t * 4)) > 0.45 ? 1 : 0.15;
        const chase = (Math.floor(t * 10) + L.cx) % 8 < 3 ? 1.2 : 0.2;
        return idle * (1 - a) + chase * a;
      }
      case 'mcuPower': {
        if (rm) return 1;
        const p = (t * (1 + nearF.origins * 0.6 + fade.origins * 1.4)) % 1;
        return 0.15 + Math.max(pulse(p, 0.1, 0.045), 0.7 * pulse(p, 0.28, 0.045)) * 1.1;
      }
      case 'mcuTx':
      case 'mcuRx': {
        const a = fade.origins;
        if (rm) return 0.2 + 0.8 * a;
        const idle = hash(L.i, Math.floor(t * 1.2)) > 0.85 ? 0.9 : 0.1;
        const chat = hash(L.i + 3, Math.floor(t * 18)) > 0.45 ? 1.2 : 0.15;
        return idle * (1 - a) + chat * a;
      }
      case 'gnss': {
        if (rm) return 1;
        const a = fade.origins;
        const p2 = (t * 2) % 1;
        const dbl = p2 < 0.12 || (p2 > 0.24 && p2 < 0.36) ? 1.2 : 0.15;
        return ((t % 1) < 0.3 ? 1 : 0.15) * (1 - a) + dbl * a;
      }
      case 'keypad': {
        if (rm) return 1;
        const a = fade.delivery;
        const n = nearF.delivery;
        const blink = (t * 2) % 1 < 0.5 ? 1 : 0.2;
        const seal = (t - t0.delivery) % 6 < 2.2 ? ((t * 5) % 1 < 0.5 ? 1.2 : 0.2) : 1.1;
        return (0.9 * (1 - n) + blink * n) * (1 - a) + seal * a;
      }
      case 'db': {
        if (rm) return 0.9;
        const a = fade.apps;
        const ch = Math.floor(t * (0.5 + nearF.apps * 2.5) * 3) % 3 === L.row ? 1 : 0.25;
        const hit = Math.exp(-(t - diskHit[L.row]) * 3) * 1.4;
        return ch * (1 - a) + (0.3 + hit) * a;
      }
      default:
        return 1;
    }
  };
  const ledColor = (L) => {
    if (L.kind === 'keypad' && fade.delivery > 0.01 && !rm && (now - t0.delivery) % 6 < 2.2) return AMBER;
    if (L.kind === 'rackAmber' && fade.servers > 0.5) return GREEN; // healthy while the cluster demo runs
    return L.col;
  };

  // ---------------------------------------------------------------- panel drawing (constants only, <= 15/s)
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
  function frame(Pn, title, color) {
    const { ctx } = Pn;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = C.bg;
    rr(ctx, 1.5, 1.5, W - 3, H - 3, 9);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = C.edge;
    ctx.stroke();
    ctx.fillStyle = C.head;
    ctx.fillRect(3, 3, W - 6, 17);
    ctx.font = FONT_S;
    ctx.fillStyle = color;
    ctx.fillText(title, 9, 15);
    ctx.fillStyle = C.red;
    ctx.fillRect(W - 36, 9, 5, 5);
    ctx.fillStyle = C.amber;
    ctx.fillRect(W - 27, 9, 5, 5);
    ctx.fillStyle = C.green;
    ctx.fillRect(W - 18, 9, 5, 5);
    ctx.font = FONT;
  }
  function tick(ctx, x, y, s, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, s * 0.22);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.5, y);
    ctx.lineTo(x - s * 0.15, y + s * 0.35);
    ctx.lineTo(x + s * 0.55, y - s * 0.4);
    ctx.stroke();
  }

  function drawK8s(Pn, tg) {
    const { ctx } = Pn;
    frame(Pn, 'homelab ~ cluster', C.cyan);
    const n = rm ? K8S_LINES.length : Math.min(K8S_LINES.length, Math.floor((tg % 9) / 0.55) + 1);
    const first = Math.max(0, n - 6);
    for (let i = first; i < n; i++) {
      ctx.fillStyle = K8S_LINES[i][1];
      ctx.fillText(K8S_LINES[i][0], 9, 34 + (i - first) * 13.5);
    }
    // latency sparkline
    ctx.font = FONT_S;
    ctx.fillStyle = C.dim;
    ctx.fillText('p99', 9, 121);
    ctx.strokeStyle = C.green;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const s = rm ? 0 : tg * 3;
    for (let i = 0; i < 34; i++) {
      const x = 34 + i * 5.5;
      const y = 124 - (0.5 + 0.28 * Math.sin(i * 0.55 + s) + 0.16 * Math.sin(i * 1.7 + s * 1.9)) * 16;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = C.green;
    ctx.fillText(NUM[38 + (Math.floor(tg * 2) % 9)], 222, 121);
    ctx.fillText('ms', 236, 121);
    ctx.font = FONT;
  }

  function drawSched(Pn, tg) {
    const { ctx } = Pn;
    frame(Pn, 'scheduler', C.amber);
    const n = podsLanded(tg);
    for (let i = 0; i < 4; i++) {
      const done = i < n;
      ctx.fillStyle = done ? C.text : C.dim;
      ctx.fillText(SCHED_LINES[i], 9, 38 + i * 16);
      if (done) tick(ctx, 238, 34 + i * 16, 9, C.green);
      else if (!rm && i === n) {
        ctx.fillStyle = C.amber;
        ctx.fillRect(232 + (Math.floor(tg * 6) % 3) * 5, 33 + i * 16, 3, 3);
      }
    }
    ctx.fillStyle = n === 4 ? C.green : C.dim;
    ctx.fillText('rollout', 9, 118);
    ctx.fillText(NUM[n], 70, 118);
    ctx.fillText('/4', 80, 118);
    ctx.fillStyle = C.grid;
    ctx.fillRect(110, 110, 136, 8);
    ctx.fillStyle = C.green;
    ctx.fillRect(110, 110, 34 * n, 8);
  }

  function drawPipeline(Pn, tg) {
    const { ctx } = Pn;
    frame(Pn, 'pipeline #142  main', C.cyan);
    const st = pipeStage(tg);
    ctx.font = FONT_S;
    for (let i = 0; i < 4; i++) {
      const x = 9 + i * 61;
      const done = i < st;
      const run = i === st;
      ctx.fillStyle = done ? C.okFill : run ? C.runFill : C.boxFill;
      ctx.fillRect(x, 30, 54, 34);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = done ? C.green : run ? C.amber : C.box;
      ctx.strokeRect(x, 30, 54, 34);
      ctx.fillStyle = done ? C.green : run ? C.amber : C.dim;
      ctx.fillText(STAGES[i], x + 5, 43);
      if (done) tick(ctx, x + 27, 54, 12, C.green);
      else if (run && !rm)
        for (let d = 0; d < 3; d++) {
          ctx.fillStyle = Math.floor(tg * 6) % 3 === d ? C.amber : C.dim;
          ctx.fillRect(x + 17 + d * 8, 52, 4, 4);
        }
      if (i < 3) {
        ctx.fillStyle = C.dim;
        ctx.fillRect(x + 54, 46, 7, 2);
      }
    }
    ctx.font = FONT;
    const prog = st >= 4 ? 1 : ((((tg % 10) / 1.7) % 1) + st) / 4;
    ctx.fillStyle = C.grid;
    ctx.fillRect(9, 74, 238, 6);
    ctx.fillStyle = st >= 4 ? C.green : C.amber;
    ctx.fillRect(9, 74, 238 * prog, 6);
    if (st >= 4) {
      tick(ctx, 22, 101, 16, C.green);
      ctx.font = FONT_B;
      ctx.fillStyle = C.green;
      ctx.fillText('deployed', 38, 106);
      ctx.font = FONT;
      ctx.fillStyle = C.dim;
      ctx.fillText('in 41s  v1.4.2', 132, 105);
    } else {
      ctx.fillStyle = C.dim;
      ctx.fillText('running', 9, 104);
      ctx.fillStyle = C.amber;
      ctx.fillText(STAGES[st], 72, 104);
    }
  }

  function drawVault(Pn, tg) {
    const { ctx } = Pn;
    frame(Pn, 'secrets', C.amber);
    const sealed = vaultSealed(tg);
    const col = sealed ? C.green : C.amber;
    ctx.strokeStyle = col;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(30, 58, 9, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.fillRect(17, 58, 26, 20);
    ctx.fillStyle = C.screen;
    ctx.fillRect(28, 64, 4, 8);
    ctx.font = FONT_B;
    ctx.fillStyle = col;
    ctx.fillText(sealed ? 'SEALED' : 'sealing', 58, 52);
    ctx.font = FONT;
    ctx.fillStyle = C.text;
    ctx.fillText('24 secrets  aes-256', 58, 70);
    ctx.fillStyle = C.dim;
    ctx.fillText('rotate 30d  audit on', 58, 86);
    ctx.fillText('policy  least-privilege', 9, 114);
    if (!sealed) {
      ctx.fillStyle = C.grid;
      ctx.fillRect(58, 94, 180, 4);
      ctx.fillStyle = C.amber;
      ctx.fillRect(58, 94, 180 * clamp01((tg % 6) / 2.2), 4);
    }
  }

  function drawScope(Pn, tg) {
    const { ctx } = Pn;
    frame(Pn, 'serial plotter  115200', C.cyan);
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      ctx.moveTo(9, 26 + i * 20);
      ctx.lineTo(247, 26 + i * 20);
    }
    for (let i = 0; i <= 8; i++) {
      ctx.moveTo(9 + i * 29.75, 26);
      ctx.lineTo(9 + i * 29.75, 106);
    }
    ctx.stroke();
    const s = rm ? 0 : tg * 4;
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.cyan;
    ctx.beginPath();
    for (let i = 0; i <= 60; i++) {
      const x = 9 + i * 3.97;
      const y = 62 - Math.sin(i * 0.21 + s) * 26;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const off = Math.floor(s * 4);
    for (let i = 0; i <= 60; i++) {
      const k = i + off;
      const y = 98 - (hash(k, 3) * 8 + (0.5 + 0.5 * Math.sin(k * 0.13)) * 10);
      if (i === 0) ctx.moveTo(9 + i * 3.97, y);
      else ctx.lineTo(9 + i * 3.97, y);
    }
    ctx.stroke();
    ctx.font = FONT_S;
    const j = rm ? 8 : Math.floor(tg * 8) % 32;
    ctx.fillStyle = C.cyan;
    ctx.fillText(A0_STR[j], 9, 120);
    ctx.fillStyle = C.amber;
    ctx.fillText(DIST_STR[j], 120, 120);
    ctx.font = FONT;
  }

  function drawGnss(Pn, tg) {
    const { ctx } = Pn;
    frame(Pn, 'gnss rover', C.green);
    const cx = 200;
    const cy = 72;
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, TAU);
    ctx.moveTo(cx + 21, cy);
    ctx.arc(cx, cy, 21, 0, TAU);
    ctx.moveTo(cx - 42, cy);
    ctx.lineTo(cx + 42, cy);
    ctx.moveTo(cx, cy - 42);
    ctx.lineTo(cx, cy + 42);
    ctx.stroke();
    const rot = rm ? 0 : tg * 0.15;
    for (let i = 0; i < 9; i++) {
      const a = i * 2.39 + rot;
      const r = 10 + ((i * 13) % 30);
      ctx.fillStyle = i % 3 === 0 ? C.amber : C.green;
      ctx.fillRect(cx + Math.cos(a) * r - 2.5, cy + Math.sin(a) * r - 2.5, 5, 5);
    }
    if (!rm) {
      const sw = tg * 2.2;
      ctx.strokeStyle = C.sweep;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sw) * 42, cy + Math.sin(sw) * 42);
      ctx.stroke();
    }
    ctx.fillStyle = C.dim;
    ctx.fillText('fix', 9, 40);
    ctx.font = FONT_B;
    ctx.fillStyle = C.green;
    ctx.fillText('RTK FIXED', 38, 41);
    ctx.font = FONT;
    ctx.fillStyle = C.text;
    ctx.fillText('sats 14', 9, 62);
    ctx.fillText('hdop 0.7', 74, 62);
    ctx.font = FONT_S;
    ctx.fillStyle = C.cyan;
    ctx.fillText(SIGMA_STR[rm ? 0 : Math.floor(tg * 0.8) % 4], 9, 82);
    ctx.fillStyle = C.dim;
    ctx.fillText('stake out pt 07->08', 9, 100);
    ctx.fillText('d 12.84 m az 214.6', 9, 114);
    ctx.font = FONT;
  }

  function drawLaptop(Pn, tg) {
    const { ctx, cw } = Pn;
    ctx.fillStyle = C.screen;
    ctx.fillRect(0, 0, W, H);
    const c = rm ? 99 : tg % 10;
    if (c < 6.2) {
      // the editor: code typed character by character
      ctx.fillStyle = C.sideBar;
      ctx.fillRect(0, 0, 26, H);
      ctx.fillStyle = C.tabBar;
      ctx.fillRect(26, 0, W - 26, 9);
      ctx.fillStyle = C.cyan;
      ctx.fillRect(30, 2, 40, 5);
      ctx.font = FONT_S;
      let left = Math.floor(c * 48); // about 5 s to type it all, then a beat before the UI
      for (let i = 0; i < CODE.length && left > 0; i++) {
        const y = 20 + i * 10.2;
        ctx.fillStyle = C.dim;
        ctx.fillText(NUM[i + 1], 5, y);
        const line = CODE[i][0];
        ctx.fillStyle = CODE[i][1];
        ctx.fillText(line, 30, y);
        if (left < line.length) {
          ctx.fillStyle = C.screen;
          ctx.fillRect(30 + left * cw, y - 9, W, 11);
          if (Math.floor(tg * 3) % 2 === 0) {
            ctx.fillStyle = C.white;
            ctx.fillRect(30 + left * cw, y - 8, 1.5, 9);
          }
        }
        left -= line.length + 4;
      }
      ctx.font = FONT;
      return;
    }
    // then the UI it builds: a wireframe page appearing element by element
    const k = rm ? 9 : Math.floor((c - 6.2) / 0.32);
    ctx.lineWidth = 1.5;
    ctx.fillStyle = C.boxFill;
    ctx.fillRect(8, 8, 240, 14);
    ctx.strokeStyle = C.box;
    ctx.strokeRect(8, 8, 240, 14);
    ctx.fillStyle = C.cyan;
    ctx.fillRect(13, 13, 30, 4);
    for (let i = 0; i < 3 && k >= 1 + i; i++) {
      const x = 8 + i * 82;
      ctx.fillStyle = C.boxFill;
      ctx.fillRect(x, 30, 76, 56);
      ctx.strokeStyle = C.box;
      ctx.strokeRect(x, 30, 76, 56);
      ctx.fillStyle = i === 1 ? C.green : i === 2 ? C.amber : C.pink;
      ctx.fillRect(x + 6, 36, 64, 22);
      ctx.fillStyle = C.dim;
      ctx.fillRect(x + 6, 64, 50, 4);
      ctx.fillRect(x + 6, 72, 34, 4);
    }
    if (k >= 4) {
      ctx.fillStyle = C.cyan;
      rr(ctx, 8, 96, 64, 18, 5);
      ctx.fill();
      ctx.fillStyle = C.screen;
      ctx.font = FONT_S;
      ctx.fillText('Deploy', 22, 109);
      ctx.font = FONT;
    }
    if (k >= 5) {
      ctx.strokeStyle = C.green;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const x = 90 + i * 14;
        const y = 112 - (6 + 8 * Math.abs(Math.sin(i * 0.9)) + i * 0.6);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  function drawDbScreen(Pn, tg) {
    const { ctx } = Pn;
    ctx.fillStyle = C.screen;
    ctx.fillRect(0, 0, W, H);
    ctx.font = FONT;
    ctx.fillStyle = C.cyan;
    ctx.fillText('SELECT id, name, state', 6, 15);
    ctx.fillText('FROM projects;', 6, 29);
    ctx.fillStyle = C.grid;
    ctx.fillRect(6, 34, 244, 1);
    const hl = rm ? -1 : dbArrivals % DB_ROWS.length;
    const n = rm ? DB_ROWS.length : Math.min(DB_ROWS.length, Math.floor((tg % 10) / 0.6) + 1);
    for (let i = 0; i < n; i++) {
      const y = 48 + i * 12.5;
      if (i === hl) {
        ctx.fillStyle = C.okFill;
        ctx.fillRect(4, y - 10, 248, 12.5);
      }
      ctx.fillStyle = i === hl ? C.green : C.text;
      ctx.fillText(DB_ROWS[i], 6, y);
    }
    ctx.font = FONT_S;
    ctx.fillStyle = C.dim;
    ctx.fillText(NUM[n], 6, 124);
    ctx.fillText('rows  2.4 ms', 22, 124);
    ctx.font = FONT;
  }

  // ---------------------------------------------------------------- panels on/off
  const placePanel = (Pn, sp) => {
    Pn.spec = sp || null;
    Pn.drawn = false;
    Pn.acc = 1;
    Pn.mesh.visible = false;
    if (!sp) return;
    Pn.mesh.position.copy(sp.p);
    Pn.mesh.scale.set(sp.w, sp.h, 1);
    if (sp.q) Pn.mesh.quaternion.copy(sp.q);
  };
  const showPanels = (g) => {
    shown = g;
    const list = g ? PANELS[g] : null;
    if (panelA) placePanel(panelA, list?.[0]);
    if (panelB) placePanel(panelB, list?.[1]);
  };
  const updatePanel = (Pn, dt, t, camera, a) => {
    if (!Pn || !Pn.spec) return;
    const sp = Pn.spec;
    Pn.mesh.visible = a > 0.01;
    if (!Pn.mesh.visible) return;
    Pn.mat.opacity = a * (sp.q ? 1 : 0.94);
    Pn.mat.color.setScalar(sp.q ? 1 : Math.min(1.35, 0.95 + (kGlow - 1) * 0.5));
    if (!sp.q && camera) {
      Pn.mesh.quaternion.copy(camera.quaternion); // billboard
      Pn.mesh.position.copy(sp.p);
      if (!rm) Pn.mesh.position.y += Math.sin(t * 1.4 + sp.p.x) * 0.02;
    }
    // redraw only while in front of the camera and near enough to read
    let seen = true;
    if (camera) {
      camera.getWorldDirection(camDir);
      tv.subVectors(Pn.mesh.position, camera.position);
      seen = tv.dot(camDir) > 0 && tv.lengthSq() < 900;
    }
    Pn.acc += dt;
    if (rm ? !Pn.drawn : seen && Pn.acc >= (hi ? 1 / 15 : 1 / 8)) {
      Pn.acc = 0;
      Pn.drawn = true;
      sp.draw(Pn, t - t0[shown]);
      Pn.tex.needsUpdate = true;
    }
  };

  // ---------------------------------------------------------------- per-group world effects
  function fxServers(t, a) {
    if (!P.slots || a <= 0.001) {
      pods.visible = false;
      return;
    }
    pods.visible = true;
    const qa = anchorQ.containers;
    const c = rm ? 5 : (t - t0.servers) % 9;
    for (let i = 0; i < 4; i++) {
      const l0 = i * 1.4;
      let sc = a;
      if (rm) tv.copy(P.slots[i]);
      else if (c < l0) sc = 0;
      else if (c < l0 + 1.1) {
        // flying over from the rack, small
        const u = (c - l0) / 1.1;
        tv2.copy(P.slots[i]);
        tv2.y += 0.35;
        hop(P.rackTop, tv2, smooth(u), 0.8, tv);
        sc *= 0.45 + 0.2 * u;
      } else if (c < l0 + 1.35) {
        const u = (c - l0 - 1.1) / 0.25;
        tv.copy(P.slots[i]);
        tv.y += 0.35 * (1 - u * u);
        sc *= 0.65 + 0.35 * u;
      } else {
        tv.copy(P.slots[i]);
        if (c > 7.6) sc *= 1 - smooth((c - 7.6) / 0.5); // rolled out; the next rollout starts at 9 s
      }
      if (sc <= 0.001) pods.setMatrixAt(i, ZERO);
      else {
        ts.set(0.38 * sc, 0.16 * sc, 0.18 * sc);
        tm.compose(tv, qa, ts);
        pods.setMatrixAt(i, tm);
      }
    }
    podMat.emissiveIntensity = 1 + (kGlow - 1) * 2;
    pods.instanceMatrix.needsUpdate = true;
  }

  function fxDelivery(t, a, n) {
    const tg = t - t0.delivery;
    if (P.stage) {
      const st = pipeStage(tg);
      const cyc = tg % 10;
      const qa = anchorQ.pipeline;
      for (let i = 0; i < 4; i++) {
        let r = 0;
        let g = 0;
        let b = 0;
        if (a > 0.001) {
          if (i < st) {
            r = 0.25 * a;
            g = a;
            b = 0.45 * a;
          } else if (i === st) {
            const bl = rm ? a : a * (0.55 + 0.45 * Math.sin(t * 9));
            r = bl;
            g = 0.62 * bl;
            b = 0.12 * bl;
          } else r = g = b = 0.12 * a;
        }
        if (n > 0.001 && (i === 1 || i === 2)) {
          const br = n * (1 - a) * (rm ? 0.4 : 0.3 + 0.25 * Math.sin(t * 2.2 + i));
          r += br;
          g += br * 0.66;
          b += br * 0.15;
        }
        if (r + g + b < 0.003) hideRing(R_STAGE + i);
        else setRing(R_STAGE + i, P.stage[i], qa, P.stageR[i], r * kGlow, g * kGlow, b * kGlow);
      }
      if (a > 0.001 && st >= 4) {
        // deployed: pulses from the tick sign
        const u = rm ? 0.4 : (cyc - 6.8) % 1;
        const f = (1 - u) * (1 - u) * a * kGlow;
        setRing(R_DEPLOY, P.stage[3], qa, 0.2 + u * 0.3, 0.25 * f, f, 0.45 * f);
      } else hideRing(R_DEPLOY);
      // packets riding the belt through the gates
      for (let i = 0; i < 6; i++) {
        const u = cyc / 6.8 - i * 0.055;
        if (i >= nPipe || a <= 0.001 || rm || st >= 4 || u < 0 || u > 1) {
          hideGlow(G_PIPE + i);
          continue;
        }
        tv.lerpVectors(P.beltA, P.beltB, u);
        tv.y += Math.sin(t * 6 + i) * 0.008;
        const s = 0.055 * (1 - i * 0.08) * a;
        const passed = Math.min(3, Math.floor(u * 4)) < st;
        setGlow(G_PIPE + i, tv, qa, s, s, s, (passed ? 0.3 : 0.45) * kGlow, (passed ? 1.0 : 0.8) * kGlow, (passed ? 0.5 : 1.0) * kGlow);
      }
    }
    if (P.door) {
      if (a > 0.001) {
        const vc = tg % 6;
        const qv = anchorQ.vault;
        // lock ring: spins fast, slows, locks at 2.2 s, then a seal pulse
        const u = clamp01(vc / 2.2);
        tq.setFromAxisAngle(Z_FWD, rm ? 0 : (u - u * u * 0.5) * 12);
        tq2.copy(qv).multiply(tq);
        const sealed = vaultSealed(tg);
        const k = a * kGlow;
        setRing(R_LOCK, P.door, tq2, 0.27, (sealed ? 0.3 : 1.0) * k, (sealed ? 1.0 : 0.66) * k, (sealed ? 0.6 : 0.15) * k);
        const su = rm ? 0.5 : clamp01((vc - 2.2) / 1.2);
        const f = sealed ? (1 - su) * (1 - su) * k : 0;
        if (f > 0.003) setRing(R_SEAL, P.door, qv, 0.3 + su * 0.5, 0.3 * f, 0.95 * f, f);
        else hideRing(R_SEAL);
      } else {
        hideRing(R_LOCK);
        hideRing(R_SEAL);
      }
    }
  }

  function fxOrigins(t, a, n) {
    if (!P.mark) return;
    const tg = t - t0.origins;
    // GPS ping rings from the survey mark
    for (let i = 0; i < 3; i++) {
      let f = 0;
      let u = 0;
      if (a > 0.001 && i < nPing) {
        u = rm ? 0.35 + i * 0.25 : (tg / 2.7 + i / nPing) % 1;
        f = (1 - u) * (1 - u) * a;
      } else if (n > 0.001 && i === 0 && !rm) {
        u = (t / 3.5) % 1;
        f = (1 - u) * (1 - u) * n * 0.6;
      }
      if (f > 0.003) {
        const k = f * kGlow;
        setRing(R_PING + i, P.mark, qUp, 0.08 + u * 0.88, 0.3 * k, 0.85 * k, k);
      } else hideRing(R_PING + i);
    }
    // laser sweep: from the tripod head down to a spot circling the mark
    if (a > 0.001) {
      const ang = rm ? 0.8 : tg * 2.6;
      tv2.set(P.mark.x + Math.cos(ang) * 0.88, P.mark.y, P.mark.z + Math.sin(ang) * 0.88);
      tv.subVectors(tv2, P.head);
      const len = tv.length();
      tv.multiplyScalar(1 / len);
      tq.setFromUnitVectors(Z_FWD, tv);
      tv.addVectors(P.head, tv2).multiplyScalar(0.5);
      const k = a * kGlow;
      setGlow(G_LASER, tv, tq, 0.01, 0.01, len, k, 0.3 * k, 0.25 * k);
      setGlow(G_LASER + 1, tv2, qUp, 0.05, 0.05, 0.01, k, 0.35 * k, 0.3 * k);
    } else {
      hideGlow(G_LASER);
      hideGlow(G_LASER + 1);
    }
  }

  function fxApps(t, a, n) {
    // disk halos: flash when a query lands, breathe faintly when near
    if (P.disk)
      for (let d = 0; d < 3; d++) {
        const hit = a > 0.001 ? Math.exp(-(t - diskHit[d]) * 3) * a : 0;
        const br = rm ? 0.25 * a : hit + n * (1 - a) * 0.12 * (0.5 + 0.5 * Math.sin(t * 2 + d));
        if (br > 0.004) {
          const k = br * kGlow;
          setRing(R_DISK + d, P.disk[d], qUp, 0.35, 0.3 * k, 0.95 * k, 0.55 * k);
        } else hideRing(R_DISK + d);
      }
    if (!P.qA) return;
    const tg = t - t0.apps;
    for (let i = 0; i < 4; i++) {
      if (i >= nQuery || a <= 0.001 || rm) {
        hideGlow(G_QUERY + i);
        prevU[G_QUERY + i] = 0;
        continue;
      }
      const u = ((tg + i * 0.6) % 2.4) / 1.6;
      const back = i % 2 === 1; // odd packets are the responses flying back
      if (!back && prevU[G_QUERY + i] < 1 && u >= 1) {
        // a query landed: light the next disk row
        diskHit[dbArrivals % 3] = t;
        dbArrivals = (dbArrivals + 1) % 600;
      }
      prevU[G_QUERY + i] = u;
      if (u > 1) {
        hideGlow(G_QUERY + i);
        continue;
      }
      if (back) hop(P.qB, P.qA, u, 0.55, tv);
      else hop(P.qA, P.qB, u, 0.75, tv);
      const s = 0.06 * a;
      tq.setFromAxisAngle(Y_AXIS, t * 3 + i);
      if (back) setGlow(G_QUERY + i, tv, tq, s, s, s, 0.3 * kGlow, kGlow, 0.5 * kGlow);
      else setGlow(G_QUERY + i, tv, tq, s, s, s, 0.4 * kGlow, 0.65 * kGlow, kGlow);
    }
  }

  // ---------------------------------------------------------------- start hidden
  for (let i = 0; i < R_N; i++) rings.setMatrixAt(i, ZERO);
  for (let i = 0; i < G_N; i++) glow.setMatrixAt(i, ZERO);
  for (let i = 0; i < 4; i++) pods.setMatrixAt(i, ZERO);
  rings.visible = false;
  glow.visible = false;
  pods.visible = false;

  return {
    /** the player is close to a group (null: none) */
    near(group) {
      nearG = group && fade[group] !== undefined ? group : null;
    },
    /** the visitor opened that group's read view */
    activate(group) {
      if (fade[group] === undefined) return;
      if (activeG !== group) restart = group;
      activeG = group;
    },
    deactivate() {
      activeG = null;
    },
    update(dt, t, camera, _player, night) {
      if (disposed) return;
      dt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0;
      now = Number.isFinite(t) ? t : now + dt;
      t = now;
      if (restart) {
        t0[restart] = t;
        restart = null;
      }
      kGlow = 1 + clamp01(Number.isFinite(night) ? night : 0) * (hi ? 0.9 : 0.45);
      const rate = rm ? 1e4 : 4;
      const nRate = rm ? 1e4 : 2.5;
      for (let i = 0; i < GROUPS.length; i++) {
        const g = GROUPS[i];
        const ta = g === activeG ? 1 : 0;
        const tn = g === nearG ? 1 : 0;
        fade[g] += Math.max(-dt * rate, Math.min(dt * rate, ta - fade[g]));
        nearF[g] += Math.max(-dt * nRate, Math.min(dt * nRate, tn - nearF[g]));
      }
      // the panels follow the active group (the previous ones fade out first)
      if (activeG && shown !== activeG && (!shown || fade[shown] < 0.02)) showPanels(activeG);
      if (shown) {
        updatePanel(panelA, dt, t, camera, fade[shown]);
        updatePanel(panelB, dt, t, camera, fade[shown]);
        if (fade[shown] < 0.005 && shown !== activeG) showPanels(null);
      }
      if (ledMesh) {
        const arr = ledMesh.instanceColor.array;
        for (let i = 0; i < leds.length; i++) {
          const L = leds[i];
          const v = ledLevel(L, t);
          const col = ledColor(L);
          const k = Math.max(0.12, v) * (v > 0.5 ? kGlow : 1);
          arr[i * 3] = col[0] * k;
          arr[i * 3 + 1] = col[1] * k;
          arr[i * 3 + 2] = col[2] * k;
        }
        ledMesh.instanceColor.needsUpdate = true;
      }
      ringUsed = false;
      glowUsed = false;
      fxServers(t, fade.servers);
      fxDelivery(t, fade.delivery, nearF.delivery);
      fxOrigins(t, fade.origins, nearF.origins);
      fxApps(t, fade.apps, nearF.apps);
      rings.visible = ringUsed;
      glow.visible = glowUsed;
      if (ringUsed) {
        rings.instanceMatrix.needsUpdate = true;
        rings.instanceColor.needsUpdate = true;
      }
      if (glowUsed) {
        glow.instanceMatrix.needsUpdate = true;
        glow.instanceColor.needsUpdate = true;
      }
    },
    /** meshes that draw this frame (for budgets and tests) */
    drawCalls() {
      let n = 0;
      for (const m of meshes) if (m.visible) n++;
      return n;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) {
        scene.remove(m);
        m.dispose?.();
      }
      meshes.length = 0;
      for (const d of disposables) d.dispose?.();
      disposables.length = 0;
    },
  };
}

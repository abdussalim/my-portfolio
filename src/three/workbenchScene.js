import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const CAMERA_DEFAULT_POS = new THREE.Vector3(5.65, 4.35, 6.05);
const CAMERA_DEFAULT_TARGET = new THREE.Vector3(0, 0.46, 0.06);

const STATION_CAMERA_TARGETS = {
  rack: new THREE.Vector3(-1.05, 0.72, -0.65),
  desk: new THREE.Vector3(0.55, 0.65, -0.42),
  iot: new THREE.Vector3(0.95, 0.35, 0.85),
  topo: new THREE.Vector3(-0.98, 0.36, 0.85),
};

const DAY_BG = new THREE.Color('#E3E8EE');
const NIGHT_BG = new THREE.Color('#131922');

function createTerminalScreenTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const lines = [
    '$ deploy --env=prod edunusa-core',
    '  [ok] docker buildx 0.42s',
    '  [ok] traefik tls cert valid',
    '  [ok] vault secrets synced',
    '  [ok] healthcheck 200 OK (18ms)',
    '  [ok] 7/7 apps steady · 5000+ users',
    '$ ci/cd templates: 133/152 commits',
  ];

  const draw = (time) => {
    ctx.fillStyle = '#0D131D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top bar
    ctx.fillStyle = '#182232';
    ctx.fillRect(0, 0, canvas.width, 34);
    ['#EF4444', '#F59E0B', '#22C55E'].forEach((c, idx) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(20 + idx * 18, 17, 5, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 13px monospace';
    ctx.fillText('sre-ops@instrumeta | prod', 82, 21);

    // Log lines
    ctx.font = '500 15px monospace';
    lines.forEach((line, i) => {
      const y = 66 + i * 27;
      if (line.startsWith('$')) {
        ctx.fillStyle = '#60A5FA';
      } else if (line.includes('[ok]')) {
        ctx.fillStyle = '#34D399';
      } else {
        ctx.fillStyle = '#CBD5E1';
      }
      ctx.fillText(line, 18, y);
    });

    // Live throughput bars at bottom
    const barCount = 18;
    const baseY = 296;
    for (let i = 0; i < barCount; i += 1) {
      const wave = 0.45 + 0.45 * Math.sin(time * 2.4 + i * 0.55);
      const h = 10 + wave * 28;
      ctx.fillStyle = i % 5 === 0 ? '#F59E0B' : '#2563EB';
      ctx.fillRect(18 + i * 26, baseY - h, 16, h);
    }

    // Blinking cursor
    if (Math.floor(time * 2.5) % 2 === 0) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(284, 215, 9, 16);
    }

    texture.needsUpdate = true;
  };

  draw(0);
  return { texture, update: draw };
}

function createTelemetryScreenTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const draw = (time) => {
    ctx.fillStyle = '#0F1622';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#64748B';
    ctx.font = '600 13px monospace';
    ctx.fillText('CLUSTER TELEMETRY', 18, 30);

    ctx.fillStyle = '#22C55E';
    ctx.font = '700 26px monospace';
    ctx.fillText('99.98%', 18, 66);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 12px monospace';
    ctx.fillText('UPTIME · 7 EDU APPS', 18, 86);

    // Subtle grid
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    for (let y = 112; y <= 232; y += 30) {
      ctx.beginPath();
      ctx.moveTo(18, y);
      ctx.lineTo(238, y);
      ctx.stroke();
    }

    // Live waveform
    ctx.strokeStyle = '#38BDF8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= 220; x += 6) {
      const y =
        172 +
        Math.sin(x * 0.055 + time * 2.2) * 20 +
        Math.cos(x * 0.12 - time * 1.4) * 9;
      if (x === 0) ctx.moveTo(18 + x, y);
      else ctx.lineTo(18 + x, y);
    }
    ctx.stroke();

    // Node blocks
    const labels = ['PVE-01', 'K8S-01', 'DB-PG', 'VAULT'];
    labels.forEach((lbl, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const bx = 18 + col * 114;
      const by = 258 + row * 54;
      ctx.fillStyle = '#182334';
      ctx.fillRect(bx, by, 102, 42);
      ctx.fillStyle = i === 3 ? '#F59E0B' : '#22C55E';
      ctx.beginPath();
      ctx.arc(bx + 14, by + 21, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '600 13px monospace';
      ctx.fillText(lbl, bx + 26, by + 25);
    });

    texture.needsUpdate = true;
  };

  draw(0);
  return { texture, update: draw };
}

function createPlinthGridTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#CFD7E0';
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(17, 22, 29, 0.075)';
  ctx.lineWidth = 1;
  const step = 32;
  for (let i = 0; i <= 512; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Subtle corner crosshairs
  ctx.strokeStyle = 'rgba(29, 78, 216, 0.35)';
  ctx.lineWidth = 2;
  [
    [32, 32],
    [480, 32],
    [32, 480],
    [480, 480],
  ].forEach(([cx, cy]) => {
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy);
    ctx.lineTo(cx + 10, cy);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 10);
    ctx.stroke();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createOscilloscopeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const draw = (time) => {
    ctx.fillStyle = '#0A1914';
    ctx.fillRect(0, 0, 160, 96);

    ctx.strokeStyle = '#164E3B';
    ctx.lineWidth = 1;
    for (let x = 20; x < 160; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 96);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, 48);
    ctx.lineTo(160, 48);
    ctx.stroke();

    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let x = 0; x <= 160; x += 4) {
      const y = 48 + Math.sin(x * 0.09 + time * 4.2) * 24;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    texture.needsUpdate = true;
  };

  draw(0);
  return { texture, update: draw };
}

function enableShadows(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

function tagInteractive(group, id) {
  group.userData.interactiveId = id;
  group.traverse((child) => {
    if (child.isMesh) {
      child.userData.interactiveId = id;
    }
  });
}

function createHoverPlate(width, depth) {
  const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(width, 0.02, depth));
  const mat = new THREE.LineBasicMaterial({
    color: 0x1d4ed8,
    transparent: true,
    opacity: 0,
  });
  const plate = new THREE.LineSegments(geo, mat);
  plate.position.y = 0.015;
  return plate;
}

export function initWorkbenchScene(container, options = {}) {
  const {
    onHoverChange = () => {},
    onSelectStation = () => {},
    onModeChange = () => {},
    quality = { maxPixelRatio: 2, shadows: true, antialias: true },
  } = options;

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: quality.antialias,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch {
    return null;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio));
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = DAY_BG.clone();

  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 60);
  camera.position.copy(CAMERA_DEFAULT_POS);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.enablePan = false;
  controls.minDistance = 5.6;
  controls.maxDistance = 11.2;
  controls.minPolarAngle = 0.56;
  controls.maxPolarAngle = 1.24;
  controls.minAzimuthAngle = -0.35;
  controls.maxAzimuthAngle = 1.48;
  controls.target.copy(CAMERA_DEFAULT_TARGET);

  // Lighting rig
  const hemiLight = new THREE.HemisphereLight(0xeef5ff, 0x9aa6b5, 1.15);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfffdf8, 2.15);
  keyLight.position.set(5.8, 9.2, 5.2);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 22;
  const d = 4.2;
  keyLight.shadow.camera.left = -d;
  keyLight.shadow.camera.right = d;
  keyLight.shadow.camera.top = d;
  keyLight.shadow.camera.bottom = -d;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.52);
  rimLight.position.set(-6.5, 4.2, -5.5);
  scene.add(rimLight);

  // Desk lamp warm light (turns up in Ops Night mode)
  const lampLight = new THREE.PointLight(0xffb454, 0.2, 6.2, 1.5);
  lampLight.position.set(1.25, 1.68, -0.78);
  lampLight.castShadow = false;
  scene.add(lampLight);

  // Materials library
  const matGraphite = new THREE.MeshStandardMaterial({
    color: 0x222933,
    roughness: 0.52,
    metalness: 0.32,
  });
  const matDarkMetal = new THREE.MeshStandardMaterial({
    color: 0x161b22,
    roughness: 0.42,
    metalness: 0.55,
  });
  const matSteel = new THREE.MeshStandardMaterial({
    color: 0x9aa6b2,
    roughness: 0.35,
    metalness: 0.65,
  });
  const matWalnut = new THREE.MeshStandardMaterial({
    color: 0x7b5438,
    roughness: 0.68,
    metalness: 0.06,
  });
  const matCobalt = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.38,
    metalness: 0.25,
  });
  const matAmber = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    roughness: 0.35,
    metalness: 0.25,
  });
  const matPcb = new THREE.MeshStandardMaterial({
    color: 0x14533c,
    roughness: 0.55,
    metalness: 0.15,
  });
  const matBrass = new THREE.MeshStandardMaterial({
    color: 0xd6a13b,
    roughness: 0.3,
    metalness: 0.78,
  });

  // Root diorama group
  const root = new THREE.Group();
  scene.add(root);

  // Ground shadow receiver plane
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.ShadowMaterial({ opacity: 0.14 })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.34;
  shadowPlane.receiveShadow = true;
  root.add(shadowPlane);

  // Architectural Machined Plinth
  const plinthGroup = new THREE.Group();
  const gridTex = createPlinthGridTexture();
  const plinthTop = new THREE.Mesh(
    new THREE.BoxGeometry(4.5, 0.18, 3.6),
    [
      new THREE.MeshStandardMaterial({ color: 0xb7c2ce, roughness: 0.75 }),
      new THREE.MeshStandardMaterial({ color: 0xb7c2ce, roughness: 0.75 }),
      new THREE.MeshStandardMaterial({ map: gridTex, roughness: 0.72, metalness: 0.05 }),
      new THREE.MeshStandardMaterial({ color: 0x9aa6b5, roughness: 0.8 }),
      new THREE.MeshStandardMaterial({ color: 0xb7c2ce, roughness: 0.75 }),
      new THREE.MeshStandardMaterial({ color: 0xb7c2ce, roughness: 0.75 }),
    ]
  );
  plinthTop.position.y = -0.09;
  plinthGroup.add(plinthTop);

  // Anodized cobalt under-trim band
  const plinthTrim = new THREE.Mesh(
    new THREE.BoxGeometry(4.36, 0.08, 3.46),
    matGraphite
  );
  plinthTrim.position.y = -0.22;
  plinthGroup.add(plinthTrim);

  // Thin cobalt edge strip on front of plinth
  const cobaltStrip = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.028, 0.03),
    matCobalt
  );
  cobaltStrip.position.set(-1.55, -0.09, 1.805);
  plinthGroup.add(cobaltStrip);

  // 4 Industrial Rubber Feet
  [
    [-1.95, -0.3, -1.5],
    [1.95, -0.3, -1.5],
    [-1.95, -0.3, 1.5],
    [1.95, -0.3, 1.5],
  ].forEach(([fx, fy, fz]) => {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.09, 16), matDarkMetal);
    foot.position.set(fx, fy, fz);
    plinthGroup.add(foot);
  });

  enableShadows(plinthGroup);
  root.add(plinthGroup);

  // Track interactive stations
  const stations = {};
  const hoverPlates = {};
  const animatedLeds = [];

  // =====================================================
  // STATION 1: 4U SERVER RACK (SRE / CI/CD)
  // =====================================================
  const rackGroup = new THREE.Group();
  rackGroup.position.set(-1.32, 0, -0.78);

  const rackChassis = new THREE.Mesh(new THREE.BoxGeometry(1.06, 1.62, 0.92), matGraphite);
  rackChassis.position.y = 0.81;
  rackGroup.add(rackChassis);

  // Top bevel cap
  const rackCap = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.07, 0.96), matDarkMetal);
  rackCap.position.y = 1.64;
  rackGroup.add(rackCap);

  // Side silver rails
  [-0.48, 0.48].forEach((rx) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.52, 0.04), matSteel);
    rail.position.set(rx, 0.81, 0.465);
    rackGroup.add(rail);
  });

  // 4 Server Blades + LEDs
  const ledColors = [0x22c55e, 0x3b82f6, 0xf59e0b];
  for (let b = 0; b < 4; b += 1) {
    const by = 0.28 + b * 0.34;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.26, 0.06), matDarkMetal);
    blade.position.set(0, by, 0.455);
    rackGroup.add(blade);

    // Vent slot bar
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.03), matGraphite);
    vent.position.set(-0.14, by, 0.485);
    rackGroup.add(vent);

    // Rack handles
    [-0.39, 0.39].forEach((hx) => {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.05), matSteel);
      handle.position.set(hx, by, 0.49);
      rackGroup.add(handle);
    });

    // 3 Status LEDs per blade
    for (let l = 0; l < 3; l += 1) {
      const color = ledColors[(b + l) % ledColors.length];
      const ledMat = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 1.4,
        roughness: 0.2,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.035), ledMat);
      led.position.set(0.16 + l * 0.075, by + 0.03, 0.488);
      rackGroup.add(led);
      animatedLeds.push({
        mat: ledMat,
        phase: b * 1.3 + l * 2.1,
        speed: 1.8 + ((b + l) % 3) * 1.1,
      });
    }
  }

  // Top exhaust fan assembly
  const fanHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 24), matGraphite);
  fanHousing.position.set(0, 1.68, 0);
  rackGroup.add(fanHousing);

  const fanRotor = new THREE.Group();
  fanRotor.position.set(0, 1.705, 0);
  const fanHub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.035, 16), matSteel);
  fanRotor.add(fanHub);
  for (let i = 0; i < 6; i += 1) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.015, 0.055), matCobalt);
    const angle = (i / 6) * Math.PI * 2;
    fin.position.set(Math.cos(angle) * 0.13, 0, Math.sin(angle) * 0.13);
    fin.rotation.y = -angle;
    fin.rotation.x = 0.25;
    fanRotor.add(fin);
  }
  rackGroup.add(fanRotor);

  enableShadows(rackGroup);
  tagInteractive(rackGroup, 'rack');
  const rackPlate = createHoverPlate(1.26, 1.14);
  rackGroup.add(rackPlate);
  stations.rack = { group: rackGroup, baseY: 0 };
  hoverPlates.rack = rackPlate;
  root.add(rackGroup);

  // Patch cable connecting Server Rack -> Workstation with animated data packets
  const cableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.82, 0.26, -0.95),
    new THREE.Vector3(-0.48, 0.06, -1.16),
    new THREE.Vector3(-0.1, 0.05, -1.02),
    new THREE.Vector3(0.22, 0.24, -0.84),
  ]);
  const patchCable = new THREE.Mesh(
    new THREE.TubeGeometry(cableCurve, 24, 0.026, 8, false),
    matCobalt
  );
  patchCable.castShadow = true;
  root.add(patchCable);

  const dataPackets = [];
  for (let p = 0; p < 2; p += 1) {
    const packetMat = new THREE.MeshStandardMaterial({
      color: 0x60a5fa,
      emissive: 0x3b82f6,
      emissiveIntensity: 2.2,
    });
    const packet = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), packetMat);
    root.add(packet);
    dataPackets.push({ mesh: packet, offset: p * 0.5 });
  }

  // =====================================================
  // STATION 2: ENGINEER'S DUAL-MONITOR WORKSTATION
  // =====================================================
  const deskGroup = new THREE.Group();
  deskGroup.position.set(0.68, 0, -0.62);

  // Walnut tabletop
  const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.09, 1.08), matWalnut);
  deskTop.position.y = 0.68;
  deskGroup.add(deskTop);

  // Matte steel legs
  [-0.92, 0.92].forEach((lx) => {
    [-0.44, 0.44].forEach((lz) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.66, 0.07), matDarkMetal);
      leg.position.set(lx, 0.33, lz);
      deskGroup.add(leg);
    });
    const runner = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.92), matDarkMetal);
    runner.position.set(lx, 0.12, 0);
    deskGroup.add(runner);
  });

  // Back support bar
  const deskBar = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.06, 0.04), matDarkMetal);
  deskBar.position.set(0, 0.56, -0.44);
  deskGroup.add(deskBar);

  // Dark slate deskmat
  const deskMat = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.014, 0.52), matGraphite);
  deskMat.position.set(-0.08, 0.732, 0.16);
  deskGroup.add(deskMat);

  // Primary Wide Monitor
  const mainMonitor = new THREE.Group();
  mainMonitor.position.set(-0.18, 0.73, -0.24);
  mainMonitor.rotation.y = 0.06;

  const standBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.025, 0.22), matSteel);
  standBase.position.y = 0.012;
  mainMonitor.add(standBase);

  const standNeck = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.05), matSteel);
  standNeck.position.set(0, 0.15, -0.05);
  mainMonitor.add(standNeck);

  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.58, 0.05), matDarkMetal);
  bezel.position.set(0, 0.44, 0);
  mainMonitor.add(bezel);

  const terminalScreen = createTerminalScreenTexture();
  const mainScreenMat = new THREE.MeshStandardMaterial({
    map: terminalScreen.texture,
    emissiveMap: terminalScreen.texture,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.72,
    roughness: 0.25,
  });
  const mainScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.89, 0.51), mainScreenMat);
  mainScreen.position.set(0, 0.44, 0.028);
  mainMonitor.add(mainScreen);
  deskGroup.add(mainMonitor);

  // Secondary Vertical Monitor (Telemetry)
  const sideMonitor = new THREE.Group();
  sideMonitor.position.set(0.55, 0.73, -0.14);
  sideMonitor.rotation.y = -0.36;

  const sideStand = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.025, 0.18), matSteel);
  sideStand.position.y = 0.012;
  sideMonitor.add(sideStand);

  const sideNeck = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.045), matSteel);
  sideNeck.position.set(0, 0.15, -0.04);
  sideMonitor.add(sideNeck);

  const sideBezel = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.045), matDarkMetal);
  sideBezel.position.set(0, 0.46, 0);
  sideMonitor.add(sideBezel);

  const telemetryScreen = createTelemetryScreenTexture();
  const sideScreenMat = new THREE.MeshStandardMaterial({
    map: telemetryScreen.texture,
    emissiveMap: telemetryScreen.texture,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.72,
    roughness: 0.25,
  });
  const sideScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.55), sideScreenMat);
  sideScreen.position.set(0, 0.46, 0.025);
  sideMonitor.add(sideScreen);
  deskGroup.add(sideMonitor);

  // Mechanical 65% Keyboard
  const kbGroup = new THREE.Group();
  kbGroup.position.set(-0.18, 0.745, 0.18);
  const kbCase = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.032, 0.21), matSteel);
  kbGroup.add(kbCase);

  const kbKeys = new THREE.Mesh(new THREE.BoxGeometry(0.51, 0.022, 0.16), matDarkMetal);
  kbKeys.position.y = 0.022;
  kbGroup.add(kbKeys);

  // Signature Cobalt ESC & Amber ENTER keycaps
  const escKey = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.026, 0.035), matCobalt);
  escKey.position.set(-0.225, 0.026, -0.055);
  kbGroup.add(escKey);

  const enterKey = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.026, 0.035), matAmber);
  enterKey.position.set(0.195, 0.026, 0.005);
  kbGroup.add(enterKey);
  deskGroup.add(kbGroup);

  // Mouse
  const mouseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.034, 0.14), matDarkMetal);
  mouseMesh.position.set(0.28, 0.755, 0.2);
  deskGroup.add(mouseMesh);

  // Anodized Steel Mug
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.064, 0.13, 18), matSteel);
  mug.position.set(-0.76, 0.79, 0.22);
  deskGroup.add(mug);
  const coffee = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.056, 0.015, 16),
    new THREE.MeshStandardMaterial({ color: 0x2b1910, roughness: 0.25 })
  );
  coffee.position.set(-0.76, 0.852, 0.22);
  deskGroup.add(coffee);

  enableShadows(deskGroup);
  tagInteractive(deskGroup, 'desk');

  // Articulated Industrial Desk Lamp (separately clickable to toggle Ops Night!)
  const lampGroup = new THREE.Group();
  lampGroup.position.set(0.84, 0.725, -0.36);

  const lampClamp = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.06, 16), matDarkMetal);
  lampClamp.position.y = 0.03;
  lampGroup.add(lampClamp);

  const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.56, 0.035), matGraphite);
  lowerArm.position.set(-0.06, 0.3, 0.04);
  lowerArm.rotation.z = 0.22;
  lowerArm.rotation.x = 0.14;
  lampGroup.add(lowerArm);

  const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.48, 0.032), matGraphite);
  upperArm.position.set(-0.22, 0.74, 0.14);
  upperArm.rotation.z = 0.62;
  upperArm.rotation.x = 0.2;
  lampGroup.add(upperArm);

  const lampJoint = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), matAmber);
  lampJoint.position.set(-0.12, 0.56, 0.08);
  lampGroup.add(lampJoint);

  const lampShade = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.22, 20, 1, false),
    matGraphite
  );
  lampShade.position.set(-0.34, 0.88, 0.22);
  lampShade.rotation.z = 0.45;
  lampShade.rotation.x = 0.18;
  lampGroup.add(lampShade);

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe4b5,
    emissive: 0xffa73b,
    emissiveIntensity: 0.45,
    roughness: 0.2,
  });
  const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 14, 14), bulbMat);
  lampBulb.position.set(-0.31, 0.82, 0.23);
  lampGroup.add(lampBulb);

  enableShadows(lampGroup);
  tagInteractive(lampGroup, 'lamp');
  deskGroup.add(lampGroup);

  const deskPlate = createHoverPlate(2.18, 1.24);
  deskGroup.add(deskPlate);
  stations.desk = { group: deskGroup, baseY: 0 };
  hoverPlates.desk = deskPlate;
  root.add(deskGroup);

  // =====================================================
  // STATION 3: IoT & HARDWARE PROTOTYPING BENCH
  // =====================================================
  const iotGroup = new THREE.Group();
  iotGroup.position.set(1.02, 0, 0.94);

  // ESD Anti-Static Mat
  const esdMat = new THREE.Mesh(
    new THREE.BoxGeometry(1.48, 0.03, 1.04),
    new THREE.MeshStandardMaterial({ color: 0x253844, roughness: 0.82 })
  );
  esdMat.position.y = 0.015;
  iotGroup.add(esdMat);

  // Microcontroller PCB (ESP8266 / Arduino inspired)
  const pcb = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.032, 0.44), matPcb);
  pcb.position.set(-0.22, 0.052, 0.08);
  iotGroup.add(pcb);

  // Silver MCU Shield
  const mcuChip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, 0.18), matSteel);
  mcuChip.position.set(-0.28, 0.082, 0.08);
  iotGroup.add(mcuChip);

  // Black Processor IC
  const icChip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.028, 0.11), matDarkMetal);
  icChip.position.set(-0.06, 0.078, 0.08);
  iotGroup.add(icChip);

  // Gold Header Pin Bars
  [-0.17, 0.17].forEach((pz) => {
    const pins = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.035, 0.03), matBrass);
    pins.position.set(-0.22, 0.075, 0.08 + pz);
    iotGroup.add(pins);
  });

  // Blinking TX/RX SMD LEDs
  const txMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.8,
  });
  const txLed = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.025, 0.035), txMat);
  txLed.position.set(-0.44, 0.078, 0.02);
  iotGroup.add(txLed);
  animatedLeds.push({ mat: txMat, phase: 0.4, speed: 4.5 });

  // Mini Breadboard + RF Antenna Module
  const breadboard = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.04, 0.28),
    new THREE.MeshStandardMaterial({ color: 0xe6ebf0, roughness: 0.7 })
  );
  breadboard.position.set(0.36, 0.05, 0.18);
  iotGroup.add(breadboard);

  // Upright RF Antenna
  const antennaMast = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.42, 12), matDarkMetal);
  antennaMast.position.set(0.48, 0.28, 0.14);
  iotGroup.add(antennaMast);

  const antennaTip = new THREE.Mesh(
    new THREE.SphereGeometry(0.034, 12, 12),
    new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: 0x1d4ed8,
      emissiveIntensity: 1.5,
    })
  );
  antennaTip.position.set(0.48, 0.5, 0.14);
  iotGroup.add(antennaTip);

  // Pulsing RF signal ring
  const rfRingMat = new THREE.MeshBasicMaterial({
    color: 0x3b82f6,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
  });
  const rfRing = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.085, 24), rfRingMat);
  rfRing.rotation.x = -Math.PI / 2;
  rfRing.position.set(0.48, 0.5, 0.14);
  iotGroup.add(rfRing);

  // Arched Jumper Wires
  [
    { a: [-0.08, 0.08, 0.24], b: [0.22, 0.08, 0.22], mat: matCobalt },
    { a: [-0.14, 0.08, 0.24], b: [0.28, 0.08, 0.12], mat: matAmber },
  ].forEach(({ a, b, mat }) => {
    const mid = [(a[0] + b[0]) / 2, 0.24, (a[2] + b[2]) / 2];
    const wireCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(...a),
      new THREE.Vector3(...mid),
      new THREE.Vector3(...b)
    );
    const wire = new THREE.Mesh(new THREE.TubeGeometry(wireCurve, 14, 0.012, 6, false), mat);
    iotGroup.add(wire);
  });

  // Mini Digital Oscilloscope Block (back of ESD mat)
  const scopeBox = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.3, 0.24), matGraphite);
  scopeBox.position.set(0.24, 0.18, -0.26);
  iotGroup.add(scopeBox);

  const scopeScreenTex = createOscilloscopeTexture();
  const scopeScreenMat = new THREE.MeshStandardMaterial({
    map: scopeScreenTex.texture,
    emissiveMap: scopeScreenTex.texture,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.85,
    roughness: 0.25,
  });
  const scopeScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.19), scopeScreenMat);
  scopeScreen.position.set(0.18, 0.19, -0.138);
  iotGroup.add(scopeScreen);

  // 2 small rotary knobs on oscilloscope
  [0.42, 0.42].forEach((kx, idx) => {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.03, 14), matSteel);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, 0.23 - idx * 0.09, -0.13);
    iotGroup.add(knob);
  });

  enableShadows(iotGroup);
  tagInteractive(iotGroup, 'iot');
  const iotPlate = createHoverPlate(1.62, 1.18);
  iotGroup.add(iotPlate);
  stations.iot = { group: iotGroup, baseY: 0 };
  hoverPlates.iot = iotPlate;
  root.add(iotGroup);

  // =====================================================
  // STATION 4: 3D TOPOGRAPHIC RIVER SURVEY TILE (MAPPING & HELIYON)
  // =====================================================
  const topoGroup = new THREE.Group();
  topoGroup.position.set(-1.12, 0, 0.94);

  // Walnut specimen tray frame
  const trayBase = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.09, 1.12), matWalnut);
  trayBase.position.y = 0.045;
  topoGroup.add(trayBase);

  // Stepped Topographic Contour Layers (stone-to-sage architectural terrain)
  const terraceColors = [0x9fb0a8, 0x8ea399, 0x7d968b, 0x6b877c, 0x5d796f];
  const terraceDefs = [
    // Left bank elevation terraces
    { w: 0.56, h: 0.08, d: 0.98, x: -0.37, y: 0.13, z: 0, c: 0 },
    { w: 0.44, h: 0.09, d: 0.84, x: -0.43, y: 0.21, z: -0.05, c: 1 },
    { w: 0.32, h: 0.1, d: 0.62, x: -0.49, y: 0.3, z: -0.12, c: 2 },
    { w: 0.2, h: 0.09, d: 0.36, x: -0.53, y: 0.39, z: -0.18, c: 3 },
    // Right bank elevation terraces
    { w: 0.52, h: 0.08, d: 0.98, x: 0.39, y: 0.13, z: 0, c: 0 },
    { w: 0.38, h: 0.09, d: 0.78, x: 0.45, y: 0.21, z: 0.08, c: 1 },
    { w: 0.24, h: 0.1, d: 0.5, x: 0.51, y: 0.3, z: 0.16, c: 2 },
    { w: 0.16, h: 0.08, d: 0.28, x: 0.54, y: 0.38, z: 0.22, c: 4 },
  ];

  terraceDefs.forEach((t) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(t.w, t.h, t.d),
      new THREE.MeshStandardMaterial({ color: terraceColors[t.c], roughness: 0.78 })
    );
    mesh.position.set(t.x, t.y, t.z);
    topoGroup.add(mesh);
  });

  // Winding Cobalt River Channel running through the valley
  const riverMat = new THREE.MeshStandardMaterial({
    color: 0x2563eb,
    emissive: 0x1d4ed8,
    emissiveIntensity: 0.22,
    roughness: 0.18,
    metalness: 0.25,
  });
  const riverSegments = [
    { x: -0.02, z: -0.34, rot: 0.18, len: 0.34 },
    { x: 0.03, z: 0, rot: -0.14, len: 0.4 },
    { x: -0.01, z: 0.34, rot: 0.16, len: 0.34 },
  ];
  riverSegments.forEach((seg) => {
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, seg.len), riverMat);
    r.position.set(seg.x, 0.115, seg.z);
    r.rotation.y = seg.rot;
    topoGroup.add(r);
  });

  // Brass Survey Beacon / Prism Pin on high ridge
  const surveyPin = new THREE.Group();
  surveyPin.position.set(-0.52, 0.44, -0.18);
  const pinPole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 10), matBrass);
  pinPole.position.y = 0.17;
  surveyPin.add(pinPole);

  const pinPrism = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.072, 0),
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.9,
      roughness: 0.2,
      metalness: 0.5,
    })
  );
  pinPrism.position.y = 0.38;
  surveyPin.add(pinPrism);
  topoGroup.add(surveyPin);

  // Etched metal plate on front rim of tray
  const namePlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.02), matBrass);
  namePlate.position.set(0, 0.048, 0.565);
  topoGroup.add(namePlate);

  enableShadows(topoGroup);
  tagInteractive(topoGroup, 'topo');
  const topoPlate = createHoverPlate(1.56, 1.24);
  topoGroup.add(topoPlate);
  stations.topo = { group: topoGroup, baseY: 0 };
  hoverPlates.topo = topoPlate;
  root.add(topoGroup);

  // =====================================================
  // INTERACTION, RAYCASTING & LIGHTING STATE
  // =====================================================
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-99, -99);
  const pointerDownPos = { x: 0, y: 0 };
  let hoveredId = null;
  let activeStationId = null;
  let targetMood = 0; // 0 = daylight, 1 = ops night
  let currentMood = 0;
  let desiredLookTarget = CAMERA_DEFAULT_TARGET.clone();
  let desiredCameraPos = null;
  let isVisible = true;
  let animationFrameId = 0;
  let lastCanvasUpdate = 0;

  const setMood = (mode) => {
    const isNight = mode === 'ops';
    targetMood = isNight ? 1 : 0;
    onModeChange(isNight ? 'ops' : 'day');
  };

  const toggleMood = () => {
    setMood(targetMood > 0.5 ? 'day' : 'ops');
  };

  const focusStation = (stationId) => {
    activeStationId = stationId;
    if (stationId && STATION_CAMERA_TARGETS[stationId]) {
      desiredLookTarget.copy(STATION_CAMERA_TARGETS[stationId]);
    } else {
      desiredLookTarget.copy(CAMERA_DEFAULT_TARGET);
    }
  };

  const resetView = () => {
    activeStationId = null;
    desiredLookTarget.copy(CAMERA_DEFAULT_TARGET);
    desiredCameraPos = CAMERA_DEFAULT_POS.clone();
  };

  const getHitInteractive = (clientX, clientY) => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(root.children, true);
    for (const hit of hits) {
      if (hit.object.userData?.interactiveId) {
        return {
          id: hit.object.userData.interactiveId,
          x: clientX - rect.left,
          y: clientY - rect.top,
        };
      }
    }
    return null;
  };

  const onPointerMove = (event) => {
    const hit = getHitInteractive(event.clientX, event.clientY);
    const nextId = hit ? hit.id : null;
    renderer.domElement.style.cursor = nextId ? 'pointer' : 'grab';

    if (nextId !== hoveredId || nextId) {
      hoveredId = nextId;
      onHoverChange(hoveredId, hit ? { x: hit.x, y: hit.y } : null);
    }
  };

  const onPointerDown = (event) => {
    pointerDownPos.x = event.clientX;
    pointerDownPos.y = event.clientY;
    desiredCameraPos = null; // user takes manual orbit control
    if (!hoveredId) renderer.domElement.style.cursor = 'grabbing';
  };

  const onPointerUp = (event) => {
    const dist = Math.hypot(
      event.clientX - pointerDownPos.x,
      event.clientY - pointerDownPos.y
    );
    renderer.domElement.style.cursor = hoveredId ? 'pointer' : 'grab';
    if (dist > 6) return;

    const hit = getHitInteractive(event.clientX, event.clientY);
    if (!hit) return;

    if (hit.id === 'lamp') {
      toggleMood();
      return;
    }

    focusStation(hit.id);
    onSelectStation(hit.id);
  };

  const onPointerLeave = () => {
    hoveredId = null;
    onHoverChange(null, null);
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);

  // Resize observer
  const handleResize = () => {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  };

  const resizeObserver = new ResizeObserver(handleResize);
  resizeObserver.observe(container);
  handleResize();

  // Pause rendering when scrolled out of view
  const visibilityObserver = new IntersectionObserver(
    (entries) => {
      isVisible = entries[0]?.isIntersecting ?? true;
    },
    { threshold: 0.05 }
  );
  visibilityObserver.observe(container);

  // Render loop
  const clock = new THREE.Clock();
  const bgTemp = new THREE.Color();

  const animate = () => {
    animationFrameId = window.requestAnimationFrame(animate);
    if (!isVisible) return;

    const delta = Math.min(clock.getDelta(), 0.05);
    const elapsed = clock.getElapsedTime();

    // Smoothly transition lighting mood (Daylight <-> Ops Night)
    currentMood += (targetMood - currentMood) * Math.min(1, delta * 5.5);
    bgTemp.copy(DAY_BG).lerp(NIGHT_BG, currentMood);
    scene.background.copy(bgTemp);

    hemiLight.intensity = THREE.MathUtils.lerp(1.15, 0.34, currentMood);
    keyLight.intensity = THREE.MathUtils.lerp(2.15, 0.42, currentMood);
    rimLight.intensity = THREE.MathUtils.lerp(0.52, 0.95, currentMood);
    lampLight.intensity = THREE.MathUtils.lerp(0.22, 4.2, currentMood);
    bulbMat.emissiveIntensity = THREE.MathUtils.lerp(0.45, 3.2, currentMood);
    mainScreenMat.emissiveIntensity = THREE.MathUtils.lerp(0.7, 1.32, currentMood);
    sideScreenMat.emissiveIntensity = THREE.MathUtils.lerp(0.7, 1.32, currentMood);
    scopeScreenMat.emissiveIntensity = THREE.MathUtils.lerp(0.85, 1.45, currentMood);
    riverMat.emissiveIntensity = THREE.MathUtils.lerp(0.18, 0.65, currentMood);
    shadowPlane.material.opacity = THREE.MathUtils.lerp(0.14, 0.36, currentMood);

    // Smooth camera focus & reset
    controls.target.lerp(desiredLookTarget, Math.min(1, delta * 4.5));
    if (desiredCameraPos) {
      camera.position.lerp(desiredCameraPos, Math.min(1, delta * 4.5));
      if (camera.position.distanceTo(desiredCameraPos) < 0.04) {
        desiredCameraPos = null;
      }
    }

    // Hover & active lift animation for stations
    Object.entries(stations).forEach(([id, entry]) => {
      const highlighted = hoveredId === id || activeStationId === id;
      const targetY = highlighted ? 0.075 : entry.baseY;
      entry.group.position.y += (targetY - entry.group.position.y) * Math.min(1, delta * 10);

      const plate = hoverPlates[id];
      if (plate) {
        const targetOpacity = hoveredId === id ? 0.95 : activeStationId === id ? 0.55 : 0;
        plate.material.opacity += (targetOpacity - plate.material.opacity) * Math.min(1, delta * 10);
      }
    });

    if (!prefersReducedMotion) {
      // Spin server rack exhaust fan
      fanRotor.rotation.y += delta * 5.2;

      // Rotate survey beacon prism
      pinPrism.rotation.y += delta * 1.15;
      pinPrism.position.y = 0.38 + Math.sin(elapsed * 2.2) * 0.022;

      // Pulse server & IoT LEDs
      animatedLeds.forEach((led) => {
        const pulse = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * led.speed + led.phase), 2);
        led.mat.emissiveIntensity = pulse * THREE.MathUtils.lerp(1.4, 2.6, currentMood);
      });

      // Move data packets along patch cable
      dataPackets.forEach((pkt) => {
        const t = (elapsed * 0.42 + pkt.offset) % 1;
        cableCurve.getPointAt(t, pkt.mesh.position);
      });

      // Expanding RF signal ring on IoT antenna
      const rfPhase = (elapsed * 0.75) % 1;
      const rfScale = 1 + rfPhase * 2.6;
      rfRing.scale.set(rfScale, rfScale, 1);
      rfRingMat.opacity = (1 - rfPhase) * 0.58;

      // Throttle dynamic CanvasTexture redraws (~15fps is super crisp & light on CPU)
      if (elapsed - lastCanvasUpdate > 0.07) {
        lastCanvasUpdate = elapsed;
        terminalScreen.update(elapsed);
        telemetryScreen.update(elapsed);
        scopeScreenTex.update(elapsed);
      }
    }

    controls.update();
    renderer.render(scene, camera);
  };

  animate();

  return {
    setMood,
    toggleMood,
    focusStation,
    resetView,
    destroy() {
      window.cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

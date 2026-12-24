// Minimap overlay for the island world: a small round map in the top-left corner that turns with the camera,
// so "up" is always the way the camera looks. Islands, bridges and every board are drawn around the player.
//
// The island shapes are not stored anywhere at runtime, so they are rebuilt once from the collision list
// (trees.json): obstacles with edge:1 trace the island rims (and the bridge rails, r ~0.22). The rims are
// rasterised on a grid, the open areas are labelled, and the areas that hold a house, board, skill, spawn or
// tree are land. The result is cached in an offscreen canvas; a frame only blits that layer with a transform
// and draws a few dots and the player arrow.
//
// usage:
//   const map = createMinimap({ container, items: [{ id, x, z, kind }] });
//   map.update(px, pz, yaw, nearId); // every frame; cheap and skipped when nothing moved
//   map.setVisible(false); map.dispose();

import { GROUND_RADIUS, HOUSES, PATHS, PLAZA, PLAZA_RADIUS, SKILLS, SPAWN } from './layout.js';
import trees from './trees.json';

// The plaza island has almost no rim circles of its own toward the houses (its bridges' rails close it),
// so its edge there is added back: gen-village.mjs puts it at PLAZA_N = PLAZA_RADIUS + 2.4 - 0.25, and rim
// circles sit 0.5 m outside an edge.
const PLAZA_EDGE = PLAZA_RADIUS + 2.15;
const VIEW_RADIUS = 14; // metres shown from the centre to the rim
const CELL = 0.15; // island raster cell, metres
const LAYER_PPM = 10; // cached layer pixels per metre
const COLORS = {
  project: '#1d4ed8',
  skills: '#d97706',
  about: '#0d9488',
  experience: '#0d9488',
  contact: '#0d9488',
};
const LAND = '#b5dca0';
const LAND_EDGE = '#7fb36b';
const LAND_SHADE = 'rgba(70, 110, 60, 0.28)';
const BRIDGE = '#b08456';
const BRIDGE_DECK = '#d9b285';
const PATH = 'rgba(255, 248, 228, 0.85)';
const INK = '#0f172a';

// ---------------------------------------------------------------- island layer (built once per module)

let cachedLayer = null;

/**
 * Bridges from the rail circles (small edge circles in rows along both sides of a deck). Rails of
 * neighbouring bridges touch where they leave the plaza, so rows are first matched to the layout's paths
 * (a row parallel to a path at a steady offset); the rest (the islet bridges) are chained and paired.
 */
function findBridges(obstacles) {
  let pool = obstacles.filter((o) => o.edge && o.r >= 0.18 && o.r <= 0.24);
  const bridges = [];

  for (const p of PATHS) {
    const L = Math.hypot(p.to.x - p.from.x, p.to.z - p.from.z);
    if (L < 1) continue;
    const dx = (p.to.x - p.from.x) / L;
    const dz = (p.to.z - p.from.z) / L;
    const cand = [];
    for (const o of pool) {
      const ox = o.x - p.from.x;
      const oz = o.z - p.from.z;
      const u = ox * dx + oz * dz;
      const v = ox * -dz + oz * dx;
      if (u > -1 && u < L + 1.5 && Math.abs(v) > 0.6 && Math.abs(v) < 2.4) cand.push({ o, u, v });
    }
    const side = (sgn) => {
      const c = cand.filter((q) => Math.sign(q.v) === sgn);
      let best = null;
      let bestN = 0;
      for (const q of c) {
        const n = c.reduce((k, w) => k + (Math.abs(w.v - q.v) < 0.08 ? 1 : 0), 0);
        if (n > bestN) {
          bestN = n;
          best = q.v;
        }
      }
      return bestN >= 5 ? c.filter((q) => Math.abs(q.v - best) < 0.08) : null;
    };
    const A = side(1);
    const B = side(-1);
    if (!A || !B) continue;
    const both = [...A, ...B];
    const u0 = Math.min(...both.map((q) => q.u));
    const u1 = Math.max(...both.map((q) => q.u));
    const va = A.reduce((k, q) => k + q.v, 0) / A.length;
    const vb = B.reduce((k, q) => k + q.v, 0) / B.length;
    const vm = (va + vb) / 2;
    const at = (u) => ({ x: p.from.x + dx * u - dz * vm, z: p.from.z + dz * u + dx * vm });
    bridges.push({ a: at(u0), b: at(u1), sep: va - vb });
    const used = new Set(both.map((q) => q.o));
    pool = pool.filter((o) => !used.has(o));
  }

  // what is left: chain the rows, then pair parallel rows
  const parent = pool.map((_, i) => i);
  const find = (i) => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    return r;
  };
  for (let i = 0; i < pool.length; i++)
    for (let j = i + 1; j < pool.length; j++) {
      const dx = pool[i].x - pool[j].x;
      const dz = pool[i].z - pool[j].z;
      if (dx * dx + dz * dz < 0.36 * 0.36) parent[find(i)] = find(j);
    }
  const groups = new Map();
  pool.forEach((r, i) => {
    const k = find(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  const chains = [];
  for (const pts of groups.values()) {
    if (pts.length < 3) continue;
    let best = -1;
    let a = pts[0];
    let b = pts[0];
    for (const p of pts)
      for (const q of pts) {
        const d = (p.x - q.x) ** 2 + (p.z - q.z) ** 2;
        if (d > best) {
          best = d;
          a = p;
          b = q;
        }
      }
    const len = Math.sqrt(best);
    if (len < 1) continue;
    const ux = (b.x - a.x) / len;
    const uz = (b.z - a.z) / len;
    // a row is straight; a bent group is two rows that touch, skip it
    if (pts.some((p) => Math.abs((p.x - a.x) * -uz + (p.z - a.z) * ux) > 0.15)) continue;
    chains.push({ a, b, len, dx: ux, dz: uz, mx: (a.x + b.x) / 2, mz: (a.z + b.z) / 2, used: false });
  }
  for (const c of chains) {
    if (c.used) continue;
    let pick = null;
    let pickSep = Infinity;
    for (const o of chains) {
      if (o === c || o.used) continue;
      if (Math.abs(c.dx * o.dx + c.dz * o.dz) < 0.96) continue;
      const vx = o.mx - c.mx;
      const vz = o.mz - c.mz;
      const along = vx * c.dx + vz * c.dz;
      const sep = Math.abs(vx * -c.dz + vz * c.dx);
      if (sep < 1.2 || sep > 4 || Math.abs(along) > 1.5) continue;
      if (sep < pickSep) {
        pick = o;
        pickSep = sep;
      }
    }
    if (!pick) continue;
    c.used = true;
    pick.used = true;
    const same = c.dx * pick.dx + c.dz * pick.dz > 0;
    const pa = same ? pick.a : pick.b;
    const pb = same ? pick.b : pick.a;
    bridges.push({
      a: { x: (c.a.x + pa.x) / 2, z: (c.a.z + pa.z) / 2 },
      b: { x: (c.b.x + pb.x) / 2, z: (c.b.z + pb.z) / 2 },
      sep: pickSep,
    });
  }
  return bridges;
}

function buildLayer(seedPoints) {
  const obstacles = trees.obstacles || [];
  const edges = obstacles.filter((o) => o.edge);
  let ext = GROUND_RADIUS + 1.5;
  for (const o of edges) ext = Math.max(ext, Math.abs(o.x) + o.r + 1, Math.abs(o.z) + o.r + 1);
  const N = Math.ceil((2 * ext) / CELL);
  const idx = (x, z) => {
    const i = Math.floor((x + ext) / CELL);
    const j = Math.floor((z + ext) / CELL);
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
  };
  // 0 open, 1 rim (may become land), 2 bridge (never land)
  const wall = new Uint8Array(N * N);
  const disc = (cx, cz, r, v) => {
    const i0 = Math.max(0, Math.floor((cx - r + ext) / CELL));
    const i1 = Math.min(N - 1, Math.floor((cx + r + ext) / CELL));
    const j0 = Math.max(0, Math.floor((cz - r + ext) / CELL));
    const j1 = Math.min(N - 1, Math.floor((cz + r + ext) / CELL));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * CELL - ext - cx;
        const z = (j + 0.5) * CELL - ext - cz;
        if (x * x + z * z <= r * r && wall[j * N + i] < v) wall[j * N + i] = v;
      }
  };
  for (const o of edges) disc(o.x, o.z, o.r + 0.06, 1);
  {
    // the plaza's edge toward the house islands, from the first house's angle to the last one's
    const angs = HOUSES.map((h) => h.angle);
    const lo = Math.min(...angs) - 12;
    const hi = Math.max(...angs.map((a) => (a < lo ? a + 360 : a))) + 12;
    const rc = PLAZA_EDGE + 0.5;
    for (let a = lo; a <= hi; a += 4) {
      const t = (a * Math.PI) / 180;
      disc(Math.cos(t) * rc, Math.sin(t) * rc, 0.62, 1);
    }
  }
  const bridges = findBridges(obstacles);
  // bridge decks (rail to rail) close the rim gaps at the landings and stay out of the island fill
  for (const b of bridges) {
    const L = Math.hypot(b.b.x - b.a.x, b.b.z - b.a.z);
    const ux = (b.b.x - b.a.x) / L;
    const uz = (b.b.z - b.a.z) / L;
    const half = b.sep / 2 + 0.1;
    const pad = half + CELL;
    const i0 = Math.max(0, Math.floor((Math.min(b.a.x, b.b.x) - pad + ext) / CELL));
    const i1 = Math.min(N - 1, Math.floor((Math.max(b.a.x, b.b.x) + pad + ext) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(b.a.z, b.b.z) - pad + ext) / CELL));
    const j1 = Math.min(N - 1, Math.floor((Math.max(b.a.z, b.b.z) + pad + ext) / CELL));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * CELL - ext - b.a.x;
        const z = (j + 0.5) * CELL - ext - b.a.z;
        const u = x * ux + z * uz;
        if (u >= 0 && u <= L && Math.abs(x * -uz + z * ux) <= half) wall[j * N + i] = 2;
      }
  }

  // label the open areas
  const comp = new Int32Array(N * N).fill(-1);
  const queue = new Int32Array(N * N);
  const touchesBorder = [];
  let nComp = 0;
  for (let s = 0; s < N * N; s++) {
    if (wall[s] || comp[s] >= 0) continue;
    const c = nComp++;
    let border = false;
    let h = 0;
    let t = 0;
    queue[t++] = s;
    comp[s] = c;
    while (h < t) {
      const q = queue[h++];
      const i = q % N;
      const j = (q - i) / N;
      if (i === 0 || j === 0 || i === N - 1 || j === N - 1) border = true;
      const visit = (r) => {
        if (!wall[r] && comp[r] < 0) {
          comp[r] = c;
          queue[t++] = r;
        }
      };
      if (i > 0) visit(q - 1);
      if (i < N - 1) visit(q + 1);
      if (j > 0) visit(q - N);
      if (j < N - 1) visit(q + N);
    }
    touchesBorder[c] = border;
  }
  const isLand = new Uint8Array(nComp);
  const seeds = [
    ...seedPoints,
    ...obstacles.filter((o) => !o.edge && Math.hypot(o.x, o.z) < GROUND_RADIUS + 1),
  ];
  for (const p of seeds) {
    const s = idx(p.x, p.z);
    if (s >= 0 && comp[s] >= 0 && !touchesBorder[comp[s]]) isLand[comp[s]] = 1;
  }
  const land = new Uint8Array(N * N);
  let t = 0;
  for (let s = 0; s < N * N; s++)
    if (comp[s] >= 0 && isLand[comp[s]]) {
      land[s] = 1;
      queue[t++] = s;
    }
  // grow the land a little into its rim circles: they reach 0.1 m inside the edge, and the scallops between
  // neighbouring circles are shallower than a cell
  const steps = 1;
  let h = 0;
  for (let step = 0; step < steps; step++) {
    const end = t;
    while (h < end) {
      const q = queue[h++];
      const i = q % N;
      const nb = [i > 0 ? q - 1 : -1, i < N - 1 ? q + 1 : -1, q - N, q + N];
      for (const r of nb) {
        if (r < 0 || r >= N * N || land[r] || wall[r] !== 1) continue;
        land[r] = 1;
        queue[t++] = r;
      }
    }
  }

  // mask canvas at grid resolution, then scaled up smoothly into the layer
  const mask = document.createElement('canvas');
  mask.width = N;
  mask.height = N;
  const mctx = mask.getContext('2d');
  const img = mctx.createImageData(N, N);
  for (let s = 0; s < N * N; s++) if (land[s]) img.data[s * 4 + 3] = 255;
  mctx.putImageData(img, 0, 0);
  const tint = (color) => {
    const c = document.createElement('canvas');
    c.width = N;
    c.height = N;
    const x = c.getContext('2d');
    x.drawImage(mask, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, N, N);
    return c;
  };

  const size = Math.ceil(2 * ext * LAYER_PPM);
  const layer = document.createElement('canvas');
  layer.width = size;
  layer.height = size;
  const g = layer.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const edgeC = tint(LAND_EDGE);
  const shadeC = tint(LAND_SHADE);
  const fillC = tint(LAND);
  // soft drop shadow toward the bottom of world space, a darker rim, then the fill
  g.drawImage(shadeC, 0, 0.35 * LAYER_PPM, size, size);
  const o = 0.16 * LAYER_PPM;
  for (const [dx, dz] of [
    [o, 0],
    [-o, 0],
    [0, o],
    [0, -o],
    [o, o],
    [-o, -o],
    [o, -o],
    [-o, o],
  ])
    g.drawImage(edgeC, dx, dz, size, size);
  g.drawImage(fillC, 0, 0, size, size);

  // world -> layer pixels
  g.save();
  g.translate(size / 2, size / 2);
  g.scale(LAYER_PPM, LAYER_PPM);
  // paths, faint
  g.lineCap = 'round';
  g.strokeStyle = PATH;
  for (const p of PATHS) {
    g.lineWidth = Math.max(0.6, (p.width || 1.2) * 0.62);
    g.beginPath();
    g.moveTo(p.from.x, p.from.z);
    g.lineTo(p.to.x, p.to.z);
    g.stroke();
  }
  // plaza
  g.fillStyle = 'rgba(255, 248, 228, 0.7)';
  g.beginPath();
  g.arc(0, 0, 3.4, 0, Math.PI * 2);
  g.fill();
  // bridges: rails and deck
  g.lineCap = 'butt';
  for (const b of bridges) {
    g.strokeStyle = BRIDGE;
    g.lineWidth = b.sep + 0.2;
    g.beginPath();
    g.moveTo(b.a.x, b.a.z);
    g.lineTo(b.b.x, b.b.z);
    g.stroke();
    g.strokeStyle = BRIDGE_DECK;
    g.lineWidth = Math.max(0.6, b.sep - 0.5);
    g.stroke();
  }
  g.restore();
  return { canvas: layer, ext, bridges: bridges.length };
}

// ---------------------------------------------------------------- the overlay

export function createMinimap({ container, items = [], size = 132 } = {}) {
  // the island layer takes a few tens of milliseconds: build it when the page is idle, not during start-up
  let layer = cachedLayer;
  let buildTask = 0;
  let disposed = false;
  const build = () => {
    buildTask = 0;
    if (disposed) return;
    if (!cachedLayer) {
      const seeds = [
        SPAWN,
        { x: 0, z: 0 },
        ...HOUSES.flatMap((h) => [h.house, h.board]),
        ...SKILLS,
        ...Object.values(PLAZA),
        ...items,
      ];
      cachedLayer = buildLayer(seeds);
    }
    layer = cachedLayer;
    dirty = true;
    draw();
  };
  const idle = typeof requestIdleCallback === 'function';
  if (!layer) buildTask = idle ? requestIdleCallback(build, { timeout: 800 }) : setTimeout(build, 60);
  let list = items.slice();
  let labels = null;

  const wrap = document.createElement('div');
  wrap.setAttribute('aria-hidden', 'true');
  Object.assign(wrap.style, {
    position: 'absolute',
    left: 'calc(env(safe-area-inset-left, 0px) + 12px)',
    top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
    pointerEvents: 'none',
    zIndex: '2',
    borderRadius: '50%',
    filter: 'drop-shadow(0 2px 6px rgba(15, 23, 42, 0.22))',
  });
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { display: 'block', pointerEvents: 'none' });
  wrap.appendChild(canvas);
  container.appendChild(wrap);
  const ctx = canvas.getContext('2d');

  let css = size;
  let dpr = 1;
  const fit = () => {
    const w = container.clientWidth || window.innerWidth || 0;
    const next = w && w < 600 ? 118 : w >= 1000 ? 150 : size;
    const nd = Math.min(2, window.devicePixelRatio || 1);
    if (next === css && nd === dpr && canvas.width) return;
    css = next;
    dpr = nd;
    canvas.width = Math.round(css * dpr);
    canvas.height = Math.round(css * dpr);
    canvas.style.width = `${css}px`;
    canvas.style.height = `${css}px`;
    dirty = true;
    draw();
  };

  let dirty = true;
  let last = { x: NaN, z: NaN, yaw: NaN, near: undefined };
  let lastPulse = 0;

  function draw() {
    const { x: px, z: pz, yaw } = last;
    if (!Number.isFinite(px)) return;
    const W = canvas.width;
    const c = W / 2;
    const R = c - 1.5 * dpr;
    const k = R / VIEW_RADIUS; // device px per metre
    const u = dpr; // one css pixel
    const small = css < 130;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);

    // panel
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.fill();
    ctx.clip();

    // islands: rotate the world so the camera's forward points up
    if (layer) {
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(yaw);
      ctx.scale(k / LAYER_PPM, k / LAYER_PPM);
      ctx.translate(-(px + layer.ext) * LAYER_PPM, -(pz + layer.ext) * LAYER_PPM);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(layer.canvas, 0, 0);
      ctx.restore();
    }

    // view cone
    const cone = ctx.createRadialGradient(c, c, 0, c, c, R * 0.62);
    cone.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
    cone.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, R * 0.62, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55);
    ctx.closePath();
    ctx.fill();

    // dots
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const rimR = R - 5.5 * u;
    const dotR = (small ? 3.4 : 3.8) * u;
    const now = performance.now();
    let nearDot = null;
    const rimAngles = []; // off-map hints already drawn, so a cluster far away shows as one dot
    for (const it of list) {
      const dx = it.x - px;
      const dz = it.z - pz;
      let sx = (dx * cs - dz * sn) * k;
      let sy = (dx * sn + dz * cs) * k;
      const d = Math.hypot(sx, sy);
      const off = d > rimR;
      if (off) {
        sx *= rimR / d;
        sy *= rimR / d;
        if (it.id !== last.near) {
          const ang = Math.atan2(sy, sx);
          if (rimAngles.some((b) => Math.abs(Math.atan2(Math.sin(ang - b), Math.cos(ang - b))) < 0.14))
            continue;
          rimAngles.push(ang);
        }
      }
      const dot = { x: c + sx, y: c + sy, color: COLORS[it.kind] || COLORS.about, off };
      if (it.id === last.near) {
        nearDot = dot;
        continue;
      }
      ctx.globalAlpha = off ? 0.55 : 1;
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, off ? dotR * 0.72 : dotR, 0, Math.PI * 2);
      ctx.fillStyle = dot.color;
      ctx.fill();
      ctx.lineWidth = 1.3 * u;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (nearDot) {
      const t = (now % 1200) / 1200;
      ctx.beginPath();
      ctx.arc(nearDot.x, nearDot.y, dotR * (1.5 + 1.6 * t), 0, Math.PI * 2);
      ctx.strokeStyle = nearDot.color;
      ctx.globalAlpha = 0.75 * (1 - t);
      ctx.lineWidth = 2 * u;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(nearDot.x, nearDot.y, dotR * 1.55, 0, Math.PI * 2);
      ctx.fillStyle = nearDot.color;
      ctx.fill();
      ctx.lineWidth = 1.8 * u;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }

    // player arrow (always points up: the camera's forward)
    const a = (small ? 6.5 : 7.5) * u;
    ctx.beginPath();
    ctx.moveTo(c, c - a * 1.15);
    ctx.lineTo(c + a * 0.78, c + a * 0.8);
    ctx.lineTo(c, c + a * 0.38);
    ctx.lineTo(c - a * 0.78, c + a * 0.8);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.6 * u;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.restore();

    // rim
    ctx.beginPath();
    ctx.arc(c, c, R, 0, Math.PI * 2);
    ctx.lineWidth = 1.25 * u;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.stroke();

    // N on the rim, toward world -z
    const nr = (small ? 6.5 : 7) * u;
    const nx = c + sn * (R - nr - 1 * u);
    const ny = c - cs * (R - nr - 1 * u);
    ctx.beginPath();
    ctx.arc(nx, ny, nr, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round((small ? 8.5 : 9) * u)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 0.5 * u);
    lastPulse = now;
    dirty = false;
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => fit()) : null;
  ro?.observe(container);
  const onDpr = () => fit();
  window.addEventListener('resize', onDpr);
  fit();

  return {
    update(px, pz, yaw, nearId = null) {
      const moved =
        dirty ||
        !(Math.abs(px - last.x) < 0.02 && Math.abs(pz - last.z) < 0.02) ||
        Math.abs(Math.atan2(Math.sin(yaw - last.yaw), Math.cos(yaw - last.yaw))) > 0.0087 ||
        nearId !== last.near;
      // the nearby dot pulses: redraw it at about 30 fps even when standing still
      const pulse = nearId != null && performance.now() - lastPulse > 32;
      if (!moved && !pulse) return;
      if (moved) last = { x: px, z: pz, yaw, near: nearId };
      draw();
    },
    setVisible(v) {
      wrap.style.display = v ? '' : 'none';
      if (v) dirty = true;
    },
    setLabels(map) {
      labels = map || null;
    },
    /** items can change (e.g. language switch does not, but a new board might) */
    setItems(next) {
      list = (next || []).slice();
      dirty = true;
    },
    get labels() {
      return labels;
    },
    dispose() {
      disposed = true;
      if (buildTask) (idle ? cancelIdleCallback : clearTimeout)(buildTask);
      ro?.disconnect();
      window.removeEventListener('resize', onDpr);
      wrap.remove();
    },
  };
}

/** For tests: what was found when the island layer was built (null until it is built). */
export function minimapDebug() {
  return cachedLayer && { bridges: cachedLayer.bridges, ext: cachedLayer.ext, canvas: cachedLayer.canvas };
}

// Minimap overlay for the island world: a small round map in the top-left corner that turns with the camera,
// so "up" is always the way the camera looks. The terraced island, its paths, stairs and every board are drawn
// around the player.
//
// The island's shape comes from the walkable height field in trees.json (ground: a grid of heights, 255 =
// void). It is drawn once into an offscreen canvas: land shaded a little lighter per terrace tier, a darker
// outline where the height jumps (terrace walls and the island rim), then paths and stairs from the layout.
// A frame only blits that layer with a transform and draws a few dots and the player arrow.
//
// usage:
//   const map = createMinimap({ container, items: [{ id, x, z, kind }] });
//   map.update(px, pz, yaw, nearId); // every frame; cheap and skipped when nothing moved
//   map.setVisited(['about', 'project:x']); // boards already read: a white tick on their dots
//   map.setGoal('contact');                 // the tour's next board: a ring round its dot (kept on the rim)
//   map.setVisible(false); map.dispose();

import * as layout from './layout.js';
import trees from './trees.json';

const VIEW_RADIUS = 14; // metres shown from the centre to the rim
const LAYER_PPM = 10; // cached layer pixels per metre
const COLORS = {
  project: '#1d4ed8',
  skills: '#d97706',
  about: '#0d9488',
  experience: '#0d9488',
  contact: '#0d9488',
};
const LAND = [181, 220, 160]; // #b5dca0, the lowest tier
const LAND_TOP = [236, 246, 222]; // what the tiers lighten toward
const LAND_EDGE = [111, 160, 92]; // terrace walls and the rim
const LAND_SHADE = 'rgba(70, 110, 60, 0.28)';
const PATH = 'rgba(255, 248, 228, 0.85)';
const STAIR = 'rgba(255, 252, 240, 0.95)';
const STAIR_RUNG = 'rgba(150, 120, 90, 0.55)';
const INK = '#0f172a';
const WALL = 0.4; // a height jump above this between neighbouring samples is outlined

// ---------------------------------------------------------------- island layer (built once per module)

let cachedLayer = null;

/** trees.ground → { x0, z0, cell, nx, nz, h } (NaN = void), or null. */
function decodeHeights(g) {
  if (!g || typeof g.data !== 'string' || !(g.nx > 0) || !(g.nz > 0) || !(g.cell > 0)) return null;
  let bin;
  try {
    bin = atob(g.data);
  } catch {
    return null;
  }
  const n = g.nx * g.nz;
  if (bin.length !== n) return null;
  const h = new Float32Array(n);
  const step = g.step || 0.1;
  for (let i = 0; i < n; i++) {
    const v = bin.charCodeAt(i);
    h[i] = v === 255 ? Number.NaN : v * step;
  }
  return { x0: g.x0, z0: g.z0, cell: g.cell, nx: g.nx, nz: g.nz, h };
}

/** Polyline points of a path, in either layout shape ({ points } or the older { from, to }). */
function pathPoints(p) {
  if (Array.isArray(p?.points)) return p.points.filter((q) => Number.isFinite(q?.x) && Number.isFinite(q?.z));
  if (p?.from && p?.to) return [p.from, p.to];
  return [];
}

/** The ground grid as an image: one pixel per sample, coloured by tier, walls outlined, void transparent. */
function groundImage(G) {
  const tiers = Array.isArray(layout.TIERS) && layout.TIERS.length ? layout.TIERS : [0, 1.5, 3, 4.5];
  const tierStep = tiers.length > 1 ? Math.max(0.1, (tiers[tiers.length - 1] - tiers[0]) / (tiers.length - 1)) : 1.5;
  const top = Math.max(1, tiers.length - 1);
  const { nx, nz, h } = G;
  const c = document.createElement('canvas');
  c.width = nx;
  c.height = nz;
  const x = c.getContext('2d');
  const img = x.createImageData(nx, nz);
  const d = img.data;
  let land = 0;
  let outline = 0;
  for (let iz = 0; iz < nz; iz++)
    for (let ix = 0; ix < nx; ix++) {
      const i = iz * nx + ix;
      const v = h[i];
      if (v !== v) continue;
      land++;
      // a wall: a neighbour much higher, or void (the rim); only the upper side of a wall is outlined, so the
      // line sits on the terrace edge
      let edge = false;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const jx = ix + dx;
        const jz = iz + dz;
        const w = jx < 0 || jz < 0 || jx >= nx || jz >= nz ? Number.NaN : h[jz * nx + jx];
        if (w !== w || v - w > WALL) {
          edge = true;
          break;
        }
      }
      const tier = Math.max(0, Math.min(top, Math.round((v - tiers[0]) / tierStep)));
      // slopes between tiers (stairs, ramps) shade smoothly with their height
      const f = Math.max(0, Math.min(1, (v - tiers[0]) / (tierStep * top))) * 0.75;
      const base = LAND.map((cc, k) => cc + (LAND_TOP[k] - cc) * f);
      const col = edge ? LAND_EDGE.map((cc, k) => cc * 0.75 + base[k] * 0.25 - tier * 2) : base;
      if (edge) outline++;
      d[i * 4] = col[0];
      d[i * 4 + 1] = col[1];
      d[i * 4 + 2] = col[2];
      d[i * 4 + 3] = 255;
    }
  x.putImageData(img, 0, 0);
  return { canvas: c, land, outline, void: nx * nz - land };
}

function buildLayer() {
  const G = decodeHeights(trees.ground);
  const R = layout.GROUND_RADIUS || 22;
  let ext = R + 1.5;
  if (G) {
    const x1 = G.x0 + (G.nx - 1) * G.cell;
    const z1 = G.z0 + (G.nz - 1) * G.cell;
    ext = Math.max(Math.abs(G.x0), Math.abs(x1), Math.abs(G.z0), Math.abs(z1)) + G.cell + 1;
  }
  const size = Math.ceil(2 * ext * LAYER_PPM);
  const layer = document.createElement('canvas');
  layer.width = size;
  layer.height = size;
  const g = layer.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';

  // world -> layer pixels
  g.translate(size / 2, size / 2);
  g.scale(LAYER_PPM, LAYER_PPM);
  let stats = { land: 0, outline: 0, void: 0 };
  if (G) {
    const im = groundImage(G);
    stats = { land: im.land, outline: im.outline, void: im.void };
    // each pixel is one sample, centred on its sample point
    const gx = G.x0 - G.cell / 2;
    const gz = G.z0 - G.cell / 2;
    const gw = G.nx * G.cell;
    const gh = G.nz * G.cell;
    // soft drop shadow toward the bottom of world space, then the land
    const shade = document.createElement('canvas');
    shade.width = G.nx;
    shade.height = G.nz;
    const sx = shade.getContext('2d');
    sx.drawImage(im.canvas, 0, 0);
    sx.globalCompositeOperation = 'source-in';
    sx.fillStyle = LAND_SHADE;
    sx.fillRect(0, 0, G.nx, G.nz);
    g.drawImage(shade, gx, gz + 0.35, gw, gh);
    g.drawImage(im.canvas, gx, gz, gw, gh);
  } else {
    // no height field: a plain round island
    g.fillStyle = LAND_SHADE;
    g.beginPath();
    g.arc(0, 0.35, R, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = `rgb(${LAND.join(',')})`;
    g.strokeStyle = `rgb(${LAND_EDGE.join(',')})`;
    g.lineWidth = 0.3;
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }

  // paths, faint
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = PATH;
  let paths = 0;
  for (const p of layout.PATHS || []) {
    const pts = pathPoints(p);
    if (pts.length < 2) continue;
    paths++;
    g.lineWidth = Math.max(0.6, (p.width || 1.2) * 0.62);
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].z);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].z);
    g.stroke();
  }
  // plaza
  if (layout.PLAZA_RADIUS) {
    g.fillStyle = 'rgba(255, 248, 228, 0.7)';
    g.beginPath();
    g.arc(layout.PLAZA_CENTER?.x ?? 0, layout.PLAZA_CENTER?.z ?? 0, layout.PLAZA_RADIUS - 0.2, 0, Math.PI * 2);
    g.fill();
  }
  // stairs: a light strip with rungs across it
  let stairs = 0;
  for (const st of layout.STAIRS || []) {
    if (!st?.a || !st?.b) continue;
    const L = Math.hypot(st.b.x - st.a.x, st.b.z - st.a.z);
    if (L < 0.1) continue;
    stairs++;
    const w = st.width || 1.4;
    g.lineCap = 'butt';
    g.strokeStyle = STAIR;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(st.a.x, st.a.z);
    g.lineTo(st.b.x, st.b.z);
    g.stroke();
    const ux = (st.b.x - st.a.x) / L;
    const uz = (st.b.z - st.a.z) / L;
    g.strokeStyle = STAIR_RUNG;
    g.lineWidth = 0.08;
    g.beginPath();
    for (let u = 0.2; u < L; u += 0.4) {
      const cx = st.a.x + ux * u;
      const cz = st.a.z + uz * u;
      g.moveTo(cx - uz * (w / 2), cz + ux * (w / 2));
      g.lineTo(cx + uz * (w / 2), cz - ux * (w / 2));
    }
    g.stroke();
  }
  return { canvas: layer, ext, heightField: !!G, paths, stairs, ...stats };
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
    if (!cachedLayer) cachedLayer = buildLayer();
    layer = cachedLayer;
    dirty = true;
    draw();
  };
  const idle = typeof requestIdleCallback === 'function';
  if (!layer) buildTask = idle ? requestIdleCallback(build, { timeout: 800 }) : setTimeout(build, 60);
  let list = items.slice();
  let labels = null;
  let visited = new Set();
  let goal = null;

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

    // island: rotate the world so the camera's forward points up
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
    let goalDot = null;
    const rimAngles = []; // off-map hints already drawn, so a cluster far away shows as one dot
    /** A small white tick inside a dot of radius r. */
    const tick = (x, y, r) => {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.5, y + r * 0.02);
      ctx.lineTo(x - r * 0.12, y + r * 0.42);
      ctx.lineTo(x + r * 0.55, y - r * 0.4);
      ctx.lineWidth = Math.max(1.1 * u, r * 0.34);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    };
    // the goal is drawn last (on top), so it is never hidden behind a rim cluster
    const ordered = goal ? [...list.filter((it) => it.id !== goal), ...list.filter((it) => it.id === goal)] : list;
    for (const it of ordered) {
      const dx = it.x - px;
      const dz = it.z - pz;
      let sx = (dx * cs - dz * sn) * k;
      let sy = (dx * sn + dz * cs) * k;
      const d = Math.hypot(sx, sy);
      const off = d > rimR;
      if (off) {
        sx *= rimR / d;
        sy *= rimR / d;
        if (it.id !== last.near && it.id !== goal) {
          const ang = Math.atan2(sy, sx);
          if (rimAngles.some((b) => Math.abs(Math.atan2(Math.sin(ang - b), Math.cos(ang - b))) < 0.14))
            continue;
          rimAngles.push(ang);
        }
      }
      const done = visited.has(it.id);
      const dot = { x: c + sx, y: c + sy, color: COLORS[it.kind] || COLORS.about, off, done };
      if (it.id === last.near) {
        nearDot = dot;
        continue;
      }
      if (it.id === goal) goalDot = dot;
      const r = it.id === goal ? dotR * 1.25 : off ? dotR * 0.72 : done ? dotR * 1.08 : dotR;
      ctx.globalAlpha = off && it.id !== goal ? 0.55 : 1;
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, r, 0, Math.PI * 2);
      ctx.fillStyle = dot.color;
      ctx.fill();
      ctx.lineWidth = 1.3 * u;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      if (done && !off) tick(dot.x, dot.y, r);
    }
    ctx.globalAlpha = 1;
    if (goalDot) {
      // the tour's next board: a dark ring and a slow pulse round its dot
      const t = (now % 1600) / 1600;
      ctx.beginPath();
      ctx.arc(goalDot.x, goalDot.y, dotR * 2.15, 0, Math.PI * 2);
      ctx.lineWidth = 1.8 * u;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(goalDot.x, goalDot.y, dotR * (2.15 + 1.4 * t), 0, Math.PI * 2);
      ctx.globalAlpha = 0.6 * (1 - t);
      ctx.lineWidth = 1.6 * u;
      ctx.strokeStyle = goalDot.color;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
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
      if (nearDot.done) tick(nearDot.x, nearDot.y, dotR * 1.55);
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
      // the nearby dot and the goal ring pulse: redraw at about 30 fps even when standing still
      const pulse = (nearId != null || goal != null) && performance.now() - lastPulse > 32;
      if (!moved && !pulse) return;
      if (moved) last = { x: px, z: pz, yaw, near: nearId };
      draw();
    },
    setVisible(v) {
      wrap.style.display = v ? '' : 'none';
      if (v) dirty = true;
    },
    setVisited(ids) {
      visited = new Set(ids || []);
      dirty = true;
    },
    setGoal(id) {
      goal = id || null;
      dirty = true;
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

/**
 * For tests: what went into the island layer (null until it is built). land / outline / void count grid
 * samples; paths and stairs count the strokes drawn from the layout.
 */
export function minimapDebug() {
  if (!cachedLayer) return null;
  const { canvas, ext, heightField, paths, stairs, land, outline } = cachedLayer;
  return { canvas, ext, heightField, paths, stairs, land, outline, void: cachedLayer.void };
}

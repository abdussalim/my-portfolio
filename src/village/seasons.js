/**
 * Seasonal decorations for the village: which holiday is on, what to place where, and live effects.
 *
 * Dates are read in Asia/Jakarta (UTC+7, no DST), whatever the visitor's own time zone is.
 * `?season=<id>` (or `?season=none`) in the query string overrides the date, for testing.
 *
 * Models (public/models/season-*.glb) are static and baked by the world; createSeasonFx only
 * runs live effects (fireworks at New Year, drifting paper sparks at Imlek).
 */

export const SEASONS = ['christmas', 'newyear', 'imlek', 'lebaran', 'merdeka'];

const DAY = 86400000;
const JAKARTA_OFFSET = 7 * 3600000;

/**
 * Chinese New Year (Imlek), day 1 of the lunar year.
 * Checked Dec 2026 against travelchinaguide.com (2026–2030) and herongyang.com (2031–2035).
 */
const IMLEK = {
  2026: [2, 17],
  2027: [2, 6],
  2028: [1, 26],
  2029: [2, 13],
  2030: [2, 3],
  2031: [1, 23],
  2032: [2, 11],
  2033: [1, 31],
  2034: [2, 19],
  2035: [2, 8],
};

/**
 * Idul Fitri (1 Syawal) as Indonesia observes it.
 * - 2026-03-21: set by the government (sidang isbat, 19 Mar 2026; setneg.go.id / Antara).
 * - 2027-03-10: national holiday in the SKB 3 Menteri for 2027 (the government's planned date;
 *   the sidang isbat can still move it by a day).
 * - 2028–2035: ESTIMATES. Umm al-Qura date + 1 day, which is how Indonesia's MABIMS criteria came out
 *   in 2026 and 2027; the real date may be a day earlier. The window (−3 … +7 days) absorbs that.
 *   1454 H and 1455 H both fall in 2033 (January and December).
 */
const IDUL_FITRI = [
  [2026, 3, 21],
  [2027, 3, 10],
  [2028, 2, 27], // estimate
  [2029, 2, 15], // estimate
  [2030, 2, 5], // estimate
  [2031, 1, 25], // estimate
  [2032, 1, 15], // estimate
  [2033, 1, 3], // estimate
  [2033, 12, 24], // estimate
  [2034, 12, 13], // estimate
  [2035, 12, 2], // estimate
];

// when two windows overlap (e.g. Imlek and Lebaran in early 2030), the holiday whose main day is
// nearer wins; on a tie, the earlier one in this list
const PRIORITY = ['lebaran', 'imlek', 'newyear', 'christmas', 'merdeka'];

/** Day number (days since 1970-01-01) of a calendar date. */
const dayNum = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / DAY);

function windowsFor(year) {
  const w = [
    { id: 'christmas', start: dayNum(year, 12, 15), end: dayNum(year, 12, 27), main: dayNum(year, 12, 25) },
    { id: 'newyear', start: dayNum(year, 12, 28), end: dayNum(year + 1, 1, 3), main: dayNum(year + 1, 1, 1) },
    { id: 'merdeka', start: dayNum(year, 8, 1), end: dayNum(year, 8, 31), main: dayNum(year, 8, 17) },
  ];
  const im = IMLEK[year];
  if (im) {
    const main = dayNum(year, im[0], im[1]);
    // a week before, through Cap Go Meh (day 15 of the new year)
    w.push({ id: 'imlek', start: main - 7, end: main + 14, main });
  }
  for (const [y, m, d] of IDUL_FITRI) {
    if (y !== year) continue;
    const main = dayNum(y, m, d);
    w.push({ id: 'lebaran', start: main - 3, end: main + 7, main });
  }
  return w;
}

/**
 * The holiday on at `date` in Jakarta, or null.
 * @returns {'christmas'|'newyear'|'imlek'|'lebaran'|'merdeka'|null}
 */
export function currentSeason(date = new Date(), search = typeof location !== 'undefined' ? location.search : '') {
  if (search) {
    const q = new URLSearchParams(search).get('season');
    if (q) {
      const v = q.toLowerCase();
      if (v === 'none' || v === 'off') return null;
      if (SEASONS.includes(v)) return v;
    }
  }
  const t = date instanceof Date ? date.getTime() : new Date(date).getTime();
  if (!Number.isFinite(t)) return null;
  const today = Math.floor((t + JAKARTA_OFFSET) / DAY);
  const year = new Date(today * DAY).getUTCFullYear();
  let best = null;
  let bestDist = Infinity;
  for (const y of [year - 1, year]) {
    for (const w of windowsFor(y)) {
      if (today < w.start || today > w.end) continue;
      const dist = Math.abs(today - w.main);
      if (dist < bestDist || (dist === bestDist && PRIORITY.indexOf(w.id) < PRIORITY.indexOf(best))) {
        best = w.id;
        bestDist = dist;
      }
    }
  }
  return best;
}

const GREETINGS = {
  christmas: { en: 'Merry Christmas', id: 'Selamat Natal' },
  newyear: { en: 'Happy New Year', id: 'Selamat Tahun Baru' },
  imlek: { en: 'Happy Lunar New Year — Gong Xi Fa Cai', id: 'Selamat Tahun Baru Imlek — Gong Xi Fa Cai' },
  lebaran: { en: 'Happy Eid al-Fitr', id: 'Selamat Idul Fitri, mohon maaf lahir dan batin' },
  merdeka: { en: 'Happy Indonesian Independence Day', id: 'Dirgahayu Republik Indonesia' },
};

/** Short greeting for the season in 'en' or 'id'; null when no season. */
export function seasonGreeting(season, lang = 'id') {
  const g = season && GREETINGS[season];
  if (!g) return null;
  return g[lang === 'en' ? 'en' : 'id'];
}

/** Model file stems per season (GLBs in /models/). */
const KIT = {
  christmas: { centerpiece: ['season-christmas-tree', 1.2], gate: 'season-christmas-gate', lamp: 'season-christmas-post' },
  newyear: { centerpiece: ['season-newyear-star', 1.2], gate: 'season-newyear-gate', lamp: 'season-newyear-post' },
  imlek: {
    centerpiece: ['season-imlek-arch', 1.4],
    gate: 'season-imlek-gate',
    lamp: 'season-lantern-post',
    pole: ['season-lantern-post', 0.25],
  },
  lebaran: { centerpiece: ['season-lebaran', 1.4], gate: 'season-lebaran-gate', lamp: 'season-pelita-post' },
  merdeka: {
    centerpiece: ['season-merdeka-arch', 1.4],
    gate: 'season-merdeka-gate',
    lamp: 'season-umbul',
    pole: ['season-merdeka-pole', 0.3],
  },
};

/** Every GLB stem a season can use (for preloading). */
export function seasonModels(season) {
  const k = KIT[season];
  if (!k) return [];
  return [...new Set([k.centerpiece[0], k.gate, k.lamp, k.pole?.[0]].filter(Boolean))];
}

// small deterministic wobble so lamp items don't look stamped (radians)
const wobble = (i) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return (s - Math.floor(s) - 0.5) * 0.7;
};

/**
 * Where to put the season's models.
 * @param spots DECOR_SPOTS from layout.js: { centerpiece:{x,z,y}, gate:{x,z,y,ry}, lamps:[{x,z,y}], poles:[{x,z,y}], sky:{x,z} }
 * @returns {{name:string,x:number,z:number,y:number,ry:number,r?:number}[]} ry in radians (three.js Y);
 *   r is a collision radius, given only for the centerpiece and poles.
 */
export function seasonPlacements(season, spots) {
  const k = KIT[season];
  if (!k || !spots) return [];
  const out = [];
  const c = spots.centerpiece;
  if (c) out.push({ name: k.centerpiece[0], x: c.x, z: c.z, y: c.y ?? 0, ry: c.ry ?? 0, r: k.centerpiece[1] });
  const g = spots.gate;
  if (g && k.gate) out.push({ name: k.gate, x: g.x, z: g.z, y: g.y ?? 0, ry: g.ry ?? 0 });
  (spots.lamps || []).forEach((p, i) => {
    out.push({ name: k.lamp, x: p.x, z: p.z, y: p.y ?? 0, ry: (p.ry ?? 0) + wobble(i) });
  });
  if (k.pole) {
    (spots.poles || []).forEach((p, i) => {
      out.push({ name: k.pole[0], x: p.x, z: p.z, y: p.y ?? 0, ry: (p.ry ?? 0) + wobble(i + 50), r: k.pole[1] });
    });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Live effects
 * ---------------------------------------------------------------------------------------------- */

const POINT_VS = `
attribute float aSize;
attribute vec3 aColor;
varying vec3 vColor;
uniform float uScale;
void main(){
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.1), 0.0, 48.0);
  gl_Position = projectionMatrix * mv;
}`;

// soft round spark with a hot core
const SPARK_FS = `
varying vec3 vColor;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = smoothstep(1.0, 0.0, r);
  a = a * a + smoothstep(0.35, 0.0, r) * 0.8;
  gl_FragColor = vec4(vColor * a, 1.0);
}`;

// little paper square (rotated by screen position so they don't all line up)
const PAPER_FS = `
varying vec3 vColor;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float s = sin(gl_FragCoord.x * 0.013 + gl_FragCoord.y * 0.021);
  float c = cos(gl_FragCoord.x * 0.013 + gl_FragCoord.y * 0.021);
  vec2 q = abs(vec2(c * d.x - s * d.y, s * d.x + c * d.y));
  if (max(q.x, q.y) > 0.3) discard;
  gl_FragColor = vec4(vColor, 1.0);
}`;

const NOOP = { update() {}, dispose() {} };

/**
 * Live effects for the season.
 * @returns {{update(dt:number,t:number,camera:any,night:number):void, dispose():void}}
 */
export function createSeasonFx({ THREE, scene, season, spots, quality = {}, reducedMotion = false } = {}) {
  if (!THREE || !scene || !season || reducedMotion) return NOOP;
  if (season === 'newyear') return fireworks(THREE, scene, spots, quality);
  if (season === 'imlek') return paperSparks(THREE, scene, spots, quality);
  return NOOP;
}

function makePoints(THREE, n, fs, additive) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 300 } },
    vertexShader: POINT_VS,
    fragmentShader: fs,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;
  return { geo, mat, points, pos, col, size };
}

function fireworks(THREE, scene, spots, quality) {
  const N = quality.bloom ? 1500 : 600;
  const PER_BURST = quality.bloom ? 110 : 55;
  const { geo, mat, points, pos, col, size } = makePoints(THREE, N, SPARK_FS, true);
  scene.add(points);

  const vel = new Float32Array(N * 3);
  const base = new Float32Array(N * 3); // full-brightness colour
  const life = new Float32Array(N);
  const maxLife = new Float32Array(N);
  const kind = new Uint8Array(N); // 0 dead, 1 spark, 2 rocket, 3 glitter spark
  const burstScale = new Float32Array(N); // rocket: burst size multiplier
  let cursor = 0;
  let alive = 0;

  const PALETTE = [
    [1.0, 0.78, 0.32], // gold
    [0.45, 0.7, 1.0], // ice blue
    [1.0, 0.42, 0.5], // rose
    [0.6, 1.0, 0.7], // mint
  ];
  const sky = spots?.sky || { x: 0, z: 0 };
  const groundY = spots?.centerpiece?.y ?? 0;

  function take() {
    const i = cursor;
    cursor = (cursor + 1) % N;
    if (kind[i] === 0) alive++;
    return i;
  }

  function launch(small) {
    const i = take();
    const x = sky.x + (Math.random() - 0.5) * 24;
    const z = sky.z + (Math.random() - 0.5) * 24;
    pos[i * 3] = x;
    pos[i * 3 + 1] = groundY + 4;
    pos[i * 3 + 2] = z;
    const h = 25 + Math.random() * 20; // burst height above ground
    const tRise = 1.6;
    // v0 such that it climbs (h - 4) in tRise against drag-free gravity g=9
    const vy = (h - 4) / tRise + 0.5 * 9 * tRise;
    vel[i * 3] = (Math.random() - 0.5) * 2;
    vel[i * 3 + 1] = vy;
    vel[i * 3 + 2] = (Math.random() - 0.5) * 2;
    life[i] = maxLife[i] = tRise;
    kind[i] = 2;
    burstScale[i] = small ? 0.45 : 1;
    base[i * 3] = 1;
    base[i * 3 + 1] = 0.85;
    base[i * 3 + 2] = 0.6;
    size[i] = 0.9;
  }

  function burst(x, y, z, scale) {
    const c = PALETTE[(Math.random() * PALETTE.length) | 0];
    const c2 = Math.random() < 0.35 ? PALETTE[(Math.random() * PALETTE.length) | 0] : c;
    const n = Math.max(12, Math.round(PER_BURST * scale));
    const speed = (7 + Math.random() * 4) * (0.6 + 0.4 * scale);
    const glitter = Math.random() < 0.4;
    for (let k = 0; k < n; k++) {
      const i = take();
      // even-ish sphere (golden spiral) with a little jitter
      const u = (k + 0.5) / n;
      const phi = Math.acos(1 - 2 * u);
      const th = k * 2.39996 + Math.random() * 0.2;
      const sp = speed * (0.85 + Math.random() * 0.15);
      vel[i * 3] = Math.sin(phi) * Math.cos(th) * sp;
      vel[i * 3 + 1] = Math.cos(phi) * sp;
      vel[i * 3 + 2] = Math.sin(phi) * Math.sin(th) * sp;
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      const cc = k & 1 ? c2 : c;
      base[i * 3] = cc[0];
      base[i * 3 + 1] = cc[1];
      base[i * 3 + 2] = cc[2];
      life[i] = maxLife[i] = 1.6 + Math.random() * 0.8;
      kind[i] = glitter ? 3 : 1;
      size[i] = 1.6 * (0.7 + 0.3 * scale);
    }
  }

  let timer = 1.5;
  let dirty = true;

  function update(dt, t, camera, night = 0) {
    dt = Math.min(dt, 0.05);
    const nt = Math.max(0, Math.min(1, night));
    timer -= dt;
    if (timer <= 0) {
      // at night a burst every ~0.7–1.6 s, sometimes doubled; by day one small one every ~7–11 s
      const isNight = nt > 0.5;
      launch(!isNight);
      if (isNight && Math.random() < 0.3) launch(false);
      timer = isNight ? 0.7 + Math.random() * 0.9 : 7 + Math.random() * 4;
    }
    if (camera?.projectionMatrix) {
      // keep points about the same on-screen size whatever the fov
      mat.uniforms.uScale.value = 300 * camera.projectionMatrix.elements[5];
    }
    if (alive === 0) {
      if (dirty) {
        geo.attributes.aColor.needsUpdate = true;
        geo.attributes.aSize.needsUpdate = true;
        dirty = false;
      }
      return;
    }
    const drag = Math.exp(-1.4 * dt);
    const bright = 0.55 + 0.45 * nt; // a little dimmer against the day sky
    for (let i = 0; i < N; i++) {
      const k = kind[i];
      if (k === 0) continue;
      life[i] -= dt;
      const j = i * 3;
      if (life[i] <= 0) {
        kind[i] = 0;
        alive--;
        col[j] = col[j + 1] = col[j + 2] = 0;
        size[i] = 0;
        if (k === 2) burst(pos[j], pos[j + 1], pos[j + 2], burstScale[i]);
        continue;
      }
      if (k === 2) {
        vel[j + 1] -= 9 * dt;
      } else {
        vel[j] *= drag;
        vel[j + 1] = vel[j + 1] * drag - 3.2 * dt;
        vel[j + 2] *= drag;
      }
      pos[j] += vel[j] * dt;
      pos[j + 1] += vel[j + 1] * dt;
      pos[j + 2] += vel[j + 2] * dt;
      const f = life[i] / maxLife[i];
      let a = k === 2 ? 0.8 : f * f * (3 - 2 * f);
      if (k === 3 && f < 0.6) a *= 0.4 + 0.6 * (Math.sin(t * 40 + i * 1.7) > 0 ? 1 : 0);
      a *= bright;
      col[j] = base[j] * a;
      col[j + 1] = base[j + 1] * a;
      col[j + 2] = base[j + 2] * a;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aColor.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    dirty = true;
  }

  return {
    update,
    dispose() {
      scene.remove(points);
      geo.dispose();
      mat.dispose();
    },
  };
}

function paperSparks(THREE, scene, spots, quality) {
  const N = quality.lowRes ? 60 : 120;
  const { geo, mat, points, pos, col, size } = makePoints(THREE, N, PAPER_FS, false);
  scene.add(points);
  const c = spots?.centerpiece || { x: 0, z: 0, y: 0 };
  const cy = c.y ?? 0;
  const R = 6;
  const H = 6;
  const ang = new Float32Array(N);
  const rad = new Float32Array(N);
  const hgt = new Float32Array(N);
  const spd = new Float32Array(N);
  const COLS = [
    [0.86, 0.16, 0.14],
    [0.95, 0.3, 0.2],
    [0.98, 0.76, 0.3], // gold flecks
  ];
  for (let i = 0; i < N; i++) {
    ang[i] = Math.random() * Math.PI * 2;
    rad[i] = 1.2 + Math.random() * (R - 1.2);
    hgt[i] = Math.random() * H;
    spd[i] = 0.25 + Math.random() * 0.35;
    const cc = COLS[i % 7 === 0 ? 2 : i & 1];
    col[i * 3] = cc[0];
    col[i * 3 + 1] = cc[1];
    col[i * 3 + 2] = cc[2];
    size[i] = 0.09 + Math.random() * 0.06;
  }
  geo.attributes.aColor.needsUpdate = true;
  geo.attributes.aSize.needsUpdate = true;

  function update(dt, t, camera) {
    dt = Math.min(dt, 0.05);
    if (camera?.projectionMatrix) mat.uniforms.uScale.value = 300 * camera.projectionMatrix.elements[5];
    for (let i = 0; i < N; i++) {
      // slow drift down and round, like paper bits after firecrackers, with a flutter
      hgt[i] -= spd[i] * dt;
      ang[i] += dt * 0.08 * (i & 1 ? 1 : -1);
      if (hgt[i] < 0) {
        hgt[i] = H;
        ang[i] = Math.random() * Math.PI * 2;
        rad[i] = 1.2 + Math.random() * (R - 1.2);
      }
      const fl = Math.sin(t * 2.3 + i * 0.9) * 0.25;
      pos[i * 3] = c.x + Math.cos(ang[i]) * rad[i] + fl;
      pos[i * 3 + 1] = cy + 0.2 + hgt[i];
      pos[i * 3 + 2] = c.z + Math.sin(ang[i]) * rad[i] + Math.cos(t * 1.9 + i) * 0.2;
    }
    geo.attributes.position.needsUpdate = true;
  }

  return {
    update,
    dispose() {
      scene.remove(points);
      geo.dispose();
      mat.dispose();
    },
  };
}

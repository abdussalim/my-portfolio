/**
 * Sound for the island, all synthesised with the Web Audio API (no audio files).
 *
 *   ambience  wind with gusts (louder at the island's rim and up on the crown), leaves, birds by day,
 *             crickets, frogs and an owl at night
 *   water     the waterfall off the east edge, the stream (louder at its cascades), the pond's drips, the
 *             water wheel's paddles and creaks, the windmill's blades: each placed in the world, with gain by
 *             distance and stereo pan from the camera's yaw
 *   feet      steps timed from the player's speed (the same stride as the walk cycle in player.js), shaped by
 *             the surface (grass, dirt, stone, wood, water), a push-off whoosh on a jump, a thud on landing
 *   music     slow generative pentatonic: a warm pad and plucked notes (Karplus-Strong, rendered once), another
 *             key and tempo at night, quieter while a board is open; a seasonal touch (bells at Christmas, a gong
 *             at Imlek, a bedug at Lebaran, distant fireworks on New Year's nights)
 *
 * Light: three noise buffers and three instrument samples are made once; about twenty nodes stay alive (the
 * loops); one-shots are a few short-lived nodes each. Continuous parameters update at ~12 Hz. The context is
 * suspended while muted, off-screen or in a hidden tab. Nothing starts before start() is called from a gesture.
 *
 * The pure helpers (step timing, distance gain, pan, surface parameters) are exported for tests.
 */

import { HOUSES, ISLAND_OUTLINE, TIERS, WATER, tierAt } from './layout.js';

export const SOUND_KEY = 'village-sound';
const MASTER = 0.85;

// placed by hand in scripts/gen-village.mjs (not exported by layout.js)
const WINDMILL = { x: -17.4, z: 6.0, y: TIERS[0] + 2 };
const OLD_TREE = { x: -6.6, z: -2.4, y: TIERS[1] + 3 };

// ------------------------------------------------------------------------------------------- pure helpers

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Distance (m) between footfalls: half the animation's cycle (player.js), walk 1.35 m, run 2.1 m. */
export function strideFor(speed, running) {
  const run = running ? 1 : clamp((speed - 3.2) / 2.2, 0, 1);
  return 0.675 + (1.05 - 0.675) * run;
}

/**
 * Advance the step clock. acc: metres walked since the last footfall. Returns { acc, step }.
 * Standing still primes the clock so the first footfall comes soon after setting off; no steps in the air.
 */
export function advanceSteps(acc, speed, dt, running, air) {
  const stride = strideFor(speed, running);
  if (air) return { acc: Math.min(acc, stride * 0.8), step: false };
  if (speed < 0.35) return { acc: stride * 0.7, step: false };
  const next = acc + speed * dt;
  if (next >= stride) return { acc: next - stride * Math.floor(next / stride), step: true };
  return { acc: next, step: false };
}

/** Inverse-distance gain: 1 inside ref, (ref/d)^rolloff beyond, fading to 0 over the last 30% before max. */
export function distanceGain(d, ref, max, rolloff = 1) {
  if (!(d < max)) return 0;
  const g = d <= ref ? 1 : (ref / d) ** rolloff;
  const fade = d > max * 0.7 ? (max - d) / (max * 0.3) : 1;
  return g * fade;
}

/**
 * Stereo pan (-1 left .. 1 right) of a source dx, dz (metres, world) away from the listener, for a camera at
 * yaw (0: south of the player, looking north). Close sources pan less, so nothing jumps between ears.
 */
export function panFor(dx, dz, yaw) {
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const side = dx * Math.cos(yaw) - dz * Math.sin(yaw); // along the camera's right vector
  return clamp((side / d) * 0.85 * Math.min(1, d / 1.5), -0.85, 0.85);
}

/** 1 when the source is in front of the camera, 0 straight behind (used to darken sounds behind you). */
export function frontness(dx, dz, yaw) {
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 1;
  return 0.5 - 0.5 * ((dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d);
}

const SURFACES = {
  // noise: buffer; filter, freq, q: its shape; attack, decay (s); gain; grains: crunchy sub-hits
  // thump: a low sine under the hit (Hz, 0 = none) with thumpGain, thumpDecay, thumpDrop (pitch ratio)
  grass: { noise: 'pink', filter: 'bandpass', freq: 2400, q: 0.7, attack: 0.018, decay: 0.12, gain: 0.16, grains: 1, thump: 0 },
  dirt: { noise: 'white', filter: 'bandpass', freq: 1300, q: 1.1, attack: 0.003, decay: 0.05, gain: 0.2, grains: 4, grainGap: 0.016, thump: 95, thumpGain: 0.12, thumpDecay: 0.06, thumpDrop: 0.7 },
  stone: { noise: 'white', filter: 'bandpass', freq: 3300, q: 2.2, attack: 0.001, decay: 0.03, gain: 0.2, grains: 2, grainGap: 0.012, thump: 160, thumpGain: 0.16, thumpDecay: 0.045, thumpDrop: 0.6 },
  wood: { noise: 'white', filter: 'bandpass', freq: 1400, q: 4.5, attack: 0.001, decay: 0.05, gain: 0.13, grains: 1, thump: 200, thumpGain: 0.3, thumpDecay: 0.1, thumpDrop: 0.78 },
  water: { noise: 'pink', filter: 'lowpass', freq: 2800, sweepTo: 650, q: 1.2, attack: 0.012, decay: 0.2, gain: 0.26, grains: 1, thump: 0, bubble: true },
};
export const SURFACE_KINDS = Object.keys(SURFACES);

/**
 * Footstep parameters for a surface. rand: () => 0..1 for the small per-step variation (pass () => 0.5 for the
 * base values). Running hits harder and shorter; intensity scales the gain (a landing uses > 1).
 */
export function surfaceParams(surface, running = false, rand = Math.random, intensity = 1) {
  const s = SURFACES[surface] || SURFACES.grass;
  const v = (k) => 1 + (rand() - 0.5) * k;
  const run = running ? 1 : 0;
  return {
    ...s,
    surface: SURFACES[surface] ? surface : 'grass',
    freq: s.freq * v(0.22) * (1 + 0.1 * run),
    sweepTo: s.sweepTo ? s.sweepTo * v(0.2) : 0,
    decay: s.decay * v(0.2) * (1 - 0.15 * run),
    gain: s.gain * v(0.25) * (1 + 0.35 * run) * intensity,
    thump: s.thump ? s.thump * v(0.12) : 0,
    thumpGain: (s.thumpGain || 0) * (1 + 0.3 * run) * intensity,
  };
}

/** Landing strength 0.15..1 from the height fallen (m). */
export function landingStrength(fall) {
  return clamp((fall - 0.1) / 2.4, 0.15, 1);
}

/** Closest point of a polyline to p: { x, z, d, i } (i: segment index). */
export function nearestOnPolyline(p, pts) {
  let best = { x: pts[0].x, z: pts[0].z, d: Number.POSITIVE_INFINITY, i: 0 };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    const x = a.x + dx * t;
    const z = a.z + dz * t;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < best.d) best = { x, z, d, i };
  }
  return best;
}

/** Distance from p to the island's rim (its outline, closed). */
export function edgeDistance(p, outline = ISLAND_OUTLINE) {
  return nearestOnPolyline(p, [...outline, outline[0]]).d;
}

/** The stream as weighted sample points (every 0.3 m): cascades where it drops a terrace, the spring, the outlet. */
export function waterSamples() {
  const out = [{ x: WATER.spring.x, z: WATER.spring.z, y: WATER.spring.y, w: 0.9 }];
  const runs = [[WATER.spring, ...WATER.stream, WATER.pond], WATER.outlet];
  for (const pts of runs) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      for (let t = 0; t < L; t += 0.3) {
        const q = { x: a.x + ((b.x - a.x) * t) / L, z: a.z + ((b.z - a.z) * t) / L };
        const y = tierAt(q);
        const ahead = tierAt({ x: q.x + ((b.x - a.x) / L) * 0.6, z: q.z + ((b.z - a.z) / L) * 0.6 });
        out.push({ ...q, y, w: ahead < y ? 2.2 : 1 });
      }
    }
  }
  return out;
}

/** MIDI note to Hz */
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

const MOODS = {
  day: {
    beat: 60 / 70,
    chords: [
      [50, 57, 64, 66], // Dadd9
      [47, 54, 57, 62], // Bm7
      [43, 50, 59, 66], // Gmaj7
      [45, 52, 59, 64], // Asus2
    ],
    scale: [62, 64, 66, 69, 71, 74, 76, 78, 81], // D major pentatonic
    density: 0.42,
    offbeat: 0.16,
    padCut: 900,
  },
  night: {
    beat: 60 / 56,
    chords: [
      [50, 57, 64, 65], // Dm(add9)
      [46, 53, 57, 62], // Bbmaj7
      [43, 50, 58, 65], // Gm7
      [45, 52, 60, 64], // Am7
    ],
    scale: [57, 60, 62, 65, 67, 69, 72, 74, 77], // D minor pentatonic, lower
    density: 0.26,
    offbeat: 0,
    padCut: 560,
  },
};
export const moodFor = (night) => (night > 0.5 ? 'night' : 'day');

// ------------------------------------------------------------------------------------------- sample synthesis

function makeNoise(ctx, kind, seconds) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'white') d[i] = w * 0.5;
    else if (kind === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12;
    } else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    }
  }
  // cross-fade the tail into the head so the loop has no seam
  const f = Math.min(4096, n >> 3);
  for (let i = 0; i < f; i++) {
    const t = i / f;
    d[i] = d[i] * t + d[n - f + i] * (1 - t);
  }
  return { buf, len: n - f };
}

/** Plucked string (Karplus-Strong) at 220 Hz; other notes play it back faster or slower. */
function makePluck(ctx, bright) {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * 2.6);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const N = Math.round(sr / 220);
  let lp = 0;
  for (let i = 0; i < N; i++) {
    lp += ((Math.random() * 2 - 1) - lp) * (bright ? 0.7 : 0.45);
    d[i] = lp * 0.6;
  }
  const damp = bright ? 0.9965 : 0.9945;
  for (let i = N; i < n; i++) d[i] = 0.5 * (d[i - N] + d[Math.max(0, i - N - 1)]) * damp;
  for (let i = 0; i < 64; i++) d[i] *= i / 64;
  return buf;
}

/** Additive sample from partials [ratio, amp, decay s]; base Hz; seconds; attack s. */
function makePartials(ctx, base, partials, seconds, attack = 0.004) {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  for (const [ratio, amp, decay, beat = 0] of partials) {
    const w = (2 * Math.PI * base * ratio) / sr;
    const wb = (2 * Math.PI * beat) / sr;
    const k = Math.exp(-1 / (decay * sr));
    let e = amp;
    for (let i = 0; i < n; i++) {
      d[i] += Math.sin(w * i) * e * (beat ? 0.75 + 0.25 * Math.cos(wb * i) : 1);
      e *= k;
    }
  }
  const a = Math.floor(attack * sr);
  for (let i = 0; i < a; i++) d[i] *= i / a;
  return buf;
}

// ------------------------------------------------------------------------------------------- the engine

/**
 * @param {object} o
 * @param {() => any} o.getState world.js audioState(): { x, y, z, yaw, speed, running, air, landed, surface,
 *   night, playing, focus } or null (silence)
 * @param {string|null} [o.season] 'christmas' | 'newyear' | 'imlek' | 'lebaran' | 'merdeka' | null
 * @param {boolean} [o.autoUpdate] drive update() with requestAnimationFrame (default true)
 */
export function createAudio({ getState, season = null, autoUpdate = true }) {
  const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
  let muted = false;
  try {
    muted = window.localStorage.getItem(SOUND_KEY) === 'off';
  } catch (_) {
    /* storage may be blocked */
  }
  let started = false; // start() was called from a gesture
  let active = true; // the village is on screen
  let ctx = null;
  let nodes = null;
  let raf = 0;
  let lastT = 0;
  let suspendTimer = 0;
  let disposed = false;
  const R = Math.random;

  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const audible = () => started && !muted && active && !hidden() && !disposed;

  // --- one-time setup, on the first gesture with sound on
  function build() {
    if (!AC) return false;
    try {
      ctx = new AC({ latencyHint: 'balanced' });
    } catch (_) {
      return false;
    }
    const master = ctx.createGain();
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    master.connect(comp).connect(ctx.destination);
    const bus = (v) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(master);
      return g;
    };
    const amb = bus(1);
    const sfx = bus(1);
    const music = bus(0);

    const noise = { white: makeNoise(ctx, 'white', 1), pink: makeNoise(ctx, 'pink', 2.5), brown: makeNoise(ctx, 'brown', 2.5) };
    const pan = (out) => {
      if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.connect(out);
        return p;
      }
      const g = ctx.createGain(); // no StereoPannerNode (old Safari): centre
      g.connect(out);
      g.pan = { value: 0, setTargetAtTime() {} };
      return g;
    };
    const loop = (kind) => {
      const s = ctx.createBufferSource();
      s.buffer = noise[kind].buf;
      s.loop = true;
      s.loopEnd = noise[kind].len / ctx.sampleRate;
      s.start(0, R() * s.loopEnd);
      return s;
    };
    const filt = (type, f, q = 0.7) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };
    const gain0 = () => {
      const g = ctx.createGain();
      g.gain.value = 0;
      return g;
    };

    // wind: brown noise body + a thin whistle at the rim
    const windPan = pan(amb);
    const windG = gain0();
    const windF = filt('lowpass', 500, 0.6);
    loop('brown').connect(windF).connect(windG).connect(windPan);
    const whistleG = gain0();
    const whistleF = filt('bandpass', 1700, 7);
    loop('pink').connect(whistleF).connect(whistleG).connect(windPan);
    // leaves: bright pink noise, swelling with the gusts
    const leavesG = gain0();
    loop('pink').connect(filt('highpass', 3600, 0.5)).connect(leavesG).connect(amb);
    // waterfall: roar + rumble, darker when behind you
    const fallPan = pan(amb);
    const fallG = gain0();
    const fallF = filt('lowpass', 1500, 0.5);
    loop('pink').connect(fallF).connect(fallG).connect(fallPan);
    const rumbleG = gain0();
    loop('brown').connect(filt('lowpass', 260, 0.7)).connect(rumbleG).connect(fallPan);
    // stream: noise through two resonant bands whose centres jitter (babble)
    const streamPan = pan(amb);
    const streamG = gain0();
    const sSrc = loop('pink');
    const bands = [filt('bandpass', 700, 6), filt('bandpass', 1300, 8)];
    for (const b of bands) sSrc.connect(b).connect(streamG);
    streamG.connect(streamPan);
    // pond: a soft trickle where the outlet leaves it
    const pondPan = pan(amb);
    const pondG = gain0();
    loop('pink').connect(filt('bandpass', 2600, 1.4)).connect(pondG).connect(pondPan);

    // music: pad filter (slow LFO on its cutoff), plucks with a feedback echo
    const padF = filt('lowpass', 900, 0.5);
    const padG = ctx.createGain();
    padG.gain.value = 0.5;
    padF.connect(padG).connect(music);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.045;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 160;
    lfo.connect(lfoG).connect(padF.frequency);
    lfo.start();
    const pluckBus = ctx.createGain();
    pluckBus.gain.value = 1;
    pluckBus.connect(music);
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.46;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.38;
    const dF = filt('lowpass', 2200, 0.5);
    pluckBus.connect(delay);
    delay.connect(dF).connect(fb).connect(delay);
    dF.connect(wet).connect(music);

    nodes = {
      master, amb, sfx, music, noise, pan, filt,
      windPan, windG, windF, whistleG, whistleF, leavesG,
      fallPan, fallG, fallF, rumbleG,
      streamPan, streamG, bands, pondPan, pondG,
      padF, pluckBus,
      pluck: makePluck(ctx, season === 'imlek'),
      bell: season === 'christmas' ? makePartials(ctx, 880, [[1, 0.5, 1.6], [2.0, 0.22, 0.9], [2.76, 0.18, 0.6], [5.4, 0.08, 0.3], [8.9, 0.04, 0.15]], 2.2) : null,
      gong: season === 'imlek' ? makePartials(ctx, 98, [[1, 0.42, 3.2, 0.6], [1.48, 0.25, 2.4, 0.9], [1.97, 0.2, 1.8], [2.53, 0.12, 1.2, 1.4], [3.18, 0.08, 0.8]], 4.5, 0.06) : null,
    };
    return true;
  }

  // --- world bookkeeping
  const samples = waterSamples();
  const perches = [...HOUSES.map((h) => ({ x: h.house.x, z: h.house.z, y: h.house.y + 3 })), OLD_TREE, WINDMILL];
  const sim = {
    acc: 0.4,
    prevAir: false,
    airY: 0,
    airTop: 0,
    airTime: 0,
    jumped: false,
    landCool: 0,
    gust: 1,
    gustGoal: 1,
    gustIn: 0,
    paramIn: 0,
    babbleIn: 0,
    bird: 2,
    insects: 1,
    frog: 3,
    owl: 12,
    drip: 1,
    wheel: 0,
    creak: 2,
    mill: 0,
    firework: 6,
    beatAt: 0,
    beatN: 0,
    melody: 3,
    mood: 'day',
    musicLevel: 0,
    state: null,
  };

  // --- one-shots
  const now = () => ctx.currentTime;
  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, decay / 3);
  }
  /** Filtered noise hit. hits: extra [delay s, level] sub-hits on the same nodes (a crunch), not new nodes. */
  function burst(kind, t, { type, filter, freq, q, attack, decay, gain, sweepTo }, out, hits = null) {
    const nb = nodes.noise[kind];
    const s = ctx.createBufferSource();
    s.buffer = nb.buf;
    const f = nodes.filt(type || filter || "bandpass", freq, q);
    if (sweepTo) f.frequency.setTargetAtTime(sweepTo, t, decay / 2);
    const g = ctx.createGain();
    env(g, t, gain, attack, decay);
    let end = t + attack + decay * 2;
    if (hits)
      for (const [at, k] of hits) {
        const h = t + at;
        g.gain.setTargetAtTime(gain * k, h, 0.0015);
        g.gain.setTargetAtTime(0, h + 0.004, decay / 3);
        end = Math.max(end, h + decay * 2);
      }
    s.connect(f).connect(g).connect(out);
    const dur = end - t;
    s.start(t, R() * Math.max(0, nb.len / ctx.sampleRate - dur - 0.05), dur);
  }
  function tone(t, { type = 'sine', f0, f1 = f0, glide = 0.05, peak, attack = 0.005, decay = 0.1, out, filter }) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + glide);
    const g = ctx.createGain();
    env(g, t, peak, attack, decay);
    if (filter) o.connect(filter).connect(g);
    else o.connect(g);
    g.connect(out);
    o.start(t);
    o.stop(t + attack + decay * 2);
    return o;
  }
  function placed(src, st, gainScale = 1) {
    const dx = src.x - st.x;
    const dz = src.z - st.z;
    const d = Math.hypot(dx, dz, ((src.y ?? st.y) - st.y) * 0.7);
    const p = nodes.pan(nodes.amb);
    p.pan.value = panFor(dx, dz, st.yaw || 0);
    return { out: p, d, scale: gainScale, release: () => setTimeout(() => p.disconnect(), 4000) };
  }

  function step(st, intensity = 1) {
    const p = surfaceParams(st.surface, st.running, R, intensity);
    const t = now() + 0.005;
    const hits = [];
    for (let i = 1; i < p.grains; i++) hits.push([i * (p.grainGap || 0) * (0.7 + R() * 0.6), 0.55 + R() * 0.3]);
    burst(p.noise, t, p, nodes.sfx, hits.length ? hits : null);
    if (p.thump) tone(t, { f0: p.thump, f1: p.thump * p.thumpDrop, glide: p.thumpDecay, peak: p.thumpGain, attack: 0.002, decay: p.thumpDecay, out: nodes.sfx });
    if (p.bubble) tone(t + 0.05 + R() * 0.05, { f0: 500 + R() * 300, f1: 1100 + R() * 500, glide: 0.06, peak: 0.05 * intensity, decay: 0.07, out: nodes.sfx });
  }
  function landing(st, fall) {
    const k = landingStrength(fall);
    const t = now() + 0.005;
    tone(t, { f0: 105, f1: 42, glide: 0.16, peak: 0.18 + 0.4 * k, attack: 0.003, decay: 0.14 + 0.12 * k, out: nodes.sfx });
    step(st, 1 + k * 0.9);
  }
  function whoosh() {
    burst('pink', now() + 0.01, { type: 'bandpass', freq: 450, q: 1.1, attack: 0.05, decay: 0.2, gain: 0.07, sweepTo: 1500 }, nodes.sfx);
  }

  function bird(st, dayness) {
    const perch = R() < 0.55 ? perches[Math.floor(R() * perches.length)] : null;
    const a = R() * Math.PI * 2;
    const r = 5 + R() * 16;
    const src = perch || { x: st.x + Math.cos(a) * r, z: st.z + Math.sin(a) * r, y: st.y + 3 };
    const pl = placed(src, st);
    const g = 0.11 * distanceGain(pl.d, 4, 40) * dayness;
    if (g < 0.004) return;
    const t = now() + 0.02;
    const species = Math.floor(R() * 5);
    if (species === 0) {
      // whistler: 2-4 falling whistles
      let f = 2500 + R() * 900;
      const n = 2 + Math.floor(R() * 3);
      for (let i = 0; i < n; i++, f *= 0.87) tone(t + i * 0.26, { f0: f, f1: f * 0.93, glide: 0.16, peak: g, attack: 0.02, decay: 0.15, out: pl.out });
    } else if (species === 1) {
      // trill: one tone, pulsed
      const o = ctx.createOscillator();
      const f = 3600 + R() * 1100;
      o.frequency.setValueAtTime(f, t);
      const n = 9 + Math.floor(R() * 7);
      const rate = 1 / (18 + R() * 6);
      o.frequency.linearRampToValueAtTime(f * 0.9, t + n * rate);
      const gg = ctx.createGain();
      gg.gain.setValueAtTime(0, t);
      for (let i = 0; i < n; i++) {
        gg.gain.setValueAtTime(0, t + i * rate);
        gg.gain.linearRampToValueAtTime(g * 0.8, t + i * rate + rate * 0.3);
        gg.gain.linearRampToValueAtTime(0, t + i * rate + rate * 0.9);
      }
      o.connect(gg).connect(pl.out);
      o.start(t);
      o.stop(t + n * rate + 0.05);
    } else if (species === 2) {
      // chirps: quick upward sweeps
      const n = 2 + Math.floor(R() * 2);
      for (let i = 0; i < n; i++) tone(t + i * 0.14, { f0: 2200 + R() * 300, f1: 4200 + R() * 600, glide: 0.06, peak: g * 0.9, attack: 0.005, decay: 0.06, out: pl.out });
    } else if (species === 3) {
      // dove: hoo-HOOO-hoo, low and soft
      const f = 480 + R() * 80;
      const lp = nodes.filt('lowpass', 900);
      lp.connect(pl.out);
      [0.22, 0.42, 0.28].forEach((dur, i) => {
        const at = t + [0, 0.32, 0.86][i];
        tone(at, { f0: f * (i === 1 ? 1.06 : 1), f1: f * 0.94, glide: dur, peak: g * 1.4, attack: 0.05, decay: dur, out: lp });
      });
    } else {
      // warbler: a vibrato phrase
      const o = ctx.createOscillator();
      const f = 2700 + R() * 800;
      o.frequency.value = f;
      const vib = ctx.createOscillator();
      vib.frequency.value = 10 + R() * 6;
      const vg = ctx.createGain();
      vg.gain.value = 260 + R() * 200;
      vib.connect(vg).connect(o.frequency);
      const gg = ctx.createGain();
      const dur = 0.45 + R() * 0.4;
      gg.gain.setValueAtTime(0, t);
      gg.gain.linearRampToValueAtTime(g * 0.8, t + 0.05);
      gg.gain.setValueAtTime(g * 0.8, t + dur - 0.1);
      gg.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(gg).connect(pl.out);
      o.start(t);
      vib.start(t);
      o.stop(t + dur + 0.02);
      vib.stop(t + dur + 0.02);
    }
    pl.release();
  }
  function cricket(st, night) {
    const a = R() * Math.PI * 2;
    const r = 2 + R() * 9;
    const pl = placed({ x: st.x + Math.cos(a) * r, z: st.z + Math.sin(a) * r, y: st.y }, st);
    const g = 0.035 * night * distanceGain(pl.d, 2, 16);
    const o = ctx.createOscillator();
    const f = 4200 + R() * 700;
    o.frequency.value = f;
    const gg = ctx.createGain();
    const t = now() + 0.02;
    gg.gain.setValueAtTime(0, t);
    const chirps = 2 + Math.floor(R() * 3);
    for (let c = 0; c < chirps; c++)
      for (let i = 0; i < 3; i++) {
        const at = t + c * 0.32 + i * 0.03;
        gg.gain.setValueAtTime(0, at);
        gg.gain.linearRampToValueAtTime(g, at + 0.006);
        gg.gain.linearRampToValueAtTime(0, at + 0.02);
      }
    o.connect(gg).connect(pl.out);
    o.start(t);
    o.stop(t + chirps * 0.32 + 0.05);
    pl.release();
  }
  function frog(st, night) {
    const src = { x: WATER.pond.x + (R() - 0.5) * 2.5, z: WATER.pond.z + (R() - 0.5) * 2.5, y: WATER.pond.y };
    const pl = placed(src, st);
    const g = 0.09 * night * distanceGain(pl.d, 2.5, 26);
    if (g < 0.003) return pl.release();
    const t = now() + 0.02;
    const bp = nodes.filt('bandpass', 650 + R() * 200, 3);
    bp.connect(pl.out);
    const f = 170 + R() * 80;
    const n = 2 + Math.floor(R() * 2);
    for (let i = 0; i < n; i++) tone(t + i * 0.12, { type: 'sawtooth', f0: f, f1: f * 0.8, glide: 0.07, peak: g, attack: 0.008, decay: 0.06, out: bp });
    pl.release();
  }
  function owl(st, night) {
    const a = R() * Math.PI * 2;
    const pl = placed({ x: st.x + Math.cos(a) * 18, z: st.z + Math.sin(a) * 18, y: st.y + 4 }, st);
    const g = 0.06 * night;
    const t = now() + 0.02;
    const lp = nodes.filt('lowpass', 700);
    lp.connect(pl.out);
    tone(t, { f0: 400, f1: 380, glide: 0.3, peak: g, attack: 0.04, decay: 0.3, out: lp });
    tone(t + 0.55, { f0: 410, f1: 360, glide: 0.6, peak: g * 1.1, attack: 0.05, decay: 0.55, out: lp });
    pl.release();
  }
  function drip(st) {
    const src = { x: WATER.pond.x + (R() - 0.5) * 2, z: WATER.pond.z + (R() - 0.5) * 2, y: WATER.pond.y };
    const pl = placed(src, st);
    const g = 0.07 * distanceGain(pl.d, 1.5, 14, 1.4);
    if (g > 0.003) {
      const f = 800 + R() * 900;
      tone(now() + 0.01, { f0: f, f1: f * 1.7, glide: 0.04, peak: g, attack: 0.002, decay: 0.07, out: pl.out });
    }
    pl.release();
  }
  function paddle(st) {
    const pl = placed({ ...WATER.wheel, y: TIERS[0] }, st);
    const g = 0.12 * distanceGain(pl.d, 2, 22, 1.3);
    if (g > 0.003) burst('pink', now() + 0.01, { type: 'bandpass', freq: 1100 + R() * 500, q: 1, attack: 0.01, decay: 0.16, gain: g, sweepTo: 500 }, pl.out);
    pl.release();
  }
  function creak(src, st, max) {
    const pl = placed(src, st);
    const g = 0.05 * distanceGain(pl.d, 2, max, 1.3);
    if (g > 0.003) {
      const bp = nodes.filt('bandpass', 850 + R() * 300, 9);
      bp.connect(pl.out);
      const f = 130 + R() * 60;
      tone(now() + 0.01, { type: 'sawtooth', f0: f, f1: f * (0.75 + R() * 0.5), glide: 0.35, peak: g, attack: 0.08, decay: 0.3, out: bp });
    }
    pl.release();
  }
  function millBlade(st) {
    const pl = placed(WINDMILL, st);
    const g = 0.05 * distanceGain(pl.d, 2.5, 18, 1.2) * sim.gust;
    if (g > 0.003) burst('brown', now() + 0.01, { type: 'bandpass', freq: 420, q: 0.9, attack: 0.18, decay: 0.25, gain: g * 3 }, pl.out);
    pl.release();
  }
  function firework(st) {
    const a = R() * Math.PI * 2;
    const pl = placed({ x: st.x + Math.cos(a) * 35, z: st.z + Math.sin(a) * 35, y: st.y + 20 }, st);
    const t = now() + 0.02;
    tone(t, { f0: 700, f1: 2300, glide: 0.9, peak: 0.012, attack: 0.1, decay: 0.8, out: pl.out });
    const bang = t + 1.0;
    burst('white', bang, { type: 'lowpass', freq: 1400, q: 0.7, attack: 0.002, decay: 0.35, gain: 0.12, sweepTo: 300 }, pl.out);
    tone(bang, { f0: 80, f1: 40, glide: 0.2, peak: 0.1, attack: 0.002, decay: 0.25, out: pl.out });
    for (let i = 0; i < 7; i++) burst('white', bang + 0.25 + R() * 0.7, { type: 'highpass', freq: 3000, q: 0.7, attack: 0.001, decay: 0.02, gain: 0.03, sweepTo: 0 }, pl.out);
    setTimeout(() => pl.out.disconnect(), 4000);
  }

  // --- music
  function playSample(buf, t, rate, peak, panV, out) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = peak;
    const p = nodes.pan(out);
    p.pan.value = panV;
    s.connect(g).connect(p);
    s.start(t);
    s.onended = () => p.disconnect();
  }
  function padChord(notes, t, dur, mood) {
    nodes.padF.frequency.setTargetAtTime(MOODS[mood].padCut, t, 2);
    notes.forEach((m, i) => {
      const g = ctx.createGain();
      const peak = 0.055 / (1 + i * 0.25);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + 2.6);
      g.gain.setValueAtTime(peak, t + dur);
      g.gain.linearRampToValueAtTime(0, t + dur + 3);
      g.connect(nodes.padF);
      const voices = i >= 2 ? [-5, 5] : [0];
      for (const cents of voices) {
        const o = ctx.createOscillator();
        o.type = i === 0 ? 'sine' : 'triangle';
        o.frequency.value = hz(m);
        o.detune.value = cents;
        o.connect(g);
        o.start(t);
        o.stop(t + dur + 3.1);
      }
    });
  }
  function bedug(t, k) {
    tone(t, { f0: 72, f1: 48, glide: 0.4, peak: 0.12 * k, attack: 0.004, decay: 0.5, out: nodes.music });
    burst('brown', t, { type: 'lowpass', freq: 300, q: 0.7, attack: 0.002, decay: 0.12, gain: 0.25 * k }, nodes.music);
  }
  function beat(t, st) {
    const n = sim.beatN++;
    const bar = Math.floor(n / 4);
    const inBar = n % 4;
    if (inBar === 0 && bar % 2 === 0) sim.mood = moodFor(st.night || 0);
    const M = MOODS[sim.mood];
    const chordIx = Math.floor(bar / 2) % M.chords.length;
    const chord = M.chords[chordIx];
    if (inBar === 0 && bar % 2 === 0) {
      padChord(chord, t, M.beat * 8, sim.mood);
      if (nodes.gong && chordIx === 0 && bar % 16 === 0) playSample(nodes.gong, t, 1, 0.16, 0, nodes.music);
      if (season === 'lebaran' && chordIx === 0 && bar % 8 === 0) {
        bedug(t, 1);
        bedug(t + M.beat * 1.5, 0.6);
        bedug(t + M.beat * 2, 0.8);
      }
    }
    // a resting bar every fourth bar, so the melody breathes
    if (bar % 4 === 3 && R() < 0.8) return;
    const note = (at, k) => {
      const sc = M.scale;
      if (inBar === 0 && R() < 0.6) {
        // land on a chord tone (same pitch class) near the current position
        const tones = sc.map((m, i) => [m, i]).filter(([m]) => chord.some((c) => (c - m) % 12 === 0));
        if (tones.length) sim.melody = tones.reduce((b, x) => (Math.abs(x[1] - sim.melody) < Math.abs(b[1] - sim.melody) ? x : b))[1];
      } else sim.melody = clamp(sim.melody + Math.round((R() - 0.5) * 4), 0, sc.length - 1);
      const m = sc[sim.melody];
      const bell = nodes.bell && R() < 0.3;
      if (bell) playSample(nodes.bell, at, hz(m + 12) / 880, 0.07 * k, (R() - 0.5) * 0.6, nodes.pluckBus);
      else playSample(nodes.pluck, at, hz(m) / 220, 0.22 * k, (R() - 0.5) * 0.5, nodes.pluckBus);
    };
    if (R() < M.density) note(t, inBar === 0 ? 1 : 0.8);
    if (M.offbeat && R() < M.offbeat) note(t + M.beat / 2, 0.6);
  }

  // --- per-frame
  function update(dtIn) {
    if (!ctx || !nodes || ctx.state !== 'running') return;
    const dt = clamp(dtIn || 0, 0, 0.1);
    let st = null;
    try {
      st = getState?.() ?? null;
    } catch (_) {
      st = null;
    }
    const t = now();
    const masterGoal = st && audible() ? MASTER : 0;
    nodes.master.gain.setTargetAtTime(masterGoal, t, 0.25);
    if (!st) return;
    const night = clamp(st.night || 0, 0, 1);
    const day = 1 - night;
    const reading = st.focus ? 1 : 0;

    // feet: steps from the distance walked; a jump (rising within 0.08 s of leaving the ground) gets a push-off and
    // a whoosh; a landing after a real fall gets a thud, a short hop down (a stair, a kerb) just a footstep
    const air = !!st.air;
    sim.landCool -= dt;
    if (air && !sim.prevAir) {
      sim.airY = st.y;
      sim.airTop = st.y;
      sim.airTime = 0;
      sim.jumped = false;
    }
    if (air) {
      sim.airTime += dt;
      sim.airTop = Math.max(sim.airTop, st.y);
      if (!sim.jumped && sim.airTime < 0.08 && st.y > sim.airY + 0.04) {
        sim.jumped = true;
        step(st, 0.6);
        whoosh();
      }
    }
    const landedNow = (st.landed || (sim.prevAir && !air)) && sim.landCool <= 0;
    if (landedNow) {
      sim.landCool = 0.2;
      const fall = sim.airTop - st.y;
      if (sim.jumped || fall > 0.35) landing(st, fall);
      else step(st);
      sim.acc = 0;
    } else {
      const r = advanceSteps(sim.acc, st.speed || 0, dt, !!st.running, air);
      sim.acc = r.acc;
      if (r.step) step(st);
    }
    sim.prevAir = air;

    // gusts
    sim.gustIn -= dt;
    if (sim.gustIn <= 0) {
      sim.gustGoal = 0.55 + R() * R() * 1.2;
      sim.gustIn = 2.5 + R() * 6;
    }
    sim.gust += (sim.gustGoal - sim.gust) * Math.min(1, dt / 1.8);

    // timed one-shots
    const tick = (key, every, fn) => {
      sim[key] -= dt;
      if (sim[key] <= 0) {
        sim[key] = every();
        fn();
      }
    };
    if (day > 0.2) tick('bird', () => (1.2 + R() * 5) / Math.max(0.3, day) / (sim.gust > 1.2 ? 0.6 : 1), () => bird(st, day));
    if (night > 0.3) {
      tick('insects', () => 0.25 + R() * 0.6, () => cricket(st, night));
      tick('frog', () => 1.8 + R() * 4, () => frog(st, night));
      tick('owl', () => 14 + R() * 20, () => owl(st, night));
      if (season === 'newyear') tick('firework', () => 3 + R() * 9, () => firework(st));
    }
    const dPond = Math.hypot(WATER.pond.x - st.x, WATER.pond.z - st.z);
    if (dPond < 14) tick('drip', () => 0.25 + R() * 0.9, () => drip(st));
    const dWheel = Math.hypot(WATER.wheel.x - st.x, WATER.wheel.z - st.z);
    if (dWheel < 22) {
      tick('wheel', () => 0.7 + R() * 0.15, () => paddle(st));
      tick('creak', () => 2.2 + R() * 2.5, () => creak({ ...WATER.wheel, y: TIERS[0] + 0.8 }, st, 20));
    }
    const dMill = Math.hypot(WINDMILL.x - st.x, WINDMILL.z - st.z);
    if (dMill < 18) {
      tick('mill', () => 0.95 / clamp(sim.gust, 0.6, 1.4), () => millBlade(st));
      if (R() < dt * 0.15) creak(WINDMILL, st, 16);
    }

    // stream babble: jitter the bands
    sim.babbleIn -= dt;
    if (sim.babbleIn <= 0) {
      sim.babbleIn = 0.05 + R() * 0.07;
      nodes.bands[0].frequency.setTargetAtTime(400 + R() * 900, t, 0.03);
      nodes.bands[1].frequency.setTargetAtTime(900 + R() * 1500, t, 0.03);
    }

    // music clock (runs ahead by 0.3 s)
    if (sim.beatAt < t) sim.beatAt = t + 0.1;
    while (sim.beatAt < t + 0.3) {
      beat(sim.beatAt, st);
      sim.beatAt += MOODS[sim.mood].beat;
    }

    // continuous levels, ~12 times a second
    sim.paramIn -= dt;
    if (sim.paramIn > 0) return;
    sim.paramIn = 0.08;
    const yaw = st.yaw || 0;
    const set = (param, v, tau = 0.2) => param.setTargetAtTime(v, t, tau);
    const quiet = reading ? 0.7 : 1;

    const exposure = clamp(1 - edgeDistance(st) / 7, 0, 1);
    const height = clamp((st.y - TIERS[0]) / (TIERS[3] - TIERS[0]), 0, 1.3);
    const wind = (0.05 + 0.11 * exposure + 0.07 * height) * sim.gust * (1 - 0.2 * night) * quiet;
    set(nodes.windG.gain, wind, 0.4);
    set(nodes.windF.frequency, 320 + 420 * sim.gust + 200 * exposure, 0.4);
    set(nodes.whistleG.gain, Math.max(0, sim.gust - 0.95) * (exposure + height * 0.5) * 0.05 * quiet, 0.4);
    set(nodes.whistleF.frequency, 1400 + 700 * sim.gust, 0.5);
    nodes.windPan.pan.setTargetAtTime(Math.sin(t * 0.13) * 0.35, t, 0.5);
    const tree = distanceGain(Math.hypot(OLD_TREE.x - st.x, OLD_TREE.z - st.z), 3, 14);
    set(nodes.leavesG.gain, (0.25 + 0.75 * tree) * sim.gust * sim.gust * 0.035 * quiet, 0.3);

    const fall = { x: WATER.outlet[WATER.outlet.length - 1].x, z: WATER.outlet[WATER.outlet.length - 1].z };
    const fdx = fall.x - st.x;
    const fdz = fall.z - st.z;
    const fd = Math.hypot(fdx, fdz, (st.y - (TIERS[0] - 1.5)) * 0.6);
    const fg = distanceGain(fd, 3, 60, 1.1);
    set(nodes.fallG.gain, 0.42 * fg * quiet);
    set(nodes.rumbleG.gain, 0.5 * fg * quiet);
    set(nodes.fallF.frequency, 500 + 1400 * frontness(fdx, fdz, yaw) * Math.min(1, 6 / fd + 0.4));
    set(nodes.fallPan.pan, panFor(fdx, fdz, yaw));

    let best = 0;
    let bx = 0;
    let bz = 0;
    for (const s of samples) {
      const g = s.w * distanceGain(Math.hypot(s.x - st.x, s.z - st.z, (s.y - st.y) * 0.6), 1.2, 16, 1.25);
      if (g > best) {
        best = g;
        bx = s.x - st.x;
        bz = s.z - st.z;
      }
    }
    set(nodes.streamG.gain, Math.min(0.6, 0.2 * best) * quiet);
    set(nodes.streamPan.pan, panFor(bx, bz, yaw));
    const pdx = WATER.outlet[0].x - st.x;
    const pdz = WATER.outlet[0].z - st.z;
    set(nodes.pondG.gain, 0.08 * distanceGain(Math.hypot(pdx, pdz), 1.5, 14, 1.3) * quiet);
    set(nodes.pondPan.pan, panFor(pdx, pdz, yaw));

    sim.musicLevel = 0.5 * (reading ? 0.45 : 1) * (st.playing === false ? 0.8 : 1);
    set(nodes.music.gain, sim.musicLevel, 0.8);
  }

  // --- lifecycle
  function frame(ts) {
    raf = 0;
    if (disposed) return;
    const dt = lastT ? (ts - lastT) / 1000 : 0;
    lastT = ts;
    update(dt);
    if (ctx && ctx.state === 'running') raf = requestAnimationFrame(frame);
  }
  function loopOn() {
    if (autoUpdate && !raf && !disposed && typeof requestAnimationFrame === 'function') {
      lastT = 0;
      raf = requestAnimationFrame(frame);
    }
  }
  const GESTURES = ['pointerup', 'touchend', 'keydown', 'click'];
  function onGesture() {
    if (audible() && ctx && ctx.state !== 'running') ctx.resume().then(loopOn, () => {});
    if (!ctx || ctx.state === 'running' || !audible()) for (const e of GESTURES) window.removeEventListener(e, onGesture, true);
  }
  function armGesture() {
    for (const e of GESTURES) window.addEventListener(e, onGesture, { capture: true, passive: true });
  }
  function apply() {
    if (disposed) return;
    clearTimeout(suspendTimer);
    if (audible()) {
      if (!ctx && !build()) return;
      if (ctx.state !== 'running') {
        const p = ctx.resume();
        if (p) p.then(loopOn, () => {});
        armGesture(); // if this call was not inside a gesture (or iOS refused), the next tap or key resumes
      } else loopOn();
      // iOS (older): play a silent sample inside the gesture to unlock output
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      s.connect(ctx.destination);
      s.start(0);
    } else if (ctx && ctx.state === 'running') {
      nodes.master.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
      suspendTimer = setTimeout(() => {
        if (!audible() && ctx && ctx.state === 'running') {
          ctx.suspend().catch(() => {});
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
        }
      }, 450);
    }
  }
  const onVisibility = () => apply();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  return {
    /** Call from a user gesture (Start exploring, the joystick, the sound button). */
    start() {
      started = true;
      apply();
    },
    setMuted(b) {
      muted = !!b;
      try {
        window.localStorage.setItem(SOUND_KEY, muted ? 'off' : 'on');
      } catch (_) {
        /* storage may be blocked */
      }
      apply();
    },
    get muted() {
      return muted;
    },
    /** false while the village is scrolled off screen: fades out and suspends */
    setActive(b) {
      active = !!b;
      apply();
    },
    update,
    dispose() {
      disposed = true;
      clearTimeout(suspendTimer);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') for (const e of GESTURES) window.removeEventListener(e, onGesture, true);
      if (ctx) ctx.close().catch(() => {});
      ctx = null;
      nodes = null;
    },
  };
}

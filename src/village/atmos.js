// Atmosphere for the misty floating-cliff islands: an animated cloud sea below the cliffs, drifting mist banks,
// far-off bird flocks, a painted sun glow with faint light shafts (a moon and moonbeams at night) and light
// motes floating near the camera. Everything is soft and flat-toned to sit with the cel-shaded world; no
// post-processing, six draw calls in all, per-frame CPU work is a few uniforms plus ~130 bird vertices.
//
//   const atmos = createAtmosphere({ scene, quality, reducedMotion });
//   loop: atmos.update(dt, t, camera, night);   // night in [0,1], morning -> night
//   atmos.dispose();
import * as THREE from 'three';

const SUN_POS = new THREE.Vector3(20, 16, -12); // the world's DirectionalLight position, relative to the origin
const FROZEN_T = 37; // the moment shown when motion is reduced

const C = (hex) => new THREE.Color(hex);
const PAL = {
  // cloud sea tones: lit tops, pale blue-grey body, lilac shadow
  seaLit: C('#ffffff'),
  seaMid: C('#dfe6f2'),
  seaShade: C('#b7b3dc'),
  seaLitN: C('#6674b4'),
  seaMidN: C('#3b4580'),
  seaShadeN: C('#2a2858'),
  mistLit: C('#ffffff'),
  mistShade: C('#e2e5f4'),
  mistLitN: C('#5d68a8'),
  mistShadeN: C('#2e2c63'),
  sun: C('#fff0d2'),
  sunHalo: C('#ffd9a0'),
  moon: C('#eef1ff'),
  moonHalo: C('#7f8cff'),
  shaft: C('#fff4dc'),
  shaftN: C('#8f9cff'),
  bird: C('#4a4466'),
  mote: C('#fff3c8'),
};

// shared GLSL: value noise
const NOISE = /* glsl */ `
float hs(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hs(i), hs(i + vec2(1.0, 0.0)), f.x), mix(hs(i + vec2(0.0, 1.0)), hs(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0;
  for (int k = 0; k < OCT; k++) { s += a * vn(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  return s / (1.0 - pow(0.5, float(OCT))); }
`;

/**
 * @param {{ scene: THREE.Scene, quality: { lowRes: boolean, bloom: boolean, shadows: boolean },
 *   reducedMotion?: boolean, sun?: THREE.Vector3 }} opts
 */
export function createAtmosphere({ scene, quality = {}, reducedMotion = false, sun = SUN_POS }) {
  const low = Boolean(quality.lowRes);
  const own = []; // geometries, materials, textures to free
  const objs = [];
  const keep = (x) => (own.push(x), x);
  const add = (o) => (scene.add(o), objs.push(o), o);
  let seed = 7;
  const rnd = (a = 0, b = 1) => {
    seed = (seed * 16807) % 2147483647;
    return a + ((seed - 1) / 2147483646) * (b - a);
  };
  const sunDir = sun.clone().normalize();

  // ------------------------------------------------------------ 1. cloud sea
  const seaU = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uLit: { value: PAL.seaLit.clone() },
      uMid: { value: PAL.seaMid.clone() },
      uShade: { value: PAL.seaShade.clone() },
      uSun2: { value: new THREE.Vector2(sunDir.x, sunDir.z).normalize() },
      uNight: { value: 0 },
    },
  ]);
  const seaGeo = keep(new THREE.CircleGeometry(175, 72));
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = keep(
    new THREE.ShaderMaterial({
      uniforms: seaU,
      fog: true,
      transparent: true,
      depthWrite: false,
      defines: { OCT: low ? 3 : 4 },
      vertexShader: /* glsl */ `
        varying vec2 vXZ; varying float vDist;
        #include <fog_pars_vertex>
        void main(){
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vXZ = wp.xz;
          vec4 mvPosition = viewMatrix * wp;
          vDist = length(mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uLit; uniform vec3 uMid; uniform vec3 uShade;
        uniform vec2 uSun2; uniform float uNight;
        varying vec2 vXZ; varying float vDist;
        #include <fog_pars_fragment>
        ${NOISE}
        // One layer of round puffs of random size, stacked like cotton balls seen from the camera: where puffs
        // overlap, the one nearer the camera is in front. Returns x = depth key of the visible puff (big = none),
        // y = how lit it is there (>0 inside its highlight), z = its height (0 rim .. 1 centre), w = how far the
        // point sits outside the edge of a puff in front of it (small = in that puff's contact shadow).
        vec4 puffs(vec2 xz, float size, vec2 off, float t, vec2 L, vec2 away){
          vec2 p = xz / size + off;
          vec2 i = floor(p), f = fract(p);
          vec4 best = vec4(1e5, 0.0, 0.0, 9.0);
          float edges[9]; float keys[9];
          for (int k = 0; k < 9; k++) {
            vec2 g = vec2(float(k - (k / 3) * 3 - 1), float(k / 3 - 1));
            vec2 h = vec2(hs(i + g), hs(i + g + 17.31));
            vec2 c = g + 0.2 + 0.6 * h + 0.1 * sin(t + 6.2831 * h);
            vec2 o = f - c;
            float rad = 0.56 + 0.32 * fract(h.x * 7.13 + h.y * 3.1);
            float e = length(o) / rad;
            float key = dot((i + c - off) * size, away);
            edges[k] = e; keys[k] = key;
            if (e < 1.0 && key < best.x) {
              vec2 q = o / rad - L * 0.45;
              best.xyz = vec3(key, 1.0 - dot(q, q) * 1.35, 1.0 - e);
            }
          }
          for (int k = 0; k < 9; k++) if (keys[k] < best.x && edges[k] >= 1.0) best.w = min(best.w, edges[k] - 1.0);
          return best;
        }
        void pick(inout vec4 w, vec4 c){
          if (c.x < w.x) { c.w = min(c.w, w.x < 1e4 ? 9.0 : 9.0); w = vec4(c.xyz, min(c.w, w.w)); }
        }
        void main(){
          vec2 drift = vec2(uTime * 0.12, uTime * 0.05);
          vec2 xz = vXZ + drift;
          float far = smoothstep(30.0, 105.0, vDist);
          // painted light: the far side of each puff (its top, as seen from the camera) is lit, nudged by the sun
          vec2 away = normalize(vXZ - cameraPosition.xz + vec2(1e-3));
          vec2 L = normalize(away * 0.85 + uSun2 * 0.4);
          vec4 w = puffs(xz, 11.0, vec2(0.0), uTime * 0.05, L, away);
          if (vDist < 70.0) pick(w, puffs(xz, 5.0, vec2(3.7), uTime * 0.07 + 2.0, L, away));
          #if OCT > 3
          if (vDist < 38.0) pick(w, puffs(xz, 2.4, vec2(9.1), uTime * 0.09 + 4.0, L, away));
          #endif
          float covered = step(w.x, 1e4);
          float contact = 1.0 - smoothstep(0.02, 0.16, w.w);
          float v = mix(0.44, 0.5 + 0.32 * step(0.0, w.y) + 0.12 * smoothstep(0.0, 0.25, w.z), covered);
          v -= contact * (0.22 - uNight * 0.08);
          // slow broad swells, a little darker in the troughs between them
          float swell = vn(vXZ * 0.011 - drift * 0.03 + 3.1);
          v -= (1.0 - swell) * 0.08;
          // calmer far away so the pattern never shimmers
          v = mix(v, 0.6, max(far * 0.75, uNight * 0.35));
          float t1 = smoothstep(0.36, 0.41, v);
          float t2 = smoothstep(0.7, 0.74, v);
          vec3 col = mix(mix(uShade, uMid, t1), uLit, t2);
          float r = length(vXZ);
          float a = mix(0.86, 0.97, t1) * (1.0 - smoothstep(120.0, 172.0, r));
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }),
  );
  const sea = add(new THREE.Mesh(seaGeo, seaMat));
  sea.position.y = -17;
  sea.renderOrder = 1;
  sea.frustumCulled = false;

  // ------------------------------------------------------------ 2. mist banks
  const mistTex = keep(cloudTexture());
  const nBanks = low ? 8 : 15;
  const bankA = new Float32Array(nBanks * 4);
  const bankB = new Float32Array(nBanks * 4);
  for (let i = 0; i < nBanks; i++) {
    const a = (i / nBanks) * Math.PI * 2 + rnd(-0.25, 0.25);
    const r = rnd(12, 45);
    const inner = r < 26;
    const w = rnd(14, 26) * (inner ? 0.85 : 1);
    const h = w * rnd(0.4, 0.5);
    // banks close to the islands hug the cliffs with their puffy tops (a quarter of the quad above its centre)
    // kept below the rim; far ones may float higher
    const y = inner ? Math.min(rnd(-6, -2), -1.2 - h * 0.25) : rnd(-5, 4);
    bankA.set([Math.cos(a) * r, y, Math.sin(a) * r, rnd()], i * 4);
    bankB.set(
      [w, h, inner ? rnd(0.55, 0.78) : rnd(0.45, 0.68), rnd(0.004, 0.012) * (rnd() < 0.5 ? -1 : 1)],
      i * 4,
    );
  }
  const quad = keep(new THREE.PlaneGeometry(1, 1));
  const mistGeo = keep(new THREE.InstancedBufferGeometry());
  mistGeo.index = quad.index;
  mistGeo.setAttribute('position', quad.attributes.position);
  mistGeo.setAttribute('uv', quad.attributes.uv);
  mistGeo.setAttribute('iA', new THREE.InstancedBufferAttribute(bankA, 4));
  mistGeo.setAttribute('iB', new THREE.InstancedBufferAttribute(bankB, 4));
  mistGeo.instanceCount = nBanks;
  const mistU = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uLit: { value: PAL.mistLit.clone() },
      uShade: { value: PAL.mistShade.clone() },
      uOpacity: { value: 1 },
    },
  ]);
  mistU.uMap = { value: mistTex };
  const mistMat = keep(
    new THREE.ShaderMaterial({
      uniforms: mistU,
      fog: true,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCam;
        attribute vec4 iA; attribute vec4 iB;
        varying vec2 vUv; varying float vA;
        #include <fog_pars_vertex>
        void main(){
          vec3 c = iA.xyz; float s = iA.w;
          float ang = uTime * iB.w + sin(uTime * 0.05 + s * 6.28) * 0.08;
          float cs = cos(ang), sn = sin(ang);
          c.xz = mat2(cs, sn, -sn, cs) * c.xz;
          c.y += sin(uTime * 0.11 + s * 6.28) * 0.7;
          float d = distance(c, uCam);
          float breathe = 0.55 + 0.45 * sin(uTime * 0.06 + s * 17.0);
          vA = iB.z * breathe * smoothstep(9.0, 17.0, d);
          vec4 mvPosition = viewMatrix * vec4(c, 1.0);
          mvPosition.xy += position.xy * iB.xy * (1.0 + 0.06 * sin(uTime * 0.09 + s * 9.0));
          gl_Position = projectionMatrix * mvPosition;
          // two cloud shapes in the atlas, mirrored at random
          vec2 uv0 = vec2(s > 0.5 ? 1.0 - uv.x : uv.x, uv.y);
          vUv = vec2(uv0.x, uv0.y * 0.5 + (fract(s * 7.0) > 0.5 ? 0.5 : 0.0));
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uLit; uniform vec3 uShade; uniform float uOpacity;
        varying vec2 vUv; varying float vA;
        #include <fog_pars_fragment>
        void main(){
          vec4 tx = texture2D(uMap, vUv);
          vec3 col = mix(uShade, uLit, smoothstep(0.62, 0.82, tx.r));
          gl_FragColor = vec4(col, tx.a * vA * uOpacity);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }),
  );
  const mist = add(new THREE.Mesh(mistGeo, mistMat));
  mist.renderOrder = 3;
  mist.frustumCulled = false;

  // ------------------------------------------------------------ 3. birds
  const flocks = [];
  const nFlocks = low ? 2 : 3;
  for (let f = 0; f < nFlocks; f++) {
    const n = low ? 5 : 5 + (f % 3);
    const birds = [];
    for (let i = 0; i < n; i++) {
      // a loose V behind the leader
      const side = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2);
      birds.push({
        back: Math.abs(side) * 1.6 + rnd(-0.4, 0.4),
        side: side * 1.5 + rnd(-0.3, 0.3),
        up: rnd(-0.5, 0.5),
        ph: rnd(0, 6.28),
        fs: rnd(7.5, 9.5),
        span: rnd(0.55, 0.75),
      });
    }
    flocks.push({
      birds,
      r: rnd(25, 60),
      h: rnd(8, 20),
      a0: rnd(0, 6.28) + f * 2.1,
      w: rnd(0.035, 0.06) * (f % 2 ? -1 : 1),
      cx: rnd(-8, 8),
      cz: rnd(-8, 8),
      wob: rnd(0, 6.28),
    });
  }
  const nBirds = flocks.reduce((s, f) => s + f.birds.length, 0);
  const birdPos = new Float32Array(nBirds * 6 * 3);
  const birdGeo = keep(new THREE.BufferGeometry());
  birdGeo.setAttribute('position', new THREE.BufferAttribute(birdPos, 3).setUsage(THREE.DynamicDrawUsage));
  const birdMat = keep(
    new THREE.MeshBasicMaterial({ color: PAL.bird.clone(), side: THREE.DoubleSide, fog: true }),
  );
  const birdMesh = add(new THREE.Mesh(birdGeo, birdMat));
  birdMesh.frustumCulled = false;
  const fw = new THREE.Vector3();
  const sd = new THREE.Vector3();
  const ctr = new THREE.Vector3();
  const pos = new THREE.Vector3();
  function updateBirds(t) {
    let k = 0;
    const put = (x, y, z) => {
      birdPos[k++] = x;
      birdPos[k++] = y;
      birdPos[k++] = z;
    };
    for (const f of flocks) {
      const a = f.a0 + t * f.w;
      const dir = Math.sign(f.w);
      ctr.set(f.cx + Math.cos(a) * f.r, f.h + Math.sin(t * 0.17 + f.wob) * 1.2, f.cz + Math.sin(a) * f.r);
      fw.set(-Math.sin(a) * dir, 0, Math.cos(a) * dir); // tangent of the circle
      sd.set(fw.z, 0, -fw.x);
      for (const b of f.birds) {
        pos
          .copy(ctr)
          .addScaledVector(fw, -b.back + Math.sin(t * 0.6 + b.ph) * 0.25)
          .addScaledVector(sd, b.side + Math.sin(t * 0.4 + b.ph * 2) * 0.2);
        pos.y += b.up + Math.sin(t * 0.9 + b.ph) * 0.2;
        const flap = Math.sin(t * b.fs + b.ph);
        const s = b.span;
        const ty = flap * s * 0.55;
        const tb = 0.18 * s; // wing tips sweep back a little
        const nx = pos.x + fw.x * 0.22 * s;
        const nz = pos.z + fw.z * 0.22 * s;
        const bx = pos.x - fw.x * 0.12 * s;
        const bz = pos.z - fw.z * 0.12 * s;
        const by = pos.y + flap * 0.04;
        for (const sg of [1, -1]) {
          put(nx, by, nz);
          put(bx, by, bz);
          put(pos.x + sd.x * s * sg - fw.x * tb, pos.y + ty, pos.z + sd.z * s * sg - fw.z * tb);
        }
      }
    }
    birdGeo.attributes.position.needsUpdate = true;
  }

  // ------------------------------------------------------------ 4. sun glow / moon + light shafts
  const glowU = {
    uCenter: { value: new THREE.Vector3() },
    uSize: { value: 80 },
    uNight: { value: 0 },
    uSun: { value: PAL.sun.clone() },
    uSunHalo: { value: PAL.sunHalo.clone() },
    uMoon: { value: PAL.moon.clone() },
    uMoonHalo: { value: PAL.moonHalo.clone() },
    uGain: { value: quality.bloom ? 0.8 : 1 },
  };
  const glowMat = keep(
    new THREE.ShaderMaterial({
      uniforms: glowU,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform vec3 uCenter; uniform float uSize; varying vec2 vUv;
        void main(){
          vec4 mv = viewMatrix * vec4(uCenter, 1.0);
          mv.xy += position.xy * uSize;
          gl_Position = projectionMatrix * mv;
          vUv = uv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uNight; uniform vec3 uSun; uniform vec3 uSunHalo; uniform vec3 uMoon; uniform vec3 uMoonHalo;
        uniform float uGain; varying vec2 vUv;
        void main(){
          vec2 q = (vUv - 0.5) * 2.0; float d = length(q);
          // sun: crisp painted disc, a flat inner ring and a wide warm haze
          float core = 1.0 - smoothstep(0.07, 0.078, d);
          float ring = (1.0 - smoothstep(0.12, 0.135, d)) * 0.12;
          float k = max(1.0 - d, 0.0);
          float halo = k * k * k * k * k * 0.32 + k * k * 0.07;
          vec3 sun = uSun * (core * 0.75 + ring) + uSunHalo * halo;
          // moon: flat disc with two soft maria, a cool halo
          float mcore = 1.0 - smoothstep(0.052, 0.058, d);
          float maria = (1.0 - smoothstep(0.012, 0.02, length(q - vec2(0.016, 0.012))))
                      + (1.0 - smoothstep(0.008, 0.014, length(q - vec2(-0.02, -0.014))));
          float mhalo = pow(max(1.0 - d, 0.0), 4.0) * 0.38 + (1.0 - smoothstep(0.06, 0.16, d)) * 0.12;
          vec3 moon = uMoon * mcore * (0.82 - maria * 0.18) + uMoonHalo * mhalo;
          vec3 c = mix(sun, moon, uNight) * uGain;
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  const glow = add(new THREE.Mesh(quad, glowMat));
  glow.renderOrder = -2;
  glow.frustumCulled = false;

  // shafts: long quads fanning down from the sun, each billboarded around its own axis
  const nShafts = low ? 3 : 5;
  const src = sunDir.clone().multiplyScalar(140);
  const sStart = [];
  const sEnd = [];
  const sW = [];
  const sSeed = [];
  const sUv = [];
  const sIdx = [];
  for (let i = 0; i < nShafts; i++) {
    // land them around and just past the islands, spread across the view from the sun
    const a = Math.atan2(-sunDir.z, -sunDir.x) + ((i + 0.5) / nShafts - 0.5) * 1.9 + rnd(-0.12, 0.12);
    const r = rnd(14, 40);
    const end = new THREE.Vector3(Math.cos(a) * r, rnd(-14, -6), Math.sin(a) * r);
    const ws = rnd(2.5, 4);
    const we = rnd(7, 13);
    const s = rnd();
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      sStart.push(src.x, src.y, src.z);
      sEnd.push(end.x, end.y, end.z);
      sW.push(ws, we);
      sSeed.push(s);
      sUv.push(u, v);
    }
    const o = i * 4;
    sIdx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
  }
  const shaftGeo = keep(new THREE.BufferGeometry());
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute(sStart, 3)); // overwritten in the shader
  shaftGeo.setAttribute('aEnd', new THREE.Float32BufferAttribute(sEnd, 3));
  shaftGeo.setAttribute('aW', new THREE.Float32BufferAttribute(sW, 2));
  shaftGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(sSeed, 1));
  shaftGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
  shaftGeo.setIndex(sIdx);
  const shaftU = {
    uTime: { value: 0 },
    uColor: { value: PAL.shaft.clone() },
    uStrength: { value: 0.024 },
  };
  const shaftMat = keep(
    new THREE.ShaderMaterial({
      uniforms: shaftU,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uTime;
        attribute vec3 aEnd; attribute vec2 aW; attribute float aSeed;
        varying vec2 vUv; varying float vK;
        void main(){
          vec3 axis = aEnd - position;
          vec3 p = position + axis * uv.y;
          vec3 ax = normalize(axis);
          vec3 toCam = normalize(cameraPosition - p);
          vec3 side = normalize(cross(ax, toCam) + vec3(1e-4, 0.0, 0.0));
          float sway = sin(uTime * 0.07 + aSeed * 6.28) * 2.5 * uv.y;
          p += side * (mix(aW.x, aW.y, uv.y) * (uv.x - 0.5) + sway);
          float facing = 1.0 - smoothstep(0.82, 0.97, abs(dot(ax, toCam)));
          float near = smoothstep(6.0, 22.0, distance(p, cameraPosition));
          float pulse = 0.55 + 0.45 * sin(uTime * 0.23 + aSeed * 11.0) * sin(uTime * 0.13 + aSeed * 5.0);
          vK = facing * near * pulse;
          vUv = uv;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uStrength; varying vec2 vUv; varying float vK;
        void main(){
          float across = pow(1.0 - abs(vUv.x * 2.0 - 1.0), 1.6);
          float along = smoothstep(0.04, 0.22, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
          gl_FragColor = vec4(uColor * across * along * vK * uStrength, 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  const shafts = add(new THREE.Mesh(shaftGeo, shaftMat));
  shafts.renderOrder = 2;
  shafts.frustumCulled = false;

  // ------------------------------------------------------------ 5. floating motes near the camera
  const nMotes = low ? 40 : 80;
  const mBase = new Float32Array(nMotes * 3);
  const mSeed = new Float32Array(nMotes);
  for (let i = 0; i < nMotes; i++) {
    mBase.set([rnd(0, 18), rnd(0, 7), rnd(0, 18)], i * 3);
    mSeed[i] = rnd();
  }
  const moteGeo = keep(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(mBase, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(mSeed, 1));
  const moteU = {
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector3() },
    uScale: { value: 400 },
    uColor: { value: PAL.mote.clone() },
    uOpacity: { value: 1 },
  };
  const moteMat = keep(
    new THREE.ShaderMaterial({
      uniforms: moteU,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCenter; uniform float uScale;
        attribute float aSeed; varying float vA;
        const vec3 BOX = vec3(18.0, 7.0, 18.0);
        void main(){
          float s = aSeed;
          vec3 p = position + vec3(uTime * 0.22 + sin(uTime * 0.31 + s * 6.3) * 0.9,
                                   uTime * 0.05 + sin(uTime * 0.23 + s * 9.1) * 0.5,
                                   uTime * 0.08 + cos(uTime * 0.27 + s * 4.7) * 0.9);
          // wrap into a box that travels with the camera, so the motes never run out
          vec3 rel = mod(p - uCenter + BOX * 0.5, BOX) - BOX * 0.5;
          vec3 e = abs(rel) / (BOX * 0.5);
          float edge = 1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)));
          vec4 mv = viewMatrix * vec4(uCenter + rel, 1.0);
          float dist = -mv.z;
          float tw = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (1.2 + s) + s * 40.0), 3.0);
          vA = edge * tw * smoothstep(1.0, 2.5, dist);
          gl_PointSize = clamp((0.05 + 0.045 * fract(s * 13.0)) * uScale / max(dist, 0.1), 1.5, 22.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uOpacity; varying float vA;
        void main(){
          float d = length(gl_PointCoord - 0.5);
          float a = (1.0 - smoothstep(0.22, 0.5, d)) * vA * uOpacity;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
    }),
  );
  const motes = add(new THREE.Points(moteGeo, moteMat));
  motes.renderOrder = 4;
  motes.frustumCulled = false;
  const bufSize = new THREE.Vector2();
  motes.onBeforeRender = (renderer, _s, cam) => {
    renderer.getDrawingBufferSize(bufSize);
    moteU.uScale.value = bufSize.y * cam.projectionMatrix.elements[5] * 0.5;
  };

  // ------------------------------------------------------------ per frame
  const camDir = new THREE.Vector3();
  let lastNight = -1;
  function setNight(n) {
    seaU.uLit.value.lerpColors(PAL.seaLit, PAL.seaLitN, n);
    seaU.uMid.value.lerpColors(PAL.seaMid, PAL.seaMidN, n);
    seaU.uShade.value.lerpColors(PAL.seaShade, PAL.seaShadeN, n);
    seaU.uNight.value = n;
    mistU.uLit.value.lerpColors(PAL.mistLit, PAL.mistLitN, n);
    mistU.uShade.value.lerpColors(PAL.mistShade, PAL.mistShadeN, n);
    mistU.uOpacity.value = 1 - n * 0.35;
    glowU.uNight.value = n;
    shaftU.uColor.value.lerpColors(PAL.shaft, PAL.shaftN, n);
    shaftU.uStrength.value = THREE.MathUtils.lerp(0.024, 0.02, n) * (quality.bloom ? 0.8 : 1);
    birdMesh.visible = n < 0.5;
    moteU.uOpacity.value = Math.max(0, 1 - n * 2);
    motes.visible = n < 0.5;
  }
  setNight(0);

  return {
    /**
     * @param {number} dt seconds since the last frame (unused; motion follows t)
     * @param {number} t seconds of world time
     * @param {THREE.Camera} camera
     * @param {number} night 0 = morning, 1 = night
     */
    update(dt, t, camera, night = 0) {
      const tt = reducedMotion ? FROZEN_T : t;
      const n = THREE.MathUtils.clamp(night || 0, 0, 1);
      if (n !== lastNight) {
        setNight(n);
        lastNight = n;
      }
      seaU.uTime.value = tt;
      mistU.uTime.value = tt;
      mistU.uCam.value.copy(camera.position);
      shaftU.uTime.value = tt;
      moteU.uTime.value = tt;
      // the glow sits at the sun's direction, far from wherever the camera is
      glowU.uCenter.value.copy(camera.position).addScaledVector(sunDir, 150);
      camera.getWorldDirection(camDir);
      moteU.uCenter.value.copy(camera.position).addScaledVector(camDir, 7);
      if (birdMesh.visible) updateBirds(tt);
    },
    dispose() {
      for (const o of objs) scene.remove(o);
      for (const x of own) x.dispose();
      own.length = 0;
      objs.length = 0;
    },
  };
}

/** Two long mist-bank shapes (stacked in one 512x512 canvas): a bumpy top of overlapping puffs with white lit
 *  tops and grey undersides (R = tone), firm painted edges and a flat base that fades out (A = coverage). */
function cloudTexture() {
  const W = 512;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H * 2;
  const g = c.getContext('2d');
  let s = 11;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const puff = (x, y, rad, col) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, col);
    gr.addColorStop(Math.max(0, 1 - 5 / rad), col);
    gr.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  };
  for (let v = 0; v < 2; v++) {
    const oy = v * H;
    const base = oy + H * 0.7;
    const puffs = [];
    const n = 10 + v * 3;
    for (let i = 0; i < n; i++) {
      const u = 0.1 + (i / (n - 1)) * 0.8;
      const bump = Math.sin(Math.PI * u) ** 0.8; // tallest in the middle, tapering to the ends
      const rad = (22 + bump * 52) * (0.8 + r() * 0.45);
      puffs.push([W * u + (r() - 0.5) * 14, base - rad * (0.35 + r() * 0.3), rad]);
    }
    // the body along the base, so the bumps sit on one bank
    for (let i = 0; i < 6; i++) {
      const u = 0.18 + (i / 5) * 0.64;
      puffs.push([W * u, base + 4, 30 + Math.sin(Math.PI * u) * 22]);
    }
    g.save();
    g.beginPath();
    g.rect(0, oy, W, H);
    g.clip();
    // grey body first ...
    for (const [x, y, rad] of puffs) puff(x, y, rad, 'rgba(150,150,150,1)');
    // ... then the same puffs nudged up and painted white over it only (cel-style lit tops, grey undersides)
    g.globalCompositeOperation = 'source-atop';
    for (const [x, y, rad] of puffs) puff(x - rad * 0.05, y - rad * 0.36, rad * 0.88, 'rgba(255,255,255,1)');
    // the flat base fades into the air
    g.globalCompositeOperation = 'destination-out';
    const fade = g.createLinearGradient(0, base - H * 0.08, 0, base + H * 0.26);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fade;
    g.fillRect(0, base - H * 0.08, W, H * 0.4);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  // the canvas holds tone in R and coverage in A; read as plain data
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}

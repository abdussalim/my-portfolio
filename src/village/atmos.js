// Atmosphere for the misty floating-cliff island, semi-realistic: a slowly churning cloud sea below the cliffs,
// volumetric-looking cumulus round the island (and a few towering ones on the horizon), drifting mist banks and
// distant haze bands, far-off bird flocks, a soft sun glow with faint light shafts (a moon and moonbeams at
// night) and dust motes near the camera. Clouds are lit like real cumulus in warm late-afternoon light: sunlit
// sides warm white-gold, shadow sides bluish grey, darker flat bases, a silver lining on thin edges toward the
// sun, soft billowy edges from a tiling noise texture (one fetch per octave, so phones stay cheap). Colours are
// in linear HDR and go through the renderer's tone mapping like the rest of the world. Seven draw calls in all.
// Per-frame CPU work: a few uniforms, ~130 bird vertices and a back-to-front sort of the cloud puffs (~300 on
// desktop, ~90 on phones).
//
// The night mix drives the mood: 0 day (warm late afternoon), around 0.5 golden hour (peach-gold light, a warm
// sea), 1 night (moonlit: silver tops, deep blue shadows).
//
//   const atmos = createAtmosphere({ scene, quality, reducedMotion, sun });
//   loop: atmos.update(dt, t, camera, night);   // night in [0,1], morning -> night
//   atmos.dispose();
import * as THREE from 'three';

const SUN_POS = new THREE.Vector3(20, 16, -12); // the world's DirectionalLight position, relative to the origin
const FROZEN_T = 37; // the moment shown when motion is reduced

const C = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const PAL = {
  // cloud sea: sunlit tops, body, shadowed troughs, thin sunward edges (day, golden, night)
  seaLit: C('#fff1dc', 1.45),
  seaMid: C('#d9dce4', 1.0),
  seaShade: C('#7f8ca8', 0.85),
  seaRim: C('#fff3d8', 1.7),
  seaLitG: C('#ffd2a0', 1.4),
  seaMidG: C('#e3b2a8', 0.95),
  seaShadeG: C('#77709a', 0.8),
  seaRimG: C('#ffd99c', 1.8),
  seaLitN: C('#a7b6de', 0.55),
  seaMidN: C('#4f5c8c', 0.45),
  seaShadeN: C('#1f2648', 0.4),
  seaRimN: C('#d6e0ff', 0.8),
  // mist banks and haze
  mistLit: C('#fff4e4', 1.2),
  mistShade: C('#a9b2c6', 0.95),
  mistLitG: C('#ffd8b4', 1.15),
  mistShadeG: C('#b79bae', 0.9),
  mistLitN: C('#7f8cc0', 0.5),
  mistShadeN: C('#2f355e', 0.45),
  sun: C('#fff2d6'),
  sunHalo: C('#ffd59a'),
  moon: C('#eef1ff'),
  moonHalo: C('#7f8cff'),
  shaft: C('#fff1d4'),
  shaftN: C('#8f9cff'),
  bird: C('#3b3844'),
  mote: C('#fff1cc'),
  sunHaloG: C('#ff9d5c'),
  // cumulus: sunlit side, body, shadow side / base, silver lining (day, golden, night)
  cuLit: C('#fff0d4', 1.6),
  cuMid: C('#e3e1e2', 1.05),
  cuShade: C('#8693ad', 0.82),
  cuRim: C('#fff6e2', 2.0),
  cuLitG: C('#ffcf96', 1.55),
  cuMidG: C('#e8b4a6', 1.0),
  cuShadeG: C('#71698f', 0.78),
  cuRimG: C('#ffdc9c', 2.1),
  cuLitN: C('#aab8e2', 0.6),
  cuMidN: C('#4b5788', 0.45),
  cuShadeN: C('#1b2140', 0.38),
  cuRimN: C('#dfe7ff', 1.0),
};
/** day -> golden -> night: n in [0, 1], golden at 0.5 */
function lerp3(out, a, b, c, n) {
  return n < 0.5 ? out.lerpColors(a, b, n * 2) : out.lerpColors(b, c, (n - 0.5) * 2);
}

/** A 128x128 tiling value-noise texture (two octaves baked, lattice 8 and 16), sampled once per fbm octave. */
function noiseTexture() {
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  let s = 12345;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const lattice = (n) => Float32Array.from({ length: n * n }, r);
  const L8 = lattice(8);
  const L16 = lattice(16);
  const smooth = (t) => t * t * (3 - 2 * t);
  const sample = (L, n, x, y) => {
    const fx = (x / N) * n;
    const fy = (y / N) * n;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = smooth(fx - ix);
    const ty = smooth(fy - iy);
    const at = (i, j) => L[((j + n) % n) * n + ((i + n) % n)];
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
    return a + (b - a) * ty;
  };
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const v = sample(L8, 8, x, y) * 0.66 + sample(L16, 16, x, y) * 0.34;
      const o = (y * N + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = Math.round(v * 255);
      data[o + 3] = 255;
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

// shared GLSL: fbm over the noise texture (uNoise), OCT octaves
const NOISE = /* glsl */ `
uniform sampler2D uNoise;
float tn(vec2 p){ return texture2D(uNoise, p).r; }
float fbm(vec2 p){ float a = 0.5, s = 0.0, w = 0.0;
  for (int k = 0; k < OCT; k++) { s += a * tn(p); w += a; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 0.37; a *= 0.5; }
  return s / w; }
`;

/**
 * @param {{ scene: THREE.Scene, quality: { lowRes: boolean, bloom: boolean, shadows: boolean },
 *   reducedMotion?: boolean, sun?: THREE.Vector3 }} opts
 */
export function createAtmosphere({ scene, quality = {}, reducedMotion = false, sun = SUN_POS }) {
  const low = Boolean(quality.lowRes);
  const rich = Boolean(quality.bloom);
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
  const noiseTex = keep(noiseTexture());

  // ------------------------------------------------------------ 1. cloud sea
  // A continuous soft layer: domain-warped fbm gives the billows their height; the side of each billow facing
  // the sun (found by stepping toward it) is lit warm, the troughs are bluish grey, thin crests toward the sun
  // glow when looking into the light. Everything drifts and slowly churns.
  const seaU = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uLit: { value: PAL.seaLit.clone() },
      uMid: { value: PAL.seaMid.clone() },
      uShade: { value: PAL.seaShade.clone() },
      uRim: { value: PAL.seaRim.clone() },
      uSunDir: { value: sunDir.clone() },
      uNight: { value: 0 },
    },
  ]);
  seaU.uNoise = { value: noiseTex };
  const seaGeo = keep(new THREE.CircleGeometry(175, 72));
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = keep(
    new THREE.ShaderMaterial({
      uniforms: seaU,
      fog: true,
      transparent: true,
      depthWrite: false,
      defines: { OCT: low ? 3 : 4, ...(low ? {} : { WARP: 1 }) },
      vertexShader: /* glsl */ `
        varying vec2 vXZ; varying float vDist; varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vXZ = wp.xz; vW = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          vDist = length(mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uLit; uniform vec3 uMid; uniform vec3 uShade; uniform vec3 uRim;
        uniform vec3 uSunDir; uniform float uNight;
        varying vec2 vXZ; varying float vDist; varying vec3 vW;
        #include <fog_pars_fragment>
        ${NOISE}
        float billow(vec2 p, vec2 w, float t){
          return fbm(p * 1.0 + w * 0.9 + vec2(t * 0.006, -t * 0.004));
        }
        void main(){
          vec2 drift = vec2(uTime * 0.11, uTime * 0.045);
          vec2 p = (vXZ + drift) / 90.0;
          #ifdef WARP
          vec2 w = vec2(fbm(p * 0.7 + uTime * 0.0015), fbm(p * 0.7 + 3.1 - uTime * 0.0012)) - 0.5;
          #else
          vec2 w = vec2(fbm(p * 0.7 + uTime * 0.0015) - 0.5);
          #endif
          float h = billow(p, w, uTime);
          // step toward the sun: the side of a billow facing it rises toward it
          vec2 L2 = normalize(uSunDir.xz + vec2(1e-4));
          float h2 = billow(p + L2 * 0.012, w, uTime);
          float far = smoothstep(40.0, 120.0, vDist);
          float slope = (h2 - h) * mix(26.0, 10.0, far);
          float lit = clamp(0.5 + slope + (h - 0.5) * 0.9, 0.0, 1.0);
          float body = smoothstep(0.22, 0.75, h);
          vec3 col = mix(uShade, uMid, body);
          col = mix(col, uLit, lit * smoothstep(0.3, 0.8, h) * (0.55 + 0.45 * uSunDir.y));
          // silver crests when looking toward the sun
          vec3 V = normalize(vW - cameraPosition);
          float fwd = pow(max(dot(V, uSunDir), 0.0), 5.0);
          col += uRim * fwd * smoothstep(0.45, 0.8, h) * (1.0 - body * 0.6) * 0.35;
          // calmer and hazier far away so the pattern never shimmers
          col = mix(col, mix(uMid, uLit, 0.35), far * 0.45);
          float r = length(vXZ);
          float a = mix(0.82, 0.98, body) * (1.0 - smoothstep(120.0, 172.0, r));
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }),
  );
  const sea = add(new THREE.Mesh(seaGeo, seaMat));
  sea.position.y = -17;
  sea.renderOrder = 1;
  sea.frustumCulled = false;

  // ------------------------------------------------------------ 2. mist banks and distant haze bands
  const mistTex = keep(cloudTexture());
  const nBanks = low ? 8 : 14;
  const nBands = low ? 3 : 5;
  const nMist = nBanks + nBands;
  const bankA = new Float32Array(nMist * 4);
  const bankB = new Float32Array(nMist * 4);
  for (let i = 0; i < nBanks; i++) {
    const a = (i / nBanks) * Math.PI * 2 + rnd(-0.25, 0.25);
    const r = rnd(12, 45);
    const inner = r < 26;
    const w = rnd(14, 26) * (inner ? 0.85 : 1);
    const h = w * rnd(0.4, 0.5);
    // banks close to the islands hug the cliffs with their soft tops kept below the rim; far ones may float higher
    const y = inner ? Math.min(rnd(-6, -2), -1.2 - h * 0.25) : rnd(-5, 4);
    bankA.set([Math.cos(a) * r, y, Math.sin(a) * r, rnd()], i * 4);
    bankB.set([w, h, inner ? rnd(0.45, 0.65) : rnd(0.38, 0.58), rnd(0.004, 0.012) * (rnd() < 0.5 ? -1 : 1)], i * 4);
  }
  // haze bands: long, thin, faint layers far out (marked by a negative opacity)
  for (let k = 0; k < nBands; k++) {
    const i = nBanks + k;
    const a = (k / nBands) * Math.PI * 2 + rnd(-0.4, 0.4);
    const r = rnd(95, 140);
    bankA.set([Math.cos(a) * r, rnd(-11, 2), Math.sin(a) * r, rnd()], i * 4);
    bankB.set([rnd(150, 210), rnd(9, 16), -rnd(0.22, 0.34), rnd(0.001, 0.003) * (rnd() < 0.5 ? -1 : 1)], i * 4);
  }
  const quad = keep(new THREE.PlaneGeometry(1, 1));
  const mistGeo = keep(new THREE.InstancedBufferGeometry());
  mistGeo.index = quad.index;
  mistGeo.setAttribute('position', quad.attributes.position);
  mistGeo.setAttribute('uv', quad.attributes.uv);
  mistGeo.setAttribute('iA', new THREE.InstancedBufferAttribute(bankA, 4));
  mistGeo.setAttribute('iB', new THREE.InstancedBufferAttribute(bankB, 4));
  mistGeo.instanceCount = nMist;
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
  mistU.uNoise = { value: noiseTex };
  const mistMat = keep(
    new THREE.ShaderMaterial({
      uniforms: mistU,
      fog: true,
      transparent: true,
      depthWrite: false,
      defines: { OCT: 2 },
      vertexShader: /* glsl */ `
        uniform float uTime; uniform vec3 uCam;
        attribute vec4 iA; attribute vec4 iB;
        varying vec2 vUv; varying vec2 vQ; varying float vA; varying float vBand; varying float vS;
        #include <fog_pars_vertex>
        void main(){
          vec3 c = iA.xyz; float s = iA.w;
          vBand = iB.z < 0.0 ? 1.0 : 0.0;
          float ang = uTime * iB.w + sin(uTime * 0.05 + s * 6.28) * 0.08 * (1.0 - vBand);
          float cs = cos(ang), sn = sin(ang);
          c.xz = mat2(cs, sn, -sn, cs) * c.xz;
          c.y += sin(uTime * 0.11 + s * 6.28) * 0.7;
          float d = distance(c, uCam);
          float breathe = 0.6 + 0.4 * sin(uTime * 0.06 + s * 17.0);
          vA = abs(iB.z) * mix(breathe, 1.0, vBand) * smoothstep(9.0, 17.0, d);
          vec4 mvPosition = viewMatrix * vec4(c, 1.0);
          mvPosition.xy += position.xy * iB.xy * (1.0 + 0.06 * sin(uTime * 0.09 + s * 9.0));
          gl_Position = projectionMatrix * mvPosition;
          // two cloud shapes in the atlas, mirrored at random
          vec2 uv0 = vec2(s > 0.5 ? 1.0 - uv.x : uv.x, uv.y);
          vUv = vec2(uv0.x, uv0.y * 0.5 + (fract(s * 7.0) > 0.5 ? 0.5 : 0.0));
          vQ = uv * vec2(iB.x, iB.y) / 40.0 + s * 9.0 + vec2(uTime * 0.004, 0.0);
          vS = s;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uLit; uniform vec3 uShade; uniform float uOpacity;
        varying vec2 vUv; varying vec2 vQ; varying float vA; varying float vBand; varying float vS;
        #include <fog_pars_fragment>
        ${NOISE}
        void main(){
          float n = fbm(vQ);
          vec3 col; float a;
          if (vBand > 0.5) {
            // a soft horizontal layer, thickest a little below its middle, fading out at its ends
            float y = vUv.y * 2.0 - (vUv.y > 0.5 ? 1.0 : 0.0);
            float u = vUv.x;
            a = smoothstep(0.0, 0.45, y) * (1.0 - smoothstep(0.5, 1.0, y)) * smoothstep(0.0, 0.25, u) * (1.0 - smoothstep(0.75, 1.0, u));
            a *= 0.6 + 0.8 * n;
            col = mix(uShade, uLit, 0.35 + 0.4 * y);
          } else {
            vec4 tx = texture2D(uMap, vUv);
            // soft, eroded edges and lit tops
            a = tx.a * smoothstep(0.15, 0.6, tx.a * (0.65 + 0.7 * n));
            col = mix(uShade, uLit, smoothstep(0.25, 0.95, tx.r * (0.85 + 0.3 * n)));
          }
          gl_FragColor = vec4(col, a * vA * uOpacity);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }),
  );
  const mist = add(new THREE.Mesh(mistGeo, mistMat));
  mist.renderOrder = 3;
  mist.frustumCulled = false;

  // ------------------------------------------------------------ 2b. cumulus clouds
  // Each cloud is a cluster of overlapping puffs drawn as soft sphere impostors (camera-facing quads that shade
  // like a ball of vapour): noise erodes each puff's edge into soft billows, the side facing the sun is warm
  // white-gold, the far side and the flat base bluish grey, thin edges light up (a silver lining) when the sun
  // is behind the cloud. The clusters orbit the island very slowly; the puffs are sorted back to front every
  // frame so their soft edges blend. One instanced draw call.
  const clouds = [];
  const addCloud = (dist, ang, baseY, wid, hgt, nPuff, fade) => {
    const puffs = [];
    const nBase = Math.max(3, Math.round(nPuff * 0.42));
    // the base row: overlapping puffs along the cloud's long axis, sitting on its flat base
    for (let i = 0; i < nBase; i++) {
      const u = nBase === 1 ? 0 : i / (nBase - 1) - 0.5;
      const r = (wid / nBase) * rnd(0.95, 1.3) * (1.05 - Math.abs(u) * 0.5);
      puffs.push([u * wid * 0.82 + rnd(-0.6, 0.6), r * rnd(0.3, 0.55), rnd(-0.4, 0.4) * r, r]);
    }
    // towers rising from the middle, the tallest one forming the crown, small puffs bubbling on their flanks
    const nTop = nPuff - nBase;
    for (let i = 0; i < nTop; i++) {
      const crown = i === 0;
      const small = !crown && i % 3 === 2;
      const u = crown ? rnd(-0.08, 0.08) : rnd(-0.34, 0.34) * (1 - (i / nTop) * 0.3);
      const r = hgt * (crown ? rnd(0.34, 0.4) : small ? rnd(0.12, 0.18) : rnd(0.2, 0.3));
      const top = crown ? hgt - r : hgt * rnd(0.32, 0.78) - r * 0.4;
      puffs.push([u * wid, Math.max(r * 0.5, top), rnd(-0.35, 0.35) * r, r]);
    }
    clouds.push({ dist, ang, baseY, hgt, yaw: rnd(-0.4, 0.4), seed: rnd(), bob: rnd(0, 6.28), fade, puffs });
  };
  // mid-distance cumulus round the island: some rising out of the cloud sea, some floating higher
  const nMid = rich ? 14 : 7;
  for (let i = 0; i < nMid; i++) {
    const ang = (i / nMid) * Math.PI * 2 + rnd(-0.18, 0.18);
    const lowCloud = i % 5 < 3;
    const wid = rnd(14, 28);
    addCloud(rnd(62, 135), ang, lowCloud ? rnd(-14, -6) : rnd(7, 20), wid, wid * rnd(0.42, 0.6), rich ? 14 + (i % 5) : 8 + (i % 3), 1);
  }
  // a few towering ones on the horizon
  const nFar = rich ? 5 : 3;
  for (let i = 0; i < nFar; i++) {
    const ang = (i / nFar) * Math.PI * 2 + 0.9 + rnd(-0.3, 0.3);
    const wid = rnd(48, 66);
    addCloud(rnd(146, 156), ang, rnd(-16, -12), wid, wid * rnd(0.5, 0.62), rich ? 20 + (i % 3) : 11, 0.92);
  }
  const nPuffs = clouds.reduce((a, c) => a + c.puffs.length, 0);
  const cuP = new Float32Array(nPuffs * 4); // world centre, radius (rewritten in sorted order each frame)
  const cuC = new Float32Array(nPuffs * 4); // cloud base y, cloud top y, seed, alpha
  const cuAll = new Float32Array(nPuffs * 8); // unsorted scratch
  const cuDist = new Float32Array(nPuffs);
  const cuOrder = Array.from({ length: nPuffs }, (_, i) => i);
  const cuGeo = keep(new THREE.InstancedBufferGeometry());
  cuGeo.index = quad.index;
  cuGeo.setAttribute('position', quad.attributes.position);
  cuGeo.setAttribute('iP', new THREE.InstancedBufferAttribute(cuP, 4).setUsage(THREE.DynamicDrawUsage));
  cuGeo.setAttribute('iC', new THREE.InstancedBufferAttribute(cuC, 4).setUsage(THREE.DynamicDrawUsage));
  cuGeo.instanceCount = nPuffs;
  const cuU = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uRight: { value: new THREE.Vector3(1, 0, 0) },
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uBack: { value: new THREE.Vector3(0, 0, 1) },
      uSunDir: { value: sunDir.clone() },
      uLit: { value: PAL.cuLit.clone() },
      uMid: { value: PAL.cuMid.clone() },
      uShade: { value: PAL.cuShade.clone() },
      uRim: { value: PAL.cuRim.clone() },
      uRimAmt: { value: 1 },
      uOpacity: { value: 1 },
      uFogAmt: { value: 0.5 },
    },
  ]);
  cuU.uNoise = { value: noiseTex };
  const cuMat = keep(
    new THREE.ShaderMaterial({
      uniforms: cuU,
      fog: true,
      transparent: true,
      depthWrite: false,
      defines: { OCT: rich ? 3 : 1, QUAD: rich ? '2.3' : '2.16' },
      vertexShader: /* glsl */ `
        uniform vec3 uRight; uniform vec3 uUp;
        attribute vec4 iP; attribute vec4 iC;
        varying vec2 vUv; varying vec3 vC; varying float vR; varying vec4 vI; varying float vDepth;
        void main(){
          // the quad reaches a little past the ball so the billowing rim fits
          vec3 p = iP.xyz + (uRight * position.x + uUp * position.y) * (QUAD * iP.w);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vUv = position.xy * QUAD;
          vC = iP.xyz; vR = iP.w; vI = iC;
          vDepth = -mv.z;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uRight; uniform vec3 uUp; uniform vec3 uBack; uniform vec3 uSunDir;
        uniform vec3 uLit; uniform vec3 uMid; uniform vec3 uShade; uniform vec3 uRim;
        uniform float uRimAmt; uniform float uOpacity; uniform float uFogAmt;
        #ifdef USE_FOG
        uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;
        #endif
        varying vec2 vUv; varying vec3 vC; varying float vR; varying vec4 vI; varying float vDepth;
        ${NOISE}
        void main(){
          vec2 q = vUv;
          float r = length(q);
          if (r > QUAD * 0.5) discard;
          // vapour density: thickest in the middle of the ball, eroded at the edge by billowing noise
          float n = fbm(q * 0.42 + vI.z * 7.3 + vec2(uTime * 0.0016, -uTime * 0.0011));
          float rr = min(r, 0.999);
          float thick = sqrt(1.0 - rr * rr);
          float dens = thick * (0.55 + 0.9 * n) - (r > 1.0 ? (r - 1.0) * 4.0 : 0.0);
          float a = smoothstep(0.02, 0.42, dens);
          // soft flat base
          vec3 n3 = normalize(uRight * q.x + uUp * q.y + uBack * thick);
          vec3 P = vC + n3 * vR;
          float base = smoothstep(vI.x - 0.6, vI.x + 1.6, P.y);
          a *= base * vI.w * uOpacity;
          if (a < 0.004) discard;
          float hgt = clamp((P.y - vI.x) / max(vI.y - vI.x, 1.0), 0.0, 1.0);
          // light: the sunward side (wrapped, as light spreads in the vapour) and the crown; the base in shadow
          float ndl = dot(n3, uSunDir);
          float sunSide = pow(clamp(ndl * 0.55 + 0.45, 0.0, 1.0), 1.6);
          float shadowed = (1.0 - hgt) * (1.0 - sunSide);
          vec3 col = mix(uMid, uLit, sunSide * (0.45 + 0.55 * hgt));
          col = mix(col, uShade, clamp(shadowed * 1.25 + (1.0 - n) * 0.15, 0.0, 1.0));
          // silver lining: thin edges glow when the sun is behind the cloud
          vec3 V = normalize(P - cameraPosition);
          float behind = pow(max(dot(V, uSunDir), 0.0), 4.0);
          float thin = 1.0 - smoothstep(0.1, 0.55, dens);
          col += uRim * thin * (behind * 0.9 + max(ndl, 0.0) * 0.12) * uRimAmt;
          #ifdef USE_FOG
          // lighter haze than the scene's fog, so far clouds keep their form rather than washing out
          col = mix(col, fogColor, smoothstep(fogNear, fogFar, vDepth) * uFogAmt);
          #endif
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  const cumulus = add(new THREE.Mesh(cuGeo, cuMat));
  cumulus.renderOrder = 1.5; // over the cloud sea, under the shafts and the mist banks
  cumulus.frustumCulled = false;
  function updateCumulus(t, cam) {
    let k = 0;
    for (const c of clouds) {
      const a = c.ang + t * 0.0016;
      const cx = Math.cos(a) * c.dist;
      const cz = Math.sin(a) * c.dist;
      const cy = c.baseY + Math.sin(t * 0.04 + c.bob) * 0.5;
      // the long axis runs along the orbit (tangent), turned a little per cloud
      const yaw = a + Math.PI / 2 + c.yaw;
      const ux = Math.cos(yaw);
      const uz = Math.sin(yaw);
      for (const [px, py, pz, r] of c.puffs) {
        const o = k * 8;
        const x = cx + ux * px - uz * pz;
        const z = cz + uz * px + ux * pz;
        const y = cy + py;
        cuAll[o] = x;
        cuAll[o + 1] = y;
        cuAll[o + 2] = z;
        cuAll[o + 3] = r;
        cuAll[o + 4] = cy;
        cuAll[o + 5] = cy + c.hgt;
        cuAll[o + 6] = c.seed;
        cuAll[o + 7] = c.fade;
        const dx = x - cam.x;
        const dy = y - cam.y;
        const dz = z - cam.z;
        cuDist[k] = dx * dx + dy * dy + dz * dz;
        k++;
      }
    }
    cuOrder.sort((i, j) => cuDist[j] - cuDist[i]); // far first
    for (let n = 0; n < nPuffs; n++) {
      const o = cuOrder[n] * 8;
      cuP[n * 4] = cuAll[o];
      cuP[n * 4 + 1] = cuAll[o + 1];
      cuP[n * 4 + 2] = cuAll[o + 2];
      cuP[n * 4 + 3] = cuAll[o + 3];
      cuC[n * 4] = cuAll[o + 4];
      cuC[n * 4 + 1] = cuAll[o + 5];
      cuC[n * 4 + 2] = cuAll[o + 6];
      cuC[n * 4 + 3] = cuAll[o + 7];
    }
    cuGeo.attributes.iP.needsUpdate = true;
    cuGeo.attributes.iC.needsUpdate = true;
  }
  const lastCuCam = new THREE.Vector3(1e9, 0, 0);
  let lastCuT = -1;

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
    uGain: { value: quality.bloom ? 0.85 : 1 },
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
          // sun: a bright soft-edged core, a tight glare and a wide warm haze (HDR; tone mapped)
          float core = 1.0 - smoothstep(0.05, 0.075, d);
          float k = max(1.0 - d, 0.0);
          float glare = exp(-d * 22.0) * 0.9;
          float halo = k * k * k * k * 0.32 + k * k * 0.06;
          vec3 sun = uSun * (core * 3.0 + glare) + uSunHalo * halo;
          // moon: a disc with two soft maria, a cool halo
          float mcore = 1.0 - smoothstep(0.052, 0.058, d);
          float maria = (1.0 - smoothstep(0.012, 0.02, length(q - vec2(0.016, 0.012))))
                      + (1.0 - smoothstep(0.008, 0.014, length(q - vec2(-0.02, -0.014))));
          float mhalo = pow(max(1.0 - d, 0.0), 4.0) * 0.38 + (1.0 - smoothstep(0.06, 0.16, d)) * 0.12;
          vec3 moon = uMoon * mcore * (0.82 - maria * 0.18) + uMoonHalo * mhalo;
          vec3 c = mix(sun, moon, uNight) * uGain;
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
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
    uStrength: { value: 0.03 },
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
    lerp3(seaU.uLit.value, PAL.seaLit, PAL.seaLitG, PAL.seaLitN, n);
    lerp3(seaU.uMid.value, PAL.seaMid, PAL.seaMidG, PAL.seaMidN, n);
    lerp3(seaU.uShade.value, PAL.seaShade, PAL.seaShadeG, PAL.seaShadeN, n);
    lerp3(seaU.uRim.value, PAL.seaRim, PAL.seaRimG, PAL.seaRimN, n);
    seaU.uNight.value = n;
    lerp3(mistU.uLit.value, PAL.mistLit, PAL.mistLitG, PAL.mistLitN, n);
    lerp3(mistU.uShade.value, PAL.mistShade, PAL.mistShadeG, PAL.mistShadeN, n);
    mistU.uOpacity.value = 1 - n * 0.3;
    lerp3(cuU.uLit.value, PAL.cuLit, PAL.cuLitG, PAL.cuLitN, n);
    lerp3(cuU.uMid.value, PAL.cuMid, PAL.cuMidG, PAL.cuMidN, n);
    lerp3(cuU.uShade.value, PAL.cuShade, PAL.cuShadeG, PAL.cuShadeN, n);
    lerp3(cuU.uRim.value, PAL.cuRim, PAL.cuRimG, PAL.cuRimN, n);
    cuU.uRimAmt.value = 1 - Math.sin(Math.PI * Math.min(1, n * 1.6)) * 0.2; // softer at dusk, crisp moonlit edges at night
    cuU.uOpacity.value = 1 - n * 0.1;
    cuU.uFogAmt.value = THREE.MathUtils.lerp(0.5, 0.35, n);
    glowU.uNight.value = n;
    // the sun's haze turns orange toward golden hour (the moon keeps its own halo)
    glowU.uSunHalo.value.copy(PAL.sunHalo).lerp(PAL.sunHaloG, Math.min(1, n * 2));
    shaftU.uColor.value.lerpColors(PAL.shaft, PAL.shaftN, n);
    shaftU.uStrength.value = THREE.MathUtils.lerp(0.03, 0.022, n) * (quality.bloom ? 0.8 : 1);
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
      // cumulus: billboard axes every frame, positions and the back-to-front order at most ~10 times a second
      const me = camera.matrixWorld.elements;
      cuU.uRight.value.set(me[0], me[1], me[2]).normalize();
      cuU.uUp.value.set(me[4], me[5], me[6]).normalize();
      cuU.uBack.value.set(me[8], me[9], me[10]).normalize();
      cuU.uTime.value = tt;
      if (Math.abs(tt - lastCuT) > 0.1 || lastCuCam.distanceToSquared(camera.position) > 0.04) {
        updateCumulus(tt, camera.position);
        lastCuT = tt;
        lastCuCam.copy(camera.position);
      }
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

/** Two long mist-bank shapes (stacked in one 512x512 canvas), soft like real low cloud: many overlapping
 *  puffs with gaussian-like falloff, a billowing top and a flat base that fades into the air. R = how lit
 *  (high on the tops, low underneath, smooth), A = coverage. */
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
  const puff = (x, y, rad, rgb, a) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${rgb},${a})`);
    gr.addColorStop(0.45, `rgba(${rgb},${a * 0.7})`);
    gr.addColorStop(0.8, `rgba(${rgb},${a * 0.22})`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  };
  for (let v = 0; v < 2; v++) {
    const oy = v * H;
    const base = oy + H * 0.72;
    g.save();
    g.beginPath();
    g.rect(0, oy, W, H);
    g.clip();
    const puffs = [];
    const n = 26 + v * 8;
    for (let i = 0; i < n; i++) {
      const u = 0.08 + r() * 0.84;
      const bump = Math.sin(Math.PI * u) ** 0.9; // tallest in the middle, tapering to the ends
      const rad = (16 + bump * 46) * (0.6 + r() * 0.7);
      puffs.push([W * u, base - rad * (0.2 + r() * 0.55) * (0.6 + bump * 0.6), rad]);
    }
    for (let i = 0; i < 9; i++) {
      const u = 0.14 + (i / 8) * 0.72;
      puffs.push([W * u, base + 6, 26 + Math.sin(Math.PI * u) * 24]);
    }
    // coverage + a dim body everywhere ...
    for (const [x, y, rad] of puffs) puff(x, y, rad, '120,120,120', 0.85);
    // ... then light from above: each puff brighter toward its top (soft, no edge)
    g.globalCompositeOperation = 'source-atop';
    for (const [x, y, rad] of puffs) puff(x - rad * 0.08, y - rad * 0.42, rad * 0.8, '255,255,255', 0.55);
    // the flat base fades into the air
    g.globalCompositeOperation = 'destination-out';
    const fade = g.createLinearGradient(0, base - H * 0.12, 0, base + H * 0.26);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fade;
    g.fillRect(0, base - H * 0.12, W, H * 0.45);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  // the canvas holds tone in R and coverage in A; read as plain data
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}

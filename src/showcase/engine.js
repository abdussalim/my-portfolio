// Shared showcase engine: one lazily-created WebGLRenderer reused across scenes, one active scene at a time.
import { getRenderQuality } from '../perf/deviceTier.js';
import { createKit } from './kit.js';
import { getText } from './i18n.js';

let R = null; // { r, aa }
let active = null;
let idleTimer = 0;
let styled = false;

const CSS = `.sc-cv{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y;cursor:grab;-webkit-tap-highlight-color:transparent}
.sc-cv:focus-visible{outline:3px solid #1d4ed8;outline-offset:-3px}
.sc-ov{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.sc-h{position:absolute;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;padding:0;border:0;background:none;pointer-events:auto;cursor:pointer;will-change:transform}
.sc-h::before{content:'';position:absolute;inset:15px;border-radius:50%;background:#1d4ed8;border:2px solid #fff;box-shadow:0 0 0 0 rgba(29,78,216,.45);animation:sc-p 2.2s infinite}
.sc-h[aria-pressed=true]::before{background:#d97706;animation:none}
.sc-h:focus-visible{outline:3px solid #1d4ed8;border-radius:50%}
.sc-cap{position:absolute;left:8px;right:8px;bottom:8px;margin:0;padding:6px 10px;border-radius:8px;background:rgba(248,250,252,.92);color:#11161d;font:500 12px/1.35 'Plus Jakarta Sans',system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 1px 2px rgba(17,22,29,.08)}
@keyframes sc-p{70%{box-shadow:0 0 0 10px rgba(29,78,216,0)}100%{box-shadow:0 0 0 0 rgba(29,78,216,0)}}
@media (prefers-reduced-motion:reduce){.sc-h::before{animation:none}}`;

function getRenderer(THREE, q) {
  clearTimeout(idleTimer);
  if (R && R.aa === q.antialias) return R.r;
  release();
  let r;
  try {
    r = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.06;
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  R = { r, aa: q.antialias };
  return r;
}

function release() {
  if (!R) return;
  R.r.dispose();
  R.r.forceContextLoss();
  R.r.domElement.remove();
  R = null;
}

/** Frees the shared renderer now (otherwise it is released 20 s after the last unmount). */
export function disposeEngine() {
  active?.unmount();
  release();
}

function disposeScene(scene) {
  scene.traverse((o) => {
    o.geometry?.dispose();
    for (const mat of [].concat(o.material || [])) {
      for (const k in mat) if (mat[k]?.isTexture) mat[k].dispose();
      mat.dispose();
    }
  });
  scene.clear();
}

export async function mount({ THREE, slug, container, tier, lang, mod }) {
  active?.unmount();
  const q = getRenderQuality(tier);
  const r = getRenderer(THREE, q);
  if (!r) return null;
  if (!styled) {
    styled = true;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const ctx = { tier, shadows: q.shadows, reduced, lang };
  ctx.kit = createKit(THREE, ctx);
  performance.mark('sc:start');
  const S = mod.build(THREE, ctx);
  performance.mark('sc:built');
  const { scene, camera } = S;
  const fr = { target: [0, 0.9, 0], rx: 3.6, ry: 2.1, rz: 2, az: 0.5, ...S.frame };
  const txt = getText(slug, lang);
  r.shadowMap.enabled = q.shadows;

  const prevPos = container.style.position;
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const cv = r.domElement;
  cv.className = 'sc-cv';
  cv.tabIndex = 0;
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', `${txt.name}, ${txt.scene}. ${txt.hint}`);
  container.appendChild(cv);

  const ov = document.createElement('div');
  ov.className = 'sc-ov';
  const cap = document.createElement('p');
  cap.className = 'sc-cap';
  cap.setAttribute('aria-live', 'polite');
  cap.textContent = txt.hint;
  const hs = (S.hotspots || []).map((h) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sc-h';
    b.setAttribute('aria-label', txt.h[h.id] || h.id);
    b.setAttribute('aria-pressed', 'false');
    const pick = () => {
      hs.forEach((x) => x.b.setAttribute('aria-pressed', String(x.b === b)));
      cap.textContent = txt.h[h.id] || '';
    };
    b.addEventListener('click', pick);
    b.addEventListener('focus', pick);
    ov.appendChild(b);
    return { b, p: new THREE.Vector3(...h.at), v: new THREE.Vector3() };
  });
  ov.appendChild(cap);
  container.appendChild(ov);

  // Orbit state: az/pol are offsets/targets with damping.
  const AZ = 1.15, PAD = 44;
  let az = 0, azT = 0, pol = 1, polT = 1, idleT = 0, t = 0, W = 0, H = 0;
  const tgt = new THREE.Vector3(...fr.target);
  let dprScale = 1;
  const baseDpr = () => Math.min(window.devicePixelRatio || 1, q.maxPixelRatio) * dprScale;

  const place = () => {
    const sway = reduced ? 0 : Math.sin(t * 0.3) * 0.28 * Math.min(1, idleT / 2.5);
    const a = fr.az + az + sway;
    const asp = W / Math.max(H, 1);
    const vh = (camera.fov * Math.PI) / 360;
    const hh = Math.atan(Math.tan(vh) * asp);
    const d = Math.max(fr.ry / (Math.tan(vh) * ((H - PAD) / H)), fr.rx / Math.tan(hh)) + fr.rz; // fit in the area above the caption bar
    camera.position.set(tgt.x + d * Math.sin(pol) * Math.sin(a), tgt.y + d * Math.cos(pol), tgt.z + d * Math.sin(pol) * Math.cos(a));
    camera.lookAt(tgt);
  };

  const proj = () => {
    for (const h of hs) {
      h.v.copy(h.p).project(camera);
      const x = Math.min(Math.max((h.v.x * 0.5 + 0.5) * W, 22), W - 22);
      const y = Math.min(Math.max((-h.v.y * 0.5 + 0.5) * H, 22), H - 52);
      h.b.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      h.b.style.visibility = h.v.z > 1 ? 'hidden' : 'visible';
    }
  };

  let frames = 0, sumMs = 0, sumCpu = 0, worst = 0;
  const draw = (dt) => {
    const k = 1 - Math.exp(-dt * 9);
    az += (azT - az) * (dt ? k : 1);
    pol += (polT - pol) * (dt ? k : 1);
    idleT += dt;
    t += dt;
    const c0 = performance.now();
    S.update(dt, reduced ? (S.stillT ?? 4) : t);
    place();
    r.render(scene, camera);
    proj();
    sumCpu += performance.now() - c0;
  };

  const resize = () => {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    W = w;
    H = h;
    r.setPixelRatio(baseDpr());
    r.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    camera.setViewOffset(w, h, 0, PAD / 2, w, h); // centre the scene in the area above the caption bar
    still();
  };

  // Loop control
  let raf = 0, still_ = 0, last = 0, vis = true, docVis = !document.hidden, dead = false;
  const want = () => vis && docVis && !reduced && !dead;
  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const ms = now - last;
    if (ms < 15.5) return;
    last = now;
    if (!W) return;
    draw(Math.min(ms, 50) / 1000);
    if (++frames > 8) {
      sumMs += ms;
      worst = Math.max(worst, ms);
      if ((frames - 8) % 40 === 0 && sumMs / (frames - 8) > 22 && dprScale > 0.6) {
        dprScale = Math.max(0.6, dprScale - 0.2); // frame budget: trade resolution for speed
        r.setPixelRatio(baseDpr());
        sumMs = 0;
        frames = 8;
      }
    }
  };
  const sync = () => {
    if (want() && !raf) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    } else if (!want() && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    if (!want()) still();
  };
  function still() {
    if (raf || still_ || dead || !W) return;
    still_ = requestAnimationFrame(() => {
      still_ = 0;
      if (!dead && !raf && W) draw(0);
    });
  }

  const ac = new AbortController();
  const sig = { signal: ac.signal };
  let drag = null;
  cv.addEventListener('pointerdown', (e) => {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' };
    cv.setPointerCapture(e.pointerId);
    cv.style.cursor = 'grabbing';
    idleT = 0;
  }, sig);
  cv.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    azT = Math.max(-AZ, Math.min(AZ, azT - (e.clientX - drag.x) * 0.0065));
    if (!drag.touch) polT = Math.max(0.55, Math.min(1.35, polT - (e.clientY - drag.y) * 0.005)); // touch: vertical drag scrolls the page
    drag.x = e.clientX;
    drag.y = e.clientY;
    idleT = 0;
    still();
  }, sig);
  const up = () => {
    drag = null;
    cv.style.cursor = '';
  };
  cv.addEventListener('pointerup', up, sig);
  cv.addEventListener('pointercancel', up, sig);
  cv.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-0.18, 0], ArrowRight: [0.18, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
    if (!d) return;
    e.preventDefault();
    azT = Math.max(-AZ, Math.min(AZ, azT + d[0]));
    polT = Math.max(0.55, Math.min(1.35, polT + d[1]));
    idleT = 0;
    still();
  }, sig);
  document.addEventListener('visibilitychange', () => { docVis = !document.hidden; sync(); }, sig);
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  const io = new IntersectionObserver((es) => { vis = es[es.length - 1].isIntersecting; sync(); });
  io.observe(container);

  resize();
  try {
    await r.compileAsync?.(scene, camera);
  } catch { /* first render compiles synchronously instead */ }
  performance.mark('sc:compiled');
  if (!dead && W) draw(0);
  performance.mark('sc:first-frame');
  sync();

  const inst = {
    unmount() {
      if (dead) return;
      dead = true;
      active = null;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(still_);
      ac.abort();
      ro.disconnect();
      io.disconnect();
      S.dispose?.();
      disposeScene(scene);
      cv.remove();
      ov.remove();
      cv.className = '';
      cv.removeAttribute('tabindex');
      cv.removeAttribute('role');
      cv.removeAttribute('aria-label');
      container.style.position = prevPos;
      r.renderLists.dispose();
      idleTimer = setTimeout(() => { if (!active) release(); }, 20000);
    },
    /** Measurement helper: frames drawn, mean frame interval and CPU time per frame (ms). */
    stats: () => ({ frames: Math.max(frames - 8, 0), avgMs: frames > 8 ? sumMs / (frames - 8) : 0, worstMs: worst, cpuMs: frames ? sumCpu / frames : 0, dpr: baseDpr() }),
  };
  active = inst;
  return inst;
}

// Shared helpers for showcase scenes. Everything is procedural; the engine disposes whatever ends up in the scene graph.
export const C = {
  cobalt: 0x1d4ed8, amber: 0xd97706, emerald: 0x15803d, red: 0xdc2626, orange: 0xf6821f,
  graphite: 0x222933, dark: 0x161b22, steel: 0x9aa6b2, light: 0xe2e8f0, paper: 0xf8fafc,
  ground: 0xf1f5f9, line: 0xbac6d3, walnut: 0x7b5438, brass: 0xd6a13b, pcb: 0x14533c, sky: 0x60a5fa,
};

export function createKit(THREE, ctx) {
  const T = THREE;
  const cache = new Map();
  const V = (p) => new T.Vector3(p[0], p[1], p[2]);

  /** Standard material, cached per colour + options. */
  const m = (c, o) => {
    const k = c + JSON.stringify(o || 0);
    let x = cache.get(k);
    if (!x) cache.set(k, (x = new T.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.08, ...o })));
    return x;
  };
  /** Unlit glowing material (optionally translucent). */
  const glow = (c, op = 1) => {
    const k = 'g' + c + op;
    let x = cache.get(k);
    if (!x) cache.set(k, (x = new T.MeshBasicMaterial({ color: c, transparent: op < 1, opacity: op, depthWrite: op >= 1, toneMapped: false })));
    return x;
  };
  const glass = (c = 0x93c5fd, op = 0.22) => m(c, { transparent: true, opacity: op, roughness: 0.1, depthWrite: false });

  const mesh = (g, mat, x = 0, y = 0, z = 0) => {
    const o = new T.Mesh(g, mat);
    o.castShadow = o.receiveShadow = true;
    o.position.set(x, y, z);
    return o;
  };
  // Box, cylinder: y is the BOTTOM of the object, x/z the centre.
  const box = (w, h, d, mat, x, y = 0, z) => mesh(new T.BoxGeometry(w, h, d), mat, x, y + h / 2, z);
  const cyl = (rt, rb, h, mat, x, y = 0, z, seg = 28) => mesh(new T.CylinderGeometry(rt, rb, h, seg), mat, x, y + h / 2, z);
  const sph = (r, mat, x, y, z, seg = 18) => mesh(new T.SphereGeometry(r, seg, seg >> 1), mat, x, y, z);
  /** Rounded slab: outline in XY (w x h), thickness d along Z. y is the bottom. */
  const rbox = (w, h, d, r, mat, x, y = 0, z) => {
    const s = new T.Shape();
    s.moveTo(r, 0).lineTo(w - r, 0).quadraticCurveTo(w, 0, w, r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h)
      .lineTo(r, h).quadraticCurveTo(0, h, 0, h - r).lineTo(0, r).quadraticCurveTo(0, 0, r, 0);
    const g = new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 5 });
    g.translate(-w / 2, 0, -d / 2);
    return mesh(g, mat, x, y, z);
  };
  const group = (...c) => {
    const g = new T.Group();
    c.forEach((o) => o && g.add(o));
    return g;
  };

  const path = (pts) => new T.CatmullRomCurve3(pts.map(V));
  const tube = (curve, r, mat, seg = 40) => new T.Mesh(new T.TubeGeometry(curve, seg, r, 6, false), mat);

  /** Small canvas texture; draw(ctx2d, w, h). */
  const tex = (draw, w = 256, h = 256) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 2;
    return t;
  };

  /** Billboard pill label. */
  const label = (text, h = 0.3, fg = '#11161d', bg = 'rgba(255,255,255,0.94)') => {
    const c = document.createElement('canvas');
    let g = c.getContext('2d');
    g.font = '600 38px ui-monospace, Menlo, monospace';
    const w = Math.ceil(g.measureText(text).width) + 36;
    c.width = w;
    c.height = 64;
    g = c.getContext('2d');
    g.font = '600 38px ui-monospace, Menlo, monospace';
    g.fillStyle = bg;
    g.beginPath();
    g.roundRect(2, 2, w - 4, 60, 22);
    g.fill();
    g.fillStyle = fg;
    g.textBaseline = 'middle';
    g.fillText(text, 18, 34);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    const s = new T.Sprite(new T.SpriteMaterial({ map: t, depthWrite: false, toneMapped: false }));
    s.scale.set((h * w) / 64, h, 1);
    return s;
  };

  /** Instanced packets moving along curves. update(t) advances them. */
  const flow = (curves, per, mat, size = 0.07, speed = 0.3) => {
    const im = new T.InstancedMesh(new T.SphereGeometry(size, 8, 6), mat, curves.length * per);
    im.frustumCulled = false;
    const d = new T.Object3D();
    const update = (t) => {
      let i = 0;
      curves.forEach((c, ci) => {
        for (let j = 0; j < per; j++) {
          const u = (((t * speed + j / per + ci * 0.17) % 1) + 1) % 1;
          c.getPointAt(u, d.position);
          d.updateMatrix();
          im.setMatrixAt(i++, d.matrix);
        }
      });
      im.instanceMatrix.needsUpdate = true;
    };
    update(0);
    return { mesh: im, update };
  };

  /** Standard diorama: studio lights, round contour plinth, camera. */
  const stage = () => {
    const scene = new T.Scene();
    scene.background = new T.Color(0xe3e8ee);
    scene.add(new T.HemisphereLight(0xeef5ff, 0x9aa6b5, 1.15));
    const key = new T.DirectionalLight(0xfffdf8, 2.15);
    key.position.set(5.8, 9.2, 5.2);
    if (ctx.shadows) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      const s = key.shadow.camera;
      s.near = 2;
      s.far = 24;
      s.left = s.bottom = -4.6;
      s.right = s.top = 4.6;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = 0.02;
    }
    scene.add(key);
    const rim = new T.DirectionalLight(0x60a5fa, 0.52);
    rim.position.set(-6.5, 4.2, -5.5);
    scene.add(rim);
    scene.add(cyl(3.7, 3.75, 0.4, m(C.ground, { roughness: 0.8 }), 0, -0.4, 0, 72));
    const lm = glow(C.line);
    [1.3, 2.4, 3.45].forEach((r) => {
      const ring = new T.Mesh(new T.RingGeometry(r, r + 0.03, 96), lm);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.004;
      scene.add(ring);
    });
    return { scene, camera: new T.PerspectiveCamera(30, 1, 0.1, 60) };
  };

  return { T, C, m, glow, glass, mesh, box, cyl, sph, rbox, group, path, tube, tex, label, flow, stage, V };
}

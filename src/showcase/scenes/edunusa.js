// EDUNUSA: module buildings around a central SSO tower, packets through a Kong gateway arch, face-scan frame.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, sph, rbox, tube, path, flow, label, T } = k;
  const { scene, camera } = k.stage();
  const mods = [C.cobalt, C.amber, C.emerald, 0x7c3aed, 0x0e7490, C.red];
  const curves = [];
  mods.forEach((c, i) => {
    const a = (i / 6) * Math.PI * 2 + 0.52;
    const x = Math.sin(a) * 2.35, z = Math.cos(a) * 2.35 - 0.2;
    const h = 0.7 + (i % 3) * 0.25;
    const b = k.group(box(0.85, h, 0.85, m(0xf1f5f9)), box(0.95, 0.12, 0.95, m(c), 0, h), box(0.5, 0.18, 0.02, glow(0x93c5fd), 0, h * 0.35, 0.43));
    b.position.set(x, 0, z);
    b.rotation.y = a;
    scene.add(b);
    curves.push(path([[0, 0.06, 0], [x * 0.5, 0.06, z * 0.5 + 0.1], [x * 0.78, 0.06, z * 0.78]]));
    scene.add(tube(curves[i], 0.025, glow(C.line), 12));
  });
  // SSO tower
  const tower = k.group(cyl(0.38, 0.5, 2.4, m(C.cobalt, { metalness: 0.2 }), 0, 0, 0, 24), cyl(0.5, 0.5, 0.1, m(C.graphite), 0, 1.2, 0), cyl(0.2, 0.28, 0.3, m(C.graphite), 0, 2.4, 0));
  const key = sph(0.17, glow(C.amber), 0, 2.85, 0);
  tower.add(key);
  const ring = new T.Mesh(new T.TorusGeometry(0.62, 0.03, 6, 40), glow(C.sky, 0.7));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 1.7;
  tower.position.set(0, 0, -0.2);
  tower.add(ring);
  scene.add(tower);
  // Kong gateway arch
  const arch = new T.Mesh(new T.TorusGeometry(0.75, 0.09, 8, 32, Math.PI), m(C.graphite));
  arch.position.set(0, 0, 1.45);
  arch.castShadow = true;
  const kong = label('KONG', 0.24);
  kong.position.set(0, 1.12, 1.45);
  scene.add(arch, kong);
  const inbound = path([[0, 0.08, 3.1], [0, 0.08, 1.55], [0, 0.08, 0.4]]);
  scene.add(tube(inbound, 0.03, glow(C.line), 12));
  const pk = flow([inbound, ...curves], 3, glow(C.cobalt), 0.065, 0.22);
  scene.add(pk.mesh);
  // Face-scan frame on building 0 (attendance)
  const a0 = 0.52, fx = Math.sin(a0) * 3.05, fz = Math.cos(a0) * 3.05 - 0.2;
  const fg = k.group();
  [[0, 0.3, 0.5, 0.03], [0, -0.3, 0.5, 0.03], [-0.25, 0, 0.03, 0.6], [0.25, 0, 0.03, 0.6]].forEach(([x, y, w, h]) => fg.add(box(w, h, 0.02, glow(C.emerald), x, y, 0)));
  fg.add(new T.Mesh(new T.PlaneGeometry(0.5, 0.6), glow(C.emerald, 0.16)), sph(0.08, glow(0x86efac), 0, 0.1, 0.01, 10), box(0.26, 0.1, 0.02, glow(0x86efac), 0, -0.12, 0));
  const scan = box(0.5, 0.03, 0.02, glow(0x86efac), 0, 0, 0.01);
  fg.add(scan);
  fg.position.set(fx, 1.0, fz);
  fg.scale.setScalar(1.15);
  fg.rotation.y = a0;
  scene.add(fg, cyl(0.035, 0.035, 0.7, m(C.graphite), fx, 0, fz, 8));
  return {
    scene, camera, stillT: 3,
    frame: { target: [0, 1.0, 0.2], rx: 3.7, ry: 2.8, rz: 1.8 },
    hotspots: [{ id: 'sso', at: [0, 2.7, -0.2] }, { id: 'gw', at: [0, 0.95, 1.45] }, { id: 'face', at: [fx, 1.0, fz] }],
    update(dt, t) {
      pk.update(t);
      key.scale.setScalar(1 + Math.sin(t * 3) * 0.18);
      ring.scale.setScalar(1 + ((t * 0.5) % 1) * 0.4);
      ring.material.opacity = 0.7;
      scan.position.y = Math.sin(t * 2.4) * 0.27;
      fg.scale.setScalar(1 + Math.max(0, Math.sin(t * 2.4)) * 0.04);
    },
  };
}

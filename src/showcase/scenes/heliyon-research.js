// Heliyon Research: river cross-section with sediment layers, sampling probes, magnetism compass.
export function build(THREE, { kit: k }) {
  const { C, m, glow, glass, box, cyl, sph, rbox, T } = k;
  const { scene, camera } = k.stage();
  const W = 4.0, Dp = 1.5;
  const layers = [[0.3, 0x6b5440], [0.28, 0x9a7b5a], [0.26, 0xc9b38a], [0.24, 0x8c8f93], [0.22, 0xa88e6a]];
  let y = 0;
  const slab = k.group();
  layers.forEach(([h, c]) => {
    slab.add(box(W, h, Dp, m(c, { roughness: 0.95 }), 0, y, 0));
    y += h;
  });
  // banks and water
  slab.add(box(0.7, 0.55, Dp, m(0x7a8f4a, { roughness: 0.95 }), -W / 2 + 0.35, y, 0), box(0.7, 0.55, Dp, m(0x7a8f4a, { roughness: 0.95 }), W / 2 - 0.35, y, 0));
  const water = box(W - 1.4, 0.5, Dp - 0.04, glass(0x38bdf8, 0.45), 0, y, 0);
  slab.add(water);
  const surf = box(W - 1.4, 0.02, Dp - 0.04, glow(0xbae6fd, 0.5), 0, y + 0.5, 0);
  slab.add(surf);
  slab.position.set(-0.3, 0.02, -0.4);
  slab.rotation.y = 0.1;
  scene.add(slab);
  // probes
  const probes = [-1.1, 0, 1.1].map((x, i) => {
    const p = k.group(cyl(0.035, 0.035, 1.5, m(C.steel, { metalness: 0.7 }), 0, 0, 0, 10), cyl(0.07, 0.07, 0.16, m(C.amber), 0, 1.5, 0, 12), cyl(0.0, 0.04, 0.1, m(C.graphite), 0, -0.08, 0, 8));
    p.position.set(x, 1.1, 0.2 + i * 0.12);
    slab.add(p);
    return p;
  });
  // compass
  const comp = k.group(cyl(0.7, 0.75, 0.14, m(C.brass, { metalness: 0.7, roughness: 0.3 }), 0, 0, 0, 40), cyl(0.6, 0.6, 0.02, m(0xf8fafc), 0, 0.14, 0, 40));
  for (let i = 0; i < 4; i++) {
    const tick = box(0.04, 0.01, 0.12, m(C.graphite), Math.sin((i * Math.PI) / 2) * 0.5, 0.16, Math.cos((i * Math.PI) / 2) * 0.5);
    tick.rotation.y = (i * Math.PI) / 2;
    comp.add(tick);
  }
  const needle = k.group();
  const n1 = new T.Mesh(new T.ConeGeometry(0.07, 0.5, 4).rotateX(Math.PI / 2).translate(0, 0, 0.25), glow(C.red));
  const n2 = new T.Mesh(new T.ConeGeometry(0.07, 0.5, 4).rotateX(-Math.PI / 2).translate(0, 0, -0.25), glow(0xe2e8f0));
  needle.add(n1, n2, sph(0.05, m(C.graphite), 0, 0, 0, 8));
  needle.position.y = 0.2;
  comp.add(needle);
  comp.position.set(1.9, 0, 1.45);
  scene.add(comp);
  // magnetic field arcs
  const arcs = [0.9, 1.15].map((r, i) => {
    const a = new T.Mesh(new T.TorusGeometry(r, 0.015, 6, 40, Math.PI), glow(C.cobalt, 0.5 - i * 0.15));
    a.position.set(1.9, 0.2, 1.45);
    a.rotation.y = 0.6;
    scene.add(a);
    return a;
  });
  return {
    scene, camera, stillT: 1,
    frame: { target: [0.3, 0.8, 0.3], rx: 3.6, ry: 2.6, rz: 1.8 },
    hotspots: [{ id: 'layers', at: [-2.2, 0.9, 0.2] }, { id: 'probe', at: [-1.4, 2.7, -0.2] }, { id: 'compass', at: [1.9, 0.7, 1.45] }],
    update(dt, t) {
      probes.forEach((p, i) => (p.position.y = 1.0 + Math.sin(t * 1.1 + i * 1.7) * 0.18));
      needle.rotation.y = Math.exp(-((t % 6) * 0.9)) * Math.sin(t * 9) * 1.0 + 0.4 + Math.sin(t * 0.5) * 0.08;
      arcs.forEach((a, i) => (a.scale.setScalar(1 + 0.04 * Math.sin(t * 2 + i))));
      surf.position.y = layers.reduce((s, l) => s + l[0], 0) + 0.5 + Math.sin(t * 1.5) * 0.008;
    },
  };
}

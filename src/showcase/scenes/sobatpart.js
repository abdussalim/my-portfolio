// SobatPart: two-node server pair on a WireGuard link, parts shelf, GitOps arrow loop between repo and cluster.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, sph, rbox, tube, path, flow, T } = k;
  const { scene, camera } = k.stage();
  const rack = (x, z) => {
    const g = k.group(box(0.8, 1.5, 0.7, m(C.graphite, { metalness: 0.3 }), 0, 0, 0));
    for (let i = 0; i < 5; i++) {
      g.add(box(0.7, 0.16, 0.02, m(C.dark), 0, 0.12 + i * 0.27, 0.36));
      g.add(box(0.06, 0.05, 0.02, glow(i % 2 ? C.emerald : C.sky), -0.25, 0.17 + i * 0.27, 0.375));
    }
    g.position.set(x, 0, z);
    return g;
  };
  scene.add(rack(-2.4, 1.0), rack(-0.8, 1.0));
  const wg = path([[-2.4, 1.55, 1.0], [-1.6, 2.15, 1.0], [-0.8, 1.55, 1.0]]);
  scene.add(tube(wg, 0.045, glow(C.cobalt), 30));
  const pk = flow([wg], 5, glow(0xbfdbfe), 0.05, 0.4);
  scene.add(pk.mesh);
  // marketplace shelf with parts
  const sh = k.group(box(3.2, 0.1, 0.8, m(C.walnut), 0, 0.55, 0), box(3.2, 0.1, 0.8, m(C.walnut), 0, 1.15, 0), box(0.1, 1.7, 0.8, m(C.walnut), -1.6, 0, 0), box(0.1, 1.7, 0.8, m(C.walnut), 1.6, 0, 0), box(3.2, 1.7, 0.05, m(0xe2e8f0), 0, 0, -0.38));
  const bucket = k.group(box(0.55, 0.28, 0.4, m(C.amber), 0, 0, 0), box(0.55, 0.06, 0.1, m(C.steel, { metalness: 0.6 }), 0, 0, 0.24));
  bucket.position.set(-1.0, 0.6, 0);
  bucket.rotation.y = 0.3;
  const filt = (x, y) => cyl(0.16, 0.16, 0.34, m(C.cobalt), x, y, 0.05);
  sh.add(bucket, filt(-0.2, 0.6), filt(0.15, 0.6), filt(0.5, 0.6), box(0.5, 0.35, 0.4, m(C.graphite), 1.0, 0.6, 0), cyl(0.2, 0.2, 0.32, m(C.amber), -0.9, 1.2, 0), box(0.45, 0.35, 0.4, m(C.steel, { metalness: 0.5 }), 0, 1.2, 0), cyl(0.15, 0.15, 0.4, m(C.emerald), 0.9, 1.2, 0));
  sh.position.set(-0.2, 0, -1.7);
  scene.add(sh);
  // GitOps: repo -> ring -> cluster
  const repo = k.group(box(0.7, 0.7, 0.7, m(C.dark), 0, 0, 0), sph(0.08, glow(C.amber), -0.15, 0.45, 0.36), sph(0.08, glow(C.emerald), 0.15, 0.3, 0.36));
  repo.position.set(0.9, 0, 0.9);
  const cluster = k.group();
  [[0, 0], [0.38, 0], [0, 0.38], [0.38, 0.38]].forEach(([x, z]) => cluster.add(box(0.34, 0.5, 0.34, m(C.cobalt), x, 0, z)));
  cluster.position.set(2.5, 0, 0.75);
  const loop = new T.Group();
  const torus = new T.Mesh(new T.TorusGeometry(0.5, 0.045, 8, 36, Math.PI * 1.6), glow(C.amber));
  loop.add(torus);
  [0, Math.PI * 1.6].forEach((a, i) => {
    const cone = new T.Mesh(new T.ConeGeometry(0.12, 0.26, 12), glow(C.amber));
    cone.position.set(Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0);
    cone.rotation.z = a + (i ? Math.PI : 0);
    loop.add(cone);
  });
  loop.position.set(1.7, 0.95, 0.85);
  scene.add(repo, cluster, loop);
  return {
    scene, camera, stillT: 2,
    frame: { target: [0, 0.8, 0], rx: 3.7, ry: 2.7, rz: 1.8 },
    hotspots: [{ id: 'wg', at: [-1.6, 2.1, 1.0] }, { id: 'shelf', at: [-0.2, 1.85, -1.7] }, { id: 'gitops', at: [1.7, 1.6, 0.85] }],
    update(dt, t) {
      pk.update(t);
      loop.rotation.z = -t * 1.4;
    },
  };
}

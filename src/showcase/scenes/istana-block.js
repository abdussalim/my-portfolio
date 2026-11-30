// Istana Block: grass-block pavers assemble on a lot (instanced), factory, Cloudflare-orange edge cloud.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, sph, path, flow, T } = k;
  const { scene, camera } = k.stage();
  const COLS = 8, ROWS = 6, N = COLS * ROWS, S = 0.36;
  const body = new T.InstancedMesh(new T.BoxGeometry(S - 0.02, 0.1, S - 0.02), m(0xaab4c0, { roughness: 0.85 }), N);
  const holes = new T.InstancedMesh(new T.BoxGeometry(0.09, 0.115, 0.09), m(C.emerald, { roughness: 0.95 }), N * 2);
  body.receiveShadow = true;
  body.castShadow = true;
  body.frustumCulled = holes.frustumCulled = false;
  const ox = 0.85, oz = 0.3, d = new T.Object3D();
  const cell = (i) => [ox + ((i % COLS) - (COLS - 1) / 2) * S, oz + (Math.floor(i / COLS) - (ROWS - 1) / 2) * S];
  const lot = new T.Mesh(new T.BoxGeometry(COLS * S + 0.1, 0.04, ROWS * S + 0.1), m(0x6b7280));
  lot.position.set(ox, 0.02, oz);
  lot.receiveShadow = true;
  scene.add(lot, body, holes);
  const set = (t) => {
    for (let i = 0; i < N; i++) {
      const [x, z] = cell(i);
      const u = Math.min(1, Math.max(0, (t % 10) * 1.6 - i * 0.07 - 0.2));
      const e = 1 - (1 - u) ** 3;
      const s = Math.max(e * Math.min(1, (10 - (t % 10)) * 1.2), 0.0001);
      d.position.set(x, 0.09 + (1 - e) * 1.4, z);
      d.scale.setScalar(s);
      d.updateMatrix();
      body.setMatrixAt(i, d.matrix);
      [-1, 1].forEach((q, j) => {
        d.position.set(x + q * 0.07, 0.09 + (1 - e) * 1.4 + 0.012, z + q * 0.07);
        d.updateMatrix();
        holes.setMatrixAt(i * 2 + j, d.matrix);
      });
    }
    body.instanceMatrix.needsUpdate = holes.instanceMatrix.needsUpdate = true;
  };
  set(6);
  // Factory
  const f = k.group(box(1.7, 0.9, 1.1, m(0xf1f5f9), 0, 0, 0), cyl(0.1, 0.12, 1.4, m(C.graphite), 0.6, 0.9, 0.2, 14), box(0.5, 0.5, 0.02, m(C.cobalt), -0.4, 0, 0.56));
  for (let i = 0; i < 3; i++) {
    const saw = box(0.5, 0.3, 1.1, m(C.cobalt), -0.58 + i * 0.58, 0.9, 0);
    saw.scale.set(1, 1, 1);
    f.add(saw, box(0.5, 0.12, 0.02, glow(0x93c5fd), -0.58 + i * 0.58, 0.55, 0.56));
  }
  f.position.set(-1.9, 0, -0.7);
  f.rotation.y = 0.35;
  scene.add(f);
  // Edge cloud
  const cloud = k.group();
  const om = glow(C.orange);
  [[0, 0, 0, 0.42], [0.45, -0.07, 0, 0.32], [-0.45, -0.07, 0, 0.32], [0.2, 0.2, 0, 0.3], [-0.2, 0.18, 0, 0.3]].forEach(([x, y, z, r]) => cloud.add(sph(r, om, x, y, z)));
  cloud.position.set(-1.9, 2.7, -0.7);
  const link = path([[-1.9, 2.4, -0.7], [-1.9, 1.7, -0.7], [-1.9, 1.35, -0.7]]);
  const pk = flow([link], 4, glow(C.orange), 0.05, 0.5);
  scene.add(cloud, pk.mesh);
  return {
    scene, camera, stillT: 7,
    frame: { target: [0, 1.0, 0], rx: 3.6, ry: 2.8, rz: 1.8 },
    hotspots: [{ id: 'lot', at: [ox, 0.2, oz + 0.3] }, { id: 'factory', at: [-1.9, 1.4, -0.7] }, { id: 'edge', at: [-1.9, 2.7, -0.7] }],
    update(dt, t) {
      set(t);
      cloud.position.y = 2.7 + Math.sin(t * 1.4) * 0.07;
      pk.update(t);
    },
  };
}

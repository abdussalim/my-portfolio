// Zaina Shop: small shop with product shelves (instanced), door camera with counting beam, visitor tokens, phone stock list.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, sph, rbox, path, T } = k;
  const { scene, camera } = k.stage();
  const wm = m(0xf1f5f9);
  const shop = k.group(box(3.0, 0.08, 2.2, m(0xcbd5e1), 0, 0, 0), box(3.0, 1.5, 0.08, wm, 0, 0, -1.06), box(0.08, 1.5, 2.2, wm, -1.46, 0, 0), box(0.08, 1.5, 0.9, wm, 1.46, 0, -0.65));
  // awning stripes
  for (let i = 0; i < 8; i++) shop.add(box(0.375, 0.08, 0.7, m(i % 2 ? C.paper : C.amber), -1.31 + i * 0.375, 1.5, 1.1));
  // shelves
  [0.35, 0.8, 1.25].forEach((y) => shop.add(box(2.5, 0.05, 0.4, m(C.walnut), -0.1, y, -0.82)));
  const cols = [C.cobalt, C.amber, C.emerald, C.red, 0x7c3aed];
  const N = 36;
  const prod = new T.InstancedMesh(new T.BoxGeometry(0.2, 0.26, 0.2), m(0xffffff), N);
  const d = new T.Object3D(), col = new T.Color();
  for (let i = 0; i < N; i++) {
    d.position.set(-1.1 + (i % 12) * 0.2, 0.38 + Math.floor(i / 12) * 0.45 + 0.13, -0.82);
    d.scale.set(1, 0.8 + ((i * 7) % 5) * 0.12, 1);
    d.updateMatrix();
    prod.setMatrixAt(i, d.matrix);
    prod.setColorAt(i, col.setHex(cols[(i * 3) % 5]));
  }
  prod.castShadow = true;
  shop.add(prod);
  shop.position.set(-0.4, 0, -0.2);
  scene.add(shop);
  // door camera + counting beam (door gap at +x side front: x ~ 1.05)
  const cam = k.group(box(0.3, 0.16, 0.16, m(C.graphite), 0, 0, 0), cyl(0.06, 0.06, 0.1, m(C.cobalt), 0, 0.04, 0.12, 10));
  cam.children[1].rotation.x = Math.PI / 2;
  cam.children[1].position.set(0, 0.08, 0.1);
  cam.position.set(1.05, 1.55, 0.95);
  scene.add(cam, cyl(0.03, 0.03, 0.2, m(C.graphite), 1.05, 1.5, 0.9, 8));
  const beam = box(1.0, 0.03, 0.02, glow(C.cobalt, 0.85), 0.95, 0.55, 0.9);
  const beamPlane = new T.Mesh(new T.PlaneGeometry(1.0, 1.0), glow(C.sky, 0.14));
  beamPlane.position.set(0.95, 0.6, 0.9);
  scene.add(beam, beamPlane);
  // visitor tokens walking across the beam
  const walk = path([[2.6, 0, 2.2], [1.3, 0, 1.4], [0.95, 0, 0.9], [0.7, 0, -0.1], [0.5, 0, -0.5]]);
  const people = [0, 1, 2, 3].map((i) => {
    const p = k.group(cyl(0.1, 0.12, 0.32, m(i % 2 ? C.amber : C.cobalt), 0, 0, 0, 12), sph(0.1, m(0xf5d0b0), 0, 0.42, 0, 12));
    p.scale.setScalar(0.75);
    scene.add(p);
    return p;
  });
  // phone with stock list
  const phone = k.group(rbox(0.8, 1.4, 0.08, 0.09, m(C.graphite), 0, 0, 0), rbox(0.7, 1.28, 0.01, 0.06, m(0xf8fafc), 0, 0.06, 0.045));
  [0.95, 0.72, 0.49, 0.26].forEach((y, i) => {
    phone.add(box(0.5, 0.05, 0.005, m(C.line), -0.05, y + 0.18, 0.056), box(0.14 + (i === 2 ? 0 : 0.08 * (3 - i)), 0.07, 0.005, m(i === 2 ? C.red : C.emerald), 0.15, y + 0.09, 0.056));
  });
  phone.position.set(2.25, 0.05, 0.7);
  phone.scale.setScalar(0.85);
  phone.rotation.set(-0.25, -0.7, 0);
  scene.add(phone);
  return {
    scene, camera, stillT: 3,
    frame: { target: [0.2, 0.9, 0.2], rx: 3.5, ry: 2.5, rz: 1.8 },
    hotspots: [{ id: 'shelf', at: [-0.5, 1.5, -0.9] }, { id: 'cam', at: [1.05, 1.8, 0.95] }, { id: 'phone', at: [2.25, 1.4, 0.7] }],
    update(dt, t) {
      people.forEach((p, i) => {
        const u = (t * 0.07 + i / 4) % 1;
        walk.getPointAt(u, p.position);
        p.position.y = Math.abs(Math.sin(t * 6 + i)) * 0.03;
      });
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      beam.scale.y = 1 + pulse;
      beamPlane.material.opacity = 0.12 + pulse * 0.06;
    },
  };
}

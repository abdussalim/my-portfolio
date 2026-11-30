// MGMP: teachers' hall with notice board, phone (PWA) showing attendance ticks, floating document and question cards.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, rbox, tex, T, sph } = k;
  const { scene, camera } = k.stage();
  // hall
  const hall = k.group(box(2.8, 1.1, 1.6, m(0xf1f5f9), 0, 0, 0));
  const rs = new T.Shape();
  rs.moveTo(-0.95, 0).lineTo(0.95, 0).lineTo(0, 0.62).closePath();
  const roof = new T.Mesh(new T.ExtrudeGeometry(rs, { depth: 3.0, bevelEnabled: false }).translate(0, 0, -1.5).rotateY(Math.PI / 2), m(C.cobalt));
  roof.position.set(0, 1.1, 0);
  roof.castShadow = true;
  hall.add(roof);
  for (let i = 0; i < 5; i++) hall.add(cyl(0.06, 0.06, 1.05, m(C.paper), -1.1 + i * 0.55, 0, 0.9, 10));
  hall.add(box(0.5, 0.75, 0.04, m(C.walnut), 0, 0, 0.81));
  [-0.9, 0.9].forEach((x) => hall.add(box(0.45, 0.4, 0.03, glow(0x93c5fd), x, 0.45, 0.81)));
  hall.position.set(0, 0, -1.2);
  scene.add(hall);
  // notice board
  const board = k.group(box(0.06, 0.8, 0.06, m(C.walnut), -0.55, 0, 0), box(0.06, 0.8, 0.06, m(C.walnut), 0.55, 0, 0), box(1.4, 0.8, 0.07, m(C.walnut), 0, 0.8, 0), box(1.26, 0.66, 0.02, m(0xc7a26b), 0, 0.87, 0.045));
  [[-0.4, 1.28, C.paper], [0, 1.18, 0xfef3c7], [0.4, 1.3, 0xdbeafe], [-0.2, 1.05, 0xdcfce7], [0.3, 1.02, C.paper]].forEach(([x, y, c], i) => board.add(box(0.3, 0.26, 0.01, m(c), x, y - 0.16, 0.07 + i * 0.001)));
  board.position.set(-1.7, 0, 0.7);
  board.rotation.y = 0.45;
  scene.add(board);
  // phone with ticks
  const phone = k.group(rbox(0.9, 1.6, 0.08, 0.1, m(C.graphite), 0, 0, 0), rbox(0.8, 1.48, 0.01, 0.07, m(0xf8fafc, { roughness: 0.3 }), 0, 0.06, 0.045));
  const ticks = [];
  for (let i = 0; i < 4; i++) {
    const y = 1.2 - i * 0.28;
    phone.add(box(0.34, 0.06, 0.005, m(C.line), 0.08, y, 0.056));
    const c = sph(0.07, glow(C.emerald), 0.28 + 0.02, y + 0.03, 0.065, 10);
    c.scale.set(1, 1, 0.3);
    ticks.push(c);
    phone.add(c, box(0.1, 0.1, 0.005, m(C.cobalt), -0.28, y - 0.02, 0.056));
  }
  phone.add(box(0.7, 0.14, 0.01, m(C.cobalt), 0, 0.14, 0.056));
  phone.position.set(1.65, 0.1, 0.8);
  phone.scale.setScalar(0.78);
  phone.rotation.set(-0.25, -0.5, 0);
  scene.add(phone);
  // floating cards
  const cards = [];
  for (let i = 0; i < 5; i++) {
    const q = i % 2;
    const card = k.group(box(0.5, 0.04, 0.38, m(q ? 0xfef3c7 : C.paper), 0, 0, 0), box(0.34, 0.01, 0.03, m(q ? C.amber : C.cobalt), 0, 0.04, -0.1), box(0.3, 0.01, 0.025, m(C.line), 0, 0.04, 0), box(0.22, 0.01, 0.025, m(C.line), -0.04, 0.04, 0.08));
    scene.add(card);
    cards.push(card);
  }
  return {
    scene, camera, stillT: 2,
    frame: { target: [0, 1.0, 0], rx: 3.5, ry: 2.5, rz: 1.8 },
    hotspots: [{ id: 'board', at: [-1.7, 1.5, 0.7] }, { id: 'phone', at: [1.65, 1.35, 0.8] }, { id: 'docs', at: [0, 2.7, 0.6] }],
    update(dt, t) {
      cards.forEach((c, i) => {
        const a = t * 0.35 + (i / 5) * 6.283;
        c.position.set(Math.sin(a) * 1.4, 2.0 + Math.sin(t * 1.2 + i) * 0.12, 0.7 + Math.cos(a) * 0.7);
        c.rotation.set(0.15, a, Math.sin(t + i) * 0.12);
      });
      ticks.forEach((tk, i) => {
        const p = (t * 0.7 - i * 0.5) % 4;
        tk.scale.set(1, 1, 0.3);
        tk.visible = p > 0 && p < 3.2;
      });
    },
  };
}

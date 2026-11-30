// Instrumeta: IoT board with sensors and blinking LEDs, wired to a small website panel.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, sph, rbox, path, tube, flow, T } = k;
  const { scene, camera } = k.stage();
  const board = k.group(box(2.4, 0.1, 1.6, m(C.pcb, { roughness: 0.4 }), 0, 0, 0));
  // traces
  for (let i = 0; i < 6; i++) board.add(box(1.6, 0.012, 0.025, m(C.brass, { metalness: 0.6 }), -0.1, 0.1, -0.6 + i * 0.2));
  // MCU + pins
  board.add(box(0.7, 0.1, 0.7, m(C.dark), 0, 0.1, 0));
  const pins = new T.InstancedMesh(new T.BoxGeometry(0.04, 0.03, 0.08), m(C.steel, { metalness: 0.7 }), 24);
  const d = new T.Object3D();
  for (let i = 0; i < 24; i++) {
    const side = Math.floor(i / 6), j = (i % 6) - 2.5;
    d.position.set(side < 2 ? (side ? 0.38 : -0.38) : j * 0.11, 0.13, side < 2 ? j * 0.11 : side === 2 ? 0.38 : -0.38);
    d.rotation.y = side < 2 ? Math.PI / 2 : 0;
    d.updateMatrix();
    pins.setMatrixAt(i, d.matrix);
  }
  board.add(pins);
  // sensors
  board.add(cyl(0.18, 0.18, 0.3, m(C.cobalt), -0.85, 0.1, 0.4, 16), box(0.4, 0.28, 0.3, m(C.sky), -0.8, 0.1, -0.45), cyl(0.15, 0.15, 0.22, m(0xe2e8f0), 0.55, 0.1, -0.5, 16), cyl(0.15, 0.15, 0.22, m(0xe2e8f0), 0.95, 0.1, -0.5, 16), box(0.4, 0.04, 0.5, m(C.dark), 0.7, 0.1, 0.4));
  // LEDs
  const leds = [C.emerald, C.amber, C.red].map((c, i) => {
    const l = sph(0.055, glow(c, 0.99), 0.4 + i * 0.16, 0.2, 0.7, 10);
    board.add(l);
    return l;
  });
  board.position.set(-0.9, 0.55, 0.3);
  board.rotation.y = 0.25;
  scene.add(board, box(0.1, 0.55, 0.1, m(C.graphite), -0.9, 0, 0.3));
  scene.add(box(2.0, 0.08, 1.4, m(C.graphite), -0.9, 0.4, 0.3));
  // website panel on a stand
  const web = k.group(rbox(1.9, 1.3, 0.08, 0.08, m(C.dark), 0, 0, 0), box(1.74, 0.1, 0.012, m(0xe2e8f0), 0, 1.1, 0.045), cyl(0.06, 0.12, 0.35, m(C.graphite), 0, -0.35, 0));
  const bars = [0, 1, 2, 3, 4, 5].map((i) => {
    const b = box(0.15, 1, 0.02, m(i % 3 === 0 ? C.amber : C.cobalt), -0.6 + i * 0.24, 0.2, 0.05);
    web.add(b);
    return b;
  });
  web.add(box(1.6, 0.012, 0.01, m(C.line), 0, 0.2, 0.04));
  web.position.set(1.7, 0.75, -0.6);
  web.rotation.y = -0.45;
  scene.add(web);
  const wire = path([[-0.1, 0.8, 0.15], [0.4, 0.5, 0.0], [0.9, 0.4, -0.3], [1.3, 0.6, -0.55]]);
  scene.add(tube(wire, 0.025, m(C.amber), 30));
  const pk = flow([wire], 4, glow(0xfde68a), 0.05, 0.4);
  scene.add(pk.mesh);
  return {
    scene, camera, stillT: 2,
    frame: { target: [0.3, 0.8, 0], rx: 3.0, ry: 1.9, rz: 1.8 },
    hotspots: [{ id: 'board', at: [-1.3, 1.2, 0.3] }, { id: 'led', at: [-0.5, 1.0, 1.1] }, { id: 'web', at: [1.7, 2.25, -0.6] }],
    update(dt, t) {
      pk.update(t);
      leds.forEach((l, i) => l.scale.setScalar(Math.sin(t * (4 + i * 1.7) + i) > 0 ? 1.25 : 0.55));
      bars.forEach((b, i) => {
        const h = 0.2 + (0.5 + 0.5 * Math.sin(t * 1.6 + i * 0.9)) * 0.6;
        b.scale.y = h;
        b.position.y = 0.2 + h * 0.5 - 0.0;
      });
    },
  };
}

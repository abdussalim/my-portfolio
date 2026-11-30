// DKN: clinic building split into glass tenant rooms (isolation), plus an ECG heart-pulse panel.
export function build(THREE, { kit: k }) {
  const { C, m, glow, glass, box, cyl, sph, rbox, path, tube, T } = k;
  const { scene, camera } = k.stage();
  const tenants = [C.cobalt, C.amber, C.emerald, 0x7c3aed, 0x0e7490, C.red];
  const gm = glass(0xbfdbfe, 0.2);
  const lamps = [];
  tenants.forEach((c, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = (col - 1) * 1.05, y = row * 0.85;
    const room = k.group(box(0.95, 0.05, 1.1, m(0xe2e8f0), 0, 0, 0), box(0.95, 0.04, 1.1, m(c), 0, 0.05, 0), box(0.95, 0.75, 0.03, gm, 0, 0.05, 0.55), box(0.03, 0.75, 1.1, gm, -0.475, 0.05, 0), box(0.03, 0.75, 1.1, gm, 0.475, 0.05, 0), box(0.95, 0.75, 0.03, m(0xf1f5f9), 0, 0.05, -0.55));
    room.add(box(0.28, 0.2, 0.28, m(c), -0.2, 0.09, 0), box(0.4, 0.04, 0.2, m(C.paper), 0.15, 0.3, -0.35));
    const lamp = sph(0.06, glow(c), 0.3, 0.7, 0, 10);
    room.add(lamp);
    lamps.push(lamp);
    room.position.set(x, y + 0.1, -0.3);
    scene.add(room);
  });
  scene.add(box(3.4, 0.1, 1.3, m(C.graphite), 0, 0, -0.3), box(3.4, 0.08, 1.3, m(0xf1f5f9), 0, 1.7, -0.3));
  // medical cross on the roof
  const cross = k.group(box(0.55, 0.16, 0.16, m(C.emerald), 0, 0, 0), box(0.16, 0.55, 0.16, m(C.emerald), 0, -0.2, 0));
  cross.position.set(0, 2.15, -0.3);
  scene.add(cross);
  // ECG panel
  const panel = k.group(rbox(2.0, 0.95, 0.08, 0.1, m(C.dark), 0, 0, 0));
  const pts = [[-0.85, 0.25, 0], [-0.5, 0.25, 0], [-0.4, 0.38, 0], [-0.3, 0.1, 0], [-0.2, 0.7, 0], [-0.08, -0.05, 0], [0.02, 0.25, 0], [0.4, 0.25, 0], [0.5, 0.4, 0], [0.6, 0.25, 0], [0.85, 0.25, 0]];
  const ecg = path(pts);
  const line = tube(ecg, 0.018, glow(C.emerald), 80);
  line.position.set(0, 0.2, 0.05);
  const dot = sph(0.05, glow(0xbbf7d0), 0, 0, 0.06, 8);
  panel.add(line, dot);
  panel.position.set(0, 0.0, 1.75);
  panel.rotation.x = -0.12;
  scene.add(panel);
  return {
    scene, camera, stillT: 2,
    frame: { target: [0, 1.0, 0.2], rx: 3.0, ry: 2.2, rz: 1.8 },
    hotspots: [{ id: 'rooms', at: [-1.05, 1.3, 0.3] }, { id: 'glass', at: [0.52, 0.5, 0.25] }, { id: 'pulse', at: [0, 1.0, 1.8] }],
    update(dt, t) {
      ecg.getPointAt((t * 0.4) % 1, dot.position);
      dot.position.y += 0.2;
      dot.position.z = 0.06;
      const beat = Math.max(0, Math.sin(t * 5));
      lamps.forEach((l, i) => l.scale.setScalar(1 + 0.4 * Math.max(0, Math.sin(t * 2 + i))));
      cross.scale.setScalar(1 + beat * beat * 0.05);
    },
  };
}

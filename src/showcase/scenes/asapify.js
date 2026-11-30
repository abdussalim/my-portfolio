// ASAPify: peatland map tile with hot-spot pins, two satellites with scan cones, alert beacon.
export function build(THREE, { kit: k }) {
  const { C, m, glow, box, cyl, sph, tex, T } = k;
  const { scene, camera } = k.stage();
  const map = tex((g, w, h) => {
    g.fillStyle = '#7c6a4c';
    g.fillRect(0, 0, w, h);
    [['#3f6b3a', 0.55], ['#5b7f3f', 0.35], ['#8a7752', 0.3]].forEach(([c, a], j) => {
      g.fillStyle = c;
      for (let i = 0; i < 9; i++) {
        const x = ((i * 97 + j * 53) % 256), y = ((i * 61 + j * 111) % 256);
        g.beginPath();
        g.ellipse(x, y, 40 + (i % 3) * 14, 26 + (i % 4) * 8, i, 0, 6.3);
        g.globalAlpha = a + 0.3;
        g.fill();
      }
    });
    g.globalAlpha = 1;
    g.strokeStyle = '#4a90c2';
    g.lineWidth = 9;
    g.beginPath();
    g.moveTo(0, 190);
    g.bezierCurveTo(80, 120, 150, 230, 256, 90);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1.5;
    for (let r = 30; r < 220; r += 26) {
      g.beginPath();
      g.ellipse(128, 128, r * 1.1, r * 0.8, 0.4, 0, 6.3);
      g.stroke();
    }
  });
  const tile = new T.Mesh(new T.BoxGeometry(4.2, 0.22, 4.2), [m(0x5b4a33), m(0x5b4a33), new T.MeshStandardMaterial({ map, roughness: 0.9 }), m(0x5b4a33), m(0x5b4a33), m(0x5b4a33)]);
  tile.position.y = 0.11;
  tile.receiveShadow = tile.castShadow = true;
  scene.add(tile);
  // hot-spot pins on a ring of radius 1.4
  const pins = [0.4, 1.9, 3.1, 4.4].map((a) => ({ a, x: Math.sin(a) * 1.4, z: Math.cos(a) * 1.4, hit: 0 }));
  const pm = m(C.red, { emissive: 0x7f1d1d });
  const rings = pins.map((p) => {
    scene.add(cyl(0.015, 0.015, 0.4, m(C.graphite), p.x, 0.22, p.z, 6), sph(0.1, pm, p.x, 0.68, p.z, 12));
    const r = new T.Mesh(new T.RingGeometry(0.12, 0.17, 24), glow(C.red, 0.7));
    r.rotation.x = -Math.PI / 2;
    r.position.set(p.x, 0.235, p.z);
    scene.add(r);
    return r;
  });
  // alert beacon
  const lamp = sph(0.14, glow(C.amber), -1.6, 1.15, -1.6, 14);
  const lampLight = new T.PointLight(0xffb454, 0, 4, 1.5);
  lampLight.position.copy(lamp.position);
  scene.add(cyl(0.05, 0.08, 0.9, m(C.graphite), -1.6, 0.22, -1.6, 8), lamp, lampLight);
  // satellites
  const sats = [0, 1].map((i) => {
    const g = k.group(box(0.3, 0.2, 0.3, m(C.steel, { metalness: 0.5 }), 0, -0.1, 0), box(0.62, 0.02, 0.26, m(C.cobalt, { metalness: 0.3 }), 0.5, 0, 0), box(0.62, 0.02, 0.26, m(C.cobalt, { metalness: 0.3 }), -0.5, 0, 0));
    const cone = new T.Mesh(new T.ConeGeometry(0.35, 1, 20, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2), glow(C.amber, 0.2));
    cone.material.side = T.DoubleSide;
    const grp = new T.Group();
    grp.add(g, cone);
    scene.add(grp);
    const orb = new T.Mesh(new T.RingGeometry(2.3, 2.33, 80), glow(C.sky, 0.5));
    orb.rotation.x = -Math.PI / 2;
    orb.position.y = 2.3 + i * 0.35;
    scene.add(orb);
    return { grp, cone, i };
  });
  const tmp = new T.Vector3();
  const ang = (t, i) => t * (0.5 + i * 0.14) * (i ? -1 : 1) + i * 2.4;
  return {
    scene, camera, stillT: 1.5,
    frame: { target: [0, 1.0, 0], rx: 3.7, ry: 2.7, rz: 1.8 },
    hotspots: [{ id: 'pin', at: [pins[1].x, 0.85, pins[1].z] }, { id: 'sat', at: [2.2, 2.4, 0] }, { id: 'alert', at: [-1.6, 1.4, -1.6] }],
    update(dt, t) {
      pins.forEach((p) => (p.hit = Math.max(0, p.hit - dt * 0.9)));
      sats.forEach(({ grp, cone, i }) => {
        const a = ang(t, i);
        grp.position.set(Math.sin(a) * 2.3, 2.3 + i * 0.35, Math.cos(a) * 2.3);
        tmp.set(Math.sin(a) * 1.4, 0.24, Math.cos(a) * 1.4);
        cone.lookAt(tmp);
        cone.scale.z = grp.position.distanceTo(tmp);
        const sx = tmp.x, sz = tmp.z;
        pins.forEach((p) => {
          if (Math.hypot(p.x - sx, p.z - sz) < 0.3) p.hit = 1;
        });
      });
      const hit = Math.max(...pins.map((p) => p.hit));
      lampLight.intensity = hit * 3;
      lamp.scale.setScalar(1 + hit * 0.6);
      rings.forEach((r, j) => {
        const s = 1 + ((t * 0.8 + j * 0.3) % 1) * 1.6;
        r.scale.setScalar(s);
        r.material.opacity = 0.7;
      });
    },
  };
}

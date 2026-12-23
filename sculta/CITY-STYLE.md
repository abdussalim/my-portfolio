# Rooftop night city — shared style for every SCULTA model (Dec 2026 rebuild)

The portfolio world is now a cluster of connected rooftops in an original anime night city.
The player walks on the rooftops (walk surface is z=0 in SCULTA / y=0 in three.js). Streets are far below.
Mood: late evening after rain, deep indigo sky, warm window light, saturated neon accents. Original design only:
no real brands, logos, franchise props or readable real-world signage except the portfolio's own project names.

Engine: sculta-3d 0.4.7. Z-up, metres. A model's front faces -Y (becomes +Z in the GLB, toward the plaza).
Wrap mesh lists in union([...]) (a bare list with separate mat() is silently dropped). No nested comprehensions
or list indexing. Every part must pass --strict.

Palette (r,g,b 0..1):
  concrete (0.36,0.38,0.46)  concreteDark (0.24,0.25,0.32)  asphalt (0.17,0.17,0.22)  steel (0.52,0.56,0.64)
  rust (0.55,0.33,0.26)  wood (0.55,0.38,0.26)  tile (0.30,0.33,0.42)  cream (0.92,0.88,0.80)
  windowWarm (1.0,0.80,0.45)  windowCool (0.62,0.82,1.0)
  neonPink (1.0,0.32,0.65)  neonCyan (0.22,0.90,0.95)  neonViolet (0.66,0.48,1.0)  neonAmber (1.0,0.70,0.22)
  neonLime (0.62,1.0,0.35)  neonRed (1.0,0.30,0.30)
Use flat matte colours (roughness 0.7-0.95) for structure; neon and windows are emissive.

Naming the renderer relies on:
  - materials `glow_*` are emissive (windows, screens, neon tubes, LEDs, lamps); `glow_blink*` blink.
  - materials `leaf_*` sway in the wind (rooftop plants, hanging vines).
  - materials `water_*` are animated water (puddles: flat, 1-3 mm above the floor, alpha ~0.8).
  - parts `anim_spin_*` spin around their vertical axis (rooftop fans, radar); `anim_bob_*` bob (drones);
    `anim_roll_x_*` / `anim_roll_y_*` roll around the X / Y axis from their pivot (wheels, fans facing front).
  - `_tmp` names are helpers, not exported.
Neon signs: build tubes with tube([...], r=0.02..0.035) or text3d("NAME", height=.., depth=0.04) in a glow_ material
on a dark backing board. Project names are allowed and encouraged on their own buildings.

Budget: project buildings <= 7000 triangles and <= 260 KB raw GLB each.

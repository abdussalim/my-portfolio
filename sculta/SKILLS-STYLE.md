# SCULTA skill-object style guide

Same engine, palette and naming as sculta/STYLE.md (read it first), with these differences:

Engine: npx sculta eval --strict --scene --out <name>.glb --render <name>.png --view iso <name>.sculta
(run inside sculta/). Syntax: node_modules/sculta-3d/SKILL.md and llms.txt.

Each model is ONE skill object standing on its own small FLOATING ISLET:
- Islet (part names `islet_grass`, `islet_rock`): grass disc radius 1.15, 0.12 thick, top at z=0
  (cyl(1.15, 0.12, segs=40, z0=-0.12)); under it a rocky inverted cone/revolve from radius ~1.1 at z=-0.12
  tapering to a point near z=-1.3, earthy colours (cliff (0.87,0.70,0.52) upper, rock (0.55,0.47,0.42) lower),
  optionally 2-3 small rock chunks. Keep the islet under ~400 triangles.
- The object sits on the grass (z0=0) within radius 1.0 of the centre, 0.6 to 1.6 tall, chunky and readable from 6 m away.
- Front faces -Y.
- NO brand logos, wordmarks, trademark shapes or brand names anywhere (no Arduino/Docker/Kubernetes/etc. marks,
  no text3d of product names). Generic objects only. Abstract "code lines" as thin coloured boxes are fine.
- Budget <= 6000 triangles, GLB <= 250 KB, <= 30 parts, every part passes --strict.

Naming the web viewer uses (in addition to glow_* and anim_spin_* / anim_bob_*):
- Material names starting `glow_blink` (e.g. `glow_blink_led`) blink on and off, day and night. Use for status LEDs.
- anim_spin_* parts spin around their own vertical axis; give them pivot("center") so the origin is on their axis.
  For a wheel or gear that should turn around a horizontal axis, name it `anim_roll_x_<name>` (turns around its own X axis)
  or `anim_roll_y_<name>` (around its own Y axis in SCULTA coordinates), again with pivot("center").

# SCULTA landmark style guide (shared by all modelers)

Engine: `npx sculta ...` (sculta-3d 0.4.7, a devDependency).
Eval + export + preview:
  cd sculta/ && npx sculta eval --strict --scene --out <slug>.glb --render <slug>.png --view iso <slug>.sculta
  (also try --view front). Language reference: node_modules/sculta-3d/SKILL.md and llms.txt. Run `npx sculta spec` for the concise spec.

Coordinates: Z-up, metres. Front of the building faces -Y (it becomes +Z, toward the camera, in the GLB).
Footprint: everything inside x,y in [-1.2, 1.2]. Base sits on z=0 (use z0=0 or z0=<stack height>; primitives are centred otherwise).
Height: about 1.0 to 2.2 tall (towers may reach 2.4).
Look: stylised "modern anime town" diorama, chunky readable shapes, small bevels (bevel(vertical, 0.02..0.05)) on main volumes, no tiny details under 0.03.
Budget: <= 6000 triangles per landmark, GLB <= 250 KB. Use segs=12..24 for cylinders; icosphere subdiv 1-2 for foliage.

Palette (use mat(name, color=(r,g,b), roughness=..)); colours 0..1:
  cream (0.98,0.95,0.88)  white (1,0.99,0.97)  stone (0.91,0.89,0.85)  mid (0.65,0.71,0.79)
  dark (0.18,0.23,0.33)  slate (0.11,0.15,0.22)  cobalt (0.17,0.39,0.94)  cobaltDark (0.11,0.25,0.62)
  cobaltSoft (0.48,0.71,1.0)  amber (0.97,0.72,0.19)  yellow (0.98,0.80,0.08)  emerald (0.08,0.61,0.41)
  emeraldDark (0.05,0.44,0.30)  red (0.90,0.27,0.23)  vermilion (0.91,0.28,0.22)  wood (0.78,0.56,0.33)
  woodDark (0.43,0.28,0.19)  brick (0.87,0.48,0.37)  leaf (0.25,0.64,0.36)  leaf2 (0.37,0.79,0.43)
  sakura (1.0,0.71,0.84)  peat (0.48,0.33,0.24)  water (0.24,0.77,0.97)  clay (0.85,0.53,0.39)  glass (0.54,0.84,1.0)

Naming conventions the web viewer relies on:
  - Material names starting with `glow_` (e.g. `glow_window`) become emissive at night. Use them for windows, screens, LEDs.
  - Part names starting with `anim_spin_` spin around their own vertical axis (rings, radar, satellite, fan).
  - Part names starting with `anim_bob_` bob up and down (buoys, drones, floating halos).
  - Use `_tmp = ...` for helper parts you cut with so they are not exported.
  - Keep part count modest (<= 30). Name parts clearly (walls, roof, tower, sign...).
Include in every model one "signature" element that makes the project recognisable at a glance.
Every part must pass --strict (watertight). Fix any lint/critique warnings that matter.

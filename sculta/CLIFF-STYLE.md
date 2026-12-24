# Misty floating cliff islands — shared style for every SCULTA model (Dec 24 rebuild)

The portfolio world is a group of floating cliff islands in a sea of morning mist, joined by rope bridges.
Original anime-countryside look (painted, soft, calm); no franchise or real-brand assets, except the portfolio's
own project names on signs. Morning: cool teal-blue haze, warm low sun, soft long shadows.
Walkable ground is z=0 in SCULTA (y=0 in three.js) everywhere the player can go.

Engine: sculta-3d 0.4.7. Z-up, metres. A model's front faces -Y (becomes +Z in the GLB, toward the plaza).
Wrap mesh lists in union([...]). No nested comprehensions or list indexing. Every part must pass --strict.

Palette (r,g,b 0..1):
  grass (0.47,0.74,0.45) grassLight (0.60,0.82,0.50) moss (0.36,0.58,0.38) cliff (0.62,0.58,0.55)
  cliffDark (0.45,0.43,0.45) cliffWarm (0.74,0.64,0.54) earth (0.58,0.45,0.34) wood (0.66,0.48,0.32)
  woodDark (0.40,0.28,0.20) rope (0.80,0.70,0.52) roofTeal (0.27,0.50,0.56) roofSlate (0.30,0.34,0.42)
  roofRed (0.72,0.33,0.28) plaster (0.94,0.91,0.84) stone (0.80,0.78,0.73) water (0.45,0.78,0.92)
  sakura (1.0,0.76,0.86) flagRed (0.88,0.35,0.30) flagYellow (0.97,0.80,0.36) flagBlue (0.36,0.58,0.88)
  lanternWarm (1.0,0.78,0.45)
Matte (roughness 0.75-0.95).

Naming the renderer relies on:
  - `glow_*` emissive (lanterns, windows; they glow more at dusk/night); `glow_blink*` blink.
  - `leaf_*` sway in the wind (tree canopies, bushes, grass tufts, hanging prayer flags and cloth).
  - `water_*` animated water (ponds, streams; `water_fall*` for waterfall sheets, streaks run downward).
  - parts `anim_spin_*` spin about their vertical axis; `anim_bob_*` bob; `anim_roll_x_*` / `anim_roll_y_*`
    roll about X / Y from their pivot (water wheels, windmill blades facing front).
  - `_tmp` names are helpers. Never name anything `islet_*`.
Signs: a hanging wooden board with the project name via text3d("NAME", height=.., depth=0.03) in a dark wood
or cream material (not glowing), hung from a short post or the eaves by two rope lines.
Budget: project buildings <= 7000 triangles and <= 260 KB raw GLB each.

// Builds the 3D scene from its SCULTA (Sculta-Pipe) sources in /sculta into the glTF files the site loads.
//   1. SCULTA evaluates each .sculta file (watertight check on) and exports .glb plus an iso .png render,
//      shown on devices that get no live 3D.
//   2. gltfpack compresses each .glb with meshopt (quantised, about 3-4x smaller). Node and material names
//      are kept, because the viewer reads glow_* materials and anim_* parts by name.
//   A model with a finished file in assets/models/<name>.glb (committed) is copied as it is instead: the player
//   is SCULTA's build reworked in Blender (smooth head, face and hair; scripts/blender/player.py says how to
//   regenerate it), and Blender doesn't run on Vercel. Its iso .png is skipped (no page shows player.png).
// Usage: npm run models (also runs as the prebuild step). Output goes to public/models/ and is gitignored.
// SCULTA is GPL-3.0-or-later. It runs here at build time only; the browser receives the .glb output, not the engine.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const src = 'sculta';
const finished = join('assets', 'models');
const out = join('public', 'models');
const raw = join(out, '.raw');
mkdirSync(raw, { recursive: true });

const run = (args) => execFileSync('npx', ['--no-install', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });

let before = 0;
let after = 0;
for (const f of readdirSync(src).filter((n) => n.endsWith('.sculta'))) {
  const name = f.replace(/\.sculta$/, '');
  const tmp = join(raw, `${name}.glb`);
  const glb = join(out, `${name}.glb`);
  const done = join(finished, `${name}.glb`);
  if (existsSync(done)) {
    copyFileSync(done, glb);
    console.log(`models: ${name}.glb ${Math.round(statSync(glb).size / 1024)} KB (finished, from ${done})`);
    continue;
  }
  run(['sculta', 'eval', '--strict', '--scene', '--out', tmp, '--render', join(out, `${name}.png`), '--view', 'iso', join(src, f)]);
  run(['gltfpack', '-i', tmp, '-o', glb, '-cc', '-kn', '-km']);
  before += statSync(tmp).size;
  after += statSync(glb).size;
  console.log(`models: ${name}.glb ${Math.round(statSync(glb).size / 1024)} KB`);
}
rmSync(raw, { recursive: true, force: true });
console.log(`models: ${Math.round(before / 1024)} KB -> ${Math.round(after / 1024)} KB after meshopt`);

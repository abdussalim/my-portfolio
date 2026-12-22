// Builds the 3D landmarks from their SCULTA (Sculta-Pipe) sources into glTF files the site loads,
// plus an iso PNG render of each, shown on devices that get no live 3D.
// Usage: npm run models   (runs before `next build` via the prebuild hook)
// SCULTA is GPL-3.0-or-later. It runs here at build time only; the browser receives the .glb output, not the engine.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const src = 'sculta';
const out = join('public', 'models');
mkdirSync(out, { recursive: true });

const files = readdirSync(src).filter((f) => f.endsWith('.sculta'));
for (const f of files) {
  const name = f.replace(/\.sculta$/, '');
  execFileSync('npx', [
      '--no-install',
      'sculta',
      'eval',
      '--strict',
      '--scene',
      '--out',
      join(out, `${name}.glb`),
      '--render',
      join(out, `${name}.png`),
      '--view',
      'iso',
      join(src, f),
    ], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  console.log(`models: ${name}.glb`);
}

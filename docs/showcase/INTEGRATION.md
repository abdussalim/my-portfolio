# Project showcase (mini 3D) - integration

Code lives in `src/showcase/`. Nothing in it touches the DOM until `mountShowcase` is called, and everything heavy is a dynamic import (engine and each scene are separate chunks; `three` stays in the existing `three-vendor` chunk).

## API

```js
import { mountShowcase, SHOWCASE_SLUGS } from './showcase/index.js';

const handle = await mountShowcase(slug, container, { tier, lang });
// handle: { unmount(), stats() }  or  null
```

- `slug`: one of `SHOWCASE_SLUGS` (edunusa, sobatpart, istana-block, asapify, mgmp, zaina-shop, dkn, instrumeta, heliyon-research).
- `container`: any block element with a real size (see Sizing). It does not need `position: relative`; the engine sets it and restores it on unmount.
- `tier`: `'high' | 'mid' | 'low'`, normally `document.documentElement.dataset.tier` / `getDeviceTier()` from `src/perf/deviceTier.js` (default if omitted).
- `lang`: `'en' | 'id'` (labels, aria-label, hint text).
- Returns `null` (nothing was added to the DOM) when: tier is `low`, slug has no scene, WebGL context creation fails. **On `null`, keep the existing media/video/poster.**
- Only one showcase is active at a time. Mounting another one unmounts the previous one automatically.

## Modal wiring

1. Add an empty container inside the case-study modal, next to (or in place of) the existing media block. Put the old media inside the same wrapper so it is the fallback:

```html
<div class="case-3d" data-showcase>   <!-- the container -->
  <!-- existing poster / <video preload="none"> stays here as fallback -->
</div>
```

```css
.case-3d { position: relative; width: 100%; aspect-ratio: 16 / 10; max-height: 60vh; min-height: 240px; border-radius: 14px; overflow: hidden; background: #e3e8ee; }
@media (max-width: 640px) { .case-3d { aspect-ratio: 358 / 260; max-height: none; } }
```

2. When the modal opens (after the open animation starts, not before first paint), for the opened project:

```js
const box = modal.querySelector('[data-showcase]');
const handle = await mountShowcase(project.slug, box, { tier: document.documentElement.dataset.tier, lang });
if (handle) { box.dataset.live = '1'; /* hide fallback media: .case-3d[data-live] > :not(canvas):not(.sc-ov){display:none} */ }
modalState.showcase = handle;
```

3. When the modal closes, or the user switches project: `modalState.showcase?.unmount(); modalState.showcase = null;`. Unmount removes the canvas and overlay, aborts all listeners, disposes every geometry/material/texture and keeps the shared WebGL context for 20 s (reuse), then releases it.
4. Guard against a close during the `await`: if the modal is no longer open when the promise resolves, call `handle?.unmount()` immediately.
5. Esc: the showcase ignores it (the key event bubbles), the modal keeps owning it. Tab order: canvas (focusable, arrow keys rotate), then 3 hotspot buttons.

Call `mountShowcase` only on demand (modal open). Do not preload on page load.

## Sizing and responsiveness

- Works from 288 x 240 (320 px phones) up to any desktop size; the camera distance is refitted on every resize from the container aspect ratio (no fixed FOV), and the scene is centred above a 44 px caption bar.
- Verified: 900x560 (desktop modal), 358x260 (390 px phone), 288x240 (320 px phone). Screenshots: `docs/showcase/preview-<slug>.png`, `-390.png`, `-320.png`.
- Hotspot buttons are 44 x 44 px, clamped inside the container. The bottom caption is one line with ellipsis, so it never overflows.
- Touch: the canvas has `touch-action: pan-y`. A horizontal one-finger drag rotates; a vertical drag scrolls the page/modal as normal. Mouse/pen drag rotates in both axes (limits: about +-66 degrees azimuth, polar 0.55-1.35 rad). No pinch needed.
- Keyboard: focus the canvas, Arrow keys rotate.
- `prefers-reduced-motion`: one still frame (no loop, no auto-sway); manual rotation still re-renders on demand.

## Tier behaviour

| tier | WebGL | DPR | AA | shadows | notes |
|---|---|---|---|---|---|
| high | yes | up to 2 | yes | soft (1024 map) | 60 fps cap |
| mid | yes | up to 1.25 | no | no | same scenes |
| low | none created | - | - | - | `mountShowcase` returns `null`: keep existing media |

Extra budget logic: render loop runs only while the container is on screen (IntersectionObserver) and the tab is visible; capped at ~60 fps; if the mean frame interval exceeds 22 ms (after warm-up) the pixel ratio is lowered in 0.2 steps down to 0.6x.

## Misc

- `handle.stats()` -> `{ frames, avgMs, worstMs, cpuMs, dpr }` (measurement only).
- `disposeEngine()` (from `src/showcase/engine.js`) releases the shared renderer immediately (not needed normally).
- Labels/hotspot text live in `src/showcase/i18n.js` (EN/ID). Hotspot ids per scene are defined in each `scenes/<slug>.js`.
- Demo: `npx vite --config docs/showcase/vite.config.js` then open `http://localhost:5199/demo.html?slug=dkn&tier=mid&size=358x260`.
- Marks `sc:start`, `sc:built`, `sc:compiled`, `sc:first-frame` are written with `performance.mark` for profiling.

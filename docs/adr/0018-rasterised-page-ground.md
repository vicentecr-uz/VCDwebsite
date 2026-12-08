# 0018. Rasterised page ground

Status: Accepted (2026-12-08)

## Context
Chromium (Edge and Chrome) checks each tile of the page before drawing it. A tile that holds nothing but one flat colour, or a layer that does, skips rasterisation and goes to the screen as a solid-colour quad. On macOS those quads take a different colour-conversion path from rasterised tiles. On an external display with its own colour profile the two land one step apart: dark ground came out `#1f1f1f` in empty tiles and `#202020` everywhere else. That left a hard horizontal edge at the first empty tile below the footer, which scrolled with the page. During the home entrance it covered the whole page, because every entering word sits on its own layer and leaves the page layer empty. The built-in display converts both paths alike, and DevTools layer borders hide it because they put a border in every tile.

## Decision
- **The root paints the ground as a same-colour gradient on top of the background colour** (`Layout.astro` critical style: `background: <srf> linear-gradient(<srf>, <srf>)`). A gradient is a shader, so Chromium never reads a tile as flat colour and rasterises every tile the same way.
- **`body` paints no background of its own.** A flat colour covering a whole tile on top of the gradient makes that tile solid again, so the root alone paints the ground.

## Consequences
Empty ground tiles now cost raster memory, as tiles with content already do. Removing the gradient, or giving `body` (or any full-width element) a flat `srf` background, brings the edge back on external displays only; `e2e/page-ground.spec.ts` fails if the root layer gets a solid-colour tile again.

## Where
`src/layouts/Layout.astro` → critical inline style; `e2e/page-ground.spec.ts`

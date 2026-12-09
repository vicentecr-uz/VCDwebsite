# 0022. Rasterised page ground

Status: Accepted (2026-12-08)

## Context
Chromium (Edge and Chrome) checks each tile of the page before drawing it. A tile that holds nothing but one flat colour, or a layer that does, skips rasterisation and goes to the screen as a solid-colour quad. On macOS those quads take a different colour-conversion path from rasterised tiles. On an external display with its own colour profile the two land one step apart: dark ground came out `#1f1f1f` in empty tiles and `#202020` everywhere else. That left a hard horizontal edge at the first empty tile below the footer, which scrolled with the page. During the home entrance it covered the whole page, because every entering word sits on its own layer and leaves the page layer empty. The built-in display converts both paths alike, and DevTools layer borders hide it because they put a border in every tile.

## Decision
- **A fixed `html::before` paints the ground, as a same-colour gradient over the background colour** (`Layout.astro` critical style: `background: var(--sys-color-srf) linear-gradient(var(--sys-color-srf), var(--sys-color-srf))`). A gradient is a shader, so Chromium rasterises it instead of sending a solid-colour quad.
- **It extends half a viewport above and below the window** (`inset: -50vh 0`). When macOS rubber-bands past either end, Chromium slides the page and fills the gap with the root background as a solid-colour quad; the overhang covers that gap with the rasterised layer.
- **It is always its own layer** (`will-change: transform`). Without it, Chromium sometimes paints it into the scrolling page, which slides during the bounce and uncovers the gap.
- **WebKit does not get the layer** (`@supports not (font: -apple-system-body)`). The edge is a Chromium artefact. On iOS a permanent layer beneath the page moves ordinary content off the tiled page layer, so anything scrolled out of view and back redraws a few frames late; WebKit paints the ground from `html`'s own background instead.
- **`body` paints no background of its own.** It would paint over the ground layer, and a flat colour covering a whole tile is drawn as a solid-colour quad again.

## Consequences
One permanent layer of twice the viewport's height costs GPU memory. Removing the gradient, the overhang, or the layer promotion, or giving `body` (or any full-width element) a flat `srf` background, brings the edge back on external displays only; `e2e/page-ground.spec.ts` fails if the ground layer goes missing or draws a solid colour.

## Where
`src/layouts/Layout.astro` → critical inline style; `e2e/page-ground.spec.ts`

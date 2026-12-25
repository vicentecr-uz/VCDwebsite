# Architecture decision records

Source code carries no explanatory comments ([ADR 0001](0001-no-code-comments.md)). A decision that is important and not obvious from the code is recorded here instead; anything else is deleted, and a known shortcut becomes a GitHub issue plus a one-line `known limit: issue #N` marker at the code.

Each record names files and symbols, never line numbers, so `rg` finds the code. Update the record in the same PR when the decision changes; mark a reversed one **Superseded by NNNN** rather than deleting it.

| ADR | Decision |
| --- | --- |
| [0001](0001-no-code-comments.md) | No code comments; decisions live here, shortcuts are issues marked `known limit: issue #N` |
| [0002](0002-content-publishes-separately-from-engine.md) | Content publishes to main on its own lane, guarded against reverting others |
| [0003](0003-calm-dev-hmr.md) | The dev server never full-reloads on its own |
| [0004](0004-design-token-pipeline.md) | `tokens/design-tokens.json` is the single source of colour tokens |
| [0005](0005-dev-only-authoring-writers.md) | Authoring writes go through dev-only Vite routes that never ship |
| [0006](0006-asset-pipeline.md) | What ships is derived from the build output, not from content status |
| [0007](0007-viewport-canvas.md) | The viewport canvas holds the reader's place while a page morphs |
| [0008](0008-dev-tooling.md) | Dev tooling must degrade cleanly where it cannot run |
| [0009](0009-public-routes.md) | Public routing: Sabi subdomain, tracked short links, absolute metadata |
| [0010](0010-interface-ownership.md) | Components own their spacing; floating layers use the top layer |
| [0011](0011-media-rendering.md) | Image and video upgrades never move the page |
| [0012](0012-image-carousel.md) | Carousels scroll natively and follow fractional progress |
| [0013](0013-motion.md) | Chosen motion models and the rejected alternatives |
| [0014](0014-untrusted-input.md) | Links, colours, client IPs and the teaser gate |
| [0015](0015-webkit-view-transition-workarounds.md) | WebKit needs blur on the snapshot pair, clipped live snapshots and no filtered inline spans |
| [0016](0016-mobile-index-layouts.md) | Superseded by 0017. Mobile index: Snap, the strip prototypes and the layout poll |
| [0017](0017-mobile-home-split-layout.md) | Mobile home: one looping Flow carousel per section; a word-by-word entrance that gates the load cover and removes itself |
| [0018](0018-on-page-image-crop-editor.md) | The crop editor previews until the first edit, cancels losslessly and keeps its on-page ghost out of the content |
| [0019](0019-dev-panel-window.md) | Dev panels report visibility as intent, store position as viewport fractions and cap portrait height at the content |
| [0020](0020-in-page-text-editor.md) | Gap toolbars reveal on intent; Save writes structure first; the bar tracks unsaved and unpublished work separately |
| [0021](0021-header-wordmark-kerning.md) | Split wordmark letters get their kerning back from an unsplit probe |
| [0022](0022-rasterised-page-ground.md) | A fixed, overhanging, same-colour-gradient layer paints the ground so Chromium never draws it, or the bounce gap, as flat colour that converts differently on external displays |
| [0023](0023-caption-backing-and-optical-inset.md) | Image captions inset optically from the cap line and baseline, and choose a backing (edge blur, artwork tint or none) and an ink (auto, light or dark) |
| [0024](0024-navigation-veil-loading-frames.md) | Arrivals show the page after a grace window with skeletons in pending frames; images appear only once decoded, as a whole |
| [0025](0025-header-menu-and-wordmark.md) | Header menus open on hover or tap, close through one release path, and reset instantly on pagehide and mode switches |
| [0026](0026-block-tree.md) | Blocks own ordered children; a column is edited as its own document and moves are operations on ids |
| [0027](0027-check-runs-together.md) | `bun run check` runs its steps together; every run runs every step |

## Template

```md
# NNNN. Decision in one line

Status: Accepted (YYYY-MM-DD)

## Context
What forced a choice.

## Decision
What we do, stated so a reader can check code against it.

## Consequences
What this costs and what breaks if it is undone.

## Where
`path/to/file` → `symbol`
```

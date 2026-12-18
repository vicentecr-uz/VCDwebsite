# 0019. Dev panel window behaviour

Status: Accepted (2026-12-08, recorded from code comments)

## Context

Every dev panel is a floating window (`DevPanel.astro`) that can be dragged, resized, minimised and hoisted into the canvas shell. Its rules lived as comments in the component until the script moved into `src/scripts/devPanels.ts` (#391).

## Decision

**Visibility is intent.** During the exit fade the panel stays in the tree without `[hidden]` so the transition can play, while the `hidden` property reports the intent, so toggles and Escape stay consistent. Every dismiss path goes through it: the close control, Escape, and a tuner setting `panel.hidden = true`. The fade is skipped only when there is nothing to wait for; under reduced motion the CSS drops the rise but keeps the fade, and the script must let that fade run. A timer stands in for `transitionend` when the browser skips it. A panel already open on first paint sits in the open pose with no entrance. In the component catalog a hidden panel keeps its box (no `[hidden]`) for a second so the specimen well does not collapse.

**Stacking.** Panels raise from z-index 60 (above the header's 50) and stay below the save bar (90). The order is per session and never persisted.

**Position.** The stored position is the panel's top-left as fractions of the viewport (`{ x, y }`), so it restores proportionally on any window size without subtracting the panel's size; clamping to the viewport never overwrites the stored preference. Older centre (`{ u, v }`) and absolute (`{ left, top }`) records migrate once the panel has a rendered size. Viewport coordinates become local `left` and `top` through a 0,0 probe of the real containing block, because a fixed element's containing block is not its `offsetParent`; the writes happen in one synchronous turn so the probe never paints, and they clear the drag `translate` but keep the entrance `transform`. A panel opened from another panel sits beside it on the side nearer the cursor; one hoisted into the canvas shell sits beside the device preview, level with the click. A hoisted panel follows the shell's window, not the page's.

**Size.** A downward resize below 72px snaps the panel to its header bar and restores the size from before that gesture. Minimising re-fires the size observer, so it bails while minimised and snaps only on a shrink; hidden panels report 0 and only re-baseline. Portrait panels cap their height at the content: CSS resize would grow past it, and Gecko drops `fit-content` in `max-height`, so the cap is an inline `max-height` measured from the body's unstretched size, in hugged overflow (`overflow: hidden`, no stable gutter), because the alternatives undersize or narrow the content. Dragging back within 24px of that size returns the panel to auto height, with hysteresis so the first pixels of a shrink are not trapped. A south drag cannot pass the cap. The cap is re-measured when content changes, including `field-sizing: content` textareas, which grow on `input` without a DOM mutation. A natural size of 0 (an unlaid-out catalog specimen) is never written as the cap.

**Shared core.** Drag, keep-in-window, position and minimised persistence, and resize live in `createDevPanelWindow`, free of editor triggers, so another app (the prototype playground) can sync and reuse them. A caller's `docked()` turns them off, for example under a bottom-sheet breakpoint: drags are ignored, nothing is positioned inline, and the stored position returns when the panel undocks. `src/lib/devPanelDrag.ts` is a separate, simpler drag used by demo panels that never persist.

**Gallery Pages panel.** Thumbnail width comes from the signed 597px landscape body, not the panel's current size, and narrows only when the viewport cannot fit that body, so the three columns never scroll sideways. The panel opens at most 3.5 thumbnail rows tall in both views until the user resizes it; `max-height` stays at the content's hug so a drag can still grow it to the full list. That default waits until the panel is not morphing and its content has height, and it applies once per opening.

## Where

`src/scripts/devPanels.ts` → `mountDevPanels`, `raiseOverlay`, `placeBesideTrigger`, `setMinimized`, `finishShow`, `hideOverlayAnimated`, `onViewportResize`; `src/lib/devPanelWindow.ts` → `createDevPanelWindow` (`applyPosition`, `restorePosition`, `keepInWindow`, drag, resize); `src/components/DevPanel.astro`; `src/lib/devPanelCollapse.ts`; `src/scripts/devGalleryPagesLayout.ts` → `createGalleryPagesLayout`

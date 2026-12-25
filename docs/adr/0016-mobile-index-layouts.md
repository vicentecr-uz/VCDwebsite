# 0016. Mobile index: Snap layout, the strip prototypes and the layout poll

Status: Superseded by [0017](0017-mobile-home-split-layout.md) (2026-12-07)

## Context
The home page's mobile index was explored as a set of layouts and carousel effects, switched by `data-variant` and `data-effect` on `.home-shell`. Snap ships as the mobile default. A public poll on the home page lets visitors switch between four of them and vote. The dev-only pickers for the rest were removed; the other layouts and effects remain in code, reachable only by setting `data-variant` and `data-effect`. Several rules below exist only because of how iOS Safari scrolls, and look arbitrary in the code.

## Decision

### Snap (`[data-variant='snap']`, `home-mobile-proto.css`, `homeMobileProto.ts`)
- **Snap is Pinned plus page scroll snapping.** `homeStage.ts` maps it to `pinned` in `protoVariant`, and uses a focal line 4px under the stage because a snapped row rests its top edge on the stage.
- **Snapping is on only while the stage is pinned.** Script sets `data-proto-snapping` when `.home-stage` reaches the top. The browser's own proximity distance is about 200px and it re-snaps on any layout change, which pulled a reader resting on the bio down into the list whenever the stage advanced.
- **`--home-snap-top` is the pinned stage's height** (top padding plus frame). It is declared on the elements that use it, not on the shell, because it references container units and variables that only resolve inside `.home-columns`.
- **Rows, type names and the type hairline fade out as they cross the stage's bottom edge** (`home-snap-under`, a view timeline inset by `--home-snap-top`), so no text shows past the stage's top where the status bar is. The hairline is a `::before` box for that reason; a border on the section could not fade.
- **The stage's bottom margin reaches exactly to the page's end when the last project is under it**, and the first list's negative margin takes that room back. A pinned box cannot leave its container, so the stage lets go there and rides up when the page is pulled past its end.
- **The footer is sized in `lvh`, with `lvh - svh` of bottom padding.** Sizing by the visible height made the page change length as the browser bar hid mid-scroll, and the snap and the overshoot fought over it.
- **The footer fills the room under the last row, so the page ends where the last row snaps.** Snap drops the rail's trailing gap, which would push the page's end past that snap and let proximity snapping pull the reader back before the footer showed. The footer also snaps by its end, for a last row taller than one line.
- **Type names stick with the stage's cushion spring** (`kickCushionSpring`, `stepCushionSpring`): they overshoot where they stop and lag where they set off.

### Strips (`filmstrip`, `reel`, `tabs`, `gutter`)
- **The strip bleeds to the viewport's edges** (`50vw - 50cqw` of padding, the same as negative margin on the frame), so on a tablet the neighbouring covers are not cut off at the content rail.
- **List rows keep their own layer** (`will-change: opacity`). Without it a row is promoted only while its dimming fades, and its text shifts by a fraction of a pixel as it joins and leaves that layer.
- **Covers overshoot the gutter by 1.2%.** A rounded cover set exactly on the gutter reads as inset.
- **A video cover rests on its first-frame poster** (`.home-proto-poster`, a `div` because crop rules resize any `img` in a cropped cover). `homeStage.ts` fades a paused video out to that poster and rewinds it unseen.
- **A playing video carries the cover's radius itself.** Safari lets it escape the cover's rounded clip.
- **Reel ties its list to the strip.** The strip carries the list continuously; the list turns the strip only once a row has settled on its detent.
- **Tabs and Gutter reuse Reel's type row** (`.home-proto-types`): it names the focused cover's type, and a tap glides to that type's first cover without hiding the others.
- **Gutter's stage is a captionless strip**, so the list names the focused cover. Index and Feed (`home-mobile-refs.css`) are not strips: Feed moves each cover into its list row.

### Flow and Shift (`[data-effect='flow' | 'shift']`)
- **Script moves the strip and a critically damped spring settles it** (`place`, `glide`), publishing the position in covers as `--home-flow-at`. iOS's own scrolling coasted to rest between covers before snapping. A flick aims where 0.2s of coasting would reach, and at least one cover on.
- **Covers are stuck to the centre and take no room; empty `.home-proto-stop` boxes give the strip its length.** Cancelling the scroll with a transform made resting covers jitter on a phone, where scroll and animation are sampled at different moments.
- **A trackpad swipe or sideways wheel moves the strip directly**, and the spring takes over once the deltas tail off or stop, so it settles in one move.
- **Flow's path is one function of a cover's distance from the centre** (`--side`, `--depth`, `--turn`): it tracks the swipe at the centre, recedes straight away from the viewer, arrives already turned so two covers clear as they swap, and fades by two places back.
- **Shift keeps the cover being left in front of the one arriving** (`data-proto-back`, set from the side of the last resting place the strip is on), and its blur and opacity reach rest slightly short of centre so the spring's tail does not read as settling late.
- **Shift carries the image carousel block's dots** (`.home-proto-dots`, built from `carouselDotGeometry` and `carouselDotAppearance` with that block's own classes), plus autoplay: left alone, the active dot's mark stretches to a line that fills over five seconds and then `glide`s to the next cover. CSS runs that clock through `animationend`. Touching the strip clears `data-proto-auto` for fifteen seconds. Each dot is a button, 44px tall, that glides to its cover.
- **The carousel effects ignore reduced motion**, by the owner's choice for these prototypes.

### The layout poll (`HomeLayoutPoll.astro`, `layout-vote-handler.ts`, `functions/api/layout-vote.ts`)
- **Options are a layout plus an effect**: A Snap, B Tabs with Flow, C Gutter with Flow, D Gutter with Shift. Picking one writes `data-variant` and `data-effect` on the shell. It is mobile only.
- **The option shown first is random; the letters are fixed.** Whatever loads first is judged longest and anchors the rest, so an inline script in `index.astro` picks one of `layoutPollOptions` before first paint and records it as `data-poll-first` (the poll script picks instead after a client-side navigation, where inline scripts do not rerun). Letters stay put so people can talk about "C" in replies. Each vote stores the option its voter was shown first (`first`), to check afterwards whether that still skews the result.
- **Send unlocks once every option has been picked**, and is held, not tapped. The fill's own `clip-path` transition is the timer: reaching the far edge while still held sends. The button has no pressed colour because the fill is that colour.
- **A quick tap on Send shows a "Hold" hint**, a manual popover placed from the button's box, because the fill is easy to miss under a thumb. It is a popover so the collapsing picker cannot clip it.
- **`touchstart` is cancelled on the send button and the block is unselectable.** iOS answers a long press by selecting nearby text; pointer events still arrive.
- **Release is heard on the window.** A button that has just been disabled may not hear its own `pointerup`, and the fill only fades once it is let go.
- **Nothing is remembered on the device.** Every page load starts the poll afresh.
- **The server keeps one vote per device, replaceable**, in D1 (`LAYOUT_VOTES`, table `layout_votes`). The first vote from a browser sets a random `layout_voter` cookie (HttpOnly, scoped to the endpoint); the key is a SHA-256 of it, so the table never holds the raw token. Keying by network address was dropped because devices sharing a network overwrote each other's votes. Clearing cookies or a private window can vote again, an accepted cost for a casual poll. Posts are same-origin only. Without the binding the endpoint answers 503.
- **The dev server uses an in-memory store** (`layout-vote-dev-api.mjs`) through the same handler.
- **Results open in a native `<dialog>` with no close button.** A tap outside it or Escape dismisses it; `is-leaving` plays the exit and `animationend` closes it. The backdrop holds through the panel's hop and fades only as it drops, on the same delay and curve as the keyframes' second leg. Opening is that exit run backwards (`home-poll-enter`): it rises in from blur, is sharp and opaque at the peak, then settles.

## Consequences
Snap depends on real iOS scrolling; the gating, `lvh` sizing and stage release cannot be verified in a desktop browser. Removing the snapping gate or returning the footer to `dvh` brings back the pull-down and the bottom-of-page fight.

## Where
`src/styles/home-mobile-proto.css`; `src/scripts/homeMobileProto.ts`; `src/scripts/homeStage.ts`; `src/pages/index.astro`; `src/styles/home-mobile-refs.css`; `src/components/home/HomeLayoutPoll.astro`; `src/lib/layoutPoll.ts`; `src/lib/layout-vote-handler.ts`; `functions/api/layout-vote.ts`; `scripts/layout-vote-dev-api.mjs`

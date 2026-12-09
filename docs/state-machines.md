# Runtime state machines

The public site has several state machines. Most of them are implicit: their state is spread across flags, classes, data attributes and timers. The bugs come from transitions nobody planned for, such as interrupts, superseded navigations, sticky hover, or input arriving mid-animation. Read the relevant section before changing one of these machines, and update it in the same PR when its states, events or invariants change.

Functions and events are named instead of line numbers, so `rg` finds them. Last audited 2026-11-06 (PR #219).

## Navigation contract

Astro's ClientRouter swaps pages, but the shell (`#site-wrapper`, the header slot, the menu backdrop, matching `.documentation-sidebar` navigation on documentation pages, and `#transition-overlay`) persists across swaps. Unified pages (`[data-page-shell][data-site-page]`: home, case study, write-up) have no header and join the swap whatever islands they hold. Three scripts coordinate through events:

| Order | Event | Dispatched by | Listeners |
|---|---|---|---|
| 1 | `astro:before-preparation` | Astro | `installPersistentNavigation` (`src/scripts/persistentNavigation.ts`): records the navigation, clears `data-site-from`, may call `hooks.cover()`, and wraps the loader that picks a site transition, the veil or a full-document load |
| 2 | `header:navigation-start` | `announceTitle` (persistentNavigation) | Header menu, wordmark and scroll mode: lock the menu, start the title bridge, dock a partly visible header |
| 3 | `astro:before-swap` | Astro | persistentNavigation replaces `event.swap` with `swapPageContent`, sets `data-site-from` to the path being left, and either ties the site transition to `viewTransition.finished` or skips the view transition; `onPageLoad` unmounts page controllers and drops a mount still waiting for a site transition to end |
| 4 | `header:navigation-commit` | the custom swap | Header: install the incoming title and links, reset the story notes |
| 5 | `astro:after-swap` | Astro | persistentNavigation calls the site transition's `arrive()` |
| 6 | `astro:page-load` | Astro | persistentNavigation calls `hooks.reveal()` only if this navigation swapped; `onPageLoad` mounts controllers. While `data-site-transition` is set both wait for `site:transition-end` |
| 7 | `site:transition-end` | the site transition's `finish()` | Deferred `onPageLoad` mounts and the silent `hooks.reveal()` run |
| 8 | `header:navigation-reveal` | `revealPage` (`src/layouts/Layout.astro`) | Header menu: unlock, then reopen if hovered or focused, otherwise close |
| — | `header:navigation-cancel` | `clearHeaderNavigationState` (Layout) | Header: release every navigation lock |
| — | `header:force-close` | `forceCloseMenus` (Header) | Header menu and wordmark: close instantly, used for the tap-mode media-query change and for pagehide/pageshow |

The loader decides the mechanism once the destination is parsed:

| Condition | Mechanism |
|---|---|
| The fetch was redirected (pathname or search changed) | Full-document load behind the veil, so the browser follows the redirect and keeps its fragment (`/about` → `/#bio`) |
| The destination has no ClientRouter, or either page fails `supportsPersistentPage` | Full-document load behind the veil |
| Both pages are unified and the browser has `document.startViewTransition` | Site transition (below); no veil |
| Anything else | Persistent swap behind the veil; documentation ↔ documentation reveals without it |

Invariants:

- **The newest navigation owns the veil.** A superseded navigation never calls `cancel()`, because its abort microtask checks `navigation === event`.
- **Every `navigation-start` ends** in exactly one `navigation-reveal` or `navigation-cancel`. Otherwise the header menu stays locked (`navigationClosing`/`navigationOutgoing`).
- **The newest site transition owns the names and flags.** A superseded one is released by its own abort if its view transition never started, otherwise by that view transition finishing or being skipped; its `arrive` and `finish` are no-ops once a newer one has prepared, so `site:transition-end` fires once per transition that owned the flags.
- **`history.state` belongs to the router.** Astro ignores `popstate` for entries with a null state, so any `replaceState` must pass `history.state` through.
- **The header is document-lifetime.** Page controllers mount per `#main-content` through `onPageLoad` and `createPageScope` (`src/lib/pageLifecycle.ts`), and anything they start must be owned by that scope.

## Page veil

Lives in `src/layouts/Layout.astro` and is explicit. A `generation` counter plus `invalidate()` kills the tween, the reveal animation, the readiness wait and the watchdog in one place.

- **States:** Hidden → Covering (GSAP) → Covered → WaitingReadiness (fonts, scripts, layout and `[data-page-reveal-ready]` roots, then at most the grace window for the low-res thumb of each in-viewport image, ended early by `liftEarly`; never the higher-res preview; frames still loading get a skeleton, and images appear only once decoded; the first load runs the same rule except on home; see [ADR 0024](adr/0024-navigation-veil-loading-frames.md)) → Fading → Hidden. There is also Locked (legacy full-page link with a 4 s watchdog) and Suspended (after pagehide).
- **Invariant:** every async continuation re-checks `current !== generation || suspended`.
- **Masthead above the veil:** `.site-masthead` sits at z-index 110 over `#transition-overlay` (100), so on a veiled navigation between two pages that both have a masthead it stays put while everything else is covered. `data-site-masthead-veiled` drops it under the veil: an inline head script sets it on every document load, so the masthead appears with the page rather than reflowing on the web font, and the loader sets it before covering when only one side shows a masthead. The mobile veil flow (`data-site-veil`) covers before the next page has loaded, so it sets the attribute as it starts covering whenever the current page shows a masthead. A masthead inside a `data-site-masthead-media` container counts only while that media query matches: the case-study rail, and its masthead, is hidden below `56em`, so home ↔ case study on a phone or portrait tablet veils the home masthead too. The attribute survives the root-attribute swap and is removed on `vcd:initial-reveal-complete`, which every reveal, cancel and bfcache `pageshow` path dispatches. Without JavaScript it is never set. In dark theme the veil takes the page ground (`#1f1f1f`) from the same inline style block.
- **Theme:** `ThemeFollower` (inline in the head) resolves the stored mode (`vcd:theme`: `system`, `light` or `dark`; System follows `prefers-color-scheme`) into `data-theme` and `data-theme-mode` on `<html>` before first paint, and re-resolves on OS or storage changes. The root-attribute swap copies the incoming document's `<html>` attributes, which have neither, so a Layout `astro:before-swap` listener copies both onto the incoming document first. Without JavaScript the page stays light.
- **Not fixed:** the veil is `position: absolute` over the whole document (`html` is its containing block), not `position: fixed`. iOS 26 Safari never draws fixed elements behind its status bar and floating toolbar; it paints one sampled colour there that does not fade, or shows the page through. Absolute content is drawn behind the bars and fades with the veil. The spinner is a small fixed box, centred, that touches no edge, so Safari never samples it.
- **Deliberate:** stalled media keeps the veil up with no timeout. This is tested in `page-transition.test.ts`, and a `[data-page-reveal-ready]` root that never flips to `true` will hold it forever.
- **Testing:** the cover tween needs animation frames, so a hidden or background browser tab stalls navigation. Use a visible tab, a headless browser, or `?dev-transition=visible`. The dev server loads full pages because editor islands opt out of the persistent swap, so test ClientRouter behaviour against a production build. Unified pages are the exception: they swap on the dev server too.

## Site transitions

`prepareSiteTransition` in `src/scripts/siteTransitions.ts`, styled by `src/styles/site-transitions.css`. Same-document view transitions between unified pages, in Chrome, Firefox and Safari.

| From → to | Desktop (`min-width: 56em`), motion allowed | Below `56em` or reduced motion | No `startViewTransition`, or a non-unified side |
|---|---|---|---|
| home ↔ write-up, case study ↔ write-up, write-up ↔ write-up | `quiet` | `fade` | veil |
| home ↔ case study | `pinned`, with the title and media morphs | `fade` | veil |
| case study ↔ case study, home ↔ home | `pinned`, no morphs | `fade` | veil |

`data-site-transition` on `html` carries the mode, `data-site-direction="back"` marks a return home or a back traversal, `data-site-transition-home` is `old` when leaving home and `new` when arriving home (absent when neither side is home), and `:root[data-site-transition]` names the root `root`.

- **`quiet`:** only `site-masthead` (the masthead, or the write-up title on a write-up) is named, and it moves between the two positions. Everything else is in the root snapshot: the root fades out, then in, and the side that is home (rail and stage) blur-fades instead.
- **`pinned`:** `site-masthead` and `site-rail` keep their place (the rail blurs its content); `site-title` morphs the clicked row title into the rail title and back when the row exists; `site-media` morphs the stage into the hero and back only when the stage shows that project's cover, the hero is on screen and the scroll is not being restored.
- **`fade`:** no names; the root fades out to the page surface, then in.

**At most one unpaired group.** A name is assigned on the outgoing page only when its counterpart exists in `event.newDocument`, and on the incoming page only when it was assigned on the outgoing one, so no group is ever new-only. `site-media` is the one group allowed to end old-only (the hero is off screen on arrival); if any other group fails to find its incoming element, `site-media` pairs with the hero even off screen. Reason: in WebKit, after a view transition with two or more unpaired groups (a name present only in the old or only in the new state), the next `document.getAnimations()` call crashes the WebContent process and Safari reloads the tab. `scripts/test/site-transitions.test.ts` checks every source and destination kind.

Lifecycle, one token per navigation (`active`):

1. **prepare** (in the loader): on a return home, move `data-active` to the incoming stage slide of the page being left so the new snapshot already shows it; wait for destination fonts and the lead images (at most 400 ms); assign the outgoing names that have a counterpart; set the mode, direction and home side.
2. **swap** (inside `startViewTransition`): the persistent swap, with `data-site-from` set.
3. **arrive** (`astro:after-swap`): release the outgoing names, assign the incoming counterparts of those names only.
4. **finish** (`viewTransition.finished`, including a skip; or the abort of a navigation that never swapped): release every name, remove the flags, dispatch `site:transition-end`.
5. **mount** (`site:transition-end`): page controllers registered through `onPageLoad` mount, then the silent reveal opens preview upgrades. Nothing mounts while the animation runs, so it keeps the main thread; anything the first frame needs (the stage slide, the bio state) is set before the swap or by inline script.

## Header menu

Each `.header-trigger` (`mountHeaderMenus` in `src/scripts/headerMenus.ts`) has a menu with two state carriers:

- **Logical:** `data-menu-open` (`isOpen()`).
- **Layout:** `.is-menu-open`, which keeps the closing menu laid out under the pointer. It is also what the scroll machine reads.

| State | `data-menu-open` | `.is-menu-open` | Note |
|---|---|---|---|
| Closed | – | – | |
| Open | ✓ | ✓ | |
| Closing | – | ✓ | `closeTimer` pending (about 212 ms) |
| ClosedHeld | – | ✓ | hover (desktop) or keyboard focus still holds it |
| NavLocked | any | any | between `navigation-start` and reveal/cancel |

**Invariant:** only `releaseOpenClass()` removes the class. It runs from the close timer, `mouseleave` and `focusout`, so ClosedHeld always exits once hover and focus leave. Tap mode never holds the class, because sticky `:hover` and focus-on-tap are incidental. If the class sticks, the scroll machine sees an open menu forever.

## Header scroll mode

Uses `mode ∈ flow | docked | riding` in Header.astro.

- **Freeze rule:** the mode stops changing while the header is engaged (tap mode, hover, or focus inside) and the menu is open or was scroll-closed (`menuScrollClosed`). A downward scroll then dispatches `header:request-close` once.
- **Transitions:** docked → riding on scroll down. riding → docked when it comes back into view. riding → flow once it's off screen for 350 ms. Up-scroll past 4 px while fully off screen → docked with a fade. `astro:after-swap` → flow.
- **Narrow widths:** at 767 px and below the header is always docked.

## Header wordmark and title swap

`mountHeaderWordmark` in `src/scripts/headerWordmark.ts`. Every run takes a `wordmarkRunToken`. `data-header-title-pending` is the lock `openMenu` respects. It is set on `navigation-start` and released when the commit's bridge finishes, on cancel, or on force-close.

**Open edge:** if a bridge animation is cancelled externally (`finish(false)`), the lock stays until the next navigation. No public path does this today.

## Section outline

`mountSectionOutline` in `src/scripts/sectionOutline.ts` drives both the case-study rail outline (`ProjectRail.astro`, from `56em`) and the write-up contents list (`WriteupLayout.astro`, from `70em`). Each layout mounts it on its own `[data-site-outline]` through `onPageLoad`.

- **Scrollspy** marks one link `aria-current="location"`, except during AutoScrolling (the click tween, 480–900 ms), before `lockedUntil`, or while the outline is not rendered. When a group and its first section share an anchor, the section link is the one marked.
- **Click:** `setActive`, then `replaceState(history.state, …)` (see the navigation contract), then the tween to the block, offset by the shell's `--page-top-offset`. Modified clicks are left to the browser.
- **User input wins.** Wheel, touchstart, pointerdown or a scroll key (`cancelAutoScroll`) stops the tween and clears the lock.
- **History reveal:** `vcd:section-history-reveal` scrolls to the block with the same tween and leaves the URL alone. A block the outline does not list takes no lock.
- **Section editor:** while `show-section-nav-editor` and `is-dev-mode` are set, `ProjectSectionNavEditor.astro` owns `aria-current` on the outline rows and scrollspy does not write. It resumes on `vcd:section-nav-editor-change` with `active: false`, and re-reads the links on `vcd:section-nav-sidebar-synced`.

## Project video visibility

`bindVideoVisibility` in `src/lib/projectVideoControls.ts`:

- A playing video that leaves the viewport fades over 300 ms and then pauses. A muted one pauses immediately.
- An autoplay loop (`data-autoplay`) paused this way is flagged `pausedByVisibility`, stays observed, and resumes on return.
- A video the viewer started or paused stays paused.
- The poster gate (`bindVideoPoster`) is generation-guarded, and `emptied`/`error` restore it.

## Newsletter signup

- **Client** (`ProjectSignup.astro`): Editing → Submitting → Celebrating, or Error/Invalid. `submitting` blocks double submits, and `scope.signal` aborts the request on navigation.
- **Server** (`src/lib/signup-handler.ts`): rate-limits 8 requests per IP per window, keyed on `cf-connecting-ip`. `X-Forwarded-For` is only a fallback outside Cloudflare, because a client can prefix it.

## Dev text caret

`isDevTextCaretActive` in `DevTextEditor.astro` is the only definition of "the owner is typing into page content". It drives `html.is-dev-text-caret`.

- **Content text box**: the focused element is a contenteditable host, a field marked `data-dev-content-text` (today only the caption tuner's textarea), or sits inside a tracked text block.
- **Not a content text box**: every other input, select or textarea, such as the command-menu search, the issue logger or the asset search. Opt a field in with `data-dev-content-text`. Never special-case one out.
- **Idle → Caret** on `focusin` of a content text box. **Caret → Idle** on `focusout` (synced next frame) or Esc.
- **While Caret**: section drag handles, gap toolbars and image triggers fade, and every button in `#main-content` outside the text ignores the pointer. Panels, popovers and the format bar stay live.
- **Dashed ring is the hit area**: a click inside a text box's ring that misses the text puts the caret at the nearest point in it. When the editable text is narrower than its box, the box is marked `data-dev-text-frame`; that element owns the ring, the hover and the text cursor. Today only the bio panes use it.
- **Links inside editable text** never navigate on a plain click. Cmd/Ctrl+click opens them in a new tab.

## Machines with their own guards

- **Image lightbox** (`ImageLightbox.astro`): a `session` token rises on open and dismiss, so stale loaders, timers and demo ticks are ignored. Gesture is `drag | pan | pinch | rotate | blocked | null`. Pagehide, opener removal and swaps all dismiss. Tests: `image-lightbox.test.ts`.
- **Image preview upgrade** (`imagePreviewUpgrade.ts`): runs per image as Bound → Fetching → Loaded → Revealing → Upgraded, with 3 attempts and 1 s/2 s backoff. It is gated on the veil reveal.
- **Carousel drag** (`projectImageCarousel.ts`): Idle → Pressed → Dragging → Settling. `endDrag` handles every pointer exit, and `settleGeneration` guards momentum.
- **Press-quote ticker** (`ProjectPressQuoteTicker.astro`): Cruising, HoverPaused, Dragging, Coasting, Parked. A 1 s watchdog re-initialises any host whose beat is older than 1.6 s.

## Known open holes

These were judged too low-impact to fix in PR #219. Re-check them before building on these areas.

- **Ticker under reduced motion:** the ticker never writes its beat, so the watchdog re-initialises it every second. There's no visible effect.
- **Scroll finale spacer:** `layoutSpacer` collapses the spacer to 0 to measure it, which can move the scroll position near the page bottom. This is plausible on mobile but unconfirmed.
- **Signup rate counter:** it isn't atomic, and each allowed request restarts the window.
- **Listmonk duplicates:** a 409 from listmonk is reported as success without adding the address to the list, so returning subscribers may not be re-added.

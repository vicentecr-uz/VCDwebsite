# 0025. Header menu and wordmark

Status: Accepted (2026-12-09, recorded from code comments)

## Context

The header menus and the wordmark swap lived in `Header.astro`'s script, with their rules as comments. They moved into `src/scripts/headerMenus.ts` and `src/scripts/headerWordmark.ts` so tests can mount the real code (#391). Their states are in `docs/state-machines.md`; this records why they behave as they do.

## Decision

**Hover or tap.** Devices matching `(hover: none), (pointer: coarse)` open a menu on tap, not hover. Switching modes (rotation, devtools emulation, an external pointer) force-closes every menu, because the old mode leaves stale open state behind. In tap mode the first tap opens the menu. While it is open, the wordmark and logo work as the home links they look like. A tap outside the menu, or on its panel background, closes it. The click listener runs in the capture phase, because the page-transition script listens on the anchor itself and ignores a click that is already `defaultPrevented`. Some mobile browsers focus a tapped link, so focus within 700ms of a pointerdown does not open the menu before the click can toggle it.

**The surface.** The panel keeps the wider hover corridor that covers the brand and the menu. Only its painted background follows the menu's own width. A menu does not open when a higher layer, such as the page-top gap chips, is under the pointer.

**Open and close.** `header:trigger-open` bubbles so the scroll machine on `.site-header` can dock the header. `releaseOpenClass` is the only path that removes `.is-menu-open`; hover or focus may hold it after `data-menu-open` is gone. `closeMenu(force)` skips the hover hold, because a scroll-close happens with the pointer still on the trigger and the class would otherwise stay on and flap the header's mode. A scroll-driven close (`header:request-close`) runs the normal animated close, not the instant reset.

**Scroll latch.** A downward scroll that closes the menu latches `menuScrollLatch.closed` until the pointer leaves the header. It stops the still-hovering pointer from reopening the menu, and it holds the header in its current mode so the close does not hand it to the dock or ride transition. It must not mean "the menu is closed": making `isMenuOpen()` lie let the header ride away mid-close. It is hover-only. Tap mode has no pointer to wait for, so a latch there would freeze the header.

**Instant reset.** `forceCloseMenus` and the wordmark's `header:force-close` listener reset menu and wordmark state with no animation. They run on `pagehide`, on a bfcache restore and on the mode switch, so a frozen page never comes back with a menu open.

**Wordmark fade-in.** Characters snap to blurred and invisible, then fade and sharpen into place on the next frame, staggered.

## Where

`src/scripts/headerMenus.ts` → `mountHeaderMenus`, `forceCloseMenus`, `releaseOpenClass`, `closeMenu`; `src/scripts/headerWordmark.ts` → `mountHeaderWordmark`, `applyWordmarkFadeIn`; `src/components/Header.astro`

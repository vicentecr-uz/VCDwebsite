# 0015. WebKit view-transition workarounds

Status: Accepted (2026-12-03, recorded from code comments)

## Context
WebKit renders view-transition snapshots, filtered inline content and masks differently from Chromium. Each rule below looks arbitrary in the code and breaks Safari and every iOS browser if removed.

## Decision
- **Blur sits on `::view-transition-image-pair`, never on the moving `::view-transition-old` / `::view-transition-new` snapshots** (`site-transitions.css`). A blurred, translating snapshot drifts up and left and draws a white band inside a moving group; blurring the whole moving pair stutters on the CPU, so that swap is opacity and scale only. Safari and iOS skip the snapshot blur in script too (`siteTransitions.ts`).
- **Live snapshots with ink overflow are clipped** (`site-transitions.css`). WebKit misplaces them; the clip keeps the snapshot covering the box.
- **Snapshots sit under the pair's animated outline** (`site-transitions.css`) so the outline fades instead of popping in.
- **Masthead snapshots get explicit sizes** from `--site-masthead-old-w/-h` and `--site-masthead-new-w/-h` (`site-transitions.css`, `siteTransitions.ts`). Safari renders nothing for `width`/`height: auto` on them.
- **No `filter` on plain inline spans** (`homeBio.ts`, `site-transitions.test.ts`). Safari does not filter inline boxes, so wrapped lines are `inline-block` + `nowrap`. Filtered inline spans and text under `mask-image` paint magenta garbage, so bio lines fade without blur in WebKit and `home.css` uses a surface-coloured fade instead of a mask.
- **The icon, not the button, carries the bio fade** (`homeBio.ts`). A filtered button's oversized `::before` hit area paints garbage across the page in WebKit.

## Consequences
Removing any of these passes in Chromium and breaks only in real Safari; verify there manually.

## Where
`src/styles/site-transitions.css`; `src/styles/home.css`; `src/scripts/siteTransitions.ts`; `src/scripts/homeBio.ts`; `scripts/test/site-transitions.test.ts`

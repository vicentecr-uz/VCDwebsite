# 0023. Navigation shows the page and puts loading states in frames, instead of holding the veil for images

Status: Accepted (2026-12-08)

## Context
The page veil used to stay up on in-site navigation until every in-viewport image had loaded and decoded. On a slow connection that meant a spinner over a blank page for many seconds. The owner's view is that a long spinner reads as a broken site. He wants the page shown as soon as it is ready, a loading state in each frame that is still waiting, and the image faded in when it arrives. Issue #386 started this on home. The owner then asked for the same rules on every page.

## Decision
- **The navigation veil waits for the page, then a grace window, never longer for images.** On every veiled in-site navigation, desktop or mobile, the veil waits for fonts, layout, the page's scripts and its `[data-page-reveal-ready]` roots. After that it waits at most `REVEAL_GRACE_MS` (3000ms, set by the owner) for the low-res thumb of each in-viewport image. It never waits for the higher-res preview that `imagePreviewUpgrade` swaps in after the veil lifts. All of this lives in `src/lib/frameReveal.ts` and `waitForReadiness` in `src/layouts/Layout.astro`.
- **A frame whose thumb misses the window shows the veil's spinner, never an empty frame** (`holdFrame`). The spinner covers the crop or grid frame when there is one, otherwise the image's own box. It is placed by measurement, so a frame whose parent is not positioned still gets it in the right place, and nothing moves. It shrinks to 40% of the frame's shorter side, capped at the veil's 48px. When the thumb lands, the image fades in over `FRAME_FADE_MS` (500ms) and the spinner fades out. A thumb that lands inside the window gets no spinner and no fade, so a fast connection looks the same as before.
- **The desktop site transition follows the same rule.** With motion on, case study, write-up and home pages swap inside a view transition instead of the veil. That swap runs the `holdFrames` hook, so any in-viewport frame without its thumb shows the spinner from the first frame of the morph. Before this hook, the stage could appear as a blank frame on 3G.
- **The veil lifts before the deadline when the thumbs clearly cannot make it.** `liftEarly` takes this navigation's own same-origin Resource Timing entries. It divides their bytes by the union of their download phases to get throughput, then adds the median round trip that a pending image still has to pay. It lifts when the pending thumbs would arrive after the deadline. Each thumb counts as `THUMB_BYTES_ESTIMATE` bytes, because the build writes thumbnails after the HTML and cannot put their sizes in it. It trusts itself only after three network samples and 16KB, it treats cached responses as fast, and it does not use `navigator.connection`.
- **Posters are frames only when they are images.** An `<img>` poster, such as the mobile home's video cover, is a frame like any other. The `poster` attribute of a `<video>` is not waited on and gets no spinner.
- **The first load is unchanged.** Home's stage is skipped, because its entrance covers loading (see [ADR 0017](0017-mobile-home-split-layout.md)). Every other first load still waits for its in-viewport thumbs, with no grace window. That is open as a question for the owner.
- **The grace window, the fade and a simulated stall are tunable in dev** in the **Loading** panel. Open it from the home stage's top-left trigger in Edit (⌥E). The values are stored in the browser, apply to every page, and take effect from the next navigation.

## Consequences
A slow image no longer delays the page, but the page can now appear with spinners in its frames. The early lift depends on the per-thumb byte estimate. If thumbs grow much larger than 8KB on average, it lifts later than it could. A frame whose layout depends on the image's own size, with no width, height or aspect ratio reserved, still moves when the image lands, as it did before.

## Where
`src/lib/frameReveal.ts`; `src/layouts/Layout.astro`; `src/scripts/persistentNavigation.ts`; `src/styles/loading-spinner.css`; `src/components/DevFrameReveal.astro`

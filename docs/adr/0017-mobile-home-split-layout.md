# 0017. Mobile home: one looping Flow carousel per section, and a word-by-word entrance

Status: Accepted (2026-12-07)

## Context
[ADR 0016](0016-mobile-index-layouts.md) shipped Snap and kept several strip layouts alive behind a public layout poll. The poll drew too few votes to decide anything, and the owner chose a new layout instead: Tabs with Flow, but with each section as its own carousel. That replaced every other mobile layout, the poll and its vote storage. The home page also gained an entrance animation on desktop and mobile. Its timing and clean-up rules exist because of load order, Safari and the dev canvas, and they look arbitrary in the code.

## Decision

### Layout (`homeMobileProto.ts`, `home-mobile-refs.css`, `home-mobile-proto.css`)
- **The shell is always `data-variant='split'` and `data-effect='flow'`.** The other variants, effects, dots and type tabs are gone.
- **On mobile, each project list shown as a carousel gets its own `.home-proto-group`.** A group is a heading row (`.home-proto-head`: the section name and a `.home-proto-count`) and a strip (`.home-stage__stack.home-proto-strip`). `sync` moves each slide into its section's strip. The groups are inserted after the original stack, so `homeStage.ts` still finds that stack first.
- **A list shown as a list keeps its rows** (heading, hairline, then title and date rows with no hairlines between them). The choice is the project list's `display` field: `carousel` is the default and is never stored, and `list` is stored. On desktop every section is a list. The Edit control for it is labelled **Mobile**, because on desktop both settings look the same.
- **Each strip is its own `rig`**, with the Flow spring, drag and wheel handling from 0016 (`place`, `glide`, `.home-proto-stop`). Strips loop: script wraps `--home-flow-raw` with `lap`, and `[data-proto-loop]` fades a cover out by 1.5 places, so the wrap is never seen.
- **The count (`1/3`) fades in on a slide change and back out.** Hanken Grotesk has no case-sensitive slash, and its `/` sits low against the figures, so `.home-proto-slash` is nudged up and right.
- **Videos follow focus, not the timer.** `homeStage.ts` pauses auto-advance on mobile, so only the centred cover's video plays. The video fades out over 700ms and in over 420ms. A faster fade-out read as a cut back to the poster.
- **Kept from 0016:** the strip bleeds to the viewport's edges, a video cover rests on its first-frame poster (`.home-proto-poster`), and a playing video carries the cover's radius itself.

### Entrance (`homeMobileProto.ts`, `home-mobile-refs.css`)
- **Words enter one by one, left to right**, modelled on maximelegrelle.com. Each word rises 12px and scales up from 0.97 over 950ms. It also fades in from a 4px blur over 1600ms, starting 120ms later. Words are 55ms apart, and icons take a word's place in reading order. Sections wait until the bio is almost done.
- **The entrance plays only when the home page is the first page a tab loads, or the page a reload loads.** Every other arrival (the Index link, a client-side return, a home visit after landing on or reloading another page) fades in behind the veil. An inline head script in `Layout.astro` records the tab's entry document on `window.top` (`vcdTabEntry`: the document, its path, and whether `vcd:tab-seen` was already in `sessionStorage`), so the dev canvas frame reads the same entry as a plain tab; the home script plays the entrance once, only for that document still on that path.
- **A click on anything not yet shown hurries the entrance instead of skipping it.** Every entrance animation, delays included, ramps from 1× to 6× over 1.5s, so the routine plays out in order, just faster. A control counts as shown once every entrance animation on it, its ancestors and its first word is halfway through; until then a click on it is treated as empty space, so a link cannot be followed before it can be seen. Under the pointer it also keeps the default cursor (`data-home-enter-inert`, rechecked every frame), so the hand only ever means a click will work.
- **The load cover waits for the entrance to be set up.** The shell carries `data-page-reveal-ready` until the script has tagged the page, so a slow first load cannot reveal the page and then skip the entrance. Until then `.home-columns` is hidden (only while `data-page-reveal-ready` is `false`, so a load without the entrance is not left hidden), which stops one fully drawn frame showing before the animation.
- **The entrance starts as the cover starts to fade, and the home page skips that fade** (`data-home-entrance-hold`). The content is invisible at that point, so the fade only added delay. The stage is marked `data-page-reveal-defer`, so the cover does not wait on its images; it appears seconds later.
- **The first load does not wait for the stage**, by the owner's choice (2026-12-08), because its slow entrance covers the stage loading. In-site navigation to home follows the page-wide rules in [ADR 0024](0024-navigation-veil-loading-frames.md): the veil waits for the page plus a grace window, and any frame still loading shows a spinner.
- **On a compact viewport, navigation starts the strip covers early.** When the home HTML arrives, the first, second and last slide of each carousel section are switched to `loading="eager"` at low fetch priority. They then download from the swap, instead of after the home scripts place them.
- **On mobile, the slides are in their section strips before the shell reports `data-page-reveal-ready`.** `mountHomeMobileProto` places them during mount, then again on the next frame to centre the active slide. When it placed them only on that frame, navigation picked its images from the unplaced stack and lifted the veil over empty strips.
- **Desktop brings the stage in last**, once the rail's words have settled. It scales up and fades from a blur, without the rise.
- **Mobile runs top to bottom.** Each heading is followed 700ms later by its carousel, then the side covers 600ms after that, and then the next section. The side covers fade in together through the registered `--home-flow-reveal` property.
- **A section's hairline enters as one more word after its heading** (`data-home-enter-rule`, an `::after` line). The hairline is the heading's border, so fading the heading would have shown it early and without the blur.
- **A stage's countdown waits for its entrance.** `entered()` in `homeStage.ts` holds the delay before a cover switches to video, and the five-second auto-advance, until the animations on the slide's entering ancestor finish. Tapico, shown first, switches later because of this.
- **Animations fill `backwards` only, and each block unwraps its words when its last word ends.** With `both`, Safari briefly re-blurred finished words.
- **The entrance removes itself once everything has finished** (`settle`). A CSS animation restarts when its element goes from hidden to shown, so leftover entrance styles replayed the animation on any breakpoint change, including the dev canvas's viewport switch.
- **The entrance ignores reduced motion**, by the owner's choice.

### Survey
- **The layout poll is removed:** its component, vote API, handler, dev API and test. Its Cloudflare D1 databases (`vcd-layout-votes` and `vcd-layout-votes-preview`) were unbound from the Pages project and deleted.

## Consequences
The entrance's timing is spread across script and CSS: the script sets per-element start times in `--home-enter-at`, and the CSS sets durations, which the script mirrors when it decides that everything has finished. Changing a duration in one without the other makes `settle` end animations early or late. Removing `settle` brings back the replay on resize. Removing the reveal gate brings back the skipped entrance on a cold first load. A new mobile list type needs a `display` value, a reader in `homeMobileProto.ts` and a rule in the dev writer's `validDisplay`.

## Where
`src/scripts/homeMobileProto.ts`; `src/scripts/homeStage.ts`; `src/styles/home-mobile-refs.css`; `src/styles/home-mobile-proto.css`; `src/pages/index.astro`; `src/components/home/HomeStage.astro`; `src/components/home/HomeProjectList.astro`; `src/components/home/homeListDisplay.ts`; `src/lib/content-schema.ts`; `src/layouts/Layout.astro`

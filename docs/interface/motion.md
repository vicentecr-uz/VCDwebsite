# Motion

Read when adding or changing any animation or transition.

Dev chrome should not pop into existence. Standalone panels such as `DevPanel` fade with a slight rise and mirror it on exit. Veils covering an existing surface fade only. Menus are the exception: they open and close instantly (see [menus](menus.md)).

`prefers-reduced-motion` suppresses **movement**, not fades. Opacity keeps its transition and easing. A translate/rise keeps its duration but uses zero offset; scale, width/height, and layout motion are suppressed or crossfaded. Never use `transition: none` for a fade or zero a shared duration that opacity also reads.

This rule includes JavaScript timing. Do not turn an enter/exit duration into zero, skip its class lifecycle, or call the finish path in the same frame merely because reduced motion is enabled; those make a CSS fade snap. Existing genuine-movement overrides include the section-lift `scale(1.02)`, drop-indicator height, and crop-stage transforms. The one movement kept under reduced motion is the press scale on small pressable controls (`motion/press-scale` in `global.css`); do not extend it to cards or panels.

Broader reduced-motion parity is deprioritized until v1 **actually ships**. The former target date, 2026-08-31, is not evidence that v1 shipped. Do not proactively extend or audit reduced-motion coverage before then, but do not regress behavior already implemented. Revisit after the real v1 release or if the site-builder work begins serving other people.

Room an animation needs (a rise, an overshoot, a shadow) lives inside the animated element or its component, never as extra padding on the container around it; see [panels](panels.md).

## Page transitions

Unified pages (home, case study, write-up) move between each other with same-document view transitions, not the veil; the decision table, names and lifecycle are in [state machines](../state-machines.md#site-transitions). Desktop uses **Quiet** toward or from a write-up and **Pinned** between home and case studies; below `56em` and under reduced motion every pair uses **Fade**.

| Part | Out | In |
|---|---|---|
| Root (Fade) | fade 150ms `cubic-bezier(0.4, 0, 1, 1)` | fade 300ms `cubic-bezier(0, 0, 0.2, 1)` after 150ms |
| Root (Quiet) | fade 150ms `cubic-bezier(0.4, 0, 1, 1)`; leaving home, 6px blur-fade 200ms `cubic-bezier(0.215, 0.61, 0.355, 1)` | fade 320ms `cubic-bezier(0, 0, 0.2, 1)` after 160ms; arriving home, 6px blur-fade 400ms `cubic-bezier(0, 0, 0.2, 1)` after 150ms |
| Root (Pinned) | fade 160ms | fade 280ms after 90ms |
| Masthead group (Quiet) | moves 480ms forward, 400ms back, `cubic-bezier(0.22, 1, 0.36, 1)`; old image blur-fades out 180ms `cubic-bezier(0.215, 0.61, 0.355, 1)`, new in 300ms `cubic-bezier(0, 0, 0.2, 1)` after 120ms; snapshots `width: auto; height: auto; mix-blend-mode: normal` | |
| Masthead and rail (Pinned) | stay; rail content blur-fades 180ms `cubic-bezier(0.215, 0.61, 0.355, 1)` | rail content blur-fades in 300ms after 90ms |
| Title and media morph (Pinned) | 440ms / 480ms forward, 360ms / 400ms back, `cubic-bezier(0.22, 1, 0.36, 1)` | |

In Quiet and Fade, exits are faster than enters; the accelerating `cubic-bezier(0.4, 0, 1, 1)` is used only on exits of 150ms or less, and longer exits use `cubic-bezier(0.215, 0.61, 0.355, 1)`. In Quiet the rail, stage, aside and article are part of the root snapshot, so they fade with it in place. Nothing translates in place; only the masthead group and the Pinned morphs move. Reduced motion removes those and the blurs and keeps the root fade. The animation starts as soon as the swap is done and never pauses; page controllers mount only after it ends, so it keeps the main thread to itself.

Every other navigation uses the page veil. Page navigation starts with `#transition-overlay` opaque. On initial load, a small inline controller fades it out over `0.25s` with a Web Animations API animation that ends on its own `finished` (a one-second timer is only a safety net), after fonts and viewport-visible LQIP/thumb images are ready and one painted frame has elapsed; the deferred transition module adopts that state without re-covering the page. Preview upgrades begin as the fade starts. There is no minimum hold. In-site navigation, and the first load of every page except home, do not wait that long for images: they wait for the page, then at most a grace window, show a skeleton in any frame still loading, and reveal each image only once it is decoded (see [ADR 0023](../adr/0023-navigation-veil-loading-frames.md)). Outgoing navigation fades in over `0.25s`, and the CSS five-second safety reveal remains if JavaScript fails. On unified pages the masthead stays above the veil whenever both pages have one. In dev, `?dev-transition=visible` keeps the page visible while preserving the readiness boundary. Internal links carry the query forward. A production build honors the no-veil query only on loopback hosts for local performance capture; deployed hosts ignore it. Passive `vcd:` User Timing marks align readiness and fade events with browser Performance traces.

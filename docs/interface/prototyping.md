# Prototyping options

Read this when the owner asks to see options, versions, variations or directions, or to compare two ideas before deciding.

Follow the `emil-prototype` skill's workflow when the harness has it: scope one piece, build genuinely different variants on a named axis, use real materials and the worst real content, verify each, present them with when each wins and what it costs, then stop for the owner's pick. Without the skill, that sentence is the workflow.

**One exception: the picker.** Never build the skill's dark pill (`PICKER.md`). Use `DevVariantPicker` (`src/components/DevVariantPicker.astro`): the same floating bar, Segmented Control and sliding selection as the canvas's Viewport bar (⌥1, ⌥2, ⌥3).

```astro
{import.meta.env.DEV && (
  <DevVariantPicker
    label="Pager"
    target="[data-writeup-pager]"
    variants={[{ id: 'collapse', label: 'Collapse' }, { id: 'index', label: 'Index only' }]}
  />
)}
```

- **Wiring:** the picker writes the chosen `id` to `data-variant` on `target`; each variant is CSS or script keyed on that attribute. Give `target` the first variant's id in its markup so the page renders correctly before the picker runs.
- **Dev only:** render it behind `import.meta.env.DEV`. Production must fall back to one variant without the picker.
- **Canvas & editor tools:** mount prototypes on a canvas-enabled route (not `/preview/` or `/reports/prototypes/`, which `scripts/dev-canvas-shell.mjs` excludes) so `⌥1`–`⌥3` viewport switching and existing editor tools work out of the box. Pass `position="top"` on `DevVariantPicker` when inside the canvas so it does not collide with the bottom Viewport bar.
- **Preserve image crops:** when prototyping layouts with real site imagery, always carry over each image's saved crop framing and background fill (`normalizeImageVariants`, `responsiveImageStyle`, `bg`, `.project-cropped`) rather than falling back to plain `object-fit: cover`. Visual framing intent must survive layout exploration.
- **Transient Dev panels vs. persistent Edit panels:** persistent Edit panels belong to the site editor experience (Edit mode); transient Dev panels are temporary tuning panels for engine/prototype work (e.g. a crossfade duration slider). Build transient Dev panels with `DevPanel` + `RangeField` + `PanelActions` (**Revert** and **Save** — never `Copy settings`), keep them styled bottom-right outside Edit mode too, persist saved values to disk via `/api/dev-panel-state` so reloads and reopened tabs keep the saved values, support `⌘Z` / `⇧⌘Z` undo/redo (including undoing a Save), include working minimize and close traffic lights, show a `"Dev panel dismissed"` toast with an **Undo** action on close, and commit the panel to git history before removing it once dismissed.
  - **Compact sliders by default:** use `RangeField variant="compact"` so each label sits inside its slider rather than above it.
  - **Never a floating pill or loose sliders** for tuning values, even when they match the design language. Saved values must land on disk (and become the shipped defaults, e.g. a JSON the runtime imports) so the owner never has to read values back into chat: **Save, then close, means "keep these".**
  - **Dismissal is sticky.** Once closed, the panel must stay closed across navigations, reloads and reopened tabs (persist the dismissed state, not just the values); only its toast's **Undo** brings it back. A panel that reappears on the next page is a bug.
  - **Retire it after sign-off.** When the owner saves and dismisses, commit the panel, then remove its mount and component in a follow-up commit that names the SHA it can be restored from; keep the saved values and any shared writer.
- **Placement:** bottom centre, like the Viewport bar. Pass `position="top"` when the variants themselves sit at the bottom of the screen or when mounted inside the Dev Canvas. One picker per page.
- **Keys:** `1`–`N` choose, `←`/`→` step; ignored while typing or with a modifier held. The choice persists in `?v=N`.
- **Labels** name each direction ("Collapse", "Index only"), never "Option A".
- **In place or isolated:** prefer the real page when the variant depends on its context (scroll position, real content, neighbours); keep each variant's code clearly fenced so the losers can be deleted in one pass.

When the owner picks, write the decision and the rejected options in the PR description, then remove the losing variants, the picker mount and any `data-variant` hooks.

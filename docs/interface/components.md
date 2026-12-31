# Components and page blocks

Read when choosing, adding or changing a component, button or page block.

## Approved components

Use the components and patterns listed on `/styles`. Build UI by assembling existing components and sub-components, not by defining one-off styles. Each component should settle a decision once so later work does not re-make it. Do not copy legacy case-study markup from `src/components/project/legacy/`.

A component in `src/components/ui/` owns its padding, gap and radius, as `Menu` does. A call site composes it and never re-sets those; to change one, change the component (or add a variant to it) so every instance moves together. `scripts/test/dev-chrome-ownership.test.ts` enforces this.

## Composition examples

- [VersionMenu](../../src/components/ui/VersionMenu.astro) combines Button, Menu and Hairline. A new menu can compose these parts directly. Keep its data and commands in the feature. Promote the combination when another feature needs the same interaction.
- [EditorSelectField](../../src/components/ui/EditorSelectField.astro) wraps [EditorSelect](../../src/components/base-ui/EditorSelect.tsx) in Field. Field owns label layout. Base UI owns keyboard and focus behaviour. Add a reusable field variant at the appropriate layer so call sites never duplicate either.
- [StylesDocumentation](../../src/components/StylesDocumentation.astro) renders working examples. Exercise new states there and in the real consumer. Check the affected keyboard, disabled and empty states.

## When a component does not exist

Follow the [decision steps](../interface-conventions.md#when-the-component-does-not-exist). Do not import pages, project components or reports into shared controls. Use inputs, slots and events. The [interface docs test](../../scripts/test/interface-docs.test.ts) checks issue references for provisional components.

## Buttons

Raised buttons (`raised` on `Button`, `.dev-btn--raised`) are opt-in for a filled or soft button that should stand out a little more, such as the Sabi hero CTAs or a Save bar. They do not replace the flat default. A dark fill gets a semi-transparent top highlight only; a light fill gets a bottom shade only, from `--sys-color-surface-shadow`; `light-dark()` swaps them by theme. Pressing flattens the bevel. Do not hand-roll a bevel or drop shadow on a button.

Control text is never selectable: a base rule in `global.css` sets `user-select: none` on buttons, selects, summaries, button-like roles and labels that wrap a checkbox or radio, so a double-click never highlights a label. Build controls from those elements or roles rather than re-declaring it per component.

Any interactive element built from Button Base or its variants needs a hit area beyond every visual edge. Figma models it as `space/hit-inset` (8px in Primitives) but deliberately not as geometry. In code, `Button` and `Field` already draw it from `--dev-hit-inset` (4px: halved, so buttons 8px apart meet in the gap; a packed `SegmentedControl` zeroes `--dev-btn-hit-inset`). A new interactive element uses the same token on an interactive wrapper or a pseudo-element; never hardcode the value.

## Page blocks

When creating a page — including documentation, reference, and `/styles` pages, not just case studies — compose its headings, text, and media from the existing content-backed editable components and page blocks wherever they fit, so Anto can edit them through in-page Edit (`⌥E`). Use the disk-backed page loader and verify Save survives a reload; styled hardcoded text is not equivalent to an editable block.

If an existing editable component does not fit, build a new one as a plausible, thoughtful extension of the design system (carrying content JSON, in-page Edit wiring, and whatever Edit-mode control it needs) rather than hardcoding copy or waiting to be asked for controls, and explicitly tell Anto what was created and why.

Those controls open from where the thing lives: an Edit button on the page or the block in Edit mode. The ⌥M panel list is not a substitute for that entry point. It stays a shortcut that reaches every panel, for comparing and aligning panels side by side or skipping the hunt for an on-page button.

Treat difficulty expressing a page through blocks as evidence of an editor capability gap. Identify the missing capability and address it within the agreed task scope, or explicitly report the remaining gap. Do not silently bypass the editor with page-specific markup. Functional controls may still need engine code; keep that boundary explicit.

Signed-off Tapico/future case-study primitives:

- `ProjectLayout`
- `ProjectImage`
- `ProjectMultiImage`
- `ProjectBodyText`
- `ProjectSectionTitle`
- `ProjectPressQuoteTicker`
- `ProjectRedditCommentCarousel`
- `ProjectInteractiveDemo`

Home, Work, and Play use `ProjectGrid` from `src/components/ProjectGrid.astro`. Its `variant` is `home`, `work`, or `play`; listings come from each project document. `src/components/project/legacy/LegacyProjectGrid` is a case-study media cluster, not the same listing grid.

## Labels and accessibility

Site and dev-layer chrome ships with **labels only**. A control names itself and stops; if it needs an explanatory sentence, improve its label, grouping, or interaction.

Do not volunteer subtitles that repeat headings, helper prose below fields or toggles, panel introductions, parenthetical hints, or explanatory tooltips. These are still valid:

- the control label;
- an inline unit such as `px` or `%`;
- actionable error text;
- editorial site content such as About or a case study;
- invisible accessible names such as `aria-label` and `title` on icon-only controls.

Never strip an accessible name to satisfy the labels-only rule. If Anto explicitly asks for tooltips or onboarding, build that requested help layer properly rather than reducing it to a bare label.

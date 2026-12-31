# Interface conventions

Read this before any site or dev-layer UI work. It holds the rules every UI task needs; open a topic file only when the table below sends you there. The `design-system-first` skill carries the same workflow. Root [`AGENTS.md`](../AGENTS.md) owns delivery.

## Always

- **Compose, don't style.** Build from `src/components/ui/` and the blocks on `/styles`. A component owns its padding, gap and radius; a call site never sets them. To change one, change the component so every instance moves together.
- **Editable pages by default.** Compose new pages (including documentation and `/styles` pages) from existing content-backed editable components wherever possible. If a new one is needed, build it as a plausible extension of the design system and tell the owner what was created and why.
- **Tokens only.** Page spacing is `var(--space-unit)`; dev chrome reads the `--dev-*` tokens in `global.css`. No literal spacing, and no re-pointing a token at a call site.
- **Measure, don't eyeball.** In a preview, `(await import('/scripts/dev-measure.ts')).report('<selector>')` prints all four insets and the baselines of texts sharing a row. Equal means within 0.5px.
- **Floating layers** are native popovers, and menus are `Menu` (`.dev-menu`).
- **Motion:** dev chrome fades, never pops; reduced motion removes travel, never the fade.
- **Entering Edit changes nothing.** After ⌥E the page looks exactly as it did: no reflow, no new rows or buttons, no revealed blocks. Controls, dashed edit hairlines and insert affordances appear only on hover or keyboard focus, overlaid without moving layout. A block that exists but is empty renders the same way in both modes.
- **Labels only.** A control names itself and stops: no subtitles, helper text, panel intros or volunteered tooltips. Keep accessible names, units and error text.
- **Checks:** `bun test scripts/test/dev-chrome-ownership.test.ts scripts/test/top-layer-floating.test.ts` before handing off UI work.

## When the component does not exist

1. A new combination is feature work. Compose existing controls now, passing data and actions from the feature. See [worked examples](interface/components.md#composition-examples).
2. For a missing state or slot, extend its owner with a compatible API. For a genuinely missing control or editable block, name the gap, build the smallest reusable piece and add a specimen on `/styles` with a focused test.
3. Ask before an unresolved product choice or incompatible change. Follow the normal delivery and sign-off rules.
4. For a provisional version, limit iteration to two rounds and track the remaining work in a labelled GitHub issue with a milestone. Put `good-enough: #<issue>` at the top of its file.

## Doing X? Read Y

| Doing | Read |
| --- | --- |
| Building or changing a dev panel (`DevPanel`, `DevCard`) | [panels](interface/panels.md), or the `design-system-first` skill |
| Menus, dropdowns, listboxes, popovers, tooltips | [menus](interface/menus.md) |
| Fields, selects, sliders, toggles, segmented controls | [fields](interface/fields.md) |
| Any animation or transition, page transitions | [motion](interface/motion.md) |
| Showing the owner options, versions or variations to pick from | [prototyping](interface/prototyping.md) |
| Page spacing, type, widths, breakpoints, viewport height, overflow | [spacing](interface/spacing.md) |
| Colour, ink, page ground, links, edit affordances | [colour and ink](interface/colour-and-ink.md) |
| Choosing or adding components, buttons, hit areas, page blocks, labels | [components](interface/components.md) |
| Demo frames, embedded demos, Stageshow | [demo frames](interface/demo-frames.md) |
| Figma | [figma](interface/figma.md) |

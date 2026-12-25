# Fields, selects and sliders

Read when adding or changing a form control in dev chrome.

- **Field** (`ui/Field.astro`) stacks a label row (`ui/FieldLabel.astro`) over a value box. It owns the label gap (`--dev-panel-label-gap`), value padding (`--dev-field-padding`), radius, hover and focus fills, and hit slop (`--dev-hit-inset`). Use `FieldLabel` on its own for a standalone label row, such as the crop stage.
- **Label row** is one label line tall (`--dev-text-field-label`, 12px) whether or not anything beside the label is shown. Two slots fill it:
  - `slot="labelAccessory"` places a **LabelAction** (`ui/LabelAction.astro`) for Clear, Reset or Add, or an `<output>` for a readout such as `48px` at the trailing edge. The controls use the label type and share its baseline.
  - `slot="labelAnnotation"` places a `Keycap size="label"` shortcut or a status icon beside the label it describes.
- **LabelAction** takes `label` and an optional raw Lucide SVG as `icon`. An icon takes up one line square and uses the label as its accessible name. Hover changes the ink, focus underlines the action inside the label gap, and press scales the action. The hit area extends to at least 24px using `--dev-hit-inset`. Primary actions belong in the value box or `PanelActions`.
- **TextField / TextArea** wrap `Field`. Overflowing text fades with a gradient mask (`src/lib/fieldOverflow.js`) rather than clipping hard; `TextArea` accepts `maxRows` to cap auto-growth and scroll past it.
- **EditorSelectField** is the one select. Its trigger value and options read `--dev-text-select-value`, so the open listbox overlays the value exactly; see [menus](menus.md).
- **RangeField** is the slider: a fill track with a thin thumb and the value printed inside the track, in the field's own box. Pass `unit` for an inline unit (`px`, `%`) and `shortcut` for a hold-key `Keycap` scrub; Enter types a value and Shift+Arrow steps ×10. A sideways scroll over the track scrubs with speed-dependent gain; Shift scrubs ×10 and Option/Alt ×0.1. Control is left to the browser's pinch zoom.
- **FieldGroup** (`ui/FieldGroup.astro`) is a collapsible `<details>` section that animates open/closed and nests cleanly.
- **ColorField** (`ui/ColorField.astro`) composes `TextField` with a colour swatch button opening `color-dialog-box`, accepting any browser-supported CSS colour and emitting `vcd:color-input` / `vcd:color-change`.
- **VersionMenu** (`ui/VersionMenu.astro`) switches, saves, renames inline, and deletes named versions in a top-layer `Menu` popover, emitting `vcd:version-*` events.
- **ImageField** (`ui/ImageField.astro`) shows the active thumbnail and name and opens a top-layer popover grid of image options plus local `FileReader` upload (`vcd:image-change`).
- **ToggleRow** is a checkbox with its label; **SegmentedControl** is a group of `Button`s, and `ViewportSelector` is the Desktop / Tablet / Mobile segmented control. It slides its selected pill by default; pass `slide={false}` to opt out. Never add `data-slide-selection` by hand on the component.
- `select-typography.test.mjs` and `select-open-highlight.test.mjs` hold the select rules; `dev-chrome-ownership.test.ts` holds the spacing ownership.

# Fields, selects and sliders

Read when adding or changing a form control in dev chrome.

- **Field** (`ui/Field.astro`) stacks a label row over a value box. It owns the label gap (`--dev-panel-label-gap`), the value box padding (`--dev-field-padding`), radius and hover/focus fills, and the hit slop (`--dev-hit-inset`). Put a label accessory in `slot="labelAccessory"`; never pad or round `.dev-field__value` or `.dev-field__input` at a call site.
- **TextField / TextArea** wrap `Field`. Overflowing text fades with a gradient mask (`src/lib/fieldOverflow.js`) rather than clipping hard; `TextArea` accepts `maxRows` to cap auto-growth and scroll past it.
- **EditorSelectField** is the one select. Its trigger value and options read `--dev-text-select-value`, so the open listbox overlays the value exactly; see [menus](menus.md).
- **RangeField** is the slider: a fill track with a thin thumb and the value printed inside the track, in the field's own box. Pass `unit` for an inline unit (`px`, `%`) and `shortcut` for a hold-key `Keycap` scrub; Enter types a value and Shift+Arrow steps ×10. A sideways scroll over the track scrubs with speed-dependent gain; Shift scrubs ×10 and Option/Alt ×0.1. Control is left to the browser's pinch zoom.
- **FieldGroup** (`ui/FieldGroup.astro`) is a collapsible `<details>` section that animates open/closed and nests cleanly.
- **ColorField** (`ui/ColorField.astro`) composes `TextField` with a colour swatch button opening `color-dialog-box`, accepting any browser-supported CSS colour and emitting `vcd:color-input` / `vcd:color-change`.
- **VersionMenu** (`ui/VersionMenu.astro`) switches, saves, renames inline, and deletes named versions in a top-layer `Menu` popover, emitting `vcd:version-*` events.
- **ImageField** (`ui/ImageField.astro`) shows the active thumbnail and name and opens a top-layer popover grid of image options plus local `FileReader` upload (`vcd:image-change`).
- **ToggleRow** is a checkbox with its label; **SegmentedControl** is a group of `Button`s, and `ViewportSelector` is the Desktop / Tablet / Mobile segmented control. It slides its selected pill by default; pass `slide={false}` to opt out. Never add `data-slide-selection` by hand on the component.
- `select-typography.test.mjs` and `select-open-highlight.test.mjs` hold the select rules; `dev-chrome-ownership.test.ts` holds the spacing ownership.

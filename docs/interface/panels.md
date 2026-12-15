# Dev panels

Read when building or changing a dev panel. The `design-system-first` skill walks through the same steps.

## Structure

A floating panel is `DevPanel` (`src/components/DevPanel.astro`, rendering `ui/DevPanelFrame.astro`); an in-flow card is `DevCard`. Give a `DevPanel` a `panelKey` whose title comes from `src/lib/devPanelTitles`, put header buttons in `slot="head-actions"`, and put one content root in the default slot, assembled from `Field`, `RangeField`, `TextField`, `TextArea`, `EditorSelectField`, `ToggleRow`, `SegmentedControl`/`ViewportSelector`, `Button`, `Hairline` and `PanelActions`.

A temporary or diagnostic panel (toggles for isolating a bug, a tuning prototype) floats, so it is a `DevPanel` too: its traffic lights work (minimize morphs it to its header and the yellow light turns into the green expand light; the red light hides it). `DevCard` has no header controls and never floats. On a dev-only prototype page, pass `outsideEdit` so the panel is open on load and stays visible outside Edit mode, with its normal drag, lights and remembered position.

When a panel's controls are short (toggles, small fields) and two fit across with room to breathe, lay them in two columns rather than one long stack.

## The panel owns its inset

- `DevPanel` pads all four sides with `--dev-panel-pad` (12px), separates head and body with `--dev-panel-gap` plus the head's `--dev-panel-spacing`, and spaces body children with `--dev-panel-content-gap` (16px). `DevCard` uses the same tokens.
- Content never sets padding or margin on its root, and never adds bottom padding or margin to its last child. Room an animation needs goes inside the animated element or into the panel component, so the bottom inset always equals the side inset. `scripts/test/dev-chrome-ownership.test.ts` fails otherwise.
- The bottom row of actions is `PanelActions`, which owns its gap and top spacing.
- Never re-set `.dev-overlay`, `.dev-overlay__head` or `.dev-overlay__body` padding, gap or radius at a call site; change `devOverlayFrame.css`.
- Texts that share a row share a baseline. Align rows with `align-items: baseline` or by composing a component that already does, not with nudged margins.

## Saving, feedback and revert

- **An action bar is optional.** Add `PanelActions` only when the panel has something to commit; a panel whose controls apply as you use them has none.
- **Save feedback is a toast.** Dispatch `vcd:edit-toast` on `window` with `{ message: 'Saved', icon: 'success' }`; a failure is the same event with `icon: 'warning'` and the error as the message. Never add a status line under the actions.
- **Inline feedback, when asked for, lives in the button.** The Save button's label blur-fades to `Saved` and back (the icon-swap tokens in `global.css`); the panel's height does not change.
- **A panel that saves has Revert.** A ghost `Revert` button beside Save returns every control in the panel, and whatever it previews on the page, to the last save. Unsaved tuning may sit in browser storage until then; Save clears it.
- **Panel and page move together.** A preview in the panel and the thing it edits on the page update in the same gesture, before Save, as the image crop panel does.
- **Text beside a label matches the label.** A readout or action in a field's label row uses the label's type and sits at the row's trailing edge: an `<output slot="labelAccessory">` or a `LabelAction`, never a `Button` or a sized span; see [fields](fields.md).

## Check it

Open the panel in a worktree preview and run `(await import('/scripts/dev-measure.ts')).report('.dev-overlay[data-dev-panel-key="<key>"]')`. All four `box` insets must read equal and every row `aligned`. Paste the output into the handoff.

## Motion and affordances

Panels fade with a slight rise and mirror it on exit; see [motion](motion.md). Floating layers inside a panel follow [menus](menus.md). A dashed hairline means editable and nothing else; see [colour and ink](colour-and-ink.md). Scrolling regions follow [scrollable overflow](spacing.md#scrollable-overflow).

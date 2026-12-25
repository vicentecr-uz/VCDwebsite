const PICKER_CSS = `
  :host {
    --font: var(--font-sans);
    --bg-primary: var(--sys-color-srf);
    --bg-secondary: var(--sys-color-srf-container-low);
    --bg-header: var(--sys-color-srf-container-high);
    --border-color-primary: var(--sys-color-outline-variant);
    --border-color-secondary: var(--sys-color-on-srf);
    --txt-color-primary: var(--sys-color-on-srf);
    --bg-transparent: repeating-conic-gradient(var(--sys-color-outline-variant) 0 25%, var(--sys-color-srf) 0 50%) 0 0 / 8px 8px;
  }

  [part="dialog"] {
    background: var(--sys-color-srf);
    color: var(--sys-color-on-srf);
    border: 0;
    padding: var(--dev-panel-pad);
    border-radius: calc(var(--dev-radius-panel) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    box-shadow: var(--elevated-surface-shadow);
    font-family: var(--font-sans);
    overflow: hidden;
  }

  [part="dialog"][open] {
    display: flex;
    flex-direction: column;
    gap: var(--dev-panel-gap);
  }

  [part="dialog"]::backdrop {
    background: transparent;
    opacity: 1;
  }

  [part="header"] {
    background: var(--sys-color-srf);
    padding: 0;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
  }

  [part="header"]:active {
    cursor: grabbing;
  }

  [part="header"] h3 {
    font: var(--dev-text-panel-title);
    color: var(--sys-color-on-srf-variant);
    margin: 0;
    padding: 0;
  }

  [part="cancel"] {
    position: relative;
    box-sizing: border-box;
    display: grid;
    place-items: center;
    width: 15px;
    height: 15px;
    flex: 0 0 auto;
    border: 0;
    border-radius: 8px;
    padding: 0;
    margin: 0;
    overflow: visible;
    background-image: none;
    background-color: var(--comp-traffic-light-rest);
    color: transparent;
    text-indent: 0;
    font-size: 0;
    line-height: 0;
    cursor: pointer;
    appearance: none;
    -webkit-appearance: none;
    transition: background-color 0.2s ease, color 0.2s ease;
  }

  [part="cancel"]::before {
    content: '';
    position: absolute;
    inset: calc(var(--dev-hit-inset) * -1);
  }

  [part="cancel"]::after {
    content: '';
    position: absolute;
    inset: 0;
    margin: auto;
    width: 10px;
    height: 10px;
    background: currentColor;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--icon-swap-dur) var(--icon-swap-ease);
    -webkit-mask: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>') center / 10px 10px no-repeat;
    mask: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>') center / 10px 10px no-repeat;
  }

  @media (hover: hover) and (pointer: fine) {
    [part="cancel"]:hover {
      background-color: var(--comp-traffic-light-hide-hover);
      color: var(--comp-traffic-light-hide-icon);
    }
    [part="cancel"]:hover::after {
      opacity: 1;
    }
  }

  [part="cancel"]:focus-visible {
    background-color: var(--comp-traffic-light-hide-hover);
    color: var(--comp-traffic-light-hide-icon);
    outline: 2px solid var(--sys-color-outline);
    outline-offset: 2px;
  }

  [part="cancel"]:focus-visible::after {
    opacity: 1;
  }

  [part="wrapper"] {
    padding: 0;
    gap: var(--dev-panel-content-gap);
    background: var(--sys-color-srf);
    color: var(--sys-color-on-srf);
    width: 20rem;
    max-width: calc(100vw - 2rem - 2 * var(--dev-panel-pad));
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }

  [part="area"] {
    order: 1;
    height: 11rem;
    border-radius: calc(var(--dev-radius-control) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    box-shadow: none;
    outline: var(--image-outline, 1px solid color-mix(in srgb, var(--sys-color-on-srf) 10%, transparent));
    outline-offset: -1px;
    overflow: hidden;
  }

  [part="area"]:focus-visible {
    outline: 2px solid var(--sys-color-outline);
    outline-offset: 2px;
  }

  [part="area-cursor"] {
    width: 14px;
    height: 14px;
    margin-left: -7px;
    margin-top: -7px;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.35), 0 1px 4px rgb(0 0 0 / 0.25);
  }

  [part="sliders"] {
    order: 3;
    gap: var(--dev-panel-spacing);
  }

  [part="slider"] {
    gap: 4px 8px;
  }

  [part="slider"] span {
    font: var(--dev-text-field-label);
    color: var(--sys-color-on-srf-variant);
  }

  [part="slider"] input[type="number"] {
    font: var(--dev-text-status);
    font-variant-numeric: tabular-nums;
    color: var(--sys-color-on-srf);
    background: var(--comp-field-container);
    --on-surface-faint: var(--sys-color-on-srf-container-faint);
    border-radius: calc(var(--dev-radius-checkbox) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    padding: 2px 6px;
    width: 3.5rem;
    box-shadow: none;
    transition: background-color 0.2s ease;
  }

  @media (hover: hover) and (pointer: fine) {
    [part="slider"] input[type="number"]:hover {
      background: var(--comp-button-soft-container-hover);
      box-shadow: none;
    }
  }

  [part="slider"] input[type="number"]:focus {
    background: var(--comp-button-soft-container-hover);
    box-shadow: none;
  }

  [part="slider"] input[type="number"]:focus-visible {
    outline: 2px solid var(--sys-color-outline);
    outline-offset: -2px;
  }

  [part="slider"] input[type="range"] {
    height: 10px;
    border-radius: 999px;
    --track-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sys-color-on-srf) 12%, transparent);
  }

  [part="slider"] input[type="range"]:focus-visible {
    outline: 2px solid var(--sys-color-outline);
    outline-offset: 4px;
  }

  [part="slider"] input[type="range"]::-webkit-slider-runnable-track {
    height: 10px;
    border-radius: 999px;
  }

  [part="slider"] input[type="range"]::-webkit-slider-thumb {
    height: 14px;
    width: 14px;
    padding: 0;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.28), 0 1px 3px rgb(0 0 0 / 0.2);
    margin-top: -2px;
  }

  [part="slider"] input[type="range"]::-moz-range-track {
    height: 10px;
    border-radius: 999px;
  }

  [part="slider"] input[type="range"]::-moz-range-thumb {
    height: 14px;
    width: 14px;
    padding: 0;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.28), 0 1px 3px rgb(0 0 0 / 0.2);
    margin-top: 0;
  }

  .opacity input[type="range"]::-webkit-slider-thumb {
    --color: hsl(var(--hue), var(--saturation), var(--lightness), var(--opacity));
    background: linear-gradient(var(--color) 0 100%), var(--bg-transparent);
  }

  .opacity input[type="range"]::-moz-range-thumb {
    --color: hsl(var(--hue), var(--saturation), var(--lightness), var(--opacity));
    background: linear-gradient(var(--color) 0 100%), var(--bg-transparent);
  }

  [part="hex"] {
    order: 2;
    min-height: var(--dev-control-height);
    padding: 0 var(--dev-field-padding);
    border: 0;
    border-radius: calc(var(--dev-radius-control) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    background: var(--comp-field-container);
    --on-surface-faint: var(--sys-color-on-srf-container-faint);
    gap: 8px;
    transition: background-color 0.2s ease;
  }

  @media (hover: hover) and (pointer: fine) {
    [part="hex"]:hover {
      background: var(--comp-button-soft-container-hover);
    }
  }

  [part="hex"]:has(:focus-visible) {
    background: var(--comp-button-soft-container-hover);
    outline: 2px solid var(--sys-color-outline);
    outline-offset: -2px;
  }

  [part="hex-input"] {
    font: var(--dev-text-label);
    font-variant-numeric: tabular-nums;
    color: var(--sys-color-on-srf);
    min-width: 0;
  }

  [part="info"] {
    display: none;
  }

  [part="eyedropper"] {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 16px;
    height: 16px;
    padding: 0;
    border: 0;
    border-radius: calc(var(--dev-radius-checkbox) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    background-image: none;
    background-color: transparent;
    text-indent: 0;
    font-size: 0;
    line-height: 0;
    color: var(--sys-color-on-srf-variant);
    cursor: pointer;
    transition: color 0.2s ease;
  }

  [part="eyedropper"]::before {
    content: '';
    position: absolute;
    inset: -6px;
  }

  [part="eyedropper"]::after {
    content: '';
    width: 16px;
    height: 16px;
    background: currentColor;
    -webkit-mask: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 9-8.414 8.414A2 2 0 0 0 3 18.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 3.828 21h1.344a2 2 0 0 0 1.414-.586L15 12"/><path d="m18 9 .4.4a1 1 0 1 1-3 3l-3.8-3.8a1 1 0 1 1 3-3l.4.4 3.4-3.4a1 1 0 1 1 3 3z"/><path d="m2 22 .414-.414"/></svg>') center / 16px 16px no-repeat;
    mask: url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 9-8.414 8.414A2 2 0 0 0 3 18.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 3.828 21h1.344a2 2 0 0 0 1.414-.586L15 12"/><path d="m18 9 .4.4a1 1 0 1 1-3 3l-3.8-3.8a1 1 0 1 1 3-3l.4.4 3.4-3.4a1 1 0 1 1 3 3z"/><path d="m2 22 .414-.414"/></svg>') center / 16px 16px no-repeat;
  }

  @media (hover: hover) and (pointer: fine) {
    [part="eyedropper"]:hover {
      color: var(--sys-color-on-srf);
    }
  }

  [part="eyedropper"]:focus-visible {
    outline: 2px solid var(--sys-color-outline);
    outline-offset: 2px;
  }

  [part="preview"] {
    order: 4;
    gap: var(--dev-panel-spacing);
    align-items: stretch;
  }

  [part="preview"] div {
    min-height: var(--dev-control-height);
    border-radius: calc(var(--dev-radius-control) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    outline: var(--image-outline, 1px solid color-mix(in srgb, var(--sys-color-on-srf) 10%, transparent));
    outline-offset: -1px;
  }

  [part="confirm"] {
    min-height: var(--dev-control-height);
    min-width: var(--dev-control-min-width);
    padding: 0 14px;
    border: 0;
    border-radius: calc(var(--dev-radius-control) * var(--continuous-corner-scale, 1));
    corner-shape: var(--squircle-shape);
    background: var(--comp-button-filled-container);
    color: var(--comp-button-filled-label);
    font: var(--dev-text-label);
    justify-content: center;
    cursor: pointer;
    touch-action: manipulation;
    transition: background-color 0.2s ease, transform var(--motion-press-duration) ease-out;
  }

  @media (hover: hover) and (pointer: fine) {
    [part="confirm"]:hover {
      background: var(--comp-button-filled-container-hover);
      border: 0;
    }
  }

  [part="confirm"]:active {
    background: var(--comp-button-filled-container-hover);
    transform: scale(var(--motion-press-scale));
  }

  [part="confirm"]:focus-visible {
    outline: 2px solid var(--sys-color-outline);
    outline-offset: 2px;
  }
`;

export function applyColorPickerStyles(picker: HTMLElement) {
  const shadow = picker.shadowRoot;
  if (!shadow || shadow.querySelector('style[data-vcd-color-picker]')) return;

  const baseRules = shadow.adoptedStyleSheets.flatMap((sheet) =>
    Array.from(sheet.cssRules, (rule) => rule.cssText),
  );
  const style = picker.ownerDocument.createElement('style');
  style.setAttribute('data-vcd-color-picker', '');
  style.textContent = [...baseRules, PICKER_CSS].join('\n');
  shadow.append(style);
  shadow.adoptedStyleSheets = [];
}

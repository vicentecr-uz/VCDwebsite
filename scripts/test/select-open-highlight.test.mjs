import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'bun:test';
import postcss from 'postcss';
import { Window } from 'happy-dom';

const rulesOf = (file) => {
  const rules = [];
  postcss.parse(readFileSync(new URL(`../../src/${file}`, import.meta.url), 'utf8')).walkRules((rule) => {
    rules.push({ selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()), decls: Object.fromEntries(rule.nodes.filter((n) => n.type === 'decl').map((d) => [d.prop, d.value])), offset: rule.source.start.offset });
  });
  return rules;
};
const css = rulesOf('components/base-ui/base-ui.css');
const chrome = rulesOf('styles/dev-chrome.css');
const rulesWith = (rules, predicate) => rules.filter((rule) => rule.selectors.some(predicate));

test('selected select option is highlighted on the first open frame, not faded in', () => {
  const opening = rulesWith(css, (s) => s === '.base-ui-select-popup[data-starting-style] .base-ui-select-item').find((rule) => rule.decls.transition);
  assert.ok(opening, 'opening popup must suspend item transitions');
  assert.equal(opening.decls.transition, 'none');
  const fade = rulesWith(css, (s) => s === '.base-ui-select-item').find((rule) => /background-color/.test(rule.decls.transition ?? ''));
  assert.ok(fade && fade.offset < opening.offset);
});

test('both selects share the selected-row fill and its hover step', () => {
  const fill = rulesWith(chrome, (s) => s === '.base-ui-select-item[data-selected]').find((rule) => rule.decls.background);
  assert.match(fill?.decls.background ?? '', /--comp-button-ghost-container-hover/);
  assert.ok(fill.selectors.some((s) => s.startsWith('.dev-menu__item') && s.includes("[aria-selected='true']") && !s.includes(':hover')));
  const hover = rulesWith(chrome, (s) => s === '.base-ui-select-item[data-selected]:hover').find((rule) => rule.decls.background);
  assert.ok(hover, 'shared Menu selected-row hover rule');
  assert.match(hover.decls.background, /--comp-button-ghost-container-pressed/);
  assert.ok(hover.selectors.some((s) => s.startsWith('.dev-menu__item') && s.includes("[aria-selected='true']") && s.endsWith(':hover')));
  assert.ok(hover.selectors.includes("[data-pointer-open] :is(.dev-menu__item[aria-selected='true'], .base-ui-select-item[data-selected])"));
});

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLSelectElement', 'HTMLInputElement', 'HTMLIFrameElement', 'HTMLDialogElement', 'Element', 'Node', 'Text', 'ShadowRoot', 'DocumentFragment', 'SVGElement', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'];

const mountSelect = async (inDialog) => {
  const win = new Window({ url: 'https://vcd.test/' });
  const originals = [...GLOBALS, 'IS_REACT_ACT_ENVIRONMENT'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const name of GLOBALS) {
    const value = name === 'window' ? win : win[name];
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: typeof value === 'function' && ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? value.bind(win) : value });
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, writable: true, value: true });
  const { createElement, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { default: EditorSelect } = await import('../../src/components/base-ui/EditorSelect');
  const field = '<div class="dev-field"><select data-dev-editor-select><option value="a">Alpha</option><option value="b">Beta</option></select><div data-mount></div></div>';
  win.document.body.innerHTML = inDialog ? `<dialog open>${field}</dialog>` : field;
  const root = createRoot(win.document.querySelector('[data-mount]'));
  await act(async () => root.render(createElement(EditorSelect, { triggerId: 'select-trigger', label: 'Letter', options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }], value: 'a' })));
  const trigger = win.document.getElementById('select-trigger');
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  return {
    win,
    trigger,
    act,
    settle,
    popup: () => win.document.querySelector('[data-editor-select-popup]'),
    async pointerOpen() {
      await act(async () => {
        trigger.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
        trigger.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, button: 0 }));
        trigger.dispatchEvent(new win.PointerEvent('pointerup', { bubbles: true, button: 0, pointerType: 'mouse' }));
        trigger.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true, button: 0 }));
        trigger.dispatchEvent(new win.MouseEvent('click', { bubbles: true, button: 0, detail: 1 }));
      });
      await settle();
    },
    async close() {
      await act(async () => root.unmount());
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
      await win.happyDOM.close();
    },
  };
};

test('pointer-opened selects mark themselves until the pointer moves', async () => {
  const h = await mountSelect(false);
  try {
    await h.pointerOpen();
    assert.equal(h.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(h.popup().hasAttribute('data-pointer-open'), true);
    await h.act(async () => { h.popup().dispatchEvent(new h.win.PointerEvent('pointermove', { bubbles: true, movementX: 0, movementY: 0 })); });
    assert.equal(h.popup().hasAttribute('data-pointer-open'), true);
    await h.act(async () => { h.popup().dispatchEvent(new h.win.PointerEvent('pointermove', { bubbles: true, movementX: 3, movementY: 1 })); });
    assert.equal(h.popup().hasAttribute('data-pointer-open'), false);
  } finally {
    await h.close();
  }
});

test('keyboard-opened selects are not marked as pointer-opened', async () => {
  const h = await mountSelect(false);
  try {
    h.trigger.focus();
    await h.act(async () => { h.trigger.dispatchEvent(new h.win.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })); });
    await h.settle();
    assert.equal(h.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(h.popup().hasAttribute('data-pointer-open'), false);
  } finally {
    await h.close();
  }
});

test('select popup portals into an enclosing modal dialog', async () => {
  const inDialog = await mountSelect(true);
  try {
    await inDialog.pointerOpen();
    assert.equal(inDialog.popup().closest('dialog'), inDialog.trigger.closest('dialog'));
  } finally {
    await inDialog.close();
  }
  const outside = await mountSelect(false);
  try {
    await outside.pointerOpen();
    assert.equal(outside.popup().closest('dialog'), null);
    assert.equal(outside.popup().closest('.dev-field'), null);
  } finally {
    await outside.close();
  }
});

test('Base UI listbox rows keep the popup inset between them, like .dev-menu', () => {
  const menu = rulesWith(chrome, (s) => s === '.dev-menu').find((rule) => rule.decls['--dev-menu-pad']);
  assert.equal(menu?.decls['--dev-menu-pad'], 'var(--dev-menu-gap)');
  assert.equal(menu.decls.gap, 'var(--dev-menu-gap)');
  const rows = rulesWith(css, (s) => s === '.base-ui-select-item + .base-ui-select-item').find((rule) => rule.decls['margin-top']);
  assert.equal(rows?.decls['margin-top'], 'var(--popup-pad)');
});

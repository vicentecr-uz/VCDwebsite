import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { createPageScope } from '../../src/lib/pageLifecycle';
import { bindTouchSelection, clearTouchSelection, isTap, touchSelectionChain } from '../../src/lib/devTouchSelection';
import { installDom } from './lib/globals';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

const page = `
  <div id="site-wrapper">
    <section id="block" data-dev-section-reorderable>
      <figure id="image" data-dev-image-target><a id="link" href="/next">Image</a><button id="chip" data-dev-edit-trigger>Edit</button></figure>
      <p id="text" contenteditable="true">Words</p>
      <div id="gap">Gap</div>
      <div class="dev-gap-toolbar"><button id="add">Add</button></div>
    </section>
    <section id="plain"><p id="outside">Outside</p></section>
  </div>
  <div class="dev-overlay" id="sheet"><div class="dev-asset-manager__card" id="card"><span id="label">Asset</span></div><div id="sheetBody">Body</div></div>
  <div id="chrome">Chrome</div>`;

function mount(enabled = true) {
  const win = new Window({ url: 'http://localhost/' });
  win.document.body.innerHTML = page;
  const restore = installDom(win);
  const scope = createPageScope();
  bindTouchSelection(scope, () => enabled);
  cleanups.push(() => { scope.destroy(); restore(); });
  const doc = win.document as unknown as Document;
  const el = (id: string) => doc.getElementById(id)!;
  const stamp = (event: Event, timeStamp: number) => Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  let clock = 1000;
  const tap = (id: string, options: { moveBy?: number; duration?: number } = {}) => {
    const target = el(id);
    const down = stamp(new win.PointerEvent('pointerdown', { pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10, bubbles: true, cancelable: true }) as unknown as Event, clock);
    target.dispatchEvent(down);
    clock += options.duration ?? 60;
    const up = stamp(new win.PointerEvent('pointerup', { pointerType: 'touch', isPrimary: true, clientX: 10 + (options.moveBy ?? 0), clientY: 10, bubbles: true, cancelable: true }) as unknown as Event, clock);
    target.dispatchEvent(up);
    clock += 5;
    const click = stamp(new win.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event, clock);
    let reached = false;
    target.addEventListener('click', () => { reached = true; });
    target.dispatchEvent(click);
    clock += 400;
    return { reached, prevented: click.defaultPrevented };
  };
  const selected = () => [...doc.querySelectorAll('.is-dev-touch-selected')].map((node) => node.id || node.className);
  return { win, doc, el, tap, selected };
}

test('a tap needs a short press that ends near where it began', () => {
  assert.equal(isTap({ x: 0, y: 0, t: 0 }, { x: 4, y: 3, t: 120 }), true);
  assert.equal(isTap({ x: 0, y: 0, t: 0 }, { x: 40, y: 0, t: 120 }), false);
  assert.equal(isTap({ x: 0, y: 0, t: 0 }, { x: 0, y: 0, t: 800 }), false);
});

test('the selection chain runs innermost first and stops at an open sheet', () => {
  const h = mount();
  assert.deepEqual(touchSelectionChain(h.el('link')).map((node) => node.id), ['image', 'block']);
  assert.deepEqual(touchSelectionChain(h.el('outside')).map((node) => node.id), []);
  assert.deepEqual(touchSelectionChain(h.el('label')).map((node) => node.id), ['card']);
});

test('the first tap on a link selects its image and block and swallows the click, the second acts', () => {
  const h = mount();
  const first = h.tap('link');
  assert.deepEqual(h.selected(), ['block', 'image']);
  assert.equal(first.prevented, true);
  assert.equal(first.reached, false);
  const second = h.tap('link');
  assert.equal(second.prevented, false);
  assert.equal(second.reached, true);
});

test('a tap on editable text is never swallowed and still selects its block', () => {
  const h = mount();
  const result = h.tap('text');
  assert.deepEqual(h.selected(), ['block']);
  assert.equal(result.prevented, false);
  assert.equal(result.reached, true);
});

test('a visible edit chip acts on the first tap', () => {
  const h = mount();
  h.tap('link');
  const chip = h.tap('chip');
  assert.equal(chip.prevented, false);
  assert.equal(chip.reached, true);
  assert.deepEqual(h.selected(), ['block', 'image']);
});

test('selection is single: a new target replaces the old one and a tap outside clears it', () => {
  const h = mount();
  h.tap('link');
  h.tap('gap');
  assert.deepEqual(h.selected(), ['block']);
  h.tap('outside');
  assert.deepEqual(h.selected(), []);
});

test('a tap on other chrome keeps the page selection and a sheet selects on its own', () => {
  const h = mount();
  h.tap('link');
  h.tap('chrome');
  assert.deepEqual(h.selected(), ['block', 'image']);
  h.tap('label');
  assert.deepEqual(h.selected(), ['block', 'image', 'card']);
  h.tap('sheetBody');
  assert.deepEqual(h.selected(), ['block', 'image', 'card']);
  h.tap('outside');
  assert.deepEqual(h.selected(), ['card']);
});

test('a tap inside a gap toolbar leaves the selection alone', () => {
  const h = mount();
  h.tap('link');
  h.tap('add');
  assert.deepEqual(h.selected(), ['block', 'image']);
});

test('a drag, a long press or a disabled editor selects nothing', () => {
  const h = mount();
  h.tap('link', { moveBy: 60 });
  h.tap('link', { duration: 900 });
  assert.deepEqual(h.selected(), []);
  const off = mount(false);
  off.tap('link');
  assert.deepEqual(off.selected(), []);
});

test('clearing removes every selected element and reports whether any existed', () => {
  const h = mount();
  h.tap('link');
  assert.equal(clearTouchSelection(), true);
  assert.deepEqual(h.selected(), []);
  assert.equal(clearTouchSelection(), false);
});

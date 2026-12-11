import assert from 'node:assert/strict';
import { afterEach, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createPageScope } from '../../src/lib/pageLifecycle';
import { DRAG_HOLD_MS, bindPointerReorder, insertionIndex } from '../../src/lib/pointerReorder';
import { installDom } from './lib/globals';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;

test('the insertion index follows reading order from sibling centres', () => {
  const centres = [{ x: 50, y: 50 }, { x: 150, y: 50 }, { x: 250, y: 50 }, { x: 50, y: 150 }];
  assert.equal(insertionIndex(centres, { x: 10, y: 50 }, 40), 0);
  assert.equal(insertionIndex(centres, { x: 100, y: 55 }, 40), 1);
  assert.equal(insertionIndex(centres, { x: 290, y: 50 }, 40), 3);
  assert.equal(insertionIndex(centres, { x: 290, y: 100 }, 40), 3);
  assert.equal(insertionIndex(centres, { x: 120, y: 150 }, 40), 4);
  assert.equal(insertionIndex(centres, { x: 10, y: 5 }, 40), 0);
  assert.equal(insertionIndex([], { x: 10, y: 5 }, 40), 0);
});

function mount() {
  const win = new Window({ url: 'http://localhost/' });
  win.document.body.innerHTML = `
    <div id="visible">${['a', 'b', 'c', 'd'].map((id) => `<div><button class="thumb" data-id="${id}"></button></div>`).join('')}</div>
    <div id="parking"><div><button class="thumb" data-id="p"></button></div></div>`;
  const restore = installDom(win);
  const scope = createPageScope();
  const doc = win.document as unknown as Document;
  const visible = doc.getElementById('visible')!;
  const parking = doc.getElementById('parking')!;
  visible.getBoundingClientRect = () => rect(0, 0, 300, 200);
  parking.getBoundingClientRect = () => rect(0, 220, 300, 80);
  const at = (id: string) => doc.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const cells: Record<string, DOMRect> = { a: rect(10, 10, 80, 80), b: rect(110, 10, 80, 80), c: rect(210, 10, 80, 80), d: rect(10, 110, 80, 80), p: rect(10, 230, 80, 60) };
  Object.entries(cells).forEach(([id, box]) => { at(id).getBoundingClientRect = () => box; });
  const drops: Array<[string, string, string | null]> = [];
  bindPointerReorder({
    scope,
    zones: [{ element: visible, destination: 'visible', ordered: true }, { element: parking, destination: 'parking' }],
    itemSelector: '.thumb',
    idOf: (item) => item.dataset.id ?? null,
    onDrop: (id, destination, beforeId) => drops.push([id, destination, beforeId]),
  });
  cleanups.push(() => { scope.destroy(); restore(); });
  const fire = (target: unknown, type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    (target as EventTarget).dispatchEvent(new win.PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true, ...extra }) as unknown as Event);
  const clicked = () => {
    const click = new win.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event;
    at('a').dispatchEvent(click);
    return click.defaultPrevented;
  };
  return { win, doc, at, fire, drops, clicked, visible, parking };
}

test('a short press that never moves far is a tap and reorders nothing', () => {
  const h = mount();
  h.fire(h.at('a'), 'pointerdown', 50, 50);
  h.fire(h.win, 'pointermove', 54, 52);
  h.fire(h.win, 'pointerup', 54, 52);
  assert.deepEqual(h.drops, []);
  assert.equal(h.at('a').classList.contains('is-dragging'), false);
  assert.equal(h.clicked(), false);
});

test('dragging past the slop moves the thumb, marks the insertion point and drops before the next sibling', () => {
  const h = mount();
  h.fire(h.at('a'), 'pointerdown', 50, 50);
  h.fire(h.win, 'pointermove', 200, 55);
  assert.equal(h.at('a').classList.contains('is-dragging'), true);
  assert.equal(h.at('a').style.translate, '150px 5px');
  assert.equal(h.at('c').classList.contains('is-drop-before'), true);
  assert.equal(h.visible.classList.contains('is-drop-target'), true);
  h.fire(h.win, 'pointerup', 200, 55);
  assert.deepEqual(h.drops, [['a', 'visible', 'c']]);
  assert.equal(h.at('a').classList.contains('is-dragging'), false);
  assert.equal(h.at('a').style.translate, '');
  assert.equal(h.visible.classList.contains('is-drop-target'), false);
  assert.equal(h.clicked(), true);
});

test('dropping past the last thumb appends and dropping on the parking lot parks without an order', () => {
  const h = mount();
  h.fire(h.at('a'), 'pointerdown', 50, 50);
  h.fire(h.win, 'pointermove', 290, 190);
  assert.equal(h.at('d').classList.contains('is-drop-after'), true);
  h.fire(h.win, 'pointerup', 290, 190);
  assert.deepEqual(h.drops, [['a', 'visible', null]]);
  h.drops.length = 0;
  h.fire(h.at('b'), 'pointerdown', 150, 50);
  h.fire(h.win, 'pointermove', 150, 260);
  h.fire(h.win, 'pointerup', 150, 260);
  assert.deepEqual(h.drops, [['b', 'parking', null]]);
});

test('dropping where the thumb already sits changes nothing', () => {
  const h = mount();
  h.fire(h.at('b'), 'pointerdown', 150, 50);
  h.fire(h.win, 'pointermove', 140, 60);
  h.fire(h.win, 'pointerup', 140, 60);
  assert.deepEqual(h.drops, []);
});

test('a hold starts the drag without movement and a cancel or Escape drops nothing', async () => {
  const h = mount();
  h.fire(h.at('a'), 'pointerdown', 50, 50);
  await new Promise((resolve) => setTimeout(resolve, DRAG_HOLD_MS + 40));
  assert.equal(h.at('a').classList.contains('is-dragging'), true);
  h.fire(h.win, 'pointercancel', 50, 50);
  assert.deepEqual(h.drops, []);
  assert.equal(h.at('a').classList.contains('is-dragging'), false);
  h.fire(h.at('a'), 'pointerdown', 50, 50);
  h.fire(h.win, 'pointermove', 200, 55);
  h.doc.dispatchEvent(new h.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }) as unknown as Event);
  h.fire(h.win, 'pointerup', 200, 55);
  assert.deepEqual(h.drops, []);
  assert.equal(h.at('c').classList.contains('is-drop-before'), false);
});

test('only the primary button on a thumb starts a press', () => {
  const h = mount();
  h.fire(h.at('a'), 'pointerdown', 50, 50, { button: 2 });
  h.fire(h.win, 'pointermove', 200, 55);
  assert.equal(h.at('a').classList.contains('is-dragging'), false);
  h.fire(h.visible, 'pointerdown', 50, 50);
  h.fire(h.win, 'pointermove', 200, 55);
  assert.equal(h.at('a').classList.contains('is-dragging'), false);
});

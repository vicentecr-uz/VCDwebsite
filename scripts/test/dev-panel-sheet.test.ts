import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { createPageScope } from '../../src/lib/pageLifecycle';
import { bindSheetSwipe, isSheet, keyboardInset, scrollDeltaAboveSheet, swipeCloses } from '../../src/lib/devPanelSheet';
import { installDom } from './lib/globals';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

test('the keyboard inset is the gap under the visual viewport and never negative', () => {
  assert.equal(keyboardInset(800, { height: 500, offsetTop: 0 }), 300);
  assert.equal(keyboardInset(800, { height: 500, offsetTop: 120 }), 180);
  assert.equal(keyboardInset(800, { height: 800, offsetTop: 0 }), 0);
  assert.equal(keyboardInset(800, { height: 790, offsetTop: 40 }), 0);
});

test('a swipe closes the sheet past a distance or as a quick flick', () => {
  assert.equal(swipeCloses(100, 800), true);
  assert.equal(swipeCloses(60, 800), false);
  assert.equal(swipeCloses(40, 50), true);
  assert.equal(swipeCloses(10, 5), false);
  assert.equal(swipeCloses(-80, 100), false);
});

test('the page scrolls just enough to lift the target above the sheet and never past its top', () => {
  assert.equal(scrollDeltaAboveSheet({ top: 100, bottom: 300 }, 600, 8), 0);
  assert.equal(scrollDeltaAboveSheet({ top: 300, bottom: 700 }, 500, 8), 212);
  assert.equal(scrollDeltaAboveSheet({ top: 40, bottom: 700 }, 400, 8), 32);
  assert.equal(scrollDeltaAboveSheet({ top: 0, bottom: 700 }, 400, 8), 0);
});

function mount(width: number) {
  const win = new Window({ url: 'http://localhost/', width, height: 800 });
  win.document.body.innerHTML = '<aside id="sheet"><div id="head"><span id="title">Image</span><div data-drag-ignore><button id="light">x</button></div></div></aside>';
  const restore = installDom(win);
  const scope = createPageScope();
  const sheet = win.document.getElementById('sheet') as unknown as HTMLElement;
  const head = win.document.getElementById('head') as unknown as HTMLElement;
  head.setPointerCapture = () => {};
  head.releasePointerCapture = () => {};
  head.hasPointerCapture = () => true;
  let closed = 0;
  bindSheetSwipe(scope, sheet, head, () => isSheet(win as never), () => { closed += 1; });
  cleanups.push(() => { scope.destroy(); restore(); });
  const fire = (target: Element, type: string, clientY: number, timeStamp: number) => {
    const event = new win.PointerEvent(type, { pointerId: 1, button: 0, clientY, bubbles: true }) as unknown as Event;
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    target.dispatchEvent(event);
  };
  return { win, sheet, head, fire, closed: () => closed, title: win.document.getElementById('title') as unknown as Element, light: win.document.getElementById('light') as unknown as Element };
}

test('dragging the head follows the finger, and a long pull closes the sheet', () => {
  const h = mount(390);
  h.fire(h.title, 'pointerdown', 100, 0);
  assert.equal(h.sheet.classList.contains('is-sheet-dragging'), true);
  h.fire(h.head, 'pointermove', 140, 100);
  assert.equal(h.sheet.style.getPropertyValue('--dev-sheet-drag'), '40px');
  h.fire(h.head, 'pointermove', 60, 150);
  assert.equal(h.sheet.style.getPropertyValue('--dev-sheet-drag'), '0px');
  h.fire(h.head, 'pointermove', 260, 600);
  h.fire(h.head, 'pointerup', 260, 650);
  assert.equal(h.closed(), 1);
  assert.equal(h.sheet.classList.contains('is-sheet-dragging'), false);
  assert.equal(h.sheet.style.getPropertyValue('--dev-sheet-drag'), '');
});

test('a short slow pull springs back without closing', () => {
  const h = mount(390);
  h.fire(h.title, 'pointerdown', 100, 0);
  h.fire(h.head, 'pointermove', 150, 400);
  h.fire(h.head, 'pointerup', 150, 800);
  assert.equal(h.closed(), 0);
  assert.equal(h.sheet.style.getPropertyValue('--dev-sheet-drag'), '');
});

test('the lights are not a grab area and a wide window has no sheet swipe', () => {
  const phone = mount(390);
  phone.fire(phone.light, 'pointerdown', 100, 0);
  assert.equal(phone.sheet.classList.contains('is-sheet-dragging'), false);
  const desktop = mount(1280);
  desktop.fire(desktop.title, 'pointerdown', 100, 0);
  assert.equal(desktop.sheet.classList.contains('is-sheet-dragging'), false);
});

test('an interrupted swipe releases the sheet without dismissing it', () => {
  const h = mount(390);
  h.fire(h.title, 'pointerdown', 100, 0);
  h.fire(h.head, 'pointermove', 240, 100);
  h.fire(h.head, 'lostpointercapture', 240, 110);
  h.fire(h.head, 'pointerup', 240, 120);
  assert.equal(h.closed(), 0);
  assert.equal(h.sheet.classList.contains('is-sheet-dragging'), false);
  assert.equal(h.sheet.style.getPropertyValue('--dev-sheet-drag'), '');
});

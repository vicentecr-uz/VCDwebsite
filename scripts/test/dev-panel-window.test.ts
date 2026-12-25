import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { createDevPanelWindow } from '../../src/lib/devPanelWindow';
import { installDom } from './lib/globals';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

function setup(docked: { value: boolean }) {
  const win = new Window({ url: 'http://localhost/' });
  Object.defineProperties(win, { innerWidth: { value: 1000 }, innerHeight: { value: 800 } });
  win.document.body.innerHTML = '<section class="dev-overlay"><header data-drag-handle></header><div data-overlay-body></div></section>';
  const panel = win.document.querySelector('section') as unknown as HTMLElement;
  const handle = panel.querySelector('header') as HTMLElement;
  const px = (value: string) => Number.parseFloat(value) || 0;
  Object.defineProperties(panel, { offsetWidth: { get: () => 200 }, offsetHeight: { get: () => 160 } });
  panel.getBoundingClientRect = () => {
    const [x, y] = panel.style.translate && panel.style.translate !== 'none' ? panel.style.translate.split(' ').map(px) : [0, 0];
    const left = px(panel.style.left) + x;
    const top = px(panel.style.top) + y;
    return { left, top, width: 200, height: 160, right: left + 200, bottom: top + 160, x: left, y: top, toJSON() {} } as DOMRect;
  };
  handle.setPointerCapture = () => {};
  handle.hasPointerCapture = () => false;
  const frames: FrameRequestCallback[] = [];
  cleanups.push(installDom(win, { requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback), cancelAnimationFrame: () => {} }));
  const panelWindow = createDevPanelWindow(panel, { storageKey: 'test', docked: () => docked.value });
  cleanups.push(() => panelWindow.destroy());
  const pointer = (type: string, x: number, y: number) => handle.dispatchEvent(new win.PointerEvent(type, { pointerId: 1, button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true }) as unknown as Event);
  const step = () => frames.splice(0).forEach((callback) => callback(0));
  const drag = (from: [number, number], to: [number, number]) => {
    pointer('pointerdown', ...from);
    pointer('pointermove', ...to);
    step();
    pointer('pointerup', ...to);
  };
  return { win, panel, panelWindow, drag, pointer, step };
}

test('drags, keeps the panel in the window and remembers where it was left', () => {
  const docked = { value: false };
  const { win, panel, panelWindow, drag } = setup(docked);
  drag([10, 10], [310, 250]);
  assert.equal(panel.getBoundingClientRect().left, 300);
  assert.deepEqual(JSON.parse(win.localStorage.getItem('test:position')!), { x: 0.3, y: 0.3 });
  drag([300, 240], [2000, 2000]);
  panelWindow.keepInWindow();
  assert.equal(panel.getBoundingClientRect().left, 800);
  assert.equal(panel.getBoundingClientRect().top, 640);
});

test('a docked panel ignores drags, drops its inline position and returns to the stored one when undocked', () => {
  const docked = { value: false };
  const { win, panel, panelWindow, drag } = setup(docked);
  drag([10, 10], [310, 250]);
  docked.value = true;
  panelWindow.onViewportResize();
  assert.equal(panel.style.left, '');
  assert.equal(panel.style.top, '');
  drag([10, 10], [500, 500]);
  assert.equal(panel.classList.contains('is-dragging'), false);
  assert.equal(panel.style.left, '');
  assert.deepEqual(JSON.parse(win.localStorage.getItem('test:position')!), { x: 0.3, y: 0.3 });
  docked.value = false;
  panelWindow.onViewportResize();
  assert.equal(panel.getBoundingClientRect().left, 300);
  assert.equal(panel.getBoundingClientRect().top, 240);
});

test('remembers the minimised state under the storage key', () => {
  const { win, panelWindow } = setup({ value: false });
  assert.equal(panelWindow.readMinimized(true), true);
  panelWindow.saveMinimized(false);
  assert.equal(win.localStorage.getItem('test:minimized'), 'false');
  assert.equal(panelWindow.readMinimized(true), false);
});

test('docking mid-drag drops the drag without saving it', () => {
  const docked = { value: false };
  const { win, panel, panelWindow, drag, pointer, step } = setup(docked);
  drag([10, 10], [310, 250]);
  pointer('pointerdown', 300, 240);
  pointer('pointermove', 500, 500);
  docked.value = true;
  panelWindow.onViewportResize();
  step();
  assert.equal(panel.style.translate, '');
  pointer('pointerup', 500, 500);
  assert.equal(panel.classList.contains('is-dragging'), false);
  assert.equal(panel.style.translate, '');
  assert.equal(panel.style.left, '');
  assert.deepEqual(JSON.parse(win.localStorage.getItem('test:position')!), { x: 0.3, y: 0.3 });
});

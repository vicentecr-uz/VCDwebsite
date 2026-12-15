import assert from 'node:assert/strict';
import { test, afterEach } from 'bun:test';
import { GAP_INTENT_DELAY } from '../../src/lib/gapSpacingControl';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';

afterEach(unmountTextEditors);

const block = (index: number) => `<section data-dev-spacing-document="demo" data-dev-spacing-path='["sections",${index},"spacing"]'><p>Block ${index}</p></section>`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function createHarness() {
  const h = await mountTextEditor(`<main data-dev-project-drop-zone data-page-document="demo">${[0, 1, 2, 3].map(block).join('')}</main>`);
  const controls = [...h.document.querySelectorAll<HTMLElement>('.dev-gap-toolbar')].filter((control) => control.dataset.pageTop !== 'true');
  assert.ok(controls.length >= 2, 'the editor mounts a gap toolbar per mid-page gap');
  const [first, second] = controls.slice(0, 2).map((control, index) => {
    const left = index === 0 ? 100 : 300;
    const pill = control.querySelector<HTMLElement>('.dev-gap-toolbar__pill')!;
    pill.getBoundingClientRect = () => ({ left, right: left + 20, top: 0, bottom: 20, width: 20, height: 20, x: left, y: 0, toJSON() {} }) as DOMRect;
    return { control };
  });
  const move = (clientX: number, clientY: number, timeStamp: number, buttons = 0) => {
    const event = new h.dom.PointerEvent('pointermove', { clientX, clientY, buttons, bubbles: true });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    h.document.dispatchEvent(event);
  };
  const drawingControl = () => {
    const control = h.document.createElement('div');
    control.className = 'site-draw-controls';
    control.getBoundingClientRect = () => ({ left: 100, right: 120, top: 0, bottom: 20, width: 20, height: 20, x: 100, y: 0, toJSON() {} }) as DOMRect;
    h.document.body.append(control);
    return control;
  };
  const near = (state: { control: HTMLElement }, kind = 'is-near-spacing') => state.control.classList.contains(kind);
  return { ...h, first, second, move, drawingControl, near };
}

test('Drawings owns overlapping gap geometry and cancels pending or visible gap reveals', async () => {
  const h = await createHarness();
  h.move(105, 10, 100);
  const drawing = h.drawingControl();
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  drawing.remove();
  h.move(105, 10, 300);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), true);
  h.drawingControl();
  h.move(105, 10, 500);
  assert.equal(h.near(h.first), false);
});

for (const mode of ['menu', 'drawing'] as const) {
  test(`site draw mode "${mode}" suppresses every gap until it returns to idle`, async () => {
    const h = await createHarness();
    h.document.documentElement.setAttribute('data-site-draw-mode', mode);
    h.move(305, 10, 100);
    await sleep(GAP_INTENT_DELAY + 10);
    assert.equal(h.near(h.second), false);
    h.document.documentElement.setAttribute('data-site-draw-mode', 'idle');
    h.move(305, 10, 300);
    await sleep(GAP_INTENT_DELAY + 10);
    assert.equal(h.near(h.second), true);
  });
}

test('hidden gap waits for settled intent, then retains within 24px', async () => {
  const h = await createHarness();
  h.move(105, 10, 100);
  assert.equal(h.near(h.first), false);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), true);
  h.move(143, 10, 200);
  assert.equal(h.near(h.first), true);
  h.move(145, 10, 300);
  assert.equal(h.near(h.first), false);
});

test('boundary exits and target changes cancel the pending winner', async () => {
  const h = await createHarness();
  h.move(105, 10, 0);
  h.move(130, 10, 20);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  h.move(105, 10, 200);
  h.move(306, 10, 300);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  assert.equal(h.near(h.second), true);
});

test('fast travel resets intent, held buttons cancel it, and synthetic sync keeps the delay', async () => {
  const fast = await createHarness();
  fast.move(105, 10, 100);
  await sleep(100);
  fast.move(112, 10, 101);
  await sleep(40);
  assert.equal(fast.near(fast.first), false);
  await sleep(GAP_INTENT_DELAY);
  assert.equal(fast.near(fast.first), true);

  const held = await createHarness();
  held.move(105, 10, 0);
  held.move(105, 10, 20, 1);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(held.near(held.first), false);

  const synthetic = await createHarness();
  synthetic.move(105, 10, 0);
  synthetic.document.dispatchEvent(new synthetic.win.CustomEvent('dev:sync-gap-proximity', { detail: { clientX: 105, clientY: 10 } }));
  await sleep(GAP_INTENT_DELAY - 40);
  assert.equal(synthetic.near(synthetic.first), false);
  await sleep(60);
  assert.equal(synthetic.near(synthetic.first), true);
});

test('suppression cancels pending intent and allows a later real move to re-arm', async () => {
  const h = await createHarness();
  h.move(105, 10, 0);
  h.document.documentElement.classList.add('is-dev-tuner-open');
  h.document.dispatchEvent(new h.dom.CustomEvent('dev:sync-gap-proximity', { detail: { clientX: 105, clientY: 10 } }));
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  h.document.documentElement.classList.remove('is-dev-tuner-open');
  h.move(105, 10, 200);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), true);
});

test('disabled mode, abort, and keyboard or menu pins prevent accidental reveal', async () => {
  const disabled = await createHarness();
  disabled.document.documentElement.classList.remove('is-dev-mode');
  disabled.move(105, 10, 0);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(disabled.near(disabled.first), false);

  const aborted = await createHarness();
  aborted.move(105, 10, 0);
  aborted.unmount();
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(aborted.near(aborted.first), false);

  const pinned = await createHarness();
  pinned.first.control.querySelector<HTMLButtonElement>('[data-gap-add], .dev-gap-toolbar__add, button')!.focus();
  pinned.move(105, 10, 0);
  assert.equal(pinned.near(pinned.first, 'is-near-add'), true);

  const openMenu = await createHarness();
  openMenu.first.control.classList.add('is-menu-open');
  openMenu.move(306, 10, 0);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(openMenu.near(openMenu.first, 'is-menu-open'), true);
  assert.equal(openMenu.near(openMenu.first, 'is-near-add'), true);
});

test('wheel cancellation clears pending reveal intent', async () => {
  const h = await createHarness();
  h.move(105, 10, 0);
  h.document.dispatchEvent(new h.dom.WheelEvent('wheel', { clientX: 105, clientY: 10, bubbles: true, cancelable: true }));
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
});

test('hidden pills ignore outer edges and the closest center wins overlapping gaps', async () => {
  const h = await createHarness();
  for (const [index, state] of [h.first, h.second].entries()) {
    const pill = state.control.querySelector<HTMLElement>('.dev-gap-toolbar__pill')!;
    pill.getBoundingClientRect = () => new h.win.DOMRect(100, 20 + index * 20, 300, 44);
  }
  h.move(150, 23, 100);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  h.move(150, 53, 300);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  assert.equal(h.near(h.second), true);
  h.move(150, 42, 500);
  await sleep(GAP_INTENT_DELAY + 10);
  assert.equal(h.near(h.first), false);
  assert.equal(h.near(h.second), true);
});

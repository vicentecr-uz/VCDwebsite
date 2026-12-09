import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

test('an outsideEdit panel stays open outside Edit mode while ordinary panels are hidden', async () => {
  const window = new Window({ url: 'http://localhost/dev/skeletons' });
  const globals = {
    ...Object.fromEntries(['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'Element', 'Node', 'Event', 'CustomEvent', 'ResizeObserver', 'MutationObserver', 'localStorage', 'sessionStorage', 'navigator']
      .map((key) => [key, key === 'window' ? window : (window as any)[key]])),
    getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    fetch: async () => ({ ok: true }), setInterval: () => 0, clearInterval: () => {},
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.entries(globals).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, value }));
  try {
    window.document.body.innerHTML = `<main id="main-content"></main>
      <aside data-dev-overlay data-dev-panel-key="award-badge-size"></aside>
      <aside data-dev-overlay data-dev-panel-key="skeleton" data-dev-panel-outside-edit></aside>`;
    const { mountDevModeController } = await import('../../src/scripts/devModeController');
    mountDevModeController();
    window.document.dispatchEvent(new window.Event('astro:page-load'));
    const [ordinary, outsideEdit] = [...window.document.querySelectorAll('[data-dev-panel-key]')] as unknown as HTMLElement[];
    assert.equal(ordinary.hidden, true);
    assert.equal(outsideEdit.hidden, false);
  } finally {
    previous.forEach((descriptor, key) => (descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key)));
    await window.happyDOM.close();
  }
});

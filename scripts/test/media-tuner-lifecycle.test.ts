import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { installHistoryShortcuts, pageHistory } from '../../src/lib/devHistory';
import { mountProjectMultiImageTuners } from '../../src/scripts/projectMultiImageTuner';

const globalsFor = (window: Window) => ({
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  NodeFilter: window.NodeFilter,
  Event: window.Event,
  CustomEvent: window.CustomEvent,
  CSS: window.CSS,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});

const withWindow = async (run: (window: any) => Promise<void>) => {
  const window = new Window({ url: 'http://localhost:4322/goodhome', width: 1440, height: 900 });
  window.addEventListener('error', (event) => { throw (event as unknown as { error: unknown }).error; });
  const globals = globalsFor(window);
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.entries(globals).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }));
  try {
    await run(window);
  } finally {
    pageHistory.clear();
    previous.forEach((descriptor, key) => descriptor
      ? Object.defineProperty(globalThis, key, descriptor)
      : Reflect.deleteProperty(globalThis, key));
    await window.happyDOM.close();
  }
};

const PANEL = `<p class="dev-overlay__title">Grid</p><div data-project-multi-image-tuner>
  <button data-mi-viewport="desktop"></button><button data-mi-viewport="tablet"></button><button data-mi-viewport="mobile"></button>
  <div data-mi-layout-field><button data-mi-layout-clear hidden></button><button data-mi-layout="grid"></button><button data-mi-layout="carousel"></button></div>
  <div data-mi-group="grid"><select data-mi-columns><option value="2">2</option><option value="3">3</option></select>
    <button data-mi-gap="half"></button><button data-mi-gap="full"></button><input data-mi-match-height type="checkbox"></div>
  <div data-mi-group="carousel"><button data-mi-orientation="horizontal"></button><button data-mi-orientation="vertical"></button>
    <select data-mi-dots-placement><option value="outside">outside</option><option value="over">over</option></select>
    <select data-mi-max-vh><option value="">none</option></select>
    <select data-mi-height-mode><option value="dynamic">dynamic</option></select>
    <input data-mi-scroll-pinned type="checkbox"></div>
  <select data-mi-constrained><option value="100">100</option></select>
  <select data-mi-aspect-ratio><option value="4:3">4:3</option><option value="original">original</option></select>
  <button data-mi-order-clear hidden></button><button data-mi-add></button><div data-mi-visible></div><div data-mi-parking></div>
  <button data-mi-make-single hidden></button><button data-mi-cancel></button><button data-mi-revert></button>
  <button data-mi-save></button><p data-mi-status></p></div>`;

const ITEMS = JSON.stringify([{ id: 'a', src: '/a.jpg', alt: 'a' }, { id: 'b', src: '/b.jpg', alt: 'b' }]);

const blockFor = (kind: 'grid' | 'carousel', nestedCarousel = false) => {
  const type = kind === 'grid' ? 'imageGrid' : 'imageCarousel';
  const path = kind === 'grid' ? 0 : 1;
  const cell = nestedCarousel
    ? `<div class="project-image-grid__item" data-grid-item-id="b"><div data-multi-image class="project-image-carousel"></div></div>`
    : '';
  return `<div data-multi-image class="project-multi-image project-image-${kind}" data-dev-multi-image-type="${type}"
    data-dev-${kind}-target="${kind}" data-dev-document="projects/goodhome" data-dev-layout="{}"
    data-dev-grid-path='["sections",${path}]' data-dev-carousel-path='["sections",${path}]'
    data-dev-grid-columns='{"desktop":2,"tablet":2,"mobile":2}' data-dev-grid-items='${ITEMS}' data-dev-carousel-items='${ITEMS}'
    data-dev-grid-layouts='{}' data-dev-grid-default-aspect='${kind === 'grid' ? '4:3' : 'original'}'
    data-dev-carousel-settings='{"orientation":"horizontal"}'>
    <button class="dev-grid-edit-trigger" data-dev-edit-trigger="${kind}"></button>
    <div class="project-image-carousel__media"><div class="project-image-carousel__clip"><div class="project-image-carousel__track">
      <figure class="project-image-grid__item" data-carousel-slide data-grid-item-id="a"><div class="project-image-carousel__surface"><div class="project-image-grid__frame"></div><div class="project-image-grid__below-slot"></div></div></figure>
      ${cell}
    </div></div></div><div data-carousel-caption-slot hidden></div></div>`;
};

const mount = (window: any, kind: 'grid' | 'carousel', nestedCarousel = false) => {
  window.document.body.innerHTML = `<main id="main-content">${blockFor(kind, nestedCarousel)}
    <div data-dev-panel-key="multi-image" hidden>${PANEL}</div></main>`;
  const doc: any = window.document;
  return {
    target: doc.querySelector('[data-multi-image]'),
    tuner: doc.querySelector('[data-project-multi-image-tuner]'),
    title: doc.querySelector('.dev-overlay__title'),
  };
};

const open = (window: any, target: any) => {
  const trigger = target.querySelector(':scope > [data-dev-edit-trigger]')!;
  window.dispatchEvent(new window.CustomEvent('vcd:dev-edit-open', { detail: { trigger } }));
};

const runTunerLifecycle = async (kind: 'grid' | 'carousel') => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const pending: any[] = [];
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  let current = mount(window, kind);
  const dispose = mountProjectMultiImageTuners();
  const staleSaves: any[] = [];
  try {
    for (let page = 0; page < 3; page += 1) {
      if (page) {
        window.document.dispatchEvent(new window.Event('astro:before-swap'));
        staleSaves.push(current.tuner.querySelector('[data-mi-save]')!);
        current = mount(window, kind);
        window.document.dispatchEvent(new window.Event('astro:page-load'));
        window.document.dispatchEvent(new window.Event('astro:page-load'));
      }
      open(window, current.target);
      const { tuner, target } = current;
      if (kind === 'grid') {
        const columns = tuner.querySelector('[data-mi-columns]')!;
        columns.value = '3';
        columns.dispatchEvent(new window.Event('change', { bubbles: true }));
        expect(JSON.parse(target.dataset.devGridColumns!).desktop).toBe(3);
        const half = tuner.querySelector('[data-mi-gap="half"]')!;
        const full = tuner.querySelector('[data-mi-gap="full"]')!;
        expect(full.getAttribute('aria-pressed')).toBe('true');
        half.click();
        expect(half.getAttribute('aria-pressed')).toBe('true');
        expect(full.getAttribute('aria-pressed')).toBe('false');
        expect(target.style.getPropertyValue('--project-image-grid-gap-desktop')).toBe('calc(var(--space-unit) * 0.5)');
        expect(target.style.getPropertyValue('--project-image-grid-gap-mobile')).toBe('calc(var(--space-unit) * 0.5)');
        expect(target.style.getPropertyValue('--project-image-grid-gap-tablet')).toBe('var(--space-unit)');
      } else {
        tuner.querySelector('[data-mi-orientation="vertical"]')!.click();
        expect(JSON.parse(target.dataset.devCarouselSettings!).orientation).toBe('vertical');
      }
      tuner.querySelector('[data-mi-save]')!.click();
      expect(pending).toHaveLength(page + 1);
      const { payload, kind: pendingKind } = pending.at(-1);
      expect(pendingKind).toBe('multiImage');
      expect(payload.document).toBe('projects/goodhome');
      expect(payload.path).toEqual(['sections', kind === 'grid' ? 0 : 1]);
      if (kind === 'grid') {
        expect(payload.grid.columns.desktop).toBe(3);
        expect(payload.grid.gap).toEqual({ desktop: 'half', tablet: 'full', mobile: 'half' });
        expect(payload.carousel).toBeUndefined();
      } else {
        expect(payload.carousel.orientation).toBe('vertical');
        expect(payload.grid).toBeUndefined();
      }
      staleSaves.forEach((button) => button.click());
      expect(pending).toHaveLength(page + 1);
    }
  } finally {
    dispose?.();
  }
});

test('the multi image panel survives repeated page replacements from a grid trigger', async () => {
  await runTunerLifecycle('grid');
});

test('the multi image panel survives repeated page replacements from a carousel trigger', async () => {
  await runTunerLifecycle('carousel');
});

const hidden = (tuner: any, selector: string) => tuner.querySelector(selector)!.hidden;

test('controls follow the layout at the selected size, and values survive a round trip', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const pending: any[] = [];
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  const { target, tuner, title } = mount(window, 'grid');
  const dispose = mountProjectMultiImageTuners();
  try {
    open(window, target);
    expect(title.textContent).toBe('Grid');
    expect(hidden(tuner, '[data-mi-group="grid"]')).toBe(false);
    expect(hidden(tuner, '[data-mi-group="carousel"]')).toBe(true);
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(true);

    tuner.querySelector('[data-mi-viewport="mobile"]')!.click();
    const columns = tuner.querySelector('[data-mi-columns]')!;
    columns.value = '3';
    columns.dispatchEvent(new window.Event('change', { bubbles: true }));
    tuner.querySelector('[data-mi-layout="carousel"]')!.click();
    expect(hidden(tuner, '[data-mi-group="grid"]')).toBe(true);
    expect(hidden(tuner, '[data-mi-group="carousel"]')).toBe(false);
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(false);
    expect(tuner.querySelector('[data-mi-layout="carousel"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(target.dataset.multiImageLayout!)).toEqual({ desktop: 'grid', tablet: 'grid', mobile: 'carousel' });
    expect(target.classList.contains('project-image-grid')).toBe(true);

    tuner.querySelector('[data-mi-viewport="tablet"]')!.click();
    expect(hidden(tuner, '[data-mi-group="grid"]')).toBe(false);
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(true);

    tuner.querySelector('[data-mi-viewport="mobile"]')!.click();
    tuner.querySelector('[data-mi-layout="grid"]')!.click();
    expect(columns.value).toBe('3');
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(false);

    tuner.querySelector('[data-mi-layout="carousel"]')!.click();
    tuner.querySelector('[data-mi-save]')!.click();
    const { payload } = pending.at(-1);
    expect(payload.layout).toEqual({ mobile: 'carousel' });
    expect(payload.grid.columns).toEqual({ desktop: 2, tablet: 2, mobile: 3 });
    expect(payload.carousel.orientation).toBe('horizontal');
  } finally {
    dispose?.();
  }
}));

test('a set size stays set when it equals what it would inherit, until it is cleared', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const pending: any[] = [];
  const removed: string[] = [];
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  window.addEventListener('vcd:dev-pending-remove', (event: any) => removed.push(event.detail.id));
  const { target, tuner } = mount(window, 'grid');
  const dispose = mountProjectMultiImageTuners();
  try {
    open(window, target);
    tuner.querySelector('[data-mi-viewport="tablet"]')!.click();
    tuner.querySelector('[data-mi-layout="grid"]')!.click();
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(false);
    tuner.querySelector('[data-mi-save]')!.click();
    expect(pending.at(-1).payload.layout).toEqual({ tablet: 'grid' });

    open(window, target);
    tuner.querySelector('[data-mi-viewport="tablet"]')!.click();
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(false);
    tuner.querySelector('[data-mi-layout-clear]')!.click();
    expect(hidden(tuner, '[data-mi-layout-clear]')).toBe(true);
    tuner.querySelector('[data-mi-save]')!.click();
    expect(removed).toEqual([pending.at(-1).id]);
    expect(target.dataset.devLayout).toBe('{}');
  } finally {
    dispose?.();
  }
}));

test('a grid holding a carousel refuses Carousel with a toast and keeps its layout', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const toasts: string[] = [];
  window.addEventListener('vcd:edit-toast', (event: any) => toasts.push(event.detail.message));
  const { target, tuner } = mount(window, 'grid', true);
  const dispose = mountProjectMultiImageTuners();
  try {
    open(window, target);
    tuner.querySelector('[data-mi-layout="carousel"]')!.click();
    expect(toasts).toEqual(['This grid contains a carousel']);
    expect(target.dataset.devLayout).toBe('{}');
    expect(tuner.querySelector('[data-mi-layout="grid"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(hidden(tuner, '[data-mi-group="grid"]')).toBe(false);
  } finally {
    dispose?.();
  }
}));

test('a nested carousel panel has no Layout control', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  window.document.body.innerHTML = `<main><div data-multi-image class="project-image-grid"><div class="project-image-carousel__media"><div class="project-image-carousel__clip"><div class="project-image-carousel__track"><div class="project-image-grid__item">
    <div data-multi-image class="project-multi-image project-image-carousel" data-dev-multi-image-type="imageCarousel" data-dev-carousel-target="carousel"
      data-dev-document="projects/goodhome" data-dev-carousel-path='["sections",0,"items",1]' data-dev-carousel-items='${ITEMS}' data-dev-carousel-settings='{"orientation":"horizontal"}'>
      <button class="dev-grid-edit-trigger" data-dev-edit-trigger="carousel"></button></div>
    </div></div></div></div></div><div data-dev-panel-key="multi-image" hidden>${PANEL}</div></main>`;
  const dispose = mountProjectMultiImageTuners();
  try {
    const nested = window.document.querySelector('[data-dev-multi-image-type="imageCarousel"]')!;
    open(window, nested);
    const tuner = window.document.querySelector('[data-project-multi-image-tuner]')!;
    expect(hidden(tuner, '[data-mi-layout-field]')).toBe(true);
    expect(hidden(tuner, '[data-mi-group="carousel"]')).toBe(false);
    expect(window.document.querySelector('.dev-overlay__title')!.textContent).toBe('Carousel');
  } finally {
    dispose?.();
  }
}));

const layoutRuntime = '../../src/scripts/multiImageLayout.js?with-window';
const installLayoutRuntime = () => import(layoutRuntime);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a removed image comes back in place from the toast Undo or Cmd-Z, and Cmd-Shift-Z removes it again', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const toasts: any[] = [];
  const pending: any[] = [];
  const removed: string[] = [];
  window.addEventListener('vcd:edit-toast', (event: any) => toasts.push(event.detail));
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  window.addEventListener('vcd:dev-pending-remove', (event: any) => removed.push(event.detail.id));
  const { target, tuner } = mount(window, 'grid');
  const first = target.querySelector('[data-grid-item-id="a"]')!;
  const second = first.cloneNode(true);
  second.dataset.gridItemId = 'b';
  first.after(second);
  tuner.closest('[data-dev-panel-key]')!.hidden = false;
  const items = target.dataset.devGridItems;
  const abort = new AbortController();
  installHistoryShortcuts(abort.signal);
  const dispose = mountProjectMultiImageTuners();
  const ids = () => [...target.querySelectorAll('[data-grid-item-id]')].map((node: any) => node.dataset.gridItemId);
  const board = () => [...tuner.querySelectorAll('[data-mi-visible] [data-mi-item-id]')].map((node: any) => node.dataset.miItemId);
  const removeFirst = () => tuner.querySelector('[data-mi-item-id="a"] .project-multi-image-tuner__remove')!.click();
  const press = async (shiftKey = false) => {
    tuner.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    tuner.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey, bubbles: true, cancelable: true }));
    await settle();
  };
  try {
    open(window, target);
    removeFirst();
    expect(ids()).toEqual(['b']);
    expect(board()).toEqual(['b']);
    const toast = toasts.at(-1);
    expect([toast.message, toast.action.label, toast.isRelevant()]).toEqual(['Image removed', 'Undo', true]);
    expect(pending.at(-1)).toMatchObject({ kind: 'media-remove', payload: { action: 'removeMediaItem', itemId: 'a' } });

    await toast.action.run();
    expect(ids()).toEqual(['a', 'b']);
    expect(board()).toEqual(['a', 'b']);
    expect(target.dataset.devGridItems).toBe(items);
    expect(removed).toContain(pending.at(-1).id);
    expect(toast.isRelevant()).toBe(false);

    removeFirst();
    await press();
    expect(ids()).toEqual(['a', 'b']);
    await press(true);
    expect(ids()).toEqual(['b']);
    expect(pending.at(-1)).toMatchObject({ kind: 'media-remove', payload: { itemId: 'a' } });
    await press();
    expect(ids()).toEqual(['a', 'b']);
    expect(board()).toEqual(['a', 'b']);
  } finally {
    abort.abort();
    dispose?.();
  }
}));

test('a picked-up image moves with the arrow keys, parks below the last row, drops as one undoable edit and Escape puts it back', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const { target, tuner } = mount(window, 'grid');
  tuner.closest('[data-dev-panel-key]')!.hidden = false;
  const abort = new AbortController();
  installHistoryShortcuts(abort.signal);
  const dispose = mountProjectMultiImageTuners();
  const ids = (zone: string) => [...tuner.querySelectorAll(`[data-mi-${zone}] [data-mi-item-id]`)].map((node: any) => node.dataset.miItemId);
  const key = (id: string, name: string) => tuner.querySelector(`[data-mi-item-id="${id}"] .project-multi-image-tuner__handle`)!
    .dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const undo = async () => {
    tuner.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    tuner.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }));
    await settle();
  };
  try {
    open(window, target);
    expect(ids('visible')).toEqual(['a', 'b']);

    key('a', ' ');
    key('a', 'ArrowRight');
    expect(ids('visible')).toEqual(['b', 'a']);
    key('a', 'Escape');
    expect(ids('visible')).toEqual(['a', 'b']);

    key('a', 'Enter');
    key('a', 'ArrowRight');
    key('a', ' ');
    expect(ids('visible')).toEqual(['b', 'a']);
    expect(JSON.parse(target.dataset.devGridLayouts).desktop.visible).toEqual(['b', 'a']);

    key('a', ' ');
    expect(tuner.querySelector('[data-mi-parking].is-drop-available')).not.toBeNull();
    key('a', 'ArrowDown');
    expect(tuner.querySelector('[data-mi-parking].is-drop-target')).not.toBeNull();
    key('a', ' ');
    expect([ids('visible'), ids('parking')]).toEqual([['b'], ['a']]);
    expect(tuner.querySelector('.is-drop-available, .is-drop-target')).toBeNull();

    key('a', ' ');
    expect(tuner.querySelector('[data-mi-visible].is-drop-available')).not.toBeNull();
    key('a', 'Escape');
    expect(tuner.querySelector('.is-drop-available, .is-drop-target')).toBeNull();

    await undo();
    expect([ids('visible'), ids('parking')]).toEqual([['b', 'a'], []]);
    await undo();
    expect(ids('visible')).toEqual(['a', 'b']);
  } finally {
    abort.abort();
    dispose?.();
  }
}));

test('Hide parks an image, Show returns it to the end of Visible, both undo, and the last carousel image cannot be hidden', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const { target, tuner } = mount(window, 'carousel');
  tuner.closest('[data-dev-panel-key]')!.hidden = false;
  const abort = new AbortController();
  installHistoryShortcuts(abort.signal);
  const dispose = mountProjectMultiImageTuners();
  const ids = (zone: string) => [...tuner.querySelectorAll(`[data-mi-${zone}] [data-mi-item-id]`)].map((node: any) => node.dataset.miItemId);
  const toggle = (id: string) => tuner.querySelector(`[data-mi-item-id="${id}"] [data-mi-toggle]`)!;
  const undo = async () => {
    tuner.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
    tuner.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }));
    await settle();
  };
  try {
    open(window, target);
    expect(ids('visible')).toEqual(['a', 'b']);
    expect([toggle('a').getAttribute('aria-label'), toggle('a').disabled]).toEqual(['Hide a', false]);

    toggle('a').click();
    expect([ids('visible'), ids('parking')]).toEqual([['b'], ['a']]);
    expect(toggle('a').getAttribute('aria-label')).toBe('Show a');
    expect(toggle('b').disabled).toBe(true);
    toggle('b').click();
    expect(ids('visible')).toEqual(['b']);

    toggle('a').click();
    expect([ids('visible'), ids('parking')]).toEqual([['b', 'a'], []]);
    expect([toggle('a').getAttribute('aria-label'), toggle('b').disabled]).toEqual(['Hide a', false]);

    await undo();
    expect([ids('visible'), ids('parking')]).toEqual([['b'], ['a']]);
    await undo();
    expect([ids('visible'), ids('parking')]).toEqual([['a', 'b'], []]);
  } finally {
    abort.abort();
    dispose?.();
  }
}));

test('touch can scroll the visible carousel row while the grip still starts a drag', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const { target, tuner } = mount(window, 'carousel');
  tuner.closest('[data-dev-panel-key]')!.hidden = false;
  const captures: number[] = [];
  tuner.setPointerCapture = (id: number) => captures.push(id);
  const dispose = mountProjectMultiImageTuners();
  const press = (element: Element, pointerType: string) => element.dispatchEvent(
    new window.PointerEvent('pointerdown', { bubbles: true, button: 0, isPrimary: true, pointerType, pointerId: 1 }),
  );
  const cancel = () => tuner.dispatchEvent(new window.PointerEvent('pointercancel', { pointerId: 1 }));
  try {
    open(window, target);
    const thumbnail = tuner.querySelector('[data-mi-visible] [data-mi-item-id="a"] .project-multi-image-tuner__handle')!;
    const grip = thumbnail.querySelector('.project-multi-image-tuner__grip')!;
    press(thumbnail, 'touch');
    expect(captures).toEqual([]);
    press(grip, 'touch');
    expect(captures).toEqual([1]);
    cancel();
    press(thumbnail, 'mouse');
    expect(captures).toEqual([1, 1]);
    cancel();
  } finally {
    dispose?.();
  }
}));

test('a thumbnail action cancels a keyboard move before changing the draft', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const { target, tuner } = mount(window, 'grid');
  tuner.closest('[data-dev-panel-key]')!.hidden = false;
  const dispose = mountProjectMultiImageTuners();
  const handle = () => tuner.querySelector('[data-mi-item-id="a"] .project-multi-image-tuner__handle')!;
  const key = (name: string) => handle().dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  try {
    open(window, target);
    key(' ');
    key('ArrowDown');
    const toggle = tuner.querySelector('[data-mi-parking] [data-mi-item-id="a"] [data-mi-toggle]')!;
    expect(toggle.getAttribute('aria-label')).toBe('Hide a');
    toggle.click();
    expect(JSON.parse(target.dataset.devGridLayouts).desktop.visible).toEqual(['b']);
    expect(tuner.querySelector('[data-mi-parking] [data-mi-item-id="a"]')).not.toBeNull();
    expect(tuner.querySelector('.is-grabbed, .is-drop-available, .is-drop-target')).toBeNull();
  } finally {
    dispose?.();
  }
}));

test('crossing a breakpoint with the panel open shows that size from the draft, and a preview animation leaves the panel size alone', async () => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  await installLayoutRuntime();
  expect(window.vcdMultiImageLayout).toBeDefined();
  const { target, tuner, title } = mount(window, 'grid');
  target.dataset.devLayout = '{"mobile":"carousel"}';
  const dispose = mountProjectMultiImageTuners();
  const resize = (width: number) => window.happyDOM.setViewport({ width, height: 900 });
  const shown = () => [
    target.classList.contains('project-image-grid') ? 'grid' : 'carousel',
    tuner.querySelector('[data-mi-viewport][aria-pressed="true"]')!.dataset.miViewport,
    title.dataset.miTitle ?? title.textContent,
    hidden(tuner, '[data-mi-group="grid"]') ? 'carousel controls' : 'grid controls',
  ];
  try {
    open(window, target);
    expect(shown()).toEqual(['grid', 'desktop', 'Grid', 'grid controls']);
    resize(390);
    expect(shown()).toEqual(['carousel', 'mobile', 'Carousel', 'carousel controls']);
    resize(900);
    expect(shown()).toEqual(['grid', 'tablet', 'Grid', 'grid controls']);

    resize(1440);
    tuner.querySelector('[data-mi-viewport="mobile"]')!.click();
    tuner.querySelector('[data-mi-layout="grid"]')!.click();
    resize(390);
    expect(shown()).toEqual(['grid', 'mobile', 'Grid', 'grid controls']);
    tuner.querySelector('[data-mi-layout="carousel"]')!.click();

    resize(1440);
    tuner.querySelector('[data-mi-viewport="mobile"]')!.click();
    window.document.documentElement.setAttribute('data-viewport-flux', '');
    resize(900);
    expect(shown()).toEqual(['grid', 'mobile', 'Carousel', 'carousel controls']);
    resize(390);
    expect(shown()).toEqual(['carousel', 'mobile', 'Carousel', 'carousel controls']);
    window.document.documentElement.removeAttribute('data-viewport-flux');

    tuner.querySelector('[data-mi-cancel]')!.click();
    window.dispatchEvent(new window.CustomEvent('vcd:dev-edit-close', { detail: { panel: tuner.closest('[data-dev-panel-key]') } }));
    expect(target.classList.contains('project-image-carousel')).toBe(true);
    resize(1440);
    expect(target.classList.contains('project-image-carousel')).toBe(true);
    expect(target.dataset.carouselTunerPreview).toBeUndefined();
  } finally {
    dispose?.();
  }
}));

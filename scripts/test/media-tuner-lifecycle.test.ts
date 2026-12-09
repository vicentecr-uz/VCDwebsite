import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { pageHistory } from '../../src/lib/devHistory';
import { mountProjectImageGridTuners } from '../../src/scripts/projectImageGridTuner';
import { mountProjectImageCarouselTuners } from '../../src/scripts/projectImageCarouselTuner';

const globalsFor = (window: Window) => ({
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  NodeFilter: window.NodeFilter,
  Event: window.Event,
  CustomEvent: window.CustomEvent,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});

const withWindow = async (run: (window: Window) => Promise<void>) => {
  const window = new Window({ url: 'http://localhost:4322/goodhome' });
  window.addEventListener('error', event => { throw event.error; });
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

const mount = (window: Window, kind: 'grid' | 'carousel') => {
  const targetAttr = kind === 'grid' ? 'data-dev-grid-target' : 'data-dev-carousel-target';
  const panelKey = kind;
  const targetData = kind === 'grid'
    ? `data-dev-grid-columns='{"desktop":2,"tablet":2,"mobile":2}' data-dev-grid-items='[]' data-dev-grid-layouts='{}' data-dev-grid-default-aspect='4:3' data-dev-document='projects/goodhome' data-dev-grid-path='["sections",0]'`
    : `data-dev-carousel-items='[]' data-dev-carousel-settings='{"orientation":"horizontal","visible":[]}' data-dev-document='projects/goodhome' data-dev-carousel-path='["sections",1]'`;
  const controls = kind === 'grid'
    ? `<select data-grid-columns><option value="2">2</option><option value="3">3</option></select>
      <button data-grid-gap="half"></button><button data-grid-gap="full"></button>
      <select data-grid-constrained><option value="100">100</option></select>
      <select data-grid-aspect-ratio><option value="4:3">4:3</option></select>
      <input data-grid-match-height type="checkbox">
      <div data-grid-visible></div><div data-grid-parking><span data-grid-parking-hint></span></div>
      <p data-grid-inherit></p><button data-grid-viewport="desktop"></button>
      <button data-grid-viewport="tablet"></button><button data-grid-viewport="mobile"></button>
      <button data-grid-cancel></button><button data-grid-revert></button>
      <button data-grid-clear-override></button><button data-grid-save></button><p data-grid-status></p>`
    : `<button data-carousel-orientation="horizontal"></button><button data-carousel-orientation="vertical"></button>
      <button data-carousel-viewport="desktop"></button><button data-carousel-viewport="tablet"></button><button data-carousel-viewport="mobile"></button>
      <p data-carousel-inherit></p><select data-carousel-constrained><option value="100">100</option></select>
      <select data-carousel-height-mode><option value="dynamic">dynamic</option></select>
      <select data-carousel-max-vh><option value="">none</option></select>
      <input data-carousel-scroll-pinned type="checkbox"><select data-carousel-dots-placement><option value="outside">outside</option></select>
      <div data-carousel-visible></div><div data-carousel-parking><span data-carousel-parking-hint></span></div>
      <button data-carousel-clear-override></button><button data-carousel-cancel></button><button data-carousel-revert></button>
      <button data-carousel-save></button><p data-carousel-status></p>`;
  window.document.body.innerHTML = `<main id="main-content"><div ${targetAttr} ${targetData}><button data-dev-edit-trigger="${kind}"></button></div>
    <div data-dev-panel-key="${panelKey}" hidden><div data-project-image-${kind}-tuner>${controls}</div></div></main>`;
  return {
    target: window.document.querySelector<HTMLElement>(`[${targetAttr}]`)!,
    tuner: window.document.querySelector<HTMLElement>(`[data-project-image-${kind}-tuner]`)!,
  };
};

const runTunerLifecycle = async (kind: 'grid' | 'carousel', mountTuners: () => () => void) => withWindow(async (window) => {
  window.document.documentElement.classList.add('is-dev-mode');
  const pending: any[] = [];
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  let current = mount(window, kind);
  const dispose = mountTuners();
  const staleSaves: HTMLButtonElement[] = [];
  try {
    for (let page = 0; page < 3; page += 1) {
      if (page) {
        window.document.dispatchEvent(new window.Event('astro:before-swap'));
        staleSaves.push(current.tuner.querySelector<HTMLButtonElement>(`[data-${kind}-save]`)!);
        current = mount(window, kind);
        window.document.dispatchEvent(new window.Event('astro:page-load'));
        window.document.dispatchEvent(new window.Event('astro:page-load'));
      }
      const trigger = current.target.querySelector<HTMLButtonElement>('[data-dev-edit-trigger]')!;
      window.dispatchEvent(new window.CustomEvent('vcd:dev-edit-open', { detail: { trigger } }));
      if (kind === 'grid') {
        const columns = current.tuner.querySelector<HTMLSelectElement>('[data-grid-columns]')!;
        columns.value = '3';
        columns.dispatchEvent(new window.Event('change', { bubbles: true }));
        expect(JSON.parse(current.target.dataset.devGridColumns!).desktop).toBe(3);
        const { tuner, target }: { tuner: any; target: any } = current;
        const half = tuner.querySelector('[data-grid-gap="half"]');
        const full = tuner.querySelector('[data-grid-gap="full"]');
        expect(full.getAttribute('aria-pressed')).toBe('true');
        half.click();
        expect(half.getAttribute('aria-pressed')).toBe('true');
        expect(full.getAttribute('aria-pressed')).toBe('false');
        expect(target.style.getPropertyValue('--project-image-grid-gap-desktop')).toBe('calc(var(--space-unit) * 0.5)');
        expect(target.style.getPropertyValue('--project-image-grid-gap-mobile')).toBe('calc(var(--space-unit) * 0.5)');
        expect(target.style.getPropertyValue('--project-image-grid-gap-tablet')).toBe('var(--space-unit)');
      } else {
        current.tuner.querySelector<HTMLButtonElement>('[data-carousel-orientation="vertical"]')!.click();
        expect(JSON.parse(current.target.dataset.devCarouselSettings!).orientation).toBe('vertical');
      }
      current.tuner.querySelector<HTMLButtonElement>(`[data-${kind}-save]`)!.click();
      expect(pending).toHaveLength(page + 1);
      expect(pending.at(-1).payload.document).toBe('projects/goodhome');
      expect(pending.at(-1).payload.path).toEqual(['sections', kind === 'grid' ? 0 : 1]);
      if (kind === 'grid') {
        expect(pending.at(-1).payload.columns.desktop).toBe(3);
        expect(pending.at(-1).payload.gap).toEqual({ desktop: 'half', tablet: 'full', mobile: 'half' });
      }
      else expect(pending.at(-1).payload.orientation).toBe('vertical');
      staleSaves.forEach((button) => button.click());
      expect(pending).toHaveLength(page + 1);
    }
  } finally {
    dispose?.();
  }
});

test('grid tuner survives repeated page replacements and detaches old Save handlers', async () => {
  await runTunerLifecycle('grid', mountProjectImageGridTuners);
});

test('carousel tuner survives repeated page replacements and detaches old Save handlers', async () => {
  await runTunerLifecycle('carousel', mountProjectImageCarouselTuners);
});

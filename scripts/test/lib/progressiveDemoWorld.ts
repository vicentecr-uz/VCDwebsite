import { installGlobals } from './globals';

export class CanvasContext {
  operations: string[] = [];
  private composite = 'source-over';
  get globalCompositeOperation() { return this.composite; }
  set globalCompositeOperation(value: string) { this.composite = value; this.operations.push(value); }
  transform = [1, 0, 0, 1, 0, 0];
  draws: Array<{ image: FakeElement; transform: number[]; args: number[] }> = [];
  stack: number[][] = [];
  gradients: number[][] = [];
  resetTransform() { this.transform = [1, 0, 0, 1, 0, 0]; }
  setTransform(...values: number[]) { this.transform = values; }
  save() { this.stack.push([...this.transform]); }
  restore() { this.transform = this.stack.pop()!; }
  clearRect() {} fillRect() {} fill() {} fillText() {} beginPath() {} roundRect() {} clip() {}
  createLinearGradient(...coordinates: number[]) { this.gradients.push(coordinates); return { addColorStop() {} }; }
  drawImage(image: FakeElement, ...args: number[]) { this.draws.push({ image, args, transform: [...this.transform] }); }
}

export class FakeElement extends EventTarget {
  style = { setProperty(name: string, value: string) { Object.assign(this, { [name]: value }); } } as Record<string, string> & { setProperty(name: string, value: string): void };
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  nodes: Record<string, FakeElement> = {};
  captures = new Set<number>();
  clientWidth = 800;
  clientHeight = 576;
  classList = { add() {}, remove() {} };
  animations: { playState: string }[] = [];
  getAnimations() { return this.animations; }
  width = 300;
  height = 150;
  complete = false;
  naturalWidth = 4032;
  src = 'thumb.jpg';
  removed = 0;
  hidden = false;
  textContent = '';
  rect = { left: 0, top: 0, right: 800, bottom: 576, width: 800, height: 576 };
  content?: { cloneNode(): { querySelector(): FakeElement } };
  insertAdjacentElement?: (position: string, image: FakeElement) => FakeElement;
  querySelector(selector: string) { return this.nodes[selector]; }
  querySelectorAll(_selector: string) { return []; }
  append(..._nodes: FakeElement[]) {}
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  removeAttribute(_name: string) {}
  getAttribute(_name: string): string | null { return null; }
  click() { this.dispatchEvent(new Event('click')); }
  remove() { this.removed++; }
  toggleAttribute(_name: string, _value: boolean) {}
  getBoundingClientRect() { return this.rect; }
  context = new CanvasContext();
  getContext() { return this.context; }
  setPointerCapture(id: number) { this.captures.add(id); }
  hasPointerCapture(id: number) { return this.captures.has(id); }
  releasePointerCapture(id: number) { this.captures.delete(id); }
  decode() { return new Promise(() => {}); }
}

export type UpgradeAttempt = { image: FakeElement; onError: () => void; destroyed: boolean; bind(): void; open(): void; destroy(): void };

const world = {
  time: 0,
  glassStarts: [] as Array<{ destroyed: boolean; finish(): void }>,
  revealFeather: '22%',
  revealPosition: '122%',
  upgradeAttempts: [] as UpgradeAttempt[],
  activeImage: undefined as FakeElement | undefined,
};

export function mockDemoCollaborators(mockModule: (path: string, factory: () => object) => void) {
  mockModule('@ybouane/liquidglass', () => ({ LiquidGlass: {
    init: () => new Promise(resolve => {
      const instance = {
        destroyed: false,
        finish() { resolve(instance); },
        markChanged() {},
        destroy() { this.destroyed = true; },
      };
      world.glassStarts.push(instance);
    }),
  } }));
  mockModule(new URL('../../../src/lib/imagePreviewUpgrade.ts', import.meta.url).pathname, () => ({
    createImagePreviewUpgrade: ({ onError }: { onError: () => void }) => {
      const attempt: UpgradeAttempt = { image: world.activeImage!, onError, destroyed: false, bind() {}, open() {}, destroy() { this.destroyed = true; } };
      world.upgradeAttempts.push(attempt);
      return attempt;
    },
  }));
  mockModule(new URL('../../../src/lib/demoIndicatorLayer.ts', import.meta.url).pathname, () => ({
    createDemoIndicatorLayer: () => ({ element: new FakeElement(), sync() {}, destroy() {} }),
  }));
}

export function createDemoWorld() {
  const host = new FakeElement();
  host.dataset.imagePreviewUrl = 'preview.jpg';
  for (const key of ['.glass-root', '.glass-source', '[data-image-root]', '.lens', '[data-load]', '[data-reset]', '.status', '.actions', 'template']) host.nodes[key] = new FakeElement();
  const lensTooltip = new FakeElement();
  lensTooltip.nodes['svg'] = new FakeElement();
  lensTooltip.nodes['[data-tooltip-shape]'] = new FakeElement();
  host.nodes['#progressive-image-lens-tooltip'] = lensTooltip;
  host.nodes['[data-hint]'] = new FakeElement();
  host.nodes['[data-hint-pointer]'] = new FakeElement();
  host.nodes['.glass-root'].rect = { left: 176, top: 120, right: 624, bottom: 456, width: 448, height: 336 };
  host.nodes['.actions'].rect = { left: 350, top: 494, right: 450, bottom: 538, width: 100, height: 44 };
  const stack = host.nodes['[data-image-root]'];
  const baseImage = new FakeElement();
  stack.nodes['[data-progressive-image]'] = baseImage;
  stack.nodes['img[data-progressive-image]'] = baseImage;
  baseImage.insertAdjacentElement = (_position, image) => { stack.nodes['active-image'] = image; world.activeImage = image; return image; };
  host.nodes.template.content = { cloneNode() {
    const image = new FakeElement();
    image.complete = false;
    image.naturalWidth = 0;
    image.nodes['[data-progressive-image]'] = image;
    return { querySelector: () => image };
  } };
  stack.nodes['.image-quality-badge--low'] = new FakeElement();
  stack.nodes['.image-quality-badge--high'] = new FakeElement();

  let intersect = (_visible: boolean) => {};
  class IntersectionObserver {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = isIntersecting => callback([{ isIntersecting }]);
    }
    observe() {}
    disconnect() { intersect = () => {}; }
  }
  const resizeCallbacks: Array<() => void> = [];
  class ResizeObserver {
    constructor(callback: () => void) { resizeCallbacks.push(callback); }
    observe() {}
    disconnect() {}
  }
  const mutationCallbacks = new Map<FakeElement, () => void>();
  class MutationObserver {
    constructor(private callback: () => void) {}
    observe(target: FakeElement) { mutationCallbacks.set(target, this.callback); }
    disconnect() {}
  }
  const canvases: FakeElement[] = [];
  const document = Object.assign(new EventTarget(), { hidden: false, documentElement: new FakeElement(), body: new FakeElement(), fonts: { ready: Promise.resolve() }, createElement: (tag: string) => { const canvas = new FakeElement(); if (tag === 'canvas') canvases.push(canvas); return canvas; } });
  const window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const densities = new Map<string, EventTarget>();
  const changeDensity = (value: number) => {
    const previous = densities.get(`(resolution: ${devicePixelRatio}dppx)`)!;
    globalThis.devicePixelRatio = value;
    previous.dispatchEvent(new Event('change'));
  };
  const frames = new Map<number, (time: number) => void>();
  let nextFrame = 0;
  world.glassStarts = [];
  world.upgradeAttempts = [];
  world.activeImage = undefined;
  const restore = installGlobals({
    HTMLElement: FakeElement,
    document,
    window,
    IntersectionObserver,
    matchMedia: (query: string) => {
      const media = Object.assign(new EventTarget(), { matches: false });
      if (query.startsWith('(resolution:')) densities.set(query, media);
      return media;
    },
    getComputedStyle: () => ({ borderTopLeftRadius: '11.2px', borderTopRightRadius: '11.2px', borderBottomRightRadius: '11.2px', borderBottomLeftRadius: '11.2px', backgroundColor: 'rgb(249, 249, 251)', opacity: '1', getPropertyValue: (name: string) => name === '--preview-reveal-y' ? world.revealPosition : name === '--preview-reveal-feather' ? world.revealFeather : '#f9f9fb' }),
    ResizeObserver,
    MutationObserver,
    requestAnimationFrame: (callback: (time: number) => void) => { frames.set(++nextFrame, callback); return nextFrame; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    devicePixelRatio: 2,
    performance: { now: () => world.time },
  });
  const advance = (ms: number) => { world.time += ms; const pending = [...frames.values()]; frames.clear(); pending.forEach((callback) => callback(world.time)); };
  return { intersect: (visible: boolean) => intersect(visible), changeDensity, document, world, host, stack, baseImage, lens: host.nodes['.lens'], load: host.nodes['[data-load]'], status: host.nodes['.status'], resizeCallbacks, mutationCallbacks, canvases, frames, advance, restore };
}

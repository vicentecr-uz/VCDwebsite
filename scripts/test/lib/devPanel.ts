import { Window } from 'happy-dom';
import { mountDevPanels } from '../../../src/scripts/devPanels';
import { installDom } from './globals';

const cleanups: Array<() => void> = [];
export const unmountDevPanels = () => { cleanups.splice(0).reverse().forEach((cleanup) => cleanup()); };

type Options = { stored?: string | null; portrait?: boolean; hidden?: boolean; size?: { width: number; height: number }; viewport?: { width: number; height: number }; content?: number };

export function mountDevPanel(options: Options = {}) {
  const win = new Window({ url: 'http://localhost:4323' });
  const viewport = { width: options.viewport?.width ?? 1000, height: options.viewport?.height ?? 800 };
  Object.defineProperties(win, {
    innerWidth: { configurable: true, get: () => viewport.width },
    innerHeight: { configurable: true, get: () => viewport.height },
  });
  if (options.stored != null) win.localStorage.setItem('devOverlay:test:position', options.stored);
  const document = win.document as unknown as Document;
  document.body.innerHTML = `<div data-dev-overlay data-storage-key="test" class="dev-overlay${options.portrait ? ' dev-overlay--portrait' : ''}"${options.hidden ? ' hidden' : ''}>
    <div data-drag-handle></div><button data-hide-toggle></button><button data-minimize-toggle></button><div data-overlay-body><div data-panel-content></div></div><div data-resize-handles><span data-resize="s"></span></div>
  </div>`;
  const overlay = document.querySelector<HTMLElement>('[data-dev-overlay]')!;
  const body = overlay.querySelector<HTMLElement>('[data-overlay-body]')!;
  const size = { ...(options.size ?? { width: 200, height: 160 }) };
  const state = { content: options.content ?? size.height - 40 };
  const chrome = 40;
  const px = (value: string) => Number.parseFloat(value) || 0;
  const translate = () => overlay.style.translate && overlay.style.translate !== 'none' ? overlay.style.translate.split(' ').map(px) : [0, 0];
  const bodyHeight = () => {
    const cap = Number.parseFloat(overlay.style.maxHeight);
    return Number.isFinite(cap) && body.style.flex !== '0 0 auto' ? Math.min(state.content, cap - chrome) : state.content;
  };
  const transitions: string[] = [];
  Object.defineProperties(overlay, {
    offsetWidth: { get: () => size.width },
    offsetHeight: { get: () => options.portrait ? chrome + bodyHeight() : size.height },
  });
  Object.defineProperties(body, { offsetHeight: { get: bodyHeight }, clientHeight: { get: bodyHeight } });
  overlay.getBoundingClientRect = () => {
    transitions.push(overlay.style.transition);
    const [x, y] = translate();
    const left = px(overlay.style.left) + x;
    const top = px(overlay.style.top) + y;
    const height = overlay.offsetHeight;
    return { left, top, width: size.width, height, right: left + size.width, bottom: top + height, x: left, y: top, toJSON() {} } as DOMRect;
  };
  const handle = overlay.querySelector<HTMLElement>('[data-drag-handle]')!;
  const resizeHandle = overlay.querySelector<HTMLElement>('[data-resize="s"]')!;
  const captured = new Set<number>();
  for (const element of [handle, resizeHandle]) {
    element.setPointerCapture = (id: number) => { captured.add(id); };
    element.hasPointerCapture = (id: number) => captured.has(id);
    element.releasePointerCapture = (id: number) => { captured.delete(id); };
  }

  const frames: Array<FrameRequestCallback> = [];
  const resizeCallbacks = new Map<Element, Array<(entries: unknown[]) => void>>();
  class ResizeObserver {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe(target: Element) { resizeCallbacks.set(target, [...(resizeCallbacks.get(target) ?? []), this.callback]); }
    unobserve() {}
    disconnect() {}
  }
  const restore = installDom(win, {
    ResizeObserver,
    requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ fontSize: '16px', getPropertyValue: () => '' }),
  });
  const dispose = mountDevPanels();
  cleanups.push(() => { dispose(); restore(); });

  const step = () => frames.splice(0).forEach((callback) => callback(0));
  const pointer = (type: string, x: number, y: number, target: HTMLElement = handle) => target.dispatchEvent(new (win as unknown as typeof globalThis).PointerEvent(type, { pointerId: 1, button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  const drag = (from: [number, number], to: [number, number]) => {
    pointer('pointerdown', ...from);
    pointer('pointermove', ...to);
    step();
    pointer('pointerup', ...to);
  };
  const resizeGesture = { start: () => pointer('pointerdown', 100, 160, resizeHandle), end: () => pointer('pointerup', 100, 160, resizeHandle) };
  const resizeViewport = (width: number, height: number) => {
    viewport.width = width;
    viewport.height = height;
    win.dispatchEvent(new win.Event('resize'));
  };
  const observe = (target: Element, height: number) => resizeCallbacks.get(target)?.forEach((callback) => callback([{ target, borderBoxSize: [{ blockSize: height }], contentRect: { height } }]));
  const stored = () => win.localStorage.getItem('devOverlay:test:position');
  const rect = () => overlay.getBoundingClientRect();
  const content = body.querySelector<HTMLElement>('[data-panel-content]')!;
  return { win, document, overlay, body, content, size, state, transitions, frames, step, drag, resizeGesture, resizeViewport, observe, stored, rect };
}

import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { installDom } from './lib/globals';

let instance = 0;
const restores: Array<() => void> = [];
afterEach(() => { restores.splice(0).reverse().forEach((restore) => restore()); });

async function setup(finePointer = true) {
  const win = new Window({ url: 'http://localhost/', width: 1200, height: 800 });
  const document = win.document as unknown as Document;
  document.body.innerHTML = '<main><section class="project-block--intro" data-dev-intro-height-value="100">Intro</section><section id="next">Next</section></main>';
  let contentHeight = 400;
  let measurements = 0;
  document.getElementById('next')!.getBoundingClientRect = () => { measurements += 1; return { top: contentHeight, bottom: contentHeight + 100 } as DOMRect; };
  const viewport = { width: 1200, height: 800 };
  Object.defineProperties(win, { innerWidth: { configurable: true, get: () => viewport.width }, innerHeight: { configurable: true, get: () => viewport.height } });
  const frames = new Map<number, () => void>();
  let nextFrame = 0;
  const fontListeners = new Map<string, () => void>();
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: new Promise(() => {}), addEventListener: (type: string, fn: () => void) => fontListeners.set(type, fn) } });
  win.matchMedia = (() => ({ matches: finePointer })) as unknown as typeof win.matchMedia;
  const layoutReady: number[] = [];
  win.addEventListener('vcd:intro-layout-ready', () => layoutReady.push(measurements));
  restores.push(installDom(win, {
    requestAnimationFrame: (fn: () => void) => { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  }));
  instance += 1;
  const { bindSafeVh } = await import(`../../src/lib/safeVh.ts?instance=${instance}`);
  bindSafeVh();
  expect(layoutReady).toEqual([1]);
  const flush = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach((fn) => fn()); };
  const dispatch = (type: string) => { if (fontListeners.has(type)) fontListeners.get(type)!(); else win.dispatchEvent(new win.Event(type)); };
  const fire = (type: string) => { dispatch(type); flush(); };
  const height = () => Math.round(Number.parseFloat(document.documentElement.style.getPropertyValue('--vh-safe')) * 100);
  const gap = () => Number.parseFloat(document.querySelector<HTMLElement>('.project-intro-air--start')!.style.height);
  return {
    window: {
      get innerWidth() { return viewport.width; }, set innerWidth(value: number) { viewport.width = value; },
      get innerHeight() { return viewport.height; }, set innerHeight(value: number) { viewport.height = value; },
    },
    bind: bindSafeVh, fire, flush, dispatch,
    content: (next: number) => { contentHeight = next; },
    drag: (active: boolean) => document.documentElement.classList.toggle('is-section-reorder-dragging', active),
    state: () => ({ height: height(), measurements, gap: gap() }),
  };
}

test('desktop height-only resize recenters a 100% intro without a reload', async () => {
  const context = await setup();
  expect(context.state().gap).toBe(200);
  context.window.innerHeight = 1200;
  context.fire('resize');
  expect(context.state()).toEqual({ height: 1200, measurements: 2, gap: 400 });
  context.window.innerHeight = 700;
  context.fire('resize');
  expect(context.state().gap).toBe(150);
});

test('touch toolbar height changes keep the stable viewport; width changes refresh it', async () => {
  const context = await setup(false);
  context.window.innerHeight = 900;
  context.fire('resize');
  expect(context.state()).toEqual({ height: 800, measurements: 1, gap: 200 });
  context.window.innerWidth = 800;
  context.fire('resize');
  expect(context.state()).toEqual({ height: 900, measurements: 2, gap: 250 });
});

test('mode changes synchronize after listeners finish and coalesce within a frame', async () => {
  const context = await setup();
  context.dispatch('vcd:dev-mode-change');
  context.dispatch('vcd:intro-layout-sync');
  expect(context.state().measurements).toBe(1);
  context.flush();
  expect(context.state().measurements).toBe(2);
  context.content(600);
  context.fire('vcd:dev-mode-change');
  expect(context.state()).toEqual({ height: 800, measurements: 3, gap: 100 });
});

test('late font completion schedules one intro geometry sync', async () => {
  const context = await setup();
  context.dispatch('loadingdone');
  context.dispatch('loadingdone');
  expect(context.state().measurements).toBe(1);
  context.flush();
  expect(context.state().measurements).toBe(2);
});

test('unchanged resize and repeated binding do not trigger layout work', async () => {
  const context = await setup();
  context.bind();
  context.fire('resize');
  expect(context.state().measurements).toBe(1);
});

test('orientation refreshes the dimensions; reorder retains ownership of geometry', async () => {
  const context = await setup(false);
  context.window.innerWidth = 800;
  context.window.innerHeight = 1200;
  context.fire('orientationchange');
  context.fire('resize');
  expect(context.state().measurements).toBe(2);
  context.drag(true);
  context.fire('vcd:intro-layout-sync');
  expect(context.state().measurements).toBe(2);
  context.drag(false);
  context.fire('vcd:intro-layout-sync');
  expect(context.state().measurements).toBe(3);
});

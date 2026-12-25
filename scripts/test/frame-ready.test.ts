import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

const window = new Window({ url: 'http://localhost/' });
let frameClock = 0;
const observers: Array<{ callback: (entries: unknown[]) => void; targets: Set<unknown> }> = [];
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  getComputedStyle: window.getComputedStyle.bind(window),
  Event: window.Event,
  HTMLImageElement: window.HTMLImageElement,
  Element: window.Element,
  MutationObserver: window.MutationObserver,
  matchMedia: () => ({ matches: false }),
  requestAnimationFrame: (callback: (now: number) => void) => { queueMicrotask(() => callback(frameClock += 16)); return 0; },
  innerWidth: 1200,
  innerHeight: 800,
  IntersectionObserver: class {
    constructor(public callback: (entries: unknown[]) => void) { observers.push(this); }
    targets = new Set<unknown>();
    observe(target: unknown) { this.targets.add(target); }
    unobserve(target: unknown) { this.targets.delete(target); }
  },
});
window.document.documentElement.dataset.frameFade = '500';
const frameReadyPath = '../../src/scripts/frameReady.js';
await import(frameReadyPath);

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const image = (markup = '<img src="/a.thumb.webp">') => {
  window.document.body.innerHTML = `<div id="transition-overlay" hidden></div><div id="site-wrapper">${markup}</div><img id="outside" src="/x.webp">`;
  const img = window.document.querySelector('#site-wrapper img')! as unknown as HTMLImageElement;
  const fades: unknown[] = [];
  let decode!: () => void;
  Object.assign(img, {
    decode: () => new Promise<void>((resolve) => { decode = resolve; }),
    animate: (...args: unknown[]) => { fades.push(args); },
  });
  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  Object.defineProperty(img, 'naturalWidth', { value: 640, configurable: true });
  return { img, fades, decoded: () => decode() };
};
const load = (target: unknown) => (target as EventTarget).dispatchEvent(new window.Event('load') as unknown as Event);

test('an image is never shown before its decode resolves, then fades in whole', async () => {
  const { img, fades, decoded } = image();
  load(img);
  await flush();
  assert.equal(img.hasAttribute('data-frame-ready'), false);
  decoded();
  await flush();
  assert.equal(img.hasAttribute('data-frame-ready'), true);
  assert.equal(fades.length, 1);
});

test('an image that fails to load is released rather than hidden forever', () => {
  const { img } = image();
  img.dispatchEvent(new window.Event('error') as unknown as Event);
  assert.equal(img.hasAttribute('data-frame-ready'), true);
});

test('images outside the page content and preview-upgrade clones are left alone', async () => {
  image('<img data-preview-reveal src="/a.preview.webp">');
  const clone = window.document.querySelector('[data-preview-reveal]')!;
  const outside = window.document.getElementById('outside')!;
  load(clone);
  load(outside);
  await flush();
  assert.equal(clone.hasAttribute('data-frame-ready'), false);
  assert.equal(outside.hasAttribute('data-frame-ready'), false);
});

test('an image that becomes ready under the opaque veil skips the fade', async () => {
  const { img, fades, decoded } = image();
  const overlay = window.document.getElementById('transition-overlay')! as unknown as HTMLElement;
  overlay.hidden = false;
  overlay.style.opacity = '1';
  load(img);
  decoded();
  await flush();
  assert.equal(img.hasAttribute('data-frame-ready'), true);
  assert.equal(fades.length, 0);
});

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
const enter = (target: unknown, box = rect(0, 0, 224, 48)) => observers[0].callback([{ target, isIntersecting: true, boundingClientRect: box }]);
const pending = (img: unknown) => Object.defineProperty(img as object, 'complete', { value: false, configurable: true });
const hold = (img: unknown) => (window as any).vcdFrameReady.hold(img);

test('an undecoded image that enters view later gets a skeleton as it enters', async () => {
  window.document.body.innerHTML = '<div id="site-wrapper"><span class="slot" style="position: relative"><img src="/late.png"></span></div>';
  const img = window.document.querySelector('img')!;
  pending(img);
  await flush();
  const slot = img.parentElement!;
  assert.ok(observers[0].targets.has(slot));
  assert.equal(slot.querySelector('.frame-skeleton'), null);
  enter(slot);
  const skeleton = slot.querySelector('.frame-skeleton')!;
  assert.ok(skeleton);
  assert.ok(skeleton.hasAttribute('data-instant'));
});

test('ticker duplicates each get a skeleton when their slot slides into view, and flip when decoded', async () => {
  window.document.body.innerHTML = '<div id="site-wrapper"><div class="ticker" style="overflow: hidden">'
    + '<span class="slot" style="position: relative"><img src="/logo.png"></span>'
    + '<span class="slot" style="position: relative"><img src="/logo.png"></span></div></div>';
  const [original, duplicate] = [...window.document.querySelectorAll('img')];
  pending(original);
  pending(duplicate);
  await flush();
  enter(original.parentElement);
  enter(duplicate.parentElement);
  for (const img of [original, duplicate]) {
    assert.ok(img.parentElement!.querySelector('.frame-skeleton'));
    Object.defineProperty(img, 'complete', { value: true, configurable: true });
    load(img);
  }
  await flush();
  assert.ok(original.hasAttribute('data-frame-ready'));
  assert.ok(duplicate.hasAttribute('data-frame-ready'));
  assert.equal(window.document.querySelectorAll('.frame-skeleton:not([data-leaving])').length, 0);
});

test('the skeleton fills a positioned frame, so it follows the frame when it resizes', () => {
  window.document.body.innerHTML = '<div id="site-wrapper"><div class="project-image-grid__frame" style="position: relative"><img src="/f.thumb.webp"></div></div>';
  const img = window.document.querySelector('img')!;
  pending(img);
  hold(img);
  const skeleton = window.document.querySelector('.frame-skeleton')! as unknown as HTMLElement;
  assert.equal(skeleton.parentElement, img.parentElement);
  assert.equal(skeleton.style.inset, '0');
  assert.equal(skeleton.style.width, '');
});

test('the skeleton covers an unpositioned crop frame, not the transformed image inside it', () => {
  window.document.body.innerHTML = '<div id="site-wrapper"><div class="project-crop-clip"><img src="/d.thumb.webp"></div></div>';
  const img = window.document.querySelector('img')!;
  pending(img);
  (img.parentElement as any).getBoundingClientRect = () => rect(100, 50, 300, 200);
  (img as any).getBoundingClientRect = () => rect(40, -20, 600, 400);
  const create = window.document.createElement.bind(window.document);
  window.document.createElement = ((name: string) => {
    const element = create(name);
    if (name === 'span') (element as any).getBoundingClientRect = () => rect(100, 50, 0, 0);
    return element;
  }) as any;
  hold(img);
  window.document.createElement = create as any;
  const skeleton = window.document.querySelector('.frame-skeleton')! as unknown as HTMLElement;
  assert.deepEqual([skeleton.style.left, skeleton.style.top, skeleton.style.width, skeleton.style.height], ['0px', '0px', '300px', '200px']);
});

test(`the skeleton takes the frame's own background colour when it has one`, () => {
  window.document.body.innerHTML = '<div id="site-wrapper"><div class="project-image-grid__frame" style="position: relative; background-color: rgb(10, 20, 30)"><img src="/g.thumb.webp"></div></div>';
  const img = window.document.querySelector('img')!;
  pending(img);
  hold(img);
  const skeleton = window.document.querySelector('.frame-skeleton')! as unknown as HTMLElement;
  assert.equal(skeleton.style.getPropertyValue('--frame-ground'), 'rgb(10, 20, 30)');
});

test('a frame that is already ready gets no skeleton', () => {
  window.document.body.innerHTML = '<div id="site-wrapper"><div class="frame"><img src="/b.thumb.webp" data-frame-ready></div></div>';
  hold(window.document.querySelector('img'));
  assert.equal(window.document.querySelector('.frame-skeleton'), null);
});


test('a skeleton whose image becomes ready under the opaque veil leaves at once, so it cannot ghost through the veil fade', async () => {
  window.document.body.innerHTML = '<div id="transition-overlay" style="opacity: 1"></div><div id="site-wrapper"><div class="project-image-grid__frame" style="position: relative"><img src="/v.thumb.webp"></div></div>';
  const img = window.document.querySelector('#site-wrapper img')!;
  pending(img);
  hold(img);
  assert.ok(window.document.querySelector('.frame-skeleton'));
  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  load(img);
  await flush();
  assert.equal(window.document.querySelector('.frame-skeleton'), null);
});

const captioned = () => {
  window.document.body.innerHTML = '<div id="transition-overlay" hidden></div><div id="site-wrapper"><div class="project-block" style="position: relative">'
    + '<figure class="project-media" style="position: relative"><div class="project-crop-clip"><img src="/c.thumb.webp" style="--media-enter-filter: blur(12px)"></div>'
    + '<span class="project-caption" data-page-reveal-ready="false">Internals</span></figure></div></div>';
  const img = window.document.querySelector('img')! as unknown as HTMLImageElement;
  const figure = window.document.querySelector('figure')! as unknown as HTMLElement;
  const caption = window.document.querySelector('.project-caption')! as unknown as HTMLElement;
  const fades: unknown[][] = [];
  const blurs: unknown[][] = [];
  Object.assign(figure, { animate: (...args: unknown[]) => { fades.push(args); } });
  Object.assign(img, { animate: (...args: unknown[]) => { blurs.push(args); }, decode: () => Promise.resolve() });
  Object.defineProperty(img, 'naturalWidth', { value: 640, configurable: true });
  return { img, figure, caption, fades, blurs };
};

test('a captioned image stays unready until its caption backing is laid out', async () => {
  const { img, caption } = captioned();
  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  load(img);
  await flush();
  assert.equal(img.hasAttribute('data-frame-ready'), false);
  caption.dataset.pageRevealReady = 'true';
  caption.dispatchEvent(new window.Event('vcd:page-reveal-ready') as unknown as Event);
  await flush();
  assert.equal(img.hasAttribute('data-frame-ready'), true);
});

test('a captioned image fades in as one unit while the image inside it sharpens, over a skeleton beneath', async () => {
  const { img, figure, caption, fades, blurs } = captioned();
  pending(img);
  hold(img);
  const skeleton = window.document.querySelector('.frame-skeleton')!;
  assert.equal(skeleton.nextElementSibling, figure);
  caption.dataset.pageRevealReady = 'true';
  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  load(img);
  await flush();
  assert.equal(fades.length, 1);
  assert.deepEqual((fades[0] as [Array<Record<string, unknown>>])[0][0], { opacity: 0 });
  assert.equal(blurs.length, 1);
  assert.deepEqual((blurs[0] as [Array<Record<string, unknown>>])[0][0], { filter: 'blur(12px)' });
});

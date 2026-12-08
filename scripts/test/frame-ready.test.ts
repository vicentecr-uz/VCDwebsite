import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

const window = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  getComputedStyle: window.getComputedStyle.bind(window),
  Event: window.Event,
  HTMLImageElement: window.HTMLImageElement,
});
window.document.documentElement.dataset.frameFade = '500';
const frameReadyPath = '../../src/scripts/frameReady.js';
await import(frameReadyPath);

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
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

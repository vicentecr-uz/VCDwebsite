import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { bindCaptionBacking } from '../../src/scripts/captionBacking';
import { resolveImageCaptionStyle } from '../../src/lib/imageCaptions';

test('legacy caption styles resolve to the edge blur default', () => {
  expect(resolveImageCaptionStyle(undefined)).toBe('blur');
  expect(resolveImageCaptionStyle('white')).toBe('blur');
  expect(resolveImageCaptionStyle('black')).toBe('blur');
  expect(resolveImageCaptionStyle('default')).toBe('blur');
  expect(resolveImageCaptionStyle('tint')).toBe('tint');
  expect(resolveImageCaptionStyle('plain')).toBe('plain');
});

test('edge backing spans the image along the caption edge and follows the style', () => {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = '<figure><span class="project-caption" data-caption-style="blur" data-caption-position="bottom-left"><span data-caption-bp="desktop">Caption</span></span></figure>';
  const parent = document.querySelector('figure')!;
  const caption = document.querySelector<HTMLElement>('.project-caption')!;
  let position = { top: 360, height: 20 };
  parent.getBoundingClientRect = () => new window.DOMRect(0, 0, 360, 400);
  caption.getBoundingClientRect = () => new window.DOMRect(20, position.top, 100, position.height);
  Object.defineProperty(caption, 'offsetParent', { get: () => parent });
  let pending: FrameRequestCallback | undefined;
  window.requestAnimationFrame = (callback) => { pending = callback; return 1; };
  window.cancelAnimationFrame = () => { pending = undefined; };
  const flush = () => { const callback = pending; pending = undefined; callback?.(0); };
  const globals = {
    window, document, HTMLElement: window.HTMLElement, Text: window.Text,
    Node: window.Node, MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.entries(globals).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }));
  try {
    const schedule = bindCaptionBacking();
    window.dispatchEvent(new window.Event('load'));
    flush();
    const edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge')!;
    expect(edge.getAttribute('aria-hidden')).toBe('true');
    expect(edge.querySelectorAll('.project-caption-edge__blur').length).toBe(6);
    expect(edge.dataset.edge).toBe('bottom');
    expect(edge.style.left).toBe('-20px');
    expect(edge.style.width).toBe('360px');
    expect(edge.style.height).toBe('90px');
    expect(edge.style.top).toBe('-50px');

    caption.dataset.captionPosition = 'top-left';
    position = { top: 20, height: 40 };
    schedule();
    flush();
    expect(edge.dataset.edge).toBe('top');
    expect(edge.style.height).toBe('110px');
    expect(edge.style.top).toBe('-20px');

    caption.dataset.captionStyle = 'plain';
    schedule();
    flush();
    expect(caption.querySelector('.project-caption-edge')).toBeNull();
  } finally {
    previous.forEach((descriptor, key) => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
    window.happyDOM.abort();
  }
});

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
  document.body.innerHTML = '<figure style="overflow: visible"><img class="project-media__img" src="/images/a.jpg"><span class="project-caption" data-caption-style="blur" data-caption-position="bottom-left"><span data-caption-bp="desktop">Caption</span></span></figure>';
  const parent = document.querySelector('figure')!;
  const caption = document.querySelector<HTMLElement>('.project-caption')!;
  let position = { top: 360, height: 20 };
  parent.getBoundingClientRect = () => new window.DOMRect(0, 0, 360, 400);
  document.querySelector('img')!.getBoundingClientRect = () => new window.DOMRect(0, 0, 360, 400);
  caption.getBoundingClientRect = () => new window.DOMRect(20, position.top, 100, position.height);
  Object.defineProperty(caption, 'offsetParent', { get: () => parent });
  let pending: FrameRequestCallback | undefined;
  window.requestAnimationFrame = (callback) => { pending = callback; return 1; };
  window.cancelAnimationFrame = () => { pending = undefined; };
  const flush = () => { const callback = pending; pending = undefined; callback?.(0); };
  const globals = {
    window, document, HTMLElement: window.HTMLElement, HTMLImageElement: window.HTMLImageElement, CSS: { escape: (value: string) => value }, Text: window.Text,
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
    const mirror = parent.querySelector<HTMLElement>(':scope > .project-caption-mirror')!;
    const pieces = [...mirror.children] as HTMLElement[];
    expect(mirror.getAttribute('aria-hidden')).toBe('true');
    expect(pieces.length).toBe(5);
    expect([pieces[0].style.top, pieces[0].style.height]).toEqual(['400px', '96px']);
    expect((pieces[0].firstElementChild as HTMLElement).style.transform).toBe('scale(1, -1)');
    expect([pieces[1].style.left, pieces[2].style.left]).toEqual(['-96px', '360px']);
    expect(parent.dataset.captionMirror).toBe('');

    caption.dataset.captionPosition = 'top-left';
    position = { top: 20, height: 40 };
    schedule();
    flush();
    expect(edge.dataset.edge).toBe('top');
    expect(edge.style.height).toBe('110px');
    expect(edge.style.top).toBe('-20px');
    expect(pieces[0].style.top).toBe('-96px');

    caption.dataset.captionStyle = 'plain';
    schedule();
    flush();
    expect(caption.querySelector('.project-caption-edge')).toBeNull();
    expect(parent.querySelector('.project-caption-mirror')).toBeNull();
    expect(parent.dataset.captionMirror).toBeUndefined();
  } finally {
    previous.forEach((descriptor, key) => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
    window.happyDOM.abort();
  }
});

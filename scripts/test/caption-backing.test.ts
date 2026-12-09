import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

const browser = new Window({ url: 'http://localhost/' });
let pending: FrameRequestCallback | undefined;
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  HTMLElement: browser.HTMLElement,
  HTMLImageElement: browser.HTMLImageElement,
  Event: browser.Event,
  Text: browser.Text,
  Node: browser.Node,
  MutationObserver: browser.MutationObserver,
  CSS: { escape: (value: string) => value },
  getComputedStyle: browser.getComputedStyle.bind(browser),
});
Object.assign(browser, {
  requestAnimationFrame: (callback: FrameRequestCallback) => { pending = callback; return 1; },
  cancelAnimationFrame: () => { pending = undefined; },
});
const flush = () => { const callback = pending; pending = undefined; callback?.(0); };

const { bindCaptionBacking } = await import('../../src/scripts/captionBacking');
const { resolveImageCaptionStyle } = await import('../../src/lib/imageCaptions');

function setRect(element: Element, left: number, top: number, width: number, height: number): void {
  const value = { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top } as DOMRect;
  Object.defineProperty(element, 'getBoundingClientRect', { configurable: true, value: () => value });
}

test('legacy caption styles resolve to the edge blur default', () => {
  assert.equal(resolveImageCaptionStyle(undefined), 'blur');
  assert.equal(resolveImageCaptionStyle('white'), 'blur');
  assert.equal(resolveImageCaptionStyle('black'), 'blur');
  assert.equal(resolveImageCaptionStyle('default'), 'blur');
  assert.equal(resolveImageCaptionStyle('tint'), 'tint');
  assert.equal(resolveImageCaptionStyle('plain'), 'plain');
});

test('edge backing spans the image, mirrors the edge, follows the style and releases the reveal', () => {
  document.body.innerHTML = '<figure style="overflow: visible"><img class="project-media__img" src="/images/a.jpg"><span class="project-caption" data-caption-style="blur" data-caption-position="bottom-left" data-page-reveal-ready="false"><span data-caption-bp="desktop">Caption</span></span></figure>';
  const parent = document.querySelector<HTMLElement>('figure')!;
  const caption = document.querySelector<HTMLElement>('.project-caption')!;
  let released = 0;
  caption.addEventListener('vcd:page-reveal-ready', () => { released += 1; });
  setRect(parent, 0, 0, 360, 400);
  setRect(document.querySelector('img')!, 0, 0, 360, 400);
  setRect(caption, 20, 360, 100, 20);
  Object.defineProperty(caption, 'offsetParent', { get: () => parent });

  const schedule = bindCaptionBacking();
  flush();
  assert.equal(caption.dataset.pageRevealReady, 'true');
  assert.equal(released, 1);
  const edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge')!;
  assert.equal(edge.getAttribute('aria-hidden'), 'true');
  assert.equal(edge.querySelectorAll('.project-caption-edge__blur').length, 6);
  assert.equal(edge.dataset.edge, 'bottom');
  assert.deepEqual([edge.style.left, edge.style.width, edge.style.height, edge.style.top], ['-20px', '360px', '90px', '-50px']);
  const mirror = parent.querySelector<HTMLElement>(':scope > .project-caption-mirror')!;
  const pieces = [...mirror.children] as HTMLElement[];
  assert.equal(mirror.getAttribute('aria-hidden'), 'true');
  assert.equal(pieces.length, 5);
  assert.deepEqual([pieces[0].style.top, pieces[0].style.height], ['400px', '96px']);
  assert.equal((pieces[0].firstElementChild as HTMLElement).style.transform, 'scale(1, -1)');
  assert.deepEqual([pieces[1].style.left, pieces[2].style.left], ['-96px', '360px']);
  assert.equal(parent.dataset.captionMirror, '');

  caption.dataset.captionPosition = 'top-left';
  setRect(caption, 20, 20, 100, 40);
  schedule();
  flush();
  assert.equal(edge.dataset.edge, 'top');
  assert.deepEqual([edge.style.height, edge.style.top], ['110px', '-20px']);
  assert.equal(pieces[0].style.top, '-96px');

  caption.dataset.captionStyle = 'plain';
  schedule();
  flush();
  assert.equal(caption.querySelector('.project-caption-edge'), null);
  assert.equal(parent.querySelector('.project-caption-mirror'), null);
  assert.equal(parent.dataset.captionMirror, undefined);
  assert.equal(released, 1);
});

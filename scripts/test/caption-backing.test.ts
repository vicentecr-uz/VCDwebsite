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

const { bindCaptionBacking, EDGE_STACK, captionAlwaysShown, edgeMask, gaussianBlur, renderEdgeStill } = await import('../../src/scripts/captionBacking');
const { IMAGE_CAPTION_BACKINGS, resolveImageCaptionStyle } = await import('../../src/lib/imageCaptions');
const schedule = bindCaptionBacking();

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
  assert.equal(resolveImageCaptionStyle('scrim'), 'scrim');
  assert.deepEqual(IMAGE_CAPTION_BACKINGS.map((style) => style.id), ['blur', 'scrim', 'tint', 'plain']);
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

  schedule();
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

test('a caption is compact only while its frame is narrower than 15rem', () => {
  document.body.innerHTML = ['plain', 'blur', 'below'].map((style) => `<figure><span class="project-caption" data-caption-style="${style}">Caption</span></figure>`).join('');
  const frames = [...document.querySelectorAll<HTMLElement>('figure')];
  const captions = frames.map((frame) => frame.querySelector<HTMLElement>('.project-caption')!);
  const resize = (width: number) => {
    frames.forEach((frame, index) => {
      setRect(frame, 0, 0, width, 124);
      setRect(captions[index], 8, 100, 80, 16);
      Object.defineProperty(captions[index], 'offsetParent', { configurable: true, get: () => frame });
    });
    schedule();
    flush();
  };

  resize(166);
  assert.deepEqual(captions.map((caption) => caption.hasAttribute('data-caption-compact')), [true, true, false]);
  assert.equal(captions[1].querySelector<HTMLElement>('.project-caption-edge')!.style.height, '44px');
  resize(239);
  assert.equal(captions[0].hasAttribute('data-caption-compact'), true);
  resize(240);
  assert.deepEqual(captions.map((caption) => caption.hasAttribute('data-caption-compact')), [false, false, false]);
});

test('a scrim caption gets the edge band and releases the reveal without a mirror or a still', () => {
  document.body.innerHTML = '<figure style="overflow: visible"><img class="project-media__img" src="/images/a.jpg"><span class="project-caption" data-caption-style="blur" data-caption-position="bottom-left" data-caption-reveal-desktop="always" data-caption-reveal-tablet="always" data-caption-reveal-mobile="always" data-page-reveal-ready="false">Caption</span></figure>';
  const parent = document.querySelector<HTMLElement>('figure')!;
  const image = document.querySelector<HTMLImageElement>('img')!;
  const caption = document.querySelector<HTMLElement>('.project-caption')!;
  setRect(parent, 0, 0, 360, 400);
  setRect(image, 0, 0, 360, 400);
  setRect(caption, 20, 360, 100, 20);
  Object.defineProperty(caption, 'offsetParent', { get: () => parent });
  Object.defineProperty(image, 'complete', { get: () => true });
  Object.defineProperty(image, 'naturalWidth', { get: () => 720 });
  let stillJobs = 0;
  const setTimeout = browser.setTimeout;
  browser.setTimeout = (() => { stillJobs += 1; return 0; }) as unknown as typeof browser.setTimeout;
  try {
    schedule();
    flush();
    assert.equal(stillJobs, 1);
    assert.ok(parent.querySelector(':scope > .project-caption-mirror'));

    caption.dataset.captionStyle = 'scrim';
    caption.dataset.pageRevealReady = 'false';
    schedule();
    flush();
    assert.equal(stillJobs, 1);
  } finally {
    browser.setTimeout = setTimeout;
  }
  assert.equal(caption.dataset.pageRevealReady, 'true');
  const edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge')!;
  assert.deepEqual([edge.dataset.edge, edge.style.width, edge.style.height], ['bottom', '360px', '90px']);
  assert.equal(edge.querySelectorAll('.project-caption-edge__scrim').length, 1);
  assert.equal(edge.dataset.still, undefined);
  assert.equal(edge.querySelector('.project-caption-edge__still'), null);
  assert.equal(parent.querySelector('.project-caption-mirror'), null);
  assert.equal(parent.dataset.captionMirror, undefined);
});

test('each blur layer mask eases from solid at its start to clear at its end', () => {
  const layer = EDGE_STACK[1];
  assert.deepEqual([layer.from, layer.to], [0.6, 0.875]);
  assert.equal(edgeMask(layer, 0), 1);
  assert.equal(edgeMask(layer, layer.from), 1);
  assert.ok(Math.abs(edgeMask(layer, (layer.from + layer.to) / 2) - 0.5) < 1e-9);
  assert.ok(Math.abs(edgeMask(layer, layer.from + (layer.to - layer.from) / 4) - 0.85) < 1e-9);
  assert.equal(edgeMask(layer, layer.to), 0);
  assert.equal(edgeMask(layer, 1), 0);
});

test('the box-blur gaussian spreads a point evenly, keeps its energy and leaves a flat field alone', () => {
  const size = 41;
  const centre = (size * size - 1) / 2;
  const point = new Float32Array(size * size);
  point[centre] = 255;
  const spread = gaussianBlur(point, size, size, 1, 3);
  assert.equal(point[centre], 255);
  assert.ok(spread[centre] < 255 && spread[centre] > spread[centre + 1] && spread[centre + 1] > spread[centre + 2]);
  for (const offset of [1, 4, size, 3 * size + 2]) assert.ok(Math.abs(spread[centre + offset] - spread[centre - offset]) < 1e-4);
  assert.ok(Math.abs(spread[centre + 2] - spread[centre + 2 * size]) < 1e-4);
  assert.ok(Math.abs(spread.reduce((sum, value) => sum + value, 0) - 255) < 0.01);

  const flat = gaussianBlur(new Float32Array(12 * 7 * 3).fill(200), 12, 7, 3, 16);
  assert.ok(flat.every((value) => Math.abs(value - 200) < 1e-3));
});

test('a still keeps a flat image its colour, solid at the caption edge and clear at the far edge', () => {
  const margin = 8;
  const width = 40 + 2 * margin;
  const height = 80 + 2 * margin;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const valid = { x0: 4, y0: 4, x1: width - 2, y1: height - 2 };
  for (let y = valid.y0; y < valid.y1; y += 1) {
    for (let x = valid.x0; x < valid.x1; x += 1) rgba.set([120, 60, 30, 255], (y * width + x) * 4);
  }
  const still = renderEdgeStill(rgba, width, height, margin, valid)!;
  assert.equal(still.length, 40 * 80 * 4);
  assert.deepEqual([...still.subarray(still.length - 4)], [120, 60, 30, 255]);
  assert.deepEqual([...still.subarray(40 * 40 * 4, 40 * 40 * 4 + 4)], [120, 60, 30, 255]);
  assert.ok(still[3] < 16);
  assert.ok(still[40 * 10 * 4 + 3] > still[3] && still[40 * 10 * 4 + 3] < 255);

  const seeThrough = new Uint8ClampedArray(width * height * 4).fill(128);
  assert.equal(renderEdgeStill(seeThrough, width, height, margin, { x0: 0, y0: 0, x1: width, y1: height }), null);
});

test('a caption counts as always shown only for the breakpoint the viewport is in', () => {
  const dataset = { captionRevealDesktop: 'hover', captionRevealTablet: 'always', captionRevealMobile: 'always' } as unknown as DOMStringMap;
  const at = (width: number) => (query: string) => width >= Number(/min-width: (\d+)px/.exec(query)![1]);
  assert.equal(captionAlwaysShown(dataset, at(1280)), false);
  assert.equal(captionAlwaysShown(dataset, at(992)), false);
  assert.equal(captionAlwaysShown(dataset, at(991)), true);
  assert.equal(captionAlwaysShown(dataset, at(768)), true);
  assert.equal(captionAlwaysShown(dataset, at(767)), true);
  assert.equal(captionAlwaysShown({ captionRevealDesktop: 'always' } as unknown as DOMStringMap, at(390)), false);
  assert.equal(captionAlwaysShown({ captionRevealDesktop: 'always' } as unknown as DOMStringMap, at(1280)), true);
});

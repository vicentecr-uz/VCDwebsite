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

const gpu = { draws: 0, deleted: 0, peaks: [] as number[], taint: false, alpha: 255 };
const fakeGl = new Proxy({}, {
  get: (_, name) => {
    if (name === 'getUniformLocation') return (_program: unknown, uniform: string) => uniform;
    if (name === 'getParameter') return () => 4096;
    if (name === 'getError') return () => 0;
    if (name === 'getShaderParameter' || name === 'getProgramParameter') return () => true;
    if (name === 'drawArrays') return () => { gpu.draws += 1; };
    if (name === 'deleteTexture') return () => { gpu.deleted += 1; };
    if (name === 'texImage2D') return () => { if (gpu.taint) throw new Error('SecurityError'); };
    if (name === 'uniform1f') return (uniform: string, value: number) => { if (uniform === 'peak') gpu.peaks.push(value); };
    return typeof name === 'string' && name === name.toUpperCase() ? 0 : () => ({});
  },
});
const flatContext = {
  clearRect: () => undefined,
  drawImage: () => undefined,
  getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, gpu.alpha]) }),
  imageSmoothingQuality: '',
  measureText: () => ({ fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 3, actualBoundingBoxAscent: 7 }),
};
(browser.HTMLCanvasElement.prototype as unknown as { getContext: (type: string) => unknown }).getContext = (type) => (type === 'webgl2' ? fakeGl : flatContext);

const { bindCaptionBacking } = await import('../../src/scripts/captionBacking');
const { edgeSigma, edgeSource } = await import('../../src/scripts/captionEdgeShader');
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
  assert.equal(parent.dataset.captionClip, '');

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
  assert.equal(parent.dataset.captionClip, undefined);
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

function blurFigure(extra = ''): { figure: HTMLElement; image: HTMLImageElement; caption: HTMLElement } {
  document.body.innerHTML = `<figure style="overflow: visible"><img class="project-media__img" src="/images/a.jpg"><span class="project-caption" data-caption-style="blur" data-caption-position="bottom-left" data-page-reveal-ready="false" ${extra}>Caption</span></figure>`;
  const figure = document.querySelector<HTMLElement>('figure')!;
  const image = document.querySelector<HTMLImageElement>('img')!;
  const caption = document.querySelector<HTMLElement>('.project-caption')!;
  setRect(figure, 0, 0, 360, 400);
  setRect(image, 0, 0, 360, 400);
  setRect(caption, 20, 360, 100, 20);
  Object.defineProperty(caption, 'offsetParent', { get: () => figure });
  Object.defineProperty(image, 'naturalWidth', { get: () => 720 });
  Object.defineProperty(image, 'naturalHeight', { get: () => 800 });
  return { figure, image, caption };
}

const settle = () => { schedule(); flush(); };

test('an image caption paints its edge on the GPU, replaces the live stack and mirror, and follows the scrim while it reveals', () => {
  const { figure, caption } = blurFigure();
  settle();
  const edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge')!;
  const canvas = edge.querySelector<HTMLCanvasElement>(':scope > .project-caption-edge__canvas')!;
  const scrim = edge.querySelector<HTMLElement>(':scope > .project-caption-edge__scrim')!;
  assert.equal(edge.dataset.shader, '');
  assert.deepEqual([canvas.width, canvas.height], [724, 182]);
  assert.deepEqual([edge.style.left, edge.style.top, edge.style.width, edge.style.height], ['-21px', '-50px', '362px', '91px']);
  assert.equal(canvas.nextElementSibling, scrim);
  assert.equal(figure.querySelector('.project-caption-mirror'), null);
  assert.equal(figure.dataset.captionClip, '');
  assert.match(figure.style.getPropertyValue('--caption-clip'), /^inset\(0px 0px 0px 0px round/);
  assert.equal(edge.querySelectorAll('.project-caption-edge__blur').length, 6);
  assert.equal(gpu.draws, 0);

  const transition = (type: string) => scrim.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { propertyName: 'opacity' }));
  transition('transitionrun');
  scrim.style.opacity = '0.25';
  flush();
  scrim.style.opacity = '0.5';
  flush();
  scrim.style.opacity = '1';
  transition('transitionend');
  assert.deepEqual(gpu.peaks, [16, 32, 64]);
  assert.equal(gpu.draws, 3);

  gpu.peaks.length = 0;
  scrim.dispatchEvent(Object.assign(new Event('transitionend', { bubbles: true }), { propertyName: 'color' }));
  flush();
  assert.deepEqual(gpu.peaks, []);

  const deleted = gpu.deleted;
  figure.remove();
  settle();
  assert.equal(gpu.deleted, deleted + 1);
});

test('an image the GPU cannot read, a transparent image, Dev Mode and a video poster keep the live stack and mirror', () => {
  const { figure, caption } = blurFigure();
  gpu.taint = true;
  try {
    settle();
  } finally {
    gpu.taint = false;
  }
  const edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge')!;
  assert.equal(edge.dataset.shader, undefined);
  assert.equal(edge.querySelector('.project-caption-edge__canvas'), null);
  assert.ok(figure.querySelector(':scope > .project-caption-mirror'));

  settle();
  assert.equal(edge.dataset.shader, '');
  assert.equal(figure.querySelector('.project-caption-mirror'), null);

  gpu.alpha = 254;
  figure.querySelector('img')!.src = 'transparent.png';
  try {
    settle();
  } finally {
    gpu.alpha = 255;
  }
  assert.equal(edge.dataset.shader, undefined);
  assert.ok(figure.querySelector(':scope > .project-caption-mirror'));

  settle();
  assert.equal(edge.dataset.shader, '');

  document.body.classList.add('is-dev-mode');
  settle();
  document.body.classList.remove('is-dev-mode');
  assert.equal(edge.dataset.shader, undefined);
  assert.equal(edge.querySelector('.project-caption-edge__canvas'), null);
  assert.ok(figure.querySelector(':scope > .project-caption-mirror'));

  settle();
  assert.equal(edge.dataset.shader, '');

  caption.dataset.captionStyle = 'scrim';
  settle();
  assert.equal(edge.dataset.shader, undefined);
  assert.equal(edge.querySelector('.project-caption-edge__canvas'), null);
  assert.equal(figure.querySelector('.project-caption-mirror'), null);

  figure.querySelector('img')!.replaceWith(Object.assign(document.createElement('video'), { poster: '/images/a.jpg' }));
  caption.dataset.captionStyle = 'blur';
  document.querySelector('video')!.className = 'project-media__img';
  settle();
  assert.equal(caption.querySelector<HTMLElement>(':scope > .project-caption-edge')!.dataset.shader, undefined);
});

test('the sigma profile starts at nothing on the far edge, peaks at the caption edge and scales with strength', () => {
  assert.equal(edgeSigma(0, 1), 0);
  assert.equal(edgeSigma(1, 1), 32);
  assert.equal(edgeSigma(1, 0), 0);
  assert.equal(edgeSigma(1, 0.5), 16);
  assert.equal(edgeSigma(2, 1), 32);
  assert.equal(edgeSigma(-1, 1), 0);
  assert.equal(edgeSigma(1, 3), 32);
  const along = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => edgeSigma(t, 1));
  assert.ok(along.every((value, index) => index === 0 || value > along[index - 1]));
  assert.ok(edgeSigma(0.5, 1) < 32 / 4);
  const over = [0, 0.25, 0.5, 0.75, 1].map((strength) => edgeSigma(0.7, strength));
  assert.ok(over.every((value, index) => index === 0 || value > over[index - 1]));
});

test('a bottom band crops the image rows under it, with extra rows above so a wide blur sees real pixels', () => {
  const box = { x: 0, y: -310, width: 360, height: 400 };
  const source = edgeSource({ atTop: false, width: 360, height: 90, box, fit: 'cover', position: '50% 50%' }, 720, 800)!;
  assert.deepEqual(source, {
    width: 720,
    height: 180,
    cropHeight: 192,
    draw: { x: 0, y: -608, width: 720, height: 800 },
    valid: { x0: 0, y0: 0, x1: 720, y1: 192 },
  });
  const tall = edgeSource({ atTop: false, width: 360, height: 100, box: { x: 0, y: -300, width: 360, height: 400 }, fit: 'cover', position: '50% 50%' }, 720, 800)!;
  assert.equal(tall.cropHeight, tall.height);
});

test('a top band keeps page orientation, so the crop starts at the band', () => {
  const box = { x: 0, y: 0, width: 360, height: 400 };
  const source = edgeSource({ atTop: true, width: 360, height: 90, box, fit: 'cover', position: '50% 50%' }, 720, 800)!;
  assert.deepEqual([source.cropHeight, source.draw.y, source.valid.y0, source.valid.y1], [192, 0, 0, 192]);
});

test('the valid rect stops where the image does, and a band the image never reaches has no source', () => {
  const frame = { x: 0, y: -310, width: 360, height: 400 };
  const reaching = edgeSource({ atTop: false, width: 360, height: 90, box: frame, fit: 'contain', position: '50% 50%' }, 720, 500)!;
  assert.deepEqual(reaching.valid, { x0: 0, y0: 0, x1: 720, y1: 42 });
  assert.equal(edgeSource({ atTop: false, width: 360, height: 90, box: frame, fit: 'contain', position: '50% 50%' }, 720, 400), null);
  assert.equal(edgeSource({ atTop: false, width: 360, height: 0, box: frame, fit: 'cover', position: '50% 50%' }, 720, 800), null);
  assert.equal(edgeSource({ atTop: false, width: 360, height: -12, box: frame, fit: 'cover', position: '50% 50%' }, 720, 800), null);
  assert.equal(edgeSource({ atTop: false, width: 360, height: 90, box: frame, fit: 'cover', position: '50% 50%' }, 0, 800), null);
});

test('object-position offsets the drawn image by percentage or length', () => {
  const box = { x: 0, y: 0, width: 300, height: 100 };
  const at = (position: string) => edgeSource({ atTop: true, width: 300, height: 100, box, fit: 'cover', position }, 600, 600)!.draw;
  assert.equal(at('50% 50%').y, -100 * 2);
  assert.equal(at('50% 0%').y, 0);
  assert.equal(at('50% 100%').y, -200 * 2);
  assert.equal(at('0px -10px').y, -10 * 2);
});

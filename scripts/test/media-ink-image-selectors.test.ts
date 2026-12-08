import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';

function extractFunction(source: string, signature: string): string {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`unterminated ${signature}`);
}

function compileFunction(source: string, signature: string, name: string, globals: Record<string, unknown> = {}) {
  const functionSource = extractFunction(source, signature);
  const compiled = new Bun.Transpiler({ loader: 'ts' }).transformSync(
    `${functionSource}\nglobalThis.__extracted = ${name};`,
  );
  const context = { ...globals };
  runInNewContext(compiled, context);
  return (context as { __extracted: Function }).__extracted;
}

function fixture(markup: string) {
  const browser = new Window();
  const { document } = browser;
  document.body.innerHTML = markup;
  return { browser, document, frame: document.querySelector<HTMLElement>('[data-carousel-frame]')! };
}

test('carousel media ink never samples video files and samples posters and images', async () => {
  const sampled: string[] = [];
  const grounded: string[] = [];
  const realInk = await import('../../src/scripts/adaptiveMediaInk');
  mock.module('../../src/scripts/adaptiveMediaInk', () => ({
    ...realInk,
    lumaGridFor: async (src: string) => { sampled.push(src); return { naturalWidth: 100, naturalHeight: 100 }; },
    groundForBox: (_box: DOMRect, frame: HTMLElement) => { grounded.push(frame.dataset.slide!); return 'dark'; },
  }));
  const { bindProjectImageCarousels } = await import('../../src/lib/projectImageCarousel');
  const browser = new Window({ url: 'http://localhost/' });
  const document = browser.document as unknown as Document;
  const globals = {
    window: browser, document, HTMLElement: browser.HTMLElement, HTMLImageElement: browser.HTMLImageElement,
    HTMLVideoElement: browser.HTMLVideoElement, DOMRect: browser.DOMRect, getComputedStyle: browser.getComputedStyle.bind(browser),
    requestAnimationFrame: browser.requestAnimationFrame.bind(browser), cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.entries(globals).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }));
  try {
    document.body.innerHTML = `<div data-project-image-carousel data-carousel-settings='{"dotsPlacement":"over"}'>
      <div data-carousel-track>
        <div data-carousel-slide><div data-carousel-frame data-slide="bare-video"><video class="project-image-grid__image" src="large.mp4"></video></div></div>
        <div data-carousel-slide><div data-carousel-frame data-slide="poster-video"><video class="project-image-grid__image" src="other.mp4" poster="poster.jpg"></video></div></div>
        <div data-carousel-slide><div data-carousel-frame data-slide="image"><img class="project-image-grid__image" src="thumb.jpg"></div></div>
      </div>
      <div data-carousel-dots><div data-carousel-dot-strip><div data-carousel-dot-window></div></div></div>
    </div>`;
    const dotWindow = document.querySelector<HTMLElement>('[data-carousel-dot-window]')!;
    dotWindow.getBoundingClientRect = () => new browser.DOMRect(0, 0, 100, 20);
    document.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
      Object.defineProperty(video, 'poster', { value: video.hasAttribute('poster') ? new URL(video.getAttribute('poster')!, document.baseURI).href : '' });
    });
    bindProjectImageCarousels(document.body);
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(sampled.map((src) => src.split('/').at(-1)).sort()).toEqual(['poster.jpg', 'thumb.jpg']);
    expect(sampled.some((src) => src.endsWith('.mp4'))).toBe(false);
    expect(grounded.sort()).toEqual(['image', 'poster-video']);
  } finally {
    previous.forEach((descriptor, key) => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
    mock.restore();
    await browser.happyDOM.close();
  }
});

test('caption and editor chip helpers ignore video-only media and find images', () => {
  const captionSource = readFileSync(new URL('../../src/scripts/bindCaptionMediaInk.ts', import.meta.url), 'utf8');
  const editorSource = readFileSync(new URL('../../src/scripts/bindEditorChipMediaInk.ts', import.meta.url), 'utf8');
  const captionImage = compileFunction(captionSource, 'function imgIn', 'imgIn');
  const editorImage = compileFunction(editorSource, 'function imageIn', 'imageIn');
  const { frame } = fixture('<div data-carousel-frame><video class="project-media__img" src="large.mp4"></video></div>');
  assert.equal(captionImage(frame), null);
  assert.equal(editorImage(frame), null);
  frame.insertAdjacentHTML('beforeend', '<img class="project-media__img" src="thumb.jpg">');
  assert.equal(captionImage(frame)?.getAttribute('src'), 'thumb.jpg');
  assert.equal(editorImage(frame)?.getAttribute('src'), 'thumb.jpg');
});

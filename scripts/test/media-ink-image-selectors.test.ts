import assert from 'node:assert/strict';
import { expect, mock, test } from 'bun:test';
import { Window } from 'happy-dom';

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

test('caption and editor chip helpers ignore video-only media and find images', async () => {
  const { imgIn: captionImage } = await import('../../src/scripts/bindCaptionMediaInk');
  const { imageIn: editorImage } = await import('../../src/scripts/bindEditorChipMediaInk');
  const { frame } = fixture('<div data-carousel-frame><video class="project-media__img" src="large.mp4"></video></div>');
  assert.equal(captionImage(frame as unknown as HTMLElement), null);
  assert.equal(editorImage(frame as unknown as HTMLElement), null);
  frame.insertAdjacentHTML('beforeend', '<img class="project-media__img" src="thumb.jpg">');
  assert.equal(captionImage(frame as unknown as HTMLElement)?.getAttribute('src'), 'thumb.jpg');
  assert.equal(editorImage(frame as unknown as HTMLElement)?.getAttribute('src'), 'thumb.jpg');
});

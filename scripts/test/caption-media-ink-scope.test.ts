import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { installDom } from './lib/globals';

test('a caption re-samples when its own image block changes, not when the rest of the page does', async () => {
  const win = new Window({ url: 'http://localhost/' });
  class SeenAtOnce {
    constructor(private readonly seen: (entries: unknown[]) => void) {}
    observe(target: Element) { this.seen([{ target, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  }
  const restore = installDom(win, { IntersectionObserver: SeenAtOnce });
  try {
    const page = win.document as unknown as Document;
    page.body.innerHTML = `<main>${['one', 'two'].map((id) => `
      <figure class="project-media" id="${id}">
        <div class="project-crop-clip"><img class="project-media__img" src="/black-token.svg"></div>
        <figcaption class="project-caption">${id}</figcaption>
      </figure>`).join('')}</main>`;
    const samples: string[] = [];
    page.querySelectorAll<HTMLElement>('.project-caption').forEach((caption) => {
      caption.getBoundingClientRect = () => { samples.push(caption.textContent!); return new win.DOMRect(0, 0, 100, 20) as unknown as DOMRect; };
    });
    const sampledAfter = async (change: () => void) => {
      samples.length = 0;
      change();
      await win.happyDOM.waitUntilComplete();
      return [...samples];
    };
    const { bindCaptionMediaInk } = await import('../../src/scripts/bindCaptionMediaInk');
    let unbind = () => {};
    assert.deepEqual(await sampledAfter(() => { unbind = bindCaptionMediaInk(); }), ['one', 'two']);
    assert.deepEqual(await sampledAfter(() => page.querySelector('main')!.append(page.createElement('div'))), []);
    assert.deepEqual(await sampledAfter(() => page.querySelector('#two .project-crop-clip')!.replaceChildren(page.querySelector('#two img')!.cloneNode())), ['two']);
    unbind();
  } finally {
    restore();
    await win.happyDOM.close();
  }
});

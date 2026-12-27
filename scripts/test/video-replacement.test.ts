import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { pageHistory } from '../../src/lib/devHistory';
import { installDom } from './lib/globals';

let page = 0;
const id = 'crop:demo:id:{"sectionId":"stable"}';
const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); pageHistory.clear(); });

async function setup() {
  const window = new Window({ url: 'http://localhost:4322' });
  const document = window.document;
  document.documentElement.classList.add('is-dev-mode');
  document.body.innerHTML = '<section data-dev-content-id="stable" data-dev-spacing-document="demo" data-dev-spacing-path="[&quot;sections&quot;,0,&quot;spacing&quot;]"><figure class="project-media project-cropped project-media--placeholder" data-dev-image-target="image" data-dev-document="demo" data-dev-image-path="[&quot;sections&quot;,0]" data-dev-image-src="placeholder.svg" data-dev-image-src-width="1600" data-dev-image-src-height="1200"><div class="project-crop-clip"><img src="/images/placeholder.svg" alt="Demo"><span class="project-media__placeholder-label">Placeholder</span></div><button data-dev-edit-trigger="image">Edit image</button></figure></section>';
  const target = document.querySelector('figure')!;
  const queued = new Map<string, any>();
  const alerts: string[] = [];
  const created: any[] = [];
  const createElement = document.createElement.bind(document);
  document.createElement = ((tag: string, options?: any) => { const element = createElement(tag, options); if (tag === 'video') created.push(element); return element; }) as typeof document.createElement;
  class Image { constructor() { const image = createElement('img'); created.push(image); return image; } }
  window.alert = (message: any) => { alerts.push(String(message)); };
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => queued.set(event.detail.id, event.detail));
  window.addEventListener('vcd:dev-pending-remove', (event: any) => queued.delete(event.detail.id));
  const restore = installDom(window, { HTMLImageElement: window.HTMLImageElement, AbortController, Image, URL });
  cleanups.push(restore);
  const module = await import(`../../src/scripts/devVideoReplacement.ts?page=${++page}`);
  module.bindVideoReplacement();
  const readers: any[] = [];
  const replace = (src: string) => {
    const event = new window.CustomEvent('vcd:dev-image-replace', { cancelable: true, detail: { target, src } });
    window.dispatchEvent(event);
    readers.push(...created.splice(0).filter((media) => !media.isConnected));
    return event;
  };
  const finish = async (index = readers.length - 1) => {
    const media = readers[index];
    Object.defineProperties(media, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 }, naturalWidth: { value: 1920 }, naturalHeight: { value: 1080 } });
    (media.onloadedmetadata ?? media.onload)?.();
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  const fail = async (index: number) => { readers[index].onerror?.(); for (let i = 0; i < 4; i++) await Promise.resolve(); };
  return { window, document, target, queued, readers, alerts, replace, finish, fail, applyMediaSource: module.applyMediaSource };
}

test('video drop stages a playable replacement, preserving frame and reversible placeholder', async () => {
  const h = await setup();
  expect(h.replace('demo.mp4').defaultPrevented).toBe(true);
  const saving = new h.window.CustomEvent('vcd:dev-before-save', { cancelable: true });
  h.window.dispatchEvent(saving);
  expect(saving.defaultPrevented).toBe(true);
  await h.finish();
  const video = h.target.querySelector('video')!;
  expect(video.controls).toBe(true);
  expect(video.playsInline).toBe(true);
  expect(h.target.classList.contains('project-cropped')).toBe(true);
  expect(h.queued.get(id).payload).toMatchObject({ src: 'demo.mp4', target: { sectionId: 'stable' }, srcWidth: 1920 });
  await pageHistory.undo();
  expect(h.target.querySelector('img')).not.toBeNull();
  expect(h.target.dataset.devImageSrc).toBe('placeholder.svg');
  expect(h.target.querySelector('img')!.hasAttribute('data-image-original')).toBe(false);
  expect(h.queued.size).toBe(0);
  await pageHistory.redo();
  expect(h.target.querySelector('video')).not.toBeNull();
  expect(h.queued.size).toBe(1);
});

test('undo after Save stages restoration, and discard restores the saved video', async () => {
  const h = await setup(); h.replace('demo.mp4'); await h.finish();
  h.queued.clear();
  h.window.dispatchEvent(new h.window.CustomEvent('vcd:dev-pending-committed', { detail: { ids: [id] } }));
  await pageHistory.undo();
  expect(h.queued.get(id).payload.src).toBe('placeholder.svg');
  h.queued.get(id).revert();
  expect(h.target.dataset.devImageSrc).toBe('demo.mp4');
});

test('video can be replaced by an image and both replacements undo in order', async () => {
  const h = await setup(); h.replace('demo.mp4'); await h.finish();
  const video = h.target.querySelector('video')!;
  const controller = h.document.createElement('media-controller');
  controller.setAttribute('data-project-video-controller', '');
  video.replaceWith(controller);
  const poster = h.document.createElement('img');
  poster.className = 'project-video-player__poster';
  poster.alt = '';
  controller.append(poster, video);
  controller.append(h.document.createElement('media-mute-button'));
  h.replace('still.png'); await h.finish();
  expect(h.target.querySelector('video')).toBeNull();
  expect(h.target.querySelector('media-controller')).toBeNull();
  expect(h.target.querySelector('img')?.getAttribute('src')).toBe('/images/still.png');
  expect(h.target.querySelector('img')?.alt).toBe('Demo');
  await pageHistory.undo();
  expect(h.target.querySelector('video')?.getAttribute('aria-label')).toBe('Demo');
  expect(h.target.dataset.devImageSrc).toBe('demo.mp4');
  await pageHistory.undo();
  expect(h.target.dataset.devImageSrc).toBe('placeholder.svg');
  expect(h.target.querySelector('img')!.hasAttribute('data-image-original')).toBe(false);
});

test('stale media completion cannot overwrite a newer drop or a departed editor', async () => {
  const h = await setup(); h.replace('first.mp4'); h.replace('second.webm');
  await h.finish(0);
  expect(h.target.dataset.devImageSrc).toBe('placeholder.svg');
  expect(h.target.querySelector('img')!.hasAttribute('data-image-original')).toBe(false);
  await h.finish(1);
  expect(h.target.dataset.devImageSrc).toBe('second.webm');
  h.replace('third.mp4');
  h.window.dispatchEvent(new h.window.CustomEvent('vcd:dev-mode-change', { detail: { active: false } }));
  await h.finish(2);
  expect(h.target.dataset.devImageSrc).toBe('second.webm');
});

test('failed metadata leaves the original media and pending crop intact', async () => {
  const h = await setup();
  const prior = { id: id, kind: 'crop', payload: { variants: { desktop: { aspect: '4:3' } } }, revert: () => {} };
  h.window.dispatchEvent(new h.window.CustomEvent('vcd:dev-pending-upsert', { detail: prior }));
  h.replace('broken.mp4');
  await h.fail(0);
  expect(h.target.dataset.devImageSrc).toBe('placeholder.svg');
  expect(h.target.querySelector('img')!.hasAttribute('data-image-original')).toBe(false);
  expect(h.queued.get(id)).toBe(prior);
  expect(h.alerts).toEqual(['This browser could not read that media. Try an MP4 with H.264 video or a WebM file.']);
  expect(h.target.hasAttribute('aria-busy')).toBe(false);
});

test('replacement skips a fading crop ghost and discard also restores earlier crop edits', async () => {
  const h = await setup();
  const ghost = h.document.createElement('div'); ghost.className = 'dev-crop-ghost';
  ghost.innerHTML = '<img src="/images/ghost.png">'; h.target.prepend(ghost);
  let reverted = false;
  h.window.dispatchEvent(new h.window.CustomEvent('vcd:dev-pending-upsert', { detail: {
    id: id, kind: 'crop', payload: { variants: { desktop: { aspect: '4:3' } } },
    revert: () => { reverted = true; expect(h.target.querySelector('.project-crop-clip > img')).not.toBeNull(); },
  } }));
  h.replace('demo.mp4'); await h.finish();
  expect(h.target.querySelector('.project-crop-clip > video')).not.toBeNull();
  expect(ghost.querySelector('img')).not.toBeNull();
  h.queued.get(id).revert();
  expect(reverted).toBe(true);
  expect(h.target.dataset.devImageSrc).toBe('placeholder.svg');
  expect(h.target.querySelector('img')!.hasAttribute('data-image-original')).toBe(false);
});


test('live source replacements refresh lightbox original and remove placeholder actions', async () => {
  const h = await setup();
  h.applyMediaSource(h.target, { src: 'detail.jpg', alt: 'Detail', srcWidth: 1000, srcHeight: 800 });
  const image = h.target.querySelector('img')!;
  expect(image.getAttribute('data-image-original')).toBe('http://localhost:4322/images/detail.jpg');
  expect(image.getAttribute('aria-label')).toBe('Open image: Detail');
  expect(image.getAttribute('tabindex')).toBe('0');
  h.applyMediaSource(h.target, { src: 'placeholder.svg', alt: '', srcWidth: 100, srcHeight: 100 });
  expect(h.target.querySelector('img')!.hasAttribute('tabindex')).toBe(false);
});

test('video fallback names never become image descriptions during replacement or undo', async () => {
  const h = await setup();
  h.target.querySelector('img')!.alt = 'Placeholder';
  h.replace('demo.mp4');
  await h.finish();
  expect(h.target.querySelector('video')!.getAttribute('aria-label')).toBe('Video');
  h.replace('still.png');
  await h.finish();
  expect(h.target.querySelector('img')!.alt).toBe('');
  await pageHistory.undo();
  await pageHistory.undo();
  expect(h.target.querySelector('img')!.alt).toBe('Placeholder');
});

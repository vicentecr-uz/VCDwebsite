import { afterEach, expect, test, mock } from 'bun:test';
import { Window } from 'happy-dom';
import { installHistoryShortcuts, pageHistory } from '../../src/lib/devHistory';
import { readTargetDims, readTargetSrc } from '../../src/lib/cropTargetSource';
import { imageDevEditAttrs, listingCoverDevEditAttrs } from '../../src/lib/projectImageFrame';
import { installDom } from './lib/globals';
import { loadCropTuner, setupCropTuner, unmountCropTuners } from './lib/cropTuner';

await loadCropTuner(mock.module);
afterEach(unmountCropTuners);

afterEach(() => pageHistory.clear());

const variants = (w: number) => JSON.stringify({ desktop: { aspect: '4:3', cx: 0.5, cy: 0.5, w } });
const gridItem = (id: string, w: number, classes = '') => `<figure class="project-image-grid__item project-responsive-image ${classes}" data-grid-item-id="${id}" data-dev-image-target data-dev-document="d" data-dev-image-path='["s",0,"items","${id}"]' data-dev-image-variants='${variants(w)}'><img src="/images/${id}.jpg"></figure>`;

function tuner(markup: string, width = 1280) {
  const h = setupCropTuner(markup, { width });
  const target = (id: string) => h.document.querySelector<HTMLElement>(`[data-grid-item-id="${id}"], #${id}`)!;
  const control = <T extends HTMLElement>(selector: string) => h.document.querySelector<T>(selector)!;
  const open = (id: string) => {
    h.panel.hidden = false;
    h.win.dispatchEvent(new h.dom.CustomEvent('vcd:dev-edit-open', { detail: { panel: h.panel, trigger: target(id) } }));
  };
  const zoomTo = (w: number) => {
    const zoom = control<HTMLInputElement>('[data-crop-zoom]');
    zoom.value = String(1 / w);
    zoom.dispatchEvent(new h.dom.Event('input'));
    zoom.dispatchEvent(new h.dom.Event('change'));
  };
  const background = (value: string) => {
    const input = control<HTMLInputElement>('[data-crop-background]');
    input.value = value;
    input.dispatchEvent(new h.dom.Event('change'));
  };
  const save = () => control<HTMLButtonElement>('[data-crop-save]').click();
  const frameWidth = (id: string) => JSON.parse(target(id).dataset.devImageVariants!).desktop.w;
  return { ...h, target, control, open, zoomTo, background, save, width: frameWidth };
}

test('restoring either of two grid images retains its responsive frame during undo and redo', async () => {
  const h = tuner(`<div class="project-image-grid">${gridItem('a', 0.8)}${gridItem('b', 0.6)}</div>`);
  h.open('a'); h.zoomTo(0.5); h.save();
  h.open('b'); h.zoomTo(1); h.save();
  expect(h.width('b')).toBe(1);
  await pageHistory.undo();
  expect(h.width('b')).toBe(0.6);
  expect(h.width('a')).toBe(0.5);
  expect(h.target('a').classList.contains('project-responsive-image')).toBe(true);
  expect(h.target('b').classList.contains('project-responsive-image')).toBe(true);
  await pageHistory.redo();
  expect(h.width('b')).toBe(1);
  expect(h.target('b').classList.contains('project-responsive-image')).toBe(true);
  expect(h.target('b').classList.contains('project-cropped')).toBe(false);
});

test('carousel slides retain their grid frame while standalone crops can be removed', async () => {
  const slide = tuner(`<div data-project-image-carousel>${gridItem('slide', 0.8, 'project-image-carousel__slide')}</div>`);
  slide.open('slide'); slide.zoomTo(0.5); slide.save();
  await pageHistory.undo();
  expect(slide.target('slide').classList.contains('project-responsive-image')).toBe(true);
  pageHistory.clear();

  const image = tuner('<figure id="image" class="project-media" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",1]\'><img src="/images/image.jpg"></figure>');
  image.open('image'); image.zoomTo(0.5); image.save();
  expect(image.target('image').classList.contains('project-cropped')).toBe(true);
  await pageHistory.undo();
  expect(image.target('image').classList.contains('project-responsive-image')).toBe(false);
  expect(image.target('image').classList.contains('project-cropped')).toBe(false);
});

function sourceImage(markup: string) {
  const win = new Window({ url: 'http://localhost:4324/' });
  const restore = installDom(win);
  win.document.body.innerHTML = markup;
  const image = win.document.querySelector('img')!;
  return { image: image as unknown as HTMLImageElement, restore, win };
}

const attrsHtml = (attrs: Record<string, string> | undefined) => Object.entries(attrs ?? {}).map(([name, value]) => `${name}='${value}'`).join(' ');

test('crop history retains the original source and dimensions after preview promotion', () => {
  const attrs = imageDevEditAttrs(true, { documentKey: 'sample-modern', path: ['sections', 0], cropId: 'image', variants: undefined, src: 'original.jpg', srcWidth: 4000, srcHeight: 4751 });
  const { image, restore, win } = sourceImage(`<figure ${attrsHtml(attrs)} data-dev-image-target><img src="http://localhost:4324/images/original.preview.webp"></figure>`);
  Object.defineProperties(image, { naturalWidth: { value: 2155 }, naturalHeight: { value: 2560 } });
  expect(readTargetSrc(image)).toBe('original.jpg');
  expect(readTargetDims(image)).toEqual({ srcWidth: 4000, srcHeight: 4751 });
  image.closest<HTMLElement>('[data-dev-image-target]')!.dataset.devImageSrc = '/images/replacement.png';
  expect(readTargetSrc(image)).toBe('replacement.png');
  restore();
  void win;
});

test('listing hover identity remains separate from the cover and its dimensions', () => {
  const attrs = listingCoverDevEditAttrs('sample-modern', 'home', { image: 'cover.jpg', hoverImage: 'hover.png', srcWidth: 4000, srcHeight: 3000 }, false);
  const { image, restore } = sourceImage(`<figure ${attrsHtml(attrs)} data-dev-image-target><img class="project-grid__img--hover" src="http://localhost:4324/images/hover.preview.webp"></figure>`);
  Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
  expect(readTargetSrc(image)).toBe('hover.png');
  expect(readTargetDims(image)).toEqual({ srcWidth: 800, srcHeight: 600 });
  restore();
});

test('page history restores each image background independently, including transparency', async () => {
  const h = tuner(`<div class="project-image-grid">${gridItem('a', 1)}${gridItem('b', 1, 'project-image-carousel__slide')}</div>`);
  h.open('a'); h.background('#ff0000'); h.save();
  h.open('b'); h.background('#0000ff'); h.save();
  h.open('a'); h.control<HTMLButtonElement>('[data-crop-background-none]').click(); h.save();
  expect(h.target('a').dataset.devImageBackground).toBe('transparent');
  expect(h.target('b').dataset.devImageBackground).toBe('#0000ff');
  await pageHistory.undo();
  expect(h.target('a').dataset.devImageBackground).toBe('#ff0000');
  expect(h.target('b').dataset.devImageBackground).toBe('#0000ff');
});

test('background control tracks a reversible change and rejects invalid colour input', async () => {
  const h = tuner(`<div class="project-image-grid">${gridItem('a', 1)}</div>`);
  h.open('a');
  h.background('#abc');
  expect(h.target('a').dataset.devImageBackground).toBe('#aabbcc');
  h.control<HTMLButtonElement>('[data-crop-background-none]').click();
  expect(h.target('a').dataset.devImageBackground).toBe('transparent');
  h.background('url(https://example.test/image)');
  expect(h.target('a').dataset.devImageBackground).toBe('transparent');
  expect(h.control('[data-crop-status]').textContent).toContain('hex colour');
  const shortcuts = new AbortController();
  installHistoryShortcuts(shortcuts.signal);
  h.document.documentElement.classList.add('is-dev-mode');
  const undo = async () => {
    h.control('[data-crop-background]').dispatchEvent(new h.dom.KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  await undo();
  expect(h.target('a').dataset.devImageBackground).toBe('#aabbcc');
  await undo();
  expect(h.target('a').dataset.devImageBackground).toBe('transparent');
  await undo();
  expect(h.target('a').dataset.devImageBackground).toBe('transparent');
  shortcuts.abort();
});

test('page history restores mobile inset and background together', async () => {
  const h = tuner('<figure id="combined" class="project-media" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",2]\'><img src="/images/combined.jpg"></figure>', 500);
  h.open('combined');
  h.control<HTMLButtonElement>('[data-crop-viewport="mobile"]').click();
  const width = h.control<HTMLSelectElement>('[data-crop-width-constrain]');
  expect(h.control('[data-crop-mobile-inset]').hidden).toBe(true);
  width.value = 'inset';
  width.dispatchEvent(new h.dom.Event('change'));
  h.background('#123456');
  h.save();
  expect(h.target('combined').dataset.mobileInset).toBe('true');
  expect(h.target('combined').dataset.devImageBackground).toBe('#123456');
  await pageHistory.undo();
  expect(h.target('combined').dataset.mobileInset).toBe('false');
  expect(h.target('combined').dataset.devImageBackground).toBe('transparent');
});

test('mobile Width resets an inherited inset and follows viewport and height changes', () => {
  const h = tuner('<figure id="photo" class="project-media" data-mobile-inset="true" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",0]\'><img src="/images/photo.jpg"></figure>', 500);
  h.open('photo');
  const width = h.control<HTMLSelectElement>('[data-crop-width-constrain]');
  const inset = h.control<HTMLOptionElement>('[data-crop-width-constrain] [value="inset"]');
  const reset = h.control<HTMLButtonElement>('[data-crop-reset-setting="width"]');
  const choose = (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new h.dom.Event('change'));
  };
  h.control<HTMLButtonElement>('[data-crop-viewport="mobile"]').click();
  expect(width.value).toBe('inset');
  expect(reset.hidden).toBe(false);
  reset.click();
  expect(width.value).toBe('text');
  expect(h.target('photo').dataset.mobileBleedEligible).toBe('false');
  expect(h.target('photo').dataset.mobileInset).toBe('false');
  expect(reset.hidden).toBe(true);
  choose(width, '80');
  expect(inset.hidden).toBe(false);
  choose(width, 'inset');
  expect(JSON.parse(h.target('photo').dataset.devConstrained!).mobile).toBe(100);
  expect(h.target('photo').dataset.mobileInset).toBe('true');
  const height = h.control<HTMLSelectElement>('[data-crop-max-vh]');
  choose(height, '80');
  expect(inset.hidden).toBe(true);
  expect(width.value).toBe('100');
  choose(height, '');
  expect(width.value).toBe('inset');
  h.control<HTMLButtonElement>('[data-crop-viewport="desktop"]').click();
  expect(inset.hidden).toBe(true);
  expect(width.value).toBe('100');
  expect(h.errors).toEqual([]);
});

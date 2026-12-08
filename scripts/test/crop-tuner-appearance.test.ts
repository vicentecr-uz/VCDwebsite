import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { bindImageReplaceControls } from '../../src/lib/imageReplaceControls';
import { createImageReplacement } from '../../src/lib/imageReplacement';
import { devEditPendingId, withDevEditTarget, canConvertCarouselToImage, canConvertImageToCarousel } from '../../src/scripts/devEditTarget';
import { imageGridConstrainedStyle, imageHasWidthConstraint, resolveImageGridConstrained, normalizeImageVariants, coverWidthFraction } from '../../src/lib/responsiveImage';
import { projectImage } from '../../src/lib/images';
import { homeStageRatioVars } from '../../src/lib/homeStageRatio.mjs';
import { syncLightboxImage } from '../../src/lib/imageLightbox';
import { setImageVariantSetting, resetImageVariantSetting, imageVariantSettingSource, imageVariantsSavePayload } from '../../src/lib/imageVariantInheritance';
import { normalizeImageBackground } from '../../src/lib/imageBackground.mjs';
import { applyImageAppearance, IMAGE_APPEARANCE_DEFAULTS, readImageAppearance } from '../../src/lib/imageAppearance.mjs';
import { isAcceptedImageFile } from '../../src/lib/imageUpload.mjs';
import { isPlaceholderSrc, syncImageSourceDims, syncPlaceholderState } from '../../src/lib/projectImageFrame';
import { cancelImagePreviewUpgrade } from '../../src/lib/imagePreviewUpgrade';
import { bindFitPlaceholderLabel } from '../../src/lib/placeholderLabel';
import { pageHistory, registerHistoryScope } from '../../src/lib/devHistory';
import { createImageCropStage, cropResizeHeight } from '../../src/lib/imageCropStage';
import { createCropWheelPanGain, createCropWheelZoomGain } from '../../src/lib/cropWheelPan';
import { createPageScope } from '../../src/lib/pageLifecycle';

const script = readFileSync(new URL('../../src/components/project/ProjectImageCropTuner.astro', import.meta.url), 'utf8')
  .split('<script>')[1].split('</script>')[0]
  .replace(/^\s*import [^;]*?;\s*$/gms, '')
  .replace(/import\.meta\.hot\?\.dispose\(disposePage\);/, '');
Object.assign(globalThis, { requestAnimationFrame: (cb: any) => setTimeout(() => cb(0), 0), cancelAnimationFrame: clearTimeout });
const compiled = new Bun.Transpiler({ loader: 'ts' }).transformSync(script);

const toggle = (attr: string) => `<label><input type="checkbox" ${attr}></label>`;
const options = (values: string[]) => values.map((value) => `<option value="${value}">${value}</option>`).join('');

function setup(target: string, hosted = false) {
  const win = new Window({ url: 'http://localhost/' });
  const { document } = win;
  document.body.innerHTML = `
    <div data-dev-panel-key="image"><div data-project-image-crop-tuner>
      <button data-crop-viewport="desktop"></button><button data-crop-viewport="tablet"></button><button data-crop-viewport="mobile"></button>
      <div data-crop-mobile-inset hidden><button data-crop-mobile-inset-value="true"></button><button data-crop-mobile-inset-value="false"></button></div>
      <div data-crop-preview><div class="tapico-crop-tuner__preview-clip"><img data-crop-image src="/images/a.jpg"></div></div>
      <div data-crop-background-wrap><input data-crop-background><button data-crop-background-swatch></button><button data-crop-background-none></button><div data-crop-background-picker></div></div>
      <div data-crop-appearance-wrap hidden>${toggle('data-crop-outline')}${toggle('data-crop-rounded')}</div>
      <select data-crop-aspect-ratio>${options(['original', '4:3', '16:9', '1:1'])}</select>
      <div data-crop-width-constrain-wrap><select data-crop-width-constrain>${options(['100', '80'])}</select></div>
      <div data-crop-height-constrain-wrap><select data-crop-max-vh>${options(['', '80'])}</select></div>
      <input data-crop-zoom type="range" min="0.1" max="1" value="1"><output data-crop-zoom-output></output>
      <div data-crop-readout></div><p data-crop-status></p>
      <button data-crop-center-x></button><button data-crop-center-y></button><button data-crop-fit></button>
      <button data-crop-constraint><span data-crop-constraint-state></span><span data-crop-constraint-icon></span></button>
      <button data-crop-save></button><button data-crop-cancel></button><button data-crop-revert></button><button data-crop-reset></button>
      <button data-crop-use-grid-default></button><button data-crop-replace-assets></button>
    </div></div>
    ${target}`;
  const panel = document.querySelector('[data-dev-panel-key]') as HTMLElement;
  const el = document.querySelector('[data-dev-image-target]') as HTMLElement;
  const img = el.querySelector('img') as HTMLImageElement;
  Object.defineProperty(img, 'complete', { value: true });
  Object.defineProperty(img, 'naturalWidth', { value: 1600 });
  Object.defineProperty(img, 'naturalHeight', { value: 1200 });
  const pending: any[] = [];
  const closed: any[] = [];
  win.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  win.addEventListener('vcd:dev-edit-close', (event: any) => closed.push(event.detail));
  const errors: unknown[] = [];
  win.addEventListener('error', (event: any) => errors.push(event.error));
  const env: any = {
    window: win, document, CustomEvent: win.CustomEvent, Event: win.Event, AbortController: win.AbortController,
    HTMLElement: win.HTMLElement, MutationObserver: win.MutationObserver, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: (callback: any) => setTimeout(() => callback(0), 0), cancelAnimationFrame: clearTimeout,
    getComputedStyle: win.getComputedStyle.bind(win), localStorage: win.localStorage, fetch: async () => ({ ok: true, json: async () => ({}) }),
    bindImageReplaceControls, createImageReplacement, devEditPendingId, withDevEditTarget, canConvertCarouselToImage, canConvertImageToCarousel,
    imageGridConstrainedStyle, imageHasWidthConstraint, resolveImageGridConstrained, normalizeImageVariants, coverWidthFraction,
    projectImage, homeStageRatioVars, syncLightboxImage, setImageVariantSetting, resetImageVariantSetting, imageVariantSettingSource, imageVariantsSavePayload,
    normalizeImageBackground, applyImageAppearance, IMAGE_APPEARANCE_DEFAULTS, readImageAppearance, isAcceptedImageFile,
    isPlaceholderSrc, syncImageSourceDims, syncPlaceholderState, cancelImagePreviewUpgrade, bindFitPlaceholderLabel,
    pageHistory, registerHistoryScope, createImageCropStage: (options: any) => createImageCropStage({ ...options, document }), cropResizeHeight, createCropWheelPanGain, createCropWheelZoomGain,
    createPageScope, LOCK_ICON: '', lockIcon: '', lockOpenIcon: '', sizeIcon: () => '',
    onPageLoad: (mount: () => void) => { mount(); return () => {}; },
  };
  void hosted;
  new Function('env', `with (env) { ${compiled} }`)(env);
  return { win, document, panel, el, pending, closed, errors, preview: document.querySelector('[data-crop-preview]') as HTMLElement };
}

const click = (input: HTMLInputElement) => { input.click(); };

test('crop tuner: open, toggle outline and rounded, Save stages appearance and closes the panel', () => {
  const h = setup('<figure class="project-media project-cropped" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",0]\'><img src="/images/a.jpg"></figure>');
  const open = () => h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-edit-open', { detail: { panel: h.panel, trigger: h.el } }));
  h.panel.hidden = false;
  open();
  const outline = h.document.querySelector('[data-crop-outline]') as HTMLInputElement;
  const rounded = h.document.querySelector('[data-crop-rounded]') as HTMLInputElement;
  expect((h.document.querySelector('[data-crop-appearance-wrap]') as HTMLElement).hidden).toBe(false);
  click(outline); click(rounded);
  expect(h.el.dataset.imageOutline).toBe('true');
  expect(h.preview.dataset.imageOutline).toBe('true');
  expect(h.preview.dataset.imageRounded).toBe('true');
  (h.document.querySelector('[data-crop-save]') as HTMLElement).click();
  expect(h.pending.at(-1).payload).toMatchObject({ outline: true, rounded: true });
  expect(h.panel.hidden).toBe(true);
  expect(h.closed).toHaveLength(1);
  expect(h.errors).toEqual([]);
});

test('crop tuner: stage image toggles off, Save stages false payload and closes the panel', () => {
  const h = setup('<div class="home-stage__slide"><figure class="home-stage__media" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",0]\'><img src="/images/a.jpg"></figure></div>');
  h.panel.hidden = false;
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-edit-open', { detail: { panel: h.panel, trigger: h.el } }));
  const outline = h.document.querySelector('[data-crop-outline]') as HTMLInputElement;
  const rounded = h.document.querySelector('[data-crop-rounded]') as HTMLInputElement;
  expect(outline.checked && rounded.checked).toBe(true);
  click(outline); click(rounded);
  expect(h.el.dataset.imageOutline).toBe('false');
  expect(h.preview.dataset.imageRounded).toBe('false');
  (h.document.querySelector('[data-crop-save]') as HTMLElement).click();
  expect(h.pending.at(-1).payload).toMatchObject({ outline: false, rounded: false });
  expect(h.panel.hidden).toBe(true);
  expect(h.errors).toEqual([]);
});

test('crop tuner: hosted commit stages the appearance payload without closing the host panel', () => {
  const h = setup('<figure class="project-media project-cropped" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",0]\'><img src="/images/a.jpg"></figure><div id="host"></div>');
  h.panel.hidden = false;
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-crop-host', { detail: { target: h.el, host: h.document.getElementById('host') } }));
  click(h.document.querySelector('[data-crop-outline]') as HTMLInputElement);
  click(h.document.querySelector('[data-crop-rounded]') as HTMLInputElement);
  const detail: any = { action: 'commit' };
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-crop-hosted', { detail }));
  expect(detail.dirty).toBe(true);
  expect(detail.blocked).toBe(false);
  expect(h.pending.at(-1).payload).toMatchObject({ outline: true, rounded: true });
  expect(h.panel.hidden).toBe(false);
  expect(h.errors).toEqual([]);
});

const RATIOS = '{"desktop":"4:3","tablet":"16:10","mobile":"16:10"}';
const stageSlide = (doc: string, active: boolean) => `<div class="home-stage__slide" data-stage-ratio='${RATIOS}'${active ? ' data-active' : ''}><figure class="home-stage__media" data-dev-image-target data-dev-document="${doc}" data-dev-image-path='["listings","home"]' data-dev-listing-cover="home" data-dev-listing-default-aspects='${RATIOS}'><img src="/images/a.jpg"></figure></div>`;
const stageFixture = () => `<div class="home-columns">${stageSlide('s', true)}${stageSlide('t', false)}</div>`;

function openStage() {
  const h = setup(stageFixture());
  h.panel.hidden = false;
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-edit-open', { detail: { panel: h.panel, trigger: h.el } }));
  const select = h.document.querySelector('[data-crop-aspect-ratio]') as HTMLSelectElement;
  const root = h.document.querySelector('.home-columns') as HTMLElement;
  const slides = [...h.document.querySelectorAll('.home-stage__slide')] as HTMLElement[];
  const choose = (value: string) => { select.value = value; select.dispatchEvent(new h.win.Event('change')); };
  const ratio = (slide: HTMLElement) => JSON.parse(slide.dataset.stageRatio!);
  return { ...h, select, root, slides, choose, ratio };
}

test('crop tuner: stage aspect edits only this slide ratio and stages a listing write', () => {
  const h = openStage();
  h.choose('16:9');
  const name = Object.keys(h.ratio(h.slides[0])).find((key) => h.ratio(h.slides[0])[key] === '16:9')!;
  expect(h.slides[0].style.getPropertyValue(`--home-stage-ratio-${name}`)).toBe('16 / 9');
  expect(h.root.style.getPropertyValue(`--home-stage-ratio-${name}`)).toBe('16 / 9');
  expect(h.ratio(h.slides[1])).toEqual(JSON.parse(RATIOS));
  expect(h.slides[1].style.getPropertyValue(`--home-stage-ratio-${name}`)).toBe('');
  (h.document.querySelector('[data-crop-save]') as HTMLElement).click();
  const layout = h.pending.find((item) => item.kind === 'layout-field');
  expect(layout.payload).toMatchObject({ document: 's', path: ['listings', 'home', 'stageRatio'] });
  expect(layout.payload.value[name]).toBe('16:9');
  expect(h.pending.filter((item) => item.kind === 'layout-field')).toHaveLength(1);
  const crop = h.pending.find((item) => item.kind === 'crop');
  for (const variant of Object.values(crop.payload.variants ?? {}) as any[]) expect(variant.aspect).toBeUndefined();
  layout.revert();
  expect(h.ratio(h.slides[0])).toEqual(JSON.parse(RATIOS));
  expect(h.errors).toEqual([]);
});

test('crop tuner: Revert restores this slide ratio', () => {
  const h = openStage();
  h.choose('16:9');
  (h.document.querySelector('[data-crop-revert]') as HTMLElement).click();
  expect(h.ratio(h.slides[0])).toEqual(JSON.parse(RATIOS));
  expect(h.root.style.getPropertyValue('--home-stage-ratio-desktop')).not.toBe('16 / 9');
});

test('crop tuner: stage rejects the original ratio', () => {
  const h = openStage();
  h.choose('original');
  expect(h.pending.some((item) => item.kind === 'layout-field')).toBe(false);
  expect((h.select.querySelector('option[value="original"]') as HTMLOptionElement).disabled).toBe(true);
});

test('crop tuner: a non-stage target still authors its aspect', () => {
  const h = setup('<figure class="project-media project-cropped" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",0]\'><img src="/images/a.jpg"></figure>');
  h.panel.hidden = false;
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-edit-open', { detail: { panel: h.panel, trigger: h.el } }));
  const select = h.document.querySelector('[data-crop-aspect-ratio]') as HTMLSelectElement;
  select.value = '16:9';
  select.dispatchEvent(new h.win.Event('change'));
  (h.document.querySelector('[data-crop-save]') as HTMLElement).click();
  expect(h.pending.some((item) => item.kind === 'layout-field')).toBe(false);
  const crop = h.pending.find((item) => item.kind === 'crop');
  expect((Object.values(crop.payload.variants) as any[]).some((variant) => variant.aspect === '16:9')).toBe(true);
});

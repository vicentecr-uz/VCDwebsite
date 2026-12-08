import { expect, test, afterEach, mock } from 'bun:test';
import { loadCropTuner, setupCropTuner as setup, unmountCropTuners } from './lib/cropTuner';

await loadCropTuner(mock.module);
afterEach(unmountCropTuners);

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

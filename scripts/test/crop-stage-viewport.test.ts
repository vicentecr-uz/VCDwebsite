import { expect, test, afterEach, mock } from 'bun:test';
import { loadCropTuner, setupCropTuner, unmountCropTuners } from './lib/cropTuner';

await loadCropTuner(mock.module);
afterEach(unmountCropTuners);

const figure = '<figure class="project-media project-cropped" data-dev-image-target data-dev-document="d" data-dev-image-path=\'["s",0]\' data-dev-image-variants=\'{"desktop":{"aspect":"4:3","cx":0.4,"cy":0.6,"w":0.75},"tablet":{"aspect":"4:3","cx":0.4,"cy":0.6,"w":0.75},"mobile":{"aspect":"4:3","cx":0.4,"cy":0.6,"w":0.75}}\'><img src="/images/a.jpg"></figure>';

function resize(h: ReturnType<typeof setupCropTuner>, width: number) {
  h.win.happyDOM.setViewport({ width, height: 800 });
  h.win.dispatchEvent(new h.win.Event('resize'));
}

const stages = (h: ReturnType<typeof setupCropTuner>) => h.document.querySelectorAll('.dev-crop-stage').length;
const selected = (h: ReturnType<typeof setupCropTuner>) => h.document.querySelector<HTMLElement>('[data-crop-viewport][aria-pressed="true"]')?.dataset.cropViewport;

test('the page stage mounts and unmounts as the selected viewport crosses the live viewport', () => {
  const h = setupCropTuner(figure);
  h.open();
  expect(stages(h)).toBe(1);

  h.document.querySelector<HTMLButtonElement>('[data-crop-viewport="mobile"]')!.click();
  expect(stages(h)).toBe(0);
  const crop = h.el.style.cssText;

  resize(h, 500);
  resize(h, 500);
  expect(stages(h)).toBe(1);
  expect(selected(h)).toBe('mobile');
  expect(h.el.style.cssText).toBe(crop);

  resize(h, 1280);
  expect(stages(h)).toBe(0);
  resize(h, 500);
  expect(stages(h)).toBe(1);
});

test('a closed tuner leaves the page alone', () => {
  const h = setupCropTuner(figure);
  resize(h, 500);
  resize(h, 1280);
  expect(stages(h)).toBe(0);
  h.open();
  expect(stages(h)).toBe(1);
});

test('home stage overlays fill the local frame even when its screen size is scaled', () => {
  const h = setupCropTuner(`<div class="home-stage__slide">${figure}</div>`);
  const frame = h.document.createElement('div');
  frame.className = 'project-crop-clip';
  frame.dataset.stageInner = '';
  h.img.replaceWith(frame);
  frame.append(h.img);
  frame.getBoundingClientRect = () => new h.win.DOMRect(0, 0, 647.68, 485.76);
  h.open();
  for (const selector of ['.dev-crop-stage', '.dev-crop-ghost']) {
    const overlay = h.el.querySelector<HTMLElement>(selector)!;
    expect(overlay.style.inset).toBe('0');
    expect(overlay.style.width).toBe('');
    expect(overlay.style.height).toBe('');
  }
});

test('the stage ghost follows an image upgrade while cropping', () => {
  const h = setupCropTuner(`<div class="home-stage__slide">${figure}</div>`);
  h.open();
  h.img.src = '/images/preview.webp';
  h.load();
  expect(h.el.querySelector<HTMLImageElement>('.dev-crop-ghost img')!.src).toBe(h.img.src);
});

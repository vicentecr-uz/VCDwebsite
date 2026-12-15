import { Window } from 'happy-dom';
import { installDom } from './globals';

const cleanups: Array<() => void> = [];
export const unmountCropTuners = () => { cleanups.splice(0).reverse().forEach((cleanup) => cleanup()); };
let mountProjectImageCropTuners: () => () => void;
export async function loadCropTuner(mockModule: (path: string, factory: () => object) => void) {
  mockModule('color-dialog-box', () => ({}));
  ({ mountProjectImageCropTuners } = await import('../../../src/scripts/projectImageCropTuner'));
}

const toggle = (attr: string) => `<label><input type="checkbox" ${attr}></label>`;
const options = (values: string[]) => values.map((value) => `<option value="${value}">${value}</option>`).join('');

export function setupCropTuner(target: string, config: { width?: number; loaded?: boolean } = {}) {
  const win = new Window({ url: 'http://localhost/', width: config.width ?? 1280, height: 800 });
  const document = win.document as unknown as Document;
  document.body.innerHTML = `
    <div data-dev-panel-key="image"><div data-project-image-crop-tuner>
      <button data-crop-viewport="desktop"></button><button data-crop-viewport="tablet"></button><button data-crop-viewport="mobile"></button>
      <div data-crop-mobile-inset hidden><button data-crop-mobile-inset-value="true"></button><button data-crop-mobile-inset-value="false"></button></div>
      <div data-crop-preview><div class="tapico-crop-tuner__preview-clip"><img data-crop-image src="/images/a.jpg"></div></div>
      <div data-crop-background-wrap><input data-crop-background><button data-crop-background-swatch></button><button data-crop-background-none></button><div data-crop-background-picker></div></div>
      <div data-crop-appearance-wrap hidden>${toggle('data-crop-outline')}${toggle('data-crop-rounded')}</div>
      <select data-crop-aspect-ratio>${options(['original', '4:3', '16:9', '1:1'])}</select>
      <div data-crop-width-constrain-wrap><button data-crop-reset-setting="width" hidden></button><select data-crop-width-constrain>${options(['100', 'inset', 'text', '80'])}</select></div>
      <div data-crop-height-constrain-wrap><select data-crop-max-vh>${options(['', '80'])}</select></div>
      <input data-crop-zoom type="range" min="0.01" max="100" step="0.005" value="1"><output data-crop-zoom-output></output>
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
  let loaded = config.loaded ?? true;
  Object.defineProperty(img, 'complete', { get: () => loaded });
  Object.defineProperty(img, 'naturalWidth', { get: () => loaded ? 1600 : 0 });
  Object.defineProperty(img, 'naturalHeight', { value: 1200 });
  const pending: any[] = [];
  const closed: any[] = [];
  win.addEventListener('vcd:dev-pending-upsert', (event: any) => pending.push(event.detail));
  win.addEventListener('vcd:dev-edit-close', (event: any) => closed.push(event.detail));
  const errors: unknown[] = [];
  win.addEventListener('error', (event: any) => errors.push(event.error));
  const restore = installDom(win, {
    AbortController: win.AbortController,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0),
    cancelAnimationFrame: clearTimeout,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });
  const dispose = mountProjectImageCropTuners();
  cleanups.push(() => { dispose(); restore(); });
  const load = () => { loaded = true; img.dispatchEvent(new (win as unknown as typeof globalThis).Event('load')); };
  const open = () => { panel.hidden = false; win.dispatchEvent(new win.CustomEvent('vcd:dev-edit-open', { detail: { panel, trigger: el } })); };
  return { load, open, img, win, dom: win as unknown as typeof globalThis, document, panel, el, pending, closed, errors, preview: document.querySelector('[data-crop-preview]') as HTMLElement };
}


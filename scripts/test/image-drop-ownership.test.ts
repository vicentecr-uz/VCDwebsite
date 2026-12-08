import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountDevImageDrop } from '../../src/scripts/devImageDrop';
import { installDom } from './lib/globals';

const ASSET = 'application/x-vcd-asset-src';
const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((cleanup) => cleanup()); });

type Options = { replacementHandled?: boolean; hiddenHome?: boolean };

function setup(options: Options = {}) {
  const win = new Window({ url: 'http://localhost:4322/' });
  const document = win.document as unknown as Document;
  document.documentElement.classList.add('is-dev-mode');
  document.body.innerHTML = `
    <div data-dev-image-drop><span data-dev-image-drop-label></span></div>
    <div data-dev-image-picker hidden data-document-key="home"><h2 class="dev-overlay__title"></h2></div>
    ${options.hiddenHome ? '<div hidden><div data-dev-project-drop-zone data-page-document="home"></div></div>' : ''}
    <main data-dev-project-drop-zone data-page-document="home-index">
      <section id="first" data-dev-spacing-document="home-index" data-dev-spacing-path='["sections",0,"spacing"]'>First</section>
      <figure id="placeholder" data-dev-image-target class="project-media--placeholder" data-dev-document="home-index" data-dev-image-path='["sections",1]'><img src="/images/placeholder.svg"></figure>
      <div id="carousel" data-dev-carousel-target data-dev-document="home-index" data-dev-carousel-path='["sections",2]'></div>
      <div id="cover" data-dev-cover-drop><img></div>
      <div id="gap"></div>
      <div id="sentinel" data-dev-spacing-document="home-index" data-dev-spacing-path='["sections",1,"spacing"]' data-dev-spacing-write-path='["trailingSpacing"]'></div>
    </main>`;
  const byId = (id: string) => document.getElementById(id)!;
  byId('first').getBoundingClientRect = () => ({ top: 100, height: 100 }) as DOMRect;
  byId('sentinel').getBoundingClientRect = () => ({ top: 220, height: 40 }) as DOMRect;
  let pointed: Element | null = null;
  document.elementFromPoint = () => pointed;

  const replacements: Array<Record<string, unknown>> = [];
  const alerts: string[] = [];
  const inserts: Array<Record<string, unknown>> = [];
  const uploads: unknown[] = [];
  win.addEventListener('vcd:dev-image-replace', (event: any) => {
    replacements.push(event.detail);
    if (options.replacementHandled) event.preventDefault();
  });
  win.addEventListener('vcd:dev-flush-pending-edits', (event: any) => event.detail.resolve());
  win.alert = (message: string) => { alerts.push(message); };
  const fetch = async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url === '/api/upload') { uploads.push(body); return { ok: true, json: async () => ({ filenames: body.files?.map((file: { filename: string }) => file.filename) ?? ['upload.png'] }) }; }
    inserts.push(body);
    return { ok: true, json: async () => ({ section: { type: 'image' } }) };
  };
  const restore = installDom(win, { fetch, AbortController: win.AbortController, HTMLImageElement: win.HTMLImageElement });
  const dispose = mountDevImageDrop();
  cleanups.push(() => { dispose(); restore(); });

  const file = (name: string, type: string) => new win.File(['x'], name, { type });
  const drag = (type: string, at: Element, init: { asset?: string; files?: File[]; point?: Element | null; relatedTarget?: Element | null } = {}) => {
    pointed = init.point === undefined ? at : init.point;
    const files = init.files ?? (init.asset ? [] : [file('photo.png', 'image/png') as unknown as File]);
    const event = new win.Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      clientX: { value: 100 }, clientY: { value: 500 }, relatedTarget: { value: init.relatedTarget ?? null },
      dataTransfer: { value: {
        types: [init.asset ? ASSET : 'Files'],
        items: files.map((entry) => ({ kind: 'file', type: entry.type })),
        files,
        dropEffect: 'none',
        getData: (format: string) => format === ASSET ? init.asset ?? '' : '',
      } },
    });
    at.dispatchEvent(event);
    return event;
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
  const dragging = () => document.documentElement.dataset.devImageDrag;
  const veil = () => byId('gap').ownerDocument.querySelector<HTMLElement>('[data-dev-image-drop]')!.dataset.active;
  return { win, document, byId, drag, file, settle, dragging, veil, replacements, alerts, inserts, uploads };
}

test('a placeholder drop is offered to the replacement flow before page routing', async () => {
  const h = setup({ replacementHandled: true });
  const photo = h.file('photo.png', 'image/png') as unknown as File;
  h.drag('drop', h.byId('placeholder'), { files: [photo] });
  await h.settle();
  expect(h.replacements).toEqual([{ target: h.byId('placeholder'), file: photo }]);
  expect(h.inserts).toEqual([]);
  expect(h.alerts).toEqual([]);
});

test('a placeholder drop wins over carousel append routing', async () => {
  const h = setup({ replacementHandled: true });
  h.byId('carousel').append(h.byId('placeholder'));
  h.drag('drop', h.byId('placeholder'));
  await h.settle();
  expect(h.replacements).toHaveLength(1);
  expect(h.inserts).toEqual([]);
});

test('an asset drop sends its source when no file is available', () => {
  const h = setup({ replacementHandled: true });
  h.drag('drop', h.byId('placeholder'), { asset: 'existing/photo.png' });
  expect(h.replacements).toEqual([{ target: h.byId('placeholder'), src: 'existing/photo.png' }]);
});

test('placeholder replacement prefers the first accepted file', () => {
  const h = setup({ replacementHandled: true });
  const image = h.file('first.png', 'image/png') as unknown as File;
  h.drag('drop', h.byId('placeholder'), { files: [h.file('notes.txt', 'text/plain') as unknown as File, image, h.file('second.jpg', 'image/jpeg') as unknown as File] });
  expect(h.replacements[0]).toMatchObject({ file: image });
});

test('an unhandled placeholder replacement stops without page routing', async () => {
  const h = setup();
  h.drag('drop', h.byId('placeholder'));
  await h.settle();
  expect(h.replacements).toHaveLength(1);
  expect(h.alerts).toEqual(['Could not replace that image. Reload the editor and try again.']);
  expect(h.inserts).toEqual([]);
});

test('entering a gallery cover leaves its drag feedback to the gallery editor', () => {
  const h = setup();
  const enter = h.drag('dragenter', h.byId('cover'));
  expect(h.dragging()).toBeUndefined();
  expect(enter.defaultPrevented).toBe(false);
  h.drag('dragenter', h.byId('gap'));
  expect(h.dragging()).toBe('true');
});

test('moving from a page gap onto a cover clears page drop feedback', () => {
  const h = setup();
  h.drag('dragenter', h.byId('gap'));
  h.drag('dragover', h.byId('gap'));
  expect(h.veil()).toBe('true');
  h.drag('dragover', h.byId('cover'));
  expect(h.dragging()).toBeUndefined();
  expect(h.veil()).toBeUndefined();
  h.drag('dragenter', h.byId('gap'));
  h.drag('dragleave', h.byId('gap'), { relatedTarget: null });
  expect(h.dragging()).toBeUndefined();
});

test('a child drop that stops propagation still clears page feedback', async () => {
  const h = setup();
  h.drag('dragenter', h.byId('gap'));
  h.drag('dragover', h.byId('gap'));
  const child = h.byId('gap');
  let childDrops = 0;
  child.addEventListener('drop', (event) => { childDrops += 1; event.stopPropagation(); });
  h.drag('drop', child, { asset: 'existing/photo.png' });
  await h.settle();
  expect(childDrops).toBe(1);
  expect(h.inserts).toEqual([]);
  expect(h.veil()).toBeUndefined();
  expect(h.dragging()).toBeUndefined();
  h.drag('drop', h.byId('first'), { asset: 'existing/photo.png' });
  await h.settle();
  expect(h.inserts).toHaveLength(1);
});

test('below a single real section appends before the trailing spacing sentinel', async () => {
  const h = setup();
  h.drag('drop', h.byId('gap'), { asset: 'existing/photo.png' });
  await h.settle();
  expect(h.inserts[0]).toMatchObject({ document: 'home-index', index: 1 });
});

for (const asset of [false, true]) {
  test(`${asset ? 'asset' : 'file'} drops on a gallery cover do not insert page blocks`, async () => {
    const h = setup();
    const drop = h.drag('drop', h.byId('cover'), asset ? { asset: 'existing/photo.png' } : {});
    await h.settle();
    expect(drop.defaultPrevented).toBe(false);
    expect(h.inserts).toEqual([]);
    expect(h.uploads).toEqual([]);
  });

  test(`${asset ? 'asset' : 'file'} drops outside covers still insert page blocks`, async () => {
    const h = setup();
    const drop = h.drag('drop', h.byId('gap'), asset ? { asset: 'existing/photo.png' } : {});
    await h.settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(h.inserts).toHaveLength(1);
    expect(h.inserts[0]).toMatchObject({ document: 'home-index', index: 1, type: 'image', ...(asset ? { srcs: ['existing/photo.png'] } : {}) });
    if (!asset) expect(h.uploads).toHaveLength(1);
  });
}

test('transactions stay on the exposed zone and reject inactive or unknown documents', async () => {
  const h = setup({ hiddenHome: true });
  const picker = h.document.querySelector<HTMLElement>('[data-dev-image-picker]')!;
  const open = (documentKey: string) => h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-image-picker-open', { detail: { documentKey, index: 0 } }));
  open('home');
  expect(picker.hidden).toBe(true);
  open('missing');
  expect(picker.hidden).toBe(true);
  h.drag('drop', h.byId('gap'), { asset: 'existing/photo.png' });
  await h.settle();
  expect(h.inserts[0]).toMatchObject({ document: 'home-index' });
});

test('insertSection keeps the captured document and index across async state changes', async () => {
  const h = setup();
  h.win.addEventListener('vcd:dev-flush-pending-edits', () => {
    h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-image-picker-open', { detail: { documentKey: 'home-index', index: 9 } }));
  }, { capture: true });
  h.drag('drop', h.byId('gap'), { asset: 'intro.png' });
  await h.settle();
  expect(h.inserts).toEqual([{ document: 'home-index', index: 1, type: 'image', srcs: ['intro.png'] }]);
});

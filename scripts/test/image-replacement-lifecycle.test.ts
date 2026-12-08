import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createImageReplacement, type ReplacementDims } from '../../src/lib/imageReplacement';

type Entry = { src: string; srcWidth: number; srcHeight: number };

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const file = new File(['png'], 'replacement.png', { type: 'image/png' });

function setup() {
  const browser = new Window();
  const document = browser.document as unknown as Document;
  const probes: Probe[] = [];
  class Probe extends EventTarget {
    src = '';
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
    decode = () => Promise.resolve();
    constructor() { super(); probes.push(this); }
    load() {
      this.complete = true;
      this.naturalWidth = 4000;
      this.naturalHeight = 2650;
      this.dispatchEvent(new Event('load'));
    }
  }
  const target = document.createElement('figure');
  target.setAttribute('data-dev-image-target', '');
  const panel = document.createElement('aside');
  panel.hidden = true;
  const saveButton = document.createElement('button');
  const status = document.createElement('p');
  const image = { src: '/images/placeholder.svg', getAttribute: () => image.src, decode: () => Promise.resolve() };
  const preview = { src: image.src, decode: () => Promise.resolve() };
  const uploads: ReturnType<typeof deferred<string>>[] = [];
  const opened: unknown[] = [];
  const state = {
    target: target as HTMLElement,
    slot: 'cover' as 'cover' | 'hover',
    sourceRevision: 1,
    draft: { src: 'placeholder.svg', srcWidth: 1600, srcHeight: 1200 } as Entry,
    undo: [] as Entry[],
    redo: [] as Entry[],
    pick: (async () => ({ srcs: [] })) as () => Promise<{ srcs?: unknown } | undefined>,
  };
  const showSource = (entry: Entry) => {
    state.sourceRevision += 1;
    image.src = `/images/${entry.src}`;
    target.dataset.devImageSrcWidth = String(entry.srcWidth);
    target.dataset.devImageSrcHeight = String(entry.srcHeight);
  };
  const applyEntry = (entry: Entry) => {
    replacement.invalidate();
    state.draft = { ...entry };
    showSource(entry);
  };
  const win = {
    Image: Probe,
    HTMLElement: browser.HTMLElement,
    CustomEvent: browser.CustomEvent,
    dispatchEvent: (event: CustomEvent) => { opened.push(event.detail); return true; },
  } as unknown as Window & typeof globalThis;
  const replacement = createImageReplacement<Entry>({
    win,
    signal: new AbortController().signal,
    saveButton,
    status,
    target: () => state.target,
    slot: () => state.slot,
    panel: () => panel,
    sourceRevision: () => state.sourceRevision,
    draftSrc: () => state.draft.src,
    previewImage: () => preview as unknown as HTMLImageElement,
    upload: () => { const job = deferred<string>(); uploads.push(job); return job.promise; },
    pickFromLibrary: () => state.pick(),
    snapshot: () => ({ ...state.draft }),
    undoStack: () => state.undo,
    redoStack: () => state.redo,
    applySource: (src: string, dims: ReplacementDims) => {
      state.undo.push({ ...state.draft });
      if (state.undo.length > 20) state.undo.shift();
      state.redo = [];
      state.draft = { src, ...dims };
      showSource(state.draft);
      preview.src = image.src;
      return image as unknown as HTMLImageElement;
    },
    finishReplacement: (dims: ReplacementDims) => {
      state.draft = { ...state.draft, ...dims };
    },
    restoreHistory: (undo: Entry[], redo: Entry[], before: Entry) => {
      state.undo = undo;
      state.redo = redo;
      applyEntry(before);
    },
  });
  const undo = () => {
    const previous = state.undo.pop();
    if (!previous) return;
    state.redo.push({ ...state.draft });
    applyEntry(previous);
  };
  const redo = () => {
    const next = state.redo.pop();
    if (!next) return;
    state.undo.push({ ...state.draft });
    applyEntry(next);
  };
  return { replacement, state, image, preview, probes, uploads, opened, target, panel, saveButton, status, undo, redo, browser };
}

test('upload blocks Save until canonical image dimensions and page decode are ready', async () => {
  const h = setup();
  h.replacement.replaceWithFile(file);
  expect(h.saveButton.disabled).toBe(true);
  expect(h.saveButton.getAttribute('aria-busy')).toBe('true');
  expect(h.saveButton.textContent).toBe('Uploading…');
  const save = new Event('vcd:dev-before-save', { cancelable: true });
  expect(h.replacement.blockSave(save)).toBe(true);
  expect(save.defaultPrevented).toBe(true);
  h.uploads[0].resolve('replacement.png'); await tick();
  expect(h.probes[0].src).toBe('/images/replacement.png');
  expect(h.state.draft.src).toBe('placeholder.svg');
  h.probes[0].load(); await tick();
  expect(h.state.draft).toEqual({ src: 'replacement.png', srcWidth: 4000, srcHeight: 2650 });
  expect(h.target.dataset.devImageSrcWidth).toBe('4000');
  expect(h.saveButton.disabled).toBe(false);
  expect(h.saveButton.hasAttribute('aria-busy')).toBe(false);
  expect(h.status.textContent).toBe('Image replaced — unsaved changes.');
  expect(h.replacement.blockSave(new Event('vcd:dev-before-save', { cancelable: true }))).toBe(false);
  h.undo();
  expect(h.state.draft).toEqual({ src: 'placeholder.svg', srcWidth: 1600, srcHeight: 1200 });
  h.redo();
  expect(h.state.draft).toEqual({ src: 'replacement.png', srcWidth: 4000, srcHeight: 2650 });
});

for (const action of ['cancel', 'switch', 'reopen', 'undo']) {
  test(`late upload cannot apply after ${action}`, async () => {
    const h = setup(); h.replacement.replaceWithFile(file);
    if (action === 'switch') h.state.target = h.browser.document.createElement('figure') as unknown as HTMLElement;
    else if (action === 'reopen') h.replacement.resetSession();
    else h.replacement.invalidate();
    h.uploads[0].resolve('late.png'); await tick();
    expect(h.probes).toHaveLength(0);
    expect(h.state.draft.src).toBe('placeholder.svg');
  });
}

test('latest upload wins when requests complete out of order', async () => {
  const h = setup(); h.replacement.replaceWithFile(file); h.replacement.replaceWithFile(file);
  h.uploads[1].resolve('newest.png'); await tick();
  h.probes[0].load(); await tick();
  h.uploads[0].resolve('old.png'); await tick();
  expect(h.state.draft.src).toBe('newest.png');
  expect(h.probes).toHaveLength(1);
});

test('preload failure leaves source and undo intact and exposes the error', async () => {
  const h = setup();
  const existing = { src: 'older.png', srcWidth: 800, srcHeight: 600 };
  h.state.undo = [existing];
  h.replacement.replaceWithFile(file); h.uploads[0].resolve('broken.png'); await tick();
  h.probes[0].dispatchEvent(new Event('error')); await tick();
  expect(h.state.draft).toEqual({ src: 'placeholder.svg', srcWidth: 1600, srcHeight: 1200 });
  expect(h.image.src).toBe('/images/placeholder.svg');
  expect(h.state.undo).toEqual([existing]);
  expect(h.status.dataset.replacementError).toBe('true');
  expect(h.status.textContent).toBe('Could not load the replacement image.');
  expect(h.saveButton.disabled).toBe(false);
  h.undo();
  expect(h.state.draft).toEqual(existing);
});

test('secondary decode failure restores source and full undo/redo history at its cap', async () => {
  const h = setup();
  const previousUndo = Array.from({ length: 20 }, (_, i) => ({ src: `old-${i}.png`, srcWidth: 100 + i, srcHeight: 50 + i }));
  const previousRedo = [{ src: 'redo.png', srcWidth: 300, srcHeight: 200 }];
  h.state.undo = structuredClone(previousUndo); h.state.redo = structuredClone(previousRedo);
  h.preview.decode = () => Promise.reject(new Error('decode failed'));
  h.replacement.replaceWithFile(file); h.uploads[0].resolve('broken.png'); await tick();
  h.probes[0].load(); await tick();
  expect(h.state.draft).toEqual({ src: 'placeholder.svg', srcWidth: 1600, srcHeight: 1200 });
  expect(h.image.src).toBe('/images/placeholder.svg');
  expect(h.target.dataset.devImageSrcWidth).toBe('1600');
  expect(h.state.undo).toEqual(previousUndo);
  expect(h.state.redo).toEqual(previousRedo);
  expect(h.status.dataset.replacementError).toBe('true');
  h.redo();
  expect(h.state.draft).toEqual(previousRedo[0]);
  h.undo(); h.undo();
  expect(h.state.draft).toEqual(previousUndo[19]);
});

test('late library cancellation cannot clear a newer upload pending state', async () => {
  const h = setup(); const pick = deferred<{ srcs: string[] }>();
  h.state.pick = () => pick.promise;
  h.replacement.replaceFromLibrary(new Event('click'));
  h.replacement.replaceWithFile(file);
  pick.resolve({ srcs: [] }); await tick();
  expect(h.replacement.isPending()).toBe(true);
  expect(h.saveButton.disabled).toBe(true);
});

test('empty library selection releases Save', async () => {
  const h = setup();
  h.replacement.replaceFromLibrary(new Event('click')); await tick();
  expect(h.replacement.isPending()).toBe(false);
  expect(h.saveButton.disabled).toBe(false);
  expect(h.status.textContent).toBe('Replacement cancelled.');
});

test('claimed replacement event cannot start another upload', () => {
  const h = setup();
  const event = new h.browser.CustomEvent('vcd:dev-image-replace', { cancelable: true, detail: { target: h.target, file } }) as unknown as CustomEvent;
  h.replacement.replaceFromRequest(event);
  expect(event.defaultPrevented).toBe(true);
  expect(h.panel.hidden).toBe(false);
  expect(h.opened).toEqual([{ trigger: h.target, panel: h.panel }]);
  expect(h.uploads).toHaveLength(1);
  h.replacement.replaceFromRequest(event);
  expect(h.uploads).toHaveLength(1);
});

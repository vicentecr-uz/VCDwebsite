import { expect, test, afterEach } from 'bun:test';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';

afterEach(unmountTextEditors);

type Pending = { id: string; kind: 'crop' | 'multiImage' | 'caption'; payload: Record<string, unknown> };

const page = `<main data-dev-project-drop-zone data-page-document="project">
  <section data-dev-spacing-document="project" data-dev-spacing-path='["sections",0,"spacing"]'><p data-dev-text-document="project" data-dev-text-path='["sections",0,"text"]'>Carousel</p></section>
</main>`;

async function setup(initial: Pending[] = []) {
  const savedItem: Record<string, unknown> = { src: 'old.png', variants: { desktop: { cx: 0.5 } }, captions: { desktop: 'Old' } };
  const savedSection = { type: 'imageCarousel', items: [savedItem] };
  const batches: any[] = [];
  let respond: (body: any) => unknown = () => ({});
  const h = await mountTextEditor(page, {
    'POST /api/content-batch': ({ body }) => {
      const parsed = JSON.parse(String(body));
      batches.push(parsed);
      for (const crop of parsed.crops ?? []) Object.assign(savedItem, { src: crop.src, variants: crop.variants });
      for (const caption of parsed.captions ?? []) Object.assign(savedItem, { captions: caption.captions, captionStyle: caption.captionStyle });
      return respond(parsed);
    },
  });
  const committed: string[][] = [];
  h.win.addEventListener('vcd:dev-pending-committed', (event: any) => committed.push(event.detail.ids));
  const reverted: string[] = [];
  const upsert = (change: Pending) => h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-pending-upsert', { detail: { ...change, revert: () => reverted.push(change.id) } }));
  initial.forEach(upsert);
  await h.settle();
  const flush = (documentKey: string) => new Promise<void>((resolve, reject) => {
    h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-flush-pending-edits', { detail: { documentKey, resolve, reject } }));
  });
  const actions = h.document.querySelector<HTMLElement>('[data-dev-text-actions]')!;
  return { ...h, batches, committed, savedSection, flush, upsert, actions, respondWith: (fn: typeof respond) => { respond = fn; } };
}

const media = (id: string, kind: Pending['kind'], document: string): Pending => ({
  id, kind, payload: { document, path: ['sections', 0, 'items', 0] },
});

test('flush persists replacement, crop, and caption before an append remount', async () => {
  const h = await setup([
    { ...media('replacement', 'crop', 'project'), payload: { document: 'project', path: ['sections', 0, 'items', 0], src: 'replacement.png' } },
    media('carousel', 'multiImage', 'project'),
    { ...media('caption', 'caption', 'project'), payload: { document: 'project', path: ['sections', 0, 'items', 0], captions: { desktop: 'Finder caption' }, captionStyle: 'white' } },
  ]);
  expect(h.actions.hidden).toBe(false);
  h.win.addEventListener('vcd:dev-before-save', () => {
    h.upsert({ ...media('replacement', 'crop', 'project'), payload: { document: 'project', path: ['sections', 0, 'items', 0], src: 'replacement.png', variants: { desktop: { cx: 0.25 } } } });
  }, { once: true });
  await h.flush('project');
  const remounted = structuredClone(h.savedSection);
  remounted.items.push({ src: 'placeholder.svg' });
  expect(remounted.items[0]).toMatchObject({
    src: 'replacement.png', variants: { desktop: { cx: 0.25 } }, captions: { desktop: 'Finder caption' },
  });
  expect(h.batches).toHaveLength(1);
  expect(h.batches[0].crops).toHaveLength(1);
  expect(h.batches[0].crops[0].src).toBe('replacement.png');
  expect(h.batches[0].multiImages).toHaveLength(1);
  expect(h.batches[0].captions).toHaveLength(1);
  expect(h.committed).toEqual([['replacement', 'carousel', 'caption']]);
  await h.settle();
  expect(h.actions.hidden).toBe(true);
  await h.flush('project');
  expect(h.batches).toHaveLength(1);
});

test('flush submits only pending media for the requested document', async () => {
  const h = await setup([media('one', 'crop', 'project'), media('other', 'caption', 'other')]);
  await h.flush('project');
  expect(h.batches[0].crops).toHaveLength(1);
  expect(h.batches[0].captions ?? []).toHaveLength(0);
  await h.flush('other');
  expect(h.batches).toHaveLength(2);
  expect(h.batches[1].captions).toHaveLength(1);
  expect(h.batches[1].crops ?? []).toHaveLength(0);
});

test('failed media batch preserves pending edits and prevents append', async () => {
  const h = await setup([media('crop', 'crop', 'project')]);
  h.respondWith(() => ({ status: 500, json: { error: 'batch failed' } }));
  let appended = false;
  await expect((async () => { await h.flush('project'); appended = true; })()).rejects.toThrow('batch failed');
  expect(appended).toBe(false);
  h.respondWith(() => ({}));
  await h.flush('project');
  expect(h.batches.at(-1).crops).toHaveLength(1);
});

test('a concurrent newer entry is not acknowledged after an older batch succeeds', async () => {
  const h = await setup([media('crop', 'crop', 'project')]);
  h.respondWith(() => { h.upsert(media('crop', 'crop', 'project')); return {}; });
  await h.flush('project');
  expect(h.committed).toEqual([]);
  h.respondWith(() => ({}));
  await h.flush('project');
  expect(h.batches).toHaveLength(2);
});

test('a canceled before-save event aborts the append flush with a clear error', async () => {
  const h = await setup([media('crop', 'crop', 'project')]);
  const cancel = (event: Event) => event.preventDefault();
  h.win.addEventListener('vcd:dev-before-save', cancel);
  await expect(h.flush('project')).rejects.toThrow('Finish the current image replacement first');
  expect(h.batches).toEqual([]);
  h.win.removeEventListener('vcd:dev-before-save', cancel);
  await h.flush('project');
  expect(h.batches[0].crops).toHaveLength(1);
});

test('text typed during an image insert flush remains pending for the next save', async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const h = await mountTextEditor(page, {
    'POST /api/content-text': () => {
      started.resolve();
      return finish.promise;
    },
  });
  const field = h.document.querySelector<HTMLElement>('[data-dev-text-document]')!;
  const flush = () => new Promise<void>((resolve, reject) => {
    h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-flush-pending-edits', { detail: { documentKey: 'project', resolve, reject } }));
  });
  field.textContent = 'First';
  const pending = flush();
  await started.promise;
  field.textContent = 'Second';
  finish.resolve();
  await pending;
  expect(field.classList.contains('is-dev-text-dirty')).toBe(true);
  await flush();
  expect(h.requests.filter(({ url }) => url === '/api/content-text').map(({ body }) => body)).toMatchObject([
    { changes: [{ value: 'First' }] },
    { changes: [{ value: 'Second' }] },
  ]);
});

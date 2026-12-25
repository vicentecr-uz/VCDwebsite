import { expect, test, afterEach } from 'bun:test';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';

afterEach(unmountTextEditors);

const page = `<main data-dev-project-drop-zone data-page-document="demo">
  <section data-dev-spacing-document="demo" data-dev-spacing-path='["sections",0,"spacing"]'><p data-dev-text-document="demo" data-dev-text-path='["sections",0,"text"]'>One</p></section>
</main>`;

type Flow = { pending?: boolean; draft?: boolean; saved?: boolean; draftSticks?: boolean; updates?: Array<{ id: string; state: string; message?: string }>; holdSave?: boolean };

async function updateFlow({ pending = false, draft = false, saved = true, draftSticks = false, updates = [{ id: 'one', state: 'succeeded' }], holdSave = false }: Flow = {}) {
  const events: string[] = [];
  let draftDirty = draft;
  let polls = 0;
  let requested = false;
  let settled = false;
  let releaseSave = () => {};
  const save = () => {
    events.push('save');
    if (holdSave) return new Promise((resolve) => { releaseSave = () => resolve({ ok: true }); });
    if (!saved) return { status: 500, json: { error: 'Disk full' } };
    if (!draftSticks) draftDirty = false;
    return { ok: true };
  };
  const h = await mountTextEditor(page, {
    'GET /api/dev-branch-update': () => {
      if (!requested || settled) return { available: true };
      events.push('wait');
      const update = updates[Math.min(polls++, updates.length - 1)];
      settled = update.id === updates.at(-1)!.id;
      return { available: true, update };
    },
    'POST /api/dev-branch-update': () => { requested = true; events.push('request'); return { ok: true, requestId: updates.at(-1)!.id }; },
    'POST /api/content-batch': save,
    'POST /api/content-text': save,
  });
  h.win.addEventListener('vcd:dev-has-draft', (event: any) => { event.detail.dirty = draftDirty; });
  h.win.addEventListener('vcd:dev-mode-request', (event: any) => events.push(event.detail.active ? 'edit' : 'leave'));
  await h.settle();
  if (pending) {
    const field = h.document.querySelector<HTMLElement>('[data-dev-text-path]')!;
    field.textContent = 'Changed';
    field.dispatchEvent(new h.win.InputEvent('input', { bubbles: true }));
  }
  const update = h.document.querySelector<HTMLButtonElement>('[data-dev-branch-update]')!;
  const status = h.document.querySelector<HTMLElement>('[data-dev-branch-update-status]')!;
  const run = async (wait = 700) => {
    update.click();
    await h.settle(wait);
    if (h.reloads()) events.push('reload');
  };
  return { ...h, events, update, status, run, releaseSave: () => releaseSave() };
}

test('saved unpublished work updates without publishing or an unnecessary save', async () => {
  const f = await updateFlow();
  await f.run();
  expect(f.events).toEqual(['leave', 'request', 'wait', 'reload']);
  expect(f.requests.some((request) => request.url === '/api/publish' && request.method === 'POST')).toBe(false);
});

test('pending editor and tuner drafts save before the authoring lease is released', async () => {
  const f = await updateFlow({ pending: true, draft: true });
  expect(f.update.textContent).toBe('Save & Update');
  await f.run();
  expect(f.events[0]).toBe('save');
  expect(f.events.filter((event) => event !== 'save')).toEqual(['leave', 'request', 'wait', 'reload']);
});

test('failed or cancelled saves never request an update or reload', async () => {
  const f = await updateFlow({ draft: true, pending: true, saved: false });
  await f.run();
  expect(f.events.filter((event) => event !== 'save')).toEqual(['edit']);
  expect(f.events).toContain('save');
  expect(f.status.textContent).toBe('Disk full');
  expect(f.update.disabled).toBe(false);
});

test('a save that leaves a tuner draft behind cancels the update', async () => {
  const f = await updateFlow({ pending: true, draft: true, draftSticks: true });
  await f.run();
  expect(f.events.filter((event) => event !== 'save')).toEqual(['edit']);
  expect(f.status.textContent).toContain('Save did not complete');
});

test('an update conflict restores Edit mode and retains the error', async () => {
  const f = await updateFlow({ updates: [{ id: 'one', state: 'failed', message: 'Conflict restored' }] });
  await f.run();
  expect(f.events).toEqual(['leave', 'request', 'wait', 'edit']);
  expect(f.status.textContent).toBe('Conflict restored');
  expect(f.update.disabled).toBe(false);
});

test('another save or publish in progress prevents an update request', async () => {
  const f = await updateFlow({ pending: true, holdSave: true });
  f.document.querySelector<HTMLButtonElement>('[data-dev-text-save]')!.click();
  await f.settle();
  expect(f.events).toEqual(['save']);
  await f.run(50);
  expect(f.events).toEqual(['save']);
  f.releaseSave();
});

test('polling rejects matching failure and ignores success for a different request', async () => {
  const f = await updateFlow({ updates: [{ id: 'old', state: 'succeeded' }, { id: 'current', state: 'failed', message: 'Restored drafts' }] });
  await f.run(1200);
  expect(f.events.filter((event) => event === 'wait')).toHaveLength(2);
  expect(f.events).not.toContain('reload');
  expect(f.status.textContent).toBe('Restored drafts');
});

async function staleTab(f: Awaited<ReturnType<typeof updateFlow>>) {
  const detail: { recover?: () => Promise<void> } = {};
  f.win.dispatchEvent(new f.win.CustomEvent('vcd:dev-tab-stale', { detail }));
  await detail.recover!();
  return f.reloads();
}

for (const scenario of [
  { name: 'clean tabs reload', pending: false, expected: 1 },
  { name: 'pending text stays in the old tab', pending: true, expected: 0 },
  { name: 'tuner-only drafts stay in the old tab', pending: false, draft: true, expected: 0 },
  { name: 'in-flight work finishes before recovery', pending: true, busy: true, expected: 0 },
]) {
  test(`focus recovery: ${scenario.name}`, async () => {
    const f = await updateFlow({ pending: scenario.pending, draft: scenario.draft, holdSave: scenario.busy });
    if (scenario.busy) {
      f.document.querySelector<HTMLButtonElement>('[data-dev-text-save]')!.click();
      await f.settle();
    }
    expect(await staleTab(f)).toBe(scenario.expected);
    f.releaseSave();
  });
}

test('dirty tab reloads only after an explicit Save clears its draft', async () => {
  const f = await updateFlow({ pending: true });
  expect(await staleTab(f)).toBe(0);
  f.document.querySelector<HTMLButtonElement>('[data-dev-text-save]')!.click();
  await f.settle(50);
  expect(f.events).toContain('save');
  expect(await staleTab(f)).toBe(1);
});

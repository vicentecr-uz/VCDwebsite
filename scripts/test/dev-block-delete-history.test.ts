import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createHistory } from '../../src/lib/devHistory';
import { createSectionCommands } from '../../src/scripts/devSectionCommands';

function setup() {
  const window = new Window();
  const document = window.document;
  Object.assign(globalThis, {
    window, document, Node: window.Node, HTMLElement: window.HTMLElement, Event: window.Event, CustomEvent: window.CustomEvent,
  });
  document.body.innerHTML = '<main data-dev-project-drop-zone data-page-document="home-index"></main><main data-dev-project-drop-zone data-page-document="home"></main>';
  window.addEventListener('vcd:section-history-reveal', (event) => event.preventDefault());
  const zone = document.querySelector('main')!;
  const blocks = ['First', 'Second', 'Third'].map((text, index) => {
    const root = document.createElement('section');
    root.id = `block-${index}`;
    root.dataset.devSpacingDocument = 'home-index';
    root.dataset.devSpacingPath = JSON.stringify(['sections', index, 'spacing']);
    root.dataset.devSpacingValue = 'section';
    root.dataset.devSectionDeletable = 'bodyText';
    root.innerHTML = `<div data-dev-text-document="home-index" data-dev-text-path='["sections",${index},"paragraphs"]'><p>${text}</p></div>`;
    zone.append(root);
    return root as unknown as HTMLElement;
  });
  const textStates: any[] = blocks.map((root, index) => ({ element: root.firstElementChild, document: 'home-index', path: ['sections', index, 'paragraphs'], kind: 'paragraphs', savedValue: [root.textContent] }));
  const spacingStates: any[] = blocks.map((element, index) => ({ element, document: 'home-index', path: ['sections', index, 'spacing'], introHeight: null }));
  const deletableSections = [...blocks];
  const pageHistory = createHistory();
  const requests: any[] = [];
  let token = 0;
  Object.assign(globalThis, {
    fetch: async (_url: string, options: any) => {
      const body = JSON.parse(options.body); requests.push(body);
      return { ok: true, json: async () => body.action === 'delete' ? { restoreToken: `receipt-${++token}` } : { section: { id: blocks[1].id } } };
    },
  });
  const commands = createSectionCommands({
    textStates, spacingStates, editorSignal: new AbortController().signal, pageHistory,
    deletableSections: () => deletableSections,
    isBusy: () => false, getSavedFormatRange: () => null, showStatus() {}, stageDetailsRows() {},
    findInsertAnchor: (index, key) => [...document.querySelector(`[data-page-document="${key}"]`)!.children]
      .find((root: any) => JSON.parse(root.dataset.devSpacingPath)[1] >= index) as unknown as HTMLElement | undefined,
    findSectionRootByIndex: () => null,
    sectionIndexFromRoot: (root) => JSON.parse(root?.dataset.devSpacingPath || '[]')[1] ?? null,
    syncPageTopSpacingControls() {}, syncSpacingCaretSuppression() {}, closeSectionMenus() {}, hideFormatBar() {},
    captureFieldHistory() {}, updateActions() {},
  });
  const env: any = { ...commands, textStates, spacingStates };
  return { ...commands, env, blocks, zone, textStates, pageHistory, requests };
}

test('trash deletion is an undoable command and redo deletes the same block repeatedly', async () => {
  const { deleteSectionAt, blocks, zone, textStates, pageHistory, env, requests } = setup();
  const secondText = textStates[1];
  await deleteSectionAt(blocks[1]);
  expect([...zone.children]).toEqual([blocks[0], blocks[2]]);
  expect(env.pendingSectionDeletes).toHaveLength(1);
  expect(pageHistory.canUndo).toBe(true);
  await pageHistory.undo();
  expect([...zone.children]).toEqual(blocks);
  expect(env.pendingSectionDeletes).toHaveLength(0);
  expect(env.textStates).toContain(secondText);
  expect(blocks[2].dataset.devSpacingPath).toBe('["sections",2,"spacing"]');
  await pageHistory.redo();
  expect([...zone.children]).toEqual([blocks[0], blocks[2]]);
  await pageHistory.undo();
  expect([...zone.children]).toEqual(blocks);
  expect(env.textStates).toHaveLength(3);
  expect(env.spacingStates).toHaveLength(3);
  expect(requests).toHaveLength(0);
});

test('deleting a section stashes its queued media edit and restores it on undo', async () => {
  const { deleteSectionAt, blocks, pageHistory, env } = setup();
  const pending = {
    id: 'multiImage:home-index:1', kind: 'multiImage',
    payload: { document: 'home-index', path: ['sections', 1, 'images', 0] },
    revert: () => {},
  };
  env.pendingMedia.set(pending.id, pending);

  await deleteSectionAt(blocks[1]);
  expect(env.pendingMedia.size).toBe(0);
  expect(env.pendingSectionDeletes[0].pendingMedia).toEqual([pending]);
  await pageHistory.undo();
  expect(env.pendingMedia.get(pending.id)?.payload.path).toEqual(['sections', 1, 'images', 0]);
});

test('deleting an earlier section shifts a surviving queued media edit and undo restores its index', async () => {
  const { deleteSectionAt, blocks, pageHistory, env } = setup();
  const pending = {
    id: 'caption:home-index:2', kind: 'caption',
    payload: { document: 'home-index', path: ['sections', 2, 'images', 1] },
    revert: () => {},
  };
  env.pendingMedia.set(pending.id, pending);

  await deleteSectionAt(blocks[1]);
  expect(env.pendingMedia.get(pending.id)?.payload.path).toEqual(['sections', 1, 'images', 1]);
  await pageHistory.undo();
  expect(env.pendingMedia.get(pending.id)?.payload.path).toEqual(['sections', 2, 'images', 1]);
});

test('global revert restores deleted sections before reverting their stashed media edits', async () => {
  const { deleteSectionAt, revertPendingSectionDeletes, revertAllPending, blocks, env } = setup();
  let reverted = false;
  env.pendingMedia.set('crop:home-index:1', {
    id: 'crop:home-index:1', kind: 'crop',
    payload: { document: 'home-index', path: ['sections', 1, 'images', 0] },
    revert: () => { reverted = true; },
  });

  await deleteSectionAt(blocks[1]);
  revertPendingSectionDeletes();
  revertAllPending();
  expect(reverted).toBe(true);
  expect(env.pendingMedia.size).toBe(0);
  expect(blocks[1].isConnected).toBe(true);
});

test('deleting an unsaved new block restores its insertion queue, content and conversion state', async () => {
  const { deleteSectionAt, blocks, pageHistory, env } = setup();
  const insert = { root: blocks[1], index: 1, type: 'bodyText', documentKey: 'home-index' };
  const conversion = { root: blocks[1], documentKey: 'home-index', previousRoot: blocks[1], previousPath: ['sections', 1], index: 1 };
  env.pendingSectionInserts.push(insert);
  env.pendingBlockConverts.push(conversion);
  await deleteSectionAt(blocks[1]);
  expect(env.pendingSectionInserts).toHaveLength(0);
  expect(env.pendingSectionDeletes).toHaveLength(0);
  await pageHistory.undo();
  expect(env.pendingSectionInserts).toEqual([insert]);
  expect(env.pendingBlockConverts).toEqual([conversion]);
  expect(blocks[1].textContent).toBe('Second');
  await pageHistory.redo();
  expect(env.pendingSectionInserts).toHaveLength(0);
  expect(env.pendingSectionDeletes).toHaveLength(0);
});

test('undo after Save queues exact restoration; redo remains undoable after another Save', async () => {
  const { deleteSectionAt, persistPendingSectionDeletes, persistPendingSectionInserts, blocks, pageHistory, env, requests } = setup();
  await deleteSectionAt(blocks[1]);
  await persistPendingSectionDeletes();
  await pageHistory.undo();
  expect(requests).toHaveLength(1);
  expect(env.pendingSectionInserts[0].restoreToken).toBe('receipt-1');
  await persistPendingSectionInserts();
  expect(requests[1]).toMatchObject({ action: 'restore', restoreToken: 'receipt-1', document: 'home-index', index: 1 });
  await pageHistory.redo();
  await persistPendingSectionDeletes();
  await pageHistory.undo();
  expect(env.pendingSectionInserts[0].restoreToken).toBe('receipt-2');
});

test('deletion stays separate from an earlier text command', async () => {
  const { deleteSectionAt, blocks, pageHistory } = setup();
  let text = 'changed';
  pageHistory.push({ label: 'Typing', undo: () => { text = 'original'; }, redo: () => { text = 'changed'; } });
  await deleteSectionAt(blocks[1]);
  await pageHistory.undo();
  expect(text).toBe('changed');
  expect(blocks[1].isConnected).toBe(true);
  await pageHistory.undo();
  expect(text).toBe('original');
  await pageHistory.redo();
  await pageHistory.redo();
  expect(text).toBe('changed');
  expect(blocks[1].isConnected).toBe(false);
});

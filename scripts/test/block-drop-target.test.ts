import { expect, test } from 'bun:test';
import { resolveBlockDrop, type DropBlock, type DropColumn } from '../../src/lib/blockDropTarget';

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
const page = box(100, 0, 900, 1000);
const columns: DropColumn[] = [
  { id: 'left', owner: 'row', rect: box(100, 300, 480, 600) },
  { id: 'right', owner: 'row', rect: box(520, 300, 900, 600) },
];
const blocks: DropBlock[] = [
  { id: 'a', container: null, rect: box(100, 0, 900, 100) },
  { id: 'b', container: null, rect: box(100, 150, 900, 250) },
  { id: 'row', container: null, rect: box(100, 300, 900, 600), kind: 'row' },
  { id: 'l1', container: 'left', rect: box(100, 300, 480, 400) },
  { id: 'l2', container: 'left', rect: box(100, 450, 480, 600) },
  { id: 'r1', container: 'right', rect: box(520, 300, 900, 600) },
  { id: 'hero', container: null, rect: box(100, 650, 900, 800), kind: 'fixed' },
];
const at = (dragId: string, grabX: number, x: number, y: number) => {
  const drop = resolveBlockDrop({ x, y, grabX, dragId, blocks, columns, page });
  if (!drop) return null;
  const { rect: _rect, ...rest } = drop;
  return rest;
};

test('a vertical drag in its own list stays an ordinary reorder', () => {
  expect(at('a', 70, 70, 200)).toBeNull();
  expect(at('a', 70, 75, 200)).toBeNull();
  expect(at('l1', 80, 110, 500)).toBeNull();
});

test('pulling a block to either edge of another places it beside that block', () => {
  expect(at('a', 70, 40, 200)).toEqual({ kind: 'beside', id: 'a', target: 'b', side: 'left' });
  expect(at('a', 70, 880, 200)).toEqual({ kind: 'beside', id: 'a', target: 'b', side: 'right' });
  expect(at('a', 70, 890, 350)).toEqual({ kind: 'beside', id: 'a', target: 'r1', side: 'right' });
  expect(at('l1', 80, 470, 500)).toEqual({ kind: 'beside', id: 'l1', target: 'l2', side: 'right' });
  expect(at('a', 70, 40, 350)).toEqual({ kind: 'beside', id: 'a', target: 'l1', side: 'left' });
  expect(at('a', 70, 500, 350)).toEqual({ kind: 'beside', id: 'a', target: 'l1', side: 'right' });
});

test('a block dragged over another container moves into it at the pointer', () => {
  expect(at('a', 70, 300, 350)).toEqual({ kind: 'move', id: 'a', to: 'left', index: 0 });
  expect(at('a', 70, 300, 420)).toEqual({ kind: 'move', id: 'a', to: 'left', index: 1 });
  expect(at('l1', 80, 700, 590)).toEqual({ kind: 'move', id: 'l1', to: 'right', index: 1 });
  expect(at('l1', 80, 300, 120)).toEqual({ kind: 'move', id: 'l1', to: null, index: 1 });
});

test('rows and blocks that cannot sit in a column are never placed beside', () => {
  expect(at('row', 70, 880, 200)).toBeNull();
  expect(at('a', 70, 880, 700)).toBeNull();
});

test('a page zone lists its own blocks, not the ones inside its columns', async () => {
  const { Window } = await import('happy-dom');
  const { getSectionRoots, queryZone } = await import('../../src/scripts/devSectionPaths');
  const root = new Window().document.createElement('div');
  const block = (key: string, index: number, inner = '') =>
    `<div data-dev-spacing-document="${key}" data-dev-spacing-path='["sections",${index},"spacing"]' data-dev-content-id="${key}-${index}">${inner}</div>`;
  root.innerHTML = `<div data-dev-project-drop-zone data-page-document="page">${
    block('page', 0, `<div data-dev-project-drop-zone data-block-container="col">${block('page:block:col', 0)}${block('page:block:col', 1)}</div>`)
  }${block('page', 1)}</div>`;
  const page = root.firstElementChild as unknown as HTMLElement;
  const column = page.querySelector('[data-block-container]') as unknown as HTMLElement;
  expect(getSectionRoots(page).map((el) => el.dataset.devContentId)).toEqual(['page-0', 'page-1']);
  expect(getSectionRoots(column).map((el) => el.dataset.devContentId)).toEqual(['page:block:col-0', 'page:block:col-1']);
  expect(queryZone(root as unknown as HTMLElement, '[data-dev-content-id]').map((el) => el.dataset.devContentId)).toEqual(['page-0', 'page-1']);
});

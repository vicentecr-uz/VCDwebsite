import { expect, test, afterEach } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';

afterEach(unmountTextEditors);
import { createHistory, pageHistory } from '../../src/lib/devHistory';

const source = readFileSync(new URL('../../src/scripts/sectionNavEditor.ts', import.meta.url), 'utf8');
const start = source.indexOf('        (historyScope ?? pageHistory).push(');
const end = source.indexOf('        } });', start);
if (start < 0 || end < 0) throw new Error('Could not extract section history command');
const command = source.slice(start, end + '        } });'.length);

for (const active of [true, false]) {
  test(`production outline command restores state with section mode ${active ? 'open' : 'closed'}`, async () => {
    const pageHistory = createHistory();
    let text = 'edited';
    pageHistory.push({ label: 'Text', undo: () => { text = 'original'; }, redo: () => { text = 'edited'; } });
    const historyScope = pageHistory.scope();
    const block = { value: 'Research QA' };
    const otherBlock = { value: 'Other' };
    const calls: string[] = [];
    const env = {
      historyScope, pageHistory, block, before: { value: 'Research' }, current: { value: 'Research QA' },
      mergeKey: undefined, touched: new Map(), activeBlock: otherBlock,
      capture: (target: typeof block) => ({ ...target }),
      restore: (state: typeof block) => { block.value = state.value; },
      isActive: () => active, liveBlock: () => block,
      CustomEvent,
      window: { dispatchEvent: (event: CustomEvent) => {
        expect(event.type).toBe('vcd:section-history-reveal');
        expect(event.detail.block).toBe(block);
        calls.push('reveal');
      } },
      syncDevSectionOutlineSidebar: () => calls.push('sidebar'),
      renderSelection: () => calls.push('selection'), stage: () => calls.push('stage'),
    };
    new Function('env', `with (env) { ${command} }`)(env);
    await historyScope.undo();
    expect(block.value).toBe('Research');
    expect(env.activeBlock).toBe(active ? block : otherBlock);
    expect(env.touched.get(block)).toEqual({ value: 'Research QA' });
    expect(calls).toEqual(['sidebar', 'selection', 'stage', 'reveal']);
    await historyScope.undo();
    expect(text).toBe('edited');
    env.activeBlock = otherBlock;
    await historyScope.redo();
    expect(block.value).toBe('Research QA');
    expect(env.activeBlock).toBe(active ? block : otherBlock);
    expect(calls).toEqual(['sidebar', 'selection', 'stage', 'reveal', 'sidebar', 'selection', 'stage', 'reveal']);
    await pageHistory.undo();
    await pageHistory.undo();
    expect(text).toBe('original');
  });
}

test('drag reorder undoes and redoes section order and responsive spacing in one step', async () => {
  const values = [{ desktop: 'none', tablet: 'none', mobile: 'none' }, { desktop: 'section', tablet: 'group', mobile: 'related' }, { desktop: 'related', tablet: 'group', mobile: 'related' }];
  const block = (index: number) => `<section id="s${index}" class="project-stack" data-dev-spacing-document="sabi" data-dev-spacing-path='["sections",${index},"spacing"]' data-dev-spacing-value="${values[index].desktop}" data-dev-spacing-values='${JSON.stringify(values[index])}'><p>Block ${index}</p></section>`;
  const h = await mountTextEditor(`<main data-dev-project-drop-zone data-page-document="sabi">${[0, 1, 2].map(block).join('')}</main>`);
  const zone = h.document.querySelector<HTMLElement>('[data-dev-project-drop-zone]')!;
  const before = [0, 1, 2].map((index) => h.document.getElementById(`s${index}`)!);
  const after = [before[1], before[2], before[0]];
  const place = (order: HTMLElement[]) => order.forEach((element) => zone.append(element));
  const classes = () => before.map((element) => element.className);
  const initial = classes();
  place(after);
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-section-reordered', { detail: {
    document: 'sabi', before, after, moved: before[0], destinationSide: 'after',
    restoreOrder: (direction: string) => place(direction === 'before' ? before : after),
  } }));
  const reordered = classes();
  expect(reordered).not.toEqual(initial);
  await pageHistory.undo();
  expect([...zone.children]).toEqual(before);
  expect(classes()).toEqual(initial);
  await pageHistory.undo();
  expect(classes()).toEqual(initial);
  await pageHistory.redo();
  expect([...zone.children]).toEqual(after);
  expect(classes()).toEqual(reordered);
});

test('pending section order identifies the dragged block and survives a structural refresh', () => {
  const editor = readFileSync(new URL('../../src/components/DevSectionReorderEditor.astro', import.meta.url), 'utf8');
  const start = editor.indexOf('  const pendingReorderRoots');
  const code = new Bun.Transpiler({ loader: 'ts' }).transformSync(
    editor.slice(start, editor.indexOf('  const controller', start)),
  );
  const roots = [{ id: 0 }, { id: 1 }, { id: 2 }];
  let order = [roots[1], roots[2], roots[0]];
  let event: CustomEvent | undefined;
  const stage = new Function('env', `with (env) { ${code}; return syncPending; }`)({
    documentKey: 'sabi', baselineOrder: [0, 1, 2], baselineOrders: new Map([['sabi', [0, 1, 2]]]),
    dropZone: () => ({ classList: { add() {}, remove() {} } }),
    captureSectionOrder: () => order.map((root) => root.id),
    getSectionRootsInDomOrder: () => order,
    ordersMatch: (left: number[], right: number[]) => JSON.stringify(left) === JSON.stringify(right),
    syncDevSectionOutlineSidebar() {}, getDevSectionOutline: () => [],
    window: { dispatchEvent: (next: CustomEvent) => { event = next; } },
  });
  stage(undefined, undefined, roots[0]);
  expect(event?.detail.root).toBe(roots[0]);
  expect(event?.detail.payload.order).toEqual([1, 2, 0]);
  stage();
  expect(event?.detail.root).toBe(roots[0]);
  order = roots;
  stage();
  expect(event?.type).toBe('vcd:dev-pending-remove');
});

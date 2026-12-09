import { expect, test, afterEach } from 'bun:test';
import { Window } from 'happy-dom';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';
import { renderAstro } from './lib/astroComponents.mjs';
import { installDom } from './lib/globals';
import { pageHistory } from '../../src/lib/devHistory';
import { disposeDevSectionOutlineSync, getDevSectionOutline, initDevSectionOutlineSync, setDevSectionOutline } from '../../src/scripts/devSectionOutlineSync';
import { initSectionNavEditor } from '../../src/scripts/sectionNavEditor';
import { syncSectionOrderPending } from '../../src/scripts/sectionOrderPending';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await unmountTextEditors();
});

function mountDom(body: string) {
  const win = new Window({ url: 'http://localhost/' });
  win.document.body.innerHTML = body;
  const Option = function (text: string, value: string) {
    const option = win.document.createElement('option');
    option.textContent = text;
    option.value = value;
    return option;
  };
  const restore = installDom(win, { Option, fetch: async () => ({ ok: true }) });
  cleanups.push(async () => {
    disposeDevSectionOutlineSync();
    pageHistory.clear();
    restore();
    await win.happyDOM.abort();
  });
  return win as unknown as typeof globalThis;
}

function mountSectionNav() {
  const win = mountDom(`<nav data-site-outline><ul data-site-outline-list></ul></nav>
    <div data-section-nav-root data-section-nav-document="fixture" data-section-nav-outline-only="true"></div>
    <main data-section-nav-main>
      <section id="research" class="section-block"><h2 class="project-section-title">Research</h2></section>
      <section id="other" class="section-block"><h2 class="project-section-title">Other</h2></section>
    </main>
    <div data-section-nav-editor><div data-dev-overlay data-dev-panel-key="section-nav" hidden>
      <select data-nav-block></select><input type="checkbox" data-nav-as-group><input type="checkbox" data-nav-as-section>
      <div class="section-nav-editor__field"><input data-nav-group-label></div><div class="section-nav-editor__field"><input data-nav-section-label></div>
      <div data-nav-title-vis></div><button data-nav-undo></button><button data-nav-redo></button><button data-nav-done></button>
    </div></div>`);
  const doc = win.document;
  doc.documentElement.classList.add('is-dev-mode', 'show-section-nav-editor');
  const events: string[] = [];
  const reveals: string[] = [];
  const pending: Array<{ type: string; detail: { payload?: { outline: Array<{ label: string }> } } }> = [];
  win.addEventListener('vcd:section-nav-sidebar-synced', () => events.push('sidebar'));
  for (const type of ['vcd:dev-pending-upsert', 'vcd:dev-pending-remove']) {
    win.addEventListener(type, (event) => { events.push('pending'); pending.push({ type, detail: (event as CustomEvent).detail }); });
  }
  win.addEventListener('vcd:section-history-reveal', (event) => { events.push('reveal'); reveals.push((event as CustomEvent).detail.block.id); });
  let text = 'edited';
  pageHistory.push({ label: 'Text', undo: () => { text = 'original'; }, redo: () => { text = 'edited'; } });
  const dispose = initSectionNavEditor()!;
  cleanups.push(dispose);
  const research = doc.getElementById('research')!;
  const other = doc.getElementById('other')!;
  const panel = doc.querySelector<HTMLElement>('[data-dev-panel-key]')!;
  const sectionToggle = panel.querySelector<HTMLInputElement>('[data-nav-as-section]')!;
  const sectionLabel = panel.querySelector<HTMLInputElement>('[data-nav-section-label]')!;
  const setMode = (open: boolean) => {
    doc.documentElement.classList.toggle('show-section-nav-editor', open);
    win.dispatchEvent(new win.CustomEvent('vcd:section-nav-editor-change'));
  };
  return {
    win, research, other, events, reveals, pending, text: () => text, setMode,
    label: () => getDevSectionOutline().find((entry) => entry.anchor === 'research')?.label,
    sidebar: () => doc.querySelector('[data-site-outline-list]')!.textContent?.trim(),
    lastPending: () => pending.at(-1),
    activeBlock: () => doc.querySelector('.is-section-nav-active')?.id ?? null,
    undo: () => { panel.querySelector<HTMLButtonElement>('[data-nav-undo]')!.click(); return settle(); },
    redo: () => { panel.querySelector<HTMLButtonElement>('[data-nav-redo]')!.click(); return settle(); },
    edit: () => {
      research.click();
      sectionToggle.checked = true;
      sectionToggle.dispatchEvent(new win.Event('change', { bubbles: true }));
      sectionLabel.value = 'Research QA';
      sectionLabel.dispatchEvent(new win.Event('input', { bubbles: true }));
    },
  };
}

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('undoing an outline edit with section mode open restores the label, selects its block and stages the change after a save', async () => {
  const f = mountSectionNav();
  f.edit();
  expect(f.label()).toBe('Research QA');
  expect(f.sidebar()).toBe('Research QA');
  f.win.dispatchEvent(new f.win.CustomEvent('vcd:dev-pending-committed', { detail: {} }));
  f.other.click();
  expect(f.activeBlock()).toBe('other');
  f.events.length = 0;

  await f.undo();
  expect(f.label()).toBe('Research');
  expect(f.sidebar()).toBe('Research');
  expect(f.activeBlock()).toBe('research');
  expect(f.reveals).toEqual(['research']);
  expect(f.lastPending()?.type).toBe('vcd:dev-pending-upsert');
  expect(f.lastPending()?.detail.payload?.outline.map((entry) => entry.label)).toEqual(['Research']);
  expect(f.events.indexOf('sidebar')).toBe(0);
  expect(f.events.at(-1)).toBe('reveal');
  expect(f.events.indexOf('pending')).toBeLessThan(f.events.length - 1);

  await f.undo();
  expect(f.label()).toBeUndefined();
  await f.undo();
  expect(f.text()).toBe('edited');

  f.other.click();
  await f.redo();
  expect(f.label()).toBe('Research');
  expect(f.activeBlock()).toBe('research');
  await f.redo();
  expect(f.label()).toBe('Research QA');
  expect(f.reveals).toEqual(['research', 'research', 'research', 'research']);

  for (let i = 0; i < 3; i++) await pageHistory.undo();
  expect(f.label()).toBeUndefined();
  expect(f.text()).toBe('original');
});

test('undoing an outline edit with section mode closed restores the label without moving the selection', async () => {
  const f = mountSectionNav();
  f.edit();
  f.win.dispatchEvent(new f.win.CustomEvent('vcd:dev-pending-committed', { detail: {} }));
  f.other.click();
  f.setMode(false);
  f.events.length = 0;

  await pageHistory.undo();
  expect(f.label()).toBe('Research');
  expect(f.sidebar()).toBe('Research');
  expect(f.activeBlock()).toBeNull();
  expect(f.reveals).toEqual(['research']);
  expect(f.lastPending()?.type).toBe('vcd:dev-pending-upsert');
  expect(f.events.at(-1)).toBe('reveal');

  await pageHistory.redo();
  expect(f.label()).toBe('Research QA');
  expect(f.reveals).toEqual(['research', 'research']);
  f.setMode(true);
  expect(f.activeBlock()).toBe('other');

  for (let i = 0; i < 3; i++) await pageHistory.undo();
  expect(f.label()).toBeUndefined();
  expect(f.text()).toBe('original');
});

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

const renderBlock = (name: string, props: Record<string, unknown>) =>
  renderAstro(new URL(`../../src/components/project/${name}.astro`, import.meta.url), { props });

const responsiveStack = async () => {
  const dev = process.env.DEV;
  process.env.DEV = 'true';
  const markup = await Promise.all([
    renderBlock('ProjectBodyText', { paragraphs: ['First'], documentKey: 'knife', pathPrefix: ['sections', 0, 'paragraphs'], spacing: { desktop: 'none', tablet: 'group', mobile: 'related' }, contentId: 's0' }),
    renderBlock('ProjectSectionTitle', { title: 'Second', document: 'knife', sectionPath: ['sections', 1], spacing: { desktop: 'section', tablet: 'group', mobile: 'related' }, contentId: 's1' }),
    renderBlock('ProjectDivider', { documentKey: 'knife', sectionPath: ['sections', 2], spacing: { desktop: 'related', tablet: 'major', mobile: 'section' }, contentId: 's2' }),
  ]).finally(() => { if (dev === undefined) delete process.env.DEV; else process.env.DEV = dev; });
  const h = await mountTextEditor(`<main data-dev-project-drop-zone data-page-document="knife">${markup.join('')}</main>`);
  const zone = h.document.querySelector<HTMLElement>('[data-dev-project-drop-zone]')!;
  const stack = () => [...zone.querySelectorAll<HTMLElement>(':scope > [data-dev-spacing-document]')];
  const blocks = stack();
  blocks.forEach((element, index) => { element.id = `s${index}`; });
  expect(blocks.map((element) => element.dataset.devSectionDeletable)).toEqual(['bodyText', 'sectionTitle', 'divider']);
  const classes = () => blocks.map((element) => element.className);
  const order = () => stack().map((element) => element.id);
  return { h, zone, blocks, classes, order, initial: classes() };
};

test('undoing a drag restores the first block\'s tablet and mobile spacing exactly', async () => {
  const { h, zone, blocks, classes, order, initial } = await responsiveStack();
  expect(blocks[0].classList).toContain('project-stack--tablet-group');
  const after = [blocks[1], blocks[2], blocks[0]];
  const place = (sequence: HTMLElement[]) => sequence.forEach((element) => zone.append(element));
  place(after);
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-section-reordered', { detail: {
    document: 'knife', before: blocks, after, moved: blocks[0], destinationSide: 'after',
    restoreOrder: (direction: string) => place(direction === 'before' ? blocks : after),
  } }));
  const reordered = classes();
  await pageHistory.undo();
  expect(order()).toEqual(['s0', 's1', 's2']);
  expect(classes()).toEqual(initial);
  await pageHistory.redo();
  expect(order()).toEqual(['s1', 's2', 's0']);
  expect(classes()).toEqual(reordered);
  await pageHistory.undo();
  expect(classes()).toEqual(initial);
});

test('undoing a block added above the first block restores its tablet and mobile spacing exactly', async () => {
  const { h, classes, order, initial } = await responsiveStack();
  h.document.querySelector<HTMLButtonElement>('#s0 > [data-dev-spacing-control] [data-dev-section-type="bodyText"]:not([data-dev-section-intro])')!.click();
  await h.settle(150);
  expect(order()).toHaveLength(4);
  await pageHistory.undo();
  await h.settle();
  expect(order()).toEqual(['s0', 's1', 's2']);
  expect(classes()).toEqual(initial);
  await pageHistory.redo();
  await h.settle();
  await pageHistory.undo();
  await h.settle();
  expect(order()).toEqual(['s0', 's1', 's2']);
  expect(classes()).toEqual(initial);
});

test('undoing a first-block delete restores every block\'s tablet and mobile spacing exactly', async () => {
  const { h, blocks, classes, order, initial } = await responsiveStack();
  h.win.dispatchEvent(new h.win.CustomEvent('vcd:dev-section-delete-request', { detail: blocks[0] }));
  await h.settle();
  expect(order()).toEqual(['s1', 's2']);
  await pageHistory.undo();
  await h.settle();
  expect(order()).toEqual(['s0', 's1', 's2']);
  expect(classes()).toEqual(initial);
  await pageHistory.redo();
  await h.settle();
  await pageHistory.undo();
  await h.settle();
  expect(order()).toEqual(['s0', 's1', 's2']);
  expect(classes()).toEqual(initial);
});

test('pending section order identifies the dragged block, survives a structural refresh, and rebuilds the sidebar on return to baseline', () => {
  const block = (index: number) => `<section id="s${index}" class="section-block" data-dev-spacing-document="sabi" data-dev-spacing-path='["sections",${index},"spacing"]'><h2 class="project-section-title">Block ${index}</h2></section>`;
  const win = mountDom(`<nav data-site-outline><ul data-site-outline-list></ul></nav>
    <div data-section-nav-root data-section-nav-document="sabi"></div>
    <main data-section-nav-main data-dev-project-drop-zone data-page-document="sabi">${[0, 1, 2].map(block).join('')}</main>`);
  const doc = win.document;
  initDevSectionOutlineSync();
  setDevSectionOutline([0, 1, 2].map((index) => ({ kind: 'section', id: `section-${index}`, label: `Block ${index}`, anchor: `s${index}` })));
  const zone = doc.querySelector<HTMLElement>('[data-dev-project-drop-zone]')!;
  const roots = [0, 1, 2].map((index) => doc.getElementById(`s${index}`)!);
  const events: Array<{ type: string; detail: { root?: HTMLElement; payload?: { order: number[] } } }> = [];
  for (const type of ['vcd:dev-pending-upsert', 'vcd:dev-pending-remove']) {
    win.addEventListener(type, (event) => events.push({ type, detail: (event as CustomEvent).detail }));
  }
  const baselines = new Map<string, number[]>();
  const pendingRoots = new Map<string, HTMLElement>();
  const sync = (moved?: HTMLElement) => syncSectionOrderPending(baselines, pendingRoots, 'sabi', zone, () => {}, moved);
  const sidebar = () => [...doc.querySelectorAll('[data-site-outline-list] a')].map((link) => link.textContent);

  expect(sync()).toEqual([0, 1, 2]);
  expect(sidebar()).toEqual(['Block 0', 'Block 1', 'Block 2']);
  zone.append(roots[0]);
  sync(roots[0]);
  expect(events.at(-1)?.detail.root?.id).toBe('s0');
  expect(events.at(-1)?.detail.payload?.order).toEqual([1, 2, 0]);
  expect(zone.classList.contains('is-section-order-dirty')).toBe(true);
  expect(sidebar()).toEqual(['Block 1', 'Block 2', 'Block 0']);
  sync();
  expect(events.at(-1)?.detail.root?.id).toBe('s0');
  zone.prepend(roots[0]);
  sync();
  expect(events.at(-1)?.type).toBe('vcd:dev-pending-remove');
  expect(zone.classList.contains('is-section-order-dirty')).toBe(false);
  expect(sidebar()).toEqual(['Block 0', 'Block 1', 'Block 2']);
});

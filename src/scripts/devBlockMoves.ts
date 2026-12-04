import { navigate, transitionEnabledOnThisPage } from 'astro:transitions/client';
import { pageHistory } from '../lib/devHistory';
import { COLUMN_CHILD_TYPES } from '../lib/blockTree.mjs';
import { BLOCK_REFRESH } from './persistentNavigation';
import { getSectionRootsInDomOrder } from './devSectionPaths';
import { resolveBlockDrop, type BlockDrop, type DropBlock, type DropColumn } from '../lib/blockDropTarget';

const blockTypes = (zone: HTMLElement): Record<string, string> => {
  try { return JSON.parse(zone.dataset.devBlockTypes || '{}'); } catch { return {}; }
};

const placeable = (type: string | undefined) => type === undefined || COLUMN_CHILD_TYPES.includes(type);

function readPage(dragRoot: HTMLElement) {
  const own = dragRoot.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]');
  const page = own?.dataset.blockContainer ? own.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]') : own;
  const dragId = dragRoot.dataset.devContentId;
  if (!own || !page?.dataset.devBlockTypes || !page.dataset.pageDocument || !dragId) return null;
  if (!placeable(blockTypes(own)[dragId])) return null;
  return { page, dragId, document: page.dataset.pageDocument };
}

function measure(page: HTMLElement) {
  const blocks: DropBlock[] = [];
  const columns: DropColumn[] = [];
  const types = blockTypes(page);
  const collect = (zone: HTMLElement, container: string | null) => getSectionRootsInDomOrder(zone).forEach((root) => {
    const id = root.dataset.devContentId;
    if (!id || root.classList.contains('dev-section-drop-indicator')) return;
    const isColumns = container === null && root.classList.contains('project-columns');
    blocks.push({ id, container, rect: root.getBoundingClientRect(), ...(isColumns ? { kind: 'row' as const } : container !== null || placeable(types[id]) ? {} : { kind: 'fixed' as const }) });
    if (!isColumns) return;
    root.querySelectorAll<HTMLElement>(':scope > [data-block-container]').forEach((column) => {
      columns.push({ id: column.dataset.blockContainer!, owner: id, rect: column.getBoundingClientRect() });
      collect(column, column.dataset.blockContainer!);
    });
  });
  collect(page, null);
  return { blocks, columns, page: page.getBoundingClientRect() };
}

export function createBlockDropTracker() {
  let session: { context: NonNullable<ReturnType<typeof readPage>>; grabX: number; x: number; y: number } | null = null;
  let drop: BlockDrop | null = null;
  let frame = 0;
  let line: HTMLElement | null = null;
  const paint = () => {
    document.documentElement.classList.toggle('is-block-drop-target', Boolean(drop));
    if (!drop) { line?.classList.remove('is-visible'); return; }
    if (!line) {
      line = document.createElement('div');
      line.className = 'dev-block-drop-line';
      line.setAttribute('aria-hidden', 'true');
      document.body.append(line);
    }
    Object.assign(line.style, {
      left: `${drop.rect.left}px`, top: `${drop.rect.top}px`,
      width: `${drop.rect.right - drop.rect.left}px`, height: `${drop.rect.bottom - drop.rect.top}px`,
    });
    line.classList.add('is-visible');
  };
  const tick = () => {
    frame = 0;
    if (!session) return;
    const { context } = session;
    drop = resolveBlockDrop({ x: session.x, y: session.y, grabX: session.grabX, dragId: context.dragId, ...measure(context.page) });
    paint();
    frame = requestAnimationFrame(tick);
  };
  return {
    start(dragRoot: HTMLElement, x: number, y: number) {
      const context = readPage(dragRoot);
      if (!context) return;
      session = { context, grabX: x, x, y };
      frame ||= requestAnimationFrame(tick);
    },
    setPointer(x: number, y: number) {
      if (session) Object.assign(session, { x, y });
    },
    stop() {
      const result = session && drop ? { drop, document: session.context.document } : null;
      cancelAnimationFrame(frame);
      frame = 0;
      session = null;
      drop = null;
      line?.remove();
      line = null;
      document.documentElement.classList.remove('is-block-drop-target');
      return result;
    },
  };
}

const postBlocks = async (body: Record<string, unknown>) => {
  const response = await fetch('/api/content-blocks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok !== true) throw new Error(String(payload.error || 'Could not move that block.'));
  return payload as { before: unknown; after: unknown };
};

const savePending = async () => {
  const detail: { result?: Promise<boolean> } = {};
  window.dispatchEvent(new CustomEvent('vcd:dev-save-request', { detail }));
  if (detail.result && !(await detail.result)) throw new Error('Save your changes before moving that block.');
};

async function refreshPage(revealId?: string) {
  const scrollY = window.scrollY;
  if (!transitionEnabledOnThisPage()) {
    sessionStorage.setItem('vcd-dev-scroll-y', String(scrollY));
    window.location.reload();
    return;
  }
  const loaded = new Promise<void>((resolve) => document.addEventListener('astro:page-load', () => resolve(), { once: true }));
  document.addEventListener('astro:after-swap', () => {
    window.scrollTo(0, scrollY);
    if (!revealId) return;
    document.querySelector<HTMLElement>(`[data-dev-content-id="${CSS.escape(revealId)}"]`)
      ?.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' });
  }, { once: true });
  await navigate(window.location.href, { history: 'replace', info: BLOCK_REFRESH });
  await loaded;
  window.dispatchEvent(new Event('vcd:dev-content-written'));
}

export async function commitBlockDrop(documentKey: string, drop: BlockDrop, dragRoot: HTMLElement) {
  const { rect: _rect, kind, ...op } = drop;
  dragRoot.style.visibility = 'hidden';
  let saved = false;
  try {
    await savePending();
    saved = true;
    const { before, after } = await postBlocks({ document: documentKey, ops: [{ op: kind, ...op }] });
    await refreshPage(drop.id);
    const undo = async () => {
      await savePending();
      await postBlocks({ document: documentKey, restore: before, expect: after });
      await refreshPage(drop.id);
      setTimeout(() => pageHistory.clear());
    };
    pageHistory.push({ label: 'Move block', undo, redo: () => {} });
  } catch (error) {
    dragRoot.style.visibility = '';
    window.dispatchEvent(new CustomEvent('vcd:edit-toast', {
      detail: { message: error instanceof Error ? error.message : 'Could not move that block.', icon: 'warning' },
    }));
    if (saved) await refreshPage();
  }
}

export async function tidyColumns() {
  const empty = document.querySelector<HTMLElement>('[data-block-container]:not(:has(> [data-dev-content-id]))');
  const documentKey = empty?.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]')?.dataset.pageDocument;
  if (!documentKey) return;
  await postBlocks({ document: documentKey, ops: [{ op: 'tidy' }] });
  await refreshPage();
}

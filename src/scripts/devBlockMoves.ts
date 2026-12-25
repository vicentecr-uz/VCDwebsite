import { pageHistory, type HistoryCommand } from '../lib/devHistory';
import { COLUMN_CHILD_TYPES, MAX_COLUMNS } from '../lib/blockTree.mjs';
import { BlockRefresh } from '../lib/persistentPageSwap';
import { getSectionRootsInDomOrder } from './devSectionPaths';
import { resolveBlockDrop, sideBand, type BlockDrop, type Box, type DropBlock, type DropColumn } from '../lib/blockDropTarget';

const blockTypes = (zone: HTMLElement): Record<string, string> => {
  try { return JSON.parse(zone.dataset.devBlockTypes || '{}'); } catch { return {}; }
};

const placeable = (type: string | undefined) => type === undefined || COLUMN_CHILD_TYPES.includes(type);

const SQUEEZE = 'dev-block-drop-squeeze';
const SHIFT = 'dev-block-drop-shift';
const TARGET = 'is-block-drop-target';
const LANDING = 'is-block-drop-landing';
let landing = 0;
const EASE_MS = 180;
const GLIDE_MS = 240;
const HOLD_REACH_PX = 96;

const box = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
const px = (value: number) => `${value}px`;

function spaceGroup(zone: HTMLElement) {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--space-group)';
  zone.append(probe);
  const width = probe.offsetWidth;
  probe.remove();
  return width;
}

function readPage(dragRoot: HTMLElement) {
  const own = dragRoot.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]');
  const page = own?.dataset.blockContainer ? own.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]') : own;
  const dragId = dragRoot.dataset.devContentId;
  if (!own || !page?.dataset.devBlockTypes || !page.dataset.pageDocument || !dragId) return null;
  if (dragRoot.dataset.devIntro === 'true' || !placeable(blockTypes(own)[dragId])) return null;
  return { page, dragRoot, dragId, document: page.dataset.pageDocument, size: dragRoot.getBoundingClientRect(), gap: spaceGroup(page) };
}

function measure(page: HTMLElement) {
  const blocks: DropBlock[] = [];
  const columns: DropColumn[] = [];
  const types = blockTypes(page);
  const collect = (zone: HTMLElement, container: string | null) => getSectionRootsInDomOrder(zone).forEach((root) => {
    const id = root.dataset.devContentId;
    if (!id || root.classList.contains('dev-section-drop-indicator')) return;
    const isColumns = container === null && root.classList.contains('project-columns');
    blocks.push({ id, container, rect: box(root.getBoundingClientRect()), ...(isColumns ? { kind: 'row' as const } : container !== null || (placeable(types[id]) && root.dataset.devIntro !== 'true') ? {} : { kind: 'fixed' as const }) });
    if (!isColumns) return;
    root.querySelectorAll<HTMLElement>(':scope > [data-block-container]').forEach((column) => {
      columns.push({ id: column.dataset.blockContainer!, owner: id, rect: box(column.getBoundingClientRect()) });
      collect(column, column.dataset.blockContainer!);
    });
  });
  collect(page, null);
  return { blocks, columns, page: box(page.getBoundingClientRect()) };
}

type Context = NonNullable<ReturnType<typeof readPage>>;
type Preview = {
  key: string;
  slot: () => Box;
  holds?: (x: number, y: number) => boolean;
  covers?: (x: number, y: number) => boolean;
  shifted?: () => { ids: Set<string>; by: number };
  clear: () => void;
};

const easing = new WeakMap<HTMLElement, number>();
function ease(element: HTMLElement, className: string, from: Record<string, string>, to: Record<string, string>) {
  const names = [...new Set([...Object.keys(from), ...Object.keys(to)])];
  const previous = names.map((name) => [name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name)] as const);
  for (const [name, value] of Object.entries(from)) element.style.setProperty(name, value);
  void element.offsetWidth;
  const token = (easing.get(element) ?? 0) + 1;
  easing.set(element, token);
  element.classList.add(className);
  for (const [name, value] of Object.entries(to)) element.style.setProperty(name, value);
  return (instant = false) => {
    if (instant) element.classList.remove(className);
    for (const [name, value, priority] of previous) {
      if (value) element.style.setProperty(name, value, priority);
      else element.style.removeProperty(name);
    }
    window.setTimeout(() => { if (easing.get(element) === token) element.classList.remove(className); }, EASE_MS + 40);
  };
}

function remembered(element: HTMLElement) {
  const first = box(element.getBoundingClientRect());
  const scrolled = window.scrollY;
  return () => {
    const now = element.getBoundingClientRect();
    const moved = scrolled - window.scrollY;
    return {
      left: Math.min(first.left, now.left), right: Math.max(first.right, now.right),
      top: Math.min(first.top + moved, now.top), bottom: Math.max(first.bottom + moved, now.bottom),
    };
  };
}

function fillVacatedRow({ dragRoot, gap: fallback }: Context) {
  const source = dragRoot.parentElement?.closest<HTMLElement>('[data-block-container]');
  const row = source?.parentElement;
  if (!source || !row || source.querySelectorAll(':scope > [data-dev-content-id]').length !== 1) return null;
  if (window.matchMedia('(max-width: 40em)').matches) return null;
  const columns = [...row.querySelectorAll<HTMLElement>(':scope > [data-block-container]')];
  const staying = columns.filter((entry) => entry !== source);
  if (!staying.length) return null;
  const gap = Number.parseFloat(getComputedStyle(row).columnGap) || fallback;
  const total = row.getBoundingClientRect().width;
  const before = (total - (columns.length - 1) * gap) / columns.length;
  const after = (total - (staying.length - 1) * gap) / staying.length;
  const undo = staying.map((entry, index) => ease(entry, SQUEEZE,
    { position: 'relative', left: '0px', width: px(before) },
    { left: px(index * (after + gap) - columns.indexOf(entry) * (before + gap)), width: px(after) }));
  return { row, clear: (instant = false) => undo.forEach((restore) => restore(instant)) };
}

function fittedHeight({ dragRoot, size }: Context, width: number) {
  if (!size.width || !width) return size.height;
  return dragRoot.classList.contains('project-block--text')
    ? Math.min(size.height * 3, size.height * size.width / width)
    : size.height * width / size.width;
}

const rowOf = (block: HTMLElement | null) => block?.parentElement?.closest<HTMLElement>('[data-block-container]')?.parentElement ?? null;
const sameRow = ({ page, dragRoot }: Context, target: string) => {
  const row = rowOf(dragRoot);
  return row !== null && row === rowOf(page.querySelector<HTMLElement>(`[data-dev-content-id="${CSS.escape(target)}"]`));
};

const blockById = (page: HTMLElement, id: string) => page.querySelector<HTMLElement>(`[data-dev-content-id="${CSS.escape(id)}"]`);

function previewBeside(drop: Extract<BlockDrop, { kind: 'beside' }>, context: Context, key: string): Preview | null {
  const target = blockById(context.page, drop.target);
  if (!target || window.matchMedia('(max-width: 40em)').matches) return null;
  const left = drop.side === 'left';
  const column = target.parentElement?.closest<HTMLElement>('[data-block-container]');
  const row = column?.parentElement;
  const anchor = column ?? target;
  const frame = row ?? context.page;
  const start = box(anchor.getBoundingClientRect());
  const reach = remembered(row ?? target);
  const band = sideBand(start);
  const undo: Array<() => void> = [];
  let width: number;
  let offset: number;
  if (column && row) {
    const columns = [...row.querySelectorAll<HTMLElement>(':scope > [data-block-container]')];
    const source = context.dragRoot.parentElement?.closest<HTMLElement>('[data-block-container]');
    const vacated = source?.parentElement === row && source.querySelectorAll(':scope > [data-dev-content-id]').length === 1 ? source : null;
    const staying = columns.filter((entry) => entry !== vacated);
    if (staying.filter((entry) => entry.querySelector(':scope > [data-dev-content-id]')).length >= MAX_COLUMNS) return null;
    const gap = Number.parseFloat(getComputedStyle(row).columnGap) || context.gap;
    const at = staying.indexOf(column) + (left ? 0 : 1);
    width = (row.getBoundingClientRect().width - staying.length * gap) / (staying.length + 1);
    offset = at * (width + gap);
    if (!vacated) undo.push(ease(row, SQUEEZE, { 'padding-right': '0px' }, { 'padding-right': px(width + gap) }));
    staying.forEach((entry, index) => {
      const shift = (index + (index >= at ? 1 : 0) - columns.indexOf(entry)) * (width + gap);
      if (shift) undo.push(ease(entry, SQUEEZE, { position: 'relative', left: '0px' }, { left: px(shift) }));
    });
  } else {
    const zone = context.page.getBoundingClientRect();
    width = (zone.width - context.gap) / 2;
    offset = left ? 0 : width + context.gap;
    undo.push(ease(target, SQUEEZE,
      { width: px(start.right - start.left), 'margin-left': px(start.left - zone.left), 'margin-right': 'auto' },
      { width: px(width), 'margin-left': px(left ? width + context.gap : 0) }));
  }
  const height = fittedHeight(context, width);
  const slot = () => {
    const outer = frame.getBoundingClientRect();
    const top = (row ?? target).getBoundingClientRect();
    return { left: outer.left + offset, right: outer.left + offset + width, top: top.top, bottom: top.top + Math.max(top.height, height) };
  };
  return {
    key,
    slot,
    holds: (x, y) => {
      const area = slot();
      const span = reach();
      if (y < Math.min(area.top, span.top) || y > Math.max(area.bottom, span.bottom)) return false;
      const edge = left ? start.left : start.right;
      return (x >= area.left - band && x <= area.right + band) || (x >= edge - HOLD_REACH_PX && x <= edge + HOLD_REACH_PX);
    },
    clear: () => undo.forEach((restore) => restore()),
  };
}

function previewMove(drop: Extract<BlockDrop, { kind: 'move' }>, context: Context, key: string): Preview | null {
  const zone = drop.to === null ? context.page : context.page.querySelector<HTMLElement>(`[data-block-container="${CSS.escape(drop.to)}"]`);
  if (!zone) return null;
  const siblings = getSectionRootsInDomOrder(zone).filter((root) => root.dataset.devContentId && root !== context.dragRoot);
  const height = fittedHeight(context, zone.getBoundingClientRect().width);
  const room = height + context.gap;
  const next = siblings[drop.index];
  const last = siblings.at(-1);
  const sides = () => { const rect = zone.getBoundingClientRect(); return { left: rect.left, right: rect.right, start: rect.top }; };
  const reach = remembered(zone);
  const covers = drop.to === null ? undefined : (x: number, y: number) => {
    const span = reach();
    return x >= span.left && x <= span.right && y >= span.top && y <= span.bottom;
  };
  if (next) {
    const margin = Number.parseFloat(getComputedStyle(next).marginTop) || 0;
    const clear = ease(next, SHIFT, { 'margin-top': px(margin) }, { 'margin-top': px(margin + room) });
    return {
      key,
      covers,
      slot: () => {
        const { left, right } = sides();
        const top = next.getBoundingClientRect().top - room;
        return { left, right, top, bottom: top + height };
      },
      shifted: () => ({
        ids: new Set(siblings.slice(drop.index).map((root) => root.dataset.devContentId!)),
        by: (Number.parseFloat(getComputedStyle(next).marginTop) || 0) - margin,
      }),
      clear,
    };
  }
  const padding = Number.parseFloat(getComputedStyle(zone).paddingBottom) || 0;
  const clear = ease(zone, SHIFT, { 'padding-bottom': px(padding) }, { 'padding-bottom': px(padding + room) });
  return {
    key,
    covers,
    slot: () => {
      const { left, right, start } = sides();
      const top = last ? last.getBoundingClientRect().bottom + context.gap : start;
      return { left, right, top, bottom: top + height };
    },
    clear,
  };
}

function unshift(measured: ReturnType<typeof measure>, { ids, by }: { ids: Set<string>; by: number }) {
  if (!by) return;
  const raise = (rect: Box) => ({ ...rect, top: rect.top - by, bottom: rect.bottom - by });
  const moved = new Set(measured.columns.filter((column) => ids.has(column.owner)).map((column) => column.id));
  measured.columns.forEach((column) => { if (moved.has(column.id)) column.rect = raise(column.rect); });
  measured.blocks.forEach((block) => {
    if (ids.has(block.id) || (block.container !== null && moved.has(block.container))) block.rect = raise(block.rect);
  });
}

export type BlockDropRelease = { drop: BlockDrop; document: string; slot: () => Box; settle: () => void; cancel: () => void };

export function createBlockDropTracker() {
  let session: { context: Context; grabX: number; x: number; y: number } | null = null;
  let drop: BlockDrop | null = null;
  let preview: Preview | null = null;
  let filled: ReturnType<typeof fillVacatedRow> = null;
  let frame = 0;
  let slot: HTMLElement | null = null;
  const removeSlot = () => {
    const element = slot;
    slot = null;
    if (!element) return;
    element.classList.remove('is-visible');
    window.setTimeout(() => element.remove(), EASE_MS);
  };
  const paint = () => {
    document.documentElement.classList.toggle(TARGET, Boolean(preview));
    if (!preview) { slot?.classList.remove('is-visible'); return; }
    if (!slot) {
      slot = document.createElement('div');
      slot.className = 'dev-block-drop-slot';
      slot.setAttribute('aria-hidden', 'true');
      document.body.append(slot);
    }
    const area = preview.slot();
    Object.assign(slot.style, { left: px(area.left), top: px(area.top), width: px(area.right - area.left), height: px(area.bottom - area.top) });
    slot.classList.add('is-visible');
  };
  const tick = () => {
    frame = 0;
    if (!session) return;
    const { context, x, y, grabX } = session;
    if (!preview?.holds?.(x, y)) {
      const measured = measure(context.page);
      if (preview?.shifted) unshift(measured, preview.shifted());
      const found = resolveBlockDrop({ x, y, grabX, dragId: context.dragId, ...measured });
      const held = drop?.kind === 'move' ? drop : null;
      const next = !found && held && preview?.covers?.(x, y)
        ? { ...held, index: measured.blocks.filter((block) => block.container === held.to && block.id !== context.dragId && (block.rect.top + block.rect.bottom) / 2 < y).length }
        : found;
      const key = JSON.stringify(next);
      const fills = Boolean(next) && !(next!.kind === 'beside' && sameRow(context, next!.target));
      if (!fills && filled) { filled.clear(Boolean(next)); filled = null; }
      if (key !== preview?.key) {
        preview?.clear();
        preview = !next ? null : next.kind === 'beside' ? previewBeside(next, context, key) : previewMove(next, context, key);
      }
      drop = preview ? next : null;
      if (drop && fills && !filled) filled = fillVacatedRow(context);
      if (!drop && filled) { filled.clear(); filled = null; }
    }
    paint();
    frame = requestAnimationFrame(tick);
  };
  const end = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    session = null;
    drop = null;
    preview = null;
    filled = null;
  };
  return {
    start(dragRoot: HTMLElement, x: number, y: number) {
      this.stop();
      const context = readPage(dragRoot);
      if (!context) return;
      session = { context, grabX: x, x, y };
      frame = requestAnimationFrame(tick);
    },
    setPointer(x: number, y: number) {
      if (session) Object.assign(session, { x, y });
    },
    release(): BlockDropRelease | null {
      if (!session || !drop || !preview) { this.stop(); return null; }
      const held = preview;
      const row = filled;
      landing += 1;
      document.documentElement.classList.add(LANDING);
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        landing -= 1;
        if (!landing) document.documentElement.classList.remove(LANDING);
      };
      const result = { drop, document: session.context.document, slot: held.slot, settle, cancel: () => { held.clear(); row?.clear(); settle(); } };
      end();
      removeSlot();
      document.documentElement.classList.remove(TARGET);
      return result;
    },
    stop() {
      if (!session) return;
      preview?.clear();
      filled?.clear();
      end();
      removeSlot();
      document.documentElement.classList.remove(TARGET);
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

async function refreshPage(info = new BlockRefresh(), revealId?: string) {
  const scrollY = window.scrollY;
  const { navigate, transitionEnabledOnThisPage } = await import('astro:transitions/client');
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
  await navigate(window.location.href, { history: 'replace', info });
  await loaded;
  window.dispatchEvent(new Event('vcd:dev-content-written'));
}

type Move = { document: string; id: string; label: string; before: unknown; after: unknown; refresh: BlockRefresh };
const moves: Move[] = [];
let applied = 0;

const forgetMoves = () => { moves.length = 0; applied = 0; };
let refreshing = false;
document.addEventListener('astro:before-preparation', (event) => {
  refreshing = (event as Event & { info?: unknown }).info instanceof BlockRefresh;
});
document.addEventListener('astro:after-swap', () => { if (!refreshing) forgetMoves(); });

async function replay(move: Move, forward: boolean) {
  await savePending();
  await postBlocks({ document: move.document, restore: forward ? move.after : move.before, expect: forward ? move.before : move.after });
  applied += forward ? 1 : -1;
  await refreshPage(move.refresh, move.id);
}

export function seedMoveHistory() {
  const command = (move: Move): HistoryCommand => ({ label: move.label, undo: () => replay(move, false), redo: () => replay(move, true) });
  pageHistory.seed(moves.slice(0, applied).map(command), moves.slice(applied).reverse().map(command));
}

async function commitOps({ document, id, label, ops, ready }: Pick<Move, 'document' | 'id' | 'label'> & { ops: unknown[]; ready?: Promise<unknown> }) {
  const { before, after } = await postBlocks({ document, ops });
  await ready;
  moves.length = applied;
  const refresh = new BlockRefresh();
  moves.push({ document, id, label, before, after, refresh });
  applied = moves.length;
  await refreshPage(refresh);
}

const toastFailure = (error: unknown, fallback: string) => window.dispatchEvent(new CustomEvent('vcd:edit-toast', {
  detail: { message: error instanceof Error ? error.message : fallback, icon: 'warning' },
}));

const GLIDE = 'dev-block-drop-glide';
const GLIDE_STYLES = ['position', 'left', 'top', 'width', 'margin', 'z-index', 'pointer-events'];

export async function commitBlockDrop(release: BlockDropRelease, dragRoot: HTMLElement, from: DOMRect) {
  const { drop, document: documentKey } = release;
  Object.assign(dragRoot.style, { position: 'fixed', left: px(from.left), top: px(from.top), width: px(from.width), margin: '0', zIndex: '100', pointerEvents: 'none' });
  void dragRoot.offsetWidth;
  const to = release.slot();
  dragRoot.classList.add(GLIDE);
  Object.assign(dragRoot.style, { left: px(to.left), top: px(to.top), width: px(to.right - to.left) });
  const glided = new Promise((resolve) => window.setTimeout(resolve, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : GLIDE_MS));
  let saved = false;
  try {
    await savePending();
    saved = true;
    const { kind, ...op } = drop;
    await commitOps({ document: documentKey, id: drop.id, label: 'Move block', ops: [{ op: kind, ...op }], ready: glided });
    release.settle();
  } catch (error) {
    dragRoot.classList.remove(GLIDE);
    GLIDE_STYLES.forEach((name) => dragRoot.style.removeProperty(name));
    release.cancel();
    toastFailure(error, 'Could not move that block.');
    if (saved) await refreshPage();
  }
}

const ROW_OPS = {
  duplicate: { label: 'Duplicate block', failure: 'Could not duplicate that block.' },
  delete: { label: 'Delete block', failure: 'Could not delete that block.' },
};

export async function changeRow(root: HTMLElement, op: keyof typeof ROW_OPS) {
  const zone = root.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]');
  const documentKey = zone?.dataset.pageDocument;
  const id = root.dataset.devContentId;
  if (!documentKey || !id) return;
  try {
    await savePending();
    await commitOps({ document: documentKey, id, label: ROW_OPS[op].label, ops: [{ op, id }] });
  } catch (error) {
    toastFailure(error, ROW_OPS[op].failure);
  }
}

export async function tidyColumns() {
  const empty = document.querySelector<HTMLElement>('[data-block-container]:not(:has(> [data-dev-content-id]))');
  const documentKey = empty?.parentElement?.closest<HTMLElement>('[data-dev-project-drop-zone]')?.dataset.pageDocument;
  if (!documentKey) return;
  await postBlocks({ document: documentKey, ops: [{ op: 'tidy' }] });
  forgetMoves();
  await refreshPage();
}

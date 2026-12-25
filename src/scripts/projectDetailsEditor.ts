import { pageHistory } from '../lib/devHistory';
import { placeBeside } from '../lib/floatingLayer';
import { sectionEditTarget } from './devEditTarget';
import { isDevContentEditing } from './devSectionMount';

type DetailsTextState = { element: HTMLElement; path: Array<string | number>; savedValue: string | string[] };
type DetailsChange = {
  id: string;
  kind: 'project-details-rows';
  payload: Record<string, unknown>;
  revert: () => void;
  prepare?: () => Record<string, unknown>;
  root?: HTMLElement;
};
type SavedDetailsChange = Pick<DetailsChange, 'payload' | 'prepare' | 'root'>;

export function initProjectDetailsEditor<S extends DetailsTextState>({
  textStates, pendingMedia, editorSignal, pageScope, cleanText, renderValue, registerTextStates, detachSectionStates,
  insertSectionAt, updateActions, captureFieldHistory, getActionsBusy, readApiJson,
}: {
  textStates: S[];
  pendingMedia: { set(id: string, change: DetailsChange): unknown; delete(id: string): unknown };
  editorSignal: AbortSignal;
  pageScope: { add(cleanup: () => void): void; frame(callback: FrameRequestCallback): number; listen(target: EventTarget, type: string, listener: (event: Event) => void, options?: AddEventListenerOptions): void };
  cleanText: (value: string) => string;
  renderValue: (state: S, value: S['savedValue']) => void;
  registerTextStates: (root: HTMLElement) => void;
  detachSectionStates: (element: HTMLElement) => void;
  insertSectionAt: (anchor: HTMLElement, type: 'divider' | 'projectDetails', options: { spacing: 'group' | 'related' }) => { root: HTMLElement } | null | undefined;
  updateActions: () => void;
  captureFieldHistory: () => void;
  getActionsBusy: () => boolean;
  readApiJson: (response: Response) => Promise<Record<string, unknown>>;
}) {
  type DetailsSnapshot = { rows: HTMLElement[]; fields: S[] };
  const detailsBaselines = new Map<HTMLElement, DetailsSnapshot>();
  const detailsPendingIds = new WeakMap<HTMLElement, string>();
  const detailsSnapshot = (root: HTMLElement): DetailsSnapshot => ({
    rows: [...root.querySelectorAll<HTMLElement>('[data-project-details-row]')],
    fields: textStates.filter((state) => root.querySelector('dl')?.contains(state.element)),
  });
  const readProjectDetailsRows = (root: HTMLElement) => detailsSnapshot(root).rows.map((row) => ({
    label: cleanText(row.querySelector('[data-project-details-label]')?.textContent ?? ''),
    value: cleanText(row.querySelector('[data-project-details-value]')?.textContent ?? ''),
  }));
  const syncProjectDetailsRowPaths = (root: HTMLElement) => {
    const sectionPath = JSON.parse(root.dataset.devSpacingPath || '[]').slice(0, -1);
    detailsSnapshot(root).rows.forEach((row, index) => {
      for (const name of ['label', 'value']) {
        const field = row.querySelector<HTMLElement>(`[data-project-details-${name}]`);
        if (!field) continue;
        const path = [...sectionPath, 'rows', index, name];
        field.dataset.devTextPath = JSON.stringify(path);
        const state = textStates.find((candidate) => candidate.element === field);
        if (state) state.path = path;
      }
    });
    detailsSnapshot(root).rows.forEach((row, index) => {
      const trigger = row.querySelector<HTMLButtonElement>('[data-project-details-actions]');
      if (trigger) trigger.setAttribute('aria-label', `Row actions for ${row.querySelector('dt')?.textContent?.trim() || `row ${index + 1}`}`);
    });
  };
  const appendRailRowControls = (item: Element) => {
    const template = document.querySelector<HTMLTemplateElement>('[data-project-rail-row-controls]');
    if (template && !item.querySelector('[data-project-rail-row-actions]')) item.append(template.content.cloneNode(true));
  };
  document.querySelectorAll('[data-project-rail-details] > .project-rail__detail:has(> dt[data-dev-text-path])').forEach(appendRailRowControls);
  const railRowTarget = (control: Element) => {
    const documentKey = control.closest<HTMLElement>('[data-project-rail-details]')?.dataset.projectRailDetails;
    const root = documentKey && document.querySelector<HTMLElement>(`[data-dev-project-details][data-dev-spacing-document="${CSS.escape(documentKey)}"]`);
    const path = JSON.parse(control.closest('.project-rail__detail')?.querySelector<HTMLElement>('dt')?.dataset.devTextPath || '[]');
    const row = root ? detailsSnapshot(root).rows[path.at(-2)] : undefined;
    return root && row ? { root, row } : null;
  };
  const syncProjectRailDetails = (root: HTMLElement) => {
    const rail = document.querySelector<HTMLElement>('[data-project-rail-details]');
    if (!rail || rail.dataset.projectRailDetails !== root.dataset.devSpacingDocument) return;
    if (document.querySelector('[data-dev-project-details]') !== root) return;
    const sectionPath = JSON.parse(root.dataset.devSpacingPath || '[]').slice(0, -1);
    const documentKey = root.dataset.devSpacingDocument || '';
    const rows = readProjectDetailsRows(root).map((row, index) => ({ ...row, index }));
    detachSectionStates(rail);
    rail.replaceChildren(...rows.map((row) => {
      const item = document.createElement('div');
      item.className = 'project-rail__detail';
      for (const [tag, name] of [['dt', 'label'], ['dd', 'value']] as const) {
        const field = document.createElement(tag);
        field.dataset.devTextDocument = documentKey;
        field.dataset.devTextPath = JSON.stringify([...sectionPath, 'rows', row.index, name]);
        field.dataset.devTextKind = 'text';
        field.textContent = row[name];
        item.append(field);
      }
      appendRailRowControls(item);
      return item;
    }));
    registerTextStates(rail);
    rail.closest('[data-rail-block]')?.toggleAttribute('data-rail-empty', rows.length === 0);
  };
  const addProjectRailDetailsRow = (documentKey: string) => {
    const existing = document.querySelector<HTMLElement>(`[data-dev-project-details][data-dev-spacing-document="${CSS.escape(documentKey)}"]`);
    if (existing) { changeDetailsRows(existing, 'add', undefined, true); return; }
    const zone = document.querySelector<HTMLElement>(`[data-dev-project-drop-zone][data-page-document="${CSS.escape(documentKey)}"]`);
    const anchor = [...(zone?.children ?? [])].filter((child): child is HTMLElement => child instanceof HTMLElement && child.dataset.devSpacingDocument === documentKey).at(-1);
    if (!anchor) return;
    insertSectionAt(anchor, 'divider', { spacing: 'group' });
    const built = insertSectionAt(anchor, 'projectDetails', { spacing: 'related' });
    if (!built) return;
    syncProjectRailDetails(built.root);
    pageScope.frame(() => document.querySelector<HTMLElement>(`[data-project-rail-details="${CSS.escape(documentKey)}"] dd`)?.focus());
  };
  const detailsFieldKey = (field: HTMLElement, key: string) => {
    if (key !== 'Enter' && key !== 'Backspace') return false;
    const scope = field.closest<HTMLElement>('[data-dev-project-details], [data-project-rail-details]')!;
    const railDocument = scope.dataset.projectRailDetails;
    const root = railDocument === undefined ? scope : document.querySelector<HTMLElement>(`[data-dev-project-details][data-dev-spacing-document="${CSS.escape(railDocument)}"]`);
    const fields = () => [...scope.querySelectorAll<HTMLElement>('dt, dd')];
    const index = fields().indexOf(field);
    const selection = window.getSelection();
    if (key === 'Enter') {
      const next = fields()[index + 1];
      if (railDocument !== undefined && !next) addProjectRailDetailsRow(railDocument);
      else {
        if (next) next.focus();
        else changeDetailsRows(scope, 'add');
        if (document.activeElement !== field) selection?.selectAllChildren(document.activeElement!);
      }
      return true;
    }
    const count = fields().length;
    if (!root || index < 0 || count <= 2 || field.parentElement!.textContent!.trim()) return false;
    changeDetailsRows(root, 'remove', detailsSnapshot(root).rows[Math.floor(index / 2)], railDocument !== undefined);
    const previous = fields()[Math.max(0, Math.floor(index / 2) * 2 - 1)];
    if (fields().length === count || !previous) return true;
    previous.focus();
    selection?.selectAllChildren(previous);
    selection?.collapseToEnd();
    return true;
  };
  const restoreDetailsSnapshot = (root: HTMLElement, snapshot: DetailsSnapshot) => {
    const list = root.querySelector('dl');
    if (!list) return;
    detachSectionStates(list);
    list.replaceChildren(...snapshot.rows);
    textStates.push(...snapshot.fields);
    syncProjectDetailsRowPaths(root);
    syncProjectRailDetails(root);
  };
  const stageProjectDetailsRows = (root: HTMLElement) => {
    const baseline = detailsBaselines.get(root);
    if (!baseline) return;
    let id = detailsPendingIds.get(root);
    if (!id) {
      id = `project-details:${crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
      detailsPendingIds.set(root, id);
    }
    const current = detailsSnapshot(root);
    if (current.rows.length === baseline.rows.length && current.rows.every((row, i) => row === baseline.rows[i])) {
      pendingMedia.delete(id);
      updateActions();
      return;
    }
    const prepare = () => ({
      action: 'updateProjectDetailsRows',
      target: sectionEditTarget(root),
      document: root.dataset.devSpacingDocument,
      index: JSON.parse(root.dataset.devSpacingPath || '[]').at(-2),
      rows: readProjectDetailsRows(root),
    });
    pendingMedia.set(id, {
      id, root, kind: 'project-details-rows', payload: prepare(), prepare,
      revert: () => {
        restoreDetailsSnapshot(root, baseline);
        baseline.fields.forEach((field) => renderValue(field, field.savedValue));
      },
    });
    updateActions();
  };
  const persistDetailsRows = async (change: SavedDetailsChange) => {
    if (!change.root?.isConnected) return;
    const response = await fetch('/api/content-section', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(change.prepare?.() ?? change.payload),
    });
    const payload = await readApiJson(response);
    if (!response.ok) throw new Error(String(payload.error || 'Could not save project details rows.'));
    detailsBaselines.set(change.root, detailsSnapshot(change.root));
  };
  const createDetailsRow = (root: HTMLElement) => {
    const row = document.createElement('div');
    row.className = 'project-details__row';
    row.dataset.projectDetailsRow = '';
    for (const [tag, name] of [['dt', 'label'], ['dd', 'value']]) {
      const field = document.createElement(tag);
      field.className = `project-details__${name}`;
      field.setAttribute(`data-project-details-${name}`, '');
      field.dataset.devTextDocument = root.dataset.devSpacingDocument;
      field.dataset.devTextPath = '[]';
      field.dataset.devTextKind = 'text';
      field.textContent = name === 'label' ? 'Detail' : '';
      row.append(field);
    }
    const trigger = (root.querySelector<HTMLButtonElement>('[data-project-details-actions]') ?? document.querySelector<HTMLTemplateElement>('[data-project-details-trigger-template]')!.content.firstElementChild)!.cloneNode(true) as HTMLButtonElement;
    trigger.setAttribute('aria-expanded', 'false');
    row.append(trigger, document.querySelector<HTMLTemplateElement>('[data-details-seam-template]')!.content.cloneNode(true));
    return row;
  };
  const detailsMenuTemplate = document.querySelector<HTMLTemplateElement>('[data-project-details-menu-template]');
  const detailsMenu = detailsMenuTemplate?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
  if (detailsMenu) document.body.append(detailsMenu);
  let detailsMenuTarget: { root: HTMLElement; row: HTMLElement; trigger: HTMLButtonElement } | null = null;
  const closeDetailsMenu = (returnFocus = false) => {
    const target = detailsMenuTarget;
    detailsMenuTarget = null;
    if (detailsMenu?.matches(':popover-open')) detailsMenu.hidePopover();
    target?.trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus && target?.trigger.isConnected) target.trigger.focus();
  };
  pageScope.add(() => { closeDetailsMenu(); detailsMenu?.remove(); });
  const changeDetailsRows = (root: HTMLElement, action: 'add' | 'up' | 'down' | 'remove', row?: HTMLElement, fromRail = false) => {
    if (!isDevContentEditing() || getActionsBusy() || pageHistory.busy) return;
    const before = detailsSnapshot(root);
    const index = row ? before.rows.indexOf(row) : -1;
    if (action === 'add' && before.rows.length >= 100) return;
    if (action !== 'add' && index < 0) return;
    if (action === 'remove' && before.rows.length <= 1) return;
    if (action === 'up' && index === 0) return;
    if (action === 'down' && index === before.rows.length - 1) return;
    closeDetailsMenu();
    captureFieldHistory();
    pageHistory.breakGroup();
    if (!detailsBaselines.has(root)) detailsBaselines.set(root, before);
    if (action === 'add') {
      const added = createDetailsRow(root);
      if (row) row.after(added);
      else root.querySelector('dl')!.append(added);
      syncProjectDetailsRowPaths(root);
      registerTextStates(added);
    } else if (action === 'remove') {
      detachSectionStates(row!);
      row!.remove();
    } else if (action === 'up') before.rows[index - 1].before(row!);
    else before.rows[index + 1].after(row!);
    syncProjectDetailsRowPaths(root);
    syncProjectRailDetails(root);
    const after = detailsSnapshot(root);
    const restore = (snapshot: DetailsSnapshot) => {
      closeDetailsMenu();
      restoreDetailsSnapshot(root, snapshot);
      stageProjectDetailsRows(root);
    };
    const label = action === 'add' ? 'Add detail' : action === 'remove' ? 'Remove detail' : 'Move detail';
    pageHistory.push({ label, undo: () => restore(before), redo: () => restore(after) });
    stageProjectDetailsRows(root);
    const focusIndex = action === 'add' ? (row ? index + 1 : after.rows.length - 1) : action === 'remove' ? Math.min(index, after.rows.length - 1) : after.rows.indexOf(row!);
    const focusRow = fromRail ? document.querySelectorAll('[data-project-rail-details] > .project-rail__detail')[focusIndex] : after.rows[focusIndex];
    if (action === 'add') {
      const label = focusRow?.querySelector<HTMLElement>('dt');
      label?.focus();
      if (label) window.getSelection()?.selectAllChildren(label);
    } else focusRow?.querySelector<HTMLButtonElement>(fromRail ? '[data-project-rail-row-actions]' : '[data-project-details-actions]')?.focus();
  };
  document.addEventListener('click', (event) => {
    if (!isDevContentEditing() || getActionsBusy() || pageHistory.busy) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const item = target.closest<HTMLButtonElement>('[data-details-row-action]');
    if (item && detailsMenu?.contains(item) && detailsMenuTarget) {
      event.preventDefault();
      if (!item.disabled) changeDetailsRows(detailsMenuTarget.root, item.dataset.detailsRowAction as 'add' | 'up' | 'down' | 'remove', detailsMenuTarget.row, Boolean(detailsMenuTarget.trigger.closest('[data-project-rail-details]')));
      return;
    }
    const railAdd = target.closest<HTMLElement>('[data-project-rail-details-add]');
    const railDocument = railAdd?.closest<HTMLElement>('[data-rail-block]')?.querySelector<HTMLElement>('[data-project-rail-details]')?.dataset.projectRailDetails;
    if (railAdd && railDocument) {
      event.preventDefault(); addProjectRailDetailsRow(railDocument); return;
    }
    const railControl = target.closest<HTMLButtonElement>('[data-project-rail-details] :is([data-details-insert], [data-project-rail-row-actions])');
    const railTarget = railControl && railRowTarget(railControl);
    if (railControl?.hasAttribute('data-details-insert')) {
      event.preventDefault();
      if (railTarget) changeDetailsRows(railTarget.root, 'add', railTarget.row, true);
      return;
    }
    const root = railTarget?.root ?? target.closest<HTMLElement>('[data-dev-project-details]');
    if (!root) return;
    const seam = target.closest('[data-details-insert]');
    if (seam) {
      event.preventDefault(); changeDetailsRows(root, 'add', seam.closest<HTMLElement>('[data-project-details-row]') ?? undefined); return;
    }
    const trigger = railTarget ? railControl : target.closest<HTMLButtonElement>('[data-project-details-actions]');
    const row = railTarget?.row ?? trigger?.closest<HTMLElement>('[data-project-details-row]');
    if (!trigger || !row || !detailsMenu) return;
    event.preventDefault();
    if (detailsMenuTarget?.trigger === trigger) { closeDetailsMenu(true); return; }
    closeDetailsMenu();
    syncProjectDetailsRowPaths(root);
    const rows = detailsSnapshot(root).rows;
    detailsMenu.querySelectorAll<HTMLButtonElement>('[data-details-row-action]').forEach((button) => {
      const action = button.dataset.detailsRowAction;
      button.disabled = action === 'add' ? rows.length >= 100 : action === 'up' ? rows[0] === row : action === 'down' ? rows.at(-1) === row : rows.length <= 1;
    });
    detailsMenuTarget = { root, row, trigger };
    trigger.setAttribute('aria-expanded', 'true');
    detailsMenu.showPopover();
    placeBeside(detailsMenu, trigger);
    detailsMenu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, { signal: editorSignal });
  document.addEventListener('pointerdown', (event) => {
    if (detailsMenuTarget && event.target instanceof Node && !detailsMenu?.contains(event.target) && !detailsMenuTarget.trigger.contains(event.target)) closeDetailsMenu();
  }, { signal: editorSignal });
  document.addEventListener('keydown', (event) => {
    if (!detailsMenuTarget) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDetailsMenu(true); return; }
    if (event.key === 'Tab') { closeDetailsMenu(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...detailsMenu!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }, { signal: editorSignal, capture: true });
  pageScope.listen(window, 'vcd:dev-mode-change', (event) => {
    if (!(event as CustomEvent<{ active: boolean }>).detail?.active) closeDetailsMenu();
  });
  pageScope.listen(window, 'vcd:dev-section-structure-changed', () => closeDetailsMenu());
  pageScope.listen(window, 'resize', () => closeDetailsMenu());
  pageScope.listen(window, 'scroll', () => closeDetailsMenu(), { capture: true });
  return { detailsBaselines, syncProjectDetailsRowPaths, detailsFieldKey, stageProjectDetailsRows, persistDetailsRows, createDetailsRow };
}

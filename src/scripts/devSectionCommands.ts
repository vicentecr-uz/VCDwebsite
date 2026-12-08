import { DEV_PATH_ATTRS, getDropZone, shiftSectionOrderIds } from './devSectionPaths';
import { syncDevModeOnSection } from './devSectionMount';
import { getDevSectionOutline, remapDevSectionOutlineId } from './devSectionOutlineSync';
import { sectionEditTarget } from './devEditTarget';
import type { EditableTextValue } from './devTextFields';
import { outlineAnchorId, type OutlineEntry } from '../lib/projectOutline';
import { scrollToEditorBlock } from '../lib/sectionScroll';
import type { createHistory } from '../lib/devHistory';
import type { ProjectStackSpacingResolved, ProjectStackSpacingValue } from '../lib/projectStack';

export interface EditableTextState {
  element: HTMLElement;
  document: string;
  path: Array<string | number>;
  kind: 'text' | 'paragraphs';
  savedValue: EditableTextValue;
}

export interface EditableSpacingState {
  element: HTMLElement;
  control: HTMLElement;
  addButton: HTMLButtonElement;
  spacingGroup: HTMLElement;
  resetButton: HTMLButtonElement;
  menu: HTMLElement;
  document: string;
  path: Array<string | number>;
  writePath: Array<string | number>;
  savedValue: ProjectStackSpacingResolved;
  visualSavedValue: ProjectStackSpacingResolved;
  currentValue: ProjectStackSpacingResolved;
  introHeight: EditableIntroHeightState | null;
  resetVisibilitySynced: boolean;
}

export interface EditableIntroHeightState {
  element: HTMLElement;
  input: HTMLInputElement;
  document: string;
  path: Array<string | number>;
  savedValue: number;
  currentValue: number;
}

export type PendingMediaChange = {
  id: string;
  kind: 'crop' | 'grid' | 'carousel' | 'caption' | 'listing-order' | 'section-order' | 'placeholder-fill' | 'style-token' | 'section-nav' | 'media-remove' | 'project-settings' | 'gallery-membership' | 'project-details-rows' | 'annotation' | 'layout-field';
  payload: Record<string, unknown>;
  revert: () => void;
  prepare?: () => Record<string, unknown>;
  root?: HTMLElement;
};

export type PendingSectionDelete = {
  documentKey: string;
  deletedIndex: number;
  root: HTMLElement;
  insertBefore: ChildNode | null;
  textStates: EditableTextState[];
  spacingState: EditableSpacingState | null;
  pendingMedia: PendingMediaChange[];
  pendingInsert?: PendingSectionInsert;
  persistedInsert?: PersistedMediaInsert;
  converts: PendingBlockConvert[];
  restoreToken?: string;
  outlineRevert: {
    document: string;
    action: 'insert';
    outlineEntries: OutlineEntry[];
    index: number;
    type?: string;
    section: Record<string, unknown>;
  };
};

export type PendingSectionInsert = {
  documentKey: string;
  index: number;
  type: string;
  restoreToken?: string;
  spacing: ProjectStackSpacingValue;
  sectionId: string;
  root: HTMLElement;
  textStates: EditableTextState[];
  spacingState: EditableSpacingState | null;
  level?: 2 | 3;
  intro?: boolean;
  duplicateOf?: HTMLElement;
};

export type PersistedMediaInsert = {
  documentKey: string;
  index: number;
  root: HTMLElement;
  section: Record<string, unknown>;
};

export type PendingBlockConvert = {
  documentKey: string;
  index: number;
  from: 'bodyText' | 'sectionTitle';
  to: 'bodyText' | 'sectionTitle';
  level?: 2 | 3;
  root: HTMLElement;
  previousRoot: HTMLElement;
  previousTextElement: HTMLElement;
  previousPath: Array<string | number>;
  previousKind: EditableTextState['kind'];
  previousSpacingState: EditableSpacingState | null;
  previousRootId?: string;
  outlineAction?: 'insert' | 'delete';
  outlineSectionId?: string;
  outlineTitle?: string;
  textState: EditableTextState;
  replacedRoot: boolean;
  skipPersist?: boolean;
};

export interface SectionCommandEditor {
  textStates: EditableTextState[];
  spacingStates: EditableSpacingState[];
  deletableSections: () => HTMLElement[];
  editorSignal: AbortSignal;
  pageHistory: ReturnType<typeof createHistory>;
  isBusy: () => boolean;
  getSavedFormatRange: () => Range | null;
  showStatus: (message: string) => void;
  stageDetailsRows: (root: HTMLElement) => void;
  findInsertAnchor: (index: number, documentKey: string) => HTMLElement | null | undefined;
  findSectionRootByIndex: (index: number, documentKey: string) => HTMLElement | null | undefined;
  sectionIndexFromRoot: (root: HTMLElement) => number | null;
  syncPageTopSpacingControls: () => void;
  syncSpacingCaretSuppression: () => void;
  closeSectionMenus: () => void;
  hideFormatBar: () => void;
  captureFieldHistory: () => void;
  updateActions: () => void;
}

export const createSectionCommands = ({
  textStates, spacingStates, deletableSections, editorSignal, pageHistory, isBusy, getSavedFormatRange, showStatus,
  stageDetailsRows, findInsertAnchor, findSectionRootByIndex, sectionIndexFromRoot, syncPageTopSpacingControls,
  syncSpacingCaretSuppression, closeSectionMenus, hideFormatBar, captureFieldHistory, updateActions,
}: SectionCommandEditor) => {
  const pendingMedia = new Map<string, PendingMediaChange>();
  const pendingSectionDeletes: PendingSectionDelete[] = [];
  const pendingSectionInserts: PendingSectionInsert[] = [];
  const persistedMediaInserts: PersistedMediaInsert[] = [];
  const pendingBlockConverts: PendingBlockConvert[] = [];
  const serverSectionIds = new Map<string, Map<string, string>>();

  const bumpSectionPath = (
    path: Array<string | number>,
    fromIndex: number,
    delta: number,
  ) => {
    if (path[0] !== 'sections' || typeof path[1] !== 'number') return false;
    if (delta > 0) {
      if (path[1] < fromIndex) return false;
    } else if (path[1] <= fromIndex) {
      return false;
    }
    path[1] += delta;
    return true;
  };

  const isPathPendingMediaChange = (change: PendingMediaChange) =>
    change.kind === 'crop'
    || change.kind === 'grid'
    || change.kind === 'carousel'
    || change.kind === 'caption'
    || change.kind === 'layout-field';
  const readPendingMediaPath = (change: PendingMediaChange) => {
    const path = change.payload.path;
    return Array.isArray(path) ? path : null;
  };
  const shiftPendingMediaPath = (change: PendingMediaChange, fromIndex: number, delta: number) => {
    if (!isPathPendingMediaChange(change)) return;
    const path = readPendingMediaPath(change);
    if (!path) return;
    const nextPath = [...path];
    if (!bumpSectionPath(nextPath, fromIndex, delta)) return;
    change.payload = { ...change.payload, path: nextPath };
  };

  const remapPathsInStates = (indexMap: Record<number, number>, documentKey: string) => {
    textStates.forEach((state) => {
      if (state.document !== documentKey) return;
      if (state.path[0] === 'sections' && typeof state.path[1] === 'number') {
        const newIdx = indexMap[state.path[1]];
        if (newIdx !== undefined) state.path[1] = newIdx;
      }
    });
    spacingStates.forEach((state) => {
      if (state.document !== documentKey) return;
      if (state.path[0] === 'sections' && typeof state.path[1] === 'number') {
        const newIdx = indexMap[state.path[1]];
        if (newIdx !== undefined) state.path[1] = newIdx;
      }
    });
    spacingStates.forEach((state) => {
      if (state.document !== documentKey || !state.introHeight) return;
      const newIdx = indexMap[state.introHeight.path[1] as number];
      if (newIdx !== undefined) state.introHeight.path[1] = newIdx;
    });
    pendingMedia.forEach((change) => {
      if (
        !isPathPendingMediaChange(change)
        || String(change.payload.document || '') !== documentKey
        || readPendingMediaPath(change)?.[0] !== 'sections'
      ) return;
      const path = readPendingMediaPath(change);
      if (!path || typeof path[1] !== 'number') return;
      const newIdx = indexMap[path[1]];
      if (newIdx === undefined) return;
      change.payload = { ...change.payload, path: ['sections', newIdx, ...path.slice(2)] };
    });
  };

  const reindexDevPaths = (fromIndex: number, delta: number, documentKey: string) => {
    const zone = getDropZone(documentKey);
    if (!zone) return;
    shiftSectionOrderIds(fromIndex, delta, zone);
    const pathNodes = new Set([
      ...zone.querySelectorAll<HTMLElement>(DEV_PATH_ATTRS.map((attr) => `[${attr}]`).join(',')),
      ...[...document.querySelectorAll<HTMLElement>('[data-dev-text-document][data-dev-text-path]')]
        .filter((el) => el.dataset.devTextDocument === documentKey),
    ]);
    pathNodes.forEach((el) => {
      DEV_PATH_ATTRS.forEach((attr) => {
        const raw = el.getAttribute(attr);
        if (!raw) return;
        if (attr === 'data-dev-text-path' && el.dataset.devTextDocument && el.dataset.devTextDocument !== documentKey) return;
        try {
          const path = JSON.parse(raw);
          if (!Array.isArray(path)) return;
          if (bumpSectionPath(path, fromIndex, delta)) {
            el.setAttribute(attr, JSON.stringify(path));
          }
        } catch {}
      });
    });
    textStates.forEach((state) => {
      if (state.document !== documentKey) return;
      bumpSectionPath(state.path, fromIndex, delta);
    });
    spacingStates.forEach((state) => {
      if (state.document !== documentKey) return;
      bumpSectionPath(state.path, fromIndex, delta);
      if (state.introHeight) bumpSectionPath(state.introHeight.path, fromIndex, delta);
    });
    pendingBlockConverts.forEach((entry) => {
      if (entry.documentKey !== documentKey) return;
      if (entry.previousRoot !== entry.root && !entry.previousRoot.isConnected) {
        bumpPathAttrsOnElement(entry.previousRoot, fromIndex, delta);
      }
      bumpSectionPath(entry.previousPath, fromIndex, delta);
      if (delta > 0) {
        if (entry.index >= fromIndex) entry.index += delta;
      } else if (entry.index > fromIndex) {
        entry.index += delta;
      }
    });
    pendingMedia.forEach((change) => {
      if (String(change.payload.document || '') !== documentKey) return;
      shiftPendingMediaPath(change, fromIndex, delta);
    });
  };

  const bumpPathAttrsOnElement = (element: HTMLElement, fromIndex: number, delta: number) => {
    const selector = DEV_PATH_ATTRS.map((attr) => `[${attr}]`).join(',');
    const nodes = [element, ...element.querySelectorAll<HTMLElement>(selector)];
    nodes.forEach((el) => {
      DEV_PATH_ATTRS.forEach((attr) => {
        const raw = el.getAttribute(attr);
        if (!raw) return;
        try {
          const path = JSON.parse(raw);
          if (!Array.isArray(path)) return;
          if (bumpSectionPath(path, fromIndex, delta)) {
            el.setAttribute(attr, JSON.stringify(path));
          }
        } catch {}
      });
    });
  };


  const revertAllPending = () => {
    [...pendingMedia.values()].forEach((change) => {
      try {
        change.revert();
      } catch {}
    });
    pendingMedia.clear();
    window.dispatchEvent(new CustomEvent('vcd:dev-pending-reverted'));
  };

  const detachSectionStates = (element: HTMLElement) => {
    const texts = textStates.filter(
      (state) => element.contains(state.element) || state.element === element,
    );
    const spacing = spacingStates.find((state) => state.element === element) ?? null;
    texts.forEach((state) => {
      const index = textStates.indexOf(state);
      if (index >= 0) textStates.splice(index, 1);
    });
    if (spacing) {
      const index = spacingStates.indexOf(spacing);
      if (index >= 0) spacingStates.splice(index, 1);
    }
    return { texts, spacing };
  };

  const restorePendingSectionDelete = (pending: PendingSectionDelete) => {
    reindexDevPaths(pending.deletedIndex, 1, pending.documentKey);
    const anchor = findInsertAnchor(pending.deletedIndex, pending.documentKey);
    if (anchor) {
      anchor.before(pending.root);
    } else if (pending.insertBefore?.parentNode) {
      pending.insertBefore.parentNode.insertBefore(pending.root, pending.insertBefore);
    } else {
      getDropZone(pending.documentKey)?.append(pending.root);
    }

    textStates.push(...pending.textStates);
    if (pending.spacingState) {
      spacingStates.push(pending.spacingState);
    }
    pending.pendingMedia.forEach((change) => {
      const path = readPendingMediaPath(change);
      if (path && path[0] === 'sections' && typeof path[1] === 'number') {
        change.payload = { ...change.payload, path: ['sections', pending.deletedIndex, ...path.slice(2)] };
      }
      pendingMedia.set(change.id, change);
    });
    deletableSections().push(pending.root);
    syncDevModeOnSection(pending.root, document.documentElement.classList.contains('is-dev-mode'));

    window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
      detail: pending.outlineRevert,
    }));
    syncPageTopSpacingControls();
  };


  const revertPendingSectionDeletes = () => {
    if (!pendingSectionDeletes.length) return;
    const pending = [...pendingSectionDeletes].sort((a, b) => a.deletedIndex - b.deletedIndex);
    pendingSectionDeletes.length = 0;
    pending.forEach(restorePendingSectionDelete);
  };


  const persistPendingSectionInserts = async () => {
    if (!pendingSectionInserts.length) return [] as Array<{
      clientId: string;
      serverId: string;
      documentKey: string;
    }>;
    pendingSectionInserts.forEach((entry) => {
      if (entry.root.isConnected) entry.index = sectionIndexFromRoot(entry.root) ?? entry.index;
    });
    const pending = [...pendingSectionInserts].sort((a, b) => a.index - b.index);
    const remapped: Array<{ clientId: string; serverId: string; documentKey: string }> = [];
    for (const entry of pending) {
      const clientId = entry.sectionId;
      const body: Record<string, unknown> = {
        document: entry.documentKey,
        index: entry.index,
        type: entry.type,
        spacing: entry.spacing,
      };
      const afterId = entry.index > 0 ? findSectionRootByIndex(entry.index - 1, entry.documentKey)?.dataset.devContentId : undefined;
      if (afterId) body.after = { sectionId: afterId };
      if (entry.restoreToken) {
        body.action = 'restore';
        body.restoreToken = entry.restoreToken;
      } else if (entry.duplicateOf) {
        const sourceIndex = sectionIndexFromRoot(entry.duplicateOf);
        const source = sectionEditTarget(entry.duplicateOf);
        if (!source && (sourceIndex === null || !entry.duplicateOf.isConnected)) {
          throw new Error('Save the original block before saving its copy.');
        }
        body.action = 'duplicate';
        body.sourceIndex = sourceIndex ?? 0;
        if (source) body.source = source;
      }
      if (entry.type === 'sectionTitle' && entry.level === 3) body.level = 3;
      if (entry.intro) body.intro = true;
      const response = await fetch('/api/content-section', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Could not add the section.');
      pendingSectionInserts.splice(pendingSectionInserts.indexOf(entry), 1);
      if (payload.section?.id) {
        const contentId = String(payload.section.id);
        entry.root.dataset.devContentId = contentId;
        if (entry.root.hasAttribute('data-home-list-id')) entry.root.dataset.homeListId = contentId;
        const previousId = entry.root.dataset.siteAnnotationSectionId;
        if (previousId && previousId !== contentId) {
          entry.root.dataset.siteAnnotationSectionId = contentId;
          for (const change of [...pendingMedia.values()]) {
            if (change.kind !== 'annotation' || change.payload.document !== entry.documentKey
              || change.payload.sectionId !== previousId) continue;
            pendingMedia.delete(change.id);
            change.id = `annotation:${entry.documentKey}:${contentId}`;
            change.payload.sectionId = contentId;
            pendingMedia.set(change.id, change);
          }
          window.dispatchEvent(new CustomEvent('vcd:site-annotation-section-remap', {
            detail: { document: entry.documentKey, previousId, sectionId: contentId },
          }));
        }
      }
      const serverSectionId = String(
        payload.section?.sectionId || payload.section?.id || payload.id || clientId,
      );
      if (serverSectionId && serverSectionId !== clientId) {
        entry.root.id = serverSectionId;
        entry.sectionId = serverSectionId;
        remapped.push({
          clientId,
          serverId: serverSectionId,
          documentKey: entry.documentKey,
        });
        let documentIds = serverSectionIds.get(entry.documentKey);
        if (!documentIds) {
          documentIds = new Map();
          serverSectionIds.set(entry.documentKey, documentIds);
        }
        documentIds.set(clientId, serverSectionId);
        remapDevSectionOutlineId(clientId, serverSectionId);
      }
    }
    return remapped;
  };

  const persistPendingSectionDeletes = async () => {
    if (!pendingSectionDeletes.length) return;
    const pending = [...pendingSectionDeletes].sort((a, b) => b.deletedIndex - a.deletedIndex);
    for (const entry of pending) {
      const response = await fetch('/api/content-section', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'delete',
          document: entry.documentKey,
          index: entry.deletedIndex,
          target: sectionEditTarget(entry.root),
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Could not delete the section.');
      entry.restoreToken = payload.restoreToken;
      pendingSectionDeletes.splice(pendingSectionDeletes.indexOf(entry), 1);
    }
  };


  const undoSectionDelete = (entry: PendingSectionDelete) => {
    const pendingIndex = pendingSectionDeletes.indexOf(entry);
    if (pendingIndex < 0 && !entry.pendingInsert && !entry.restoreToken) {
      throw new Error('This deletion can no longer be restored. Reload to continue editing.');
    }
    if (!getDropZone(entry.documentKey)) throw new Error('The deleted block’s page is no longer available.');
    if (pendingIndex >= 0) pendingSectionDeletes.splice(pendingIndex, 1);
    restorePendingSectionDelete(entry);
    stageDetailsRows(entry.root);
    if (entry.pendingInsert) {
      pendingSectionInserts.push(entry.pendingInsert);
    } else if (entry.restoreToken) {
      pendingSectionInserts.push({
        documentKey: entry.documentKey,
        index: entry.deletedIndex,
        root: entry.root,
        type: entry.root.dataset.devSectionDeletable || 'bodyText',
        sectionId: entry.root.id,
        spacing: entry.root.dataset.devSpacingValue as ProjectStackSpacingValue || 'group',
        textStates: entry.textStates,
        spacingState: entry.spacingState,
        restoreToken: entry.restoreToken,
      });
    }
    if (entry.persistedInsert && !entry.restoreToken) persistedMediaInserts.push(entry.persistedInsert);
    pendingBlockConverts.push(...entry.converts);
    scrollToEditorBlock(entry.root, editorSignal, 'reveal');
    updateActions();
  };

  const deleteSectionAt = async (element: HTMLElement, { ledgerReset = false } = {}): Promise<PendingSectionDelete | undefined> => {
    if (!element.isConnected || (isBusy() && !ledgerReset)) return;
    captureFieldHistory();
    pageHistory.breakGroup();
    let path: Array<string | number> = [];
    try {
      path = JSON.parse(element.dataset.devSpacingPath || '[]');
    } catch {
      path = [];
    }
    const sectionIndex = path.at(-2);
    const documentKey = element.dataset.devSpacingDocument;
    if (typeof sectionIndex !== 'number' || !documentKey) {
      showStatus('Could not find which section to delete.');
      return;
    }

    const sectionId = element.id || undefined;
    const sectionType = element.dataset.devSectionDeletable;
    const titleElement = element.querySelector<HTMLElement>('[data-dev-text-document]');
    const title = titleElement?.textContent?.trim() || 'Section title';
    const insertBefore = element.nextSibling;
    const pendingInsertIdx = pendingSectionInserts.findIndex((entry) => entry.root === element);
    const persistedInsertIdx = persistedMediaInserts.findIndex((entry) => entry.root === element);
    const converts = pendingBlockConverts.filter((entry) => entry.root === element);
    const deletedPendingMedia = [...pendingMedia.values()].filter((change) => {
      if (!isPathPendingMediaChange(change) || String(change.payload.document || '') !== documentKey) return false;
      const mediaPath = readPendingMediaPath(change);
      return mediaPath?.[0] === 'sections' && mediaPath[1] === sectionIndex;
    });
    deletedPendingMedia.forEach((change) => pendingMedia.delete(change.id));
    for (let i = pendingBlockConverts.length - 1; i >= 0; i -= 1) {
      if (pendingBlockConverts[i].root === element) pendingBlockConverts.splice(i, 1);
    }
    const active = document.activeElement;
    const formatNode = getSavedFormatRange()?.commonAncestorContainer;
    if (
      (active instanceof Node && (active === element || element.contains(active)))
      || (formatNode && (formatNode === element || element.contains(formatNode)))
    ) {
      window.getSelection()?.removeAllRanges();
      if (active instanceof HTMLElement) active.blur();
      hideFormatBar();
      syncSpacingCaretSuppression();
    }
    closeSectionMenus();
    const { texts, spacing } = detachSectionStates(element);

    const deletableIdx = deletableSections().indexOf(element);
    if (deletableIdx >= 0) deletableSections().splice(deletableIdx, 1);

    element.remove();
    reindexDevPaths(sectionIndex, -1, documentKey);

    const entry: PendingSectionDelete = {
      documentKey,
      deletedIndex: sectionIndex,
      root: element,
      insertBefore,
      textStates: texts,
      spacingState: spacing,
      pendingMedia: deletedPendingMedia.map((change) => {
        const path = readPendingMediaPath(change);
        return {
          ...change,
          payload: path ? { ...change.payload, path: [...path] } : { ...change.payload },
        };
      }),
      converts,
      ...(pendingInsertIdx >= 0 ? { pendingInsert: pendingSectionInserts.splice(pendingInsertIdx, 1)[0] } : {}),
      ...(persistedInsertIdx >= 0 ? { persistedInsert: persistedMediaInserts.splice(persistedInsertIdx, 1)[0] } : {}),
      outlineRevert: {
        document: documentKey,
        action: 'insert',
        outlineEntries: structuredClone(getDevSectionOutline().filter((entry) => outlineAnchorId(entry) === sectionId)),
        index: sectionIndex,
        type: sectionType,
        section: { type: sectionType, sectionId, id: sectionId, title },
      },
    };
    if (!entry.pendingInsert) pendingSectionDeletes.push(entry);
    let deletion = entry;
    const undo = () => undoSectionDelete(deletion);
    pageHistory.push({
      label: 'Delete block',
      undo,
      redo: async () => {
        const next = await deleteSectionAt(element);
        if (!next) throw new Error('This block can no longer be deleted.');
        deletion = next;
      },
    });

    window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
      detail: {
        document: documentKey,
        action: 'delete',
        index: sectionIndex,
        sectionId,
        type: sectionType,
      },
    }));

    syncPageTopSpacingControls();
    updateActions();
    if (!pageHistory.replaying) {
      window.dispatchEvent(new CustomEvent('vcd:edit-toast', {
        detail: {
          message: 'Block deleted',
          icon: 'delete',
          isRelevant: () => pageHistory.isCurrentUndo(undo),
          action: {
            label: 'Undo',
            run: async () => {
              if (isBusy() || !await pageHistory.undoIfCurrent(undo)) {
                throw new Error('Use the page’s undo shortcut to step back to this edit.');
              }
            },
          },
        },
      }));
    }
    return entry;
  };

  return {
    pendingMedia, pendingSectionDeletes, pendingSectionInserts, persistedMediaInserts, pendingBlockConverts, serverSectionIds,
    bumpSectionPath, isPathPendingMediaChange, readPendingMediaPath, remapPathsInStates, reindexDevPaths, bumpPathAttrsOnElement,
    revertAllPending, detachSectionStates, restorePendingSectionDelete, revertPendingSectionDeletes,
    persistPendingSectionInserts, persistPendingSectionDeletes, undoSectionDelete, deleteSectionAt,
  };
};

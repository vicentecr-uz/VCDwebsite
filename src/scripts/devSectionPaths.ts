/** Shared helpers for dev-mode section block paths and ordering. */

export const DEV_PATH_ATTRS = [
  'data-dev-spacing-path',
  'data-dev-intro-height-path',
  'data-dev-text-path',
  'data-dev-image-path',
  'data-dev-grid-path',
  'data-dev-carousel-path',
  'data-dev-item-path',
] as const;

export const SECTION_ORDER_ID_ATTR = 'data-dev-section-order-id';

export function queryZone(zone: HTMLElement, selector: string): HTMLElement[] {
  return [...zone.querySelectorAll<HTMLElement>(selector)].filter((el) => {
    const column = el.parentElement?.closest<HTMLElement>('[data-block-container]');
    return !column || column === zone || !zone.contains(column);
  });
}

const SINGLETON_SECTION_TYPES = new Set(['projectTitle', 'projectDescription', 'projectContributions', 'projectOutline', 'homeBio']);

export const canDuplicateSection = (root: HTMLElement) =>
  !SINGLETON_SECTION_TYPES.has(root.dataset.devSectionDeletable ?? '') && root.dataset.devIntro !== 'true';

export function sectionIndexFromPath(raw: string | undefined | null): number | null {
  if (!raw) return null;
  try {
    const path = JSON.parse(raw) as Array<string | number>;
    if (path[0] === 'sections' && typeof path[1] === 'number') return path[1];
  } catch {
    // Ignore malformed paths.
  }
  return null;
}

export function sectionIndexFromElement(el: HTMLElement): number | null {
  return sectionIndexFromPath(el.dataset.devSpacingWritePath ?? el.dataset.devSpacingPath);
}

export function dropZoneRect(zone: HTMLElement): DOMRect {
  if (getComputedStyle(zone).display !== 'contents') return zone.getBoundingClientRect();
  const rects = [...zone.children].map((child) => child.getBoundingClientRect()).filter((rect) => rect.width || rect.height);
  if (!rects.length) return zone.getBoundingClientRect();
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  return new DOMRect(left, top, Math.max(...rects.map((rect) => rect.right)) - left, Math.max(...rects.map((rect) => rect.bottom)) - top);
}

export function getDropZone(documentKey?: string): HTMLElement | null {
  const zones = [...document.querySelectorAll<HTMLElement>('[data-dev-project-drop-zone]')];
  const primary = zones.filter((zone) => zone.dataset.devDropZoneSecondary === undefined);
  if (documentKey) {
    const exact = zones.find((zone) => zone.dataset.pageDocument === documentKey);
    if (exact) return exact;
    const escapedKey = documentKey.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
    return primary.find((zone) => zone.querySelector(`[data-dev-spacing-document="${escapedKey}"], [data-dev-text-document="${escapedKey}"]`)) ?? null;
  }
  return primary.find((zone) => !zone.hidden && !zone.closest('[hidden], [inert]')) ?? null;
}

/** One outermost root element per section index in the drop zone. */
export function getSectionRoots(dropZone?: HTMLElement | null): HTMLElement[] {
  const zone = dropZone ?? getDropZone();
  if (!zone) return [];

  const byIndex = new Map<number, HTMLElement>();

  queryZone(zone, '[data-dev-spacing-document][data-dev-spacing-path]').forEach((el) => {
    const idx = sectionIndexFromElement(el);
    if (idx === null) return;
    const existing = byIndex.get(idx);
    if (!existing) {
      byIndex.set(idx, el);
      return;
    }
    if (existing.contains(el)) return;
    if (el.contains(existing)) byIndex.set(idx, el);
  });

  return [...byIndex.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, el]) => el);
}

export function getSectionRootsInDomOrder(dropZone?: HTMLElement | null): HTMLElement[] {
  const roots = getSectionRoots(dropZone);
  return [...roots].sort((a, b) => {
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
}

/** Stable identity for each block across in-session reorders (original JSON index). */
export function ensureSectionOrderIds(dropZone?: HTMLElement | null) {
  getSectionRoots(dropZone).forEach((root) => {
    if (root.hasAttribute(SECTION_ORDER_ID_ATTR)) return;
    const idx = sectionIndexFromElement(root);
    if (idx !== null) root.setAttribute(SECTION_ORDER_ID_ATTR, String(idx));
  });
}

/**
 * Shift stamped order ids the same way an insert/delete shifts section paths.
 * Order ids track the JSON index, so a structural edit has to move both or the
 * pending reorder payload stops describing the document — wrong length, or a
 * duplicate id where the new block lands on an index still claimed by its
 * neighbour. Mirrors `bumpSectionPath`: an insert moves ids at or after the
 * index, a delete moves only those strictly after it.
 */
export function shiftSectionOrderIds(
  fromIndex: number,
  delta: number,
  dropZone?: HTMLElement | null,
) {
  const zone = dropZone ?? getDropZone();
  if (!zone) return;

  queryZone(zone, `[${SECTION_ORDER_ID_ATTR}]`).forEach((root) => {
    const current = Number(root.getAttribute(SECTION_ORDER_ID_ATTR));
    if (!Number.isInteger(current)) return;
    if (delta > 0 ? current < fromIndex : current <= fromIndex) return;
    root.setAttribute(SECTION_ORDER_ID_ATTR, String(current + delta));
  });
}

export function sectionOrderId(root: HTMLElement): number | null {
  const raw = root.getAttribute(SECTION_ORDER_ID_ATTR);
  if (raw == null || raw === '') return sectionIndexFromElement(root);
  const parsed = Number(raw);
  return Number.isInteger(parsed) ? parsed : null;
}

export function captureSectionOrder(dropZone?: HTMLElement | null): number[] {
  ensureSectionOrderIds(dropZone);
  return getSectionRootsInDomOrder(dropZone)
    .map(sectionOrderId)
    .filter((index): index is number => index !== null);
}

export function buildIndexMapFromOrder(order: number[]): Record<number, number> {
  const map: Record<number, number> = {};
  order.forEach((oldIndex, newIndex) => {
    map[oldIndex] = newIndex;
  });
  return map;
}

export function remapSectionPaths(indexMap: Record<number, number>, documentKey?: string) {
  const zone = getDropZone(documentKey);
  if (!zone) return;
  const nodes = new Set([
    ...queryZone(zone, DEV_PATH_ATTRS.map((attr) => `[${attr}]`).join(',')),
    ...(documentKey ? [...document.querySelectorAll<HTMLElement>('[data-dev-text-document][data-dev-text-path]')]
      .filter((el) => el.dataset.devTextDocument === documentKey) : []),
  ]);
  nodes.forEach((el) => {
    DEV_PATH_ATTRS.forEach((attr) => {
      const raw = el.getAttribute(attr);
      if (!raw) return;
      if (documentKey && attr === 'data-dev-text-path' && el.dataset?.devTextDocument && el.dataset.devTextDocument !== documentKey) return;
      try {
        const path = JSON.parse(raw) as Array<string | number>;
        if (!Array.isArray(path)) return;
        if (path[0] === 'sections' && typeof path[1] === 'number') {
          const newIdx = indexMap[path[1]];
          if (newIdx !== undefined) {
            path[1] = newIdx;
            el.setAttribute(attr, JSON.stringify(path));
          }
        }
      } catch {
        // Ignore malformed paths.
      }
    });
  });
}

export function resetSectionOrderIds(dropZone?: HTMLElement | null) {
  getSectionRootsInDomOrder(dropZone).forEach((root, index) => {
    root.setAttribute(SECTION_ORDER_ID_ATTR, String(index));
  });
}

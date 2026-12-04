import {
  deriveNavFromOutline,
  normalizeOutline,
  outlineAnchorId,
  outlineFromNav,
  insertOutlineEntriesAtPagePosition,
  reorderOutlinePreservingGroups,
  type OutlineEntry,
  type SectionNavGroup,
  type SectionNavItem,
} from '../lib/projectOutline';

import { getSectionRootsInDomOrder, sectionIndexFromElement } from './devSectionPaths';

type NavLink = { id: string; label: string; outlineId?: string };
type NavGroup = { label: string; children: NavLink[]; defaultOpen?: boolean; id?: string; anchor?: string };
type NavItem = NavLink | NavGroup;

type StructureChangeDetail = {
  document?: string;
  action: 'insert' | 'delete';
  index?: number;
  type?: string;
  section?: Record<string, unknown>;
  sectionId?: string;
  outlineEntries?: OutlineEntry[];
};

const mainScope = '[data-section-nav-main]';

let root: HTMLElement | null = null;
let documentKey = '';
const outline: OutlineEntry[] = [];
let outlineAbort: AbortController | null = null;
let outlineInitialized = false;

const parseJson = <T>(raw: string | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const editableBlocks = () => {
  const main = document.querySelector<HTMLElement>(mainScope);
  if (!main) return [];
  if (root?.dataset.sectionNavOutlineOnly === 'true') return [...main.querySelectorAll<HTMLElement>('.section-block[id]')];
  return getSectionRootsInDomOrder(main).filter((block) => !block.hasAttribute('data-dev-spacing-write-path'));
};

const pageIndexForId = (id: string) => {
  if (!id) return Number.POSITIVE_INFINITY;
  const blocks = editableBlocks();
  const byId = blocks.findIndex((el) => el.id === id);
  if (byId >= 0) return byId;
  const el = document.getElementById(id);
  if (!(el instanceof HTMLElement)) return Number.POSITIVE_INFINITY;
  const idx = blocks.indexOf(el);
  return idx >= 0 ? idx : Number.POSITIVE_INFINITY;
};

const writeRootDatasets = () => {
  if (!root) return;
  const nav = deriveNavFromOutline(outline);
  root.dataset.sectionOutline = JSON.stringify(outline);
  root.dataset.sectionNav = JSON.stringify(nav);
};

const applyBlockSectionId = (block: HTMLElement, id: string | null) => {
  if (id) {
    block.id = id;
    block.classList.add('section-block');
    block.dataset.devSectionTitle = 'true';
  }
};

export function getDevSectionOutline() {
  return outline;
}

export function setDevSectionOutline(entries: OutlineEntry[]) {
  const next = entries === outline ? [...entries] : entries;
  outline.length = 0;
  outline.push(...next);
  outlineInitialized = true;
  writeRootDatasets();
}

export function remapDevSectionOutlineId(clientId: string, serverId: string) {
  if (!clientId || !serverId || clientId === serverId) return;
  for (let i = 0; i < outline.length; i += 1) {
    const entry = outline[i];
    if (entry.kind === 'group') {
      if (outlineAnchorId(entry) !== clientId) continue;
      outline[i] = { ...entry, anchor: serverId };
      continue;
    }
    if (entry.kind !== 'section') continue;
    if (outlineAnchorId(entry) !== clientId) continue;
    outline[i] = { ...entry, anchor: serverId };
  }
  const block = document.getElementById(clientId);
  if (block instanceof HTMLElement) {
    block.id = serverId;
  }
  syncDevSectionOutlineSidebar();
}

export function syncDevSectionOutlineSidebar() {
  const list = document.querySelector<HTMLElement>('[data-site-outline-list]');
  if (!root) {
    root = document.querySelector<HTMLElement>('[data-section-nav-root]');
    documentKey = root?.dataset.sectionNavDocument?.trim() || '';
  }
  if (!list || !root) return;

  if (!outlineInitialized) {
    loadOutlineFromRoot();
  }

  const sorted = reorderOutlinePreservingGroups(outline, pageIndexForId);
  outline.length = 0;
  outline.push(...sorted);
  const nav = deriveNavFromOutline(outline) as NavItem[];
  const outlineNav = list.closest<HTMLElement>('[data-site-outline]');
  if (outlineNav?.querySelector('[data-section-nav-edit]')) {
    outlineNav.toggleAttribute('data-outline-empty', nav.length === 0);
    outlineNav.removeAttribute('hidden');
    list.toggleAttribute('hidden', nav.length === 0);
  } else {
    outlineNav?.toggleAttribute('hidden', nav.length === 0);
  }

  writeRootDatasets();

  const existingLinks = new Map<string, HTMLElement>();
  list.querySelectorAll<HTMLElement>('[data-section-nav-link]').forEach((el, index) => {
    const id = el.dataset.outlineId || el.dataset.navId || `legacy-link-${index}`;
    if (id) existingLinks.set(id, el);
  });
  const existingGroups = new Map<string, HTMLElement>();
  list.querySelectorAll<HTMLElement>('[data-section-nav-group]').forEach((el, index) => {
    const id = el.dataset.outlineId || `legacy-group-${index}`;
    existingGroups.set(id, el);
  });

  const outlineLink = () => {
    const anchor = document.createElement('a');
    anchor.className = 'site-outline__link';
    return anchor;
  };

  const setLink = (anchor: HTMLAnchorElement | null, id: string, label: string) => {
    if (!anchor) return;
    if (!id) anchor.removeAttribute('href');
    else if (anchor.getAttribute('href') !== `#${id}`) anchor.setAttribute('href', `#${id}`);
    if (anchor.textContent !== label) anchor.textContent = label;
  };

  const ensureLink = (link: NavLink) => {
    const markerId = link.outlineId || link.id;
    let el = existingLinks.get(markerId);
    if (!el) {
      el = document.createElement('li');
      el.setAttribute('data-section-nav-link', '');
      el.append(outlineLink());
    }
    el.dataset.navId = link.id;
    el.dataset.outlineId = markerId;
    el.dataset.outlineKind = 'section';
    el.dataset.navLabel = link.label;
    setLink(el.querySelector('a'), link.id, link.label);
    return el;
  };

  const ensureGroup = (group: SectionNavGroup, groupIndex: number) => {
    const markerId = group.id || `legacy-group-${groupIndex}`;
    let groupEl = existingGroups.get(markerId);
    if (!groupEl) {
      groupEl = document.createElement('li');
      groupEl.setAttribute('data-section-nav-group', '');
      const children = document.createElement('ul');
      children.className = 'site-outline__children';
      groupEl.append(outlineLink(), children);
    }
    groupEl.dataset.outlineId = markerId;
    groupEl.dataset.outlineKind = 'group';
    groupEl.dataset.navAnchor = group.anchor || '';
    groupEl.dataset.navLabel = group.label;
    setLink(groupEl.querySelector(':scope > a'), group.anchor || '', group.label);
    return groupEl;
  };

  const kept = new Set<HTMLElement>();
  nav.forEach((item, itemIndex) => {
    if ('children' in item) {
      const group = item as SectionNavGroup;
      const groupEl = ensureGroup(group, itemIndex);
      const childList = groupEl.querySelector<HTMLElement>(':scope > .site-outline__children');
      if (!childList) return;
      const groupLinks = new Set<HTMLElement>();
      for (const child of group.children) {
        const linkEl = ensureLink(child);
        if (childList.children[groupLinks.size] !== linkEl) childList.insertBefore(linkEl, childList.children[groupLinks.size] ?? null);
        groupLinks.add(linkEl);
      }
      [...childList.children].forEach((child) => {
        if (child instanceof HTMLElement && !groupLinks.has(child)) child.remove();
      });
      if (list.children[itemIndex] !== groupEl) list.insertBefore(groupEl, list.children[itemIndex] ?? null);
      kept.add(groupEl);
    } else {
      const linkEl = ensureLink(item as NavLink);
      if (list.children[itemIndex] !== linkEl) list.insertBefore(linkEl, list.children[itemIndex] ?? null);
      kept.add(linkEl);
    }
  });
  [...list.children].forEach((child) => {
    if (child instanceof HTMLElement && !kept.has(child)) child.remove();
  });

  window.dispatchEvent(new CustomEvent('vcd:section-nav-sidebar-synced'));
}

const syncOutlineForStructureChange = (detail: StructureChangeDetail) => {
  if (detail.document && detail.document !== documentKey) return;

  let changed = false;

  if (detail.action === 'insert' && Array.isArray(detail.outlineEntries)) {
    const restored = normalizeOutline(detail.outlineEntries);
    const keys = new Set(restored.map((entry) => `${entry.kind}:${entry.id}`));
    const kept = outline.filter((entry) => !keys.has(`${entry.kind}:${entry.id}`));
    outline.length = 0;
    outline.push(...kept, ...restored);
    changed = true;
  } else if (detail.action === 'insert' && detail.type === 'sectionTitle' && typeof detail.index === 'number') {
    const section = detail.section;
    const sectionId = String(
      detail.sectionId || section?.sectionId || section?.id || '',
    ).trim();
    if (!sectionId) return;

    const block = editableBlocks().find(
      (el) => sectionIndexFromElement(el) === detail.index,
    );
    if (block) applyBlockSectionId(block, sectionId);

    const labelFromDom = block
      ?.querySelector<HTMLElement>('.project-section-title, [data-dev-text-document]')
      ?.textContent
      ?.trim();
    const label = labelFromDom
      || (typeof section?.title === 'string' ? section.title.trim() : '')
      || 'Section title';

    if (outline.some((entry) => entry.kind === 'section' && outlineAnchorId(entry) === sectionId)) {
      return;
    }

    const next = insertOutlineEntriesAtPagePosition(
      outline,
      sectionId,
      [{
        kind: 'section',
        id: sectionId,
        label,
        anchor: sectionId,
      }],
      pageIndexForId,
    );
    outline.length = 0;
    outline.push(...next);
    changed = true;
  } else if (detail.action === 'delete') {
    const sectionId = String(detail.sectionId || '').trim();
    if (sectionId) {
      const kept = outline.filter(
        (entry) => outlineAnchorId(entry) !== sectionId,
      );
      outline.length = 0;
      outline.push(...kept);
      changed = true;
    }
  }

  if (!changed) return;
  syncDevSectionOutlineSidebar();
};

const loadOutlineFromRoot = () => {
  if (!root) return;
  const hasOutlineDataset = root.hasAttribute('data-section-outline');
  let next = normalizeOutline(parseJson(root.dataset.sectionOutline, []));
  if (!hasOutlineDataset) {
    const nav = parseJson<NavItem[]>(root.dataset.sectionNav, []);
    next = outlineFromNav(nav);
  }
  outline.length = 0;
  outline.push(...next);
  outlineInitialized = true;
  writeRootDatasets();
};

export function disposeDevSectionOutlineSync() {
  outlineAbort?.abort();
  outlineAbort = null;
  delete document.documentElement.dataset.devSectionOutlineSync;
  root = null;
  documentKey = '';
  outline.length = 0;
  outlineInitialized = false;
}

export function initDevSectionOutlineSync() {
  if (document.documentElement.dataset.devSectionOutlineSync === '1') return;
  root = document.querySelector<HTMLElement>('[data-section-nav-root]');
  documentKey = root?.dataset.sectionNavDocument?.trim() || '';
  if (!root || !documentKey) return;

  document.documentElement.dataset.devSectionOutlineSync = '1';
  outlineAbort = new AbortController();
  const { signal } = outlineAbort;
  loadOutlineFromRoot();

  window.addEventListener('vcd:dev-section-structure-changed', ((event: CustomEvent<StructureChangeDetail>) => {
    syncOutlineForStructureChange(event.detail ?? { action: 'delete' });
  }) as EventListener, { signal });

}

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeDevSectionOutlineSync());
}

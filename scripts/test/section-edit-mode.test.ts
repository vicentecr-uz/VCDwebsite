import { afterEach, expect, test } from 'bun:test';
import { sectionDropMargins } from '../../src/lib/sectionDropMargins';
import { isDevContentEditing, syncDevModeOnSection } from '../../src/scripts/devSectionMount';
import { getDropZone, remapSectionPaths } from '../../src/scripts/devSectionPaths';
import { createSectionCommands } from '../../src/scripts/devSectionCommands';
import { createHistory } from '../../src/lib/devHistory';
import { Window } from 'happy-dom';

const originalDocument = globalThis.document;
afterEach(() => { globalThis.document = originalDocument; });

class MockElement {
  private attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  constructor(attributes: Record<string, string>) {
    Object.entries(attributes).forEach(([name, value]) => this.attributes.set(name, value));
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
}

class MockZone {
  hidden: boolean;
  inert: boolean;
  dataset: Record<string, string>;
  constructor(private children: MockElement[], documentKey = '', hidden = false, inert = false) {
    this.hidden = hidden;
    this.inert = inert;
    this.dataset = documentKey ? { pageDocument: documentKey } : {};
  }
  closest(selector: string) { return (this.hidden && selector.includes('hidden')) || (this.inert && selector.includes('inert')) ? this : null; }
  querySelector(selector: string) {
    const match = selector.match(/data-(?:dev-spacing|dev-text)-document="([^"]+)"/);
    return match?.[1] === this.dataset.pageDocument ? this.children[0] : null;
  }
  querySelectorAll() { return this.children; }
}

test('section mode suspends mounted content controls and restores them on return to Edit', () => {
  const classes = new Set(['is-dev-mode']);
  globalThis.document = { documentElement: { classList: { contains: (name: string) => classes.has(name) } } } as unknown as Document;
  const control = { hidden: false };
  const trigger = { disabled: false };
  const block = { querySelectorAll: (selector: string) => selector === '[data-dev-mode-only]' ? [control] : [trigger] } as unknown as HTMLElement;

  expect(isDevContentEditing()).toBe(true);
  classes.add('show-section-nav-editor');
  syncDevModeOnSection(block, true);
  expect(isDevContentEditing()).toBe(false);
  expect(control.hidden).toBe(true);
  expect(trigger.disabled).toBe(true);

  classes.delete('show-section-nav-editor');
  syncDevModeOnSection(block, true);
  expect(isDevContentEditing()).toBe(true);
  expect(control.hidden).toBe(false);
  expect(trigger.disabled).toBe(false);

  classes.delete('is-dev-mode');
  syncDevModeOnSection(block, false);
  expect(isDevContentEditing()).toBe(false);
  expect(control.hidden).toBe(true);
  expect(trigger.disabled).toBe(true);
});

test('section reorder remaps carousel paths with the shared path list', () => {
  const spacing = new MockElement({ 'data-dev-spacing-path': JSON.stringify(['sections', 1, 'spacing']) });
  const carousel = new MockElement({ 'data-dev-carousel-path': JSON.stringify(['sections', 1]) });
  const unrelated = new MockElement({ 'data-dev-other-path': JSON.stringify(['sections', 1, 'other']) });
  const zone = new MockZone([spacing, carousel, unrelated]);
  globalThis.document = { querySelectorAll: () => [zone] } as unknown as Document;

  remapSectionPaths({ 0: 2, 1: 0 });

  expect(JSON.parse(spacing.getAttribute('data-dev-spacing-path')!)).toEqual(['sections', 0, 'spacing']);
  expect(JSON.parse(carousel.getAttribute('data-dev-carousel-path')!)).toEqual(['sections', 0]);
  expect(JSON.parse(unrelated.getAttribute('data-dev-other-path')!)).toEqual(['sections', 1, 'other']);
});

test('document scoped remapping preserves the other surface and ignores inactive zones', () => {
  const homePath = new MockElement({ 'data-dev-carousel-path': JSON.stringify(['sections', 1]) });
  const indexPath = new MockElement({ 'data-dev-carousel-path': JSON.stringify(['sections', 1]) });
  const hiddenPath = new MockElement({ 'data-dev-carousel-path': JSON.stringify(['sections', 1]) });
  const homeZone = new MockZone([homePath], 'home', false, true);
  const indexZone = new MockZone([indexPath], 'home-index');
  const hiddenZone = new MockZone([hiddenPath], 'hidden-doc', true);
  globalThis.document = { querySelectorAll: () => [homeZone, indexZone, hiddenZone] } as unknown as Document;

  expect(getDropZone()).toBe(indexZone);
  remapSectionPaths({ 1: 0 }, 'home-index');
  expect(JSON.parse(indexPath.getAttribute('data-dev-carousel-path')!)[1]).toBe(0);
  expect(JSON.parse(homePath.getAttribute('data-dev-carousel-path')!)[1]).toBe(1);
  expect(JSON.parse(hiddenPath.getAttribute('data-dev-carousel-path')!)[1]).toBe(1);
  remapSectionPaths({ 1: 0 }, 'missing-document');
  expect(JSON.parse(indexPath.getAttribute('data-dev-carousel-path')!)[1]).toBe(0);
});

function sectionCommands(paths: Array<[string, Array<string | number>]>) {
  const window = new Window();
  const document = window.document;
  Object.assign(globalThis, { window, document, CustomEvent: window.CustomEvent });
  document.body.innerHTML = '<main data-dev-project-drop-zone data-page-document="home-index"></main>';
  const zone = document.querySelector('main')!;
  const elements = paths.map(([attribute, path]) => {
    const element = document.createElement('div');
    element.setAttribute(attribute, JSON.stringify(path));
    zone.append(element);
    return element;
  });
  const commands = createSectionCommands({
    textStates: [], spacingStates: [], deletableSections: () => [], editorSignal: new AbortController().signal,
    pageHistory: createHistory(), isBusy: () => false, getSavedFormatRange: () => null, showStatus() {},
    stageDetailsRows() {}, findInsertAnchor: () => null, findSectionRootByIndex: () => null, sectionIndexFromRoot: () => null,
    syncPageTopSpacingControls() {}, syncSpacingCaretSuppression() {}, closeSectionMenus() {}, hideFormatBar() {},
    captureFieldHistory() {}, updateActions() {},
  });
  return { ...commands, elements };
}

test('section insertion and deletion keep carousel paths aligned with other section paths', () => {
  const { reindexDevPaths, elements: [spacing, carousel] } = sectionCommands([
    ['data-dev-spacing-path', ['sections', 1, 'spacing']],
    ['data-dev-carousel-path', ['sections', 1]],
  ]);

  reindexDevPaths(1, 1, 'home-index');
  expect(JSON.parse(spacing.getAttribute('data-dev-spacing-path')!)[1]).toBe(2);
  expect(JSON.parse(carousel.getAttribute('data-dev-carousel-path')!)[1]).toBe(2);
  reindexDevPaths(1, -1, 'home-index');
  expect(JSON.parse(spacing.getAttribute('data-dev-spacing-path')!)[1]).toBe(1);
  expect(JSON.parse(carousel.getAttribute('data-dev-carousel-path')!)[1]).toBe(1);
});

test('section insertion remaps queued media paths by document without aliasing', () => {
  const { reindexDevPaths, pendingMedia } = sectionCommands([]);
  const originalPath = ['sections', 1, 'images', 2] as Array<string | number>;
  const pending = {
    id: 'crop:home-index', kind: 'crop' as const,
    payload: { document: 'home-index', path: originalPath }, revert() {},
  };
  const other = {
    id: 'caption:home', kind: 'caption' as const,
    payload: { document: 'home', path: ['sections', 1, 'images', 0] }, revert() {},
  };
  const nonSection = {
    id: 'caption:home-index:global', kind: 'caption' as const,
    payload: { document: 'home-index', path: ['gallery', 1, 'images', 0] }, revert() {},
  };
  [pending, other, nonSection].forEach((change) => pendingMedia.set(change.id, change));

  reindexDevPaths(1, 1, 'home-index');
  expect(pending.payload.path).toEqual(['sections', 2, 'images', 2]);
  expect(originalPath).toEqual(['sections', 1, 'images', 2]);
  expect(other.payload.path).toEqual(['sections', 1, 'images', 0]);
  expect(nonSection.payload.path).toEqual(['gallery', 1, 'images', 0]);
});

test('a card dragged below body text previews the final card and heading margins', () => {
  const win = new Window();
  win.document.body.innerHTML = `
    <section class="project-block--text" data-dev-spacing-value="related"><h2 class="project-section-title">Heading</h2></section>
    <section class="project-card" data-dev-spacing-value="related"></section>
    <section class="project-block--text" data-dev-spacing-value="related"><div class="project-body-text">Body</div></section>`;
  const roots = [...win.document.querySelectorAll('section')] as unknown as HTMLElement[];
  const projectDropMargins = (insertIndex: number) => sectionDropMargins(roots, roots[1], 1, insertIndex, 'after')!;
  const margin = projectDropMargins(0);
  expect(margin(roots[1])).toBe('0px');
  expect(margin(roots[0])).toContain('--text-heading-1-leading');
  expect(projectDropMargins(2)(roots[1])).toContain('--text-body-leading');
});

test('unkeyed drop zone lookup skips secondary zones and keyed lookup prefers an exact document', () => {
  const railPath = new MockElement({ 'data-dev-carousel-path': JSON.stringify(['sections', 1]) });
  const mainPath = new MockElement({ 'data-dev-carousel-path': JSON.stringify(['sections', 1]) });
  const rail = new MockZone([railPath], 'case:rail');
  rail.dataset.devDropZoneSecondary = '';
  rail.querySelector = () => railPath as never;
  const main = new MockZone([mainPath], 'case');
  globalThis.document = { querySelectorAll: () => [rail, main] } as unknown as Document;

  expect(getDropZone()).toBe(main);
  expect(getDropZone('case')).toBe(main);
  expect(getDropZone('case:rail')).toBe(rail);
  main.dataset = {};
  expect(getDropZone('case')).toBeNull();
});

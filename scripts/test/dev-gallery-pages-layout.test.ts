import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { installDom } from './lib/globals';
import { createGalleryPagesLayout } from '../../src/scripts/devGalleryPagesLayout';

const source = readFileSync(new URL('../../src/components/DevGalleryPages.astro', import.meta.url), 'utf8');
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function fixture(hug: { width: number; height: number; content: number }, options: { morphing?: boolean; viewportWidth?: number; landscapeWidth?: number } = {}) {
  const win = new Window({ url: 'http://localhost/', width: (options.viewportWidth ?? 1000) + 32, height: 932 });
  const doc = win.document as unknown as Document;
  doc.documentElement.style.setProperty('--dev-panel-width-landscape', `${options.landscapeWidth ?? 340}px`);
  doc.documentElement.style.setProperty('--dev-panel-pad', '12px');
  doc.documentElement.style.setProperty('--dev-panel-min-width-landscape', '344px');
  doc.body.innerHTML = '<section data-dev-overlay style="font-size: 16px"><div data-dev-gallery-pages><div data-gallery-grid style="padding: 0"></div></div></section>';
  const panel = doc.querySelector<HTMLElement>('[data-dev-overlay]')!;
  const root = doc.querySelector<HTMLElement>('[data-dev-gallery-pages]')!;
  const grid = doc.querySelector<HTMLElement>('[data-gallery-grid]')!;
  panel.classList.toggle('is-dev-overlay-morphing', options.morphing ?? false);
  let measurements = 0;
  Object.defineProperty(panel, 'offsetWidth', { get: () => { measurements += 1; return hug.width; } });
  Object.defineProperty(panel, 'offsetHeight', { get: () => hug.height });
  Object.defineProperty(grid, 'offsetHeight', { get: () => hug.content });
  const restore = installDom(win);
  cleanups.push(async () => { restore(); await win.happyDOM.abort(); });
  const layout = createGalleryPagesLayout(panel, root, grid, null, { view: () => 'grid', hasLoadedPages: () => true });
  return { layout, panel, hug, readMeasurements: () => measurements, thumbWidth: () => Number.parseFloat(root.style.getPropertyValue('--dev-gallery-thumb-w')) };
}

test('morphing skips measurement and leaves the default pending until prepared geometry is valid', () => {
  const f = fixture({ width: 600, height: 700, content: 500 }, { morphing: true });
  f.layout.applyLayoutCaps();
  expect(f.readMeasurements()).toBe(0);
  expect(f.panel.style.height).toBe('');
  f.panel.classList.remove('is-dev-overlay-morphing');
  f.layout.applyLayoutCaps();
  expect(f.readMeasurements()).toBe(1);
  expect(f.thumbWidth()).toBe(100);
  expect(f.panel.style.height).toBe('487px');
  f.panel.style.height = '420px';
  f.layout.applyLayoutCaps();
  expect(f.panel.style.height).toBe('420px');
  f.layout.reset();
  f.layout.applyLayoutCaps();
  expect(f.panel.style.height).toBe('487px');
});

test('empty content keeps the default pending and manual sizing is preserved', () => {
  const empty = fixture({ width: 600, height: 700, content: 0 });
  empty.layout.applyLayoutCaps();
  expect(empty.readMeasurements()).toBe(1);
  expect(empty.panel.style.height).toBe('');
  empty.hug.content = 500;
  empty.layout.applyLayoutCaps();
  expect(empty.panel.style.height).toBe('487px');

  const manual = fixture({ width: 600, height: 700, content: 500 });
  manual.layout.markUserSized();
  manual.panel.style.height = '420px';
  manual.layout.applyLayoutCaps();
  expect(manual.panel.style.height).toBe('420px');
  manual.layout.reset();
  expect(manual.panel.style.height).toBe('');
  manual.layout.applyLayoutCaps();
  expect(manual.panel.style.height).toBe('487px');
});

test('thumbnail columns exactly fill the inner width at default and narrow viewport sizes', () => {
  for (const viewportWidth of [1200, 500, 344]) {
    const f = fixture({ width: 600, height: 700, content: 500 }, { viewportWidth, landscapeWidth: 597 });
    f.layout.applyLayoutCaps();
    expect(f.thumbWidth() * 3 + 2 * 8).toBeCloseTo(Math.min(573, viewportWidth - 24), 8);
  }
});

test('the Pages panel edits one list at a time and saves a list as its ordered projects, never by deleting listings', () => {
  expect(source).toContain('data-gallery-lists');
  expect(source).toContain('const listKey = ');
  expect(source).toMatch(/payload: list\?\.dataset\.homeListId\s*\? \{ document: list\.dataset\.devSpacingDocument, sectionId: list\.dataset\.homeListId, grid: gridOfKey\(grid\), projects: slugs, slugs \}/);
  expect(source).toMatch(/moveProject\(\{ \[activeGrid\]: current \}, page\.slug/);
  expect(source).toMatch(/filter === 'off'\) return !inAnyList\(page\.slug\)/);
  const reorder = readFileSync(new URL('../../src/components/DevGalleryReorder.astro', import.meta.url), 'utf8');
  expect(reorder).toContain("grid.dataset.homeListId");
  expect(reorder).toContain("'vcd:dev-list-order-change'");
  const editor = readFileSync(new URL('../../src/scripts/devTextEditor.ts', import.meta.url), 'utf8');
  expect(editor).toMatch(/lists: \[\{ document: membership\.document, target: \{ sectionId: serverId \}, projects: membership\.projects \}\]/);
});

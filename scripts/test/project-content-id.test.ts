import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { spacingDevAttrs } from '../../src/lib/projectStack';
import { withDevEditTarget } from '../../src/scripts/devEditTarget';

const originalDocument = globalThis.document;

const originalDev = process.env.DEV;
const inDev = (dev: boolean) => {
  if (dev) process.env.DEV = 'true';
  else delete process.env.DEV;
};

test('DEV spacing metadata carries canonical content IDs separately from section anchors', () => {
  inDev(true);
  const attrs = spacingDevAttrs('new-classic', ['sections', 2], 'section', { contentId: 'content-42' });
  expect(attrs?.['data-dev-content-id']).toBe('content-42');
  expect(attrs?.['data-dev-spacing-path']).toBe('["sections",2,"spacing"]');
});

test('production spacing metadata omits editor-only content IDs', () => {
  inDev(true);
  expect(spacingDevAttrs('new-classic', ['sections', 2], 'section', { contentId: 'content-42' })).toBeDefined();
  inDev(false);
  expect(spacingDevAttrs('new-classic', ['sections', 2], 'section', { contentId: 'content-42' })).toBeUndefined();
});

test('mounted section and nested item metadata resolve canonical IDs independently of outline anchors', () => {
  const window = new Window();
  globalThis.document = window.document as unknown as Document;
  document.body.innerHTML = `<section id="outline-anchor" data-dev-content-id="content-42" data-dev-spacing-document="knife" data-dev-spacing-path='["sections",2,"spacing"]'>
    <figure data-grid-item-id="image-7" data-dev-image-path='["sections",2,"items",0]'></figure>
  </section>`;
  const item = document.querySelector<HTMLElement>('figure')!;
  const queued = withDevEditTarget<Record<string, unknown>>({ document: 'knife', path: ['sections', 2, 'items', 0] }, item);
  expect(queued.target).toEqual({ sectionId: 'content-42', itemId: 'image-7' });
  expect(queued.target?.sectionId).not.toBe('outline-anchor');
});

afterEach(() => {
  globalThis.document = originalDocument;
  if (originalDev === undefined) delete process.env.DEV;
  else process.env.DEV = originalDev;
});

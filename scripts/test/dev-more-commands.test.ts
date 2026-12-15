import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { installDom } from './lib/globals';
import { pageHistory } from '../../src/lib/devHistory';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  pageHistory.clear();
});

async function mount(page: string) {
  const win = new Window({ url: 'http://localhost/tapico', width: 390, height: 800 });
  win.document.body.innerHTML = `${page}<div data-dev-more-actions data-dev-mode-only hidden><button data-dev-more aria-expanded="false" aria-label="More"></button></div>`;
  (win.HTMLElement.prototype as unknown as { showPopover: () => void }).showPopover = function showPopover() {};
  const restore = installDom(win, { fetch: async () => ({ ok: true }), setInterval: () => 0, clearInterval: () => {} });
  const { mountDevModeController } = await import('../../src/scripts/devModeController');
  const dispose = mountDevModeController();
  win.document.dispatchEvent(new win.Event('astro:page-load'));
  cleanups.push(async () => { dispose(); restore(); await win.happyDOM.abort(); });
  const doc = win.document as unknown as Document;
  const seen: Array<{ type: string; code?: string; alt?: boolean; meta?: boolean; shift?: boolean; detail?: unknown }> = [];
  doc.addEventListener('keydown', (event) => { seen.push({ type: 'keydown', code: event.code, alt: event.altKey, meta: event.metaKey, shift: event.shiftKey }); });
  for (const type of ['vcd:dev-mode-request', 'vcd:section-nav-editor-request']) win.addEventListener(type, (event: unknown) => { seen.push({ type, detail: (event as CustomEvent).detail }); });
  win.dispatchEvent(new win.CustomEvent('vcd:dev-mode-request', { detail: { active: true } }));
  seen.length = 0;
  const more = doc.querySelector<HTMLButtonElement>('[data-dev-more]')!;
  const click = (el: Element) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
  const open = () => click(more);
  const items = () => [...doc.querySelectorAll<HTMLButtonElement>('.dev-launcher .dev-menu__item')];
  const labels = () => items().map((item) => item.textContent);
  const press = (label: string) => click(items().find((item) => item.textContent === label)!);
  return { win, doc, more, open, items, labels, press, seen };
}

test('More opens the launcher with the page commands, and rows run the shortcut handlers', async () => {
  const h = await mount('<main id="main-content" data-section-nav-root></main><section data-dev-project-grid="home"></section><div data-site-annotation-document="home"></div>');
  h.open();
  assert.deepEqual(h.labels(), ['Undo', 'Redo', 'Assets', 'Pages', 'New page', 'Draw', 'Sections', 'Log issue', 'Exit Edit']);
  assert.equal(h.more.getAttribute('aria-expanded'), 'true');
  h.press('Assets');
  assert.deepEqual(h.seen.at(-1), { type: 'keydown', code: 'KeyA', alt: true, meta: false, shift: false });
  assert.equal(h.doc.querySelector('.dev-launcher'), null);
  h.open();
  h.press('Log issue');
  assert.equal(h.seen.at(-1)?.code, 'KeyI');
  h.open();
  h.press('Exit Edit');
  assert.deepEqual(h.seen.at(-1), { type: 'vcd:dev-mode-request', detail: { active: false } });
  h.open();
  h.press('Sections');
  assert.deepEqual(h.seen.at(-1), { type: 'vcd:section-nav-editor-request', detail: { active: true } });
});

test('commands that do not apply to the page are left out and Undo follows the history', async () => {
  const h = await mount('<main id="main-content"></main>');
  h.open();
  assert.deepEqual(h.labels(), ['Undo', 'Redo', 'Assets', 'Log issue', 'Exit Edit']);
  assert.equal(h.items()[0].disabled, true);
  assert.equal(h.items()[1].disabled, true);
  h.press('Undo');
  assert.equal(h.seen.filter((event) => event.meta).length, 0);
});

test('a second tap on More closes the launcher', async () => {
  const h = await mount('<main id="main-content"></main>');
  h.open();
  assert.ok(h.doc.querySelector('.dev-launcher'));
  h.open();
  assert.equal(h.doc.querySelector('.dev-launcher'), null);
  assert.equal(h.more.getAttribute('aria-expanded'), 'false');
});

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';

afterEach(unmountTextEditors);

test('the link panel opens the typed link in a new tab, so touch needs no modifier click', async () => {
  const h = await mountTextEditor('<main><p data-dev-text-document="demo" data-dev-text-path=\'["p"]\'>Words</p></main>');
  const opened: unknown[][] = [];
  (h.win as unknown as { open: (...args: unknown[]) => void }).open = (...args) => { opened.push(args); };
  const input = h.document.querySelector<HTMLInputElement>('[data-dev-text-link-input]')!;
  const open = h.document.querySelector<HTMLButtonElement>('[data-dev-text-open-link]')!;
  input.value = 'example.com';
  input.dispatchEvent(new h.win.Event('input', { bubbles: true }) as unknown as Event);
  assert.equal(open.disabled, false);
  open.dispatchEvent(new h.win.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
  assert.deepEqual(opened, [['https://example.com', '_blank', 'noopener']]);
  input.value = 'not a url';
  input.dispatchEvent(new h.win.Event('input', { bubbles: true }) as unknown as Event);
  assert.equal(open.disabled, true);
  open.dispatchEvent(new h.win.MouseEvent('click', { bubbles: true, cancelable: true }) as unknown as Event);
  assert.equal(opened.length, 1);
});

test('Done leaves text editing without saving or losing the block selection', async () => {
  const h = await mountTextEditor(`<main><section class="is-dev-touch-selected"><p data-dev-text-document="demo" data-dev-text-path='["p"]'>Words</p></section></main>`);
  const text = h.document.querySelector<HTMLElement>('section p')!;
  text.focus();
  assert.equal(h.document.activeElement, text);
  h.document.querySelector<HTMLButtonElement>('[data-dev-text-done]')!.click();
  assert.notEqual(h.document.activeElement, text);
  assert.equal(h.document.documentElement.classList.contains('is-dev-text-caret'), false);
  assert.ok(h.document.querySelector('section.is-dev-touch-selected'));
  assert.equal(h.requests.some(({ method }) => method === 'POST'), false);
});

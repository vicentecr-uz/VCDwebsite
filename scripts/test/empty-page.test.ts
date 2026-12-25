import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { syncEmptyZoneState } from '../../src/scripts/devEmptyPage';
import { installDom } from './lib/globals';

let restore: (() => void) | undefined;
afterEach(() => { restore?.(); restore = undefined; });

test('empty state follows actual roots and targets only the trailing sentinel per zone', () => {
  const win = new Window();
  const document = win.document as unknown as Document;
  restore = installDom(win);
  document.body.innerHTML = `
    <main data-dev-project-drop-zone data-page-document="home">
      <section id="text" data-dev-spacing-document="home" data-dev-spacing-path='["sections",0,"spacing"]' data-dev-section-deletable="bodyText"></section>
      <section id="fixed" data-dev-spacing-document="home" data-dev-spacing-path='["sections",1,"spacing"]'></section>
      <div id="sentinel" data-dev-spacing-document="home" data-dev-spacing-path='["sections",2,"spacing"]' data-dev-spacing-write-path='["trailingSpacing"]'></div>
    </main>
    <div data-dev-project-drop-zone data-page-document="home-index">
      <section data-dev-spacing-document="home-index" data-dev-spacing-path='["sections",0,"spacing"]'></section>
      <div id="hidden-sentinel" data-dev-spacing-document="home-index" data-dev-spacing-path='["sections",0,"spacing"]' data-dev-spacing-write-path='["trailingSpacing"]'></div>
    </div>`;
  const filled = document.querySelector<HTMLElement>('[data-page-document="home"]')!;
  const hidden = document.querySelector<HTMLElement>('[data-page-document="home-index"]')!;
  const states = ['text', 'sentinel', 'hidden-sentinel'].map((id) => ({ element: document.getElementById(id)!, control: document.createElement('button') }));
  const adds = () => states.filter((state) => state.control.classList.contains('is-dev-empty-add'));

  syncEmptyZoneState(states);
  expect(filled.classList.contains('is-dev-empty-page')).toBe(false);
  expect(hidden.classList.contains('is-dev-empty-page')).toBe(false);
  expect(adds()).toEqual([]);

  document.getElementById('text')!.remove();
  document.getElementById('fixed')!.remove();
  syncEmptyZoneState(states);
  expect(filled.classList.contains('is-dev-empty-page')).toBe(true);
  expect(adds()).toEqual([states[1]]);

  const restored = document.createElement('section');
  restored.dataset.devSpacingDocument = 'home';
  restored.dataset.devSpacingPath = '["sections",0,"spacing"]';
  filled.prepend(restored);
  syncEmptyZoneState(states);
  expect(filled.classList.contains('is-dev-empty-page')).toBe(false);
  expect(adds()).toEqual([]);
});

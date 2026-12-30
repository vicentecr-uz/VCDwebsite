import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { ensurePressTickerLoop, focusedPressTickerPhase, measurePressTicker, removePressTickerLoop } from '../../src/scripts/pressTickerSets';
import { installGlobals } from './lib/globals';

installGlobals({ getComputedStyle: () => ({ columnGap: '56px', gap: '56px' }) });

const makeTicker = (sourceCount: number, viewportWidth: number) => {
  const window = new Window();
  const document = window.document as unknown as Document;
  const root = document.createElement('section');
  root.dataset.pressTickerCount = String(sourceCount);
  const viewport = document.createElement('div');
  Object.defineProperty(viewport, 'clientWidth', { value: viewportWidth, configurable: true });
  const track = document.createElement('div');
  for (let set = 0; set < 2; set += 1) {
    for (let index = 0; index < sourceCount; index += 1) {
      const item = document.createElement('article');
      item.dataset.pressTickerItem = '';
      item.dataset.pressTickerSource = String(index);
      Object.defineProperty(item, 'offsetLeft', { value: (set * sourceCount + index) * 280, configurable: true });
      const link = document.createElement('a');
      item.append(link);
      track.append(item);
    }
  }
  viewport.append(track);
  root.append(viewport);
  return { track, viewport, measure: () => measurePressTicker(root, track, viewport) };
};

test('measure adds enough complete source sets for narrow, normal, and wide viewports', () => {
  for (const [sourceCount, viewportWidth, expectedSets] of [[1, 320, 3], [2, 750, 3], [5, 1600, 3]]) {
    const { track, measure } = makeTicker(sourceCount, viewportWidth);
    measure();
    assert.equal(track.querySelectorAll('[data-press-ticker-item]').length, sourceCount * expectedSets);
  }
});

test('repeat measurement preserves generated nodes, then removes excess sets on resize', () => {
  const { track, viewport, measure } = makeTicker(2, 750);
  measure();
  const generated = [...track.querySelectorAll('[data-press-ticker-generated]')];
  measure();
  assert.deepEqual([...track.querySelectorAll('[data-press-ticker-generated]')], generated);

  Object.defineProperty(viewport, 'clientWidth', { value: 320, configurable: true });
  measure();
  assert.equal(track.querySelectorAll('[data-press-ticker-generated]').length, 0);
  assert.equal(track.querySelectorAll('[data-press-ticker-item]').length, 4);
});

test('generated clones are hidden and every cloned link is unfocusable', () => {
  const { track, measure } = makeTicker(2, 750);
  measure();
  const generated = [...track.querySelectorAll<HTMLElement>('[data-press-ticker-generated]')];
  assert.equal(generated.length, 2);
  generated.forEach((item) => {
    assert.equal(item.getAttribute('aria-hidden'), 'true');
    assert.equal(item.querySelector('a')?.tabIndex, -1);
  });
});

test('measure retains the true source period when more sets are present', () => {
  const { track, measure } = makeTicker(2, 1600);
  assert.equal(measure(), 560);
  const firstSet = [...track.querySelectorAll<HTMLElement>('[data-press-ticker-item]')].slice(0, 2);
  assert.equal(firstSet[0].offsetLeft, 0);
  assert.equal(firstSet[1].offsetLeft, 280);
  assert.equal(track.querySelectorAll('[data-press-ticker-item]').length, 8);
});

test('reduced motion removes every loop copy and preserves the original links across changes', () => {
  const { track, measure } = makeTicker(2, 1600);
  const originals = [...track.children].slice(0, 2);
  track.replaceChildren(...originals);
  for (let index = 0; index < 2; index++) {
    ensurePressTickerLoop(track);
    assert.equal(track.children.length, 4);
    Object.defineProperty(track.children[2], 'offsetLeft', { value: 560 });
    measure();
    assert.equal(track.children.length, 8);
    removePressTickerLoop(track);
    assert.deepEqual([...track.children], originals);
    assert.equal(track.querySelectorAll('a').length, 2);
  }
});

test('focus reveals clipped cards on either edge without moving a fully visible card', () => {
  const { track } = makeTicker(3, 320);
  const card = track.querySelectorAll<HTMLElement>('article')[1];
  Object.defineProperty(card, 'offsetWidth', { value: 224 });
  assert.equal(focusedPressTickerPhase(0, 320, card), 184);
  assert.equal(focusedPressTickerPhase(200, 320, card), 200);
  assert.equal(focusedPressTickerPhase(800, 320, card), 280);
  assert.equal(focusedPressTickerPhase(800, 320, track.querySelector('article')!), 0);
});

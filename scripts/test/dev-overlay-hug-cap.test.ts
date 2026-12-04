import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';

const component = readFileSync(new URL('../../src/components/DevOverlay.astro', import.meta.url), 'utf8');
const start = component.indexOf('    if (isPortrait) {');
const end = component.indexOf('    let lastObservedHeight', start);
const compiled = new Bun.Transpiler({ loader: 'ts' }).transformSync(
  component.slice(start, end).replace('portraitScheduleConstrain = scheduleConstrain;', 'portraitScheduleConstrain = scheduleConstrain; exposed = constrainPortraitHeight;'),
);

function fixture(viewport: number, content: number) {
  const window = new Window();
  Object.defineProperty(window, 'innerHeight', { value: viewport, writable: true });
  const doc = window.document;
  const overlay = doc.createElement('div');
  overlay.className = 'dev-overlay dev-overlay--portrait is-dev-overlay-open';
  const body = doc.createElement('div');
  overlay.append(body);
  const state = { content };
  const chrome = 40;
  const bodyHeight = () => {
    const cap = Number.parseFloat(overlay.style.maxHeight);
    return Number.isFinite(cap) && body.style.flex !== '0 0 auto' ? Math.min(state.content, cap - chrome) : state.content;
  };
  Object.defineProperties(body, {
    offsetHeight: { get: bodyHeight },
    clientHeight: { get: bodyHeight },
  });
  Object.defineProperty(overlay, 'offsetHeight', { get: () => chrome + bodyHeight() });
  const pending: Array<() => void> = [];
  const observed: unknown[] = [];
  let resizeCallback: () => void = () => {};
  class FakeResizeObserver {
    constructor(cb: () => void) { resizeCallback = cb; }
    observe(target: unknown) { observed.push(target); }
    disconnect() {}
  }
  class FakeMutationObserver { constructor(_: unknown) {} observe() {} disconnect() {} }
  const api = new Function(
    'overlay', 'body', 'scope', 'collapse', 'wantVisible', 'ownObserver', 'ResizeObserver', 'MutationObserver', 'getComputedStyle',
    'const isPortrait = true; let exposed = null; let portraitScheduleConstrain = null;\n' + compiled + '\nreturn { constrain: exposed };',
  )(
    overlay, body, { frame: (fn: () => void) => { pending.push(fn); return 1; }, listen() {} }, { animating: false }, true,
    (o: unknown) => o, FakeResizeObserver, FakeMutationObserver, () => ({ fontSize: '16px' }),
  );
  return { overlay, body, state, api, observed, fireResize: () => { resizeCallback(); pending.splice(0).forEach((fn) => fn()); } };
}

test('a viewport shorter than the content caps the panel at the viewport and keeps the body scrollable', () => {
  const f = fixture(300, 600);
  f.api.constrain();
  expect(Number.parseFloat(f.overlay.style.maxHeight)).toBe(300 - 32);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(true);
});

test('a roomy viewport hugs the content without scrolling', () => {
  const f = fixture(900, 200);
  f.api.constrain();
  expect(Number.parseFloat(f.overlay.style.maxHeight)).toBe(240);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(false);
});

test('content that grows after measurement re-measures through the content observer', () => {
  const f = fixture(300, 100);
  f.api.constrain();
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(false);
  f.state.content = 600;
  f.fireResize();
  expect(Number.parseFloat(f.overlay.style.maxHeight)).toBe(300 - 32);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(true);
});

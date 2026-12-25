import { expect, test, afterEach } from 'bun:test';
import { mountDevPanel, unmountDevPanels } from './lib/devPanel';

afterEach(unmountDevPanels);

function openPortrait(viewport: number, content: number) {
  const f = mountDevPanel({ portrait: true, hidden: true, viewport: { width: 1000, height: viewport }, content });
  f.overlay.hidden = false;
  f.step(); f.step(); f.step();
  return f;
}

const cap = (f: ReturnType<typeof mountDevPanel>) => Number.parseFloat(f.overlay.style.maxHeight);

test('a viewport shorter than the content caps the panel at the viewport and keeps the body scrollable', () => {
  const f = openPortrait(300, 600);
  expect(cap(f)).toBe(300 - 32);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(true);
});

test('a roomy viewport hugs the content without scrolling', () => {
  const f = openPortrait(900, 200);
  expect(cap(f)).toBe(240);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(false);
});

test('content that grows after measurement re-measures through the content observer', () => {
  const f = openPortrait(300, 100);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(false);
  f.state.content = 600;
  f.observe(f.content, 600);
  f.step();
  expect(cap(f)).toBe(300 - 32);
  expect(f.overlay.classList.contains('is-body-scrollable')).toBe(true);
});

import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountDevPanel, unmountDevPanels } from './lib/devPanel';

afterEach(unmountDevPanels);

const originalDev = process.env.DEV;
afterEach(() => { if (originalDev === undefined) delete process.env.DEV; else process.env.DEV = originalDev; });

test('coordinate probes keep the panel entrance fade enabled', () => {
  const f = mountDevPanel({ stored: '{"x":0.3,"y":0.3}' });
  expect(f.rect().left).toBe(300);
  expect(f.transitions.length).toBeGreaterThan(0);
  expect(f.transitions.every((transition) => transition === '')).toBe(true);
});

test('persists top-left fractions and restores proportional position without panel-size subtraction', () => {
  const f = mountDevPanel();
  f.drag([10, 10], [310, 250]);
  expect(JSON.parse(f.stored()!)).toEqual({ x: 0.3, y: 0.3 });
  expect(f.rect().left).toBe(300);
  expect(f.rect().top).toBe(240);
  f.resizeViewport(800, 400);
  expect(f.rect().left).toBe(240);
  expect(f.rect().top).toBe(120);
  expect(JSON.parse(f.stored()!)).toEqual({ x: 0.3, y: 0.3 });
});

test('defers legacy center and absolute migration until the panel has rendered', () => {
  for (const [stored, expected] of [
    ['{"u":0.5,"v":0.5}', { x: 0.4, y: 0.4 }],
    ['{"left":300,"top":240}', { x: 0.3, y: 0.3 }],
  ] as const) {
    const f = mountDevPanel({ stored, size: { width: 0, height: 0 } });
    expect(f.stored()).toBe(stored);
    f.size.width = 200;
    f.size.height = 160;
    f.overlay.hidden = true;
    f.overlay.hidden = false;
    expect(JSON.parse(f.stored()!)).toEqual(expected);
  }
});

test('viewport clamping does not overwrite the stored proportional preference', () => {
  const f = mountDevPanel({ stored: '{"x":0.9,"y":0.9}' });
  expect(f.rect().left).toBe(800);
  expect(f.rect().top).toBe(640);
  f.resizeViewport(700, 250);
  expect(f.rect().left).toBe(500);
  expect(f.rect().top).toBe(90);
  expect(JSON.parse(f.stored()!)).toEqual({ x: 0.9, y: 0.9 });
});

test('resizing suppresses position writes but still snaps, while content resize clamps the current rect', async () => {
  const f = mountDevPanel();
  f.overlay.hidden = true;
  f.overlay.hidden = false;
  f.step(); f.step();
  expect(f.overlay.classList.contains('is-dev-overlay-open')).toBe(true);
  f.observe(f.overlay, 160);
  f.overlay.style.left = '950px';
  f.overlay.style.top = '30px';
  f.resizeGesture.start();
  f.size.height = 60;
  f.observe(f.overlay, 60);
  expect(f.overlay.style.left).toBe('950px');
  expect(f.overlay.classList.contains('is-minimized')).toBe(true);
  expect(f.overlay.dataset.restoredHeight).toBe('160px');

  f.resizeGesture.end();
  await new Promise((resolve) => setTimeout(resolve, 300));
  f.size.height = 120;
  f.observe(f.overlay, 120);
  expect(f.rect().left).toBe(800);
});

test('portrait opening clears the stale natural cap before showing and schedules a fresh cap after opening', () => {
  for (const height of ['', '220px']) {
    const f = mountDevPanel({ portrait: true, hidden: true, content: 120 });
    f.step();
    f.overlay.style.maxHeight = '280px';
    f.overlay.style.height = height;
    f.overlay.hidden = false;
    expect(f.overlay.style.maxHeight).toBe(height ? '280px' : '');
    f.step();
    expect(f.overlay.style.maxHeight).toBe(height ? '280px' : '');
    f.step();
    f.step();
    expect(f.overlay.classList.contains('is-dev-overlay-open')).toBe(true);
    expect(f.overlay.style.maxHeight).toBe('160px');
  }
});

test('hoisted overlay ignores page resize and unrelated chrome moves but follows shell resize', () => {
  process.env.DEV = 'true';
  const f = mountDevPanel({ stored: '{"x":0.3,"y":0.3}' });
  const shell = new Window();
  Object.defineProperties(shell, { innerWidth: { value: 700 }, innerHeight: { value: 400 } });
  shell.document.body.append(f.overlay as unknown as Parameters<typeof shell.document.body.append>[0]);
  f.win.dispatchEvent(new f.win.Event('vcd:canvas-chrome-moved'));
  f.overlay.style.left = '10px';
  f.resizeViewport(800, 400);
  f.win.dispatchEvent(new f.win.Event('vcd:canvas-chrome-moved'));
  expect(f.overlay.style.left).toBe('10px');
  shell.dispatchEvent(new shell.Event('resize'));
  expect(f.rect().left).toBe(210);
});

test('below 40em the panel docks as a sheet: no drag, no placement and no stored position change', () => {
  const f = mountDevPanel({ stored: '{"x":0.3,"y":0.3}', viewport: { width: 390, height: 800 } });
  expect(f.overlay.style.left).toBe('');
  f.drag([10, 10], [310, 250]);
  expect(f.overlay.style.left).toBe('');
  expect(f.overlay.style.top).toBe('');
  expect(JSON.parse(f.stored()!)).toEqual({ x: 0.3, y: 0.3 });
});

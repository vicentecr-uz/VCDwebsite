import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { FLOOR, FLOOR_DROP, SHADOW, STAGE, TIMING, capsuleGap, floorGap, mountNotFoundSpinner, pillExtent, planPile, restPositions, shadowStrength } from '../../src/lib/notFoundSpinner';

const seeds = (n: number) => () => (n = (n * 16807) % 2147483647) / 2147483647;

test('every pile rests inside the stage with the lowest pill on the floor line', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { pills } = planPile(seeds(seed));
    const rests = restPositions(pills);
    expect(rests).toHaveLength(8);
    const bottoms = rests.map((p) => p.y + pillExtent(p.tilt).halfH);
    for (const [i, p] of rests.entries()) {
      const { halfW, halfH } = pillExtent(p.tilt);
      expect(p.x - halfW).toBeGreaterThanOrEqual(STAGE.minX);
      expect(p.x + halfW).toBeLessThanOrEqual(STAGE.maxX);
      expect(p.y - halfH).toBeGreaterThanOrEqual(STAGE.minY);
      expect(bottoms[i]).toBeLessThanOrEqual(FLOOR + 1e-6);
    }
    expect(Math.max(...bottoms)).toBeCloseTo(FLOOR, 2);
  }
});

test('random values stay bounded and the pile comes to rest within the budget', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { pills, end } = planPile(seeds(seed));
    expect(end).toBeLessThanOrEqual(TIMING.maxEnd);
    expect(end).toBeGreaterThan(2000);
    for (const p of pills) {
      expect(Math.abs(p.tilt)).toBeLessThanOrEqual(20);
      expect(p.fall).toBeGreaterThanOrEqual(TIMING.drop);
      expect(p.fall).toBeLessThanOrEqual(TIMING.drop + 7 * TIMING.gap + TIMING.jitter);
      expect(p.frames.map((f) => f.t)).toEqual([...p.frames.map((f) => f.t)].sort((a, b) => a - b));
      expect(p.frames.at(-1)).toMatchObject({ x: p.rest.x, y: p.rest.y, r: p.rest.r });
      for (const f of p.frames) expect(f.y).toBeLessThanOrEqual(p.rest.y + 1e-6);
    }
  }
});

test('resting capsules never overlap and each rests on the floor or another pill', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rests = restPositions(planPile(seeds(seed)).pills);
    rests.forEach((p, i) => {
      const gaps = rests.flatMap((q, j) => (j === i ? [] : [capsuleGap({ ...p, t: p.tilt }, { ...q, t: q.tilt })]));
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(-0.5);
      expect(Math.min(floorGap({ ...p, t: p.tilt }), ...gaps)).toBeLessThanOrEqual(1);
    });
  }
});

test('pills pack closer than the old worst-case spacing', () => {
  let total = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const rests = restPositions(planPile(seeds(seed)).pills);
    const poses = rests.map((p) => ({ ...p, t: p.tilt }));
    total += poses.reduce((sum, p, i) => sum + Math.min(...poses.flatMap((q, j) => (j === i ? [] : [capsuleGap(p, q)]))), 0) / poses.length;
  }
  expect(total / 200).toBeLessThan(0.2);
});

test('shadow strength falls monotonically with height', () => {
  let prev = Infinity;
  for (let h = 0; h <= 12; h += 0.25) {
    const s = shadowStrength(h);
    expect(s).toBeLessThanOrEqual(prev);
    prev = s;
  }
  expect(shadowStrength(0)).toBe(1);
  expect(shadowStrength(12)).toBeLessThan(0.15);
  expect(shadowStrength(SHADOW.reach)).toBeCloseTo(0.5, 5);
});

test('shadow constants and floor offset', () => {
  expect(SHADOW.spread).toBeGreaterThanOrEqual(2.5);
  expect(SHADOW.spread).toBeLessThanOrEqual(3);
  expect(SHADOW.reach).toBeGreaterThanOrEqual(4);
  expect(SHADOW.reach).toBeLessThanOrEqual(5);
  expect(SHADOW.peak).toBeCloseTo(0.3, 5);
  expect(FLOOR_DROP).toBeGreaterThanOrEqual(24);
  expect(FLOOR_DROP).toBeLessThanOrEqual(36);
  expect(FLOOR).toBe(24 + FLOOR_DROP);
});

test('the animation runs and the shadows track the planned pile even when reduced motion is set', () => {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = `<div id="root"><svg>${Array.from({ length: 8 }, () => '<g><rect></rect></g>').join('')}</svg><div data-not-found-floor></div><div data-not-found-home></div></div>`;
  const root = document.getElementById('root') as unknown as HTMLElement;
  const animated: Element[] = [];
  const stub = function (this: Element) { animated.push(this); return { pause() {}, play() {}, cancel() {} }; };
  (window as any).matchMedia = () => ({ matches: true });
  (window.HTMLElement.prototype as any).animate = stub;
  (window.SVGElement.prototype as any).animate = stub;
  root.querySelectorAll('*').forEach((el) => { (el as any).animate = stub; });
  mountNotFoundSpinner(root, { random: seeds(7) }).start();
  expect(animated.length).toBeGreaterThanOrEqual(8 * 3 + 1);
  expect(root.querySelector('[data-not-found-floor]')!.children).toHaveLength(8);
  expect(root.querySelector<HTMLElement>('[data-not-found-home]')!.style.opacity).toBe('');
  expect(root.style.getPropertyValue('--floor-drop')).toBe(`${FLOOR_DROP * 2}px`);
  for (const span of root.querySelector('[data-not-found-floor]')!.children) {
    expect(Number.parseFloat((span as HTMLElement).style.width)).toBeGreaterThan(0);
  }
});

test('the floor draws no line of its own, only per-pill shadows', () => {
  const css = readFileSync('src/components/NotFoundSpinner.astro', 'utf8');
  expect(css).not.toMatch(/__floor::(before|after)/);
  expect(css).not.toContain('--site-hairline');
});

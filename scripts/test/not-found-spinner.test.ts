import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { AURA_RADIUS, FLOOR, FLOOR_DROP, SPOKE, STAGE, TIMING, auraAlpha, capsuleGap, floorAlpha, floorGap, mountNotFoundSpinner, pillExtent, planPile, restPositions } from '../../src/lib/notFoundSpinner';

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

test('aura falloff is monotonic with distance and reaches zero at the radius', () => {
  let prev = Infinity;
  for (let d = 0; d <= AURA_RADIUS + 2; d += 0.25) {
    const a = auraAlpha(d);
    expect(a).toBeLessThanOrEqual(prev);
    prev = a;
  }
  expect(auraAlpha(0)).toBe(1);
  expect(auraAlpha(AURA_RADIUS)).toBe(0);
  expect(AURA_RADIUS).toBeGreaterThanOrEqual(1.5 * SPOKE.length);
  expect(AURA_RADIUS).toBeLessThanOrEqual(2 * SPOKE.length);
});

test('at rest the floor line is lit under floor-resting pills and dim under the top of the pile', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rests = restPositions(planPile(seeds(seed)).pills);
    const low = rests.reduce((a, b) => (b.y > a.y ? b : a));
    const high = rests.reduce((a, b) => (b.y < a.y ? b : a));
    expect(floorAlpha(rests, low.x)).toBeGreaterThan(0.5);
    expect(floorAlpha([high], high.x)).toBeLessThan(floorAlpha([low], low.x));
  }
});

test('floor offset', () => {
  expect(FLOOR_DROP).toBeGreaterThanOrEqual(24);
  expect(FLOOR_DROP).toBeLessThanOrEqual(36);
  expect(FLOOR).toBe(24 + FLOOR_DROP);
});

test('the animation runs and one floor element carries one aura mask layer per pill', () => {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = `<div id="root"><svg>${Array.from({ length: 8 }, () => '<g><rect></rect></g>').join('')}</svg><div data-not-found-floor></div><div data-not-found-home></div></div>`;
  const root = document.getElementById('root') as unknown as HTMLElement;
  const animated: Element[] = [];
  const stub = function (this: Element) { animated.push(this); return { pause() {}, play() {}, cancel() {} }; };
  (window.HTMLElement.prototype as any).animate = stub;
  (window.SVGElement.prototype as any).animate = stub;
  root.querySelectorAll('*').forEach((el) => { (el as any).animate = stub; });
  const spinner = mountNotFoundSpinner(root, { random: seeds(7) });
  spinner.start();
  expect(animated.length).toBe(8 * 2 + 1);
  const floors = root.querySelectorAll<HTMLElement>('[data-not-found-floor]');
  expect(floors).toHaveLength(1);
  expect(floors[0].children).toHaveLength(0);
  const mask = floors[0].style.getPropertyValue('mask-image');
  expect(mask.match(/radial-gradient\(/g)).toHaveLength(8);
  for (let i = 0; i < 8; i++) {
    expect(floors[0].style.getPropertyValue(`--x${i}`)).toMatch(/px$/);
    expect(floors[0].style.getPropertyValue(`--y${i}`)).toMatch(/px$/);
  }
  expect(root.style.getPropertyValue('--floor-drop')).toBe(`${FLOOR_DROP * 2}px`);
  spinner.cleanup();
});

test('the floor line is invisible by default and no per-pill shadows remain', () => {
  const css = readFileSync('src/components/NotFoundSpinner.astro', 'utf8');
  expect(css).toContain('mask-image: linear-gradient(transparent, transparent)');
  expect(css).not.toMatch(/__floor > :global\(span\)/);
  expect(readFileSync('src/lib/notFoundSpinner.ts', 'utf8')).not.toMatch(/shadow/i);
});

test('the floor line uses the faint token and the home link sits two space units below it', () => {
  const css = readFileSync('src/components/NotFoundSpinner.astro', 'utf8');
  expect(css).toMatch(/__floor \{[^}]*background: var\(--sys-color-on-srf-faint\)/);
  expect(css).toContain('var(--floor-drop) + var(--space-unit) * 2');
});

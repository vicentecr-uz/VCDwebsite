import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { FLOOR, STAGE, TIMING, mountNotFoundSpinner, pillExtent, planPile, restPositions } from '../../src/lib/notFoundSpinner';

const seeds = (n: number) => () => (n = (n * 16807) % 2147483647) / 2147483647;

test('every pile rests inside the stage with the bottom row on the floor line', () => {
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
    expect(Math.max(...bottoms)).toBeCloseTo(FLOOR, 5);
  }
});

test('random values stay bounded and the pile comes to rest within the budget', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { pills, end } = planPile(seeds(seed));
    expect(end).toBeLessThanOrEqual(TIMING.maxEnd);
    expect(end).toBeGreaterThan(2000);
    for (const p of pills) {
      expect(Math.abs(p.tilt)).toBeLessThanOrEqual(16);
      expect(p.fall).toBeGreaterThanOrEqual(TIMING.drop);
      expect(p.fall).toBeLessThanOrEqual(TIMING.drop + 7 * TIMING.gap + TIMING.jitter);
      expect(p.frames.map((f) => f.t)).toEqual([...p.frames.map((f) => f.t)].sort((a, b) => a - b));
      expect(p.frames.at(-1)).toMatchObject({ x: p.rest.x, y: p.rest.y, r: p.rest.r });
      for (const f of p.frames) expect(f.y).toBeLessThanOrEqual(p.rest.y + 1e-6);
    }
  }
});

test('reduced motion renders the resting pile and the home link without animating', () => {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = `<div id="root"><svg>${Array.from({ length: 8 }, () => '<g><rect></rect></g>').join('')}</svg><div data-not-found-home></div></div>`;
  const root = document.getElementById('root') as unknown as HTMLElement;
  let animated = false;
  root.querySelectorAll('*').forEach((el) => { (el as any).animate = () => { animated = true; }; });
  const random = seeds(7);
  const handle = mountNotFoundSpinner(root, { reduced: true, random });
  handle.start();
  expect(animated).toBe(false);
  const expected = planPile(seeds(7)).pills;
  const groups = [...root.querySelectorAll('svg > g')] as unknown as HTMLElement[];
  for (const p of expected) {
    expect(groups[p.index].style.transform).toBe(`translate(${p.rest.x}px, ${p.rest.y}px) rotate(${p.rest.r}deg)`);
    expect((groups[p.index].firstElementChild as unknown as HTMLElement).style.opacity).toBe('1');
  }
  expect(root.querySelector<HTMLElement>('[data-not-found-home]')!.style.opacity).toBe('');
});

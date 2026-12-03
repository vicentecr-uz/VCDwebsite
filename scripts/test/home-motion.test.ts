import { expect, test } from 'bun:test';
import {
  BIO_MASK_FADE,
  bioLineAlpha,
  bioLineIndexes,
  bioMaskFade,
  bioSummaryAlpha,
  easeOutCubic,
  focalRowIndex,
  kickCushionSpring,
  smoothScrollVelocity,
  stepCushionSpring,
} from '../../src/lib/homeMotion';

test('the bio height eases out and the bottom mask rises to 28px then returns to zero', () => {
  expect(easeOutCubic(0)).toBe(0);
  expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 5);
  expect(easeOutCubic(1)).toBe(1);
  expect(easeOutCubic(2)).toBe(1);
  expect(bioMaskFade(0)).toBeCloseTo(0, 5);
  expect(bioMaskFade(0.5)).toBeCloseTo(BIO_MASK_FADE, 5);
  expect(bioMaskFade(1)).toBeCloseTo(0, 5);
});

test('the summary clears early and the paragraphs reveal in sequence with height progress', () => {
  expect(bioSummaryAlpha(0)).toBe(1);
  expect(bioSummaryAlpha(0.14)).toBeCloseTo(0.5, 5);
  expect(bioSummaryAlpha(0.28)).toBe(0);
  expect(bioSummaryAlpha(1)).toBe(0);

  const at = (progress: number) => Array.from({ length: 6 }, (_, index) => bioLineAlpha(progress, index, 6));
  expect(at(0)).toEqual([0, 0, 0, 0, 0, 0]);
  expect(at(1)).toEqual([1, 1, 1, 1, 1, 1]);
  const middle = at(0.5);
  expect(middle[0]).toBe(1);
  expect(middle[5]).toBe(0);
  expect([...middle].sort((a, b) => b - a)).toEqual(middle);
  expect(bioLineAlpha(0.17, 0, 1)).toBeCloseTo(0.5, 5);
});

test('the focal row is the first row centred below the handoff line, else the last row', () => {
  const rows = [0, 44, 88, 132].map((top) => ({ top: top + 200, height: 44 }));
  expect(focalRowIndex(rows, 100)).toBe(0);
  expect(focalRowIndex(rows, 221)).toBe(0);
  expect(focalRowIndex(rows, 222)).toBe(1);
  expect(focalRowIndex(rows, 300)).toBe(2);
  expect(focalRowIndex(rows, 1000)).toBe(3);
  expect(focalRowIndex([], 0)).toBe(-1);
});

test('the focal row holds until another row passes the handoff line by the hysteresis margin', () => {
  const rows = [0, 44, 88, 132].map((top) => ({ top: top + 200, height: 44 }));
  expect(focalRowIndex(rows, 225, 0, 8)).toBe(0);
  expect(focalRowIndex(rows, 229, 0, 8)).toBe(0);
  expect(focalRowIndex(rows, 230, 0, 8)).toBe(1);
  expect(focalRowIndex(rows, 219, 1, 8)).toBe(1);
  expect(focalRowIndex(rows, 214, 1, 8)).toBe(1);
  expect(focalRowIndex(rows, 213, 1, 8)).toBe(0);
  expect(focalRowIndex(rows, 300, 0, 8)).toBe(2);
  expect(focalRowIndex(rows, 100, 3, 8)).toBe(0);
  expect(focalRowIndex(rows, 225, 9, 8)).toBe(1);
});

test('scroll velocity is smoothed between close events and reset after a pause', () => {
  expect(smoothScrollVelocity(0, 16, 16)).toBeCloseTo(650, 5);
  expect(smoothScrollVelocity(1000, 16, 16)).toBeCloseTo(1000, 5);
  expect(smoothScrollVelocity(1000, 10, 200)).toBeCloseTo(200, 5);
  expect(smoothScrollVelocity(0, 5, 0)).toBeCloseTo(3250, 5);
});

test('crossing the sticky threshold kicks the cushion upward within velocity-scaled limits', () => {
  expect(kickCushionSpring({ y: 0, v: 0 }, 'down', 0)).toEqual({ y: 0, v: -40 });
  expect(kickCushionSpring({ y: 0, v: 0 }, 'down', 1000)).toEqual({ y: 0, v: -120 });
  expect(kickCushionSpring({ y: 0, v: 0 }, 'down', -9000)).toEqual({ y: 0, v: -220 });
  expect(kickCushionSpring({ y: 0, v: 0 }, 'up', 0, 6)).toEqual({ y: -6, v: -35 });
  expect(kickCushionSpring({ y: -2, v: -10 }, 'up', 9000, 40)).toEqual({ y: -16, v: -180 });
  expect(kickCushionSpring({ y: 0, v: 0 }, 'up', 500, -3)).toEqual({ y: 0, v: -50 });
});

test('the cushion spring displaces upward, returns without overshoot growth and settles at rest', () => {
  let state = { ...kickCushionSpring({ y: 0, v: 0 }, 'down', 1200), settled: false };
  let lowest = 0;
  let frames = 0;
  while (!state.settled && frames < 600) {
    state = stepCushionSpring(state, 1000 / 60);
    lowest = Math.min(lowest, state.y);
    expect(state.y).toBeLessThan(1);
    frames += 1;
  }
  expect(state).toEqual({ y: 0, v: 0, settled: true });
  expect(lowest).toBeLessThan(-3);
  expect(lowest).toBeGreaterThan(-8);
  expect(frames).toBeLessThan(120);
});

test('one spring step integrates stiffness 115 and damping 21.5 over a clamped timestep', () => {
  const step = stepCushionSpring({ y: -10, v: 0 }, 10);
  expect(step.v).toBeCloseTo(11.5, 5);
  expect(step.y).toBeCloseTo(-9.885, 5);
  expect(stepCushionSpring({ y: -10, v: 0 }, 500)).toEqual(stepCushionSpring({ y: -10, v: 0 }, 32));
  expect(stepCushionSpring({ y: 0.01, v: 0.1 }, 16)).toEqual({ y: 0, v: 0, settled: true });
});

test('bio line indexes group characters by rendered line and carry whitespace', () => {
  expect(bioLineIndexes([10, 10.5, null, 10, 30, null, 30.4, 50])).toEqual([0, 0, 0, 0, 1, 1, 1, 2]);
  expect(bioLineIndexes([null, 5, 5, 25])).toEqual([0, 0, 0, 1]);
});

test('summary lines depart in sequence within the summary window and return in reverse', () => {
  const at = (progress: number) => Array.from({ length: 4 }, (_, index) => bioSummaryAlpha(progress, index, 4));
  expect(at(0)).toEqual([1, 1, 1, 1]);
  expect(at(0.28)).toEqual([0, 0, 0, 0]);
  const middle = at(0.14);
  expect([...middle].sort((a, b) => a - b)).toEqual(middle);
  expect(middle[0]).toBeLessThan(middle[3]);
  expect(bioSummaryAlpha(0.14, 0, 1)).toBeCloseTo(0.5, 5);
});

import { expect, test } from 'bun:test';
import {
  BIO_REVEAL_DURATION,
  BIO_MASK_FADE,
  bioLineAlpha,
  bioLineIndexes,
  bioMaskFade,
  bioLineEnvelope,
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

test('line envelopes start exactly at rest and end exactly settled in both roles', () => {
  for (const role of ['in', 'out'] as const) {
    for (let index = 0; index < 5; index += 1) {
      expect(bioLineEnvelope(0, index, 5, role)).toBe(0);
      expect(bioLineEnvelope(1, index, 5, role)).toBe(1);
    }
  }
  expect(bioLineAlpha(1, 0, 0)).toBe(1);
  expect(bioLineAlpha(0, 1, 1)).toBe(1);
  expect(bioLineAlpha(1, 0, 1)).toBe(0);
});

test('incoming lines move top-to-bottom, so earlier lines are never behind later ones', () => {
  for (let t = 0; t <= 1; t += 0.05) {
    const values = Array.from({ length: 4 }, (_, index) => bioLineEnvelope(t, index, 4, 'in'));
    expect([...values].sort((a, b) => b - a)).toEqual(values);
  }
  expect(bioLineEnvelope(0.4, 0, 2, 'in')).toBeGreaterThan(bioLineEnvelope(0.4, 1, 2, 'in'));
});

test('outgoing lines start 60ms apart in wave order, capped to a 240ms span', () => {
  const startedBy = (ms: number, index: number, count: number) => bioLineEnvelope(ms / BIO_REVEAL_DURATION, index, count, 'out') > 0;
  expect(startedBy(60, 1, 5)).toBe(false);
  expect(startedBy(61, 1, 5)).toBe(true);
  expect(startedBy(120, 2, 5)).toBe(false);
  expect(startedBy(121, 2, 5)).toBe(true);
  expect(startedBy(240, 8, 9)).toBe(false);
  expect(startedBy(241, 8, 9)).toBe(true);
  expect(startedBy(60, 2, 9)).toBe(false);
  expect(startedBy(1, 0, 1)).toBe(true);
  expect(startedBy(1, 0, 9)).toBe(true);
});

test('outgoing wave order is monotonic, begins at rest and finishes within the reveal', () => {
  for (const count of [1, 2, 5, 12, 40]) {
    expect(bioLineEnvelope(0, 0, count, 'out')).toBe(0);
    expect(bioLineEnvelope(1, count - 1, count, 'out')).toBe(1);
    for (let t = 0; t <= 1; t += 0.05) {
      const values = Array.from({ length: count }, (_, index) => bioLineEnvelope(t, index, count, 'out'));
      expect([...values].sort((a, b) => b - a)).toEqual(values);
    }
    const step = count > 1 ? Math.min(60, 240 / (count - 1)) : 0;
    expect((count - 1) * step + 200).toBeLessThanOrEqual(BIO_REVEAL_DURATION);
    expect(bioLineEnvelope(((count - 1) * step + 200) / BIO_REVEAL_DURATION, count - 1, count, 'out')).toBe(1);
  }
  expect(bioLineAlpha(1, 0, bioLineEnvelope(0, 3, 5, 'out'))).toBe(1);
});

test('mapping the wave order reverses direction for collapse', () => {
  const count = 4;
  const t = 0.2;
  const down = Array.from({ length: count }, (_, index) => bioLineEnvelope(t, index, count, 'out'));
  const up = Array.from({ length: count }, (_, index) => bioLineEnvelope(t, count - 1 - index, count, 'out'));
  expect(up).toEqual([...down].reverse());
  expect(up[count - 1]).toBeGreaterThan(up[0]);
});

test('the first frames change gently and windows overlap', () => {
  expect(bioLineEnvelope(0.02, 0, 4, 'out')).toBeLessThan(0.02);
  expect(bioLineEnvelope(0.02, 0, 4, 'in')).toBe(0);
  expect(bioLineEnvelope(0.5, 0, 4, 'out')).toBe(1);
  expect(bioLineEnvelope(0.5, 3, 4, 'in')).toBeGreaterThan(0);
  expect(bioLineEnvelope(0.5, 3, 4, 'out')).toBeGreaterThan(0);
});

test('a reversed line continues from its current alpha without jumping', () => {
  const t = 0.3;
  const outgoing = bioLineAlpha(1, 0, bioLineEnvelope(t, 1, 3, 'out'));
  expect(outgoing).toBeLessThan(1);
  expect(bioLineAlpha(outgoing, 1, bioLineEnvelope(0, 1, 3, 'in'))).toBe(outgoing);
  expect(bioLineAlpha(outgoing, 1, bioLineEnvelope(1, 1, 3, 'in'))).toBe(1);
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

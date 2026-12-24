import { expect, test } from 'bun:test';
import {
  BIO_REVEAL_DURATION,
  BIO_MASK_FADE,
  HEIGHT_DELAY_MS,
  bioCollapseProgress,
  bioLineAlpha,
  bioLineIndexes,
  bioMaskFade,
  bioRevealEnd,
  bioLineEnvelope,
  bioExpandProgress,
  easeInOutCubic,
  easeOutCubic,
  focalRowIndex,
  kickCushionSpring,
  smoothScrollVelocity,
  stepCushionSpring,
} from '../../src/lib/homeMotion';

test('the image tuner keeps its cubic height curves', () => {
  expect(easeOutCubic(0)).toBe(0);
  expect(easeOutCubic(0.25)).toBeCloseTo(1 - 0.75 ** 3, 5);
  expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 5);
  expect(easeOutCubic(1)).toBe(1);
  expect(easeOutCubic(2)).toBe(1);
  expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 5);
});

test('the bio height eases in gently and the bottom mask rises to 28px then returns to zero', () => {
  expect(bioExpandProgress(0)).toBe(0);
  expect(bioExpandProgress(0.5)).toBeCloseTo(0.843, 3);
  expect(bioExpandProgress(1)).toBeCloseTo(0.992, 3);
  expect(bioExpandProgress(2)).toBeCloseTo(0.999995, 6);
  expect(bioMaskFade(0)).toBeCloseTo(0, 5);
  expect(bioMaskFade(0.5)).toBeCloseTo(BIO_MASK_FADE, 5);
  expect(bioMaskFade(1)).toBeCloseTo(0, 5);
});

test('line envelopes start exactly at rest and end exactly settled in both roles', () => {
  for (const role of ['in', 'out'] as const) {
    for (let index = 0; index < 5; index += 1) {
      expect(bioLineEnvelope(0, index, 5, role)).toBe(0);
      expect(bioLineEnvelope(bioRevealEnd(5, 5), index, 5, role)).toBe(1);
    }
  }
  expect(bioLineAlpha(1, 0, 0)).toBe(1);
  expect(bioLineAlpha(0, 1, 1)).toBe(1);
  expect(bioLineAlpha(1, 0, 1)).toBe(0);
});

test('incoming lines move top-to-bottom, so earlier lines are never behind later ones', () => {
  for (let ms = 0; ms <= 1000; ms += 20) {
    const values = Array.from({ length: 4 }, (_, index) => bioLineEnvelope(ms, index, 4, 'in', 4));
    expect([...values].sort((a, b) => b - a)).toEqual(values);
  }
});

test('incoming alpha stays 0 until the outgoing last wave line is 72% through its fade', () => {
  for (const [outCount, handoff] of [[1, 144], [2, 204], [5, 384], [10, 384]] as const) {
    expect(bioLineEnvelope(handoff, 0, 3, 'in', outCount)).toBe(0);
    expect(bioLineEnvelope(handoff - 1, 0, 3, 'in', outCount)).toBe(0);
    expect(bioLineEnvelope(handoff + 1, 0, 3, 'in', outCount)).toBeGreaterThan(0);
    expect(bioLineEnvelope(handoff, 0, 3, 'in', outCount + 0)).toBe(0);
  }
});

test('at the handoff the outgoing last-slot line is nearly fully faded', () => {
  for (const [outCount, handoff] of [[1, 144], [2, 204], [10, 384], [40, 384]] as const) {
    expect(bioLineAlpha(1, 0, bioLineEnvelope(handoff, outCount - 1, outCount, 'out'))).toBeLessThanOrEqual(0.2);
  }
});

test('incoming lines start 60ms apart, capped to a 240ms span, and fade over 220ms', () => {
  const startedBy = (ms: number, index: number) => bioLineEnvelope(ms, index, 5, 'in', 2) > 0;
  expect(startedBy(264, 1)).toBe(false);
  expect(startedBy(265, 1)).toBe(true);
  expect(startedBy(324, 2)).toBe(false);
  expect(startedBy(325, 2)).toBe(true);
  expect(bioLineEnvelope(204 + 220, 0, 5, 'in', 2)).toBe(1);
  expect(bioLineEnvelope(204 + 3 * 60 + 220, 3, 5, 'in', 2)).toBe(1);
});

test('the reveal ends after the last incoming line settles, never before the 560ms minimum', () => {
  expect(bioRevealEnd(10, 2)).toBe(664);
  expect(bioRevealEnd(2, 10)).toBe(664);
  expect(bioRevealEnd(1, 1)).toBe(BIO_REVEAL_DURATION);
  expect(bioLineEnvelope(bioRevealEnd(2, 10), 9, 10, 'in', 2)).toBe(1);
});

test('outgoing lines start 60ms apart in wave order, capped to a 240ms span', () => {
  const startedBy = (ms: number, index: number, count: number) => bioLineEnvelope(ms, index, count, 'out') > 0;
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
    for (let ms = 0; ms <= BIO_REVEAL_DURATION; ms += 28) {
      const values = Array.from({ length: count }, (_, index) => bioLineEnvelope(ms, index, count, 'out'));
      expect([...values].sort((a, b) => b - a)).toEqual(values);
    }
    const step = count > 1 ? Math.min(60, 240 / (count - 1)) : 0;
    expect((count - 1) * step + 200).toBeLessThanOrEqual(BIO_REVEAL_DURATION);
    expect(bioLineEnvelope((count - 1) * step + 200, count - 1, count, 'out')).toBe(1);
  }
  expect(bioLineAlpha(1, 0, bioLineEnvelope(0, 3, 5, 'out'))).toBe(1);
});

test('mapping the wave order reverses direction for collapse', () => {
  const count = 4;
  const ms = 110;
  const down = Array.from({ length: count }, (_, index) => bioLineEnvelope(ms, index, count, 'out'));
  const up = Array.from({ length: count }, (_, index) => bioLineEnvelope(ms, count - 1 - index, count, 'out'));
  expect(up).toEqual([...down].reverse());
  expect(up[count - 1]).toBeGreaterThan(up[0]);
});

test('the first frames change gently and the incoming pane waits', () => {
  expect(bioLineEnvelope(11, 0, 4, 'out')).toBeLessThan(0.02);
  expect(bioLineEnvelope(11, 0, 4, 'in', 4)).toBe(0);
  expect(bioLineEnvelope(280, 0, 4, 'out')).toBe(1);
  expect(bioLineEnvelope(280, 3, 4, 'in', 4)).toBe(0);
});

test('a reversed line continues from its current alpha without jumping', () => {
  const outgoing = bioLineAlpha(1, 0, bioLineEnvelope(170, 1, 3, 'out'));
  expect(outgoing).toBeLessThan(1);
  expect(bioLineAlpha(outgoing, 1, bioLineEnvelope(0, 1, 3, 'in'))).toBe(outgoing);
  expect(bioLineAlpha(outgoing, 1, bioLineEnvelope(bioRevealEnd(3, 3), 1, 3, 'in'))).toBe(1);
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

test('collapse height waits for the delay, settles after the reveal and eases in-out', () => {
  for (const n of [4, 6, 10, 14]) {
    const end = bioRevealEnd(n, 2);
    expect(bioCollapseProgress(0, n, 2)).toBe(0);
    expect(bioCollapseProgress(HEIGHT_DELAY_MS, n, 2)).toBe(0);
    expect(bioCollapseProgress(HEIGHT_DELAY_MS + 1, n, 2)).toBeGreaterThan(0);
    expect(bioCollapseProgress(end, n, 2)).toBeCloseTo(0.995, 3);
    expect(bioCollapseProgress(end + 100, n, 2)).toBeGreaterThan(bioCollapseProgress(end, n, 2));
  }
  expect(bioCollapseProgress(316, 4, 2)).toBeCloseTo(0.5, 1);
});

test('collapse never clips an outgoing line that is still more than 25% visible', () => {
  const lineHeight = 24;
  for (const n of [4, 6, 10, 14]) {
    const end = bioRevealEnd(n, 2);
    for (let ms = 0; ms <= end; ms += 4) {
      const height = n * lineHeight - (n - 2) * lineHeight * bioCollapseProgress(ms, n, 2);
      for (let index = 0; index < n; index += 1) {
        const alpha = 1 - bioLineEnvelope(ms, index, n, 'out');
        if (alpha > 0.25) expect((n - index) * lineHeight).toBeLessThanOrEqual(height + 2);
      }
    }
  }
});

test('expansion continues smoothly after 560ms and reverses from the current height', () => {
  expect(BIO_REVEAL_DURATION).toBe(560);
  expect(bioExpandProgress(0.25)).toBeCloseTo(0.473, 3);
  const height = 200 * bioExpandProgress(650 / BIO_REVEAL_DURATION);
  expect(200 - height).toBeGreaterThan(0.25);
  expect(200 * (1 - bioExpandProgress(800 / BIO_REVEAL_DURATION))).toBeLessThan(0.25);
  expect(height * (1 - bioCollapseProgress(0, 6, 2))).toBe(height);
  for (let i = 1; i <= 200; i++) {
    expect(bioExpandProgress(i / 100)).toBeGreaterThan(bioExpandProgress((i - 1) / 100));
  }
});

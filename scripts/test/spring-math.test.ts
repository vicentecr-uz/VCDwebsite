import { describe, expect, test } from 'bun:test';
import {
  generateSpringEasing,
  resolveTransition,
  sampleTransition,
  springDurationMs,
  timeSpring,
  timeSpringEasing,
  type TransitionValue,
} from '../../src/lib/springMath';

describe('springMath', () => {
  test('critically damped timeSpring starts at rest and settles at delta', () => {
    const sample = timeSpring({ visualDuration: 250, bounce: 0 });
    expect(sample(0, 100)).toEqual([0, 0]);
    expect(Math.abs(sample(3, 100)[0] - 100)).toBeLessThanOrEqual(0.01);
  });

  test('underdamped timeSpring overshoots its target delta', () => {
    const sample = timeSpring({ visualDuration: 400, bounce: 0.2 });
    const delta = 100;
    let overshot = false;
    for (let i = 1; i <= 100; i += 1) {
      if (sample(i / 100, delta)[0] > delta) {
        overshot = true;
        break;
      }
    }
    expect(overshot).toBe(true);
  });

  test('resolveTransition formats cubic easing and preserves duration', () => {
    expect(resolveTransition({ type: 'easing', duration: 300, ease: [0.25, 0.1, 0.25, 1] })).toEqual({
      easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
      durationMs: 300,
    });
  });

  test('resolveTransition delegates physics springs to generateSpringEasing and springDurationMs', () => {
    const value: TransitionValue = { type: 'spring', stiffness: 280, damping: 18, mass: 0.3 };
    const resolved = resolveTransition(value);
    expect(resolved.easing).toBe(generateSpringEasing(value));
    expect(resolved.durationMs).toBe(springDurationMs(value));
  });

  test('timeSpringEasing formats a linear() curve from 0 to 1', () => {
    const curve = timeSpringEasing({ visualDuration: 300, bounce: 0.2 });
    expect(curve).toStartWith('linear(0, ');
    expect(curve).toEndWith(', 1)');
  });

  test('sampleTransition returns requested point counts anchored at [0, 0] and settling at 1 for easing and time', () => {
    const cases: TransitionValue[] = [
      { type: 'easing', duration: 300, ease: [0.25, 0.1, 0.25, 1] },
      { type: 'spring', visualDuration: 300, bounce: 0.2 },
      { type: 'spring', stiffness: 280, damping: 18, mass: 0.3 },
    ];
    for (const value of cases) {
      const samples = sampleTransition(value, 32);
      expect(samples).toHaveLength(32);
      expect(samples[0]).toEqual([0, 0]);
      if (value.type === 'easing' || !('stiffness' in value)) {
        expect(Math.abs(samples[samples.length - 1][1] - 1)).toBeLessThanOrEqual(0.01);
      }
    }
  });
});

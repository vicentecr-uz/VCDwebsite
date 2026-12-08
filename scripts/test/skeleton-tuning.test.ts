import assert from 'node:assert/strict';
import test from 'node:test';
import { grainField, SKELETON_DEFAULTS, skeletonVariables } from '../../src/lib/skeletonTuning';
import { validateDevPanelState } from '../dev-panel-state-writer.mjs';


const channel = (pixels: Uint8ClampedArray, c: number) => Float64Array.from({ length: pixels.length / 4 }, (_, i) => pixels[i * 4 + c]);
const stats = (values: Float64Array) => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return { mean, deviation: Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length) };
};
const correlation = (a: Float64Array, b: Float64Array) => {
  const [sa, sb] = [stats(a), stats(b)];
  return a.reduce((sum, value, i) => sum + (value - sa.mean) * (b[i] - sb.mean), 0) / a.length / sa.deviation / sb.deviation;
};
const neighbour = (values: Float64Array, size: number, dx: number, dy: number) => Float64Array.from(values, (_, i) => values[((Math.floor(i / size) + dy) % size) * size + ((i % size) + dx) % size]);

test('the grain field is zero-mean grain around mid-grey, opaque and deterministic for a seed', () => {
  const pixels = grainField({ clumping: 50, chroma: 35 }, 64);
  for (const c of [0, 1, 2]) {
    const { mean, deviation } = stats(channel(pixels, c));
    assert.ok(Math.abs(mean - 128) < 3, `channel ${c} mean ${mean}`);
    assert.ok(deviation > 25 && deviation < 60, `channel ${c} deviation ${deviation}`);
  }
  assert.ok(channel(pixels, 3).every((alpha) => alpha === 255));
  assert.deepEqual(grainField({ clumping: 50, chroma: 35 }, 32), grainField({ clumping: 50, chroma: 35 }, 32));
});

test('the colour share sets how much the channels differ, around a shared luminance', () => {
  const grey = grainField({ clumping: 50, chroma: 0 }, 64);
  const tinted = grainField({ clumping: 50, chroma: 35 }, 64);
  assert.ok(correlation(channel(grey, 0), channel(grey, 2)) > 0.999);
  const shared = correlation(channel(tinted, 0), channel(tinted, 2));
  assert.ok(shared > 0.6 && shared < 0.95, `R/B correlation ${shared}`);
});

test('clumping widens the grain without adding low-frequency drift, and the tile wraps seamlessly', () => {
  const size = 64;
  const fine = channel(grainField({ clumping: 0, chroma: 0 }, size), 0);
  const clumped = channel(grainField({ clumping: 100, chroma: 0 }, size), 0);
  assert.ok(correlation(clumped, neighbour(clumped, size, 1, 0)) > correlation(fine, neighbour(fine, size, 1, 0)));
  assert.ok(Math.abs(correlation(clumped, neighbour(clumped, size, 8, 0))) < 0.15);
  const wrapped = correlation(Float64Array.from({ length: size }, (_, y) => clumped[y * size + size - 1]), Float64Array.from({ length: size }, (_, y) => clumped[y * size]));
  assert.ok(wrapped > 0.2, `edge correlation ${wrapped}`);
});

test('slider values drive the skeleton custom properties', () => {
  const variables = skeletonVariables({ ...SKELETON_DEFAULTS, angle: 135, frequency: 3, cycle: 2400, gap: 40, grain: true, amount: 25, overlay: true, animate: false, fps: 16 });
  assert.equal(variables['--skeleton-angle'], '135deg');
  assert.equal(variables['--skeleton-frequency'], '3');
  assert.equal(variables['--skeleton-cycle'], '2400ms');
  assert.equal(variables['--skeleton-gap'], '40cqmax');
  assert.equal(variables['--skeleton-grain-display'], 'block');
  assert.equal(variables['--skeleton-grain-amount'], '0.25');
  assert.equal(variables['--skeleton-grain-blend'], 'overlay');
  assert.equal(variables['--skeleton-grain-play'], 'paused');
  assert.equal(variables['--skeleton-grain-step'], '500ms');
  assert.equal(variables['--skeleton-grain-size'], '512px');
  assert.equal(variables['--skeleton-grain-dark'], '0.33');
});

test('the saved defaults pass the dev panel writer, grain starts off and stills', () => {
  assert.deepEqual(validateDevPanelState('skeleton', SKELETON_DEFAULTS), SKELETON_DEFAULTS);
  assert.equal(skeletonVariables(SKELETON_DEFAULTS)['--skeleton-grain-display'], 'none');
  assert.equal(skeletonVariables(SKELETON_DEFAULTS)['--skeleton-grain-play'], 'paused');
  assert.equal(skeletonVariables(SKELETON_DEFAULTS)['--skeleton-grain-blend'], 'soft-light');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { grainTile, SKELETON_DEFAULTS, skeletonVariables } from '../../src/lib/skeletonTuning';
import { validateDevPanelState } from '../dev-panel-state-writer.mjs';

const svgOf = (url: string) => decodeURIComponent(url.slice('url("data:image/svg+xml,'.length, -2));

test('the grain tile is an inline fractal-noise SVG with clumping, size and chroma from the sliders', () => {
  const svg = svgOf(grainTile({ size: 2, octaves: 4, chroma: 10 }));
  assert.match(svg, /<feTurbulence type='fractalNoise' baseFrequency='0.400' numOctaves='4'[^>]*stitchTiles='stitch'/);
  assert.match(svg, /<feColorMatrix type='saturate' values='0.100'\/>/);
  assert.doesNotMatch(grainTile(SKELETON_DEFAULTS), /https?:/);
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
});

test('the saved defaults pass the dev panel writer and grain starts off', () => {
  assert.deepEqual(validateDevPanelState('skeleton', SKELETON_DEFAULTS), SKELETON_DEFAULTS);
  assert.equal(skeletonVariables(SKELETON_DEFAULTS)['--skeleton-grain-display'], 'none');
});

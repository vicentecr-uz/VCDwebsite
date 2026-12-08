import assert from 'node:assert/strict';
import test from 'node:test';
import { SKELETON_DEFAULTS, skeletonVariables } from '../../src/lib/skeletonTuning';
import { validateDevPanelState } from '../dev-panel-state-writer.mjs';

test('slider values drive the skeleton custom properties', () => {
  const variables = skeletonVariables({ ...SKELETON_DEFAULTS, angle: 135, frequency: 3, cycle: 2400, gap: 40, band: 90, sweepOpacity: 70, groundOpacity: 45 });
  assert.equal(variables['--skeleton-angle'], '135deg');
  assert.equal(variables['--skeleton-frequency'], '3');
  assert.equal(variables['--skeleton-cycle'], '2400ms');
  assert.equal(variables['--skeleton-gap'], '40cqmax');
  assert.equal(variables['--skeleton-band'], '90cqmax');
  assert.equal(variables['--skeleton-sweep-opacity'], '0.7');
  assert.equal(variables['--skeleton-ground-opacity'], '0.45');
});

test('the saved tuning passes the dev panel writer', () => {
  assert.deepEqual(validateDevPanelState('skeleton', SKELETON_DEFAULTS), SKELETON_DEFAULTS);
});

import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createDemoWorld, mockDemoCollaborators, type FakeElement } from './lib/progressiveDemoWorld';

mockDemoCollaborators(mock.module);
const { initializeDemo } = await import('../../src/scripts/progressiveImageDemo');

function mount(thumbnailReady = true) {
  const demo = createDemoWorld();
  demo.baseImage.complete = thumbnailReady;
  const dispose = initializeDemo(demo.host as unknown as HTMLElement);
  demo.resizeCallbacks.forEach((callback) => callback());
  const source = demo.host.nodes['.glass-source'].context;
  const lastPhotoDraw = () => source.draws.filter((draw) => draw.image === demo.baseImage || draw.image === demo.world.activeImage).at(-1)?.image;
  const label = () => demo.load.attributes['aria-label'];
  const live = () => demo.world.upgradeAttempts.filter((attempt) => !attempt.destroyed);
  const ready = (image: FakeElement) => { image.complete = true; image.naturalWidth = 4032; image.src = 'preview.jpg'; image.dataset.imageUpgraded = 'true'; };
  return { ...demo, dispose, lastPhotoDraw, label, live, ready };
}

{
  const demo = mount();
  const { load, baseImage, world, status } = demo;
  load.click();
  assert.equal(demo.label(), 'Unload');
  assert.equal(world.upgradeAttempts.length, 1);
  const first = world.activeImage!;
  assert.notEqual(first, baseImage);
  assert.equal(first.attributes['data-frame-ready'], '', 'the duplicate thumbnail skips the page entrance blur');
  assert.equal(baseImage.src, 'thumb.jpg');
  assert.equal(baseImage.removed, 0);
  demo.ready(first);
  load.click();
  assert.equal(demo.label(), 'Load');
  assert.equal(first.removed, 1);
  assert.equal(demo.lastPhotoDraw(), baseImage, 'unload draws the ready original synchronously');
  assert.equal(baseImage.src, 'thumb.jpg');

  load.click();
  load.click();
  load.click();
  assert.equal(demo.label(), 'Unload', 'rapid toggles leave the intended final loading state');
  assert.equal(demo.live().length, 1, 'only the current upgrade remains live');
  world.upgradeAttempts.at(-1)!.onError();
  assert.equal(demo.label(), 'Load');
  assert.match(status.textContent, /Try Load again/);
  load.click();
  assert.equal(world.activeImage!.removed, 0, 'retry starts a fresh temporary layer');
  assert.equal(demo.live().length, 1);
  world.upgradeAttempts[1].onError();
  assert.equal(demo.label(), 'Unload', 'an earlier error cannot reset the newer run');
  assert.equal(status.textContent, '', 'an earlier error cannot replace the newer run status');
  const stale = world.upgradeAttempts.at(-1)!;
  demo.dispose();
  stale.onError();
  assert.equal(status.textContent, '', 'disposed callback cannot overwrite status');
  demo.restore();
}

{
  const demo = mount(false);
  demo.load.click();
  const upgraded = demo.world.activeImage!;
  demo.ready(upgraded);
  demo.load.click();
  assert.equal(upgraded.removed, 0, 'missing thumbnail retains the active high image');
  assert.equal(demo.label(), 'Unload');
  assert.equal(demo.status.textContent, 'Low-resolution image unavailable. Try Unload again.');
  demo.dispose();
  demo.restore();
}

console.log('image-demo-toggle: passed (persistent thumbnail, synchronous unload, bounded retries, rapid toggles, stale error, disposal, unavailable thumb)');

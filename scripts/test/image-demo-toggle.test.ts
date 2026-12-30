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

{
  const demo = createDemoWorld();
  demo.baseImage.complete = true;
  demo.baseImage.decode = () => Promise.resolve();
  const hint = demo.host.nodes['[data-hint]'];
  hint.hidden = true;
  const starts = demo.world.glassStarts;
  const flush = () => new Promise<void>(resolve => queueMicrotask(resolve));
  const dispose = initializeDemo(demo.host as unknown as HTMLElement);
  await flush();
  assert.equal(starts.length, 0);
  demo.intersect(true);
  await flush();
  assert.equal(starts.length, 1);
  demo.intersect(false);
  demo.intersect(true);
  assert.equal(starts.length, 1, 'startup never overlaps on the same lens');
  starts[0].finish();
  await flush();
  assert.ok(starts[0].destroyed);
  assert.ok(hint.hidden);
  starts[1].finish();
  await flush();
  assert.equal(hint.hidden, false, 'first visible renderer starts the hint');
  demo.document.hidden = true;
  demo.document.dispatchEvent(new Event('visibilitychange'));
  assert.ok(starts[1].destroyed);
  assert.ok(hint.hidden);
  demo.changeDensity(1);
  assert.equal(starts.length, 2);
  demo.document.hidden = false;
  demo.document.dispatchEvent(new Event('visibilitychange'));
  starts[2].finish();
  await flush();
  assert.ok(hint.hidden, 'returning to the page does not replay the hint');
  demo.load.click();
  const image = demo.world.activeImage!;
  image.complete = true;
  image.naturalWidth = 4032;
  image.dataset.imageUpgraded = 'true';
  demo.mutationCallbacks.get(demo.stack)!();
  demo.lens.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowLeft' }));
  const position = demo.lens.style.transform;
  const source = demo.host.nodes['.glass-source'];
  const width = source.width;
  demo.changeDensity(1.5);
  assert.ok(starts[2].destroyed);
  assert.equal(source.width, Math.round(width * 1.5));
  demo.changeDensity(2);
  starts[3].finish();
  await flush();
  assert.ok(starts[3].destroyed);
  starts[4].finish();
  await flush();
  assert.equal(source.width, width * 2);
  assert.equal(demo.lens.style.transform, position);
  assert.equal(demo.world.activeImage, image);
  assert.equal(demo.status.textContent, 'High-resolution image loaded');
  assert.equal(demo.load.attributes['aria-label'], 'Unload');
  demo.intersect(false);
  assert.ok(starts[4].destroyed, 'scrolling offscreen releases a running renderer');
  demo.changeDensity(1);
  assert.equal(starts.length, 5);
  demo.intersect(true);
  dispose();
  starts[5].finish();
  await flush();
  assert.ok(starts.every(instance => instance.destroyed));
  demo.changeDensity(2);
  assert.equal(starts.length, 6, 'disposal removes the current density listener');
  demo.restore();
}

console.log('image-demo-toggle: passed (load, unload, retries, visibility, density changes, stale startup, disposal)');

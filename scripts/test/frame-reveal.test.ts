import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

const window = new Window({ url: 'http://localhost/' });
const frames: FrameRequestCallback[] = [];
Object.assign(globalThis, {
  window,
  document: window.document,
  CSS: { escape: (value: string) => value.replace(/["\\]/g, '\\$&') },
  requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
});
const { FRAME_FADE_MS, holdFrame, liftEarly, stripLeadImages } = await import('../../src/lib/frameReveal');

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const sample = (transferSize: number, responseStart: number, responseEnd: number, roundTrip = 0) => ({ transferSize, requestStart: responseStart - roundTrip, responseStart, responseEnd });

test('a slow connection lifts early when the pending thumbs cannot make the deadline', () => {
  const slow = [sample(13000, 0, 260), sample(5000, 300, 400), sample(9000, 450, 630)];
  assert.equal(liftEarly(slow, 48000, 700), true);
});

test('a fast connection never lifts early', () => {
  const fast = [sample(13000, 0, 4), sample(5000, 5, 7), sample(9000, 8, 11)];
  assert.equal(liftEarly(fast, 48000, 700), false);
});

test('no samples never lift early', () => {
  assert.equal(liftEarly([], 48000, 700), false);
});

test('cached responses count as fast and never lift early', () => {
  assert.equal(liftEarly([sample(0, 0, 900), sample(0, 0, 900), sample(0, 0, 900)], 48000, 700), false);
});

test('one noisy first sample is not trusted', () => {
  assert.equal(liftEarly([sample(20000, 0, 4000)], 48000, 700), false);
  assert.equal(liftEarly([sample(20000, 0, 4000), sample(400, 4000, 4002), sample(300, 4003, 4004)], 48000, 700), true);
});

test('a pending thumb still pays the measured round trip', () => {
  const highLatency = [sample(13000, 0, 260, 400), sample(5000, 300, 400, 400), sample(9000, 450, 630, 400)];
  assert.equal(liftEarly(highLatency, 8000, 500), true);
  assert.equal(liftEarly(highLatency.map((s) => ({ ...s, requestStart: s.responseStart })), 8000, 500), false);
});

test('parallel downloads share one busy span instead of adding their durations', () => {
  const parallel = [sample(10000, 0, 1000), sample(10000, 0, 1000), sample(10000, 0, 1000)];
  assert.equal(liftEarly(parallel, 20000, 700), false);
  assert.equal(liftEarly(parallel, 30000, 700), true);
});

test('a stalled frame shows the loading state, then the arriving thumb fades in and replaces it', async () => {
  window.document.body.innerHTML = '<div class="frame"><img src="/a.thumb.webp"></div>';
  const img = window.document.querySelector('img')! as unknown as HTMLImageElement;
  Object.defineProperty(img, 'complete', { value: false, configurable: true });
  holdFrame(img, '<svg class="loading-spinner"></svg>');
  const spinner = window.document.querySelector('.frame .frame-loading')!;
  assert.equal(spinner.getAttribute('role'), 'status');
  assert.ok(spinner.querySelector('svg.loading-spinner'));
  assert.equal(img.getAttribute('data-frame-pending'), '');

  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  img.dispatchEvent(new window.Event('load') as unknown as Event);
  await flush();
  frames.splice(0).forEach((callback) => callback(0));
  assert.equal(img.getAttribute('data-frame-pending'), 'arrived');
  assert.ok(spinner.hasAttribute('data-leaving'));

  await new Promise((resolve) => setTimeout(resolve, FRAME_FADE_MS + 20));
  assert.equal(window.document.querySelector('.frame-loading'), null);
  assert.equal(img.hasAttribute('data-frame-pending'), false);
});

test('a frame whose thumb already arrived gets no loading state', async () => {
  window.document.body.innerHTML = '<div class="frame"><img src="/b.thumb.webp"></div>';
  const img = window.document.querySelector('img')! as unknown as HTMLImageElement;
  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  const { frameArrival } = await import('../../src/lib/frameReveal');
  await frameArrival(img);
  holdFrame(img, '<svg></svg>');
  assert.equal(window.document.querySelector('.frame-loading'), null);
});

test('a frame that already has pixels gets no loading state, even before its arrival settles', () => {
  window.document.body.innerHTML = '<div class="frame"><img src="/c.thumb.webp"></div>';
  const img = window.document.querySelector('img')! as unknown as HTMLImageElement;
  Object.defineProperty(img, 'complete', { value: true, configurable: true });
  Object.defineProperty(img, 'naturalWidth', { value: 640, configurable: true });
  holdFrame(img, '<svg></svg>');
  assert.equal(window.document.querySelector('.frame-loading'), null);
});

test('strip leads are the first, second and last slide of each carousel section, skipping list sections', () => {
  window.document.body.innerHTML = `
    <section data-home-list="a"><div data-site-row="s1"></div><div data-site-row="s2"></div><div data-site-row="s3"></div><div data-site-row="s4"></div></section>
    <section data-home-list="b" data-home-list-display="list"><div data-site-row="s5"></div></section>
    <section data-home-list="c"><div data-site-row="s6"></div></section>
    <div class="home-stage__stack">${['s1', 's2', 's3', 's4', 's5', 's6'].map((slug) => `<div data-stage-slide="${slug}"><img alt="${slug}"></div>`).join('')}</div>`;
  const leads = stripLeadImages(window.document as unknown as ParentNode).map((img) => img.getAttribute('alt'));
  assert.deepEqual(leads, ['s1', 's2', 's4', 's6']);
});

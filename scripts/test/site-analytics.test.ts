import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { Window } from 'happy-dom';
import { trackEvent } from '../../src/lib/analytics';
import { linkEvent, mountSiteAnalytics } from '../../src/scripts/siteAnalytics';

const globals = ['window', 'document', 'location', 'Element', 'HTMLElement', 'HTMLVideoElement', 'Event', 'IntersectionObserver'];
let originals: Map<string, PropertyDescriptor | undefined> | undefined;
let win: Window | undefined;
let unmount: (() => void) | undefined;

type Observed = { callback: (entries: Array<{ isIntersecting: boolean }>) => void; disconnected: boolean };

function fixture(options: { url?: string; body?: string; referrer?: string; umami?: boolean } = {}) {
  originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  win = new Window({ url: options.url ?? 'https://vicentecr.uz/' });
  const events: Array<[string, Record<string, string> | undefined]> = [];
  const observers: Observed[] = [];
  class FakeObserver {
    record: Observed;
    constructor(callback: Observed['callback']) { this.record = { callback, disconnected: false }; observers.push(this.record); }
    observe() {}
    disconnect() { this.record.disconnected = true; }
  }
  for (const key of globals) {
    const value = key === 'window' ? win : key === 'location' ? win.location : key === 'IntersectionObserver' ? FakeObserver : (win as never)[key];
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  if (options.umami !== false) (win as unknown as { umami: unknown }).umami = { track: (name: string, data?: Record<string, string>) => { events.push([name, data]); } };
  if (options.referrer !== undefined) Object.defineProperty(win.document, 'referrer', { value: options.referrer });
  win.document.body.innerHTML = `<script data-website-id="test" data-domains="vicentecr.uz"></script><main id="main-content">${options.body ?? ''}</main>`;
  unmount = mountSiteAnalytics();
  return { win, events, observers, doc: win.document };
}

afterEach(async () => {
  unmount?.();
  unmount = undefined;
  await win?.happyDOM.close();
  for (const [key, descriptor] of originals ?? []) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const click = (doc: Window['document'], selector: string) =>
  doc.querySelector(selector)!.dispatchEvent(new win!.Event('click', { bubbles: true }) as never);

test('links are classified as contact, outbound or ignored', () => {
  const origin = 'https://vicentecr.uz';
  assert.deepEqual(linkEvent('mailto:hi@example.com', origin), { name: 'contact-click', data: { channel: 'email' } });
  assert.deepEqual(linkEvent('tel:+440000', origin), { name: 'contact-click', data: { channel: 'phone' } });
  assert.deepEqual(linkEvent('https://www.linkedin.com/in/someone', origin), { name: 'contact-click', data: { channel: 'linkedin' } });
  assert.deepEqual(linkEvent('https://sabi.dev/docs', origin), { name: 'outbound-click', data: { host: 'sabi.dev' } });
  assert.equal(linkEvent('/about', origin), null);
  assert.equal(linkEvent('#bio', origin), null);
  assert.equal(linkEvent('javascript:void(0)', origin), null);
});

test('contact, outbound and project-row clicks are tracked once each per page', () => {
  const { doc, events } = fixture({
    url: 'https://vicentecr.uz/digital',
    body: `<a id="li" href="https://linkedin.com/in/x">in</a><a id="out" href="https://sabi.dev">sabi</a>
      <ul><li data-site-row="knife"><a id="row" href="/knife">Knife</a></li></ul><a id="local" href="/about">About</a>`,
  });
  for (const id of ['li', 'li', 'out', 'row', 'local']) click(doc, `#${id}`);
  assert.deepEqual(events, [
    ['contact-click', { channel: 'linkedin' }],
    ['outbound-click', { host: 'sabi.dev' }],
    ['project-open', { project: 'knife', from: '/digital' }],
  ]);
});

test('only user-started player videos count as plays, and halfway follows a play or unmute', () => {
  const { doc, win, events } = fixture({
    url: 'https://vicentecr.uz/knife',
    body: `<div data-project-video><video id="player" src="/videos/demo.mp4?v=2"></video></div>
      <div data-project-video><video id="loop" data-autoplay="true" src="/videos/loop.mp4"></video></div>
      <video id="inline" src="/videos/inline.mp4" muted></video>`,
  });
  const fire = (id: string, type: string, props: Record<string, unknown> = {}) => {
    const video = doc.getElementById(id)!;
    for (const [key, value] of Object.entries(props)) Object.defineProperty(video, key, { configurable: true, value });
    video.dispatchEvent(new win.Event(type) as never);
  };
  fire('loop', 'play');
  fire('loop', 'timeupdate', { duration: 10, currentTime: 9 });
  fire('player', 'play');
  fire('player', 'timeupdate', { duration: 10, currentTime: 4 });
  fire('player', 'timeupdate', { duration: 10, currentTime: 5 });
  fire('inline', 'volumechange', { muted: false, volume: 1 });
  assert.deepEqual(events, [
    ['video-play', { page: '/knife', video: 'demo.mp4' }],
    ['video-halfway', { page: '/knife', video: 'demo.mp4' }],
    ['video-unmute', { page: '/knife', video: 'inline.mp4' }],
  ]);
});

test('read-end fires only after the end scrolls into view, not when it starts visible', () => {
  const scrolled = fixture({ url: 'https://vicentecr.uz/knife', body: '<div data-read-end="knife" data-read-layout="case-study"></div>' });
  const [observer] = scrolled.observers;
  observer.callback([{ isIntersecting: false }]);
  observer.callback([{ isIntersecting: true }]);
  assert.deepEqual(scrolled.events, [['read-end', { page: 'knife', layout: 'case-study' }]]);
  assert.equal(observer.disconnected, true);
});

test('a short page whose end is visible on load does not count as read', () => {
  const short = fixture({ body: '<div data-read-end="note" data-read-layout="writeup"></div>' });
  short.observers[0].callback([{ isIntersecting: true }]);
  assert.deepEqual(short.events, []);
});

test('a 404 records the missing path and the internal page that linked to it', () => {
  const { events } = fixture({ url: 'https://vicentecr.uz/old-case', referrer: 'https://vicentecr.uz/about', body: '<p data-analytics-not-found></p>' });
  assert.deepEqual(events, [['not-found', { path: '/old-case', from: '/about' }]]);
});

test('events sent before Umami loads are delivered once its script loads', () => {
  const { doc, win, events } = fixture({ umami: false });
  trackEvent('home-bio-open', { source: 'link' });
  assert.equal(events.length, 0);
  (win as unknown as { umami: unknown }).umami = { track: (name: string, data?: Record<string, string>) => { events.push([name, data]); } };
  doc.querySelector('script[data-website-id]')!.dispatchEvent(new win.Event('load') as never);
  assert.deepEqual(events, [['home-bio-open', { source: 'link' }]]);
});

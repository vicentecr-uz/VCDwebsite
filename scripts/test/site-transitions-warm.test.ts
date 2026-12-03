import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { prepareSiteTransition, warmDestination } from '../../src/scripts/siteTransitions';

const windows: Window[] = [];
const globals = ['window', 'document', 'DOMParser', 'Image', 'HTMLElement', 'getComputedStyle', 'requestAnimationFrame', 'fetch', 'Event'];
let originals: Map<string, PropertyDescriptor | undefined>;
let fetched: string[];
let decoded: string[];

const markup = (hero = '/hero.webp') => `<head><meta name="astro-view-transitions-enabled" content="true"><link rel="stylesheet" href="/_astro/page.css"><script type="module" src="/_astro/page.js"></script></head><body><div id="site-wrapper"><div data-page-shell data-site-page="case-study"><div data-site-content><main id="main-content"><div class="project-image"><img src="${hero}"></div></main></div></div></div></body>`;

function fixture() {
  originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const win = new Window({ url: 'https://vcd.test/', width: 1440, height: 900 }); windows.push(win);
  for (const key of globals.filter((k) => k !== 'fetch')) {
    const value = key === 'window' ? win : (win as any)[key];
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: typeof value === 'function' && !value.prototype ? value.bind(win) : value });
  }
  fetched = []; decoded = [];
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (url: string) => {
    fetched.push(url);
    return { ok: true, text: async () => markup(url.includes('reuse') ? '/hero-reuse.webp' : undefined) };
  } });
  win.matchMedia = (() => ({ matches: false })) as any;
  win.HTMLElement.prototype.getClientRects = function () { return [{}]; } as any;
  win.HTMLImageElement.prototype.decode = function () { decoded.push(this.getAttribute('src')); return Promise.resolve(); } as any;
  win.document.write(`<head><link rel="stylesheet" href="/_astro/present.css"></head><body><div data-page-shell data-site-page="home" class="site-shell"></div></body>`);
  return win;
}

afterEach(async () => {
  await Promise.all(windows.splice(0).map((win) => win.happyDOM.close()));
  for (const [key, descriptor] of originals ?? []) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

test('hover warms a destination once per URL and adds modulepreload and style preload links once', async () => {
  const win = fixture();
  await warmDestination('/tapico');
  await warmDestination('/tapico#top');
  await warmDestination('https://elsewhere.test/tapico');
  expect(fetched).toEqual(['https://vcd.test/tapico']);
  const links = [...win.document.querySelectorAll('link')].map((l: any) => `${l.rel} ${l.href}`);
  expect(links.filter((l) => l.startsWith('modulepreload'))).toEqual(['modulepreload https://vcd.test/_astro/page.js']);
  expect(links.filter((l) => l.startsWith('preload'))).toEqual(['preload https://vcd.test/_astro/page.css']);
  await warmDestination('/other');
  expect(win.document.querySelectorAll('link[rel="modulepreload"]').length).toBe(1);
});

test('destinationReady reuses the warm decoded image instead of decoding a second copy', async () => {
  const win = fixture();
  await warmDestination('/tapico-reuse');
  expect(decoded).toEqual(['https://vcd.test/hero-reuse.webp']);
  const incoming = new win.DOMParser().parseFromString(markup('/hero-reuse.webp'), 'text/html') as unknown as Document;
  await prepareSiteTransition({ from: new URL('https://vcd.test/'), to: new URL('https://vcd.test/tapico-reuse'), newDocument: incoming,
    direction: 'forward', navigationType: 'push', signal: new AbortController().signal } as any);
  expect(decoded).toEqual(['https://vcd.test/hero-reuse.webp']);
});

test('below-fold blocks skip rendering except anchors, carousels, reveal gates, and the rail sits outside the rule', () => {
  const css = readFileSync('src/styles/project.css', 'utf8');
  const rule = css.match(/(\.project-page__main > :nth-child\(n \+ 3\):not\([^{]*\))\s*\{([^}]*)\}/);
  expect(rule).not.toBeNull();
  expect(rule![2]).toContain('content-visibility: auto');
  for (const excluded of ['[id]', '[data-page-reveal-ready]', '.project-image-carousel']) expect(rule![1]).toContain(excluded);
  expect(rule![1]).not.toContain('rail');
  expect(readFileSync('public/_headers', 'utf8')).toContain('max-age=60, stale-while-revalidate=600');
});

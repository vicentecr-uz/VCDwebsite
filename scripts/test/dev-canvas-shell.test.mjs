import assert from 'node:assert/strict';
import test from 'node:test';
import { devCanvasShell, shouldServeCanvasShell } from '../dev-canvas-shell.mjs';
import { Window } from 'happy-dom';
import { mountCanvasShell } from '../../src/scripts/canvasShell.ts';
import { installGlobals } from './lib/globals.ts';

const request = { method: 'GET', url: '/work?edit=1', headers: { 'sec-fetch-dest': 'document', accept: 'text/html', cookie: 'other=1; vcd-canvas=1' } };
for (const [name, overrides, expected] of [
  ['no choice made: on', { headers: { ...request.headers, cookie: '' } }, true],
  ['turned off', { headers: { ...request.headers, cookie: 'vcd-canvas=0' } }, false],
  ['forced on top-level', {}, true],
  ['no choice, phone user agent', { headers: { ...request.headers, cookie: '', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148' } }, false],
  ['no choice, mobile client hint', { headers: { ...request.headers, cookie: '', 'sec-ch-ua-mobile': '?1' } }, false],
  ['no choice, headless browser', { headers: { ...request.headers, cookie: '', 'user-agent': 'Mozilla/5.0 HeadlessChrome/140.0' } }, false],
  ['no choice, shell asked to be skipped', { headers: { ...request.headers, cookie: 'vcd-canvas-skip=1' } }, false],
  ['forced on beats a headless browser', { headers: { ...request.headers, 'user-agent': 'Mozilla/5.0 HeadlessChrome/140.0' } }, true],
  ['forced on beats a skip', { headers: { ...request.headers, cookie: 'vcd-canvas-skip=1; vcd-canvas=1' } }, true],
  ['iframe request', { headers: { ...request.headers, 'sec-fetch-dest': 'iframe' } }, false],
  ['asset path', { url: '/image.png' }, false],
  ['dev path', { url: '/dev/scroll-hold' }, false],
  ['non-GET', { method: 'POST' }, false],
  ['non-HTML', { headers: { ...request.headers, accept: 'application/json' } }, false],
  ['missing destination', { headers: { ...request.headers, 'sec-fetch-dest': undefined } }, false],
  ['an unknown cookie value is no choice', { headers: { ...request.headers, cookie: 'vcd-canvas=10', 'user-agent': 'Mozilla/5.0 HeadlessChrome/140.0' } }, false],
  ...['/api/write', '/src/page', '/@vite/client', '/node_modules/pkg', '/_astro/a', '/preview/page', '/reports/prototypes/page'].map((url) => [url, { url }, false]),
]) {
  test(name, () => assert.equal(shouldServeCanvasShell({ ...request, ...overrides }), expected));
}

test('dev middleware toggles the cookie and rewrites only eligible requests', () => {
  let middleware;
  const plugin = devCanvasShell();
  assert.equal(plugin.apply, 'serve');
  plugin.configureServer({ middlewares: { use: (handler) => { middleware = handler; } } });
  for (const chrome of [false, true]) for (const enabled of [true, false]) {
    const headers = {};
    let ended = false;
    const res = { setHeader: (key, value) => { headers[key] = value; }, end: () => { ended = true; } };
    middleware({ ...request, url: `/dev/canvas/${chrome ? 'chrome-' : ''}${enabled ? 'on' : 'off'}` }, res, () => assert.fail('redirect must end'));
    assert.equal(res.statusCode, 302);
    assert.equal(headers.Location, '/');
    const cookie = chrome ? 'vcd-canvas-chrome' : 'vcd-canvas';
    assert.equal(headers['Set-Cookie'], `${cookie}=${enabled ? 1 : 0}; Path=/; SameSite=Lax; Max-Age=31536000`);
    assert.equal(ended, true);
  }
  const req = { ...request };
  let next = false;
  middleware(req, {}, () => { next = true; });
  assert.equal(req.url, '/dev/canvas-shell');
  assert.equal(next, true);
});

function shellFixture(reduced = false) {
  const window = new Window({ url: 'http://localhost:4360/', settings: { disableIframePageLoading: true } });
  const document = window.document;
  document.body.innerHTML = '<div data-canvas-surface><iframe data-canvas-frame></iframe></div><div data-canvas-shadow></div><div data-canvas-backdrop></div><div data-canvas-controls></div>';
  const frame = document.querySelector('iframe');
  const child = { focus() {}, postMessage(data) { posts.push(data); } };
  Object.defineProperty(frame, 'contentWindow', { configurable: true, value: child });
  const posts = [];
  const frames = new Map();
  let id = 0;
  let now = 0;
  window.requestAnimationFrame = (callback) => { frames.set(++id, callback); return id; };
  window.cancelAnimationFrame = (id) => frames.delete(id);
  const restore = installGlobals({
    window, document, location: window.location, history: window.history, HTMLElement: window.HTMLElement, Element: window.Element,
    matchMedia: () => ({ matches: reduced }), performance: { now: () => now },
    requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame,
  });
  const dispose = mountCanvasShell();
  const message = (data) => window.dispatchEvent(new window.MessageEvent('message', { origin: window.location.origin, source: child, data }));
  message({ type: 'vcd-canvas-dev-mode', active: true });
  return {
    window, document, frame, posts,
    request: (preset) => message({ type: 'vcd-canvas-request-preset', preset }),
    step(ms) {
      now += ms;
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(now));
    },
    async dispose() { dispose(); restore(); await window.happyDOM.abort(); },
  };
}

test('canvas morph reflows every tick and releases flux once after interruptions settle', async () => {
  const f = shellFixture();
  try {
    f.request('tablet');
    f.step(100);
    const width = parseFloat(f.frame.style.width);
    assert.ok(width < f.window.innerWidth && width > 820);
    assert.match(f.frame.style.transform, /^scale\(/);
    assert.ok(parseFloat(f.frame.style.height) > f.window.innerHeight);
    f.request('mobile');
    f.step(100);
    assert.ok(parseFloat(f.frame.style.width) < width);
    assert.deepEqual(f.posts.filter((post) => post.type === 'vcd-canvas-flux').map((post) => post.active), [true, true]);
    const count = f.posts.length;
    f.window.dispatchEvent(new f.window.Event('resize'));
    assert.equal(f.posts.length, count);
    f.step(1000);
    assert.equal(f.frame.style.width, '390px');
    assert.equal(f.frame.style.height, '844px');
    assert.equal(f.posts.at(-1).active, false);
    assert.equal(f.posts.filter((post) => post.type === 'vcd-canvas-flux' && !post.active).length, 1);
  } finally { await f.dispose(); }
});

test('canvas reduced-motion jumps and idle resize renders send no flux messages', async () => {
  const f = shellFixture(true);
  try {
    f.request('mobile');
    assert.equal(f.frame.style.width, '390px');
    f.window.dispatchEvent(new f.window.Event('resize'));
    f.request('desktop');
    assert.equal(f.frame.style.width, `${f.window.innerWidth}px`);
    assert.equal(f.posts.filter((post) => post.type === 'vcd-canvas-flux').length, 0);
  } finally { await f.dispose(); }
});

test('flag toggles return to the page they were clicked on', async () => {
  const { canvasFlagReturnPath } = await import('../dev-canvas-shell.mjs');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360', referer: 'http://localhost:4360/tapico?x=1#top' }), '/tapico?x=1#top');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360', referer: 'http://elsewhere.test/tapico' }), '/');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360', referer: 'http://localhost:4360/dev/canvas/on' }), '/');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360' }), '/');
});

test('flag toggles accept an explicit return page', async () => {
  const { canvasFlagReturnPath } = await import('../dev-canvas-shell.mjs');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360' }, '/dev/canvas/chrome-on?to=/tapico'), '/tapico');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360' }, '/dev/canvas/on?to=//evil.test'), '/');
  assert.equal(canvasFlagReturnPath({ host: 'localhost:4360' }, '/dev/canvas/on?to=/dev/canvas/off'), '/');
});

test('the shell key forwarder leaves hoisted chrome to its own routing and forwards page keys once', async () => {
  const f = shellFixture();
  try {
    const page = new Window();
    Object.defineProperty(f.frame, 'contentDocument', { configurable: true, value: page.document });
    Object.defineProperty(f.frame, 'contentWindow', { configurable: true, value: page });
    const received = [];
    page.document.addEventListener('keydown', (event) => received.push(event.key));
    f.document.body.insertAdjacentHTML('beforeend', '<div data-canvas-chrome><button>Hoisted</button></div>');
    f.document.querySelector('[data-canvas-chrome] button').dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.deepEqual(received, []);
    f.document.body.dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.deepEqual(received, ['Escape']);
    await page.happyDOM.abort();
  } finally { await f.dispose(); }
});

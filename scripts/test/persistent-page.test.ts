import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { hoistBodyStylesheets, persistentPageParts, sitePageKind, swapPageContent, supportsPersistentPage } from '../../src/lib/persistentPageSwap';
import { moveStylesheetsAfterVeil } from '../veil-first-stylesheets.mjs';
import { afterSiteTransition, createPageScope, onPageLoad, pageSetupPending } from '../../src/lib/pageLifecycle';

const windows: Window[] = [];
const globals = ['window', 'document', 'Element', 'Node', 'HTMLElement', 'HTMLDetailsElement', 'HTMLInputElement', 'HTMLFormElement', 'Event', 'CustomEvent', 'AbortController', 'MutationObserver', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'matchMedia', 'getComputedStyle'];
let originals: Map<string, PropertyDescriptor | undefined>;
function fixture() {
  originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const win = new Window({ url: 'https://vcd.test/about' }); windows.push(win);
  for (const key of ['window', 'document', 'Element', 'Node', 'HTMLElement', 'HTMLDetailsElement', 'HTMLInputElement', 'HTMLFormElement', 'Event', 'CustomEvent', 'AbortController', 'MutationObserver', 'ResizeObserver']) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === 'window' ? win : (win as any)[key] });
  }
  Object.assign(globalThis, { requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win), matchMedia: win.matchMedia.bind(win), getComputedStyle: win.getComputedStyle.bind(win) });
  return win;
}
afterEach(async () => {
  await Promise.all(windows.splice(0).map((win) => win.happyDOM.close()));
  for (const [key, descriptor] of originals ?? []) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function installNavigation(doc: any, win: Window, hooks: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  const source = readFileSync(new URL('../../src/scripts/persistentNavigation.ts', import.meta.url), 'utf8');
  const script = new Bun.Transpiler({ loader: 'ts' }).transformSync(source.replace(/^import .*;$/gm, '').replace('export function', 'function'));
  const scope: Record<string, unknown> = {
    document: doc, CustomEvent: win.CustomEvent,
    hoistBodyStylesheets, persistentPageParts, sitePageKind, supportsPersistentPage, swapPageContent,
    swapFunctions: { deselectScripts() {}, swapRootAttributes() {}, swapHeadElements() {} },
    setIntroFoldOffsets() {}, siteMotionEnabled: () => true, prepareSiteTransition: async () => ({ arrive() {}, finish() {} }),
    hooks, ...overrides,
  };
  new Function(...Object.keys(scope), `${script}; installPersistentNavigation(hooks);`)(...Object.values(scope));
}

const html = (name: string) => `<body><div id="transition-overlay"></div><dialog data-image-lightbox>${name}</dialog><div id="site-wrapper" style="--page-header-width: ${name === 'Home' ? 40 : 50}em"><div data-page-shell class="${name}" ${name === 'Home' ? 'data-site-page="home"' : ''}><div class="header-menu-backdrop"></div><div class="site-header-slot"><header><span class="live-letter" style="animation: title-in 1s both">${name}</span></header></div><main id="main-content">${name}</main><footer>${name}</footer></div></div><script data-page-script>${name}</script></body>`;

test('swaps page and body siblings while header, letters and every ancestor remain continuously attached', () => {
  const win = fixture(); const doc = win.document;
  doc.write(html('About'));
  const incoming = new win.DOMParser().parseFromString(html('Home'), 'text/html');
  const stable = [doc.body, doc.getElementById('site-wrapper'), doc.querySelector('[data-page-shell]'), doc.querySelector('.site-header-slot'), doc.querySelector('header'), doc.querySelector('.live-letter'), doc.querySelector('.header-menu-backdrop'), doc.getElementById('transition-overlay')];
  const oldMain = doc.getElementById('main-content');
  const observer = new win.MutationObserver(() => {});
  observer.observe(doc.documentElement, { subtree: true, childList: true });
  swapPageContent(doc as any, incoming as any);
  const removed = observer.takeRecords().flatMap((record) => [...record.removedNodes]);
  expect(stable.every((node) => node?.isConnected)).toBe(true);
  expect(removed.some((node) => stable.includes(node as any))).toBe(false);
  expect(doc.querySelector('.live-letter')).toBe(stable[5]);
  expect((stable[5] as any).style.animation).toBe('title-in 1s both');
  expect(oldMain?.isConnected).toBe(false);
  expect(doc.getElementById('main-content')?.textContent).toBe('Home');
  expect(doc.querySelector('dialog')?.textContent).toBe('Home');
  expect(doc.querySelector('[data-page-shell]')?.getAttribute('data-site-page')).toBe('home');
  expect(doc.getElementById('site-wrapper')?.getAttribute('style')).toContain('40em');
  expect(doc.querySelectorAll('header').length).toBe(1);
  observer.disconnect();
});

test('page mounts once per main and releases global listeners, observers, timers and frames before removal', async () => {
  const win = fixture(); const doc = win.document;
  doc.body.innerHTML = '<main id="main-content"></main>';
  let mounts = 0, calls = 0, disconnected = 0;
  const dispose = onPageLoad(() => {
    mounts++;
    const scope = createPageScope();
    scope.listen(win as any, 'resize', () => calls++);
    const observer = new win.MutationObserver(() => calls++);
    observer.observe(doc.getElementById('main-content')!, { childList: true });
    scope.add(() => { observer.disconnect(); disconnected++; });
    scope.frame(() => calls++); scope.timeout(() => calls++, 10);
    return scope.destroy;
  });
  doc.dispatchEvent(new win.Event('astro:page-load'));
  expect(mounts).toBe(1);
  doc.dispatchEvent(new win.Event('astro:before-swap'));
  win.dispatchEvent(new win.Event('resize'));
  doc.getElementById('main-content')!.append('old');
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls).toBe(0); expect(disconnected).toBe(1);
  doc.body.innerHTML = '<main id="main-content">next</main>';
  doc.dispatchEvent(new win.Event('astro:page-load'));
  doc.dispatchEvent(new win.Event('astro:page-load'));
  expect(mounts).toBe(2);
  dispose(); expect(disconnected).toBe(2);
});

test('during a site transition the page mounts when the transition ends, and never if the next swap comes first', async () => {
  const win = fixture(); const doc = win.document; const root = doc.documentElement;
  doc.body.innerHTML = '<main id="main-content"></main>';
  const mounted: Element[] = [];
  let unmounts = 0;
  const dispose = onPageLoad(() => { mounted.push(doc.getElementById('main-content')!); return () => { unmounts++; }; });
  expect(mounted.length).toBe(1);
  const arrive = (text: string) => {
    doc.dispatchEvent(new win.Event('astro:before-swap'));
    root.dataset.siteTransition = 'pinned';
    doc.body.innerHTML = `<main id="main-content">${text}</main>`;
    doc.dispatchEvent(new win.Event('astro:page-load'));
  };
  const end = () => { root.removeAttribute('data-site-transition'); doc.dispatchEvent(new win.Event('site:transition-end')); };
  let settled = 0;
  doc.addEventListener('site:setup-end', () => { settled++; });
  arrive('tapico');
  expect(mounted.length).toBe(1); expect(unmounts).toBe(1);
  expect(pageSetupPending()).toBe(true);
  const drain = () => new Promise((resolve) => setTimeout(resolve, 150));
  end();
  await drain();
  expect(mounted.map((main) => main.textContent)).toEqual(['', 'tapico']);
  expect(pageSetupPending()).toBe(false); expect(settled).toBe(1);
  end();
  await drain();
  expect(mounted.length).toBe(2);
  arrive('home');
  arrive('sabi');
  end();
  await drain();
  expect(mounted.map((main) => main.textContent)).toEqual(['', 'tapico', 'sabi']);
  expect(unmounts).toBe(2);
  doc.dispatchEvent(new win.Event('astro:before-swap'));
  doc.body.innerHTML = '<main id="main-content">docs</main>';
  doc.dispatchEvent(new win.Event('astro:page-load'));
  expect(mounted.at(-1)!.textContent).toBe('docs');
  dispose();
  end();
  expect(mounted.length).toBe(4); expect(unmounts).toBe(4);
});

test('deferred setup waits for the rail reveal to end, or for the safety timeout', async () => {
  const win = fixture(); const doc = win.document; const root = doc.documentElement;
  const run = async () => {
    root.dataset.siteTransition = 'pinned'; root.dataset.railRevealing = '';
    let ran = 0; afterSiteTransition(() => { ran++; });
    root.removeAttribute('data-site-transition'); doc.dispatchEvent(new win.Event('site:transition-end'));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(ran).toBe(0); expect(pageSetupPending()).toBe(true);
    return { ran: () => ran };
  };
  const first = await run();
  root.removeAttribute('data-rail-revealing'); doc.dispatchEvent(new win.Event('site:rail-reveal-end'));
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(first.ran()).toBe(1); expect(pageSetupPending()).toBe(false);
  const second = await run();
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(second.ran()).toBe(1); expect(pageSetupPending()).toBe(false);
}, 10000);

function componentScript(path: string) {
  const source = readFileSync(new URL(`../../src/components/${path}.astro`, import.meta.url), 'utf8');
  const script = source.match(/<script>\s*([\s\S]*?)<\/script>/)![1];
  return new Bun.Transpiler({ loader: 'ts' }).transformSync(script.replace(/^\s*import .*?;\s*$/gm, '').replaceAll('import.meta.hot', 'undefined').replaceAll('import.meta.env.DEV', 'false'));
}

test('signup aborts an in-flight request on removal, detaches old form handler, and initializes the destination form', async () => {
  const win = fixture(); const doc = win.document;
  const markup = '<main id="main-content"><form data-project-signup-form><input data-signup-email type="email" value="test@example.com"><button type="submit"></button></form></main>';
  doc.body.innerHTML = markup;
  let requestSignal: AbortSignal | undefined; let requests = 0;
  const source = componentScript('project/ProjectSignup').replace(/import[\s\S]*?from ['"][^'"]+['"];?/g, '');
  const fetch = (_url: string, options: RequestInit) => { requests++; requestSignal = options.signal!; return new Promise((_resolve, reject) => options.signal!.addEventListener('abort', () => reject(new Error('aborted')))); };
  new Function('createPageScope', 'onPageLoad', 'tlds', 'waitForSignupViewportSettlement', 'fetch', source)(createPageScope, onPageLoad, ['com'], () => Promise.resolve(), fetch);
  const oldForm = doc.querySelector('form')!;
  oldForm.dispatchEvent(new win.Event('submit', { cancelable: true }));
  expect(requests).toBe(1);
  doc.dispatchEvent(new win.Event('astro:before-swap'));
  expect(requestSignal?.aborted).toBe(true);
  oldForm.dispatchEvent(new win.Event('submit', { cancelable: true }));
  expect(requests).toBe(1);
  doc.body.innerHTML = markup;
  doc.dispatchEvent(new win.Event('astro:page-load'));
  expect(doc.querySelector('form')?.getAttribute('data-bound')).toBe('true');
  await Promise.resolve();
});

test('body additions from connected custom elements survive the swap and disconnect with their page', () => {
  const win = fixture(); const doc = win.document;
  class Demo extends win.HTMLElement {
    tooltip?: HTMLElement;
    connectedCallback() { this.tooltip = doc.createElement('aside') as any; this.tooltip!.id = 'live-tooltip'; doc.body.append(this.tooltip as any); }
    disconnectedCallback() { this.tooltip?.remove(); }
  }
  win.customElements.define('lifecycle-demo', Demo);
  doc.write(html('About'));
  const next = new win.DOMParser().parseFromString(html('Home').replace('<main id="main-content">', '<main id="main-content"><lifecycle-demo></lifecycle-demo>'), 'text/html');
  swapPageContent(doc as any, next as any);
  expect(doc.querySelectorAll('#live-tooltip').length).toBe(1);
  swapPageContent(doc as any, new win.DOMParser().parseFromString(html('About'), 'text/html') as any);
  expect(doc.querySelector('#live-tooltip')).toBeNull();
});

test('lightbox document handlers dispose before page replacement and rebind exactly once', () => {
  const win = fixture(); const doc = win.document;
  const markup = '<main id="main-content"></main><dialog data-image-lightbox><div data-image-lightbox-viewer><span data-image-lightbox-demo-pointer="one"></span><span data-image-lightbox-demo-pointer="two"></span><img data-image-lightbox-image><p data-image-lightbox-error></p><select data-image-lightbox-input-mode></select></div></dialog>';
  doc.body.innerHTML = markup;
  const clicks = new Set<EventListenerOrEventListenerObject>();
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: any) => { if (type === 'click') clicks.add(listener); add(type, listener as any, options); }) as any;
  doc.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: any) => { if (type === 'click') clicks.delete(listener); remove(type, listener as any, options); }) as any;
  new Function('onPageLoad', 'IMAGE_LIGHTBOX_MAX_SCALE', 'gsap', 'CustomEase', componentScript('ImageLightbox'))(
    onPageLoad,
    8,
    { registerPlugin() {}, parseEase: () => () => {} },
    { create: () => () => {} },
  );
  expect(clicks.size).toBe(1);
  doc.dispatchEvent(new win.Event('astro:page-load')); expect(clicks.size).toBe(1);
  doc.dispatchEvent(new win.Event('astro:before-swap')); expect(clicks.size).toBe(0);
  doc.body.innerHTML = markup;
  doc.dispatchEvent(new win.Event('astro:page-load')); expect(clicks.size).toBe(1);
  doc.dispatchEvent(new win.Event('astro:before-swap')); expect(clicks.size).toBe(0);
});


test('a fast fetch waiting on the cover is released when a newer navigation kills that cover', async () => {
  const source = readFileSync(new URL('../../src/layouts/Layout.astro', import.meta.url), 'utf8');
  const cover = source.slice(source.indexOf('        cover: () => {'), source.indexOf('        reveal:'));
  let current: { kill: () => void; finish: () => void };
  const gsap = { fromTo(_target: unknown, _from: unknown, options: { onComplete: () => void; onInterrupt: () => void }) {
    current = { kill: options.onInterrupt, finish: options.onComplete }; return current;
  } };
  const script = new Bun.Transpiler({ loader: 'ts' }).transformSync(`let activeTween; const invalidate = () => activeTween?.kill(); return { ${cover} };`);
  const overlay = { style: {}, hidden: false, dataset: {} as Record<string, string> };
  const hooks = new Function('gsap', 'overlay', 'visibleTransition', 'REVEAL_EASE', 'getComputedStyle', script)(gsap, overlay, false, 'power1.out', () => ({ opacity: '0' }));
  let firstSettled = false;
  const first = hooks.cover().then(() => { firstSettled = true; });
  await Promise.resolve(); expect(firstSettled).toBe(false);
  const second = hooks.cover();
  await first; expect(firstSettled).toBe(true);
  expect(overlay.dataset.loading).toBeUndefined();
  current!.finish(); await second;
  expect(overlay.dataset.loading).toBe('true');
});

test('the build moves head stylesheets to just after the veil so the veil paints first', () => {
  const page = '<!DOCTYPE html><html><head><style>#transition-overlay{}</style><link rel="stylesheet" href="/a.css"><title>x</title><link rel="stylesheet" href="/b.css"><link rel="icon" href="/i.svg"></head><body><div id="transition-overlay"><div><svg></svg></div></div><main>x</main></body></html>';
  expect(moveStylesheetsAfterVeil(page)).toBe('<!DOCTYPE html><html><head><style>#transition-overlay{}</style><title>x</title><link rel="icon" href="/i.svg"></head><body><div id="transition-overlay"><div><svg></svg></div></div><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><main>x</main></body></html>');
  const veilless = '<html><head><link rel="stylesheet" href="/a.css"></head><body><main>x</main></body></html>';
  expect(moveStylesheetsAfterVeil(veilless)).toBe(veilless);
});

test('body stylesheets already on the page stay attached; new ones go through the head and preload', () => {
  const win = fixture(); const doc = win.document;
  const links = (...hrefs: string[]) => hrefs.map((href) => `<link rel="stylesheet" href="${href}">`).join('');
  doc.write(html('About').replace('<div id="transition-overlay"></div>', `<div id="transition-overlay"></div>${links('/shared.css', '/about.css')}`));
  doc.head.innerHTML = links('/visited.css');
  const shared = doc.querySelector('body > link[href="/shared.css"]');
  const incoming = new win.DOMParser().parseFromString(html('Home').replace('<div id="transition-overlay"></div>', `<div id="transition-overlay"></div>${links('/shared.css', '/home.css', '/visited.css')}`), 'text/html');
  void hoistBodyStylesheets(incoming as any);
  expect([...incoming.body.querySelectorAll('link')].map((link) => link.getAttribute('href'))).toEqual(['/shared.css']);
  expect([...incoming.head.querySelectorAll('link')].map((link) => link.getAttribute('href'))).toEqual(['/home.css', '/visited.css']);
  expect([...doc.head.querySelectorAll('link[rel=preload]')].map((link) => link.getAttribute('href'))).toEqual(['/home.css']);
  swapPageContent(doc as any, incoming as any);
  expect(shared?.isConnected).toBe(true);
  expect([...doc.body.querySelectorAll('link')]).toEqual([shared as any]);
});

test('annotation editor styles survive the native head swap', () => {
  const win = fixture(); const doc = win.document;
  const css = readFileSync(new URL('../../src/styles/site-annotation-editor.css', import.meta.url), 'utf8');
  const style = `<style data-vite-dev-id="/src/styles/site-annotation-editor.css">${css}</style>`;
  doc.head.innerHTML = style;
  doc.body.innerHTML = '<div class="site-draw-controls"><button data-site-draw-manage>Manage</button></div>';
  const incoming = new win.DOMParser().parseFromString(`<head>${style}</head><body><div class="site-draw-controls"><button data-site-draw-manage>Manage</button></div></body>`, 'text/html');
  const swapSource = readFileSync(new URL('../../node_modules/astro/dist/transitions/swap-functions.js', import.meta.url), 'utf8');
  const compiled = new Bun.Transpiler({ loader: 'js' }).transformSync(swapSource.replace('import.meta.env.DEV', 'true').replace(/^export /gm, ''));
  const swapHeadElements = new Function('document', `${compiled}; return swapHeadElements;`)(doc);
  swapHeadElements(incoming);
  const controls = doc.querySelector<HTMLElement>('.site-draw-controls')!;
  expect(doc.head.querySelector('style[data-vite-dev-id="/src/styles/site-annotation-editor.css"]')).toBeTruthy();
  expect(getComputedStyle(controls).display).toBe('none');
  expect(getComputedStyle(controls).position).toBe('absolute');
});


test('EditorSelect islands navigate persistently while unsupported islands remain document surfaces', () => {
  const win = fixture();
  const doc = new win.DOMParser().parseFromString(html('About'), 'text/html');
  const island = doc.createElement('astro-island');
  island.setAttribute('component-url', '/src/components/base-ui/EditorSelect.tsx');
  doc.body.append(island);
  expect(supportsPersistentPage(doc as any)).toBe(true);
  doc.body.setAttribute('data-dev-authoring', '');
  expect(supportsPersistentPage(doc as any)).toBe(true);
  island.setAttribute('component-url', '/src/components/base-ui/EditorSelect.tsx?direct');
  expect(supportsPersistentPage(doc as any)).toBe(true);
  island.setAttribute('component-url', '/src/components/Unknown.tsx');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/src/components/base-ui/EditorSelect.tsx');
  doc.body.removeAttribute('data-dev-authoring');
  island.setAttribute('component-url', '/_astro/EditorSelect.MXJVIDIA.js');
  expect(supportsPersistentPage(doc as any)).toBe(true);
  island.setAttribute('component-url', '/_astro/EditorSelect.MXJVIDIA.js?hash=1');
  expect(supportsPersistentPage(doc as any)).toBe(true);
  island.setAttribute('component-url', '/_astro/EditorSelect.a1_B-c9.js');
  expect(supportsPersistentPage(doc as any)).toBe(true);
  island.setAttribute('component-url', '/src/components/Unknown.tsx');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/_astro/Unknown.MXJVIDIA.js');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/src/components/base-ui/EditorSelect.jsx');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/_astro/EditorSelect.MXJVIDIA.css');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/_astro/EditorSelect.MXJVIDIA.js/other');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/_astro/NotEditorSelect.MXJVIDIA.js');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  island.setAttribute('component-url', '/_astro/EditorSelectExtra.MXJVIDIA.js');
  expect(supportsPersistentPage(doc as any)).toBe(false);
  const supported = island.cloneNode() as Element;
  supported.setAttribute('component-url', '/_astro/EditorSelect.MXJVIDIA.js');
  doc.body.append(supported);
  expect(supportsPersistentPage(doc as any)).toBe(false);

  const shadowDoc = new win.DOMParser().parseFromString(html('About'), 'text/html');
  const shadow = shadowDoc.createElement('template');
  shadow.setAttribute('shadowrootmode', 'open');
  shadowDoc.body.append(shadow);
  expect(supportsPersistentPage(shadowDoc as any)).toBe(false);
  const shellDoc = new win.DOMParser().parseFromString(html('About'), 'text/html');
  shellDoc.getElementById('site-wrapper')!.remove();
  expect(supportsPersistentPage(shellDoc as any)).toBe(false);
});

test('navigation to Home completes the persistent swap and records the page being left', async () => {
  const win = fixture(); const doc = win.document;
  doc.head.innerHTML = '<meta name="astro-view-transitions-enabled" content="true">';
  doc.body.innerHTML = '<div id="site-wrapper"><div data-page-shell><div class="site-header-slot"><header class="site-header"><span class="header-trigger__wordmark" aria-hidden="false">Digital</span></header></div><div class="header-menu-backdrop"></div><main id="main-content">Digital</main><footer>Digital</footer></div></div><div id="transition-overlay"></div>';
  const header = doc.querySelector('.site-header')!;
  Object.defineProperty(header, 'getBoundingClientRect', { value: () => ({ width: 100, height: 48, top: 10, bottom: 58 }) });
  const incoming = new win.DOMParser().parseFromString(html('Home'), 'text/html');
  const reveals: number[] = [];
  installNavigation(doc, win, { cover: () => Promise.resolve(), reveal: () => reveals.push(1), cancel() {}, beforeSwap() {} });
  const preparation = new win.Event('astro:before-preparation', { cancelable: true }) as any;
  Object.assign(preparation, {
    to: new URL('https://vcd.test/'), newDocument: incoming, signal: new AbortController().signal,
    loader: async () => {}, sourceElement: { dataset: { headerNavigationTitle: 'Home' } },
  });
  doc.dispatchEvent(preparation);
  await preparation.loader();
  const beforeSwap = new win.Event('astro:before-swap') as any;
  Object.assign(beforeSwap, { from: new URL('https://vcd.test/tapico'), to: preparation.to, newDocument: incoming, viewTransition: { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition() {} } });
  doc.dispatchEvent(beforeSwap);
  expect(() => beforeSwap.swap()).not.toThrow();
  doc.dispatchEvent(new win.Event('astro:page-load'));
  await Promise.resolve();
  expect(doc.getElementById('main-content')?.textContent).toBe('Home');
  expect(doc.documentElement.dataset.siteFrom).toBe('/tapico');
  expect(reveals).toEqual([1]);
});

function navigationVisibilityFixture({ rect = { width: 100, height: 48, top: 10, bottom: 58 }, hiddenClass = false, ancestorOpacity = '', cover = (_doc: any) => Promise.resolve() } = {}) {
  const win = fixture(); const doc = win.document;
  doc.head.innerHTML = '<meta name="astro-view-transitions-enabled" content="true">';
  doc.body.innerHTML = '<div id="site-wrapper"><div data-page-shell><div class="site-header-slot"><header class="site-header"><span class="header-trigger__wordmark" aria-hidden="false">Project</span></header></div><div class="header-menu-backdrop"></div></div><main></main></div><div id="transition-overlay"></div>';
  const header = doc.querySelector<HTMLElement>('.site-header')!;
  const wrapper = doc.getElementById('site-wrapper')!;
  Object.defineProperty(header, 'getBoundingClientRect', { value: () => rect, configurable: true });
  if (hiddenClass) header.classList.add('is-scrolled-hidden');
  wrapper.style.opacity = ancestorOpacity;
  const starts: Array<{ animateTitle?: boolean }> = [];
  doc.addEventListener('header:navigation-start', (event) => starts.push((event as CustomEvent).detail));
  installNavigation(doc, win, { cover: () => cover(doc), reveal() {}, cancel() {}, beforeSwap() {} });
  const prepare = (path: string, sourceTitle?: string, load = async (_event: any) => {}) => {
    const event = new win.Event('astro:before-preparation', { cancelable: true }) as any;
    Object.assign(event, {
      to: new URL(path, 'https://vcd.test'), signal: new AbortController().signal,
      loader: () => load(event), sourceElement: sourceTitle ? { dataset: { headerNavigationTitle: sourceTitle } } : { dataset: {} },
      newDocument: doc,
    });
    doc.dispatchEvent(event);
    return event;
  };
  return { doc, header, starts, prepare };
}

test('unannotated navigation to a headerless write-up lowers the header before covering and waits before fallback', async () => {
  const covered: boolean[] = [];
  let finishCover!: () => void;
  const f = navigationVisibilityFixture({ cover: (doc) => {
    covered.push(doc.documentElement.hasAttribute('data-header-navigation'));
    return new Promise<void>(resolve => { finishCover = resolve; });
  } });
  const next = f.doc.implementation.createHTMLDocument('Research paper');
  next.body.innerHTML = '<div id="site-wrapper"><div data-page-shell data-writeup-page><main>Research</main></div></div><div id="transition-overlay"></div>';
  const event = f.prepare('/tapico-research-paper');
  event.newDocument = next;
  expect(covered).toEqual([]);
  const loading = event.loader();
  await Promise.resolve();
  expect(covered).toEqual([false]);
  expect(f.starts.at(-1)?.animateTitle).toBe(false);
  expect(event.defaultPrevented).toBe(false);
  finishCover();
  await loading;
  expect(event.defaultPrevented).toBe(true);
  f.prepare('/about', 'About');
  expect(f.starts.at(-1)?.animateTitle).toBe(true);
});

test('Astro opting out of routing to a write-up still waits for the white cover before full-page navigation', async () => {
  const covered: boolean[] = [];
  let finishCover!: () => void;
  const f = navigationVisibilityFixture({ cover: (doc) => {
    covered.push(doc.documentElement.hasAttribute('data-header-navigation'));
    return new Promise<void>(resolve => { finishCover = resolve; });
  } });
  const next = f.doc.implementation.createHTMLDocument('Research paper');
  next.body.innerHTML = '<div id="site-wrapper"><div data-page-shell data-writeup-page><main>Research</main></div></div><div id="transition-overlay"></div>';
  const event = f.prepare('/tapico-research-paper', undefined, async event => {
    await Promise.resolve();
    event.newDocument = next;
    event.preventDefault();
  });
  let finished = false;
  const loading = event.loader().then(() => { finished = true; });
  for (let i = 0; i < 4; i++) await Promise.resolve();
  expect(event.defaultPrevented).toBe(true);
  expect(covered).toEqual([false]);
  expect(f.starts.at(-1)?.animateTitle).toBe(false);
  expect(finished).toBe(false);
  finishCover();
  await loading;
  expect(finished).toBe(true);
});

for (const [name, options, expected] of [
  ['hidden above the viewport', { rect: { width: 100, height: 48, top: -80, bottom: -32 } }, false],
  ['partially visible', { rect: { width: 100, height: 48, top: -12, bottom: 36 } }, true],
  ['docked and scrolled hidden', { hiddenClass: true }, false],
  ['covered by a transparent ancestor', { ancestorOpacity: '0' }, false],
] as const) {
  test(`persistent title motion detects a ${name} header`, () => {
    const f = navigationVisibilityFixture(options);
    f.prepare('/about', 'About');
    expect(f.starts.at(-1)?.animateTitle).toBe(expected);
    expect(f.doc.documentElement.hasAttribute('data-header-navigation')).toBe(expected);
  });
}

test('persistent title motion snapshots hidden Back navigation and recovers on the next navigation', async () => {
  const f = navigationVisibilityFixture({ rect: { width: 100, height: 48, top: -80, bottom: -32 } });
  const back = f.prepare('/about');
  Object.defineProperty(f.header, 'getBoundingClientRect', { value: () => ({ width: 100, height: 48, top: 10, bottom: 58 }), configurable: true });
  await back.loader();
  expect(f.starts.map(({ animateTitle }) => animateTitle)).toEqual([false, false]);
  expect(f.starts.at(-1)?.animateTitle).toBe(false);
  f.prepare('/about', 'About');
  expect(f.starts.at(-1)?.animateTitle).toBe(true);
});

const docsHtml = (name: string) => `<head><title>${name}</title><meta name="astro-view-transitions-enabled" content="true"></head><body><div id="transition-overlay" hidden style="opacity:0"></div><div id="site-wrapper"><div data-page-shell data-documentation-page><aside><a href="/${name}">${name}</a></aside><main id="main-content">${name}</main><nav aria-label="On this page">${name}</nav></div></div></body>`;

function docsNavigationFixture(outgoing = docsHtml('Getting started')) {
  const win = fixture(); const doc = win.document;
  doc.write(outgoing);
  doc.head.insertAdjacentHTML('beforeend', '<meta name="astro-view-transitions-enabled" content="true">');
  const covers: number[] = [], reveals: boolean[] = [], cancels: boolean[] = [], titles: string[] = [];
  for (const type of ['header:navigation-start', 'header:navigation-commit']) doc.addEventListener(type, () => titles.push(type));
  const hooks = { cover: () => { covers.push(1); return Promise.resolve(); }, reveal: (skip: boolean) => reveals.push(skip), cancel: (skip: boolean) => cancels.push(skip), beforeSwap() {} };
  installNavigation(doc, win, hooks, {
    swapFunctions: { deselectScripts() {}, swapRootAttributes() {}, swapHeadElements(incoming: Document) { doc.head.innerHTML = incoming.head.innerHTML; } },
  });
  const prepare = (markup: string, loader = async () => {}) => {
    const incoming = new win.DOMParser().parseFromString(markup, 'text/html');
    const controller = new AbortController();
    const preparation = new win.Event('astro:before-preparation', { cancelable: true }) as any;
    Object.assign(preparation, { to: new URL('https://vcd.test/next'), newDocument: incoming, signal: controller.signal, loader });
    doc.dispatchEvent(preparation);
    return { preparation, controller, swap() {
      const event = new win.Event('astro:before-swap') as any;
      Object.assign(event, { from: new URL('https://vcd.test/previous'), to: preparation.to, newDocument: incoming, viewTransition: { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition() {} } });
      doc.dispatchEvent(event); event.swap(); doc.dispatchEvent(new win.Event('astro:page-load'));
    } };
  };
  return { win, doc, covers, reveals, cancels, titles, prepare };
}

test('docs swap without a cover, retain shell and hidden overlay, and replace head, main and sidebar', async () => {
  const f = docsNavigationFixture();
  const root = f.doc.getElementById('site-wrapper');
  const overlay = f.doc.getElementById('transition-overlay');
  const oldMain = f.doc.getElementById('main-content');
  let mounts = 0, unmounts = 0;
  onPageLoad(() => { mounts++; return () => { unmounts++; }; });
  for (const title of ['API', 'Styling', 'Getting started']) {
    const nav = f.prepare(docsHtml(title));
    expect(f.covers).toEqual([]);
    await nav.preparation.loader(); nav.swap(); await Promise.resolve();
    expect(f.doc.title).toBe(title);
    expect(f.doc.querySelector('aside a')?.textContent).toBe(title);
    expect(f.doc.getElementById('main-content')?.textContent).toBe(title);
    expect(f.doc.getElementById('site-wrapper')).toBe(root);
    expect(f.doc.getElementById('transition-overlay')).toBe(overlay);
    expect(overlay?.hasAttribute('hidden')).toBe(true);
    expect(overlay?.style.opacity).toBe('0');
  }
  expect(oldMain?.isConnected).toBe(false);
  expect(f.reveals).toEqual([true, true, true]);
  expect(f.titles).toEqual([]);
  expect(mounts).toBe(4); expect(unmounts).toBe(3);
});

test('docs leaving for a standard page defer the cover until the destination is known', async () => {
  const f = docsNavigationFixture();
  const nav = f.prepare(html('About'));
  expect(f.covers).toEqual([]);
  await nav.preparation.loader(); expect(f.covers).toEqual([1]);
  nav.swap(); await Promise.resolve();
  expect(f.reveals).toEqual([false]);
  expect(f.doc.querySelector('.site-header-slot')).toBeTruthy();
});

test('unannotated links from standard pages entering docs cover after loading and remove the old header', async () => {
  const f = docsNavigationFixture(html('About'));
  const nav = f.prepare(docsHtml('API'));
  expect(f.covers).toEqual([]);
  await nav.preparation.loader();
  expect(f.covers).toEqual([1]);
  nav.swap(); await Promise.resolve();
  expect(f.reveals).toEqual([false]);
  expect(f.doc.querySelector('.site-header-slot')).toBeNull();
});

test('headerless non-doc pages remain unsupported and leaving docs covers their fallback', async () => {
  const f = docsNavigationFixture();
  const markup = docsHtml('Unsupported').replace('data-documentation-page', '');
  const nav = f.prepare(markup);
  await nav.preparation.loader();
  expect(nav.preparation.defaultPrevented).toBe(true);
  expect(f.covers).toEqual([1]);
  expect(persistentPageParts(nav.preparation.newDocument)).toBeNull();
});

test('failed or aborted docs loading cancels without covering and a later navigation still works', async () => {
  const f = docsNavigationFixture();
  const failed = f.prepare(docsHtml('API'), async () => { throw new Error('Fetch failed'); });
  await failed.preparation.loader();
  expect(f.cancels).toEqual([true]); expect(f.covers).toEqual([]);
  const aborted = f.prepare(docsHtml('API'));
  aborted.controller.abort(); await Promise.resolve();
  expect(f.cancels).toEqual([true, true]);
  const next = f.prepare(docsHtml('Styling'));
  await next.preparation.loader(); next.swap(); await Promise.resolve();
  expect(f.reveals).toEqual([true]);
});

test('abort after a deferred outgoing cover uses normal recovery', async () => {
  const f = docsNavigationFixture(); const nav = f.prepare(html('About'));
  await nav.preparation.loader(); nav.controller.abort(); await Promise.resolve();
  expect(f.covers).toEqual([1]); expect(f.cancels).toEqual([false]);
});

test('silent reveal invalidates old work and opens preview upgrades without raising the veil', () => {
  const source = readFileSync(new URL('../../src/layouts/Layout.astro', import.meta.url), 'utf8');
  const script = new Bun.Transpiler({ loader: 'ts' }).transformSync(source.slice(source.indexOf('      const revealWithoutVeil ='), source.indexOf('      installPersistentNavigation({')) + '\nreturn revealWithoutVeil;');
  const overlay = { style: { animation: '', opacity: '0' }, hidden: true, dataset: { loading: 'true' } };
  let invalidated = 0, bound = 0, opened = 0, completed = 0;
  const reveal = new Function('invalidate', 'overlay', 'bindImagePreviewUpgrade', 'emitTransitionMilestone', 'openImagePreviewUpgrade', 'window', 'Event', script)(() => invalidated++, overlay, () => bound++, () => {}, () => opened++, { dispatchEvent() { completed++; } }, Event);
  reveal();
  expect(overlay.hidden).toBe(true); expect(overlay.style.opacity).toBe('0');
  expect(overlay.dataset.loading).toBeUndefined();
  expect([invalidated, bound, opened, completed]).toEqual([1, 1, 1, 1]);
});


test('headerless non-doc sources cover and fall back before entering a supported docs shell', async () => {
  const f = docsNavigationFixture(docsHtml('Hero').replace('data-documentation-page', ''));
  const nav = f.prepare(docsHtml('API'));
  expect(f.covers).toEqual([]);
  await nav.preparation.loader();
  expect(nav.preparation.defaultPrevented).toBe(true);
  expect(f.doc.getElementById('main-content')?.textContent).toBe('Hero');
  expect(f.reveals).toEqual([]);
  f.doc.body.innerHTML = new f.win.DOMParser().parseFromString(docsHtml('API'), 'text/html').body.innerHTML;
  const next = f.prepare(docsHtml('Styling'));
  await next.preparation.loader();
  expect(next.preparation.defaultPrevented).toBe(false);
  next.swap(); await Promise.resolve();
  expect(f.doc.getElementById('main-content')?.textContent).toBe('Styling');
  expect(f.covers).toEqual([1]);
  expect(f.reveals).toEqual([true]);
});

const persistentDocsHtml = (product: string, links: Array<{ href: string; label: string; current?: boolean }>, mainText: string) => `<head><title>${mainText}</title><meta name="astro-view-transitions-enabled" content="true"></head><body><div id="transition-overlay" hidden style="opacity:0"></div><div id="site-wrapper"><div data-page-shell data-documentation-page><header class="documentation-mobile-header">${product}</header><aside class="documentation-sidebar"><p class="documentation-brand"><a href="/">${product}</a></p><div class="documentation-navigation"><nav aria-label="Documentation"><ul>${links.map(({ href, label, current }) => `<li><a href="${href}"${current ? ' aria-current="page"' : ''}>${label}</a></li>`).join('')}</ul></nav></div></aside><dialog id="documentation-drawer">${mainText}</dialog><main id="main-content">${mainText}</main></div></div></body>`;

test('same-docs navigation keeps documentation-sidebar continuously attached, preserves scrollTop, and syncs aria-current', async () => {
  const stylesLinks = (active: string) => [
    { href: '/styles', label: 'Overview', current: active === '/styles' },
    { href: '/styles/colour', label: 'Colour', current: active === '/styles/colour' },
    { href: '/styles/component-button', label: 'Button', current: active === '/styles/component-button' },
  ];
  const f = docsNavigationFixture(persistentDocsHtml('VCD', stylesLinks('/styles/colour'), 'Colour'));
  const sidebar = f.doc.querySelector<HTMLElement>('.documentation-sidebar')!;
  const colourLink = sidebar.querySelector<HTMLAnchorElement>('a[href="/styles/colour"]')!;
  const buttonLink = sidebar.querySelector<HTMLAnchorElement>('a[href="/styles/component-button"]')!;
  sidebar.scrollTop = 240;
  const observer = new f.win.MutationObserver(() => {});
  observer.observe(f.doc.documentElement, { subtree: true, childList: true });
  const nav = f.prepare(persistentDocsHtml('VCD', stylesLinks('/styles/component-button'), 'Button'));
  await nav.preparation.loader();
  nav.swap();
  await Promise.resolve();
  const removed = observer.takeRecords().flatMap((record) => [...record.removedNodes]);
  observer.disconnect();
  expect(f.doc.querySelector('.documentation-sidebar')).toBe(sidebar);
  expect(sidebar.isConnected).toBe(true);
  expect(removed.includes(sidebar as any)).toBe(false);
  expect(sidebar.scrollTop).toBe(240);
  expect(colourLink.hasAttribute('aria-current')).toBe(false);
  expect(buttonLink.getAttribute('aria-current')).toBe('page');
  expect(f.doc.getElementById('main-content')?.textContent).toBe('Button');
  expect(f.doc.getElementById('documentation-drawer')?.textContent).toBe('Button');
});

test('navigating between different documentation sidebars replaces documentation-sidebar', async () => {
  const vcdLinks = [{ href: '/styles', label: 'Overview', current: true }];
  const sabiLinks = [{ href: '/sabi/getting-started', label: 'Getting started', current: true }];
  const f = docsNavigationFixture(persistentDocsHtml('VCD', vcdLinks, 'Design System'));
  const oldSidebar = f.doc.querySelector<HTMLElement>('.documentation-sidebar')!;
  const nav = f.prepare(persistentDocsHtml('Sabi', sabiLinks, 'Getting started'));
  await nav.preparation.loader();
  nav.swap();
  await Promise.resolve();
  const nextSidebar = f.doc.querySelector<HTMLElement>('.documentation-sidebar')!;
  expect(nextSidebar).not.toBe(oldSidebar);
  expect(oldSidebar.isConnected).toBe(false);
  expect(nextSidebar.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/sabi/getting-started');
});

function sitePageNavigation(motion: boolean) {
  const win = fixture(); const doc = win.document;
  doc.head.innerHTML = '<meta name="astro-view-transitions-enabled" content="true">';
  doc.body.innerHTML = '<div id="site-wrapper"><div data-page-shell data-site-page="home"><div class="site-header-slot"><header class="site-header"></header></div><main id="main-content">Home</main></div></div><div id="transition-overlay"></div>';
  (doc as any).startViewTransition = () => {};
  const incoming = new win.DOMParser().parseFromString(html('About').replace('<div data-page-shell class="About"', '<div data-page-shell data-site-page="writeup" class="About"').replace('<body>', '<head><meta name="astro-view-transitions-enabled" content="true"></head><body>'), 'text/html');
  const log: string[] = [];
  const hooks = { cover: () => { log.push('cover'); return Promise.resolve(); }, reveal: (skip: boolean) => log.push(`reveal:${skip}`), cancel: (skip: boolean) => log.push(`cancel:${skip}`), beforeSwap() {} };
  installNavigation(doc, win, hooks, { siteMotionEnabled: () => motion, prepareSiteTransition: async () => { log.push('prepare'); return { arrive() {}, finish() {} }; } });
  const preparation = new win.Event('astro:before-preparation', { cancelable: true }) as any;
  const controller = new AbortController();
  Object.assign(preparation, { to: new URL('https://vcd.test/about'), newDocument: incoming, signal: controller.signal, loader: async () => { log.push('load'); } });
  doc.dispatchEvent(preparation);
  const snapshot = [...log];
  const swap = async () => {
    await preparation.loader();
    const event = new win.Event('astro:before-swap') as any;
    Object.assign(event, { from: new URL('https://vcd.test/'), to: preparation.to, newDocument: incoming, viewTransition: { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition: () => log.push('skip') } });
    doc.dispatchEvent(event); event.swap(); doc.dispatchEvent(new win.Event('astro:page-load'));
    await Promise.resolve();
  };
  return { doc, log, snapshot, preparation, controller, swap };
}

test('narrow site navigation covers on the tap, skips the view transition and reveals after the swap', async () => {
  const f = sitePageNavigation(false);
  expect(f.snapshot).toEqual(['cover']);
  expect(f.doc.documentElement.hasAttribute('data-site-veil')).toBe(true);
  await f.swap();
  expect(f.log).toEqual(['cover', 'load', 'skip', 'reveal:false']);
  expect(f.doc.documentElement.hasAttribute('data-site-veil')).toBe(true);
  expect(f.doc.getElementById('main-content')?.textContent).toBe('About');
});

test('narrow site navigation aborted before the swap reveals the veil and clears its attribute', async () => {
  const f = sitePageNavigation(false);
  f.controller.abort();
  await new Promise((resolve) => setTimeout(resolve));
  expect(f.log).toEqual(['cover', 'cancel:false']);
  expect(f.doc.documentElement.hasAttribute('data-site-veil')).toBe(false);
});

test('desktop site navigation keeps the pinned view-transition flow without a cover', async () => {
  const f = sitePageNavigation(true);
  expect(f.snapshot).toEqual([]);
  expect(f.doc.documentElement.hasAttribute('data-site-veil')).toBe(false);
  await f.swap();
  expect(f.log).toEqual(['load', 'prepare', 'reveal:true']);
});

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { persistentPageParts, sitePageKind, supportsPersistentPage, swapPageContent } from '../../src/lib/persistentPageSwap';
import railReveal from '../../src/lib/railReveal.json';
import { getRailTiming, playRailLines, setRailDuration, setRailStagger } from '../../src/scripts/railLines';
import { prepareSiteTransition, siteMotionEnabled } from '../../src/scripts/siteTransitions';

const savedTiming = getRailTiming();
beforeEach(() => { setRailStagger(35); setRailDuration(400); });
const windows: Window[] = [];
const globals = ['window', 'document', 'history', 'Element', 'Node', 'HTMLElement', 'Event', 'CustomEvent', 'getComputedStyle', 'requestAnimationFrame', 'NodeFilter'];
let originals: Map<string, PropertyDescriptor | undefined>;
let media: Record<string, boolean>;
let animations: any[];

function fixture(markup: string) {
  originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const win = new Window({ url: 'https://vcd.test/', width: 1440, height: 900 }); windows.push(win);
  for (const key of globals) {
    const value = key === 'window' ? win : (win as any)[key];
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: typeof value === 'function' && !value.prototype ? value.bind(win) : value });
  }
  media = { '(min-width: 56em)': true, '(prefers-reduced-motion: reduce)': false };
  win.matchMedia = ((query: string) => ({ matches: media[query] })) as any;
  win.HTMLElement.prototype.getClientRects = function () { return this.hasAttribute('hidden') ? [] : [{}]; } as any;
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const top = Number(this.getAttribute('data-top') ?? 0);
    const height = Number(this.getAttribute('data-h') ?? 100);
    return { top, bottom: top + height, left: 0, right: 100, width: 100, height };
  } as any;
  animations = [];
  win.HTMLElement.prototype.animate = function (keyframes: unknown, options: any) {
    const animation: any = { element: this, keyframes, options, cancelled: false, cancel() { animation.cancelled = true; animation.end(); } };
    animation.finished = new Promise((resolve) => { animation.end = resolve; });
    animations.push(animation);
    return animation;
  } as any;
  win.document.createRange = (() => {
    const range: any = { setStart(node: any, offset: number) { range.node = node; range.offset = offset; }, setEnd() {},
      getClientRects() {
        const top = Number(range.node.parentElement.closest('[data-top]').getAttribute('data-top')) + Math.floor(range.offset / 11) * 20;
        return [{ top, bottom: top + 18, height: 18, left: 0, right: 8, width: 8 }];
      } };
    return range;
  }) as any;
  win.HTMLImageElement.prototype.decode = () => Promise.resolve();
  win.document.write(markup);
  return win;
}

afterEach(async () => {
  await Promise.all(windows.splice(0).map((win) => win.happyDOM.close()));
  for (const [key, descriptor] of originals ?? []) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

const page = (kind: string, body: string) => `<head><meta name="astro-view-transitions-enabled" content="true"></head><body><div id="transition-overlay"></div><div id="site-wrapper"><div data-page-shell data-site-page="${kind}" class="site-shell">${body}</div></div></body>`;
const masthead = '<div class="site-masthead" data-site-masthead>Vicente Cruz</div>';
const home = (active = 'tapico') => page('home', `${masthead}<div data-site-rail-body><main id="main-content"><ul>
  <li data-site-row="tapico"><a href="/tapico"><span data-site-row-title>Tapico</span></a></li>
  <li data-site-row="building-sabi"><a href="/building-sabi"><span data-site-row-title>Building Sabi</span></a></li>
</ul></main></div><div data-site-stage><div data-stage-slide="tapico" data-stage-kind="cover" ${active === 'tapico' ? 'data-active' : ''}><img src="/tapico.webp" loading="lazy"></div><div data-stage-slide="knife" data-stage-kind="cover" ${active === 'knife' ? 'data-active' : ''}></div><div data-stage-slide="building-sabi" data-stage-kind="specimen"></div></div>`);
const caseStudy = (heroTop = 0) => page('case-study', `${masthead}<div data-site-rail-body><p data-site-title>Tapico</p></div><div data-site-content><h1 data-site-title hidden>Tapico</h1><main id="main-content"><div class="project-image" data-top="${heroTop}"><div class="project-crop-clip"><img src="/hero.webp" loading="lazy"></div></div><div class="project-block"><div class="project-crop-clip"></div></div></main></div>`);
const writeup = page('writeup', '<aside data-site-aside><a href="/">Index</a></aside><article data-site-content><main id="main-content"><div class="project-block" data-site-title><h1>Building Sabi</h1><p>11/26</p></div><p>With <em>emphasis</em> and <code>code</code>.</p></main></article>');

const parse = (win: Window, markup: string) => new win.DOMParser().parseFromString(markup, 'text/html') as unknown as Document;
const names = (doc: any) => Object.fromEntries([...doc.querySelectorAll('[style]')]
  .filter((element: any) => element.style.getPropertyValue('view-transition-name'))
  .map((element: any) => [element.style.getPropertyValue('view-transition-name'), element]));
const navigation = (win: Window, from: string, to: string, incoming: Document, extra: Record<string, unknown> = {}) => ({
  from: new URL(from, 'https://vcd.test'), to: new URL(to, 'https://vcd.test'), newDocument: incoming,
  direction: 'forward', navigationType: 'push', signal: new AbortController().signal, ...extra,
}) as any;
const swap = (win: Window, incoming: Document) => swapPageContent(win.document as any, incoming);

const railPage = (win: Window, body: string, scroll = 'data-top="0" data-h="400"') => parse(win, page('case-study', `${masthead}<div data-site-rail-body><div class="project-rail__scroll" ${scroll}><p data-site-title>Tapico</p>${body}</div></div><div data-site-content><main id="main-content"><div class="project-image"><img src="/h.webp"></div></main></div>`));
const lines = (doc: any) => [...doc.querySelectorAll('.site-rail-line')];
const arrive = async (win: Window, incoming: Document) => {
  const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
  swap(win, incoming); transition.arrive();
  return transition;
};

test('home to case study hides rail detail text during capture, staggers each wrapped line from arrive offset by the title settle, and not again on finish', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const markup = '<p class="project-rail__description" data-top="0">aaaaaaaaaa bbbbbbbbbb cccccccccc</p>';
  const transition = await arrive(win, railPage(win, markup));
  expect(Object.keys(names(doc)).some((n) => n.startsWith('site-rail-item'))).toBe(false);
  expect(doc.documentElement.hasAttribute('data-site-rail-lines')).toBe(false);
  const count = animations.length;
  transition.finish();
  expect(animations.length).toBe(count);
  expect(lines(doc).map((l: any) => l.textContent)).toEqual(['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc']);
  expect(doc.querySelector('.project-rail__description').textContent).toBe('aaaaaaaaaa bbbbbbbbbb cccccccccc');
  expect(animations.map((a) => a.options.delay)).toEqual([200, 235, 270]);
  expect(animations.every((a) => a.options.duration === 400 && a.options.fill === 'backwards')).toBe(true);
  expect(animations[0].keyframes).toEqual([{ opacity: 0, filter: 'blur(4px)', translate: '0 8px' }, { opacity: 1, filter: 'blur(0px)', translate: '0 0' }]);
  animations.forEach((a) => a.end()); await Promise.resolve(); await Promise.resolve();
  expect(lines(doc).length).toBe(0);
  expect(doc.querySelector('.project-rail__description').innerHTML).toBe('aaaaaaaaaa bbbbbbbbbb cccccccccc');
  expect(doc.querySelectorAll('[style]').length).toBe(0);
});

test('the rail reveal flags <html> while it runs and signals its end on finish, on cancel and with nothing to animate', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const markup = '<p class="project-rail__description" data-top="0">aaaaaaaaaa bbbbbbbbbb</p>';
  let ended = 0; doc.addEventListener('site:rail-reveal-end', () => { ended++; });
  const attr = () => doc.documentElement.hasAttribute('data-rail-revealing');
  doc.body.innerHTML = `<div data-site-rail-body>${markup}</div>`;
  playRailLines();
  expect(attr()).toBe(true); expect(ended).toBe(0);
  animations.forEach((a) => a.end()); await Promise.resolve(); await Promise.resolve();
  expect(attr()).toBe(false); expect(ended).toBe(1);
  const cancel = playRailLines();
  expect(attr()).toBe(true);
  cancel(); cancel();
  expect(attr()).toBe(false); expect(ended).toBe(2);
  doc.body.innerHTML = '';
  playRailLines();
  expect(attr()).toBe(false); expect(ended).toBe(3);
});

test('rail lines group inline text on one visual line, skip clipped lines, and keep rich markup and listeners', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const rows = '<ul class="site-outline__list"><a class="site-outline__link" data-top="20" href="#a">One <em>two</em> three</a><a class="site-outline__link" data-top="420" href="#b">Clipped</a></ul><dl class="project-rail__details"><div class="project-rail__detail"><dt data-top="40">Role</dt><dd data-top="40">Design</dd></div></dl>';
  const incoming = railPage(win, `<section class="project-divider"><hr data-top="10" data-h="1"></section><nav class="project-rail__outline">${rows}</nav>`);
  await arrive(win, incoming);
  const link = doc.querySelector('a[href="#a"]'); let clicks = 0; link.addEventListener('click', () => clicks++);
  expect(lines(doc).map((l: any) => l.textContent)).toEqual(['One', 'two', 'three', 'Role', 'Design']);
  const delay = (selector: string) => animations.filter((a) => a.element.matches(selector)).map((a) => a.options.delay);
  expect(delay('.project-divider > hr')).toEqual([200]);
  expect(delay('.site-outline__list')).toEqual([235]);
  expect(delay('a[href="#a"] .site-rail-line')).toEqual([235, 235, 235]);
  expect(delay('dt .site-rail-line')).toEqual([270]);
  expect(delay('dd .site-rail-line')).toEqual([270]);
  expect(delay('.project-rail__detail')).toEqual([270]);
  expect(animations.find((a) => a.element.matches('.site-outline__list')).keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  expect(animations.find((a) => a.element.matches('.site-outline__list')).options.pseudoElement).toBe('::before');
  expect(animations.find((a) => a.element.matches('.project-rail__detail')).keyframes).toEqual([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }]);
  expect(animations.find((a) => a.element.matches('.project-rail__detail')).options.pseudoElement).toBe('::after');
  expect(JSON.stringify(animations.map((a) => a.keyframes))).not.toMatch(/[Bb]order/);
  expect(doc.querySelector('.project-divider > hr').style.willChange).toBe('opacity, translate');
  expect(animations.find((a) => a.element.matches('.project-divider > hr')).keyframes).toEqual([{ opacity: 0, translate: '0 8px' }, { opacity: 1, translate: '0 0' }]);
  expect(doc.querySelector('a[href="#b"]').querySelector('.site-rail-line')).toBeNull();
  expect(doc.querySelector('a[href="#a"]')).toBe(link);
  link.click(); expect(clicks).toBe(1);
  expect(doc.querySelector('p[data-site-title]').querySelector('.site-rail-line')).toBeNull();
  animations.forEach((a) => a.end()); await Promise.resolve(); await Promise.resolve();
  expect(doc.querySelector('.project-divider > hr').style.willChange).toBe('');
  expect(link.innerHTML).toBe('One <em>two</em> three');
  expect(link.querySelector('em').textContent).toBe('two');
});

test('rail rows stagger one beat per visual line with no cap, and a wrapped dd border follows its last line', async () => {
  const win = fixture(home());
  const links = [1, 2, 3, 4, 5, 6].map((n) => `<a class="site-outline__link" data-top="${200 + n * 20}" href="#l${n}">L${n}</a>`).join('');
  const body = '<dl class="project-rail__details"><div class="project-rail__detail"><dt data-top="0">Role</dt><dd data-top="0">aaaaaaaaaa bbbbbbbbbb</dd></div></dl>'
    + `<nav class="project-rail__outline"><ul class="site-outline__list">${links}</ul></nav>`;
  await arrive(win, railPage(win, body));
  const delay = (selector: string) => animations.filter((a) => a.element.matches(selector)).map((a) => a.options.delay);
  expect(delay('dt .site-rail-line')).toEqual([200]);
  expect(delay('dd .site-rail-line')).toEqual([200, 235]);
  expect(delay('.project-rail__detail')).toEqual([235]);
  expect(delay('.site-outline__list')).toEqual([270]);
  expect([1, 2, 3, 4, 5, 6].map((n) => delay(`a[href="#l${n}"] .site-rail-line`)[0])).toEqual([270, 305, 340, 375, 410, 445]);
});

test('rail timing defaults to the saved railReveal.json values', () => {
  expect(savedTiming).toEqual({ stagger: railReveal.stagger, duration: railReveal.duration });
});

test('setRailStagger changes the per-row delay', async () => {
  const win = fixture(home());
  const markup = '<p class="project-rail__description" data-top="0">aaaaaaaaaa bbbbbbbbbb cccccccccc</p>';
  setRailStagger(80);
  await arrive(win, railPage(win, markup));
  expect(animations.map((a) => a.options.delay)).toEqual([200, 280, 360]);
});

test('setRailDuration overrides the saved duration', async () => {
  const win = fixture(home());
  setRailDuration(700);
  await arrive(win, railPage(win, '<p class="project-rail__description" data-top="0">aaaaaaaaaa</p>'));
  expect(getRailTiming().duration).toBe(700);
  expect(animations.map((a) => a.options.duration)).toContain(700);
});

test('rail text is visible again when a newer navigation starts, on resize, and on cancellation', async () => {
  const markup = '<p class="project-rail__description" data-top="0">aaaaaaaaaa bbbbbbbbbb</p>';
  let win = fixture(home()); let doc = win.document as any;
  await arrive(win, railPage(win, markup));
  await prepareSiteTransition(navigation(win, '/', '/tapico', railPage(win, markup)));
  expect(doc.documentElement.hasAttribute('data-site-rail-lines')).toBe(false);
  expect(lines(doc).length).toBe(0);

  win = fixture(home()); doc = win.document as any;
  await arrive(win, railPage(win, markup));
  expect(lines(doc).length).toBe(2);
  win.dispatchEvent(new win.Event('resize'));
  expect(lines(doc).length).toBe(0);
  expect(animations.every((a) => a.cancelled)).toBe(true);
  expect(doc.querySelector('.project-rail__description').textContent).toBe('aaaaaaaaaa bbbbbbbbbb');
});

test('rail lines only run for the forward pinned home to case study navigation', async () => {
  const markup = '<p class="project-rail__description" data-top="0">aaaaaaaaaa bbbbbbbbbb</p>';
  let win = fixture(caseStudy()); let incoming = railPage(win, markup);
  let transition = await prepareSiteTransition(navigation(win, '/a', '/b', incoming));
  swap(win, incoming); transition.arrive();
  expect(win.document.documentElement.hasAttribute('data-site-rail-lines')).toBe(false);
  win = fixture(home()); media['(prefers-reduced-motion: reduce)'] = true; incoming = railPage(win, markup);
  transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
  swap(win, incoming); transition.arrive();
  expect(win.document.documentElement.hasAttribute('data-site-rail-lines')).toBe(false);
});

test('rail line fragments keep layout for Safari and no rail-lines hiding attribute remains', () => {
  const css = readFileSync('src/styles/site-transitions.css', 'utf8');
  expect(css).not.toContain('data-site-rail-lines');
  expect(css).not.toContain('site-rail-bucket');
  expect(css).toMatch(/\.site-rail-line\s*\{\s*display:\s*inline-block;\s*white-space:\s*nowrap;/);
});

test('home to case study pins the masthead and morphs the clicked title and the shown stage image', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const incoming = parse(win, caseStudy());
  const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
  expect(doc.documentElement.dataset.siteTransition).toBe('pinned');
  expect(doc.documentElement.hasAttribute('data-site-direction')).toBe(false);
  const outgoing = names(doc);
  expect(Object.keys(outgoing).sort()).toEqual(['site-masthead', 'site-media', 'site-rail', 'site-title']);
  expect(outgoing['site-title'].textContent).toBe('Tapico');
  expect(outgoing['site-media'].hasAttribute('data-site-stage')).toBe(true);
  expect(incoming.querySelector('.project-image img')?.getAttribute('loading')).toBe('eager');
  swap(win, incoming);
  transition.arrive();
  const arrived = names(doc);
  expect(Object.keys(arrived).sort()).toEqual(['site-masthead', 'site-media', 'site-rail', 'site-title']);
  expect(arrived['site-title'].tagName).toBe('P');
  expect(arrived['site-media'].classList.contains('project-image')).toBe(true);
  expect(Object.values(outgoing).some((element: any) => element.hasAttribute('style'))).toBe(false);
  transition.finish();
  expect(names(doc)).toEqual({});
  expect(doc.querySelectorAll('[style]').length).toBe(0);
  expect(doc.documentElement.hasAttribute('data-site-transition')).toBe(false);
});

test('the stage morph needs the stage to show the project and the hero to be on screen', async () => {
  const other = fixture(home('knife'));
  await prepareSiteTransition(navigation(other, '/', '/tapico', parse(other, caseStudy())));
  expect(Object.keys(names(other.document)).sort()).toEqual(['site-masthead', 'site-rail', 'site-title']);

  const scrolled = fixture(caseStudy(-400));
  const back = await prepareSiteTransition(navigation(scrolled, '/tapico', '/', parse(scrolled, home())));
  expect(scrolled.document.documentElement.dataset.siteDirection).toBe('back');
  expect(Object.keys(names(scrolled.document)).sort()).toEqual(['site-masthead', 'site-rail', 'site-title']);
  back.finish();

  const restored = fixture(home());
  restored.history.replaceState({ index: 1, scrollX: 0, scrollY: 640 }, '');
  await prepareSiteTransition(navigation(restored, '/', '/tapico', parse(restored, caseStudy()), { navigationType: 'traverse' }));
  expect(Object.keys(names(restored.document)).sort()).toEqual(['site-masthead', 'site-rail', 'site-title']);
});

test('case study back to home morphs the visible hero into the stage and the title into its row', async () => {
  const win = fixture(caseStudy()); const doc = win.document as any;
  const incoming = parse(win, home('knife'));
  const transition = await prepareSiteTransition(navigation(win, '/tapico/', '/', incoming, { direction: 'back', navigationType: 'traverse' }));
  expect(doc.documentElement.dataset.siteDirection).toBe('back');
  expect(names(doc)['site-title'].tagName).toBe('P');
  expect(names(doc)['site-media'].classList.contains('project-image')).toBe(true);
  swap(win, incoming);
  transition.arrive();
  expect(names(doc)['site-title'].textContent).toBe('Tapico');
  expect(names(doc)['site-media'].hasAttribute('data-site-stage')).toBe(true);
  expect(doc.documentElement.dataset.siteTransition).toBe('pinned');
});

test('returning home shows the project being left on the incoming stage before the swap', async () => {
  const win = fixture(caseStudy());
  const incoming = parse(win, home('knife'));
  await prepareSiteTransition(navigation(win, '/tapico', '/', incoming, { direction: 'back' }));
  expect([...incoming.querySelectorAll('[data-stage-slide][data-active]')].map((slide: any) => slide.dataset.stageSlide)).toEqual(['tapico']);

  const unlisted = parse(win, home('knife'));
  await prepareSiteTransition(navigation(win, '/elsewhere', '/', unlisted));
  expect([...unlisted.querySelectorAll('[data-stage-slide][data-active]')].map((slide: any) => slide.dataset.stageSlide)).toEqual(['knife']);
});

test('returning home sets the showing slide ratio on the incoming stage columns', async () => {
  const win = fixture(caseStudy());
  const ratio = JSON.stringify({ desktop: '1:1', tablet: '3:2', mobile: '9:16' });
  const incoming = parse(win, home('knife').replace('<div data-site-stage>', '<div class="home-columns" style="--home-stage-ratio-desktop: 4 / 3"><div data-site-stage>').replace('data-stage-slide="knife"', `data-stage-slide="knife" data-stage-ratio='${ratio}'`).replace(/$/, '</div>'));
  await prepareSiteTransition(navigation(win, '/knife/', '/', incoming, { direction: 'back', navigationType: 'traverse' }));
  const columns = incoming.querySelector('.home-columns') as HTMLElement;
  expect(columns.style.getPropertyValue('--home-stage-ratio-desktop')).toBe('1 / 1');
  expect(columns.style.getPropertyValue('--home-stage-ratio-num-tablet')).toBe('1.5');
  expect(columns.style.getPropertyValue('--home-stage-ratio-mobile')).toBe('9 / 16');
});

test('project to project keeps the masthead pinned without a title or media morph', async () => {
  const win = fixture(caseStudy());
  const incoming = parse(win, caseStudy());
  const transition = await prepareSiteTransition(navigation(win, '/tapico', '/knife', incoming));
  expect(Object.keys(names(win.document)).sort()).toEqual(['site-masthead', 'site-rail']);
  swap(win, incoming);
  transition.arrive();
  expect(Object.keys(names(win.document)).sort()).toEqual(['site-masthead', 'site-rail']);
});

test('home and write-up share the masthead group and fade everything else in place', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const incoming = parse(win, writeup);
  const transition = await prepareSiteTransition(navigation(win, '/', '/building-sabi', incoming));
  expect(doc.documentElement.dataset.siteTransition).toBe('quiet');
  expect(doc.documentElement.dataset.siteTransitionHome).toBe('old');
  expect(Object.keys(names(doc))).toEqual(['site-masthead']);
  expect(names(doc)['site-masthead'].hasAttribute('data-site-masthead')).toBe(true);
  swap(win, incoming);
  transition.arrive();
  expect(Object.keys(names(doc))).toEqual(['site-masthead']);
  expect(names(doc)['site-masthead'].hasAttribute('data-site-title')).toBe(true);
  expect(doc.documentElement.dataset.siteTransitionHome).toBe('old');
  transition.finish();
  expect(doc.documentElement.hasAttribute('data-site-transition-home')).toBe(false);

  const back = await prepareSiteTransition(navigation(win, '/building-sabi', '/', parse(win, home())));
  expect(doc.documentElement.dataset.siteTransition).toBe('quiet');
  expect(doc.documentElement.dataset.siteDirection).toBe('back');
  expect(doc.documentElement.dataset.siteTransitionHome).toBe('new');
  back.finish();
  expect(doc.documentElement.hasAttribute('data-site-direction')).toBe(false);
  expect(doc.documentElement.hasAttribute('data-site-transition-home')).toBe(false);
});

test('an off-screen outgoing masthead lets the write-up masthead rise in place', async () => {
  const scrolled = (markup: string) => markup.replace(/data-site-(masthead|title)(?=[ >])/, 'data-site-$1 data-top="-400"');
  for (const [source, outgoing] of [['/', home()], ['/tapico', caseStudy()], ['/knife', writeup]] as const) {
    const win = fixture(scrolled(outgoing)); const doc = win.document as any;
    const incoming = parse(win, writeup);
    const transition = await prepareSiteTransition(navigation(win, source, '/building-sabi', incoming));
    expect(doc.documentElement.dataset.siteTransition).toBe('quiet');
    expect(doc.documentElement.hasAttribute('data-site-masthead-enter')).toBe(true);
    expect(names(doc)).toEqual({});
    expect(names(incoming)['site-masthead'].hasAttribute('data-site-title')).toBe(true);
    swap(win, incoming);
    transition.arrive();
    expect(Object.keys(names(doc))).toEqual(['site-masthead']);
    expect(names(doc)['site-masthead'].hasAttribute('data-site-title')).toBe(true);
    expect(doc.documentElement.hasAttribute('data-site-masthead-enter')).toBe(true);
    transition.finish();
    expect(doc.documentElement.hasAttribute('data-site-masthead-enter')).toBe(false);
  }
});

test('an on-screen outgoing masthead keeps the morph', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const transition = await prepareSiteTransition(navigation(win, '/', '/building-sabi', parse(win, writeup)));
  expect(doc.documentElement.hasAttribute('data-site-masthead-enter')).toBe(false);
  expect(names(doc)['site-masthead'].hasAttribute('data-site-masthead')).toBe(true);
  transition.finish();
});

test('enter mode styles only the new masthead image with a rise', () => {
  const css = readFileSync('src/styles/site-transitions.css', 'utf8');
  expect(css).toMatch(/\[data-site-masthead-enter\]::view-transition-group\(site-masthead\)\s*\{\s*animation:\s*none;/);
  expect(css).toMatch(/\[data-site-masthead-enter\]::view-transition-new\(site-masthead\)\s*\{\s*animation:\s*site-rise-in 400ms cubic-bezier\(0\.22, 1, 0\.36, 1\) 120ms both;/);
  expect(css).toMatch(/@keyframes site-rise-in\s*\{\s*from\s*\{\s*opacity:\s*0;\s*translate:\s*0 8px;\s*\}/);
  expect(css).toMatch(/\[data-site-masthead-enter\]::view-transition-image-pair\(site-masthead\)\s*\{\s*animation:\s*site-unblur 400ms/);
});

const kinds: Record<string, (variant: string) => string> = {
  home: (variant) => home(variant === 'other' ? 'knife' : 'tapico').replace(variant === 'unlisted' ? /<li data-site-row="tapico">[\s\S]*?<\/li>/ : /^$/, ''),
  'case study': (variant) => caseStudy(variant === 'scrolled' ? -400 : 0).replace(variant === 'untitled' ? /<p data-site-title>/ : /^$/, '<p data-site-title hidden>'),
  'write-up': (variant) => variant === 'untitled' ? writeup.replace(' data-site-title', '') : writeup,
};
const paths: Record<string, string> = { home: '/', 'case study': '/tapico', 'write-up': '/building-sabi' };

for (const source of Object.keys(kinds)) {
  for (const destination of Object.keys(kinds)) {
    test(`${source} to ${destination} leaves at most one named group without a counterpart`, async () => {
      for (const [sourceVariant, destinationVariant, extra] of [
        ['', '', {}], ['other', 'other', {}], ['unlisted', 'unlisted', {}], ['scrolled', 'scrolled', {}],
        ['untitled', '', {}], ['', 'untitled', {}], ['scrolled', 'untitled', {}],
        ['', '', { direction: 'back', navigationType: 'traverse' }],
      ] as const) {
        const win = fixture(kinds[source](sourceVariant));
        if (extra.navigationType) win.history.replaceState({ index: 1, scrollX: 0, scrollY: 640 }, '');
        const incoming = parse(win, kinds[destination](destinationVariant));
        const transition = await prepareSiteTransition(navigation(win, paths[source], destination === source ? '/elsewhere' : paths[destination], incoming, extra));
        const outgoing = Object.keys(names(win.document));
        swap(win, incoming);
        transition.arrive();
        const arrived = Object.keys(names(win.document));
        expect(arrived.filter((name) => !outgoing.includes(name))).toEqual([]);
        expect(outgoing.filter((name) => !arrived.includes(name)).length).toBeLessThanOrEqual(1);
        if (win.document.documentElement.dataset.siteTransition === 'quiet') expect(new Set([...outgoing, ...arrived])).toEqual(new Set(outgoing.length ? ['site-masthead'] : []));
        transition.finish();
      }
    });
  }
}

test('an off-screen hero still pairs the media when another group could not pair', async () => {
  const win = fixture(home());
  const incoming = parse(win, caseStudy(-400).replace('<p data-site-title>', '<p data-site-title hidden>'));
  const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
  expect(Object.keys(names(win.document)).sort()).toEqual(['site-masthead', 'site-media', 'site-rail', 'site-title']);
  swap(win, incoming);
  transition.arrive();
  expect(Object.keys(names(win.document)).sort()).toEqual(['site-masthead', 'site-media', 'site-rail']);
});

for (const query of ['(min-width: 56em)', '(prefers-reduced-motion: reduce)']) {
  test(`fade without named groups when ${query} flips`, async () => {
    const win = fixture(home());
    media[query] = !media[query];
    const incoming = parse(win, caseStudy());
    const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
    expect(win.document.documentElement.dataset.siteTransition).toBe('fade');
    expect(names(win.document)).toEqual({});
    swap(win, incoming);
    transition.arrive();
    expect(win.document.documentElement.dataset.siteTransition).toBe('fade');
    expect(names(win.document)).toEqual({});
  });
}

test('a newer transition owns the names and flags; the superseded one cannot clear or assign them', async () => {
  const win = fixture(home()); const doc = win.document as any;
  const first = await prepareSiteTransition(navigation(win, '/', '/tapico', parse(win, caseStudy())));
  const second = await prepareSiteTransition(navigation(win, '/', '/building-sabi', parse(win, writeup)));
  expect(doc.documentElement.dataset.siteTransition).toBe('quiet');
  first.finish();
  first.arrive();
  expect(doc.documentElement.dataset.siteTransition).toBe('quiet');
  expect(Object.keys(names(doc))).toEqual(['site-masthead']);
  second.finish();
  expect(names(doc)).toEqual({});
});

test('finish announces the end of the transition once, and only for the newest transition', async () => {
  const win = fixture(home()); const doc = win.document as any;
  let ends = 0;
  doc.addEventListener('site:transition-end', () => { ends++; expect(doc.documentElement.hasAttribute('data-site-transition')).toBe(false); });
  const incoming = parse(win, caseStudy());
  const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
  swap(win, incoming);
  transition.arrive();
  expect(doc.documentElement.dataset.siteTransition).toBe('pinned');
  expect(ends).toBe(0);
  transition.finish();
  transition.finish();
  expect(ends).toBe(1);
  const first = await prepareSiteTransition(navigation(win, '/tapico', '/', parse(win, home())));
  const second = await prepareSiteTransition(navigation(win, '/tapico', '/building-sabi', parse(win, writeup)));
  first.finish();
  expect(ends).toBe(1);
  second.finish();
  expect(ends).toBe(2);
});

test('an aborted navigation assigns nothing', async () => {
  const win = fixture(home());
  const controller = new AbortController();
  controller.abort();
  const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', parse(win, caseStudy()), { signal: controller.signal }));
  expect(names(win.document)).toEqual({});
  expect(win.document.documentElement.hasAttribute('data-site-transition')).toBe(false);
  transition.arrive();
  expect(names(win.document)).toEqual({});
});

test('destination fonts are requested for the styles the incoming page uses', async () => {
  const win = fixture(home());
  const requested: string[] = [];
  Object.defineProperty(win.document, 'fonts', { configurable: true, value: { load: (font: string, sample: string) => { requested.push(`${font}|${sample}`); return Promise.resolve([]); } } });
  win.document.documentElement.style.setProperty('--font-sans', 'Sans');
  win.document.documentElement.style.setProperty('--font-mono', 'Mono');
  await prepareSiteTransition(navigation(win, '/', '/building-sabi', parse(win, writeup)));
  expect(requested.some((entry) => entry.startsWith('1em Sans|'))).toBe(true);
  expect(requested).toContain('italic 1em Sans|emphasis');
  expect(requested).toContain('1em Mono|code');
});

function installNavigation(win: Window, hooks: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  const source = readFileSync(new URL('../../src/scripts/persistentNavigation.ts', import.meta.url), 'utf8');
  const script = new Bun.Transpiler({ loader: 'ts' }).transformSync(source.replace(/^import .*;$/gm, '').replace('export function', 'function'));
  const scope: Record<string, unknown> = {
    document: win.document, sessionStorage: { getItem: () => 'true' }, CustomEvent: win.CustomEvent,
    persistentPageParts, sitePageKind, supportsPersistentPage, swapPageContent,
    swapFunctions: { deselectScripts() {}, swapRootAttributes() {}, swapHeadElements() {} },
    setIntroFoldOffsets() {}, prepareSiteTransition, siteMotionEnabled, hooks, ...overrides,
  };
  new Function(...Object.keys(scope), `${script}; installPersistentNavigation(hooks);`)(...Object.values(scope));
}

function navigationFixture(outgoing: string, options: { viewTransitions?: boolean; overrides?: Record<string, unknown> } = {}) {
  const win = fixture(outgoing); const doc = win.document as any;
  if (options.viewTransitions !== false) doc.startViewTransition = () => {};
  const log: string[] = [];
  const hooks = {
    cover: () => { log.push('cover'); return Promise.resolve(); },
    reveal: (silent: boolean) => log.push(silent ? 'reveal:silent' : 'reveal'),
    cancel: (silent: boolean) => log.push(silent ? 'cancel:silent' : 'cancel'),
    beforeSwap: () => log.push('before-swap'),
    holdFrames: () => log.push('hold-frames'),
  };
  installNavigation(win, hooks, options.overrides);
  const navigate = (from: string, to: string, markup: string, load: (event: any) => void = () => {}) => {
    const incoming = parse(win, markup);
    const controller = new AbortController();
    const preparation = new win.Event('astro:before-preparation', { cancelable: true }) as any;
    Object.assign(preparation, navigation(win, from, to, incoming, { signal: controller.signal, loader: async () => load(preparation) }));
    doc.dispatchEvent(preparation);
    let finish!: () => void;
    const viewTransition = { ready: Promise.resolve(), finished: new Promise<void>((resolve) => { finish = resolve; }), skipTransition: () => log.push('skip') };
    return { preparation, controller, finish, async swap() {
      const event = new win.Event('astro:before-swap') as any;
      Object.assign(event, { from: preparation.from, to: preparation.to, newDocument: incoming, viewTransition });
      doc.dispatchEvent(event); event.swap();
      doc.dispatchEvent(new win.Event('astro:after-swap'));
      doc.dispatchEvent(new win.Event('astro:page-load'));
      await Promise.resolve();
    } };
  };
  return { win, doc, log, navigate };
}

test('unified pages swap inside the view transition with no veil, record the page left and clean up when it finishes', async () => {
  const f = navigationFixture(home());
  f.doc.documentElement.dataset.siteFrom = '/earlier';
  const link = f.doc.querySelector('a[href="/tapico"]');
  link.focus();
  const nav = f.navigate('/', '/tapico', caseStudy());
  expect(f.doc.documentElement.hasAttribute('data-site-from')).toBe(false);
  await nav.preparation.loader();
  expect(nav.preparation.defaultPrevented).toBe(false);
  expect(f.doc.documentElement.dataset.siteTransition).toBe('pinned');
  await nav.swap();
  expect(f.log).toEqual(['before-swap', 'hold-frames']);
  expect(f.doc.documentElement.dataset.siteFrom).toBe('/');
  expect(f.doc.documentElement.dataset.siteTransition).toBe('pinned');
  expect(f.doc.querySelector('[data-page-shell]').dataset.sitePage).toBe('case-study');
  expect(link.isConnected).toBe(false);
  expect(f.doc.activeElement).toBe(f.doc.body);
  expect(Object.keys(names(f.doc)).sort()).toEqual(['site-masthead', 'site-media', 'site-rail', 'site-title']);
  nav.finish();
  await Promise.resolve();
  expect(f.log).toEqual(['before-swap', 'hold-frames', 'reveal:silent']);
  expect(names(f.doc)).toEqual({});
  expect(f.doc.documentElement.hasAttribute('data-site-transition')).toBe(false);
  expect(f.doc.documentElement.dataset.siteFrom).toBe('/');
});

test('browsers without view transitions keep the veil and hold the masthead above it only when both pages have one', async () => {
  const f = navigationFixture(home(), { viewTransitions: false });
  const pinned = f.navigate('/', '/tapico', caseStudy());
  await pinned.preparation.loader();
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(false);
  expect(f.doc.documentElement.hasAttribute('data-site-transition')).toBe(false);
  await pinned.swap();
  expect(f.log).toEqual(['cover', 'skip', 'before-swap', 'reveal']);
  const leaving = f.navigate('/tapico', '/building-sabi', writeup);
  await leaving.preparation.loader();
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
});

test('below the desktop breakpoint a case study hides its rail masthead, so the home masthead goes under the veil', async () => {
  const railCaseStudy = caseStudy().replace(masthead, `<header data-site-masthead-media="(min-width: 56em)">${masthead}</header>`);
  const f = navigationFixture(home(), { viewTransitions: false });
  media['(min-width: 56em)'] = false;
  const nav = f.navigate('/', '/tapico', railCaseStudy);
  await nav.preparation.loader();
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
  media['(min-width: 56em)'] = true;
  const wide = f.navigate('/', '/tapico', railCaseStudy);
  await wide.preparation.loader();
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(false);
});

test('the mobile veil flow drops the masthead under the veil as it starts covering, before the page loads', async () => {
  const f = navigationFixture(home());
  media['(min-width: 56em)'] = false;
  const nav = f.navigate('/', '/tapico', caseStudy(), () => {
    expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
  });
  expect(f.log).toEqual(['cover']);
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
  await nav.preparation.loader();
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
});

test('a superseded unified navigation releases its names and the newest one owns the transition', async () => {
  const f = navigationFixture(home());
  const first = f.navigate('/', '/tapico', caseStudy());
  await first.preparation.loader();
  expect(f.doc.documentElement.dataset.siteTransition).toBe('pinned');
  const second = f.navigate('/', '/building-sabi', writeup);
  first.controller.abort();
  expect(names(f.doc)).toEqual({});
  await second.preparation.loader();
  await Promise.resolve();
  expect(f.doc.documentElement.dataset.siteTransition).toBe('quiet');
  expect(f.log).toEqual([]);
  await second.swap();
  expect(f.log).toEqual(['before-swap', 'hold-frames']);
  second.finish();
  await Promise.resolve();
  expect(f.log).toEqual(['before-swap', 'hold-frames', 'reveal:silent']);
});

test('a navigation superseded after its view transition started keeps its names until that transition ends', async () => {
  const f = navigationFixture(home());
  const first = f.navigate('/', '/tapico', caseStudy());
  await first.preparation.loader();
  await first.swap();
  f.navigate('/tapico', '/', home());
  first.controller.abort();
  await Promise.resolve();
  expect(f.doc.documentElement.dataset.siteTransition).toBe('pinned');
  expect(Object.keys(names(f.doc)).length).toBeGreaterThan(0);
  first.finish();
  await Promise.resolve();
  expect(names(f.doc)).toEqual({});
  expect(f.doc.documentElement.hasAttribute('data-site-transition')).toBe(false);
});

test('an abort with no newer navigation cancels without the veil and releases the transition', async () => {
  const f = navigationFixture(home());
  const nav = f.navigate('/', '/tapico', caseStudy());
  await nav.preparation.loader();
  nav.controller.abort();
  await Promise.resolve();
  expect(f.log).toEqual(['cancel:silent']);
  expect(names(f.doc)).toEqual({});
  expect(f.doc.documentElement.hasAttribute('data-site-transition')).toBe(false);
});

test('unified and documentation pages swap behind the veil with the masthead under it', async () => {
  const docs = '<head><meta name="astro-view-transitions-enabled" content="true"></head><body><div id="transition-overlay"></div><div id="site-wrapper"><div data-page-shell data-documentation-page><main id="main-content">Docs</main></div></div></body>';
  const f = navigationFixture(home());
  const nav = f.navigate('/', '/styles', docs);
  await nav.preparation.loader();
  expect(nav.preparation.defaultPrevented).toBe(false);
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
  await nav.swap();
  expect(f.log).toEqual(['cover', 'skip', 'before-swap', 'reveal']);
  expect(f.doc.documentElement.hasAttribute('data-site-masthead-veiled')).toBe(true);
  const back = f.navigate('/styles', '/', home());
  await back.preparation.loader();
  await back.swap();
  expect(f.log.slice(4)).toEqual(['cover', 'skip', 'before-swap', 'reveal']);
});

test('a redirected fetch is handed to the browser behind the veil so the redirect fragment survives', async () => {
  const f = navigationFixture(home());
  const nav = f.navigate('/', '/about', home(), (event) => { event.to = new URL('https://vcd.test/'); });
  await nav.preparation.loader();
  expect(nav.preparation.defaultPrevented).toBe(true);
  expect(f.log).toEqual(['cover']);
  const slash = f.navigate('/', '/tapico', caseStudy(), (event) => { event.to = new URL('https://vcd.test/tapico/'); });
  await slash.preparation.loader();
  expect(slash.preparation.defaultPrevented).toBe(false);
});

test('pages with unsupported markup fall back to a covered full-document navigation', async () => {
  const f = navigationFixture(home());
  const nav = f.navigate('/', '/tapico', caseStudy().replace('<main', '<template shadowrootmode="open"></template><main'));
  await nav.preparation.loader();
  expect(nav.preparation.defaultPrevented).toBe(true);
  expect(f.log).toEqual(['cover']);
});

test('the visible-transition diagnostic survives the root attribute swap', async () => {
  const f = navigationFixture(home(), { overrides: {
    swapFunctions: { deselectScripts() {}, swapHeadElements() {}, swapRootAttributes() {
      for (const { name } of [...f.doc.documentElement.attributes]) f.doc.documentElement.removeAttribute(name);
    } },
  } });
  f.doc.documentElement.dataset.devTransition = 'visible';
  const nav = f.navigate('/', '/tapico', caseStudy());
  expect(nav.preparation.to.searchParams.get('dev-transition')).toBe('visible');
  await nav.preparation.loader();
  await nav.swap();
  expect(f.doc.documentElement.dataset.devTransition).toBe('visible');
  expect(f.doc.documentElement.dataset.siteTransition).toBe('pinned');
  expect(f.doc.documentElement.dataset.siteFrom).toBe('/');
});

test('unified pages accept any island; other shells keep the editor allow-list', () => {
  const win = fixture(home());
  const unified = parse(win, caseStudy().replace('<main', '<astro-island component-url="/src/components/Unknown.tsx"></astro-island><main'));
  expect(sitePageKind(unified)).toBe('case-study');
  expect(supportsPersistentPage(unified)).toBe(true);
  const docs = parse(win, '<body><div id="transition-overlay"></div><div id="site-wrapper"><div data-page-shell data-documentation-page><astro-island component-url="/src/components/Unknown.tsx"></astro-island></div></div></body>');
  expect(sitePageKind(docs)).toBeUndefined();
  expect(supportsPersistentPage(docs)).toBe(false);
});

test('site-media carries both endpoint frame looks through swap and clears them on finish', async () => {
  const stage = (outline: string, rounded: string) => home().replace('<img src="/tapico.webp"', `<div class="home-stage__media" data-image-outline="${outline}" data-image-rounded="${rounded}"></div><img src="/tapico.webp"`);
  const hero = (outline: string, rounded: string) => caseStudy().replace('class="project-image"', `class="project-image" data-image-outline="${outline}" data-image-rounded="${rounded}"`);
  const win = fixture(stage('true', 'true')); const doc = win.document as any;
  const incoming = parse(win, hero('false', 'false'));
  const transition = await prepareSiteTransition(navigation(win, '/', '/tapico', incoming));
  const root = doc.documentElement;
  expect(root.dataset.siteMediaFrom).toBe('rounded outline');
  expect(root.dataset.siteMediaTo).toBe('plain');
  expect(names(doc)['site-media'].hasAttribute('data-site-media-neutral')).toBe(false);
  swap(win, incoming);
  transition.arrive();
  expect(root.dataset.siteMediaFrom).toBe('rounded outline');
  expect(root.dataset.siteMediaTo).toBe('plain');
  expect(names(doc)['site-media'].hasAttribute('data-site-media-neutral')).toBe(true);
  transition.finish();
  expect(root.hasAttribute('data-site-media-from')).toBe(false);
  expect(root.hasAttribute('data-site-media-to')).toBe(false);
  expect(doc.querySelectorAll('[data-site-media-neutral]').length).toBe(0);
  expect(root.hasAttribute('style')).toBe(false);
});

test('site-media reads a rounded outline-less destination and treats video as outlined', async () => {
  const win = fixture(caseStudy().replace('class="project-image"', 'class="project-image" data-image-outline="false" data-image-rounded="true"')); const doc = win.document as any;
  await prepareSiteTransition(navigation(win, '/tapico/', '/', parse(win, home().replace('<img src="/tapico.webp"', '<div class="home-stage__media" data-image-outline="true" data-image-rounded="false"></div><img src="/tapico.webp"')), { direction: 'back', navigationType: 'traverse' }));
  expect(doc.documentElement.dataset.siteMediaFrom).toBe('rounded');
  expect(doc.documentElement.dataset.siteMediaTo).toBe('outline');
  const clip = fixture(caseStudy().replace('<img src="/hero.webp" loading="lazy">', '<video></video>'));
  await prepareSiteTransition(navigation(clip, '/tapico/', '/', parse(clip, home('knife')), { direction: 'back', navigationType: 'traverse' }));
  expect((clip.document as any).documentElement.dataset.siteMediaFrom).toBe('outline');
});

test('WebKit keeps the media blur on the pair, full length', () => {
  const css = readFileSync('src/styles/site-transitions.css', 'utf8');
  const keyframes = (name: string) => css.match(new RegExp(`@keyframes ${name} \\{[\\s\\S]*?\\n\\}`))![0];
  expect(keyframes('site-media-leave-webkit')).not.toContain('filter');
  expect(keyframes('site-media-enter-webkit')).not.toContain('filter');
  expect(css).toMatch(/html\[data-webkit\]\[data-site-transition='pinned'\]::view-transition-old\(site-media\)\s*\{\s*animation:\s*site-media-leave-webkit/);
  expect(css).toMatch(/html\[data-webkit\]\[data-site-transition='pinned'\]::view-transition-new\(site-media\)\s*\{\s*animation:\s*site-media-enter-webkit/);
  expect(css).toMatch(/html\[data-webkit\]\[data-site-transition='pinned'\]::view-transition-image-pair\(site-media\)\s*\{\s*animation:\s*site-media-frame \d+ms cubic-bezier\([^)]*\) both, site-media-pair-blur 480ms/);
  expect(keyframes('site-media-pair-blur')).toContain('35% { filter: blur(8px)');
  expect(css).toMatch(/\[data-webkit\]\[data-site-transition='pinned'\]\[data-site-direction='back'\]::view-transition-image-pair\(site-media\)\s*\{\s*animation-duration:\s*400ms, 400ms/);
});

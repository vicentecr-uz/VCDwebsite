import { afterEach, test, expect } from 'bun:test';
import { Window } from 'happy-dom';
import { installDom } from './lib/globals';
import { mountHeaderMenus } from '../../src/scripts/headerMenus';
import { mountHeaderWordmark } from '../../src/scripts/headerWordmark';

const restores: Array<() => void> = [];
afterEach(() => { restores.splice(0).reverse().forEach((restore) => restore()); });

let instance = 0;
const chars = (text: string) => [...text].map((char) => `<span class="header-trigger__char">${char}</span>`).join('');

type Animation = { id: string; startTime: number | null; finished: Promise<void>; finish: () => void; cancel: () => void };

async function mountHeader(options: { linkCount?: number; tap?: boolean; pageTitle?: string } = {}) {
  const { linkCount = 2, tap = false, pageTitle } = options;
  const win = new Window({ url: 'https://vcd.test/' });
  const doc = win.document;
  const linksHtml = Array.from({ length: linkCount }, (_, index) => `<a class="header-menu__link">Link ${index + 1}</a>`).join('');
  const brandHtml = pageTitle === undefined ? 'Home' : `<span class="header-trigger__wordmark-stack"><h1 class="header-trigger__wordmark header-trigger__wordmark--page" aria-hidden="false">${chars(pageTitle)}</h1><span class="header-trigger__wordmark header-trigger__wordmark--home" aria-hidden="true">${chars('Home')}</span></span>`;
  const startHtml = `<div class="header-trigger header-trigger--start${pageTitle === 'Home' ? ' header-trigger--home' : ''}" data-header-title-swap="${pageTitle !== 'Home'}"><div class="header-trigger__panel-bg"></div><a href="/" class="header-trigger__brand-link">${brandHtml}</a>${linksHtml}</div>`;
  doc.body.innerHTML = `<div id="transition-overlay" data-vcd-initial-reveal="running"></div>${pageTitle === undefined ? startHtml
    : `<div class="site-header-slot"><header class="site-header">${startHtml}<div class="header-trigger--end"><a class="header-trigger__brand-link" href="/">Logo</a></div></header></div>`}`;
  const start = doc.querySelector('.header-trigger') as unknown as HTMLElement;
  const brand = start.querySelector<HTMLElement>('.header-trigger__brand-link')!;
  const links = [...start.querySelectorAll<HTMLElement>('.header-menu__link')];
  let hovered = false;
  const originalMatches = start.matches.bind(start);
  start.matches = ((selector: string) => selector === ':hover' ? hovered : originalMatches(selector)) as typeof start.matches;
  const timers = new Map<number, { callback: Function; delay: number }>();
  const frames = new Map<number, () => void>();
  let sequence = 0;
  const setTimeout = (callback: Function, delay: number) => { timers.set(++sequence, { callback, delay }); return sequence; };
  const clearTimeout = (id: number) => timers.delete(id);
  const requestAnimationFrame = (callback: () => void) => { frames.set(++sequence, callback); return sequence; };
  const cancelAnimationFrame = (id: number) => frames.delete(id);
  const matchMedia = (query: string) => ({ matches: tap && query.includes('hover: none'), addEventListener() {} });
  Object.assign(win, { setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame, matchMedia });
  const animations: Animation[] = [];
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    return { left: 0, top: 0, width: Math.max(16, (this.textContent?.length ?? 1) * 16), height: 24 } as any;
  };
  win.Range.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 16, height: 24 }) as any;
  win.HTMLElement.prototype.animate = function () {
    let finish!: () => void;
    let reject!: (error: Error) => void;
    const finished = new Promise<void>((resolve, fail) => { finish = resolve; reject = fail; });
    const animation = { id: '', startTime: null, finished, finish, cancel() { reject(new Error('canceled')); } };
    animations.push(animation);
    return animation as any;
  };
  Object.defineProperty(doc, 'timeline', { value: { currentTime: 5000 } });
  const getComputedStyle = (el: HTMLElement) => ({ font: '400 16px sans-serif', fontSize: '16px', lineHeight: '24px', letterSpacing: '0px', fontKerning: 'auto', fontFeatureSettings: 'normal', opacity: el.style.opacity || '1', filter: el.style.filter || 'none', getPropertyValue: () => '' });
  restores.push(installDom(win, { setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame, matchMedia, getComputedStyle }));
  instance += 1;
  await import(`../../src/scripts/headerTitleTransition.js?instance=${instance}`);
  const { headerSlot, isDevEditing } = mountHeaderMenus();
  mountHeaderWordmark(headerSlot, isDevEditing);
  const surfaceStyle = doc.documentElement.style;
  return {
    win, doc, start, brand, links, timers, animations,
    setHovered: (value: boolean) => { hovered = value; },
    surface: () => [Number.parseFloat(surfaceStyle.getPropertyValue('--header-menu-surface-duration')), Number.parseFloat(surfaceStyle.getPropertyValue('--header-menu-surface-delay')), surfaceStyle.getPropertyValue('--header-menu-surface-easing')] as const,
    frame: () => { const pending = [...frames.values()]; frames.clear(); pending.forEach((callback) => callback()); },
  };
}

const menuFixture = (linkCount = 2, tap = false) => mountHeader({ linkCount, tap });

test('menu stays open through navigation and commit, then exits with the incoming reveal', async () => {
  const f = await menuFixture();
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  f.frame();
  expect(f.start.dataset.menuOpen).toBe('true');
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start'));
  f.start.dispatchEvent(new f.win.MouseEvent('mouseleave'));
  expect(f.start.dataset.menuOpen).toBe('true');
  expect(f.links.every((link) => link.style.opacity === '1')).toBe(true);
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-commit'));
  f.start.dispatchEvent(new f.win.MouseEvent('mouseleave'));
  expect(f.start.dataset.menuOpen).toBe('true');
  expect(f.timers.size).toBe(0);
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-reveal'));
  expect(f.start.dataset.menuOpen).toBeUndefined();
  expect(f.start.dataset.menuSurfaceOpen).toBeUndefined();
  expect(f.links.every((link) => link.style.opacity === '0')).toBe(true);
  expect(f.surface()[0] + f.surface()[1]).toBeCloseTo(0.18);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBeUndefined();
  [...f.timers.values()].forEach((timer) => timer.callback());
  expect(f.start.dataset.menuCloseTimer).toBeUndefined();
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBe('true');
});

for (const linkCount of [1, 3, 5]) {
  test(`background close overlaps the ${linkCount}-link collapse and reopens immediately`, async () => {
    const f = await menuFixture(linkCount);
    f.setHovered(true); f.start.dispatchEvent(new f.win.MouseEvent('mouseenter')); f.frame();
    f.setHovered(false); f.start.dispatchEvent(new f.win.MouseEvent('mouseleave'));
    const linkIntervals = f.links.map((link) => {
      const start = parseFloat(link.style.getPropertyValue('--menu-link-delay'));
      const duration = parseFloat(link.style.getPropertyValue('--menu-link-duration'));
      return { start, end: start + duration, easing: link.style.getPropertyValue('--menu-link-easing') };
    });
    const surface = f.surface();
    const surfaceDuration = surface[0];
    const surfaceDelay = surface[1];
    const surfaceEnd = surfaceDelay + surfaceDuration;
    expect(surfaceEnd).toBeCloseTo(0.18);
    expect(surface[2]).toBe(linkIntervals[0].easing);
    expect(surfaceEnd).toBeGreaterThanOrEqual(Math.max(...linkIntervals.map(({ end }) => end)));
    expect(linkIntervals.every(({ start, end }) => surfaceDelay < end && surfaceEnd > start)).toBe(true);
    expect([...f.timers.values()][0].delay).toBeGreaterThanOrEqual(surfaceEnd * 1000 + 31.99);
    expect(f.start.classList.contains('is-menu-open')).toBe(true);
    f.setHovered(true); f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
    expect(f.timers.size).toBe(0);
    expect(f.surface()[1]).toBe(0);
    expect(f.start.classList.contains('is-menu-open')).toBe(true);
  });
}

test('current link appearance stays stable until the retained menu finishes closing', async () => {
  const f = await menuFixture();
  f.links[0].setAttribute('aria-current', 'page');
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter')); f.frame();
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start'));
  f.links[0].removeAttribute('aria-current'); f.links[1].setAttribute('aria-current', 'page');
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-commit'));
  expect(f.links.map((link) => link.dataset.navigationCurrent)).toEqual(['true', 'false']);
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-reveal'));
  expect(f.links.map((link) => link.dataset.navigationCurrent)).toEqual(['true', 'false']);
  [...f.timers.values()].forEach((timer) => timer.callback());
  expect(f.links.every((link) => link.dataset.navigationCurrent === undefined)).toBe(true);
  expect(f.links[1].getAttribute('aria-current')).toBe('page');
});

test('a new navigation during menu exit remains locked until its own reveal', async () => {
  const f = await menuFixture();
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter')); f.frame();
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start'));
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-reveal'));
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start'));
  [...f.timers.values()].forEach((timer) => timer.callback());
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBeUndefined();
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-reveal'));
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBe('true');
});

test('cancellation releases the outgoing menu lock', async () => {
  const f = await menuFixture();
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter')); f.frame();
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start'));
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-cancel'));
  expect(f.links.every((link) => link.dataset.navigationCurrent === undefined)).toBe(true);
  [...f.timers.values()].forEach((timer) => timer.callback());
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBe('true');
});

test('force-close clears a pending close timer so the next navigation reveal unlocks the menu', async () => {
  const f = await menuFixture();
  f.setHovered(true);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  f.setHovered(false);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseleave'));
  expect(f.timers.size).toBe(1);
  f.win.dispatchEvent(new f.win.Event('pageshow'));
  f.doc.dispatchEvent(new f.win.CustomEvent('header:force-close'));
  expect(f.timers.size).toBe(0);
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start'));
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-reveal'));
  f.setHovered(true);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBe('true');
});

function runTimers(f: Awaited<ReturnType<typeof menuFixture>>) {
  const pending = [...f.timers.values()];
  f.timers.clear();
  pending.forEach(({ callback }) => callback());
}

test('Escape while hovering keeps the closed layout only until the pointer leaves', async () => {
  const f = await menuFixture();
  f.setHovered(true);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape' }));
  runTimers(f);
  expect(f.start.dataset.menuOpen).toBeUndefined();
  expect(f.start.classList.contains('is-menu-open')).toBe(true);
  f.setHovered(false);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseleave'));
  expect(f.start.classList.contains('is-menu-open')).toBe(false);
});

test('tap-mode close releases the open class despite sticky hover or tap focus', async () => {
  for (const hold of ['hover', 'focus'] as const) {
    const f = await menuFixture(2, true);
    const panel = f.start.querySelector<HTMLElement>('.header-trigger__panel-bg')!;
    panel.dispatchEvent(new f.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(f.start.dataset.menuOpen).toBe('true');
    if (hold === 'hover') f.setHovered(true);
    else f.links[0].focus();
    f.start.dispatchEvent(new f.win.CustomEvent('header:request-close'));
    runTimers(f);
    expect(f.start.dataset.menuOpen).toBeUndefined();
    expect(f.start.classList.contains('is-menu-open')).toBe(false);
  }
});

test('tap mode ignores hover and opens on the first tap', async () => {
  const f = await menuFixture(2, true);
  f.setHovered(true);
  f.start.dispatchEvent(new f.win.MouseEvent('mouseenter'));
  expect(f.start.dataset.menuOpen).toBeUndefined();
  f.brand.dispatchEvent(new f.win.MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(f.start.dataset.menuOpen).toBe('true');
});

test('keyboard focus leaving a closed menu releases the open class', async () => {
  const f = await menuFixture();
  f.links[0].focus();
  expect(f.start.dataset.menuOpen).toBe('true');
  f.start.dispatchEvent(new f.win.CustomEvent('header:request-close'));
  runTimers(f);
  expect(f.start.classList.contains('is-menu-open')).toBe(true);
  f.links[0].blur();
  expect(f.start.classList.contains('is-menu-open')).toBe(false);
});

async function flush() { for (let i = 0; i < 8; i++) await Promise.resolve(); }

async function navigationFixture(pageTitle = 'Home') {
  const f = await mountHeader({ pageTitle });
  const { win, doc, start, brand, animations } = f;
  const slot = doc.querySelector<HTMLElement>('.site-header-slot')!;
  const stack = brand.querySelector<HTMLElement>('.header-trigger__wordmark-stack')!;
  const page = () => stack.querySelector<HTMLElement>('.header-trigger__wordmark--page')!;
  const home = stack.querySelector<HTMLElement>('.header-trigger__wordmark--home')!;
  return {
    ...f, slot, stack, page, home,
    hover(value: boolean) { f.setHovered(value); start.dispatchEvent(new win.MouseEvent(value ? 'mouseenter' : 'mouseleave')); },
    focus() {
      const matches = brand.matches.bind(brand);
      brand.matches = (selector: string) => selector === ':focus-visible' || matches(selector);
      brand.focus();
    },
    navigate(title: string) {
      const count = animations.length;
      doc.dispatchEvent(new win.CustomEvent('header:navigation-start', { detail: { pending: { title: page().textContent, targetTitle: title } } }));
      return animations.slice(count);
    },
    commit(title: string, titleDocument?: string) {
      const incoming = slot.cloneNode(true) as HTMLElement;
      const next = incoming.querySelector<HTMLElement>('.header-trigger--start')!;
      next.dataset.headerTitleSwap = String(title !== 'Home');
      next.classList.toggle('header-trigger--home', title === 'Home');
      next.querySelector('.header-trigger__wordmark--page')!.innerHTML = chars(title);
      next.querySelector('.header-trigger__wordmark--edit')?.remove();
      if (titleDocument) {
        const editable = doc.createElement('h1');
        editable.className = 'header-trigger__wordmark header-trigger__wordmark--edit';
        editable.dataset.devTextDocument = titleDocument;
        editable.dataset.devTextPath = '["title"]';
        editable.dataset.devTextKind = 'text';
        editable.textContent = title;
        next.querySelector('.header-trigger__wordmark-stack')!.insertAdjacentElement('afterend', editable);
      }
      incoming.querySelectorAll('a.header-trigger__brand-link').forEach((link) => link.setAttribute('href', title === 'Home' ? '#' : '/'));
      doc.dispatchEvent(new win.CustomEvent('header:navigation-commit', { detail: { header: incoming, url: new URL('https://vcd.test/') } }));
    },
    reveal() { doc.dispatchEvent(new win.CustomEvent('header:navigation-reveal')); },
    async finish(effects: typeof animations) { effects.forEach((animation) => animation.finish()); await flush(); },
  };
}

test('early hover waits for commit and every native title effect, then opens name and menu together', async () => {
  const f = await navigationFixture();
  const effects = f.navigate('GoodHome');
  f.hover(true);
  f.commit('GoodHome');
  f.reveal();
  await f.finish(effects.slice(0, -1));
  expect(f.start.dataset.menuOpen).toBeUndefined();
  expect(f.start.classList.contains('is-wordmark-swapped')).toBe(false);
  expect(f.stack.querySelector('.header-navigation-title')).not.toBeNull();
  await f.finish(effects.slice(-1));
  expect(f.stack.querySelector('.header-navigation-title')).toBeNull();
  expect(f.start.dataset.menuOpen).toBe('true');
  expect(f.start.classList.contains('is-wordmark-swapped')).toBe(true);
  expect(f.page().getAttribute('aria-hidden')).toBe('true');
  f.frame();
  expect([...f.home.children].every((char) => (char as HTMLElement).style.opacity === '1')).toBe(true);
});

test('leaving before the title finishes cancels the queued opening', async () => {
  const f = await navigationFixture();
  const effects = f.navigate('Knife');
  f.commit('Knife'); f.reveal(); f.hover(true); f.hover(false);
  await f.finish(effects);
  expect(f.start.dataset.menuOpen).toBeUndefined();
  expect(f.start.dataset.headerTitlePending).toBeUndefined();
  expect(f.page().getAttribute('aria-hidden')).toBe('false');
  expect(f.home.getAttribute('aria-hidden')).toBe('true');
});

test('native completion before a delayed commit cannot unlock the old title', async () => {
  const f = await navigationFixture();
  const effects = f.navigate('Knife');
  f.hover(true);
  await f.finish(effects);
  expect(f.page().textContent).toBe('Home');
  expect(f.start.dataset.headerTitlePending).toBe('');
  expect(f.start.dataset.menuOpen).toBeUndefined();
  f.commit('Knife');
  await flush();
  expect(f.start.dataset.headerTitlePending).toBeUndefined();
  expect(f.start.dataset.menuOpen).toBeUndefined();
  f.reveal();
  expect(f.start.dataset.menuOpen).toBe('true');
  expect(f.start.classList.contains('is-wordmark-swapped')).toBe(true);
});

for (const revealFirst of [true, false]) {
  test(`keyboard focus opens after both title completion and reveal (${revealFirst})`, async () => {
    const f = await navigationFixture();
    const effects = f.navigate('Knife');
    f.commit('Knife'); f.focus();
    if (revealFirst) f.reveal();
    expect(f.start.dataset.menuOpen).toBeUndefined();
    await f.finish(effects);
    if (!revealFirst) { expect(f.start.dataset.menuOpen).toBeUndefined(); f.reveal(); }
    expect(f.start.dataset.menuOpen).toBe('true');
    expect(f.home.getAttribute('aria-hidden')).toBe('false');
  });
}

test('superseded completion cannot clean or unlock the current title', async () => {
  const f = await navigationFixture();
  const first = f.navigate('Knife'); f.commit('Knife'); f.hover(true);
  const second = f.navigate('GoodHome'); f.commit('GoodHome'); f.reveal();
  await f.finish(first);
  expect(f.start.dataset.headerTitlePending).toBe('');
  expect(f.start.dataset.menuOpen).toBeUndefined();
  expect(f.page().textContent).toBe('GoodHome');
  await f.finish(second);
  expect(f.start.dataset.menuOpen).toBe('true');
});

test('canceling navigation releases the title lock and ignores stale completion', async () => {
  const f = await navigationFixture();
  const effects = f.navigate('Knife'); f.hover(true);
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-cancel'));
  await f.finish(effects);
  expect(f.start.dataset.headerTitlePending).toBeUndefined();
  expect(f.page().textContent).toBe('Home');
  expect(f.start.dataset.menuOpen).toBeUndefined();
  expect(f.stack.querySelector('.header-navigation-title')).toBeNull();
});

test('cancellation keeps the name visible when the current menu remains open', async () => {
  const f = await navigationFixture('Knife');
  f.hover(true);
  const effects = f.navigate('GoodHome');
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-cancel'));
  await f.finish(effects);
  expect(f.start.dataset.menuOpen).toBe('true');
  expect(f.start.classList.contains('is-wordmark-swapped')).toBe(true);
  expect(f.home.getAttribute('aria-hidden')).toBe('false');
  expect([...f.home.children].every((char) => (char as HTMLElement).style.opacity === '1')).toBe(true);
});

test('ordinary hover still opens immediately and Home return settles its semantic title', async () => {
  const f = await navigationFixture('Knife');
  f.hover(true); f.frame();
  expect(f.start.dataset.menuOpen).toBe('true');
  expect(f.home.getAttribute('aria-hidden')).toBe('false');
  const effects = f.navigate('Home');
  f.commit('Home'); f.reveal();
  await f.finish(effects);
  expect(f.page().textContent).toBe('Home');
  expect(f.page().getAttribute('aria-hidden')).toBe('false');
  expect(f.home.getAttribute('aria-hidden')).toBe('true');
  expect(f.start.classList.contains('is-wordmark-swapped')).toBe(false);
  expect(f.start.dataset.headerTitlePending).toBeUndefined();
});

test('same-title navigation without a bridge releases the lock on commit', async () => {
  const f = await navigationFixture();
  f.navigate('Home'); f.commit('Home'); f.reveal();
  expect(f.start.dataset.headerTitlePending).toBeUndefined();
  expect(f.stack.querySelector('.header-navigation-title')).toBeNull();
});

test('navigation without title motion settles the incoming wordmark immediately', async () => {
  const f = await navigationFixture();
  f.doc.dispatchEvent(new f.win.CustomEvent('header:navigation-start', {
    detail: { animateTitle: false, pending: { title: 'Home', targetTitle: 'Knife' } },
  }));
  f.commit('Knife');
  expect(f.stack.querySelector('.header-navigation-title')).toBeNull();
  expect(f.start.dataset.headerTitlePending).toBeUndefined();
  expect([...f.page().children].every((char) => (char as HTMLElement).style.opacity === '1')).toBe(true);
});

test('both brand links update on commits without replacing either anchor', async () => {
  const f = await navigationFixture();
  const links = [...f.slot.querySelectorAll('.header-trigger__brand-link')];
  f.commit('Knife');
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['/', '/']);
  f.commit('Home');
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['#', '#']);
  expect([...f.slot.querySelectorAll('.header-trigger__brand-link')]).toEqual(links);
});

test('navigation replaces the editable title and its document, including pages without one', async () => {
  const f = await navigationFixture();
  const editable = () => f.start.querySelector<HTMLElement>('.header-trigger__wordmark--edit');
  f.commit('Building Sabi', 'building-sabi');
  expect(editable()?.textContent).toBe('Building Sabi');
  expect(editable()?.dataset.devTextDocument).toBe('building-sabi');
  f.commit('Low-res Image Loader', 'low-res-image-loader');
  expect(editable()?.textContent).toBe('Low-res Image Loader');
  expect(editable()?.dataset.devTextDocument).toBe('low-res-image-loader');
  expect(editable()?.dataset.devTextPath).toBe('["title"]');
  expect(f.start.querySelectorAll('.header-trigger__wordmark--edit')).toHaveLength(1);
  f.commit('Digital');
  expect(editable()).toBeNull();
  expect(f.page().textContent).toBe('Digital');
});

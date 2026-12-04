import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { mountSectionOutline } from '../../src/scripts/sectionOutline';

const globals = ['window', 'document', 'HTMLElement', 'AbortController', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'];
let restore: (() => Promise<void>) | undefined;

afterEach(async () => { await restore?.(); restore = undefined; });

function fixture({ reducedMotion = false, visible = true } = {}) {
  const originals = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const win = new Window({ url: 'https://vcd.test/tapico', innerHeight: 800 });
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  let scrollY = 0;
  let now = 0;
  const replaced: Array<[unknown, string]> = [];
  Object.defineProperty(win, 'scrollY', { configurable: true, get: () => scrollY });
  Object.defineProperty(win, 'scrollTo', { configurable: true, value: (_x: number, y: number) => { scrollY = y; } });
  Object.defineProperty(win, 'matchMedia', { configurable: true, value: () => ({ matches: reducedMotion }) });
  Object.defineProperty(win.document.documentElement, 'scrollHeight', { configurable: true, get: () => 10000 });
  win.history.replaceState({ index: 3 }, '');
  const routerState = win.history.state;
  const replaceState = win.history.replaceState.bind(win.history);
  win.history.replaceState = (state: unknown, unused: string, url?: string) => { replaced.push([state, String(url)]); replaceState(state, unused, url); };
  const values = {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    AbortController: win.AbortController,
    getComputedStyle: () => ({ paddingTop: '80px' }),
    requestAnimationFrame: (callback: FrameRequestCallback) => { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
    performance: { now: () => now },
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const tops: Record<string, number> = { overview: 0, research: 2000, outcome: 5000, aside: 3000 };
  win.document.body.innerHTML = `<div data-page-shell>
    <nav data-site-outline><ul>
      <li><a href="#overview">Overview</a></li>
      <li data-section-nav-group><a href="#research">Research</a><ul><li><a href="#research">Interviews</a></li><li><a href="#outcome">Outcome</a></li></ul></li>
    </ul></nav>
    <main id="main-content">${Object.keys(tops).map((id) => `<section id="${id}"></section>`).join('')}</main>
  </div>`;
  for (const [id, top] of Object.entries(tops)) {
    win.document.getElementById(id)!.getBoundingClientRect = () => ({ top: top - scrollY, height: 40 }) as DOMRect;
  }
  const nav = win.document.querySelector<HTMLElement>('[data-site-outline]')!;
  nav.checkVisibility = () => visible;
  const dispose = mountSectionOutline(nav as unknown as HTMLElement);
  restore = async () => {
    dispose();
    await win.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
  const flush = (ms = 0) => { now += ms; const due = [...frames.values()]; frames.clear(); due.forEach((callback) => callback(now)); };
  return {
    win, nav, frames, replaced, routerState, dispose, flush,
    link: (label: string) => [...nav.querySelectorAll('a')].find((link) => link.textContent === label)!,
    current: () => [...nav.querySelectorAll('[aria-current="location"]')].map((link) => link.textContent),
    scrollY: () => scrollY,
    scroll: (y: number) => { scrollY = y; win.dispatchEvent(new win.Event('scroll')); },
    click: (label: string, init: MouseEventInit = {}) => {
      const event = new win.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      [...nav.querySelectorAll('a')].find((link) => link.textContent === label)!.dispatchEvent(event);
      return event;
    },
    reveal: (id: string) => {
      const event = new win.CustomEvent('vcd:section-history-reveal', { cancelable: true, detail: { block: win.document.getElementById(id) } });
      win.dispatchEvent(event);
      return event;
    },
  };
}

test('mount marks the first section and scrolling moves the single current link', () => {
  const f = fixture();
  expect(f.current()).toEqual(['Overview']);
  f.scroll(1799);
  f.flush();
  expect(f.current()).toEqual(['Overview']);
  f.scroll(1800);
  f.flush();
  expect(f.current()).toEqual(['Interviews']);
  f.scroll(4800);
  f.flush();
  expect(f.current()).toEqual(['Outcome']);
});

test('a hidden outline leaves every link unmarked', () => {
  const f = fixture({ visible: false });
  f.scroll(1800);
  f.flush();
  expect(f.current()).toEqual([]);
});

test('click marks the link, keeps the router history state and tweens to the page top offset', () => {
  const f = fixture();
  const event = f.click('Outcome');
  expect(event.defaultPrevented).toBe(true);
  expect(f.current()).toEqual(['Outcome']);
  expect(f.replaced).toEqual([[f.routerState, '#outcome']]);
  f.flush(16);
  f.flush(100);
  expect(f.scrollY()).toBeGreaterThan(0);
  f.win.dispatchEvent(new f.win.Event('scroll'));
  f.flush(100);
  expect(f.current()).toEqual(['Outcome']);
  f.flush(2000);
  expect(f.scrollY()).toBe(4920);
  f.flush();
  expect(f.current()).toEqual(['Outcome']);
});

test('modified clicks are left to the browser', () => {
  const f = fixture();
  expect(f.click('Outcome', { metaKey: true }).defaultPrevented).toBe(false);
  expect(f.replaced).toEqual([]);
  expect(f.frames.size).toBe(0);
});

for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
  test(`user ${type} input cancels the tween and returns the outline to scroll position`, () => {
    const f = fixture();
    f.click('Outcome');
    f.flush(16);
    f.flush(100);
    const userY = 1900;
    f.scroll(userY);
    f.win.dispatchEvent(type === 'keydown' ? new f.win.KeyboardEvent('keydown', { key: 'PageUp' }) : new f.win.Event(type));
    f.flush(16);
    f.flush(2000);
    expect(f.scrollY()).toBe(userY);
    expect(f.current()).toEqual(['Interviews']);
  });
}

test('non-scroll keys leave the tween running', () => {
  const f = fixture();
  f.click('Outcome');
  f.flush(16);
  f.win.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Tab' }));
  f.flush(2000);
  expect(f.scrollY()).toBe(4920);
});

test('reduced motion jumps without a tween', () => {
  const f = fixture({ reducedMotion: true });
  f.click('Outcome');
  expect(f.scrollY()).toBe(4920);
  expect(f.frames.size).toBe(0);
});

test('history reveal scrolls without touching the URL and replaces an earlier scroll', () => {
  const f = fixture();
  f.click('Outcome');
  f.flush(16);
  const event = f.reveal('aside');
  expect(event.defaultPrevented).toBe(true);
  expect(f.replaced).toHaveLength(1);
  f.flush(16);
  f.flush(2000);
  expect(f.scrollY()).toBe(2920);
  f.flush();
  expect(f.current()).toEqual(['Interviews']);
});

test('the section editor owns the current markers until it closes', () => {
  const f = fixture();
  const { classList } = f.win.document.documentElement;
  classList.add('is-dev-mode', 'show-section-nav-editor');
  f.link('Overview').setAttribute('aria-current', 'true');
  f.scroll(4800);
  f.flush();
  expect(f.link('Overview').getAttribute('aria-current')).toBe('true');
  expect(f.current()).toEqual([]);
  classList.remove('show-section-nav-editor');
  f.win.dispatchEvent(new f.win.CustomEvent('vcd:section-nav-editor-change', { detail: { active: false } }));
  f.flush();
  expect(f.link('Overview').hasAttribute('aria-current')).toBe(false);
  expect(f.current()).toEqual(['Outcome']);
});

test('teardown cancels pending frames and stops listening', () => {
  const f = fixture();
  f.click('Outcome');
  expect(f.frames.size).toBe(1);
  f.dispose();
  expect(f.frames.size).toBe(0);
  f.scroll(4800);
  expect(f.frames.size).toBe(0);
  expect(f.reveal('aside').defaultPrevented).toBe(false);
});

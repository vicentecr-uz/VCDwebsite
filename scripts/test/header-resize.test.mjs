import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import postcss from 'postcss';
import { mountHeaderDock } from '../../src/scripts/headerDock.ts';

const CHROME = 10;
const HEIGHT = 60;
const GUTTER = 24;

function createHarness(width = 1200) {
  const window = new Window({ url: 'https://vcd.test/' });
  const document = window.document;
  document.body.innerHTML = '<div class="site-header-slot"><header class="site-header"></header></div><main style="height: 5000px"></main>';
  const header = document.querySelector('.site-header');
  const slot = document.querySelector('.site-header-slot');
  header.style.setProperty('--header-chrome-height', `${CHROME}px`);
  const viewport = { width, scrollY: 0 };
  Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => viewport.width });
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => viewport.scrollY });
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, get: () => viewport.width });
  Object.defineProperty(header, 'offsetHeight', { configurable: true, get: () => HEIGHT + CHROME });
  slot.getBoundingClientRect = () => ({ left: GUTTER, width: viewport.width - 2 * GUTTER, top: -viewport.scrollY, bottom: HEIGHT - viewport.scrollY, height: HEIGHT });
  header.getBoundingClientRect = () => {
    const top = header.classList.contains('is-docked') ? Number.parseFloat(header.style.top)
      : header.classList.contains('is-riding') ? Number.parseFloat(header.style.top) - viewport.scrollY
        : -CHROME - viewport.scrollY;
    return { top, bottom: top + HEIGHT + CHROME, height: HEIGHT + CHROME, left: GUTTER, width: viewport.width - 2 * GUTTER };
  };
  const frames = [];
  const globals = {
    window, document, HTMLElement: window.HTMLElement, getComputedStyle: window.getComputedStyle.bind(window), CustomEvent: window.CustomEvent,
    requestAnimationFrame: (callback) => frames.push(callback), cancelAnimationFrame: () => {},
  };
  const previous = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.entries(globals).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }));
  const flush = () => { while (frames.length) frames.shift()(); };
  mountHeaderDock(header, slot, { isTapMode: () => false, syncMenuSurfaceInlineSize: () => {}, latch: { closed: false } });
  const scrollTo = (y) => {
    viewport.scrollY = y;
    window.dispatchEvent(new window.Event('scroll'));
    flush();
  };
  const resize = (nextWidth) => {
    viewport.width = nextWidth;
    window.dispatchEvent(new window.Event('resize'));
    flush();
  };
  const dock = () => {
    scrollTo(500);
    scrollTo(490);
    assert.ok(header.classList.contains('is-docked'));
  };
  const ride = () => {
    dock();
    scrollTo(495);
    assert.ok(header.classList.contains('is-riding'));
  };
  const style = () => ({ top: header.style.top, left: header.style.left, width: header.style.width, opacity: header.style.opacity });
  const close = async () => {
    previous.forEach(([key, descriptor]) => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
    await window.happyDOM.close();
  };
  return { header, scrollTo, resize, dock, ride, style, close };
}

{
  const h = createHarness();
  h.dock();
  assert.deepEqual(h.style(), { top: `-${CHROME}px`, left: `${GUTTER}px`, width: `${1200 - 2 * GUTTER}px`, opacity: '1' });
  await h.close();
}

{
  const h = createHarness();
  h.ride();
  h.header.style.opacity = '0.4';
  h.header.style.left = '5px';
  h.header.style.width = '777px';
  const before = h.style();
  h.resize(1200);
  assert.deepEqual(h.style(), before);
  assert.ok(h.header.classList.contains('is-riding'));
  await h.close();
}

{
  const h = createHarness();
  h.dock();
  h.resize(1000);
  assert.ok(h.header.classList.contains('is-docked'));
  assert.deepEqual(h.style(), { top: `-${CHROME}px`, left: `${GUTTER}px`, width: `${1000 - 2 * GUTTER}px`, opacity: '1' });
  await h.close();
}

{
  const h = createHarness();
  h.ride();
  h.header.style.opacity = '0.4';
  const { top } = h.style();
  assert.equal(top, `${495 - CHROME}px`);
  h.header.style.left = '5px';
  h.header.style.width = '777px';
  h.resize(960);
  assert.ok(h.header.classList.contains('is-riding'));
  assert.deepEqual(h.style(), { top, left: '0px', width: '100%', opacity: '0.4' });
  await h.close();
}

for (const start of ['flow', 'docked']) {
  const h = createHarness();
  if (start === 'docked') h.dock();
  else h.scrollTo(300);
  assert.equal(h.header.classList.contains('is-docked'), start === 'docked');
  h.resize(700);
  assert.ok(h.header.classList.contains('is-docked'));
  assert.deepEqual(h.style(), { top: `-${CHROME}px`, left: '0px', width: '100%', opacity: '' });
  h.scrollTo(900);
  assert.ok(h.header.classList.contains('is-docked'));
  assert.equal(h.header.classList.contains('is-scrolled-hidden'), false);
  assert.equal(h.style().left, '0px');
  assert.equal(h.style().width, '100%');
  await h.close();
}

const css = postcss.parse(readFileSync(new URL('../../src/components/Header.astro', import.meta.url), 'utf8')
  .match(/<style[^>]*>([\s\S]*?)<\/style>/g).map((block) => block.replace(/^<style[^>]*>|<\/style>$/g, '')).join('\n'));
const declarations = (selector, phone) => {
  const values = {};
  css.walkRules((rule) => {
    const inPhone = rule.parent?.type === 'atrule' && rule.parent.name === 'media' && /max-width:\s*767px/.test(rule.parent.params);
    if (inPhone !== phone || !rule.selectors.includes(selector)) return;
    rule.walkDecls((declaration) => { values[declaration.prop] = declaration.value; });
  });
  return values;
};
assert.equal(declarations('.site-header-slot', true).height, 'calc(var(--space-unit) * 3.75)');
assert.deepEqual(
  Object.fromEntries(['position', 'top', 'left', 'width', 'box-sizing', '--header-chrome-height'].map((prop) => [prop, declarations('.site-header', true)[prop]])),
  { position: 'fixed', top: '0', left: '0', width: '100%', 'box-sizing': 'border-box', '--header-chrome-height': '0px' },
);
assert.equal(declarations('.site-header', false).position, 'relative');

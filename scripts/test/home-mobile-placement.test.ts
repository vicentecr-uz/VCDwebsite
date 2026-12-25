import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';

const window = new Window({ url: 'http://localhost/' });
window.matchMedia = ((query: string) => Object.assign(new window.EventTarget(), { matches: true, media: query })) as unknown as typeof window.matchMedia;
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  SVGElement: window.SVGElement,
  Element: window.Element,
  Node: window.Node,
  Event: window.Event,
  sessionStorage: window.sessionStorage,
  MutationObserver: window.MutationObserver,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});

const { mountHomeMobileProto } = await import('../../src/scripts/homeMobileProto');

test('compact home places every slide in its section strip before the page reports ready', () => {
  window.document.body.innerHTML = `
    <div data-site-page="home" data-variant="split">
      <section data-home-list><h2 class="site-heading">Work</h2>
        <div data-site-row="alpha"><span class="home-list__title">Alpha</span></div>
        <div data-site-row="beta"><span class="home-list__title">Beta</span></div>
      </section>
      <div class="home-stage" data-home-stage><div class="home-stage__stack">
        <div class="home-stage__slide" data-stage-slide="alpha"><img src="/a.thumb.webp"></div>
        <div class="home-stage__slide" data-stage-slide="beta"><img src="/b.thumb.webp"></div>
      </div></div>
    </div>`;
  const root = window.document.querySelector('[data-site-page="home"]')!;
  const destroy = mountHomeMobileProto(root as unknown as HTMLElement);
  const slides = [...window.document.querySelectorAll('[data-stage-slide]')];
  assert.deepEqual(slides.map((slide) => slide.parentElement?.classList.contains('home-proto-strip')), [true, true]);
  destroy();
});

test('compact carousels use their own list spacing and return controls on teardown', async () => {
  window.document.body.innerHTML = `
    <div data-site-page="home" data-variant="split">
      <section data-home-list data-dev-spacing-document="home-index" class="project-stack--group"><button data-dev-spacing-control></button></section>
      <section data-home-list data-dev-spacing-document="home-index" class="project-stack--section project-stack--mobile-half"></section>
      <div class="home-stage"><div class="home-stage__stack"></div></div>
    </div>`;
  const root = window.document.querySelector('[data-site-page="home"]')!;
  const [first, second] = root.querySelectorAll('[data-home-list]');
  const control = first.querySelector('button')!;
  const destroy = mountHomeMobileProto(root as unknown as HTMLElement);
  const [above, below] = root.querySelectorAll('.home-proto-group');
  assert.equal(control.parentElement, above);
  assert.ok(below.classList.contains('project-stack--mobile-half'));
  const late = window.document.createElement('button');
  late.setAttribute('data-dev-spacing-control', '');
  second.append(late);
  second.className = 'project-stack--major';
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(late.parentElement, below);
  assert.ok(below.classList.contains('project-stack--major'));
  assert.ok(!below.classList.contains('project-stack--mobile-half'));
  destroy();
  assert.equal(control.parentElement, first);
  assert.equal(late.parentElement, second);
});

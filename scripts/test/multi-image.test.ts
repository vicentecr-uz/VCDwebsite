import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { Window } from 'happy-dom';
import { resolveMultiImagePlacement } from '../../src/lib/multiImage';

const window = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  CSS: window.CSS,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});

const { mountInsertedSection } = await import('../../src/scripts/devSectionMount');
const { applyCarouselViewportSettings, bindProjectImageCarousels, restoreCarouselActiveItem } = await import('../../src/lib/projectImageCarousel');

const setWidth = (width: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });

afterEach(() => {
  document.body.replaceChildren();
  setWidth(1440);
});

const items = ['a', 'b', 'c'].map((id) => ({ id, src: `${id}.jpg`, alt: id }));

function mount(section: Record<string, unknown>) {
  const root = mountInsertedSection({ id: 'set', items, ...section }, 'fixture', 0);
  document.body.append(root);
  const track = root.querySelector<HTMLElement>('.project-image-carousel__track')!;
  const scrolls: ScrollToOptions[] = [];
  track.scrollTo = ((options: ScrollToOptions) => { scrolls.push(options); }) as typeof track.scrollTo;
  track.hasPointerCapture = () => false;
  track.setPointerCapture = () => {};
  track.releasePointerCapture = () => {};
  const slides = [...root.querySelectorAll<HTMLElement>('[data-carousel-slide]')];
  return { root, track, slides, scrolls };
}

function press(track: HTMLElement, key: string) {
  const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  track.dispatchEvent(event as unknown as Event);
  return event.defaultPrevented;
}

function mouseDown(track: HTMLElement) {
  const event = new window.Event('pointerdown', { bubbles: true, cancelable: true });
  Object.defineProperties(event, { pointerType: { value: 'mouse' }, button: { value: 0 }, pointerId: { value: 1 }, clientX: { value: 0 }, clientY: { value: 0 } });
  track.dispatchEvent(event as unknown as Event);
  const dragging = track.classList.contains('is-dragging');
  const up = new window.Event('pointerup', { bubbles: true, cancelable: true });
  Object.defineProperties(up, { pointerType: { value: 'mouse' }, button: { value: 0 }, pointerId: { value: 1 }, clientX: { value: 0 }, clientY: { value: 0 } });
  track.dispatchEvent(up as unknown as Event);
  return dragging;
}

const switchLayout = (root: HTMLElement, layout: 'grid' | 'carousel') => {
  root.classList.toggle('project-image-grid', layout === 'grid');
  root.classList.toggle('project-image-carousel', layout === 'carousel');
  window.dispatchEvent(new window.CustomEvent('vcd:carousel-refresh', { detail: { block: root } }));
};

test('the resolver reads the grid shape with downward inheritance', () => {
  const placement = resolveMultiImagePlacement(['a', 'b', 'c'], { layouts: { tablet: { visible: ['c', 'a'] } } });
  assert.deepEqual(placement.desktop, { visible: ['a', 'b', 'c'], hidden: [], overridden: false });
  assert.deepEqual(placement.tablet, { visible: ['c', 'a'], hidden: ['b'], overridden: true });
  assert.deepEqual(placement.mobile, { visible: ['c', 'a'], hidden: ['b'], overridden: false });
});

test('the resolver reads the carousel shape with breakpoint overrides', () => {
  const placement = resolveMultiImagePlacement(['a', 'b', 'c'], {
    visible: ['b', 'a'],
    breakpoints: { mobile: { visible: ['c'] } },
  });
  assert.deepEqual(placement.desktop.visible, ['b', 'a']);
  assert.deepEqual(placement.desktop.hidden, ['c']);
  assert.deepEqual(placement.tablet.visible, ['b', 'a']);
  assert.deepEqual(placement.mobile, { visible: ['c'], hidden: ['a', 'b'], overridden: true });
});

test('both stored shapes resolve the same intent to the same placement', () => {
  const ids = ['a', 'b', 'c'];
  const grid = resolveMultiImagePlacement(ids, { layouts: { desktop: { visible: ['b', 'c'] }, mobile: { visible: ['c'] } } });
  const carousel = resolveMultiImagePlacement(ids, { visible: ['b', 'c'], breakpoints: { mobile: { visible: ['c'] } } });
  for (const viewport of ['desktop', 'tablet', 'mobile'] as const) {
    assert.deepEqual(carousel[viewport].visible, grid[viewport].visible);
    assert.deepEqual(carousel[viewport].hidden, grid[viewport].hidden);
  }
});

test('a grid block is inert under the carousel runtime', () => {
  const { root, track, slides, scrolls } = mount({ type: 'imageGrid' });
  bindProjectImageCarousels(root);
  assert.equal(track.hasAttribute('tabindex'), false);
  assert.equal(track.hasAttribute('role'), false);
  assert.equal(track.hasAttribute('data-carousel-track'), false);
  assert.equal(slides.some((slide) => slide.classList.contains('project-image-carousel__slide')), false);
  assert.equal(slides.some((slide) => slide.hasAttribute('aria-roledescription')), false);
  assert.equal(press(track, 'ArrowRight'), false);
  assert.equal(mouseDown(track), false);
  assert.equal(scrolls.length, 0);
  assert.equal(restoreCarouselActiveItem(root, 'b'), false);
  assert.equal(root.dataset.activeIndex, undefined);
});

test('carousel behaviour follows the layout class on the same DOM', () => {
  const { root, track, slides, scrolls } = mount({ type: 'imageCarousel' });
  bindProjectImageCarousels(root);
  assert.equal(track.tabIndex, 0);
  assert.equal(track.getAttribute('aria-roledescription'), 'carousel');
  assert.deepEqual(slides.map((slide) => slide.getAttribute('aria-label')), ['1 of 3', '2 of 3', '3 of 3']);
  assert.equal(press(track, 'ArrowRight'), true);
  assert.equal(scrolls.length, 1);
  assert.equal(mouseDown(track), true);

  switchLayout(root, 'grid');
  assert.equal(track.hasAttribute('tabindex'), false);
  assert.equal(track.hasAttribute('data-carousel-track'), false);
  assert.equal(slides.some((slide) => slide.classList.contains('project-image-carousel__slide')), false);
  assert.equal(slides.some((slide) => slide.hasAttribute('aria-label')), false);
  assert.equal(press(track, 'ArrowRight'), false);
  assert.equal(mouseDown(track), false);
  assert.equal(scrolls.length, 1);

  switchLayout(root, 'carousel');
  assert.equal(track.getAttribute('role'), 'group');
  assert.equal(slides.every((slide) => slide.classList.contains('project-image-carousel__slide')), true);
  assert.equal(press(track, 'ArrowRight'), true);
  assert.equal(mouseDown(track), true);
});

test('a below-image caption moves between the shared slot and its own slide with the layout', () => {
  const { root, slides } = mount({ type: 'imageCarousel' });
  const slot = root.querySelector<HTMLElement>('[data-carousel-caption-slot]')!;
  const caption = document.createElement('span');
  caption.className = 'project-caption project-image-carousel__caption project-caption--below';
  caption.dataset.carouselCaption = '';
  caption.dataset.carouselItemId = 'b';
  caption.dataset.projectImageCaption = '';
  slot.append(caption);
  bindProjectImageCarousels(root);
  assert.equal(caption.parentElement, slot);

  switchLayout(root, 'grid');
  assert.equal(caption.parentElement, slides[1].querySelector('.project-image-grid__below-slot'));
  assert.equal(caption.hasAttribute('data-carousel-caption'), false);
  assert.equal(caption.classList.contains('project-image-grid__caption'), true);

  switchLayout(root, 'carousel');
  assert.equal(caption.parentElement, slot);
  assert.equal(caption.hasAttribute('data-carousel-caption'), true);
  assert.equal(caption.classList.contains('project-image-carousel__caption'), true);
});

test('a per-size visible order never moves a slide or dot node', () => {
  setWidth(500);
  const { root, track, slides } = mount({
    type: 'imageCarousel',
    visible: ['a', 'b', 'c'],
    breakpoints: { mobile: { visible: ['c', 'a'] } },
  });
  const strip = root.querySelector<HTMLElement>('[data-carousel-dot-strip]')!;
  const moves = new MutationObserver(() => {});
  moves.observe(track, { childList: true, subtree: true });
  moves.observe(strip, { childList: true });
  bindProjectImageCarousels(root);

  assert.equal(moves.takeRecords().filter((record) => record.addedNodes.length || record.removedNodes.length).length, 0);
  assert.deepEqual([...track.children].map((slide) => (slide as HTMLElement).dataset.gridItemId), ['a', 'b', 'c']);
  assert.deepEqual(slides.map((slide) => slide.style.getPropertyValue('--project-image-grid-order-mobile')), ['2', '3', '1']);
  assert.deepEqual(slides.map((slide) => slide.dataset.gridHiddenMobile), ['false', 'true', 'false']);
  assert.deepEqual(slides.map((slide) => slide.dataset.carouselIndex), ['1', undefined, '0']);
  assert.equal(slides[1].dataset.carouselParked, 'true');
  const dots = [...strip.querySelectorAll<HTMLElement>('[data-carousel-dot]')];
  assert.deepEqual(dots.map((dot) => dot.style.order), ['1', '2', '0']);
  assert.equal(restoreCarouselActiveItem(root, 'a'), true);
  assert.equal(root.dataset.activeIndex, '1');

  applyCarouselViewportSettings(root, 'desktop');
  assert.equal(moves.takeRecords().filter((record) => record.addedNodes.length || record.removedNodes.length).length, 0);
  assert.deepEqual(slides.map((slide) => slide.dataset.gridHiddenMobile), ['false', 'false', 'false']);
  assert.deepEqual(slides.map((slide) => slide.style.getPropertyValue('--project-image-grid-order-mobile')), ['1', '2', '3']);
  assert.deepEqual(dots.map((dot) => dot.style.order), ['0', '1', '2']);

  applyCarouselViewportSettings(root, 'mobile');
  assert.deepEqual(slides.map((slide) => slide.dataset.gridHiddenDesktop), ['false', 'false', 'false']);
  assert.deepEqual(slides.map((slide) => slide.dataset.gridHiddenMobile), ['false', 'true', 'false']);
  moves.disconnect();
});

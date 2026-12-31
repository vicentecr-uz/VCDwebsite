import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { Window } from 'happy-dom';

const window = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  CSS: window.CSS,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});

const {
  holdsNestedCarousel,
  isMixedMultiImageLayout,
  resolveMultiImageLayout,
  resolveMultiImagePlacement,
  sanitizeMultiImageLayout,
} = await import('../../src/lib/multiImage');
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

test('the layout resolves per size with downward inheritance and the type as default', () => {
  assert.deepEqual(resolveMultiImageLayout('imageGrid', undefined), { desktop: 'grid', tablet: 'grid', mobile: 'grid' });
  assert.deepEqual(resolveMultiImageLayout('imageCarousel', {}), { desktop: 'carousel', tablet: 'carousel', mobile: 'carousel' });
  assert.deepEqual(resolveMultiImageLayout('imageGrid', { mobile: 'carousel' }), { desktop: 'grid', tablet: 'grid', mobile: 'carousel' });
  assert.deepEqual(resolveMultiImageLayout('imageCarousel', { desktop: 'grid' }), { desktop: 'grid', tablet: 'grid', mobile: 'grid' });
  assert.deepEqual(resolveMultiImageLayout('imageCarousel', { desktop: 'grid', mobile: 'carousel' }), { desktop: 'grid', tablet: 'grid', mobile: 'carousel' });
  assert.deepEqual(resolveMultiImageLayout('imageGrid', { tablet: 'carousel', mobile: 'grid' }), { desktop: 'grid', tablet: 'carousel', mobile: 'grid' });
  assert.deepEqual(sanitizeMultiImageLayout({ desktop: 'list', phone: 'grid', mobile: 'carousel' }), { mobile: 'carousel' });
  assert.equal(isMixedMultiImageLayout(resolveMultiImageLayout('imageCarousel', { desktop: 'grid' })), false);
  assert.equal(isMixedMultiImageLayout(resolveMultiImageLayout('imageGrid', { mobile: 'carousel' })), true);
});

test('a grid that holds a carousel in a cell is a grid at every size', () => {
  const nestedItems = [{ id: 'a', src: 'a.jpg' }, { id: 'n', type: 'imageCarousel', items: [{ id: 'x', src: 'x.jpg' }] }];
  assert.equal(holdsNestedCarousel('imageGrid', nestedItems), true);
  assert.equal(holdsNestedCarousel('imageCarousel', nestedItems), false);
  assert.equal(holdsNestedCarousel('imageGrid', items), false);
  assert.deepEqual(resolveMultiImageLayout('imageGrid', { desktop: 'carousel', mobile: 'carousel' }, true), { desktop: 'grid', tablet: 'grid', mobile: 'grid' });
  setWidth(500);
  const root = mountInsertedSection({ id: 'set', type: 'imageGrid', layout: { mobile: 'carousel' }, items: nestedItems }, 'fixture', 0);
  document.body.append(root);
  bindProjectImageCarousels(root);
  assert.equal(root.classList.contains('project-image-grid'), true);
  assert.equal(root.hasAttribute('data-multi-image-layout'), false);
  const nested = root.querySelector<HTMLElement>('.project-image-grid__item > [data-multi-image]')!;
  assert.equal(nested.classList.contains('project-image-carousel'), true);
  assert.equal(nested.hasAttribute('data-multi-image-layout'), false);
});

const resize = (width: number) => {
  setWidth(width);
  window.dispatchEvent(new window.Event('resize'));
};

test('crossing a breakpoint switches the layout on the same DOM, with carousel behaviour only in carousel layout', () => {
  setWidth(1440);
  const { root, track, slides, scrolls } = mount({ type: 'imageGrid', layout: { mobile: 'carousel' } });
  const caption = document.createElement('span');
  caption.className = 'project-caption project-image-grid__caption project-caption--below';
  caption.dataset.carouselItemId = 'b';
  caption.dataset.projectImageCaption = '';
  slides[1].querySelector('.project-image-grid__below-slot')!.append(caption);
  bindProjectImageCarousels(root);
  assert.deepEqual(JSON.parse(root.dataset.multiImageLayout!), { desktop: 'grid', tablet: 'grid', mobile: 'carousel' });
  assert.equal(root.classList.contains('project-image-grid'), true);
  assert.equal(press(track, 'ArrowRight'), false);
  assert.equal(mouseDown(track), false);

  resize(500);
  assert.equal(root.classList.contains('project-image-carousel'), true);
  assert.equal(root.hasAttribute('data-project-image-carousel'), true);
  assert.equal(root.dataset.devCarouselTarget, 'carousel');
  assert.equal(root.dataset.devGridTarget, undefined);
  assert.equal(root.querySelector(':scope > [data-dev-edit-trigger]')!.getAttribute('data-dev-edit-trigger'), 'carousel');
  assert.equal(track.tabIndex, 0);
  assert.equal(slides.every((slide) => slide.classList.contains('project-image-carousel__slide')), true);
  assert.equal(caption.parentElement, root.querySelector('[data-carousel-caption-slot]'));
  assert.equal(root.dataset.activeIndex, '0');
  assert.equal(press(track, 'ArrowRight'), true);
  assert.equal(mouseDown(track), true);
  const scrolled = scrolls.length;

  track.scrollLeft = 240;
  track.style.height = '300px';
  resize(1440);
  assert.equal(root.classList.contains('project-image-grid'), true);
  assert.equal(root.hasAttribute('data-project-image-carousel'), false);
  assert.equal(caption.parentElement, slides[1].querySelector('.project-image-grid__below-slot'));
  assert.equal(track.scrollLeft, 0);
  assert.equal(track.style.height, '');
  assert.equal(root.dataset.activeIndex, undefined);
  assert.equal(press(track, 'ArrowRight'), false);
  assert.equal(scrolls.length, scrolled);
});

test('mobile bleed eligibility follows the mobile layout', () => {
  const base = { type: 'imageGrid', columns: { desktop: 2, tablet: 2, mobile: 2 } };
  const gridEverywhere = mount(base);
  assert.deepEqual(gridEverywhere.slides.map((slide) => slide.dataset.mobileBleedEligible), ['false', 'false', 'false']);
  document.body.replaceChildren();
  const carouselOnMobile = mount({ ...base, layout: { mobile: 'carousel' }, constrained: { mobile: 100 } });
  assert.deepEqual(carouselOnMobile.slides.map((slide) => slide.dataset.mobileBleedEligible), ['true', 'true', 'true']);
  document.body.replaceChildren();
  const gridOnMobile = mount({ type: 'imageCarousel', layout: { mobile: 'grid' } });
  assert.deepEqual(gridOnMobile.slides.map((slide) => slide.dataset.mobileBleedEligible), ['false', 'false', 'false']);
});

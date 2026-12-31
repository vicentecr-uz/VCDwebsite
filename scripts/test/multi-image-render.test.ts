import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { renderAstro } from './lib/astroComponents.mjs';

const window = new Window({ url: 'http://localhost/', width: 1440, height: 900 });
Object.assign(globalThis, {
  window,
  document: window.document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  CSS: window.CSS,
  requestAnimationFrame: window.requestAnimationFrame.bind(window),
  cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
});
const { mountInsertedSection } = await import('../../src/scripts/devSectionMount');

const component = new URL('../../src/components/project/ProjectMultiImage.astro', import.meta.url);
const items = ['a', 'b', 'c'].map((id) => ({ id, src: `${id}.jpg`, alt: id }));
const ROOT_ATTRS = [
  'data-multi-image-layout', 'data-match-height', 'data-project-image-carousel', 'data-carousel-settings',
  'data-orientation', 'data-height-mode', 'data-dots-placement', 'data-scroll-pinned',
];
const LAYOUT_CLASSES = ['project-image-grid', 'project-image-carousel', 'project-image-grid--match-height'];

async function both(section: Record<string, unknown>) {
  const holder = document.createElement('div');
  holder.innerHTML = await renderAstro(component, { props: { ...section, items } });
  const rendered = holder.querySelector<HTMLElement>('[data-multi-image]')!;
  const mounted = mountInsertedSection({ id: 'set', items, ...section }, 'fixture', 0);
  return { rendered, mounted, script: holder.querySelector('script:not([type])') };
}

const normalizedStyle = (raw: string | null) => {
  const probe = document.createElement('div');
  probe.setAttribute('style', raw ?? '');
  return probe.style.cssText;
};

const rootShape = (root: HTMLElement) => ({
  classes: LAYOUT_CLASSES.filter((name) => root.classList.contains(name)),
  attrs: Object.fromEntries(ROOT_ATTRS.map((name) => [name, root.getAttribute(name)])),
  style: normalizedStyle(root.getAttribute('style')),
  bleed: [...root.querySelectorAll<HTMLElement>('[data-carousel-slide]')].map((slide) => slide.dataset.mobileBleedEligible),
  slideClass: [...root.querySelectorAll<HTMLElement>('[data-carousel-slide]')].map((slide) => slide.classList.contains('project-image-carousel__slide')),
  track: root.querySelector('.project-image-carousel__track')!.hasAttribute('data-carousel-track'),
});

for (const [label, section] of [
  ['a grid with a carousel on mobile', { type: 'imageGrid', layout: { mobile: 'carousel' }, columns: { desktop: 2, tablet: 2, mobile: 1 }, defaultAspectRatio: '4:3' }],
  ['a carousel shown as a grid', { type: 'imageCarousel', layout: { desktop: 'grid' }, dotsPlacement: 'over', maxHeightVh: 60 }],
  ['a carousel shown as a grid with a carousel on mobile', { type: 'imageCarousel', layout: { desktop: 'grid', mobile: 'carousel' }, matchHeight: true }],
  ['a plain grid', { type: 'imageGrid', columns: 3, defaultAspectRatio: '4:3' }],
  ['a plain carousel', { type: 'imageCarousel', heightMode: 'tallest' }],
] as const) {
  test(`the client mount matches the component for ${label}`, async () => {
    const { rendered, mounted, script } = await both(section);
    assert.deepEqual(rootShape(mounted), rootShape(rendered));
    const mixed = rendered.hasAttribute('data-multi-image-layout');
    assert.equal(Boolean(script?.textContent?.includes('vcdMultiImageLayout')), mixed);
  });
}

test('unset width follows the mobile layout and explicit full width stays full', async () => {
  for (const [section, width] of [
    [{ type: 'imageCarousel' }, 'text'],
    [{ type: 'imageGrid', layout: { mobile: 'carousel' } }, 'text'],
    [{ type: 'imageGrid' }, 100],
    [{ type: 'imageCarousel', layout: { mobile: 'grid' } }, 100],
    [{ type: 'imageCarousel', constrained: { mobile: 100 } }, 100],
  ] as const) {
    const { rendered, mounted } = await both(section);
    assert.deepEqual(JSON.parse(mounted.dataset.devGridConstrained!), { desktop: 100, tablet: 100, mobile: width });
    assert.deepEqual(rootShape(rendered), rootShape(mounted));
    assert.equal(rendered.style.getPropertyValue('--project-image-grid-width-mobile').includes('--page-text-max-width'), width === 'text');
  }
});

test('single images and videos mount at the rendered width without inventing an override', async () => {
  const image = new URL('../../src/components/project/ProjectImage.astro', import.meta.url);
  for (const src of ['photo.jpg', 'clip.webm']) {
    const holder = document.createElement('div');
    holder.innerHTML = await renderAstro(image, { props: { src } });
    const rendered = holder.querySelector<HTMLElement>('.project-media')!;
    const mounted = mountInsertedSection({ type: 'image', src }, 'fixture', 0).querySelector<HTMLElement>('.project-media')!;
    assert.deepEqual(JSON.parse(mounted.dataset.devConstrained!), { desktop: 100, tablet: 100, mobile: 'text' });
    assert.deepEqual(JSON.parse(mounted.dataset.devImageConstrainedAuthored!), {});
    for (const frame of [rendered, mounted]) {
      assert.equal(frame.dataset.mobileBleedEligible, 'false');
      assert.match(frame.style.getPropertyValue('--project-image-grid-width-mobile'), /--page-text-max-width/);
    }
  }
});

test('lead images keep the inset switch available even after choosing full bleed', async () => {
  const image = new URL('../../src/components/project/ProjectImage.astro', import.meta.url);
  for (const mobileInset of [true, false]) {
    const holder = document.createElement('div');
    holder.innerHTML = await renderAstro(image, { props: { kind: 'lead', src: 'photo.jpg', mobileInset } });
    const lead = holder.querySelector<HTMLElement>('.project-image')!;
    assert.equal(lead.dataset.mobileInset, String(mobileInset));
    assert.equal(lead.dataset.mobileBleedEligible, 'true');
  }
});

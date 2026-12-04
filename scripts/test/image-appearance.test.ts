import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { applyCropChange } from '../../astro.config.mjs';
import { imageAppearanceAttrs, readImageAppearance, resolveImageAppearance } from '../../src/lib/imageAppearance.mjs';
import { listingCardForGrid } from '../dev-api-plugins.mjs';
import { mountInsertedSection } from '../../src/scripts/devSectionMount';

test('legacy defaults differ per surface and explicit false is honoured', () => {
  expect(resolveImageAppearance({}, 'project')).toEqual({ outline: false, rounded: false });
  expect(resolveImageAppearance({}, 'stage')).toEqual({ outline: true, rounded: true });
  expect(resolveImageAppearance({ outline: false, rounded: false }, 'stage')).toEqual({ outline: false, rounded: false });
  expect(resolveImageAppearance({ outline: true }, 'project')).toEqual({ outline: true, rounded: false });
  expect(imageAppearanceAttrs({ outline: true }, 'project', true)).toEqual({});
});

test('writer stores explicit booleans, rejects non-booleans and video', () => {
  const document = { sections: [{ type: 'image', src: 'a.jpg' }, { type: 'image', src: 'a.mp4' }], listings: { home: { image: 'a.jpg' } } };
  expect(applyCropChange(document, { path: ['sections', 0], outline: true, rounded: false }).ok).toBe(true);
  expect(document.sections[0]).toMatchObject({ outline: true, rounded: false });
  expect(applyCropChange(document, { path: ['sections', 0], outline: 'yes' }).ok).toBe(false);
  expect(applyCropChange(document, { path: ['sections', 1], outline: true }).ok).toBe(false);
  expect(applyCropChange(document, { path: ['listings', 'home'], rounded: false }).ok).toBe(true);
  expect((document.listings.home as Record<string, unknown>).rounded).toBe(false);
  expect(listingCardForGrid('home', { image: 'a.jpg' }, document.listings.home).rounded).toBe(false);
});

test('mounted sections expose effective appearance; video gets none', () => {
  const win = new Window();
  const previous = globalThis.document;
  // @ts-expect-error happy-dom document for the mount-only DOM test.
  globalThis.document = win.document;
  try {
    const cases: [Record<string, unknown>, unknown][] = [
      [{ type: 'image', src: 'a.jpg', outline: true }, { outline: true, rounded: false }],
      [{ type: 'imageGrid', items: [{ src: 'a.jpg', rounded: true }] }, { outline: false, rounded: true }],
      [{ type: 'imageCarousel', items: [{ src: 'a.jpg' }] }, { outline: false, rounded: false }],
      [{ type: 'image', src: 'a.mp4', outline: true }, null],
    ];
    for (const [section, expected] of cases) {
      const target = mountInsertedSection(section, 'p', 0).querySelector<HTMLElement>('[data-dev-image-target]')!;
      expect(readImageAppearance(target)).toEqual(expected);
    }
  } finally {
    globalThis.document = previous;
  }
});

test('uncropped lead and figure images carry outline and radius on the img itself', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../src/styles/project.css', import.meta.url), 'utf8');
  const rule = (needle: string) => css.split('}').find((block) => block.includes(needle) && block.includes('> img'))!;
  const outline = rule("data-image-outline]:not(");
  expect(outline).toContain('outline: 1px solid transparent');
  expect(outline).toContain('transition: outline-color 200ms ease-out, border-radius 200ms ease-out');
  expect(rule("data-image-outline='true']:not(")).toContain('outline-color: var(--site-image-outline)');
  expect(outline).toContain('outline-offset: -1px');
  expect(outline).toContain('.project-media--placeholder');
  expect(outline).toContain('data-site-media-neutral');
  expect(rule("data-image-rounded='true']:not(")).toContain('border-radius: var(--radius-card-smooth)');
  const rounded = rule("data-image-rounded]:not(");
  expect(rounded).toContain('border-radius: 0px');
  expect(rounded).toContain('corner-shape: var(--squircle-shape)');
  expect(rounded).toContain('data-site-media-neutral');

  expect(css).toContain("[data-site-media-neutral]::after {\n  transition: none !important;");

  const win = new Window();
  const previous = globalThis.document;
  // @ts-expect-error happy-dom document for the mount-only DOM test.
  globalThis.document = win.document;
  try {
    for (const section of [{ type: 'image', src: 'a.jpg', outline: true, rounded: true }]) {
      const mounted = mountInsertedSection(section, 'p', 0);
      const owner = mounted.querySelector<HTMLElement>('[data-image-outline]')!;
      expect(owner.dataset.imageOutline).toBe('true');
      expect(owner.querySelector(':scope > img, :scope > .project-crop-clip > img')).not.toBeNull();
      expect(owner.querySelector(':scope > video')).toBeNull();
    }
  } finally {
    globalThis.document = previous;
  }
});

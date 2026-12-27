import { expect, test } from 'bun:test';
import { applyCropChange, applyGridChange } from '../../astro.config.mjs';
import { imageGridGapStyle, normalizeImageGridGap, normalizeImageVariants, resolveImageGridConstrained, resolveImageGridGap } from '../../src/lib/responsiveImage';

const desktop = { aspect: '4:3', cx: 0.4, cy: 0.6, w: 1.2 };
const path = ['sections', 0];
const imageDocument = () => ({ sections: [{ src: 'image.jpg', variants: { desktop: { ...desktop } } }] });
const reload = (document: any) => JSON.parse(JSON.stringify(document));
const resolve = (document: any) => normalizeImageVariants(document.sections[0].variants, '1:1', { width: 1600, height: 900 });

test('saved desktop crop and unlocked zoom inherit through reload and subsequent edits', () => {
  let document = imageDocument();
  expect(applyCropChange(document, { path, variants: { desktop, tablet: {}, mobile: {} } }).ok).toBe(true);
  document = reload(document);
  expect(resolve(document)).toEqual({ desktop, tablet: desktop, mobile: desktop });
  const next = { ...desktop, cy: 0.7, w: 1.4 };
  expect(applyCropChange(document, { path, variants: { desktop: next } }).ok).toBe(true);
  expect(resolve(reload(document)).mobile).toEqual(next);
});

test('aspect and crop reset independently and inherit future upstream changes', () => {
  let document: any = imageDocument();
  expect(applyCropChange(document, { path, variants: {
    tablet: { aspect: '1:1', cx: 0.2, cy: 0.3, w: 0.6 }, mobile: { aspect: '3:4' },
  } }).ok).toBe(true);
  expect(resolve(document).mobile).toEqual({ aspect: '3:4', cx: 0.2, cy: 0.3, w: 0.6 });
  expect(applyCropChange(document, { path, variants: { tablet: { aspect: '1:1' }, mobile: {} } }).ok).toBe(true);
  document = reload(document);
  expect(document.sections[0].variants.tablet).toEqual({ aspect: '1:1' });
  expect(document.sections[0].variants.mobile).toBeUndefined();
  expect(resolve(document).mobile).toEqual({ ...desktop, aspect: '1:1' });
  expect(applyCropChange(document, { path, variants: { desktop: { ...desktop, cx: 0.8 } } }).ok).toBe(true);
  expect(resolve(reload(document)).mobile).toEqual({ ...desktop, aspect: '1:1', cx: 0.8 });
  expect(applyCropChange(document, { path, variants: { tablet: {} } }).ok).toBe(true);
  expect(resolve(reload(document)).mobile.aspect).toBe('4:3');
});

test('explicit equal crop remains an override while another setting inherits', () => {
  const document: any = imageDocument();
  expect(applyCropChange(document, { path, variants: { tablet: { cx: desktop.cx, cy: desktop.cy, w: desktop.w } } }).ok).toBe(true);
  expect(applyCropChange(document, { path, variants: { desktop: { ...desktop, aspect: '16:9', cx: 0.8 } } }).ok).toBe(true);
  expect(resolve(reload(document)).mobile).toEqual({ ...desktop, aspect: '16:9' });
});

test('width Save preserves sparse inheritance and equal explicit overrides', () => {
  let document: any = imageDocument();
  expect(applyCropChange(document, { path, constrained: { desktop: 80, tablet: 80 } }).ok).toBe(true);
  expect(document.sections[0].constrained).toEqual({ desktop: 80, tablet: 80 });
  expect(applyCropChange(document, { path, constrained: { desktop: 60, tablet: 80 } }).ok).toBe(true);
  expect(resolveImageGridConstrained(reload(document).sections[0].constrained)).toEqual({ desktop: 60, tablet: 80, mobile: 80 });
  expect(applyCropChange(document, { path, constrained: { desktop: 60 } }).ok).toBe(true);
  document = reload(document);
  expect(resolveImageGridConstrained(document.sections[0].constrained)).toEqual({ desktop: 60, tablet: 60, mobile: 60 });
  expect(applyCropChange(document, { path, constrained: {} }).ok).toBe(true);
  expect(document.sections[0].constrained).toBeUndefined();
});

test('undo and redo restore ownership even when resolved crops match', () => {
  const document: any = imageDocument();
  const inherited = { desktop, tablet: {}, mobile: {} };
  const explicit = { desktop, tablet: desktop, mobile: {} };
  for (const variants of [explicit, inherited, explicit, inherited]) {
    expect(applyCropChange(document, { path, variants }).ok).toBe(true);
    expect(Boolean(reload(document).sections[0].variants.tablet)).toBe(variants === explicit);
    expect(resolve(document).mobile).toEqual(desktop);
  }
});

test('invalid sparse input fails before clearing crops or replacing the image', () => {
  const invalid = [null, [], 'bad', {}, { wide: {} }, { mobile: [] }, { mobile: null },
    { tablet: { w: 0 } }, { tablet: { cx: NaN } }, { tablet: { cy: Infinity } },
    { tablet: { w: '1' } }, { tablet: { aspect: 'bad' } }, { tablet: { extra: 1 } }];
  for (const key of ['variants', 'hoverVariants']) {
    for (const value of invalid) {
      const document = imageDocument();
      const before = structuredClone(document);
      expect(applyCropChange(document, { path, src: 'replacement.jpg', clearVariants: true, [key]: value }).ok).toBe(false);
      expect(document).toEqual(before);
    }
  }
});

test('invalid responsive widths cannot silently become full-width overrides', () => {
  for (const constrained of [[], null, { desktop: 'bad' }, { wide: 80 }, { tablet: NaN }, { tablet: 20 }]) {
    const document = imageDocument();
    const before = structuredClone(document);
    expect(applyCropChange(document, { path, src: 'replacement.jpg', constrained }).ok).toBe(false);
    expect(document).toEqual(before);
  }
});

test('linked cover and hover aspect resets remove local aspects while preserving independent crops', () => {
  const cover = { ...desktop, aspect: '1:1' };
  const hover = { ...desktop, cx: 0.1, aspect: '1:1' };
  const document: any = { sections: [{ image: 'cover.jpg', hoverImage: 'hover.jpg',
    variants: { desktop, tablet: cover }, hoverVariants: { desktop, tablet: hover } }] };
  expect(applyCropChange(document, { path, variants: { tablet: { cx: cover.cx, cy: cover.cy, w: cover.w } } }).ok).toBe(true);
  expect(document.sections[0].hoverVariants.tablet).toEqual({ cx: 0.1, cy: desktop.cy, w: desktop.w });
  expect(applyCropChange(document, { path, hoverVariants: { tablet: {}, mobile: {} } }).ok).toBe(true);
  expect(document.sections[0].hoverVariants).toEqual({ desktop });
  expect(document.sections[0].variants.tablet).toEqual({ cx: cover.cx, cy: cover.cy, w: cover.w });
  expect(applyCropChange(document, { path, variants: { desktop, tablet: {}, mobile: {} }, hoverVariants: { desktop, tablet: {}, mobile: {} } }).ok).toBe(true);
  expect(reload(document).sections[0].variants).toEqual({ desktop });
  expect(reload(document).sections[0].hoverVariants).toEqual({ desktop });
});

test('grid gap defaults to full on desktop and tablet and half on mobile without inheriting', () => {
  expect(resolveImageGridGap(undefined)).toEqual({ desktop: 'full', tablet: 'full', mobile: 'half' });
  expect(resolveImageGridGap({ mobile: 'full' })).toEqual({ desktop: 'full', tablet: 'full', mobile: 'full' });
  expect(resolveImageGridGap({ desktop: 'half', tablet: 'half' })).toEqual({ desktop: 'half', tablet: 'half', mobile: 'half' });
  expect(resolveImageGridGap({ desktop: 'full', tablet: 'full' }).mobile).toBe('half');
  expect(resolveImageGridGap({ desktop: 'wide', mobile: 3 })).toEqual({ desktop: 'full', tablet: 'full', mobile: 'half' });
});

test('grid gap emits a style variable only where it leaves the default', () => {
  expect(imageGridGapStyle(resolveImageGridGap(undefined))).toBe('');
  expect(imageGridGapStyle(resolveImageGridGap({ mobile: 'full' }))).toBe('--project-image-grid-gap-mobile:var(--space-unit)');
  expect(imageGridGapStyle(resolveImageGridGap({ desktop: 'half', tablet: 'half' }))).toBe(
    '--project-image-grid-gap-desktop:calc(var(--space-unit) * 0.5);--project-image-grid-gap-tablet:calc(var(--space-unit) * 0.5)',
  );
});

test('grid gap normaliser drops defaults and rejects unknown values', () => {
  expect(normalizeImageGridGap({ desktop: 'full', tablet: 'full', mobile: 'half' })).toEqual({});
  expect(normalizeImageGridGap({ desktop: 'half', tablet: 'full', mobile: 'full' })).toEqual({ desktop: 'half', mobile: 'full' });
  expect(normalizeImageGridGap(undefined)).toEqual({});
  expect(normalizeImageGridGap({ mobile: 'quarter' })).toBeNull();
  expect(normalizeImageGridGap({ phone: 'half' })).toBeNull();
  expect(normalizeImageGridGap('half')).toBeNull();
});

test('grid Save stores only non-default gaps and removes the field when all are default', () => {
  const document: any = { sections: [{ type: 'imageGrid', columns: 2, items: [{ id: 'a', src: 'a.jpg' }] }] };
  const change = {
    path,
    columns: { desktop: 2, tablet: 2, mobile: 1 },
    constrained: { desktop: 100, tablet: 100, mobile: 100 },
    defaultAspectRatio: '4:3',
  };
  expect(applyGridChange(document, { ...change, gap: { desktop: 'full', tablet: 'full', mobile: 'full' } }).ok).toBe(true);
  expect(document.sections[0].gap).toEqual({ mobile: 'full' });
  expect(resolveImageGridGap(reload(document).sections[0].gap)).toEqual({ desktop: 'full', tablet: 'full', mobile: 'full' });
  expect(applyGridChange(document, { ...change, gap: { desktop: 'half', tablet: 'full', mobile: 'half' } }).ok).toBe(true);
  expect(document.sections[0].gap).toEqual({ desktop: 'half' });
  expect(resolveImageGridGap(reload(document).sections[0].gap).mobile).toBe('half');
  expect(applyGridChange(document, { ...change, gap: { desktop: 'full', tablet: 'full', mobile: 'half' } }).ok).toBe(true);
  expect('gap' in document.sections[0]).toBe(false);
  expect(applyGridChange(document, { ...change, gap: { mobile: 'quarter' } }).ok).toBe(false);
});

test('replacing a placeholder clears only the default label on the replaced item', () => {
  const items = ['Placeholder', 'Annotated sketch', 'Placeholder'].map((alt, index) => ({
    id: String(index), src: 'placeholder.svg', alt,
  }));
  const data = { sections: [{ type: 'imageCarousel', items }] };
  for (const index of [0, 1]) {
    const change = { path: ['sections', 0, 'items', index], src: 'image.jpg' };
    expect(applyCropChange(data, change).ok).toBe(true);
  }
  expect(items.map(item => item.alt)).toEqual(['', 'Annotated sketch', 'Placeholder']);
  for (const index of [0, 1]) {
    const undo = { path: ['sections', 0, 'items', index], src: 'placeholder.svg' };
    expect(applyCropChange(data, undo).ok).toBe(true);
  }
  expect(items.map(item => item.alt)).toEqual(['Placeholder', 'Annotated sketch', 'Placeholder']);
});

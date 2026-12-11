import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMultiImageChange } from '../../astro.config.mjs';

const path = ['sections', 0];
const items = [{ id: 'a', src: 'a.jpg' }, { id: 'b', src: 'b.jpg' }, { id: 'c', src: 'c.jpg' }];
const grid = { columns: { desktop: 2, tablet: 2, mobile: 1 }, gap: { desktop: 'full', tablet: 'full', mobile: 'half' }, matchHeight: false, layouts: {} };
const carousel = { orientation: 'horizontal', heightMode: 'dynamic', maxHeightVh: 0, scrollPinned: false, dotsPlacement: 'outside', visible: ['a', 'b', 'c'], breakpoints: null };
const shared = { constrained: { desktop: 100, tablet: 100, mobile: 100 }, defaultAspectRatio: '4:3' };

test('one change writes layout, grid and carousel settings together', () => {
  const document: any = { sections: [{ type: 'imageGrid', items: structuredClone(items) }] };
  const result = applyMultiImageChange(document, {
    path,
    layout: { mobile: 'carousel' },
    grid: { ...grid, columns: { desktop: 3, tablet: 2, mobile: 1 } },
    carousel: { ...carousel, dotsPlacement: 'over', breakpoints: { mobile: { heightMode: 'tallest' } } },
    ...shared,
  });
  assert.equal(result.ok, true);
  const section = document.sections[0];
  assert.deepEqual(section.layout, { mobile: 'carousel' });
  assert.deepEqual(section.columns, { desktop: 3, tablet: 2, mobile: 1 });
  assert.equal(section.dotsPlacement, 'over');
  assert.deepEqual(section.breakpoints, { mobile: { heightMode: 'tallest' } });
  assert.equal(section.orientation, 'horizontal');
  assert.equal(section.defaultAspectRatio, '4:3');
});

test('a set size is kept even when it equals what it would inherit, and an empty layout is dropped', () => {
  const document: any = { sections: [{ type: 'imageCarousel', items: structuredClone(items), layout: { mobile: 'grid' } }] };
  assert.equal(applyMultiImageChange(document, { path, layout: { desktop: 'carousel', tablet: 'carousel' }, carousel, ...shared }).ok, true);
  assert.deepEqual(document.sections[0].layout, { desktop: 'carousel', tablet: 'carousel' });
  assert.equal(applyMultiImageChange(document, { path, layout: null, carousel, ...shared }).ok, true);
  assert.equal('layout' in document.sections[0], false);
  assert.equal(applyMultiImageChange(document, { path, layout: {}, carousel, ...shared }).ok, true);
  assert.equal('layout' in document.sections[0], false);
});

test('settings of a layout not sent are left untouched, and visibility keeps the type’s stored shape', () => {
  const document: any = { sections: [{
    type: 'imageCarousel',
    items: structuredClone(items),
    columns: { desktop: 4, tablet: 3, mobile: 2 },
    matchHeight: true,
    visible: ['c', 'a'],
  }] };
  assert.equal(applyMultiImageChange(document, { path, layout: null, carousel: { ...carousel, visible: ['b', 'a'] }, ...shared, defaultAspectRatio: 'original' }).ok, true);
  const section = document.sections[0];
  assert.deepEqual(section.columns, { desktop: 4, tablet: 3, mobile: 2 });
  assert.equal(section.matchHeight, true);
  assert.deepEqual(section.visible, ['b', 'a']);
  assert.equal('layouts' in section, false);
  assert.equal('defaultAspectRatio' in section, false);

  const gridDocument: any = { sections: [{ type: 'imageGrid', items: structuredClone(items), heightMode: 'tallest', layouts: { mobile: { visible: ['c'] } } }] };
  assert.equal(applyMultiImageChange(gridDocument, {
    path,
    layout: { mobile: 'carousel' },
    grid: { ...grid, layouts: { mobile: { visible: ['b'] } } },
    carousel: { ...carousel, visible: ['a'], breakpoints: { mobile: { visible: ['a'], dotsPlacement: 'hidden' } } },
    ...shared,
  }).ok, true);
  const gridSection = gridDocument.sections[0];
  assert.deepEqual(gridSection.layouts, { mobile: { visible: ['b'] } });
  assert.equal('visible' in gridSection, false);
  assert.deepEqual(gridSection.breakpoints, { mobile: { dotsPlacement: 'hidden' } });
  assert.equal('heightMode' in gridSection, false);
});

test('the shared width follows the block type’s own rule when the other layout is also sent', () => {
  const document: any = { sections: [{ type: 'imageCarousel', items: structuredClone(items) }] };
  assert.equal(applyMultiImageChange(document, { path, layout: { desktop: 'grid', mobile: 'carousel' }, grid, carousel, ...shared }).ok, true);
  assert.equal('constrained' in document.sections[0], false);
  assert.deepEqual(document.sections[0].columns, grid.columns);
});

test('the write validates layout values, the type’s own settings and the nested carousel rule', () => {
  const document: any = { sections: [{ type: 'imageGrid', items: [...structuredClone(items), { id: 'n', type: 'imageCarousel', items: [{ id: 'x', src: 'x.jpg' }] }] }] };
  const before = structuredClone(document);
  assert.deepEqual(applyMultiImageChange(document, { path, layout: { phone: 'grid' }, grid, ...shared }), { ok: false, error: 'Use grid or carousel for each display width.' });
  assert.equal(applyMultiImageChange(document, { path, layout: { mobile: 'list' }, grid, ...shared }).ok, false);
  assert.deepEqual(applyMultiImageChange(document, { path, layout: { mobile: 'carousel' }, grid, carousel, ...shared }), { ok: false, error: 'This grid contains a carousel' });
  assert.equal(applyMultiImageChange(document, { path, layout: null, carousel, ...shared }).ok, false);
  assert.equal(applyMultiImageChange(document, { path, layout: null, grid: { ...grid, columns: { desktop: 9, tablet: 2, mobile: 1 } }, ...shared }).ok, false);
  assert.deepEqual(document, before);
  assert.equal(applyMultiImageChange(document, { path, layout: { mobile: 'grid' }, grid, ...shared }).ok, true);
  assert.deepEqual(document.sections[0].layout, { mobile: 'grid' });
});

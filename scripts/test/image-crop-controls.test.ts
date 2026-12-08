import { expect, test } from 'bun:test';
import { renderAstro } from './lib/astroComponents.mjs';

const componentPath = new URL('../../src/components/project/ImageCropControls.astro', import.meta.url);

const expectedControls = [
  'data-crop-preview',
  'data-crop-image',
  'data-crop-center-x',
  'data-crop-center-y',
  'data-crop-fit',
  'data-crop-constraint',
  'data-crop-resize="n"',
  'data-crop-resize="s"',
  'data-crop-resize="e"',
  'data-crop-resize="w"',
  'data-crop-resize="ne"',
  'data-crop-resize="nw"',
  'data-crop-resize="se"',
  'data-crop-resize="sw"',
];

test('image crop controls keep the tuner controls when cropLabel is supplied', async () => {
  const html = await renderAstro(componentPath, {
    props: { imageSrc: '/image.jpg' },
    slots: { cropLabel: '<span data-custom-crop-label>Custom crop</span>' },
  });

  expect(html).toContain('data-custom-crop-label');
  for (const control of expectedControls) expect(html).toContain(control);
});

test('image crop controls render the default crop label and complete tuner', async () => {
  const html = await renderAstro(componentPath, { props: { imageSrc: '/image.jpg' } });

  expect(html).toContain('>Crop</span>');
  for (const control of expectedControls) expect(html).toContain(control);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { addPadding, findCropBounds } from '../../src/lib/cropBounds';
import { imageLensBounds } from '../../src/lib/imageLensBounds';
import {
  imageVariantSettingSource,
  resetImageVariantSetting,
  setImageVariantSetting,
} from '../../src/lib/imageVariantInheritance';
import {
  coverWidthFraction,
  normalizeImageVariants,
  type ImageVariant,
  type ImageViewport,
} from '../../src/lib/responsiveImage';
import { chipContrastFill, type Rgba } from '../../src/scripts/chipContrast';

const viewportArb = fc.constantFrom<ImageViewport>('desktop', 'tablet', 'mobile');
const aspectArb = fc.constantFrom('original', '16:9', '4:3', '1:1', '3:4', '9:16');

test('addPadding always stays inside image bounds and never shrinks the crop rect', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 4000 }),
      fc.integer({ min: 1, max: 4000 }),
      fc.double({ min: 0, max: 100, noNaN: true }),
      (width, height, percent) => {
        const left = Math.floor(width * 0.2);
        const right = Math.min(width - 1, Math.max(left, Math.floor(width * 0.7)));
        const top = Math.floor(height * 0.2);
        const bottom = Math.min(height - 1, Math.max(top, Math.floor(height * 0.7)));
        const rect = { left, top, right, bottom };
        const padded = addPadding(rect, width, height, percent);

        assert.ok(padded.left >= 0 && padded.top >= 0);
        assert.ok(padded.right <= width - 1 && padded.bottom <= height - 1);
        assert.ok(padded.left <= rect.left && padded.top <= rect.top);
        assert.ok(padded.right >= rect.right && padded.bottom >= rect.bottom);
      },
    ),
    { numRuns: 200 },
  );
});

test('findCropBounds returns valid in-range bounds for arbitrary RGBA buffers', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 16 }),
      fc.integer({ min: 1, max: 16 }),
      fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
      (width, height, fillRgb, alpha) => {
        const data = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < data.length; i += 4) {
          data[i] = fillRgb;
          data[i + 1] = fillRgb;
          data[i + 2] = fillRgb;
          data[i + 3] = alpha;
        }
        const { bounds, confidence } = findCropBounds(data, width, height);
        assert.ok(bounds.left >= 0 && bounds.top >= 0);
        assert.ok(bounds.right <= width - 1 && bounds.bottom <= height - 1);
        assert.ok(bounds.left <= bounds.right && bounds.top <= bounds.bottom);
        assert.ok(confidence >= 0 && confidence <= 1);
      },
    ),
    { numRuns: 100 },
  );
});

test('imageLensBounds produces finite, non-negative padding/reach/boundaryRadius for valid inputs', () => {
  fc.assert(
    fc.property(
      fc.record({
        width: fc.double({ min: 64, max: 4000, noNaN: true }),
        height: fc.double({ min: 64, max: 4000, noNaN: true }),
        diameter: fc.double({ min: 16, max: 600, noNaN: true }),
        depth: fc.double({ min: 0, max: 60, noNaN: true }),
        edgeWidth: fc.double({ min: 0, max: 40, noNaN: true }),
        refraction: fc.double({ min: 0, max: 3, noNaN: true }),
        zoom: fc.double({ min: 0.25, max: 8, noNaN: true }),
        gap: fc.double({ min: 0, max: 120, noNaN: true }),
      }),
      (input) => {
        const out = imageLensBounds(input);
        for (const value of Object.values(out)) assert.ok(Number.isFinite(value));
        assert.ok(out.padding >= 12);
        assert.ok(out.reach >= 1);
        assert.ok(out.boundaryRadius >= 0);
        assert.ok(out.footprint > 0);
      },
    ),
    { numRuns: 200 },
  );
});

test('coverWidthFraction and normalizeImageVariants stay within valid ranges', () => {
  fc.assert(
    fc.property(
      aspectArb,
      fc.double({ min: 0.1, max: 10, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0.05, max: 1, noNaN: true }),
      (aspect, srcAspect, cx, cy, w) => {
        const fraction = coverWidthFraction(aspect, srcAspect);
        assert.ok(fraction > 0 && fraction <= 1);

        const normalized = normalizeImageVariants(
          { desktop: { aspect, cx, cy, w } },
          '4:3',
          { width: Math.round(srcAspect * 1000), height: 1000 },
        );
        for (const vp of ['desktop', 'tablet', 'mobile'] as const) {
          assert.equal(normalized[vp].aspect, aspect);
          assert.equal(normalized[vp].cx, cx);
          assert.equal(normalized[vp].cy, cy);
          assert.equal(normalized[vp].w, w);
        }
      },
    ),
    { numRuns: 150 },
  );
});

test('setImageVariantSetting followed by resetImageVariantSetting restores inheritance', () => {
  fc.assert(
    fc.property(
      viewportArb,
      fc.constantFrom<'aspect' | 'crop'>('aspect', 'crop'),
      aspectArb,
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0.1, max: 1, noNaN: true }),
      (viewport, setting, aspect, cx, cy, w) => {
        const base = { desktop: { aspect: '16:9', cx: 0.5, cy: 0.5, w: 1 } };
        const value: ImageVariant = { aspect, cx, cy, w };
        const updated = setImageVariantSetting(base, viewport, setting, value);
        assert.equal(imageVariantSettingSource(updated, viewport, setting), viewport);

        const reset = resetImageVariantSetting(updated, viewport, setting);
        if (viewport === 'desktop') {
          assert.equal(imageVariantSettingSource(reset, viewport, setting), undefined);
        } else {
          assert.equal(imageVariantSettingSource(reset, viewport, setting), 'desktop');
        }
      },
    ),
    { numRuns: 150 },
  );
});

test('chipContrastFill always returns a valid fill color and bounded opacity', () => {
  const rgbaArb = fc.record<Rgba>({
    r: fc.integer({ min: 0, max: 255 }),
    g: fc.integer({ min: 0, max: 255 }),
    b: fc.integer({ min: 0, max: 255 }),
    a: fc.constant(1),
  });

  fc.assert(
    fc.property(
      fc.uint8Array({ minLength: 4, maxLength: 64 }).map((arr) => new Uint8ClampedArray(arr)),
      rgbaArb,
      fc.array(fc.double({ min: 0.5, max: 1.5, noNaN: true }), { minLength: 1, maxLength: 3 }),
      (pixels, ink, brightness) => {
        const { color, opacity } = chipContrastFill(pixels, ink, brightness);
        assert.ok(color === 0 || color === 255);
        assert.ok(Number.isFinite(opacity));
        assert.ok(opacity >= 0 && opacity <= 1);
      },
    ),
    { numRuns: 150 },
  );
});

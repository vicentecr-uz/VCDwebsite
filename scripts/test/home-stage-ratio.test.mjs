import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HOME_STAGE_RATIO_DEFAULTS,
  homeStageRatioChangeError,
  homeStageRatioVars,
  isHomeStageRatio,
  minimizeSlideStageRatio,
  resolveHomeStageRatio,
  resolveSlideStageRatio,
  slideStageRatioSource,
} from '../../src/lib/homeStageRatio.mjs';

test('defaults', () => {
  assert.deepEqual(HOME_STAGE_RATIO_DEFAULTS, { desktop: '4:3', tablet: '16:10', mobile: '16:10' });
  assert.deepEqual(resolveHomeStageRatio(undefined), HOME_STAGE_RATIO_DEFAULTS);
});

test('partial and invalid values fall back per key', () => {
  assert.deepEqual(resolveHomeStageRatio({ desktop: '16:9', tablet: 'original', mobile: 'x' }), { desktop: '16:9', tablet: '16:10', mobile: '16:10' });
  assert.equal(isHomeStageRatio('original'), false);
  assert.equal(isHomeStageRatio('6:1'), false);
  assert.equal(isHomeStageRatio('16:9'), true);
  assert.equal(isHomeStageRatio('1.5:1'), true);
});

test('a slide falls back to the page default, then the constants', () => {
  const page = { desktop: '16:9' };
  assert.deepEqual(resolveSlideStageRatio({ tablet: '1:1', mobile: 'original' }, page), { desktop: '16:9', tablet: '1:1', mobile: '1:1' });
  assert.deepEqual(resolveSlideStageRatio(undefined, undefined), HOME_STAGE_RATIO_DEFAULTS);
});

test('vars', () => {
  const vars = Object.fromEntries(homeStageRatioVars({ desktop: '4:3', tablet: '16:10', mobile: '1:1' }));
  assert.equal(vars['--home-stage-ratio-tablet'], '16 / 10');
  assert.equal(vars['--home-stage-ratio-num-tablet'], '1.6');
  assert.equal(vars['--home-stage-ratio-num-mobile'], '1');
  assert.equal(Object.keys(vars).length, 6);
});

test('change errors', () => {
  assert.equal(homeStageRatioChangeError({ desktop: '16:9' }), null);
  assert.equal(homeStageRatioChangeError({}), null);
  for (const bad of [{ desktop: 'original' }, { desktop: '16:9', wide: '2:1' }, { desktop: '1:3' }, null, [], '4:3']) {
    assert.equal(homeStageRatioChangeError(bad), 'Use a supported stage ratio.');
  }
});

test('home.css has no hardcoded stage ratio outside the var fallbacks', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../../src/styles/home.css', import.meta.url), 'utf8');
  const stripped = css.replace(/var\(--home-stage-ratio(?:-num)?-\w+, [^)]*\)/g, '');
  assert.doesNotMatch(stripped, /aspect-ratio:\s*(?:4 \/ 3|16 \/ 10)|[*/] 1\.6\b/);
});

test('a slide viewport without its own ratio inherits the nearest larger one, then the page default', () => {
  const page = { desktop: '4:3', tablet: '16:10', mobile: '16:10' };
  assert.deepEqual(resolveSlideStageRatio({ tablet: '4:3' }, page), { desktop: '4:3', tablet: '4:3', mobile: '4:3' });
  assert.deepEqual(resolveSlideStageRatio({ desktop: '16:9', mobile: '1:1' }, page), { desktop: '16:9', tablet: '16:9', mobile: '1:1' });
  assert.equal(slideStageRatioSource({ tablet: '4:3' }, 'mobile'), 'tablet');
  assert.equal(slideStageRatioSource({ tablet: '4:3' }, 'tablet'), 'tablet');
  assert.equal(slideStageRatioSource({ tablet: '4:3' }, 'desktop'), null);
  assert.equal(slideStageRatioSource({}, 'mobile'), null);
});

test('minimizing keeps only ratios that change the result', () => {
  const page = { desktop: '4:3', tablet: '16:10', mobile: '16:10' };
  assert.deepEqual(minimizeSlideStageRatio({ desktop: '4:3', tablet: '16:10', mobile: '16:10' }, page), {});
  assert.deepEqual(minimizeSlideStageRatio({ desktop: '16:9', tablet: '16:10', mobile: '16:10' }, page), { desktop: '16:9', tablet: '16:10' });
  assert.deepEqual(minimizeSlideStageRatio({ tablet: '16:10' }, { ...page, mobile: '1:1' }), { tablet: '16:10' });
  for (const own of [{ tablet: '4:3', mobile: '4:3' }, { desktop: '21:9', mobile: '1:1' }, { tablet: '16:10' }]) {
    assert.deepEqual(resolveSlideStageRatio(minimizeSlideStageRatio(own, page), page), resolveSlideStageRatio(own, page));
  }
});

import { expect, test } from 'bun:test';
import { hasWriteupTitleBlock, markWriteupTitleBlock, splitLeadingAssets } from '../../src/lib/writeupTitleBlock';

test('a leading title and date paragraph or a leading section title is the title block', () => {
  expect(hasWriteupTitleBlock([{ type: 'bodyText', paragraphs: ['Sabi<br><span class="text-subtle">16 November 2026</span>'] }])).toBe(true);
  expect(hasWriteupTitleBlock([{ type: 'sectionTitle', title: 'Rediscovering respect' }])).toBe(true);
  expect(hasWriteupTitleBlock([{ type: 'bodyText', paragraphs: ['<span class="text-emphasis">Rediscovering respect</span>'] }])).toBe(true);
});

test('plain opening paragraphs, media and empty pages have no title block', () => {
  expect(hasWriteupTitleBlock([{ type: 'bodyText', paragraphs: ['Just an opening paragraph.'] }])).toBe(false);
  expect(hasWriteupTitleBlock([{ type: 'bodyText', paragraphs: ['First', 'Later <span class="text-subtle">aside</span>'] }])).toBe(false);
  expect(hasWriteupTitleBlock([{ type: 'bodyText', paragraphs: ['Opening with <span class="text-emphasis">a stressed phrase</span>.'] }])).toBe(false);
  expect(hasWriteupTitleBlock([{ type: 'image' }, { type: 'sectionTitle', title: 'Later' }])).toBe(false);
  expect(hasWriteupTitleBlock([])).toBe(false);
});

test('marking tags only the first text block and keeps its other attributes', () => {
  const html = [
    '<div data-teaser-gate><div data-dev-project-drop-zone>',
    '<section class="project-block project-block--text project-stack--none" data-site-annotation-section-id="a"><div class="project-body-text"><p>Title</p></div></section>',
    '<section class="project-block project-block--text project-stack--group"><div class="project-body-text"><p>Body</p></div></section>',
    '</div></div>',
  ].join('');
  const marked = markWriteupTitleBlock(html);
  expect(marked.match(/data-site-title/g)).toHaveLength(1);
  expect(marked).toContain('<section data-site-title class="project-block project-block--text project-stack--none" data-site-annotation-section-id="a">');
});

test('marking reaches a section title root whose id precedes its class and skips media blocks', () => {
  const html = '<div class="project-block project-stack--none"><figure></figure></div><div id="intro" class="project-block project-block--text section-block"><h2>Intro</h2></div>';
  expect(markWriteupTitleBlock(html)).toContain('<div data-site-title id="intro" class="project-block project-block--text section-block">');
  expect(markWriteupTitleBlock('<main><p>No blocks</p></main>')).toBe('<main><p>No blocks</p></main>');
});

test('leading scripts and styles split from the content they precede', () => {
  const assets = '<script type="module" src="/a.ts"></script>\n<style>p{margin:0}</style><script>window.a = "<p>";</script>';
  const content = '<div data-dev-project-drop-zone><section></section><script>later()</script></div>';
  expect(splitLeadingAssets(`${assets} ${content}`)).toEqual([`${assets} `, content]);
  expect(splitLeadingAssets(content)).toEqual(['', content]);
  expect(splitLeadingAssets('')).toEqual(['', '']);
});

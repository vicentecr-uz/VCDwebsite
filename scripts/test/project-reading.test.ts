import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { populateCommentColumns } from '../../src/scripts/redditCommentColumns';
import { ensurePressTickerLoop } from '../../src/scripts/pressTickerSets';
import { renderAstro } from './lib/astroComponents.mjs';

const document = new Window().document as unknown as Document;

async function render(name: string, props: Record<string, unknown>) {
  const root = document.createElement('div');
  const component = new URL(`../../src/components/project/${name}.astro`, import.meta.url);
  root.innerHTML = await renderAstro(component, { props });
  return root;
}

test('a section heading carries its distinct outline label into linear reading order', async () => {
  const props = { title: 'What we learned', sectionId: 'results' };
  const heading = async (outlineLabel?: string) =>
    (await render('ProjectSectionTitle', { ...props, outlineLabel })).querySelector('h2')!.textContent;
  assert.equal(await heading('Field trials'), 'Field trials — What we learned');
  assert.equal(await heading('What we learned'), props.title);
  assert.equal(await heading(), props.title);
});

test('the HTML contains one linked card per authored comment in source order', async () => {
  const items = ['first', 'second', 'third', 'fourth'].map((author, index) => ({
    author, score: index, href: `/comment/${index}`, paragraphs: ['Same text'],
  }));
  const root = await render('ProjectRedditCommentCarousel', { items });
  assert.equal(root.querySelectorAll('article').length, items.length);
  const links = () => [...root.querySelectorAll('article a')].map(a => a.getAttribute('href'));
  assert.deepEqual(links(), items.map(i => i.href));

  const track = root.querySelector<HTMLElement>('[data-reddit-board-track]')!;
  populateCommentColumns(track);
  populateCommentColumns(track);
  assert.equal(root.querySelectorAll('article').length, items.length * 9);
  assert.deepEqual(links(), [0, 1, 2].flatMap(i => [...items.slice(i), ...items.slice(0, i)].map(item => item.href)));
  assert.equal(root.querySelectorAll('[inert] a').length, 0);
  assert.equal(root.querySelectorAll('[aria-hidden="true"] a[tabindex="-1"]').length, items.length * 2);
  root.querySelectorAll('[aria-hidden="true"], [inert]').forEach(node => node.remove());
  assert.deepEqual(links(), items.map(i => i.href));
});

test('press quotes appear once before the ticker starts', async () => {
  const items = [{ quote: 'A review', logoSrc: 'logo.svg', logoAlt: 'Journal', href: '/review' }];
  const root = await render('ProjectPressQuoteTicker', { items });
  assert.equal(root.querySelectorAll('article').length, 1);
  assert.equal(root.querySelector('a')?.getAttribute('href'), '/review');
  const track = root.querySelector<HTMLElement>('[data-press-ticker-track]')!;
  ensurePressTickerLoop(track);
  ensurePressTickerLoop(track);
  assert.equal(root.querySelectorAll('article').length, 2);
  assert.equal(root.querySelector('article[aria-hidden="true"] a')?.getAttribute('tabindex'), '-1');
});

test('real images discard the default placeholder label while keeping authored descriptions', async () => {
  const items = [
    { id: 'a', src: 'one.jpg', alt: 'Placeholder' },
    { id: 'b', src: 'two.jpg', alt: 'Placeholder on a sketch' },
    { id: 'c', src: 'placeholder.svg', alt: 'Placeholder' },
  ];
  const root = await render('ProjectMultiImage', { type: 'imageCarousel', items });
  const images = [...root.querySelectorAll('img')];
  assert.deepEqual(images.map(img => img.alt), ['', items[1].alt, items[2].alt]);
  assert.equal(images[0].getAttribute('aria-label'), 'Open image: image');
  assert.equal(images[2].hasAttribute('role'), false);
  const single = await render('ProjectImage', items[0]);
  assert.equal(single.querySelector('img')?.alt, '');
});

test('shared captions read once and viewport-specific captions keep their variants', async () => {
  const props = { src: 'one.jpg', alt: 'Diagram', caption: 'Drawing credit' };
  for (const root of [
    await render('ProjectImage', props),
    await render('ProjectMultiImage', { type: 'imageGrid', items: [props] }),
  ]) {
    assert.equal(root.querySelector('[data-project-image-caption]')?.textContent.trim(), props.caption);
  }
  const captions = { desktop: 'Long', tablet: 'Short', mobile: '' };
  const root = await render('ProjectImage', { ...props, captions });
  for (const [key, value] of Object.entries(captions)) {
    assert.equal(root.querySelector(`[data-caption-bp="${key}"]`)?.textContent, value);
  }
});

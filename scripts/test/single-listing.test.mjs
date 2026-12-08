import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { projectWithSingleListing } from '../../src/lib/singleListing.mjs';

const home = { order: 6, year: '11/26', image: 'home.png', bg: '#fff', dark: false, stage: { mode: 'video', video: 'caret.mp4' } };
const play = { order: 1, image: 'play.png', bg: '#000', dark: true, meta: '10/26' };
const playCard = { order: 1, image: 'play.png', bg: '#000', dark: true, date: '10/26' };
const lists = [
  { type: 'projectList', grid: 'home', projects: ['writing'] },
  { type: 'projectList', grid: 'play', projects: ['digital'] },
];
const single = (slug, project, sections = lists) => projectWithSingleListing(slug, project, sections);

test('keeps the listing of the grid whose home-index list names the project', () => {
  assert.deepEqual(single('writing', { title: 'W', layout: 'writeup', listings: { play, home } }),
    { title: 'W', layout: 'writeup', listing: { order: 6, date: '11/26', image: 'home.png', bg: '#fff', dark: false, stage: home.stage } });
  assert.deepEqual(single('digital', { title: 'D', layout: 'writeup', listings: { play, home } }).listing, playCard);
});

test('falls back to the only listing, then to play when no list names the project', () => {
  assert.equal(single('writing', { title: 'W', layout: 'writeup', listings: { play } }).listing.image, 'play.png');
  assert.equal(single('unlisted', { title: 'U', layout: 'writeup', listings: { home, play } }).listing.image, 'play.png');
  assert.equal(single('unlisted', { title: 'U', listings: { home } }, []).listing.date, '11/26');
});

test('the date reads the kept grid field first and the other as fallback', () => {
  assert.equal(single('writing', { title: 'W', listings: { home: { ...home, year: undefined, meta: 'm' } } }).listing.date, 'm');
  assert.equal(single('digital', { title: 'D', listings: { play: { ...play, meta: undefined, year: 'y' } } }).listing.date, 'y');
  assert.deepEqual(single('digital', { title: 'D', layout: 'writeup', listings: { play: { image: 'a', bg: '#fff', dark: false } } }).listing,
    { image: 'a', bg: '#fff', dark: false });
});

test('a play listing on a project without a layout becomes an explicit writeup', () => {
  assert.deepEqual(single('digital', { title: 'D', stack: 'modern', listings: { play } }),
    { title: 'D', stack: 'modern', layout: 'writeup', listing: playCard });
  assert.equal(single('digital', { title: 'D', layout: 'case-study', listings: { play } }).layout, 'case-study');
  assert.equal('layout' in single('digital', { title: 'D', stack: 'legacy', listings: { play } }), false);
  assert.equal('layout' in single('writing', { title: 'W', listings: { home } }), false);
});

test('drops empty listings and leaves migrated documents untouched', () => {
  assert.deepEqual(single('x', { title: 'X', layout: 'writeup', listings: {} }), { title: 'X', layout: 'writeup' });
  const migrated = { title: 'M', listing: { date: '26', image: 'a', bg: '#fff', dark: false } };
  assert.equal(single('m', migrated), migrated);
});

test('the migration script rewrites a content directory once and is idempotent', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'vcd-single-listing-'));
  try {
    const content = path.join(root, 'src/content');
    await mkdir(path.join(content, 'projects'), { recursive: true });
    await mkdir(path.join(content, 'pages'), { recursive: true });
    const write = (file, data) => writeFile(path.join(content, file), JSON.stringify(data));
    const read = async (file) => JSON.parse(await readFile(path.join(content, file), 'utf8'));
    await write('projects/writing.json', { title: 'W', layout: 'writeup', listings: { play, home } });
    await write('projects/digital.json', { title: 'D', listings: { play: { ...play, order: 2 }, home } });
    await write('pages/home-index.json', { sections: [
      { type: 'projectList', id: 'a', title: 'A', grid: 'home', projects: ['writing'] },
      { type: 'projectList', id: 'b', title: 'B', grid: 'play' },
    ] });
    await write('pages/home.json', { sections: [{ type: 'projectGrid', variant: 'home' }] });
    await write('pages/play.json', { sections: [{ type: 'projectGrid', variant: 'play' }] });
    const run = () => spawnSync(process.execPath, [new URL('../migrate-single-listing.mjs', import.meta.url).pathname, root], { encoding: 'utf8' }).stdout;

    assert.match(run(), /pages\/play\.json \(deleted\)/);
    assert.equal((await read('projects/writing.json')).listing.image, 'home.png');
    assert.deepEqual(await read('projects/digital.json'), { title: 'D', layout: 'writeup', listing: { ...playCard, order: 2 } });
    assert.deepEqual((await read('pages/home-index.json')).sections, [
      { type: 'projectList', id: 'a', title: 'A', projects: ['writing'] },
      { type: 'projectList', id: 'b', title: 'B', projects: ['writing', 'digital'] },
    ]);
    assert.deepEqual(await readdir(path.join(content, 'pages')), ['home-index.json']);
    assert.match(run(), /Already migrated\./);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

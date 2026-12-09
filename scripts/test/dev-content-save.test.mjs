import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import config from '../../astro.config.mjs';

const request = (body) => {
  const payload = Buffer.from(JSON.stringify(body));
  return { method: 'POST', async *[Symbol.asyncIterator]() { yield payload; } };
};

const response = () => {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  return { statusCode: 200, setHeader() {}, end(value) { resolve({ status: this.statusCode, body: JSON.parse(value) }); }, done };
};

const writer = (name) => {
  const plugin = config.vite.plugins.find((entry) => entry?.name === name);
  assert.ok(plugin, `missing ${name}`);
  let handler;
  plugin.configureServer({ middlewares: { use(_path, next) { handler = next; } } });
  assert.ok(handler, `missing middleware for ${name}`);
  return handler;
};

test('stable save targets survive stale section and item positions across save endpoints', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-save-'));
  const directory = path.join(root, 'src/content/projects');
  const file = path.join(directory, 'fixture.json');
  await mkdir(directory, { recursive: true });
  await mkdir(path.join(root, 'media'));
  await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } })
    .jpeg().toFile(path.join(root, 'media/new.jpg'));
  const source = {
    sections: [
      { id: 'intro', type: 'bodyText', paragraphs: ['intro'], spacing: 'none' },
      { id: 'gallery', type: 'imageGrid', items: [{ id: 'photo-a', src: 'a.jpg', caption: 'A' }, { id: 'photo-b', src: 'b.jpg' }], spacing: 'section' },
      { id: 'copy', type: 'bodyText', paragraphs: ['copy'], spacing: 'major' },
    ],
  };
  await writeFile(file, JSON.stringify(source));
  process.chdir(root);
  try {
    const batch = writer('content-batch-dev-writer');
    const result = response();
    await batch(request({
      crops: [{ document: 'fixture', path: ['sections', 0, 'items', 0], target: { sectionId: 'gallery', itemId: 'photo-a' }, src: 'new.jpg', variants: { desktop: { aspect: 'original', cx: 0.5, cy: 0.5, w: 1 } } }],
      captions: [{ document: 'fixture', path: ['sections', 0, 'items', 1], target: { sectionId: 'gallery', itemId: 'photo-a' }, captions: { desktop: 'Caption', tablet: 'Caption', mobile: 'Caption' }, captionStyle: 'tint', captionInk: 'dark', captionPosition: 'bottom-left', captionReveal: 'hover' }],
      text: [{ document: 'fixture', path: ['sections', 0, 'paragraphs', 0], target: { sectionId: 'copy' }, value: 'updated' }],
      spacing: [{ document: 'fixture', path: ['sections', 0, 'spacing'], target: { sectionId: 'copy' }, value: 'related' }],
    }), result, () => {});
    const batchResponse = await result.done;
    assert.equal(batchResponse.status, 200, JSON.stringify(batchResponse.body));
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved.sections[1].items[0].src, 'new.jpg');
    assert.equal(saved.sections[1].items[0].caption, 'Caption');
    assert.equal(saved.sections[1].items[0].captionStyle, 'tint');
    assert.equal(saved.sections[1].items[0].captionInk, 'dark');
    assert.equal(saved.sections[2].paragraphs[0], 'updated');
    assert.equal(saved.sections[2].spacing, 'related');
    assert.equal(saved.sections[1].items[1].src, 'b.jpg');

    const beforeFailure = await readFile(file, 'utf8');
    const failed = response();
    await batch(request({ text: [
      { document: 'fixture', path: ['sections', 0, 'paragraphs', 0], target: { sectionId: 'copy' }, value: 'would not persist' },
      { document: 'fixture', path: ['sections', 0, 'paragraphs', 0], target: { sectionId: 'missing' }, value: 'bad' },
    ] }), failed, () => {});
    assert.equal((await failed.done).status, 400);
    assert.equal(await readFile(file, 'utf8'), beforeFailure);

    const text = writer('content-text-dev-writer');
    const textResult = response();
    await text(request({ changes: [{ document: 'fixture', path: ['sections', 0, 'paragraphs', 0], target: { sectionId: 'copy' }, value: 'text endpoint' }] }), textResult, () => {});
    assert.equal((await textResult.done).status, 200);
    const spacing = writer('content-spacing-dev-writer');
    const spacingResult = response();
    await spacing(request({ changes: [{ document: 'fixture', path: ['sections', 0, 'spacing'], target: { sectionId: 'copy' }, value: 'section' }] }), spacingResult, () => {});
    assert.equal((await spacingResult.done).status, 200);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('header settings links normalize safe URLs and reject unsafe URLs', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-header-settings-'));
  const directory = path.join(root, 'src/content/settings');
  const file = path.join(directory, 'header.json');
  await mkdir(directory, { recursive: true });
  await writeFile(file, JSON.stringify({ menuLinks: [{ label: 'Work', href: '/' }] }));
  process.chdir(root);
  try {
    const text = writer('content-text-dev-writer');
    const saved = response();
    await text(request({ changes: [
      { document: 'header-settings', path: ['menuLinks', 0, 'label'], value: 'Physical' },
      { document: 'header-settings', path: ['menuLinks', 0, 'href'], value: 'example.com/work' },
    ] }), saved, () => {});
    assert.equal((await saved.done).status, 200);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).menuLinks[0].label, 'Physical');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).menuLinks[0].href, 'https://example.com/work');

    const batch = writer('content-batch-dev-writer');
    const rejected = response();
    await batch(request({ text: [{ document: 'header-settings', path: ['menuLinks', 0, 'href'], value: 'javascript:alert(1)' }] }), rejected, () => {});
    assert.equal((await rejected.done).status, 400);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).menuLinks[0].href, 'https://example.com/work');
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('Reddit board heights save only on the matching section with bounded breakpoint values', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-board-height-'));
  const directory = path.join(root, 'src/content/projects');
  const file = path.join(directory, 'fixture.json');
  await mkdir(directory, { recursive: true });
  await writeFile(file, JSON.stringify({ sections: [
    { id: 'other', type: 'bodyText', paragraphs: ['x'] },
    { id: 'comments', type: 'redditCommentCarousel', items: [] },
  ] }));
  process.chdir(root);
  try {
    const spacing = writer('content-spacing-dev-writer');
    const change = (value, sectionId = 'comments') => ({ changes: [{
      document: 'fixture', path: ['sections', 0, 'viewportMaxEm'], target: { sectionId }, value,
    }] });
    const heights = { desktop: 22, tablet: 30, mobile: 24 };
    const saved = response();
    await spacing(request(change(heights)), saved, () => {});
    assert.equal((await saved.done).status, 200, JSON.stringify((await saved.done).body));
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).sections[1].viewportMaxEm, heights);
    for (const invalid of [change({ ...heights, mobile: 61 }), change(heights, 'other')]) {
      const rejected = response();
      await spacing(request(invalid), rejected, () => {});
      assert.equal((await rejected.done).status, 400);
    }
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).sections[1].viewportMaxEm, heights);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('media append and remove report and use the resolved section index', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-media-'));
  const directory = path.join(root, 'src/content/projects');
  const file = path.join(directory, 'fixture.json');
  await mkdir(directory, { recursive: true });
  await writeFile(file, JSON.stringify({ sections: [
    { id: 'other', type: 'bodyText', paragraphs: ['x'] },
    { id: 'gallery', type: 'imageGrid', items: [{ id: 'a', src: 'a.jpg' }] },
  ] }));
  process.chdir(root);
  try {
    const section = writer('content-section-dev-writer');
    const appended = response();
    await section(request({ document: 'fixture', action: 'appendMediaItems', path: ['sections', 0], target: { sectionId: 'gallery' }, srcs: ['b.jpg'] }), appended, () => {});
    assert.equal((await appended.done).status, 200);
    assert.equal((await readFile(file, 'utf8')).includes('b.jpg'), true);
    assert.equal((await appended.done).body?.index, 1);
    const removed = response();
    await section(request({ document: 'fixture', action: 'removeMediaItem', path: ['sections', 0], target: { sectionId: 'gallery' }, itemId: 'a' }), removed, () => {});
    assert.equal((await removed.done).status, 200);
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(saved.sections[1].items.map((item) => item.src), ['b.jpg']);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('styles intro paragraphs save and reload without changing its outline', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-styles-'));
  const directory = path.join(root, 'src/content/pages');
  const file = path.join(directory, 'styles.json');
  const outline = [{ kind: 'section', id: 'styles-components', label: 'Page Blocks', anchor: 'styles-components' }];
  await mkdir(directory, { recursive: true });
  await writeFile(file, JSON.stringify({ introParagraphs: ['Original intro'], outline }));
  process.chdir(root);
  try {
    const text = writer('content-text-dev-writer');
    const result = response();
    await text(request({ changes: [{ document: 'styles', path: ['introParagraphs'], value: ['Updated intro', 'Second paragraph'] }] }), result, () => {});
    assert.equal((await result.done).status, 200);
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(saved.introParagraphs, ['Updated intro', 'Second paragraph']);
    assert.deepEqual(saved.outline, outline);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).introParagraphs, saved.introParagraphs);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('paragraph wrapping and right-indent runs survive the batch Save endpoint and disk reload', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-wrapping-'));
  const directory = path.join(root, 'src/content/pages');
  const file = path.join(directory, 'about.json');
  await mkdir(directory, { recursive: true });
  const source = { sections: [{ id: 'copy', type: 'bodyText', balance: true, paragraphs: ['Original'] }] };
  const paragraphs = [
    '<span data-text-wrap="auto"><span class="text-emphasis">Heading</span></span>',
    '<span data-text-wrap="pretty">Supporting <em>copy</em></span>',
    '<span data-text-wrap="normal">Body <a href="/work">link</a></span>',
    '<span data-text-wrap="balance">Explicit balance</span>',
    '<span class="text-emphasis">Role</span><span data-text-right-tab="true"><a href="/work">2024–2025</a></span><br>Design Engineer',
    'Unfinished<span data-text-right-tab="true"></span>',
  ];
  await writeFile(file, JSON.stringify(source));
  process.chdir(root);
  try {
    const result = response();
    await writer('content-batch-dev-writer')(request({
      text: [{ document: 'about', path: ['sections', 0, 'paragraphs'], target: { sectionId: 'copy' }, value: paragraphs }],
    }), result, () => {});
    assert.equal((await result.done).status, 200);
    const reloaded = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(reloaded.sections[0].paragraphs, paragraphs);
    assert.equal(reloaded.sections[0].balance, true);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('home stage ratio saves only on home-index as a flat stageRatio object', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-stage-ratio-'));
  const directory = path.join(root, 'src/content/pages');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'home-index.json'), JSON.stringify({ sections: [] }));
  await writeFile(path.join(directory, 'about.json'), JSON.stringify({ sections: [] }));
  process.chdir(root);
  try {
    const save = async (document, path_, value) => {
      const result = response();
      await writer('content-batch-dev-writer')(request({ spacing: [{ document, path: path_, value }] }), result, () => {});
      return (await result.done).status;
    };
    const value = { desktop: '16:9', tablet: '16:10', mobile: '1:1' };
    assert.equal(await save('home-index', ['stageRatio'], value), 200);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'home-index.json'), 'utf8')).stageRatio, value);
    assert.equal(await save('about', ['stageRatio'], value), 400);
    assert.equal(await save('home-index', ['stageRatio', 'desktop'], '16:9'), 400);
    assert.equal(await save('home-index', ['stageRatio'], { desktop: 'original' }), 400);
    assert.equal(await save('home-index', ['stageRatio'], { desktop: '16:9', wide: '2:1' }), 400);
    assert.equal(await save('home-index', ['stageRatio'], {}), 400);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('a listing stage ratio saves only on the listing of its project', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-listing-ratio-'));
  const directory = path.join(root, 'src/content/projects');
  await mkdir(directory, { recursive: true });
  const listings = () => ({ listings: { home: { image: 'a.png', bg: '#fff', dark: false }, play: { image: 'b.png', bg: '#fff', dark: false } }, sections: [] });
  await writeFile(path.join(directory, 'a.json'), JSON.stringify(listings()));
  await writeFile(path.join(directory, 'b.json'), JSON.stringify(listings()));
  process.chdir(root);
  try {
    const save = async (document, path_, value) => {
      const result = response();
      await writer('content-batch-dev-writer')(request({ spacing: [{ document, path: path_, value }] }), result, () => {});
      return (await result.done).status;
    };
    const value = { desktop: '16:9', mobile: '1:1' };
    assert.equal(await save('a', ['listing', 'stageRatio'], value), 200);
    const a = JSON.parse(await readFile(path.join(directory, 'a.json'), 'utf8'));
    assert.deepEqual(a.listing, { image: 'b.png', bg: '#fff', dark: false, stageRatio: value });
    assert.equal(a.listings, undefined);
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, 'b.json'), 'utf8')), listings());
    assert.equal(await save('a', ['listing', 'stageRatio'], { desktop: 'original' }), 400);
    assert.equal(await save('a', ['listings', 'home', 'stageRatio'], value), 400);
    assert.equal(await save('a', ['sections', 0, 'stageRatio'], value), 400);
    assert.equal(await save('a', ['stageRatio'], value), 400);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('a project list display saves only on project lists, and Carousel clears the field', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-list-display-'));
  const directory = path.join(root, 'src/content/pages');
  await mkdir(directory, { recursive: true });
  const homeFile = path.join(directory, 'home-index.json');
  await writeFile(homeFile, JSON.stringify({ sections: [
    { type: 'projectList', id: 'writing', title: 'Writing', grid: 'play' },
    { type: 'homeBio', id: 'bio', summary: [], paragraphs: [] },
  ] }));
  process.chdir(root);
  try {
    const save = async (path_, value) => {
      const result = response();
      await writer('content-batch-dev-writer')(request({ spacing: [{ document: 'home-index', path: path_, value }] }), result, () => {});
      return (await result.done).status;
    };
    const read = async () => JSON.parse(await readFile(homeFile, 'utf8')).sections;
    assert.equal(await save(['sections', 0, 'display'], 'list'), 200);
    assert.equal((await read())[0].display, 'list');
    assert.equal(await save(['sections', 0, 'display'], 'carousel'), 200);
    assert.equal(Object.hasOwn((await read())[0], 'display'), false);
    assert.equal(await save(['sections', 0, 'display'], 'grid'), 400);
    assert.equal(await save(['sections', 0, 'display'], true), 400);
    assert.equal(await save(['sections', 1, 'display'], 'list'), 400);
    assert.equal(Object.hasOwn((await read())[1], 'display'), false);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('project list membership saves in the batch: hide keeps the listing, add seeds one only when missing, bad lists are rejected', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-project-list-'));
  const projects = path.join(root, 'src/content/projects');
  const pages = path.join(root, 'src/content/pages');
  await mkdir(projects, { recursive: true });
  await mkdir(pages, { recursive: true });
  const listing = { order: 1, image: 'a.png', bg: '#fff', dark: false, full: false };
  await writeFile(path.join(projects, 'a.json'), JSON.stringify({ title: 'A', sections: [], listings: { home: { ...listing, year: "'24" } } }));
  await writeFile(path.join(projects, 'b.json'), JSON.stringify({ title: 'B', sections: [], listing: { ...listing, date: 'Date' } }));
  await writeFile(path.join(projects, 'c.json'), JSON.stringify({ title: 'C', sections: [] }));
  const homeFile = path.join(pages, 'home-index.json');
  await writeFile(homeFile, JSON.stringify({ sections: [{ type: 'projectList', id: 'physical', title: 'Physical', grid: 'home' }] }));
  process.chdir(root);
  try {
    const batch = writer('content-batch-dev-writer');
    const save = async (projectsValue) => {
      const result = response();
      await batch(request({ lists: [{ document: 'home-index', target: { sectionId: 'physical' }, projects: projectsValue }] }), result, () => {});
      return result.done;
    };
    const read = async (file) => JSON.parse(await readFile(file, 'utf8'));

    assert.equal((await save(['b', 'c', 'a'])).status, 200);
    let home = await read(homeFile);
    assert.deepEqual(home.sections[0].projects, ['b', 'c', 'a']);
    assert.deepEqual((await read(path.join(projects, 'b.json'))).listing, { ...listing, date: 'Date' });
    const seeded = (await read(path.join(projects, 'c.json'))).listing;
    assert.deepEqual(seeded, { order: 2, date: `'${new Date().getFullYear().toString().slice(-2)}`, image: 'black-token.svg', bg: '#efefef', dark: false, full: false });

    assert.equal((await save(['b'])).status, 200);
    home = await read(homeFile);
    assert.deepEqual(home.sections[0].projects, ['b']);
    assert.equal((await read(path.join(projects, 'a.json'))).listings.home.image, 'a.png');

    const before = await readFile(homeFile, 'utf8');
    assert.equal((await save(['a', 'a'])).status, 400);
    assert.equal((await save(['a', 'nope'])).status, 400);
    assert.equal((await save(['home-index'])).status, 400);
    assert.equal(await readFile(homeFile, 'utf8'), before);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('the gap menu inserts an empty Project list with a fresh id on Home only', async () => {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-project-list-insert-'));
  const pages = path.join(root, 'src/content/pages');
  await mkdir(pages, { recursive: true });
  const homeFile = path.join(pages, 'home-index.json');
  const aboutFile = path.join(pages, 'about.json');
  await writeFile(homeFile, JSON.stringify({ sections: [{ type: 'projectList', id: 'physical', title: 'Physical', grid: 'home' }] }));
  await writeFile(aboutFile, JSON.stringify({ sections: [] }));
  process.chdir(root);
  try {
    const section = writer('content-section-dev-writer');
    const inserted = response();
    await section(request({ document: 'home-index', index: 1, type: 'projectList', spacing: 'group' }), inserted, () => {});
    assert.equal((await inserted.done).status, 200);
    const saved = JSON.parse(await readFile(homeFile, 'utf8')).sections[1];
    assert.match(saved.id, /^projects-/);
    assert.deepEqual({ ...saved, id: undefined }, { type: 'projectList', id: undefined, title: 'Projects', projects: [], spacing: 'group' });

    const rejected = response();
    await section(request({ document: 'about', index: 0, type: 'projectList' }), rejected, () => {});
    assert.equal((await rejected.done).status, 400);
    assert.deepEqual(JSON.parse(await readFile(aboutFile, 'utf8')).sections, []);
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
});

test('the gap menu markup offers Project list only through the Home gate', async () => {
  const editor = await readFile(new URL('../../src/scripts/devTextEditor.ts', import.meta.url), 'utf8');
  assert.match(editor, /supportsProjectList\(docKey\)[\s\S]{0,200}data-dev-section-type="projectList">Project list/);
  assert.match(editor, /\$\{projectListMenuItem\}/);
});

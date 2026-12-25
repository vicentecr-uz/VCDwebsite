import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentSectionDevWriter } from '../../astro.config.mjs';
import { blockOpsDevWriter, sectionOrderDevWriter } from '../dev-api-plugins.mjs';
import { applyBlockOps, applyContainerView, blockDocumentKey, containerView, locateBlock, parseBlockDocumentKey } from '../../src/lib/blockTree.mjs';
import { validateProjectDocument } from '../../src/lib/content-schema';

const text = (id, spacing = 'group') => ({ type: 'bodyText', id, spacing, paragraphs: [id] });
const page = () => ({
  title: 'Fixture',
  stack: 'modern',
  sections: [text('a', 'none'), text('b'), text('c', 'section'), { type: 'productHero', id: 'hero', title: 'T', tagline: 'G', links: [] }],
});
const shape = (data) => data.sections.map((block) => (block.type === 'columns'
  ? block.columns.map((column) => column.blocks.map((child) => child.id))
  : block.id));

test('dropping a block beside another wraps both in a columns block that keeps the anchor spacing', () => {
  const data = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'right' }]);
  assert.deepEqual(shape(data), ['b', [['c'], ['a']], 'hero']);
  const columns = data.sections[1];
  assert.equal(columns.spacing, 'section');
  assert.deepEqual(columns.columns.flatMap((column) => column.blocks.map((block) => block.spacing)), ['none', 'none']);
  assert.equal(new Set([columns.id, ...columns.columns.map((column) => column.id)]).size, 3);
  validateProjectDocument(data, 'fixture.json');
});

test('a block dropped beside a column or a columns block becomes a new column on that side', () => {
  const data = applyBlockOps(page(), [
    { op: 'beside', id: 'a', target: 'c', side: 'left' },
    { op: 'beside', id: 'b', target: 'a', side: 'right' },
  ]);
  assert.deepEqual(shape(data), [[['a'], ['b'], ['c']], 'hero']);
  const wide = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'left' }]);
  applyBlockOps(wide, [{ op: 'beside', id: 'b', target: wide.sections[1].id, side: 'right' }]);
  assert.deepEqual(shape(wide), [[['a'], ['c'], ['b']], 'hero']);
});

test('blocks move between the page and a column, and a row left with one column unwraps', () => {
  const data = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'left' }]);
  const [left, right] = data.sections[1].columns;
  applyBlockOps(data, [{ op: 'move', id: 'b', to: right.id, index: 0 }]);
  assert.deepEqual(shape(data), [[['a'], ['b', 'c']], 'hero']);
  assert.deepEqual(right.blocks.map((block) => block.spacing), ['none', 'group']);
  assert.equal(locateBlock(data, 'c').containerId, right.id);
  applyBlockOps(data, [{ op: 'move', id: 'a', to: null, index: 0 }]);
  assert.deepEqual(shape(data), ['a', 'b', 'c', 'hero']);
  assert.equal(data.sections[1].spacing, 'section');
  assert.ok(!data.sections.some((block) => block.id === left.id));
});

test('blocks that depend on the page column stay out of columns and rows cap at four', () => {
  assert.throws(() => applyBlockOps(page(), [{ op: 'beside', id: 'hero', target: 'a', side: 'left' }]), /cannot go in a column/);
  assert.throws(() => applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'hero', side: 'left' }]), /cannot go in a column/);
  assert.throws(() => applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'a', side: 'left' }]), /beside itself/);
  const data = { ...page(), sections: [...page().sections, text('d'), text('e')] };
  applyBlockOps(data, [
    { op: 'beside', id: 'b', target: 'a', side: 'right' },
    { op: 'beside', id: 'c', target: 'a', side: 'right' },
    { op: 'beside', id: 'd', target: 'a', side: 'right' },
  ]);
  assert.throws(() => applyBlockOps(data, [{ op: 'beside', id: 'e', target: 'a', side: 'right' }]), /up to 4/);
  assert.throws(() => applyBlockOps(data, [{ op: 'move', id: data.sections[0].id, to: data.sections[0].columns[0].id, index: 0 }]), /cannot go in a column/);
  assert.throws(() => applyBlockOps(page(), [{ op: 'move', id: 'a', to: 'missing', index: 0 }]), /no longer exists/);
});

test('a column stays addressable while a save empties its neighbour, then the row tidies', () => {
  const data = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'left' }]);
  const column = data.sections[1].columns[1];
  const key = blockDocumentKey('fixture', column.id);
  assert.deepEqual(parseBlockDocumentKey(key), { rootKey: 'fixture', containerId: column.id });
  const view = containerView(data, column.id);
  assert.deepEqual(view.sections.map((block) => block.id), ['c']);
  applyContainerView(data, column.id, { sections: [...view.sections, text('new')] });
  assert.deepEqual(shape(data), ['b', [['a'], ['c', 'new']], 'hero']);
  applyContainerView(data, column.id, { sections: [] });
  assert.deepEqual(shape(data), ['b', [['a'], []], 'hero']);
  applyContainerView(data, data.sections[1].columns[0].id, { sections: [text('a'), text('kept')] });
  applyBlockOps(data, [{ op: 'tidy' }]);
  assert.deepEqual(shape(data), ['b', 'a', 'kept', 'hero']);
});

test('a heading moved into a column leaves the page outline without an orphan entry', () => {
  const data = page();
  data.sections.unshift({ type: 'sectionTitle', id: 'intro', sectionId: 'intro', title: 'Intro' });
  const group = { kind: 'group', id: 'group-1', label: 'Part one' };
  data.outline = [group, { kind: 'section', id: 'intro', label: 'Intro', anchor: 'intro' }];
  applyBlockOps(data, [{ op: 'beside', id: 'intro', target: 'a', side: 'left' }]);
  assert.deepEqual(data.outline, [group]);
});

const handlerFor = (plugin) => {
  let handler;
  plugin.configureServer({ middlewares: { use(_path, next) { handler = next; } }, ssrLoadModule: (file) => import(`../..${file}`) });
  return async (body) => {
    let resolve;
    const done = new Promise((next) => { resolve = next; });
    const response = { statusCode: 200, setHeader() {}, end(value) { resolve({ status: this.statusCode, body: JSON.parse(value) }); } };
    await handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, response, () => {});
    return done;
  };
};

async function withProject(run) {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-blocks-'));
  const file = path.join(root, 'src/content/projects/fixture.json');
  await mkdir(path.dirname(file), { recursive: true });
  await mkdir(path.join(root, 'src/content/pages'), { recursive: true });
  await writeFile(file, JSON.stringify(page()));
  process.chdir(root);
  const read = async () => JSON.parse(await readFile(file, 'utf8'));
  try {
    await run({ file, read, blocks: handlerFor(blockOpsDevWriter()), section: handlerFor(contentSectionDevWriter()) });
  } finally {
    process.chdir(previous);
    await rm(root, { recursive: true, force: true });
  }
}

test('the section writer duplicates a row at the requested index with fresh descendant ids', () => withProject(async ({ blocks, section, read }) => {
  await blocks({ document: 'fixture', ops: [{ op: 'beside', id: 'a', target: 'c', side: 'right' }] });
  const row = (await read()).sections[1];
  const result = await section({ document: 'fixture', action: 'duplicate', index: 0, sourceIndex: 1, source: { sectionId: row.id } });
  assert.equal(result.status, 200);
  const data = await read();
  validateProjectDocument(data, 'fixture.json');
  assert.deepEqual(data.sections[0], result.body.section);
  assert.deepEqual(data.sections[2], row);
  assert.deepEqual(data.sections[0].columns.map((column) => column.blocks[0].paragraphs), [['c'], ['a']]);
}));

test('a restore receipt cannot reuse a child id that has since returned elsewhere', () => withProject(async ({ blocks, section, read }) => {
  const moved = await blocks({ document: 'fixture', ops: [{ op: 'beside', id: 'a', target: 'c', side: 'right' }] });
  const deleted = await section({ document: 'fixture', action: 'delete', index: 1 });
  assert.equal(deleted.status, 200);
  const { sections, outline } = await read();
  const restored = await blocks({ document: 'fixture', restore: moved.body.before, expect: { sections, outline } });
  assert.equal(restored.status, 200);
  const result = await section({ document: 'fixture', action: 'restore', index: 1, restoreToken: deleted.body.restoreToken });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /used more than once/);
  assert.deepEqual(await read(), page());
}));

test('block moves save through the dev API, columns edit as documents, and a move restores exactly', () => withProject(async ({ file, read, blocks, section }) => {
  const moved = await blocks({ document: 'fixture', ops: [{ op: 'beside', id: 'a', target: 'c', side: 'right' }] });
  assert.equal(moved.status, 200);
  assert.deepEqual(shape(await read()), ['b', [['c'], ['a']], 'hero']);
  const column = (await read()).sections[1].columns[1].id;
  const key = blockDocumentKey('fixture', column);

  const inserted = await section({ document: key, action: 'insert', type: 'bodyText', index: 1 });
  assert.equal(inserted.status, 200);
  assert.equal((await read()).sections[1].columns[1].blocks.length, 2);
  const rejected = await section({ document: key, action: 'insert', type: 'projectDetails', index: 0 });
  assert.equal(rejected.status, 400);
  const added = (await read()).sections[1].columns[1].blocks[1].id;
  const ordered = await handlerFor(sectionOrderDevWriter())({ document: key, order: [1, 0], orderIds: [added, 'a'] });
  assert.equal(ordered.status, 200);
  assert.deepEqual(shape(await read()), ['b', [['c'], [added, 'a']], 'hero']);

  assert.equal((await blocks({ document: key, ops: [{ op: 'move', id: 'a', to: null, index: 0 }] })).status, 400);
  assert.equal((await blocks({ document: 'fixture', ops: [{ op: 'beside', id: 'hero', target: 'b', side: 'left' }] })).status, 400);
  assert.equal((await blocks({ document: 'fixture', restore: moved.body.before, expect: moved.body.after })).status, 409);
  const current = await read();
  const restored = await blocks({ document: 'fixture', restore: moved.body.before, expect: { sections: current.sections, outline: current.outline } });
  assert.equal(restored.status, 200);
  assert.deepEqual(await read(), page());

  const untouched = await readFile(file, 'utf8');
  const { sections, outline } = await read();
  const broken = [{ ...text('a'), paragraphs: 'not a list' }];
  const refused = await blocks({ document: 'fixture', restore: { sections: broken }, expect: { sections, outline } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /sections\[0\]\.paragraphs/);
  assert.equal(await readFile(file, 'utf8'), untouched);
}));

test('duplicating a row copies its columns with ids of their own', () => {
  const data = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'right' }]);
  const row = data.sections[1];
  applyBlockOps(data, [{ op: 'duplicate', id: row.id }]);
  const copy = data.sections[2];
  assert.deepEqual(copy.columns.map((column) => column.blocks.map((block) => block.paragraphs)), [[['c']], [['a']]]);
  const ids = (block) => [block.id, ...block.columns.flatMap((column) => [column.id, ...column.blocks.map((child) => child.id)])];
  assert.equal(new Set([...ids(row), ...ids(copy)]).size, 10);
  assert.equal(locateBlock(data, 'a').containerId, row.columns[1].id);
  validateProjectDocument(data, 'fixture.json');
});

test('deleting a row takes its columns with it', () => {
  const data = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'right' }]);
  applyBlockOps(data, [{ op: 'delete', id: data.sections[1].id }]);
  assert.deepEqual(shape(data), ['b', 'hero']);
});

test('a heading takes its outline entry into a column and brings it back in page order', () => {
  const heading = (id) => ({ type: 'sectionTitle', id, sectionId: id, spacing: 'section', title: id });
  const entry = (id, label = id) => ({ kind: 'section', id, label, anchor: id });
  const trip = (outline, retitle) => {
    const data = { ...page(), sections: [heading('one'), text('a'), heading('two'), text('b'), heading('three')], outline };
    applyBlockOps(data, [{ op: 'beside', id: 'two', target: 'b', side: 'left' }]);
    assert.ok(!data.outline.some(({ id }) => id === 'two'));
    if (retitle) locateBlock(data, 'two').block.title = retitle;
    applyBlockOps(data, [{ op: 'move', id: 'two', to: null, index: 1 }]);
    assert.ok(!('outlineEntries' in locateBlock(data, 'two').block));
    return data.outline;
  };
  const three = ['one', 'two', 'three'].map((id) => entry(id));
  assert.deepEqual(trip(structuredClone(three)), three);
  assert.deepEqual(trip([entry('one'), entry('two', 'Short'), entry('three')], 'New title'), [entry('one'), entry('two', 'Short'), entry('three')]);
  assert.deepEqual(trip(structuredClone(three), 'New title'), [entry('one'), entry('two', 'New title'), entry('three')]);
  assert.deepEqual(trip([entry('one'), entry('three')]), [entry('one'), entry('three')]);
  assert.deepEqual(trip([]), []);
});

test('saving a column leaves unset trailing spacing unset', () => {
  const data = applyBlockOps(page(), [{ op: 'beside', id: 'a', target: 'c', side: 'right' }]);
  const before = structuredClone(data);
  const id = data.sections[1].columns[0].id;
  applyContainerView(data, id, containerView(data, id));
  assert.deepEqual(data, before);
});

test('a page with columns needs addressable column ids and ids used once', () => {
  const row = (first, second, child = 'a') => ({ ...page(), sections: [
    { type: 'columns', id: 'row', columns: [{ id: first, blocks: [text(child)] }, { id: second, blocks: [text('b')] }] }, text('c')] });
  validateProjectDocument(row('one', 'two'), 'fixture.json');
  assert.throws(() => validateProjectDocument(row('has a space', 'two'), 'fixture.json'), /columns\[0\]\.id/);
  assert.throws(() => validateProjectDocument(row('same', 'same'), 'fixture.json'), /"same" is used more than once/);
  assert.throws(() => validateProjectDocument(row('one', 'two', 'c'), 'fixture.json'), /"c" is used more than once/);
});

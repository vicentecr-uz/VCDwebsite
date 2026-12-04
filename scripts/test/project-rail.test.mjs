import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { contentSectionDevWriter } from '../../astro.config.mjs';
import { readDevDocument, resolveEditableDocument, sectionOrderDevWriter, writeDevDocument } from '../dev-api-plugins.mjs';
import { validateProjectDocument } from '../../src/lib/content-schema';
import { defaultProjectRail, railInsertError } from '../../src/lib/projectRail.mjs';

const outline = [{ kind: 'section', id: 'intro', label: 'Intro', anchor: 'intro' }];
const project = () => ({
  title: 'Fixture',
  stack: 'modern',
  outline,
  sections: [
    { type: 'sectionTitle', id: 'intro', sectionId: 'intro', title: 'Intro' },
    { type: 'projectDetails', id: 'details', rows: [{ label: 'Role', value: 'Design' }] },
  ],
});

const handlerFor = (plugin) => {
  let handler;
  plugin.configureServer({ middlewares: { use(_path, next) { handler = next; } } });
  return async (body) => {
    let resolve;
    const done = new Promise((next) => { resolve = next; });
    const response = { statusCode: 200, setHeader() {}, end(value) { resolve({ status: this.statusCode, body: JSON.parse(value) }); } };
    await handler({ method: 'POST', async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } }, response, () => {});
    return done;
  };
};

async function withFixture(run) {
  const previous = process.cwd();
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-rail-'));
  const file = path.join(root, 'src/content/projects/fixture.json');
  await mkdir(path.dirname(file), { recursive: true });
  await mkdir(path.join(root, 'src/content/pages'), { recursive: true });
  await writeFile(path.join(root, 'src/content/pages/home-index.json'), JSON.stringify({ sections: [] }));
  await writeFile(file, JSON.stringify(project()));
  process.chdir(root);
  const read = async () => JSON.parse(await readFile(file, 'utf8'));
  try { return await run({ section: handlerFor(contentSectionDevWriter()), order: handlerFor(sectionOrderDevWriter()), read }); }
  finally { process.chdir(previous); await rm(root, { recursive: true, force: true }); }
}

test('default rail is a valid rail stack with stable unique ids', () => {
  const rail = defaultProjectRail();
  assert.deepEqual(rail.map((block) => block.type), ['projectTitle', 'projectDescription', 'divider', 'projectContributions', 'divider', 'projectOutline']);
  assert.equal(new Set(rail.map((block) => block.id)).size, rail.length);
  assert.deepEqual(defaultProjectRail(), rail);
  validateProjectDocument({ ...project(), rail, railTrailingSpacing: 'none' }, 'fixture.json');
  assert.throws(() => validateProjectDocument({ ...project(), rail: [{ type: 'bodyText', paragraphs: [] }] }, 'fixture.json'), /rail\[0\]\.type/);
});

test('rail insert allowlist keeps rail-only types out of the main column and singletons unique', () => {
  assert.equal(railInsertError(defaultProjectRail(), 'divider'), '');
  assert.match(railInsertError(defaultProjectRail(), 'projectTitle'), /already/);
  assert.equal(railInsertError([], 'projectOutline'), '');
  assert.match(railInsertError([], 'bodyText'), /cannot/);
});

test('rail key maps to the project file and only for projects', async () => withFixture(async () => {
  assert.equal(resolveEditableDocument('fixture:rail'), 'src/content/projects/fixture.json#rail');
  assert.equal(resolveEditableDocument('home-index:rail'), undefined);
  const view = await readDevDocument(resolveEditableDocument('fixture:rail'));
  assert.deepEqual(view, { sections: defaultProjectRail(), trailingSpacing: 'none' });
}));

test('rail inserts and deletes seed and write rail, never sections or outline', async () => withFixture(async ({ section, read }) => {
  const inserted = await section({ document: 'fixture:rail', action: 'insert', type: 'divider', index: 1, spacing: 'related' });
  assert.equal(inserted.status, 200);
  let saved = await read();
  assert.deepEqual(saved.sections, project().sections);
  assert.deepEqual(saved.outline, outline);
  assert.equal(saved.rail.length, 7);
  assert.equal(saved.rail[1].type, 'divider');
  assert.equal(saved.railTrailingSpacing, 'none');

  assert.equal((await section({ document: 'fixture:rail', action: 'insert', type: 'projectTitle', index: 0 })).status, 400);
  assert.equal((await section({ document: 'fixture:rail', action: 'insert', type: 'bodyText', index: 0 })).status, 400);
  assert.equal((await section({ document: 'fixture', action: 'insert', type: 'projectOutline', index: 0 })).status, 400);

  const deleted = await section({ document: 'fixture:rail', action: 'delete', index: 0, target: { sectionId: 'rail-outline' } });
  assert.equal(deleted.status, 200);
  saved = await read();
  assert.equal(saved.rail.some((block) => block.type === 'projectOutline'), false);
  assert.deepEqual(saved.outline, outline);
  const reinserted = await section({ document: 'fixture:rail', action: 'insert', type: 'projectOutline', index: 6, spacing: 'group' });
  assert.equal(reinserted.status, 200);
  assert.equal((await read()).rail.at(-1).type, 'projectOutline');
}));

test('rail reorder writes rail and ignores a sent outline', async () => withFixture(async ({ order, read }) => {
  const orderIds = defaultProjectRail().map((block) => block.id).reverse();
  const result = await order({ document: 'fixture:rail', orderIds, outline: [{ kind: 'section', id: 'x', label: 'X', anchor: 'missing' }] });
  assert.equal(result.status, 200);
  const saved = await read();
  assert.deepEqual(saved.rail.map((block) => block.id), orderIds);
  assert.deepEqual(saved.outline, outline);
  assert.deepEqual(saved.sections, project().sections);
}));

test('rail spacing writes land in rail and railTrailingSpacing', async () => withFixture(async ({ read }) => {
  const file = resolveEditableDocument('fixture:rail');
  const view = await readDevDocument(file);
  view.sections[2].spacing = 'section';
  view.trailingSpacing = 'group';
  await writeDevDocument(file, view);
  const saved = await read();
  assert.equal(saved.rail[2].spacing, 'section');
  assert.equal(saved.railTrailingSpacing, 'group');
  assert.equal(saved.trailingSpacing, undefined);
  assert.deepEqual(saved.sections, project().sections);
}));

import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hiddenStandalonePages, normalizeStandaloneProject } from '../../src/lib/standalonePages.mjs';

const modules: Record<string, { default: unknown }> = {};
let dev = false;
Object.assign(globalThis, { __glob: () => modules, __dev: () => dev });
Bun.plugin({
  name: 'projects-glob',
  setup(build) {
    build.onLoad({ filter: /src\/lib\/projects\.ts$/ }, async ({ path }) => ({
      contents: (await Bun.file(path).text())
        .replaceAll('import.meta.glob', 'globalThis.__glob')
        .replaceAll('import.meta.env.DEV', 'globalThis.__dev()'),
      loader: 'ts',
    }));
  },
});
const { getProjectGridListings, getProjectSlugsForBuild, loadAllProjects, shouldIncludeProjectInBuild } = await import('../../src/lib/projects');

const listing = { order: 1, meta: '11/26', image: '', bg: '#f5f5f7', dark: false, full: true };
const project = (slug: string, fields: Record<string, unknown> = {}) => ({ slug, title: slug, stack: 'modern', outline: [], sections: [], listings: { play: listing }, ...fields });
const load = (...projects: ReturnType<typeof project>[]) => {
  for (const key of Object.keys(modules)) delete modules[key];
  for (const item of projects) modules[`../content/projects/${item.slug}.json`] = { default: item };
};
const standalone = (status: string) => project('sabi-input', { status, layout: 'standalone', page: 'sabi' });
const rows = () => getProjectGridListings('play').map(({ slug, href }) => [slug, href]);
const devRows = (doc: ReturnType<typeof project>) => {
  const previous = process.cwd();
  const root = mkdtempSync(path.join(tmpdir(), 'vcd-standalone-'));
  mkdirSync(path.join(root, 'src/content/projects'), { recursive: true });
  writeFileSync(path.join(root, `src/content/projects/${doc.slug}.json`), JSON.stringify(doc));
  dev = true;
  process.chdir(root);
  try {
    return rows();
  } finally {
    process.chdir(previous);
    dev = false;
    rmSync(root, { recursive: true, force: true });
  }
};

test('Public standalone row links to the registered page and generates no /slug page', () => {
  dev = false;
  load(standalone('published'), project('write-up', { status: 'published' }));
  expect(rows()).toEqual([['sabi-input', '/sabi'], ['write-up', '/write-up']]);
  expect(getProjectSlugsForBuild()).toEqual(['write-up']);
  expect(shouldIncludeProjectInBuild(loadAllProjects()[0], { dev: true })).toBe(false);
});

test('legacy image status behaves as Public standalone with the listing href', () => {
  dev = false;
  load(project('sabi-input', { status: 'image', listings: { play: { ...listing, href: '/sabi' } } }));
  const [legacy] = loadAllProjects();
  expect([legacy.status, legacy.layout, legacy.page]).toEqual(['published', 'standalone', 'sabi']);
  expect(rows()).toEqual([['sabi-input', '/sabi']]);
  expect(getProjectSlugsForBuild()).toEqual([]);
});

test('Teaser standalone shows a static row publicly and stays reachable in dev', () => {
  load(standalone('teaser'));
  dev = false;
  expect(rows()).toEqual([['sabi-input', undefined]]);
  expect(getProjectSlugsForBuild()).toEqual([]);
  expect(devRows(standalone('teaser'))).toEqual([['sabi-input', '/sabi']]);
});

test('Draft standalone is hidden publicly and shown in dev', () => {
  load(standalone('draft'));
  dev = false;
  expect(rows()).toEqual([]);
  expect(getProjectSlugsForBuild()).toEqual([]);
  expect(devRows(standalone('draft'))).toEqual([['sabi-input', '/sabi']]);
});

test('only a Public owner keeps the Sabi site in the build', () => {
  const owner = (fields: Record<string, unknown>) => project('sabi-input', { listings: { play: { ...listing, href: '/sabi' } }, ...fields });
  expect(hiddenStandalonePages([owner({ status: 'published', layout: 'standalone', page: 'sabi' })])).toEqual([]);
  expect(hiddenStandalonePages([owner({ status: 'image' })])).toEqual([]);
  expect(hiddenStandalonePages([owner({ status: 'teaser', layout: 'standalone', page: 'sabi' })]).map(({ key }) => key)).toEqual(['sabi']);
  expect(hiddenStandalonePages([owner({ status: 'draft', layout: 'standalone', page: 'sabi' })]).map(({ key }) => key)).toEqual(['sabi']);
  expect(hiddenStandalonePages([]).map(({ key }) => key)).toEqual(['sabi']);
});

test('normalisation leaves ordinary projects untouched', () => {
  const doc = project('plain', { status: 'draft', layout: 'writeup' });
  expect(normalizeStandaloneProject(doc)).toBe(doc);
});

#!/usr/bin/env node

import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { projectWithSingleListing } from '../src/lib/singleListing.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const root = path.resolve(args.find((arg) => !arg.startsWith('--')) ?? process.cwd());
const contentDir = path.join(root, 'src/content');
const projectsDir = path.join(contentDir, 'projects');
const pagesDir = path.join(contentDir, 'pages');

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const jsonFiles = async (dir) => (await readdir(dir)).filter((file) => file.endsWith('.json')).sort();
const changed = [];

async function save(file, before, after) {
  if (isDeepStrictEqual(before, after)) return;
  changed.push(path.relative(root, file));
  if (!dry) await writeFile(file, `${JSON.stringify(after, null, 2)}\n`, 'utf8');
}

const projects = await Promise.all((await jsonFiles(projectsDir)).map(async (file) => ({
  file: path.join(projectsDir, file),
  slug: file.replace(/\.json$/, ''),
  data: await readJson(path.join(projectsDir, file)),
})));
const homeIndex = await readJson(path.join(pagesDir, 'home-index.json'));

const gridSlugs = (grid) => projects
  .filter(({ file, data }) => !file.endsWith('-old.json') && data.listings?.[grid])
  .map(({ slug, data }) => ({ slug: data.slug ?? slug, order: data.listings[grid].order ?? 999 }))
  .sort((a, b) => a.order - b.order)
  .map(({ slug }) => slug);

function withoutGrid(section) {
  if (section?.type !== 'projectList' || !Object.hasOwn(section, 'grid')) return section;
  const { grid, ...rest } = section;
  if (Array.isArray(rest.projects)) return rest;
  return Object.fromEntries(Object.entries(rest).flatMap(([key, value]) => key === 'title'
    ? [[key, value], ['projects', gridSlugs(grid === 'play' ? 'play' : 'home')]]
    : [[key, value]]));
}

for (const { file, slug, data } of projects) {
  await save(file, data, projectWithSingleListing(slug, data, homeIndex.sections));
}

for (const file of await jsonFiles(pagesDir)) {
  const absolute = path.join(pagesDir, file);
  if (file === 'home.json' || file === 'play.json') {
    changed.push(`${path.relative(root, absolute)} (deleted)`);
    if (!dry) await rm(absolute);
    continue;
  }
  const data = await readJson(absolute);
  if (!Array.isArray(data.sections)) continue;
  await save(absolute, data, { ...data, sections: data.sections.map(withoutGrid) });
}

console.log(`${dry ? '[dry] ' : ''}${changed.length ? changed.join('\n') : 'Already migrated.'}`);

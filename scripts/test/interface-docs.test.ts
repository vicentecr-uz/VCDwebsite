import { expect, test } from 'bun:test';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '../..');
const index = readFileSync(path.join(root, 'docs/interface-conventions.md'), 'utf8');
const links = [...index.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)].map((m) => m[1]).filter((href) => !/^https?:/.test(href));

const walkFiles = (dir: string, matcher: RegExp): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, matcher));
    else if (entry.isFile() && matcher.test(entry.name)) out.push(full);
  }
  return out;
};

test('the interface index stays under 40 lines', () => {
  expect(index.trimEnd().split('\n').length).toBeLessThan(40);
});

test('every index link resolves and every topic file is linked', () => {
  expect(links.filter((href) => !existsSync(path.join(root, 'docs', href)))).toEqual([]);
  const topics = readdirSync(path.join(root, 'docs/interface')).filter((name) => name.endsWith('.md'));
  expect(topics.filter((name) => !links.includes(`interface/${name}`))).toEqual([]);
});

test('good-enough markers across src/ name an issue', () => {
  const bad = walkFiles(path.join(root, 'src'), /\.(astro|ts|tsx|js|mjs|css)$/)
    .filter((file) => /good-enough\b(?!: #\d+)/.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(root, file));
  expect(bad).toEqual([]);
});

test('every ADR is linked in docs/adr/README.md and avoids brittle line numbers', () => {
  const adrDir = path.join(root, 'docs/adr');
  const readme = readFileSync(path.join(adrDir, 'README.md'), 'utf8');
  const adrs = readdirSync(adrDir).filter((name) => /^\d{4}-.+\.md$/.test(name)).sort();
  const unlinked = adrs.filter((name) => !readme.includes(`(${name})`));
  const withLineNumbers = adrs.filter((name) => /:L\d+|\bline \d+\b/.test(readFileSync(path.join(adrDir, name), 'utf8')));
  expect(unlinked).toEqual([]);
  expect(withLineNumbers).toEqual([]);
});

test('every repository skill in .agents/skills has a relative symlink in .claude/skills', () => {
  const agentsDir = path.join(root, '.agents/skills');
  const claudeDir = path.join(root, '.claude/skills');
  const skills = readdirSync(agentsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  const bad = skills.filter((name) => {
    const linkPath = path.join(claudeDir, name);
    if (!existsSync(linkPath) || !lstatSync(linkPath).isSymbolicLink()) return true;
    return readlinkSync(linkPath) !== `../../.agents/skills/${name}`;
  });
  expect(bad).toEqual([]);
});

test('legacy project components are imported only by src/pages/[slug].astro', () => {
  const allowed = new Set(['src/pages/[slug].astro']);
  const offenders = walkFiles(path.join(root, 'src'), /\.(astro|ts|tsx|js|mjs)$/)
    .filter((file) => !path.relative(root, file).startsWith('src/components/project/legacy/'))
    .filter((file) => /project\/legacy\//.test(readFileSync(file, 'utf8')))
    .map((file) => path.relative(root, file))
    .filter((rel) => !allowed.has(rel));
  expect(offenders).toEqual([]);
});

test('data-slide-selection is not hand-wired outside SegmentedControl.astro', () => {
  const allowed = new Set([
    'src/components/ui/SegmentedControl.astro',
    'src/styles/dev-chrome.css',
  ]);
  const baseline = new Set([
    'src/components/DevGalleryPages.astro',
    'src/components/project/demos/SabiStage.tsx',
  ]);
  const found = walkFiles(path.join(root, 'src'), /\.(astro|ts|tsx|js|mjs|css)$/)
    .filter((file) => readFileSync(file, 'utf8').includes('data-slide-selection'))
    .map((file) => path.relative(root, file))
    .filter((rel) => !allowed.has(rel));
  expect(found.filter((rel) => !baseline.has(rel))).toEqual([]);
  expect([...baseline].filter((rel) => !found.includes(rel))).toEqual([]);
});

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AstroCheck } from '@astrojs/language-server';

const BASELINE_PATH = 'scripts/type-baseline.json';
const OPTIONAL_DEP_FILES = new Set(['src/lib/lapseDev.ts']);
const root = process.cwd();
const checker = new AstroCheck(root, createRequire(import.meta.url).resolve('typescript'), undefined);
const { fileResult } = await checker.lint({});

const errors = {};
for (const { fileUrl, errors: diagnostics } of fileResult) {
  const found = diagnostics.filter((d) => d.severity === 1);
  if (found.length) errors[path.relative(root, fileURLToPath(fileUrl))] = { found };
}
const counts = Object.fromEntries(Object.entries(errors).map(([file, { found }]) => [file, found.length]).sort(([a], [b]) => a.localeCompare(b)));
const total = Object.values(counts).reduce((a, b) => a + b, 0);

const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : {};

if (process.argv.includes('--update')) {
  const next = { ...counts };
  for (const file of OPTIONAL_DEP_FILES) {
    if (existsSync(file) && (baseline[file] ?? 0) > (next[file] ?? 0)) next[file] = baseline[file];
  }
  const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
  const nextTotal = Object.values(sorted).reduce((a, b) => a + b, 0);
  writeFileSync(BASELINE_PATH, JSON.stringify(sorted, null, 2) + '\n');
  console.log(`Baseline: ${nextTotal} type errors in ${Object.keys(sorted).length} files.`);
  process.exit(0);
}

const grownFromTarget = new Set();
const againstIndex = process.argv.indexOf('--against');
if (againstIndex !== -1) {
  const ref = process.argv[againstIndex + 1];
  if (!ref) {
    console.error('Missing ref after --against.');
    process.exit(1);
  }
  let target;
  try {
    target = JSON.parse(execFileSync('git', ['show', `${ref}:${BASELINE_PATH}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    console.log(`No baseline on ${ref}; checking this branch only.`);
  }
  if (target) {
    const renamedFrom = new Map(
      execFileSync('git', ['diff', '--name-status', '-M', ref], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split('\n')
        .filter((line) => line.startsWith('R'))
        .map((line) => line.split('\t'))
        .map(([, from, to]) => [to, from]),
    );
    for (const file of Object.keys({ ...baseline, ...counts })) {
      if ((counts[file] ?? 0) > (target[renamedFrom.get(file) ?? file] ?? 0)) grownFromTarget.add(file);
    }
  }
}

const grown = Object.keys(counts).filter((file) => counts[file] > (baseline[file] ?? 0) || grownFromTarget.has(file));
const shrunk = Object.keys(baseline).filter((file) => !OPTIONAL_DEP_FILES.has(file) && (!existsSync(file) || (counts[file] ?? 0) < baseline[file]));

for (const file of grown) {
  console.error(`${file}: ${counts[file]} type errors (baseline ${baseline[file] ?? 0})`);
  for (const d of errors[file].found) console.error(`  ${file}:${d.range.start.line + 1}:${d.range.start.character + 1} ts(${d.code}) ${d.message.split('\n')[0]}`);
}
if (grown.length) {
  console.error('\nFix the type errors above. Files not in scripts/type-baseline.json must have none.');
  process.exit(1);
}
if (shrunk.length) {
  for (const file of shrunk) console.error(`${file}: ${counts[file] ?? 0} type errors (baseline ${baseline[file]})`);
  console.error('\nThe type baseline does not match the code. Run `bun run typecheck --update`.');
  process.exit(1);
}
console.log(`Type errors: ${total} in ${Object.keys(counts).length} files, none above baseline.`);

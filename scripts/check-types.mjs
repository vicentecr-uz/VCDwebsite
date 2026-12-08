import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AstroCheck } from '@astrojs/language-server';

const BASELINE_PATH = 'scripts/type-baseline.json';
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

if (process.argv.includes('--update')) {
  writeFileSync(BASELINE_PATH, JSON.stringify(counts, null, 2) + '\n');
  console.log(`Baseline: ${total} type errors in ${Object.keys(counts).length} files.`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
const grown = Object.keys(counts).filter((file) => counts[file] > (baseline[file] ?? 0));
const shrunk = Object.keys(baseline).filter((file) => existsSync(file) && (counts[file] ?? 0) < baseline[file]);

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
  console.error('\nFewer type errors than the baseline. Run `bun run typecheck --update` and commit scripts/type-baseline.json.');
  process.exit(1);
}
console.log(`Type errors: ${total} in ${Object.keys(counts).length} files, none above baseline.`);

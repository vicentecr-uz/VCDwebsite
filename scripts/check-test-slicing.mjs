import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parse } from '@babel/parser';

const BASELINE_PATH = 'scripts/test-slicing-baseline.json';
const BLOB_IMPORT = /^\s*[`'"]?\s*blob:/;
const SCRIPT_URL = /^data:(text|application)\/(java|ecma)script/;

export function slicingSinks(code, file) {
  const ast = parse(code, { sourceType: 'module', plugins: file.endsWith('.ts') ? ['typescript'] : file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['jsx'], errorRecovery: true, allowAwaitOutsideFunction: true });
  const found = [];
  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;
    const line = node.loc?.start.line;
    if ((node.type === 'NewExpression' || node.type === 'CallExpression') && node.callee.type === 'Identifier' && (node.callee.name === 'Function' || node.callee.name === 'eval')) found.push(`${line}: ${node.callee.name}()`);
    if (node.type === 'ImportExpression' || (node.type === 'CallExpression' && node.callee.type === 'Import')) {
      const arg = node.source ?? node.arguments[0];
      if (arg && BLOB_IMPORT.test(code.slice(arg.start, arg.end))) found.push(`${line}: import() of a blob: URL`);
    }
    const literal = node.type === 'StringLiteral' ? node.value : node.type === 'TemplateLiteral' ? node.quasis[0].value.cooked : '';
    if (SCRIPT_URL.test(literal ?? '')) found.push(`${line}: a JavaScript data: URL`);
    if (node.type === 'ImportDeclaration' && /^(node:)?vm$/.test(node.source.value)) found.push(`${line}: node:vm`);
    for (const key of Object.keys(node)) {
      if (key === 'loc') continue;
      const value = node[key];
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  };
  visit(ast.program);
  return found;
}

function main() {
  const offenders = {};
  for (const file of [...new Bun.Glob('scripts/test/**/*.{ts,tsx,mjs,js}').scanSync()].sort()) {
    const sinks = slicingSinks(readFileSync(file, 'utf8'), file);
    if (sinks.length) offenders[file] = sinks;
  }
  const files = Object.keys(offenders);

  if (process.argv.includes('--update')) {
    const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
    const added = files.filter((file) => !baseline.includes(file));
    if (added.length) {
      console.error(`--update only shrinks the baseline. New offenders: ${added.join(', ')}`);
      process.exit(1);
    }
    writeFileSync(BASELINE_PATH, JSON.stringify(files, null, 2) + '\n');
    console.log(`Baseline: ${files.length} test files still run code built from text.`);
    return;
  }

  const baseline = new Set(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')));
  let target = baseline;
  if (process.argv.includes('--against')) {
    const ref = process.argv[process.argv.indexOf('--against') + 1];
    try {
      target = new Set(JSON.parse(execFileSync('git', ['show', `${ref}:${BASELINE_PATH}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })));
    } catch {
      console.log(`No baseline on ${ref}; checking this branch only.`);
    }
  }
  const added = files.filter((file) => !baseline.has(file) || !target.has(file));
  const cleared = [...baseline].filter((file) => !offenders[file]);
  for (const file of added) for (const sink of offenders[file]) console.error(`${file}:${sink}`);
  if (added.length) {
    console.error('\nTests must not run code cut from source text. Import the module instead; if the logic sits in an .astro <script>, move it into src/scripts or src/lib, import it from the component and the test, and assert on the DOM it changes (see #381–#390).');
    process.exit(1);
  }
  if (cleared.length) {
    for (const file of cleared) console.error(`${file}: no longer runs code built from text`);
    console.error('\nShrink the baseline: run `bun scripts/check-test-slicing.mjs --update`.');
    process.exit(1);
  }
  console.log(`No new source-slicing tests. ${files.length} remain under the ratchet.`);
}

if (import.meta.main) main();

import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CONTENT_REPO_PATHS } from './content-repository.mjs';

const STEPS = ['typecheck', 'lint', 'lint:comments', 'lint:unused', 'lint:test-slicing', 'tokens:check', 'test:unit'];
const NEEDS_QUIET = new Set(['test:unit', 'lint:test-slicing']);
const STAMP = '.dev-session/check-passed';

const statOf = (file) => lstatSync(file, { throwIfNoEntry: false });

function hashStats(hash, target) {
  const stat = statOf(target);
  if (!stat) return;
  if (!stat.isDirectory()) return hash.update(`${target}\0${stat.size}\0${stat.mtimeMs}\0`);
  hash.update(`${target}/\0`);
  for (const name of readdirSync(target).sort()) hashStats(hash, path.join(target, name));
}

export function treeKey() {
  const hash = createHash('sha256').update(`${Bun.version}\0${statOf('node_modules')?.mtimeMs}\0`);
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  for (const file of [...new Set(listed.split('\0'))].sort()) {
    const stat = file && statOf(file);
    if (!stat || stat.isDirectory()) continue;
    hash.update(`${file}\0${stat.mode}\0`).update(stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file)).update('\0');
  }
  for (const target of [...CONTENT_REPO_PATHS, '.env', '.dev.vars']) hashStats(hash, target);
  return hash.digest('hex');
}

const readStamp = () => {
  try {
    return readFileSync(STAMP, 'utf8');
  } catch {
    return '';
  }
};

const writeStamp = (value) => {
  mkdirSync(path.dirname(STAMP), { recursive: true });
  writeFileSync(STAMP, value);
};

async function runStep(name) {
  const started = performance.now();
  const run = Bun.spawn([process.execPath, 'run', '--silent', name], { stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
  return { name, code, output: (stdout + stderr).trim(), seconds: ((performance.now() - started) / 1000).toFixed(1) };
}

async function runTogether(steps) {
  const results = await Promise.all(steps.map(runStep));
  for (const result of results.filter(({ name, code }) => code !== 0 && NEEDS_QUIET.has(name))) {
    const alone = await runStep(result.name);
    const note = `Failed beside the other steps, ${alone.code === 0 ? 'passed' : 'failed again'} alone.`;
    Object.assign(result, alone, { output: alone.code === 0 ? `${note} First output:\n${result.output}` : `${note}\n${alone.output}` });
  }
  return results;
}

async function runInTurn(steps) {
  const results = [];
  for (const name of steps) results.push(await runStep(name));
  return results;
}

async function main() {
  const { force, skip } = parseArgs({ options: { force: { type: 'boolean' }, skip: { type: 'string', multiple: true, default: [] } } }).values;
  const unknown = skip.filter((name) => !STEPS.includes(name));
  if (unknown.length) {
    console.error(`Unknown step: ${unknown.join(', ')}. Steps: ${STEPS.join(', ')}.`);
    process.exit(1);
  }
  const steps = STEPS.filter((name) => !skip.includes(name));
  const ci = Boolean(process.env.CI);
  const key = treeKey();
  if (!ci && !force && readStamp() === key) {
    console.log('This exact tree already passed. Run `bun run check --force` to repeat it.');
    return;
  }
  const claim = `running ${randomUUID()}`;
  if (!ci) writeStamp(claim);
  const results = await (ci ? runInTurn(steps) : runTogether(steps));
  for (const { name, code, output, seconds } of results.sort((a, b) => Number(a.code !== 0) - Number(b.code !== 0))) {
    console.log(`\n── ${name} ${code === 0 ? 'passed' : 'FAILED'} in ${seconds}s\n${output}`);
  }
  if (results.some(({ code }) => code !== 0)) process.exit(1);
  if (!ci && !skip.length && readStamp() === claim && treeKey() === key) writeStamp(key);
}

if (import.meta.main) await main();

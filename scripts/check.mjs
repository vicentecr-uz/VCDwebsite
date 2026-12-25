import { Database } from 'bun:sqlite';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CONTENT_REPO_PATHS } from './content-repository.mjs';

const STEPS = ['typecheck', 'lint', 'lint:comments', 'lint:unused', 'lint:test-slicing', 'tokens:check', 'test:unit'];
const NEEDS_QUIET = new Set(['test:unit', 'lint:test-slicing']);
const STATE = '.dev-session/check.sqlite';
const SIZE_AND_TIME_ONLY = new Set(['media', 'public/images', 'public/videos', 'uploads']);

const statOf = (file) => lstatSync(file, { throwIfNoEntry: false });

function hashPath(hash, target, contents) {
  const stat = statOf(target);
  if (!stat) return;
  hash.update(`${target}\0${stat.mode}\0`);
  if (stat.isDirectory()) {
    for (const name of readdirSync(target).sort()) hashPath(hash, path.join(target, name), contents);
  } else if (stat.isSymbolicLink()) hash.update(`${readlinkSync(target)}\0`);
  else if (contents) hash.update(`${stat.size}\0`).update(readFileSync(target));
  else hash.update(`${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}\0`);
}

export function treeKey() {
  const hash = createHash('sha256').update(`${Bun.version}\0${statOf('node_modules')?.mtimeMs}\0`);
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  for (const file of [...new Set(listed.split('\0'))].sort()) {
    if (file && !statOf(file)?.isDirectory()) hashPath(hash, file, true);
  }
  const localEnv = readdirSync('.').filter((name) => /^\.(env|dev\.vars)/.test(name)).sort();
  for (const target of [...CONTENT_REPO_PATHS, ...localEnv]) hashPath(hash, target, !SIZE_AND_TIME_ONLY.has(target));
  return hash.digest('hex');
}

function openState() {
  mkdirSync(path.dirname(STATE), { recursive: true });
  const db = new Database(STATE);
  db.run('PRAGMA busy_timeout = 5000');
  db.run('CREATE TABLE IF NOT EXISTS latest (id INTEGER PRIMARY KEY CHECK (id = 1), run TEXT NOT NULL, passed TEXT)');
  return {
    passed: () => db.query('SELECT passed FROM latest').get()?.passed,
    claim: (run) => db.run('INSERT OR REPLACE INTO latest VALUES (1, ?, NULL)', [run]),
    recordPass: (run, key) => db.run('UPDATE latest SET passed = ? WHERE run = ?', [key, run]),
  };
}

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
    Object.assign(result, alone, { repeated: true, output: alone.code === 0 ? `${note} First output:\n${result.output}` : `${note}\n${alone.output}` });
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
  const state = process.env.CI ? null : openState();
  const key = treeKey();
  if (state && !force && state.passed() === key) {
    console.log('This exact tree already passed. Run `bun run check --force` to repeat it.');
    return;
  }
  const run = randomUUID();
  state?.claim(run);
  const results = await (state ? runTogether(steps) : runInTurn(steps));
  for (const { name, code, output, seconds } of results.sort((a, b) => Number(a.code !== 0) - Number(b.code !== 0))) {
    console.log(`\n── ${name} ${code === 0 ? 'passed' : 'FAILED'} in ${seconds}s\n${output}`);
  }
  if (results.some(({ code }) => code !== 0)) process.exit(1);
  const repeated = results.filter((result) => result.repeated).map(({ name }) => name);
  if (repeated.length) console.log(`\nPass not recorded: ${repeated.join(', ')} failed first and passed when repeated.`);
  else if (state && !skip.length && treeKey() === key) state.recordPass(run, key);
}

if (import.meta.main) await main();

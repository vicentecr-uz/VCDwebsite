import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const script = path.join(import.meta.dir, '../check.mjs');
const STEPS = ['typecheck', 'lint', 'lint:comments', 'lint:unused', 'lint:test-slicing', 'tokens:check', 'test:unit'];
const { CI: _ci, ...env } = process.env;
let root;

setDefaultTimeout(30_000);

const check = (args = [], extra = {}) => {
  const run = Bun.spawnSync([process.execPath, script, ...args], { cwd: root, env: { ...env, ...extra } });
  return { code: run.exitCode, output: run.stdout.toString() + run.stderr.toString() };
};
const passed = (output) => STEPS.filter((step) => output.includes(`── ${step} passed`));
const unitRuns = async () => (await readFile(path.join(root, 'runs'), 'utf8')).length;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'vcd-check-'));
  await writeFile(path.join(root, 'engine.txt'), 'good');
  const scripts = Object.fromEntries(STEPS.map((step) => [step, 'true']));
  scripts['test:unit'] = 'printf x >> runs; ! rm busy 2>/dev/null';
  scripts.lint = 'grep -q good engine.txt';
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts }));
});
afterEach(() => rm(root, { recursive: true, force: true }));

test('every run runs every step, locally and in CI', async () => {
  for (const extra of [{}, {}, { CI: 'true' }]) {
    const { code, output } = check([], extra);
    expect(code).toBe(0);
    expect(passed(output)).toEqual(STEPS);
  }
  expect(await unitRuns()).toBe(3);
});

test('unit tests that fail beside the other steps are judged by a run alone, and the output says so', async () => {
  await writeFile(path.join(root, 'busy'), '');
  const { code, output } = check();
  expect(code).toBe(0);
  expect(output).toMatch(/── test:unit passed.*\nFailed beside the other steps, passed alone\./);
  expect(await unitRuns()).toBe(2);
});

test('one failing step fails the check and the rest are still reported', async () => {
  await writeFile(path.join(root, 'engine.txt'), 'bad');
  for (const [args, extra] of [[[], {}], [['--skip', 'typecheck'], { CI: 'true' }]]) {
    const { code, output } = check(args, extra);
    expect(code).toBe(1);
    expect(output).toContain('── lint FAILED');
    expect(passed(output)).toEqual(STEPS.filter((step) => step !== 'lint' && !args.includes(step)));
  }
});

test('skipped steps do not run and every other step does', () => {
  const skipped = ['typecheck', 'test:unit'];
  for (const extra of [{}, { CI: 'true' }]) {
    const { code, output } = check(skipped.flatMap((step) => ['--skip', step]), extra);
    expect(code).toBe(0);
    expect(passed(output)).toEqual(STEPS.filter((step) => !skipped.includes(step)));
  }
});

test('an unknown step, an unknown option or nothing left to run fails before anything runs', () => {
  for (const args of [['--skip', 'typo'], ['--skip', 'typecheck,lint'], ['--skip'], ['--force'], STEPS.flatMap((step) => ['--skip', step])]) {
    const { code, output } = check(args);
    expect(code).not.toBe(0);
    expect(passed(output)).toEqual([]);
  }
  expect(check(['--skip', 'typo']).output).toContain('Unknown step: typo');
});

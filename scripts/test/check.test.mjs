import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const script = path.join(import.meta.dir, '../check.mjs');
const STEPS = ['typecheck', 'lint', 'lint:comments', 'lint:unused', 'lint:test-slicing', 'tokens:check', 'test:unit'];
let root;

setDefaultTimeout(30_000);

const { CI: _ci, GIT_DIR: _dir, GIT_INDEX_FILE: _index, GIT_WORK_TREE: _tree, ...inherited } = process.env;
const env = { ...inherited, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (...args) => execFileSync('git', args, { cwd: root, env });

const check = (args = [], extra = {}) => {
  const run = Bun.spawnSync([process.execPath, script, ...args], { cwd: root, env: { ...env, ...extra } });
  return { code: run.exitCode, output: run.stdout.toString() + run.stderr.toString() };
};
const runs = async () => (await readFile(path.join(root, '.dev-session/runs'), 'utf8')).length;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'vcd-check-'));
  git('init', '-q');
  await mkdir(path.join(root, '.dev-session'));
  await mkdir(path.join(root, 'src/content'), { recursive: true });
  await writeFile(path.join(root, '.gitignore'), '.dev-session/\nsrc/content/\nmedia/\n.env.production\n');
  await writeFile(path.join(root, 'src/content/page.json'), '{}');
  await writeFile(path.join(root, 'engine.txt'), 'good');
  const scripts = Object.fromEntries(STEPS.map((step) => [step, 'true']));
  scripts['test:unit'] = 'printf x >> .dev-session/runs; test ! -e .dev-session/broken && ! rm .dev-session/busy 2>/dev/null';
  scripts.lint = 'grep -q good engine.txt';
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts }));
});
afterEach(() => rm(root, { recursive: true, force: true }));

test('a tree that passed is not checked again until something in it changes', async () => {
  expect(check().code).toBe(0);
  expect(check().code).toBe(0);
  expect(await runs()).toBe(1);

  await writeFile(path.join(root, 'engine.txt'), 'good again');
  check();
  expect(await runs()).toBe(2);

  await writeFile(path.join(root, 'untracked.txt'), 'new');
  check();
  expect(await runs()).toBe(3);

  await writeFile(path.join(root, 'src/content/page.json'), '{"title":"changed"}');
  check();
  expect(await runs()).toBe(4);
});

test('committing a tree that passed does not check it again', async () => {
  check();
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x');
  expect(check().code).toBe(0);
  expect(await runs()).toBe(1);
});

test('CI and --force always run every step', async () => {
  check();
  check([], { CI: 'true' });
  check(['--force']);
  expect(await runs()).toBe(3);
});

test('a forced failure forgets the earlier pass', async () => {
  check();
  await writeFile(path.join(root, '.dev-session/broken'), '');
  expect(check(['--force']).code).toBe(1);
  expect(check().code).toBe(1);
});

test.each(['src/content/page.json', '.env.production', '.dev.vars', 'media/clip.bin'])('%s changed behind an unchanged modified time is checked again', async (file) => {
  const kept = new Date(1_700_000_000_000);
  await mkdir(path.join(root, 'media'));
  for (const [index, value] of ['good', 'fail'].entries()) {
    await writeFile(path.join(root, file), value);
    await utimes(path.join(root, file), kept, kept);
    check();
    expect(await runs()).toBe(index + 1);
  }
});

test('an older run paused in its final scan does not hide a newer failure', async () => {
  const bin = path.join(root, '.dev-session/bin');
  const at = (name) => path.join(root, '.dev-session', name);
  await mkdir(bin);
  await writeFile(path.join(bin, 'git'), `#!/bin/sh
if [ -e '${at('first')}' ]; then
  touch '${at('scanning')}'
  n=0; while [ ! -e '${at('go')}' ] && [ $n -lt 500 ]; do sleep 0.02; n=$((n + 1)); done
fi
touch '${at('first')}'
exec '${Bun.which('git')}' "$@"
`);
  await chmod(path.join(bin, 'git'), 0o755);
  const older = Bun.spawn([process.execPath, script], { cwd: root, env: { ...env, PATH: `${bin}:${env.PATH}` }, stdout: 'ignore', stderr: 'ignore' });
  while (older.exitCode === null && !existsSync(at('scanning'))) await Bun.sleep(10);
  expect(existsSync(at('scanning'))).toBe(true);

  await writeFile(at('broken'), '');
  expect(check(['--force']).code).toBe(1);
  await writeFile(at('go'), '');
  expect(await older.exited).toBe(0);
  expect(check().code).toBe(1);
});

test('a pass in CI is not reused locally', async () => {
  expect(check([], { CI: 'true' }).code).toBe(0);
  check();
  expect(await runs()).toBe(2);
});

test('unit tests that only pass when repeated pass the check but are never remembered', async () => {
  await writeFile(path.join(root, '.dev-session/busy'), '');
  const busy = check();
  expect(busy.code).toBe(0);
  expect(busy.output).toContain('Failed beside the other steps, passed alone.');
  expect(busy.output).toContain('Pass not recorded: test:unit');
  expect(await runs()).toBe(2);
  expect(check().output).not.toContain('already passed');
  expect(await runs()).toBe(3);
});

test('one failing step fails the check, still reports the rest, and is never remembered', async () => {
  await writeFile(path.join(root, 'engine.txt'), 'bad');
  const first = check();
  expect(first.code).toBe(1);
  expect(first.output).toContain('lint FAILED');
  expect(first.output).toContain('test:unit passed');
  expect(check().code).toBe(1);
  expect(await runs()).toBe(2);
});

test('skipped steps do not run and every other step does', () => {
  const skipped = ['typecheck', 'test:unit'];
  for (const extra of [{}, { CI: 'true' }]) {
    const { code, output } = check(skipped.flatMap((step) => ['--skip', step]), extra);
    expect(code).toBe(0);
    expect(STEPS.filter((step) => output.includes(`── ${step} passed`))).toEqual(STEPS.filter((step) => !skipped.includes(step)));
  }
});

test('a failure beside skipped steps still fails the check', async () => {
  await writeFile(path.join(root, 'engine.txt'), 'bad');
  expect(check(['--skip', 'typecheck'], { CI: 'true' }).code).toBe(1);
});

test('an unknown step name or option fails before anything runs', async () => {
  for (const args of [['--skip', 'typo'], ['--skip', 'typecheck,lint'], ['--skip'], ['--skp', 'lint']]) {
    const { code, output } = check(args);
    expect(code).not.toBe(0);
    expect(output).not.toContain('passed in');
  }
  expect(check(['--skip', 'typo']).output).toContain('Unknown step: typo');
});

test('a run with skipped steps never records a pass', async () => {
  expect(check(['--skip', 'lint']).code).toBe(0);
  check();
  expect(await runs()).toBe(2);

  check(['--force', '--skip', 'lint']);
  check();
  expect(await runs()).toBe(4);
});

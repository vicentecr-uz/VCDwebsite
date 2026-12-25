import { afterEach, expect, test } from 'bun:test';
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createPublisher, publicTitle, wordingFromPages } from '../lib/ask-publish.mjs';
import { createAskTools } from '../lib/ask-tools.mjs';

const execFile = promisify(execFileCallback);
const folders = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
const temporary = () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'vcd-ask-')));
  folders.push(folder);
  return folder;
};

const site = async ({ documents = [] } = {}) => {
  const top = temporary();
  const root = path.join(top, 'site');
  const origin = path.join(top, 'origin.git');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false'];
  const git = async (args, { raw = false, ...options } = {}) => {
    const { stdout } = await execFile('git', [...identity, ...args], { cwd: root, env, ...options });
    return raw ? stdout : stdout.trimEnd();
  };
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  const save = async (message) => { await git(['add', '.']); await git(['commit', '-qm', message]); return git(['rev-parse', 'HEAD']); };
  mkdirSync(root);
  await execFile('git', ['init', '-q', '--bare', '-b', 'main', origin], { env });
  await git(['init', '-q', '-b', 'main']);
  write('src/a.css', 'a { color: red }\n');
  const base = await save('base');
  await git(['remote', 'add', 'origin', origin]);
  await git(['push', '-q', 'origin', 'main']);
  await git(['checkout', '-qb', 'feat/ask-1']);
  const calls = [];
  const gh = async (args) => { calls.push(args); return args[1] === 'list' ? '[]' : 'https://github.com/o/r/pull/1\n'; };
  const publisher = createPublisher({ git, gh, inCopy: () => ({ cwd: root, env }), documents: async () => documents });
  const remote = async (ref) => git(['rev-parse', '--verify', '--quiet', ref], { cwd: origin }).catch(() => '');
  return { git, write, save, base, calls, publisher, remote };
};

test('what is published is exactly what was shown', async () => {
  const { git, write, save, base, calls, publisher, remote } = await site();
  write('src/a.css', 'a { color: blue }\n');
  await save('first try');
  write('src/b.css', 'b { color: green }\n');
  const job = { base, commit: await save('second try'), target: 'main', branch: 'feat/ask-1', title: 'feat: calmer links' };
  job.outgoing = await publisher.outgoing(job);
  expect(job.outgoing).toMatchObject({ title: 'feat: calmer links', files: ['M\tsrc/a.css', 'A\tsrc/b.css'], wording: [] });
  expect(job.outgoing.diff).toContain('+a { color: blue }');
  await publisher.publish(job, { tree: job.outgoing.tree, title: 'feat: my own title' });
  expect(await remote('feat/ask-1^{tree}')).toBe(await git(['rev-parse', `${job.commit}^{tree}`]));
  expect(await remote('feat/ask-1^')).toBe(base);
  expect(await git(['log', '-1', '--format=%B', job.pushed[0]])).toBe('feat: my own title');
  expect(calls.at(-1)).toContain('feat: my own title');
});

test('newer work on GitHub never changes what was shown', async () => {
  const { git, write, save, base, publisher, remote } = await site();
  write('src/a.css', 'a { color: blue }\n');
  const job = { base, commit: await save('change'), target: 'main', branch: 'feat/ask-1', title: '' };
  await git(['checkout', '-q', 'main']);
  write('src/new.css', 'n {}\n');
  await save('elsewhere');
  await git(['push', '-q', 'origin', 'main']);
  job.outgoing = await publisher.outgoing(job);
  await publisher.publish(job, { tree: job.outgoing.tree, title: 'feat: a' });
  expect(await remote('feat/ask-1^{tree}')).toBe(job.outgoing.tree);
  expect(await remote('feat/ask-1:src/new.css')).toBe('');
});

test('a change resting on unpublished work comes back to be seen, without that work', async () => {
  const { write, save, publisher, git, remote } = await site();
  write('src/token.css', ':root { --mine: 1px }\n');
  const base = await save('unpublished token');
  write('src/a.css', 'a { gap: var(--mine) }\n');
  const job = { base, commit: await save('uses the token'), target: 'feat/unpublished', branch: 'feat/ask-1', title: '' };
  const { moved, ...rest } = await publisher.outgoing(job);
  expect(rest).toEqual({});
  expect(moved.target).toBe('main');
  expect(await git(['ls-tree', '-r', '--name-only', moved.commit])).toBe('src/a.css');
  expect(await remote('feat/ask-1')).toBe('');
});

test('publishing refuses anything other than the version shown', async () => {
  const { write, save, base, publisher, remote, calls } = await site();
  write('src/a.css', 'a { color: blue }\n');
  const job = { base, commit: await save('one'), target: 'main', branch: 'feat/ask-1', title: '' };
  job.outgoing = await publisher.outgoing(job);
  const { tree } = job.outgoing;
  await expect(publisher.publish(job, { tree: 'f'.repeat(40), title: 'feat: a' })).rejects.toThrow('no longer the one');
  await expect(publisher.publish(job, { tree, title: 'a\nb' })).rejects.toThrow('one line');
  write('src/a.css', 'a { color: black }\n');
  job.commit = await save('two');
  await expect(publisher.publish(job, { tree, title: 'feat: a' })).rejects.toThrow('no longer the one');
  expect(await remote('feat/ask-1')).toBe('');
  expect(calls).toEqual([]);
});

test('a branch this request did not push is never overwritten or deleted', async () => {
  const { git, write, save, base, publisher, remote } = await site();
  await git(['push', '-q', 'origin', 'main:feat/ask-1']);
  write('src/a.css', 'a { color: blue }\n');
  const job = { base, commit: await save('one'), target: 'main', branch: 'feat/ask-1', title: '', pushed: ['e'.repeat(40)] };
  job.outgoing = await publisher.outgoing(job);
  await expect(publisher.publish(job, { tree: job.outgoing.tree, title: 'feat: a' })).rejects.toThrow('did not push');
  await expect(publisher.withdraw(job)).rejects.toThrow('did not push');
  expect(await remote('feat/ask-1')).toBe(base);
});

test('a commit is remembered before it is sent, so a restart can still take it down', async () => {
  const { write, save, base, publisher, remote } = await site();
  write('src/a.css', 'a { color: blue }\n');
  const job = { base, commit: await save('one'), target: 'main', branch: 'feat/ask-1', title: '' };
  job.outgoing = await publisher.outgoing(job);
  let saved;
  let there;
  await publisher.publish(job, { tree: job.outgoing.tree, title: 'feat: a' }, () => { saved = structuredClone(job); there = remote('feat/ask-1'); });
  expect(await there).toBe('');
  await publisher.withdraw(saved);
  expect(await remote('feat/ask-1')).toBe('');
});

test('hidden characters are shown, and files that cannot be read as lines stay local', async () => {
  const { write, save, base, publisher } = await site();
  write('src/a.css', 'a { color: blue }\u202e\u{e0100}\n');
  const job = { base, commit: await save('one'), target: 'main', branch: 'feat/ask-1', title: '' };
  expect((await publisher.outgoing(job)).diff).toContain('⟨U+202E⟩⟨U+E0100⟩');
  write('public/a.bin', 'a\0b');
  job.commit = await save('two');
  await expect(publisher.outgoing(job)).rejects.toThrow('line by line');
});

test('wording from pages is pointed out, even in part', () => {
  const documents = [
    { slug: 'secret-client', status: 'draft', data: { title: 'Quiet Harbour', sections: [{ paragraphs: ['<p>Forty branches moved to the <b>new rota</b> in a single month.</p>'] }] } },
    { slug: 'home', data: { intro: 'I design tools for people who make things.' } },
  ];
  expect(wordingFromPages("const name = 'Quiet Harbour';", documents)).toEqual(['quiet harbour']);
  expect(wordingFromPages('src/components/SecretClient.astro secret-client', documents)).toEqual(['secret client']);
  expect(wordingFromPages('label="branches moved to the new rota"', documents)).toEqual(['branches moved to the new', 'moved to the new rota']);
  expect(wordingFromPages('tools for people who make', documents)).toHaveLength(1);
  expect(wordingFromPages('padding: var(--space-unit); display: flex;', documents)).toEqual([]);
  expect(publicTitle('feat: larger quotes', documents)).toBe('feat: larger quotes');
  for (const title of ['feat: quotes for Quiet Harbour', 'feat: forty branches moved to the new rota', 'larger quotes', '']) expect(publicTitle(title, documents)).toBe('feat: change requested from the editor');
});

test('after a restart only a preview running in the request’s own copy is stopped', async () => {
  const folder = temporary();
  const other = temporary();
  for (const place of [folder, other]) writeFileSync(path.join(place, 'astro.mjs'), 'setTimeout(() => {}, 20000)');
  const run = async (cwd) => {
    const child = spawn('node', ['./astro.mjs', 'dev', '--port', '4391'], { cwd, detached: true, stdio: 'ignore' });
    await new Promise((resolve) => child.once('spawn', resolve));
    await Bun.sleep(300);
    return child;
  };
  const alive = (child) => { try { process.kill(child.pid, 0); return child.exitCode === null && child.signalCode === null; } catch { return false; } };
  const [mine, theirs] = await Promise.all([run(folder), run(other)]);
  const tools = createAskTools({ root: folder, livePort: 1 });
  try {
    await tools.clearStray({ worktree: folder, previewPid: theirs.pid });
    await tools.clearStray({ worktree: folder, previewPid: mine.pid });
    await Bun.sleep(200);
    expect(alive(theirs)).toBe(true);
    if (existsSync('/usr/sbin/lsof')) expect(alive(mine)).toBe(false);
  } finally {
    for (const child of [mine, theirs]) child.kill('SIGKILL');
  }
});

import { afterEach, expect, test } from 'bun:test';
import { execFile as execFileCallback, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

const site = async ({ documents = [], login = () => 'editor' } = {}) => {
  const top = temporary();
  const root = path.join(top, 'site');
  const origin = path.join(top, 'origin.git');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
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
  const gh = async (args) => {
    if (args[0] === 'api') return login();
    calls.push(args);
    return args[1] === 'list' ? '[]' : 'https://github.com/o/r/pull/1\n';
  };
  const publisher = createPublisher({ root, remote: origin, gh, documents: async () => documents });
  const remote = async (ref) => git(['rev-parse', '--verify', '--quiet', ref], { cwd: origin }).catch(() => '');
  return { git, write, save, base, calls, publisher, remote, root, origin };
};

const reviewed = async (site) => {
  site.write('src/a.css', 'a { color: green }\n');
  const job = { base: site.base, commit: await site.save('private draft'), target: 'main', branch: 'feat/ask-1', title: 'feat: green' };
  job.outgoing = await site.publisher.outgoing(job);
  return job;
};

test('only the approved branch travels, even with followTags, notes and a push refspec', async () => {
  const repo = await site();
  const { git, publisher, base, origin } = repo;
  await git(['config', 'push.followTags', 'true']);
  await git(['config', 'remote.origin.push', 'refs/notes/*:refs/notes/*']);
  await git(['notes', 'add', '-m', 'local note', base]);
  await git(['tag', '-a', 'private-tag', '-m', 'local annotation', base]);
  const job = await reviewed(repo);
  await publisher.publish(job, job.outgoing);
  for (const ref of ['refs/notes/commits', 'refs/tags/private-tag', job.commit]) {
    const object = await git(['rev-parse', ref]);
    await expect(git(['cat-file', '-e', object], { cwd: origin })).rejects.toThrow();
  }
  const refs = () => git(['for-each-ref', '--format=%(refname)'], { cwd: origin });
  expect(await refs()).toBe('refs/heads/feat/ask-1\nrefs/heads/main');
  await git(['tag', '-a', 'another-tag', '-m', 'local annotation', base]);
  await publisher.withdraw(job);
  expect(await refs()).toBe('refs/heads/main');
});

test('push and withdrawal ignore destination overrides, hooks, signing and push options', async () => {
  const repo = await site();
  const { git, publisher, root, remote } = repo;
  const other = temporary();
  await git(['init', '--bare', '-q', other]);
  repo.write('.git/hooks/pre-push', '#!/bin/sh\nexit 1\n');
  chmodSync(path.join(root, '.git/hooks/pre-push'), 0o755);
  await git(['config', 'core.hooksPath', path.join(root, '.git/hooks')]);
  await git(['config', 'remote.origin.pushurl', other]);
  await git(['config', 'push.pushOption', 'private-option']);
  await git(['config', 'push.gpgSign', 'true']);
  await git(['config', 'push.recurseSubmodules', 'only']);
  const job = await reviewed(repo);
  await publisher.publish(job, job.outgoing);
  expect(await remote(job.branch)).toBe(job.pushed[0]);
  await publisher.withdraw(job);
  expect(await remote(job.branch)).toBe('');
  expect(await git(['for-each-ref'], { cwd: other })).toBe('');
});

test('system, user and process settings cannot redirect publication or inject push options', async () => {
  const repo = await site();
  const job = await reviewed(repo);
  const home = temporary();
  const settings = {
    HOME: home, GIT_CONFIG_SYSTEM: path.join(home, 'system'), GIT_CONFIG_GLOBAL: path.join(home, 'global'),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'push.pushOption', GIT_CONFIG_VALUE_0: 'private',
    GIT_COMMITTER_EMAIL: 'local@example.com', GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z',
  };
  writeFileSync(settings.GIT_CONFIG_SYSTEM, '[protocol "file"]\nallow = never\n');
  writeFileSync(settings.GIT_CONFIG_GLOBAL, `[url "${home}/other"]\npushInsteadOf = ${repo.origin}\n`);
  const original = { ...process.env };
  try {
    Object.assign(process.env, settings);
    await repo.publisher.publish(job, job.outgoing);
    expect(await repo.remote(job.branch)).toBe(job.pushed[0]);
    await repo.publisher.withdraw(job);
    expect(await repo.remote(job.branch)).toBe('');
  } finally {
    for (const key of Object.keys(settings)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});

test('review can fetch a new target without importing the checkout’s remotes or refs', async () => {
  const repo = await site();
  const { git, origin, base, publisher } = repo;
  const tip = await git(['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'upstream'], { cwd: origin });
  await git(['update-ref', 'refs/heads/a/refs/heads/main', base], { cwd: origin });
  await git(['update-ref', 'refs/heads/main', tip], { cwd: origin });
  expect(tip).not.toBe(base);
  const job = await reviewed(repo);
  expect(job.outgoing.tip).toBe(tip);
  expect(await git(['rev-parse', 'origin/main'])).toBe(base);
  await publisher.publish(job, job.outgoing);
  expect(await repo.remote(`${job.branch}^`)).toBe(base);
});

test('commit headers and message match the review despite local identity, dates and encoding', async () => {
  const repo = await site();
  const { publisher, git, origin } = repo;
  const job = await reviewed(repo);
  await git(['config', 'i18n.commitEncoding', 'ISO-8859-1']);
  const title = 'feat: café';
  await publisher.publish(job, { ...job.outgoing, title });
  const { tree, identity, date } = job.outgoing;
  expect(identity).toMatch(/@users\.noreply\.github\.com>$/);
  const stamp = Math.floor(Date.parse(date) / 1000);
  const person = `${identity} ${stamp} +0000`;
  expect(await git(['cat-file', 'commit', job.pushed[0]], { cwd: origin, raw: true })).toBe(
    `tree ${tree}\nparent ${job.base}\nauthor ${person}\ncommitter ${person}\n\n${title}\n`,
  );
});

test('switching GitHub accounts after review stops the push', async () => {
  let account = 'editor';
  const repo = await site({ login: () => account });
  const job = await reviewed(repo);
  expect(job.outgoing).toMatchObject({ account, repository: 'vicentecr-uz/VCDwebsite' });
  account = 'other';
  await expect(repo.publisher.publish(job, job.outgoing)).rejects.toThrow('no longer');
  expect(await repo.remote(job.branch)).toBe('');
  expect(repo.calls).toEqual([]);
});

test('a second review of the same tree invalidates the first, and the branch cannot change', async () => {
  const repo = await site();
  const job = await reviewed(repo);
  const first = job.outgoing;
  job.outgoing = await repo.publisher.outgoing(job);
  await expect(repo.publisher.publish(job, first)).rejects.toThrow('no longer');
  job.branch = 'feat/ask-2';
  await expect(repo.publisher.publish(job, job.outgoing)).rejects.toThrow('no longer');
  expect(repo.calls).toEqual([]);
});

test('a withdrawn parent cannot be republished by accepting a stale review', async () => {
  const repo = await site();
  const job = await reviewed(repo);
  await repo.git(['checkout', '--orphan', 'replacement']);
  repo.write('src/a.css', 'a {}\n');
  await repo.save('new history');
  await repo.git(['push', '-q', '--force', 'origin', 'HEAD:main']);
  await expect(repo.publisher.publish(job, job.outgoing)).rejects.toThrow('no longer');
  expect(await repo.remote(job.branch)).toBe('');
});

test('invalid UTF-8 and LFS pointers stay local, literal replacement characters survive', async () => {
  const { write, save, base, publisher } = await site();
  const job = { base, target: 'main', branch: 'feat/ask-1' };
  for (const bytes of [Buffer.from([0x63, 0x61, 0x66, 0xe9, 10]), `version https://git-lfs.github.com/spec/v1\noid sha256:${'f'.repeat(64)}\nsize 12\n`]) {
    write('public/data', bytes);
    job.commit = await save('unreadable');
    await expect(publisher.outgoing(job)).rejects.toThrow('line by line');
  }
  write('public/data', 'café � ⟨U+202E⟩\n');
  job.commit = await save('real text');
  expect((await publisher.outgoing(job)).diff).toContain('café � ⟨U+27E8⟩U+202E⟩');
});

test('unreadable bytes outside the displayed hunk also block review', async () => {
  const { write, save, publisher, git } = await site();
  const file = (line) => Buffer.concat([Buffer.from([0xff]), Buffer.from('\n'.repeat(10) + line)]);
  write('src/a.css', file('a'));
  const base = await save('old file');
  await git(['push', '-q', 'origin', 'HEAD:main']);
  write('src/a.css', file('b'));
  await expect(publisher.outgoing({ base, target: 'main', branch: 'feat/ask-1', commit: await save('edit') })).rejects.toThrow('line by line');
});

test('gitlinks and symlinks cannot pass as ordinary text files', async () => {
  const { git, root, base, publisher, save } = await site();
  const job = { base, target: 'main', branch: 'feat/ask-1' };
  symlinkSync('a.css', path.join(root, 'src/link'));
  job.commit = await save('link');
  await expect(publisher.outgoing(job)).rejects.toThrow('line by line');
  await git(['rm', '-q', 'src/link']);
  await git(['update-index', '--add', '--cacheinfo', `160000,${base},src/module`]);
  await git(['commit', '-qm', 'gitlink']);
  job.commit = await git(['rev-parse', 'HEAD']);
  await expect(publisher.outgoing(job)).rejects.toThrow('line by line');
});

test('replace refs cannot substitute a harmless diff for the outgoing bytes', async () => {
  const repo = await site();
  const { git, write, save, base, publisher } = repo;
  write('src/a.css', 'original\n');
  const commit = await save('first');
  const blob = await git(['rev-parse', 'HEAD:src/a.css']);
  write('src/a.css', 'substitute\n');
  await save('second');
  await git(['replace', blob, await git(['rev-parse', 'HEAD:src/a.css'])]);
  const review = await publisher.outgoing({ base, commit, target: 'main', branch: 'feat/ask-1' });
  expect(review.diff).toContain('+original');
  expect(review.diff).not.toContain('+substitute');
});

test('what is published is exactly what was shown', async () => {
  const { git, write, save, base, calls, publisher, remote } = await site();
  write('src/a.css', 'a { color: blue }\n');
  await save('first try');
  write('src/b.css', 'b { color: green }\n');
  const job = { base, commit: await save('second try'), target: 'main', branch: 'feat/ask-1', title: 'feat: calmer links' };
  job.outgoing = await publisher.outgoing(job);
  expect(job.outgoing).toMatchObject({ title: 'feat: calmer links', files: ['M\tsrc/a.css', 'A\tsrc/b.css'], wording: [] });
  expect(job.outgoing.diff).toContain('+a { color: blue }');
  await publisher.publish(job, { reviewId: job.outgoing.reviewId, tree: job.outgoing.tree, title: 'feat: my own title' });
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
  await publisher.publish(job, { reviewId: job.outgoing.reviewId, tree: job.outgoing.tree, title: 'feat: a' });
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
  await expect(publisher.publish(job, { reviewId: job.outgoing.reviewId, tree: 'f'.repeat(40), title: 'feat: a' })).rejects.toThrow('no longer the one');
  await expect(publisher.publish(job, { reviewId: job.outgoing.reviewId, tree, title: 'a\nb' })).rejects.toThrow('one line');
  await expect(publisher.publish(job, { reviewId: job.outgoing.reviewId, tree, title: 'feat: a\uFE0F' })).rejects.toThrow('one line');
  write('src/a.css', 'a { color: black }\n');
  job.commit = await save('two');
  await expect(publisher.publish(job, { reviewId: job.outgoing.reviewId, tree, title: 'feat: a' })).rejects.toThrow('no longer the one');
  expect(await remote('feat/ask-1')).toBe('');
  expect(calls).toEqual([]);
});

test('a branch this request did not push is never overwritten or deleted', async () => {
  const { git, write, save, base, publisher, remote } = await site();
  await git(['push', '-q', 'origin', 'main:feat/ask-1']);
  write('src/a.css', 'a { color: blue }\n');
  const job = { base, commit: await save('one'), target: 'main', branch: 'feat/ask-1', title: '', pushed: ['e'.repeat(40)] };
  job.outgoing = await publisher.outgoing(job);
  await expect(publisher.publish(job, { reviewId: job.outgoing.reviewId, tree: job.outgoing.tree, title: 'feat: a' })).rejects.toThrow('did not push');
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
  await publisher.publish(job, { reviewId: job.outgoing.reviewId, tree: job.outgoing.tree, title: 'feat: a' }, () => { saved = structuredClone(job); there = remote('feat/ask-1'); });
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

import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CONTENT_REPO_PATHS, contentGitArgs, hasContentRepository } from '../content-repository.mjs';
import { findSnapshotEdits, prepareContentSnapshot } from '../content-snapshot.mjs';

const execFile = promisify(execFileCallback);
const git = (cwd, ...args) => execFile('git', args, { cwd });

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-snapshot-'));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  await mkdir(path.join(source, '.content.git'), { recursive: true });
  await mkdir(destination, { recursive: true });
  await git(destination, 'init');
  await git(destination, 'config', 'user.email', 'test@example.com');
  await git(destination, 'config', 'user.name', 'Snapshot Test');
  await writeFile(path.join(destination, 'README.md'), 'engine\n');
  await git(destination, 'add', 'README.md');
  await git(destination, 'commit', '-m', 'initial');
  await mkdir(path.join(source, 'src/content'), { recursive: true });
  await mkdir(path.join(source, 'media/private'), { recursive: true });
  await mkdir(path.join(source, 'public/images'), { recursive: true });
  await mkdir(path.join(source, 'scripts'), { recursive: true });
  await mkdir(path.join(source, 'uploads'), { recursive: true });
  await mkdir(path.join(source, '.github/workflows'), { recursive: true });
  await writeFile(path.join(source, 'src/content/project.json'), '{"title":"source"}\n');
  await writeFile(path.join(source, 'media/private/secret.txt'), 'private bytes\n');
  await writeFile(path.join(source, 'public/images/image.txt'), 'image bytes\n');
  await writeFile(path.join(source, 'scripts/build-view.mjs'), 'build view bytes\n');
  await writeFile(path.join(source, 'uploads/upload.txt'), 'upload bytes\n');
  await writeFile(path.join(source, '.github/workflows/content-deploy.yml'), 'name: content deploy\n');
  return { root, source, destination };
}

try {
  const { root, source, destination } = await fixture();
  try {
    const result = await prepareContentSnapshot(destination, source);
    assert.equal(result.copied, true);
    for (const relative of ['src/content/project.json', 'media/private/secret.txt', 'public/images/image.txt', 'scripts/build-view.mjs', 'uploads/upload.txt', '.github/workflows/content-deploy.yml']) {
      assert.equal(await readFile(path.join(destination, relative), 'utf8'), await readFile(path.join(source, relative), 'utf8'));
    }
    assert.equal(await readFile(path.join(source, 'src/content/project.json'), 'utf8'), '{"title":"source"}\n');
    assert.equal(CONTENT_REPO_PATHS.includes('.content.git'), false);

    await writeFile(path.join(destination, 'src/content/project.json'), '{"title":"edited"}\n');
    await writeFile(path.join(destination, '.github/workflows/content-deploy.yml'), 'name: local draft\n');
    const rerun = await prepareContentSnapshot(destination, source);
    assert.equal(rerun.preserved, true);
    assert.equal(await readFile(path.join(destination, 'src/content/project.json'), 'utf8'), '{"title":"edited"}\n');
    assert.equal(await readFile(path.join(destination, '.github/workflows/content-deploy.yml'), 'utf8'), 'name: local draft\n');
  } finally {
    await rm(root, { recursive: true, force: true });
  }

  const edited = await fixture();
  try {
    await prepareContentSnapshot(edited.destination, edited.source);
    assert.deepEqual((await findSnapshotEdits(edited.destination)).edits, []);
    const marker = await stat(path.join(edited.destination, '.dev-session/content-snapshot.json'));
    const later = new Date(marker.mtimeMs + 10_000);
    const touch = async (root, relative, text) => {
      await writeFile(path.join(root, relative), text);
      await utimes(path.join(root, relative), later, later);
    };
    await touch(edited.source, 'public/images/image.txt', 'primary moved on\n');
    await touch(edited.destination, 'src/content/project.json', '{"title":"saved in preview"}\n');
    await touch(edited.destination, 'src/content/new.json', '{}\n');
    await unlink(path.join(edited.destination, 'uploads/upload.txt'));
    const { edits } = await findSnapshotEdits(edited.destination);
    assert.deepEqual(edits.map(({ file, change }) => `${change} ${file}`).sort(), [
      'added src/content/new.json',
      'deleted uploads/upload.txt',
      'modified src/content/project.json',
    ]);
  } finally {
    await rm(edited.root, { recursive: true, force: true });
  }

  const failing = await fixture();
  try {
    await mkdir(path.join(failing.destination, 'src/content'), { recursive: true });
    await writeFile(path.join(failing.destination, 'src/content/private.json'), 'keep me\n');
    await writeFile(path.join(failing.source, 'src/content/private.json'), 'replace me\n');
    await assert.rejects(() => prepareContentSnapshot(failing.destination, failing.source), /private destination path/);
    assert.equal(await readFile(path.join(failing.destination, 'src/content/private.json'), 'utf8'), 'keep me\n');
    assert.equal(await readFile(path.join(failing.destination, 'src/content/project.json'), 'utf8').catch(() => ''), '');
  } finally {
    await rm(failing.root, { recursive: true, force: true });
  }

  const guarded = await fixture();
  try {
    await symlink('missing-content-git', path.join(guarded.destination, '.content.git'));
    assert.throws(() => hasContentRepository(guarded.destination));
    assert.throws(() => contentGitArgs(guarded.destination));
    await assert.rejects(() => prepareContentSnapshot(guarded.destination, guarded.source), /Invalid \.content\.git/);
  } finally {
    await rm(guarded.root, { recursive: true, force: true });
  }
  const marked = await fixture();
  try {
    await mkdir(path.join(marked.destination, '.dev-session'), { recursive: true });
    await writeFile(path.join(marked.destination, '.dev-session/content-snapshot.json'), '{}\n');
    await mkdir(path.join(marked.destination, '.content.git'), { recursive: true });
    await assert.rejects(() => prepareContentSnapshot(marked.destination, marked.source), /content repository/);
  } finally {
    await rm(marked.root, { recursive: true, force: true });
  }
  const linkedRoot = await mkdtemp(path.join(os.tmpdir(), 'vcd-content-linked-'));
  try {
    const primary = path.join(linkedRoot, 'primary');
    const linked = path.join(linkedRoot, 'linked');
    await mkdir(primary, { recursive: true });
    await git(primary, 'init');
    await git(primary, 'config', 'user.email', 'test@example.com');
    await git(primary, 'config', 'user.name', 'Snapshot Test');
    await writeFile(path.join(primary, 'README.md'), 'engine\n');
    await git(primary, 'add', 'README.md');
    await git(primary, 'commit', '-m', 'initial');
    await git(primary, 'worktree', 'add', '-b', 'linked-test', linked);
    await mkdir(path.join(primary, '.content.git'), { recursive: true });
    await mkdir(path.join(primary, 'src/content'), { recursive: true });
    await writeFile(path.join(primary, 'src/content/linked.json'), '{"linked":true}\n');
    await prepareContentSnapshot(linked);
    assert.equal(await readFile(path.join(linked, 'src/content/linked.json'), 'utf8'), '{"linked":true}\n');
  } finally {
    await rm(linkedRoot, { recursive: true, force: true });
  }
  console.log('All checks passed');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}

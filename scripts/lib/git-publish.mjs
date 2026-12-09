import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function createPublishGitHelpers(runGit, publishBranch = 'main') {
  async function publishRecordPath() {
    const gitDir = await runGit('rev-parse', '--absolute-git-dir');
    return path.join(gitDir, 'vcd-last-publish.json');
  }

  async function readPublishRecord() {
    try {
      return JSON.parse(await readFile(await publishRecordPath(), 'utf8'));
    } catch {
      return {};
    }
  }

  async function writePublishRecord(entries) {
    try {
      const record = { ...await readPublishRecord(), ...entries };
      await writeFile(await publishRecordPath(), `${JSON.stringify(record, null, 2)}\n`);
    } catch {
    }
  }

  async function blobAt(ref, file) {
    try {
      return await runGit('rev-parse', `${ref}:${file}`);
    } catch {
      return null;
    }
  }

  async function publishBaseRef(gitRunner = runGit) {
    for (const ref of [`origin/${publishBranch}`, publishBranch]) {
      try {
        await gitRunner('rev-parse', '--verify', '--quiet', ref);
        return ref;
      } catch {
      }
    }
    return null;
  }

  async function staleFiles(files, target, mergeBase) {
    const record = await readPublishRecord();
    const stale = [];
    for (const file of files) {
      const theirs = await blobAt(target, file);
      if (Object.hasOwn(record, file) && record[file] === theirs) continue;
      if (theirs !== await blobAt(mergeBase, file)) stale.push(file);
    }
    return stale;
  }

  async function splitAheadBehind(files, target) {
    if (!files.length) return { files: [], behind: [] };

    const record = await readPublishRecord();
    let mergeBase = null;
    try {
      mergeBase = await runGit('merge-base', 'HEAD', target);
    } catch {
    }

    const ahead = [];
    const behind = [];
    for (const file of files) {
      const absolute = path.join(process.cwd(), file);
      const ours = existsSync(absolute) ? await runGit('hash-object', '--', absolute) : null;
      const lastSynced = Object.hasOwn(record, file)
        ? record[file]
        : (mergeBase ? await blobAt(mergeBase, file) : null);
      (ours === lastSynced ? behind : ahead).push(file);
    }
    return { files: ahead, behind };
  }

  return {
    publishRecordPath,
    readPublishRecord,
    writePublishRecord,
    blobAt,
    publishBaseRef,
    staleFiles,
    splitAheadBehind,
  };
}

import { execFile as execFileCallback } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { findSnapshotEdits } from './content-snapshot.mjs';

const execFile = promisify(execFileCallback);
const args = process.argv.slice(2);
const discard = args.includes('--discard-content');
const target = args.find((arg) => !arg.startsWith('--'));

if (!target) {
  console.error('Usage: bun scripts/worktree-remove.mjs <worktree> [--discard-content]');
  process.exit(1);
}

const worktree = path.resolve(target);
const { edits, source } = await findSnapshotEdits(worktree);

if (edits.length && !discard) {
  console.error(`Refusing to remove ${worktree}: its preview saved content the primary checkout does not have.`);
  for (const { file, change } of edits) console.error(`  ${change.padEnd(8)} ${file}`);
  console.error(`Copy what the owner wants into ${source}, then rerun with --discard-content.`);
  process.exit(1);
}

const sessionDir = path.join(worktree, '.dev-session');
const previewScript = path.join(worktree, 'scripts/dev-worktree-preview.sh');
if (existsSync(sessionDir) && existsSync(previewScript)) {
  for (const entry of readdirSync(sessionDir)) {
    const match = /^astro-(\d+)\.pid$/.exec(entry);
    if (!match) continue;
    try {
      await execFile('bash', [previewScript, 'stop', match[1]], { cwd: worktree });
    } catch {
    }
  }
}

await execFile('git', ['worktree', 'remove', worktree], { cwd: source ?? process.cwd() });
console.log(`Removed ${worktree}`);

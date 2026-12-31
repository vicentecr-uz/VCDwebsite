import { isUtf8 } from 'node:buffer';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { AskError } from './ask-agent.mjs';

const execFile = promisify(execFileCallback);
export const unreadable = () => new AskError('This change can’t be shown line by line, so it stays on this Mac.');

export async function runGit(args, { raw = false, ...options }) {
  const { stdout } = await execFile('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    maxBuffer: 32 * 1024 * 1024, ...options, encoding: 'buffer',
  });
  if (!isUtf8(stdout)) throw unreadable();
  const text = stdout.toString('utf8');
  return raw ? text : text.trimEnd();
}

export async function withPublicationGit(root, action) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'vcd-ask-git-'));
  try {
    const { PATH, HOME, GH_CONFIG_DIR, GH_TOKEN, GITHUB_TOKEN } = process.env;
    const env = {
      PATH, HOME, GH_CONFIG_DIR, GH_TOKEN, GITHUB_TOKEN, GH_HOST: 'github.com',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1',
    };
    const objects = await runGit(['rev-parse', '--path-format=absolute', '--git-path', 'objects'], { cwd: root, env });
    await runGit(['init', '--bare', '--quiet', '--template='], { cwd, env });
    const git = (args, { raw, ...identity } = {}) => runGit([
      '-c', 'credential.helper=!gh auth git-credential', '-c', 'core.attributesFile=/dev/null', ...args,
    ], { cwd, env: { ...env, GIT_OBJECT_DIRECTORY: objects, ...identity }, timeout: 60_000, raw });
    return await action(git, { cwd, env, timeout: 60_000 });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

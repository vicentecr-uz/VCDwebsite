import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const quote = (value) => {
  if (/["\\\n]/.test(value)) throw new Error(`Unsafe sandbox path: ${value}`);
  return `"${value}"`;
};
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const bunPath = () => realpathSync(path.join(os.homedir(), '.bun/bin/bun'));

export function sandboxProfile(worktree, programs) {
  const home = path.dirname(os.homedir());
  return `(version 1)
(allow default)
(deny network-outbound)
(deny file-write*)
(allow file-write*
  (subpath ${quote(path.join(worktree, '.astro'))})
  (subpath ${quote(path.join(worktree, '.dev-session/tmp'))})
  (regex #"^${escapeRegex(worktree)}/node_modules/\\.(vite|astro)")
  (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))
(deny file-read* (subpath ${quote(home)}) (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/Volumes"))
(allow file-read-metadata (subpath ${quote(home)}))
(allow file-read* (subpath ${quote(worktree)}) ${programs.map((file) => `(literal ${quote(file)})`).join(' ')})
(deny mach-lookup)
(allow mach-lookup (global-name "com.apple.FSEvents"))
(deny process-exec*)
(allow process-exec* (subpath ${quote(path.join(worktree, 'node_modules'))}) ${programs.map((file) => `(literal ${quote(file)})`).join(' ')})
`;
}

export function spawnSandboxed(worktree, program, args, env = {}) {
  const scratch = path.join(worktree, '.dev-session/tmp');
  mkdirSync(scratch, { recursive: true });
  const node = realpathSync(process.execPath);
  return spawn('/usr/bin/sandbox-exec', ['-p', sandboxProfile(worktree, [node, bunPath()]), program === 'node' ? node : program, ...args], {
    cwd: worktree,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin', HOME: scratch, TMPDIR: scratch, LANG: 'en_GB.UTF-8', ASTRO_TELEMETRY_DISABLED: '1', ...env },
  });
}

export function stopGroup(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try { process.kill(-child.pid, 'SIGKILL'); } catch {}
}

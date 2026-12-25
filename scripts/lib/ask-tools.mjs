import { execFile as execFileCallback } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, lstat, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { AskError, firstPrompt, runClaude } from './ask-agent.mjs';
import { PREVIEW_PORTS } from './ask-gate.mjs';
import { bunPath, spawnSandboxed, stopGroup } from './ask-sandbox.mjs';

const execFile = promisify(execFileCallback);
const REPO = 'vicentecr-uz/VCDwebsite';
const CONTENT = ['src/content', 'media', 'public/images', 'public/videos'];
const PICTURE = '.dev-session/ask/area.png';
const PICTURE_LIMIT_MS = 5000;
const isContent = (file) => CONTENT.some((folder) => file === folder || file.startsWith(`${folder}/`));
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const squash = (text) => text.replace(/\s+/g, ' ').trim();

export const changeAllowed = (file) => /^(?:src|public)\//.test(file) && !isContent(file) && !file.split('/').some((part) => part === '..' || part.startsWith('.'));

const stringsIn = (value) => (typeof value === 'string' ? [value]
  : value && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : []);

export function privateWording(added, documents) {
  const text = squash(added).toLowerCase();
  return documents.some(({ slug, status, data }) => (status !== 'published' && new RegExp(`["'\`/]${slug.toLowerCase()}["'\`/]`).test(text))
    || stringsIn(data).map((entry) => squash(entry.replace(/<[^>]+>/g, '')).toLowerCase()).some((entry) => entry.length >= 24 && entry.includes(' ') && text.includes(entry)));
}

export function publicTitle(title, documents) {
  const line = squash(String(title ?? '')).slice(0, 72);
  const names = documents.flatMap(({ slug, data }) => [slug, slug.replaceAll('-', ' '), data?.title]).filter((name) => typeof name === 'string' && name.length > 3).map((name) => name.toLowerCase());
  const clean = /^(feat|fix|style|refactor|perf)(\([a-z0-9 -]+\))?: \S/.test(line) && !/[@#<>`[\]]|https?:/.test(line) && !names.some((name) => line.toLowerCase().includes(name));
  return clean ? line : 'feat: change requested from the editor';
}

export async function findSources(root, { type, files }) {
  const listed = files.filter((file) => /^src\/[\w./[\]-]+\.(astro|tsx|css)$/.test(file) && !file.includes('..') && existsSync(path.join(root, file)));
  if (!type) return listed;
  const folder = path.join(root, 'src/components');
  const owners = [];
  for (const entry of await readdir(folder, { recursive: true })) {
    if (!entry.endsWith('.astro')) continue;
    const source = await readFile(path.join(folder, entry), 'utf8');
    if (new RegExp(`data-dev-section-deletable=\\{[^}\\n]*['"]${type}['"]`).test(source)) owners.push(`src/components/${entry}`);
  }
  return [...new Set([...owners, ...listed])].slice(0, 10);
}

export function createAskTools({ root, livePort }) {
  const previews = new Map();
  const starting = new Map();
  const agents = new Map();
  const reserved = new Set();

  const git = async (args, options = {}) => (await execFile('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], { cwd: root, maxBuffer: 32 * 1024 * 1024, ...options })).stdout.trimEnd();
  const gh = async (args) => (await execFile('gh', args, { cwd: root, timeout: 60_000 })).stdout;
  const inCopy = (job) => ({ cwd: job.worktree, env: { ...process.env, GIT_DIR: job.gitDir, GIT_WORK_TREE: job.worktree } });
  const note = (job, error) => {
    const file = path.join(root, '.dev-session/ask', `${job.id}.log`);
    void mkdir(path.dirname(file), { recursive: true }).then(() => appendFile(file, `${new Date().toISOString()} ${error?.stack ?? error}\n`)).catch(() => {});
  };

  const portFree = (port) => new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen({ port, host: '127.0.0.1' }, () => probe.close(() => resolve(true)));
  });
  const claimPort = async () => {
    for (const port of PREVIEW_PORTS) {
      if (reserved.has(port)) continue;
      reserved.add(port);
      if (await portFree(port)) return port;
      reserved.delete(port);
    }
    throw new AskError('Too many previews are running on this Mac. Discard a request you no longer need, then try again.');
  };

  const pageUrl = (job, port) => {
    const url = new URL(job.context.page.path, `http://127.0.0.1:${port}`);
    if (url.host !== `127.0.0.1:${port}`) throw new AskError('That page address can’t be used.');
    return url;
  };

  const startPreview = async (job) => {
    if (job.removed) throw new AskError('Discarded.');
    const port = await claimPort();
    const child = spawnSandboxed(job.worktree, 'node', ['node_modules/astro/bin/astro.mjs', 'dev', '--port', String(port), '--host', '127.0.0.1'], { VCD_ASK_PREVIEW: '1', VCD_REVIEW_PREVIEW: '1' });
    const preview = { child, port, output: '' };
    previews.set(job.id, preview);
    job.previewPid = child.pid;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { preview.output = (preview.output + chunk).slice(-8000); });
    child.on('error', (error) => note(job, error));
    child.on('close', () => { reserved.delete(port); if (previews.get(job.id) === preview) previews.delete(job.id); });
    for (let tries = 0; tries < 150; tries += 1) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      const up = await fetch(pageUrl(job, port), { signal: AbortSignal.timeout(30_000) }).catch(() => null);
      if (up) return port;
      await wait(200);
    }
    note(job, preview.output);
    stopGroup(child);
    throw new AskError('The preview for this change didn’t start. Reply to try again, or discard it.');
  };

  const clone = async (job, relative) => {
    const from = path.join(root, relative);
    const to = path.join(job.worktree, relative);
    if (!existsSync(from) || existsSync(to)) return;
    await mkdir(path.dirname(to), { recursive: true });
    await execFile(bunPath(), [fileURLToPath(new URL('./ask-clone.mjs', import.meta.url)), from, to]).catch(() => execFile('cp', ['-cR', from, to]));
  };

  const ensurePreview = (job) => {
    const running = previews.get(job.id);
    if (running && !starting.has(job.id)) return Promise.resolve(running.port);
    if (!starting.has(job.id)) {
      const attempt = (async () => {
        await clone(job, 'node_modules');
        const [here, there] = await Promise.all([root, job.worktree].map((folder) => readFile(path.join(folder, 'bun.lock'), 'utf8')));
        if (here !== there) await execFile(bunPath(), ['install', '--frozen-lockfile'], { cwd: job.worktree });
        return startPreview(job);
      })().finally(() => starting.delete(job.id));
      attempt.catch(() => {});
      starting.set(job.id, attempt);
    }
    return starting.get(job.id);
  };

  const photograph = async (job) => {
    const { chromium } = createRequire(import.meta.url)('@playwright/test');
    const browser = await chromium.launch();
    try {
      const { viewport, theme, target } = job.context;
      const page = await browser.newPage({ viewport, colorScheme: theme });
      await page.addInitScript((value) => localStorage.setItem('vcd:theme', value), theme);
      await page.goto(pageUrl(job, livePort).href, { waitUntil: 'load', timeout: 15_000 });
      const box = await page.evaluate(async (selector) => {
        const element = document.querySelector(selector);
        element?.scrollIntoView({ block: 'center', behavior: 'instant' });
        await new Promise((resolve) => setTimeout(resolve, 600));
        const rect = element?.getBoundingClientRect();
        return rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }, target.selector);
      const margin = 48;
      const x = box ? Math.max(0, box.x - margin) : 0;
      const y = box ? Math.max(0, box.y - margin) : 0;
      const clip = box ? { x, y, width: Math.min(viewport.width - x, box.width + margin * 2), height: Math.min(viewport.height - y, box.height + margin * 2) } : undefined;
      await mkdir(path.dirname(path.join(job.worktree, PICTURE)), { recursive: true });
      await page.screenshot({ path: path.join(job.worktree, PICTURE), clip: clip && clip.width > 0 && clip.height > 0 ? clip : undefined });
      return PICTURE;
    } finally {
      await browser.close();
    }
  };

  const documents = async () => {
    const folder = path.join(root, 'src/content/projects');
    const files = existsSync(folder) ? (await readdir(folder)).filter((file) => file.endsWith('.json')) : [];
    return Promise.all(files.map(async (file) => {
      const data = JSON.parse(await readFile(path.join(folder, file), 'utf8'));
      return { slug: file.replace(/\.json$/, ''), status: data.status, data };
    }));
  };

  const chooseBase = async () => ({
    base: await git(['rev-parse', 'HEAD']),
    target: await git(['branch', '--show-current']) || 'main',
  });

  const publicTarget = async (job) => {
    const listed = await git(['ls-remote', '--heads', 'origin', `refs/heads/${job.target}`], { timeout: 30_000 });
    const target = listed ? job.target : 'main';
    await git(['fetch', '--quiet', 'origin', `+refs/heads/${target}:refs/remotes/origin/${target}`], { timeout: 30_000 });
    return target;
  };

  const changedFiles = async (job) => {
    const output = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], inCopy(job));
    const files = output.split('\0').map((entry) => entry.slice(3)).filter(Boolean);
    for (const file of files) {
      const entry = await lstat(path.join(job.worktree, file)).catch(() => null);
      if (!changeAllowed(file) || (entry && !entry.isFile())) {
        note(job, `Refused change to ${file}`);
        throw new AskError('The change reached into parts of the site that asking isn’t allowed to touch, so it was undone. Discard it, or reply with a smaller step.');
      }
    }
    return files;
  };

  const checkCode = async (job) => {
    const run = (program, args) => new Promise((resolve) => {
      const child = spawnSandboxed(job.worktree, program, args);
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output = (output + chunk).slice(-6000); });
      const timer = setTimeout(() => stopGroup(child), 180_000);
      child.on('error', (error) => { clearTimeout(timer); resolve(String(error)); });
      child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? '' : output || 'The check did not finish.'); });
    });
    const comments = execFile(bunPath(), [path.join(root, 'scripts/check-comments.mjs')], inCopy(job)).then(() => '', (error) => `${error.stdout}${error.stderr}`);
    const types = run('node', ['node_modules/astro/bin/astro.mjs', 'sync']).then((problem) => problem || run(bunPath(), ['scripts/check-types.mjs']));
    return (await Promise.all([comments, types, run('node', ['node_modules/oxlint/bin/oxlint', '--deny-warnings'])])).filter(Boolean).join('\n\n');
  };

  const commit = async (job, files, title) => {
    await git(['add', '--', ...files], inCopy(job));
    await git(['commit', '--quiet', '--no-gpg-sign', '-m', publicTitle(title, await documents())], inCopy(job));
    return git(['rev-parse', 'HEAD'], inCopy(job));
  };

  const runAgent = async (job, prompt, onStep) => {
    try {
      return await runClaude({ worktree: job.worktree, sessionId: job.sessionId, resume: Boolean(job.asked), prompt, onStep, onStart: (child) => agents.set(job.id, child) });
    } finally {
      agents.delete(job.id);
    }
  };

  const undo = async (job) => {
    if (!job.gitDir) return;
    await git(['reset', '--hard', '--quiet', job.commit ?? job.base], inCopy(job));
    await git(['clean', '-fdq', '--', 'src', 'public'], inCopy(job));
  };

  const refresh = async (job) => {
    await undo(job);
    await Promise.all(CONTENT.filter((folder) => existsSync(path.join(root, folder))).map(async (folder) => {
      await mkdir(path.join(job.worktree, folder), { recursive: true });
      await execFile('/usr/bin/rsync', ['-a', '--delete', `${path.join(root, folder)}/`, `${path.join(job.worktree, folder)}/`]);
    }));
  };

  const dropCopy = async (job) => {
    if (!/^VCDwebsite-ask-[0-9a-f]{8}$/.test(path.basename(job.worktree))) return;
    await git(['worktree', 'remove', '--force', job.worktree]).catch(async () => {
      await rm(job.worktree, { recursive: true, force: true, maxRetries: 3 });
      if (path.basename(job.gitDir ?? '') === path.basename(job.worktree)) await rm(job.gitDir, { recursive: true, force: true });
    });
    await git(['branch', '-D', job.branch]).catch(() => {});
  };

  const stopAll = () => {
    for (const child of agents.values()) stopGroup(child);
    for (const { child } of previews.values()) stopGroup(child);
  };

  return {
    note,
    changedFiles,
    checkCode,
    commit,
    runAgent,
    undo,
    refresh,
    stopAll,
    allFiles: async (job) => (await git(['diff', '--name-only', job.base, job.commit], inCopy(job))).split('\n').filter(Boolean),
    ensurePreview,

    async clearStray({ previewPid }) {
      if (!previewPid) return;
      const { stdout } = await execFile('/bin/ps', ['-o', 'command=', '-p', String(previewPid)]).catch(() => ({ stdout: '' }));
      if (stdout.includes('astro.mjs dev --port 439')) try { process.kill(-previewPid, 'SIGKILL'); } catch {}
    },

    async prepare(job) {
      if (!job.gitDir) {
        if (job.worktree) await dropCopy(job);
        const { base, target } = await chooseBase();
        const primary = path.dirname(path.resolve(root, await git(['rev-parse', '--git-common-dir'])));
        const worktree = path.join(path.dirname(primary), 'worktrees.noindex', `VCDwebsite-ask-${job.id}`);
        const branch = `feat/ask-${job.id}`;
        Object.assign(job, { worktree, branch });
        await mkdir(path.dirname(worktree), { recursive: true });
        await git(['worktree', 'add', '--quiet', '--no-track', '-b', branch, worktree, base]);
        Object.assign(job, { base, target, gitDir: await git(['rev-parse', '--absolute-git-dir'], { cwd: worktree }) });
      }
      await Promise.all(CONTENT.map((folder) => clone(job, folder)));
      void ensurePreview(job).catch(() => {});
    },

    async firstPrompt(job) {
      const { target } = job.context;
      const [sources, picture] = await Promise.all([
        findSources(job.worktree, { type: target.type, files: target.files }),
        job.commit ? '' : Promise.race([photograph(job).catch((error) => { note(job, error); return ''; }), wait(PICTURE_LIMIT_MS).then(() => '')]),
      ]);
      return firstPrompt({ request: job.turns.join('\n\n'), context: job.context, sources, picture, interactions: job.context.interactions });
    },

    async renderProblem(job, files) {
      const port = await ensurePreview(job);
      await wait(400);
      const problems = [];
      const urls = [pageUrl(job, port), ...files.filter((file) => /^src\/.*\.(ts|tsx|js|mjs|css)$/.test(file) && existsSync(path.join(job.worktree, file))).map((file) => new URL(`/${file}`, `http://127.0.0.1:${port}`))];
      for (const url of urls) {
        const response = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch((error) => error);
        if (response instanceof Error) problems.push(`${url.pathname} did not load: ${response.message}`);
        else if (!response.ok) problems.push(`${url.pathname} answered ${response.status}: ${squash((await response.text()).replace(/<(script|style)[\s\S]*?<\/\1>|<[^>]+>/g, ' ')).slice(0, 1500)}\n${(previews.get(job.id)?.output ?? '').slice(-1500)}`);
      }
      return problems.join('\n\n');
    },

    async publish(job) {
      const known = await documents();
      const diff = await git(['diff', '--unified=0', job.base, job.commit], inCopy(job));
      const added = diff.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1)).join('\n');
      if (privateWording(added, known)) throw new AskError('This change writes wording from your pages into the site’s code, which is public. Reply and ask for it to come from the page instead.');
      const existing = JSON.parse(await gh(['pr', 'list', '--repo', REPO, '--head', job.branch, '--state', 'open', '--json', 'url']));
      if (existing.length) return existing[0].url;
      const target = await publicTarget(job);
      const title = publicTitle(job.title, known);
      const tree = await git(['merge-tree', '--write-tree', `--merge-base=${job.base}`, `origin/${target}`, job.commit], inCopy(job)).catch((error) => {
        if (error.code === 1) throw new AskError('This change builds on work that isn’t published yet, or the site has moved on since. Publish or update first, then ask again.');
        throw error;
      });
      const published = await git(['commit-tree', tree, '-p', `origin/${target}`, '-m', title], inCopy(job));
      job.pushed = true;
      await git(['push', '--quiet', 'origin', `+${published}:refs/heads/${job.branch}`], { timeout: 60_000 });
      const files = (await git(['diff', '--name-only', `origin/${target}`, published], inCopy(job))).split('\n');
      const body = `## Why\n\nRequested from the site’s editor and approved on a preview.\n\n## What changed\n\n${files.map((file) => `- \`${file}\``).join('\n')}\n\n## Verification\n\nTypes, lint and comment checks passed before pushing. The rest run here.\n`;
      const stdout = await gh(['pr', 'create', '--repo', REPO, '--base', target, '--head', job.branch, '--title', title, '--body', body]);
      const url = /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(stdout)?.[0];
      if (!url) throw new Error(`No pull request address in: ${stdout}`);
      return url;
    },

    async remove(job) {
      stopGroup(agents.get(job.id));
      job.removed = true;
      stopGroup(previews.get(job.id)?.child);
      await starting.get(job.id)?.catch(() => {});
      stopGroup(previews.get(job.id)?.child);
      if (!job.worktree) return;
      await wait(200);
      await dropCopy(job);
      if (job.pushed && !job.pullRequest) await git(['push', '--quiet', 'origin', '--delete', job.branch], { timeout: 60_000 }).catch((error) => note(job, error));
    },
  };
}

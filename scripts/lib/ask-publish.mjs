import { randomUUID } from 'node:crypto';
import { unreadable, withPublicationGit } from './ask-git.mjs';
import { AskError } from './ask-agent.mjs';

const REPO = 'vicentecr-uz/VCDwebsite';
const MAX_DIFF = 400 * 1024;
const RUN = 5;
export const DESCRIPTION = 'Requested from the site’s editor and approved on a preview. Types, lint and comment checks passed before this was opened.';

const words = (text) => String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stringsIn = (value) => (typeof value === 'string' ? [value]
  : value && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : []);
const runsOf = (list) => list.slice(0, Math.max(0, list.length - RUN + 1)).map((_, index) => list.slice(index, index + RUN).join(' '));

export function wordingFromPages(outgoing, documents) {
  const spoken = words(outgoing);
  const flat = ` ${spoken.join(' ')} `;
  const runs = new Set(runsOf(spoken));
  const found = new Set();
  for (const { slug, status, data } of documents) {
    if (status && status !== 'published') {
      for (const name of [slug, data?.title]) {
        const phrase = words(name ?? '').join(' ');
        if (phrase.length > 3 && flat.includes(` ${phrase} `)) found.add(phrase);
      }
    }
    for (const entry of stringsIn(data)) {
      for (const run of runsOf(words(entry.replace(/<[^>]+>/g, ' ')))) if (runs.has(run)) found.add(run);
    }
  }
  return [...found].slice(0, 6);
}

export function publicTitle(title, documents) {
  const line = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 72);
  const clean = /^(feat|fix|style|refactor|perf)(\([a-z0-9 -]+\))?: \S/.test(line) && !/[@#<>`[\]]|https?:/.test(line);
  return clean && !hidden.test(line) && !wordingFromPages(line, documents).length ? line : 'feat: change requested from the editor';
}

const hidden = /[\p{C}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u;

const chosenTitle = (title) => {
  const line = String(title ?? '').trim();
  if (!line || line.length > 100 || hidden.test(line)) throw new AskError('Write a title of one line, up to 100 characters.');
  return line;
};

const showHidden = (text) => text.replace(/⟨|[^\P{C}\t\n]|[\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu, (character) => `⟨U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`);

const NAME = 'VCDwebsite';
const EMAIL = 'vicentecr-uz@users.noreply.github.com';
const IDENTITY = `${NAME} <${EMAIL}>`;
const stale = () => new AskError('This change is no longer the one you were shown. Open the pull request step again.');
const githubAccount = async (github) => {
  const login = (await github(['api', 'user', '--jq', '.login'])).trim();
  if (!login || hidden.test(login)) throw stale();
  return login;
};
const treeOf = (git, commit) => git(['rev-parse', '--verify', `${commit}^{tree}`]);
const commitTree = (git, tree, base, title, date) => git(['commit-tree', tree, '-p', base, '-m', title], {
  GIT_AUTHOR_NAME: NAME, GIT_AUTHOR_EMAIL: EMAIL, GIT_AUTHOR_DATE: date,
  GIT_COMMITTER_NAME: NAME, GIT_COMMITTER_EMAIL: EMAIL, GIT_COMMITTER_DATE: date,
});

async function reviewFiles(git, range) {
  const entries = (await git(['diff-tree', '-r', '-z', '--no-renames', '--no-abbrev', ...range], { raw: true })).split('\0');
  const files = [];
  const blobs = new Set();
  for (let i = 0; i < entries.length - 1; i += 2) {
    const [oldMode, newMode, before, after, status] = entries[i].slice(1).split(' ');
    const file = entries[i + 1];
    if (hidden.test(file) || ![oldMode, newMode].every((mode) => ['000000', '100644', '100755'].includes(mode))) throw unreadable();
    if (oldMode !== '000000') blobs.add(before);
    if (newMode !== '000000') blobs.add(after);
    files.push(`${status}\t${file}`);
  }
  if (!files.length) throw new AskError('There is nothing in this change to send.');
  const diff = await git(['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--text', '--full-index', ...range], { raw: true });
  if (!diff || Buffer.byteLength(diff) > MAX_DIFF) throw unreadable();
  for (const blob of blobs) {
    const text = await git(['cat-file', 'blob', blob], { raw: true });
    if (text.includes('\0') || /^version https:\/\/(?:git-lfs|hawser)\.github\.com\/spec\/v1\s/.test(text)) throw unreadable();
  }
  return { files, diff };
}

export function createPublisher({ root, gh, documents, remote = `https://github.com/${REPO}.git` }) {
  const isolated = (method) => (...args) => withPublicationGit(root, (git, options) => {
    const github = (command) => gh(command, options);
    return method({ git, github }, ...args);
  });
  const remoteHead = async (git, branch) => {
    if (hidden.test(branch)) throw unreadable();
    const ref = `refs/heads/${branch}`;
    await git(['check-ref-format', ref]);
    const heads = await git(['ls-remote', '--heads', remote, ref]);
    return heads.split('\n').find((line) => line.endsWith(`\t${ref}`))?.split('\t')[0] ?? '';
  };
  const ownRemote = async (git, job) => {
    const head = await remoteHead(git, job.branch);
    if (head && !job.pushed?.includes(head)) throw new Error(`${job.branch} on GitHub holds ${head}, which this request did not push`);
    return head;
  };
  const push = (git, branch, head, commit) => {
    const ref = `refs/heads/${branch}`;
    return git(['push', '--quiet', '--no-follow-tags', '--recurse-submodules=no', `--force-with-lease=${ref}:${head}`, remote, `${commit}:${ref}`]);
  };

  return {
    outgoing: isolated(async ({ git, github }, job) => {
      const branchTip = await remoteHead(git, job.target);
      const target = branchTip ? job.target : 'main';
      const tip = branchTip || await remoteHead(git, target);
      if (!tip) throw stale();
      if (!await git(['cat-file', '-e', tip]).then(() => true, () => false)) {
        await git(['fetch', '--quiet', '--no-auto-maintenance', '--no-tags', remote, `refs/heads/${target}`]);
      }
      const onTarget = await git(['merge-base', '--is-ancestor', job.base, tip]).then(() => true, (error) => {
        if (error.code === 1) return false;
        throw error;
      });
      const date = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      if (!onTarget) {
        const tree = await git(['merge-tree', '--write-tree', `--merge-base=${job.base}`, tip, job.commit]).catch((error) => {
          if (error.code === 1) throw new AskError('This change builds on work of yours that isn’t on GitHub yet, so it can’t go there on its own. It stays saved on this Mac.');
          throw error;
        });
        return { moved: { base: tip, target, commit: await commitTree(git, tree, tip, 'feat: change requested from the editor', date) } };
      }
      const { files, diff } = await reviewFiles(git, [job.base, job.commit]);
      const known = await documents();
      const title = publicTitle(job.title, known);
      const added = diff.split('\n').filter((line) => line.startsWith('+')).join('\n');
      return {
        reviewId: randomUUID(), base: job.base, commit: job.commit, tree: await treeOf(git, job.commit), target, tip,
        repository: REPO, account: await githubAccount(github), identity: IDENTITY, date,
        title, description: DESCRIPTION, branch: job.branch, files, diff: showHidden(diff),
        wording: wordingFromPages(`${files.join('\n')}\n${added}`, known),
      };
    }),

    publish: isolated(async ({ git, github }, job, { reviewId, tree, title }, remember = () => {}) => {
      const { outgoing } = job;
      const line = chosenTitle(title);
      if (!reviewId || outgoing?.reviewId !== reviewId || outgoing.tree !== tree || outgoing.commit !== job.commit ||
        outgoing.base !== job.base || outgoing.branch !== job.branch || outgoing.identity !== IDENTITY || outgoing.description !== DESCRIPTION ||
        outgoing.repository !== REPO || await treeOf(git, job.commit) !== tree ||
        await githubAccount(github) !== outgoing.account || await remoteHead(git, outgoing.target) !== outgoing.tip) throw stale();
      const head = await ownRemote(git, job);
      const commit = await commitTree(git, tree, job.base, line, outgoing.date);
      if (await treeOf(git, commit) !== tree) throw new Error('The commit to publish does not match the approved change');
      job.pushed = [...(job.pushed ?? []), commit];
      remember();
      await push(git, job.branch, head, commit);
      const [existing] = JSON.parse(await github(['pr', 'list', '--repo', REPO, '--head', job.branch, '--base', outgoing.target, '--state', 'open', '--json', 'url']));
      if (existing) {
        await github(['pr', 'edit', existing.url, '--title', line, '--body', DESCRIPTION]);
        return existing.url;
      }
      const stdout = await github(['pr', 'create', '--repo', REPO, '--base', outgoing.target, '--head', job.branch, '--title', line, '--body', DESCRIPTION]);
      const url = /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(stdout)?.[0];
      if (!url) throw new Error(`No pull request address in: ${stdout}`);
      return url;
    }),

    withdraw: isolated(async ({ git }, job) => {
      if (!job.pushed?.length || job.pullRequest) return;
      const head = await ownRemote(git, job);
      if (head) await push(git, job.branch, head, '');
    }),
  };
}

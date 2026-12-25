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
  return clean && !wordingFromPages(line, documents).length ? line : 'feat: change requested from the editor';
}

const chosenTitle = (title) => {
  const line = String(title ?? '').trim();
  if (!line || line.length > 100 || /\p{C}/u.test(line)) throw new AskError('Write a title of one line, up to 100 characters.');
  return line;
};

const showHidden = (text) => text.replace(/[^\P{C}\t\n]|\p{Default_Ignorable_Code_Point}/gu, (character) => `⟨U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`);

export function createPublisher({ git, gh, inCopy, documents }) {
  const treeOf = (job, commit) => git(['rev-parse', '--verify', `${commit}^{tree}`], inCopy(job));
  const remoteHead = async (branch) => (await git(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], { timeout: 30_000 })).split('\t')[0];
  const ownRemote = async (job) => {
    const head = await remoteHead(job.branch);
    if (head && !job.pushed?.includes(head)) throw new Error(`${job.branch} on GitHub holds ${head}, which this request did not push`);
    return head;
  };

  const latestTarget = async (job) => {
    const target = await remoteHead(job.target) ? job.target : 'main';
    await git(['fetch', '--quiet', 'origin', `+refs/heads/${target}:refs/remotes/origin/${target}`], { timeout: 60_000 });
    return { target, tip: await git(['rev-parse', '--verify', `refs/remotes/origin/${target}`]) };
  };

  return {
    async outgoing(job) {
      const { target, tip } = await latestTarget(job);
      const onTarget = await git(['merge-base', '--is-ancestor', job.base, tip]).then(() => true, (error) => {
        if (error.code === 1) return false;
        throw error;
      });
      if (!onTarget) {
        const tree = await git(['merge-tree', '--write-tree', `--merge-base=${job.base}`, tip, job.commit], inCopy(job)).catch((error) => {
          if (error.code === 1) throw new AskError('This change builds on work of yours that isn’t on GitHub yet, so it can’t go there on its own. It stays saved on this Mac.');
          throw error;
        });
        return { moved: { base: tip, target, commit: await git(['commit-tree', tree, '-p', tip, '-m', 'feat: change requested from the editor'], inCopy(job)) } };
      }
      const known = await documents();
      const range = [job.base, job.commit];
      const files = (await git(['-c', 'core.quotePath=false', 'diff', '--name-status', '--no-renames', ...range], inCopy(job))).split('\n').filter(Boolean);
      const diff = await git(['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--text', '--full-index', ...range], { ...inCopy(job), raw: true });
      if (!files.length) throw new AskError('There is nothing in this change to send.');
      if (diff.includes('\0') || Buffer.byteLength(diff) > MAX_DIFF) throw new AskError('This change can’t be shown line by line, so it stays on this Mac.');
      const title = publicTitle(job.title, known);
      const added = diff.split('\n').filter((line) => line.startsWith('+')).join('\n');
      return { base: job.base, commit: job.commit, tree: await treeOf(job, job.commit), target, title, description: DESCRIPTION, branch: job.branch, files, diff: showHidden(diff), wording: wordingFromPages(`${files.join('\n')}\n${added}`, known) };
    },

    async publish(job, { tree, title }, remember = () => {}) {
      const { outgoing } = job;
      const line = chosenTitle(title);
      if (!outgoing || outgoing.tree !== tree || outgoing.commit !== job.commit || outgoing.base !== job.base || await treeOf(job, job.commit) !== tree) {
        throw new AskError('This change is no longer the one you were shown. Open the pull request step again.');
      }
      const head = await ownRemote(job);
      const commit = await git(['commit-tree', tree, '-p', job.base, '-m', line], inCopy(job));
      if (await treeOf(job, commit) !== tree) throw new Error('The commit to publish does not match the approved change');
      job.pushed = [...(job.pushed ?? []), commit];
      remember();
      const ref = `refs/heads/${job.branch}`;
      await git(['push', '--quiet', `--force-with-lease=${ref}:${head}`, 'origin', `${commit}:${ref}`], { timeout: 60_000 });
      const [existing] = JSON.parse(await gh(['pr', 'list', '--repo', REPO, '--head', job.branch, '--state', 'open', '--json', 'url']));
      if (existing) {
        await gh(['pr', 'edit', existing.url, '--title', line, '--body', DESCRIPTION]);
        return existing.url;
      }
      const stdout = await gh(['pr', 'create', '--repo', REPO, '--base', outgoing.target, '--head', job.branch, '--title', line, '--body', DESCRIPTION]);
      const url = /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(stdout)?.[0];
      if (!url) throw new Error(`No pull request address in: ${stdout}`);
      return url;
    },

    async withdraw(job) {
      if (!job.pushed?.length || job.pullRequest) return;
      const head = await ownRemote(job);
      const ref = `refs/heads/${job.branch}`;
      if (head) await git(['push', '--quiet', `--force-with-lease=${ref}:${head}`, 'origin', `:${ref}`], { timeout: 60_000 });
    },
  };
}

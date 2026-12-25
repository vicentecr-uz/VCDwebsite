import { randomBytes, randomUUID } from 'node:crypto';
import { AskError } from './ask-agent.mjs';

export const MAX_OPEN = 3;

const NEXT = {
  preparing: ['working', 'failed'],
  working: ['checking', 'ready', 'failed'],
  checking: ['working', 'ready', 'failed'],
  ready: ['ready', 'working', 'keeping'],
  failed: ['working', 'preparing'],
  keeping: ['ready', 'working', 'kept'],
  kept: ['working', 'reviewing', 'publishing'],
  reviewing: ['kept', 'ready'],
  publishing: ['kept', 'published'],
  published: [],
};
const HOLDS_PREVIEW = ['preparing', 'working', 'checking', 'ready', 'keeping', 'failed'];
const RUNNING = ['preparing', 'working', 'checking', 'keeping'];
const SENDING = ['reviewing', 'publishing'];

const WHOLE_CHANGE = 'When you answer, describe the whole change so far, not only this step.';

const HALF_SENT = 'The change may already be on GitHub, but its pull request didn’t open. Try again, or discard it to take it down.';

const plain = (error, fallback) => (error instanceof AskError ? error.message : fallback);

export function createAskJobs({ tools, load = () => [], save = () => {}, log = () => {}, now = Date.now }) {
  const jobs = new Map();
  const cancelled = new Set();

  const persist = () => save([...jobs.values()]);
  const cleanUp = async (job) => {
    job.cleanup = 'pending';
    persist();
    try {
      await tools.remove(job);
      job.cleanup = 'done';
      if (job.discarded) jobs.delete(job.id);
      persist();
    } catch (error) {
      tools.note(job, error);
    }
  };
  const move = (job, status, change = {}) => {
    if (cancelled.has(job.id)) throw new AskError('Discarded.');
    if (!NEXT[job.status].includes(status)) throw new Error(`${job.status} cannot become ${status}`);
    Object.assign(job, { status, step: '', ...change });
    persist();
  };
  const record = (job, ending, reason) => log({
    at: new Date(now()).toISOString(),
    id: job.id,
    page: job.context.page.path,
    block: job.context.target.type || job.context.target.label,
    request: job.turns[0],
    replies: job.turns.slice(1),
    ending,
    ...(reason ? { reason } : {}),
    files: job.files ?? [],
    seconds: Math.round((now() - job.createdAt) / 1000),
    timings: job.timings,
  });
  const timed = async (job, name, work) => {
    const started = now();
    try { return await work(); }
    finally { job.timings[name] = (job.timings[name] ?? 0) + now() - started; }
  };
  const fail = (job, error, fallback) => {
    if (cancelled.has(job.id)) return;
    const reason = plain(error, fallback);
    if (!(error instanceof AskError)) tools.note(job, error);
    if (job.commit) move(job, 'ready', { notice: reason });
    else move(job, 'failed', { notice: reason });
    record(job, 'failed', reason);
  };
  const ask = (job, prompt) => timed(job, 'agent', () => tools.runAgent(job, prompt, (step) => {
    job.step = step;
  }));

  const turn = async (job, prompt, unchanged) => {
    let answer = await ask(job, prompt);
    job.asked = true;
    if (answer.outcome === 'cannot') {
      await tools.undo(job);
      throw new AskError(answer.summary);
    }
    let files = await tools.changedFiles(job);
    if (!files.length) throw new AskError(unchanged ?? (answer.summary || 'Nothing on the page needed to change.'));
    move(job, 'checking', { step: 'Checking the page' });
    const problem = await timed(job, 'check', () => tools.renderProblem(job, files));
    if (problem) {
      move(job, 'working', { step: 'Fixing a mistake' });
      const second = await ask(job, `The page breaks with your change. Fix it, then answer again about the whole change.\n\n${problem}`);
      if (second.outcome === 'changed') answer = second;
      files = await tools.changedFiles(job);
      move(job, 'checking', { step: 'Checking the page' });
      if (!files.length || await timed(job, 'check', () => tools.renderProblem(job, files))) {
        await tools.undo(job);
        throw new AskError('The change broke the page twice, so it was undone. Reply to describe it another way, or discard it.');
      }
    }
    const commit = await tools.commit(job, files, answer.title);
    move(job, 'ready', { commit, files: await tools.allFiles({ ...job, commit }), summary: answer.summary, title: answer.title, notice: '' });
  };

  const prepareAndRun = async (job) => {
    job.sessionId = randomUUID();
    try {
      await timed(job, 'prepare', () => tools.prepare(job));
      const prompt = await timed(job, 'prepare', () => tools.firstPrompt(job));
      move(job, 'working', { step: 'Reading the request' });
      await turn(job, prompt);
    } catch (error) {
      if (cancelled.has(job.id)) return void await cleanUp(job);
      await tools.undo(job).catch(() => {});
      fail(job, error, 'The copy of the site for this change could not be set up. Reply to try again, or discard it.');
    }
  };

  const get = (id) => {
    const job = jobs.get(id);
    if (!job || job.discarded) throw new AskError('That request is no longer here.');
    return job;
  };

  const view = (job) => ({
    id: job.id,
    status: job.status,
    step: job.step,
    request: job.turns[0],
    summary: job.summary,
    notice: job.notice,
    path: job.context.page.path,
    selector: job.context.target.selector,
    pullRequest: job.pullRequest,
    pushed: Boolean(job.pushed?.length),
  });

  const restKept = (except) => {
    for (const job of jobs.values()) if (job.status === 'kept' && job.id !== except) tools.rest(job);
  };

  for (const job of load()) {
    if (!job.discarded && RUNNING.includes(job.status)) {
      Object.assign(job, { status: job.commit ? 'ready' : 'failed', step: '', notice: 'The editor restarted while this was being worked on. Reply to carry on, or discard it.' });
      record(job, 'failed', job.notice);
    }
    if (!job.discarded && SENDING.includes(job.status)) Object.assign(job, { status: 'kept', step: '', notice: job.pushed?.length ? HALF_SENT : 'The editor restarted before the pull request was opened. The change is saved on this Mac.' });
    jobs.set(job.id, job);
    void tools.clearStray(job).then(() => job.cleanup === 'pending' && cleanUp(job));
  }
  persist();

  return {
    list: () => [...jobs.values()].filter((job) => !job.discarded).map(view),
    start({ request, context }) {
      if ([...jobs.values()].filter((job) => !job.discarded && HOLDS_PREVIEW.includes(job.status)).length >= MAX_OPEN) {
        throw new AskError(`${MAX_OPEN} changes are already open. Keep or discard one, then ask again.`);
      }
      restKept();
      const job = { id: randomBytes(4).toString('hex'), status: 'preparing', step: 'Copying the site', turns: [request], context, timings: {}, createdAt: now(), notice: '', summary: '' };
      jobs.set(job.id, job);
      persist();
      const done = prepareAndRun(job);
      return { job: view(job), done };
    },
    reply(id, text) {
      const job = get(id);
      if (!['ready', 'failed', 'kept'].includes(job.status)) throw new AskError('This is still being worked on.');
      job.turns.push(text);
      if (!job.asked) {
        move(job, 'preparing', { step: 'Copying the site', notice: '' });
        return { job: view(job), done: prepareAndRun(job) };
      }
      const undone = job.notice ? 'Your edits since the last finished result were undone, so read the files again before editing.\n\n' : '';
      move(job, 'working', { step: 'Reading your reply', notice: '', outgoing: null });
      const done = (async () => {
        try {
          await tools.refresh(job);
          await turn(job, `${undone}The owner replied:\n${text}\n\n${WHOLE_CHANGE}`);
        } catch (error) {
          await tools.undo(job).catch(() => {});
          fail(job, error, 'That reply could not be worked on. Reply to try again, or discard it.');
        }
      })();
      return { job: view(job), done };
    },
    async open(id) {
      const job = get(id);
      if (!['ready', 'kept'].includes(job.status)) throw new AskError('There is nothing to show yet.');
      restKept(id);
      await tools.refresh(job);
      return { port: await tools.ensurePreview(job), path: job.context.page.path };
    },
    keep(id) {
      const job = get(id);
      if (job.status !== 'ready') throw new AskError('This isn’t ready to keep yet.');
      move(job, 'keeping', { step: 'Checking the code', notice: '' });
      const done = (async () => {
        try {
          await tools.refresh(job);
          const problem = await timed(job, 'keep', () => tools.checkCode(job));
          if (problem) {
            move(job, 'working', { step: 'Fixing a mistake' });
            await turn(job, `The owner is happy with how it looks, but the code checks failed. Fix only that, without changing how anything looks or behaves. ${WHOLE_CHANGE}\n\n${problem}`, 'The site’s own checks turned this down and it couldn’t be fixed. Reply to describe it another way, or discard it.');
            move(job, 'ready', { notice: 'The site’s own checks needed a small fix. Have another look, then keep it.' });
            return;
          }
          move(job, 'kept', { checked: job.commit, outgoing: null });
          record(job, 'kept');
          tools.rest(job);
        } catch (error) {
          if (job.status === 'kept' || cancelled.has(job.id)) return;
          if (!(error instanceof AskError)) tools.note(job, error);
          await tools.undo(job).catch(() => {});
          move(job, 'ready', { notice: plain(error, 'The code could not be checked, so this isn’t saved yet. Try Keep again.') });
        }
      })();
      return { job: view(job), done };
    },
    async review(id) {
      const job = get(id);
      if (job.status !== 'kept') throw new AskError('Keep this first.');
      move(job, 'reviewing', { step: 'Comparing with GitHub', notice: '' });
      const before = { base: job.base, commit: job.commit, target: job.target };
      try {
        if (job.checked !== job.commit) throw new AskError('This hasn’t been checked since it changed. Reply to carry on with it.');
        const { moved, ...outgoing } = await tools.outgoing(job);
        if (!moved) {
          move(job, 'kept', { outgoing });
          return { review: outgoing };
        }
        Object.assign(job, moved);
        await tools.refresh(job);
        const problem = await tools.renderProblem(job, await tools.allFiles(job));
        if (problem) throw new AskError('This change needs work of yours that isn’t on GitHub yet, so it can’t go there on its own. It stays saved on this Mac.');
        move(job, 'ready', { checked: null, outgoing: null, notice: 'Without your unpublished work this may look different. Have another look, then keep it again.' });
        return { job: view(job) };
      } catch (error) {
        if (!(error instanceof AskError)) tools.note(job, error);
        if (job.commit !== before.commit) {
          Object.assign(job, before);
          await tools.refresh(job).catch((problem) => tools.note(job, problem));
        }
        move(job, 'kept', { outgoing: null, notice: plain(error, 'GitHub could not be reached, or the change could not be fully checked. It stays saved on this Mac.') });
        return { job: view(job) };
      }
    },
    publish(id, approved) {
      const job = get(id);
      if (job.status !== 'kept' || !job.outgoing) throw new AskError('Open the pull request step again.');
      move(job, 'publishing', { step: 'Opening the pull request', notice: '' });
      const done = (async () => {
        try {
          const pullRequest = await timed(job, 'publish', () => tools.publish(job, approved, persist));
          move(job, 'published', { pullRequest, outgoing: null });
          record(job, 'published');
          await cleanUp(job);
        } catch (error) {
          if (job.status !== 'publishing') return;
          if (!(error instanceof AskError)) tools.note(job, error);
          move(job, 'kept', { outgoing: null, notice: plain(error, job.pushed?.length ? HALF_SENT : 'The pull request could not be opened. The change is saved on this Mac, so try again.') });
        }
      })();
      return { job: view(job), done };
    },
    discard(id) {
      const job = get(id);
      if (['keeping', ...SENDING].includes(job.status)) throw new AskError('This is being saved or sent. Wait a moment, then try again.');
      cancelled.add(job.id);
      job.discarded = true;
      if (job.status !== 'published') record(job, 'discarded');
      return { done: job.cleanup === 'done' ? Promise.resolve(jobs.delete(job.id)).then(persist) : cleanUp(job) };
    },
  };
}

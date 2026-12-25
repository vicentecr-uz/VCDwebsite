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
  kept: [],
};
const HOLDS_PREVIEW = ['preparing', 'working', 'checking', 'ready', 'keeping', 'failed'];
const RUNNING = ['preparing', 'working', 'checking', 'keeping'];

const WHOLE_CHANGE = 'When you answer, describe the whole change so far, not only this step.';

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
  });

  for (const job of load()) {
    if (!job.discarded && RUNNING.includes(job.status)) {
      Object.assign(job, { status: job.commit ? 'ready' : 'failed', step: '', notice: 'The editor restarted while this was being worked on. Reply to carry on, or discard it.' });
      record(job, 'failed', job.notice);
    }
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
      const job = { id: randomBytes(4).toString('hex'), status: 'preparing', step: 'Copying the site', turns: [request], context, timings: {}, createdAt: now(), notice: '', summary: '' };
      jobs.set(job.id, job);
      persist();
      const done = prepareAndRun(job);
      return { job: view(job), done };
    },
    reply(id, text) {
      const job = get(id);
      if (!['ready', 'failed'].includes(job.status)) throw new AskError('This is still being worked on.');
      job.turns.push(text);
      if (!job.asked) {
        move(job, 'preparing', { step: 'Copying the site', notice: '' });
        return { job: view(job), done: prepareAndRun(job) };
      }
      const undone = job.notice ? 'Your edits since the last finished result were undone, so read the files again before editing.\n\n' : '';
      move(job, 'working', { step: 'Reading your reply', notice: '' });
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
      if (job.status !== 'ready') throw new AskError('There is nothing to show yet.');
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
          job.step = 'Opening the pull request';
          const pullRequest = await timed(job, 'keep', () => tools.publish(job));
          move(job, 'kept', { pullRequest });
          record(job, 'kept');
          await cleanUp(job);
        } catch (error) {
          if (job.status === 'kept' || cancelled.has(job.id)) return;
          if (!(error instanceof AskError)) tools.note(job, error);
          await tools.undo(job).catch(() => {});
          move(job, 'ready', { notice: plain(error, 'The pull request could not be opened. The change is safe here, so try Keep again.') });
        }
      })();
      return { job: view(job), done };
    },
    discard(id) {
      const job = get(id);
      if (job.status === 'keeping') throw new AskError('This is being kept. Wait a moment, then try again.');
      cancelled.add(job.id);
      job.discarded = true;
      if (job.status !== 'kept') record(job, 'discarded');
      return { done: job.cleanup === 'done' ? Promise.resolve(jobs.delete(job.id)).then(persist) : cleanUp(job) };
    },
  };
}

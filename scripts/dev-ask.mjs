import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { isRecordTopic } from './dev-debug-record.mjs';
import { AskError } from './lib/ask-agent.mjs';
import { ASK_ROUTE, gateRefusal, isPreviewWrite, newToken } from './lib/ask-gate.mjs';
import { createAskJobs } from './lib/ask-jobs.mjs';
import { createAskTools } from './lib/ask-tools.mjs';

const MAX_BODY = 64 * 1024;
const SHARED = Symbol.for('vcd-ask');

const text = (value, limit) => (typeof value === 'string' ? value.replace(/[^\P{Cc}\t\n]/gu, '').slice(0, limit) : '');
const size = (value) => Math.min(8000, Math.max(0, Math.round(Number(value) || 0)));
const required = (value, limit) => {
  const words = text(value, limit).trim();
  if (!words) throw new AskError('Write what you would like changed.');
  return words;
};

export function readContext({ page, viewport, theme, target } = {}) {
  const address = text(page?.path, 500);
  if (!/^\/(?![/\\])[^\s\\]*$/.test(address) || /^\/(?:api|@[^/]*|src|node_modules)(?:\/|$)/.test(address)) throw new AskError('This page can’t be changed from here.');
  return {
    page: { path: address },
    viewport: { width: Math.max(280, size(viewport?.width)), height: Math.max(280, size(viewport?.height)) },
    theme: theme === 'dark' ? 'dark' : 'light',
    target: {
      selector: text(target?.selector, 600) || 'main',
      label: text(target?.label, 80) || 'the page',
      type: /^[A-Za-z]{1,40}$/.test(target?.type ?? '') ? target?.type ?? '' : '',
      files: Array.isArray(target?.files) ? target.files.slice(0, 12).map((file) => text(file, 200)) : [],
      width: size(target?.width),
      height: size(target?.height),
      styles: text(target?.styles, 800),
      text: text(target?.text, 1500),
      html: text(target?.html, 6000),
    },
  };
}

async function recentInteractions(root, cookie = '') {
  const topic = /(?:^|;\s*)vcd-record=([^;]*)/.exec(cookie)?.[1];
  if (!isRecordTopic(topic)) return '';
  const file = path.join(root, '.debug-records', `${topic}.jsonl`);
  const info = await stat(file).catch(() => null);
  if (!info || Date.now() - info.mtimeMs > 5 * 60_000) return '';
  const length = Math.min(info.size, 6000);
  const handle = await open(file);
  try {
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, info.size - length);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

function createService(root, livePort) {
  const folder = path.join(root, '.dev-session/ask');
  const file = path.join(folder, 'jobs.json');
  mkdirSync(folder, { recursive: true });
  const tools = createAskTools({ root, livePort });
  const jobs = createAskJobs({
    tools,
    load: () => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return []; } },
    save: (entries) => { writeFileSync(`${file}.tmp`, JSON.stringify(entries)); renameSync(`${file}.tmp`, file); },
    log: (entry) => appendFileSync(path.join(folder, 'log.jsonl'), `${JSON.stringify(entry)}\n`),
  });
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.once(signal, () => { tools.stopAll(); process.kill(process.pid, signal); });
  }
  process.once('exit', tools.stopAll);
  return { jobs, token: newToken() };
}

const readBody = async (req) => {
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_BODY) throw new AskError('That block is too big to send. Try a smaller part of it.');
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  if (!body || typeof body !== 'object') throw new SyntaxError('Expected an object');
  return body;
};

/** @returns {NonNullable<NonNullable<import('astro').AstroUserConfig['vite']>['plugins']>[number]} */
export function askDevApi({ root = process.cwd(), service = (livePort) => (globalThis[SHARED] ??= createService(root, livePort)) } = {}) {
  return {
    name: 'vcd-dev-ask',
    apply: 'serve',
    configureServer(server) {
      if (process.env.VCD_ASK_PREVIEW === '1') {
        server.middlewares.use((req, res, next) => {
          res.setHeader('content-security-policy', "connect-src 'self'; form-action 'self'; object-src 'none'");
          next();
        });
        return;
      }
      server.middlewares.use((req, res, next) => {
        if (!isPreviewWrite(req)) return next();
        res.statusCode = 403;
        res.end();
      });
      if (process.platform !== 'darwin') return;
      server.middlewares.use(ASK_ROUTE, async (req, res) => {
        const send = (status, payload) => {
          res.statusCode = status;
          res.setHeader('content-type', 'application/json');
          res.setHeader('cache-control', 'no-store');
          res.end(JSON.stringify(payload));
        };
        const action = String(req.url).split('?', 1)[0].replace(/^\/|\/$/g, '');
        const facts = { method: req.method, headers: req.headers, remoteAddress: req.socket.remoteAddress, port: server.httpServer?.address()?.port };
        if (gateRefusal(facts)) return send(403, { error: 'Asking for changes works only from the editor on this Mac.' });
        const { jobs, token } = service(facts.port);
        if (action !== 'session' && gateRefusal(facts, token)) return send(403, { error: 'The editor restarted. Reload the page, then try again.' });
        const settle = ({ job, done }) => { done.catch((error) => server.config.logger.error(`[ask] ${error?.stack ?? error}`)); return { job }; };
        const actions = {
          session: () => ({ token, jobs: jobs.list() }),
          list: () => ({ jobs: jobs.list() }),
          start: async (body) => settle(jobs.start({
            request: required(body.request, 4000),
            context: { ...readContext(body.context), interactions: await recentInteractions(root, req.headers.cookie) },
          })),
          reply: (body) => settle(jobs.reply(String(body.id), required(body.text, 4000))),
          open: (body) => jobs.open(String(body.id)),
          review: (body) => jobs.review(String(body.id)),
          publish: (body) => settle(jobs.publish(String(body.id), { reviewId: String(body.reviewId), tree: String(body.tree), title: String(body.title) })),
          keep: (body) => settle(jobs.keep(String(body.id))),
          discard: (body) => { settle(jobs.discard(String(body.id))); return { ok: true }; },
        };
        if (!Object.hasOwn(actions, action)) return send(404, { error: 'Not found.' });
        try {
          send(200, await actions[action](await readBody(req)));
        } catch (error) {
          if (error instanceof AskError) return send(400, { error: error.message });
          if (error instanceof SyntaxError) return send(400, { error: 'That request could not be read.' });
          server.config.logger.error(`[ask] ${error?.stack ?? error}`);
          send(500, { error: 'Something went wrong on this Mac. Try again.' });
        }
      });
    },
  };
}

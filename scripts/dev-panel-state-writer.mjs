import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { writeAtomicJson } from './dev-api-plugins.mjs';

export const DEV_PANELS = {
  'rail-reveal': { file: 'src/lib/railReveal.json', bounds: { stagger: [0, 120], duration: [100, 1200] } },
  'home-entrance': { file: 'src/lib/homeEntrance.json', bounds: { duration: [50, 150], bioGap: [0, 1500] } },
  '404-physics': { file: 'src/lib/pileTuning.json', bounds: { bounce: [0, 0.9], gravity: [100, 1200], drag: [0, 4] }, booleans: ['live'] },
  skeleton: { file: 'src/lib/skeletonTuning.json', bounds: { angle: [0, 360], frequency: [1, 6], cycle: [400, 8000], gap: [0, 300], amount: [0, 100], dark: [0, 100], size: [0.5, 2], clumping: [0, 100], chroma: [0, 100], fps: [6, 30] }, booleans: ['grain', 'animate', 'overlay'] },
};

const panelFor = (key) => {
  if (!Object.hasOwn(DEV_PANELS, key)) throw new Error('Unknown dev panel.');
  return DEV_PANELS[key];
};

export function validateDevPanelState(key, value) {
  const panel = panelFor(key);
  const booleans = panel.booleans ?? [];
  const keys = [...Object.keys(panel.bounds), ...booleans];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length
    || !keys.every((name) => Object.hasOwn(value, name))) {
    throw new Error('Invalid dev panel state.');
  }
  for (const name of booleans) {
    if (typeof value[name] !== 'boolean') throw new Error('Invalid dev panel state.');
  }
  for (const name of Object.keys(panel.bounds)) {
    const number = value[name];
    const [min, max] = panel.bounds[name];
    if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) {
      throw new Error('Invalid dev panel state.');
    }
  }
  return Object.fromEntries(keys.map((name) => [name, value[name]]));
}

const send = (res, status, payload) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
};

const CLIENT_ERRORS = new Set(['Unknown dev panel.', 'Invalid dev panel state.', 'Request too large.']);

export function createDevPanelStateHandler({ write = writeAtomicJson, read = (file) => readFile(file, 'utf8'), root = process.cwd() } = {}) {
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'POST') { next(); return; }
    try {
      if (req.method === 'GET') {
        const key = new URL(req.url || '/', 'http://localhost').searchParams.get('key') || '';
        send(res, 200, JSON.parse(await read(path.join(root, panelFor(key).file))));
        return;
      }
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) { send(res, 415, { error: 'JSON is required.' }); return; }
      const origin = req.headers?.origin;
      if (origin) {
        try {
          if (new URL(origin).host !== req.headers.host) { send(res, 403, { error: 'Cross-origin requests are not allowed.' }); return; }
        } catch { send(res, 403, { error: 'Cross-origin requests are not allowed.' }); return; }
      }
      if (String(req.headers?.['sec-fetch-site'] || '').toLowerCase() === 'cross-site') {
        send(res, 403, { error: 'Cross-origin requests are not allowed.' }); return;
      }
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 10_000) throw new Error('Request too large.');
      }
      const { key, values } = JSON.parse(body);
      const state = validateDevPanelState(key, values);
      await write(path.join(root, panelFor(key).file), state);
      send(res, 200, { path: panelFor(key).file });
    } catch (error) {
      const client = CLIENT_ERRORS.has(error?.message);
      send(res, client ? 400 : 500, { error: client ? error.message : 'Could not read or write dev panel state.' });
    }
  };
}

export function devPanelStateWriter() {
  return {
    name: 'dev-panel-state-writer',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/dev-panel-state', createDevPanelStateHandler());
    },
  };
}

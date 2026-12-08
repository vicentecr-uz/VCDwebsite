import assert from 'node:assert/strict';
import path from 'node:path';
import { DEV_PANELS, createDevPanelStateHandler, validateDevPanelState } from '../dev-panel-state-writer.mjs';

assert.deepEqual(validateDevPanelState('rail-reveal', { stagger: 0, duration: 1200 }), { stagger: 0, duration: 1200 });
for (const bad of [{ stagger: 121, duration: 400 }, { stagger: 35, duration: 99 }, { stagger: '35', duration: 400 }, { stagger: NaN, duration: 400 }, { stagger: 35 }, { stagger: 35, duration: 400, extra: 1 }, null, []]) {
  assert.throws(() => validateDevPanelState('rail-reveal', bad), /Invalid/);
}
assert.deepEqual(validateDevPanelState('404-physics', { bounce: 0.9, gravity: 100, drag: 0, live: true }), { bounce: 0.9, gravity: 100, drag: 0, live: true });
assert.deepEqual(DEV_PANELS['404-physics'], { file: 'src/lib/pileTuning.json', bounds: { bounce: [0, 0.9], gravity: [100, 1200], drag: [0, 4] }, booleans: ['live'] });
const good = { bounce: 0.5, gravity: 420, drag: 1, live: false };
for (const bad of [{ ...good, bounce: 0.91 }, { ...good, bounce: -0.1 }, { ...good, drag: 4.1 }, { ...good, gravity: 99 }, { ...good, gravity: 1201 }, { bounce: 0.5, drag: 1, live: false }, { ...good, bounce: '0.5' }, { bounce: 0.5, gravity: 420, drag: 1 }, { ...good, live: 'true' }, { ...good, live: 1 }, { ...good, live: null }]) {
  assert.throws(() => validateDevPanelState('404-physics', bad), /Invalid/);
}
assert.deepEqual(validateDevPanelState('home-entrance', { duration: 50, bioGap: 1500 }), { duration: 50, bioGap: 1500 });
for (const bad of [{ duration: 49, bioGap: 774 }, { duration: 151, bioGap: 774 }, { duration: 100, bioGap: -1 }, { duration: 100, bioGap: 1501 }, { duration: 100 }, { duration: '100', bioGap: 774 }]) {
  assert.throws(() => validateDevPanelState('home-entrance', bad), /Invalid/);
}
assert.throws(() => validateDevPanelState('nope', {}), /Unknown/);
assert.throws(() => validateDevPanelState('__proto__', {}), /Unknown/);

const request = (method, body, { url = '/', headers = { 'content-type': 'application/json', host: 'localhost:4322' } } = {}) => ({ method, url, headers, async *[Symbol.asyncIterator]() { if (body !== undefined) yield JSON.stringify(body); } });
const response = () => ({ statusCode: 0, headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { this.body = JSON.parse(value); } });
const writes = [];
const handler = createDevPanelStateHandler({
  root: '/repo',
  write: async (file, value) => { writes.push([file, value]); },
  read: async () => JSON.stringify({ stagger: 35, duration: 400 }),
});

const ok = response();
await handler(request('POST', { key: 'rail-reveal', values: { stagger: 50, duration: 600 } }), ok, () => {});
assert.equal(ok.statusCode, 200);
assert.deepEqual(writes, [[path.join('/repo', DEV_PANELS['rail-reveal'].file), { stagger: 50, duration: 600 }]]);

for (const values of [{ stagger: 500, duration: 600 }, { stagger: 50 }]) {
  const bad = response();
  await handler(request('POST', { key: 'rail-reveal', values }), bad, () => {});
  assert.equal(bad.statusCode, 400);
}
const unknown = response();
await handler(request('POST', { key: 'other', values: {} }), unknown, () => {});
assert.equal(unknown.statusCode, 400);
const crossOrigin = response();
await handler(request('POST', { key: 'rail-reveal', values: { stagger: 50, duration: 600 } }, { headers: { 'content-type': 'application/json', host: 'localhost:4322', origin: 'https://evil.example' } }), crossOrigin, () => {});
assert.equal(crossOrigin.statusCode, 403);
const notJson = response();
await handler(request('POST', undefined, { headers: { 'content-type': 'text/plain', host: 'localhost:4322' } }), notJson, () => {});
assert.equal(notJson.statusCode, 415);
assert.equal(writes.length, 1);

const got = response();
await handler(request('GET', undefined, { url: '/?key=rail-reveal' }), got, () => {});
assert.deepEqual([got.statusCode, got.body], [200, { stagger: 35, duration: 400 }]);
const missing = response();
await handler(request('GET', undefined, { url: '/?key=nope' }), missing, () => {});
assert.equal(missing.statusCode, 400);

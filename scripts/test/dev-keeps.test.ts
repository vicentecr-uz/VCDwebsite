import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleKeepsRequest, isSafeKeepId } from '../dev-keeps.mjs';

function runMiddleware(url: string, keepsDir: string, method = 'GET', remoteAddress = '127.0.0.1', host = 'localhost:4329') {
  let statusCode = 0;
  const headers: Record<string, string> = {};
  let body: Buffer | string | undefined;
  const res = {
    set statusCode(code: number) { statusCode = code; },
    get statusCode() { return statusCode; },
    setHeader(name: string, value: string) { headers[name.toLowerCase()] = value; },
    end(chunk?: Buffer | string) { body = chunk; },
  };
  const handled = handleKeepsRequest({ method, url, headers: { host }, socket: { remoteAddress } }, res, keepsDir);
  return { handled, statusCode, headers, body };
}

describe('dev-keeps middleware', () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'vcd-keeps-test-'));

  beforeAll(() => {
    const entryDir = path.join(tempRoot, 'entries', '2026-12-02-vcdwebsite-monograph-shelf');
    mkdirSync(path.join(entryDir, 'live'), { recursive: true });
    writeFileSync(path.join(tempRoot, 'index.json'), JSON.stringify({
      version: 1,
      count: 1,
      projects: ['vcdwebsite'],
      tags: ['homepage'],
      entries: [{ id: '2026-12-02-vcdwebsite-monograph-shelf', title: 'Monograph shelf' }],
    }));
    writeFileSync(path.join(entryDir, 'live', 'index.html'), '<!doctype html><h1>Shelf</h1>');
  });

  afterAll(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  test('validates safe keep ids', () => {
    expect(isSafeKeepId('2026-12-02-vcdwebsite-monograph-shelf')).toBe(true);
    expect(isSafeKeepId('../secret')).toBe(false);
    expect(isSafeKeepId('Bad_ID')).toBe(false);
  });

  test('returns available false when keeps directory does not exist', () => {
    const missingDir = path.join(tempRoot, 'does-not-exist');
    const out = runMiddleware('/dev/keeps/index.json', missingDir);
    expect(out.handled).toBe(true);
    expect(out.statusCode).toBe(200);
    const parsed = JSON.parse(String(out.body));
    expect(parsed.available).toBe(false);
    expect(parsed.count).toBe(0);
  });

  test('serves index.json and frozen live html', () => {
    const idx = runMiddleware('/dev/keeps/index.json', tempRoot);
    expect(idx.handled).toBe(true);
    expect(idx.statusCode).toBe(200);
    const parsed = JSON.parse(String(idx.body));
    expect(parsed.available).toBe(true);
    expect(parsed.count).toBe(1);

    const live = runMiddleware('/dev/keeps/entries/2026-12-02-vcdwebsite-monograph-shelf/live/index.html', tempRoot);
    expect(live.handled).toBe(true);
    expect(live.statusCode).toBe(200);
    expect(live.headers['content-type']).toContain('text/html');
    expect(Buffer.from(live.body as Buffer).toString('utf8')).toContain('Shelf');
  });

  test('rejects path traversal and ignores unrelated routes', () => {
    const traversal = runMiddleware('/dev/keeps/entries/2026-12-02-vcdwebsite-monograph-shelf/..%2f..%2findex.json', tempRoot);
    expect(traversal.handled).toBe(true);
    expect(traversal.statusCode).toBe(403);

    const badId = runMiddleware('/dev/keeps/entries/..%2Fsecret/live/index.html', tempRoot);
    expect(badId.handled).toBe(true);
    expect(badId.statusCode).toBe(400);

    const unrelated = runMiddleware('/projects', tempRoot);
    expect(unrelated.handled).toBe(false);

    const remote = runMiddleware('/dev/keeps/index.json', tempRoot, 'GET', '192.168.1.42');
    expect(remote.handled).toBe(true);
    expect(remote.statusCode).toBe(403);

    const badHost = runMiddleware('/dev/keeps/index.json', tempRoot, 'GET', '127.0.0.1', 'evil.example:4329');
    expect(badHost.handled).toBe(true);
    expect(badHost.statusCode).toBe(403);

    const sourceBlocked = runMiddleware('/dev/keeps/entries/2026-12-02-vcdwebsite-monograph-shelf/source/secret.astro', tempRoot);
    expect(sourceBlocked.handled).toBe(true);
    expect(sourceBlocked.statusCode).toBe(403);
  });
});

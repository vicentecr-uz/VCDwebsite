import { describe, expect, test } from 'bun:test';
import { handleLayoutVote, memoryLayoutVoteStore } from '../../src/lib/layout-vote-handler';

const post = (choice: unknown, headers: Record<string, string> = {}) =>
  new Request('https://vicentecr.uz/api/layout-vote', {
    method: 'POST',
    headers: { origin: 'https://vicentecr.uz', 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ choice }),
  });

describe('layout vote', () => {
  test('tallies one vote per device and lets it change its vote', async () => {
    const store = memoryLayoutVoteStore();
    const first = await handleLayoutVote(post('A'), store);
    const cookie = first.headers.get('set-cookie')!.split(';')[0];
    await handleLayoutVote(post('B'), store);
    const changed = await handleLayoutVote(post('B', { cookie }), store);
    expect(changed.headers.get('set-cookie')).toBeNull();
    expect(await changed.json()).toEqual({ A: 0, B: 2, C: 0, D: 0 });
    const read = await handleLayoutVote(new Request('https://vicentecr.uz/api/layout-vote'), store);
    expect(await read.json()).toEqual({ A: 0, B: 2, C: 0, D: 0 });
  });

  test('counts devices on the same network separately', async () => {
    const store = memoryLayoutVoteStore();
    await handleLayoutVote(post('A', { 'cf-connecting-ip': '1.1.1.1' }), store);
    const second = await handleLayoutVote(post('B', { 'cf-connecting-ip': '1.1.1.1' }), store);
    expect(await second.json()).toEqual({ A: 1, B: 1, C: 0, D: 0 });
  });

  test('ignores a malformed voter cookie', async () => {
    const response = await handleLayoutVote(post('A', { cookie: 'layout_voter=nope' }), memoryLayoutVoteStore());
    expect(response.headers.get('set-cookie')).toMatch(/^layout_voter=[0-9a-f-]{36};/);
  });

  test('records which option the voter was shown first, when it is a known one', async () => {
    const seen: (string | null)[] = [];
    const store = { ...memoryLayoutVoteStore(), cast: async (_voter: string, _choice: string, first: string | null) => { seen.push(first); } };
    const send = (first: unknown) => handleLayoutVote(new Request('https://vicentecr.uz/api/layout-vote', {
      method: 'POST',
      headers: { origin: 'https://vicentecr.uz', 'content-type': 'application/json' },
      body: JSON.stringify({ choice: 'A', first }),
    }), store);
    await send('C');
    await send('nonsense');
    await send(undefined);
    expect(seen).toEqual(['C', null, null]);
  });

  test('refuses unknown options, other origins and a missing store', async () => {
    const store = memoryLayoutVoteStore();
    expect((await handleLayoutVote(post('Z'), store)).status).toBe(400);
    expect((await handleLayoutVote(post('A', { origin: 'https://example.com' }), store)).status).toBe(403);
    expect((await handleLayoutVote(post('A'), null)).status).toBe(503);
    expect(await (await handleLayoutVote(new Request('https://vicentecr.uz/api/layout-vote'), store)).json()).toEqual({ A: 0, B: 0, C: 0, D: 0 });
  });
});

import { describe, expect, test } from 'bun:test';
import { handleLayoutVote, memoryLayoutVoteStore } from '../../src/lib/layout-vote-handler';

const post = (choice: unknown, headers: Record<string, string> = {}) =>
  new Request('https://vicentecr.uz/api/layout-vote', {
    method: 'POST',
    headers: { origin: 'https://vicentecr.uz', 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ choice }),
  });

describe('layout vote', () => {
  test('tallies one vote per visitor and lets them change it', async () => {
    const store = memoryLayoutVoteStore();
    await handleLayoutVote(post('A', { 'cf-connecting-ip': '1.1.1.1' }), store);
    await handleLayoutVote(post('B', { 'cf-connecting-ip': '2.2.2.2' }), store);
    const changed = await handleLayoutVote(post('B', { 'cf-connecting-ip': '1.1.1.1' }), store);
    expect(await changed.json()).toEqual({ A: 0, B: 2, C: 0, D: 0 });
    const read = await handleLayoutVote(new Request('https://vicentecr.uz/api/layout-vote'), store);
    expect(await read.json()).toEqual({ A: 0, B: 2, C: 0, D: 0 });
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

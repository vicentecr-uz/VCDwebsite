export const LAYOUT_CHOICES = ['A', 'B', 'C', 'D'] as const;
export type LayoutTally = Record<(typeof LAYOUT_CHOICES)[number], number>;

export type LayoutVoteStore = {
  cast(voter: string, choice: string, first: string | null): Promise<void>;
  tally(): Promise<Partial<Record<string, number>>>;
};

type D1 = {
  prepare(sql: string): { bind(...values: unknown[]): { run(): Promise<unknown> }; run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }> };
};

export function d1LayoutVoteStore(db: D1): LayoutVoteStore {
  const ready = db.prepare('CREATE TABLE IF NOT EXISTS layout_votes (voter TEXT PRIMARY KEY, choice TEXT NOT NULL, at INTEGER NOT NULL, first TEXT)').run();
  return {
    async cast(voter, choice, first) {
      await ready;
      await db.prepare('INSERT INTO layout_votes (voter, choice, at, first) VALUES (?, ?, ?, ?) ON CONFLICT(voter) DO UPDATE SET choice = excluded.choice, at = excluded.at, first = excluded.first')
        .bind(voter, choice, Date.now(), first).run();
    },
    async tally() {
      await ready;
      const { results } = await db.prepare('SELECT choice, COUNT(*) AS votes FROM layout_votes GROUP BY choice').all<{ choice: string; votes: number }>();
      return Object.fromEntries(results.map((row) => [row.choice, row.votes]));
    },
  };
}

export function memoryLayoutVoteStore(): LayoutVoteStore {
  const votes = new Map<string, string>();
  return {
    async cast(voter, choice) { votes.set(voter, choice); },
    async tally() {
      const counts: Record<string, number> = {};
      votes.forEach((choice) => { counts[choice] = (counts[choice] ?? 0) + 1; });
      return counts;
    },
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

const VOTER_COOKIE = 'layout_voter';

function voterToken(request: Request): string | null {
  const match = request.headers.get('cookie')?.match(/(?:^|;\s*)layout_voter=([0-9a-f-]{36})(?:;|$)/);
  return match?.[1] ?? null;
}

async function voterId(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`layout-vote:${token}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function handleLayoutVote(request: Request, store: LayoutVoteStore | null): Promise<Response> {
  if (!store) return json(503, { error: 'Voting is not available yet.' });
  const headers: Record<string, string> = {};
  if (request.method === 'POST') {
    const origin = request.headers.get('origin');
    if (!origin || new URL(origin).host !== new URL(request.url).host) return json(403, { error: 'Not allowed.' });
    const body = await request.json().catch(() => null) as { choice?: unknown; first?: unknown } | null;
    const choice = body?.choice;
    if (typeof choice !== 'string' || !(LAYOUT_CHOICES as readonly string[]).includes(choice)) return json(400, { error: 'Unknown option.' });
    const known = (value: unknown): value is string => typeof value === 'string' && (LAYOUT_CHOICES as readonly string[]).includes(value);
    let token = voterToken(request);
    if (!token) {
      token = crypto.randomUUID();
      headers['set-cookie'] = `${VOTER_COOKIE}=${token}; Path=/api/layout-vote; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict`;
    }
    await store.cast(await voterId(token), choice, known(body?.first) ? body.first : null);
  } else if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });
  const counts = await store.tally();
  return json(200, Object.fromEntries(LAYOUT_CHOICES.map((choice) => [choice, counts[choice] ?? 0])), headers);
}

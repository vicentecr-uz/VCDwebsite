import { afterEach, expect, test } from 'bun:test';
import { handleSignupRequest, validateSignupEmail, type SignupEnv } from '../../src/lib/signup-handler';

const realFetch = globalThis.fetch;
const realDateNow = Date.now;
const realError = console.error;
const env: SignupEnv = {
  LISTMONK_URL: 'https://lists.example.com/',
  LISTMONK_API_USER: 'api',
  LISTMONK_API_TOKEN: 'secret-token',
  LISTMONK_LIST_ID: '42',
};

let ipSeq = 20;
const nextIp = () => `203.0.113.${ipSeq++}`;

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://vicentecr.uz/api/signup', {
    method: 'POST',
    headers: {
      origin: 'https://vicentecr.uz',
      'content-type': 'application/json',
      'cf-connecting-ip': nextIp(),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realDateNow;
  console.error = realError;
  delete (globalThis as { caches?: unknown }).caches;
});

const request = (forwardedFor: string) => new Request('https://vicentecr.uz/api/signup', {
  method: 'POST',
  headers: {
    origin: 'https://vicentecr.uz',
    'content-type': 'application/json',
    'cf-connecting-ip': '203.0.113.7',
    'x-forwarded-for': `${forwardedFor}, 203.0.113.7`,
  },
  body: JSON.stringify({ email: 'a@example.com' }),
});

test('rate limit keys on the Cloudflare client IP, not a spoofable X-Forwarded-For', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 10; i++) statuses.push((await handleSignupRequest(request(`198.51.100.${i}`), {})).status);
  expect(statuses.slice(0, 8).includes(429)).toBe(false);
  expect(statuses.slice(8)).toEqual([429, 429]);
});

test('validateSignupEmail accepts recognized TLDs and rejects malformed or unknown TLDs', () => {
  expect(validateSignupEmail('hello@example.com')).toBeNull();
  expect(validateSignupEmail('  user+tag@sub.example.co.uk  ')).toBeNull();
  expect(validateSignupEmail('')).toBe('Enter a valid email address.');
  expect(validateSignupEmail(123)).toBe('Enter a valid email address.');
  expect(validateSignupEmail('not-an-email')).toBe('Enter a valid email address.');
  expect(validateSignupEmail('user@example.notarealtld')).toMatch(/recognized TLD/);
});

test('rejects non-POST methods, disallowed origins, oversized payloads, and missing env', async () => {
  const getRes = await handleSignupRequest(new Request('https://vicentecr.uz/api/signup'), env);
  expect(getRes.status).toBe(405);

  const badOrigin = await handleSignupRequest(post({ email: 'a@example.com' }, { origin: 'https://evil.example' }), env);
  expect(badOrigin.status).toBe(403);

  const lanInProd = await handleSignupRequest(post({ email: 'a@example.com' }, { origin: 'http://localhost:4321' }), env, { isDev: false });
  expect(lanInProd.status).toBe(403);

  const oversized = await handleSignupRequest(post('x'.repeat(5000)), env);
  expect(oversized.status).toBe(400);

  const unconfigured = await handleSignupRequest(post({ email: 'a@example.com' }), {});
  expect(unconfigured.status).toBe(503);
});

test('allows localhost origin in dev and forwards subscriber payload with timeout signal', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    seenInit = init;
    return new Response(JSON.stringify({ data: { id: 1 } }), { status: 200 });
  }) as typeof fetch;

  const res = await handleSignupRequest(
    post({ email: 'reader@example.com' }, { origin: 'http://localhost:4321' }),
    env,
    { isDev: true },
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(seenUrl).toBe('https://lists.example.com/api/subscribers');
  expect(seenInit?.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.parse(String(seenInit?.body))).toEqual({
    email: 'reader@example.com',
    status: 'enabled',
    lists: [42],
  });
});

test('treats Listmonk 409 duplicate as success and logs structured error on 500 or network failure without PII', async () => {
  globalThis.fetch = (async () => new Response('subscriber already exists', { status: 409 })) as typeof fetch;
  const dup = await handleSignupRequest(post({ email: 'dup@example.com' }), env);
  expect(dup.status).toBe(200);

  const logs: string[] = [];
  console.error = (msg?: unknown) => { logs.push(String(msg)); };

  globalThis.fetch = (async () => new Response('boom', { status: 500 })) as typeof fetch;
  const fail500 = await handleSignupRequest(post({ email: 'secret-user@example.com' }), env);
  expect(fail500.status).toBe(502);

  globalThis.fetch = (async () => { throw new Error('network down'); }) as typeof fetch;
  const failNet = await handleSignupRequest(post({ email: 'secret-user@example.com' }), env);
  expect(failNet.status).toBe(502);

  expect(logs.length).toBe(2);
  expect(JSON.parse(logs[0])).toEqual({ event: 'signup_upstream_error', status: 500 });
  expect(JSON.parse(logs[1])).toEqual({ event: 'signup_upstream_network_error', error: 'Error' });
  expect(logs.join('\n')).not.toContain('secret-user@example.com');
  expect(logs.join('\n')).not.toContain('secret-token');
});

test('cache-backed rate limiter shrinks max-age without extending the window and enforces 429', async () => {
  const store = new Map<string, Response>();
  const putMaxAges: number[] = [];
  (globalThis as { caches?: unknown }).caches = {
    default: {
      match: async (req: Request) => store.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => {
        const match = /max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '');
        if (match) putMaxAges.push(Number(match[1]));
        store.set(req.url, res.clone());
      },
    },
  };
  globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;

  let now = 1_700_000_000_000;
  Date.now = () => now;
  const ip = nextIp();

  for (let i = 0; i < 8; i++) {
    const res = await handleSignupRequest(post({ email: 'a@example.com' }, { 'cf-connecting-ip': ip }), env);
    expect(res.status).toBe(200);
    now += 30_000;
  }

  expect(putMaxAges[0]).toBe(600);
  expect(putMaxAges[1]).toBe(570);
  expect(putMaxAges[7]).toBe(390);

  const blocked = await handleSignupRequest(post({ email: 'a@example.com' }, { 'cf-connecting-ip': ip }), env);
  expect(blocked.status).toBe(429);
});

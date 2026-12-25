import { afterEach, expect, test } from 'bun:test';
import { onRequest } from '../../functions/_middleware';
import routes from '../../public/_routes.json';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const env = { ASSETS: { fetch: async () => new Response('unexpected') } };

test('playground paths proxy to the playground origin with auth and query intact', async () => {
  for (const path of ['/playground', '/playground/', '/playground/some-idea/']) {
    let seen: Request | undefined;
    let init: RequestInit | undefined;
    globalThis.fetch = (async (input: Request, options?: RequestInit) => { seen = input; init = options; return new Response('origin'); }) as typeof fetch;
    const response = await onRequest({
      request: new Request(`https://vicentecr.uz${path}?x=1`, { headers: { Authorization: 'Basic eDp5' } }),
      next: async () => new Response('next'),
      env,
    });
    expect(await response.text()).toBe('origin');
    expect(seen!.url).toBe(`https://playground-f5h.pages.dev${path}?x=1`);
    expect(seen!.headers.get('authorization')).toBe('Basic eDp5');
    expect(init?.redirect).toBe('manual');
    expect(routes.include.some(route => route === path || (route.endsWith('/*') && path.startsWith(route.slice(0, -1))))).toBe(true);
  }
});

test('lookalike paths and the Sabi host do not proxy', async () => {
  globalThis.fetch = (async () => { throw new Error('should not proxy'); }) as typeof fetch;
  for (const url of ['https://vicentecr.uz/playgrounds', 'https://sabi.vicentecr.uz/playground/']) {
    const response = await onRequest({ request: new Request(url), next: async () => new Response('next'), env });
    expect(await response.text()).toBe('next');
  }
});

test('upstream playground proxy failure returns 502 with structured log', async () => {
  const logged: string[] = [];
  const realError = console.error;
  console.error = (msg?: unknown) => { logged.push(String(msg)); };
  globalThis.fetch = (async () => { throw new Error('upstream down'); }) as typeof fetch;
  try {
    const response = await onRequest({
      request: new Request('https://vicentecr.uz/playground/broken/'),
      next: async () => new Response('next'),
      env,
    });
    expect(response.status).toBe(502);
    expect(logged.length).toBe(1);
    const parsed = JSON.parse(logged[0]);
    expect(parsed.event).toBe('playground_proxy_error');
    expect(parsed.path).toBe('/playground/broken/');
  } finally {
    console.error = realError;
  }
});

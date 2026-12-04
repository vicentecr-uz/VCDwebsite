import { expect, test } from 'bun:test';
import { onRequest } from '../../functions/_middleware';
import routes from '../../public/_routes.json';

const paths = [
  '/', '/introduction', '/installation', '/web-components', '/react-nextjs',
  '/vue-nuxt', '/vue-nuxt/', '/svelte-sveltekit', '/svelte-sveltekit/', '/astro', '/astro/',
  '/api', '/prefix-and-suffix', '/prefix-and-suffix/', '/email-and-number-fields', '/styling',
];
for (const path of paths) {
  test(`Sabi host serves ${path} from portfolio assets`, async () => {
    let fetched = '';
    const response = await onRequest({
      request: new Request(`https://sabi.vicentecr.uz${path}?test=1`),
      next: async () => new Response('next'),
      env: { ASSETS: { fetch: async input => { fetched = String(input); return new Response('asset'); } } },
    });
    expect(await response.text()).toBe('asset');
    expect(new URL(fetched).pathname).toBe(`/sabi${path.replace(/\/$/, '')}/`);
    expect(new URL(fetched).search).toBe('?test=1');
    expect(routes.include.some(route => route === path || (route.endsWith('/*') && path.startsWith(route.slice(0, -1))))).toBe(true);
  });
}
test('portfolio docs redirect to Sabi with query intact', async () => {
  const response = await onRequest({ request: new Request('https://vicentecr.uz/sabi/styling?x=1'), next: async () => new Response('next'), env: { ASSETS: { fetch: async () => new Response('unexpected') } } });
  expect(response.headers.get('location')).toBe('https://sabi.vicentecr.uz/styling?x=1');
});
test('renamed Getting started redirects to Introduction', async () => {
  for (const url of ['https://sabi.vicentecr.uz/getting-started?x=1', 'https://sabi.vicentecr.uz/getting-started/?x=1']) {
    const response = await onRequest({ request: new Request(url), next: async () => new Response('next'), env: { ASSETS: { fetch: async () => new Response('unexpected') } } });
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('https://sabi.vicentecr.uz/introduction?x=1');
  }
});
test('portfolio paths and unknown Sabi paths pass through', async () => {
  for (const url of ['https://vicentecr.uz/styling', 'https://sabi.vicentecr.uz/missing']) {
    const response = await onRequest({ request: new Request(url), next: async () => new Response('next'), env: { ASSETS: { fetch: async () => new Response('unexpected') } } });
    expect(await response.text()).toBe('next');
  }
});
test('a build without the Sabi site answers 404 on both hosts', async () => {
  const env = { ASSETS: { fetch: async () => new Response('missing', { status: 404 }) } };
  const portfolio = await onRequest({ request: new Request('https://vicentecr.uz/sabi/styling'), next: async () => new Response('next', { status: 404 }), env });
  expect(portfolio.status).toBe(404);
  expect(portfolio.headers.get('location')).toBeNull();
  const sabi = await onRequest({ request: new Request('https://sabi.vicentecr.uz/'), next: async () => new Response('next'), env });
  expect(sabi.status).toBe(404);
});

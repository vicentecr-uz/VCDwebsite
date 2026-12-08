import { sabiDocsPages } from '../src/lib/sabi-docs-pages';

const SABI_HOST = 'sabi.vicentecr.uz';
const PLAYGROUND_ORIGIN = 'https://playground-f5h.pages.dev';
const PLAYGROUND_TIMEOUT_MS = 8000;
const RENAMED: Record<string, string> = { '/getting-started': '/introduction' };

type PagesContext = {
  request: Request;
  next: () => Promise<Response>;
  env: { ASSETS: { fetch: (input: URL | Request) => Promise<Response> } };
};

export async function onRequest({ request, next, env }: PagesContext): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== SABI_HOST && (url.pathname === '/playground' || url.pathname.startsWith('/playground/'))) {
    try {
      return await fetch(new Request(new URL(url.pathname + url.search, PLAYGROUND_ORIGIN), request), {
        redirect: 'manual',
        signal: AbortSignal.timeout(PLAYGROUND_TIMEOUT_MS),
      });
    } catch (error) {
      console.error(JSON.stringify({
        event: 'playground_proxy_error',
        path: url.pathname,
        error: error instanceof Error ? error.name : 'unknown',
      }));
      return new Response('Bad gateway', { status: 502 });
    }
  }
  if (url.pathname === '/sabi' || url.pathname.startsWith('/sabi/')) {
    if (!(await env.ASSETS.fetch(new URL('/sabi/', url))).ok) return next();
    const target = new URL(url.pathname.slice('/sabi'.length) || '/', `https://${SABI_HOST}`);
    target.search = url.search;
    return Response.redirect(target.href, 301);
  }
  if (url.hostname === SABI_HOST) {
    const path = url.pathname.replace(/\/$/, '') || '/';
    if (RENAMED[path]) {
      const target = new URL(RENAMED[path], `https://${SABI_HOST}`);
      target.search = url.search;
      return Response.redirect(target.href, 301);
    }
    if (path === '/' || sabiDocsPages.some(({ slug }) => path === `/${slug}`)) {
      const asset = new URL(path === '/' ? '/sabi/' : `/sabi${path}/`, url);
      asset.search = url.search;
      return env.ASSETS.fetch(asset);
    }
  }
  return next();
}

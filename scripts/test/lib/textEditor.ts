import { Window } from 'happy-dom';
import { pageHistory } from '../../../src/lib/devHistory';
import { installDom } from './globals';

const cleanups: Array<() => void | Promise<void>> = [];
export async function unmountTextEditors() {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  pageHistory.clear();
}

export const editorChrome = `
  <div data-dev-text-actions hidden>
    <span data-dev-text-branch></span><span data-dev-text-warn></span><p data-dev-text-status></p>
    <button data-dev-save-ledger><span data-dev-save-ledger-label></span></button><div id="dev-save-ledger" hidden></div>
    <button data-dev-text-revert>Revert</button><button data-dev-text-save>Save</button>
    <button data-dev-text-publish>Publish</button><button data-dev-text-commit-styles>Publish styles</button>
  </div>
  <div data-dev-branch-update-actions hidden><button data-dev-branch-update>Update</button><span data-dev-branch-update-status></span></div>
  <div data-dev-text-format hidden>
    <button data-dev-text-done>Done</button>
    <div><div data-dev-format-inline><button data-dev-format="bold"></button></div></div>
    <form data-dev-text-link-panel hidden><input data-dev-text-link-input><button data-dev-text-unlink></button><button data-dev-text-open-link></button></form>
    <button data-dev-add-inline-sidenote></button>
    <select data-dev-block-style></select>
    <div class="dev-text-format__emphasis-style"><select data-dev-emphasis-style></select></div>
    <div class="dev-text-format__font-style"><select data-dev-font-style></select></div>
    <div class="dev-text-format__wrap-style"><select data-dev-wrap-style></select></div>
  </div>
  <div data-dev-text-format-sel></div>`;

type Route = (init: RequestInit & { url: string }) => unknown | Promise<unknown>;

export async function mountTextEditor(page: string, routes: Record<string, Route> = {}, options: { url?: string } = {}) {
  const win = new Window({ url: options.url ?? 'http://localhost:4322/demo', width: 1280, height: 800 });
  const document = win.document as unknown as Document;
  document.documentElement.classList.add('is-dev-mode');
  document.body.innerHTML = `${page}${editorChrome}`;
  const requests: Array<{ url: string; method: string; body?: unknown }> = [];
  const fetch = async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? (() => { try { return JSON.parse(init.body as string); } catch { return init.body; } })() : undefined;
    requests.push({ url, method, body });
    const route = routes[`${method} ${url.split('?')[0]}`] ?? routes[url.split('?')[0]];
    const result = route ? await route({ ...init, url }) : {};
    const status = (result as { status?: number } | undefined)?.status ?? 200;
    const payload = (result as { json?: unknown } | undefined)?.json ?? result;
    return new Response(JSON.stringify(payload ?? {}), { status, headers: { 'content-type': 'application/json' } });
  };
  let reloads = 0;
  Object.defineProperty(win.location, 'reload', { configurable: true, value: () => { reloads += 1; } });
  const restore = installDom(win, { fetch, AbortController: win.AbortController });
  const { mountDevTextEditor } = await import('../../../src/scripts/devTextEditor');
  let mounted = true;
  const dispose = mountDevTextEditor();
  const unmount = () => { if (mounted) dispose(); mounted = false; };
  cleanups.push(async () => { unmount(); restore(); await win.happyDOM.abort(); });
  const settle = async (ms = 0) => { await new Promise((resolve) => setTimeout(resolve, ms)); for (let i = 0; i < 10; i++) await Promise.resolve(); };
  return { win, dom: win as unknown as typeof globalThis, document, requests, reloads: () => reloads, settle, unmount };
}

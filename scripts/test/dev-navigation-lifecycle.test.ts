import { expect, mock, test, afterEach } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parse } from '@astrojs/compiler';
import type { ElementNode } from '@astrojs/compiler/types';
import { Window } from 'happy-dom';
import { deselectScripts } from '../../node_modules/astro/dist/transitions/swap-functions.js';
import { createPageScope } from '../../src/lib/pageLifecycle';
import { pageHistory } from '../../src/lib/devHistory';
import { mountTextEditor, unmountTextEditors } from './lib/textEditor';

afterEach(unmountTextEditors);

const componentSource = (name: string) => readFileSync(new URL(`../../src/components/${name}.astro`, import.meta.url), 'utf8');
const componentScript = async (name: string, attribute: string) => {
  const { ast } = await parse(componentSource(name));
  return ast.children.find((node): node is ElementNode => node.type === 'element' && node.name === 'script'
    && node.attributes.some((candidate) => candidate.name === attribute));
};

function browserGlobals(window: Window, extra: Record<string, unknown> = {}) {
  const values = {
    window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node,
    CustomEvent: window.CustomEvent, Event: window.Event,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ...extra,
  };
  const previous = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.entries(values).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }));
  return () => previous.forEach((descriptor, key) => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  });
}

function gridEditorGlobals(window: Window) {
  window.__vcdPageHistory = { replaying: false, push() {} };
  window.__vcdRegisterHistoryScope = () => () => {};
  window.__vcdResolveDevPanelTitle = () => 'Project settings';
  window.__vcdCreateHistory = () => ({ replaying: false, push() {} });
  window.__vcdProjectGridPageScope = createPageScope;
  return browserGlobals(window, {
    HTMLAnchorElement: window.HTMLAnchorElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLFormElement: window.HTMLFormElement,
    HTMLImageElement: window.HTMLImageElement,
    HTMLInputElement: window.HTMLInputElement,
    HTMLSelectElement: window.HTMLSelectElement,
    File: window.File,
    URL: window.URL,
    DOMException: window.DOMException,
    AbortController: window.AbortController,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });
}

test('real Edit controller survives repeated page swaps with one heartbeat and no old handlers', async () => {
  const window = new Window({ url: 'http://localhost:4322/' });
  const posts: boolean[] = [];
  const heartbeats = new Map<number, () => void>();
  const timeouts = new Map<number, () => void>();
  let timerId = 0;
  let chipMounts = 0;
  let chipUnmounts = 0;
  window.setTimeout = ((callback: () => void) => { const id = ++timerId; timeouts.set(id, callback); return id; }) as typeof window.setTimeout;
  window.clearTimeout = (id: number) => { timeouts.delete(id); };
  const restoreGlobals = browserGlobals(window, {
    fetch: async (_url: string, options: { body: string }) => { posts.push(JSON.parse(options.body).active); return { ok: true }; },
    setInterval: (callback: () => void) => { const id = ++timerId; heartbeats.set(id, callback); return id; },
    clearInterval: (id: number) => { heartbeats.delete(id); },
  });
  const renderPage = () => {
    window.document.body.innerHTML = '<main id="main-content"><button data-dev-edit-trigger="image">Edit image</button><div data-dev-panel-key="image" hidden></div></main>';
    return window.document.querySelector<HTMLButtonElement>('button')!;
  };
  const requestMode = (active: boolean) => window.dispatchEvent(new window.CustomEvent('vcd:dev-mode-request', { detail: { active } }));
  const flushTimeouts = () => {
    const callbacks = [...timeouts.values()];
    timeouts.clear();
    callbacks.forEach(callback => callback());
  };
  let dispose: (() => void) | undefined;
  try {
    const oldButtons = [renderPage()];
    mock.module('../../src/scripts/bindEditorChipMediaInk', () => ({
      bindEditorChipMediaInk: () => { chipMounts++; return () => { chipUnmounts++; }; },
    }));
    const { mountDevModeController } = await import('../../src/scripts/devModeController');
    dispose = mountDevModeController();
    requestMode(true);
    expect(heartbeats.size).toBe(1);
    for (let i = 0; i < 3; i++) {
      window.document.dispatchEvent(new window.Event('astro:before-swap'));
      expect(heartbeats.size).toBe(0);
      expect(timeouts.size).toBe(0);
      const newButton = renderPage();
      window.document.documentElement.classList.remove('is-dev-mode');
      const previousPosts = posts.length;
      window.document.dispatchEvent(new window.Event('astro:page-load'));
      window.document.dispatchEvent(new window.Event('astro:page-load'));
      expect(posts.length - previousPosts).toBe(1);
      expect(window.document.documentElement.classList.contains('is-dev-mode')).toBe(true);
      expect(newButton.disabled).toBe(false);
      expect(heartbeats.size).toBe(1);
      oldButtons.push(newButton);
    }
    expect(chipMounts).toBe(4);
    expect(chipUnmounts).toBe(3);
    const beforeHeartbeat = posts.length;
    [...heartbeats.values()].forEach(callback => callback());
    expect(posts.length - beforeHeartbeat).toBe(1);
    const beforeExit = posts.length;
    requestMode(false);
    flushTimeouts();
    expect(posts.length - beforeExit).toBe(1);
    expect(posts.at(-1)).toBe(false);
    expect(heartbeats.size).toBe(0);
    expect(oldButtons.at(-1)!.disabled).toBe(true);
    oldButtons.slice(0, -1).forEach(button => expect(button.disabled).toBe(false));
    requestMode(true);
    expect(heartbeats.size).toBe(1);
    dispose();
    dispose = undefined;
    expect(heartbeats.size).toBe(0);
    expect(timeouts.size).toBe(0);
    expect(chipUnmounts).toBe(4);
    const beforeDisposedRequest = posts.length;
    requestMode(false);
    window.document.dispatchEvent(new window.Event('astro:page-load'));
    flushTimeouts();
    expect(posts.length).toBe(beforeDisposedRequest);
    expect(chipMounts).toBe(4);
  } finally {
    dispose?.();
    restoreGlobals();
    await window.happyDOM.close();
  }
});

test('real gallery editor reruns after Astro deduplicates an identical page script', async () => {
  const pageScript = await componentScript('DevProjectGridEditor', 'define:vars');
  const window = new Window({ url: 'http://localhost:4322/', settings: { enableJavaScriptEvaluation: true } } as ConstructorParameters<typeof Window>[0]);
  const restoreGlobals = gridEditorGlobals(window);
  const inline = pageScript?.children.map((child) => ('value' in child ? child.value : '')).join('');
  const rerunAttribute = pageScript?.attributes.some((attribute) => attribute.name === 'data-astro-rerun')
    ? ' data-astro-rerun'
    : '';
  expect(inline).toBeTruthy();

  const renderPage = (scriptSource: string) => {
    window.document.body.innerHTML = `
      <main id="main-content">
        <ul data-dev-project-grid="home">
          <li data-dev-project-slug="first" data-dev-status="published">
            <div class="project-grid__cover" data-dev-cover-drop="first"></div>
            <div class="project-grid__chips">
              <button type="button" data-dev-project-hover="first" data-dev-hover-chip-for="First"></button>
            </div>
          </li>
        </ul>
        <div data-dev-panel-key="project-settings" hidden><div data-dev-project-settings-root></div></div>
        <script define:vars="{}"${rerunAttribute}>${scriptSource}</script>
      </main>`;
    return window.document.querySelector<HTMLButtonElement>('[data-dev-project-hover]')!;
  };
  const runPageScript = () => {
    const script = window.document.scripts[0]!;
    deselectScripts(window.document);
    if (script.dataset.astroExec !== undefined) return;
    const executed = window.document.createElement('script');
    for (const attribute of [...script.attributes]) executed.setAttribute(attribute.name, attribute.value);
    executed.textContent = script.textContent;
    script.replaceWith(executed);
  };

  try {
    const oldButton = renderPage(inline!);
    runPageScript();
    oldButton.click();
    expect(oldButton.closest('[data-dev-project-slug]')?.querySelector('.project-grid__cover')?.classList.contains('is-dev-hover-forced')).toBe(true);

    let currentButton = oldButton;
    for (let i = 0; i < 3; i++) {
      window.document.dispatchEvent(new window.Event('astro:before-swap'));
      currentButton = renderPage(inline!);
      runPageScript();
      const currentCover = currentButton.closest('[data-dev-project-slug]')!.querySelector('.project-grid__cover')!;
      currentButton.click();
      expect(currentCover.classList.contains('is-dev-hover-forced')).toBe(true);
      currentButton.click();
      expect(currentCover.classList.contains('is-dev-hover-forced')).toBe(false);
      expect(currentButton.getAttribute('aria-pressed')).toBe('false');
    }
    window.__vcdProjectGridCleanup?.();
    currentButton.click();
    expect(currentButton.closest('[data-dev-project-slug]')?.querySelector('.project-grid__cover')?.classList.contains('is-dev-hover-forced')).toBe(false);
  } finally {
    window.__vcdProjectGridCleanup?.();
    restoreGlobals();
    await window.happyDOM.close();
  }
});

test('real text preparation guard preserves clean navigation and routes dirty or busy work through beforeunload', async () => {
  let draftDirty = false;
  let releaseSave = () => {};
  const h = await mountTextEditor(`<main data-dev-project-drop-zone data-page-document="demo">
    <section data-dev-spacing-document="demo" data-dev-spacing-path='["sections",0,"spacing"]'><p data-dev-text-document="demo" data-dev-text-path='["sections",0,"text"]'>One</p></section>
    <section data-dev-spacing-document="demo" data-dev-spacing-path='["sections",1,"spacing"]'><p data-dev-text-document="demo" data-dev-text-path='["sections",1,"text"]'>Two</p></section>
  </main>`, { 'POST /api/content-batch': () => new Promise((resolve) => { releaseSave = () => resolve({}); }) });
  const { dom: win } = h;
  const { document } = win;
  win.addEventListener('vcd:dev-has-draft', (event) => {
    (event as unknown as CustomEvent<{ dirty: boolean }>).detail.dirty = draftDirty;
  });
  win.confirm = () => { throw new Error('The preparation guard must defer to the native beforeunload prompt'); };
  const guarded = (type: string) => {
    const event = new win.Event(type, { cancelable: true });
    (type === 'beforeunload' ? win : document).dispatchEvent(event);
    return event.defaultPrevented;
  };
  const edit = (index: number) => {
    const field = document.querySelectorAll<HTMLElement>('[data-dev-text-path]')[index];
    field.textContent = `Changed ${index}`;
    field.dispatchEvent(new win.InputEvent('input', { bubbles: true }));
  };
  expect(guarded('astro:before-preparation')).toBe(false);
  expect(guarded('beforeunload')).toBe(false);
  win.dispatchEvent(new win.CustomEvent('vcd:dev-section-inserted', { detail: { documentKey: 'demo', index: 2, section: { type: 'image', src: 'placeholder.svg' } } }));
  expect(guarded('astro:before-preparation')).toBe(false);
  expect(guarded('beforeunload')).toBe(false);
  edit(0);
  expect(guarded('astro:before-preparation')).toBe(true);
  expect(guarded('beforeunload')).toBe(true);
  edit(0);
  document.querySelectorAll<HTMLElement>('[data-dev-text-path]')[0].textContent = 'One';
  document.querySelectorAll<HTMLElement>('[data-dev-text-path]')[0].dispatchEvent(new win.InputEvent('input', { bubbles: true }));
  expect(guarded('beforeunload')).toBe(false);
  draftDirty = true;
  expect(guarded('astro:before-preparation')).toBe(true);
  expect(guarded('beforeunload')).toBe(true);
  draftDirty = false;
  edit(1);
  document.querySelector<HTMLButtonElement>('[data-dev-text-save]')!.click();
  await h.settle();
  document.querySelectorAll<HTMLElement>('[data-dev-text-path]')[1].textContent = 'Two';
  document.querySelectorAll<HTMLElement>('[data-dev-text-path]')[1].dispatchEvent(new win.InputEvent('input', { bubbles: true }));
  expect(guarded('astro:before-preparation')).toBe(true);
  expect(guarded('beforeunload')).toBe(true);
  releaseSave();
  await h.settle();
  pageHistory.push({ label: 'Slow', undo: () => new Promise(() => {}), redo: () => {} });
  void pageHistory.undo();
  expect(guarded('astro:before-preparation')).toBe(true);
  expect(guarded('beforeunload')).toBe(true);
  edit(0);
  h.unmount();
  expect(guarded('astro:before-preparation')).toBe(false);
  expect(guarded('beforeunload')).toBe(false);
});

test('a press on a row\'s editable text keeps its link from starting a drag, a press elsewhere on the row keeps it draggable', async () => {
  const pageScript = await componentScript('DevProjectGridEditor', 'define:vars');
  const window = new Window({ url: 'http://localhost:4322/', settings: { enableJavaScriptEvaluation: true } } as ConstructorParameters<typeof Window>[0]);
  const restoreGlobals = gridEditorGlobals(window);
  try {
    window.document.body.innerHTML = `
      <main id="main-content">
        <section data-home-list="home"><ul class="home-list__rows">
          <li data-dev-project-slug="first" data-dev-status="published">
            <a class="home-list__link" href="/first"><span class="home-list__row">
              <span class="home-list__title" data-dev-project-title contenteditable="true">First</span>
              <span class="home-list__date" data-dev-project-subtitle contenteditable="true">11/26</span>
            </span></a>
          </li>
        </ul></section>
        <div data-dev-panel-key="project-settings" hidden><div data-dev-project-settings-root></div></div>
      </main>`;
    const script = window.document.createElement('script');
    script.textContent = pageScript!.children.map((child) => ('value' in child ? child.value : '')).join('');
    window.document.body.append(script);
    const link = window.document.querySelector('a')!;
    const press = (selector: string) => window.document.querySelector(selector)!.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));

    for (const field of ['[data-dev-project-title]', '[data-dev-project-subtitle]']) {
      press(field);
      expect(link.getAttribute('draggable')).toBe('false');
      press('.home-list__row');
      expect(link.hasAttribute('draggable')).toBe(false);
    }
  } finally {
    (window as unknown as { __vcdProjectGridCleanup?: () => void }).__vcdProjectGridCleanup?.();
    restoreGlobals();
    await window.happyDOM.close();
  }
});

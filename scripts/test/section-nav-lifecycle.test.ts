import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { onPageLoad } from '../../src/lib/pageLifecycle';
import { pageHistory } from '../../src/lib/devHistory';
import { getDevSectionOutline } from '../../src/scripts/devSectionOutlineSync';
import { mountDevModeController } from '../../src/scripts/devModeController';
import { initSectionNavEditor } from '../../src/scripts/sectionNavEditor';

async function withSectionNav(callback: (window: Window, render: () => HTMLElement, swap: () => HTMLElement) => void) {
  const window = new Window();
  const globals = { ...Object.fromEntries(['window', 'document', 'HTMLElement', 'HTMLDialogElement', 'HTMLSelectElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'Element', 'Node', 'Event', 'CustomEvent', 'ResizeObserver', 'MutationObserver']
    .map(key => [key, key === 'window' ? window : (window as any)[key]])),
    getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    fetch: async () => ({ ok: true }), setInterval: () => 0, clearInterval: () => {},
    Option: function (text: string, value: string) { const option = window.document.createElement('option'); option.textContent = text; option.value = value; return option; } };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.entries(globals).forEach(([key, value]) => Object.defineProperty(globalThis, key, { configurable: true, value }));
  window.addEventListener('error', event => { throw event.error; });
  const render = () => {
    window.document.body.innerHTML = `<main id="main-content"><div data-section-nav-root data-section-nav-document="fixture" data-section-nav-outline-only="true"></div>
      <div data-section-nav-main><section id="research" class="section-block"><h2 class="project-section-title">Research</h2></section></div>
      <div data-section-nav-editor><div data-dev-overlay data-dev-panel-key="section-nav" hidden>
        <select data-nav-block></select><input type="checkbox" data-nav-as-group><input type="checkbox" data-nav-as-section>
        <div class="section-nav-editor__field"><input data-nav-group-label></div><div class="section-nav-editor__field"><input data-nav-section-label></div>
        <div data-nav-title-vis><button data-nav-hide-with-outline></button></div><button data-nav-undo></button><button data-nav-redo></button><button data-nav-done></button>
      </div></div></main>`;
    return window.document.querySelector<HTMLElement>('[data-section-nav-editor]')!;
  };
  const swap = () => {
    window.document.dispatchEvent(new window.Event('astro:before-swap'));
    const shell = render();
    window.document.dispatchEvent(new window.Event('astro:page-load'));
    window.document.dispatchEvent(new window.Event('astro:page-load'));
    return shell;
  };
  try {
    callback(window, render, swap);
  } finally {
    pageHistory.clear();
    previous.forEach((descriptor, key) => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key));
    await window.happyDOM.close();
  }
}

test('section navigation reconnects after page swaps and leaves dropdown Escape to Base UI', () => withSectionNav((window, render, swap) => {
  window.document.documentElement.classList.add('is-dev-mode', 'show-section-nav-editor');
  const updates: any[] = [];
  window.addEventListener('vcd:dev-pending-upsert', (event: any) => updates.push(event.detail));
  let shell = render();
  const dispose = onPageLoad(initSectionNavEditor);
  try {
    const stale: HTMLInputElement[] = [];
    for (let i = 0; i < 3; i++) {
      if (i) shell = swap();
      const panel = shell.querySelector<HTMLElement>('[data-dev-panel-key]')!;
      expect(panel.hidden).toBe(false);
      const block = window.document.getElementById('research')!;
      expect(block.getAttribute('role')).toBe('button');
      block.click();
      const input = shell.querySelector<HTMLInputElement>('[data-nav-as-section]')!;
      input.checked = true;
      input.dispatchEvent(new window.Event('change', { bubbles: true }));
      expect(getDevSectionOutline()[0]?.label).toBe('Research');
      expect(updates.length).toBe(i + 1);
      stale.forEach(old => { old.checked = false; old.dispatchEvent(new window.Event('change')); });
      expect(updates.length).toBe(i + 1);
      stale.push(input);
      const popup = window.document.createElement('div');
      popup.setAttribute('data-editor-select-popup', '');
      popup.innerHTML = '<button role="option">Research</button>';
      window.document.body.append(popup);
      const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      popup.firstElementChild!.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
      expect(panel.hidden).toBe(false);
    }
  } finally {
    dispose();
  }
}));

test('Escape on the section navigation panel closes it after every page swap', () => withSectionNav((window, render, swap) => {
  let shell = render();
  const disposeController = mountDevModeController();
  const dispose = onPageLoad(initSectionNavEditor);
  try {
    window.dispatchEvent(new window.CustomEvent('vcd:dev-mode-request', { detail: { active: true } }));
    for (let i = 0; i < 3; i++) {
      if (i) shell = swap();
      window.dispatchEvent(new window.CustomEvent('vcd:section-nav-editor-request', { detail: { active: true } }));
      const panel = shell.querySelector<HTMLElement>('[data-dev-panel-key]')!;
      expect(panel.hidden).toBe(false);
      const escape = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      panel.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(panel.hidden).toBe(true);
      expect(window.document.documentElement.classList.contains('show-section-nav-editor')).toBe(false);
    }
  } finally {
    dispose();
    disposeController();
  }
}));

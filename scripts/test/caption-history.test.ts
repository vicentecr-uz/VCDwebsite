import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { installHistoryShortcuts } from '../../src/lib/devHistory';
import { bindProjectImageCaptionTuners } from '../../src/scripts/projectImageCaptionTuner';
import { installDom } from './lib/globals';

const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).reverse().forEach((cleanup) => cleanup()); });

const captionMarkup = (text: string) => text
  ? `<span class="project-caption" data-project-image-caption>${['desktop', 'tablet', 'mobile'].map((bp) => `<span data-caption-bp="${bp}">${text}</span>`).join('')}</span>`
  : '';

function setup(surface: 'panel' | 'page', initial = 'before') {
  const win = new Window({ url: 'http://localhost/', width: 1280, height: 800 });
  const dom = win as unknown as typeof globalThis;
  const document = win.document as unknown as Document;
  document.documentElement.classList.add('is-dev-mode');
  document.body.innerHTML = `
    <div data-dev-panel-key="caption"><div data-project-image-caption-tuner>
      <button data-caption-viewport="desktop"></button><button data-caption-viewport="tablet"></button><button data-caption-viewport="mobile"></button>
      <textarea data-caption-text></textarea>
      <button data-caption-style="blur"></button><button data-caption-style="below"></button>
      <select data-caption-position><option value="bottom-left">bottom-left</option><option value="top-right">top-right</option></select>
      <select data-caption-backing><option value="blur">Edge blur</option><option value="scrim">Scrim</option><option value="tint">Artwork tint</option><option value="plain">None</option></select><select data-caption-ink><option value="auto">Auto</option><option value="light">Light</option><option value="dark">Dark</option></select><select data-caption-reveal><option value="always">always</option></select>
      <button data-caption-cancel></button><button data-caption-clear></button><button data-caption-revert></button><button data-caption-save></button>
      <p data-caption-status></p>
    </div></div>
    <figure data-dev-image-target data-dev-document="d" data-dev-image-path='["sections",0]'><img src="/a.jpg">${captionMarkup(initial)}${initial ? '<button class="dev-caption-edit-trigger" data-caption-action="edit"></button>' : '<button class="dev-caption-add-trigger" data-caption-action="add"></button>'}</figure>`;
  const restore = installDom(win, { NodeFilter: win.NodeFilter, HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLSelectElement: win.HTMLSelectElement, HTMLButtonElement: win.HTMLButtonElement, Text: win.Text, Range: win.Range });
  const shortcuts = new AbortController();
  installHistoryShortcuts(shortcuts.signal);
  const unbind = bindProjectImageCaptionTuners();
  cleanups.push(() => { unbind(); shortcuts.abort(); restore(); win.happyDOM.abort(); });

  const panel = document.querySelector<HTMLElement>('[data-dev-panel-key="caption"]')!;
  const textArea = document.querySelector<HTMLTextAreaElement>('[data-caption-text]')!;
  const target = document.querySelector<HTMLElement>('[data-dev-image-target]')!;
  const trigger = target.querySelector<HTMLElement>('[data-caption-action]')!;
  window.dispatchEvent(new dom.CustomEvent('vcd:dev-edit-open', { detail: { panel, trigger } }));
  const pageNode = () => target.querySelector<HTMLElement>('[data-caption-bp="desktop"]')!;

  const select = (anchor: number, focus = anchor, editor = surface) => {
    if (editor === 'panel') {
      textArea.focus();
      textArea.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), anchor > focus ? 'backward' : anchor === focus ? 'none' : 'forward');
    } else {
      const node = pageNode();
      node.focus();
      const text = node.firstChild ?? node;
      document.getSelection()!.setBaseAndExtent(text, anchor, text, focus);
    }
  };
  const edit = (text: string, after = text.length, editor = surface) => {
    const element = editor === 'panel' ? textArea : pageNode();
    element.dispatchEvent(new dom.InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText' }));
    if (editor === 'panel') textArea.value = text;
    else element.textContent = text;
    select(after, after, editor);
    element.dispatchEvent(new dom.InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  };
  const shortcut = async (redo: boolean) => {
    const focused = document.activeElement ?? document.body;
    focused.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: redo, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const caret = (editor = surface) => {
    if (editor === 'panel') return { anchor: textArea.selectionStart, focus: textArea.selectionEnd, direction: textArea.selectionDirection };
    const selection = document.getSelection()!;
    return { anchor: selection.anchorOffset, focus: selection.focusOffset };
  };
  return { win, dom, document, panel, textArea, target, pageNode, select, edit, caret, undo: () => shortcut(false), redo: () => shortcut(true) };
}

for (const surface of ['panel', 'page'] as const) {
  test(`${surface} caption typing records, coalesces and restores both views`, async () => {
    const h = setup(surface);
    h.select(6);
    h.edit('one');
    h.edit('two');
    await h.undo();
    expect(h.pageNode().textContent).toBe('before');
    expect(h.textArea.value).toBe('before');
    await h.undo();
    expect(h.pageNode().textContent).toBe('before');
    await h.redo();
    expect(h.pageNode().textContent).toBe('two');
    expect(h.textArea.value).toBe('two');
  });
}

test('undo to an empty on-page caption retains its editable host', async () => {
  const h = setup('page', '');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const host = h.target.querySelector('[data-project-image-caption]');
  expect(host).not.toBeNull();
  h.select(0);
  h.edit('new caption');
  await h.undo();
  expect(h.pageNode().textContent).toBe('');
  expect(h.target.querySelector('[data-project-image-caption]')).toBe(host);
});

test('ordinary live caption painting preserves the active typing node', () => {
  const h = setup('page');
  h.select(6);
  h.pageNode().textContent = 'caret text';
  const position = h.document.querySelector<HTMLSelectElement>('[data-caption-position]')!;
  position.value = 'top-right';
  position.dispatchEvent(new h.dom.Event('change', { bubbles: true }));
  expect(h.target.querySelector<HTMLElement>('[data-project-image-caption]')!.dataset.captionPosition).toBe('top-right');
  expect(h.pageNode().textContent).toBe('caret text');
});

test('closing the caption editor exits the session before restoring saved text', () => {
  const h = setup('panel', '');
  h.select(0);
  h.edit('draft');
  expect(h.target.querySelector('[data-project-image-caption]')).not.toBeNull();
  h.win.dispatchEvent(new h.dom.CustomEvent('vcd:dev-edit-close', { detail: { panel: h.panel } }));
  expect(h.target.querySelector('[data-project-image-caption]')).toBeNull();

  const other = setup('panel');
  other.select(6);
  other.edit('kept');
  other.win.dispatchEvent(new other.win.CustomEvent('vcd:dev-edit-close', { detail: { panel: { dataset: { devPanelKey: 'grid' } } } }));
  expect(other.pageNode().textContent).toBe('kept');
});

test('position control records separately from text, while rendering adds no history', async () => {
  const h = setup('panel');
  const position = h.document.querySelector<HTMLSelectElement>('[data-caption-position]')!;
  position.value = 'top-right';
  position.dispatchEvent(new h.dom.Event('change', { bubbles: true }));
  h.select(6);
  h.edit('updated');
  await h.undo();
  expect(h.textArea.value).toBe('before');
  expect(position.value).toBe('top-right');
  await h.undo();
  expect(position.value).toBe('bottom-left');
  h.document.querySelector<HTMLButtonElement>('[data-caption-viewport="tablet"]')!.click();
  h.document.querySelector<HTMLButtonElement>('[data-caption-viewport="desktop"]')!.click();
  h.textArea.focus();
  await h.redo();
  expect(position.value).toBe('top-right');
});

for (const surface of ['panel', 'page'] as const) {
  test(`${surface} undo restores the pre-edit caret and redo restores the post-edit caret`, async () => {
    const h = setup(surface, 'abcdef');
    h.select(3);
    h.edit('abcXdef', 4);
    h.edit('abcXYdef', 5);
    await h.undo();
    expect(h.caret()).toMatchObject({ anchor: 3, focus: 3 });
    expect(h.pageNode().textContent).toBe('abcdef');
    await h.undo();
    expect(h.pageNode().textContent).toBe('abcdef');
    await h.redo();
    expect(h.caret()).toMatchObject({ anchor: 5, focus: 5 });
  });

  test(`${surface} undo restores a backwards replacement range`, async () => {
    const h = setup(surface, 'abcdef');
    h.select(5, 2);
    h.edit('abXf', 3);
    await h.undo();
    expect(h.caret()).toMatchObject(surface === 'panel'
      ? { anchor: 2, focus: 5, direction: 'backward' } : { anchor: 5, focus: 2 });
    await h.redo();
    expect(h.caret()).toMatchObject({ anchor: 3, focus: 3 });
  });

  test(`${surface} moving the caret starts a separate undo step`, async () => {
    const h = setup(surface, 'abcdef');
    h.select(3); h.edit('abcXdef', 4);
    h.select(1); h.edit('aYbcXdef', 2);
    await h.undo();
    expect(h.pageNode().textContent).toBe('abcXdef');
    expect(h.caret()).toMatchObject({ anchor: 1, focus: 1 });
    await h.undo();
    expect(h.pageNode().textContent).toBe('abcdef');
    expect(h.caret()).toMatchObject({ anchor: 3, focus: 3 });
  });
}

test('switching between caption surfaces separates undo steps and restores focus', async () => {
  const h = setup('panel', 'abcdef');
  h.select(3); h.edit('abcXdef', 4);
  h.select(4, 4, 'page'); h.edit('abcXYdef', 5, 'page');
  await h.undo();
  expect(h.document.activeElement).toBe(h.pageNode());
  expect(h.caret('page')).toMatchObject({ anchor: 4, focus: 4 });
  await h.undo();
  expect(h.document.activeElement).toBe(h.textArea);
  expect(h.caret('panel')).toMatchObject({ anchor: 3, focus: 3 });
});

test('undoing the first character restores the empty caption caret', async () => {
  const h = setup('page', '');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const host = h.target.querySelector('[data-project-image-caption]');
  h.select(0);
  h.edit('X', 1);
  await h.undo();
  expect(h.pageNode().textContent).toBe('');
  expect(h.caret()).toMatchObject({ anchor: 0, focus: 0 });
  expect(h.target.querySelector('[data-project-image-caption]')).toBe(host);
});

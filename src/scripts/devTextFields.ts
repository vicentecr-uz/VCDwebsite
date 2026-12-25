import { PARAGRAPH_PLACEHOLDER_ATTRIBUTE, readParagraphsValue, readPlainDomText, clearBlankText, clipboardParagraphHtml } from '../lib/devTextDom';
import { insertRightIndentTab, removeRightIndentTab, breakRightIndentTab } from '../lib/devTextRightTab';
import type { createHistory } from '../lib/devHistory';
import { BLOCK_DOCUMENT_INFIX } from '../lib/blockTree.mjs';
import { sectionEditTarget } from './devEditTarget';
import { isDevContentEditing } from './devSectionMount';

export type EditableTextValue = string | string[];

export interface EditableTextField {
  element: HTMLElement;
  document: string;
  path: Array<string | number>;
  kind: 'text' | 'paragraphs';
}

type History = ReturnType<typeof createHistory>;

export interface TextFieldBinder<T extends EditableTextField> {
  textStates: T[];
  editorSignal: AbortSignal;
  pageHistory: History;
  isLinkPanelOpen: () => boolean;
  clearStickyStatus: () => void;
  setStickyStatus: (message: string) => void;
  updateActions: () => void;
  hideFormatBar: () => void;
  removeParagraphRootWhitespace: (element: HTMLElement) => void;
  detailsFieldKey: (field: HTMLElement, key: string) => boolean;
  tryMergeBlockAtCaret: (state: T, direction: 'forward' | 'backward') => boolean;
  splitBlockAtCaret: (state: T) => void;
}

type FieldChange = { undo: () => void; redo: () => void; key: string };

export const createParagraphPlaceholderBreak = () => {
  const br = document.createElement('br');
  br.setAttribute(PARAGRAPH_PLACEHOLDER_ATTRIBUTE, 'true');
  return br;
};
export const fillParagraph = (paragraph: HTMLElement, html: string) => {
  paragraph.removeAttribute('data-text-wrap');
  if (html) paragraph.innerHTML = html;
  else paragraph.replaceChildren(createParagraphPlaceholderBreak());
};
export const readValue = (state: Pick<EditableTextField, 'element' | 'kind'>): EditableTextValue =>
  state.kind === 'paragraphs'
    ? readParagraphsValue(state.element)
    : readPlainDomText(state.element);
export const valuesMatch = (left: EditableTextValue, right: EditableTextValue) =>
  JSON.stringify(left) === JSON.stringify(right);
export const renderValue = (state: Pick<EditableTextField, 'element' | 'kind'>, value: EditableTextValue) => {
  if (state.kind === 'paragraphs' && Array.isArray(value)) {
    const texts = value.length ? value : [''];
    const paragraphs = texts.map((text) => {
      const paragraph = document.createElement('p');
      fillParagraph(paragraph, text);
      return paragraph;
    });
    state.element.replaceChildren(...paragraphs);
    return;
  }
  state.element.textContent = typeof value === 'string' ? value : value.join('\n');
};

const refreshKey = ({ element, document, path, kind }: EditableTextField) => {
  const id = path[0] === 'sections' && sectionEditTarget(element)?.sectionId;
  return JSON.stringify(id ? [kind, document.split(BLOCK_DOCUMENT_INFIX)[0], id, path.slice(2)] : [kind, document, path]);
};

export function captureBlockText(
  fields: Array<EditableTextField & { savedValue: EditableTextValue }>,
  drafts: Map<string, EditableTextValue>,
) {
  const active = fields.find(({ element }) => element === document.activeElement);
  const focusKey = active && refreshKey(active);
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = window.getSelection() ?? {};
  const hasCaret = active && anchorNode && focusNode && active.element.contains(anchorNode) && active.element.contains(focusNode);
  for (const field of fields) {
    const value = readValue(field);
    if (!valuesMatch(field.savedValue, value)) drafts.set(refreshKey(field), value);
  }
  return (next: EditableTextField[]) => {
    if (!active && !drafts.size) return;
    const values = new Map(drafts);
    let focused = false;
    for (const field of next) {
      const key = refreshKey(field);
      const value = values.get(key);
      drafts.delete(key);
      const { element } = field;
      if (!active || focused || key !== focusKey || element.hidden) {
        if (value !== undefined) renderValue(field, value);
        continue;
      }
      focused = true;
      element.replaceChildren(...active.element.childNodes);
      element.focus({ preventScroll: true });
      if (hasCaret) {
        const target = (node: Node) => node === active.element ? element : node;
        window.getSelection()?.setBaseAndExtent(target(anchorNode), anchorOffset, target(focusNode), focusOffset);
      }
    }
  };
}

export const placeCaretInParagraph = (paragraph: HTMLElement, atStart: boolean) => {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  if (atStart) {
    range.setStart(paragraph, 0);
    range.collapse(true);
  } else {
    range.selectNodeContents(paragraph);
    range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
};

export const ensureParagraphSelection = (element: HTMLElement): HTMLElement | null => {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return null;
  let direct = range.startContainer;
  while (direct !== element && direct.parentNode !== element) direct = direct.parentNode!;
  if (direct instanceof HTMLElement && direct.matches('p, div') && direct !== element) return direct;
  if (!range.collapsed) return null;
  if (direct === element) {
    const after = element.childNodes[range.startOffset];
    const before = element.childNodes[range.startOffset - 1];
    if (after instanceof HTMLElement && after.matches('p, div')) {
      placeCaretInParagraph(after, true);
      return after;
    }
    if (before instanceof HTMLElement && before.matches('p, div')) {
      placeCaretInParagraph(before, false);
      return before;
    }
    direct = after ?? before ?? element;
  }
  const paragraph = document.createElement('p');
  if (direct === element) {
    paragraph.append(createParagraphPlaceholderBreak());
    element.append(paragraph);
    placeCaretInParagraph(paragraph, true);
  } else {
    const anchor = selection.anchorNode!;
    const anchorOffset = selection.anchorOffset;
    let first = direct;
    while (first.previousSibling && !(first.previousSibling instanceof HTMLElement && first.previousSibling.matches('p, div'))) {
      first = first.previousSibling;
    }
    element.insertBefore(paragraph, first);
    while (first && !(first instanceof HTMLElement && first.matches('p, div'))) {
      const next = first.nextSibling;
      paragraph.append(first);
      if (!next) break;
      first = next;
    }
    if (anchor !== element) selection.setPosition(anchor, anchorOffset);
    else placeCaretInParagraph(paragraph, range.startOffset === 0);
  }
  return paragraph;
};

export const materializeParagraphs = (element: HTMLElement) => {
  const paragraphs: HTMLElement[] = [];
  let inline: HTMLElement | null = null;
  for (const node of [...element.childNodes]) {
    if (node instanceof HTMLElement && node.matches('p, div')) {
      paragraphs.push(node);
      inline = null;
    } else {
      if (!inline && node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) continue;
      if (!inline) {
        inline = document.createElement('p');
        node.before(inline);
        paragraphs.push(inline);
      }
      inline.append(node);
    }
  }
  return paragraphs;
};

export const paragraphsInRange = (range: Range, state: Pick<EditableTextField, 'element'>): HTMLElement[] => {
  const paragraphs = [...state.element.querySelectorAll<HTMLElement>(':scope > p, :scope > div')];
  if (range.collapsed) {
    return paragraphs.filter((paragraph) => paragraph.contains(range.startContainer));
  }
  return paragraphs.filter((paragraph) => {
    const content = document.createRange();
    content.selectNodeContents(paragraph);
    let first: Node = paragraph;
    let last: Node = paragraph;
    while (first.firstChild) first = first.firstChild;
    while (last.lastChild) last = last.lastChild;
    content.setStart(first, 0);
    content.setEnd(last, last.nodeType === Node.TEXT_NODE ? last.textContent!.length : last.childNodes.length);
    return range.compareBoundaryPoints(Range.END_TO_START, content) < 0
      && range.compareBoundaryPoints(Range.START_TO_END, content) > 0;
  });
};

export const createTextFieldBinder = <T extends EditableTextField>({
  textStates, editorSignal, pageHistory, isLinkPanelOpen, clearStickyStatus, setStickyStatus, updateActions, hideFormatBar,
  removeParagraphRootWhitespace, detailsFieldKey, tryMergeBlockAtCaret, splitBlockAtCaret,
}: TextFieldBinder<T>) => (state: T) => {
  const { element } = state;
  if (state.kind === 'paragraphs') removeParagraphRootWhitespace(element);
  const notifyTextInput = () => {
    if (state.kind === 'text') clearBlankText(element);
    const value = readValue(state);
    textStates.forEach((candidate) => {
      if (candidate === state || candidate.document !== state.document
        || JSON.stringify(candidate.path) !== JSON.stringify(state.path)) return;
      renderValue(candidate, value);
    });
    window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    clearStickyStatus();
    updateActions();
  };
  element.addEventListener('input', notifyTextInput, { signal: editorSignal });
  if (state.kind === 'text') {
    element.addEventListener('blur', () => {
      if (clearBlankText(element, true)) notifyTextInput();
    }, { signal: editorSignal });
  }
  if (state.kind === 'paragraphs') {
    element.addEventListener('focus', () => {
      document.execCommand('defaultParagraphSeparator', false, 'p');
    }, { signal: editorSignal });
    element.addEventListener('paste', (event) => {
      const clipboard = event.clipboardData;
      const selection = window.getSelection();
      if (!clipboard || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return;
      const text = clipboard.getData('text/plain');
      const html = clipboard.getData('text/html');
      if (!text && !html) return;
      event.preventDefault();
      const content = clipboardParagraphHtml(text, html);
      if (!content) return;
      pageHistory.breakGroup();
      if (!document.execCommand('insertHTML', false, content)) {
        setStickyStatus('Could not paste. Try Paste and Match Style.');
        return;
      }
      notifyTextInput();
      queueMicrotask(() => pageHistory.breakGroup());
    }, { signal: editorSignal });
  }
  element.addEventListener('beforeinput', () => {
    if (isLinkPanelOpen()) hideFormatBar();
  }, { signal: editorSignal });
  element.addEventListener('keydown', (event) => {
    if (event.isComposing || event.defaultPrevented) return;
    if (element.closest('[data-dev-project-details], [data-project-rail-details]')) {
      if (!event.metaKey && !event.ctrlKey && !event.altKey && detailsFieldKey(element, event.key)) event.preventDefault();
      return;
    }
    if (state.kind === 'paragraphs' && isDevContentEditing()
      && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const changed = event.key === 'Tab' && event.shiftKey
        ? insertRightIndentTab(element)
        : (event.key === 'Backspace' || event.key === 'Delete') && !event.shiftKey
          ? removeRightIndentTab(element, event.key === 'Backspace' ? 'backward' : 'forward')
          : event.key === 'Enter' ? breakRightIndentTab(element, event.shiftKey) : false;
      if (changed) {
        event.preventDefault();
        if (isLinkPanelOpen()) hideFormatBar();
        pageHistory.breakGroup();
        notifyTextInput();
        queueMicrotask(() => pageHistory.breakGroup());
        return;
      }
    }
    if (state.document === 'header-settings' && state.kind === 'text' && event.key === 'Enter') {
      event.preventDefault();
      element.blur();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isLinkPanelOpen()) hideFormatBar();
      if (tryMergeBlockAtCaret(state, event.key === 'Delete' ? 'forward' : 'backward')) {
        event.preventDefault();
      }
      return;
    }
    if (event.key !== 'Enter') return;
    if (isLinkPanelOpen()) hideFormatBar();
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      splitBlockAtCaret(state);
    }
  }, { signal: editorSignal });
};

export const collectTextHistory = <T extends EditableTextField>(textStates: T[], textHistoryValues: WeakMap<T, EditableTextValue>) => {
  const changes: FieldChange[] = [];
  const textChanges = new Map<string, {
    states: Array<{ state: T; before: EditableTextValue; after: EditableTextValue }>;
    focus: T | null;
  }>();
  textStates.forEach((state) => {
    const before = textHistoryValues.get(state);
    const after = structuredClone(readValue(state));
    textHistoryValues.set(state, after);
    if (before === undefined || valuesMatch(before, after)) return;
    const key = `text:${state.document}:${state.path.join('.')}`;
    const group = textChanges.get(key) ?? { states: [], focus: null };
    group.states.push({ state, before, after });
    if (state.element.contains(document.activeElement)) group.focus = state;
    textChanges.set(key, group);
  });
  textChanges.forEach((group, key) => {
    const restore = (direction: 'before' | 'after') => {
      group.states.forEach(({ state, before, after }) => {
        if (!state.element.isConnected) throw new Error('Restore this section before restoring its text.');
        const value = direction === 'before' ? before : after;
        renderValue(state, value);
        textHistoryValues.set(state, structuredClone(value));
      });
      const focusState = group.focus ?? group.states[0]?.state;
      if (focusState?.element.isConnected && !focusState.element.hidden) {
        focusState.element.focus({ preventScroll: true });
        const range = document.createRange();
        range.selectNodeContents(focusState.element);
        range.collapse(false);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    };
    changes.push({ undo: () => restore('before'), redo: () => restore('after'), key });
  });
  return changes;
};

export const pushFieldHistory = (pageHistory: History, changes: FieldChange[], afterRestore: () => void) => {
  if (pageHistory.replaying || !changes.length) return;
  const restore = (direction: 'undo' | 'redo') => {
    changes.forEach((change) => change[direction]());
    afterRestore();
  };
  pageHistory.push({
    label: 'Edit text or spacing',
    mergeKey: changes.length === 1 ? changes[0].key : undefined,
    undo: () => restore('undo'),
    redo: () => restore('redo'),
  });
};

import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { bindImageReplaceControls } from '../../src/lib/imageReplaceControls';
import { installDom } from './lib/globals';

function setup(touch = false) {
  const win = new Window();
  win.matchMedia = ((query: string) => ({ matches: touch && query === '(hover: none)', media: query })) as unknown as typeof win.matchMedia;
  const root = win.document.createElement('div');
  root.innerHTML = '<div data-crop-replace-drop tabindex="0"><button data-crop-replace-choose>File system</button><input data-crop-replace-file type="file"></div>';
  const input = root.querySelector<HTMLInputElement>('[data-crop-replace-file]')!;
  const choose = root.querySelector<HTMLButtonElement>('[data-crop-replace-choose]')!;
  const files: File[] = [];
  let pickerOpens = 0;
  let pickerMethod = 'click';
  let showPickerError: Error | undefined;
  input.click = () => {
    pickerOpens++;
    input.dispatchEvent(new win.Event('click', { bubbles: true }));
  };
  Object.defineProperty(input, 'showPicker', { configurable: true, value: () => {
    pickerMethod = 'showPicker';
    if (showPickerError) throw showPickerError;
  } });
  bindImageReplaceControls(root, { onFile: (file) => { if (file) files.push(file); }, signal: new AbortController().signal });
  return { win, root, drop: root.children[0] as unknown as EventTarget, input, choose, files, setShowPickerError: (error: Error) => { showPickerError = error; }, get pickerOpens() { return pickerOpens; }, get pickerMethod() { return pickerMethod; } };
}

test('visual choose prefers the native picker without recursive bubbling', () => {
  const h = setup();
  let rootClicks = 0;
  h.root.addEventListener('click', () => { rootClicks++; });
  h.choose.click();
  expect(h.pickerMethod).toBe('showPicker');
  expect(h.pickerOpens).toBe(0);
  expect(rootClicks).toBe(0);
});

test('picker falls back to input click when showPicker is unavailable or rejects', () => {
  const h = setup();
  Object.defineProperty(h.input, 'showPicker', { configurable: true, value: undefined });
  h.choose.click();
  expect(h.pickerOpens).toBe(1);
  const rejected = setup();
  rejected.setShowPickerError(new Error('activation rejected'));
  rejected.choose.click();
  expect(rejected.pickerOpens).toBe(1);
});

test('native input change forwards the selected file and clears the value', () => {
  const h = setup();
  const file = new h.win.File(['image'], 'chosen.png', { type: 'image/png' });
  Object.defineProperty(h.input, 'files', { configurable: true, value: [file] });
  h.input.dispatchEvent(new h.win.Event('change'));
  expect(h.files).toEqual([file]);
  expect(h.input.value).toBe('');
});

test('a single tap on the drop well opens the picker on touch, while a hover device keeps double-click', () => {
  const touch = setup(true);
  const restore = installDom(touch.win);
  try {
    touch.drop.dispatchEvent(new touch.win.MouseEvent('click', { bubbles: true }) as unknown as Event);
    expect(touch.pickerMethod).toBe('showPicker');
    const pointer = setup(false);
    pointer.drop.dispatchEvent(new pointer.win.MouseEvent('click', { bubbles: true }) as unknown as Event);
    expect(pointer.pickerMethod).toBe('click');
    pointer.drop.dispatchEvent(new pointer.win.MouseEvent('dblclick', { bubbles: true }) as unknown as Event);
    expect(pointer.pickerMethod).toBe('showPicker');
  } finally {
    restore();
  }
});

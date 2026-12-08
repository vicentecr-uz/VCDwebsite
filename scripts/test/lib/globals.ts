import type { Window } from 'happy-dom';

const DOM = ['window', 'document', 'Element', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'KeyboardEvent', 'PointerEvent', 'MouseEvent', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'MutationObserver', 'IntersectionObserver', 'DocumentFragment', 'HTMLVideoElement', 'HTMLImageElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLAnchorElement', 'HTMLFormElement', 'HTMLTemplateElement', 'HTMLDialogElement', 'SVGElement', 'Text', 'Range', 'NodeFilter', 'File', 'FileReader', 'InputEvent', 'FocusEvent', 'WheelEvent', 'DOMParser', 'matchMedia', 'localStorage', 'sessionStorage', 'navigator', 'location', 'CSS'] as const;

export function setGlobals(values: Record<string, unknown>) {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

export function installGlobals(values: Record<string, unknown>) {
  const originals = Object.keys(values).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  setGlobals(values);
  return () => {
    for (const [name, original] of originals.reverse()) {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  };
}

export function installDom(win: Window, overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {};
  for (const name of DOM) {
    const value = (win as unknown as Record<string, unknown>)[name];
    values[name] = typeof value === 'function' && /^[a-z]/.test(name) ? value.bind(win) : value;
  }
  values.window = win;
  return installGlobals({ ...values, ...overrides });
}

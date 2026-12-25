import { define } from 'sabi-input/core';
import { bindSafeVh } from '../lib/safeVh';

export function runLayoutInitializer(load: (src: string) => Promise<unknown> = (src) => import(/* @vite-ignore */ src)) {
  define();
  const initializeLayout = () => bindSafeVh();
  if (!import.meta.env.DEV) {
    initializeLayout();
  } else {
    const styleModules = Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')).filter((script) => {
      try {
        const url = new URL(script.src, location.href);
        return url.pathname.endsWith('.css') || url.searchParams.get('type') === 'style';
      } catch { return false; }
    });
    Promise.all(styleModules.map((script) => load(script.src).catch(() => undefined))).then(initializeLayout);
  }
}

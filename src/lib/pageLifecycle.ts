type Cleanup = () => void;

export function createPageScope() {
  const controller = new AbortController();
  const cleanups: Cleanup[] = [];
  const frames = new Set<number>();
  const timers = new Set<number>();
  const scope = {
    signal: controller.signal,
    add(cleanup: Cleanup) { cleanups.push(cleanup); },
    listen<K extends string>(target: EventTarget | null | undefined, type: K, listener: ((event: K extends keyof GlobalEventHandlersEventMap ? GlobalEventHandlersEventMap[K] : Event) => void) | EventListenerObject, options: AddEventListenerOptions | boolean = {}) {
      target?.addEventListener(type, listener as EventListenerOrEventListenerObject, { ...(typeof options === 'boolean' ? { capture: options } : options), signal: controller.signal });
    },
    frame(callback: FrameRequestCallback) {
      if (controller.signal.aborted) return 0;
      let id = 0;
      id = requestAnimationFrame((time) => { frames.delete(id); if (!controller.signal.aborted) callback(time); });
      frames.add(id);
      return id;
    },
    timeout(callback: () => void, delay = 0) {
      if (controller.signal.aborted) return 0;
      const id = window.setTimeout(() => { timers.delete(id); if (!controller.signal.aborted) callback(); }, delay);
      timers.add(id);
      return id;
    },
    destroy() {
      if (controller.signal.aborted) return;
      controller.abort();
      frames.forEach(cancelAnimationFrame);
      timers.forEach((id) => window.clearTimeout(id));
      frames.clear(); timers.clear();
      cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
    },
  };
  return scope;
}

export function onPageLoad(mount: () => void | Cleanup) {
  let main: Element | null | undefined;
  let cleanup: void | Cleanup;
  const unmount = () => {
    document.removeEventListener('site:transition-end', boot);
    cleanup?.(); cleanup = undefined; main = undefined;
  };
  const boot = () => {
    document.removeEventListener('site:transition-end', boot);
    const next = document.getElementById('main-content');
    if (main === next) return;
    unmount(); main = next; cleanup = mount();
  };
  const load = () => {
    if (document.documentElement.hasAttribute('data-site-transition')) document.addEventListener('site:transition-end', boot);
    else boot();
  };
  boot();
  document.addEventListener('astro:page-load', load);
  document.addEventListener('astro:before-swap', unmount);
  return () => {
    unmount();
    document.removeEventListener('astro:page-load', load);
    document.removeEventListener('astro:before-swap', unmount);
  };
}

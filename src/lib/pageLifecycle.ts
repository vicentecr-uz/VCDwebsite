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

const deferred: Array<() => void> = [];
let draining = false;
let waitingDoc: Document | null = null;

const RAIL_WAIT_MS = 2500;

function releaseAfterTransition() {
  waitingDoc = null;
  if (!deferred.length) return;
  const root = document.documentElement;
  if (root.hasAttribute('data-site-transition')) {
    waitForTransitionEnd();
    return;
  }
  if (!root.hasAttribute('data-rail-revealing')) { startDraining(); return; }
  const go = () => { clearTimeout(timer); document.removeEventListener('site:rail-reveal-end', go); startDraining(); };
  const timer = setTimeout(go, RAIL_WAIT_MS);
  document.addEventListener('site:rail-reveal-end', go);
}

function waitForTransitionEnd() {
  if (waitingDoc === document) return;
  waitingDoc?.removeEventListener('site:transition-end', releaseAfterTransition);
  waitingDoc = document;
  document.addEventListener('site:transition-end', releaseAfterTransition, { once: true });
}

function drainDeferred() {
  if (document.documentElement.hasAttribute('data-site-transition')) {
    draining = false;
    if (deferred.length) waitForTransitionEnd();
    return;
  }
  if (!deferred.length) { draining = false; document.dispatchEvent(new Event('site:setup-end')); return; }
  const step = () => {
    if (document.documentElement.hasAttribute('data-site-transition')) {
      draining = false;
      if (deferred.length) waitForTransitionEnd();
      return;
    }
    const next = deferred.shift();
    if (!next) { draining = false; document.dispatchEvent(new Event('site:setup-end')); return; }
    try { next(); } finally { drainDeferred(); }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(step, { timeout: 100 });
  else setTimeout(step, 0);
}

export const pageSetupPending = () => draining || deferred.length > 0;

function startDraining() {
  if (draining) return;
  draining = true;
  drainDeferred();
}

export function afterSiteTransition(callback: () => void) {
  if (!document.documentElement.hasAttribute('data-site-transition')) {
    callback();
    return () => {};
  }
  let cancelled = false;
  const task = () => { if (!cancelled) callback(); };
  deferred.push(task);
  waitForTransitionEnd();
  return () => {
    cancelled = true;
    const i = deferred.indexOf(task);
    if (i >= 0) deferred.splice(i, 1);
    if (!deferred.length && waitingDoc === document) {
      waitingDoc = null;
      document.removeEventListener('site:transition-end', releaseAfterTransition);
    }
  };
}

export function onPageLoad(mount: () => void | Cleanup) {
  let main: Element | null | undefined;
  let cleanup: void | Cleanup;
  let cancelPending = () => {};
  const unmount = () => {
    cancelPending();
    cleanup?.(); cleanup = undefined; main = undefined;
  };
  const boot = () => {
    const next = document.getElementById('main-content');
    if (main === next) return;
    unmount(); main = next; cleanup = mount();
  };
  const load = () => { cancelPending(); cancelPending = afterSiteTransition(boot); };
  load();
  document.addEventListener('astro:page-load', load);
  document.addEventListener('astro:before-swap', unmount);
  return () => {
    unmount();
    document.removeEventListener('astro:page-load', load);
    document.removeEventListener('astro:before-swap', unmount);
  };
}

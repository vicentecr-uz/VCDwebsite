import { createPageScope } from '../lib/pageLifecycle';

export function mountCanvasShell() {
  const scope = createPageScope();
  const frame = document.querySelector<HTMLIFrameElement>('[data-canvas-frame]')!;
  const surface = document.querySelector<HTMLElement>('[data-canvas-surface]')!;
  const shadow = document.querySelector<HTMLElement>('[data-canvas-shadow]')!;
  const backdrop = document.querySelector<HTMLElement>('[data-canvas-backdrop]')!;
  const controls = document.querySelector<HTMLElement>('[data-canvas-controls]')!;
  const presets = { tablet: [820, 1180], mobile: [390, 844] } as const;
  type Preset = 'desktop' | keyof typeof presets;
  const isPreset = (value: unknown): value is Preset => value === 'desktop' || value === 'tablet' || value === 'mobile';
  let preset: Preset = 'desktop';
  let custom: number | undefined;
  let shownWidth = '';
  const showWidth = (width: number) => {
    const next = `${Math.round(width)}/${window.innerWidth}`;
    if (next === shownWidth) return;
    shownWidth = next;
    frame.contentWindow?.postMessage({ type: 'vcd-canvas-width', width: Math.round(width), max: window.innerWidth }, location.origin);
  };
  let raf = 0;
  let revision = 0;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const focusFrame = () => frame.contentWindow?.focus();
  const postPreset = () => frame.contentWindow?.postMessage({ type: 'vcd-canvas-preset', preset }, location.origin);
  const select = () => {
    controls.querySelectorAll<HTMLElement>('[data-viewport-preset]').forEach((button) => {
      const selected = button.dataset.viewportPreset === preset;
      button.classList.toggle('is-active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  };
  type Geometry = { width: number; height: number; radius: number; device: number };
  const desktop = (): Geometry => ({ width: window.innerWidth, height: window.innerHeight, radius: 0, device: 0 });
  let current = desktop();
  let fluxActive = false;
  const postFlux = (active: boolean) => {
    fluxActive = active;
    frame.contentWindow?.postMessage({ type: 'vcd-canvas-flux', active }, location.origin);
  };
  let anchor: { element: Element; within: number; ratio: number } | undefined;
  const pickAnchor = () => {
    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc || win.scrollY <= 0) return undefined;
    const middle = win.innerHeight / 2;
    const topOf = (element: Element) => ({ element, within: 0, ratio: element.getBoundingClientRect().top / win.innerHeight });
    const edited = doc.querySelector('main [data-dev-editing]');
    const box = edited?.getBoundingClientRect();
    if (edited && box && box.height && box.bottom > 0 && box.top < win.innerHeight) return topOf(edited);
    let element: Element | undefined;
    let nearest = Infinity;
    const styles = new Map<Element, CSSStyleDeclaration>();
    const styleOf = (node: Element) => {
      let style = styles.get(node);
      if (!style) { style = win.getComputedStyle(node); styles.set(node, style); }
      return style;
    };
    const clipping = (box: Element) => styleOf(box).overflowX !== 'visible' || styleOf(box).overflowY !== 'visible';
    const main = doc.querySelector('main');
    const scrollsWithPage = (node: Element) => {
      for (let parent: Element | null = node; parent && parent !== main; parent = parent.parentElement) {
        const position = styleOf(parent).position;
        if (position === 'fixed' || position === 'sticky') return false;
      }
      return true;
    };
    const shown = (media: Element) => {
      let candidate = media;
      let rect = media.getBoundingClientRect();
      for (let parent = media.parentElement; parent && parent !== main && parent !== doc.body; parent = parent.parentElement) {
        if (styleOf(parent).display === 'contents' || !clipping(parent)) continue;
        const box = parent.getBoundingClientRect();
        if (box.height > win.innerHeight * 2) continue;
        const scrolls = parent.scrollHeight > parent.clientHeight + 1 || parent.scrollWidth > parent.clientWidth + 1;
        const inside = rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 && rect.left >= box.left - 1 && rect.right <= box.right + 1;
        if (scrolls || !inside) { candidate = parent; rect = box; }
      }
      return candidate;
    };
    for (const selector of ['main :is(img, video, p, h2, h3, figcaption, li)', '.project-block']) {
      for (const media of doc.querySelectorAll(selector)) {
        const raw = media.getBoundingClientRect();
        if (!raw.height || !raw.width || raw.bottom < 0 || raw.top > win.innerHeight || !scrollsWithPage(media)) continue;
        const candidate = shown(media);
        const rect = candidate.getBoundingClientRect();
        if (!rect.height || !rect.width || rect.bottom < 0 || rect.top > win.innerHeight || rect.right < 0 || rect.left > win.innerWidth) continue;
        const distance = (rect.top > middle ? rect.top - middle : rect.bottom < middle ? middle - rect.bottom : 0) * 1000
          + Math.abs(rect.top + rect.height / 2 - middle);
        if (distance < nearest) { nearest = distance; element = candidate; }
      }
      if (element) break;
    }
    if (!element) return undefined;
    const flips = element.closest('[data-multi-image-layout]');
    if (flips) return topOf(flips);
    const rect = element.getBoundingClientRect();
    const point = Math.min(rect.bottom, Math.max(rect.top, middle));
    return { element, within: (point - rect.top) / rect.height, ratio: point / win.innerHeight };
  };
  const holdAnchor = () => {
    const win = frame.contentWindow;
    if (!anchor || !win || !anchor.element.isConnected) return false;
    let element: Element | null = anchor.element;
    while (element && !element.getClientRects().length) element = element.parentElement;
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const delta = rect.top + rect.height * anchor.within - anchor.ratio * win.innerHeight;
    if (Math.abs(delta) < 0.5) return false;
    win.scrollBy({ top: delta, behavior: 'instant' });
    return true;
  };
  const releaseKeys = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  let held: Window | null = null;
  let watcher: ResizeObserver | undefined;
  const releaseAnchor = () => {
    anchor = undefined;
    watcher?.disconnect();
    watcher = undefined;
    if (!held) return;
    for (const type of releaseKeys) held.removeEventListener(type, releaseAnchor, true);
    try { held.document.documentElement.style.overflowAnchor = ''; } catch {}
    held = null;
  };
  const takeAnchor = () => {
    releaseAnchor();
    anchor = pickAnchor();
    held = frame.contentWindow;
    try {
      if (held) held.document.documentElement.style.overflowAnchor = 'none';
      const Observer = (held as (Window & { ResizeObserver?: typeof ResizeObserver }) | null)?.ResizeObserver;
      if (held && Observer && anchor) {
        watcher = new Observer(() => { holdAnchor(); });
        for (const block of held.document.querySelectorAll('main, main > *, main .project-block')) watcher.observe(block);
      }
    } catch { held = null; }
  };
  const settleAnchor = (token: number) => {
    const win = held;
    if (!win) return;
    for (const type of releaseKeys) win.addEventListener(type, releaseAnchor, { capture: true, passive: true });
    const started = performance.now();
    let still = 0;
    const step = () => {
      if (token !== revision || held !== win) return;
      still = holdAnchor() ? 0 : still + 1;
      if (still >= 45 || performance.now() - started > 3000) { releaseAnchor(); return; }
      window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  };
  const render = (value: Geometry, barZone = 0) => {
    current = value;
    const width = Math.round(value.width);
    const height = Math.round(value.height);
    const hostWidth = Math.max(1, window.innerWidth - 24 * value.device);
    const hostHeight = Math.max(1, window.innerHeight - (24 + barZone) * value.device);
    const scale = Math.min(1, hostWidth / width, hostHeight / height);
    const left = (window.innerWidth - width * scale) / 2;
    const top = 12 * value.device + (hostHeight - height * scale) / 2;
    const radius = value.radius * scale;
    const bounds = {
      transform: `translate(${left}px, ${top}px)`, width: `${width * scale}px`, height: `${height * scale}px`,
    };
    Object.assign(surface.style, bounds);
    Object.assign(shadow.style, bounds, { opacity: String(value.device) });
    surface.style.setProperty('--viewport-radius', `${radius}px`);
    shadow.style.setProperty('--viewport-radius', `${radius}px`);
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    frame.style.transform = `scale(${scale})`;
    showWidth(value.width);
    if (fluxActive) frame.contentWindow?.dispatchEvent?.(new Event('vcd:viewport-flux-frame'));
    holdAnchor();
  };
  const presetGeometry = (which: Preset): Geometry => which === 'desktop' ? desktop() : {
    width: presets[which][0], height: presets[which][1], radius: which === 'tablet' ? 20 : 42, device: 1,
  };
  const customGeometry = (width: number): Geometry => {
    const stops = [desktop(), presetGeometry('tablet'), presetGeometry('mobile')].filter((stop, index) => index === 0 || stop.width < window.innerWidth);
    for (let index = 1; index < stops.length; index += 1) {
      const wide = stops[index - 1];
      const narrow = stops[index];
      if (width < narrow.width) continue;
      const t = (wide.width - width) / (wide.width - narrow.width);
      const mix = (key: keyof Geometry) => wide[key] + (narrow[key] - wide[key]) * t;
      return { width, height: mix('height'), radius: mix('radius'), device: mix('device') };
    }
    return { ...stops[stops.length - 1], width };
  };
  const geometry = (): Geometry => custom !== undefined ? customGeometry(custom) : presetGeometry(preset);
  const barZone = () => window.innerHeight - controls.getBoundingClientRect().top;
  const finish = (target: Geometry) => {
    render(target, barZone());
    if (preset === 'desktop') controls.style.visibility = 'hidden';
    if (preset === 'desktop' && custom === undefined) {
      backdrop.style.visibility = 'hidden';
    }
  };
  const transition = (next: Preset) => {
    if (next === preset && custom === undefined) return;
    custom = undefined;
    preset = next;
    select();
    postPreset();
    window.cancelAnimationFrame(raf);
    const token = ++revision;
    backdrop.style.visibility = 'visible';
    if (preset !== 'desktop') controls.style.visibility = 'visible';
    controls.style.opacity = preset === 'desktop' ? '0' : '1';
    const from = current;
    const target = geometry();
    const zone = barZone();
    if (reducedMotion.matches) {
      finish(target);
      raf = 0;
      if (fluxActive) postFlux(false);
      return;
    }
    if (!fluxActive) takeAnchor();
    postFlux(true);
    const clock = () => { try { return frame.contentWindow?.performance.now() ?? performance.now(); } catch { return performance.now(); } };
    const start = clock();
    const omega = 2 * Math.PI / (0.35 * 1.2);
    const tick = () => {
      if (token !== revision || scope.signal.aborted) return;
      const target = geometry();
      const elapsed = clock() - start;
      const t = (elapsed < 0 ? 10000 : elapsed) / 1000;
      const x = 1 - Math.exp(-omega * t) * (1 + omega * t);
      if (1 - x <= 0.004) {
        finish(target);
        raf = 0;
        postFlux(false);
        settleAnchor(token);
        return;
      }
      render({
        width: from.width + (target.width - from.width) * x,
        height: from.height + (target.height - from.height) * x,
        radius: from.radius + (target.radius - from.radius) * x,
        device: from.device + (target.device - from.device) * x,
      }, zone);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
  };
  const choose = (next: Preset) => {
    const button = controls.querySelector<HTMLElement>(`[data-viewport-preset="${next}"]`);
    if (button) button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    else transition(next);
  };
  let widthFrame = 0;
  let widthDone = false;
  let widthSkip = 0;
  const applyWidth = () => {
    widthFrame = 0;
    if (!widthDone && widthSkip > 0) {
      widthSkip -= 1;
      widthFrame = window.requestAnimationFrame(applyWidth);
      return;
    }
    const started = performance.now();
    render(geometry(), barZone());
    widthSkip = widthDone ? 0 : Math.min(3, Math.floor((performance.now() - started) / 8));
    if (widthDone) settleAnchor(revision);
    widthDone = false;
  };
  scope.add(() => window.cancelAnimationFrame(widthFrame));
  scope.listen(window, 'message', ((event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data?.type === 'vcd-canvas-location') {
      const href = event.data.href;
      if (typeof href !== 'string' || new URL(href, location.href).origin !== location.origin) return;
      history.replaceState(history.state, '', href);
      document.title = event.data.title;
      const icons = frame.contentDocument?.head.querySelectorAll<HTMLLinkElement>('link[rel="icon"]');
      if (icons?.length) {
        document.head.querySelectorAll('link[rel="icon"]').forEach(icon => icon.remove());
        for (const icon of icons) {
          const copy = document.importNode(icon, false);
          copy.href = icon.href;
          document.head.append(copy);
        }
      }
      postPreset();
    }
    if (event.data?.type === 'vcd-canvas-request-preset' && isPreset(event.data.preset)) choose(event.data.preset);
    if (event.data?.type === 'vcd-canvas-request-width' && Number.isFinite(event.data.width)) {
      window.cancelAnimationFrame(raf);
      revision += 1;
      if (fluxActive) postFlux(false);
      if (!anchor) takeAnchor();
      custom = Math.max(320, Math.min(window.innerWidth, Math.round(event.data.width)));
      backdrop.style.visibility = 'visible';
      widthDone ||= event.data.done === true;
      if (!widthFrame) widthFrame = window.requestAnimationFrame(applyWidth);
    }
  }) as EventListener);
  scope.listen(controls, 'click', (event) => {
    const next = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-viewport-preset]')?.dataset.viewportPreset : undefined;
    if (isPreset(next)) transition(next);
    if (event.isTrusted) focusFrame();
  });
  scope.listen(backdrop, 'click', focusFrame);

  const forwardKey = (event: KeyboardEvent) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (event.composedPath().some((node) => node instanceof Element && node.hasAttribute('data-canvas-chrome'))) return;
    if (target?.isContentEditable || target?.closest('input, textarea, select')) return;
    if (event.type === 'keydown') {
      const next = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
        ? event.code === 'Digit1' ? 'desktop' : event.code === 'Digit2' ? 'tablet' : event.code === 'Digit3' ? 'mobile' : undefined
        : undefined;
      if (next) { event.preventDefault(); choose(next); return; }
    }
    const child = frame.contentWindow as (Window & typeof globalThis) | null;
    if (!child || !frame.contentDocument) return;
    const forwarded = new child.KeyboardEvent(event.type, {
      key: event.key, code: event.code, altKey: event.altKey, ctrlKey: event.ctrlKey,
      metaKey: event.metaKey, shiftKey: event.shiftKey, repeat: event.repeat, bubbles: true, cancelable: true,
    });
    frame.contentDocument.dispatchEvent(forwarded);
    if (forwarded.defaultPrevented) event.preventDefault();
  };
  scope.listen(document, 'keydown', forwardKey);
  scope.listen(document, 'keyup', forwardKey);
  scope.listen(window, 'resize', () => {
    if (fluxActive) render(current, barZone());
    else finish(geometry());
  });
  scope.listen(frame, 'load', () => { postPreset(); shownWidth = ''; showWidth(current.width); focusFrame(); });
  select();
  finish(desktop());
  if (!document.documentElement.hasAttribute('data-canvas-skip')) frame.src = location.href;
  focusFrame();
  scope.add(() => window.cancelAnimationFrame(raf));
  return () => scope.destroy();
}

import { onPageLoad, createPageScope } from '../lib/pageLifecycle';
import { hoistCanvasChrome } from '../lib/canvasChrome';
import { followEditViewport } from '../lib/editViewportFollow';

export const mountDevViewportPreview = () => onPageLoad(() => {
    const scope = createPageScope();
    const canvasMode = window.parent !== window && window.name === 'vcd-canvas';

    const widthPanel = document.querySelector<HTMLElement>('[data-viewport-width-panel]');
    if (!canvasMode) widthPanel?.remove();

    const isTypingTarget = (target: EventTarget | null) => {
      const element = target instanceof HTMLElement ? target : null;
      return Boolean(element?.isContentEditable || element?.closest('input:not([type="range"]), textarea, select'));
    };
    if (canvasMode) {
      if (!document.cookie.split(';').some((cookie) => cookie.trim() === 'vcd-canvas-chrome=0')) hoistCanvasChrome(scope);
      followEditViewport(scope);
      scope.listen(window, 'resize', (event) => {
        if (document.documentElement.hasAttribute('data-viewport-flux')) event.stopImmediatePropagation();
      }, true);
      let preset = 'desktop';
      const post = (message: object) => window.parent.postMessage(message, location.origin);
      const reportLocation = () => post({ type: 'vcd-canvas-location', href: location.href, title: document.title });
      const reportDevMode = () => post({ type: 'vcd-canvas-dev-mode', active: document.documentElement.classList.contains('is-dev-mode') });
      const requestPreset = (preset: string) => {
        if (preset === 'desktop' || preset === 'tablet' || preset === 'mobile') post({ type: 'vcd-canvas-request-preset', preset });
      };
      reportLocation();
      reportDevMode();
      scope.listen(window, 'popstate', reportLocation);
      scope.listen(window, 'hashchange', reportLocation);
      scope.listen(document, 'astro:page-load', reportLocation);
      scope.listen(window, 'vcd:dev-mode-change', reportDevMode);
      scope.listen(document, 'keydown', (event) => {
        if (isTypingTarget(event.target) || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const requested = event.code === 'Digit1' ? 'desktop' : event.code === 'Digit2' ? 'tablet' : event.code === 'Digit3' ? 'mobile' : undefined;
        if (!requested) return;
        event.preventDefault();
        requestPreset(requested);
      }, true);
      scope.listen(window, 'vcd:edit-viewport-request', ((event: CustomEvent<{ preset?: string }>) => {
        if (event.detail?.preset) requestPreset(event.detail.preset);
      }) as EventListener);
      const range = widthPanel?.querySelector<HTMLInputElement>('#viewport-width-range');
      const devices = ['desktop', 'tablet', 'mobile'];
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
      const showDevice = (device: string) => {
        if (!widthPanel) return;
        const items = [...widthPanel.querySelectorAll<HTMLElement>('[data-viewport-width-device]')];
        const from = items.find((item) => item.hasAttribute('data-active'));
        const to = items.find((item) => item.dataset.viewportWidthDevice === device);
        if (!to || from === to) return;
        items.forEach((item) => {
          item.getAnimations().forEach((animation) => animation.cancel());
          item.toggleAttribute('data-active', item === to);
          item.setAttribute('aria-hidden', String(item !== to));
        });
        if (!from || reducedMotion.matches) return;
        const up = devices.indexOf(device) > devices.indexOf(from.dataset.viewportWidthDevice ?? '') ? 1 : -1;
        const away = (direction: number) => ({ transform: `perspective(90px) translateY(${direction * 12}px) rotateX(${direction * -75}deg)`, opacity: 0 });
        const rest = { transform: 'perspective(90px) translateY(0) rotateX(0deg)', opacity: 1 };
        const timing = { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
        const row = to.parentElement!;
        row.classList.add('is-rolling');
        from.animate([rest, away(-up)], timing);
        to.animate([away(up), rest], timing).finished.then(() => row.classList.remove('is-rolling'), () => {});
      };
      let asked: number | undefined;
      let askedAt = 0;
      const ask = (width: number, done = false) => {
        asked = width;
        askedAt = performance.now();
        post({ type: 'vcd-canvas-request-width', width, done });
      };
      const showWidth = (width: number, max: number) => {
        if (!range || !widthPanel || !Number.isFinite(width) || !Number.isFinite(max)) return;
        range.max = String(max);
        if (asked !== undefined && (width === asked || performance.now() - askedAt > 400)) asked = undefined;
        if (asked === undefined && range.value !== String(width)) {
          range.value = String(width);
          range.dispatchEvent(new Event('vcd:range-refresh'));
        }
        showDevice(width <= 767 ? 'mobile' : width <= 991 ? 'tablet' : 'desktop');
        const min = Number(range.min);
        widthPanel.querySelectorAll<HTMLElement>('[data-viewport-width-mark]').forEach((mark) => {
          const at = (Number(mark.dataset.viewportWidthMark) - min) / (max - min);
          mark.hidden = at > 1;
          mark.style.left = `calc(8px + (100% - 16px) * ${at})`;
        });
      };
      if (range) {
        const snaps = [768, 992];
        let byPointer = false;
        let easing = 0;
        const easeTo = (from: number, to: number) => {
          const start = performance.now();
          const step = (now: number) => {
            const t = Math.min(1, (now - start) / 180);
            const width = Math.round(from + (to - from) * (1 - (1 - t) ** 5));
            range.value = String(width);
            range.dispatchEvent(new Event('vcd:range-refresh'));
            ask(width, t === 1);
            easing = t < 1 ? requestAnimationFrame(step) : 0;
          };
          easing = requestAnimationFrame(step);
        };
        scope.add(() => cancelAnimationFrame(easing));
        scope.listen(range.closest<HTMLElement>('[data-dev-range-field]') ?? range, 'pointerdown', (event) => {
          if ((event.target as HTMLElement | null)?.closest('[data-range-edit]')) return;
          byPointer = true;
          cancelAnimationFrame(easing);
          easing = 0;
        });
        scope.listen(range, 'input', () => ask(Number(range.value)));
        scope.listen(range, 'change', () => {
          let width = Number(range.value);
          const perPixel = (Number(range.max) - Number(range.min)) / Math.max(1, range.getBoundingClientRect().width - 16);
          const near = byPointer ? snaps.find((snap) => Math.abs(snap - width) <= 4 * perPixel) : undefined;
          byPointer = false;
          if (near !== undefined && near !== width && !reducedMotion.matches) { easeTo(width, near); return; }
          ask(near ?? width, true);
        });
      }
      scope.listen(window, 'message', ((event: MessageEvent) => {
        if (event.origin !== location.origin || event.source !== window.parent) return;
        if (event.data?.type === 'vcd-canvas-flux') {
          if (event.data.active === true) document.documentElement.setAttribute('data-viewport-flux', '');
          if (event.data.active === false) {
            document.documentElement.removeAttribute('data-viewport-flux');
            window.dispatchEvent(new CustomEvent('vcd:viewport-flux-end'));
            window.dispatchEvent(new Event('resize'));
          }
          return;
        }
        if (event.data?.type === 'vcd-canvas-width') { showWidth(Number(event.data.width), Number(event.data.max)); return; }
        if (event.data?.type !== 'vcd-canvas-preset') return;
        const next = event.data.preset;
        if (next !== 'desktop' && next !== 'tablet' && next !== 'mobile') return;
        preset = next;
        document.documentElement.toggleAttribute('data-edit-viewport-frame', preset !== 'desktop');
        window.dispatchEvent(new CustomEvent('vcd:edit-viewport-change', { detail: { preset } }));
      }) as EventListener);
      scope.listen(document, 'click', (event) => {
        if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
        if (!anchor || anchor.hasAttribute('target') || new URL(anchor.href).origin === location.origin) return;
        event.preventDefault();
        window.top!.location.href = anchor.href;
      }, true);
      scope.add(() => {
        document.documentElement.removeAttribute('data-edit-viewport-frame');
        document.documentElement.removeAttribute('data-viewport-flux');
      });
      return () => scope.destroy();
    }

    return () => scope.destroy();
});

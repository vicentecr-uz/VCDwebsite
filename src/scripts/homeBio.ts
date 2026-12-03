import { createPageScope } from '../lib/pageLifecycle';
import { BIO_REVEAL_DURATION, bioLineAlpha, bioMaskFade, bioSummaryAlpha, easeOutCubic } from '../lib/homeMotion';

export const HOME_BIO_TOGGLE_EVENT = 'vcd:home-bio-toggle';

const BLUR_PX = 4;

export function mountHomeBio(root: HTMLElement): () => void {
  const stage = root.querySelector<HTMLElement>('[data-bio-stage]');
  const summary = root.querySelector<HTMLElement>('[data-bio-summary]');
  const full = root.querySelector<HTMLElement>('[data-bio-full]');
  if (!stage || !summary || !full) return () => {};

  const scope = createPageScope();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const toggle = (pane: HTMLElement) => pane.querySelector<HTMLElement>('[data-bio-toggle]');
  let frame = 0;
  let height = 0;

  const isExpanded = () => root.dataset.expanded === 'true';
  const lines = () => [...full.querySelectorAll<HTMLElement>('[data-bio-text] > *')];
  const faded = () => [summary, toggle(full), ...lines()].filter((element): element is HTMLElement => Boolean(element));

  const paint = (progress: number, blurred: boolean) => {
    const fade = (element: HTMLElement | null, alpha: number) => {
      if (!element) return;
      element.style.opacity = String(alpha);
      element.style.filter = blurred ? `blur(${((1 - alpha) * BLUR_PX).toFixed(2)}px)` : '';
    };
    const items = lines();
    fade(summary, bioSummaryAlpha(progress));
    items.forEach((line, index) => fade(line, bioLineAlpha(progress, index, items.length)));
    fade(toggle(full), bioLineAlpha(progress, Math.max(0, items.length - 1), items.length));
  };

  const settle = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    delete root.dataset.animating;
    stage.style.height = '';
    stage.style.removeProperty('--bio-mask-fade');
    faded().forEach((element) => {
      element.style.opacity = '';
      element.style.filter = '';
    });
  };

  const setExpanded = (expanded: boolean, animate: boolean) => {
    if (expanded === isExpanded()) return;
    const from = frame ? height : (expanded ? summary : full).getBoundingClientRect().height;
    const refocus = document.activeElement instanceof HTMLElement
      && document.activeElement.matches('[data-bio-toggle]')
      && root.contains(document.activeElement);

    cancelAnimationFrame(frame);
    frame = 0;
    if (animate) {
      stage.style.height = `${from}px`;
      root.dataset.animating = 'true';
    }
    root.dataset.expanded = String(expanded);
    summary.inert = expanded;
    full.inert = !expanded;
    root.dispatchEvent(new CustomEvent(HOME_BIO_TOGGLE_EVENT, { bubbles: true }));

    if (animate) {
      const collapsed = summary.getBoundingClientRect().height;
      const open = Math.max(collapsed + 1, full.getBoundingClientRect().height);
      const to = expanded ? open : collapsed;
      const reduced = reducedMotion.matches;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / BIO_REVEAL_DURATION);
        const eased = easeOutCubic(t);
        height = from + (to - from) * eased;
        if (reduced) {
          height = to;
          stage.style.height = '';
          delete root.dataset.animating;
          paint(expanded ? eased : 1 - eased, false);
        } else {
          stage.style.height = `${height}px`;
          stage.style.setProperty('--bio-mask-fade', `${bioMaskFade(t).toFixed(2)}px`);
          paint((height - collapsed) / (open - collapsed), true);
        }
        if (t < 1) frame = requestAnimationFrame(step);
        else settle();
      };
      step(start);
    } else {
      settle();
    }

    if (refocus) toggle(expanded ? full : summary)?.focus({ preventScroll: true });
  };

  const openFromHash = (animate: boolean) => {
    if (root.id && window.location.hash === `#${root.id}`) setExpanded(true, animate);
  };

  summary.inert = isExpanded();
  full.inert = !isExpanded();

  scope.listen(root, 'click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-bio-toggle]')) setExpanded(!isExpanded(), true);
  });
  scope.listen(window, 'hashchange', () => openFromHash(true));
  openFromHash(false);

  return () => {
    settle();
    scope.destroy();
  };
}

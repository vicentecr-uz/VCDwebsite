import { createPageScope } from '../lib/pageLifecycle';
import { BIO_REVEAL_DURATION, bioLineAlpha, bioLineIndexes, bioMaskFade, bioSummaryAlpha, easeOutCubic } from '../lib/homeMotion';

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
  let split: Array<{ node: Text; parts: HTMLElement[] }> = [];
  let lines: HTMLElement[][] = [];
  const faded = () => [summary, toggle(full), ...lines.flat()].filter((element): element is HTMLElement => Boolean(element));

  const unsplit = () => {
    split.forEach(({ node, parts }) => {
      parts[0].replaceWith(node);
      parts.slice(1).forEach((part) => part.remove());
    });
    split = [];
    lines = [];
  };

  // Wraps each rendered line fragment of the full pane in an inline span; originals are restored by unsplit().
  const splitLines = () => {
    unsplit();
    const nodes: Text[] = [];
    full.querySelectorAll('[data-bio-text]').forEach((text) => {
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
    });
    const range = document.createRange();
    const tops: Array<number | null> = [];
    nodes.forEach((node) => {
      for (let i = 0; i < node.length; i += 1) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rect = range.getClientRects()[0];
        tops.push(rect && rect.width > 0 && node.data[i].trim() ? rect.top : null);
      }
    });
    const indexes = bioLineIndexes(tops);
    let cursor = 0;
    nodes.forEach((node) => {
      const data = node.data;
      if (!data) return;
      const parts: HTMLElement[] = [];
      let start = 0;
      for (let i = 1; i <= data.length; i += 1) {
        if (i < data.length && indexes[cursor + i] === indexes[cursor + start]) continue;
        const part = document.createElement('span');
        part.textContent = data.slice(start, i);
        (lines[indexes[cursor + start]] ??= []).push(part);
        parts.push(part);
        start = i;
      }
      node.replaceWith(...parts);
      split.push({ node, parts });
      cursor += data.length;
    });
    lines = lines.filter(Boolean);
  };

  const paint = (progress: number, blurred: boolean) => {
    const fade = (element: HTMLElement | null, alpha: number) => {
      if (!element) return;
      element.style.opacity = String(alpha);
      element.style.filter = blurred ? `blur(${((1 - alpha) * BLUR_PX).toFixed(2)}px)` : '';
    };
    const count = Math.max(1, lines.length);
    fade(summary, bioSummaryAlpha(progress));
    lines.forEach((line, index) => line.forEach((part) => fade(part, bioLineAlpha(progress, index, count))));
    fade(toggle(full), bioLineAlpha(progress, count - 1, count));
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
    unsplit();
  };

  const setExpanded = (expanded: boolean, animate: boolean) => {
    if (expanded === isExpanded()) return;
    const from = frame ? height : (expanded ? summary : full).getBoundingClientRect().height;
    const refocus = document.activeElement instanceof HTMLElement
      && document.activeElement.matches('[data-bio-toggle]:focus-visible')
      && root.contains(document.activeElement);

    cancelAnimationFrame(frame);
    frame = 0;
    unsplit();
    if (animate) {
      stage.style.height = `${from}px`;
      root.dataset.animating = 'true';
    }
    root.dataset.expanded = String(expanded);
    summary.inert = expanded;
    full.inert = !expanded;
    root.dispatchEvent(new CustomEvent(HOME_BIO_TOGGLE_EVENT, { bubbles: true }));

    if (animate) {
      splitLines();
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
  scope.listen(window, 'resize', () => {
    if (lines.length) splitLines();
  });
  scope.listen(window, 'hashchange', () => openFromHash(true));
  openFromHash(false);

  return () => {
    settle();
    scope.destroy();
  };
}

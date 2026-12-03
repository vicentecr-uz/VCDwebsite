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
  type Pane = { element: HTMLElement; split: Array<{ node: Text; parts: HTMLElement[] }>; lines: HTMLElement[][] };
  const panes: Pane[] = [summary, full].map((element) => ({ element, split: [], lines: [] }));
  const [summaryPane, fullPane] = panes;
  const faded = () => [toggle(summary), toggle(full), ...panes.flatMap((pane) => pane.lines.flat())].filter((element): element is HTMLElement => Boolean(element));

  const unsplit = () => {
    panes.forEach((pane) => {
      pane.split.forEach(({ node, parts }) => {
        parts[0].replaceWith(node);
        parts.slice(1).forEach((part) => part.remove());
      });
      pane.split = [];
      pane.lines = [];
    });
  };

  const splitPane = (pane: Pane) => {
    const nodes: Text[] = [];
    pane.element.querySelectorAll('[data-bio-text]').forEach((text) => {
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent?.trim()) nodes.push(node as Text);
      }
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
        (pane.lines[indexes[cursor + start]] ??= []).push(part);
        parts.push(part);
        start = i;
      }
      node.replaceWith(...parts);
      pane.split.push({ node, parts });
      cursor += data.length;
    });
    pane.lines = pane.lines.filter(Boolean);
  };

  const splitLines = () => {
    unsplit();
    panes.forEach(splitPane);
  };

  const paint = (progress: number, blurred: boolean) => {
    const fade = (element: HTMLElement | null, alpha: number) => {
      if (!element) return;
      element.style.opacity = String(alpha);
      element.style.filter = blurred ? `blur(${((1 - alpha) * BLUR_PX).toFixed(2)}px)` : '';
    };
    const summaryCount = Math.max(1, summaryPane.lines.length);
    summaryPane.lines.forEach((line, index) => line.forEach((part) => fade(part, bioSummaryAlpha(progress, index, summaryCount))));
    fade(toggle(summary), bioSummaryAlpha(progress, summaryCount - 1, summaryCount));
    const count = Math.max(1, fullPane.lines.length);
    fullPane.lines.forEach((line, index) => line.forEach((part) => fade(part, bioLineAlpha(progress, index, count))));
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
    if (frame) settle();
  });
  scope.listen(window, 'hashchange', () => openFromHash(true));
  openFromHash(false);

  return () => {
    settle();
    scope.destroy();
  };
}

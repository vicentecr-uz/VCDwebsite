import { trackEvent } from '../lib/analytics';
import { createPageScope } from '../lib/pageLifecycle';
import { BIO_REVEAL_DURATION, bioCollapseProgress, bioLineAlpha, bioLineEnvelope, bioLineIndexes, bioMaskFade, bioRevealEnd, bioExpandProgress } from '../lib/homeMotion';

export const HOME_BIO_TOGGLE_EVENT = 'vcd:home-bio-toggle';
const NUDGE_SEEN_KEY = 'vcd:home-bio-nudge-seen';
const NUDGE_MIN_MS = 5000;
const NUDGE_SPREAD_MS = 5000;

const claimNudge = () => {
  try {
    if (window.sessionStorage.getItem(NUDGE_SEEN_KEY) === 'true') return false;
    window.sessionStorage.setItem(NUDGE_SEEN_KEY, 'true');
  } catch {}
  return true;
};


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
  let shifts: Animation[] = [];

  const clearShifts = () => {
    if (!shifts.length) return;
    shifts.forEach((shift) => shift.cancel());
    shifts = [];
    stage.style.removeProperty('--bio-clip');
  };

  const shiftContent = (open: number, to: number, textEnd: number, at: (ms: number) => number) => {
    const columns = root.closest('.home-columns');
    if (!columns || typeof root.animate !== 'function') return;
    const targets = [...columns.querySelectorAll('.home-rail-body > [data-home-bio] ~ :not(script), .home-footer')];
    if (window.matchMedia('(max-width: 55.999em)').matches) targets.push(...columns.querySelectorAll('.home-stage'));
    if (!targets.length) return;

    const keyframes: Keyframe[] = [];
    let duration = 0;
    for (; duration < textEnd || Math.abs(to - at(duration)) > 0.25; duration += 8) {
      keyframes.push({ translate: `0 ${at(duration) - open}px` });
    }
    keyframes.push({ translate: `0 ${to - open}px` });
    stage.style.height = `${open}px`;
    shifts = targets.map((target) => target.animate(keyframes, { duration, fill: 'both' }));
  };

  const isExpanded = () => root.dataset.expanded === 'true';
  type Pane = { element: HTMLElement; split: Array<{ node: Text; parts: ChildNode[] }>; lines: HTMLElement[][]; alpha: number[]; toggleAlpha?: number };
  const panes: Pane[] = [summary, full].map((element) => ({ element, split: [], lines: [], alpha: [] }));
  const icon = (pane: HTMLElement) => toggle(pane)?.querySelector<SVGElement>('svg') ?? null;
  const faded = () => [icon(summary), icon(full), ...panes.flatMap((pane) => pane.lines.flat())].filter((element): element is HTMLElement | SVGElement => Boolean(element));

  const unsplitPane = (pane: Pane) => {
    if (!pane.split.length) pane.lines.flat().forEach((part) => part.style.removeProperty('opacity'));
    pane.split.forEach(({ node, parts }) => {
      parts[0].replaceWith(node);
      parts.slice(1).forEach((part) => part.remove());
    });
    pane.split = [];
    pane.lines = [];
  };

  const unsplit = () => panes.forEach(unsplitPane);

  const splitPane = (pane: Pane) => {
    const before = pane.element.getBoundingClientRect().height;
    const nodes: Text[] = [];
    const breaks = new Set<number>();
    pane.element.querySelectorAll('[data-bio-text]').forEach((text) => {
      const walker = document.createTreeWalker(text, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeName === 'BR') breaks.add(nodes.length);
        if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) nodes.push(node as Text);
      }
    });
    const range = document.createRange();
    const tops: Array<number | null> = [];
    const measure = (node: Text, start: number, end: number) => {
      range.setStart(node, start);
      range.setEnd(node, end);
      const rects = range.getClientRects();
      if (rects.length > 1 && end - start > 1) {
        const mid = Math.floor((start + end) / 2);
        measure(node, start, mid);
        measure(node, mid, end);
        return;
      }
      const rect = rects[0];
      for (let i = start; i < end; i++) {
        tops.push(rect && rect.width > 0 && node.data[i].trim() ? rect.top : null);
      }
    };
    nodes.forEach((node) => measure(node, 0, node.length));
    const indexes = bioLineIndexes(tops);
    let cursor = 0;
    let lastLine: number | undefined;
    let lastBlock: Element | null = null;
    nodes.forEach((node, index) => {
      const data = node.data;
      if (!data) return;
      const block = node.parentElement?.closest('p, div, [data-bio-text]') ?? null;
      if (block !== lastBlock || breaks.has(index)) lastLine = undefined;
      lastBlock = block;
      const parts: ChildNode[] = [];
      let start = 0;
      for (let i = 1; i <= data.length; i += 1) {
        if (i < data.length && indexes[cursor + i] === indexes[cursor + start]) continue;
        const chunk = data.slice(start, i);
        const core = chunk.trim();
        if (!core) parts.push(document.createTextNode(chunk));
        else {
          const lead = chunk.length - chunk.trimStart().length;
          const line = indexes[cursor + start];
          if (lastLine !== undefined && line !== lastLine) parts.push(document.createElement('br'));
          lastLine = line;
          const part = document.createElement('span');
          part.className = 'home-bio__line';
          part.textContent = core;
          if (lead) parts.push(document.createTextNode(chunk.slice(0, lead)));
          parts.push(part);
          if (lead + core.length < chunk.length) parts.push(document.createTextNode(chunk.slice(lead + core.length)));
          (pane.lines[indexes[cursor + start]] ??= []).push(part);
        }
        start = i;
      }
      node.replaceWith(...parts);
      pane.split.push({ node, parts });
      cursor += data.length;
    });
    pane.lines = pane.lines.filter(Boolean);
    if (Math.abs(pane.element.getBoundingClientRect().height - before) > 0.5) {
      unsplitPane(pane);
      pane.lines = [[...pane.element.querySelectorAll<HTMLElement>('[data-bio-text]')]];
    }
  };

  const splitLines = () => {
    unsplit();
    panes.forEach(splitPane);
  };

  type Base = { lines: number[]; toggle: number };
  const paint = (ms: number, expanded: boolean, base: Base[], reduced: boolean) => {
    const set = (element: HTMLElement | SVGElement | null, alpha: number) => {
      if (!element) return;
      element.style.opacity = String(alpha);
    };
    panes.forEach((pane, p) => {
      const incoming = (p === 1) === expanded;
      const target = incoming ? 1 : 0;
      const role = incoming ? 'in' : 'out';
      const count = Math.max(1, pane.lines.length);
      const outCount = Math.max(1, panes[expanded ? 0 : 1].lines.length);
      const wave = (index: number) => (role === 'out' && !expanded ? count - 1 - index : index);
      const step = (index: number, from: number) => {
        const envelope = bioLineEnvelope(ms, reduced ? 0 : wave(index), reduced ? 1 : count, role, reduced ? 1 : outCount);
        return bioLineAlpha(from, target, envelope);
      };
      pane.alpha = pane.lines.map((line, index) => {
        const alpha = step(index, base[p].lines[index] ?? base[p].toggle);
        line.forEach((part) => set(part, alpha));
        return alpha;
      });
      pane.toggleAlpha = step(count - 1, base[p].toggle);
      set(icon(pane.element), pane.toggleAlpha);
    });
  };

  const settle = () => {
    cancelAnimationFrame(frame);
    clearShifts();
    frame = 0;
    delete root.dataset.animating;
    stage.style.height = '';
    stage.style.removeProperty('--bio-mask-fade');
    faded().forEach((element) => {
      element.style.opacity = '';
    });
    unsplit();
    panes.forEach((pane) => {
      pane.alpha = [];
      pane.toggleAlpha = undefined;
    });
  };

  const setExpanded = (expanded: boolean, animate: boolean) => {
    if (expanded === isExpanded()) return;
    const from = frame ? height : (expanded ? summary : full).getBoundingClientRect().height;
    const refocus = document.activeElement instanceof HTMLElement
      && document.activeElement.matches('[data-bio-toggle]:focus-visible')
      && root.contains(document.activeElement);

    const base: Base[] = panes.map((pane, p) => {
      const settled = (p === 1) === expanded ? 0 : 1;
      return frame ? { lines: pane.alpha.slice(), toggle: pane.toggleAlpha ?? settled } : { lines: [], toggle: settled };
    });
    cancelAnimationFrame(frame);
    clearShifts();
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
      const outCount = Math.max(1, panes[expanded ? 0 : 1].lines.length);
      const inCount = Math.max(1, panes[expanded ? 1 : 0].lines.length);
      const textEnd = reduced ? BIO_REVEAL_DURATION : bioRevealEnd(outCount, inCount);
      const progress = (ms: number) => expanded
        ? bioExpandProgress(ms / BIO_REVEAL_DURATION)
        : bioCollapseProgress(ms, outCount, inCount);
      const at = (ms: number) => from + (to - from) * progress(ms);
      if (!reduced) shiftContent(open, to, textEnd, at);
      let textDone = false;
      const start = performance.now();
      const step = (now: number) => {
        const ms = Number(shifts[0]?.currentTime ?? now - start);
        height = at(ms);
        if (reduced) {
          height = to;
          stage.style.height = '';
          delete root.dataset.animating;
        } else {
          if (shifts.length) stage.style.setProperty('--bio-clip', `${open - height}px`);
          else stage.style.height = `${height}px`;
          stage.style.setProperty('--bio-mask-fade', `${bioMaskFade(expanded ? ms / BIO_REVEAL_DURATION : progress(ms)).toFixed(2)}px`);
        }
        if (!textDone) {
          paint(ms, expanded, base, reduced);
          textDone = ms >= textEnd;
        }
        const moving = shifts[0]?.currentTime != null ? shifts[0].playState !== 'finished' : Math.abs(to - height) > 0.25;
        if (!textDone || moving) frame = requestAnimationFrame(step);
        else settle();
      };
      step(start);
    } else {
      settle();
    }

    if (refocus) toggle(expanded ? full : summary)?.focus({ preventScroll: true });
  };

  const open = (source: 'toggle' | 'link', animate: boolean) => {
    if (isExpanded()) return;
    setExpanded(true, animate);
    trackEvent('home-bio-open', { source });
  };

  const openFromHash = (animate: boolean) => {
    if (root.id && window.location.hash === `#${root.id}`) open('link', animate);
  };

  summary.inert = isExpanded();
  full.inert = !isExpanded();

  const nudgeTarget = toggle(summary);
  let nudgeTimer = 0;
  const stopNudge = () => {
    window.clearTimeout(nudgeTimer);
    nudgeTimer = 0;
    nudgeTarget?.removeAttribute('data-nudge');
  };
  const scheduleNudge = () => {
    nudgeTimer = window.setTimeout(() => {
      const idle = !isExpanded() && !document.hidden && !root.dataset.animating
        && !nudgeTarget?.matches(':hover, :focus-visible');
      if (idle) nudgeTarget?.setAttribute('data-nudge', '');
      scheduleNudge();
    }, NUDGE_MIN_MS + Math.random() * NUDGE_SPREAD_MS);
  };
  if (nudgeTarget && claimNudge()) {
    scope.listen(nudgeTarget, 'animationend', () => nudgeTarget.removeAttribute('data-nudge'));
    scheduleNudge();
  }

  scope.listen(root, 'click', (event) => {
    if (!(event.target instanceof Element && event.target.closest('[data-bio-toggle]'))) return;
    stopNudge();
    if (isExpanded()) setExpanded(false, true);
    else open('toggle', true);
  });
  scope.listen(window, 'resize', () => {
    if (frame) settle();
  });
  scope.listen(window, 'hashchange', () => openFromHash(true));
  openFromHash(false);

  return () => {
    stopNudge();
    settle();
    scope.destroy();
  };
}

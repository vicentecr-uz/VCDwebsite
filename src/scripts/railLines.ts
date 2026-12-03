export const RAIL_TEXT = ['date', 'description'].map((part) => `[data-site-rail-body] .project-rail__${part}`)
  .concat('[data-site-rail-body] .project-rail__detail dt', '[data-site-rail-body] .project-rail__detail dd', '[data-site-rail-body] .project-rail__outline .site-outline__link').join(', ');

export const RAIL_STAGGER_KEY = 'vcd:rail-stagger';
let staggerMs = 35;
if (import.meta.env?.DEV) {
  try { const saved = localStorage.getItem(RAIL_STAGGER_KEY); if (saved !== null && Number(saved) >= 0 && Number(saved) <= 120) staggerMs = Number(saved); } catch { /* storage blocked: keep the default */ }
}
export const setRailStagger = (ms: number) => { staggerMs = ms; };
export const RAIL_DURATION_KEY = 'vcd:rail-duration';
let durationMs = 400;
if (import.meta.env?.DEV) {
  try { const saved = localStorage.getItem(RAIL_DURATION_KEY); if (saved !== null && Number(saved) >= 100 && Number(saved) <= 1200) durationMs = Number(saved); } catch { /* storage blocked: keep the default */ }
}
export const setRailDuration = (ms: number) => { durationMs = ms; };
let running: (() => void) | undefined;

const ROW_TOLERANCE_PX = 3;
const BLUR_PX = 4;
const RISE = '0 8px';
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const RULE = '[data-site-rail-body] .project-rail__rule';

type Split = { node: Text; parts: Node[] };
type Line = { top: number; bottom: number; visible: boolean };

const clip = (scroller: Element | null) => {
  if (!scroller) return undefined;
  const box = scroller.getBoundingClientRect();
  const size = parseFloat(getComputedStyle(scroller).scrollPaddingBlockStart) || 0;
  const { scrollTop, clientHeight, scrollHeight } = scroller as HTMLElement;
  return [box.top + (scrollTop > 0 ? size : 0), box.bottom - (scrollTop + clientHeight < scrollHeight - 1 ? size : 0)] as const;
};

export function playRailLines(offset = 0): () => void {
  running?.();
  const splits: Split[] = [];
  const animations: Animation[] = [];
  const range = document.createRange();

  const promoted: HTMLElement[] = [];
  const restore = () => {
    promoted.splice(0).forEach((element) => { element.style.willChange = ''; if (!element.getAttribute('style')) element.removeAttribute('style'); });
    for (const { node, parts } of splits.splice(0).reverse()) {
      if (!parts[0]?.parentNode) continue;
      parts[0].parentNode.insertBefore(node, parts[0]);
      parts.forEach((part) => part.parentNode?.removeChild(part));
    }
    window.removeEventListener('resize', cancel);
  };
  const cancel = () => { animations.splice(0).forEach((animation) => animation.cancel()); restore(); };

  const splitItem = (item: HTMLElement) => {
    const bounds = clip(item.closest('.project-rail__scroll'));
    const height = item.getBoundingClientRect().height;
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeValue?.trim()) nodes.push(node as Text);
    const lines: Line[] = [];
    const measured = nodes.map((node) => {
      const data = node.data;
      return data.split('').map((char, index) => {
        if (!char.trim()) return -1;
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        if (!rect || !rect.height) return -1;
        const middle = (rect.top + rect.bottom) / 2;
        let line = lines.findIndex((entry) => middle >= entry.top && middle <= entry.bottom);
        if (line < 0) line = lines.push({ top: rect.top, bottom: rect.bottom, visible: false }) - 1;
        const entry = lines[line];
        entry.top = Math.min(entry.top, rect.top);
        entry.bottom = Math.max(entry.bottom, rect.bottom);
        return line;
      });
    });
    for (const line of lines) line.visible = !bounds || (line.bottom > bounds[0] && line.top < bounds[1]);
    const made: Split[] = [];
    const fragments: Array<[number, HTMLElement]> = [];

    nodes.forEach((node, n) => {
      const data = node.data;
      const of = measured[n];
      const parts: Node[] = [];
      let cursor = 0;
      for (let start = 0; start < data.length;) {
        const line = of[start];
        if (line < 0 || !lines[line].visible) { start++; continue; }
        let end = start + 1;
        for (let next = end; next < data.length; next++) {
          if (of[next] === line) end = next + 1;
          else if (of[next] >= 0 || data[next].trim()) break;
        }
        if (start > cursor) parts.push(document.createTextNode(data.slice(cursor, start)));
        const fragment = document.createElement('span');
        fragment.className = 'site-rail-line';
        fragment.textContent = data.slice(start, end);
        parts.push(fragment);
        fragments.push([lines[line].top, fragment]);
        cursor = start = end;
      }
      if (!parts.length) return;
      if (cursor < data.length) parts.push(document.createTextNode(data.slice(cursor)));
      node.replaceWith(...parts);
      made.push({ node, parts });
    });
    if (!made.length) return [];
    // A fragment that shifts the wrapping would change layout: keep the original text.
    if (Math.abs(item.getBoundingClientRect().height - height) > 0.5) {
      for (const { node, parts } of made.reverse()) { parts[0].parentNode?.insertBefore(node, parts[0]); parts.forEach((part) => part.parentNode?.removeChild(part)); }
      return [];
    }
    splits.push(...made);
    return fragments;
  };

  type Unit = { top: number; element: HTMLElement; keyframes: Keyframe[] };
  type Edge = { element: Element; pseudo: '::before' | '::after'; keyframes: Keyframe[]; unit: Unit };
  const units: Unit[] = [];
  const edges: Edge[] = [];
  const lined = new Set<Element>();
  const fade = [{ opacity: 0, filter: `blur(${BLUR_PX}px)`, translate: RISE }, { opacity: 1, filter: 'blur(0px)', translate: '0 0' }];

  for (const item of document.querySelectorAll<HTMLElement>(`${RAIL_TEXT}, ${RULE}`)) {
    if (!item.getClientRects().length) continue;
    if (item.matches(RULE)) {
      const bounds = clip(item.closest('.project-rail__scroll'));
      const { top, bottom } = item.getBoundingClientRect();
      if (bounds && (top < bounds[0] || bottom > bounds[1])) continue;
      item.style.willChange = 'opacity, translate';
      promoted.push(item);
      units.push({ top, element: item, keyframes: [{ opacity: 0, translate: RISE }, { opacity: 1, translate: '0 0' }] });
      continue;
    }
    const made = splitItem(item).map(([top, element]) => ({ top, element, keyframes: fade }));
    if (!made.length) continue;
    units.push(...made);
    const row = item.matches('.project-rail__detail dd') ? item.closest('.project-rail__detail') : null;
    const list = item.matches('.project-rail__outline .site-outline__link') ? item.closest('.project-rail__outline > .site-outline__list') : null;
    if (row) edges.push({ element: row, pseudo: '::after', keyframes: [{ opacity: 0, translate: RISE }, { opacity: 1, translate: '0 0' }], unit: made.reduce((a, b) => (b.top > a.top ? b : a)) });
    else if (list && !lined.has(list)) { lined.add(list); edges.push({ element: list, pseudo: '::before', keyframes: [{ opacity: 0 }, { opacity: 1 }], unit: made[0] }); }
  }

  const rowStarts: number[] = [];
  for (const top of units.map((unit) => unit.top).sort((a, b) => a - b)) {
    if (rowStarts.length === 0 || top - rowStarts[rowStarts.length - 1] > ROW_TOLERANCE_PX) rowStarts.push(top);
  }
  const timing = (unit: Unit) => ({
    duration: durationMs,
    delay: offset + (rowStarts.findLastIndex((start) => start <= unit.top)) * staggerMs,
    easing: EASING,
    fill: 'backwards' as const,
  });
  for (const { element, pseudo, keyframes, unit } of edges) {
    try { animations.push(element.animate(keyframes, { ...timing(unit), pseudoElement: pseudo })); } catch { /* unsupported: the hairline just shows */ }
  }
  for (const unit of units) animations.push(unit.element.animate(unit.keyframes, timing(unit)));

  if (!animations.length) return restore;
  running = cancel;
  window.addEventListener('resize', cancel, { once: true });
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(restore);
  return cancel;
}

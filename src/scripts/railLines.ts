export const RAIL_TEXT = ['date', 'description'].map((part) => `[data-site-rail-body] .project-rail__${part}`)
  .concat('[data-site-rail-body] .project-rail__detail dt', '[data-site-rail-body] .project-rail__detail dd', '[data-site-rail-body] .project-rail__outline .site-heading', '[data-site-rail-body] .project-rail__outline .site-outline__link').join(', ');

const STAGGER_MS = 50;
const STAGGER_LIMIT = 11;
const DURATION_MS = 260;
const BLUR_PX = 4;

type Split = { node: Text; parts: Node[] };
type Line = { top: number; bottom: number; visible: boolean };

const clip = (scroller: Element | null) => {
  if (!scroller) return undefined;
  const box = scroller.getBoundingClientRect();
  const size = parseFloat(getComputedStyle(scroller).scrollPaddingBlockStart) || 0;
  const { scrollTop, clientHeight, scrollHeight } = scroller as HTMLElement;
  return [box.top + (scrollTop > 0 ? size : 0), box.bottom - (scrollTop + clientHeight < scrollHeight - 1 ? size : 0)] as const;
};

// Splits each visible, fully unclipped visual line of the rail text into inline-block fragments
// (opacity + blur), staggered top to bottom. Original text nodes are restored when done or cancelled.
// Safari ignores filter on plain inline boxes, so fragments are inline-block with nowrap: layout-
// preserving because each holds exactly one already-wrapped line. Returns a cancel that restores all text.
export function playRailLines(): () => void {
  const splits: Split[] = [];
  const animations: Animation[] = [];
  const range = document.createRange();
  let order = 0;

  const restore = () => {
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
      return Array.from(data, (char, index) => {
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
    for (const line of lines) line.visible = !bounds || (line.top >= bounds[0] && line.bottom <= bounds[1]);
    const rank = new Map([...lines.keys()].sort((a, b) => lines[a].top - lines[b].top).map((line, index) => [line, index]));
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
        fragments.push([rank.get(line)!, fragment]);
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

  for (const item of document.querySelectorAll<HTMLElement>(RAIL_TEXT)) {
    if (!item.getClientRects().length) continue;
    const fragments = splitItem(item);
    const base = order;
    for (const [rank, fragment] of fragments) {
      const delay = Math.min(base + rank, STAGGER_LIMIT) * STAGGER_MS;
      animations.push(fragment.animate(
        [{ opacity: 0, filter: `blur(${BLUR_PX}px)` }, { opacity: 1, filter: 'blur(0px)' }],
        { duration: DURATION_MS, delay, easing: 'cubic-bezier(0, 0, 0.2, 1)', fill: 'backwards' },
      ));
    }
    order += new Set(fragments.map(([rank]) => rank)).size;
  }

  if (!animations.length) return restore;
  window.addEventListener('resize', cancel, { once: true });
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(restore);
  return cancel;
}

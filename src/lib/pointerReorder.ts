import type { createPageScope } from './pageLifecycle';

export const DRAG_SLOP = 6;
export const DRAG_HOLD_MS = 250;
const CLICK_GUARD_MS = 50;

interface Point { x: number; y: number }

export const insertionIndex = (centres: Point[], point: Point, rowHalfHeight: number) => {
  for (let index = 0; index < centres.length; index += 1) {
    const centre = centres[index];
    if (point.y < centre.y - rowHalfHeight) return index;
    if (point.y <= centre.y + rowHalfHeight && point.x < centre.x) return index;
  }
  return centres.length;
};

interface Zone { element: HTMLElement; destination: string; ordered?: boolean }

interface PointerReorder {
  scope: ReturnType<typeof createPageScope>;
  zones: Zone[];
  itemSelector: string;
  idOf: (item: HTMLElement) => string | null;
  onDrop: (id: string, destination: string, beforeId: string | null) => void;
}

interface Press { item: HTMLElement; pointerId: number; x: number; y: number; started: boolean; hold: number }

const centreOf = (el: HTMLElement) => {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
};

export const bindPointerReorder = ({ scope, zones, itemSelector, idOf, onDrop }: PointerReorder) => {
  let press: Press | null = null;

  const itemsOf = (zone: Zone) => [...zone.element.querySelectorAll<HTMLElement>(itemSelector)];
  const clearMarks = () => zones.forEach((zone) => {
    zone.element.classList.remove('is-drop-target');
    itemsOf(zone).forEach((el) => el.classList.remove('is-drop-before', 'is-drop-after'));
  });

  const resolve = (item: HTMLElement, x: number, y: number) => {
    const zone = zones.find(({ element }) => {
      const rect = element.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    });
    if (!zone) return null;
    const all = itemsOf(zone);
    const siblings = all.filter((el) => el !== item);
    const index = zone.ordered ? insertionIndex(siblings.map(centreOf), { x, y }, item.getBoundingClientRect().height / 2) : siblings.length;
    return { zone, siblings, index, unchanged: all.includes(item) && (!zone.ordered || index === all.indexOf(item)) };
  };

  const finish = (drop: PointerEvent | null) => {
    const current = press;
    if (!current) return;
    press = null;
    window.clearTimeout(current.hold);
    const { item, pointerId, started } = current;
    if (item.hasPointerCapture?.(pointerId)) item.releasePointerCapture(pointerId);
    item.classList.remove('is-dragging');
    item.style.translate = '';
    clearMarks();
    if (!started) return;
    const swallow = (click: Event) => { click.preventDefault(); click.stopPropagation(); };
    window.addEventListener('click', swallow, { capture: true });
    window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), CLICK_GUARD_MS);
    const target = drop && resolve(item, drop.clientX, drop.clientY);
    const id = idOf(item);
    if (!target || target.unchanged || !id) return;
    const before = target.siblings[target.index];
    onDrop(id, target.zone.destination, before ? idOf(before) : null);
  };

  const start = () => {
    if (!press || press.started) return;
    press.started = true;
    press.item.classList.add('is-dragging');
    try {
      press.item.setPointerCapture(press.pointerId);
    } catch {
    }
  };

  zones.forEach(({ element }) => {
    scope.listen(element, 'pointerdown', (event) => {
      const item = (event.target as HTMLElement | null)?.closest<HTMLElement>(itemSelector);
      if (!item || !element.contains(item) || !event.isPrimary || event.button !== 0 || press) return;
      press = { item, pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false, hold: scope.timeout(start, DRAG_HOLD_MS) };
    });
  });
  scope.listen(window, 'pointermove', (event) => {
    if (!press || press.pointerId !== event.pointerId) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.started && Math.hypot(dx, dy) >= DRAG_SLOP) start();
    if (!press.started) return;
    press.item.style.translate = `${dx}px ${dy}px`;
    clearMarks();
    const target = resolve(press.item, event.clientX, event.clientY);
    if (!target) return;
    target.zone.element.classList.add('is-drop-target');
    if (!target.zone.ordered) return;
    const next = target.siblings[target.index];
    if (next) next.classList.add('is-drop-before');
    else target.siblings.at(-1)?.classList.add('is-drop-after');
  });
  scope.listen(window, 'pointerup', (event) => { if (press?.pointerId === event.pointerId) finish(event); });
  scope.listen(window, 'pointercancel', (event) => { if (press?.pointerId === event.pointerId) finish(null); });
  scope.listen(document, 'keydown', (event) => { if (event.key === 'Escape' && press?.started) finish(null); });
  scope.add(() => finish(null));
};

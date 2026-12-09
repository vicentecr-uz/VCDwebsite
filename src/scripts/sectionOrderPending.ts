import { captureSectionOrder, getSectionRootsInDomOrder } from './devSectionPaths';
import { getDevSectionOutline, syncDevSectionOutlineSidebar } from './devSectionOutlineSync';

const ordersMatch = (left: number[], right: number[]) => JSON.stringify(left) === JSON.stringify(right);

export function syncSectionOrderPending(
  baselines: Map<string, number[]>,
  pendingRoots: Map<string, HTMLElement>,
  key: string,
  zone: HTMLElement | null,
  restoreDomOrder: (order: number[], zone: HTMLElement) => void,
  moved?: HTMLElement,
) {
  if (!zone || !key) return;

  const baseline = baselines.get(key) ?? captureSectionOrder(zone);
  baselines.set(key, baseline);
  const current = captureSectionOrder(zone);
  const pendingId = `section-order:${key}`;

  syncDevSectionOutlineSidebar();

  if (ordersMatch(baseline, current)) {
    pendingRoots.delete(key);
    zone.classList.remove('is-section-order-dirty');
    window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id: pendingId } }));
    return baseline;
  }

  const roots = getSectionRootsInDomOrder(zone);
  const preferred = moved ?? pendingRoots.get(key);
  const index = preferred ? roots.indexOf(preferred) : -1;
  const root = index >= 0 && current[index] !== baseline[index]
    ? roots[index]
    : roots.find((_, position) => current[position] !== baseline[position]);
  if (root) pendingRoots.set(key, root);
  zone.classList.add('is-section-order-dirty');
  window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
    detail: {
      id: pendingId,
      kind: 'section-order',
      root,
      payload: {
        document: key,
        order: current,
        outline: getDevSectionOutline().map((entry) => ({ ...entry })),
      },
      revert: () => {
        restoreDomOrder(structuredClone(baseline), zone);
        zone.classList.remove('is-section-order-dirty');
        syncDevSectionOutlineSidebar();
      },
    },
  }));
  return baseline;
}

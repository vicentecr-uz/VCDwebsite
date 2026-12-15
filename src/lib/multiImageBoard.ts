import type { ImageViewport } from './responsiveImage';

export type BoardZone = 'visible' | 'parking';
export type BoardSpot = { zone: BoardZone; index: number };
export type BoardKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
type Box = { left: number; top: number; right: number; bottom: number };

export const isBoardKey = (key: string): key is BoardKey => (
  key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown'
);

export const BOARD_GAP_SHARE: Record<ImageViewport, number> = { desktop: 0.02, tablet: 0.025, mobile: 0.042 };

export const insertIndexAtPoint = (boxes: Box[], x: number, y: number) => boxes
  .filter((box) => y > box.bottom || (y >= box.top && x > (box.left + box.right) / 2))
  .length;

export const parkingIndex = (order: string[], parked: string[], id: string) => {
  const rank = order.indexOf(id);
  return parked.filter((entry) => entry !== id && order.indexOf(entry) < rank).length;
};

export function boardStep(
  at: BoardSpot,
  key: BoardKey,
  { visibleCount, rowLength, parkIndex }: { visibleCount: number; rowLength: number; parkIndex: number },
): BoardSpot | null {
  if (at.zone === 'parking') return key === 'ArrowUp' ? { zone: 'visible', index: visibleCount } : null;
  const row = Math.floor(at.index / rowLength);
  const lastRow = Math.floor((visibleCount - 1) / rowLength);
  if (key === 'ArrowLeft') return at.index > 0 ? { zone: 'visible', index: at.index - 1 } : null;
  if (key === 'ArrowRight') return at.index < visibleCount - 1 ? { zone: 'visible', index: at.index + 1 } : null;
  if (key === 'ArrowUp') return row > 0 ? { zone: 'visible', index: at.index - rowLength } : null;
  return row < lastRow
    ? { zone: 'visible', index: Math.min(at.index + rowLength, visibleCount - 1) }
    : { zone: 'parking', index: parkIndex };
}

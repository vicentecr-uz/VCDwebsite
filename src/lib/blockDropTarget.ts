export type Box = { left: number; top: number; right: number; bottom: number };
export type DropBlock = { id: string; container: string | null; rect: Box; kind?: 'row' | 'fixed' };
export type DropColumn = { id: string; owner: string; rect: Box };
export type BlockDrop =
  | { kind: 'beside'; id: string; target: string; side: 'left' | 'right' }
  | { kind: 'move'; id: string; to: string | null; index: number };

const SIDE_INTENT_PX = 24;
const PAGE_REACH_PX = 96;

export const sideBand = (rect: Box) => Math.min(72, Math.max(24, (rect.right - rect.left) * 0.2));
const within = (rect: Box, x: number, y: number) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
const middle = (rect: Box) => (rect.top + rect.bottom) / 2;
const distance = (rect: Box, x: number) => Math.max(rect.left - x, x - rect.right, 0);

export function resolveBlockDrop(input: {
  x: number;
  y: number;
  grabX: number;
  dragId: string;
  blocks: DropBlock[];
  columns: DropColumn[];
  page: Box;
}): BlockDrop | null {
  const { x, y, grabX, dragId, blocks, columns, page } = input;
  const reach = { left: page.left - PAGE_REACH_PX, right: page.right + PAGE_REACH_PX, top: page.top, bottom: page.bottom };
  const dragged = blocks.find((block) => block.id === dragId);
  if (!dragged || dragged.kind || !within(reach, x, y)) return null;
  const others = blocks.filter((block) => block.id !== dragId);
  const inside = (container: string | null) => others.filter((block) => block.container === container);
  const row = inside(null).find((block) => y >= block.rect.top && y <= block.rect.bottom);
  const over = columns.find((entry) => within(entry.rect, x, y));
  const nearest = over ?? (row?.kind === 'row'
    ? columns.filter((entry) => entry.owner === row.id).sort((a, b) => distance(a.rect, x) - distance(b.rect, x))[0]
    : undefined);
  const anchor = nearest
    ? { rect: nearest.rect, target: inside(nearest.id)[0]?.id }
    : row && !row.kind ? { rect: row.rect, target: row.id } : undefined;
  if (anchor?.target) {
    const band = sideBand(anchor.rect);
    const left = x <= anchor.rect.left + band && (grabX - x >= SIDE_INTENT_PX || grabX > anchor.rect.left + band);
    const right = x >= anchor.rect.right - band;
    if (left || right) return { kind: 'beside', id: dragId, target: anchor.target, side: left ? 'left' : 'right' };
  }
  const to = over ? over.id : null;
  if (to === dragged.container) return null;
  if (!over && row?.id === columns.find((entry) => entry.id === dragged.container)?.owner) return null;
  return { kind: 'move', id: dragId, to, index: inside(to).filter((block) => middle(block.rect) < y).length };
}

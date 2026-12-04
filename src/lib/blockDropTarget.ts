type Box = { left: number; top: number; right: number; bottom: number };
export type DropBlock = { id: string; container: string | null; rect: Box; kind?: 'row' | 'fixed' };
export type DropColumn = { id: string; owner: string; rect: Box };
export type BlockDrop =
  | { kind: 'beside'; id: string; target: string; side: 'left' | 'right'; rect: Box }
  | { kind: 'move'; id: string; to: string | null; index: number; rect: Box };

const SIDE_INTENT_PX = 24;
const LINE_PX = 4;
const PAGE_REACH_PX = 96;

const sideBand = (rect: Box) => Math.min(72, Math.max(24, (rect.right - rect.left) * 0.2));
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
    if (left || right) {
      const edge = left ? anchor.rect.left - LINE_PX * 2 : anchor.rect.right + LINE_PX;
      return {
        kind: 'beside', id: dragId, target: anchor.target, side: left ? 'left' : 'right',
        rect: { left: edge, right: edge + LINE_PX, top: anchor.rect.top, bottom: anchor.rect.bottom },
      };
    }
  }
  const to = over ? over.id : null;
  if (to === dragged.container) return null;
  if (!over && row?.id === columns.find((entry) => entry.id === dragged.container)?.owner) return null;
  const siblings = inside(to);
  const index = siblings.filter((block) => middle(block.rect) < y).length;
  const bounds = over?.rect ?? page;
  const edge = index < siblings.length
    ? siblings[index].rect.top - LINE_PX * 2
    : (siblings.at(-1)?.rect.bottom ?? bounds.top) + LINE_PX;
  return { kind: 'move', id: dragId, to, index, rect: { left: bounds.left, right: bounds.right, top: edge, bottom: edge + LINE_PX } };
}

export const BLOCK_DOCUMENT_INFIX = ':block:';
export const MAX_COLUMNS = 4;

export const COLUMN_CHILD_TYPES = [
  'bodyText', 'sectionTitle', 'image', 'video', 'imageGrid', 'imageCarousel',
  'quote', 'divider', 'codeBlock', 'placeholder', 'award',
];

export const isContainerId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

export function validateBlockIds(sections, file) {
  if (!sections.some((section) => section?.type === 'columns')) return;
  const seen = new Set();
  const ids = sections.flatMap((block) => [block, ...columnsOf(block).flatMap((column) => [column, ...column.blocks])]).map((entry) => entry.id).filter(Boolean);
  const repeated = ids.find((id) => seen.size === seen.add(id).size);
  if (repeated) throw new Error(`${file}: sections: the id "${repeated}" is used more than once`);
}

export const isBlockDocumentKey = (documentKey) => typeof documentKey === 'string' && documentKey.includes(BLOCK_DOCUMENT_INFIX);

export const blockDocumentKey = (rootKey, containerId) => `${rootKey}${BLOCK_DOCUMENT_INFIX}${containerId}`;

export const parseBlockDocumentKey = (documentKey) => {
  const at = documentKey.indexOf(BLOCK_DOCUMENT_INFIX);
  return { rootKey: documentKey.slice(0, at), containerId: documentKey.slice(at + BLOCK_DOCUMENT_INFIX.length) };
};

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const columnsOf = (block) => (isObject(block) && block.type === 'columns' && Array.isArray(block.columns) ? block.columns.filter(isObject) : []);
const rootBlocks = (data) => {
  if (!Array.isArray(data?.sections)) throw new Error('The sections list no longer exists.');
  return data.sections;
};

export const newBlockId = (prefix) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

function findColumn(data, containerId) {
  const matches = rootBlocks(data).flatMap(columnsOf).filter((column) => column.id === containerId);
  if (matches.length !== 1 || !Array.isArray(matches[0].blocks)) throw new Error('That column no longer exists.');
  return matches[0];
}

export function findContainer(data, containerId) {
  if (containerId == null || containerId === '') return rootBlocks(data);
  return findColumn(data, containerId).blocks;
}

export function locateBlock(data, blockId) {
  if (typeof blockId !== 'string' || !blockId) throw new Error('Invalid block ID.');
  const found = [];
  rootBlocks(data).forEach((block, index) => {
    if (block?.id === blockId) found.push({ blocks: data.sections, containerId: null, index, block });
    columnsOf(block).forEach((column) => (Array.isArray(column.blocks) ? column.blocks : []).forEach((child, childIndex) => {
      if (child?.id === blockId) found.push({ blocks: column.blocks, containerId: column.id, index: childIndex, block: child, owner: block });
    }));
  });
  if (found.length === 0) throw new Error('The moved block was deleted.');
  if (found.length > 1) throw new Error('This block ID is duplicated.');
  return found[0];
}

export const containerView = (data, containerId) => {
  const column = findColumn(data, containerId);
  return { sections: column.blocks, trailingSpacing: column.trailingSpacing ?? 'none' };
};

export function applyContainerView(data, containerId, view) {
  const column = findColumn(data, containerId);
  column.blocks = view.sections;
  if (view.trailingSpacing !== undefined && view.trailingSpacing !== (column.trailingSpacing ?? 'none')) column.trailingSpacing = view.trailingSpacing;
  return data;
}

export const columnPlacementError = (block) => (COLUMN_CHILD_TYPES.includes(block?.type) && block.intro !== true
  ? '' : 'That block cannot go in a column.');

export function normalizeColumns(data) {
  const sections = rootBlocks(data);
  for (let index = sections.length - 1; index >= 0; index -= 1) {
    const block = sections[index];
    if (block?.type !== 'columns') continue;
    block.columns = columnsOf(block).filter((column) => Array.isArray(column.blocks) && column.blocks.length > 0);
    if (block.columns.length > 1) continue;
    const blocks = block.columns[0]?.blocks ?? [];
    if (blocks[0] && block.spacing !== undefined) blocks[0].spacing = block.spacing;
    sections.splice(index, 1, ...blocks);
  }
}

function takeBlock(data, blockId) {
  const located = locateBlock(data, blockId);
  located.blocks.splice(located.index, 1);
  if (located.blocks !== data.sections && located.index === 0 && located.blocks[0]) located.blocks[0].spacing = 'none';
  return located.block;
}

export function moveBlock(data, { id, to = null, index }) {
  const source = locateBlock(data, id);
  const destination = findContainer(data, to);
  const inColumn = destination !== data.sections;
  const sameContainer = destination === source.blocks;
  if (inColumn && !sameContainer) {
    const error = columnPlacementError(source.block);
    if (error) throw new Error(error);
  }
  const moved = takeBlock(data, id);
  if (!Number.isSafeInteger(index) || index < 0 || index > destination.length) throw new Error('Invalid block position.');
  destination.splice(index, 0, moved);
  if (!sameContainer) moved.spacing = 'group';
  if (inColumn && index === 0) {
    moved.spacing = 'none';
    if (destination[1] && destination[1].spacing === 'none') destination[1].spacing = 'group';
  }
  normalizeColumns(data);
  return data;
}

export function placeBeside(data, { id, target, side }) {
  if (side !== 'left' && side !== 'right') throw new Error('Invalid side.');
  if (id === target) throw new Error('A block cannot sit beside itself.');
  const moved = locateBlock(data, id).block;
  const error = columnPlacementError(moved);
  if (error) throw new Error(error);
  const anchor = locateBlock(data, target);
  if (anchor.owner === undefined && anchor.block.type !== 'columns') {
    const anchorError = columnPlacementError(anchor.block);
    if (anchorError) throw new Error(anchorError);
  }
  takeBlock(data, id);
  const at = locateBlock(data, target);
  const column = { id: newBlockId('column'), blocks: [moved] };
  const group = at.owner ?? (at.block.type === 'columns' ? at.block : undefined);
  if (group) {
    if (columnsOf(group).filter((entry) => entry.blocks?.length).length >= MAX_COLUMNS) throw new Error(`A row holds up to ${MAX_COLUMNS} columns.`);
    const position = at.owner
      ? group.columns.findIndex((entry) => entry.blocks === at.blocks) + (side === 'right' ? 1 : 0)
      : side === 'right' ? group.columns.length : 0;
    group.columns.splice(position, 0, column);
  } else {
    const spacing = at.block.spacing;
    const anchorColumn = { id: newBlockId('column'), blocks: [at.block] };
    const wrapper = {
      type: 'columns',
      id: newBlockId('columns'),
      ...(spacing !== undefined ? { spacing } : {}),
      columns: side === 'left' ? [column, anchorColumn] : [anchorColumn, column],
    };
    at.block.spacing = 'none';
    at.blocks.splice(at.index, 1, wrapper);
  }
  moved.spacing = 'none';
  normalizeColumns(data);
  return data;
}

export function copyBlock(source) {
  const { annotations: _annotations, outlineEntries: _outlineEntries, ...copy } = structuredClone(source);
  copy.id = newBlockId(String(source.type || 'block'));
  if (copy.sectionId !== undefined) copy.sectionId = copy.id;
  if (copy.type === 'columns') copy.columns = columnsOf(source).map((column) => ({ ...column, id: newBlockId('column'), blocks: column.blocks.map(copyBlock) }));
  return copy;
}

export function duplicateBlock(data, { id }) {
  const { blocks, index, block } = locateBlock(data, id);
  blocks.splice(index + 1, 0, copyBlock(block));
  return data;
}

const outlineTarget = (block) => String(block.sectionId || block.id || '').trim();
const entryTarget = (entry) => String(entry?.anchor || entry?.id || '').trim();
const pageTargets = (data) => data.sections.map((block) => (isObject(block) ? outlineTarget(block) : ''));

function syncOutline(data, before) {
  const after = pageTargets(data);
  const left = new Set(before.filter((target) => target && !after.includes(target)));
  const nested = data.sections.flatMap(columnsOf).flatMap((column) => column.blocks);
  data.outline = data.outline.filter((entry) => {
    if (!left.has(entryTarget(entry))) return true;
    const heading = nested.find((block) => outlineTarget(block) === entryTarget(entry));
    if (heading) {
      const { label, ...kept } = entry;
      heading.outlineEntries = [...(heading.outlineEntries ?? []), label === heading.title ? kept : entry];
    }
    return false;
  });
  data.sections.forEach((block, index) => {
    if (!isObject(block) || !Array.isArray(block.outlineEntries)) return;
    const returning = block.outlineEntries.filter((entry) => entryTarget(entry) === after[index]).map((entry) => ({ label: block.title, ...entry }));
    delete block.outlineEntries;
    const next = data.outline.findIndex((entry) => after.indexOf(entryTarget(entry)) > index);
    data.outline.splice(next < 0 ? data.outline.length : next, 0, ...returning);
  });
}

export function applyBlockOps(data, ops) {
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > 20) throw new Error('Invalid block operations.');
  const before = pageTargets(data);
  for (const op of ops) {
    if (!isObject(op)) throw new Error('Invalid block operation.');
    if (op.op === 'move') moveBlock(data, op);
    else if (op.op === 'beside') placeBeside(data, op);
    else if (op.op === 'duplicate') duplicateBlock(data, op);
    else if (op.op === 'delete') takeBlock(data, op.id);
    else if (op.op === 'tidy') normalizeColumns(data);
    else throw new Error('Unsupported block operation.');
  }
  if (Array.isArray(data.outline)) syncOutline(data, before);
  return data;
}

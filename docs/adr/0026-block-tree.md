# 0026. Blocks own ordered children, and a column is a document

Status: Accepted (2026-12-04, renumbered from 0016 on 2026-12-25)

## Context
The editor's north star is Notion-like: anything can be dragged anywhere, including beside something else (`docs/product-vision.md`). Page content was one flat `sections[]` list per document. Every edit tool addresses a block by its position (`["sections", 3, …]`), so nothing could hold children and a move between containers had no way to be expressed or saved.

## Decision
- **A container is a block that owns an ordered list of blocks.** The first one is `columns`: `{ type: 'columns', id, columns: [{ id, blocks: [...] }] }`. Membership lives on the parent, never on the child (`src/lib/blockTree.mjs`, `src/lib/content-schema.ts`).
- **A column is addressed as its own document.** `blockDocumentKey(slug, columnId)` gives `slug:block:<columnId>`; `resolveEditableDocument`, `readDevDocument` and `writeDevDocument` in `scripts/dev-api-plugins.mjs` serve that key as a view whose `sections` are the column's blocks, the same way `slug:rail` works. Every existing writer (text, spacing, order, insert, delete, crop, captions, annotations) therefore edits nested blocks unchanged, and the container is found by id, not by position.
- **A move between containers is an operation on ids.** `POST /api/content-blocks` applies `{ op: 'move', id, to, index }` and `{ op: 'beside', id, target, side }` through `applyBlockOps`. A move writes to disk at drop time, like a media insert; unsaved edits are saved first (`vcd:dev-save-request`).
- **The page re-renders from the server after a move** (`refreshPage` in `src/scripts/devBlockMoves.ts`), through the client router with a `BlockRefresh` instance so no site transition plays. The client never rebuilds nested paths by hand. Undo restores the exact `sections` and `outline` the server returned, and is refused if the page changed since.
- **Each move keeps its own text drafts.** A refresh captures unsaved typing by block id and field path. It consumes drafts for fields on the new page and keeps the rest with that move. If Undo removes a duplicate while the author is typing in it, Redo restores the text as an unsaved edit. The server snapshots stay unchanged.
- **Every block write is checked before it lands.** `/api/content-blocks` validates the whole candidate page against `content-schema.ts`, undo included, and leaves the file untouched when it fails. Column ids share one shape (`isContainerId`), and on a page with columns every id is used once.
- **Duplicating or deleting a row is an operation too** (`changeRow`), so edits pending inside it are saved first instead of outliving it. `duplicateBlock` gives the copy, its columns and their blocks new ids, because a repeated column id would make both rows unaddressable.
- **Rows tidy themselves.** A column left empty is removed and a row left with one column unwraps into its parent, on a move, and after a Save that leaves a column empty (`tidyColumns`, the `tidy` operation). A save into a column never unwraps the row itself, so the other columns stay addressable for the rest of that Save.
- **Placement rules are data.** `COLUMN_CHILD_TYPES` lists what may sit in a column; the schema, the insert writer, the move operations and the drop targets all read it. Rows do not nest and hold at most `MAX_COLUMNS`.
- **Drop zones nest.** Each column is a secondary `[data-dev-project-drop-zone]` inside the page zone, so `queryZone` in `src/scripts/devSectionPaths.ts` scopes every path query to the zone that owns the node.
- **The page previews the landing before the drop.** `previewBeside` and `previewMove` squeeze or shift the real blocks with inline styles and draw the slot the block will take; nothing is reparented until the server answers. While a side placement is previewed the target holds until the pointer leaves it or its slot, because the squeeze itself moves what is under the pointer. On release the block glides into the slot while the move is saved. A previewed landing also collapses the reorder controller's own slot and, when the drag would empty its column, widens the columns that stay (`fillVacatedRow`). Both shift the page under the pointer, so a preview keeps the place it was acquired at (`remembered`) rather than re-resolving from the shifted layout.
- **Where a drag lands is a pure function.** `resolveBlockDrop` in `src/lib/blockDropTarget.ts` turns the pointer and measured rectangles into a move or a side placement; with no result the existing reorder proceeds untouched.

## Consequences
- Blocks in a column are outside the page outline. A heading moved into a column carries its outline entry with it (`outlineEntries`) and brings it back, custom label included, when it returns. A heading that was never listed stays unlisted.
- Moves undo and redo in order (`seedMoveHistory`, `pageHistory.seed`): each one restores the exact snapshot from the server and is refused if the page was saved differently since. Undo steps for other edits do not survive a move, because their handlers point at the replaced page.
- Positional paths remain inside each container. Removing them needs every writer to address blocks by id.
- Only project pages declare `data-dev-block-types`, so side placement is offered there and not on Home or the rail. It is not offered below 40em, where columns stack, or beside a row that is already full.
- Undoing the view layer breaks every nested edit at once; `scripts/test/block-tree.test.mjs` exercises it through the real writers.

## Where
`src/lib/blockTree.mjs`; `src/lib/blockDropTarget.ts`; `src/scripts/devBlockMoves.ts`; `src/components/project/ProjectColumns.astro`; `scripts/dev-api-plugins.mjs` (`blockOpsDevWriter`, document views); `src/lib/persistentPageSwap.ts` (`BlockRefresh`); `scripts/test/block-tree.test.mjs`; `scripts/test/block-drop-target.test.ts`

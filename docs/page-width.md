# Page width — the column caps and everything derived from them

The page has **two** independent column caps, not one: text blocks and media
blocks size separately. This file is the map. **Read it before changing a
width** — several literals have to move together, and one of them cannot be a
variable for a reason CSS won't let us work around.

## Current values

| Knob | Value | What it caps |
| --- | --- | --- |
| `--page-text-max-width` | `37.5em` | Body text, section titles, write-up column |
| `--page-media-max-width` | `50em` | Everything else — images, grids, carousels, video, press ticker, Reddit board, project grid |
| `--page-max-width` | *derived* `max(text, media)` = `50em` | The **outer** column: wrapper gutter, header fill feather, sidebar nav offset |

All three live in one place: the `html { }` block in `src/styles/global.css`.
`--page-max-width` is **derived, never set by hand** — it is what page chrome
reads so the chrome always tracks the true column edge whichever side is wider.
Write-up pages (`WriteupLayout.astro`) opt into a single `37.5em` column by
setting `--page-media-max-width` and `--page-max-width` to
`var(--page-text-max-width)` on `#site-wrapper`.

## To change a width

Edit `--page-text-max-width` and/or `--page-media-max-width` in
`src/styles/global.css`. That is the whole change **unless the *outer* column
moves** (i.e. unless you change whichever of the two is larger) — in which case
see *The derived breakpoint* below, which is the part that bites.

## Which blocks are text

`src/styles/project.css`, just after `.project-block`:

```css
.project-block { margin-inline: 0 auto; max-width: var(--page-media-max-width); }

.project-block--centered,
.project-image-grid,
.project-image-carousel { margin-inline: auto; max-width: var(--page-media-max-width); }

.project-block--text     { max-width: var(--page-text-max-width); }
```

Media is the **default**; text-width blocks opt down via `project-block--text`
(for example `ProjectBodyText.astro`, `ProjectSectionTitle.astro`,
`ProjectQuote.astro`, `ProjectDetails.astro`, `ProjectSignup.astro`, and
`ProjectDivider.astro`). A new text-width section type needs that class or it
will size as media.

`.project-image-grid` and `.project-image-carousel` are named explicitly
because those two roots do **not** carry `.project-block`. Check any new media
component: if its root lacks `.project-block`, add it to that selector list.

Blocks align to the column's leading edge (`margin-inline: 0 auto`); centered
blocks, grids, and carousels opt into centering (`margin-inline: auto`).

## Case-study sidebar column width

On a case study with a sidebar (`ProjectLayout.astro`), `pageColumnStyle()`
(`src/lib/pageColumn.ts`) walks the page's sections and sets `--page-max-width`
on `.project-layout[data-adaptive-sidebar]`:

```
column = max(text cap, widest media block on the page)
```

- No media at all, or every media block set to **Match text** → `--page-text-max-width`.
- Any media block at full width → no override is written; the sidebar layout keeps the site-wide `50em` column.
- Anything in between → `max(text, media × widest fraction)`.

The header and footer always keep the site-wide `#site-wrapper` column.

**This is only safe because a block's width does not depend on its column.**
Percentages measure against `--page-media-max-width`, a fixed baseline. If they
measured against the column, shrinking the column would shrink the very block
that determined it, and the two would chase each other. Do not "simplify"
`imageGridConstrainedStyle` back to a plain percentage without also deleting
this. Every non-100 width stays wrapped in `min(100%, …)`: `calc(50em * 0.8)` is
an absolute length that would overflow a narrow phone, where a plain `80%` never did.

Only the widest block matters, so a single full-width image keeps the whole
sidebar layout wide — that is intended. Unknown section types are treated as
**text**, on purpose: `MEDIA_SECTION_TYPES` is an explicit allowlist, because
defaulting an unrecognised type to media would silently widen a page that should
have stayed narrow. Add new media section types to that set.

## The derived breakpoint — the part that bites

The gutter nav needs **14.25em per side** (12.5em nav + 1em gap + 0.75em
viewport edge), so the desktop floor is:

```
desktop floor = outer column + 2 × 14.25em = outer column + 28.5em
tablet ceiling = desktop floor − 0.0625em
```

At today's 50em outer column: **78.5em** and **78.4375em**.

The fixed queries provide the initial layout and cover pages without a
case-study sidebar. On a case study with a sidebar, the content column uses
the width from `pageColumnStyle()`. The header and footer keep the site-wide
column. Once mounted, `SectionSidebarNav.astro` measures the available gutter,
then updates the sidebar and title queries together. It restores the original
queries when the page is replaced. In Edit, `DevPageColumn.astro` recomputes the
column when blocks or width constraints change.

The tablet/mobile split at **48em** is a real fixed breakpoint and is unrelated
to the column — leave it alone. `40em` (phone: `--space-unit` and header
step-down) is also independent.

## Things that are not the column cap

- **`.project-body-text` uses `width: min(100%, var(--text-body-measure))`**
  (`60ch` at `1.0625rem` on desktop; `100%` on write-ups) — a typographic
  measure cap inside the `37.5em` text column. Deliberate; don't "fix" it.
- The header, footer and page gutter read the **outer** `--page-max-width`, not
  the media cap. They are chrome and belong on the page's true edge.

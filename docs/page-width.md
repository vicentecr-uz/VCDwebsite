# Page width — frames, column caps and breakpoints

Text blocks and media blocks size separately, and the unified pages (home,
case study, write-up) add a shared frame around them. This file is the map.
**Read it before changing a width.**

## Site frame (home, case study, write-up)

The unified pages render a `.site-shell` directly inside `#site-wrapper`. The
shell removes the wrapper gutter (`--page-max-width: 100%`, no inline padding)
and owns its own geometry. All of it lives in `src/styles/site.css`.

| Token | Value | What it sets |
| --- | --- | --- |
| `--site-gutter` | `clamp(2rem, 4vw, 4rem)`, `2rem` at `max-width: 40em` | The outer left margin, the gap between the two columns and the outer right margin. One value, so the three match until the frame cap is reached. |
| `--site-frame-max` | `86rem` | Cap on `.site-frame`'s content box. Past it the outer margins grow and the column gap does not. |
| `--site-rail-min` / `--site-rail-max` | `19.5rem` / `23.5rem` | The left rail column of `.site-columns`. |
| `--site-masthead-height` | two body lines | The name and role block. The sticky rail body starts this far, plus `--page-masthead-gap`, below `--page-top-offset`. |
| `--site-hairline`, `--site-image-outline` | theme-aware | Rules in the rail and pager, and the 1px inset outline on content images. |

`.site-shell` also sets `--page-gutter: var(--site-gutter)`, so the phone
full-bleed rules in `project.css`, `demoFrame.css` and the press ticker keep
reaching the viewport edge.

The masthead sits at `top: var(--page-top-offset)`, `left: var(--site-gutter)`
on home and case-study pages at every desktop width, because both use the same
shell, frame, columns and masthead classes. The write-up aside starts at the
same point.

## Breakpoints

| Query | What changes |
| --- | --- |
| `min-width: 56em` | **Desktop.** `.site-columns` becomes rail + content. Case studies show the rail and its `On this page` outline and hide the top bar and inline title; write-ups move `← Index` into the sticky aside and show the aside title. In JS use `matchMedia('(min-width: 56em)')`. |
| `min-width: 70em` | The write-up aside shows its contents list. Below it the aside is too narrow for links. |
| `max-width: 40em` | **Phone.** Body size and `--space-unit` step down, `--site-gutter` is `2rem`, media set to full width can bleed to the viewport edge. |
| `48em` | Tablet and phone split for the in-page title control below. |

## Column caps

| Knob | Site default | Case study | Write-up |
| --- | --- | --- | --- |
| `--page-text-max-width` | `37.5em` | `37.5rem` | `37.5rem` |
| `--page-media-max-width` | `50em` | `54rem` at `min-width: 56em`, `37.5rem` below | `37.5rem` |
| `--text-body-measure` | `60ch` | `60ch` | `100%` |

The site defaults live in the `html` block of `src/styles/global.css`, with
`--page-max-width` derived as `max(text, media)` for pages that still use the
`#site-wrapper` gutter (documentation, listings, 404, analytics, `/styles`).
`ProjectLayout.astro` sets the case-study values on its content column
(`[data-site-content]`) and `WriteupLayout.astro` sets the write-up values on
its reading column. The layouts use `rem` because the shell sets the body font
size, and an `em` cap would scale with it.

Below `56em` a case study is one centred `37.5rem` column, so media and text
share the cap. From `56em` the content column is capped at `54rem`, blocks
align to its leading edge, and the pager and footer share the cap.

Inside the content column `project.css` restores the root type baseline
(`.site-shell .project-page__main`), so `em` geometry in content blocks renders
the same as on pages without the shell.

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

Blocks align to the column's leading edge (`margin-inline: 0 auto`); centred
blocks, grids, and carousels opt into centring, except in the case-study
content column from `56em`, where they also start at the leading edge.

A block's constrained width is a fraction of `--page-media-max-width`, wrapped
in `min(100%, …)`, never a plain percentage of its column. Keep it that way:
`calc(54rem * 0.8)` is an absolute length that would overflow a narrow phone.

## Phone media defaults

Single images, inline videos and carousels without a saved width use **Match text**
on mobile. Desktop and tablet still default to 100%. A saved width inherits from
desktop to tablet to mobile as before. Resetting the last width override restores
the defaults. For a mixed grid and carousel, the mobile layout determines the
default. Grids keep their full width and nested carousels fill their cell.

Use **Full bleed** for an image or **Full** for a carousel when the extra size
matters. Save keeps an explicit `constrained.mobile: 100` even if every width
is 100%. Lead images use their own inset switch and default to inset. Their
full-bleed choice is `mobileInset: false`.

## In-page section title visibility

A section title can be hidden per viewport from the Sections panel
(`ProjectSectionNavEditor.astro`). The `desktop` switch means "while the rail
outline is visible", so it follows the `56em` breakpoint. The rules are at the
end of the section-title block in `project.css`.

| Switch | Query | Before the unified structure |
| --- | --- | --- |
| `desktop` | `min-width: 56em` | `min-width: 78.5em` (gutter sidebar visible) |
| `tablet` | `min-width: 48em` and `max-width: 55.9375em` | `min-width: 48em` and `max-width: 78.4375em` |
| `mobile` | `max-width: 47.999em` | unchanged |

`Hide when outline shows` in the panel sets `desktop` off and the other two on.

## What was removed

- The gutter-positioned section sidebar (`SectionSidebarNav.astro`), its
  derived `78.5em` / `78.4375em` breakpoints and the runtime that rewrote those
  media queries after measuring the gutter.
- The adaptive sidebar column: `pageColumnStyle()` (`src/lib/pageColumn.ts`),
  `DevPageColumn.astro` and `.project-layout[data-adaptive-sidebar]`. The
  case-study content column no longer narrows to its widest media block.

There is no literal that has to move with a column cap any more. Changing a
cap is a one-line change in the layout that sets it, or in `global.css` for the
site default.

## Things that are not the column cap

- **`.project-body-text` uses `width: min(100%, var(--text-body-measure))`**
  (`60ch` at `1.0625rem` on desktop; `100%` on write-ups and documentation) — a
  typographic measure cap inside the text column. Deliberate; don't "fix" it.
- The header, footer and page gutter on pages without the site shell read the
  **outer** `--page-max-width`, not the media cap. They are chrome and belong
  on the page's true edge.

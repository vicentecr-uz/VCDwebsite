# 0021. Header wordmark kerning

Status: Accepted (2026-12-08, recorded from code comments)

## Context

The header wordmark is split into one span per character so letters can animate on their own, and splitting a word into spans throws away the font's kerning. `applyWordmarkKerning` puts it back. Its rules lived as comments in `Header.astro` until the function moved into `src/scripts/wordmarkKerning.ts` (#391).

## Decision

The correct offsets come from one unsplit text node: a hidden probe with the wordmark's font settings, measured character by character with a `Range` (`measureShapedOffsets`). Each span then gets a `margin-left` that closes the gap between where it sits and where the shaped text puts it. Margins accumulate down the line, so each character corrects only the part of its residual its predecessor has not already absorbed, and the loop runs at most three passes until every correction falls under 0.02px.

Live rects are in viewport pixels and include the intro's scale, so residuals are normalised by the wordmark's rendered width over its layout width before they are compared with the probe's CSS pixels. Margins are written in `em` but read back through `getComputedStyle` in pixels, so a re-run resumes from the applied value rather than from the inline number in the wrong unit. A wordmark that has not rendered measures zero wide and is skipped, because zero would poison every residual. Range offsets count UTF-16 code units, so the pass is skipped when they do not line up one-to-one with the character spans (a surrogate pair). Metrics are final only once the real face has loaded, so the pass re-runs on `document.fonts.ready` and on `loadingdone`.

## Where

`src/scripts/wordmarkKerning.ts` → `applyWordmarkKerning`, `measureShapedOffsets`; `src/components/Header.astro`

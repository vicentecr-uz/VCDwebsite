# 0023. Caption backing and optical inset

Status: Accepted (2026-12-08)

## Context
Captions on images used a blurred black patch behind the text plus a text shadow. The patch showed as a smudge on light images, and the `0.5em` margin was equal on paper but not on screen: half-leading and the descender left 8.5px beside the text but 13.7px above its cap height and 14.4px below its baseline. Apple puts text over imagery three ways: a progressive edge blur with a dark scrim and white text (App Store cards, the iOS 26 scroll-edge effect), a gradient into a colour sampled from the artwork (Apple Music and App Store artwork colours), or a glass platter (Liquid Glass). Every one insets text optically, from the cap line and the baseline.

## Decision
- **Insets are optical.** `captionBacking.ts` measures the cap-line and baseline slack of the caption font with canvas `TextMetrics` and sets `--caption-trim-top` and `--caption-trim-bottom`; the caption sits `--caption-inset` (`1.5 × --space-unit`, or the page gutter on full-bleed phone images) from the image on every side. CSS `text-box` would do this natively, but Firefox lacks it.
- **Backing is a per-caption choice** (`captionStyle`): `blur` (default) is a full-width band along the caption edge with six progressively stronger backdrop blurs under an eased dark scrim; `tint` fades the image into the average colour of that edge (sampled from the visible crop in `bindCaptionMediaInk.ts`); `plain` is text alone. `below` is unchanged.
- **Ink is a separate choice** (`captionInk`: `auto`, `light`, `dark`). Auto is light on `blur`, follows the sampled tint on `tint`, and follows the media ground on `plain`. Dark ink on `blur` swaps the scrim to white.
- **The band spans the image width.** A band fitted to the text read as a dark smudge on light images.
- **Legacy `white`, `black` and `default` resolve to `blur`**, matching how they rendered before, so content needs no migration. The writer stores neither the default style nor auto ink.

## Consequences
Rejected: the old blob (uneven insets, smudge on light images); a Liquid Glass platter (read as a tag or button, and long captions became blocks); a corner-fitted blur (smudge on light images); fully automatic plain text (luminance cannot tell a calm area from a busy one, so plain is opt-in). The blur stack costs six backdrop-filter layers per visible caption and drops to a stronger scrim under `prefers-reduced-transparency`. Hover reveal never fades the caption itself, because a translucent ancestor stops backdrop blur from rendering. `--caption-shown` flips between 0 and 1 without a transition. The text and scrim transition their opacity, and each blur layer transitions its own `backdrop-filter` from `blur(0)` to its full radius, so the image genuinely blurs as strength rises. Never fade blur layers in with opacity: the crisp image shows through and reads as a smudge. Transitioning `--caption-shown` itself instead restyles every descendant on the main thread each frame (343ms of main-thread work per reveal against 55ms, measured in Chrome) and visibly steps.

## Where
`src/scripts/captionBacking.ts`, `src/scripts/bindCaptionMediaInk.ts`, `src/styles/project.css` → *Image captions*, `src/lib/imageCaptions.ts`, `astro.config.mjs` → `applyCaptionChange`, `src/components/project/ProjectImageCaptionTuner.astro`

# 0018. On-page image crop editor

Status: Accepted (2026-12-08, recorded from code comments)

## Context

The crop tuner edits an image's frame and crop on the page itself, with a ghost of the full bitmap, edge handles and pan, pinch and wheel gestures. Most of its rules exist because a simpler version broke something visible. They lived as comments in `ProjectImageCropTuner.astro` until the script moved into `src/scripts/projectImageCropTuner.ts` (#391).

## Decision

**Crop model.** A crop is a frame plus content: `aspect` shapes the box, and `cx`, `cy` and `w` say which part of the source sits in it, anchored to the source image rather than the frame (see `src/lib/responsiveImage.ts`). Pan bounds are closed form, with no DOM measurement: the visible source rect is `w` by `h` centred on (`cx`, `cy`), so its edges stay inside the bitmap when `cx` is in [w/2, 1 − w/2], and likewise for `cy` (`constrainDraft`). Untouched images render at their natural ratio, so the editor opens at `original`. Frame ratios run from 9:16 to 5:1; 5:1 lets a full-width frame shrink to the 12em floor. The panel preview scales that 12em floor so both surfaces share the same shortest aspect. When the aspect changes, zoom is read from the previous aspect before the new one is assigned; assigning first made the hover zoom cancel out and letterboxed the hover bitmap.

**Session.** Opening the panel previews only. The page is written from the first real crop edit (`beginLiveEdits`), except fill correction, which is display truth and applies at once so the page does not letterbox until the first pan. Closing the panel, Revert, the Edit image toggle and Escape are one cancel (`revertToSaved`): it restores every breakpoint the session touched, puts back the rendered `data-dev-image-variants` attribute byte for byte, and returns grid cells to inheriting the grid default when they had no own variants. Escape and Alt+D (which can leave Dev Mode with the panel open) must both tear the page surface down; an orphaned ghost loses its dev-only styling and renders as a full-size duplicate of the image. The local undo stack keeps the opening baseline as its oldest entry when it hits its ceiling. A gesture resets only after its last paint; a pending frame would otherwise push a second pose, and Cmd+Z would undo one frame of the gesture.

**Frame classes.** Server-rendered cropped frames wrap the image in `.project-crop-clip`; a crop made live must add the wrapper too (`ensureCropClip`, `ensureListingCropClip`), or `overflow: visible` on `.project-cropped` lets zoom spill. The image-level max-height class belongs on uncropped images only: on a cropped frame it clamps and letterboxes the cover bitmap, and the frame's own CSS handles max height. So it is applied after the frame classes settle.

**On-page surface.** It mounts only while the panel edits a target, never on hover (`mountPageStage`, `unmountPageStage`). The ghost image is inserted before the clip so the clip paints over the shared region, and code that looks for the content bitmap must skip it (`pageImageFor`). The stage is placed from viewport rects, because a positioned carousel surface between the slide and the frame zeroes `offsetLeft` and `offsetTop`. Clip and track height are locked while siblings can still be measured, because isolating the frame hides them. The stage re-glues after layout settles (constrained width, fonts, an overlay opening) and after a frame reshape, and a remount skips the exit fade so an old ghost cannot linger. After a programmatic `src` swap the stage syncs in place, because `currentSrc` can lag a frame behind.

**Gestures.** One finger or a plain wheel pans; pinch or ctrl-wheel zooms; two fingers pan while pinching. Trackpad pinch always zooms, and at a locked cover fit a swipe falls back to zoom so the gesture still does something. When a second finger lands, pointer captures are released: capturing the first contact starves the second on some browsers, Safari especially. Capture loss during a pinch is therefore expected and ignored.

## Where

`src/scripts/projectImageCropTuner.ts` → `constrainDraft`, `beginLiveEdits`, `revertToSaved`, `pushUndoIfNeeded`, `ensureCropClip`, `ensureListingCropClip`, `pageImageFor`, `mountPageStage`, `unmountPageStage`, `wireCropGestures`; `src/lib/responsiveImage.ts`; `src/components/project/ProjectImageCropTuner.astro`

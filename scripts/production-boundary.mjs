import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

export const authoringComponents = new Set([
  'DevAssetManager.astro',
  'DevAwardBadgeSize.astro',
  'DevAwardBlockSize.astro',
  'DevVideoEditor.astro',
  'DevVideoPoster.astro',
  'DevViewportPreview.astro',
  'dev/DevCarouselDragTool.astro',
  'DevGalleryPages.astro',
  'DevGalleryReorder.astro',
  'DevImageDrop.astro',
  'DevImageDescriptions.astro',
  'DevLogIssue.astro',
  'DevModeController.astro',
  'DevNewProject.astro',
  'DevProjectGridEditor.astro',
  'DevRedditBoardHeight.astro',
  'DevSectionReorderEditor.astro',
  'DevShortcutsHelp.astro',
  'DevTextEditor.astro',
  'DevComponentNotes.astro',
  'DevVariantPicker.astro',
  'StyleColorTokenEditor.astro',
  'archive/ArchivedDevPanels.astro',
  'archive/DevHeaderSurfaceTuner.astro',
  'home/DevHomeEntrance.astro',
  'home/HomeRowDevControls.astro',
  'home/StageMediaEditor.astro',
  'project/ProjectImageCaptionTuner.astro',
  'project/ProjectImageCarouselTuner.astro',
  'project/ProjectImageCropTuner.astro',
  'project/ProjectImageGridTuner.astro',
  'project/ProjectSectionNavEditor.astro',
  'project/archive/ProjectCaptionShadowTuner.astro',
].map((file) => fileURLToPath(new URL(`../src/components/${file}`, import.meta.url))));
const canvasShellPage = fileURLToPath(new URL('../src/pages/dev/canvas-shell.astro', import.meta.url));
const canvasChrome = fileURLToPath(new URL('../src/lib/canvasChrome.ts', import.meta.url));
const pageLayout = fileURLToPath(new URL('../src/layouts/Layout.astro', import.meta.url));

const debugRecord = fileURLToPath(new URL('../src/lib/debugRecord.ts', import.meta.url));

export function productionBoundary() {
  return {
    name: 'vcd-production-boundary',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      if (authoringComponents.has(id.split('?')[0])
        || id.split('?')[0] === canvasShellPage) return '';
      if (id.split('?')[0] === canvasChrome) return 'export function hoistCanvasChrome() {}';
      if (id.split('?')[0] === debugRecord) return 'export function debugRecord() {}';
      if (id === pageLayout) {
        return readFileSync(pageLayout, 'utf8').replace(
          /\{showDevTools && \(\s*<script is:inline data-canvas-resize-observer>[\s\S]*?<\/script>\s*\)\}/,
          '',
        );
      }
    },
  };
}

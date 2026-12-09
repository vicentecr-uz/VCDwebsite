/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly PUBLIC_TEASER_PASSWORD: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  __vcdApplyTheme?: unknown;
  __vcdBuildListRow?: unknown;
  __vcdCreateHistory?: unknown;
  __vcdDevAuthoringLease?: unknown;
  __vcdEnableCardEditing?: unknown;
  __vcdFontRevealPrototype?: unknown;
  __vcdGalleryPages?: unknown;
  __vcdHeaderTitleTransition?: (pending: Record<string, unknown>) => { finished?: Promise<boolean>; cleanup: () => void } | null | undefined;
  __vcdIsAcceptedImageFile?: unknown;
  __vcdIsHeicUpload?: unknown;
  __vcdListingCover?: unknown;
  __vcdListingStage?: unknown;
  __vcdMeasureHoverDark?: unknown;
  __vcdPageHistory?: unknown;
  __vcdPlaceBeside?: unknown;
  __vcdProjectGridCleanup?: unknown;
  __vcdProjectGridPageScope?: unknown;
  __vcdRegisterHistoryScope?: unknown;
  __vcdResolveDevPanelTitle?: unknown;
  __vcdSafeVhBound?: boolean;
  __vcdSyncStatusChip?: unknown;
  __vcdTabRecovery?: unknown;
  __vcdTitleTransition?: unknown;
  __vcdTrackedEvents?: Set<string>;
}

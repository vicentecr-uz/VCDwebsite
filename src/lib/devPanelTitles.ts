export const DEV_PANEL_TITLES = {
  image: 'Image',
  video: 'Video',
  'video-poster': 'Video page',
  caption: 'Caption',
  grid: 'Grid',
  carousel: 'Carousel',
  'add-image': 'Add image',
  'project-settings': 'Page settings',
  'stage-media': 'Stage media',
  'gallery-pages': 'Pages',
  'asset-manager': 'Asset manager',
  'log-issue': 'Log new issue',
  'new-project': 'New project',
  'section-nav': 'Outline marker',
  'style-color-token': 'Edit colour token',
  'header-surface': 'Header surface',
  'caption-shadow': 'Caption shadow',
  'award-badge-size': 'Award badge size',
  'award-block-size': 'Award block size',
  'home-entrance': 'Home entrance',
} as const;

export type DevPanelKey = keyof typeof DEV_PANEL_TITLES;

export function resolveDevPanelTitle(
  panelKey: string | undefined,
  options?: { suffix?: string; override?: string },
): string {
  if (options?.override) return options.override;
  const base =
    panelKey && panelKey in DEV_PANEL_TITLES
      ? DEV_PANEL_TITLES[panelKey as DevPanelKey]
      : (panelKey || 'Panel');
  return options?.suffix ? `${base} — ${options.suffix}` : base;
}

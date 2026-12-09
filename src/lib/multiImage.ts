import {
  IMAGE_VIEWPORTS,
  imageGridItemLayoutStyle,
  resolveImageGridLayouts,
  type ImageGridLayouts,
  type ImageViewport,
  type ResolvedImageGridLayout,
} from './responsiveImage';
import { resolveCarouselSettings, type CarouselSettingsSource } from './projectImageCarouselSettings';

export type MultiImageLayout = 'grid' | 'carousel';

export type MultiImagePlacement = Record<ImageViewport, ResolvedImageGridLayout>;

export interface MultiImageVisibilitySource {
  layouts?: ImageGridLayouts;
  visible?: string[];
  breakpoints?: CarouselSettingsSource['breakpoints'];
}

const MULTI_IMAGE_ITEMS = ':scope > .project-image-carousel__media > .project-image-carousel__clip > .project-image-carousel__track > .project-image-grid__item';

export const multiImageItems = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>(MULTI_IMAGE_ITEMS)];

export const multiImageItemFrame = (item: HTMLElement) => item.querySelector<HTMLElement>(
  ':scope > .project-image-carousel__surface > .project-image-grid__frame',
);

export const multiImageBelowSlot = (item: HTMLElement) => item.querySelector<HTMLElement>(
  ':scope > .project-image-carousel__surface > .project-image-grid__below-slot',
);

export const layoutOf = (root: HTMLElement): MultiImageLayout => (
  root.classList.contains('project-image-grid') ? 'grid' : 'carousel'
);

export function resolveMultiImagePlacement(
  itemIds: string[],
  source: MultiImageVisibilitySource,
): MultiImagePlacement {
  if (source.layouts) return resolveImageGridLayouts(itemIds, source.layouts);
  const { byViewport } = resolveCarouselSettings({ visible: source.visible, breakpoints: source.breakpoints }, itemIds);
  return Object.fromEntries(IMAGE_VIEWPORTS.map((viewport) => {
    const { visible, overridden } = byViewport[viewport];
    return [viewport, { visible, hidden: itemIds.filter((id) => !visible.includes(id)), overridden }];
  })) as MultiImagePlacement;
}

export function pinPlacement(placement: MultiImagePlacement, viewport: ImageViewport): MultiImagePlacement {
  const pinned = placement[viewport];
  return { desktop: pinned, tablet: pinned, mobile: pinned };
}

export function applyMultiImagePlacement(item: HTMLElement, placement: MultiImagePlacement): void {
  const id = item.dataset.gridItemId || '';
  for (const declaration of imageGridItemLayoutStyle(id, placement).split(';')) {
    const colon = declaration.indexOf(':');
    item.style.setProperty(declaration.slice(0, colon), declaration.slice(colon + 1));
  }
  IMAGE_VIEWPORTS.forEach((viewport) => {
    item.setAttribute(`data-grid-hidden-${viewport}`, placement[viewport].hidden.includes(id) ? 'true' : 'false');
  });
}

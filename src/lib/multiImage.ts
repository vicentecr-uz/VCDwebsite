import '../scripts/multiImageLayout.js';
import {
  IMAGE_VIEWPORTS,
  imageGridItemLayoutStyle,
  resolveImageGridColumns,
  resolveImageGridConstrained,
  resolveImageGridGap,
  resolveImageGridLayouts,
  type ImageGridColumns,
  type ImageGridLayouts,
  type ImageViewport,
  type ResolvedImageGridLayout,
} from './responsiveImage';
import {
  matchCarouselViewport,
  resolveCarouselSettings,
  serializeCarouselSettings,
  type CarouselSettingsSource,
} from './projectImageCarouselSettings';

export type MultiImageLayout = 'grid' | 'carousel';

export type MultiImageType = 'imageGrid' | 'imageCarousel';

export type MultiImageLayoutSetting = Partial<Record<ImageViewport, MultiImageLayout>>;

export type ResolvedMultiImageLayout = Record<ImageViewport, MultiImageLayout>;

declare global {
  interface Window {
    vcdMultiImageLayout?: {
      apply: (root: HTMLElement, layout: MultiImageLayout, viewport?: ImageViewport) => void;
      sync: (scope?: ParentNode) => void;
    };
  }
}

export const applyMultiImageLayout = (root: HTMLElement, layout: MultiImageLayout, viewport: ImageViewport = matchCarouselViewport()) => {
  window.vcdMultiImageLayout?.apply(root, layout, viewport);
};

const isLayout = (value: unknown): value is MultiImageLayout => value === 'grid' || value === 'carousel';

export const defaultMultiImageLayout = (type: string): MultiImageLayout => (type === 'imageGrid' ? 'grid' : 'carousel');

export function sanitizeMultiImageLayout(raw: unknown): MultiImageLayoutSetting {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  return Object.fromEntries(IMAGE_VIEWPORTS
    .filter((viewport) => isLayout(source[viewport]))
    .map((viewport) => [viewport, source[viewport]])) as MultiImageLayoutSetting;
}

export const holdsNestedCarousel = (type: string, items: unknown): boolean => type === 'imageGrid'
  && Array.isArray(items)
  && items.some((item) => item?.type === 'imageCarousel' && Array.isArray(item.items));

export function resolveMultiImageLayout(
  type: string,
  layout: unknown,
  holdsCarousel = false,
): ResolvedMultiImageLayout {
  if (holdsCarousel) return { desktop: 'grid', tablet: 'grid', mobile: 'grid' };
  const set = sanitizeMultiImageLayout(layout);
  const desktop = set.desktop ?? defaultMultiImageLayout(type);
  const tablet = set.tablet ?? desktop;
  return { desktop, tablet, mobile: set.mobile ?? tablet };
}

export const isMixedMultiImageLayout = (resolved: ResolvedMultiImageLayout) => (
  resolved.desktop !== resolved.tablet || resolved.tablet !== resolved.mobile
);

export const multiImageUses = (resolved: ResolvedMultiImageLayout, layout: MultiImageLayout) => (
  IMAGE_VIEWPORTS.some((viewport) => resolved[viewport] === layout)
);

export function readMultiImageLayout(root: HTMLElement): ResolvedMultiImageLayout | null {
  try {
    const parsed = JSON.parse(root.dataset.multiImageLayout || 'null');
    return parsed && IMAGE_VIEWPORTS.every((viewport) => isLayout(parsed[viewport])) ? parsed : null;
  } catch {
    return null;
  }
}

export const multiImageLayoutAt = (root: HTMLElement, viewport: ImageViewport = matchCarouselViewport()): MultiImageLayout => (
  readMultiImageLayout(root)?.[viewport] ?? layoutOf(root)
);

export function multiImageCarouselSource(
  type: string,
  source: CarouselSettingsSource,
  itemIds: string[],
  placement: MultiImagePlacement,
): CarouselSettingsSource {
  const resolved = resolveCarouselSettings(source, itemIds);
  if (type !== 'imageGrid') return serializeCarouselSettings(resolved.orientation, resolved.byViewport, itemIds);
  IMAGE_VIEWPORTS.forEach((viewport) => {
    resolved.byViewport[viewport] = { ...resolved.byViewport[viewport], visible: [...placement[viewport].visible], overridden: true };
  });
  return serializeCarouselSettings(resolved.orientation, resolved.byViewport, itemIds);
}

export function multiImageMobileBleed(options: {
  layout: MultiImageLayout;
  constrainedMobile: unknown;
  columnsMobile: number;
  matchHeight: boolean;
  mobileVisible: string[];
  id: string;
  maxVh?: number | null;
  nestedBleedEligible?: boolean;
}): boolean {
  const { layout, constrainedMobile, columnsMobile, matchHeight, mobileVisible, id } = options;
  if (constrainedMobile !== 100) return false;
  if (layout === 'carousel') return options.nestedBleedEligible !== false && !options.maxVh;
  const index = mobileVisible.indexOf(id);
  return columnsMobile === 1
    || (matchHeight && columnsMobile > 1 && mobileVisible.length % columnsMobile === 1 && index === mobileVisible.length - 1);
}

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

export const multiImageHoldsCarousel = (root: HTMLElement) => multiImageItems(root)
  .some((item) => item.querySelector(':scope > [data-multi-image]'));

export interface MultiImageGridSettings {
  columns: Record<ImageViewport, number>;
  gap: ReturnType<typeof resolveImageGridGap>;
  matchHeight: boolean;
  layouts: ImageGridLayouts;
}

export interface MultiImageChange {
  layout: MultiImageLayoutSetting | null;
  grid?: MultiImageGridSettings;
  carousel?: {
    orientation: 'horizontal' | 'vertical';
    heightMode: string;
    maxHeightVh: number;
    scrollPinned: boolean;
    dotsPlacement: string;
    visible: string[];
    breakpoints: CarouselSettingsSource['breakpoints'] | null;
  };
  constrained: unknown;
  defaultAspectRatio: string;
}

export function multiImageChange(options: {
  layout: MultiImageLayoutSetting;
  grid?: MultiImageGridSettings;
  carousel?: CarouselSettingsSource;
  itemIds: string[];
  constrained: unknown;
  defaultAspectRatio: string;
}): MultiImageChange {
  const { layout, grid, carousel, itemIds } = options;
  return {
    layout: Object.keys(layout).length ? { ...layout } : null,
    grid: grid && structuredClone(grid),
    carousel: carousel && {
      orientation: carousel.orientation === 'vertical' ? 'vertical' : 'horizontal',
      heightMode: carousel.heightMode ?? 'dynamic',
      maxHeightVh: carousel.maxHeightVh ?? 0,
      scrollPinned: carousel.scrollPinned === true,
      dotsPlacement: carousel.dotsPlacement ?? 'outside',
      visible: carousel.visible ?? [...itemIds],
      breakpoints: carousel.breakpoints ?? null,
    },
    constrained: structuredClone(options.constrained),
    defaultAspectRatio: options.defaultAspectRatio,
  };
}

const parseData = <T>(raw: string | undefined, fallback: T): T => {
  try {
    return (JSON.parse(raw || 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
};

export function multiImageRootChange(root: HTMLElement): MultiImageChange {
  const type = root.dataset.devMultiImageType === 'imageGrid' ? 'imageGrid' : 'imageCarousel';
  const layout = sanitizeMultiImageLayout(parseData(root.dataset.devLayout, {}));
  const resolved = resolveMultiImageLayout(type, layout, multiImageHoldsCarousel(root));
  const items = parseData<Array<{ id?: unknown }>>(root.dataset.devCarouselItems || root.dataset.devGridItems, []);
  const itemIds = items.map((item) => String(item?.id || '')).filter(Boolean);
  const sendGrid = type === 'imageGrid' || multiImageUses(resolved, 'grid');
  const sendCarousel = type === 'imageCarousel' || multiImageUses(resolved, 'carousel');
  return multiImageChange({
    layout,
    grid: sendGrid ? {
      columns: resolveImageGridColumns(parseData<ImageGridColumns>(root.dataset.devGridColumns, 2)),
      gap: resolveImageGridGap(parseData<unknown>(root.dataset.devGridGap, undefined)),
      matchHeight: root.dataset.devGridMatchHeight === 'true',
      layouts: parseData<ImageGridLayouts>(root.dataset.devGridLayouts, {}),
    } : undefined,
    carousel: sendCarousel ? parseData<CarouselSettingsSource>(root.dataset.devCarouselSettings || root.dataset.carouselSettings, {}) : undefined,
    itemIds,
    constrained: parseData(root.dataset.devGridConstrained || root.dataset.devCarouselConstrained, {}),
    defaultAspectRatio: root.dataset.devGridDefaultAspect || root.dataset.devCarouselDefaultAspect || (type === 'imageGrid' ? '4:3' : 'original'),
  });
}

export function multiImageItemBleed(root: HTMLElement, item: HTMLElement, maxVh: number | null | undefined): boolean {
  const mobileVisible = multiImageItems(root)
    .filter((entry) => entry.dataset.gridHiddenMobile !== 'true')
    .sort((a, b) => Number(a.style.getPropertyValue('--project-image-grid-order-mobile')) - Number(b.style.getPropertyValue('--project-image-grid-order-mobile')))
    .map((entry) => entry.dataset.gridItemId || '');
  const nestedCell = root.parentElement?.closest<HTMLElement>('.project-image-grid__item');
  return multiImageMobileBleed({
    layout: readMultiImageLayout(root)?.mobile ?? layoutOf(root),
    constrainedMobile: resolveImageGridConstrained(parseData(root.dataset.devCarouselConstrained || root.dataset.devGridConstrained, undefined)).mobile,
    columnsMobile: resolveImageGridColumns(parseData<ImageGridColumns>(root.dataset.devGridColumns, 2)).mobile,
    matchHeight: root.dataset.matchHeight === 'true',
    mobileVisible,
    id: item.dataset.gridItemId || '',
    maxVh,
    nestedBleedEligible: nestedCell ? nestedCell.dataset.mobileBleedEligible === 'true' : true,
  });
}

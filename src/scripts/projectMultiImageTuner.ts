import { canConvertCarouselToImage, devEditPendingId } from './devEditTarget';
import xIcon from 'lucide-static/icons/x.svg?raw';
import gripIcon from 'lucide-static/icons/grip-vertical.svg?raw';
import eyeIcon from 'lucide-static/icons/eye.svg?raw';
import eyeOffIcon from 'lucide-static/icons/eye-off.svg?raw';
import { sizeIcon } from '../lib/icons';
import { pinEditedBlock } from '../lib/editedBlockPin';
import { refreshProjectCropCovers } from '../lib/projectCropCover';
import { applyCarouselViewportSettings } from '../lib/projectImageCarousel';
import {
  matchCarouselViewport,
  resolveCarouselSettings,
  serializeCarouselSettings,
  type CarouselDotsPlacement,
  type CarouselHeightMode,
  type CarouselOrientation,
  type CarouselSettingsSource,
  type ResolvedCarouselBreakpoint,
} from '../lib/projectImageCarouselSettings';
import {
  IMAGE_VIEWPORTS,
  imageGridConstrainedStyle,
  imageGridGapCss,
  resolveImageGridColumns,
  resolveImageGridConstrained,
  resolveImageGridGap,
  type ImageGridConstrainPercent,
  type ImageGridGap,
  type ImageGridLayouts,
  type ImageViewport,
} from '../lib/responsiveImage';
import {
  BOARD_GAP_SHARE,
  boardStep,
  insertIndexAtPoint,
  isBoardKey,
  parkingIndex,
  type BoardSpot,
  type BoardZone,
} from '../lib/multiImageBoard';
import { REORDER_TIMING, resolveInsertIndexInGrid } from './sectionReorder';
import {
  applyMultiImageLayout,
  applyMultiImagePlacement,
  isMixedMultiImageLayout,
  layoutOf,
  multiImageCarouselSource,
  multiImageChange,
  multiImageHoldsCarousel,
  multiImageItems,
  multiImageMobileBleed,
  multiImageUses,
  resolveMultiImageLayout,
  resolveMultiImagePlacement,
  sanitizeMultiImageLayout,
  type MultiImageLayout,
  type MultiImageLayoutSetting,
  type MultiImagePlacement,
  type MultiImageType,
  type ResolvedMultiImageLayout,
} from '../lib/multiImage';
import { createHistory, pageHistory, registerHistoryScope, type HistoryCommand } from '../lib/devHistory';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';
import { BIO_REVEAL_DURATION, HEIGHT_DELAY_MS, easeInOutCubic, easeOutCubic } from '../lib/homeMotion';
import { FRAME_FADE_MS, REVEAL_GRACE_MS, frameArrival } from '../lib/frameReveal';

interface CatalogItem {
  id: string;
  src: string;
  alt: string;
}

interface CarouselDraft {
  orientation: CarouselOrientation;
  byViewport: Record<ImageViewport, ResolvedCarouselBreakpoint>;
}

export interface MultiImageDraft {
  layout: MultiImageLayoutSetting;
  columns: Record<ImageViewport, number>;
  gap: Record<ImageViewport, ImageGridGap>;
  matchHeight: boolean;
  layouts: ImageGridLayouts;
  carousel: CarouselDraft;
  constrained: Record<ImageViewport, ImageGridConstrainPercent>;
  aspect: string;
}

type HistorySnapshot = MultiImageDraft & { viewport: ImageViewport };

const MAX_VH_STEPS = [90, 80, 70, 60, 50, 40, 30];
const FADE_EASING = 'cubic-bezier(0, 0, 0.2, 1)';
const BOARD_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const BOARD_LIFT_DISTANCE = 4;

const parse = <T>(raw: string | undefined, fallback: T): T => {
  try {
    return (JSON.parse(raw || 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
};

const parentViewport = (viewport: ImageViewport): ImageViewport | null => (
  viewport === 'mobile' ? 'tablet' : viewport === 'tablet' ? 'desktop' : null
);

const cloneDraft = (draft: MultiImageDraft): MultiImageDraft => structuredClone(draft);

export const multiImageTypeOf = (target: HTMLElement): MultiImageType => (
  target.dataset.devMultiImageType === 'imageGrid' ? 'imageGrid' : 'imageCarousel'
);

const isNested = (target: HTMLElement) => Boolean(target.parentElement?.closest('[data-multi-image]'));

const readCatalog = (target: HTMLElement): CatalogItem[] => {
  const parsed = parse<unknown>(target.dataset.devGridItems || target.dataset.devCarouselItems, []);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => ({ id: String(item?.id || ''), src: String(item?.src || ''), alt: String(item?.alt || '') }))
    .filter((item) => item.id && item.src);
};

const readCarouselSource = (target: HTMLElement): CarouselSettingsSource => {
  const parsed = parse<CarouselSettingsSource | null>(target.dataset.devCarouselSettings || target.dataset.carouselSettings, null);
  if (parsed && typeof parsed === 'object') return parsed;
  const rawMax = Math.round(Number(target.dataset.devCarouselMaxVh));
  return {
    orientation: target.dataset.devCarouselOrientation === 'vertical' ? 'vertical' : 'horizontal',
    heightMode: target.dataset.devCarouselHeightMode === 'tallest' ? 'tallest' : 'dynamic',
    maxHeightVh: MAX_VH_STEPS.includes(rawMax) ? rawMax : undefined,
    scrollPinned: target.dataset.devCarouselScrollPinned === 'true',
    dotsPlacement: (['outside', 'over', 'hidden'] as CarouselDotsPlacement[])
      .find((placement) => placement === target.dataset.devCarouselDotsPlacement) ?? 'outside',
    visible: parse<string[] | undefined>(target.dataset.devCarouselVisible, undefined),
  };
};

const readLayouts = (target: HTMLElement): ImageGridLayouts => {
  const parsed = parse<Record<string, { visible?: unknown }>>(target.dataset.devGridLayouts, {});
  const layouts: ImageGridLayouts = {};
  IMAGE_VIEWPORTS.forEach((viewport) => {
    const visible = parsed?.[viewport]?.visible;
    if (Array.isArray(visible)) layouts[viewport] = { visible: visible.map(String) };
  });
  return layouts;
};

const withoutVisibility = ({ visible: _visible, breakpoints, ...source }: CarouselSettingsSource): CarouselSettingsSource => ({
  ...source,
  breakpoints: breakpoints && Object.fromEntries(Object.entries(breakpoints).map(([viewport, override]) => {
    const { visible: _hidden, ...rest } = override ?? {};
    return [viewport, rest];
  })),
});

export function readMultiImageDraft(target: HTMLElement): MultiImageDraft {
  const type = multiImageTypeOf(target);
  const itemIds = readCatalog(target).map((item) => item.id);
  const source = readCarouselSource(target);
  const carousel = resolveCarouselSettings(type === 'imageGrid' ? withoutVisibility(source) : source, itemIds);
  return {
    layout: isNested(target) ? {} : sanitizeMultiImageLayout(parse(target.dataset.devLayout, {})),
    columns: resolveImageGridColumns(parse(target.dataset.devGridColumns, 2)),
    gap: resolveImageGridGap(parse<unknown>(target.dataset.devGridGap, undefined)),
    matchHeight: target.dataset.devGridMatchHeight === 'true' || target.dataset.matchHeight === 'true',
    layouts: readLayouts(target),
    carousel: { orientation: carousel.orientation, byViewport: carousel.byViewport },
    constrained: resolveImageGridConstrained(parse(target.dataset.devGridConstrained || target.dataset.devCarouselConstrained, undefined)),
    aspect: target.dataset.devGridDefaultAspect || target.dataset.devCarouselDefaultAspect || (type === 'imageGrid' ? '1:1' : 'original'),
  };
}

const carouselSourceOf = (draft: MultiImageDraft, itemIds: string[]) => (
  serializeCarouselSettings(draft.carousel.orientation, draft.carousel.byViewport, itemIds)
);

const placementOf = (type: MultiImageType, draft: MultiImageDraft, itemIds: string[]): MultiImagePlacement => {
  if (type === 'imageGrid') return resolveMultiImagePlacement(itemIds, { layouts: draft.layouts });
  const source = carouselSourceOf(draft, itemIds);
  return resolveMultiImagePlacement(itemIds, { visible: source.visible, breakpoints: source.breakpoints });
};

const sameOrder = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

const followCarouselOrder = (draft: MultiImageDraft, viewport: ImageViewport, update: () => void) => {
  const { byViewport } = draft.carousel;
  const tabletFollows = viewport === 'desktop' && sameOrder(byViewport.tablet.visible, byViewport.desktop.visible);
  const mobileFollows = viewport !== 'mobile' && sameOrder(byViewport.mobile.visible, byViewport.tablet.visible);
  update();
  if (tabletFollows) byViewport.tablet.visible = [...byViewport.desktop.visible];
  if (mobileFollows) byViewport.mobile.visible = [...byViewport.tablet.visible];
};

export const multiImageOwnsOrder = (type: MultiImageType, draft: MultiImageDraft, viewport: ImageViewport) => {
  const parent = parentViewport(viewport);
  if (!parent) return false;
  if (type === 'imageGrid') return draft.layouts[viewport] !== undefined;
  const own = draft.carousel.byViewport[viewport];
  return own.overridden && !sameOrder(own.visible, draft.carousel.byViewport[parent].visible);
};

export const clearMultiImageOrder = (type: MultiImageType, draft: MultiImageDraft, viewport: ImageViewport, itemIds: string[]) => {
  const parent = parentViewport(viewport);
  if (!parent) return;
  if (type === 'imageGrid') {
    delete draft.layouts[viewport];
    return;
  }
  const { byViewport } = draft.carousel;
  followCarouselOrder(draft, viewport, () => { byViewport[viewport].visible = [...byViewport[parent].visible]; });
  draft.carousel.byViewport = resolveCarouselSettings(carouselSourceOf(draft, itemIds), itemIds).byViewport;
};

const gridSettingsEqual = (a: MultiImageDraft, b: MultiImageDraft) => JSON.stringify([a.columns, a.gap, a.matchHeight, a.layouts])
  === JSON.stringify([b.columns, b.gap, b.matchHeight, b.layouts]);

const carouselSettingsEqual = (a: MultiImageDraft, b: MultiImageDraft) => JSON.stringify(a.carousel) === JSON.stringify(b.carousel);

const draftsEqual = (a: MultiImageDraft, b: MultiImageDraft) => JSON.stringify(a) === JSON.stringify(b);

export function multiImageDraftChange(
  type: MultiImageType,
  draft: MultiImageDraft,
  baseline: MultiImageDraft,
  itemIds: string[],
  holdsCarousel: boolean,
) {
  const resolved = resolveMultiImageLayout(type, draft.layout, holdsCarousel);
  const sendGrid = type === 'imageGrid' || multiImageUses(resolved, 'grid') || !gridSettingsEqual(draft, baseline);
  const sendCarousel = type === 'imageCarousel' || multiImageUses(resolved, 'carousel') || !carouselSettingsEqual(draft, baseline);
  return multiImageChange({
    layout: draft.layout,
    grid: sendGrid ? { columns: draft.columns, gap: draft.gap, matchHeight: draft.matchHeight, layouts: draft.layouts } : undefined,
    carousel: sendCarousel ? carouselSourceOf(draft, itemIds) : undefined,
    itemIds,
    constrained: draft.constrained,
    defaultAspectRatio: draft.aspect,
  });
}

const ratioCss = (aspectRatio: string) => (
  aspectRatio === 'original' ? 'var(--project-image-original-ratio, 1 / 1)' : aspectRatio.replace(':', ' / ')
);

const ratioNumCss = (aspectRatio: string) => {
  if (aspectRatio === 'original') return 'var(--project-image-original-ratio-num, 1)';
  const [width, height] = aspectRatio.split(':').map(Number);
  return width && height ? String(width / height) : '1';
};

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const transitions = new WeakMap<HTMLElement, { generation: number; frame: number; animation?: Animation; layout?: MultiImageLayout }>();

export const pendingMultiImageLayout = (target: HTMLElement): MultiImageLayout => transitions.get(target)?.layout ?? layoutOf(target);

const visibleImages = (target: HTMLElement) => [...target.querySelectorAll<HTMLImageElement>('img.project-image-grid__image')]
  .filter((image) => image.getClientRects().length > 0);

export function switchMultiImageLayout(target: HTMLElement, layout: MultiImageLayout, animate: boolean): void {
  const state = transitions.get(target) ?? { generation: 0, frame: 0 };
  transitions.set(target, state);
  state.generation += 1;
  const generation = state.generation;
  cancelAnimationFrame(state.frame);
  const settle = () => {
    state.animation?.cancel();
    state.animation = undefined;
    state.layout = undefined;
    target.style.removeProperty('height');
    target.style.removeProperty('opacity');
  };
  const swap = () => {
    applyMultiImageLayout(target, layout);
    window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: target } }));
    refreshProjectCropCovers(target);
    window.dispatchEvent(new CustomEvent('vcd:dev-frame-changed', { detail: { target } }));
  };
  if (!animate || reducedMotion() || typeof target.animate !== 'function') {
    settle();
    if (layoutOf(target) !== layout) swap();
    return;
  }
  const current = state.animation ? Number(getComputedStyle(target).opacity) : 1;
  state.layout = layout;
  const fromHeight = target.getBoundingClientRect().height;
  state.animation?.cancel();
  target.style.height = `${fromHeight}px`;
  target.style.opacity = '0';
  const fadeOut = target.animate([{ opacity: current }, { opacity: 0 }], { duration: FRAME_FADE_MS * current, easing: FADE_EASING });
  state.animation = fadeOut;
  fadeOut.finished.then(() => {
    if (generation !== state.generation) return;
    if (layoutOf(target) !== layout) swap();
    target.style.removeProperty('height');
    const toHeight = target.getBoundingClientRect().height;
    target.style.height = `${fromHeight}px`;
    const growing = toHeight >= fromHeight;
    const start = performance.now();
    const step = (now: number) => {
      if (generation !== state.generation) return;
      const ms = now - start;
      const t = growing
        ? easeOutCubic(ms / BIO_REVEAL_DURATION)
        : easeInOutCubic((ms - HEIGHT_DELAY_MS) / (BIO_REVEAL_DURATION - HEIGHT_DELAY_MS));
      target.style.height = `${fromHeight + (toHeight - fromHeight) * Math.max(0, t)}px`;
      if (ms < BIO_REVEAL_DURATION) {
        state.frame = requestAnimationFrame(step);
        return;
      }
      target.style.removeProperty('height');
      const ready = Promise.all(visibleImages(target).map(frameArrival));
      const timeout = new Promise<void>((resolve) => { window.setTimeout(resolve, REVEAL_GRACE_MS); });
      void Promise.race([ready, timeout]).then(() => {
        if (generation !== state.generation) return;
        state.frame = requestAnimationFrame(() => {
          if (generation !== state.generation) return;
          target.style.removeProperty('opacity');
          const fadeIn = target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FRAME_FADE_MS, easing: FADE_EASING });
          state.animation = fadeIn;
          fadeIn.finished.then(() => {
            if (generation !== state.generation) return;
            state.animation = undefined;
            state.layout = undefined;
          }, () => undefined);
        });
      });
    };
    state.frame = requestAnimationFrame(step);
  }, () => undefined);
}

const titleWord = (layout: MultiImageLayout) => (layout === 'grid' ? 'Grid' : 'Carousel');

function setPanelTitle(title: HTMLElement | null, word: string, animate = true): void {
  if (!title || (title.dataset.miTitle ?? title.textContent) === word) return;
  title.dataset.miTitle = word;
  title.getAnimations().forEach((animation) => animation.cancel());
  if (!animate || reducedMotion() || typeof title.animate !== 'function') {
    title.textContent = word;
    return;
  }
  const style = getComputedStyle(document.documentElement);
  const duration = (Number.parseFloat(style.getPropertyValue('--icon-swap-dur')) || 250) / 2;
  const easing = style.getPropertyValue('--icon-swap-ease').trim() || 'ease-in-out';
  const blur = style.getPropertyValue('--icon-swap-blur').trim() || '2px';
  const out = title.animate([{ opacity: 1, filter: 'blur(0)' }, { opacity: 0, filter: `blur(${blur})` }], { duration, easing });
  out.finished.then(() => {
    title.textContent = title.dataset.miTitle ?? word;
    title.animate([{ opacity: 0, filter: `blur(${blur})` }, { opacity: 1, filter: 'blur(0)' }], { duration, easing });
  }, () => undefined);
}

export const mountProjectMultiImageTuners = () => onPageLoad(() => {
  const pageScope = createPageScope();

  const initTuner = (tuner: HTMLElement) => {
    if (tuner.dataset.initialized === 'true') return;
    tuner.dataset.initialized = 'true';

    const query = <T extends HTMLElement>(selector: string) => tuner.querySelector<T>(selector);
    const queryAll = <T extends HTMLElement>(selector: string) => [...tuner.querySelectorAll<T>(selector)];
    const panelTitle = tuner.closest<HTMLElement>('[data-dev-panel-key]')?.querySelector<HTMLElement>('.dev-overlay__title') ?? null;
    const viewportButtons = queryAll<HTMLButtonElement>('[data-mi-viewport]');
    const layoutField = query('[data-mi-layout-field]');
    const layoutButtons = queryAll<HTMLButtonElement>('[data-mi-layout]');
    const layoutClear = query<HTMLButtonElement>('[data-mi-layout-clear]');
    const orderClear = query<HTMLButtonElement>('[data-mi-order-clear]');
    const addButton = query<HTMLButtonElement>('[data-mi-add]');
    const gridGroup = query('[data-mi-group="grid"]');
    const carouselGroup = query('[data-mi-group="carousel"]');
    const columnsSelect = query<HTMLSelectElement>('[data-mi-columns]');
    const gapButtons = queryAll<HTMLButtonElement>('[data-mi-gap]');
    const matchHeightInput = query<HTMLInputElement>('[data-mi-match-height]');
    const orientationButtons = queryAll<HTMLButtonElement>('[data-mi-orientation]');
    const dotsSelect = query<HTMLSelectElement>('[data-mi-dots-placement]');
    const maxSelect = query<HTMLSelectElement>('[data-mi-max-vh]');
    const heightSelect = query<HTMLSelectElement>('[data-mi-height-mode]');
    const pinnedInput = query<HTMLInputElement>('[data-mi-scroll-pinned]');
    const constrainedSelect = query<HTMLSelectElement>('[data-mi-constrained]');
    const aspectSelect = query<HTMLSelectElement>('[data-mi-aspect-ratio]');
    const visibleBoard = query('[data-mi-visible]');
    const parkingBoard = query('[data-mi-parking]');
    const makeSingleButton = query<HTMLButtonElement>('[data-mi-make-single]');
    const cancelButton = query<HTMLButtonElement>('[data-mi-cancel]');
    const revertButton = query<HTMLButtonElement>('[data-mi-revert]');
    const saveButton = query<HTMLButtonElement>('[data-mi-save]');
    const status = query('[data-mi-status]');
    if (
      !viewportButtons.length || !layoutField || layoutButtons.length !== 2 || !layoutClear || !gridGroup || !carouselGroup
      || !columnsSelect || !gapButtons.length || !matchHeightInput || !orientationButtons.length || !dotsSelect || !maxSelect
      || !heightSelect || !pinnedInput || !constrainedSelect || !aspectSelect || !visibleBoard || !parkingBoard || !orderClear || !addButton
      || !makeSingleButton || !cancelButton || !revertButton || !saveButton || !status
    ) return;

    let editTarget: HTMLElement | null = null;
    let type: MultiImageType = 'imageGrid';
    let nested = false;
    let holdsCarousel = false;
    let catalog: CatalogItem[] = [];
    let itemIds: string[] = [];
    let selectedViewport: ImageViewport = matchCarouselViewport();
    let shownViewport: ImageViewport = selectedViewport;
    let saved: MultiImageDraft | null = null;
    let draft: MultiImageDraft | null = null;
    let liveApply = false;
    let animateLayout = false;
    const localHistory = createHistory();
    let unregisterHistoryScope: (() => void) | null = null;
    let unpinTarget: (() => void) | null = null;
    let historyReady = false;
    let lastHistorySnapshot: HistorySnapshot | null = null;
    let openingSnapshot: HistorySnapshot | null = null;
    const diskBaselines = new Map<string, MultiImageDraft>();

    const pendingIdFor = (target: HTMLElement) => devEditPendingId('multiImage', target);
    const pathOf = (target: HTMLElement) => parse<Array<string | number>>(target.dataset.devGridPath || target.dataset.devCarouselPath, []);
    const resolvedOf = (value: MultiImageDraft) => resolveMultiImageLayout(type, value.layout, holdsCarousel);
    const layoutAtSelected = () => (draft ? resolvedOf(draft)[selectedViewport] : 'grid');
    const bp = () => draft!.carousel.byViewport[selectedViewport];

    const closePanel = () => {
      const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
      if (!panel || panel.hidden) return;
      panel.hidden = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', { detail: { panel } }));
    };

    const applyBleed = (target: HTMLElement, value: MultiImageDraft, placement: MultiImagePlacement, resolved: ResolvedMultiImageLayout) => {
      const mobileVisible = placement.mobile.visible;
      multiImageItems(target).forEach((item) => {
        const eligible = multiImageMobileBleed({
          layout: resolved.mobile,
          constrainedMobile: value.constrained.mobile,
          columnsMobile: Math.max(1, value.columns.mobile),
          matchHeight: value.matchHeight,
          mobileVisible,
          id: item.dataset.gridItemId || '',
          maxVh: Number(item.dataset.maxVh) || null,
        });
        item.dataset.mobileBleedEligible = eligible ? 'true' : 'false';
        item.querySelectorAll<HTMLElement>('[data-multi-image] [data-carousel-slide], [data-multi-image] [data-carousel-caption]').forEach((slide) => {
          slide.dataset.mobileBleedEligible = eligible && !slide.dataset.maxVh ? 'true' : 'false';
        });
      });
      target.querySelectorAll<HTMLElement>(':scope > [data-carousel-caption-slot] > [data-carousel-caption]').forEach((caption) => {
        const slide = multiImageItems(target).find((item) => item.dataset.gridItemId === caption.dataset.carouselItemId);
        if (slide) caption.dataset.mobileBleedEligible = slide.dataset.mobileBleedEligible ?? 'false';
      });
    };

    const applyAspect = (target: HTMLElement, aspect: string) => {
      target.dataset.devGridDefaultAspect = aspect;
      target.dataset.devCarouselDefaultAspect = aspect;
      multiImageItems(target).forEach((item) => {
        if (item.querySelector(':scope > [data-multi-image]')) return;
        item.dataset.devGridDefaultAspect = aspect;
        if (item.dataset.devHasOwnVariants === 'true') return;
        IMAGE_VIEWPORTS.forEach((viewport) => {
          item.style.setProperty(`--project-image-ratio-${viewport}`, ratioCss(aspect));
          item.style.setProperty(`--project-image-ratio-num-${viewport}`, ratioNumCss(aspect));
          item.style.setProperty(`--project-image-x-${viewport}`, '0%');
          item.style.setProperty(`--project-image-y-${viewport}`, '0%');
          item.style.setProperty(`--project-image-zoom-${viewport}`, '1');
        });
        item.dataset.devImageVariants = JSON.stringify(Object.fromEntries(IMAGE_VIEWPORTS.map((viewport) => [
          viewport, { aspectRatio: aspect, x: 0, y: 0, zoom: 1 },
        ])));
      });
    };

    const applyToTarget = (target: HTMLElement, value: MultiImageDraft, previewViewport: ImageViewport, animate: boolean) => {
      const ids = readCatalog(target).map((item) => item.id);
      const targetType = multiImageTypeOf(target);
      const resolved = resolveMultiImageLayout(targetType, value.layout, multiImageHoldsCarousel(target));
      IMAGE_VIEWPORTS.forEach((viewport) => {
        target.style.setProperty(`--project-image-grid-columns-${viewport}`, String(value.columns[viewport]));
        target.style.setProperty(`--project-image-grid-gap-${viewport}`, imageGridGapCss(value.gap[viewport]));
      });
      for (const part of imageGridConstrainedStyle(value.constrained).split(';')) {
        const colon = part.indexOf(':');
        if (colon < 0) continue;
        const key = part.slice(0, colon).trim();
        const declared = part.slice(colon + 1).trim();
        if (key && declared) target.style.setProperty(key, declared);
      }
      target.dataset.matchHeight = value.matchHeight ? 'true' : 'false';
      Object.assign(target.dataset, {
        devGridColumns: JSON.stringify(value.columns),
        devGridGap: JSON.stringify(value.gap),
        devGridConstrained: JSON.stringify(value.constrained),
        devCarouselConstrained: JSON.stringify(value.constrained),
        devGridMatchHeight: value.matchHeight ? 'true' : 'false',
        devGridLayouts: JSON.stringify(value.layouts),
      });
      if (!isNested(target)) target.dataset.devLayout = JSON.stringify(value.layout);
      if (isMixedMultiImageLayout(resolved)) target.dataset.multiImageLayout = JSON.stringify(resolved);
      else delete target.dataset.multiImageLayout;
      applyAspect(target, value.aspect);
      const placement = placementOf(targetType, value, ids);
      multiImageItems(target).forEach((item) => applyMultiImagePlacement(item, placement));
      const source = multiImageCarouselSource(targetType, carouselSourceOf(value, ids), ids, placement);
      target.dataset.carouselSettings = JSON.stringify(source);
      target.dataset.devCarouselSettings = JSON.stringify(source);
      applyBleed(target, value, placement, resolved);
      const inForce = resolved[matchCarouselViewport()];
      if (inForce !== pendingMultiImageLayout(target)) switchMultiImageLayout(target, inForce, animate);
      target.classList.toggle('project-image-grid--match-height', layoutOf(target) === 'grid' && value.matchHeight);
      target.dataset.carouselTunerPreview = 'true';
      applyCarouselViewportSettings(target, resolved[previewViewport] === 'carousel' ? previewViewport : matchCarouselViewport());
      window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: target } }));
      refreshProjectCropCovers(target);
    };

    const applyLive = () => {
      if (!liveApply || !editTarget || !draft) return;
      applyToTarget(editTarget, draft, selectedViewport, animateLayout);
    };

    const snapshotDraft = (): HistorySnapshot => ({ ...cloneDraft(draft!), viewport: selectedViewport });
    const contentOf = (snapshot: HistorySnapshot): MultiImageDraft => {
      const { viewport: _viewport, ...content } = snapshot;
      return content;
    };

    const restoreDraftSnapshot = (snapshot: HistorySnapshot) => {
      selectedViewport = snapshot.viewport;
      draft = cloneDraft(contentOf(snapshot));
      lastHistorySnapshot = structuredClone(snapshot);
      const wasLive = liveApply;
      liveApply = true;
      renderDraft();
      liveApply = wasLive;
    };

    const clearPreview = (target: HTMLElement) => {
      delete target.dataset.carouselTunerPreview;
      applyCarouselViewportSettings(target, matchCarouselViewport());
      window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: target } }));
    };

    const restoreTarget = (target: HTMLElement, value: MultiImageDraft) => {
      applyToTarget(target, value, matchCarouselViewport(), false);
      clearPreview(target);
    };

    const stage = (target: HTMLElement, value: MultiImageDraft) => {
      const pendingId = pendingIdFor(target);
      const baseline = cloneDraft(diskBaselines.get(pendingId) ?? readMultiImageDraft(target));
      if (!diskBaselines.has(pendingId)) diskBaselines.set(pendingId, cloneDraft(baseline));
      if (draftsEqual(value, baseline)) {
        window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id: pendingId } }));
        return;
      }
      const ids = readCatalog(target).map((item) => item.id);
      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: pendingId,
          kind: 'multiImage',
          payload: {
            document: target.dataset.devDocument,
            path: pathOf(target),
            ...multiImageDraftChange(multiImageTypeOf(target), value, baseline, ids, multiImageHoldsCarousel(target)),
          },
          revert: () => {
            restoreTarget(target, baseline);
            if (editTarget === target) {
              saved = cloneDraft(baseline);
              draft = cloneDraft(baseline);
              openingSnapshot = snapshotDraft();
              lastHistorySnapshot = snapshotDraft();
              localHistory.clear();
              renderDraft();
            }
          },
        },
      }));
    };

    const removals: HistoryCommand[] = [];

    const removeFromPage = (id: string) => {
      const target = editTarget;
      if (!target || !draft) return;
      if (itemIds.length <= 1) {
        status.textContent = 'Keep at least one image, or delete the whole section.';
        return;
      }
      const documentKey = target.dataset.devDocument || '';
      const path = pathOf(target);
      if (!documentKey || !path.length) return;
      const pendingId = pendingIdFor(target);
      const removalId = `media-remove:${pendingId}:${id}`;
      const remaining = itemIds.filter((entry) => entry !== id);
      const beforeDraft = cloneDraft(draft);
      const revertDraft = cloneDraft(diskBaselines.get(pendingId) ?? draft);
      const afterDraft = cloneDraft(draft);
      IMAGE_VIEWPORTS.forEach((viewport) => {
        const visible = afterDraft.layouts[viewport]?.visible;
        if (visible) afterDraft.layouts[viewport] = { visible: visible.filter((entry) => entry !== id) };
        const breakpoint = afterDraft.carousel.byViewport[viewport];
        breakpoint.visible = breakpoint.visible.filter((entry) => entry !== id);
        if (!breakpoint.visible.length) breakpoint.visible = [...remaining];
      });
      let removedNodes: Array<{ node: HTMLElement; parent: HTMLElement | null; next: Element | null }> = [];

      const reinsert = () => [...removedNodes].reverse().forEach(({ node, parent, next }) => {
        if (!parent) return;
        if (next && next.parentElement === parent) parent.insertBefore(node, next);
        else parent.append(node);
      });
      const beforeItems = { devGridItems: target.dataset.devGridItems, devCarouselItems: target.dataset.devCarouselItems };
      const afterItems = Object.fromEntries(Object.entries(beforeItems).map(([key, raw]) => [
        key, raw === undefined ? raw : JSON.stringify(parse<Array<{ id?: unknown }>>(raw, []).filter((item) => item?.id !== id)),
      ])) as typeof beforeItems;
      const writeItems = (items: typeof beforeItems) => Object.entries(items).forEach(([key, raw]) => {
        if (raw === undefined) delete target.dataset[key];
        else target.dataset[key] = raw;
      });
      const show = (items: typeof beforeItems, value: MultiImageDraft) => {
        writeItems(items);
        if (editTarget === target && liveApply) {
          catalog = readCatalog(target);
          itemIds = catalog.map((item) => item.id);
          saved = cloneDraft(value);
          draft = cloneDraft(value);
          localHistory.clear();
          openingSnapshot = snapshotDraft();
          lastHistorySnapshot = snapshotDraft();
          renderDraft();
        } else {
          restoreTarget(target, value);
        }
        stage(target, value);
      };
      const remove = () => {
        removedNodes = [...target.querySelectorAll<HTMLElement>(
          `[data-grid-item-id="${CSS.escape(id)}"], [data-carousel-item-id="${CSS.escape(id)}"]`,
        )].map((node) => ({ node, parent: node.parentElement, next: node.nextElementSibling }));
        removedNodes.forEach(({ node }) => node.remove());
        show(afterItems, afterDraft);
        window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
          detail: {
            id: removalId,
            kind: 'media-remove',
            payload: { document: documentKey, action: 'removeMediaItem', path, itemId: id },
            revert: () => {
              reinsert();
              writeItems(beforeItems);
              if (editTarget === target) {
                catalog = readCatalog(target);
                itemIds = catalog.map((item) => item.id);
                saved = cloneDraft(revertDraft);
                draft = cloneDraft(revertDraft);
                renderDraft();
              }
              restoreTarget(target, revertDraft);
            },
          },
        }));
      };
      const undo = () => {
        reinsert();
        window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id: removalId } }));
        show(beforeItems, beforeDraft);
      };
      const isRelevant = () => pageHistory.isCurrentUndo(undo) && !(editTarget === target && liveApply && localHistory.canUndo);

      remove();
      const command = { label: 'Remove image', undo, redo: remove };
      removals.push(command);
      pageHistory.push(command);
      window.dispatchEvent(new CustomEvent('vcd:edit-toast', {
        detail: {
          message: 'Image removed',
          icon: 'delete',
          isRelevant,
          action: {
            label: 'Undo',
            run: async () => {
              if (!isRelevant() || !await pageHistory.undoIfCurrent(undo)) throw new Error('Use the page’s undo shortcut to step back to this edit.');
            },
          },
        },
      }));
    };

    const insertIdAt = (list: string[], id: string, beforeId: string | null) => {
      const without = list.filter((entry) => entry !== id);
      const index = beforeId ? without.indexOf(beforeId) : -1;
      if (index < 0) without.push(id);
      else without.splice(index, 0, id);
      return without;
    };

    const ensureCarouselOverride = () => {
      if (selectedViewport === 'desktop' || bp().overridden) return;
      const inherited = draft!.carousel.byViewport[parentViewport(selectedViewport)!];
      draft!.carousel.byViewport[selectedViewport] = { ...inherited, visible: [...inherited.visible], overridden: true };
    };

    const visibleAtSelected = () => (type === 'imageGrid'
      ? resolveMultiImagePlacement(itemIds, { layouts: draft!.layouts })[selectedViewport].visible
      : bp().visible);

    const canPark = (id: string) => {
      if (type === 'imageGrid') return true;
      const visible = visibleAtSelected();
      return !(visible.length <= 1 && visible.includes(id));
    };

    const moveItem = (id: string, destination: BoardZone, beforeId: string | null) => {
      if (destination === 'parking' && !canPark(id)) {
        status.textContent = 'Keep at least one image in the carousel.';
        renderBoard();
        return;
      }
      if (type === 'imageGrid') {
        const current = visibleAtSelected();
        draft!.layouts[selectedViewport] = {
          visible: destination === 'parking' ? current.filter((entry) => entry !== id) : insertIdAt(current, id, beforeId),
        };
      } else {
        ensureCarouselOverride();
        followCarouselOrder(draft!, selectedViewport, () => {
          bp().visible = destination === 'parking' ? bp().visible.filter((entry) => entry !== id) : insertIdAt(bp().visible, id, beforeId);
        });
      }
      localHistory.breakGroup();
      renderDraft();
    };

    const thumbs = new Map<string, HTMLElement>();
    const boardOf = (zone: BoardZone) => (zone === 'visible' ? visibleBoard : parkingBoard);
    const thumbsIn = (zone: BoardZone) => [...boardOf(zone).children] as HTMLElement[];
    const idOf = (node: HTMLElement) => node.dataset.miItemId || '';
    const zoneOf = (node: HTMLElement): BoardZone => (node.parentElement === parkingBoard ? 'parking' : 'visible');
    const spotOf = (node: HTMLElement): BoardSpot => ({ zone: zoneOf(node), index: thumbsIn(zoneOf(node)).indexOf(node) });
    const parkSpot = (node: HTMLElement): BoardSpot => ({
      zone: 'parking',
      index: parkingIndex(itemIds, thumbsIn('parking').map(idOf), idOf(node)),
    });

    const syncToggle = (node: HTMLElement) => {
      const button = node.querySelector<HTMLButtonElement>('[data-mi-toggle]');
      if (!button) return;
      const parked = zoneOf(node) === 'parking';
      const imageName = node.querySelector('.project-multi-image-tuner__handle')?.getAttribute('aria-label') || idOf(node);
      const label = `${parked ? 'Show' : 'Hide'} ${imageName}`;
      if (button.getAttribute('aria-label') !== label) {
        button.setAttribute('aria-label', label);
        button.innerHTML = sizeIcon(parked ? eyeIcon : eyeOffIcon, 10);
      }
      button.disabled = !parked && !canPark(idOf(node));
    };
    const syncToggles = () => thumbs.forEach(syncToggle);

    const keepFocus = (mutate: () => void) => {
      const active = tuner.ownerDocument.activeElement as HTMLElement | null;
      mutate();
      if (active && tuner.contains(active) && tuner.ownerDocument.activeElement !== active) active.focus({ preventScroll: true });
    };

    const flip = (mutate: () => void) => {
      const nodes = () => [...thumbsIn('visible'), ...thumbsIn('parking')];
      const first = new Map(nodes().map((node) => [node, node.getBoundingClientRect()]));
      first.forEach((_rect, node) => {
        node.style.transition = 'none';
        node.style.transform = '';
      });
      keepFocus(mutate);
      if (reducedMotion()) return;
      const moving = nodes().filter((node) => {
        const from = first.get(node);
        if (!from || node.classList.contains('is-slot')) return false;
        const to = node.getBoundingClientRect();
        const dx = from.left - to.left;
        const dy = from.top - to.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return false;
        node.style.transform = `translate(${dx}px, ${dy}px)`;
        return true;
      });
      if (!moving.length) return;
      void visibleBoard.offsetWidth;
      requestAnimationFrame(() => moving.forEach((node) => {
        node.style.transition = `transform ${REORDER_TIMING.FLIP_REPOSITION_MS}ms ${BOARD_EASING}`;
        node.style.transform = '';
      }));
    };

    const place = (node: HTMLElement, spot: BoardSpot) => {
      const board = boardOf(spot.zone);
      const before = thumbsIn(spot.zone).filter((entry) => entry !== node)[spot.index] ?? null;
      if (node.parentElement === board && node.nextElementSibling === before) return false;
      flip(() => board.insertBefore(node, before));
      return true;
    };

    const commitMove = (node: HTMLElement, origin: BoardSpot) => {
      const spot = spotOf(node);
      if (spot.zone === origin.zone && (spot.zone === 'parking' || spot.index === origin.index)) return false;
      const next = node.nextElementSibling as HTMLElement | null;
      moveItem(idOf(node), spot.zone, spot.zone === 'visible' && next ? idOf(next) : null);
      return true;
    };

    const announceSpot = (node: HTMLElement) => {
      const spot = spotOf(node);
      status.textContent = spot.zone === 'parking'
        ? 'Parking lot'
        : `Position ${spot.index + 1} of ${thumbsIn('visible').length}`;
    };

    const settling = new Map<HTMLElement, Animation>();

    const markBoardDragging = (root: HTMLElement) => {
      root.toggleAttribute('data-image-board-dragging', Boolean(root.querySelector('.project-multi-image-tuner__avatar')));
    };

    const settle = (node: HTMLElement, avatar: HTMLElement) => {
      const root = avatar.ownerDocument.documentElement;
      const done = () => {
        settling.delete(node);
        avatar.remove();
        markBoardDragging(root);
        node.classList.remove('is-slot');
      };
      const to = node.getBoundingClientRect();
      if (reducedMotion() || typeof avatar.animate !== 'function' || !to.width) {
        done();
        return;
      }
      const base = { left: parseFloat(avatar.style.left), top: parseFloat(avatar.style.top), width: parseFloat(avatar.style.width), height: parseFloat(avatar.style.height) };
      const scale = getComputedStyle(avatar).scale;
      const translate = avatar.style.translate || '0px 0px';
      avatar.style.transition = 'none';
      avatar.classList.remove('is-lifted');
      const landing = `${to.left + to.width / 2 - (base.left + base.width / 2)}px ${to.top + to.height / 2 - (base.top + base.height / 2)}px`;
      const animation = avatar.animate([
        { translate, scale: scale === 'none' ? '1' : scale },
        { translate: landing, scale: `${to.width / base.width} ${to.height / base.height}` },
      ], { duration: REORDER_TIMING.FLIP_REPOSITION_MS, easing: BOARD_EASING, fill: 'forwards' });
      settling.set(node, animation);
      animation.finished.then(done, done);
    };

    type PointerDrag = {
      node: HTMLElement;
      pointerId: number;
      startX: number;
      startY: number;
      x: number;
      y: number;
      origin: BoardSpot;
      originNext: Element | null;
      avatar: HTMLElement | null;
      frame: number;
    };
    let drag: PointerDrag | null = null;
    let grab: { node: HTMLElement; origin: BoardSpot; originNext: Element | null } | null = null;

    const markDropTarget = (zone: BoardZone | null) => {
      visibleBoard.classList.toggle('is-drop-target', zone === 'visible');
      parkingBoard.classList.toggle('is-drop-target', zone === 'parking');
    };

    const markDropAvailable = (node: HTMLElement | null) => {
      const origin = node && zoneOf(node);
      visibleBoard.classList.toggle('is-drop-available', origin === 'parking');
      parkingBoard.classList.toggle('is-drop-available', !!node && origin === 'visible' && canPark(idOf(node)));
    };

    const zoneAt = (x: number, y: number, id: string): BoardZone | null => {
      const inside = (board: HTMLElement) => {
        const rect = (board.parentElement ?? board).getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      };
      if (inside(visibleBoard)) return 'visible';
      if (inside(parkingBoard) && canPark(id)) return 'parking';
      return null;
    };

    const dragSpot = (node: HTMLElement, zone: BoardZone, x: number, y: number): BoardSpot => {
      if (zone === 'parking') return parkSpot(node);
      const others = thumbsIn('visible').filter((entry) => entry !== node);
      const row = visibleBoard.dataset.miBoardLayout === 'carousel';
      if (zoneOf(node) !== 'visible') {
        const board = visibleBoard.getBoundingClientRect();
        return { zone, index: insertIndexAtPoint(others.map((entry) => entry.getBoundingClientRect()), x, row ? board.top + board.height / 2 : y) };
      }
      const slot = node.getBoundingClientRect();
      const current = thumbsIn('visible').indexOf(node);
      return { zone, index: resolveInsertIndexInGrid(others, x, row ? slot.top + slot.height / 2 : y, current, node) };
    };

    const track = (session: PointerDrag) => {
      if (!session.avatar) return;
      cancelAnimationFrame(session.frame);
      session.frame = 0;
      session.avatar.style.translate = `${session.x - session.startX}px ${session.y - session.startY}px`;
      const zone = zoneAt(session.x, session.y, idOf(session.node));
      markDropTarget(zone);
      if (!zone) return;
      const rect = session.avatar.getBoundingClientRect();
      if (place(session.node, dragSpot(session.node, zone, rect.left + rect.width / 2, rect.top + rect.height / 2))) announceSpot(session.node);
    };

    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag?.avatar) return;
      event.preventDefault();
      event.stopPropagation();
      endDrag(false);
    };

    const lift = (session: PointerDrag) => {
      const rect = session.node.getBoundingClientRect();
      const avatar = tuner.ownerDocument.createElement('div');
      avatar.className = 'project-multi-image-tuner__avatar';
      avatar.setAttribute('popover', 'manual');
      const image = session.node.querySelector('img');
      if (image) avatar.append(image.cloneNode());
      Object.assign(avatar.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      tuner.append(avatar);
      avatar.showPopover();
      markBoardDragging(avatar.ownerDocument.documentElement);
      session.avatar = avatar;
      markDropAvailable(session.node);
      session.node.classList.add('is-slot');
      new Set([document, tuner.ownerDocument]).forEach((doc) => doc.addEventListener('keydown', onEscape, true));
      requestAnimationFrame(() => avatar.classList.add('is-lifted'));
    };

    const endDrag = (commit: boolean) => {
      const session = drag;
      if (!session) return;
      drag = null;
      cancelAnimationFrame(session.frame);
      if (tuner.hasPointerCapture?.(session.pointerId)) tuner.releasePointerCapture(session.pointerId);
      new Set([document, tuner.ownerDocument]).forEach((doc) => doc.removeEventListener('keydown', onEscape, true));
      markDropAvailable(null);
      if (!session.avatar) return;
      if (commit) {
        track(session);
        commitMove(session.node, session.origin);
      } else {
        flip(() => boardOf(session.origin.zone).insertBefore(session.node, session.originNext));
        status.textContent = 'Move cancelled';
      }
      markDropTarget(null);
      settle(session.node, session.avatar);
    };

    const endGrab = (commit: boolean) => {
      const session = grab;
      if (!session) return;
      grab = null;
      markDropTarget(null);
      markDropAvailable(null);
      session.node.classList.remove('is-grabbed');
      if (commit) {
        keepFocus(() => commitMove(session.node, session.origin));
        status.textContent = 'Dropped';
        return;
      }
      flip(() => boardOf(session.origin.zone).insertBefore(session.node, session.originNext));
      status.textContent = 'Move cancelled';
    };

    const onThumbKey = (node: HTMLElement, event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || drag) return;
      if ((event.target as Element).closest('.project-multi-image-tuner__tools')) return;
      const { key } = event;
      const toggle = key === ' ' || key === 'Enter';
      if (!grab) {
        if (!toggle) return;
        event.preventDefault();
        grab = { node, origin: spotOf(node), originNext: node.nextElementSibling };
        markDropAvailable(node);
        node.classList.add('is-grabbed');
        status.textContent = 'Picked up';
        return;
      }
      if (grab.node !== node) return;
      if (toggle || key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        endGrab(toggle);
        return;
      }
      if (!isBoardKey(key)) return;
      event.preventDefault();
      event.stopPropagation();
      const visibleCount = thumbsIn('visible').length;
      const rowLength = visibleBoard.dataset.miBoardLayout === 'grid' ? Number(visibleBoard.dataset.miBoardColumns) || 1 : Math.max(visibleCount, 1);
      const next = boardStep(spotOf(node), key, { visibleCount, rowLength, parkIndex: parkSpot(node).index });
      if (!next || (next.zone === 'parking' && !canPark(idOf(node)))) return;
      if (place(node, next)) {
        markDropTarget(next.zone);
        announceSpot(node);
      }
    };

    const makeThumb = (item: CatalogItem) => {
      const node = document.createElement('div');
      node.className = 'project-multi-image-tuner__thumb';
      node.dataset.miItemId = item.id;
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'project-multi-image-tuner__handle';
      const image = document.createElement('img');
      image.alt = '';
      image.draggable = false;
      const grip = document.createElement('span');
      grip.className = 'project-multi-image-tuner__tool project-multi-image-tuner__grip';
      grip.setAttribute('aria-hidden', 'true');
      grip.innerHTML = sizeIcon(gripIcon, 12);
      handle.append(image, grip);
      const tool = (label: string, icon: string, onClick: () => void) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'project-multi-image-tuner__tool';
        button.setAttribute('aria-label', label);
        button.innerHTML = sizeIcon(icon, 10);
        pageScope.listen(button, 'click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (drag) return;
          endGrab(false);
          onClick();
        });
        return button;
      };
      const tools = document.createElement('div');
      tools.className = 'project-multi-image-tuner__tools';
      const toggle = tool('Hide', eyeOffIcon, () => {
        const destination: BoardZone = zoneOf(node) === 'visible' ? 'parking' : 'visible';
        if (destination === 'parking' && !canPark(item.id)) return;
        flip(() => moveItem(item.id, destination, null));
        announceSpot(node);
      });
      toggle.dataset.miToggle = '';
      const removeButton = tool('Remove image', xIcon, () => removeFromPage(item.id));
      removeButton.classList.add('project-multi-image-tuner__remove');
      tools.append(toggle, removeButton);
      node.append(handle, tools);
      pageScope.listen(node, 'pointerdown', (event) => {
        if (drag || grab || event.button !== 0 || !event.isPrimary) return;
        const target = event.target as Element;
        if (tools.contains(target)) return;
        const scrollableRow = node.parentElement === visibleBoard && visibleBoard.dataset.miBoardLayout === 'carousel';
        if (event.pointerType === 'touch' && scrollableRow && !grip.contains(target)) return;
        settling.get(node)?.finish();
        drag = {
          node, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
          origin: spotOf(node), originNext: node.nextElementSibling, avatar: null, frame: 0,
        };
        tuner.setPointerCapture(event.pointerId);
      });
      pageScope.listen(node, 'keydown', (event) => onThumbKey(node, event));
      pageScope.listen(node, 'focusout', () => queueMicrotask(() => {
        if (grab?.node === node && !node.contains(tuner.ownerDocument.activeElement)) endGrab(false);
      }));
      return node;
    };

    pageScope.listen(tuner, 'pointermove', (event) => {
      const session = drag;
      if (!session || event.pointerId !== session.pointerId) return;
      session.x = event.clientX;
      session.y = event.clientY;
      if (!session.avatar) {
        if (Math.hypot(session.x - session.startX, session.y - session.startY) < BOARD_LIFT_DISTANCE) return;
        lift(session);
      }
      event.preventDefault();
      if (!session.frame) session.frame = requestAnimationFrame(() => track(session));
    });
    pageScope.listen(tuner, 'pointerup', (event) => {
      if (drag && event.pointerId === drag.pointerId) endDrag(true);
    });
    pageScope.listen(tuner, 'pointercancel', (event) => {
      if (drag && event.pointerId === drag.pointerId) endDrag(false);
    });
    pageScope.listen(tuner, 'lostpointercapture', (event) => {
      if (drag && event.pointerId === drag.pointerId) endDrag(false);
    });

    const thumbFor = (item: CatalogItem) => {
      const node = thumbs.get(item.id) ?? makeThumb(item);
      thumbs.set(item.id, node);
      const image = node.querySelector('img')!;
      if (image.getAttribute('src') !== item.src) image.src = item.src;
      node.querySelector('.project-multi-image-tuner__handle')!.setAttribute('aria-label', item.alt || item.id);
      return node;
    };

    const frameRatio = (id: string) => {
      const item = editTarget && multiImageItems(editTarget).find((entry) => entry.dataset.gridItemId === id);
      if (!item) return 1;
      const style = getComputedStyle(item);
      const chain = IMAGE_VIEWPORTS.slice(0, IMAGE_VIEWPORTS.indexOf(selectedViewport) + 1).reverse();
      for (const viewport of chain) {
        const ratio = Number.parseFloat(style.getPropertyValue(`--project-image-ratio-num-${viewport}`));
        if (ratio > 0) return ratio;
      }
      return 1;
    };

    const syncChildren = (board: HTMLElement, nodes: HTMLElement[]) => {
      nodes.forEach((node, index) => {
        if (board.children[index] !== node) board.insertBefore(node, board.children[index] ?? null);
      });
      while (board.children.length > nodes.length) board.lastElementChild!.remove();
    };

    const renderBoard = () => {
      const byId = new Map(catalog.map((item) => [item.id, item]));
      [...thumbs.keys()].forEach((id) => { if (!byId.has(id)) thumbs.delete(id); });
      const visible = visibleAtSelected();
      const visibleSet = new Set(visible);
      const columns = String(draft!.columns[selectedViewport]);
      const share = BOARD_GAP_SHARE[selectedViewport] * (draft!.gap[selectedViewport] === 'half' ? 0.5 : 1);
      const layout = layoutAtSelected();
      const slotRatio = String(frameRatio(visible[0] ?? itemIds[0] ?? ''));
      for (const board of [visibleBoard, parkingBoard]) {
        board.dataset.miBoardLayout = layout;
        board.dataset.miBoardColumns = columns;
        board.style.setProperty('--mi-columns', columns);
        board.style.setProperty('--mi-gap', `calc(var(--dev-panel-width) * ${share})`);
        board.style.setProperty('--mi-ratio', slotRatio);
      }
      const items = (ids: string[]) => ids.map((id) => byId.get(id)).filter((item): item is CatalogItem => !!item).map(thumbFor);
      keepFocus(() => {
        syncChildren(visibleBoard, items(visible));
        syncChildren(parkingBoard, items(itemIds.filter((id) => !visibleSet.has(id))));
      });
      thumbs.forEach((node, id) => node.style.setProperty('--mi-ratio', String(frameRatio(id))));
      syncToggles();
    };

    const pressed = (button: HTMLButtonElement, on: boolean, className = 'is-active') => {
      button.classList.toggle(className, on);
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
    };

    const renderDraft = (repaint = true) => {
      if (!draft) return;
      if (repaint) {
        const layout = layoutAtSelected();
        viewportButtons.forEach((button) => pressed(button, button.dataset.miViewport === selectedViewport));
        layoutField.hidden = nested;
        layoutButtons.forEach((button) => pressed(button, button.dataset.miLayout === layout, 'is-selected'));
        layoutClear.hidden = nested || draft.layout[selectedViewport] === undefined;
        gridGroup.hidden = layout !== 'grid';
        carouselGroup.hidden = layout !== 'carousel';
        columnsSelect.value = String(draft.columns[selectedViewport]);
        gapButtons.forEach((button) => pressed(button, button.dataset.miGap === draft!.gap[selectedViewport], 'is-selected'));
        matchHeightInput.checked = draft.matchHeight;
        orientationButtons.forEach((button) => pressed(button, button.dataset.miOrientation === draft!.carousel.orientation));
        const live = bp();
        dotsSelect.value = live.dotsPlacement;
        maxSelect.value = live.maxHeightVh ? String(live.maxHeightVh) : '';
        heightSelect.value = live.heightMode;
        pinnedInput.checked = live.scrollPinned;
        constrainedSelect.value = String(draft.constrained[selectedViewport]);
        aspectSelect.value = draft.aspect;
        orderClear.hidden = !multiImageOwnsOrder(type, draft, selectedViewport);
        if (liveApply) setPanelTitle(panelTitle, titleWord(layout));
      }
      applyLive();
      if (repaint) renderBoard();
      const snapshot = snapshotDraft();
      if (historyReady && !localHistory.replaying && lastHistorySnapshot
        && JSON.stringify(lastHistorySnapshot) !== JSON.stringify(snapshot)) {
        const before = structuredClone(lastHistorySnapshot);
        const after = structuredClone(snapshot);
        localHistory.push({ label: 'Edit image set', mergeKey: 'multi-image-edit', undo: () => restoreDraftSnapshot(before), redo: () => restoreDraftSnapshot(after) });
      }
      lastHistorySnapshot = snapshot;
    };

    const selectTarget = (target: HTMLElement) => {
      if (editTarget && editTarget !== target) clearPreview(editTarget);
      unpinTarget?.();
      editTarget = target;
      unpinTarget = pinEditedBlock(target);
      type = multiImageTypeOf(target);
      nested = isNested(target);
      holdsCarousel = multiImageHoldsCarousel(target);
      makeSingleButton.hidden = !canConvertCarouselToImage(target);
      liveApply = true;
      localHistory.clear();
      historyReady = false;
      catalog = readCatalog(target);
      itemIds = catalog.map((item) => item.id);
      selectedViewport = matchCarouselViewport();
      shownViewport = selectedViewport;
      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) diskBaselines.set(pendingId, readMultiImageDraft(target));
      saved = readMultiImageDraft(target);
      draft = cloneDraft(saved);
      setPanelTitle(panelTitle, titleWord(layoutAtSelected()), false);
      renderDraft();
      openingSnapshot = snapshotDraft();
      lastHistorySnapshot = structuredClone(openingSnapshot);
      historyReady = true;
      unregisterHistoryScope?.();
      unregisterHistoryScope = registerHistoryScope(tuner, {
        undo: () => (!localHistory.canUndo && removals.some((command) => pageHistory.isCurrentUndo(command.undo))
          ? pageHistory.undo()
          : localHistory.undo()),
        redo: () => (!localHistory.canUndo && !localHistory.canRedo && removals.some((command) => pageHistory.isCurrentRedo(command.redo))
          ? pageHistory.redo()
          : localHistory.redo()),
      }, {
        owns: (owner) => Boolean(owner && tuner.contains(owner)),
      });
    };

    const saveDraft = () => {
      const target = editTarget;
      if (!target || !draft || !saved) return;
      const documentKey = target.dataset.devDocument;
      if (!documentKey || !pathOf(target).length) return;
      const beforePage = openingSnapshot ? structuredClone(openingSnapshot) : snapshotDraft();
      stage(target, draft);
      const afterPage = snapshotDraft();
      if (!pageHistory.replaying && !draftsEqual(contentOf(beforePage), contentOf(afterPage))) {
        const restorePage = (snapshot: HistorySnapshot) => {
          const content = contentOf(snapshot);
          restoreTarget(target, content);
          if (editTarget === target) {
            saved = cloneDraft(content);
            draft = cloneDraft(content);
            selectedViewport = snapshot.viewport;
            openingSnapshot = structuredClone(snapshot);
            lastHistorySnapshot = structuredClone(snapshot);
            localHistory.clear();
            renderDraft(false);
          }
          stage(target, content);
        };
        pageHistory.push({ label: 'Edit image set', undo: () => restorePage(beforePage), redo: () => restorePage(afterPage) });
      }
      saved = cloneDraft(draft);
      closePanel();
    };

    const revertToSaved = (repaint = true) => {
      if (!saved) return;
      draft = cloneDraft(saved);
      localHistory.clear();
      lastHistorySnapshot = snapshotDraft();
      const wasLive = liveApply;
      liveApply = true;
      renderDraft(repaint);
      liveApply = wasLive;
    };

    const finishEditing = () => {
      const target = editTarget;
      if (!target) return;
      revertToSaved(false);
      liveApply = false;
      historyReady = false;
      unregisterHistoryScope?.();
      unregisterHistoryScope = null;
      switchMultiImageLayout(target, layoutOf(target), false);
      clearPreview(target);
      unpinTarget?.();
      unpinTarget = null;
    };

    const change = (update: () => void, animate = false) => {
      if (!draft) return;
      update();
      animateLayout = animate;
      renderDraft();
      animateLayout = false;
    };

    pageScope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent) => {
      const trigger = event.detail?.trigger as HTMLElement | undefined;
      const kind = trigger?.dataset.devEditTrigger;
      if (kind !== 'grid' && kind !== 'carousel') return;
      const target = trigger!.closest<HTMLElement>('[data-multi-image][data-dev-document]');
      if (target) selectTarget(target);
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      if (panel?.dataset.devPanelKey === 'multi-image') finishEditing();
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-carousel-prepare-append', ((event: CustomEvent) => {
      if (event.detail?.target === editTarget) closePanel();
    }) as EventListener);

    viewportButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const viewport = button.dataset.miViewport as ImageViewport | undefined;
        if (!viewport || viewport === selectedViewport || !draft) return;
        selectedViewport = viewport;
        lastHistorySnapshot = snapshotDraft();
        renderDraft();
      });
    });

    const followViewport = () => {
      const viewport = matchCarouselViewport();
      if (viewport === shownViewport) return;
      shownViewport = viewport;
      if (!liveApply || !draft) return;
      if (!document.documentElement.hasAttribute('data-viewport-flux')) selectedViewport = viewport;
      lastHistorySnapshot = snapshotDraft();
      renderDraft();
    };
    pageScope.listen(window, 'resize', followViewport);
    pageScope.listen(window, 'vcd:viewport-flux-frame', followViewport);

    layoutButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const layout = button.dataset.miLayout as MultiImageLayout | undefined;
        if (!layout || !draft || nested) return;
        if (layout === 'carousel' && holdsCarousel) {
          window.dispatchEvent(new CustomEvent('vcd:edit-toast', { detail: { message: 'This grid contains a carousel', icon: 'warning' } }));
          renderDraft();
          return;
        }
        change(() => { draft!.layout = { ...draft!.layout, [selectedViewport]: layout }; }, true);
      });
    });

    pageScope.listen(layoutClear, 'click', () => {
      change(() => {
        const next = { ...draft!.layout };
        delete next[selectedViewport];
        draft!.layout = next;
      }, true);
    });

    pageScope.listen(addButton, 'pointerdown', (event) => event.stopPropagation());
    pageScope.listen(addButton, 'click', () => {
      const target = editTarget;
      if (!target || !draft) return;
      const documentKey = target.dataset.devDocument || '';
      const path = pathOf(target);
      if (!documentKey || !path.length) return;
      stage(target, draft);
      saved = cloneDraft(draft);
      const event = layoutOf(target) === 'grid' ? 'vcd:dev-grid-image-picker-open' : 'vcd:dev-carousel-image-picker-open';
      window.dispatchEvent(new CustomEvent(event, { detail: { documentKey, path, target } }));
    });

    pageScope.listen(orderClear, 'click', () => change(() => clearMultiImageOrder(type, draft!, selectedViewport, itemIds)));

    pageScope.listen(columnsSelect, 'change', () => change(() => {
      draft!.columns[selectedViewport] = Number(columnsSelect.value) || 1;
    }));

    gapButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const gap = button.dataset.miGap;
        if (gap !== 'half' && gap !== 'full') return;
        change(() => { draft!.gap[selectedViewport] = gap; });
      });
    });

    pageScope.listen(matchHeightInput, 'change', () => change(() => { draft!.matchHeight = matchHeightInput.checked; }));

    orientationButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const orientation = button.dataset.miOrientation as CarouselOrientation | undefined;
        if (!orientation) return;
        change(() => { draft!.carousel.orientation = orientation; });
      });
    });

    const carouselSetting = (update: (breakpoint: ResolvedCarouselBreakpoint) => void) => change(() => {
      ensureCarouselOverride();
      update(bp());
      if (selectedViewport === 'tablet' && !draft!.carousel.byViewport.mobile.overridden) update(draft!.carousel.byViewport.mobile);
    });

    pageScope.listen(dotsSelect, 'change', () => carouselSetting((breakpoint) => {
      breakpoint.dotsPlacement = dotsSelect.value as CarouselDotsPlacement;
    }));
    pageScope.listen(maxSelect, 'change', () => carouselSetting((breakpoint) => {
      breakpoint.maxHeightVh = Number(maxSelect.value) || null;
    }));
    pageScope.listen(heightSelect, 'change', () => carouselSetting((breakpoint) => {
      breakpoint.heightMode = heightSelect.value as CarouselHeightMode;
    }));
    pageScope.listen(pinnedInput, 'change', () => carouselSetting((breakpoint) => {
      breakpoint.scrollPinned = pinnedInput.checked;
    }));

    pageScope.listen(constrainedSelect, 'change', () => change(() => {
      draft!.constrained = resolveImageGridConstrained({ ...draft!.constrained, [selectedViewport]: constrainedSelect.value });
    }));

    pageScope.listen(aspectSelect, 'change', () => change(() => { draft!.aspect = aspectSelect.value; }));

    pageScope.listen(makeSingleButton, 'click', () => {
      if (editTarget) window.dispatchEvent(new CustomEvent('vcd:dev-convert-carousel-to-image', { detail: editTarget }));
    });

    pageScope.listen(saveButton, 'click', saveDraft);

    pageScope.listen(cancelButton, 'click', () => closePanel());

    pageScope.listen(revertButton, 'click', () => {
      revertToSaved();
      status.textContent = 'Reverted to the last saved settings.';
    });

    const dirty = () => Boolean(liveApply && draft && openingSnapshot && !draftsEqual(contentOf(openingSnapshot), draft));
    pageScope.listen(window, 'vcd:dev-before-save', () => {
      if (dirty()) saveDraft();
    });
    pageScope.listen(window, 'vcd:dev-has-draft', ((event: CustomEvent<{ dirty?: boolean }>) => {
      if (dirty()) event.detail.dirty = true;
    }) as EventListener);
    pageScope.listen(window, 'vcd:dev-pending-committed', ((event: CustomEvent<{ ids?: string[] }>) => {
      const ids = event.detail?.ids;
      if (!ids?.length) return;
      document.querySelectorAll<HTMLElement>('[data-multi-image][data-dev-document]').forEach((target) => {
        const id = pendingIdFor(target);
        if (ids.includes(id)) diskBaselines.set(id, readMultiImageDraft(target));
      });
    }) as EventListener);
    pageScope.listen(window, 'vcd:dev-pending-reverted', () => diskBaselines.clear());
    pageScope.add(() => {
      unregisterHistoryScope?.();
      unregisterHistoryScope = null;
      unpinTarget?.();
      unpinTarget = null;
      tuner.querySelectorAll('.project-multi-image-tuner__avatar').forEach((avatar) => avatar.remove());
      markBoardDragging(tuner.ownerDocument.documentElement);
      delete tuner.dataset.initialized;
    });
  };

  document.querySelectorAll<HTMLElement>('[data-project-multi-image-tuner]').forEach(initTuner);
  return () => pageScope.destroy();
});

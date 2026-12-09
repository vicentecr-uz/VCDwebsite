import { afterSiteTransition, createPageScope } from './pageLifecycle';

import {
  matchCarouselViewport,
  resolveCarouselSettings,
  type CarouselSettingsSource,
  type ImageViewport,
} from './projectImageCarouselSettings';
import {
  cropHostFor,
  groundForBox,
  lumaGridFor,
  opaqueBackground,
  readCropVars,
  type MediaGround,
} from '../scripts/adaptiveMediaInk';
import dragTuningConfig from './carouselDragTuning.json';
import {
  applyMultiImagePlacement,
  layoutOf,
  multiImageBelowSlot,
  pinPlacement,
  resolveMultiImagePlacement,
  type MultiImageLayout,
} from './multiImage';
import {
  carouselRubberbandGive,
  normalizeCarouselDragTuning,
  type CarouselDragTuning,
} from './carouselDragTuning';

const DEFAULT_DRAG_TUNING = normalizeCarouselDragTuning(dragTuningConfig);

type Axis = 'horizontal' | 'vertical';

interface Carousel {
  scope: ReturnType<typeof createPageScope>;
  block: HTMLElement;
  track: HTMLElement;
  clip: HTMLElement;
  slides: HTMLElement[];
  dotStrip: HTMLElement | null;
  dotWindow: HTMLElement | null;
  dots: HTMLElement[];
  inkStrip: HTMLElement | null;
  inkDots: HTMLElement[];
  grounds: (MediaGround | null)[];
  captions: HTMLElement[];
  axis: Axis;
  heightMode: string;
  active: number;
  progress: number;
  viewport: ImageViewport;
  frameHeights: number[];
  captionHeights: number[];
  captionWidths: WeakMap<HTMLElement, number>;
  tallestFrameHeight: number;
  geometryRefreshFrame: number;
  rebindGeometryObservers?: () => void;
  releaseSmoothingTimer: number;
}

const MULTI_IMAGE_ROOT = '[data-multi-image], [data-project-image-carousel]';

const owned = (block: HTMLElement, selector: string) => [...block.querySelectorAll<HTMLElement>(selector)]
  .filter((node) => node.closest(MULTI_IMAGE_ROOT) === block);

const inCarousel = (carousel: Carousel) => layoutOf(carousel.block) === 'carousel';

const liveOrder = new WeakMap<HTMLElement, string[]>();

const scrollPos = (carousel: Carousel) => (
  carousel.axis === 'vertical' ? carousel.track.scrollTop : carousel.track.scrollLeft
);

const slideOffset = (carousel: Carousel, slide: HTMLElement) => (
  carousel.axis === 'vertical' ? slide.offsetTop : slide.offsetLeft
);

function activeIndexFor(carousel: Carousel): number {
  const position = scrollPos(carousel);
  let best = 0;
  let bestDistance = Infinity;
  carousel.slides.forEach((slide, index) => {
    if (!slide.offsetWidth && !slide.offsetHeight) return;
    const distance = Math.abs(slideOffset(carousel, slide) - position);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best;
}

function progressFor(carousel: Carousel): number {
  if (document.documentElement.classList.contains('is-dev-mode')) {
    const isolated = carousel.slides.findIndex((slide) => slide.classList.contains('dev-crop-stage-host'));
    if (isolated >= 0) return isolated;
  }
  const position = scrollPos(carousel);
  const offsets = carousel.slides.map((slide) => slideOffset(carousel, slide));
  if (offsets.length < 2 || position <= offsets[0]) return 0;
  for (let i = 0; i < offsets.length - 1; i += 1) {
    if (position >= offsets[i + 1]) continue;
    const span = offsets[i + 1] - offsets[i];
    return span > 0 ? i + (position - offsets[i]) / span : i;
  }
  return offsets.length - 1;
}

export function carouselDotGeometry(progress: number, count: number) {
  const centre = Math.min(Math.max(progress, 1), Math.max(count - 2, 1));
  const first = Math.max(0, centre - 2);
  const last = Math.min(count - 1, centre + 2);
  return { centre, first, span: last - first + 1 };
}

export function carouselDotAppearance(index: number, progress: number, centre: number) {
  const fromCentre = Math.abs(index - centre);
  return {
    activeness: Math.max(0, 1 - Math.abs(index - progress)),
    scale: fromCentre <= 1
      ? 1
      : Math.max(0, 1 - 0.4 * Math.min(fromCentre - 1, 1) - 1.2 * Math.max(0, fromCentre - 2)),
  };
}

export function carouselCaptionOpacity(slideIndex: number, progress: number, fadeEnd = 0.35): number {
  if (fadeEnd <= 0) return Math.abs(progress - slideIndex) < 0.5 ? 1 : 0;
  return Math.max(0, 1 - Math.abs(progress - slideIndex) / fadeEnd);
}

const inkMaskColor = (ground: MediaGround | null, ink: MediaGround) => (
  ground ? (ground === ink ? '#000' : 'transparent') : `var(--project-carousel-dot-gutter-${ink}-mask)`
);

function renderDotInk(carousel: Carousel): void {
  const { dotWindow } = carousel;
  if (!dotWindow) return;
  const vertical = carousel.axis === 'vertical';
  const windowRect = dotWindow.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const snap = (value: number) => Math.round(value * dpr) / dpr;
  const start = snap(vertical ? windowRect.top : windowRect.left);
  const length = vertical ? windowRect.height : windowRect.width;
  const crossStart = snap(vertical ? windowRect.left : windowRect.top);
  const crossLength = vertical ? windowRect.width : windowRect.height;
  type Column = { from: number; to: number; ground: MediaGround | null; crossFrom: number; crossTo: number };
  const slides: Column[] = [];
  const clipRect = carousel.clip.getBoundingClientRect();
  if (carousel.block.dataset.dotsPlacement === 'over') {
    carousel.slides.forEach((slide, index) => {
      const frameRect = (slide.querySelector<HTMLElement>('[data-carousel-frame]') ?? slide).getBoundingClientRect();
      const top = snap(Math.max(frameRect.top, clipRect.top));
      const bottom = snap(Math.min(frameRect.bottom, clipRect.bottom));
      const left = snap(Math.max(frameRect.left, clipRect.left));
      const right = snap(Math.min(frameRect.right, clipRect.right));
      const from = Math.max(0, (vertical ? top : left) - start);
      const to = Math.min(length, (vertical ? bottom : right) - start);
      const crossFrom = Math.min(crossLength, Math.max(0, (vertical ? left : top) - crossStart));
      const crossTo = Math.max(crossFrom, Math.min(crossLength, (vertical ? right : bottom) - crossStart));
      if (to > from) slides.push({ from, to, ground: carousel.grounds[index] ?? null, crossFrom, crossTo });
    });
  }
  slides.sort((a, b) => a.from - b.from);
  const columns: Column[] = [];
  let cursor = 0;
  const gutter = (from: number, to: number) => {
    if (to > from) columns.push({ from, to, ground: null, crossFrom: 0, crossTo: 0 });
  };
  slides.forEach((column) => {
    gutter(cursor, column.from);
    const from = Math.max(cursor, column.from);
    if (column.to > from) columns.push({ ...column, from });
    cursor = Math.max(cursor, column.to);
  });
  gutter(cursor, Math.max(cursor, length));

  const px = (value: number) => `${value.toFixed(3)}px`;
  const offset = 'var(--project-carousel-dot-offset, 0) * var(--project-carousel-dot-slot)';
  const along = (value: number) => `calc(${px(value)} + ${offset})`;
  const positions = columns.map(({ from }) => (vertical ? `0 ${along(from)}` : `${along(from)} 0`)).join(', ');
  const sizes = columns.map(({ from, to }) => (vertical ? `100% ${px(to - from + 0.5)}` : `${px(to - from + 0.5)} 100%`)).join(', ');
  const layers = (ink: MediaGround) => columns.map(({ ground, crossFrom, crossTo }) => {
    const outside = inkMaskColor(null, ink);
    const inside = inkMaskColor(ground, ink);
    return `linear-gradient(to ${vertical ? 'right' : 'bottom'}, ${outside} ${px(crossFrom)}, ${inside} ${px(crossFrom)} ${px(crossTo)}, ${outside} ${px(crossTo)})`;
  }).join(', ') || 'linear-gradient(transparent, transparent)';
  const next: Record<string, string> = {
    '--project-carousel-dot-light-mask': layers('light'),
    '--project-carousel-dot-dark-mask': layers('dark'),
    '--project-carousel-dot-mask-position': positions || '0 0',
    '--project-carousel-dot-mask-size': sizes || '100% 100%',
  };
  Object.entries(next).forEach(([name, value]) => {
    if (dotWindow.style.getPropertyValue(name) !== value) dotWindow.style.setProperty(name, value);
  });
}

function renderDots(carousel: Carousel): void {
  if (!inCarousel(carousel)) return;
  renderDotInk(carousel);
  const { dots, inkDots, dotStrip, dotWindow } = carousel;
  const count = dots.length;
  const videoProgress = lerpByProgress(carousel, (index) => carousel.slides[index]?.querySelector('video') ? 1 : 0).toFixed(4);
  if (carousel.block.style.getPropertyValue('--project-carousel-video-progress') !== videoProgress) {
    carousel.block.style.setProperty('--project-carousel-video-progress', videoProgress);
  }
  const activeIndex = Math.min(Math.max(Math.round(carousel.progress), 0), Math.max(carousel.slides.length - 1, 0));
  carousel.slides.forEach((slide, index) => {
    if (index === activeIndex) {
      if (slide.dataset.carouselCurrent !== 'true') slide.dataset.carouselCurrent = 'true';
    } else if (slide.dataset.carouselCurrent) delete slide.dataset.carouselCurrent;
  });
  if (!count || !dotStrip || !dotWindow) return;

  const { centre, first, span } = carouselDotGeometry(carousel.progress, count);

  dots.forEach((dot, index) => {
    const { activeness, scale } = carouselDotAppearance(index, carousel.progress, centre);
    const nextActiveness = activeness.toFixed(3);
    const nextScale = scale.toFixed(3);
    [dot, inkDots[index]].forEach((mark) => {
      if (!mark) return;
      if (mark.style.getPropertyValue('--project-carousel-dot-activeness') !== nextActiveness) {
        mark.style.setProperty('--project-carousel-dot-activeness', nextActiveness);
      }
      if (mark.style.getPropertyValue('--project-carousel-dot-scale') !== nextScale) {
        mark.style.setProperty('--project-carousel-dot-scale', nextScale);
      }
    });
    const ariaCurrent = index === activeIndex ? 'true' : 'false';
    if (dot.getAttribute('aria-current') !== ariaCurrent) dot.setAttribute('aria-current', ariaCurrent);
  });

  const nextCount = span.toFixed(4);
  const nextOffset = first.toFixed(4);
  if (dotWindow.style.getPropertyValue('--project-carousel-dot-count') !== nextCount) {
    dotWindow.style.setProperty('--project-carousel-dot-count', nextCount);
  }
  if (dotWindow.style.getPropertyValue('--project-carousel-dot-offset') !== nextOffset) {
    dotWindow.style.setProperty('--project-carousel-dot-offset', nextOffset);
  }
}

const mediaInkGeneration = new WeakMap<Carousel, number>();

async function groundForSlide(carousel: Carousel, slide: HTMLElement): Promise<MediaGround | null> {
  const frame = slide.querySelector<HTMLElement>('[data-carousel-frame]');
  const media = frame?.querySelector<HTMLImageElement | HTMLVideoElement>('.project-image-grid__image');
  if (!frame || !media || slide.classList.contains('project-media--placeholder')) return null;
  const src = media instanceof HTMLVideoElement ? media.poster : media.currentSrc || media.src;
  const decoded = src ? await lumaGridFor(src) : null;
  const dots = carousel.dotWindow;
  if (!decoded || !dots) return null;

  const restShift = scrollPos(carousel) - slideOffset(carousel, slide);
  const dotsRect = dots.getBoundingClientRect();
  if (!dotsRect.width) return null;
  const restRise = carousel.axis === 'horizontal' && carousel.heightMode === 'dynamic'
    ? (carousel.frameHeights[carousel.slides.indexOf(slide)] ?? 0)
      - lerpByProgress(carousel, (index) => carousel.frameHeights[index] ?? 0)
    : 0;
  const restRect = carousel.axis === 'vertical'
    ? new DOMRect(dotsRect.x, dotsRect.y - restShift, dotsRect.width, dotsRect.height)
    : new DOMRect(dotsRect.x - restShift, dotsRect.y + restRise, dotsRect.width, dotsRect.height);
  const frameRect = frame.getBoundingClientRect();
  return groundForBox(
    restRect,
    frame,
    decoded,
    { width: frameRect.width, height: frameRect.height },
    {
      width: Number((decoded as HTMLImageElement).naturalWidth) || 0,
      height: Number((decoded as HTMLImageElement).naturalHeight) || 0,
    },
    readCropVars(cropHostFor(frame) ?? frame, false),
    opaqueBackground(frame) ?? '#fff',
  );
}

async function refreshCarouselMediaInk(carousel: Carousel): Promise<void> {
  if (!inCarousel(carousel)) return;
  const generation = (mediaInkGeneration.get(carousel) || 0) + 1;
  mediaInkGeneration.set(carousel, generation);
  const grounds = carousel.block.dataset.dotsPlacement === 'over'
    ? await Promise.all(carousel.slides.map((slide) => groundForSlide(carousel, slide)))
    : [];
  if (generation !== mediaInkGeneration.get(carousel)) return;
  carousel.grounds = grounds;
  renderDotInk(carousel);
}

function slideForCaption(carousel: Carousel, caption: HTMLElement): HTMLElement | undefined {
  const id = caption.dataset.carouselItemId || '';
  return carousel.slides.find((slide) => slide.dataset.gridItemId === id);
}

function surfaceWidthForSlide(slide: HTMLElement): number {
  const surface = slide.querySelector<HTMLElement>('.project-image-carousel__surface')
    ?? slide.querySelector<HTMLElement>('[data-carousel-frame]')
    ?? slide;
  return Math.round(surface.getBoundingClientRect().width);
}

let textBoxTrimSupported: boolean | null = null;
const canTrimTextBoxToCap = () => {
  if (textBoxTrimSupported == null) {
    textBoxTrimSupported = typeof CSS !== 'undefined'
      && typeof CSS.supports === 'function'
      && CSS.supports('text-box-trim', 'trim-start');
  }
  return textBoxTrimSupported;
};

const capMeasureCanvas = typeof document !== 'undefined'
  ? document.createElement('canvas')
  : null;

function measureCapTrimPx(el: HTMLElement): number {
  const ctx = capMeasureCanvas?.getContext('2d');
  if (!ctx) return 0;
  const style = getComputedStyle(el);
  ctx.font = style.font;
  const metrics = ctx.measureText('H');
  const fontAscent = metrics.fontBoundingBoxAscent;
  const fontDescent = metrics.fontBoundingBoxDescent;
  const cap = metrics.actualBoundingBoxAscent;
  if (![fontAscent, fontDescent, cap].every(Number.isFinite)) return 0;

  const fontSize = Number.parseFloat(style.fontSize) || 16;
  let lineHeight = Number.parseFloat(style.lineHeight);
  if (!Number.isFinite(lineHeight)) lineHeight = fontSize * 1.45;
  const halfLeading = Math.max(0, (lineHeight - (fontAscent + fontDescent)) / 2);
  return Math.max(0, halfLeading + (fontAscent - cap));
}

function captionHeightForSlide(carousel: Carousel, slideIndex: number): number {
  return carousel.captionHeights[slideIndex] || 0;
}

function lerpByProgress(carousel: Carousel, valueAt: (index: number) => number): number {
  const count = carousel.slides.length;
  if (count <= 0) return 0;
  if (count === 1) return valueAt(0);
  const progress = Math.min(Math.max(carousel.progress, 0), count - 1);
  const left = Math.floor(progress);
  const right = Math.min(left + 1, count - 1);
  const t = progress - left;
  if (t <= 0 || left === right) return valueAt(left);
  if (t >= 1) return valueAt(right);
  return valueAt(left) * (1 - t) + valueAt(right) * t;
}

function syncCaptions(carousel: Carousel): void {
  if (!inCarousel(carousel)) return;
  const slot = carousel.block.querySelector<HTMLElement>('[data-carousel-caption-slot]');
  if (!slot) return;

  const editingId = carousel.captions.find((caption) => caption.dataset.captionEditing === 'true')
    ?.dataset.carouselItemId;
  const editingSlideIndex = editingId
    ? Number(
      carousel.slides.find((slide) => slide.dataset.gridItemId === editingId)?.dataset.carouselIndex,
    )
    : NaN;
  const pinEditing = Number.isFinite(editingSlideIndex)
    && Math.abs(carousel.progress - editingSlideIndex) < 0.5;
  carousel.captions.forEach((caption) => {
    const slide = slideForCaption(carousel, caption);
    const slideIndex = slide ? Number(slide.dataset.carouselIndex) : Number(caption.dataset.carouselIndex);
    if (!Number.isFinite(slideIndex)) return;

    const editing = editingId != null && caption.dataset.carouselItemId === editingId;
    const pin = editing && pinEditing;
    const opacity = pin ? 1 : carouselCaptionOpacity(slideIndex, carousel.progress);
    caption.style.opacity = opacity.toFixed(3);
    caption.classList.toggle('is-active', opacity > 0.5 || pin);
    caption.style.pointerEvents = opacity > 0.5 || pin ? 'auto' : 'none';
  });

  const targetHeight = pinEditing
    ? captionHeightForSlide(carousel, editingSlideIndex)
    : lerpByProgress(carousel, (index) => captionHeightForSlide(carousel, index));
  slot.hidden = false;
  const nextHeight = `${targetHeight}px`;
  if (slot.style.height !== nextHeight) slot.style.height = nextHeight;
}

function refreshGeometry(carousel: Carousel): void {
  if (!inCarousel(carousel)) return;
  carousel.frameHeights = carousel.slides.map((slide) => {
    const frame = slide.querySelector<HTMLElement>('[data-carousel-frame]') ?? slide;
    return frame.getBoundingClientRect().height;
  });
  carousel.tallestFrameHeight = Math.max(0, ...carousel.frameHeights);

  const trimSupported = canTrimTextBoxToCap();
  const captionsBySlide = carousel.slides.map((slide) => (
    carousel.captions.find((node) => node.dataset.carouselItemId === slide.dataset.gridItemId)
  ));
  const widths = captionsBySlide.map((caption, index) => (
    caption ? surfaceWidthForSlide(carousel.slides[index]) : 0
  ));
  captionsBySlide.forEach((caption, index) => {
    if (!caption) return;
    const slide = carousel.slides[index];
    caption.dataset.mobileBleedEligible = slide.dataset.mobileBleedEligible ?? 'false';
    caption.dataset.mobileInset = slide.dataset.mobileInset ?? 'false';
    const width = widths[index];
    if (width > 0 && carousel.captionWidths.get(caption) !== width) {
      caption.style.width = `${width}px`;
      caption.style.maxWidth = `${width}px`;
      carousel.captionWidths.set(caption, width);
    }
  });
  const trims = captionsBySlide.map((caption) => (
    caption && !trimSupported ? measureCapTrimPx(caption) : 0
  ));
  captionsBySlide.forEach((caption, index) => {
    if (!caption) return;
    if (trimSupported) {
      caption.style.removeProperty('top');
      delete caption.dataset.capTrim;
    } else {
      const trim = trims[index];
      caption.dataset.capTrim = trim.toFixed(2);
      caption.style.top = `${-trim}px`;
    }
  });
  carousel.captionHeights = captionsBySlide.map((caption) => {
    if (!caption) return 0;
    const trim = trimSupported ? 0 : Number(caption.dataset.capTrim || 0);
    return Math.max(0, caption.scrollHeight - trim);
  });
}

function clearReleaseSmoothing(carousel: Carousel): void {
  if (carousel.releaseSmoothingTimer) {
    window.clearTimeout(carousel.releaseSmoothingTimer);
    carousel.releaseSmoothingTimer = 0;
  }
  carousel.block.removeAttribute('data-carousel-release-smoothing');
}

function scheduleGeometryRefresh(carousel: Carousel): void {
  if (carousel.geometryRefreshFrame || !inCarousel(carousel)) return;
  carousel.geometryRefreshFrame = carousel.scope.frame(() => {
    carousel.geometryRefreshFrame = 0;
    refreshGeometry(carousel);
    syncCaptions(carousel);
    applyHeight(carousel);
  });
}

function applyHeight(carousel: Carousel): void {
  if (!inCarousel(carousel)) return;
  const { track, clip, heightMode, axis } = carousel;
  if (heightMode === 'tallest' && axis === 'horizontal') {
    clip.style.removeProperty('--project-carousel-track-size');
    track.style.removeProperty('--project-carousel-track-port-size');
    track.style.removeProperty('--project-carousel-track-size');
    track.style.removeProperty('height');
    return;
  }

  const sizes = carousel.frameHeights;
  const tallest = carousel.tallestFrameHeight;
  const size = heightMode === 'dynamic'
    ? lerpByProgress(carousel, (index) => sizes[index] ?? 0)
    : tallest;
  if (!size && !tallest) return;

  const nextSize = `${size || tallest}px`;
  if (clip.style.getPropertyValue('--project-carousel-track-size') !== nextSize && axis === 'horizontal') {
    clip.style.setProperty('--project-carousel-track-size', nextSize);
  } else if (track.style.getPropertyValue('--project-carousel-track-size') !== nextSize && axis === 'vertical') {
    track.style.setProperty('--project-carousel-track-size', nextSize);
  }
  if (axis === 'horizontal') {
    const nextPortSize = `${Math.round(tallest || size)}px`;
    if (track.style.getPropertyValue('--project-carousel-track-port-size') !== nextPortSize) {
      track.style.setProperty('--project-carousel-track-port-size', nextPortSize);
    }
    track.style.removeProperty('height');
    return;
  }

  track.style.removeProperty('--project-carousel-track-port-size');
  track.style.removeProperty('height');
}

function sync(carousel: Carousel): void {
  if (!inCarousel(carousel)) return;
  carousel.progress = progressFor(carousel);
  const next = activeIndexFor(carousel);
  if (next !== carousel.active) {
    carousel.active = next;
    carousel.block.dataset.activeIndex = String(next);
  }
  applyHeight(carousel);
  renderDots(carousel);
  syncCaptions(carousel);
}

function scrollToIndex(carousel: Carousel, index: number, smooth = true): void {
  const slide = carousel.slides[Math.min(Math.max(index, 0), carousel.slides.length - 1)];
  if (!slide) return;
  const offset = slideOffset(carousel, slide);
  carousel.track.scrollTo({
    [carousel.axis === 'vertical' ? 'top' : 'left']: offset,
    behavior: smooth ? 'smooth' : 'auto',
  });
}

export function restoreCarouselActiveItem(block: HTMLElement, itemId: string): boolean {
  const carousel = registry.get(block);
  if (!carousel || !itemId || !inCarousel(carousel)) return false;
  const index = carousel.slides.findIndex((slide) => slide.dataset.gridItemId === itemId);
  if (index < 0) return false;
  carousel.active = index;
  carousel.progress = index;
  block.dataset.activeIndex = String(index);
  scrollToIndex(carousel, index, false);
  applyHeight(carousel);
  renderDots(carousel);
  syncCaptions(carousel);
  return true;
}

const touchesVideoControl = (event: Event) => event.composedPath().some((node) =>
  node instanceof HTMLElement && node.matches('video, media-controller'));

function bindDrag(carousel: Carousel): void {
  const { track } = carousel;
  let dragging = false;
  let pointerId: number | null = null;
  let start = 0;
  let startScroll = 0;
  let moved = 0;
  let suppressClick = false;
  let lastSample: { position: number; time: number } | null = null;
  let releaseVelocity = 0;
  let settleFrame = 0;
  let settleGeneration = 0;
  let rubberbandTimer = 0;
  let gestureTuning = DEFAULT_DRAG_TUNING;

  const scroll = () => scrollPos(carousel);
  const eventTime = (event: Event) => {
    const stamp = Number(event.timeStamp);
    return Number.isFinite(stamp) && stamp > 0 ? stamp : performance.now();
  };
  const restoreSnap = () => track.style.removeProperty('scroll-snap-type');
  const clearRubberband = (animate = true) => {
    if (rubberbandTimer) {
      window.clearTimeout(rubberbandTimer);
      rubberbandTimer = 0;
    }
    track.classList.toggle('is-rubberband-settling', animate && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    track.style.setProperty('--project-carousel-rubberband-duration', `${gestureTuning.springBackMs}ms`);
    track.style.setProperty('--project-carousel-rubberband-x', '0px');
    track.style.setProperty('--project-carousel-rubberband-y', '0px');
    if (animate) {
      rubberbandTimer = carousel.scope.timeout(() => {
        track.classList.remove('is-rubberband-settling');
        rubberbandTimer = 0;
      }, gestureTuning.springBackMs);
    } else {
      track.classList.remove('is-rubberband-settling');
    }
  };
  const applyRubberband = (raw: number) => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      track.style.setProperty('--project-carousel-rubberband-x', '0px');
      track.style.setProperty('--project-carousel-rubberband-y', '0px');
      return;
    }
    const bounded = clampScroll(raw);
    const overflow = raw - bounded;
    const amount = carouselRubberbandGive(overflow, gestureTuning);
    if (carousel.axis === 'vertical') {
      track.style.setProperty('--project-carousel-rubberband-x', '0px');
      track.style.setProperty('--project-carousel-rubberband-y', `${-amount}px`);
    } else {
      track.style.setProperty('--project-carousel-rubberband-x', `${-amount}px`);
      track.style.setProperty('--project-carousel-rubberband-y', '0px');
    }
  };
  const cancelMomentum = (restore = true, clearVisual = true) => {
    settleGeneration += 1;
    if (settleFrame) {
      cancelAnimationFrame(settleFrame);
      settleFrame = 0;
    }
    if (restore) restoreSnap();
    if (clearVisual) clearRubberband(false);
  };
  const scrollBounds = () => carousel.axis === 'vertical'
    ? Math.max(0, track.scrollHeight - track.clientHeight)
    : Math.max(0, track.scrollWidth - track.clientWidth);
  const nearestSlideOffset = (projected: number) => {
    const visible = carousel.slides
      .map((slide) => slideOffset(carousel, slide))
      .filter((offset, index) => carousel.slides[index].offsetWidth || carousel.slides[index].offsetHeight);
    if (!visible.length) return scroll();
    const maxScroll = scrollBounds();
    const bounded = Math.min(Math.max(projected, 0), maxScroll);
    return Math.min(
      maxScroll,
      Math.max(0, visible.reduce((best, offset) => Math.abs(offset - bounded) < Math.abs(best - bounded) ? offset : best, visible[0])),
    );
  };
  const clampScroll = (value: number) => Math.min(scrollBounds(), Math.max(0, value));
  const readDragTuning = (): CarouselDragTuning => {
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(track) : track.style;
    const raw = {
      tension: Number.parseFloat(style.getPropertyValue('--project-carousel-drag-tension')),
      dragThreshold: Number.parseFloat(style.getPropertyValue('--project-carousel-drag-threshold')),
      springBackMs: Number.parseFloat(style.getPropertyValue('--project-carousel-spring-back')),
    };
    return normalizeCarouselDragTuning({
      tension: Number.isFinite(raw.tension) ? raw.tension : DEFAULT_DRAG_TUNING.tension,
      dragThreshold: Number.isFinite(raw.dragThreshold) ? raw.dragThreshold : DEFAULT_DRAG_TUNING.dragThreshold,
      springBackMs: Number.isFinite(raw.springBackMs) ? raw.springBackMs : DEFAULT_DRAG_TUNING.springBackMs,
    });
  };
  const writeScroll = (value: number) => {
    const bounded = clampScroll(value);
    if (carousel.axis === 'vertical') track.scrollTop = bounded;
    else track.scrollLeft = bounded;
  };
  const settleTo = (target: number, initialVelocity: number) => {
    cancelMomentum(false, false);
    track.style.scrollSnapType = 'none';
    target = clampScroll(target);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      writeScroll(target);
      restoreSnap();
      settleFrame = 0;
      return;
    }
    const generation = settleGeneration;
    let position = scroll();
    let velocity = initialVelocity;
    let previousTime = performance.now();
    const startedAt = previousTime;
    const omega = 0.02;
    const frame = (now: number) => {
      if (generation !== settleGeneration || !track.isConnected) {
        restoreSnap();
        clearRubberband(false);
        settleFrame = 0;
        return;
      }
      const elapsed = Math.min(32, Math.max(1, now - previousTime));
      previousTime = now;
      const acceleration = (omega * omega * (target - position)) - (2 * omega * velocity);
      velocity += acceleration * elapsed;
      position += velocity * elapsed;
      writeScroll(position);
      position = scroll();
      if ((Math.abs(target - position) <= 0.5 && Math.abs(velocity) <= 0.01)
        || now - startedAt >= 1000) {
        writeScroll(target);
        restoreSnap();
        settleFrame = 0;
        return;
      }
      settleFrame = carousel.scope.frame(frame);
    };
    settleFrame = carousel.scope.frame(frame);
  };

  track.addEventListener('click', (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  track.addEventListener('dragstart', (event) => {
    if (dragging && pointerId !== null) event.preventDefault();
  });

  track.addEventListener('pointerdown', (event) => {
    if (!inCarousel(carousel) || event.pointerType !== 'mouse' || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, [contenteditable="true"]') || touchesVideoControl(event)) {
      cancelMomentum();
      return;
    }
    if (target.closest('.dev-crop-stage, .dev-crop-stage-host')) {
      cancelMomentum();
      return;
    }
    cancelMomentum(false);
    gestureTuning = readDragTuning();
    track.style.setProperty('--project-carousel-rubberband-duration', `${gestureTuning.springBackMs}ms`);
    dragging = true;
    pointerId = event.pointerId;
    moved = 0;
    suppressClick = false;
    start = carousel.axis === 'vertical' ? event.clientY : event.clientX;
    startScroll = scrollPos(carousel);
    lastSample = { position: startScroll, time: eventTime(event) };
    releaseVelocity = 0;
    track.classList.add('is-dragging');
    track.style.scrollSnapType = 'none';
  });

  track.addEventListener('pointermove', (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    const current = carousel.axis === 'vertical' ? event.clientY : event.clientX;
    const delta = start - current;
    moved = Math.max(moved, Math.abs(delta));
    if (moved > 3 && !track.hasPointerCapture(event.pointerId)) {
      track.setPointerCapture(event.pointerId);
    }
    const raw = startScroll + delta;
    writeScroll(raw);
    applyRubberband(raw);
    const sample = { position: scroll(), time: eventTime(event) };
    if (lastSample) {
      const elapsed = sample.time - lastSample.time;
      if (elapsed > 0 && elapsed <= 150) releaseVelocity = (sample.position - lastSample.position) / elapsed;
      else if (elapsed > 150) releaseVelocity = 0;
    }
    lastSample = sample;
  });

  const endDrag = (event: PointerEvent, allowMomentum: boolean) => {
    if (!dragging || event.pointerId !== pointerId) return;
    const didMove = moved > 3;
    const releaseStamp = eventTime(event);
    const velocity = lastSample && releaseStamp - lastSample.time > 150 ? 0 : releaseVelocity;
    dragging = false;
    pointerId = null;
    lastSample = null;
    track.classList.remove('is-dragging');
    clearRubberband(true);
    if (track.hasPointerCapture(event.pointerId)) track.releasePointerCapture(event.pointerId);
    if (didMove) {
      suppressClick = true;
      if (allowMomentum) {
        const projected = scroll() + velocity * 180;
        settleTo(nearestSlideOffset(projected), velocity);
      } else {
        restoreSnap();
      }
      carousel.scope.timeout(() => { suppressClick = false; }, 0);
    } else restoreSnap();
  };

  track.addEventListener('pointerup', (event) => endDrag(event, true));
  track.addEventListener('pointercancel', (event) => endDrag(event, false));
  track.addEventListener('lostpointercapture', (event) => endDrag(event, false));
  track.addEventListener('pointerleave', (event) => {
    if (dragging && event.pointerId === pointerId && !track.hasPointerCapture(event.pointerId)) endDrag(event, false);
  });
  const interrupt = () => {
    if (inCarousel(carousel)) cancelMomentum();
  };
  track.addEventListener('wheel', interrupt, { passive: true });
  track.addEventListener('touchstart', interrupt, { passive: true });
  carousel.scope.listen(window, 'resize', interrupt, { passive: true });
  carousel.scope.listen(window, 'pagehide', interrupt, { passive: true });
  carousel.scope.add(() => { cancelMomentum(); clearRubberband(false); });
}

function bindTouchSnap(carousel: Carousel): void {
  const { track } = carousel;
  let touching = false;
  let pendingTouchSnap = false;

  const settle = () => {
    if (touching) return;
    if (!pendingTouchSnap) return;
    pendingTouchSnap = false;
    const index = activeIndexFor(carousel);
    const slide = carousel.slides[index];
    if (!slide) return;
    const delta = Math.abs(scrollPos(carousel) - slideOffset(carousel, slide));
    if (delta <= 2) return;
    scrollToIndex(carousel, index, false);
  };

  track.addEventListener('touchstart', () => {
    touching = true;
    pendingTouchSnap = true;
  }, { passive: true });

  track.addEventListener('touchend', () => {
    touching = false;
  }, { passive: true });

  track.addEventListener('touchcancel', () => {
    touching = false;
  }, { passive: true });

  track.addEventListener('wheel', () => {
    pendingTouchSnap = false;
  }, { passive: true });

  track.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') pendingTouchSnap = false;
  }, { passive: true });

  track.addEventListener('scrollend', settle, { passive: true });
}

const registry = new Map<HTMLElement, Carousel>();

const isParked = (el: HTMLElement) => el.dataset.carouselParked === 'true';

function readSettingsSource(block: HTMLElement): CarouselSettingsSource {
  try {
    const raw = block.dataset.carouselSettings || block.dataset.devCarouselSettings || '{}';
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as CarouselSettingsSource : {};
  } catch {
    return {};
  }
}

function itemIdsForBlock(block: HTMLElement): string[] {
  return owned(block, '[data-carousel-slide][data-grid-item-id]')
    .map((slide) => slide.dataset.gridItemId || '')
    .filter(Boolean);
}

const setParked = (node: HTMLElement, parked: boolean) => {
  if (parked) node.dataset.carouselParked = 'true';
  else delete node.dataset.carouselParked;
};

export function applyCarouselViewportSettings(
  block: HTMLElement,
  viewport: ImageViewport = matchCarouselViewport(),
): void {
  if (layoutOf(block) !== 'carousel') return;
  const itemIds = itemIdsForBlock(block);
  const source = readSettingsSource(block);
  const resolved = resolveCarouselSettings(source, itemIds);
  const live = resolved.byViewport[viewport];

  block.dataset.orientation = resolved.orientation;
  block.dataset.heightMode = live.heightMode;
  block.dataset.scrollPinned = live.scrollPinned ? 'true' : 'false';
  block.dataset.dotsPlacement = live.dotsPlacement;
  block.dataset.devCarouselOrientation = resolved.orientation;
  block.dataset.devCarouselHeightMode = live.heightMode;
  block.dataset.devCarouselScrollPinned = live.scrollPinned ? 'true' : 'false';
  block.dataset.devCarouselDotsPlacement = live.dotsPlacement;
  block.dataset.devCarouselVisible = JSON.stringify(live.visible);
  if (live.maxHeightVh) {
    block.style.setProperty('--project-carousel-max-vh', String(live.maxHeightVh));
    block.dataset.devCarouselMaxVh = String(live.maxHeightVh);
  } else {
    block.style.removeProperty('--project-carousel-max-vh');
    block.dataset.devCarouselMaxVh = '';
  }

  const placement = resolveMultiImagePlacement(itemIds, { visible: source.visible, breakpoints: source.breakpoints });
  const applied = viewport === matchCarouselViewport() ? placement : pinPlacement(placement, viewport);
  const visibleSet = new Set(live.visible);
  const order = [...live.visible, ...itemIds.filter((id) => !visibleSet.has(id))];
  liveOrder.set(block, live.visible);

  owned(block, '[data-carousel-slide][data-grid-item-id]').forEach((slide) => {
    applyMultiImagePlacement(slide, applied);
    setParked(slide, !visibleSet.has(slide.dataset.gridItemId || ''));
  });
  owned(block, '[data-carousel-dot][data-carousel-item-id]').forEach((dot) => {
    const id = dot.dataset.carouselItemId || '';
    const parked = !visibleSet.has(id);
    setParked(dot, parked);
    if (parked) {
      dot.setAttribute('aria-hidden', 'true');
      dot.tabIndex = -1;
    } else {
      dot.removeAttribute('aria-hidden');
      dot.tabIndex = 0;
    }
    dot.style.order = String(order.indexOf(id));
  });
  owned(block, '[data-carousel-caption][data-carousel-item-id]').forEach((caption) => {
    setParked(caption, !visibleSet.has(caption.dataset.carouselItemId || ''));
  });
}

function placeBelowCaptions(block: HTMLElement, layout: MultiImageLayout = layoutOf(block)): void {
  const slot = block.querySelector<HTMLElement>(':scope > [data-carousel-caption-slot]');
  if (!slot) return;
  const grid = layout === 'grid';
  owned(block, '[data-carousel-slide][data-grid-item-id]').forEach((slide) => {
    const id = slide.dataset.gridItemId || '';
    const below = multiImageBelowSlot(slide);
    const caption = grid
      ? [...slot.children].find((node): node is HTMLElement => node instanceof HTMLElement && node.dataset.carouselItemId === id)
      : below?.querySelector<HTMLElement>(':scope > [data-project-image-caption]');
    if (!below || !caption) return;
    caption.dataset.carouselItemId = id;
    caption.classList.toggle('project-image-grid__caption', grid);
    caption.classList.toggle('project-image-carousel__caption', !grid);
    caption.toggleAttribute('data-carousel-caption', !grid);
    if (grid) {
      caption.classList.remove('is-active');
      ['opacity', 'width', 'max-width', 'pointer-events', 'top'].forEach((name) => caption.style.removeProperty(name));
      delete caption.dataset.capTrim;
      delete caption.dataset.carouselIndex;
      delete caption.dataset.carouselParked;
    }
    (grid ? below : slot).append(caption);
  });
}

function syncLayout(carousel: Carousel): void {
  const { block, track, clip } = carousel;
  const active = inCarousel(carousel);
  track.toggleAttribute('data-carousel-track', active);
  if (active) {
    track.tabIndex = 0;
    track.setAttribute('role', 'group');
    track.setAttribute('aria-roledescription', 'carousel');
  } else {
    ['tabindex', 'role', 'aria-roledescription', 'aria-label'].forEach((name) => track.removeAttribute(name));
  }
  owned(block, '[data-carousel-slide]').forEach((slide) => {
    slide.classList.toggle('project-image-carousel__slide', active);
    if (active) {
      slide.setAttribute('aria-roledescription', 'slide');
      return;
    }
    ['aria-roledescription', 'aria-label', 'data-carousel-index', 'data-carousel-parked', 'data-carousel-current']
      .forEach((name) => slide.removeAttribute(name));
  });
  placeBelowCaptions(block, active ? 'carousel' : 'grid');
  if (active) return;
  ['height', 'scroll-snap-type', '--project-carousel-track-size', '--project-carousel-track-port-size']
    .forEach((name) => track.style.removeProperty(name));
  clip.style.removeProperty('--project-carousel-track-size');
  block.querySelector<HTMLElement>(':scope > [data-carousel-caption-slot]')?.style.removeProperty('height');
  block.style.removeProperty('--project-carousel-video-progress');
  clearReleaseSmoothing(carousel);
  delete block.dataset.activeIndex;
}

function collectVisible(carousel: Carousel): void {
  if (!inCarousel(carousel)) {
    carousel.slides = [];
    carousel.dots = [];
    carousel.captions = [];
    carousel.inkDots = [];
    carousel.inkStrip?.replaceChildren();
    return;
  }
  const order = liveOrder.get(carousel.block);
  const rank = (id: string | undefined) => (order ? order.indexOf(id || '') : 0);
  const slides = owned(carousel.block, '[data-carousel-slide]');
  slides.filter(isParked).forEach((slide) => {
    slide.removeAttribute('data-carousel-index');
    slide.removeAttribute('aria-label');
  });
  carousel.slides = slides
    .filter((slide) => !isParked(slide))
    .sort((a, b) => rank(a.dataset.gridItemId) - rank(b.dataset.gridItemId));
  carousel.dots = owned(carousel.block, '[data-carousel-dot]')
    .filter((dot) => !isParked(dot))
    .sort((a, b) => rank(a.dataset.carouselItemId) - rank(b.dataset.carouselItemId));
  carousel.captions = owned(carousel.block, '[data-carousel-caption]')
    .filter((caption) => !isParked(caption));

  const count = carousel.slides.length;
  carousel.track.setAttribute('aria-label', `Image carousel, ${count} images`);
  carousel.slides.forEach((slide, index) => {
    slide.dataset.carouselIndex = String(index);
    slide.setAttribute('aria-label', `${index + 1} of ${count}`);
  });
  carousel.dots.forEach((dot, index) => {
    dot.dataset.carouselIndex = String(index);
    dot.setAttribute('aria-label', `Go to image ${index + 1}`);
  });
  if (carousel.dotStrip && !carousel.inkStrip) {
    carousel.inkStrip = Object.assign(document.createElement('div'), {
      className: 'project-image-carousel__dot-strip project-image-carousel__dot-strip--ink',
    });
    carousel.inkStrip.setAttribute('aria-hidden', 'true');
    carousel.dotStrip.after(carousel.inkStrip);
  }
  carousel.inkDots = carousel.dots.map(() => {
    const dot = Object.assign(document.createElement('span'), { className: 'project-image-carousel__dot-echo' });
    dot.append(Object.assign(document.createElement('span'), { className: 'project-image-carousel__dot-mark' }));
    return dot;
  });
  carousel.inkStrip?.replaceChildren(...carousel.inkDots);
  const slideIndexById = new Map(
    carousel.slides.map((slide, index) => [slide.dataset.gridItemId || '', index]),
  );
  carousel.captions.forEach((caption) => {
    const slideIndex = slideIndexById.get(caption.dataset.carouselItemId || '');
    if (slideIndex !== undefined) caption.dataset.carouselIndex = String(slideIndex);
  });

  const dotsRoot = carousel.block.querySelector<HTMLElement>('[data-carousel-dots]');
  if (dotsRoot) dotsRoot.hidden = carousel.slides.length < 2;
}

function refreshSettings(carousel: Carousel): void {
  carousel.axis = carousel.block.dataset.orientation === 'vertical' ? 'vertical' : 'horizontal';
  carousel.heightMode = carousel.block.dataset.heightMode || 'dynamic';
  syncLayout(carousel);
  collectVisible(carousel);
  carousel.rebindGeometryObservers?.();
  if (!inCarousel(carousel)) return;
  refreshGeometry(carousel);
  const isolated = document.documentElement.classList.contains('is-dev-mode')
    ? carousel.slides.findIndex((slide) => slide.classList.contains('dev-crop-stage-host'))
    : -1;
  carousel.active = isolated >= 0
    ? isolated
    : Math.min(carousel.active, Math.max(0, carousel.slides.length - 1));
  carousel.track.style.removeProperty('height');
  carousel.clip.style.removeProperty('--project-carousel-track-size');
  carousel.track.style.removeProperty('--project-carousel-track-size');
  carousel.track.style.removeProperty('--project-carousel-track-port-size');
  clearReleaseSmoothing(carousel);
  carousel.block.dataset.activeIndex = String(carousel.active);
  applyHeight(carousel);
  scrollToIndex(carousel, carousel.active, false);
  carousel.progress = progressFor(carousel);
  applyHeight(carousel);
  renderDots(carousel);
  syncCaptions(carousel);
  void refreshCarouselMediaInk(carousel);
}

function syncViewportSettings(carousel: Carousel, force = false): void {
  if (carousel.block.dataset.carouselTunerPreview === 'true' && !force) return;
  const viewport = matchCarouselViewport();
  if (!force && viewport === carousel.viewport) return;
  carousel.viewport = viewport;
  applyCarouselViewportSettings(carousel.block, viewport);
  refreshSettings(carousel);
}

function initCarousel(block: HTMLElement): void {
  if (block.dataset.carouselInitialized === 'true') return;
  const track = block.querySelector<HTMLElement>('.project-image-carousel__track, [data-carousel-track]');
  if (!track) return;
  block.dataset.carouselInitialized = 'true';

  const viewport = matchCarouselViewport();
  applyCarouselViewportSettings(block, viewport);

  const carousel: Carousel = {
    scope: createPageScope(),
    block,
    track,
    clip: block.querySelector<HTMLElement>('[data-carousel-clip]')
      ?? block.querySelector<HTMLElement>('.project-image-carousel__clip')
      ?? track,
    slides: [],
    dotStrip: block.querySelector<HTMLElement>('[data-carousel-dot-strip]'),
    dotWindow: block.querySelector<HTMLElement>('[data-carousel-dot-window]'),
    dots: [],
    inkStrip: null,
    inkDots: [],
    grounds: [],
    captions: [],
    axis: block.dataset.orientation === 'vertical' ? 'vertical' : 'horizontal',
    heightMode: block.dataset.heightMode || 'dynamic',
    active: 0,
    progress: 0,
    viewport,
    frameHeights: [],
    captionHeights: [],
    captionWidths: new WeakMap(),
    tallestFrameHeight: 0,
    geometryRefreshFrame: 0,
    releaseSmoothingTimer: 0,
  };
  syncLayout(carousel);
  collectVisible(carousel);
  refreshGeometry(carousel);
  track.style.setProperty('--project-carousel-drag-tension', String(DEFAULT_DRAG_TUNING.tension));
  track.style.setProperty('--project-carousel-drag-threshold', `${DEFAULT_DRAG_TUNING.dragThreshold}px`);
  track.style.setProperty('--project-carousel-spring-back', `${DEFAULT_DRAG_TUNING.springBackMs}ms`);

  registry.set(block, carousel);
  if (inCarousel(carousel)) {
    block.dataset.activeIndex = '0';
    carousel.progress = progressFor(carousel);
    applyHeight(carousel);
    renderDots(carousel);
    syncCaptions(carousel);
  }
  carousel.scope.frame(() => block.classList.add('is-carousel-ready'));
  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (!registry.has(block)) return;
      scheduleGeometryRefresh(carousel);
    }).catch(() => {});
  }

  let frame = 0;
  track.addEventListener('scroll', () => {
    if (carousel.releaseSmoothingTimer) {
      window.clearTimeout(carousel.releaseSmoothingTimer);
      carousel.releaseSmoothingTimer = 0;
    }
    if (frame) return;
    frame = carousel.scope.frame(() => {
      frame = 0;
      sync(carousel);
    });
  }, { passive: true });

  owned(block, '[data-carousel-dot]').forEach((dot) => {
    dot.addEventListener('click', () => {
      if (!inCarousel(carousel)) return;
      scrollToIndex(carousel, Number(dot.dataset.carouselIndex) || 0);
    });
  });

  track.addEventListener('keydown', (event) => {
    if (!inCarousel(carousel) || touchesVideoControl(event)) return;
    const back = carousel.axis === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
    const forward = carousel.axis === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    if (event.key !== back && event.key !== forward) return;
    event.preventDefault();
    scrollToIndex(carousel, carousel.active + (event.key === forward ? 1 : -1));
  });

  bindDrag(carousel);
  bindTouchSnap(carousel);
  carousel.scope.listen(track, 'touchstart', () => clearReleaseSmoothing(carousel), { passive: true });
  carousel.scope.listen(track, 'touchend', (event) => {
    if ((event.touches?.length ?? 0) > 0 || !inCarousel(carousel)) return;
    if (carousel.axis === 'horizontal' && carousel.heightMode === 'dynamic') {
      carousel.block.dataset.carouselReleaseSmoothing = 'true';
    }
  }, { passive: true });
  carousel.scope.listen(track, 'touchcancel', () => {
    if (!inCarousel(carousel)) return;
    if (carousel.axis === 'horizontal' && carousel.heightMode === 'dynamic') {
      carousel.block.dataset.carouselReleaseSmoothing = 'true';
    }
  }, { passive: true });
  carousel.scope.listen(track, 'scrollend', () => {
    if (!carousel.block.dataset.carouselReleaseSmoothing) return;
    if (carousel.releaseSmoothingTimer) window.clearTimeout(carousel.releaseSmoothingTimer);
    carousel.releaseSmoothingTimer = carousel.scope.timeout(() => {
      carousel.releaseSmoothingTimer = 0;
      clearReleaseSmoothing(carousel);
    }, 80);
  }, { passive: true });
  carousel.scope.add(() => clearReleaseSmoothing(carousel));

  let observer: ResizeObserver | undefined;
  let mutations: MutationObserver | undefined;
  const observeIntrinsicGeometry = () => {
    if (!observer) return;
    observer.disconnect();
    carousel.slides.forEach((slide) => {
      const frame = slide.querySelector<HTMLElement>('[data-carousel-frame]') ?? slide;
      const surface = slide.querySelector<HTMLElement>('.project-image-carousel__surface');
      observer?.observe(frame);
      if (surface && surface !== frame) observer?.observe(surface);
    });
    carousel.captions.forEach((caption) => observer?.observe(caption));
  };
  const observeCaptionMutations = () => {
    if (!mutations) return;
    mutations.disconnect();
    carousel.captions.forEach((caption) => {
      mutations?.observe(caption, { childList: true, characterData: true, subtree: true });
    });
  };
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      syncViewportSettings(carousel);
      if (entries.some((entry) => entry.target !== carousel.block && entry.target !== carousel.track)) {
        scheduleGeometryRefresh(carousel);
      }
      void refreshCarouselMediaInk(carousel);
    });
    carousel.scope.add(() => observer?.disconnect());
    observeIntrinsicGeometry();
  }
  carousel.scope.listen(window, 'resize', () => {
    clearReleaseSmoothing(carousel);
    syncViewportSettings(carousel);
    scheduleGeometryRefresh(carousel);
    void refreshCarouselMediaInk(carousel);
  }, { passive: true });
  block.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    image.addEventListener('load', () => {
      scheduleGeometryRefresh(carousel);
      void refreshCarouselMediaInk(carousel);
    });
    if (!image.complete) return;
    void refreshCarouselMediaInk(carousel);
  });
  if (typeof MutationObserver !== 'undefined') {
    mutations = new MutationObserver(() => scheduleGeometryRefresh(carousel));
    observeCaptionMutations();
    carousel.scope.add(() => mutations?.disconnect());
  }
  carousel.rebindGeometryObservers = () => {
    observeIntrinsicGeometry();
    observeCaptionMutations();
  };
}

let refreshBound = false;

function queryCarouselsIn(root: ParentNode): HTMLElement[] {
  const matches: HTMLElement[] = [];
  if (root instanceof HTMLElement && root.matches(MULTI_IMAGE_ROOT)) {
    matches.push(root);
  }
  root.querySelectorAll<HTMLElement>(MULTI_IMAGE_ROOT).forEach((el) => {
    matches.push(el);
  });
  return matches;
}

export function bindProjectImageCarousels(root: ParentNode = document): void {
  let cancelDeferred: (() => void) | undefined;
  const first = () => queryCarouselsIn(root).forEach(initCarousel);
  if (root === document) cancelDeferred = afterSiteTransition(() => { cancelDeferred = undefined; first(); });
  else first();
  if (refreshBound) return;
  refreshBound = true;
  document.addEventListener('astro:page-load', () => {
    cancelDeferred?.();
    cancelDeferred = afterSiteTransition(() => {
      cancelDeferred = undefined;
      bindProjectImageCarousels();
    });
  });
  document.addEventListener('astro:before-swap', () => {
    cancelDeferred?.();
    cancelDeferred = undefined;
    registry.forEach((carousel, block) => { carousel.scope.destroy(); delete block.dataset.carouselInitialized; });
    registry.clear();
  });
  window.addEventListener('vcd:carousel-refresh', ((event: CustomEvent) => {
    const only = event.detail?.block as HTMLElement | undefined;
    registry.forEach((carousel, block) => {
      if (only && block !== only) return;
      refreshSettings(carousel);
    });
  }) as EventListener);
  window.addEventListener('vcd:dev-frame-changed', ((event: CustomEvent<{ target?: HTMLElement }>) => {
    const target = event.detail?.target;
    registry.forEach((carousel) => {
      if (target && !carousel.block.contains(target)) return;
      scheduleGeometryRefresh(carousel);
      void refreshCarouselMediaInk(carousel);
    });
  }) as EventListener);
  window.addEventListener('vcd:carousel-sync-captions', ((event: CustomEvent) => {
    const only = event.detail?.block as HTMLElement | undefined;
    registry.forEach((carousel, block) => {
      if (only && block !== only) return;
      collectVisible(carousel);
      refreshGeometry(carousel);
      carousel.rebindGeometryObservers?.();
      syncCaptions(carousel);
    });
  }) as EventListener);
}

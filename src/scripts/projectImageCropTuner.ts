import { bindImageReplaceControls } from '../lib/imageReplaceControls';
import { createImageReplacement } from '../lib/imageReplacement';
import { devEditPendingId, withDevEditTarget, canConvertCarouselToImage, canConvertImageToCarousel } from './devEditTarget';
import {
  imageGridConstrainedStyle,
  imageHasWidthConstraint,
  resolveImageGridConstrained,
  coverWidthFraction,
  type ImageGridConstrainPercent,
} from '../lib/responsiveImage';
import { projectImage } from '../lib/images';
import { canonicalSrcFromUrl, readTargetDims, readTargetSrc } from '../lib/cropTargetSource';
import { homeStageRatioVars, minimizeSlideStageRatio, resolveSlideStageRatio, slideStageRatioSource } from '../lib/homeStageRatio.mjs';
import { syncLightboxImage } from '../lib/imageLightbox';
import { createCropAuthorship, setImageVariantSetting, imageVariantSettingSource, imageVariantsSavePayload, type CropAuthorship, type ImageVariantSetting } from '../lib/imageVariantInheritance';
import 'color-dialog-box';
import { applyColorPickerStyles } from '../lib/colorPicker';
import { normalizeImageBackground } from '../lib/imageBackground.mjs';
import { applyImageAppearance, IMAGE_APPEARANCE_DEFAULTS, readImageAppearance } from '../lib/imageAppearance.mjs';
import { isPlaceholderSrc, projectMediaAlt, syncImageSourceDims, syncPlaceholderState } from '../lib/projectImageFrame';
import { cancelImagePreviewUpgrade } from '../lib/imagePreviewUpgrade';
import { bindFitPlaceholderLabel } from '../lib/placeholderLabel';
import { pageHistory, registerHistoryScope } from '../lib/devHistory';
import { multiImageItemBleed } from '../lib/multiImage';
import lockIcon from 'lucide-static/icons/lock.svg?raw';
import lockOpenIcon from 'lucide-static/icons/lock-open.svg?raw';
import { sizeIcon } from '../lib/icons';
import { createImageCropStage, cropResizeHeight } from '../lib/imageCropStage';
import { createCropWheelPanGain, createCropWheelZoomGain } from '../lib/cropWheelPan';

import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

export const mountProjectImageCropTuners = () => onPageLoad(() => {
  const pageScope = createPageScope();
  const LOCK_ICON = sizeIcon(lockIcon, 14);
  const LOCK_OPEN_ICON = sizeIcon(lockOpenIcon, 14);

  type ImageViewport = 'desktop' | 'tablet' | 'mobile';
  type StageRatioOwn = Partial<Record<ImageViewport, string>>;
  type ConstrainedByViewport = Record<ImageViewport, ImageGridConstrainPercent>;

  interface CropState {
    aspect: string;
    cx: number;
    cy: number;
    w: number;
  }

  const initProjectImageCropTuner = (tuner: HTMLElement) => {
    if (tuner.dataset.initialized === 'true') return;
    tuner.dataset.initialized = 'true';

    const preview = tuner.querySelector<HTMLElement>('[data-crop-preview]');
    const previewImage = tuner.querySelector<HTMLImageElement>('[data-crop-image]');
    const previewPlaceholderLabel = preview?.querySelector<HTMLElement>('.project-media__placeholder-label-text');
    const backgroundWrap = tuner.querySelector<HTMLElement>('[data-crop-background-wrap]');
    const backgroundInput = tuner.querySelector<HTMLInputElement>('[data-crop-background]');
    const backgroundSwatch = tuner.querySelector<HTMLButtonElement>('[data-crop-background-swatch]');
    const backgroundNone = tuner.querySelector<HTMLButtonElement>('[data-crop-background-none]');
    const backgroundPicker = tuner.querySelector<HTMLElement>('[data-crop-background-picker]');
    if (backgroundPicker) applyColorPickerStyles(backgroundPicker);
    const appearanceWrap = tuner.querySelector<HTMLElement>('[data-crop-appearance-wrap]');
    const outlineInput = tuner.querySelector<HTMLInputElement>('[data-crop-outline]');
    const roundedInput = tuner.querySelector<HTMLInputElement>('[data-crop-rounded]');
    const aspectRatioSelect = tuner.querySelector<HTMLSelectElement>('[data-crop-aspect-ratio]');
    const linkedAspectHint = tuner.querySelector<HTMLButtonElement>('[data-crop-linked-aspect-hint]');
    const linkedAspectTooltip = linkedAspectHint?.querySelector<HTMLElement>('[role="tooltip"]');
    const widthConstrainWrap = tuner.querySelector<HTMLElement>('[data-crop-width-constrain-wrap]');
    const widthConstrainSelect = tuner.querySelector<HTMLSelectElement>('[data-crop-width-constrain]');
    const heightConstrainWrap = tuner.querySelector<HTMLElement>('[data-crop-height-constrain-wrap]');
    const maxVhSelect = tuner.querySelector<HTMLSelectElement>('[data-crop-max-vh]');
    const viewportButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-crop-viewport]'),
    ];
    const mobileInsetControl = tuner.querySelector<HTMLElement>('[data-crop-mobile-inset]');
    const mobileInsetButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-crop-mobile-inset-value]'),
    ];
    const zoomInput = tuner.querySelector<HTMLInputElement>('[data-crop-zoom]');
    const zoomOutput = tuner.querySelector<HTMLOutputElement>('[data-crop-zoom-output]');
    const readout = tuner.querySelector<HTMLElement>('[data-crop-readout]');
    const status = tuner.querySelector<HTMLElement>('[data-crop-status]');
    const centerXButton = tuner.querySelector<HTMLButtonElement>('[data-crop-center-x]');
    const centerYButton = tuner.querySelector<HTMLButtonElement>('[data-crop-center-y]');
    const fitButton = tuner.querySelector<HTMLButtonElement>('[data-crop-fit]');
    const constraintButton = tuner.querySelector<HTMLButtonElement>('[data-crop-constraint]');
    const constraintState = tuner.querySelector<HTMLElement>('[data-crop-constraint-state]');
    const constraintIcon = tuner.querySelector<HTMLElement>('[data-crop-constraint-icon]');
    const saveButton = tuner.querySelector<HTMLButtonElement>('[data-crop-save]');
    const cancelButton = tuner.querySelector<HTMLButtonElement>('[data-crop-cancel]');
    const revertButton = tuner.querySelector<HTMLButtonElement>('[data-crop-revert]');
    const resetButton = tuner.querySelector<HTMLButtonElement>('[data-crop-reset]');
    const settingResetButtons = [...tuner.querySelectorAll<HTMLButtonElement>('[data-crop-reset-setting]')];
    const useGridDefaultButton = tuner.querySelector<HTMLButtonElement>('[data-crop-use-grid-default]');
    const replaceAssetsButton = tuner.querySelector<HTMLButtonElement>('[data-crop-replace-assets]');
    const makeCarouselButton = tuner.querySelector<HTMLButtonElement>('[data-crop-make-carousel]');
    const initialTarget = document.querySelector<HTMLElement>('[data-dev-image-target]');
    const initialImage = initialTarget?.querySelector<HTMLImageElement>('img');
    if (
      !preview ||
      !previewImage ||
      !appearanceWrap ||
      !outlineInput ||
      !roundedInput ||
      !aspectRatioSelect ||
      !widthConstrainWrap ||
      !widthConstrainSelect ||
      !heightConstrainWrap ||
      !maxVhSelect ||
      !viewportButtons.length ||
      !mobileInsetControl ||
      mobileInsetButtons.length !== 2 ||
      !zoomInput ||
      !zoomOutput ||
      !readout ||
      !status ||
      !centerXButton ||
      !centerYButton ||
      !fitButton ||
      !constraintButton ||
      !constraintState ||
      !constraintIcon ||
      !saveButton ||
      !revertButton ||
      !resetButton ||
      !useGridDefaultButton ||
      !replaceAssetsButton ||
      !initialTarget ||
      !initialImage
    ) return;

    const defaults: CropState = { aspect: 'original', cx: 0.5, cy: 0.5, w: 1 };
    type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
    const resizeHandles = [
      ...tuner.querySelectorAll<HTMLElement>('[data-crop-resize]'),
    ];
    const PRESET_ASPECT_RATIOS = new Set(
      [...aspectRatioSelect.options]
        .filter((option) => !option.dataset.cropCustomRatio)
        .map((option) => option.value),
    );
    const RATIO_MIN = 9 / 16;
    const RATIO_MAX = 5;
    const MIN_FRAME_HEIGHT_EM = 12;
    const viewportForWidth = (): ImageViewport => {
      if (window.innerWidth <= 767) return 'mobile';
      if (window.innerWidth <= 991) return 'tablet';
      return 'desktop';
    };
    const constraintStorageKey = 'tapicoImageCropConstrained';
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
    const gcd = (a: number, b: number): number => {
      let x = Math.abs(Math.round(a));
      let y = Math.abs(Math.round(b));
      while (y) {
        const next = x % y;
        x = y;
        y = next;
      }
      return x || 1;
    };
    const formatAspectRatio = (aspectRatio: string) => {
      if (aspectRatio === 'original') return 'original';
      const [widthRaw, heightRaw] = aspectRatio.split(':').map(Number);
      if (!widthRaw || !heightRaw) return aspectRatio;
      const width = Math.round(widthRaw);
      const height = Math.round(heightRaw);
      const divisor = gcd(width, height);
      const a = width / divisor;
      const b = height / divisor;
      if (a <= 100 && b <= 100) return `${a}:${b}`;
      return widthRaw >= heightRaw
        ? `${(widthRaw / heightRaw).toFixed(1)}:1`
        : `1:${(heightRaw / widthRaw).toFixed(1)}`;
    };
    const srcAspect = () => {
      const w = previewImage.naturalWidth || editedImage.naturalWidth;
      const h = previewImage.naturalHeight || editedImage.naturalHeight;
      return w && h ? w / h : 1;
    };

    const frameAspectOf = (aspect: string) => {
      if (aspect === 'original') return srcAspect();
      const [w, h] = aspect.split(':').map(Number);
      return w > 0 && h > 0 ? w / h : srcAspect();
    };

    const coverW = (aspect: string) => Math.min(1, frameAspectOf(aspect) / srcAspect());

    const contentH = (state: CropState) => (state.w * srcAspect()) / frameAspectOf(state.aspect);

    const zoomOf = (state: CropState) => coverW(state.aspect) / (state.w || 1);
    const wForZoom = (aspect: string, zoom: number) => coverW(aspect) / Math.max(zoom, 0.0001);
    const ZOOM_MIN = 0.01;
    const ZOOM_MAX = 100;
    const minZoom = () => (constrainToFrame() ? 1 : ZOOM_MIN);

    const hoverImgSrcAspect = (target: HTMLElement) => {
      const hoverImg = target.querySelector<HTMLImageElement>('.project-grid__img--hover');
      if (!hoverImg) return null;
      const w = hoverImg.naturalWidth;
      const h = hoverImg.naturalHeight;
      if (w > 0 && h > 0) return w / h;
      hoverImg.loading = 'eager';
      return null;
    };

    const bindHoverSrcAspect = (target: HTMLElement, fromAspect?: string) => {
      const hoverImg = target.querySelector<HTMLImageElement>('.project-grid__img--hover');
      if (!hoverImg) return;
      if (hoverImg.naturalWidth > 0 && hoverImg.naturalHeight > 0) return;
      hoverImg.loading = 'eager';
      pageScope.listen(hoverImg, 'load', () => {
        if (editTarget !== target || !draftHoverVariants) return;
        syncLinkedListingAspect(draftCoverVariants[selectedViewport].aspect, fromAspect);
        paintDraftCrop();
        flushDraftChrome();
      }, { once: true });
    };

    const hoverCoverW = (aspect: string, hoverAspect: number) => (
      Math.min(1, frameAspectOf(aspect) / hoverAspect)
    );

    const hoverZoomOf = (state: CropState, hoverAspect: number) => (
      hoverCoverW(state.aspect, hoverAspect) / (state.w || 1)
    );

    const hoverWForZoom = (aspect: string, zoom: number, hoverAspect: number) => (
      hoverCoverW(aspect, hoverAspect) / Math.max(zoom, 0.0001)
    );

    const currentFrameSize = () => {
      const width = preview.clientWidth || 1;
      return { width, height: width / frameAspectOf(draft.aspect) };
    };
    const ratioFromSize = (width: number, height: number) => {
      const clampedRatio = clamp(width / Math.max(height, 1e-6), RATIO_MIN, RATIO_MAX);
      const baseHeight = 100;
      const baseWidth = Math.max(1, Math.round(clampedRatio * baseHeight));
      const divisor = gcd(baseWidth, baseHeight);
      return `${baseWidth / divisor}:${baseHeight / divisor}`;
    };
    const syncAspectRatioSelect = () => {
      const customOption = aspectRatioSelect.querySelector<HTMLOptionElement>('[data-crop-custom-ratio]');
      if (PRESET_ASPECT_RATIOS.has(draft.aspect)) {
        customOption?.remove();
        aspectRatioSelect.value = draft.aspect;
        return;
      }
      const option = customOption ?? document.createElement('option');
      option.dataset.cropCustomRatio = 'true';
      option.value = draft.aspect;
      option.textContent = `Custom (${formatAspectRatio(draft.aspect)})`;
      if (!customOption) {
        const originalOption = aspectRatioSelect.querySelector('option[value="original"]');
        if (originalOption?.nextSibling) {
          aspectRatioSelect.insertBefore(option, originalOption.nextSibling);
        } else {
          aspectRatioSelect.append(option);
        }
      }
      aspectRatioSelect.value = draft.aspect;
    };

    let draftStageRatio: StageRatioOwn | null = null;
    const stageRatioBaselines = new Map<HTMLElement, StageRatioOwn>();
    let editTarget = initialTarget;
    let editedImage = initialImage;
    let selectedViewport = viewportForWidth();
    let editingSession = false;
    let draftDirty = false;
    let liveApply = false;
    let targetWasCropped = false;
    let targetHadOwnVariants = false;
    let targetVariantsAttr: string | null = null;
    let targetAuthoredVariantsAttr: string | null = null;
    let savedSinceSelect = false;
    let savedConstrained: ConstrainedByViewport = resolveImageGridConstrained(false);
    let draftConstrained: ConstrainedByViewport = resolveImageGridConstrained(false);
    let savedMaxVh: number | undefined;
    let draftMaxVh: number | undefined;
    let savedMobileInset = false;
    let draftMobileInset = false;
    let sourceRevision = 0;
    let savedBackground = 'transparent';
    let draftBackground = 'transparent';
    type Appearance = { outline: boolean; rounded: boolean };
    let savedAppearance: Appearance = { ...IMAGE_APPEARANCE_DEFAULTS.project };
    let draftAppearance: Appearance = { ...IMAGE_APPEARANCE_DEFAULTS.project };

    const isGridTarget = (target: HTMLElement) => target.classList.contains('project-image-grid__item');
    const isListingCover = (target: HTMLElement) => Boolean(target.dataset.devListingCover);
    const isStageTarget = (target: HTMLElement | null | undefined) => Boolean(target?.closest('.home-stage__slide'));
    const stageRoot = () => document.querySelector<HTMLElement>('.home-columns');
    const slideOf = (target: HTMLElement) => target.closest<HTMLElement>('.home-stage__slide');
    const listingHasHoverImage = (target: HTMLElement) => {
      const item = target.closest('[data-dev-project-slug]');
      if (item?.getAttribute('data-dev-hover-image')) return true;
      return Boolean(target.querySelector('.project-grid__img--hover:not([hidden])'));
    };
    const listingEditSlot = (target: HTMLElement): 'cover' | 'hover' => {
      if (!isListingCover(target)) return 'cover';
      if (target.classList.contains('is-dev-hover-forced')) return 'hover';
      return 'cover';
    };
    const isStandaloneMedia = (target: HTMLElement) => (
      target.classList.contains('project-media') && !isGridTarget(target)
    );
    const isCarouselItem = (target: HTMLElement) => (
      target.classList.contains('project-image-carousel__slide')
    );
    const supportsMaxVh = (target: HTMLElement) => (
      isStandaloneMedia(target) || isCarouselItem(target)
    );
    const MAX_VH_ALLOWED = new Set([90, 80, 70, 60, 50, 40, 30]);
    const normalizeMaxVh = (value: unknown): number | undefined => {
      if (value === true) return 80;
      if (value === false || value === null || value === undefined || value === '') return undefined;
      const n = Math.round(Number(value));
      return MAX_VH_ALLOWED.has(n) ? n : undefined;
    };

    const readConstrainedFromTarget = (target: HTMLElement): ConstrainedByViewport => {
      const raw = target.dataset.devConstrained;
      if (raw) {
        try {
          if (raw.startsWith('{')) {
            return resolveImageGridConstrained(JSON.parse(raw) as never);
          }
          if (raw === 'true') return resolveImageGridConstrained(true);
          if (raw === 'false') return resolveImageGridConstrained(false);
        } catch {
        }
      }
      if (target.classList.contains('project-media--constrained')) {
        return resolveImageGridConstrained(true);
      }
      return resolveImageGridConstrained(false);
    };

    const applyConstrainedStyle = (target: HTMLElement, constrained: ConstrainedByViewport) => {
      for (const part of imageGridConstrainedStyle(constrained).split(';')) {
        const colon = part.indexOf(':');
        if (colon < 0) continue;
        const key = part.slice(0, colon).trim();
        const value = part.slice(colon + 1).trim();
        if (key && value) target.style.setProperty(key, value);
      }
    };

    const readMaxVh = (target: HTMLElement): number | undefined => {
      const fromData = normalizeMaxVh(target.dataset.devMaxVh);
      if (fromData) return fromData;
      if (
        target.classList.contains('project-media--max-vh')
        || target.classList.contains('project-media--max80')
        || target.querySelector('.project-media__img--max-vh, .project-media__img--max80')
      ) {
        return 80;
      }
      return undefined;
    };

    const setMaxVhVar = (target: HTMLElement, maxVh: number | undefined) => {
      if (maxVh) target.style.setProperty('--project-max-vh', String(maxVh));
      else target.style.removeProperty('--project-max-vh');
    };

    const announceFrameChange = (target: HTMLElement) => {
      window.dispatchEvent(new CustomEvent('vcd:dev-frame-changed', { detail: { target } }));
    };

    const applyFrameFlagsLive = (
      target: HTMLElement,
      flags: { constrained: ConstrainedByViewport; maxVh: number | undefined },
    ) => {
      if (isCarouselItem(target)) {
        if (flags.maxVh) target.dataset.maxVh = String(flags.maxVh);
        else delete target.dataset.maxVh;
        target.dataset.devMaxVh = flags.maxVh ? String(flags.maxVh) : '';
        const root = target.closest<HTMLElement>('[data-multi-image]');
        target.dataset.mobileBleedEligible = root && multiImageItemBleed(root, target, flags.maxVh) ? 'true' : 'false';
        setMaxVhVar(target, flags.maxVh);
        announceFrameChange(target);
        window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', {
          detail: { block: root },
        }));
        return;
      }
      if (!isStandaloneMedia(target)) return;
      const hasConstraint = imageHasWidthConstraint(flags.constrained);
      applyConstrainedStyle(target, flags.constrained);
      target.classList.toggle('project-media--constrained', hasConstraint);
      target.dataset.devConstrained = JSON.stringify(flags.constrained);
      target.dataset.mobileBleedEligible = flags.constrained.mobile === 100 && !flags.maxVh ? 'true' : 'false';
      target.dataset.devCentered = hasConstraint ? 'true' : 'false';
      const hasMaxVh = !!flags.maxVh;
      target.classList.toggle('project-media--max-vh', hasMaxVh);
      target.classList.remove('project-media--max80');
      target.dataset.devMaxVh = hasMaxVh ? String(flags.maxVh) : '';
      setMaxVhVar(target, flags.maxVh);
      const image = target.querySelector<HTMLImageElement>('img');
      const cropped = target.classList.contains('project-cropped');
      image?.classList.toggle('project-media__img--max-vh', hasMaxVh && !cropped);
      image?.classList.remove('project-media__img--max80');
      const block = target.closest('.project-block');
      block?.classList.toggle('project-block--centered', hasConstraint || hasMaxVh);
      announceFrameChange(target);
    };

    const mobileBleedEligible = (target: HTMLElement) => {
      if (isStandaloneMedia(target)) {
        return draftConstrained.mobile === 100 && !draftMaxVh;
      }
      const root = target.closest<HTMLElement>('[data-multi-image]');
      if (root && target.matches('[data-carousel-slide]')) return multiImageItemBleed(root, target, draftMaxVh);
      const owner = target.dataset.mobileBleedEligible
        ? target
        : target.closest<HTMLElement>('.project-grid__item');
      if (owner?.dataset.mobileBleedEligible === 'true') {
        return true;
      }
      if (owner?.dataset.mobileBleedEligible === 'false') return false;
      return false;
    };

    const applyMobileInsetLive = (target: HTMLElement, inset: boolean) => {
      target.dataset.mobileInset = String(inset);
      const owner = target.closest<HTMLElement>('.project-grid__item');
      if (owner && owner !== target) owner.dataset.mobileInset = String(inset);
      announceFrameChange(target);
      const carousel = target.closest('[data-multi-image]');
      if (carousel) {
        window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', {
          detail: { block: carousel },
        }));
      }
    };

    const syncMobileInsetUi = () => {
      const visible = !isStandaloneMedia(editTarget) && selectedViewport === 'mobile' && mobileBleedEligible(editTarget);
      mobileInsetControl.hidden = !visible;
      mobileInsetButtons.forEach((button) => {
        const active = button.dataset.cropMobileInsetValue === String(draftMobileInset);
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    };

    const syncWidthConstrainUi = () => {
      const show = isStandaloneMedia(editTarget);
      widthConstrainWrap.hidden = !show;
      const mobile = selectedViewport === 'mobile' && !draftMaxVh;
      const width = draftConstrained[selectedViewport];
      const full = widthConstrainSelect.querySelector<HTMLOptionElement>('[value="100"]');
      const inset = widthConstrainSelect.querySelector<HTMLOptionElement>('[value="inset"]');
      if (full) full.label = mobile ? 'Full bleed' : 'Full width';
      if (inset) inset.hidden = !mobile;
      widthConstrainSelect.value = mobile && width === 100 && draftMobileInset ? 'inset' : String(width);
      heightConstrainWrap.hidden = !supportsMaxVh(editTarget);
      maxVhSelect.value = draftMaxVh ? String(draftMaxVh) : '';
      syncMobileInsetUi();
      syncInheritanceUi();
    };

    const gridDefaultAspectFor = (target: HTMLElement) => {
      const raw = target.dataset.devListingDefaultAspects;
      if (raw) {
        try {
          const aspects = JSON.parse(raw) as Record<ImageViewport, string>;
          return aspects[selectedViewport] ?? aspects.mobile ?? '4:3';
        } catch {
        }
      }
      return (
        target.dataset.devGridDefaultAspect
        || target.closest<HTMLElement>('[data-dev-grid-default-aspect]')?.dataset.devGridDefaultAspect
        || '1:1'
      );
    };

    const gridDefaultVariantsFor = (target: HTMLElement): Record<ImageViewport, CropState> => {
      const raw = target.dataset.devListingDefaultAspects;
      if (raw) {
        try {
          const aspects = JSON.parse(raw) as Record<ImageViewport, string>;
          const result = {} as Record<ImageViewport, CropState>;
          for (const viewport of ['desktop', 'tablet', 'mobile'] as ImageViewport[]) {
            const aspect = aspects[viewport] ?? '4:3';
            result[viewport] = { aspect, cx: 0.5, cy: 0.5, w: coverW(aspect) };
          }
          return result;
        } catch {
        }
      }
      const aspect = gridDefaultAspectFor(target);
      const base = { aspect, cx: 0.5, cy: 0.5, w: coverW(aspect) };
      return { desktop: { ...base }, tablet: { ...base }, mobile: { ...base } };
    };

    const syncUseGridDefaultButton = () => {
      useGridDefaultButton.hidden = true;
    };

    const readAppliedVariants = (
      target: HTMLElement,
    ): Record<ImageViewport, CropState> => {
      try {
        const parsed = JSON.parse(target.dataset.devImageVariants || '{}');
        return {
          desktop: { ...defaults, ...parsed.desktop },
          tablet: { ...defaults, ...parsed.desktop, ...parsed.tablet },
          mobile: {
            ...defaults,
            ...parsed.desktop,
            ...parsed.tablet,
            ...parsed.mobile,
          },
        };
      } catch {
        return {
          desktop: { ...defaults },
          tablet: { ...defaults },
          mobile: { ...defaults },
        };
      }
    };

    const readHoverAppliedVariants = (
      target: HTMLElement,
    ): Record<ImageViewport, CropState> => {
      try {
        const parsed = JSON.parse(target.dataset.devHoverVariants || '{}');
        return {
          desktop: { ...defaults, ...parsed.desktop },
          tablet: { ...defaults, ...parsed.desktop, ...parsed.tablet },
          mobile: {
            ...defaults,
            ...parsed.desktop,
            ...parsed.tablet,
            ...parsed.mobile,
          },
        };
      } catch {
        return {
          desktop: { ...defaults },
          tablet: { ...defaults },
          mobile: { ...defaults },
        };
      }
    };

    const syncLinkedAspectHint = () => {
      if (!linkedAspectHint || !linkedAspectTooltip) return;
      const show = isListingCover(editTarget) && listingHasHoverImage(editTarget);
      linkedAspectHint.hidden = !show;
      if (!show) return;
      const editingHover = activeSlot === 'hover';
      linkedAspectTooltip.textContent = editingHover
        ? 'Linked to the cover'
        : 'Linked to the hover image';
      linkedAspectHint.setAttribute('aria-label', linkedAspectTooltip.textContent);
    };

    const readConstraints = (): Record<ImageViewport, boolean> => {
      const defaults = { desktop: true, tablet: true, mobile: true };
      try {
        const raw = window.localStorage.getItem(constraintStorageKey);
        if (raw === null) return defaults;
        if (raw === 'true' || raw === 'false') {
          const value = raw !== 'false';
          return { desktop: value, tablet: value, mobile: value };
        }
        const parsed = JSON.parse(raw) as Partial<Record<ImageViewport, unknown>>;
        return {
          desktop: parsed.desktop !== false,
          tablet: parsed.tablet !== false,
          mobile: parsed.mobile !== false,
        };
      } catch {
        return defaults;
      }
    };

    const writeConstraints = (next: Record<ImageViewport, boolean>) => {
      try {
        window.localStorage.setItem(constraintStorageKey, JSON.stringify(next));
      } catch {
      }
    };

    let savedVariants = readAppliedVariants(editTarget);
    let draftVariants = structuredClone(savedVariants);
    let savedCoverVariants = structuredClone(savedVariants);
    let draftCoverVariants = structuredClone(savedVariants);
    let savedHoverVariants: Record<ImageViewport, CropState> | null = null;
    let draftHoverVariants: Record<ImageViewport, CropState> | null = null;
    let activeSlot: 'cover' | 'hover' = 'cover';
    let saved: CropState = { ...savedVariants[selectedViewport] };
    let draft: CropState = { ...draftVariants[selectedViewport] };
    const readAuthorship = (target: HTMLElement): CropAuthorship => {
      const read = (raw: string | undefined) => {
        try {
          const value = JSON.parse(raw || '{}');
          return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch { return {}; }
      };
      const cover = read(target.dataset.devImageVariantsAuthored ?? target.dataset.devImageVariants);
      const hover = read(target.dataset.devHoverVariantsAuthored ?? target.dataset.devHoverVariants);
      const resolved = [readAppliedVariants(target), readHoverAppliedVariants(target)];
      [cover, hover].forEach((variants, index) => {
        for (const viewport of ['desktop', 'tablet', 'mobile'] as ImageViewport[]) {
          const variant = variants[viewport];
          if (variant && ['aspectRatio', 'x', 'y', 'zoom'].some((key) => key in variant)) {
            variants[viewport] = { ...resolved[index][viewport] };
          }
        }
      });
      let constrained = read(target.dataset.devImageConstrainedAuthored ?? target.dataset.devConstrained);
      if (target.dataset.devImageConstrainedAuthored === undefined && !Object.keys(constrained).length) {
        const value = readConstrainedFromTarget(target).desktop;
        if (value !== 100) constrained = { desktop: value };
      }
      return { cover, hover, constrained };
    };
    const authorship = createCropAuthorship(readAuthorship(editTarget));
    const { authored } = authorship;
    const syncAuthorship = (target: HTMLElement, value: CropAuthorship) => {
      target.dataset.devImageVariantsAuthored = JSON.stringify(value.cover);
      target.dataset.devHoverVariantsAuthored = JSON.stringify(value.hover);
      target.dataset.devImageConstrainedAuthored = JSON.stringify(value.constrained);
    };
    const defaultAspectsFor = (target: HTMLElement) => {
      if (target.dataset.devListingDefaultAspects) {
        try { return JSON.parse(target.dataset.devListingDefaultAspects); } catch {}
      }
      return target.dataset.devGridDefaultAspect
        || target.closest<HTMLElement>('[data-dev-grid-default-aspect]')?.dataset.devGridDefaultAspect
        || (isPlaceholderSrc(target.dataset.devImageSrc || '') ? '4:3' : 'original');
    };
    const resolveAuthoredDraft = () => {
      const dims = readTargetDims(pageImageFor(editTarget, 'cover'));
      const coverDims = activeSlot === 'cover' && draftSrcWidth && draftSrcHeight
        ? { width: draftSrcWidth, height: draftSrcHeight }
        : dims.srcWidth && dims.srcHeight ? { width: dims.srcWidth, height: dims.srcHeight } : undefined;
      draftCoverVariants = authorship.resolveCover(defaultAspectsFor(editTarget), coverDims);
      if (draftHoverVariants) {
        const hoverDims = readTargetDims(pageImageFor(editTarget, 'hover'));
        draftHoverVariants = authorship.resolveHover(draftCoverVariants, hoverDims.srcWidth && hoverDims.srcHeight
          ? { width: hoverDims.srcWidth, height: hoverDims.srcHeight } : undefined);
      }
      draftVariants = activeSlot === 'hover' && draftHoverVariants ? draftHoverVariants : draftCoverVariants;
      draftConstrained = authorship.resolveConstrained(draftMobileInset);
      draft = { ...draftVariants[selectedViewport] };
    };
    const commitDraftSettings = () => {
      if (!authorship.hasPending) return;
      constrainDraft();
      authorship.commit(activeSlot === 'hover' ? 'hover' : 'cover', selectedViewport, draft, isListingCover(editTarget));
      resolveAuthoredDraft();
    };
    const settingSource = (setting: ImageVariantSetting | 'width') => {
      if (setting === 'width' && selectedViewport === 'mobile' && draftMobileInset && mobileBleedEligible(editTarget)) return 'mobile';
      return authorship.source(activeSlot, selectedViewport, setting);
    };
    const syncInheritanceUi = () => {
      for (const setting of ['aspect', 'crop', 'width'] as const) {
        const source = settingSource(setting);
        const local = source === selectedViewport;
        const text = tuner.querySelector<HTMLElement>(`[data-crop-setting-source="${setting}"]`);
        if (setting === 'aspect' && isStageTarget(editTarget)) {
          const stageSource = slideStageRatioSource(draftStageRatio, selectedViewport);
          const stageLocal = stageSource === selectedViewport;
          if (text) {
            text.textContent = stageLocal ? 'Set here' : stageSource ? `From ${stageSource[0].toUpperCase()}${stageSource.slice(1)}` : 'Default';
            text.dataset.inheritance = stageLocal ? 'local' : 'inherited';
          }
          const stageReset = settingResetButtons.find((item) => item.dataset.cropResetSetting === setting);
          if (stageReset) stageReset.hidden = !stageLocal;
          continue;
        }
        if (text) {
          text.textContent = local ? 'Set here' : source ? `From ${source[0].toUpperCase()}${source.slice(1)}` : 'Default';
          text.dataset.inheritance = local ? 'local' : 'inherited';
        }
        const button = settingResetButtons.find((item) => item.dataset.cropResetSetting === setting);
        if (button) button.hidden = selectedViewport === 'desktop' || !local || (setting === 'width' && !isStandaloneMedia(editTarget));
      }
    };
    interface CropUndoEntry {
      authored: CropAuthorship;
      cover: CropState;
      hover: CropState | null;
      lock: boolean;
      widthConstrain: ImageGridConstrainPercent;
      selectedViewport: ImageViewport;
      activeSlot: 'cover' | 'hover';
      allCover: Record<ImageViewport, CropState>;
      allHover: Record<ImageViewport, CropState> | null;
      allDraft: Record<ImageViewport, CropState>;
      allConstrained: ConstrainedByViewport;
      allLocks: Record<ImageViewport, boolean>;
      maxVhValue: number | undefined;
      mobileInset: boolean;
      background: string;
      appearance: Appearance;
      cropped: boolean;
      ownVariants: boolean;
      hoverCropped: boolean;
      coverSrc: string;
      hoverSrc: string;
      src: string;
      srcWidth?: number;
      srcHeight?: number;
      coverWidth?: number;
      coverHeight?: number;
      stageRatio?: StageRatioOwn;
      maxVh?: { value: number | undefined };
    }

    let undoStack: CropUndoEntry[] = [];
    let redoStack: CropUndoEntry[] = [];
    let unregisterHistoryScope: (() => void) | null = null;
    let openingSnapshot: CropUndoEntry | null = null;
    const pageBaselines = new Map<HTMLElement, CropUndoEntry>();
    const appliedSnapshots = new Map<HTMLElement, CropUndoEntry>();
    const semanticCrop = (state: CropUndoEntry) => JSON.stringify({
      variants: state.allCover, hover: state.allHover, constrained: state.allConstrained, authored: state.authored,
      maxVh: state.maxVhValue, mobileInset: state.mobileInset,
      coverSrc: state.coverSrc, hoverSrc: state.hoverSrc,
      background: state.background,
      appearance: state.appearance,
      stageRatio: state.stageRatio,
    });
    const GESTURE_UNDO_CAP = 20;

    const snapshotViewport = (): CropUndoEntry => {
      commitDraftSettings();
      const vp = selectedViewport;
      draftVariants[vp] = { ...draft };
      if (isListingCover(editTarget)) {
        if (activeSlot === 'cover') draftCoverVariants[vp] = { ...draft };
        else if (draftHoverVariants) draftHoverVariants[vp] = { ...draft };
      }
      const cover = structuredClone(
        isListingCover(editTarget) ? draftCoverVariants[vp] : draftVariants[vp],
      );
      const hover = draftHoverVariants ? structuredClone(draftHoverVariants[vp]) : null;
      return {
        authored: structuredClone(authored),
        cover,
        hover,
        lock: constrainByViewport[vp],
        widthConstrain: draftConstrained[vp],
        selectedViewport: vp,
        activeSlot,
        allCover: structuredClone(isListingCover(editTarget) ? draftCoverVariants : draftVariants),
        allHover: draftHoverVariants ? structuredClone(draftHoverVariants) : null,
        allDraft: structuredClone(draftVariants),
        allConstrained: structuredClone(draftConstrained),
        allLocks: structuredClone(constrainByViewport),
        maxVhValue: draftMaxVh,
        mobileInset: draftMobileInset,
        background: draftBackground,
        appearance: { ...draftAppearance },
        ...(draftStageRatio ? { stageRatio: { ...draftStageRatio } } : {}),
        cropped: editTarget.classList.contains('project-cropped') || isGridTarget(editTarget),
        ownVariants: editTarget.dataset.devHasOwnVariants === 'true',
        hoverCropped: editTarget.classList.contains('project-grid__cover--hover-cropped'),
        coverSrc: activeSlot === 'cover' ? draftSrc : canonicalSrcFromUrl(editTarget.dataset.devImageSrc ? projectImage(editTarget.dataset.devImageSrc) : editTarget.querySelector<HTMLImageElement>('.project-grid__img--base')?.src || ''),
        hoverSrc: activeSlot === 'hover' ? draftSrc : canonicalSrcFromUrl(editTarget.dataset.devHoverImageSrc ? projectImage(editTarget.dataset.devHoverImageSrc) : editTarget.querySelector<HTMLImageElement>('.project-grid__img--hover')?.getAttribute('src') || ''),
        src: draftSrc,
        srcWidth: draftSrcWidth,
        srcHeight: draftSrcHeight,
        coverWidth: activeSlot === 'cover' ? draftSrcWidth : openingSnapshot?.coverWidth,
        coverHeight: activeSlot === 'cover' ? draftSrcHeight : openingSnapshot?.coverHeight,
      };
    };

    const pushUndo = (extra?: Partial<Pick<CropUndoEntry, 'src' | 'srcWidth' | 'srcHeight' | 'maxVh' | 'allCover' | 'allHover' | 'allDraft'>>) => {
      const entry: CropUndoEntry = { ...snapshotViewport(), ...extra };
      undoStack.push(entry);
      if (undoStack.length > GESTURE_UNDO_CAP) undoStack.splice(1, 1);
      redoStack = [];
    };

    const pushUndoIfNeeded = (captured: { value: boolean }, extra?: Pick<CropUndoEntry, 'src' | 'srcWidth' | 'srcHeight' | 'maxVh' | 'allCover' | 'allHover' | 'allDraft'>) => {
      if (captured.value) return;
      captured.value = true;
      pushUndo(extra);
    };

    const replacement = createImageReplacement<CropUndoEntry>({
      win: window,
      signal: pageScope.signal,
      saveButton,
      status,
      target: () => editTarget,
      slot: () => activeSlot,
      panel: () => tuner.closest<HTMLElement>('[data-dev-panel-key="image"]'),
      sourceRevision: () => sourceRevision,
      draftSrc: () => draftSrc,
      previewImage: () => previewImage,
      upload: (file) => uploadReplaceFile(file),
      pickFromLibrary: () => pickReplaceFromAssetManager(),
      snapshot: () => snapshotViewport(),
      undoStack: () => undoStack,
      redoStack: () => redoStack,
      applySource: (src, dims) => applyReplacementSource(src, dims),
      finishReplacement: (dims, image, url) => finishReplacement(dims, image, url),
      restoreHistory: (undo, redo, before) => {
        undoStack = undo;
        redoStack = redo;
        applyUndoEntry(before);
      },
    });

    const applyUndoEntry = (entry: CropUndoEntry) => {
      replacement.invalidate();
      const vp = entry.selectedViewport;
      selectedViewport = vp;
      activeSlot = entry.activeSlot;
      authorship.restore(entry.authored);
      syncAuthorship(editTarget, authored);
      if (entry.stageRatio) {
        draftStageRatio = { ...entry.stageRatio };
        applyStageRatioLive(draftStageRatio);
      }
      const activeImage = activeSlot === 'hover'
        ? editTarget.querySelector<HTMLImageElement>('.project-grid__img--hover')
        : (editTarget.querySelector<HTMLImageElement>('.project-grid__img--base')
          ?? editTarget.querySelector<HTMLImageElement>('img'));
      if (activeImage) editedImage = activeImage;
      draftCoverVariants = structuredClone(entry.allCover);
      draftHoverVariants = entry.allHover ? structuredClone(entry.allHover) : null;
      draftVariants = isListingCover(editTarget) && activeSlot === 'hover' && draftHoverVariants
        ? draftHoverVariants : draftCoverVariants;
      draftConstrained = structuredClone(entry.allConstrained);
      draftMaxVh = entry.maxVhValue;
      draftMobileInset = entry.mobileInset;
      draftBackground = entry.background;
      applyBackgroundLive(editTarget, draftBackground);
      draftAppearance = { ...entry.appearance };
      applyAppearanceLive(editTarget, draftAppearance);
      draftSrc = entry.src;
      draftSrcWidth = entry.srcWidth;
      draftSrcHeight = entry.srcHeight;
      draft = { ...draftVariants[vp] };
      constrainByViewport = structuredClone(entry.allLocks);
      writeConstraints(constrainByViewport);
      {
        applySrcLive(editTarget, entry.src, {
          ...(entry.srcWidth ? { srcWidth: entry.srcWidth } : {}),
          ...(entry.srcHeight ? { srcHeight: entry.srcHeight } : {}),
        });
        const url = projectImage(entry.src);
        previewImage.src = url;
        if (pageStage) pageStage.ghostImg.src = url;
      }
      maxVhSelect.value = draftMaxVh ? String(draftMaxVh) : '';
      if (isStandaloneMedia(editTarget)) {
        applyFrameFlagsLive(editTarget, {
          constrained: draftConstrained,
          maxVh: draftMaxVh,
        });
      }
      applyMobileInsetLive(editTarget, draftMobileInset);
      if (entry.coverSrc) applySrcLive(editTarget, entry.coverSrc, { srcWidth: entry.coverWidth, srcHeight: entry.coverHeight }, 'cover');
      if (isListingCover(editTarget) && entry.hoverSrc) applySrcLive(editTarget, entry.hoverSrc, undefined, 'hover');
      if (entry.cropped) beginLiveEdits();
      if (!entry.cropped && !isGridTarget(editTarget)) {
        editTarget.classList.remove('project-cropped', 'project-responsive-image');
        removeCropClipIfOwned(editedImage);
        if (isListingCover(editTarget)) {
          editTarget.classList.add('overflow-hidden');
          editedImage.classList.add('w-full', 'h-full', 'object-cover');
        }
        liveApply = false;
      }
      renderConstraint();
      syncWidthConstrainUi();
      renderDraft();
      editTarget.dataset.devHasOwnVariants = String(entry.ownVariants);
      if (!entry.cropped && !isGridTarget(editTarget)) delete editTarget.dataset.devImageVariants;
      if (isListingCover(editTarget)) {
        editTarget.classList.toggle('project-grid__cover--hover-cropped', entry.hoverCropped);
        if (!entry.hoverCropped) delete editTarget.dataset.devHoverVariants;
      }
    };

    const snapshotForRedo = (): CropUndoEntry => {
      const now = snapshotViewport();
      now.src = draftSrc;
      now.srcWidth = draftSrcWidth;
      now.srcHeight = draftSrcHeight;
      now.maxVhValue = draftMaxVh;
      return now;
    };

    const clearAllStacks = () => {
      undoStack = [];
      redoStack = [];
    };
    let constrainByViewport = readConstraints();
    const constrainToFrame = () => constrainByViewport[selectedViewport];
    const diskBaselines = new Map<string, {
      authored: CropAuthorship;
      variants: Record<ImageViewport, CropState>;
      constrained: ConstrainedByViewport;
      maxVh: number | undefined;
      mobileInset: boolean;
      appearance: Appearance;
      cropped: boolean;
      src: string;
      srcWidth?: number;
      srcHeight?: number;
    }>();
    const VIEWPORTS: ImageViewport[] = ['desktop', 'tablet', 'mobile'];
    let savedSrc = '';
    let draftSrc = '';
    let savedSrcWidth: number | undefined;
    let savedSrcHeight: number | undefined;
    let draftSrcWidth: number | undefined;
    let draftSrcHeight: number | undefined;
    const stagedSources = new Map<string, {
      src: string;
      srcWidth?: number;
      srcHeight?: number;
    }>();
    const pendingIdFor = (target: HTMLElement, slot: 'cover' | 'hover' = activeSlot) =>
      `${devEditPendingId('crop', target)}${slot === 'hover' ? ':hover' : ''}`;

    const snapshotBaseline = (target: HTMLElement) => {
      const image = target.querySelector<HTMLImageElement>('img');
      const dims = image ? readTargetDims(image) : {};
      return {
        authored: readAuthorship(target),
        variants: readAppliedVariants(target),
        constrained: isStandaloneMedia(target) ? readConstrainedFromTarget(target) : resolveImageGridConstrained(false),
        maxVh: supportsMaxVh(target) ? readMaxVh(target) : undefined,
        mobileInset: target.dataset.mobileInset === 'true'
          || target.closest<HTMLElement>('.project-grid__item')?.dataset.mobileInset === 'true',
        appearance: readAppearance(target),
        cropped: target.classList.contains('project-cropped') || isGridTarget(target),
        src: image ? readTargetSrc(image) : '',
        ...dims,
      };
    };

    let hostHome: { parent: Node; next: Node | null } | null = null;

    const closePanel = () => {
      if (hostHome) return;
      const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
      if (!panel || panel.hidden) return;
      panel.hidden = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
        detail: { panel },
      }));
    };

    const applyVariantsToTarget = (
      target: HTMLElement,
      variants: Record<ImageViewport, CropState>,
      options?: { clearOwn?: boolean; hoverVariants?: Record<ImageViewport, CropState> | null; authored?: CropAuthorship },
    ) => {
      VIEWPORTS.forEach((viewport) => {
        setTargetVariant(target, viewport, variants[viewport]);
      });
      if (options?.clearOwn) {
        delete target.dataset.devHasOwnVariants;
        target.dataset.devImageVariants = JSON.stringify(variants);
      } else {
        target.dataset.devImageVariants = JSON.stringify(variants);
        if (isGridTarget(target)) target.dataset.devHasOwnVariants = 'true';
      }
      if (options?.authored) syncAuthorship(target, options.authored);
      if (options?.hoverVariants) {
        target.dataset.devHoverVariants = JSON.stringify(options.hoverVariants);
        target.classList.add('project-grid__cover--hover-cropped');
        VIEWPORTS.forEach((viewport) => {
          setHoverTargetVariant(target, viewport, options.hoverVariants![viewport]);
        });
      }
    };

    const pageImageFor = (target: HTMLElement, slot?: 'cover' | 'hover') => {
      if (!slot && target === editTarget && editedImage?.isConnected) return editedImage;
      if (isListingCover(target) && (slot ?? activeSlot) === 'hover') {
        return target.querySelector<HTMLImageElement>('.project-grid__img--hover');
      }
      return (
        target.querySelector<HTMLImageElement>('.project-grid__img--base')
        ?? [...target.querySelectorAll<HTMLImageElement>('img')]
          .find((img) => !img.closest('.dev-crop-ghost'))
        ?? null
      );
    };

    const closeBackgroundPicker = () => {
      backgroundPicker?.shadowRoot?.querySelector<HTMLDialogElement>('dialog')?.close();
      backgroundPicker?.removeAttribute('open');
    };

    const syncBackgroundControl = () => {
      if (backgroundWrap) backgroundWrap.hidden = isListingCover(editTarget);
      if (isListingCover(editTarget)) return;
      if (backgroundInput) {
        backgroundInput.value = draftBackground === 'transparent' ? '' : draftBackground;
        backgroundInput.removeAttribute('aria-invalid');
      }
      if (backgroundSwatch) backgroundSwatch.style.backgroundColor = draftBackground;
      if (backgroundNone) {
        backgroundNone.setAttribute('aria-pressed', String(draftBackground === 'transparent'));
        backgroundNone.classList.toggle('is-selected', draftBackground === 'transparent');
      }
      const clip = preview.querySelector<HTMLElement>('.tapico-crop-tuner__preview-clip');
      if (clip) clip.style.backgroundColor = draftBackground;
      previewImage.style.backgroundColor = draftBackground;
      if (pageStage) pageStage.ghostImg.style.backgroundColor = draftBackground;
    };

    const applyBackgroundLive = (target: HTMLElement, value: string) => {
      if (isListingCover(target)) return;
      const background = normalizeImageBackground(value) ?? 'transparent';
      target.dataset.devImageBackground = background;
      target.style.setProperty('--project-image-background', background);
      if (target === editTarget) syncBackgroundControl();
    };

    const appearanceSurface = (target: HTMLElement): 'project' | 'stage' | null => {
      if (target.querySelector('video[data-project-inline-video]')) return null;
      if (target.closest('.home-stage__slide')) return 'stage';
      return isListingCover(target) ? null : 'project';
    };
    const readAppearance = (target: HTMLElement): Appearance => readImageAppearance(target)
      ?? { ...IMAGE_APPEARANCE_DEFAULTS[appearanceSurface(target) ?? 'project'] };
    const syncAppearanceControl = () => {
      appearanceWrap.hidden = !appearanceSurface(editTarget);
      outlineInput.checked = draftAppearance.outline;
      roundedInput.checked = draftAppearance.rounded;
      if (appearanceSurface(editTarget)) applyImageAppearance(preview, draftAppearance);
      else { delete preview.dataset.imageOutline; delete preview.dataset.imageRounded; }
    };
    const applyAppearanceLive = (target: HTMLElement, value: Appearance) => {
      if (appearanceSurface(target)) applyImageAppearance(target, value);
      if (target === editTarget) syncAppearanceControl();
    };
    const appearancePayload = (target: HTMLElement, value: Appearance, disk?: Appearance) => {
      const base = disk ?? IMAGE_APPEARANCE_DEFAULTS[appearanceSurface(target) ?? 'project'];
      return appearanceSurface(target) && (value.outline !== base.outline || value.rounded !== base.rounded)
        ? { outline: value.outline, rounded: value.rounded }
        : {};
    };

    const applySrcLive = (
      target: HTMLElement,
      src: string,
      dims?: { srcWidth?: number; srcHeight?: number },
      slot: 'cover' | 'hover' = activeSlot,
    ) => {
      if (!src) return null;
      const image = pageImageFor(target, slot);
      if (!image) return null;
      if (image.getAttribute('src') !== projectImage(src)) cancelImagePreviewUpgrade(image);
      sourceRevision += 1;
      image.removeAttribute('srcset');
      image.src = projectImage(src);
      if (!isListingCover(target)) {
        image.alt = projectMediaAlt(src, image.alt);
        syncLightboxImage(image, image.src);
      }
      syncPlaceholderState(target, src, slot);
      if (slot === 'hover') target.dataset.devHoverImageSrc = src;
      else {
        target.dataset.devImageSrc = src;
        syncImageSourceDims(target, dims);
      }
      if (isListingCover(target)) {
        const resolvedSrc = projectImage(src);
        if (slot === 'hover') {
          image.hidden = false;
          target.classList.add('project-grid__cover--has-hover');
        } else {
          delete target.dataset.devCoverEmpty;
        }
        const item = target.closest('[data-dev-project-slug]');
        const slug = item?.getAttribute('data-dev-project-slug') ?? target.dataset.devListingSlug;
        if (slug) {
          window.dispatchEvent(new CustomEvent('vcd:dev-listing-src', {
            detail: {
              slug,
              slot: slot === 'hover' ? 'hoverImage' : 'image',
              src: resolvedSrc,
            },
          }));
        }
      }
      if (target === editTarget) syncPreviewPlaceholder();
      return image;
    };

    const constrainDraft = () => {
      draft.w = clamp(draft.w, coverW(draft.aspect) / ZOOM_MAX, coverW(draft.aspect) / minZoom());
      if (!constrainToFrame()) {
        const h = contentH(draft);
        const xReach = Math.max(1.5, draft.w / 2);
        const yReach = Math.max(1.5, h / 2);
        draft.cx = clamp(draft.cx, 0.5 - xReach, 0.5 + xReach);
        draft.cy = clamp(draft.cy, 0.5 - yReach, 0.5 + yReach);
        return;
      }
      const h = contentH(draft);
      draft.cx = clamp(draft.cx, draft.w / 2, 1 - draft.w / 2);
      draft.cy = clamp(draft.cy, h / 2, 1 - h / 2);
    };

    const renderConstraint = () => {
      const locked = constrainToFrame();
      zoomInput.min = String(minZoom());
      constraintButton.setAttribute('aria-pressed', locked ? 'true' : 'false');
      constraintButton.classList.toggle('is-locked', locked);
      constraintIcon.innerHTML = locked ? LOCK_ICON : LOCK_OPEN_ICON;
      constraintState.textContent = locked ? 'Crop locked' : 'Crop unlocked';
    };

    const setCropVariables = (element: HTMLElement, crop: CropState) => {
      element.style.setProperty('--tuner-content-w', String(crop.w));
      element.style.setProperty('--tuner-content-cx', String(crop.cx));
      element.style.setProperty('--tuner-content-cy', String(crop.cy));
    };

    const setTargetVariant = (
      target: HTMLElement,
      viewport: ImageViewport,
      crop: CropState,
    ) => {
      const ratioNum = crop.aspect === 'original'
        ? null
        : (() => {
          const [widthRaw, heightRaw] = crop.aspect.split(':').map(Number);
          return widthRaw && heightRaw ? widthRaw / heightRaw : null;
        })();
      target.style.setProperty(
        `--project-image-ratio-${viewport}`,
        crop.aspect === 'original'
          ? 'var(--project-image-original-ratio, 1 / 1)'
          : crop.aspect.replace(':', ' / '),
      );
      target.style.setProperty(
        `--project-image-ratio-num-${viewport}`,
        ratioNum === null
          ? 'var(--project-image-original-ratio-num, 1)'
          : String(ratioNum),
      );
      target.style.setProperty(`--project-content-w-${viewport}`, String(crop.w));
      target.style.setProperty(`--project-content-cx-${viewport}`, String(crop.cx));
      target.style.setProperty(`--project-content-cy-${viewport}`, String(crop.cy));
    };

    const setHoverTargetVariant = (
      target: HTMLElement,
      viewport: ImageViewport,
      crop: CropState,
    ) => {
      target.style.setProperty(`--project-hover-content-w-${viewport}`, String(crop.w));
      target.style.setProperty(`--project-hover-content-cx-${viewport}`, String(crop.cx));
      target.style.setProperty(`--project-hover-content-cy-${viewport}`, String(crop.cy));
    };

    const syncLinkedListingAspect = (aspect: string, fromHoverAspect?: string) => {
      if (!isListingCover(editTarget)) return;
      draftCoverVariants[selectedViewport].aspect = aspect;
      if (draftHoverVariants) {
        const hoverState = draftHoverVariants[selectedViewport];
        const zoomAspect = fromHoverAspect ?? hoverState.aspect;
        const hoverSrcAspect = hoverImgSrcAspect(editTarget);
        if (hoverSrcAspect) {
          const zoom = hoverZoomOf({ ...hoverState, aspect: zoomAspect }, hoverSrcAspect);
          hoverState.w = hoverWForZoom(aspect, Math.max(minZoom(), zoom), hoverSrcAspect);
        } else {
          bindHoverSrcAspect(editTarget, zoomAspect);
        }
        hoverState.aspect = aspect;
        setHoverTargetVariant(editTarget, selectedViewport, hoverState);
        editTarget.classList.add('project-grid__cover--hover-cropped');
        editTarget.dataset.devHoverVariants = JSON.stringify(draftHoverVariants);
      }
    };

    const setStageCropFrame = (slide: HTMLElement, on: boolean) => {
      slide.querySelector('[data-stage-inner]')?.classList.toggle('project-crop-clip', on);
      slide.querySelector('[data-stage-inner] > img')?.classList.toggle('home-stage__img', !on);
    };

    const ensureCropClip = (target: HTMLElement, image: HTMLImageElement) => {
      if (isGridTarget(target)) return;
      if (isStageTarget(target)) return setStageCropFrame(slideOf(target)!, true);
      if (image.parentElement?.classList.contains('project-crop-clip')) return;
      const clip = document.createElement('div');
      clip.className = 'project-crop-clip';
      image.replaceWith(clip);
      clip.append(image);
    };

    const ensureListingCropClip = (target: HTMLElement) => {
      if (isStageTarget(target)) return setStageCropFrame(slideOf(target)!, true);
      const stack = target.querySelector('.project-grid__stack');
      if (!stack) return;
      let clip = stack.querySelector('.project-crop-clip');
      const base = stack.querySelector<HTMLImageElement>('.project-grid__img--base');
      const hover = stack.querySelector<HTMLElement>('.project-grid__hover-layer');
      if (!clip && base) {
        clip = document.createElement('div');
        clip.className = 'project-crop-clip';
        base.replaceWith(clip);
        clip.append(base);
      }
      if (clip && hover && hover.parentElement !== clip) {
        clip.append(hover);
      }
    };

    const removeCropClipIfOwned = (image: HTMLImageElement) => {
      if (isStageTarget(image)) return setStageCropFrame(slideOf(image)!, false);
      const clip = image.parentElement;
      if (!clip?.classList.contains('project-crop-clip')) return;
      if (clip.childElementCount !== 1) return;
      clip.replaceWith(image);
    };

    const stageRatioDefaults = () => {
      try { return JSON.parse(document.querySelector<HTMLElement>('[data-stage-ratio-default]')?.dataset.stageRatioDefault ?? 'null'); } catch { return null; }
    };

    const readStageRatio = (target: HTMLElement): StageRatioOwn | null => {
      const slide = slideOf(target);
      if (!slide) return null;
      try { return minimizeSlideStageRatio(JSON.parse(slide.dataset.stageRatioOwn ?? 'null'), stageRatioDefaults()); } catch { return null; }
    };

    const applyStageRatioLive = (own: StageRatioOwn, target: HTMLElement = editTarget) => {
      const slide = slideOf(target);
      if (!slide) return;
      const ratios = resolveSlideStageRatio(own, stageRatioDefaults()) as Record<ImageViewport, string>;
      slide.dataset.stageRatioOwn = JSON.stringify(own);
      slide.dataset.stageRatio = JSON.stringify(ratios);
      target.dataset.devListingDefaultAspects = JSON.stringify(ratios);
      const vars = homeStageRatioVars(ratios);
      for (const [name, value] of vars) slide.style.setProperty(name, value);
      const root = stageRoot();
      if (root && slide.hasAttribute('data-active')) for (const [name, value] of vars) root.style.setProperty(name, value);
    };

    const queueStageRatio = (ratios: StageRatioOwn, target: HTMLElement = editTarget) => {
      const slide = slideOf(target);
      const baseline = slide && stageRatioBaselines.get(slide);
      const id = `home-stage-ratio:${target.dataset.devDocument}`;
      if (!baseline || JSON.stringify(ratios) === JSON.stringify(baseline)) {
        window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id } }));
        return;
      }
      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', { detail: {
        id,
        kind: 'layout-field',
        payload: {
          document: target.dataset.devDocument,
          path: [...JSON.parse(target.dataset.devImagePath || '[]'), 'stageRatio'],
          value: { ...ratios },
        },
        revert: () => {
          if (target === editTarget) draftStageRatio = { ...baseline };
          applyStageRatioLive(baseline, target);
        },
      } }));
    };

    const beginLiveEdits = () => {
      if (!editingSession || liveApply) return;
      liveApply = true;
      if (!isGridTarget(editTarget)) {
        editTarget.classList.add('project-responsive-image', 'project-cropped');
        if (isListingCover(editTarget)) {
          editTarget.classList.remove('overflow-hidden');
        }
        if (isListingCover(editTarget)) {
          ensureListingCropClip(editTarget);
        } else {
          ensureCropClip(editTarget, editedImage);
        }
        editedImage.classList.remove('project-media__img--max-vh', 'project-media__img--max80');
        editedImage.classList.remove('w-full', 'h-full', 'object-cover');
      }
    };

    const beginCropEdit = (setting: ImageVariantSetting | 'both' = 'crop') => {
      beginLiveEdits();
      authorship.mark(setting);
    };

    const paintDraftCrop = () => {
      commitDraftSettings();
      setCropVariables(preview, draft);
      if (liveApply) {
        VIEWPORTS.forEach((viewport) => {
          setTargetVariant(editTarget, viewport, draftCoverVariants[viewport]);
          if (draftHoverVariants) setHoverTargetVariant(editTarget, viewport, draftHoverVariants[viewport]);
        });
      }
    };

    const flushDraftChrome = (options?: { announce?: boolean }) => {
      preview.style.aspectRatio = draft.aspect === 'original'
        ? `${previewImage.naturalWidth || 1} / ${previewImage.naturalHeight || 1}`
        : draft.aspect.replace(':', ' / ');
      if (liveApply) {
        if (editedImage.naturalWidth && editedImage.naturalHeight) {
          editTarget.style.setProperty(
            '--project-image-original-ratio',
            `${editedImage.naturalWidth} / ${editedImage.naturalHeight}`,
          );
          editTarget.style.setProperty(
            '--project-image-original-ratio-num',
            String(editedImage.naturalWidth / editedImage.naturalHeight),
          );
        }
        editTarget.dataset.devImageVariants = JSON.stringify(draftCoverVariants);
        syncAuthorship(editTarget, authored);
        if (draftHoverVariants) {
          editTarget.dataset.devHoverVariants = JSON.stringify(draftHoverVariants);
        }
        if (options?.announce !== false) announceFrameChange(editTarget);
      }
      syncAspectRatioSelect();
      syncInheritanceUi();
      viewportButtons.forEach((button) => {
        const active = button.dataset.cropViewport === selectedViewport;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const zoom = zoomOf(draft);
      zoomInput.value = zoom.toFixed(3);
      zoomOutput.value = `${Math.round(zoom * 100)}%`;
      const ratioLabel = PRESET_ASPECT_RATIOS.has(draft.aspect)
        ? draft.aspect
        : formatAspectRatio(draft.aspect);
      readout.textContent = `${ratioLabel} · shows ${Math.round(draft.w * 100)}% of width · centre ${draft.cx.toFixed(3)}, ${draft.cy.toFixed(3)}`;
      syncMobileInsetUi();
      syncPageStageBox();
    };

    const syncDraftDirty = () => {
      draftDirty = Boolean(openingSnapshot && semanticCrop(openingSnapshot) !== semanticCrop(snapshotViewport()));
    };
    const renderDraft = () => {
      paintDraftCrop();
      flushDraftChrome();
      syncDraftDirty();
    };

    const applyPageCrop = (target: HTMLElement, state: CropUndoEntry, repaint = true) => {
      if (!target.isConnected) throw new Error('Restore this image before restoring its crop.');
      const listing = isListingCover(target);
      applyVariantsToTarget(target, state.allCover, { clearOwn: !state.ownVariants, hoverVariants: state.allHover, authored: state.authored });
      if (state.stageRatio) {
        if (target === editTarget) draftStageRatio = { ...state.stageRatio };
        applyStageRatioLive(state.stageRatio, target);
      }
      target.classList.toggle('project-cropped', state.cropped && !isGridTarget(target));
      target.classList.toggle('project-responsive-image', state.cropped || isGridTarget(target));
      if (!state.cropped) delete target.dataset.devImageVariants;
      if (listing) {
        target.classList.toggle('overflow-hidden', !state.cropped);
        target.classList.toggle('project-grid__cover--hover-cropped', state.hoverCropped);
        if (!state.hoverCropped) delete target.dataset.devHoverVariants;
      }
      const image = pageImageFor(target, 'cover');
      if (image && !isGridTarget(target)) {
        if (state.cropped) {
          if (listing) ensureListingCropClip(target);
          else ensureCropClip(target, image);
          image.classList.remove('w-full', 'h-full', 'object-cover');
        } else {
          removeCropClipIfOwned(image);
          image.style.width = '';
          image.style.height = '';
          if (listing) image.classList.add('w-full', 'h-full', 'object-cover');
        }
      }
      if (state.coverSrc) applySrcLive(target, state.coverSrc, { srcWidth: state.coverWidth, srcHeight: state.coverHeight }, 'cover');
      if (listing) {
        if (state.hoverSrc) applySrcLive(target, state.hoverSrc, undefined, 'hover');
        else {
          const hoverImage = pageImageFor(target, 'hover');
          if (hoverImage) { hoverImage.removeAttribute('src'); hoverImage.hidden = true; }
          target.dataset.devHoverImageSrc = '';
          target.classList.remove('project-grid__cover--has-hover');
          const slug = target.closest<HTMLElement>('[data-dev-project-slug]')?.dataset.devProjectSlug;
          if (slug) window.dispatchEvent(new CustomEvent('vcd:dev-listing-src', { detail: { slug, slot: 'hoverImage', src: '' } }));
        }
      }
      if (isStandaloneMedia(target) || isCarouselItem(target)) applyFrameFlagsLive(target, { constrained: state.allConstrained, maxVh: state.maxVhValue });
      applyMobileInsetLive(target, state.mobileInset);
      applyBackgroundLive(target, state.background);
      applyAppearanceLive(target, state.appearance);
      appliedSnapshots.set(target, structuredClone(state));
      for (const slot of listing ? ['cover', 'hover'] as const : ['cover'] as const) {
        const src = slot === 'cover' ? state.coverSrc : state.hoverSrc;
        stagedSources.set(pendingIdFor(target, slot), { src, srcWidth: state.srcWidth, srcHeight: state.srcHeight });
      }
      if (target === editTarget) {
        authorship.restore(state.authored);
        authorship.markSaved();
        savedCoverVariants = structuredClone(state.allCover);
        savedHoverVariants = state.allHover ? structuredClone(state.allHover) : null;
        draftCoverVariants = structuredClone(savedCoverVariants);
        draftHoverVariants = savedHoverVariants ? structuredClone(savedHoverVariants) : null;
        draftVariants = listing && activeSlot === 'hover' && draftHoverVariants ? draftHoverVariants : draftCoverVariants;
        savedVariants = listing && activeSlot === 'hover' && savedHoverVariants ? savedHoverVariants : savedCoverVariants;
        savedConstrained = { ...state.allConstrained };
        draftConstrained = { ...state.allConstrained };
        savedMaxVh = draftMaxVh = state.maxVhValue;
        savedMobileInset = draftMobileInset = state.mobileInset;
        savedBackground = draftBackground = state.background;
        savedAppearance = { ...state.appearance };
        draftAppearance = { ...state.appearance };
        if (repaint) { syncBackgroundControl(); syncAppearanceControl(); }
        savedSrc = draftSrc = listing && activeSlot === 'hover' ? state.hoverSrc : state.coverSrc;
        savedSrcWidth = draftSrcWidth = state.srcWidth;
        savedSrcHeight = draftSrcHeight = state.srcHeight;
        targetWasCropped = state.cropped;
        targetHadOwnVariants = state.ownVariants;
        targetVariantsAttr = state.cropped ? JSON.stringify(state.allCover) : null;
        saved = { ...savedVariants[selectedViewport] };
        draft = { ...draftVariants[selectedViewport] };
        liveApply = false;
        openingSnapshot = structuredClone(state);
        clearAllStacks();
        if (repaint) {
          renderDraft();
          syncWidthConstrainUi();
        }
      }
      announceFrameChange(target);
    };
    const recordPageCrop = (target: HTMLElement, before: CropUndoEntry, after: CropUndoEntry) => {
      if (pageHistory.replaying || (semanticCrop(before) === semanticCrop(after)
        && before.ownVariants === after.ownVariants && before.cropped === after.cropped)) return;
      const restore = (state: CropUndoEntry) => {
        const disk = structuredClone(pageBaselines.get(target) ?? before);
        applyPageCrop(target, state);
        const slots = isListingCover(target) ? ['cover', 'hover'] as const : ['cover'] as const;
        for (const slot of slots) {
          const id = pendingIdFor(target, slot);
          if (semanticCrop(state) === semanticCrop(disk) && state.cropped === disk.cropped && state.ownVariants === disk.ownVariants) {
            window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id } }));
            continue;
          }
          const clearVariants = !state.cropped || (isGridTarget(target) && !state.ownVariants);
          window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', { detail: {
            id, kind: 'crop', payload: {
              document: target.dataset.devDocument, path: JSON.parse(target.dataset.devImagePath || '[]'),
              ...(slot === 'cover' ? {
                ...(!isListingCover(target) ? { background: state.background } : {}),
                ...appearancePayload(target, state.appearance, disk.appearance),
                ...(clearVariants ? { clearVariants: true } : { variants: imageVariantsSavePayload(state.authored.cover) }),
                ...(state.coverSrc ? { src: state.coverSrc, srcWidth: state.coverWidth, srcHeight: state.coverHeight } : {}),
                ...(isStandaloneMedia(target) ? { constrained: { ...state.authored.constrained }, centered: imageHasWidthConstraint(state.allConstrained) } : {}),
                ...(supportsMaxVh(target) ? { maxVh: state.maxVhValue ?? 0 } : {}),
                ...(target.dataset.mobileInset !== undefined
                  || target.dataset.mobileBleedEligible === 'true'
                  || target.closest<HTMLElement>('.project-grid__item')?.dataset.mobileBleedEligible === 'true'
                  ? { mobileInset: state.mobileInset }
                  : {}),
              } : {
                slot: 'hoverImage',
                ...(state.hoverSrc ? { src: state.hoverSrc } : { clearHoverImage: true }),
                ...(state.hoverCropped && state.allHover ? { hoverVariants: imageVariantsSavePayload(state.authored.hover) } : { clearHoverVariants: true }),
              }),
            }, revert: () => applyPageCrop(target, disk),
          } }));
        }
        if (state.stageRatio && isStageTarget(target)) queueStageRatio(state.stageRatio, target);
      };
      pageHistory.push({ label: 'Edit image', undo: () => restore(before), redo: () => restore(after) });
    };

    const saveDraft = () => {
      if (replacement.isPending()) {
        status.textContent = 'Wait for the image replacement to finish.';
        return false;
      }
      commitDraftSettings();
      const target = editTarget;
      const beforeState = openingSnapshot ? structuredClone(openingSnapshot) : snapshotViewport();
      const documentKey = target.dataset.devDocument;
      let imagePath: Array<string | number> = [];
      try {
        imagePath = JSON.parse(target.dataset.devImagePath || '[]');
      } catch {
        imagePath = [];
      }
      if (!documentKey || !Array.isArray(imagePath) || !imagePath.length) {
        status.textContent = 'This image is not wired for saving.';
        return;
      }

      draftVariants[selectedViewport] = { ...draft };
      if (isListingCover(target)) {
        if (activeSlot === 'cover') {
          draftCoverVariants[selectedViewport] = { ...draft };
        } else if (draftHoverVariants) {
          draftHoverVariants[selectedViewport] = { ...draft };
        }
      }
      const stagedCoverVariants = structuredClone(draftCoverVariants);
      const stagedHoverVariants = draftHoverVariants
        ? structuredClone(draftHoverVariants)
        : null;
      const stagedVariants = isListingCover(target) ? stagedCoverVariants : structuredClone(draftVariants);
      const stagedConstrained = draftConstrained;
      const stagedMaxVh = draftMaxVh;
      const stagedMobileInset = draftMobileInset;
      const stagedAppearance = { ...draftAppearance };
      const standalone = isStandaloneMedia(target);
      const carouselItem = isCarouselItem(target);
      const persistCrop = targetWasCropped || liveApply;
      const srcChanged = Boolean(draftSrc) && draftSrc !== savedSrc;
      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, {
          authored: structuredClone(authorship.saved),
          variants: structuredClone(savedVariants),
          constrained: savedConstrained,
          maxVh: savedMaxVh,
          mobileInset: savedMobileInset,
          appearance: { ...savedAppearance },
          cropped: targetWasCropped,
          src: savedSrc,
          ...(savedSrcWidth ? { srcWidth: savedSrcWidth } : {}),
          ...(savedSrcHeight ? { srcHeight: savedSrcHeight } : {}),
        });
      }
      const baseline = structuredClone(diskBaselines.get(pendingId)!);
      const srcPending = Boolean(draftSrc) && draftSrc !== baseline.src;

      if (srcPending) {
        stagedSources.set(pendingId, {
          src: draftSrc,
          ...(draftSrcWidth ? { srcWidth: draftSrcWidth } : {}),
          ...(draftSrcHeight ? { srcHeight: draftSrcHeight } : {}),
        });
      } else {
        stagedSources.delete(pendingId);
      }

      if (persistCrop) {
        applyVariantsToTarget(target, stagedVariants, {
          hoverVariants: stagedHoverVariants,
          authored,
        });
        savedVariants = structuredClone(stagedVariants);
        savedCoverVariants = structuredClone(stagedCoverVariants);
        if (stagedHoverVariants) {
          savedHoverVariants = structuredClone(stagedHoverVariants);
          draftHoverVariants = structuredClone(stagedHoverVariants);
        }
        draftCoverVariants = structuredClone(stagedCoverVariants);
        saved = { ...stagedVariants[selectedViewport] };
        targetWasCropped = true;
      }
      if (srcChanged) {
        applySrcLive(target, draftSrc, activeSlot === 'hover'
          ? undefined
          : {
            ...(draftSrcWidth ? { srcWidth: draftSrcWidth } : {}),
            ...(draftSrcHeight ? { srcHeight: draftSrcHeight } : {}),
          });
        savedSrc = draftSrc;
        savedSrcWidth = draftSrcWidth;
        savedSrcHeight = draftSrcHeight;
      }
      if (standalone || carouselItem) {
        applyFrameFlagsLive(target, { constrained: stagedConstrained, maxVh: stagedMaxVh });
        savedConstrained = { ...stagedConstrained };
        savedMaxVh = stagedMaxVh;
      }
      applyMobileInsetLive(target, stagedMobileInset);
      savedMobileInset = stagedMobileInset;
      savedBackground = draftBackground;
      applyAppearanceLive(target, stagedAppearance);
      savedAppearance = stagedAppearance;
      authorship.markSaved();
      syncAuthorship(target, authored);
      savedSinceSelect = true;
      if (isGridTarget(target) && persistCrop) {
        target.dataset.devHasOwnVariants = 'true';
        targetHadOwnVariants = true;
        syncUseGridDefaultButton();
      }

      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: pendingId,
          kind: 'crop',
          payload: {
            document: documentKey,
            path: imagePath,
            ...(!isListingCover(target) ? { background: draftBackground } : {}),
            ...appearancePayload(target, stagedAppearance, baseline.appearance),
            ...(persistCrop ? { variants: imageVariantsSavePayload(authored.cover) } : {}),
            ...(persistCrop && stagedHoverVariants ? { hoverVariants: imageVariantsSavePayload(authored.hover) } : {}),
            ...(isListingCover(target)
              ? { slot: activeSlot === 'hover' ? 'hoverImage' : 'image' }
              : {}),
            ...(srcPending
              ? {
                src: draftSrc,
                ...(activeSlot !== 'hover' && draftSrcWidth ? { srcWidth: draftSrcWidth } : {}),
                ...(activeSlot !== 'hover' && draftSrcHeight ? { srcHeight: draftSrcHeight } : {}),
              }
              : {}),
            ...(standalone
              ? {
                constrained: { ...authored.constrained },
                centered: imageHasWidthConstraint(stagedConstrained),
                maxVh: stagedMaxVh ?? 0,
              }
              : {}),
            ...(carouselItem ? { maxVh: stagedMaxVh ?? 0 } : {}),
            ...(mobileBleedEligible(target) || target.dataset.mobileInset !== undefined
              ? { mobileInset: stagedMobileInset }
              : {}),
          },
          revert: () => applyPageCrop(target, pageBaselines.get(target) ?? beforeState),
        },
      }));

      if (isStageTarget(target) && draftStageRatio) queueStageRatio(draftStageRatio);

      const afterState = snapshotViewport();
      if (!pageBaselines.has(target)) pageBaselines.set(target, structuredClone(beforeState));
      appliedSnapshots.set(target, structuredClone(afterState));
      recordPageCrop(target, beforeState, afterState);
      openingSnapshot = structuredClone(afterState);

      status.textContent = 'Staged — use Save in the page bar to write to disk.';
      clearAllStacks();
      draftDirty = false;
      closePanel();
      return true;
    };

    const refreshCover = () => {
      if (editingSession) {
        if (viewportGateOk()) {
          if (!pageStage) mountPageStage();
        } else if (pageStage) {
          unmountPageStage({ immediate: true });
        }
      }
      if (editedImage.naturalWidth) renderDraft();
    };

    pageScope.listen(previewImage, 'load', refreshCover);
    pageScope.listen(window, 'resize', refreshCover);

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(refreshCover);
    resizeObserver?.observe(preview);

    const stripLiveCropFrame = () => {
      if (!editTarget || isGridTarget(editTarget)) return;
      editTarget.classList.remove('project-cropped', 'project-responsive-image');
      if (isListingCover(editTarget)) {
        editTarget.classList.add('overflow-hidden');
        editedImage.classList.add('w-full', 'h-full', 'object-cover');
      }
      if (targetVariantsAttr === null) delete editTarget.dataset.devImageVariants;
      else editTarget.dataset.devImageVariants = targetVariantsAttr;
      if (targetAuthoredVariantsAttr === null) delete editTarget.dataset.devImageVariantsAuthored;
      else editTarget.dataset.devImageVariantsAuthored = targetAuthoredVariantsAttr;
      removeCropClipIfOwned(editedImage);
    };

    const revertToSaved = (repaint = true) => {
      replacement.invalidate(repaint);
      const target = editTarget;
      if (!target) return;
      if (openingSnapshot) {
        applyPageCrop(target, openingSnapshot, repaint);
        draftDirty = false;
        return;
      }

      authorship.restore(authorship.saved);
      syncAuthorship(target, authored);
      draftCoverVariants = structuredClone(savedCoverVariants);
      if (savedHoverVariants) {
        draftHoverVariants = structuredClone(savedHoverVariants);
      }
      draftVariants = isListingCover(target) && activeSlot === 'hover' && draftHoverVariants
        ? structuredClone(draftHoverVariants)
        : isListingCover(target)
          ? structuredClone(draftCoverVariants)
          : structuredClone(savedVariants);
      saved = { ...draftVariants[selectedViewport] };
      draft = { ...saved };
      draftConstrained = { ...savedConstrained };
      draftMaxVh = savedMaxVh;
      draftMobileInset = savedMobileInset;
      draftBackground = savedBackground;
      applyBackgroundLive(target, draftBackground);
      draftAppearance = { ...savedAppearance };
      applyAppearanceLive(target, draftAppearance);
      if (repaint) syncBackgroundControl();
      const srcNeedsRestore = Boolean(savedSrc) && draftSrc !== savedSrc;
      draftSrc = savedSrc;
      draftSrcWidth = savedSrcWidth;
      draftSrcHeight = savedSrcHeight;

      if (liveApply || savedSinceSelect || srcNeedsRestore) {
        if (srcNeedsRestore) {
          applySrcLive(target, savedSrc, {
            ...(savedSrcWidth ? { srcWidth: savedSrcWidth } : {}),
            ...(savedSrcHeight ? { srcHeight: savedSrcHeight } : {}),
          });
          const url = projectImage(savedSrc);
          if (repaint) previewImage.src = url;
          if (pageStage) pageStage.ghostImg.src = url;
        }
        if (targetWasCropped || savedSinceSelect) {
          const variantsForTarget = isListingCover(target)
            ? savedCoverVariants
            : savedVariants;
          applyVariantsToTarget(
            target,
            variantsForTarget,
            {
              ...(isGridTarget(target) && !targetHadOwnVariants ? { clearOwn: true } : {}),
              ...(savedHoverVariants ? { hoverVariants: savedHoverVariants } : {}),
              authored: authorship.saved,
            },
          );
        } else if (liveApply || savedSinceSelect) {
          stripLiveCropFrame();
        }
      }

      if (isStandaloneMedia(target)) {
        applyFrameFlagsLive(target, {
          constrained: savedConstrained,
          maxVh: savedMaxVh,
        });
      }
      applyMobileInsetLive(target, savedMobileInset);
      if (repaint) syncWidthConstrainUi();
      liveApply = false;
      clearAllStacks();
      draftDirty = false;
    };

    let previewLabelObserver: MutationObserver | null = null;
    let previewLabelInputCleanup: (() => void) | null = null;
    let previewLabelFitCleanup: (() => void) | null = null;

    const isPlaceholderTarget = (target: HTMLElement | null): boolean => {
      if (!target) return false;
      if (target.classList.contains('project-media--placeholder')) return true;
      const src = activeSlot === 'hover'
        ? target.dataset.devHoverImageSrc
        : target.dataset.devImageSrc;
      if (src) return isPlaceholderSrc(src);
      const img = pageImageFor(target, activeSlot);
      return Boolean(img && isPlaceholderSrc(img.getAttribute('src') || img.src));
    };

    const syncPreviewPlaceholder = () => {
      if (!preview) return;
      const isPh = isPlaceholderTarget(editTarget);
      preview.classList.toggle('tapico-crop-tuner__preview--placeholder', isPh);
      previewLabelInputCleanup?.();
      previewLabelInputCleanup = null;
      previewLabelObserver?.disconnect();
      previewLabelObserver = null;
      previewLabelFitCleanup?.();
      previewLabelFitCleanup = null;

      if (!isPh || !previewPlaceholderLabel) return;

      const pageLabel = editTarget.querySelector<HTMLElement>('.project-media__placeholder-label-text');
      const syncLabelText = () => {
        if (!previewPlaceholderLabel) return;
        previewPlaceholderLabel.textContent = pageLabel?.textContent?.trim() || 'Placeholder';
        previewLabelFitCleanup?.();
        previewLabelFitCleanup = bindFitPlaceholderLabel(previewPlaceholderLabel);
      };
      syncLabelText();

      if (pageLabel) {
        const onInput = () => syncLabelText();
        pageScope.listen(pageLabel, 'input', onInput);
        pageScope.listen(pageLabel, 'keyup', onInput);
        previewLabelInputCleanup = () => {
          pageLabel.removeEventListener('input', onInput);
          pageLabel.removeEventListener('keyup', onInput);
        };
        previewLabelObserver = new MutationObserver(syncLabelText);
        previewLabelObserver.observe(pageLabel, { characterData: true, subtree: true, childList: true });
      }
    };

    const selectTarget = (target: HTMLElement, live: boolean) => {
      replacement.resetSession();
      const preserveLiveApply = editingSession && live && target === editTarget && liveApply;
      const preserveLocalHistory = editingSession && live && target === editTarget;
      if (!preserveLocalHistory) clearAllStacks();
      activeSlot = listingEditSlot(target);
      const image = activeSlot === 'hover'
        ? target.querySelector<HTMLImageElement>('.project-grid__img--hover')
        : (target.querySelector<HTMLImageElement>('.project-grid__img--base')
          ?? target.querySelector<HTMLImageElement>('img'));
      if (!image) return;

      unmountPageStage();
      resizeObserver?.unobserve(editTarget);
      editTarget = target;
      if (makeCarouselButton) {
        makeCarouselButton.hidden = !canConvertImageToCarousel(target);
      }
      editedImage = image;
      resizeObserver?.observe(editTarget);

      editingSession = live;
      liveApply = preserveLiveApply;
      targetWasCropped = target.classList.contains('project-cropped') || isGridTarget(target);
      targetHadOwnVariants = target.dataset.devHasOwnVariants === 'true';
      targetVariantsAttr = target.dataset.devImageVariants ?? null;
      targetAuthoredVariantsAttr = target.dataset.devImageVariantsAuthored ?? targetVariantsAttr;
      savedSinceSelect = false;
      authorship.restore(readAuthorship(target));
      authorship.markSaved();

      selectedViewport = viewportForWidth();
      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, snapshotBaseline(editTarget));
      }
      const baseline = diskBaselines.get(pendingId)!;
      const stagedSource = stagedSources.get(pendingId);
      savedCoverVariants = readAppliedVariants(editTarget);
      draftCoverVariants = structuredClone(savedCoverVariants);
      if (isListingCover(target) && listingHasHoverImage(target)) {
        savedHoverVariants = readHoverAppliedVariants(editTarget);
        draftHoverVariants = structuredClone(savedHoverVariants);
        bindHoverSrcAspect(target);
        syncLinkedListingAspect(draftCoverVariants[selectedViewport].aspect);
      } else {
        savedHoverVariants = null;
        draftHoverVariants = null;
      }
      savedVariants = activeSlot === 'hover' && savedHoverVariants
        ? savedHoverVariants
        : savedCoverVariants;
      draftVariants = activeSlot === 'hover' && draftHoverVariants
        ? draftHoverVariants
        : draftCoverVariants;
      savedConstrained = isStandaloneMedia(target) ? readConstrainedFromTarget(target) : resolveImageGridConstrained(false);
      draftConstrained = { ...savedConstrained };
      closeBackgroundPicker();
      savedBackground = normalizeImageBackground(target.dataset.devImageBackground) ?? 'transparent';
      savedMaxVh = supportsMaxVh(target) ? readMaxVh(target) : undefined;
      draftMaxVh = savedMaxVh;
      savedMobileInset = target.dataset.mobileInset === 'true'
        || target.closest<HTMLElement>('.project-grid__item')?.dataset.mobileInset === 'true';
      draftMobileInset = savedMobileInset;
      draftBackground = savedBackground;
      applyBackgroundLive(target, draftBackground);
      savedAppearance = readAppearance(target);
      draftAppearance = { ...savedAppearance };
      syncBackgroundControl();
      syncAppearanceControl();
      saved = { ...savedVariants[selectedViewport] };
      draft = { ...saved };
      savedSrc = stagedSource?.src ?? readTargetSrc(editedImage) ?? baseline.src;
      draftSrc = savedSrc;
      savedSrcWidth = stagedSource?.srcWidth ?? baseline.srcWidth;
      savedSrcHeight = stagedSource?.srcHeight ?? baseline.srcHeight;
      draftSrcWidth = savedSrcWidth;
      draftSrcHeight = savedSrcHeight;
      previewImage.src = editedImage.currentSrc || editedImage.src;
      syncPreviewPlaceholder();

      if (editedImage.complete) {
        refreshCover();
      } else {
        pageScope.listen(editedImage, 'load', refreshCover, { once: true });
      }
      if (isStageTarget(target)) {
        if (!preserveLocalHistory || !draftStageRatio) draftStageRatio = readStageRatio(target);
        const slide = slideOf(target);
        if (slide && draftStageRatio && !stageRatioBaselines.has(slide)) stageRatioBaselines.set(slide, { ...draftStageRatio });
      } else {
        draftStageRatio = null;
      }
      const stageSlide = isStageTarget(target);
      const originalOption = aspectRatioSelect.querySelector<HTMLOptionElement>('option[value="original"]');
      if (originalOption) originalOption.disabled = stageSlide;
      resizeHandles.forEach((handle) => { handle.hidden = stageSlide; });
      if (!preserveLocalHistory) {
        openingSnapshot = snapshotViewport();
        if (!pageBaselines.has(target)) pageBaselines.set(target, structuredClone(openingSnapshot));
      }
      draftDirty = false;
      renderConstraint();
      renderDraft();
      syncUseGridDefaultButton();
      syncWidthConstrainUi();
      syncLinkedAspectHint();
      if (live) {
        unregisterHistoryScope?.();
        unregisterHistoryScope = registerHistoryScope(tuner, {
          undo: undoLocal,
          redo: redoLocal,
        }, {
          owns: (target) => Boolean(target && (tuner.contains(target) || pageStage?.stage.contains(target) || target.closest('[data-dev-image-target]') === editTarget)),
        });
        mountPageStage();
        status.textContent = viewportGateOk()
          ? 'Editing this image — drag or two-finger swipe to pan, pinch/scroll to zoom, pull the handles to reshape.'
          : 'Editing this image. The page updates when you change the crop.';
      }
    };

    type PageStage = {
      ghost: HTMLElement;
      ghostImg: HTMLImageElement;
      stage: HTMLElement;
      target: HTMLElement;
    };
    let pageStage: PageStage | null = null;
    let closingStage: PageStage | null = null;
    let closingStageTimer = 0;

    pageScope.listen(document, 'load', (event) => {
      if (event.target !== editedImage || !pageStage || !isStageTarget(pageStage.target)) return;
      pageStage.ghostImg.src = editedImage.currentSrc || editedImage.src;
    }, { capture: true });

    const pageFrameFor = (target: HTMLElement): HTMLElement => (
      target.querySelector<HTMLElement>(':scope > .project-crop-clip')
      ?? target.querySelector<HTMLElement>(':scope > .project-grid__stack > .project-crop-clip')
      ?? target.querySelector<HTMLElement>('.project-image-grid__frame')
      ?? target
    );

    const viewportGateOk = () => selectedViewport === viewportForWidth();

    const syncPageStageBox = () => {
      if (!pageStage) return;
      const { target, ghost, stage } = pageStage;
      if (isStageTarget(target)) {
        ghost.style.inset = stage.style.inset = '0';
        return;
      }
      const frame = pageFrameFor(target);
      const ref = frame === target
        ? (isListingCover(target)
          ? target
          : (pageImageFor(target) ?? target))
        : frame;
      const box = ref === target
        ? { left: 0, top: 0, width: target.clientWidth, height: target.clientHeight }
        : (() => {
          const targetRect = target.getBoundingClientRect();
          const refRect = ref.getBoundingClientRect();
          return {
            left: refRect.left - targetRect.left + target.scrollLeft,
            top: refRect.top - targetRect.top + target.scrollTop,
            width: refRect.width,
            height: refRect.height,
          };
        })();
      for (const el of [ghost, stage]) {
        el.style.left = `${box.left}px`;
        el.style.top = `${box.top}px`;
        el.style.width = `${box.width}px`;
        el.style.height = `${box.height}px`;
      }
    };

    const finishClosingStage = (closing: NonNullable<typeof pageStage>) => {
      if (closingStage === closing) closingStage = null;
      if (closingStageTimer) {
        window.clearTimeout(closingStageTimer);
        closingStageTimer = 0;
      }
      closing.ghost.remove();
      closing.stage.remove();
      closing.target.classList.remove('dev-crop-stage-host');
      const carousel = closing.target.closest('[data-multi-image]');
      const track = closing.target.closest<HTMLElement>('[data-carousel-track]');
      const clip = closing.target.closest<HTMLElement>('[data-carousel-clip]')
        ?? track?.parentElement;
      track?.style.removeProperty('--project-carousel-crop-lock-height');
      clip?.style.removeProperty('--project-carousel-crop-lock-height');
      if (carousel) {
        window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: carousel } }));
      }
    };

    const unmountPageStage = (options?: { immediate?: boolean }) => {
      if (closingStage) finishClosingStage(closingStage);
      if (!pageStage) return;
      const closing = pageStage;
      pageStage = null;

      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const canFade = !options?.immediate
        && !reduceMotion
        && closing.ghost.classList.contains('is-visible');
      if (!canFade) {
        finishClosingStage(closing);
        return;
      }

      closingStage = closing;
      closing.ghost.classList.remove('is-visible');
      closing.stage.classList.remove('is-visible');
      const onEnd = (event: TransitionEvent) => {
        if (event.target !== closing.ghost || event.propertyName !== 'opacity') return;
        closing.ghost.removeEventListener('transitionend', onEnd);
        if (closingStage === closing) finishClosingStage(closing);
      };
      pageScope.listen(closing.ghost, 'transitionend', onEnd);
      closingStageTimer = pageScope.timeout(() => {
        if (closingStage === closing) finishClosingStage(closing);
      }, 250);
    };

    const capturePointer = (el: HTMLElement, pointerId: number) => {
      try {
        el.setPointerCapture(pointerId);
      } catch {
      }
    };

    const POINTER_PAN_GAIN = 1;
    const PINCH_ZOOM_EXPONENT = 1;
    const GESTURE_CHROME_MS = 64;

    const zoomAtClientPoint = (
      clientX: number,
      clientY: number,
      factor: number,
      bounds: DOMRect,
      captured?: { value: boolean },
    ) => {
      if (!bounds.width || !bounds.height) return;
      if (captured) pushUndoIfNeeded(captured);
      const fx = (clientX - bounds.left) / bounds.width;
      const fy = (clientY - bounds.top) / bounds.height;
      const sourceX = draft.cx + (fx - 0.5) * draft.w;
      const sourceY = draft.cy + (fy - 0.5) * contentH(draft);
      const coverWidth = coverW(draft.aspect);
      beginCropEdit();
      draft.w = clamp(draft.w / factor, coverWidth / ZOOM_MAX, coverWidth / minZoom());
      draft.cx = sourceX - (fx - 0.5) * draft.w;
      draft.cy = sourceY - (fy - 0.5) * contentH(draft);
    };

    const wireCropGestures = (
      surface: HTMLElement,
      options?: { stopPropagation?: boolean; ignoreSelector?: string },
    ) => {
      const pointers = new Map<number, { x: number; y: number }>();
      let panPointer: number | null = null;
      let panStartX = 0;
      let panStartY = 0;
      let panOriginX = 0.5;
      let panOriginY = 0.5;
      let panAxis: 'x' | 'y' | null = null;
      let pinch: {
        startDist: number;
        startW: number;
        startCx: number;
        startCy: number;
        startMidX: number;
        startMidY: number;
        sourceX: number;
        sourceY: number;
        bounds: DOMRect;
      } | null = null;
      let gestureBounds: DOMRect | null = null;
      let paintRaf = 0;
      let chromeRaf = 0;
      let chromeTimer = 0;
      let wheelIdleTimer = 0;
      let lastChromeAt = 0;
      let pendingStatus: string | null = null;
      let pointerDirty = false;
      const panGain = createCropWheelPanGain(140);
      const zoomGain = createCropWheelZoomGain(140);
      let lastWheelMode: boolean | null = null;
      let pendingWheel: {
        dx: number;
        dy: number;
        zoomDy: number;
        zoom: boolean;
        clientX: number;
        clientY: number;
      } | null = null;
      const gestureUndoCaptured = { value: false };

      const pointList = () => [...pointers.values()];

      const refreshGestureBounds = () => {
        gestureBounds = surface.getBoundingClientRect();
        return gestureBounds;
      };

      const boundsOrRefresh = () => {
        if (gestureBounds && gestureBounds.width && gestureBounds.height) return gestureBounds;
        return refreshGestureBounds();
      };

      const clearChromeSchedule = () => {
        if (chromeTimer) {
          window.clearTimeout(chromeTimer);
          chromeTimer = 0;
        }
        if (chromeRaf) {
          cancelAnimationFrame(chromeRaf);
          chromeRaf = 0;
        }
      };

      const flushGestureChrome = (force = false) => {
        clearChromeSchedule();
        if (force) {
          flushDraftChrome();
          if (pendingStatus != null) {
            status.textContent = pendingStatus;
            pendingStatus = null;
          }
          lastChromeAt = performance.now();
          return;
        }
        const zoom = zoomOf(draft);
        zoomInput.value = zoom.toFixed(3);
        zoomOutput.value = `${Math.round(zoom * 100)}%`;
        if (pendingStatus != null) {
          status.textContent = pendingStatus;
          pendingStatus = null;
        }
        lastChromeAt = performance.now();
      };

      const scheduleGestureChrome = () => {
        if (chromeTimer || chromeRaf) return;
        const wait = Math.max(0, GESTURE_CHROME_MS - (performance.now() - lastChromeAt));
        const run = () => {
          chromeTimer = 0;
          chromeRaf = pageScope.frame(() => {
            chromeRaf = 0;
            flushGestureChrome(false);
          });
        };
        if (wait <= 0) {
          run();
          return;
        }
        chromeTimer = pageScope.timeout(run, wait);
      };

      const applyPinchToDraft = () => {
        if (!pinch) return;
        const bounds = pinch.bounds;
        if (!bounds.width || !bounds.height) return;
        const [a, b] = pointList();
        if (!a || !b) return;
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dist < 8) return;
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const coverWidth = coverW(draft.aspect);
        const scale = Math.pow(pinch.startDist / dist, PINCH_ZOOM_EXPONENT);
        const newW = clamp(pinch.startW * scale, coverWidth / ZOOM_MAX, coverWidth / minZoom());
        const fx = (midX - bounds.left) / bounds.width;
        const fy = (midY - bounds.top) / bounds.height;
        pushUndoIfNeeded(gestureUndoCaptured);
        beginCropEdit();
        draft.w = newW;
        draft.cx = pinch.sourceX - (fx - 0.5) * draft.w;
        draft.cy = pinch.sourceY - (fy - 0.5) * contentH(draft);
        pendingStatus = `Zoom ${Math.round(zoomOf(draft) * 100)}% — unsaved changes.`;
      };

      const applyPanToDraft = () => {
        if (panPointer == null) return;
        const point = pointers.get(panPointer);
        if (!point) return;
        const bounds = boundsOrRefresh();
        if (!bounds.width || !bounds.height) return;
        const deltaX = point.x - panStartX;
        const deltaY = point.y - panStartY;
        pushUndoIfNeeded(gestureUndoCaptured);
        beginCropEdit();
        const nextX = panOriginX - (deltaX / bounds.width) * draft.w * POINTER_PAN_GAIN;
        const nextY = panOriginY - (deltaY / bounds.height) * contentH(draft) * POINTER_PAN_GAIN;
        draft.cx = panAxis === 'y' ? panOriginX : nextX;
        draft.cy = panAxis === 'x' ? panOriginY : nextY;
        pendingStatus = panAxis
          ? `${panAxis.toUpperCase()} axis locked — unsaved changes.`
          : 'Unsaved changes.';
      };

      const applyPendingWheel = () => {
        if (!pendingWheel) return;
        const { dx, dy, zoomDy, zoom, clientX, clientY } = pendingWheel;
        pendingWheel = null;
        const bounds = boundsOrRefresh();
        if (!bounds.width || !bounds.height) return;

        if (zoom) {
          const factor = Math.exp(-zoomDy);
          zoomAtClientPoint(clientX, clientY, factor, bounds, gestureUndoCaptured);
          pendingStatus = `Zoom ${Math.round(zoomOf(draft) * 100)}% — unsaved changes.`;
          return;
        }

        pushUndoIfNeeded(gestureUndoCaptured);
        beginCropEdit();
        draft.cx += (dx / bounds.width) * draft.w;
        draft.cy += (dy / bounds.height) * contentH(draft);
        pendingStatus = 'Unsaved changes.';
      };

      const flushGesturePaint = () => {
        paintRaf = 0;
        if (pendingWheel) applyPendingWheel();
        if (pointerDirty) {
          pointerDirty = false;
          if (pointers.size >= 2) applyPinchToDraft();
          else applyPanToDraft();
        }
        paintDraftCrop();
        scheduleGestureChrome();
      };

      const requestGesturePaint = () => {
        if (paintRaf) return;
        paintRaf = pageScope.frame(flushGesturePaint);
      };

      const beginPinch = (bounds: DOMRect) => {
        const [a, b] = pointList();
        if (!a || !b || !bounds.width || !bounds.height) return;
        const startDist = Math.hypot(a.x - b.x, a.y - b.y);
        if (startDist < 8) return;
        const startMidX = (a.x + b.x) / 2;
        const startMidY = (a.y + b.y) / 2;
        const fx = (startMidX - bounds.left) / bounds.width;
        const fy = (startMidY - bounds.top) / bounds.height;
        gestureBounds = bounds;
        pinch = {
          startDist,
          startW: draft.w,
          startCx: draft.cx,
          startCy: draft.cy,
          startMidX,
          startMidY,
          sourceX: draft.cx + (fx - 0.5) * draft.w,
          sourceY: draft.cy + (fy - 0.5) * contentH(draft),
          bounds,
        };
        panPointer = null;
        surface.classList.add('is-dragging');
      };

      const releaseAllCaptures = () => {
        for (const id of pointers.keys()) {
          if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
        }
      };

      const cropCanPan = () => {
        if (!constrainToFrame()) return true;
        const h = contentH(draft);
        const slackX = Math.max(0, 1 - draft.w);
        const slackY = Math.max(0, 1 - h);
        return slackX > 1e-4 || slackY > 1e-4;
      };

      const endGestureSession = () => {
        if (wheelIdleTimer) {
          window.clearTimeout(wheelIdleTimer);
          wheelIdleTimer = 0;
        }
        gestureBounds = null;
        panGain.reset();
        zoomGain.reset();
        lastWheelMode = null;
        if (paintRaf) {
          cancelAnimationFrame(paintRaf);
          flushGesturePaint();
        }
        flushGestureChrome(true);
        gestureUndoCaptured.value = false;
      };

      const armWheelIdleFlush = () => {
        if (wheelIdleTimer) window.clearTimeout(wheelIdleTimer);
        wheelIdleTimer = pageScope.timeout(() => {
          wheelIdleTimer = 0;
          if (pointers.size > 0 || pinch || panPointer != null) return;
          endGestureSession();
        }, 140);
      };

      pageScope.listen(surface, 'pointerdown', (event) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        if (
          options?.ignoreSelector
          && (event.target as HTMLElement | null)?.closest?.(options.ignoreSelector)
        ) return;
        event.preventDefault();
        if (options?.stopPropagation) event.stopPropagation();

        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        refreshGestureBounds();

        if (pointers.size >= 2) {
          releaseAllCaptures();
          beginPinch(boundsOrRefresh());
          return;
        }

        pinch = null;
        panPointer = event.pointerId;
        panStartX = event.clientX;
        panStartY = event.clientY;
        panOriginX = draft.cx;
        panOriginY = draft.cy;
        panAxis = null;
        surface.classList.add('is-dragging');
        capturePointer(surface, event.pointerId);
      });

      pageScope.listen(surface, 'pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

        if (pointers.size >= 2) {
          if (!pinch) beginPinch(boundsOrRefresh());
          pointerDirty = true;
          requestGesturePaint();
          return;
        }

        if (panPointer !== event.pointerId) return;
        if (event.pointerType === 'mouse' && event.buttons === 0) {
          panPointer = null;
          surface.classList.remove('is-dragging');
          endGestureSession();
          return;
        }
        const deltaX = event.clientX - panStartX;
        const deltaY = event.clientY - panStartY;
        if (event.shiftKey && !panAxis && Math.hypot(deltaX, deltaY) >= 3) {
          panAxis = Math.abs(deltaX) >= Math.abs(deltaY) ? 'x' : 'y';
        } else if (!event.shiftKey) {
          panAxis = null;
        }
        pointerDirty = true;
        requestGesturePaint();
      });

      const endPointer = (event: PointerEvent) => {
        if (!pointers.has(event.pointerId)) return;
        pointers.delete(event.pointerId);
        if (surface.hasPointerCapture(event.pointerId)) {
          surface.releasePointerCapture(event.pointerId);
        }

        if (pointers.size >= 2) {
          beginPinch(refreshGestureBounds());
          return;
        }

        pinch = null;
        if (pointers.size === 1) {
          const [id, point] = [...pointers.entries()][0];
          panPointer = id;
          panStartX = point.x;
          panStartY = point.y;
          panOriginX = draft.cx;
          panOriginY = draft.cy;
          panAxis = null;
          surface.classList.add('is-dragging');
          capturePointer(surface, id);
          return;
        }

        panPointer = null;
        surface.classList.remove('is-dragging');
        endGestureSession();
      };
      pageScope.listen(surface, 'pointerup', endPointer);
      pageScope.listen(surface, 'pointercancel', endPointer);
      pageScope.listen(surface, 'lostpointercapture', (event) => {
        if (pointers.size >= 2 || pinch) return;
        if (!pointers.has(event.pointerId)) return;
        endPointer(event);
      });

      pageScope.listen(surface, 'wheel', (event) => {
        event.preventDefault();
        const bounds = boundsOrRefresh();

        const zoom = event.ctrlKey || !cropCanPan();
        if (lastWheelMode !== null && lastWheelMode !== zoom) {
          if (pendingWheel && (pendingWheel.dx || pendingWheel.dy || pendingWheel.zoomDy)) {
            if (paintRaf) {
              cancelAnimationFrame(paintRaf);
              flushGesturePaint();
            } else {
              applyPendingWheel();
              paintDraftCrop();
            }
          }
          pendingWheel = null;
          panGain.reset();
        }
        lastWheelMode = zoom;
        if (!pendingWheel) {
          pendingWheel = {
            dx: 0,
            dy: 0,
            zoomDy: 0,
            zoom,
            clientX: event.clientX,
            clientY: event.clientY,
          };
        }
        if (zoom) {
          const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
          const dy = event.deltaY * unit;
          const gain = zoomGain.gainFor(0, dy, event.timeStamp);
          pendingWheel.zoomDy += dy * gain;
        } else {
          const gain = panGain.gainFor(event.deltaX, event.deltaY, event.timeStamp);
          zoomGain.gainFor(event.deltaX, event.deltaY, event.timeStamp);
          pendingWheel.dx += event.deltaX * gain;
          pendingWheel.dy += event.deltaY * gain;
        }
        pendingWheel.clientX = event.clientX;
        pendingWheel.clientY = event.clientY;
        requestGesturePaint();
        armWheelIdleFlush();
      }, { passive: false });
    };

    const wirePageStage = (stage: HTMLElement) => {
      wireCropGestures(stage, {
        stopPropagation: true,
        ignoreSelector: '[data-page-resize]',
      });

      stage.querySelectorAll<HTMLElement>('[data-page-resize]').forEach((handle) => {
        handle.hidden = isStageTarget(editTarget);
        pageScope.listen(handle, 'pointerdown', (event) => {
          if (event.button !== 0 || isStageTarget(editTarget)) return;
          event.preventDefault();
          event.stopPropagation();
          const dir = handle.dataset.pageResize as ResizeDir | undefined;
          if (!dir) return;
          const bounds = stage.getBoundingClientRect();
          resizePointerId = event.pointerId;
          resizeDir = dir;
          startX = event.clientX;
          startY = event.clientY;
          resizeStartWidth = bounds.width;
          resizeStartHeight = bounds.height;
          stage.classList.add('is-resizing');
          capturePointer(handle, event.pointerId);
        });
        pageScope.listen(handle, 'pointermove', (event) => {
          if (resizePointerId !== event.pointerId) return;
          applyResizeFromPointer(event.clientX, event.clientY);
        });
        const endResize = (event: PointerEvent) => {
          if (resizePointerId !== event.pointerId) return;
          resizePointerId = null;
          resizeDir = null;
          resizeUndoCaptured.value = false;
          stage.classList.remove('is-resizing');
          if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
        };
        pageScope.listen(handle, 'pointerup', endResize);
        pageScope.listen(handle, 'pointercancel', endResize);
      });
    };

    const mountPageStage = () => {
      unmountPageStage({ immediate: true });
      if (!editingSession || !viewportGateOk()) return;
      const target = editTarget;

      const { ghost, ghostImg, stage } = createImageCropStage({
        src: editedImage.src || editedImage.currentSrc,
        background: draftBackground,
      });

      const track = target.closest<HTMLElement>('[data-carousel-track]');
      const clip = target.closest<HTMLElement>('[data-carousel-clip]')
        ?? track?.parentElement;
      if (track) {
        const lockHeight = Math.round(track.getBoundingClientRect().height);
        if (lockHeight > 0) {
          track.style.setProperty('--project-carousel-crop-lock-height', `${lockHeight}px`);
          clip?.style.setProperty('--project-carousel-crop-lock-height', `${lockHeight}px`);
        }
      }

      target.classList.add('dev-crop-stage-host');
      target.prepend(ghost);
      target.append(stage);
      pageStage = { ghost, ghostImg, stage, target };
      wirePageStage(stage);
      syncPageStageBox();
      pageScope.frame(() => {
        pageScope.frame(() => {
          if (pageStage?.stage === stage) syncPageStageBox();
        });
      });
      pageScope.frame(() => {
        if (pageStage?.ghost !== ghost) return;
        ghost.classList.add('is-visible');
        stage.classList.add('is-visible');
      });
      const carousel = target.closest('[data-multi-image]');
      if (carousel) {
        window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: carousel } }));
      }
    };

    pageScope.listen(window, 'vcd:dev-listing-slot', ((event: CustomEvent<{ cover?: HTMLElement; slot?: 'cover' | 'hover' }>) => {
      const cover = event.detail?.cover;
      if (!(cover instanceof HTMLElement) || cover !== editTarget || !editingSession) return;
      selectTarget(cover, true);
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      const trigger = event.detail?.trigger as HTMLElement | undefined;
      if (!panel || panel !== tuner.closest('[data-dev-panel-key="image"]')) return;
      const target = trigger?.closest<HTMLElement>('[data-dev-image-target]')
        ?? trigger?.closest('.project-grid__item')?.querySelector<HTMLElement>('[data-dev-image-target]')
        ?? null;
      if (target) selectTarget(target, true);
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-crop-host', ((event: CustomEvent<{ target?: HTMLElement; host?: HTMLElement }>) => {
      const { target, host } = event.detail ?? {};
      if (host && target) {
        if (editingSession) teardownEditSession();
        hostHome ??= { parent: tuner.parentNode!, next: tuner.nextSibling };
        host.append(tuner);
        selectTarget(target, true);
        return;
      }
      if (!hostHome) return;
      teardownEditSession();
      hostHome.parent.insertBefore(tuner, hostHome.next);
      hostHome = null;
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-crop-hosted', ((event: CustomEvent<{ action?: 'commit' | 'revert' | 'undo' | 'redo' | 'dirty'; dirty?: boolean; blocked?: boolean }>) => {
      const detail = event.detail;
      if (!hostHome || !editingSession || !detail) return;
      if (detail.action === 'undo') undoLocal();
      else if (detail.action === 'redo') redoLocal();
      else if (detail.action === 'revert') revertButton.click();
      else {
        syncDraftDirty();
        detail.dirty = draftDirty || replacement.isPending();
        if (detail.action === 'commit' && detail.dirty) detail.blocked = saveDraft() !== true;
      }
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-image-replace', replacement.replaceFromRequest);

    const teardownEditSession = () => {
      closeBackgroundPicker();
      unregisterHistoryScope?.();
      unregisterHistoryScope = null;
      unmountPageStage();
      revertToSaved(false);
      editingSession = false;
    };

    pageScope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      if (panel && panel.dataset.devPanelKey !== 'image') return;
      teardownEditSession();
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-panels-closed', teardownEditSession);
    pageScope.listen(window, 'vcd:dev-mode-change', ((event: CustomEvent<{ active?: boolean }>) => {
      if (event.detail?.active === false) teardownEditSession();
    }) as EventListener);

    pageScope.add(() => {
      replacement.resetSession();
      closeBackgroundPicker();
      unregisterHistoryScope?.();
      unmountPageStage({ immediate: true });
      resizeObserver?.disconnect();
      previewLabelObserver?.disconnect();
      previewLabelInputCleanup?.();
      previewLabelFitCleanup?.();
      delete tuner.dataset.initialized;
    });

    selectTarget(initialTarget, false);

    viewportButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const viewport = button.dataset.cropViewport as ImageViewport | undefined;
        if (!viewport || viewport === selectedViewport) return;
        commitDraftSettings();
        selectedViewport = viewport;
        saved = { ...savedVariants[selectedViewport] };
        draft = { ...draftVariants[selectedViewport] };
        renderConstraint();
        renderDraft();
        syncWidthConstrainUi();
        if (editingSession) mountPageStage();
        status.textContent = viewportGateOk()
          ? `Editing the ${selectedViewport} display crop.`
          : `Editing the ${selectedViewport} display crop — use the preview above; the page shows the ${viewportForWidth()} crop.`;
      });
    });

    mobileInsetButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        if (selectedViewport !== 'mobile' || !mobileBleedEligible(editTarget)) return;
        const next = button.dataset.cropMobileInsetValue === 'true';
        if (next === draftMobileInset) return;
        pushUndo();
        draftMobileInset = next;
        applyMobileInsetLive(editTarget, draftMobileInset);
        renderDraft();
        status.textContent = next
          ? 'Mobile image inset — unsaved changes.'
          : 'Mobile image full bleed — unsaved changes.';
      });
    });

    const setStageRatio = (own: StageRatioOwn) => {
      beginCropEdit('crop');
      draftStageRatio = own;
      applyStageRatioLive(own);
      const aspect = (resolveSlideStageRatio(own, stageRatioDefaults()) as Record<ImageViewport, string>)[selectedViewport];
      draft.w = wForZoom(aspect, zoomOf(draft));
      draft.aspect = aspect;
      syncLinkedListingAspect(aspect);
    };

    const setDraftAspect = (aspect: string) => {
      if (isStageTarget(editTarget) && draftStageRatio) {
        setStageRatio({ ...draftStageRatio, [selectedViewport]: aspect });
        return;
      }
      const zoom = zoomOf(draft);
      beginCropEdit('both');
      draft.aspect = aspect;
      draft.w = wForZoom(aspect, zoom);
      syncLinkedListingAspect(aspect);
    };

    pageScope.listen(aspectRatioSelect, 'change', () => {
      if (isStageTarget(editTarget) && aspectRatioSelect.value === 'original') {
        syncAspectRatioSelect();
        return;
      }
      pushUndo();
      setDraftAspect(aspectRatioSelect.value);
      if (PRESET_ASPECT_RATIOS.has(draft.aspect)) {
        aspectRatioSelect.querySelector('[data-crop-custom-ratio]')?.remove();
      }
      renderDraft();
      status.textContent = 'Aspect ratio changed — unsaved changes.';
    });
    const resetSetting = (setting: ImageVariantSetting | 'width') => {
      if (setting === 'aspect' && isStageTarget(editTarget) && draftStageRatio) {
        if (slideStageRatioSource(draftStageRatio, selectedViewport) !== selectedViewport) return;
        pushUndo();
        const { [selectedViewport]: _reset, ...inherited } = draftStageRatio;
        setStageRatio(inherited);
        syncAspectRatioSelect();
        renderDraft();
        status.textContent = 'Restored inheritance — unsaved changes.';
        return;
      }
      if (selectedViewport === 'desktop') return;
      if (settingSource(setting) !== selectedViewport) return;
      pushUndo();
      authorship.reset(activeSlot, selectedViewport, setting, isListingCover(editTarget));
      if (setting === 'width' && selectedViewport === 'mobile') {
        draftMobileInset = false;
        applyMobileInsetLive(editTarget, false);
      }
      if (setting !== 'width') beginLiveEdits();
      resolveAuthoredDraft();
      syncAuthorship(editTarget, authored);
      if (setting === 'width') applyFrameFlagsLive(editTarget, { constrained: draftConstrained, maxVh: draftMaxVh });
      renderDraft();
      syncWidthConstrainUi();
      status.textContent = 'Restored inheritance — unsaved changes.';
    };
    settingResetButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => resetSetting(button.dataset.cropResetSetting as ImageVariantSetting | 'width'));
    });
    for (const [setting, label] of [
      ['aspect', tuner.querySelector('[data-crop-aspect-ratio-wrap] .dev-field__label')],
      ['width', widthConstrainWrap.querySelector('.dev-field__label')],
      ['crop', tuner.querySelector('[data-crop-setting-wrap="crop"] .dev-field__label')],
    ] as const) {
      if (!(label instanceof HTMLElement)) continue;
      label.title = 'Option/Alt-click to reset to inherited value';
      pageScope.listen(label, 'click', (event) => {
        if (!event.altKey) return;
        event.preventDefault();
        resetSetting(setting);
      });
    }

    let zoomEditing = false;
    pageScope.listen(zoomInput, 'input', () => {
      if (!zoomEditing) { pushUndo(); zoomEditing = true; }
      beginCropEdit();
      draft.w = wForZoom(draft.aspect, clamp(Number(zoomInput.value), minZoom(), ZOOM_MAX));
      renderDraft();
      status.textContent = 'Unsaved changes.';
    });

    pageScope.listen(zoomInput, 'change', () => { zoomEditing = false; });
    pageScope.listen(zoomInput, 'blur', () => { zoomEditing = false; });

    let startX = 0;
    let startY = 0;
    let resizePointerId: number | null = null;
    let resizeDir: ResizeDir | null = null;
    let resizeStartWidth = 0;
    let resizeStartHeight = 0;
    const resizeUndoCaptured = { value: false };

    const applyResizeFromPointer = (clientX: number, clientY: number) => {
      if (!resizeDir) return;
      pushUndoIfNeeded(resizeUndoCaptured);
      const width = resizeStartWidth || preview.clientWidth || 1;
      const rootFs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const pageWidth = Math.max(
        1,
        pageFrameFor(editTarget).getBoundingClientRect().width
          || editTarget.getBoundingClientRect().width
          || width,
      );
      const minHeightOnPage = rootFs * MIN_FRAME_HEIGHT_EM;
      const minHeight = Math.max(
        width / RATIO_MAX,
        minHeightOnPage * (width / pageWidth),
      );
      const maxHeight = width / RATIO_MIN;
      const height = cropResizeHeight(resizeDir, width, resizeStartHeight, clientX - startX, clientY - startY, minHeight, maxHeight);
      setDraftAspect(ratioFromSize(width, height));
      renderDraft();
      status.textContent = 'Frame resized — unsaved changes.';
    };

    resizeHandles.forEach((handle) => {
      pageScope.listen(handle, 'pointerdown', (event) => {
        if (event.button !== 0 || isStageTarget(editTarget)) return;
        event.preventDefault();
        event.stopPropagation();
        const dir = handle.dataset.cropResize as ResizeDir | undefined;
        if (!dir) return;
        const size = currentFrameSize();
        resizePointerId = event.pointerId;
        resizeDir = dir;
        startX = event.clientX;
        startY = event.clientY;
        resizeStartWidth = size.width;
        resizeStartHeight = size.height;
        preview.classList.add('is-resizing');
        handle.setPointerCapture(event.pointerId);
      });

      pageScope.listen(handle, 'pointermove', (event) => {
        if (resizePointerId !== event.pointerId) return;
        applyResizeFromPointer(event.clientX, event.clientY);
      });

      const endResize = (event: PointerEvent) => {
        if (resizePointerId !== event.pointerId) return;
        resizePointerId = null;
        resizeDir = null;
        resizeUndoCaptured.value = false;
        preview.classList.remove('is-resizing');
        if (handle.hasPointerCapture(event.pointerId)) {
          handle.releasePointerCapture(event.pointerId);
        }
      };

      pageScope.listen(handle, 'pointerup', endResize);
      pageScope.listen(handle, 'pointercancel', endResize);
    });

    wireCropGestures(preview, { ignoreSelector: '[data-crop-resize]' });

    pageScope.listen(centerXButton, 'click', () => {
      pushUndo();
      beginCropEdit();
      draft.cx = 0.5;
      renderDraft();
      status.textContent = 'Centred horizontally — unsaved changes.';
    });

    pageScope.listen(centerYButton, 'click', () => {
      pushUndo();
      beginCropEdit();
      draft.cy = 0.5;
      renderDraft();
      status.textContent = 'Centred vertically — unsaved changes.';
    });

    pageScope.listen(fitButton, 'click', () => {
      pushUndo();
      beginCropEdit();
      constrainByViewport = {
        ...constrainByViewport,
        [selectedViewport]: false,
      };
      writeConstraints(constrainByViewport);
      draft.cx = 0.5;
      draft.cy = 0.5;
      draft.w = Math.max(1, frameAspectOf(draft.aspect) / srcAspect());
      renderConstraint();
      renderDraft();
      status.textContent = 'Fit to frame — unsaved changes.';
    });

    pageScope.listen(constraintButton, 'click', () => {
      pushUndo();
      const before = { ...draft };
      const next = !constrainToFrame();
      constrainByViewport = {
        ...constrainByViewport,
        [selectedViewport]: next,
      };
      writeConstraints(constrainByViewport);
      renderConstraint();
      constrainDraft();
      if (draft.cx !== before.cx || draft.cy !== before.cy || draft.w !== before.w) beginCropEdit();
      renderDraft();
      status.textContent = next
        ? `Crop locked on ${selectedViewport} within the image bounds.`
        : `Crop unlocked on ${selectedViewport} — image edges may enter the frame.`;
    });

    pageScope.listen(widthConstrainSelect, 'change', () => {
      if (!isStandaloneMedia(editTarget)) {
        widthConstrainSelect.value = '100';
        return;
      }
      pushUndo();
      const value = widthConstrainSelect.value;
      const width = value === 'inset' ? 100 : value === 'text' ? 'text' : Number(value) as ImageGridConstrainPercent;
      authorship.setWidth(selectedViewport, width);
      if (selectedViewport === 'mobile') {
        draftMobileInset = value === 'inset';
        applyMobileInsetLive(editTarget, draftMobileInset);
      }
      draftConstrained = authorship.resolveConstrained(draftMobileInset);
      syncAuthorship(editTarget, authored);
      syncInheritanceUi();
      applyFrameFlagsLive(editTarget, {
        constrained: draftConstrained,
        maxVh: draftMaxVh,
      });
      status.textContent = `${widthConstrainSelect.selectedOptions[0].label} on ${selectedViewport} — unsaved changes.`;
      syncDraftDirty();
    });

    pageScope.listen(maxVhSelect, 'change', () => {
      if (!supportsMaxVh(editTarget)) {
        maxVhSelect.value = '';
        return;
      }
      pushUndo({ maxVh: { value: draftMaxVh } });
      draftMaxVh = normalizeMaxVh(maxVhSelect.value);
      applyFrameFlagsLive(editTarget, {
        constrained: draftConstrained,
        maxVh: draftMaxVh,
      });
      status.textContent = draftMaxVh
        ? `Height constrained to ${draftMaxVh}% view height — unsaved changes.`
        : 'Full height — unsaved changes.';
      syncWidthConstrainUi();
      syncDraftDirty();
    });

    const changeBackground = (value: string) => {
      const background = value.trim() ? normalizeImageBackground(value) : 'transparent';
      if (!background) {
        backgroundInput?.setAttribute('aria-invalid', 'true');
        status.textContent = 'Enter a hex colour, or choose None.';
        return;
      }
      if (background !== draftBackground) {
        pushUndo();
        draftBackground = background;
        applyBackgroundLive(editTarget, background);
        syncDraftDirty();
      } else syncBackgroundControl();
    };
    pageScope.listen(backgroundInput, 'change', () => changeBackground(backgroundInput!.value));
    pageScope.listen(backgroundNone, 'click', () => {
      changeBackground('transparent');
      closeBackgroundPicker();
    });
    pageScope.listen(backgroundSwatch, 'click', () => {
      backgroundPicker?.setAttribute('hex', draftBackground === 'transparent' ? '#ffffffff' : `${draftBackground}ff`);
      backgroundPicker?.setAttribute('open', 'true');
    });
    const changeAppearance = (key: keyof Appearance, value: boolean) => {
      if (draftAppearance[key] === value) return;
      pushUndo();
      draftAppearance = { ...draftAppearance, [key]: value };
      applyAppearanceLive(editTarget, draftAppearance);
      syncDraftDirty();
    };
    pageScope.listen(outlineInput, 'change', () => changeAppearance('outline', outlineInput.checked));
    pageScope.listen(roundedInput, 'change', () => changeAppearance('rounded', roundedInput.checked));
    pageScope.listen(backgroundPicker, 'update-color', ((event: CustomEvent<{ hex?: string }>) => {
      if (event.detail?.hex) changeBackground(event.detail.hex);
    }) as EventListener);

    const readFileAsBase64 = (file: File) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        resolve(result.includes(',') ? result.split(',')[1] : result);
      };
      reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
      reader.readAsDataURL(file);
    });

    const uploadReplaceFile = async (file: File) => {
      const documentKey = editTarget.dataset.devDocument || '';
      if (!documentKey) throw new Error('This image is not wired for uploads.');
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          document: documentKey,
          files: [{
            filename: file.name,
            data: await readFileAsBase64(file),
            mimeType: file.type,
          }],
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Upload failed.');
      const filename = Array.isArray(result.filenames) ? String(result.filenames[0] || '') : '';
      if (!filename) throw new Error('Upload failed.');
      return filename;
    };

    const pickReplaceFromAssetManager = () => new Promise<{ srcs: string[] }>((resolve, reject) => {
      const documentKey = editTarget.dataset.devDocument || '';
      window.dispatchEvent(new CustomEvent('vcd:dev-asset-manager-open', {
        detail: {
          documentKey,
          project: documentKey,
          mode: 'pick',
          max: 1,
          resolve,
          reject,
        },
      }));
    });

    const applyReplacementSource = (src: string, dims: { srcWidth: number; srcHeight: number }) => {
      pushUndo({
        src: draftSrc,
        srcWidth: draftSrcWidth,
        srcHeight: draftSrcHeight,
        allCover: structuredClone(isListingCover(editTarget) ? draftCoverVariants : draftVariants),
        allHover: draftHoverVariants ? structuredClone(draftHoverVariants) : null,
        allDraft: structuredClone(draftVariants),
      });
      draftSrc = src;
      draftSrcWidth = dims?.srcWidth;
      draftSrcHeight = dims?.srcHeight;

      const url = projectImage(src);
      const image = applySrcLive(editTarget, src, dims) ?? editedImage;
      previewImage.src = url;
      if (pageStage) pageStage.ghostImg.src = url;

      return image;
    };

    const finishReplacement = (dims: { srcWidth: number; srcHeight: number }, image: { src: string }, url: string) => {
      const nextDims = dims;
      if (nextDims.srcWidth && nextDims.srcHeight) {
        draftSrcWidth = nextDims.srcWidth;
        draftSrcHeight = nextDims.srcHeight;
        editTarget.style.setProperty(
          '--project-image-original-ratio',
          `${nextDims.srcWidth} / ${nextDims.srcHeight}`,
        );
        editTarget.style.setProperty(
          '--project-image-original-ratio-num',
          String(nextDims.srcWidth / nextDims.srcHeight),
        );
      }
      const slot = activeSlot === 'hover' ? 'hover' : 'cover';
      VIEWPORTS.forEach((viewport) => {
        if (viewport !== 'desktop' && imageVariantSettingSource(authored[slot], viewport, 'crop') !== viewport) return;
        const aspect = draftVariants[viewport].aspect;
        authored[slot] = setImageVariantSetting(authored[slot], viewport, 'crop', { aspect, cx: 0.5, cy: 0.5, w: coverWidthFraction(aspect, dims.srcWidth / dims.srcHeight) });
      });
      resolveAuthoredDraft();
      syncAuthorship(editTarget, authored);
      if (targetWasCropped || liveApply) beginLiveEdits();
      renderDraft();
      if (pageStage) {
        pageStage.ghostImg.src = image.src || url;
        syncPageStageBox();
      } else if (editingSession) {
        mountPageStage();
      }
    };

    bindImageReplaceControls(tuner, { onFile: replacement.replaceWithFile, signal: pageScope.signal });

    pageScope.listen(replaceAssetsButton, 'click', replacement.replaceFromLibrary);

    pageScope.listen(saveButton, 'click', saveDraft);
    let convertingToCarousel = false;
    const convertMedia = async (target: HTMLElement, direction: 'to-carousel' | 'to-image') => {
      const reverse = direction === 'to-image';
      if (!target.isConnected || (reverse ? !canConvertCarouselToImage(target) : !canConvertImageToCarousel(target)) || convertingToCarousel || pageHistory.busy) return;
      const documentKey = target.dataset.devDocument!;
      const flushEdits = () => new Promise<void>((resolve, reject) => {
        window.dispatchEvent(new CustomEvent('vcd:dev-flush-pending-edits', { detail: { documentKey, resolve, reject } }));
      });
      convertingToCarousel = true;
      if (makeCarouselButton) makeCarouselButton.disabled = true;
      try {
        await flushEdits();
        const path = JSON.parse((reverse ? target.dataset.devCarouselPath : target.dataset.devImagePath)!);
        const requestTarget = withDevEditTarget({ document: documentKey, path }, target);
        const write = async (action: 'convertImageToCarousel' | 'convertCarouselToImage' | 'undoImageToCarousel', undoToken?: string) => {
          const response = await fetch('/api/content-section', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...requestTarget, action, undoToken }),
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Could not update this image.');
          return result as { index: number; section: Record<string, unknown>; undoToken: string };
        };
        const remount = ({ index, section }: { index: number; section: Record<string, unknown> }) => {
          window.dispatchEvent(new Event('vcd:dev-content-written'));
          window.dispatchEvent(new CustomEvent('vcd:dev-carousel-media-appended', {
            detail: { documentKey, index, section },
          }));
        };
        const action = reverse ? 'convertCarouselToImage' : 'convertImageToCarousel';
        const result = await write(action);
        let undoToken = result.undoToken;
        const undo = async () => {
          await flushEdits();
          remount(await write('undoImageToCarousel', undoToken));
        };
        const redo = async () => {
          await flushEdits();
          const converted = await write(action);
          undoToken = converted.undoToken;
          remount(converted);
        };
        if (editTarget === target) closePanel();
        if (reverse) {
          const carouselPanel = document.querySelector<HTMLElement>('[data-dev-panel-key="multi-image"]');
          if (carouselPanel) {
            carouselPanel.hidden = true;
            window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', { detail: { panel: carouselPanel } }));
          }
        }
        remount(result);
        pageHistory.push({ label: reverse ? 'Make single image' : 'Make carousel', undo, redo });
        window.dispatchEvent(new CustomEvent('vcd:edit-toast', {
          detail: {
            message: reverse ? 'Carousel converted to single image' : 'Image converted to carousel',
            icon: reverse ? 'image' : 'carousel',
            isRelevant: () => pageHistory.isCurrentUndo(undo),
            action: {
              label: 'Undo',
              run: async () => {
                if (!await pageHistory.undoIfCurrent(undo)) throw new Error('Use the page’s undo shortcut to step back to this edit.');
              },
            },
          },
        }));
      } catch (error) {
        const message = error instanceof Error ? error.message : reverse ? 'Could not make this a single image.' : 'Could not make this image a carousel.';
        if (editTarget === target && editingSession) status.textContent = message;
        else window.dispatchEvent(new CustomEvent('vcd:edit-toast', { detail: { message, icon: 'warning' } }));
      } finally {
        convertingToCarousel = false;
        if (makeCarouselButton) makeCarouselButton.disabled = false;
      }
    };
    pageScope.listen(makeCarouselButton, 'click', () => { if (editTarget) void convertMedia(editTarget, 'to-carousel'); });
    pageScope.listen(window, 'vcd:dev-convert-image-to-carousel', (event) => {
      const target = (event as CustomEvent<HTMLElement>).detail;
      if (target instanceof HTMLElement) void convertMedia(target, 'to-carousel');
    });
    pageScope.listen(window, 'vcd:dev-convert-carousel-to-image', (event) => {
      const target = (event as CustomEvent<HTMLElement>).detail;
      if (target instanceof HTMLElement) void convertMedia(target, 'to-image');
    });
    pageScope.listen(window, 'vcd:dev-before-save', (event) => {
      if (!editingSession) return;
      if (replacement.blockSave(event)) return;
      syncDraftDirty();
      if (draftDirty) saveDraft();
    });
    pageScope.listen(window, 'vcd:dev-has-draft', ((event: CustomEvent<{ dirty?: boolean }>) => {
      if (editingSession) { syncDraftDirty(); if (draftDirty && event.detail) event.detail.dirty = true; }
    }) as EventListener);

    const undoLocal = () => {
      const previous = undoStack.pop();
      if (!previous) return;
      redoStack.push(snapshotForRedo());
      applyUndoEntry(previous);
      status.textContent = 'Undid last edit.';
    };

    const redoLocal = () => {
      const next = redoStack.pop();
      if (!next) return;
      undoStack.push(snapshotForRedo());
      applyUndoEntry(next);
      status.textContent = 'Redid last edit.';
    };

    pageScope.listen(cancelButton, 'click', () => {
      revertToSaved(false);
      closePanel();
    });

    pageScope.listen(revertButton, 'click', () => {
      revertToSaved();
      renderDraft();
      if (editingSession) mountPageStage();
      status.textContent = 'Reverted to the last saved crop.';
    });

    pageScope.listen(resetButton, 'click', () => {
      pushUndo();
      beginCropEdit();
      draft = { aspect: draft.aspect, cx: 0.5, cy: 0.5, w: coverW(draft.aspect) };
      renderDraft();
      status.textContent = 'Reset to centred cover — unsaved changes.';
    });

    pageScope.listen(useGridDefaultButton, 'click', () => {
      if (!isGridTarget(editTarget) || editTarget.dataset.devHasOwnVariants !== 'true') return;
      const target = editTarget;
      const beforeDefault = snapshotViewport();
      const documentKey = target.dataset.devDocument;
      let imagePath: Array<string | number> = [];
      try {
        imagePath = JSON.parse(target.dataset.devImagePath || '[]');
      } catch {
        imagePath = [];
      }
      if (!documentKey || !Array.isArray(imagePath) || !imagePath.length) {
        status.textContent = 'This image is not wired for saving.';
        return;
      }

      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, {
          authored: structuredClone(authorship.saved),
          variants: structuredClone(savedVariants),
          constrained: savedConstrained,
          maxVh: savedMaxVh,
          mobileInset: savedMobileInset,
          appearance: { ...savedAppearance },
          cropped: targetWasCropped,
          src: savedSrc,
          ...(savedSrcWidth ? { srcWidth: savedSrcWidth } : {}),
          ...(savedSrcHeight ? { srcHeight: savedSrcHeight } : {}),
        });
      }
      const baseline = structuredClone(diskBaselines.get(pendingId)!);
      const defaultVariants = gridDefaultVariantsFor(target);

      authored.cover = {};
      authorship.markSaved();
      applyVariantsToTarget(target, defaultVariants, { clearOwn: true, authored });
      savedVariants = structuredClone(defaultVariants);
      savedCoverVariants = structuredClone(defaultVariants);
      draftCoverVariants = structuredClone(defaultVariants);
      draftVariants = draftCoverVariants;
      saved = { ...defaultVariants[selectedViewport] };
      draft = { ...saved };
      targetWasCropped = true;
      savedSinceSelect = true;
      renderDraft();
      syncUseGridDefaultButton();

      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: pendingId,
          kind: 'crop',
          payload: {
            document: documentKey,
            path: imagePath,
            clearVariants: true,
            mobileInset: draftMobileInset,
            background: draftBackground,
            ...appearancePayload(target, draftAppearance, baseline.appearance),
          },
          revert: () => {
            applyVariantsToTarget(target, baseline.variants, { authored: baseline.authored });
            target.dataset.devHasOwnVariants = 'true';
            if (editTarget === target) {
              authorship.restore(baseline.authored);
              authorship.markSaved();
              savedVariants = structuredClone(baseline.variants);
              draftVariants = structuredClone(baseline.variants);
              saved = { ...baseline.variants[selectedViewport] };
              draft = { ...saved };
              renderDraft();
              syncUseGridDefaultButton();
            }
          },
        },
      }));

      const afterDefault = snapshotViewport();
      appliedSnapshots.set(target, structuredClone(afterDefault));
      recordPageCrop(target, beforeDefault, afterDefault);
      openingSnapshot = structuredClone(afterDefault);
      status.textContent = `Staged grid default (${gridDefaultAspectFor(target)}) — use Save in the page bar to write.`;
      closePanel();
    });

    pageScope.listen(window, 'vcd:dev-media-source-changed', ((event: CustomEvent<{
      target: HTMLElement; src: string; srcWidth: number; srcHeight: number;
    }>) => {
      const { target, src, srcWidth, srcHeight } = event.detail;
      const id = pendingIdFor(target, 'cover');
      diskBaselines.delete(id);
      appliedSnapshots.delete(target);
      pageBaselines.delete(target);
      stagedSources.set(id, { src, srcWidth, srcHeight });
      if (editTarget === target) {
        savedSrc = draftSrc = src;
        savedSrcWidth = draftSrcWidth = srcWidth;
        savedSrcHeight = draftSrcHeight = srcHeight;
        const image = pageImageFor(target);
        if (image) editedImage = image;
      }
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-pending-committed', ((event: CustomEvent<{ ids?: string[] }>) => {
      const ids = event.detail?.ids;
      for (const [target, snapshot] of appliedSnapshots) {
        if (!ids || ids.some((id) => id === pendingIdFor(target, 'cover') || id === pendingIdFor(target, 'hover'))) {
          pageBaselines.set(target, structuredClone(snapshot));
        }
      }
      if (!ids) {
        stagedSources.clear();
        diskBaselines.clear();
      } else if (ids.length) {
        ids.forEach((id) => {
          stagedSources.delete(id);
          diskBaselines.delete(id);
        });
      }
      if (editTarget) {
        const currentId = pendingIdFor(editTarget);
        if (!ids || ids.includes(currentId)) diskBaselines.set(currentId, {
          authored: structuredClone(authorship.saved),
          variants: structuredClone(savedVariants),
          constrained: savedConstrained,
          maxVh: savedMaxVh,
          mobileInset: savedMobileInset,
          appearance: { ...savedAppearance },
          cropped: targetWasCropped,
          src: savedSrc,
          ...(savedSrcWidth ? { srcWidth: savedSrcWidth } : {}),
          ...(savedSrcHeight ? { srcHeight: savedSrcHeight } : {}),
        });
      }
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-pending-reverted', (() => {
      stagedSources.clear();
      diskBaselines.clear();
    }) as EventListener);
  };

  document.querySelectorAll<HTMLElement>('[data-project-image-crop-tuner]').forEach(initProjectImageCropTuner);
  return () => pageScope.destroy();
});

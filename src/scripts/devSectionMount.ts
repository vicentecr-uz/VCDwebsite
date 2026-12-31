import { projectImage } from '../lib/images';
import { syncLightboxImage } from '../lib/imageLightbox';
import {
  imageGridColumnsStyle,
  imageGridConstrainedStyle,
  imageGridGapStyle,
  imageHasWidthConstraint,
  responsiveImageStyle,
  resolveImageGridColumns,
  resolveImageGridConstrained,
  resolveImageGridGap,
  type ImageVariants,
} from '../lib/responsiveImage';
import {
  gridItemLayoutStyle,
  imageDevEditAttrs,
  imageSourceDims,
  isPlaceholderSrc,
  joinMediaStyles,
  maxVhStyle,
  resolveGridItemCrop,
  resolveInlineImageCrop,
  resolveMaxVh,
} from '../lib/projectImageFrame';
import {
  holdsNestedCarousel,
  isMixedMultiImageLayout,
  multiImageCarouselSource,
  multiImageMobileBleed,
  multiImageUses,
  resolveMultiImageLayout,
  resolveMultiImagePlacement,
  sanitizeMultiImageLayout,
  type ResolvedMultiImageLayout,
} from '../lib/multiImage';
import { bindProjectCropCovers } from '../lib/projectCropCover';
import {
  appendPlaceholderLabel,
  bindAllPlaceholderLabels,
} from '../lib/placeholderLabel';
import {
  bindProjectImageCarousels,
  carouselDotAppearance,
  carouselDotGeometry,
} from '../lib/projectImageCarousel';
import {
  resolveCarouselSettings,
  type CarouselSettingsSource,
} from '../lib/projectImageCarouselSettings';
import { projectStackClass, spacingDevAttrs, type ProjectStackSpacing } from '../lib/projectStack';
import { imageBackgroundStyle, normalizeImageBackground } from '../lib/imageBackground.mjs';
import { isVideoSrc } from '../lib/imageUpload.mjs';
import { imageAppearanceAttrs } from '../lib/imageAppearance.mjs';
import { createInlineVideo } from '../lib/inlineVideo';

export type MountedSection = Record<string, unknown>;

const appendEditTriggers = (target: HTMLElement) => {
  const caption = document.createElement('button');
  caption.type = 'button';
  caption.className = 'dev-caption-add-trigger';
  caption.setAttribute('data-dev-edit-trigger', 'caption');
  caption.setAttribute('data-caption-action', 'add');
  caption.setAttribute('data-dev-mode-only', '');
  caption.hidden = true;
  caption.textContent = 'Add caption';

  const image = document.createElement('button');
  image.type = 'button';
  image.className = 'dev-block-edit-trigger';
  image.setAttribute('data-dev-edit-trigger', 'image');
  image.setAttribute('data-dev-mode-only', '');
  image.hidden = true;
  image.textContent = target.querySelector('video[data-project-inline-video]') ? 'Edit video' : 'Edit image';

  target.append(caption);
  target.append(image);
};

const applyDataAttrs = (element: HTMLElement, attrs: Record<string, string> | undefined) => {
  if (!attrs) return;
  Object.entries(attrs).forEach(([key, value]) => {
    element.setAttribute(key, value);
  });
};

const buildInlineImageFigure = (
  section: MountedSection,
  documentKey: string,
  sectionPath: Array<string | number>,
  resolvedConstrained: ReturnType<typeof resolveImageGridConstrained>,
) => {
  const src = String(section.src ?? '');
  const variants = section.variants as ImageVariants | undefined;
  const srcDims = imageSourceDims(section);
  const { hasCrop, normalized } = resolveInlineImageCrop(src, variants, { srcDims });
  const cropId = String(section.id ?? 'image');
  const placeholder = isPlaceholderSrc(src);
  const video = isVideoSrc(src);
  const hasWidthConstraint = imageHasWidthConstraint(resolvedConstrained);
  const centered = section.centered === true || hasWidthConstraint;
  const maxVh = resolveMaxVh(section);
  const mobileInset = section.mobileInset === true;
  const background = normalizeImageBackground(section.background) ?? 'transparent';
  const editAttrs = imageDevEditAttrs(true, {
    ...section,
    documentKey,
    path: sectionPath,
    cropId,
    variants: normalized,
    authoredVariants: variants ?? {},
    src,
    srcWidth: Number(section.srcWidth),
    srcHeight: Number(section.srcHeight),
    constrained: resolvedConstrained,
    authoredConstrained: section.constrained as never,
    centered,
    maxVh,
    mobileInset,
    background,
    videoAudio: section.audio as never,
  });

  const figure = document.createElement('figure');
  figure.className = [
    'project-media',
    hasWidthConstraint && 'project-media--constrained',
    maxVh && 'project-media--max-vh',
    hasCrop && 'project-cropped project-responsive-image',
    'dev-block-edit-target',
    placeholder && 'project-media--placeholder',
  ].filter(Boolean).join(' ');
  figure.style.cssText = joinMediaStyles(
    normalized ? responsiveImageStyle(normalized, srcDims) : undefined,
    maxVhStyle(maxVh),
    imageGridConstrainedStyle(resolvedConstrained),
    imageBackgroundStyle(background),
  ) ?? '';
  applyDataAttrs(figure, editAttrs);
  if (section.audio !== undefined) figure.dataset.videoAudio = JSON.stringify(section.audio);
  figure.dataset.mobileInset = mobileInset ? 'true' : 'false';
  applyDataAttrs(figure, imageAppearanceAttrs(section, 'project', video));
  figure.dataset.mobileBleedEligible = !maxVh && resolvedConstrained.mobile === 100 ? 'true' : 'false';

  const img = video
    ? createInlineVideo(projectImage(src), String(section.alt ?? ''))
    : document.createElement('img');
  if (!video) img.src = projectImage(src);
  img.className = [
    'project-media__img',
    // Cropped frames size the bitmap via the crop CSS; the img-level max-vh
    // class would clamp and letterbox it (uncropped images still need it).
    maxVh && !hasCrop && 'project-media__img--max-vh',
  ].filter(Boolean).join(' ');
  if (video) {
    img.classList.add('project-inline-video');
  } else {
    (img as HTMLImageElement).alt = String(section.alt ?? '');
    (img as HTMLImageElement).loading = 'lazy';
    syncLightboxImage(img as HTMLImageElement, img.src);
  }
  if (hasCrop) {
    const clip = document.createElement('div');
    clip.className = 'project-crop-clip';
    clip.append(img);
    if (placeholder) {
      appendPlaceholderLabel(clip, {
        alt: String(section.alt ?? ''),
        documentKey,
        path: sectionPath,
      });
    }
    figure.append(clip);
  } else {
    figure.append(img);
    if (placeholder) {
      appendPlaceholderLabel(figure, {
        alt: String(section.alt ?? ''),
        documentKey,
        path: sectionPath,
      });
    }
  }
  appendEditTriggers(figure);
  return figure;
};

export function mountImageSection(
  section: MountedSection,
  documentKey: string,
  index: number,
): HTMLElement {
  const spacing = (section.spacing ?? 'group') as ProjectStackSpacing;
  const sectionPath = ['sections', index];
  const resolvedConstrained = resolveImageGridConstrained(section.constrained as never, section.mobileInset === true ? 100 : 'text');
  const hasWidthConstraint = imageHasWidthConstraint(resolvedConstrained);
  const maxVh = resolveMaxVh(section);
  const block = document.createElement('div');
  block.className = [
    'project-block',
    projectStackClass(spacing),
    (hasWidthConstraint || maxVh || section.centered === true) && 'project-block--centered',
  ].filter(Boolean).join(' ');
  applyDataAttrs(block, spacingDevAttrs(documentKey, sectionPath, spacing, { contentId: String(section.id ?? '') }));
  block.setAttribute('data-dev-section-deletable', 'image');
  block.append(buildInlineImageFigure(section, documentKey, sectionPath, resolvedConstrained));
  return block;
}

export function mountImageGridSection(
  section: MountedSection,
  documentKey: string,
  index: number,
): HTMLElement {
  return mountMultiImageSection({ ...section, type: 'imageGrid' }, documentKey, ['sections', index]);
}

function mountMultiImageSection(
  section: MountedSection,
  documentKey: string,
  sectionPath: Array<string | number>,
  nested = false,
  nestedBleedEligible = true,
): HTMLElement {
  const isGridType = section.type === 'imageGrid';
  const layoutSet = nested ? {} : sanitizeMultiImageLayout(section.layout);
  const resolvedLayout: ResolvedMultiImageLayout = nested
    ? { desktop: 'carousel', tablet: 'carousel', mobile: 'carousel' }
    : resolveMultiImageLayout(String(section.type), layoutSet, holdsNestedCarousel(String(section.type), section.items));
  const mixed = isMixedMultiImageLayout(resolvedLayout);
  const usesGrid = multiImageUses(resolvedLayout, 'grid');
  const usesCarousel = multiImageUses(resolvedLayout, 'carousel');
  const isGrid = resolvedLayout.desktop === 'grid';
  const spacing = (section.spacing ?? 'group') as ProjectStackSpacing;
  const items = Array.isArray(section.items) ? section.items as MountedSection[] : [];
  const columns = resolveImageGridColumns(section.columns as never);
  const gap = resolveImageGridGap(section.gap);
  const constrained = resolveImageGridConstrained(section.constrained as never, resolvedLayout.mobile === 'carousel' ? 'text' : 100);
  const defaultAspectRatio = String(section.defaultAspectRatio ?? (isGridType ? '4:3' : 'original'));
  const matchHeight = section.matchHeight === true;
  const layouts = (isGridType && section.layouts && typeof section.layouts === 'object')
    ? section.layouts as Record<string, { visible?: string[] }>
    : {};
  const itemIds = items.map((item, itemIndex) => String(item.id ?? `item-${itemIndex}`));
  const settingsSource: CarouselSettingsSource = {
    orientation: section.orientation === 'vertical' ? 'vertical' : 'horizontal',
    heightMode: section.heightMode === 'tallest' ? 'tallest' : 'dynamic',
    maxHeightVh: typeof section.maxHeightVh === 'number' ? section.maxHeightVh : undefined,
    scrollPinned: section.scrollPinned === true,
    dotsPlacement: (
      section.dotsPlacement === 'over' || section.dotsPlacement === 'hidden'
        ? section.dotsPlacement
        : 'outside'
    ),
    visible: Array.isArray(section.visible)
      ? section.visible.map((value) => String(value))
      : undefined,
    breakpoints: (
      section.breakpoints
      && typeof section.breakpoints === 'object'
      && !Array.isArray(section.breakpoints)
    )
      ? section.breakpoints as CarouselSettingsSource['breakpoints']
      : undefined,
  };
  const placement = resolveMultiImagePlacement(
    itemIds,
    isGridType ? { layouts } : { visible: settingsSource.visible, breakpoints: settingsSource.breakpoints },
  );
  const resolved = resolveCarouselSettings(settingsSource, itemIds);
  const live = resolved.byViewport.desktop;
  const settingsJson = multiImageCarouselSource(String(section.type), settingsSource, itemIds, placement);
  const visibleIds = placement.desktop.visible;
  const visibleCount = visibleIds.length;
  const mobileVisible = placement.mobile.visible;
  const dotGeometry = carouselDotGeometry(0, visibleCount);
  const editorItems = items.map((item, itemIndex) => (isGridType
    ? {
        id: itemIds[itemIndex],
        src: projectImage(String(item.src ?? (item.items as MountedSection[] | undefined)?.[0]?.src ?? '')),
        alt: String(item.alt ?? ''),
        background: normalizeImageBackground(item.background) ?? 'transparent',
        audio: item.audio,
      }
    : {
        id: itemIds[itemIndex],
        src: projectImage(String(item.src ?? '')),
        alt: String(item.alt ?? ''),
      }));

  const block = document.createElement('div');
  block.className = [
    'project-multi-image',
    isGrid ? 'project-image-grid' : 'project-image-carousel',
    isGrid && matchHeight && 'project-image-grid--match-height',
    !nested && projectStackClass(spacing),
    isGrid ? 'dev-grid-edit-target' : 'dev-carousel-edit-target',
  ].filter(Boolean).join(' ');
  const maxVhVar = usesCarousel && live.maxHeightVh ? `--project-carousel-max-vh:${live.maxHeightVh}` : '';
  block.style.cssText = usesGrid
    ? `${[imageGridColumnsStyle(columns), imageGridGapStyle(gap), imageGridConstrainedStyle(constrained)].filter(Boolean).join(';')};${maxVhVar}`
    : [imageGridConstrainedStyle(constrained), maxVhVar]
      .filter(Boolean)
      .join(';');
  block.setAttribute('data-multi-image', '');
  if (mixed) block.setAttribute('data-multi-image-layout', JSON.stringify(resolvedLayout));
  block.setAttribute('data-dev-document', documentKey);
  block.setAttribute('data-dev-multi-image-type', String(section.type));
  block.setAttribute(isGrid ? 'data-dev-grid-target' : 'data-dev-carousel-target', isGrid ? 'grid' : 'carousel');
  if (usesGrid) block.setAttribute('data-match-height', matchHeight ? 'true' : 'false');
  if (!isGrid) block.setAttribute('data-project-image-carousel', '');
  if (usesCarousel) {
    block.setAttribute('data-carousel-settings', JSON.stringify(settingsJson));
    block.setAttribute('data-orientation', resolved.orientation);
    block.setAttribute('data-height-mode', live.heightMode);
    block.setAttribute('data-scroll-pinned', live.scrollPinned ? 'true' : 'false');
    block.setAttribute('data-dots-placement', live.dotsPlacement);
  }
  if (!nested) {
    block.setAttribute('data-dev-layout', JSON.stringify(layoutSet));
    block.setAttribute('data-dev-grid-path', JSON.stringify(sectionPath));
    block.setAttribute('data-dev-grid-columns', JSON.stringify(columns));
    block.setAttribute('data-dev-grid-gap', JSON.stringify(gap));
    block.setAttribute('data-dev-grid-constrained', JSON.stringify(constrained));
    block.setAttribute('data-dev-grid-default-aspect', defaultAspectRatio);
    block.setAttribute('data-dev-grid-match-height', matchHeight ? 'true' : 'false');
    block.setAttribute('data-dev-grid-layouts', JSON.stringify(layouts));
    block.setAttribute('data-dev-grid-items', JSON.stringify(editorItems));
  }
  block.setAttribute('data-dev-carousel-path', JSON.stringify(sectionPath));
  block.setAttribute('data-dev-carousel-orientation', resolved.orientation);
  block.setAttribute('data-dev-carousel-height-mode', live.heightMode);
  block.setAttribute('data-dev-carousel-max-vh', String(live.maxHeightVh ?? ''));
  block.setAttribute('data-dev-carousel-scroll-pinned', live.scrollPinned ? 'true' : 'false');
  block.setAttribute('data-dev-carousel-dots-placement', live.dotsPlacement);
  block.setAttribute('data-dev-carousel-constrained', JSON.stringify(constrained));
  block.setAttribute('data-dev-carousel-default-aspect', defaultAspectRatio);
  block.setAttribute('data-dev-carousel-items', JSON.stringify(editorItems));
  block.setAttribute('data-dev-carousel-visible', JSON.stringify(visibleIds));
  block.setAttribute('data-dev-carousel-settings', JSON.stringify(settingsJson));
  if (!nested) {
    if (typeof section.sectionId === 'string' && section.sectionId) {
      block.id = section.sectionId;
      block.classList.add('section-block');
    }
    applyDataAttrs(block, spacingDevAttrs(documentKey, sectionPath, spacing, { contentId: String(section.id ?? '') }));
    block.setAttribute('data-dev-section-deletable', isGridType ? 'imageGrid' : 'imageCarousel');
  }

  const editTrigger = document.createElement('button');
  editTrigger.type = 'button';
  editTrigger.className = 'dev-grid-edit-trigger';
  editTrigger.setAttribute('data-dev-edit-trigger', isGrid ? 'grid' : 'carousel');
  editTrigger.setAttribute('data-dev-corner', 'top-left');
  editTrigger.setAttribute('data-dev-mode-only', '');
  editTrigger.hidden = true;
  editTrigger.textContent = isGrid ? 'Edit grid' : 'Edit carousel';
  block.append(editTrigger);

  const media = document.createElement('div');
  media.className = 'project-image-carousel__media';

  const clip = document.createElement('div');
  clip.className = 'project-image-carousel__clip';
  clip.setAttribute('data-carousel-clip', '');

  const track = document.createElement('div');
  track.className = 'project-image-carousel__track';
  if (!isGrid) {
    track.setAttribute('data-carousel-track', '');
    track.tabIndex = 0;
    track.setAttribute('role', 'group');
    track.setAttribute('aria-roledescription', 'carousel');
    track.setAttribute('aria-label', `Image carousel, ${visibleCount} images`);
  }

  const hiddenAttrs = (element: HTMLElement, id: string) => {
    element.setAttribute('data-grid-hidden-desktop', placement.desktop.hidden.includes(id) ? 'true' : 'false');
    element.setAttribute('data-grid-hidden-tablet', placement.tablet.hidden.includes(id) ? 'true' : 'false');
    element.setAttribute('data-grid-hidden-mobile', placement.mobile.hidden.includes(id) ? 'true' : 'false');
  };

  const dotEntries: Array<{ id: string; displayIndex: number; order: number }> = [];

  items.forEach((item, itemIndex) => {
    const id = itemIds[itemIndex];
    const itemPath = [...sectionPath, 'items', itemIndex];
    const maxVh = resolveMaxVh(item);
    const bleed = multiImageMobileBleed({
      layout: resolvedLayout.mobile,
      constrainedMobile: constrained.mobile,
      columnsMobile: columns.mobile,
      matchHeight,
      mobileVisible,
      id,
      maxVh,
      nestedBleedEligible,
    });
    const displayIndex = visibleIds.indexOf(id);
    const layoutStyle = gridItemLayoutStyle(id, placement);

    if (isGridType && item.type === 'imageCarousel' && Array.isArray(item.items)) {
      const cell = document.createElement('div');
      cell.className = 'project-image-grid__item';
      cell.style.cssText = joinMediaStyles(layoutStyle, imageBackgroundStyle(item.background)) ?? '';
      cell.setAttribute('data-grid-item-id', id);
      cell.dataset.devItemPath = JSON.stringify(itemPath);
      hiddenAttrs(cell, id);
      cell.dataset.mobileInset = item.mobileInset === true ? 'true' : 'false';
      cell.dataset.mobileBleedEligible = bleed ? 'true' : 'false';
      cell.append(mountMultiImageSection({
        ...item,
        defaultAspectRatio: item.defaultAspectRatio ?? defaultAspectRatio,
        constrained: { desktop: 100, tablet: 100, mobile: 100 },
      }, documentKey, itemPath, true, bleed));
      track.append(cell);
      return;
    }

    dotEntries.push({
      id,
      displayIndex,
      order: displayIndex >= 0 ? displayIndex : visibleCount + placement.desktop.hidden.indexOf(id),
    });
    const { hasOwnVariants, variants, style: variantStyle } = resolveGridItemCrop(
      {
        src: String(item.src ?? ''),
        variants: item.variants as ImageVariants | undefined,
        srcWidth: item.srcWidth,
        srcHeight: item.srcHeight,
      },
      defaultAspectRatio,
    );
    const mobileInset = item.mobileInset === true;
    const placeholder = isPlaceholderSrc(String(item.src ?? ''));
    const video = isVideoSrc(String(item.src ?? ''));
    const editAttrs = imageDevEditAttrs(true, {
      ...item,
      documentKey,
      path: itemPath,
      cropId: id,
      variants,
      authoredVariants: item.variants as ImageVariants ?? {},
      src: String(item.src ?? ''),
      srcWidth: Number(item.srcWidth),
      srcHeight: Number(item.srcHeight),
      gridDefaultAspect: defaultAspectRatio,
      hasOwnVariants,
      maxVh,
      mobileInset,
      background: normalizeImageBackground(item.background) ?? 'transparent',
      videoAudio: item.audio as never,
    });

    const figure = document.createElement('figure');
    figure.className = [
      !isGrid && 'project-image-carousel__slide',
      'project-image-grid__item',
      'project-responsive-image',
      placeholder && 'project-media--placeholder',
      'dev-block-edit-target',
    ].filter(Boolean).join(' ');
    if (item.audio !== undefined) figure.dataset.videoAudio = JSON.stringify(item.audio);
    figure.style.cssText = joinMediaStyles(variantStyle, layoutStyle, maxVhStyle(maxVh), imageBackgroundStyle(item.background)) ?? '';
    figure.setAttribute('data-carousel-slide', '');
    if (!isGrid && displayIndex >= 0) figure.setAttribute('data-carousel-index', String(displayIndex));
    if (maxVh) figure.setAttribute('data-max-vh', String(maxVh));
    figure.setAttribute('data-grid-item-id', id);
    hiddenAttrs(figure, id);
    if (!isGrid) {
      figure.setAttribute('aria-roledescription', 'slide');
      if (displayIndex >= 0) figure.setAttribute('aria-label', `${displayIndex + 1} of ${visibleCount}`);
    }
    applyDataAttrs(figure, editAttrs);
    figure.dataset.mobileInset = mobileInset ? 'true' : 'false';
    applyDataAttrs(figure, imageAppearanceAttrs(item, 'project', video));
    figure.dataset.mobileBleedEligible = bleed ? 'true' : 'false';

    const surface = document.createElement('div');
    surface.className = 'project-image-carousel__surface';

    const frame = document.createElement('div');
    frame.className = 'project-image-grid__frame';
    frame.setAttribute('data-carousel-frame', '');

    const img = video
      ? createInlineVideo(projectImage(String(item.src ?? '')), String(item.alt ?? ''))
      : document.createElement('img');
    if (!video) img.src = projectImage(String(item.src ?? ''));
    img.className = 'project-image-grid__image';
    if (video) {
      img.classList.add('project-inline-video');
    } else {
      (img as HTMLImageElement).alt = String(item.alt ?? '');
      (img as HTMLImageElement).loading = !isGrid && displayIndex === 0 ? 'eager' : 'lazy';
      syncLightboxImage(img as HTMLImageElement, img.src);
    }
    frame.append(img);
    if (placeholder) {
      appendPlaceholderLabel(frame, {
        alt: String(item.alt ?? ''),
        documentKey,
        path: itemPath,
      });
    }
    if (item.awardBadge === 'red-dot-2026' && !video && !placeholder) {
      const badge = document.createElement('a');
      badge.className = 'project-image-carousel__award-badge';
      badge.href = 'https://www.red-dot.org/project/goodhome-87719';
      badge.target = '_blank';
      badge.rel = 'noopener noreferrer';
      const badgeImage = document.createElement('img');
      badgeImage.src = '/awards/red-dot-2026.png';
      badgeImage.alt = 'Red Dot Award: Product Design 2026';
      badgeImage.draggable = false;
      badge.append(badgeImage);
      frame.append(badge);
    }

    const belowSlot = document.createElement('div');
    belowSlot.className = 'project-image-grid__below-slot';

    surface.append(frame, belowSlot);
    appendEditTriggers(surface);
    figure.append(surface);
    track.append(figure);
  });

  clip.append(track);
  media.append(clip);

  const dots = document.createElement('div');
  dots.className = 'project-image-carousel__dots';
  dots.setAttribute('data-carousel-dots', '');
  dots.hidden = visibleCount < 2;

  const dotWindow = document.createElement('div');
  dotWindow.className = 'project-image-carousel__dot-window';
  dotWindow.setAttribute('data-carousel-dot-window', '');
  dotWindow.style.setProperty('--project-carousel-dot-count', String(dotGeometry.span));
  dotWindow.style.setProperty('--project-carousel-dot-offset', String(dotGeometry.first));

  const dotStrip = document.createElement('div');
  dotStrip.className = 'project-image-carousel__dot-strip';
  dotStrip.setAttribute('data-carousel-dot-strip', '');

  dotEntries.forEach(({ id, displayIndex, order }) => {
    const parked = displayIndex < 0;
    const { activeness, scale } = parked
      ? { activeness: 0, scale: 0 }
      : carouselDotAppearance(displayIndex, 0, dotGeometry.centre);
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'project-image-carousel__dot';
    dot.setAttribute('data-carousel-dot', '');
    if (!parked) dot.setAttribute('data-carousel-index', String(displayIndex));
    dot.setAttribute('data-carousel-item-id', id);
    if (parked) dot.setAttribute('data-carousel-parked', 'true');
    dot.style.order = String(order);
    dot.style.setProperty('--project-carousel-dot-activeness', String(activeness));
    dot.style.setProperty('--project-carousel-dot-scale', String(scale));
    dot.setAttribute('aria-current', !parked && displayIndex === 0 ? 'true' : 'false');
    if (!parked) dot.setAttribute('aria-label', `Go to image ${displayIndex + 1}`);
    if (parked) {
      dot.setAttribute('aria-hidden', 'true');
      dot.tabIndex = -1;
    }
    const mark = document.createElement('span');
    mark.className = 'project-image-carousel__dot-mark';
    dot.append(mark);
    dotStrip.append(dot);
  });

  dotWindow.append(dotStrip);
  dots.append(dotWindow);
  media.append(dots);
  block.append(media);

  const captionSlot = document.createElement('div');
  captionSlot.className = 'project-image-carousel__caption-slot';
  captionSlot.setAttribute('data-carousel-caption-slot', '');
  captionSlot.hidden = true;
  block.append(captionSlot);

  return block;
}

export function mountInsertedSection(
  section: MountedSection,
  documentKey: string,
  index: number,
): HTMLElement {
  const type = String(section.type ?? '');
  if (type === 'imageGrid') return mountMultiImageSection(section, documentKey, ['sections', index]);
  if (type === 'imageCarousel') return mountMultiImageSection(section, documentKey, ['sections', index]);
  return mountImageSection(section, documentKey, index);
}

export function stampInsertedBlock(root: HTMLElement, type: string, sectionId: string, documentKey: string, intro?: boolean) {
  root.dataset.devContentId = sectionId;
  if (type === 'projectList') root.dataset.homeListId = sectionId;
  if (type === 'bodyText' && !intro) {
    root.dataset.devInlineSidenotes = 'true';
    root.dataset.inlineSidenoteBlock = 'true';
  }
  if (type === 'bodyText' || type === 'sectionTitle' || type === 'quote') {
    root.dataset.siteAnnotationSectionId = sectionId;
    root.dataset.siteAnnotationDocument = documentKey;
  }
}

export function isDevContentEditing() {
  const root = document.documentElement;
  return root.classList.contains('is-dev-mode')
    && !root.classList.contains('show-section-nav-editor');
}

export function syncDevModeOnSection(root: HTMLElement, devMode: boolean) {
  const contentEditing = devMode && !document.documentElement.classList.contains('show-section-nav-editor');
  root.querySelectorAll<HTMLElement>('[data-dev-mode-only]').forEach((control) => {
    control.hidden = !contentEditing;
  });
  root.querySelectorAll<HTMLButtonElement>('[data-dev-edit-trigger]').forEach((trigger) => {
    trigger.disabled = !contentEditing;
  });
}

export function initMountedSectionCovers(root: HTMLElement) {
  window.dispatchEvent(new CustomEvent('vcd:dev-media-captions-mount', { detail: { root } }));
  bindProjectCropCovers(root);
  bindProjectImageCarousels(root);
  bindAllPlaceholderLabels(root);
}

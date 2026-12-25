import type { ImageGridConstrainPercent, ImageSourceDims, ImageVariant, ImageVariants, ImageViewport } from './responsiveImage';
import { IMAGE_VIEWPORTS, normalizeImageVariants, resolveImageGridConstrained } from './responsiveImage';

export type ImageVariantSetting = 'aspect' | 'crop';

const fieldsFor = (setting: ImageVariantSetting): readonly string[] => (
  setting === 'aspect' ? ['aspect', 'aspectRatio'] : ['cx', 'cy', 'w', 'x', 'y', 'zoom']
);

const hasSetting = (variant: ImageVariants[ImageViewport], setting: ImageVariantSetting) => (
  !!variant && fieldsFor(setting).some((field) => (variant as Record<string, unknown>)[field] !== undefined)
);

export function setImageVariantSetting(
  variants: ImageVariants,
  viewport: ImageViewport,
  setting: ImageVariantSetting,
  value: ImageVariant,
): ImageVariants {
  const next = structuredClone(variants);
  next[viewport] = { ...next[viewport] };
  if (setting === 'aspect') next[viewport]!.aspect = value.aspect;
  else {
    next[viewport]!.cx = value.cx;
    next[viewport]!.cy = value.cy;
    next[viewport]!.w = value.w;
  }
  return next;
}

export function resetImageVariantSetting(
  variants: ImageVariants,
  viewport: ImageViewport,
  setting: ImageVariantSetting,
): ImageVariants {
  const next = structuredClone(variants);
  const variant = next[viewport];
  if (!variant) return next;
  for (const field of fieldsFor(setting)) delete (variant as Record<string, unknown>)[field];
  if (!Object.keys(variant).length) delete next[viewport];
  return next;
}

export function imageVariantSettingSource(
  variants: ImageVariants,
  viewport: ImageViewport,
  setting: ImageVariantSetting,
): ImageViewport | undefined {
  const index = IMAGE_VIEWPORTS.indexOf(viewport);
  for (let i = index; i >= 0; i -= 1) {
    const candidate = IMAGE_VIEWPORTS[i];
    if (hasSetting(variants[candidate], setting)) return candidate;
  }
  return undefined;
}

export function imageVariantsSavePayload(variants: ImageVariants): ImageVariants {
  return Object.fromEntries(
    IMAGE_VIEWPORTS.map((viewport) => [viewport, structuredClone(variants[viewport] ?? {})]),
  ) as ImageVariants;
}

export interface CropAuthorship {
  cover: ImageVariants;
  hover: ImageVariants;
  constrained: Partial<Record<ImageViewport, ImageGridConstrainPercent>>;
}

type CropAuthorshipSlot = 'cover' | 'hover';

export function createCropAuthorship(initial: CropAuthorship) {
  const authored = initial;
  let saved = structuredClone(initial);
  const pending = new Set<ImageVariantSetting>();
  const other = (slot: CropAuthorshipSlot): CropAuthorshipSlot => (slot === 'hover' ? 'cover' : 'hover');
  return {
    authored,
    get saved() { return saved; },
    get hasPending() { return pending.size > 0; },
    mark(setting: ImageVariantSetting | 'both') {
      if (setting === 'both') { pending.add('aspect'); pending.add('crop'); }
      else pending.add(setting);
    },
    commit(slot: CropAuthorshipSlot, viewport: ImageViewport, draft: ImageVariant, linkAspect: boolean) {
      for (const setting of pending) {
        authored[slot] = setImageVariantSetting(authored[slot], viewport, setting, draft);
        if (setting === 'aspect' && linkAspect) {
          authored[other(slot)] = setImageVariantSetting(authored[other(slot)], viewport, 'aspect', draft);
        }
      }
      pending.clear();
    },
    source(slot: CropAuthorshipSlot, viewport: ImageViewport, setting: ImageVariantSetting | 'width'): ImageViewport | undefined {
      if (setting !== 'width') return imageVariantSettingSource(authored[slot], viewport, setting);
      for (const candidate of IMAGE_VIEWPORTS.slice(0, IMAGE_VIEWPORTS.indexOf(viewport) + 1).reverse()) {
        if (authored.constrained[candidate] !== undefined) return candidate;
      }
      return undefined;
    },
    reset(slot: CropAuthorshipSlot, viewport: ImageViewport, setting: ImageVariantSetting | 'width', linkAspect: boolean) {
      if (setting === 'width') {
        delete authored.constrained[viewport];
        return;
      }
      authored[slot] = resetImageVariantSetting(authored[slot], viewport, setting);
      if (setting === 'aspect' && linkAspect) authored[other(slot)] = resetImageVariantSetting(authored[other(slot)], viewport, setting);
    },
    setWidth(viewport: ImageViewport, value: ImageGridConstrainPercent) {
      authored.constrained[viewport] = value;
    },
    resolveCover(defaultAspects: string | Record<ImageViewport, string>, dims?: ImageSourceDims) {
      return normalizeImageVariants(authored.cover, defaultAspects, dims);
    },
    resolveHover(cover: Record<ImageViewport, ImageVariant>, dims?: ImageSourceDims) {
      const hover = normalizeImageVariants(authored.hover, Object.fromEntries(
        IMAGE_VIEWPORTS.map((viewport) => [viewport, cover[viewport].aspect]),
      ) as Record<ImageViewport, string>, dims);
      IMAGE_VIEWPORTS.forEach((viewport) => { hover[viewport].aspect = cover[viewport].aspect; });
      return hover;
    },
    resolveConstrained(mobileInset = false) {
      return resolveImageGridConstrained(authored.constrained, mobileInset ? 100 : 'text');
    },
    restore(value: CropAuthorship) {
      pending.clear();
      Object.assign(authored, structuredClone(value));
    },
    markSaved() {
      saved = structuredClone(authored);
    },
  };
}

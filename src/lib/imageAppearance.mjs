export const IMAGE_APPEARANCE_DEFAULTS = {
  project: { outline: false, rounded: false },
  stage: { outline: true, rounded: true },
};

export function resolveImageAppearance(source, surface = 'project') {
  const base = IMAGE_APPEARANCE_DEFAULTS[surface] ?? IMAGE_APPEARANCE_DEFAULTS.project;
  return {
    outline: typeof source?.outline === 'boolean' ? source.outline : base.outline,
    rounded: typeof source?.rounded === 'boolean' ? source.rounded : base.rounded,
  };
}

/** @returns {Record<string, string>} */
export function imageAppearanceAttrs(source, surface = 'project', video = false) {
  if (video) return {};
  const { outline, rounded } = resolveImageAppearance(source, surface);
  return { 'data-image-outline': String(outline), 'data-image-rounded': String(rounded) };
}

export function applyImageAppearance(target, appearance) {
  target.dataset.imageOutline = String(appearance.outline);
  target.dataset.imageRounded = String(appearance.rounded);
}

export function readImageAppearance(target) {
  const { imageOutline, imageRounded } = target?.dataset ?? {};
  if (imageOutline === undefined && imageRounded === undefined) return null;
  return { outline: imageOutline === 'true', rounded: imageRounded === 'true' };
}

export function imageAppearanceChangeError(change) {
  for (const key of ['outline', 'rounded']) {
    if (Object.prototype.hasOwnProperty.call(change, key) && typeof change[key] !== 'boolean') {
      return `Image ${key} must be a boolean.`;
    }
  }
  return null;
}

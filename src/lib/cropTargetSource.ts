import { projectImage } from './images';

export const canonicalSrcFromUrl = (url: string) => {
  try {
    const pathname = new URL(url, window.location.origin).pathname;
    if (pathname.startsWith('/images/')) {
      return decodeURIComponent(pathname.slice('/images/'.length));
    }
  } catch {
  }
  return '';
};

export const readTargetSrc = (image: HTMLImageElement) => {
  const target = image.closest<HTMLElement>('[data-dev-image-target]');
  const original = image.classList.contains('project-grid__img--hover')
    ? target?.dataset.devHoverImageSrc : target?.dataset.devImageSrc;
  return canonicalSrcFromUrl(original ? projectImage(original) : image.src || image.currentSrc);
};

export const readTargetDims = (image: HTMLImageElement | null) => {
  if (!image) return {};
  const target = image.classList.contains('project-grid__img--hover') ? null : image.closest<HTMLElement>('[data-dev-image-target]');
  const srcWidth = Number(target?.dataset.devImageSrcWidth) || image.naturalWidth || undefined;
  const srcHeight = Number(target?.dataset.devImageSrcHeight) || image.naturalHeight || undefined;
  return {
    ...(srcWidth ? { srcWidth } : {}),
    ...(srcHeight ? { srcHeight } : {}),
  };
};

/**
 * Binds runtime media-ground sampling to overlay project captions.
 */

import {
  applyMediaGround,
  cropHostFor,
  groundForBox,
  lumaGridFor,
  opaqueBackground,
  readCropVars,
  type MediaGround,
} from './adaptiveMediaInk';
import { isRegionDark, measureRenderedRegion } from './coverLuminance';

function isBelow(caption: HTMLElement): boolean {
  return (
    caption.classList.contains('project-caption--below') ||
    caption.dataset.captionStyle === 'below'
  );
}

function clearMediaGround(caption: HTMLElement): void {
  delete caption.dataset.mediaGround;
  delete caption.dataset.tintGround;
  caption.style.removeProperty('--media-ink');
  caption.style.removeProperty('--media-ink-subtle');
  caption.style.removeProperty('--caption-tint');
}

function fallback(caption: HTMLElement): MediaGround {
  return caption.classList.contains('project-caption--black') ? 'light' : 'dark';
}

const TINT_BAND = 0.2;

function applyEdgeTint(
  caption: HTMLElement,
  cover: HTMLElement,
  decoded: CanvasImageSource,
  frame: { width: number; height: number },
  source: { width: number; height: number },
  crop: { w: number; cx: number; cy: number } | null,
): void {
  if (caption.dataset.captionStyle !== 'tint') {
    delete caption.dataset.tintGround;
    caption.style.removeProperty('--caption-tint');
    return;
  }
  const atTop = caption.dataset.captionPosition?.startsWith('top') ?? false;
  const band = { x: 0, y: atTop ? 0 : 1 - TINT_BAND, w: 1, h: TINT_BAND };
  const sample = measureRenderedRegion(decoded, band, frame, source, crop, opaqueBackground(cover) ?? 'rgb(255 255 255)');
  if (!sample) return;
  let r = 0;
  let g = 0;
  let b = 0;
  const count = sample.pixels.length / 4;
  for (let i = 0; i < sample.pixels.length; i += 4) {
    r += sample.pixels[i];
    g += sample.pixels[i + 1];
    b += sample.pixels[i + 2];
  }
  caption.style.setProperty('--caption-tint', `${Math.round(r / count)} ${Math.round(g / count)} ${Math.round(b / count)}`);
  caption.dataset.tintGround = isRegionDark(sample.luma) ? 'dark' : 'light';
}

const CAPTION_HOST_SELECTOR = '.project-image-grid__frame, .project-media, .project-image';

function coverFor(caption: HTMLElement): HTMLElement | null {
  const frame = caption.closest<HTMLElement>('.project-image-grid__frame');
  if (frame) return frame;

  const media = caption.closest<HTMLElement>('.project-media, .project-image');
  if (!media) return null;

  const clip = media.querySelector<HTMLElement>(':scope > .project-crop-clip');
  return clip ?? media;
}

export function imgIn(cover: HTMLElement): HTMLImageElement | null {
  return (
    cover.querySelector<HTMLImageElement>(
      'img.project-image-grid__image, img.project-media__img, img.project-image__img',
    ) ?? null
  );
}

function isPlaceholderSrc(src: string | undefined, cover: HTMLElement): boolean {
  if (!src) return true;
  if (cover.dataset.devCoverEmpty === 'true') return true;
  return src.includes('black-token');
}

function bindCaption(caption: HTMLElement): { cleanup: () => void; refresh: () => void } {
  let generation = 0;

  const refreshCaption = async () => {
    const gen = ++generation;

    if (isBelow(caption)) {
      clearMediaGround(caption);
      return;
    }

    const cover = coverFor(caption);
    const img = cover ? imgIn(cover) : null;

    if (!cover || !img || !caption.getBoundingClientRect().width) {
      if (gen === generation) applyMediaGround(caption, fallback(caption));
      return;
    }

    const src = img.currentSrc || img.src;
    if (isPlaceholderSrc(src, cover)) {
      if (gen === generation) applyMediaGround(caption, fallback(caption));
      return;
    }

    const decoded = await lumaGridFor(src);
    if (gen !== generation) return;
    if (!decoded) {
      applyMediaGround(caption, fallback(caption));
      return;
    }

    const coverRect = cover.getBoundingClientRect();
    const naturalWidth = Number((decoded as HTMLImageElement).naturalWidth) || 0;
    const naturalHeight = Number((decoded as HTMLImageElement).naturalHeight) || 0;
    const frame = { width: coverRect.width, height: coverRect.height };
    const source = { width: naturalWidth, height: naturalHeight };
    const crop = readCropVars(cropHostFor(cover) ?? cover, false);

    const ground =
      groundForBox(caption, cover, decoded, frame, source, crop) ?? fallback(caption);

    if (gen === generation) {
      applyMediaGround(caption, ground);
      applyEdgeTint(caption, cover, decoded, frame, source, crop);
    }
  };

  const cover = coverFor(caption);
  const resizeObserver = cover
    ? new ResizeObserver(() => {
        void refreshCaption();
      })
    : null;
  if (cover && resizeObserver) {
    resizeObserver.observe(cover);
  }

  const captionObserver = new MutationObserver(() => {
    void refreshCaption();
  });
  captionObserver.observe(caption, {
    attributes: true,
    attributeFilter: ['class', 'data-caption-style', 'data-caption-position'],
  });

  const img = cover ? imgIn(cover) : null;
  const imgObserver = img
    ? new MutationObserver(() => {
        void refreshCaption();
      })
    : null;
  if (img && imgObserver) {
    imgObserver.observe(img, { attributes: true, attributeFilter: ['src'] });
  }

  void refreshCaption();

  return {
    cleanup: () => {
      generation += 1;
      resizeObserver?.disconnect();
      captionObserver.disconnect();
      imgObserver?.disconnect();
    },
    refresh: () => {
      void refreshCaption();
    },
  };
}

/** Sample cover pixels under each overlay caption; set `data-media-ground` per caption. */
export function bindCaptionMediaInk(): () => void {
  const bindings = new Map<HTMLElement, { cleanup: () => void; refresh: () => void }>();
  const watched = new Set<HTMLElement>();
  const near = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const caption = target as HTMLElement;
      if (!isIntersecting || bindings.has(caption) || !caption.isConnected) continue;
      near.unobserve(caption);
      watched.delete(caption);
      bindings.set(caption, bindCaption(caption));
    }
  }, { rootMargin: '50% 0px' });

  const bindMissing = () => {
    document.querySelectorAll<HTMLElement>('.project-caption').forEach((caption) => {
      if (isBelow(caption) || bindings.has(caption) || watched.has(caption)) return;
      watched.add(caption);
      near.observe(caption);
    });
  };

  const unbindStale = () => {
    for (const caption of watched) {
      if (caption.isConnected) continue;
      near.unobserve(caption);
      watched.delete(caption);
    }
    for (const [caption, binding] of bindings) {
      if (caption.isConnected) continue;
      binding.cleanup();
      bindings.delete(caption);
    }
  };

  bindMissing();

  const onRefresh = () => {
    unbindStale();
    bindMissing();
    bindings.forEach(({ refresh }) => refresh());
  };

  const onBodyChange = (records: MutationRecord[]) => {
    unbindStale();
    bindMissing();
    bindings.forEach(({ refresh }, caption) => {
      const host = caption.closest(CAPTION_HOST_SELECTOR) ?? caption;
      if (records.some(({ target }) => host.contains(target))) refresh();
    });
  };

  const bodyObserver = new MutationObserver(onBodyChange);
  bodyObserver.observe(document.body, { childList: true, subtree: true });

  window.addEventListener('vcd:dev-pending-upsert', onRefresh);
  window.addEventListener('vcd:dev-frame-changed', onRefresh);

  return () => {
    window.removeEventListener('vcd:dev-pending-upsert', onRefresh);
    window.removeEventListener('vcd:dev-frame-changed', onRefresh);
    bodyObserver.disconnect();
    near.disconnect();
    watched.clear();
    bindings.forEach(({ cleanup }) => cleanup());
    bindings.clear();
  };
}

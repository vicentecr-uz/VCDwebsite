/**
 * Decode-source-agnostic media-ground sampling for gallery cards (#172 v1).
 * Reuses coverLuminance.ts — do not duplicate the luma loop.
 * Retune light/dark flip: `HOVER_LUMA_THRESHOLD` in `coverLuminance.ts`.
 */

import {
  coverBoxRegionToSourceRegion,
  CHIP_DARK_LUMA_THRESHOLD,
  isRegionDark,
  measureRenderedRegionLuma,
  measureRenderedRegion,
  type RenderedRegionSample,
  measureRegionLuma,
  type NormalizedRegion,
} from './coverLuminance';
import { chipContrastFill, type Rgba } from './chipContrast';

function composite(top: Rgba, bottom: Rgba): Rgba {
  const topAlpha = Math.min(1, Math.max(0, top.a));
  const bottomAlpha = Math.min(1, Math.max(0, bottom.a));
  const alpha = topAlpha + bottomAlpha * (1 - topAlpha);
  if (!alpha) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (top.r * topAlpha + bottom.r * bottomAlpha * (1 - topAlpha)) / alpha,
    g: (top.g * topAlpha + bottom.g * bottomAlpha * (1 - topAlpha)) / alpha,
    b: (top.b * topAlpha + bottom.b * bottomAlpha * (1 - topAlpha)) / alpha,
    a: alpha,
  };
}

export function elementRegionInCover(el: HTMLElement | DOMRectReadOnly, coverRect: DOMRect): NormalizedRegion | null {
  const rect = el instanceof Element ? el.getBoundingClientRect() : el;
  if (!rect.width || !rect.height || !coverRect.width || !coverRect.height) return null;
  return {
    x: (rect.left - coverRect.left) / coverRect.width,
    y: (rect.top - coverRect.top) / coverRect.height,
    w: rect.width / coverRect.width,
    h: rect.height / coverRect.height,
  };
}

export function groundForBox(
  el: HTMLElement | DOMRectReadOnly,
  cover: HTMLElement,
  decoded: CanvasImageSource,
  frame: { width: number; height: number },
  source: { width: number; height: number },
  crop: { w: number; cx: number; cy: number } | null,
  background?: string,
): MediaGround | null {
  const luma = lumaForBox(el, cover, decoded, frame, source, crop, background);
  return luma === null ? null : isRegionDark(luma) ? 'dark' : 'light';
}

export function lumaForBox(
  el: HTMLElement | DOMRectReadOnly,
  cover: HTMLElement,
  decoded: CanvasImageSource,
  frame: { width: number; height: number },
  source: { width: number; height: number },
  crop: { w: number; cx: number; cy: number } | null,
  background?: string,
): number | null {
  const coverRect = cover.getBoundingClientRect();
  const region = elementRegionInCover(el, coverRect);
  if (!region) return null;
  if (background) {
    return measureRenderedRegionLuma(decoded, region, frame, source, crop, background);
  }
  const sourceRegion = crop
    ? cropFrameRegionToSourceRegion(region, frame, source, crop)
    : coverBoxRegionToSourceRegion(region, frame, source);
  return measureRegionLuma(decoded, sourceRegion);
}

export function sampleForBox(
  el: HTMLElement,
  cover: HTMLElement,
  decoded: CanvasImageSource,
  frame: { width: number; height: number },
  source: { width: number; height: number },
  crop: { w: number; cx: number; cy: number } | null,
  background: string,
): RenderedRegionSample | null {
  const region = elementRegionInCover(el, cover.getBoundingClientRect());
  return region ? measureRenderedRegion(decoded, region, frame, source, crop, background) : null;
}

export function cropHostFor(cover: HTMLElement): HTMLElement | null {
  if (cover.classList.contains('project-cropped') || cover.classList.contains('project-responsive-image')) {
    return cover;
  }
  return cover.closest<HTMLElement>('.project-cropped, .project-responsive-image');
}

export function readCropVars(host: HTMLElement, hover: boolean): { w: number; cx: number; cy: number } | null {
  const style = getComputedStyle(host);
  const wRaw = style.getPropertyValue(hover ? '--project-hover-content-w' : '--project-content-w').trim();
  const cxRaw = style.getPropertyValue(hover ? '--project-hover-content-cx' : '--project-content-cx').trim();
  const cyRaw = style.getPropertyValue(hover ? '--project-hover-content-cy' : '--project-content-cy').trim();
  const w = parseFloat(wRaw);
  const cx = parseFloat(cxRaw);
  const cy = parseFloat(cyRaw);
  if (!Number.isFinite(w) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return { w, cx, cy };
}

export type MediaGround = 'light' | 'dark';
export type { NormalizedRegion };

const decodeCache = new Map<string, Promise<CanvasImageSource | null>>();

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

const CHIP_BASE_TINT_OPACITY = 0.08;

function chipBaseTint(nearWhite: boolean): Rgba {
  const channel = nearWhite ? 0 : 255;
  return { r: channel, g: channel, b: channel, a: CHIP_BASE_TINT_OPACITY };
}

function cssRgba(color: Rgba): string {
  const channel = (value: number) => Number(value.toFixed(3));
  return `rgb(${channel(color.r)} ${channel(color.g)} ${channel(color.b)} / ${color.a})`;
}

async function decodeLumaSource(src: string): Promise<CanvasImageSource | null> {
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode failed'));
      img.src = src;
    });
    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        /* paint-ready enough after load */
      }
    }
    return img.naturalWidth > 0 ? img : null;
  } catch {
    return null;
  }
}

/** Cache by image src. Samples the 640px `.thumb.webp` derivative when one exists (same aspect), else the src itself. */
export async function lumaGridFor(src: string): Promise<CanvasImageSource | null> {
  let pending = decodeCache.get(src);
  if (!pending) {
    const thumb = src.replace(/\.(?:preview|compact)\.webp(?=$|[?#])/, '.thumb.webp');
    pending = (async () => (thumb !== src ? await decodeLumaSource(thumb) : null) ?? decodeLumaSource(src))();
    decodeCache.set(src, pending);
  }
  return pending;
}

export function groundForRegion(source: CanvasImageSource, sourceRegion: NormalizedRegion): MediaGround {
  const luma = measureRegionLuma(source, sourceRegion);
  return isRegionDark(luma) ? 'dark' : 'light';
}

/**
 * Frame-normalised region → source-normalised region for the cropped cover CSS
 * model (not object-fit:cover). Source point (cx,cy) is at the frame centre;
 * visible source width fraction is `w` (`--project-content-w`).
 *
 * nx = cx + (fx - 0.5) * w
 * ny = cy + (fy - 0.5) * (frameH * w * natW) / (frameW * natH)
 */
export function cropFrameRegionToSourceRegion(
  region: NormalizedRegion,
  frame: { width: number; height: number },
  source: { width: number; height: number },
  crop: { w: number; cx: number; cy: number },
): NormalizedRegion {
  const { w: cropW, cx, cy } = crop;
  if (
    !Number.isFinite(cropW) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !frame.width ||
    !frame.height ||
    !source.width ||
    !source.height
  ) {
    return coverBoxRegionToSourceRegion(region, frame, source);
  }

  const yScale = (frame.height * cropW * source.width) / (frame.width * source.height);

  const mapPoint = (fx: number, fy: number) => ({
    x: cx + (fx - 0.5) * cropW,
    y: cy + (fy - 0.5) * yScale,
  });

  const corners = [
    mapPoint(region.x, region.y),
    mapPoint(region.x + region.w, region.y),
    mapPoint(region.x, region.y + region.h),
    mapPoint(region.x + region.w, region.y + region.h),
  ];

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const point of corners) {
    x0 = Math.min(x0, point.x);
    y0 = Math.min(y0, point.y);
    x1 = Math.max(x1, point.x);
    y1 = Math.max(y1, point.y);
  }

  const sx = clamp01(x0);
  const sy = clamp01(y0);
  const ex = clamp01(x1);
  const ey = clamp01(y1);

  return { x: sx, y: sy, w: Math.max(0, ex - sx), h: Math.max(0, ey - sy) };
}

export function unionFrameRegions(regions: NormalizedRegion[]): NormalizedRegion {
  if (!regions.length) return { x: 0, y: 0, w: 0, h: 0 };

  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const region of regions) {
    x0 = Math.min(x0, region.x);
    y0 = Math.min(y0, region.y);
    x1 = Math.max(x1, region.x + region.w);
    y1 = Math.max(y1, region.y + region.h);
  }

  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function applyMediaGround(host: HTMLElement, ground: MediaGround): void {
  host.dataset.mediaGround = ground;
  host.style.setProperty(
    '--media-ink',
    ground === 'dark' ? 'var(--sys-color-on-dark-media)' : 'var(--sys-color-on-light-media)',
  );
  host.style.setProperty(
    '--media-ink-subtle',
    ground === 'dark'
      ? 'var(--sys-color-on-dark-media-subtle)'
      : 'var(--sys-color-on-light-media-subtle)',
  );
}

/** Six percent rest / twelve percent hover leaves near-white grounds with headroom instead of clipping to white. */
export function applyChipBrightness(host: HTMLElement, luma: number | null): void {
  const nearWhite = luma !== null && luma >= 0.78;
  const baseTint = chipBaseTint(nearWhite);
  const fill = cssRgba(baseTint);
  host.style.setProperty('--chip-contrast-fill', fill);
  host.style.setProperty('--chip-hover-contrast-fill', fill);
  host.style.setProperty('--chip-rest-brightness', nearWhite ? '0.94' : '1.06');
  host.style.setProperty('--chip-hover-brightness', nearWhite ? '0.88' : '1.12');
  host.style.setProperty('--chip-hover-ring', nearWhite ? 'rgb(0 0 0 / 0.12)' : 'rgb(255 255 255 / 0.12)');
}

export function applyChipAppearance(
  host: HTMLElement,
  luma: number | null,
  sample: RenderedRegionSample | null = null,
): void {
  const ground: MediaGround = luma !== null && isRegionDark(luma, CHIP_DARK_LUMA_THRESHOLD) ? 'dark' : 'light';
  const nearWhite = luma !== null && luma >= 0.78;
  const restBrightness = nearWhite ? 0.94 : 1.06;
  const hoverBrightness = nearWhite ? 0.88 : 1.12;
  const baseTint = chipBaseTint(nearWhite);
  let fills: { rest: Rgba; hover: Rgba } | null = null;
  if (sample) {
    const style = getComputedStyle(host);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = style.getPropertyValue(ground === 'dark'
        ? '--sys-color-on-dark-media' : '--ref-palette-grey-300').trim();
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
      const ink = { r, g, b, a: alpha / 255 };
      const rest = chipContrastFill(sample.pixels, ink, [restBrightness], baseTint);
      const hover = chipContrastFill(sample.pixels, ink, [hoverBrightness], baseTint);
      fills = {
        rest: composite({ r: rest.color, g: rest.color, b: rest.color, a: rest.opacity }, baseTint),
        hover: composite({ r: hover.color, g: hover.color, b: hover.color, a: hover.opacity }, baseTint),
      };
    }
  }
  applyMediaGround(host, ground);
  applyChipBrightness(host, luma);
  if (fills) {
    host.style.setProperty('--chip-contrast-fill', cssRgba(fills.rest));
    host.style.setProperty('--chip-hover-contrast-fill', cssRgba(fills.hover));
  }
}

export function opaqueBackground(el: HTMLElement): string | undefined {
  let current: HTMLElement | null = el;
  while (current) {
    const background = getComputedStyle(current).backgroundColor;
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = background;
      context.fillRect(0, 0, 1, 1);
      const alpha = context.getImageData(0, 0, 1, 1).data[3];
      if (alpha === 255) return background;
    }
    current = current.parentElement;
  }
  return undefined;
}

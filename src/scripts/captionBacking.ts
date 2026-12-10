import { afterSiteTransition } from '../lib/pageLifecycle';

export const EDGE_STACK = [
  { blur: 1, from: 0.75, to: 1 },
  { blur: 2, from: 0.6, to: 0.875 },
  { blur: 4, from: 0.45, to: 0.75 },
  { blur: 8, from: 0.3, to: 0.625 },
  { blur: 16, from: 0.15, to: 0.5 },
  { blur: 32, from: 0, to: 0.375 },
];
const MASK_STOPS = [1, 0.85, 0.5, 0.15, 0];
const EDGE_REACH = 3.5;
const STILL_SCALE = 2;
const STILL_MARGIN = 64;
const STILL_COARSE_SIGMA = 2;
const STILL_IDLE_MS = 100;
const MIRROR_REACH = 96;
const COMPACT_FRAME_REM = 15;
const MIRROR_SOURCE = 'img.project-image-grid__image, img.project-media__img, img.project-image__img, video[poster]';

const isOverlay = (caption: HTMLElement) =>
  !caption.classList.contains('project-caption--below') && caption.dataset.captionStyle !== 'below';

const hasEdge = (caption: HTMLElement) => {
  const style = caption.dataset.captionStyle ?? (caption.classList.contains('project-caption--black') ? 'plain' : 'blur');
  return style === 'blur' || style === 'scrim' || style === 'tint';
};

const frameOf = (caption: HTMLElement) => (caption.offsetParent instanceof HTMLElement ? caption.offsetParent : caption.parentElement);

const paintedOf = (frame: HTMLElement) => frame.querySelector<HTMLElement>(':scope > :is(.project-crop-clip, .project-media__img)') ?? frame;

export const captionAlwaysShown = (dataset: DOMStringMap, matches = (query: string) => window.matchMedia(query).matches) =>
  (matches('(min-width: 992px)') ? dataset.captionRevealDesktop : matches('(min-width: 768px)') ? dataset.captionRevealTablet : dataset.captionRevealMobile) === 'always';

export const edgeMask = ({ from, to }: { from: number; to: number }, t: number) => {
  const p = Math.min(1, Math.max(0, (t - from) / (to - from))) * (MASK_STOPS.length - 1);
  const i = Math.min(MASK_STOPS.length - 2, Math.floor(p));
  return MASK_STOPS[i] + (MASK_STOPS[i + 1] - MASK_STOPS[i]) * (p - i);
};

const boxRadii = (sigma: number) => {
  const ideal = Math.sqrt(4 * sigma * sigma + 1);
  let lower = Math.floor(ideal);
  if (lower % 2 === 0) lower -= 1;
  const lowerCount = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
  return [0, 1, 2].map((pass) => (pass < lowerCount ? lower - 1 : lower + 1) / 2);
};

const boxAcross = (src: Float32Array, dst: Float32Array, width: number, channels: number, radius: number) => {
  const scale = 1 / (2 * radius + 1);
  const last = (width - 1) * channels;
  const lead = (radius + 1) * channels;
  const lag = radius * channels;
  for (let start = 0; start < src.length; start += width * channels) {
    for (let base = start; base < start + channels; base += 1) {
      const first = src[base];
      const final = src[base + last];
      let sum = first * (radius + 1);
      for (let k = 1; k <= radius; k += 1) sum += k < width ? src[base + k * channels] : final;
      for (let i = 0; i <= last; i += channels) {
        dst[base + i] = sum * scale;
        sum += (i + lead <= last ? src[base + i + lead] : final) - (i > lag ? src[base + i - lag] : first);
      }
    }
  }
};

const boxDown = (src: Float32Array, dst: Float32Array, stride: number, height: number, radius: number) => {
  const scale = 1 / (2 * radius + 1);
  const sums = new Float64Array(stride);
  for (let k = -radius; k <= radius; k += 1) {
    const row = Math.min(height - 1, Math.max(0, k)) * stride;
    for (let j = 0; j < stride; j += 1) sums[j] += src[row + j];
  }
  for (let y = 0; y < height; y += 1) {
    const out = y * stride;
    const add = Math.min(height - 1, y + radius + 1) * stride;
    const drop = Math.max(0, y - radius) * stride;
    for (let j = 0; j < stride; j += 1) {
      dst[out + j] = sums[j] * scale;
      sums[j] += src[add + j] - src[drop + j];
    }
  }
};

export function gaussianBlur(data: Float32Array, width: number, height: number, channels: number, sigma: number): Float32Array {
  const rows = new Float32Array(data.length);
  const out = new Float32Array(data.length);
  let from = data;
  boxRadii(sigma).forEach((radius) => {
    boxAcross(from, rows, width, channels, radius);
    boxDown(rows, out, width * channels, height, radius);
    from = out;
  });
  return out;
}

type Plane = { data: Float32Array; width: number; height: number };

const halve = ({ data, width, height }: Plane): Plane => {
  const halfWidth = (width + 1) >> 1;
  const halfHeight = (height + 1) >> 1;
  const out = new Float32Array(halfWidth * halfHeight * 3);
  for (let y = 0, o = 0; y < halfHeight; y += 1) {
    const top = 2 * y * width * 3;
    const bottom = Math.min(height - 1, 2 * y + 1) * width * 3;
    for (let x = 0; x < halfWidth; x += 1) {
      const left = 2 * x * 3;
      const right = Math.min(width - 1, 2 * x + 1) * 3;
      for (let channel = 0; channel < 3; channel += 1, o += 1) {
        out[o] = (data[top + left + channel] + data[top + right + channel] + data[bottom + left + channel] + data[bottom + right + channel]) / 4;
      }
    }
  }
  return { data: out, width: halfWidth, height: halfHeight };
};

type PixelRect = { x0: number; y0: number; x1: number; y1: number };

const clampFill = (rgba: Uint8ClampedArray, width: number, height: number, { x0, y0, x1, y1 }: PixelRect) => {
  for (let y = y0; y < y1; y += 1) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (x >= x0 && x < x1) continue;
      const from = row + (x < x0 ? x0 : x1 - 1) * 4;
      rgba.copyWithin(row + x * 4, from, from + 4);
    }
  }
  for (let y = 0; y < height; y += 1) {
    if (y >= y0 && y < y1) continue;
    const from = (y < y0 ? y0 : y1 - 1) * width * 4;
    rgba.copyWithin(y * width * 4, from, from + width * 4);
  }
};

export function renderEdgeStill(rgba: Uint8ClampedArray, width: number, height: number, margin: number, valid: PixelRect, scale = STILL_SCALE): Uint8ClampedArray<ArrayBuffer> | null {
  const outWidth = width - 2 * margin;
  const outHeight = height - 2 * margin;
  if (outWidth <= 0 || outHeight <= 0 || valid.x1 <= valid.x0 || valid.y1 <= valid.y0) return null;
  clampFill(rgba, width, height, valid);
  const acc = new Float32Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    if (rgba[i + 3] < 255) return null;
    acc[j] = rgba[i];
    acc[j + 1] = rgba[i + 1];
    acc[j + 2] = rgba[i + 2];
  }
  const clear = new Float32Array(outHeight).fill(1);
  const lefts = new Int32Array(outWidth);
  const rights = new Int32Array(outWidth);
  const mixes = new Float32Array(outWidth);
  EDGE_STACK.forEach((layer) => {
    const sigma = layer.blur * scale;
    const shift = Math.max(0, Math.floor(Math.log2(sigma / STILL_COARSE_SIGMA)));
    const step = 2 ** shift;
    const pad = Math.min(margin, Math.ceil(3 * sigma));
    const top = Math.max(0, margin + Math.floor((1 - layer.to) * outHeight) - pad);
    const bottom = margin + outHeight + pad;
    let small: Plane = { data: acc.subarray(top * width * 3, bottom * width * 3), width, height: bottom - top };
    for (let level = 0; level < shift; level += 1) small = halve(small);
    const blurred = gaussianBlur(small.data, small.width, small.height, 3, sigma / step);
    for (let x = 0; x < outWidth; x += 1) {
      const u = Math.max(0, (x + margin + 0.5) / step - 0.5);
      const x0 = Math.min(small.width - 1, Math.floor(u));
      lefts[x] = x0 * 3;
      rights[x] = Math.min(small.width - 1, x0 + 1) * 3;
      mixes[x] = Math.min(1, u - x0);
    }
    for (let row = 0; row < outHeight; row += 1) {
      const mask = edgeMask(layer, 1 - (row + 0.5) / outHeight);
      if (mask === 0) continue;
      clear[row] *= 1 - mask;
      const v = Math.max(0, (row + margin - top + 0.5) / step - 0.5);
      const y0 = Math.min(small.height - 1, Math.floor(v));
      const fy = Math.min(1, v - y0);
      const upper = y0 * small.width * 3;
      const lower = Math.min(small.height - 1, y0 + 1) * small.width * 3;
      for (let x = 0, i = ((row + margin) * width + margin) * 3; x < outWidth; x += 1) {
        const fx = mixes[x];
        const left = lefts[x];
        const right = rights[x];
        for (let channel = 0; channel < 3; channel += 1, i += 1) {
          const top = blurred[upper + left + channel] + (blurred[upper + right + channel] - blurred[upper + left + channel]) * fx;
          const bottom = blurred[lower + left + channel] + (blurred[lower + right + channel] - blurred[lower + left + channel]) * fx;
          acc[i] += (top + (bottom - top) * fy - acc[i]) * mask;
        }
      }
    }
  });
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let row = 0; row < outHeight; row += 1) {
    const alpha = 1 - clear[row];
    if (alpha === 0) continue;
    for (let x = 0; x < outWidth; x += 1) {
      const at = (row + margin) * width + x + margin;
      const to = (row * outWidth + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const sharp = rgba[at * 4 + channel];
        out[to + channel] = sharp + (acc[at * 3 + channel] - sharp) / alpha;
      }
      out[to + 3] = alpha * 255;
    }
  }
  return out;
}

type StillJob = {
  edge: HTMLElement;
  frame: HTMLElement;
  image: HTMLImageElement;
  key: string;
  atTop: boolean;
  width: number;
  height: number;
  bandTop: number;
  box: { x: number; y: number; width: number; height: number };
  fit: string;
  position: string;
};

const stills = new Map<HTMLElement, { key: string; url: string | null }>();

const dropStill = (edge: HTMLElement) => {
  const url = stills.get(edge)?.url;
  if (url) URL.revokeObjectURL(url);
  stills.delete(edge);
  delete edge.dataset.still;
  edge.querySelector(':scope > .project-caption-edge__still')?.remove();
};

const offsetWithin = (token: string | undefined, free: number) => {
  const value = parseFloat(token ?? '');
  if (!Number.isFinite(value)) return free / 2;
  return token!.endsWith('%') ? (free * value) / 100 : value;
};

const renderStill = async ({ image, atTop, width, height, bandTop, box, fit, position }: StillJob): Promise<string | null> => {
  try {
    const outWidth = Math.round(width * STILL_SCALE);
    const outHeight = Math.round(height * STILL_SCALE);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const { naturalWidth, naturalHeight } = image;
    if (!ctx || !outWidth || !outHeight || !naturalWidth || !naturalHeight) return null;
    const canvasWidth = outWidth + 2 * STILL_MARGIN;
    const canvasHeight = outHeight + 2 * STILL_MARGIN;
    Object.assign(canvas, { width: canvasWidth, height: canvasHeight });

    const cover = Math.max(box.width / naturalWidth, box.height / naturalHeight);
    const contain = Math.min(box.width / naturalWidth, box.height / naturalHeight);
    const [scaleX, scaleY] =
      fit === 'cover' ? [cover, cover]
      : fit === 'contain' ? [contain, contain]
      : fit === 'none' ? [1, 1]
      : fit === 'scale-down' ? [Math.min(1, contain), Math.min(1, contain)]
      : [box.width / naturalWidth, box.height / naturalHeight];
    const drawnWidth = naturalWidth * scaleX;
    const drawnHeight = naturalHeight * scaleY;
    const [positionX, positionY] = position.split(' ');
    const drawnX = box.x + offsetWithin(positionX, box.width - drawnWidth);
    const drawnY = box.y + offsetWithin(positionY, box.height - drawnHeight);
    const toCanvasX = (x: number) => x * STILL_SCALE + STILL_MARGIN;
    const toCanvasY = (y: number) => (y - bandTop) * STILL_SCALE + STILL_MARGIN;
    ctx.drawImage(image, toCanvasX(drawnX), toCanvasY(drawnY), drawnWidth * STILL_SCALE, drawnHeight * STILL_SCALE);

    const y0 = Math.max(0, Math.ceil(toCanvasY(Math.max(drawnY, box.y))));
    const y1 = Math.min(canvasHeight, Math.floor(toCanvasY(Math.min(drawnY + drawnHeight, box.y + box.height))));
    const valid = {
      x0: Math.max(0, Math.ceil(toCanvasX(Math.max(drawnX, box.x)))),
      x1: Math.min(canvasWidth, Math.floor(toCanvasX(Math.min(drawnX + drawnWidth, box.x + box.width)))),
      y0,
      y1,
    };
    const pixels = ctx.getImageData(0, 0, canvasWidth, canvasHeight).data;
    if (atTop) {
      const rowBytes = canvasWidth * 4;
      const swap = new Uint8ClampedArray(rowBytes);
      for (let top = 0, bottom = canvasHeight - 1; top < bottom; top += 1, bottom -= 1) {
        swap.set(pixels.subarray(top * rowBytes, (top + 1) * rowBytes));
        pixels.copyWithin(top * rowBytes, bottom * rowBytes, (bottom + 1) * rowBytes);
        pixels.set(swap, bottom * rowBytes);
      }
      valid.y0 = canvasHeight - y1;
      valid.y1 = canvasHeight - y0;
    }
    const still = renderEdgeStill(pixels, canvasWidth, canvasHeight, STILL_MARGIN, valid);
    if (!still) return null;
    Object.assign(canvas, { width: outWidth, height: outHeight });
    ctx.putImageData(new ImageData(still, outWidth, outHeight), 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    await Object.assign(new Image(), { src: url }).decode().catch(() => undefined);
    return url;
  } catch {
    return null;
  }
};

const applyStill = ({ edge, frame, key }: StillJob, url: string | null) => {
  const previous = stills.get(edge)?.url ?? null;
  if (!url) {
    stills.set(edge, { key, url: previous });
    return;
  }
  if (previous) URL.revokeObjectURL(previous);
  stills.set(edge, { key, url });
  let still = edge.querySelector<HTMLElement>(':scope > .project-caption-edge__still');
  if (!still) {
    still = Object.assign(document.createElement('span'), { className: 'project-caption-edge__still' });
    edge.lastElementChild!.before(still);
  }
  still.style.backgroundImage = `url("${url}")`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (stills.get(edge)?.url !== url || !edge.isConnected) return;
    edge.dataset.still = '';
    removeMirror(frame);
  }));
};

let metricsCanvas: HTMLCanvasElement | undefined;

export function captionTrims(caption: HTMLElement): { top: number; bottom: number } | null {
  metricsCanvas ??= document.createElement('canvas');
  const ctx = metricsCanvas.getContext('2d');
  if (!ctx) return null;
  const style = getComputedStyle(caption);
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const metrics = ctx.measureText('H');
  const ascent = metrics.fontBoundingBoxAscent;
  const descent = metrics.fontBoundingBoxDescent;
  const lineHeight = parseFloat(style.lineHeight);
  if (![ascent, descent, lineHeight].every(Number.isFinite)) return null;
  const halfLeading = (lineHeight - ascent - descent) / 2;
  return { top: halfLeading + ascent - metrics.actualBoundingBoxAscent, bottom: halfLeading + descent };
}

const paintsOutside = (el: HTMLElement) => getComputedStyle(el).overflow === 'visible';

const mirrorHostFor = (frame: HTMLElement) => {
  if (paintsOutside(frame)) return frame;
  const parent = frame.parentElement;
  return parent && paintsOutside(parent) && parent.matches('.project-image-grid__item') ? parent : null;
};

const removeMirror = (frame: HTMLElement) => {
  [frame, frame.parentElement].forEach((host) => {
    const mirror = host?.querySelector(':scope > .project-caption-mirror');
    if (!host || !mirror) return;
    mirror.remove();
    delete host.dataset.captionMirror;
    host.style.removeProperty('--caption-mirror-clip');
  });
};

const ensureMirror = (host: HTMLElement) => {
  let mirror = host.querySelector<HTMLElement>(':scope > .project-caption-mirror');
  if (!mirror) {
    mirror = document.createElement('span');
    mirror.className = 'project-caption-mirror';
    mirror.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i += 1) {
      const piece = document.createElement('span');
      piece.append(document.createElement('span'));
      mirror.append(piece);
    }
    host.prepend(mirror);
  }
  return mirror;
};

const ensureEdge = (caption: HTMLElement) => {
  let edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge');
  if (!edge) {
    edge = document.createElement('span');
    edge.className = 'project-caption-edge';
    edge.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < EDGE_STACK.length; i += 1) {
      edge.append(Object.assign(document.createElement('span'), { className: 'project-caption-edge__blur' }));
    }
    edge.append(Object.assign(document.createElement('span'), { className: 'project-caption-edge__scrim' }));
    caption.prepend(edge);
  }
  return edge;
};

const releaseReveal = (caption: HTMLElement) => {
  if (caption.dataset.pageRevealReady !== 'false') return;
  caption.dataset.pageRevealReady = 'true';
  caption.dispatchEvent(new Event('vcd:page-reveal-ready'));
};

type Plan = {
  caption: HTMLElement;
  frame: HTMLElement;
  atTop: boolean;
  atRight: boolean;
  mirrorHost: HTMLElement | null;
  source: HTMLImageElement | HTMLVideoElement | null;
  src: string | undefined;
  still: boolean;
  edge?: HTMLElement;
  mirror?: HTMLElement;
};

const planCaption = (caption: HTMLElement): Plan | null => {
  const frame = frameOf(caption);
  if (!isOverlay(caption) || !hasEdge(caption) || !frame) {
    caption.querySelector(':scope > .project-caption-edge')?.remove();
    if (frame) removeMirror(frame);
    return null;
  }
  const source = caption.dataset.captionStyle === 'tint' || caption.dataset.captionStyle === 'scrim' ? null : frame.querySelector<HTMLImageElement | HTMLVideoElement>(MIRROR_SOURCE);
  return {
    caption,
    frame,
    atTop: caption.dataset.captionPosition?.startsWith('top') ?? false,
    atRight: caption.dataset.captionPosition?.endsWith('right') ?? false,
    mirrorHost: source ? mirrorHostFor(frame) : null,
    source,
    src: source instanceof HTMLImageElement ? source.currentSrc || source.src : source?.poster,
    still: source instanceof HTMLImageElement && captionAlwaysShown(caption.dataset) && !caption.closest('.is-dev-mode'),
  };
};

const layoutPlans = (plans: Plan[]) => {
  const jobs: StillJob[] = [];
  plans.forEach((plan) => {
    plan.edge = ensureEdge(plan.caption);
    if (!plan.still) dropStill(plan.edge);
    if (plan.mirrorHost && plan.src && plan.edge.dataset.still === undefined) plan.mirror = ensureMirror(plan.mirrorHost);
    else removeMirror(plan.frame);
  });

  const measured = plans.map((plan) => ({
    frameRect: paintedOf(plan.frame).getBoundingClientRect(),
    captionRect: plan.caption.getBoundingClientRect(),
    captionWidth: parseFloat(getComputedStyle(plan.caption).width),
    hostRect: plan.mirror ? plan.mirrorHost!.getBoundingClientRect() : null,
    sourceRect: plan.mirror || plan.still ? plan.source!.getBoundingClientRect() : null,
    sourceStyle: plan.mirror || plan.still ? getComputedStyle(plan.source!) : null,
    radius: plan.mirror
      ? getComputedStyle(plan.frame.querySelector<HTMLElement>(':scope > .project-crop-clip') ?? plan.source!).borderRadius
      : '',
  }));

  plans.forEach((plan, index) => {
    const { frameRect, captionRect, captionWidth, hostRect, sourceRect, sourceStyle, radius } = measured[index];
    const { edge, atTop, atRight } = plan;
    const inset = atRight ? frameRect.right - captionRect.right : captionRect.left - frameRect.left;
    const height = Math.min(frameRect.height, captionRect.height + inset * EDGE_REACH);
    const local = (captionRect.width && captionWidth / captionRect.width) || 1;
    edge!.dataset.edge = atTop ? 'top' : 'bottom';
    Object.assign(edge!.style, {
      left: `${(frameRect.left - captionRect.left) * local}px`,
      width: `${frameRect.width * local}px`,
      height: `${height * local}px`,
      top: `${((atTop ? frameRect.top : frameRect.bottom - height) - captionRect.top) * local}px`,
    });
    if (plan.mirror && hostRect && sourceRect && sourceStyle) {
      applyMirror(plan.mirror, plan.mirrorHost!, plan.src!, atTop, frameRect, hostRect, sourceRect, sourceStyle, radius);
    }
    const image = plan.source;
    if (!plan.still || !(image instanceof HTMLImageElement) || !sourceRect || !sourceStyle || !image.complete || !image.naturalWidth) return;
    const box = { x: sourceRect.left - frameRect.left, y: sourceRect.top - frameRect.top, width: sourceRect.width, height: sourceRect.height };
    const fit = sourceStyle.objectFit;
    const position = sourceStyle.objectPosition;
    const key = [
      ...[frameRect.width, frameRect.height, height, box.x, box.y, box.width, box.height].map((value) => value.toFixed(2)),
      atTop,
      fit,
      position,
      plan.src!.replace(/\.(thumb|compact|preview)\.webp(?=$|[?#])/, ''),
    ].join('|');
    if (stills.get(edge!)?.key === key) return;
    jobs.push({ edge: edge!, frame: plan.frame, image, key, atTop, width: frameRect.width, height, bandTop: atTop ? 0 : frameRect.height - height, box, fit, position });
  });
  return jobs;
};

const applyMirror = (
  mirror: HTMLElement,
  host: HTMLElement,
  src: string,
  atTop: boolean,
  frameRect: DOMRect,
  hostRect: DOMRect,
  sourceRect: DOMRect,
  sourceStyle: CSSStyleDeclaration,
  radius: string,
) => {
  const w = frameRect.width;
  const h = frameRect.height;
  const reach = Math.min(MIRROR_REACH, w, h);
  const edgeY = atTop ? 0 : h;
  const stripY = atTop ? -reach : h;
  const imageX = sourceRect.left - frameRect.left;
  const imageY = sourceRect.top - frameRect.top;
  const fit = sourceStyle.objectFit;
  const pieces = [
    { x: 0, y: stripY, w, h: reach, flipX: false, flipY: true, originX: 0 },
    { x: -reach, y: 0, w: reach, h, flipX: true, flipY: false, originX: 0 },
    { x: w, y: 0, w: reach, h, flipX: true, flipY: false, originX: w },
    { x: -reach, y: stripY, w: reach, h: reach, flipX: true, flipY: true, originX: 0 },
    { x: w, y: stripY, w: reach, h: reach, flipX: true, flipY: true, originX: w },
  ];
  const offsetX = frameRect.left - hostRect.left;
  const offsetY = frameRect.top - hostRect.top;
  Object.assign(mirror.style, { left: `${offsetX}px`, top: `${offsetY}px`, width: `${w}px`, height: `${h}px` });

  [...mirror.children].forEach((node, i) => {
    const piece = node as HTMLElement;
    const image = piece.firstElementChild as HTMLElement;
    const { x, y, w: pw, h: ph, flipX, flipY, originX } = pieces[i];
    Object.assign(piece.style, { left: `${x}px`, top: `${y}px`, width: `${pw}px`, height: `${ph}px` });
    Object.assign(image.style, {
      left: `${imageX - x}px`,
      top: `${imageY - y}px`,
      width: `${sourceRect.width}px`,
      height: `${sourceRect.height}px`,
      backgroundImage: `url("${CSS.escape(src)}")`,
      backgroundSize: fit === 'cover' || fit === 'contain' ? fit : '100% 100%',
      backgroundPosition: sourceStyle.objectPosition,
      transformOrigin: `${originX - imageX}px ${edgeY - imageY}px`,
      transform: `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`,
    });
  });

  host.dataset.captionMirror = '';
  const inset = [offsetY, hostRect.right - frameRect.right, hostRect.bottom - frameRect.bottom, offsetX].map((v) => `${v}px`).join(' ');
  host.style.setProperty('--caption-mirror-clip', `inset(${inset} round ${radius})`);
};

export function bindCaptionBacking() {
  let stillRun = 0;
  let stillTimer = 0;
  const idle = typeof requestIdleCallback === 'function';
  const queueStills = (jobs: StillJob[]) => {
    const run = stillRun;
    const next = () => {
      const job = jobs.shift();
      if (!job) return;
      const render = () => {
        void renderStill(job).then((url) => {
          if (run === stillRun && job.edge.isConnected) {
            applyStill(job, url);
            next();
          } else if (url) URL.revokeObjectURL(url);
        });
      };
      stillTimer = idle ? requestIdleCallback(render) : window.setTimeout(render, STILL_IDLE_MS);
    };
    next();
  };

  const layoutAll = () => {
    stillRun += 1;
    if (idle) cancelIdleCallback(stillTimer);
    else window.clearTimeout(stillTimer);
    stills.forEach((_, edge) => {
      if (!edge.isConnected) dropStill(edge);
    });
    const captions = [...document.querySelectorAll<HTMLElement>('.project-caption')];
    let jobs: StillJob[] = [];
    try {
      const compactBelow = COMPACT_FRAME_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const compact = captions.map((caption) => isOverlay(caption) && (frameOf(caption)?.getBoundingClientRect().width ?? Infinity) < compactBelow);
      captions.forEach((caption, index) => caption.toggleAttribute('data-caption-compact', compact[index]));
      const trims = captions.map((caption) => (isOverlay(caption) ? captionTrims(caption) : null));
      captions.forEach((caption, index) => {
        const trim = trims[index];
        if (!trim) return;
        caption.style.setProperty('--caption-trim-top', `${trim.top}px`);
        caption.style.setProperty('--caption-trim-bottom', `${trim.bottom}px`);
      });
      jobs = layoutPlans(captions.map(planCaption).filter((plan): plan is Plan => plan !== null));
    } finally {
      captions.forEach(releaseReveal);
    }
    queueStills(jobs);
  };

  let frame = 0;
  let cancelDeferred: (() => void) | undefined;
  const scheduleLayout = () => {
    window.cancelAnimationFrame(frame);
    cancelDeferred?.();
    cancelDeferred = undefined;
    if (document.querySelector('.project-caption[data-page-reveal-ready="false"]')) {
      frame = window.requestAnimationFrame(layoutAll);
      return;
    }
    cancelDeferred = afterSiteTransition(() => {
      cancelDeferred = undefined;
      frame = window.requestAnimationFrame(layoutAll);
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleLayout, { once: true });
  } else {
    scheduleLayout();
  }
  void document.fonts?.ready.then(scheduleLayout);
  window.addEventListener('load', scheduleLayout);
  document.addEventListener('load', (event) => {
    if (event.target instanceof HTMLImageElement && event.target.matches(MIRROR_SOURCE) && event.target.hasAttribute('data-frame-ready')) scheduleLayout();
  }, true);
  window.addEventListener('resize', scheduleLayout);
  window.addEventListener('vcd:dev-frame-changed', scheduleLayout);

  const observer = new MutationObserver((records) => {
    const relevant = records.some((record) => {
      const nodes = [...record.addedNodes, ...record.removedNodes, record.target];
      return nodes.some((node) => {
        if (!(node instanceof HTMLElement) && !(node instanceof Text)) return false;
        const el = node instanceof Text ? node.parentElement : node;
        if (!el || el.closest('.project-caption-edge')) return false;
        return Boolean(
          el.closest('.project-caption') ||
            el.classList?.contains('project-caption') ||
            el.querySelector?.('.project-caption'),
        );
      });
    });
    if (relevant) scheduleLayout();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      'data-caption-position',
      'data-caption-style',
      'data-mobile-inset',
      'data-mobile-bleed-eligible',
      'class',
    ],
  });
  return scheduleLayout;
}

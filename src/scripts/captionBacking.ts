import { afterSiteTransition } from '../lib/pageLifecycle';

const EDGE_LAYERS = 6;
const EDGE_REACH = 3.5;
const MIRROR_REACH = 96;
const MIRROR_SOURCE = 'img.project-image-grid__image, img.project-media__img, img.project-image__img, video[poster]';

const isOverlay = (caption: HTMLElement) =>
  !caption.classList.contains('project-caption--below') && caption.dataset.captionStyle !== 'below';

const hasEdge = (caption: HTMLElement) => {
  const style = caption.dataset.captionStyle ?? (caption.classList.contains('project-caption--black') ? 'plain' : 'blur');
  return style === 'blur' || style === 'tint';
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
    if (!host?.querySelector(':scope > .project-caption-mirror')) return;
    host.querySelector(':scope > .project-caption-mirror')?.remove();
    delete host.dataset.captionMirror;
    host.style.removeProperty('--caption-mirror-clip');
  });
};

const layoutMirror = (frame: HTMLElement, atTop: boolean) => {
  const source = frame.querySelector<HTMLImageElement | HTMLVideoElement>(MIRROR_SOURCE);
  const src = source instanceof HTMLImageElement ? source.currentSrc || source.src : source?.poster;
  const host = mirrorHostFor(frame);
  if (!source || !src || !host) {
    removeMirror(frame);
    return;
  }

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

  const hostRect = host.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  const sourceRect = source.getBoundingClientRect();
  const sourceStyle = getComputedStyle(source);
  const clip = frame.querySelector<HTMLElement>(':scope > .project-crop-clip') ?? source;
  const w = frameRect.width;
  const h = frameRect.height;
  const reach = Math.min(MIRROR_REACH, w, h);
  const stretch = document.documentElement.dataset.captionEdge === 'stretch' ? reach : 1;
  const edgeY = atTop ? 0 : h;
  const stripY = atTop ? -reach : h;
  const imageX = sourceRect.left - frameRect.left;
  const imageY = sourceRect.top - frameRect.top;
  const fit = sourceStyle.objectFit;
  const pieces = [
    { x: 0, y: stripY, w, h: reach, flipX: false, originX: 0 },
    { x: -reach, y: 0, w: reach, h, flipX: true, flipY: false, originX: 0 },
    { x: w, y: 0, w: reach, h, flipX: true, flipY: false, originX: w },
    { x: -reach, y: stripY, w: reach, h: reach, flipX: true, originX: 0 },
    { x: w, y: stripY, w: reach, h: reach, flipX: true, originX: w },
  ];
  const offsetX = frameRect.left - hostRect.left;
  const offsetY = frameRect.top - hostRect.top;
  mirror.style.left = `${offsetX}px`;
  mirror.style.top = `${offsetY}px`;
  mirror.style.width = `${w}px`;
  mirror.style.height = `${h}px`;

  [...mirror.children].forEach((node, i) => {
    const piece = node as HTMLElement;
    const image = piece.firstElementChild as HTMLElement;
    const { x, y, w: pw, h: ph, flipX, originX } = pieces[i];
    const flipY = pieces[i].flipY ?? true;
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
      transform: `scale(${flipX ? -stretch : 1}, ${flipY ? -stretch : 1})`,
    });
  });

  host.dataset.captionMirror = '';
  const inset = [offsetY, hostRect.right - frameRect.right, hostRect.bottom - frameRect.bottom, offsetX].map((v) => `${v}px`).join(' ');
  host.style.setProperty('--caption-mirror-clip', `inset(${inset} round ${getComputedStyle(clip).borderRadius})`);
};

const ensureEdge = (caption: HTMLElement) => {
  let edge = caption.querySelector<HTMLElement>(':scope > .project-caption-edge');
  if (!hasEdge(caption)) {
    edge?.remove();
    return null;
  }
  if (!edge) {
    edge = document.createElement('span');
    edge.className = 'project-caption-edge';
    edge.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < EDGE_LAYERS; i += 1) {
      edge.append(Object.assign(document.createElement('span'), { className: 'project-caption-edge__blur' }));
    }
    edge.append(Object.assign(document.createElement('span'), { className: 'project-caption-edge__scrim' }));
    caption.prepend(edge);
  }
  return edge;
};

const layoutCaption = (caption: HTMLElement) => {
  if (!isOverlay(caption)) {
    caption.querySelector(':scope > .project-caption-edge')?.remove();
    if (caption.parentElement) removeMirror(caption.parentElement);
    return;
  }

  const trims = captionTrims(caption);
  if (trims) {
    caption.style.setProperty('--caption-trim-top', `${trims.top}px`);
    caption.style.setProperty('--caption-trim-bottom', `${trims.bottom}px`);
  }

  const edge = ensureEdge(caption);
  const parent = caption.offsetParent instanceof HTMLElement ? caption.offsetParent : caption.parentElement;
  if (!parent) return;
  if (!edge || caption.dataset.captionStyle === 'tint') removeMirror(parent);
  if (!edge) return;

  const parentRect = parent.getBoundingClientRect();
  const captionRect = caption.getBoundingClientRect();
  const atTop = caption.dataset.captionPosition?.startsWith('top') ?? false;
  const atRight = caption.dataset.captionPosition?.endsWith('right') ?? false;
  const inset = atRight ? parentRect.right - captionRect.right : captionRect.left - parentRect.left;
  const height = Math.min(parentRect.height, captionRect.height + inset * EDGE_REACH);

  edge.dataset.edge = atTop ? 'top' : 'bottom';
  edge.style.left = `${parentRect.left - captionRect.left}px`;
  edge.style.width = `${parentRect.width}px`;
  edge.style.height = `${height}px`;
  edge.style.top = `${(atTop ? parentRect.top : parentRect.bottom - height) - captionRect.top}px`;
  if (caption.dataset.captionStyle !== 'tint') layoutMirror(parent, atTop);
};

export function bindCaptionBacking() {
  const layoutAll = () => {
    document.querySelectorAll<HTMLElement>('.project-caption').forEach(layoutCaption);
  };

  let frame = 0;
  let cancelDeferred: (() => void) | undefined;
  const scheduleLayout = () => {
    window.cancelAnimationFrame(frame);
    cancelDeferred?.();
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
  new MutationObserver(scheduleLayout).observe(document.documentElement, { attributes: true, attributeFilter: ['data-caption-edge'] });
  return scheduleLayout;
}

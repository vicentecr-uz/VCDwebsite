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
    for (let i = 0; i < EDGE_LAYERS; i += 1) {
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
  edge?: HTMLElement;
  mirror?: HTMLElement;
};

const planCaption = (caption: HTMLElement): Plan | null => {
  const frame = caption.offsetParent instanceof HTMLElement ? caption.offsetParent : caption.parentElement;
  if (!isOverlay(caption) || !hasEdge(caption) || !frame) {
    caption.querySelector(':scope > .project-caption-edge')?.remove();
    if (frame) removeMirror(frame);
    return null;
  }
  const source = caption.dataset.captionStyle === 'tint' ? null : frame.querySelector<HTMLImageElement | HTMLVideoElement>(MIRROR_SOURCE);
  return {
    caption,
    frame,
    atTop: caption.dataset.captionPosition?.startsWith('top') ?? false,
    atRight: caption.dataset.captionPosition?.endsWith('right') ?? false,
    mirrorHost: source ? mirrorHostFor(frame) : null,
    source,
    src: source instanceof HTMLImageElement ? source.currentSrc || source.src : source?.poster,
  };
};

const layoutPlans = (plans: Plan[]) => {
  plans.forEach((plan) => {
    plan.edge = ensureEdge(plan.caption);
    if (plan.mirrorHost && plan.src) plan.mirror = ensureMirror(plan.mirrorHost);
    else removeMirror(plan.frame);
  });

  const measured = plans.map((plan) => ({
    trims: captionTrims(plan.caption),
    frameRect: plan.frame.getBoundingClientRect(),
    captionRect: plan.caption.getBoundingClientRect(),
    hostRect: plan.mirror ? plan.mirrorHost!.getBoundingClientRect() : null,
    sourceRect: plan.mirror ? plan.source!.getBoundingClientRect() : null,
    sourceStyle: plan.mirror ? getComputedStyle(plan.source!) : null,
    radius: plan.mirror
      ? getComputedStyle(plan.frame.querySelector<HTMLElement>(':scope > .project-crop-clip') ?? plan.source!).borderRadius
      : '',
  }));

  plans.forEach((plan, index) => {
    const { trims, frameRect, captionRect, hostRect, sourceRect, sourceStyle, radius } = measured[index];
    const { caption, edge, atTop, atRight } = plan;
    if (trims) {
      caption.style.setProperty('--caption-trim-top', `${trims.top}px`);
      caption.style.setProperty('--caption-trim-bottom', `${trims.bottom}px`);
    }
    const inset = atRight ? frameRect.right - captionRect.right : captionRect.left - frameRect.left;
    const height = Math.min(frameRect.height, captionRect.height + inset * EDGE_REACH);
    edge!.dataset.edge = atTop ? 'top' : 'bottom';
    Object.assign(edge!.style, {
      left: `${frameRect.left - captionRect.left}px`,
      width: `${frameRect.width}px`,
      height: `${height}px`,
      top: `${(atTop ? frameRect.top : frameRect.bottom - height) - captionRect.top}px`,
    });
    if (plan.mirror && hostRect && sourceRect && sourceStyle) {
      applyMirror(plan.mirror, plan.mirrorHost!, plan.src!, atTop, frameRect, hostRect, sourceRect, sourceStyle, radius);
    }
  });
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
  const layoutAll = () => {
    const captions = [...document.querySelectorAll<HTMLElement>('.project-caption')];
    try {
      layoutPlans(captions.map(planCaption).filter((plan): plan is Plan => plan !== null));
    } finally {
      captions.forEach(releaseReveal);
    }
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

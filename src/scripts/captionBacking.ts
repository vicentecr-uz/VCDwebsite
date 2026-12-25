import { afterSiteTransition } from '../lib/pageLifecycle';
import { draw, prepare, release, type EdgeHandle, type EdgeJob } from './captionEdgeShader';

const EDGE_BANDS = 6;
const EDGE_REACH = 3.5;
const MIRROR_REACH = 96;
const EDGE_BLEED = 1;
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

const clipTo = (host: HTMLElement, hostRect: DOMRect, frameRect: DOMRect, radius: string) => {
  const inset = [frameRect.top - hostRect.top, hostRect.right - frameRect.right, hostRect.bottom - frameRect.bottom, frameRect.left - hostRect.left];
  host.dataset.captionClip = '';
  host.style.setProperty('--caption-clip', `inset(${inset.map((v) => `${v}px`).join(' ')} round ${radius})`);
};

const removeMirror = (frame: HTMLElement) => {
  [frame, frame.parentElement].forEach((host) => {
    if (!host) return;
    host.querySelector(':scope > .project-caption-mirror')?.remove();
    delete host.dataset.captionClip;
    host.style.removeProperty('--caption-clip');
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
    for (let i = 0; i < EDGE_BANDS; i += 1) {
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

const painted = new Map<HTMLElement, { handle: EdgeHandle; canvas: HTMLCanvasElement }>();

const dropEdge = (edge: HTMLElement) => {
  const state = painted.get(edge);
  if (state) release(state.handle);
  painted.delete(edge);
  delete edge.dataset.shader;
  edge.querySelector(':scope > .project-caption-edge__canvas')?.remove();
};

const strengthOf = (edge: HTMLElement) => parseFloat(getComputedStyle(edge.lastElementChild!).opacity) || 0;

const paintEdge = (job: EdgeJob, strength: number) => {
  const { edge } = job;
  const handle = prepare(job, painted.get(edge)?.handle);
  if (!handle) {
    dropEdge(edge);
    return false;
  }
  let canvas = edge.querySelector<HTMLCanvasElement>(':scope > .project-caption-edge__canvas');
  if (!canvas) {
    canvas = Object.assign(document.createElement('canvas'), { className: 'project-caption-edge__canvas' });
    edge.lastElementChild!.before(canvas);
  }
  painted.set(edge, { handle, canvas });
  draw(handle, strength, canvas);
  edge.dataset.shader = '';
  return true;
};

type Plan = {
  caption: HTMLElement;
  frame: HTMLElement;
  atTop: boolean;
  atRight: boolean;
  mirrorHost: HTMLElement | null;
  source: HTMLImageElement | HTMLVideoElement | null;
  src: string | undefined;
  shader: boolean;
  edge?: HTMLElement;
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
    shader: source instanceof HTMLImageElement && !caption.closest('.is-dev-mode'),
  };
};

const layoutPlans = (plans: Plan[]) => {
  painted.forEach((_, edge) => {
    if (!edge.isConnected) dropEdge(edge);
  });
  plans.forEach((plan) => {
    plan.edge = ensureEdge(plan.caption);
  });

  const measured = plans.map((plan) => {
    const sourced = plan.source && (plan.shader || plan.mirrorHost);
    return {
      frameRect: paintedOf(plan.frame).getBoundingClientRect(),
      outerRect: paintsOutside(plan.frame) ? plan.frame.getBoundingClientRect() : null,
      captionRect: plan.caption.getBoundingClientRect(),
      captionWidth: parseFloat(getComputedStyle(plan.caption).width),
      hostRect: plan.mirrorHost?.getBoundingClientRect() ?? null,
      sourceRect: sourced ? plan.source!.getBoundingClientRect() : null,
      sourceStyle: sourced ? getComputedStyle(plan.source!) : null,
      radius: sourced
        ? getComputedStyle(plan.frame.querySelector<HTMLElement>(':scope > .project-crop-clip') ?? plan.source!).borderRadius
        : '',
      strength: plan.shader ? strengthOf(plan.edge!) : 0,
    };
  });

  plans.forEach((plan, index) => {
    const { frameRect, outerRect, captionRect, captionWidth, hostRect, sourceRect, sourceStyle, radius, strength } = measured[index];
    const { edge, atTop, atRight } = plan;
    const inset = atRight ? frameRect.right - captionRect.right : captionRect.left - frameRect.left;
    const height = Math.min(frameRect.height, captionRect.height + inset * EDGE_REACH);
    const local = (captionRect.width && captionWidth / captionRect.width) || 1;
    const top = atTop ? frameRect.top - EDGE_BLEED : frameRect.bottom - height;
    edge!.dataset.edge = atTop ? 'top' : 'bottom';

    const image = plan.source;
    let shaded = false;
    if (!plan.shader) dropEdge(edge!);
    else if (image instanceof HTMLImageElement && sourceRect && sourceStyle && image.complete && image.naturalWidth) {
      const box = {
        x: sourceRect.left - frameRect.left + EDGE_BLEED,
        y: sourceRect.top - top,
        width: sourceRect.width,
        height: sourceRect.height,
      };
      const fit = sourceStyle.objectFit;
      const position = sourceStyle.objectPosition;
      const key = [
        ...[frameRect.width + 2 * EDGE_BLEED, height + EDGE_BLEED, box.x, box.y, box.width, box.height].map((value) => value.toFixed(2)),
        atTop,
        fit,
        position,
        image.currentSrc || image.src,
      ].join('|');
      shaded = paintEdge({ edge: edge!, image, key, atTop, width: frameRect.width + 2 * EDGE_BLEED, height: height + EDGE_BLEED, box, fit, position }, strength);
    } else {
      shaded = painted.has(edge!);
    }

    const pad = shaded ? EDGE_BLEED : 0;
    Object.assign(edge!.style, {
      left: `${(frameRect.left - pad - captionRect.left) * local}px`,
      width: `${(frameRect.width + 2 * pad) * local}px`,
      height: `${(height + pad) * local}px`,
      top: `${((atTop ? frameRect.top - pad : top) - captionRect.top) * local}px`,
    });

    if (!shaded && plan.mirrorHost && plan.src && hostRect && sourceRect && sourceStyle) {
      applyMirror(ensureMirror(plan.mirrorHost), plan.mirrorHost, plan.src, atTop, frameRect, hostRect, sourceRect, sourceStyle, radius);
    } else {
      removeMirror(plan.frame);
      if (shaded && outerRect) clipTo(plan.frame, outerRect, frameRect, radius);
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

  clipTo(host, hostRect, frameRect, radius);
};

export function bindCaptionBacking() {
  const revealing = new Set<HTMLElement>();
  let revealFrame = 0;
  const redraw = (edge: HTMLElement) => {
    const state = painted.get(edge);
    if (!edge.isConnected) revealing.delete(edge);
    else if (state) draw(state.handle, strengthOf(edge), state.canvas);
  };
  const tick = () => {
    revealFrame = 0;
    revealing.forEach(redraw);
    if (revealing.size) revealFrame = window.requestAnimationFrame(tick);
  };
  const onTransition = (event: Event) => {
    const { target, propertyName } = event as TransitionEvent;
    if (propertyName !== 'opacity' || !(target instanceof HTMLElement) || !target.matches('.project-caption-edge__scrim')) return;
    const edge = target.parentElement;
    if (!edge) return;
    if (event.type === 'transitionrun') {
      revealing.add(edge);
      revealFrame ||= window.requestAnimationFrame(tick);
    } else {
      revealing.delete(edge);
      redraw(edge);
    }
  };
  ['transitionrun', 'transitionend', 'transitioncancel'].forEach((type) => document.addEventListener(type, onTransition));

  const layoutAll = () => {
    const captions = [...document.querySelectorAll<HTMLElement>('.project-caption')];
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
  document.addEventListener('vcd:frame-ready', (event) => {
    if (event.target instanceof HTMLImageElement && event.target.matches(MIRROR_SOURCE)) scheduleLayout();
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

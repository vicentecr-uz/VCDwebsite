import { afterSiteTransition } from '../lib/pageLifecycle';

const EDGE_LAYERS = 6;
const EDGE_REACH = 3.5;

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
    return;
  }

  const trims = captionTrims(caption);
  if (trims) {
    caption.style.setProperty('--caption-trim-top', `${trims.top}px`);
    caption.style.setProperty('--caption-trim-bottom', `${trims.bottom}px`);
  }

  const edge = ensureEdge(caption);
  const parent = caption.offsetParent instanceof HTMLElement ? caption.offsetParent : caption.parentElement;
  if (!edge || !parent) return;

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
  return scheduleLayout;
}

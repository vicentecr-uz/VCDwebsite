import { afterSiteTransition } from '../lib/pageLifecycle';

export function bindCaptionShadows() {
  type CaptionShadowSettings = {
    x: number;
    y: number;
    radius: number;
  };

  const FALLBACKS: CaptionShadowSettings = {
    x: -7,
    y: -7,
    radius: 25,
  };

  const readPx = (name: string, fallback: number) => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) ? value : fallback;
  };

  const readSettings = (): CaptionShadowSettings => {
    const extension = Math.max(0, readPx('--caption-shadow-extension', 24));
    return {
      x: readPx('--caption-shadow-x', FALLBACKS.x) + extension,
      y: readPx('--caption-shadow-y', FALLBACKS.y) + extension,
      radius: readPx('--caption-shadow-radius', FALLBACKS.radius),
    };
  };

  const ensureShadow = (caption: HTMLElement) => {
    if (
      caption.classList.contains('project-caption--black') ||
      caption.classList.contains('project-caption--below') ||
      caption.dataset.captionStyle === 'black' ||
      caption.dataset.captionStyle === 'below' ||
      caption.dataset.mediaGround === 'light'
    ) {
      caption.querySelector('.project-caption-shadow')?.remove();
      return null;
    }

    let host = caption.querySelector<HTMLElement>(':scope > .project-caption-shadow');
    if (!host) {
      host = document.createElement('span');
      host.className = 'project-caption-shadow';
      host.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('span');
      fill.className = 'project-caption-shadow__fill';
      host.appendChild(fill);
      caption.insertBefore(host, caption.firstChild);
    }
    return host;
  };

  const getCaptionTextRect = (caption: HTMLElement): DOMRect => {
    const bps = [...caption.querySelectorAll<HTMLElement>('[data-caption-bp]')];
    if (bps.length > 0) {
      const visible = bps.filter((el) => {
        const style = getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      if (visible.length > 0) {
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        let left = Infinity;
        for (const el of visible) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          top = Math.min(top, rect.top);
          left = Math.min(left, rect.left);
          right = Math.max(right, rect.right);
          bottom = Math.max(bottom, rect.bottom);
        }
        if (Number.isFinite(top)) {
          return new DOMRect(left, top, right - left, bottom - top);
        }
      }
    }

    const range = document.createRange();
    let started = false;
    for (const node of caption.childNodes) {
      if (node instanceof HTMLElement && node.classList.contains('project-caption-shadow')) continue;
      if (node instanceof HTMLElement && getComputedStyle(node).display === 'none') continue;
      if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) continue;
      if (!started) {
        if (node.nodeType === Node.TEXT_NODE) {
          range.setStart(node, 0);
        } else {
          range.setStartBefore(node);
        }
        started = true;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        range.setEnd(node, node.textContent?.length ?? 0);
      } else {
        range.setEndAfter(node);
      }
    }
    if (started) {
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) return rect;
    }

    return caption.getBoundingClientRect();
  };

  const layoutShadow = (caption: HTMLElement, settings: CaptionShadowSettings) => {
    const host = ensureShadow(caption);
    if (!host) return;

    const fill = host.querySelector<HTMLElement>('.project-caption-shadow__fill');
    const parent = caption.offsetParent instanceof HTMLElement
      ? caption.offsetParent
      : caption.parentElement;
    if (!fill || !parent) return;

    const parentRect = parent.getBoundingClientRect();
    const captionBox = caption.getBoundingClientRect();
    const textRect = getCaptionTextRect(caption);
    const position = caption.dataset.captionPosition || 'bottom-left';

    host.style.left = `${parentRect.left - captionBox.left}px`;
    host.style.top = `${parentRect.top - captionBox.top}px`;
    host.style.width = `${parentRect.width}px`;
    host.style.height = `${parentRect.height}px`;

    const w = parentRect.width;
    const h = parentRect.height;
    const textLeft = textRect.left - parentRect.left;
    const textRight = textRect.right - parentRect.left;
    const textTop = textRect.top - parentRect.top;
    const textBottom = textRect.bottom - parentRect.top;
    const r = settings.radius;

    let centerX = 0;
    let centerY = h;
    let trackX = textRight + settings.x;
    let trackY = textTop - settings.y;
    let borderRadius = `0 ${r}px 0 0`;

    if (position === 'bottom-right') {
      centerX = w;
      centerY = h;
      trackX = textLeft - settings.x;
      trackY = textTop - settings.y;
      borderRadius = `${r}px 0 0 0`;
    } else if (position === 'top-left') {
      centerX = 0;
      centerY = 0;
      trackX = textRight + settings.x;
      trackY = textBottom + settings.y;
      borderRadius = `0 0 ${r}px 0`;
    } else if (position === 'top-right') {
      centerX = w;
      centerY = 0;
      trackX = textLeft - settings.x;
      trackY = textBottom + settings.y;
      borderRadius = `0 0 0 ${r}px`;
    }

    const fillW = Math.max(1, 2 * Math.abs(trackX - centerX));
    const fillH = Math.max(1, 2 * Math.abs(centerY - trackY));

    fill.style.width = `${fillW}px`;
    fill.style.height = `${fillH}px`;
    fill.style.left = `${centerX - fillW / 2}px`;
    fill.style.top = `${centerY - fillH / 2}px`;
    fill.style.borderRadius = borderRadius;
  };

  const layoutAllShadows = () => {
    const settings = readSettings();
    document.querySelectorAll<HTMLElement>('.project-caption').forEach((caption) => {
      layoutShadow(caption, settings);
    });
  };

  let frame = 0;
  let cancelDeferred: (() => void) | undefined;
  const scheduleLayout = () => {
    window.cancelAnimationFrame(frame);
    cancelDeferred?.();
    cancelDeferred = afterSiteTransition(() => {
      cancelDeferred = undefined;
      frame = window.requestAnimationFrame(layoutAllShadows);
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleLayout, { once: true });
  } else {
    scheduleLayout();
  }
  window.addEventListener('load', scheduleLayout);
  window.addEventListener('resize', scheduleLayout);
  window.addEventListener('vcd:dev-frame-changed', scheduleLayout);
  window.addEventListener('vcd:caption-shadow-change', scheduleLayout);

  const observer = new MutationObserver((records) => {
    const relevant = records.some((record) => {
      const nodes = [...record.addedNodes, ...record.removedNodes, record.target];
      return nodes.some((node) => {
        if (!(node instanceof HTMLElement) && !(node instanceof Text)) return false;
        const el = node instanceof Text ? node.parentElement : node;
        if (!el) return false;
        if (el.closest('.project-caption-shadow')) return false;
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
      'data-media-ground',
      'data-mobile-inset',
      'data-mobile-bleed-eligible',
      'class',
    ],
  });
  return scheduleLayout;
}

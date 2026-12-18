import { onPageLoad, createPageScope } from '../lib/pageLifecycle';
import { createDevPanelCollapse } from '../lib/devPanelCollapse';
import { createDevPanelWindow, SNAP_TO_MINIMIZE_BELOW } from '../lib/devPanelWindow';

export const mountDevPanels = () => onPageLoad(() => {
    const scope = createPageScope();
    const ownObserver = <T extends { disconnect(): void }>(observer: T): T => {
      scope.add(() => observer.disconnect());
      return observer;
    };

  const MOTION_MS = 180;
  const EMBEDDED_RESTORE_MS = 1000;
  let overlayStackZ = 60;

  const raiseOverlay = (overlay: HTMLElement) => {
    if (overlay.hasAttribute('data-embedded')) return;
    if (overlayStackZ + 1 >= 90) {
      document
        .querySelectorAll<HTMLElement>('[data-dev-overlay]:not([data-embedded]):not([hidden])')
        .forEach((el) => {
          el.style.zIndex = '60';
        });
      overlay.style.zIndex = '61';
      overlayStackZ = 61;
      return;
    }
    overlayStackZ += 1;
    overlay.style.zIndex = String(overlayStackZ);
  };

  const nativeHidden = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidden');

  const initDevOverlay = (overlay: HTMLElement) => {

    const embedded = overlay.hasAttribute('data-embedded');
    const storageKey = `devOverlay:${overlay.dataset.storageKey?.trim() || 'default'}`;
    const defaultMinimized = overlay.dataset.defaultMinimized === 'true';
    const dragHandle = overlay.querySelector<HTMLElement>('[data-drag-handle]');
    const hideBtn = overlay.querySelector<HTMLButtonElement>('[data-hide-toggle]');
    const minimizeBtn = overlay.querySelector<HTMLButtonElement>('[data-minimize-toggle]');
    const body = overlay.querySelector<HTMLElement>('[data-overlay-body]');
    if (!dragHandle || !body) return;

    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
    const panelWindow = createDevPanelWindow(overlay, { storageKey, embedded });
    scope.add(() => panelWindow.destroy());
    const { applyPosition, restorePosition, writeLocalFromViewport, savePosition } = panelWindow;

    const GAP = 8;
    const VIEW_INSET = 8;

    const placeBesideTrigger = (trigger: HTMLElement, clientX?: number, clientY?: number) => {
      const trig = trigger.getBoundingClientRect();
      const w = overlay.offsetWidth;
      const h = overlay.offsetHeight;
      if (w <= 0 || h <= 0) return;
      const layoutEl =
        trigger.closest('[data-site-stage], [data-dev-project-grid], .project-page__main, main, .styles-main')
        || document.querySelector('.project-page__main, main, [data-dev-project-grid], .styles-main')
        || document.documentElement;
      const layoutRect = layoutEl.getBoundingClientRect();
      const layoutMid = (layoutRect.left + layoutRect.right) / 2;
      const vw = (overlay.ownerDocument.defaultView ?? window).innerWidth;
      const vh = (overlay.ownerDocument.defaultView ?? window).innerHeight;
      const x = clientX ?? (trig.left + trig.right) / 2;
      const y = clientY ?? (trig.top + trig.bottom) / 2;
      const block = trigger.closest<HTMLElement>(
        '.project-block, .project-image-grid, .project-image-carousel, [data-dev-project-grid], .project-grid__item, [data-site-stage]',
      );
      const blockRect = block?.getBoundingClientRect();
      const clearsBlock = Boolean(block) && (overlay.dataset.devPanelKey === 'image' || block?.matches('[data-site-stage]'));
      const imageTarget = trigger.closest<HTMLElement>('[data-dev-image-target]')
        ?? trigger.closest('.project-grid__item')?.querySelector<HTMLElement>('[data-dev-image-target]');
      const imageRect = imageTarget?.getBoundingClientRect();
      const clearRight = Math.max(layoutRect.right, blockRect?.right ?? 0, imageRect?.right ?? 0) + 16;
      const clearLeft = Math.min(layoutRect.left, blockRect?.left ?? layoutRect.left, imageRect?.left ?? layoutRect.left) - 16 - w;
      const right = trig.right + GAP;
      const leftOfTrigger = trig.left - GAP - w;
      const maxLeft = Math.max(VIEW_INSET, vw - VIEW_INSET - w);
      const frameEl = trigger.ownerDocument !== overlay.ownerDocument
        ? trigger.ownerDocument.defaultView?.frameElement as HTMLElement | null : null;
      const device = frameEl?.getBoundingClientRect();
      if (frameEl && device && device.width < vw - 1) {
        const scale = device.width / frameEl.offsetWidth || 1;
        const besideRight = device.right + GAP * 2;
        const besideLeft = device.left - GAP * 2 - w;
        const fitsRight = besideRight + w <= vw - VIEW_INSET;
        const fitsLeft = besideLeft >= VIEW_INSET;
        const preferRight = x >= frameEl.offsetWidth / 2;
        applyPosition(
          (preferRight ? fitsRight : !fitsLeft) && fitsRight ? besideRight : fitsLeft ? besideLeft : preferRight ? maxLeft : VIEW_INSET,
          clamp(device.top + y * scale - h / 2, VIEW_INSET, Math.max(VIEW_INSET, vh - VIEW_INSET - h)),
          true,
        );
        return;
      }
      const host = trigger.closest<HTMLElement>('[data-dev-overlay]');
      const hostRect = host && host !== overlay ? host.getBoundingClientRect() : null;
      let left: number;
      if (hostRect) {
        const besideRight = hostRect.right + GAP;
        const besideLeft = hostRect.left - GAP - w;
        const fitsRight = besideRight + w <= vw - VIEW_INSET;
        const fitsLeft = besideLeft >= VIEW_INSET;
        const preferRight = hostRect.right - x <= x - hostRect.left;
        left = (preferRight ? fitsRight : !fitsLeft) && fitsRight ? besideRight
          : fitsLeft ? besideLeft
          : clamp(x - w / 2, VIEW_INSET, maxLeft);
      } else if (clearsBlock && clearRight + w <= vw - VIEW_INSET) {
        left = clearRight;
      } else if (clearsBlock && clearLeft >= VIEW_INSET) {
        left = clearLeft;
      } else if (block) {
        left = clamp(x < layoutMid ? clearLeft : clearRight, VIEW_INSET, maxLeft);
      } else if (!block && x < layoutMid && right + w <= vw - VIEW_INSET) {
        left = right;
      } else if (!block && x >= layoutMid && leftOfTrigger >= VIEW_INSET) {
        left = leftOfTrigger;
      } else {
        left = clamp(x - w / 2, VIEW_INSET, maxLeft);
      }
      const top = clamp(y - h / 2, VIEW_INSET, Math.max(VIEW_INSET, vh - VIEW_INSET - h));
      applyPosition(left, top, true);
    };

    let portraitScheduleConstrain: (() => void) | null = null;

    const collapse = createDevPanelCollapse(overlay, {
      beforeChange: () => {
        if (embedded || !overlay.offsetHeight) return;
        const rect = overlay.getBoundingClientRect();
        writeLocalFromViewport(rect.left, rect.top);
      },
      afterStateChange: () => {
        overlay.dispatchEvent(new CustomEvent('vcd:dev-overlay-layout'));
      },
      afterChange: () => {
        if (!embedded && overlay.offsetHeight) {
          const rect = overlay.getBoundingClientRect();
          savePosition(rect.left, rect.top);
        }
        portraitScheduleConstrain?.();
      },
    });
    scope.add(() => collapse.destroy());
    const setMinimized = (minimized: boolean, animate = true) => {
      collapse.set(minimized, animate);
      panelWindow.saveMinimized(minimized);
    };

    let wantVisible = !overlay.hasAttribute('hidden');
    let motionTimer = 0;
    let motionGeneration = 0;
    let hideFinished = false;

    const setNativeHidden = (hidden: boolean) => {
      if (nativeHidden?.set) nativeHidden.set.call(overlay, hidden);
      else if (hidden) overlay.setAttribute('hidden', '');
      else overlay.removeAttribute('hidden');
    };

    const clearMotionTimer = () => {
      if (motionTimer) {
        window.clearTimeout(motionTimer);
        motionTimer = 0;
      }
    };

    const finishShow = () => {
      if (overlay.classList.contains('dev-overlay--portrait') && !overlay.style.height) overlay.style.maxHeight = '';
      setNativeHidden(false);
      restorePosition();
      if (overlay.classList.contains('dev-overlay--portrait') && body.scrollTop !== 0) {
        body.scrollTop = 0;
      }
      overlay.classList.remove('is-dev-overlay-open');
      void overlay.offsetWidth;
      scope.frame(() => {
        scope.frame(() => {
          if (!wantVisible) return;
          overlay.classList.add('is-dev-overlay-open');
          portraitScheduleConstrain?.();
        });
      });
    };

    const showOverlay = () => {
      raiseOverlay(overlay);
      if (embedded && overlay.classList.contains('is-minimized')) {
        setMinimized(false);
      }
      if (wantVisible && !overlay.hasAttribute('hidden') && overlay.classList.contains('is-dev-overlay-open')) {
        return;
      }
      wantVisible = true;
      motionGeneration += 1;
      clearMotionTimer();
      finishShow();
    };

    const finishHide = (generation: number) => {
      if (generation !== motionGeneration || wantVisible) return;
      if (hideFinished) return;
      hideFinished = true;
      overlay.classList.remove('is-dev-overlay-open');
      clearMotionTimer();
      if (embedded) {
        motionTimer = scope.timeout(() => {
          if (generation !== motionGeneration || wantVisible) return;
          showOverlay();
        }, EMBEDDED_RESTORE_MS);
        return;
      }
      setNativeHidden(true);
    };

    const hideOverlayAnimated = () => {
      if (!wantVisible && overlay.hasAttribute('hidden')) return;
      wantVisible = false;
      hideFinished = false;
      const generation = ++motionGeneration;
      clearMotionTimer();
      overlay.classList.remove('is-dev-overlay-open');

      if (overlay.hasAttribute('hidden')) {
        finishHide(generation);
        return;
      }

      motionTimer = scope.timeout(() => finishHide(generation), MOTION_MS + 50);
    };

    if (nativeHidden?.get && nativeHidden?.set) {
      Object.defineProperty(overlay, 'hidden', {
        configurable: true,
        enumerable: true,
        get() {
          return !wantVisible;
        },
        set(value: boolean) {
          if (value) hideOverlayAnimated();
          else showOverlay();
        },
      });
    }

    if (wantVisible) {
      overlay.classList.add('is-dev-overlay-open');
    }

    const hideOverlay = () => {
      overlay.hidden = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
        detail: { panel: overlay },
      }));
    };

    setMinimized(embedded ? false : panelWindow.readMinimized(defaultMinimized), false);

    const isPortrait = overlay.classList.contains('dev-overlay--portrait');

    if (isPortrait) {
      const STICKY_AROUND_NATURAL = 24;
      let huggedNatural = !overlay.style.height;
      let constrainRaf = 0;

      const viewportCapPx = () => {
        const em = Number.parseFloat(getComputedStyle(overlay).fontSize) || 16;
        return (overlay.ownerDocument.defaultView ?? window).innerHeight - 2 * em;
      };

      const setBodyScrollable = (scrollable: boolean) => {
        overlay.classList.toggle('is-body-scrollable', scrollable);
        if (!scrollable && body.scrollTop !== 0) body.scrollTop = 0;
      };

      const naturalHeightPx = () => {
        const frame = overlay.offsetHeight;
        const bodyBox = body.clientHeight;
        const prevFlex = body.style.flex;
        const prevMin = body.style.minHeight;
        const prevOverflowX = body.style.overflowX;
        const hadScrollable = overlay.classList.contains('is-body-scrollable');
        const scrollTop = body.scrollTop;
        overlay.classList.remove('is-body-scrollable');
        body.style.overflowX = 'auto';
        body.style.flex = '0 0 auto';
        body.style.minHeight = 'auto';
        const bodyHug = body.offsetHeight;
        body.style.flex = prevFlex;
        body.style.minHeight = prevMin;
        body.style.overflowX = prevOverflowX;
        if (hadScrollable) {
          overlay.classList.add('is-body-scrollable');
          body.scrollTop = scrollTop;
        }
        return frame - bodyBox + bodyHug;
      };

      const constrainPortraitHeight = () => {
        if (collapse.animating) return;
        if (!wantVisible || !overlay.classList.contains('is-dev-overlay-open')) return;
        if (overlay.classList.contains('is-minimized')) {
          overlay.style.maxHeight = '';
          huggedNatural = true;
          setBodyScrollable(false);
          return;
        }
        const natural = naturalHeightPx();
        if (natural <= 0) return;
        const viewportCap = viewportCapPx();
        const cap = Math.max(0, Math.min(Math.ceil(natural), viewportCap));
        const needsScroll = natural > viewportCap;
        overlay.style.maxHeight = `${Math.round(cap)}px`;

        const inline = overlay.style.height;
        const px = Number.parseFloat(inline);
        if (!inline || !Number.isFinite(px)) {
          huggedNatural = true;
          setBodyScrollable(needsScroll);
          return;
        }
        if (px > cap) {
          overlay.style.height = '';
          huggedNatural = true;
          setBodyScrollable(needsScroll);
          return;
        }
        const inSticky = px >= cap - STICKY_AROUND_NATURAL;
        if (inSticky && !huggedNatural) {
          overlay.style.height = '';
          huggedNatural = true;
          setBodyScrollable(needsScroll);
          return;
        }
        if (!inSticky) huggedNatural = false;
        setBodyScrollable(!huggedNatural);
      };

      const scheduleConstrain = () => {
        if (constrainRaf) return;
        constrainRaf = scope.frame(() => {
          constrainRaf = 0;
          constrainPortraitHeight();
        });
      };

      portraitScheduleConstrain = scheduleConstrain;

      const contentObserver = ownObserver(new ResizeObserver(scheduleConstrain));
      const observeContent = () => {
        contentObserver.disconnect();
        for (const child of Array.from(body.children)) contentObserver.observe(child);
      };
      observeContent();
      ownObserver(new MutationObserver((records) => {
        if (records.some((r) => r.target === body && r.type === 'childList')) observeContent();
        scheduleConstrain();
      })).observe(body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });

      scheduleConstrain();

      scope.listen(body, 'input', scheduleConstrain);
    }

    let lastObservedHeight: number | null = null;
    ownObserver(new ResizeObserver((entries) => {
      const entry = entries[0];
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      const previous = lastObservedHeight;
      lastObservedHeight = height;
      if (collapse.animating || !wantVisible || !overlay.classList.contains('is-dev-overlay-open')) return;
      if (overlay.ownerDocument.defaultView === window) panelWindow.keepInWindow();
      if (overlay.classList.contains('is-minimized')) {
        if (portraitScheduleConstrain) overlay.style.maxHeight = '';
        return;
      }
      if (previous !== null && previous !== 0 && height !== 0) {
        if (height < SNAP_TO_MINIMIZE_BELOW && height < previous) {
          const pre = panelWindow.heightBeforeResize;
          const prePx = pre ? Number.parseFloat(pre) : NaN;
          if (pre && Number.isFinite(prePx) && prePx >= SNAP_TO_MINIMIZE_BELOW) {
            overlay.dataset.restoredHeight = pre;
          }
          setMinimized(true);
          return;
        }
      }
      portraitScheduleConstrain?.();
    })).observe(overlay);

    restorePosition();

    scope.listen(hideBtn, 'click', (event) => {
      event.stopPropagation();
      hideOverlay();
    });

    if (!embedded) {
      let openTrigger: HTMLElement | null = null;
      scope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent<{ panel?: HTMLElement }>) => {
        if (event.detail?.panel !== overlay) return;
        const trigger = openTrigger;
        openTrigger = null;
        const active = overlay.ownerDocument.activeElement;
        if (!trigger?.isConnected || (active && active !== overlay.ownerDocument.body && !overlay.contains(active))) return;
        trigger.focus({ preventScroll: true });
      }) as EventListener);

      scope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent<{ trigger?: HTMLElement; panel?: HTMLElement; clientX?: number; clientY?: number }>) => {
        const { trigger, panel, clientX, clientY } = event.detail ?? {};
        if (panel !== overlay || !(trigger instanceof HTMLElement)) return;
        openTrigger = trigger;
        if (overlay.classList.contains('is-minimized')) setMinimized(false, false);
        const place = () => {
          const w = overlay.offsetWidth;
          const h = overlay.offsetHeight;
          if (w <= 0 || h <= 0) return;
          placeBesideTrigger(trigger, clientX, clientY);
        };
        scope.frame(() => scope.frame(place));
      }) as EventListener);

      scope.listen(window, 'vcd:dev-edit-open-at', ((event: CustomEvent<{ panel?: HTMLElement; clientX?: number; clientY?: number }>) => {
        const { panel, clientX, clientY } = event.detail ?? {};
        if (panel !== overlay || typeof clientX !== 'number' || typeof clientY !== 'number') return;
        if (overlay.classList.contains('is-minimized')) setMinimized(false, false);
        const place = () => {
          const w = overlay.offsetWidth;
          const h = overlay.offsetHeight;
          if (w <= 0 || h <= 0) return;
          applyPosition(clientX - w / 2, clientY - h / 2, true);
        };
        scope.frame(() => scope.frame(place));
      }) as EventListener);
    }

    scope.listen(minimizeBtn, 'click', (event) => {
      event.stopPropagation();
      setMinimized(!overlay.classList.contains('is-minimized'));
    });

    scope.listen(overlay, 'transitionend', (event) => {
      if (event.target !== overlay) return;
      if (event.propertyName !== 'opacity') return;
      if (wantVisible) return;
      finishHide(motionGeneration);
    });

    if (!embedded) {
      scope.listen(overlay, 'pointerdown', () => {
        raiseOverlay(overlay);
      });
    }
    const onViewportResize = (event?: Event) => {
      if (event?.currentTarget === window && overlay.ownerDocument.defaultView !== window) return;
      portraitScheduleConstrain?.();
      panelWindow.onViewportResize();
    };
    let viewportWindow: Window = window;
    const onChromeMoved = () => {
      if (viewportWindow === (overlay.ownerDocument.defaultView ?? window)) return;
      if (viewportWindow !== window) viewportWindow.removeEventListener('resize', onViewportResize);
      viewportWindow = overlay.ownerDocument.defaultView ?? window;
      if (viewportWindow !== window) viewportWindow.addEventListener('resize', onViewportResize);
      portraitScheduleConstrain?.();
      if (viewportWindow === window) onViewportResize();
      if (viewportWindow === window && !embedded && !panelWindow.hasPreferredPosition && !overlay.hidden) {
        const rect = overlay.getBoundingClientRect();
        applyPosition(rect.left, rect.top, false);
      }
    };
    scope.listen(window, 'resize', onViewportResize);
    if (import.meta.env.DEV) scope.listen(window, 'vcd:canvas-chrome-moved', onChromeMoved);
    scope.add(() => { if (viewportWindow !== window) viewportWindow.removeEventListener('resize', onViewportResize); });
    if (overlay.ownerDocument.defaultView !== window) onChromeMoved();
  };

  document.querySelectorAll<HTMLElement>('[data-dev-overlay]').forEach(initDevOverlay);
    return () => scope.destroy();
});

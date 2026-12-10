import { onPageLoad, createPageScope } from '../lib/pageLifecycle';
import { createDevPanelCollapse } from '../lib/devPanelCollapse';
import { SHEET_MOTION_MS, SHEET_QUERY, bindKeyboardInset, bindSheetSwipe, isSheet, scrollDeltaAboveSheet } from '../lib/devPanelSheet';

export const mountDevPanels = () => onPageLoad(() => {
    const scope = createPageScope();
    const ownObserver = <T extends { disconnect(): void }>(observer: T): T => {
      scope.add(() => observer.disconnect());
      return observer;
    };

  const MOTION_MS = 180;
  const EMBEDDED_RESTORE_MS = 1000;
  let overlayStackZ = 60;

  const sheetStack: HTMLElement[] = [];
  const sheetFor = (overlay: HTMLElement) => isSheet(overlay.ownerDocument.defaultView ?? window);
  const syncSheetStack = () => {
    const top = sheetStack.at(-1);
    sheetStack.forEach((sheet) => {
      const displaced = sheet !== top;
      sheet.classList.toggle('is-sheet-displaced', displaced);
      sheet.inert = displaced;
    });
    document.documentElement.style.setProperty('--dev-sheet-space', top ? `${top.offsetHeight}px` : '0px');
    document.documentElement.classList.toggle('is-dev-sheet-open', Boolean(top));
  };
  const leaveSheetStack = (overlay: HTMLElement) => {
    const index = sheetStack.indexOf(overlay);
    if (index >= 0) sheetStack.splice(index, 1);
    overlay.classList.remove('is-sheet-displaced');
    overlay.inert = false;
    syncSheetStack();
  };
  bindKeyboardInset(scope);
  const sheetMedia = window.matchMedia(SHEET_QUERY);
  scope.listen(sheetMedia, 'change', () => {
    sheetStack.splice(0).forEach((sheet) => {
      sheet.classList.remove('is-sheet-displaced');
      sheet.inert = false;
    });
    if (sheetMedia.matches) {
      sheetStack.push(...[...document.querySelectorAll<HTMLElement>('[data-dev-overlay]:not([data-embedded])')]
        .filter((sheet) => !sheet.hidden && sheetFor(sheet))
        .sort((a, b) => (Number.parseInt(a.style.zIndex, 10) || 0) - (Number.parseInt(b.style.zIndex, 10) || 0)));
    }
    syncSheetStack();
  });
  scope.add(() => {
    document.documentElement.style.removeProperty('--dev-sheet-space');
    document.documentElement.classList.remove('is-dev-sheet-open');
  });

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
    const sheetNow = () => sheetFor(overlay);
    const motionMs = () => (sheetNow() ? SHEET_MOTION_MS : MOTION_MS);
    const storageKeyRaw = overlay.dataset.storageKey?.trim() || 'default';
    const storageKey = `devOverlay:${storageKeyRaw}`;
    const positionStorageKey = `${storageKey}:position`;
    const minimizedStorageKey = `${storageKey}:minimized`;
    const defaultMinimized = overlay.dataset.defaultMinimized === 'true';
    const dragHandle = overlay.querySelector<HTMLElement>('[data-drag-handle]');
    const hideBtn = overlay.querySelector<HTMLButtonElement>('[data-hide-toggle]');
    const minimizeBtn = overlay.querySelector<HTMLButtonElement>('[data-minimize-toggle]');
    const body = overlay.querySelector<HTMLElement>('[data-overlay-body]');
    if (!dragHandle || !body) return;

    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

    let preferredPosition: { x: number; y: number } | null = null;

    const savePosition = (left: number, top: number) => {
      if (embedded || sheetNow()) return;
      preferredPosition = {
        x: clamp(left / (overlay.ownerDocument.defaultView ?? window).innerWidth, 0, 1),
        y: clamp(top / (overlay.ownerDocument.defaultView ?? window).innerHeight, 0, 1),
      };
      try {
        window.localStorage.setItem(positionStorageKey, JSON.stringify(preferredPosition));
      } catch {
      }
    };

    const readPosition = ():
      | { x: number; y: number }
      | { u: number; v: number }
      | { left: number; top: number }
      | null => {
      try {
        const raw = window.localStorage.getItem(positionStorageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
          x?: unknown;
          y?: unknown;
          u?: unknown;
          v?: unknown;
          left?: unknown;
          top?: unknown;
        };
        const x = Number(parsed.x);
        const y = Number(parsed.y);
        if (parsed.x != null && parsed.y != null && Number.isFinite(x) && Number.isFinite(y)) {
          return { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
        }
        const u = Number(parsed.u);
        const v = Number(parsed.v);
        if (parsed.u != null && parsed.v != null && Number.isFinite(u) && Number.isFinite(v)) {
          return { u: clamp(u, 0, 1), v: clamp(v, 0, 1) };
        }
        const left = Number(parsed.left);
        const top = Number(parsed.top);
        if (parsed.left == null || parsed.top == null || !Number.isFinite(left) || !Number.isFinite(top)) return null;
        return { left, top };
      } catch {
        return null;
      }
    };

    const writeLocalFromViewport = (viewportLeft: number, viewportTop: number) => {
      if (sheetNow()) return;
      overlay.style.translate = 'none';
      overlay.style.right = 'auto';
      overlay.style.bottom = 'auto';
      overlay.style.left = '0px';
      overlay.style.top = '0px';
      const origin = overlay.getBoundingClientRect();
      overlay.style.left = `${viewportLeft - origin.left}px`;
      overlay.style.top = `${viewportTop - origin.top}px`;
    };

    const applyPosition = (left: number, top: number, persist: boolean) => {
      if (sheetNow()) return;
      const maxLeft = Math.max(0, (overlay.ownerDocument.defaultView ?? window).innerWidth - overlay.offsetWidth);
      const maxTop = Math.max(0, (overlay.ownerDocument.defaultView ?? window).innerHeight - overlay.offsetHeight);
      const nextLeft = clamp(left, 0, maxLeft);
      const nextTop = clamp(top, 0, maxTop);
      writeLocalFromViewport(nextLeft, nextTop);
      if (persist) savePosition(nextLeft, nextTop);
    };

    const applyPreferredPosition = () => {
      if (embedded || !preferredPosition || !overlay.offsetWidth || !overlay.offsetHeight) return;
      applyPosition(preferredPosition.x * (overlay.ownerDocument.defaultView ?? window).innerWidth, preferredPosition.y * (overlay.ownerDocument.defaultView ?? window).innerHeight, false);
    };

    const storedPosition = readPosition();
    if (storedPosition && 'x' in storedPosition) preferredPosition = storedPosition;
    let legacyCenter = storedPosition && 'u' in storedPosition ? storedPosition : null;
    let legacyPosition = storedPosition && 'left' in storedPosition ? storedPosition : null;
    const restorePosition = () => {
      if (!overlay.offsetWidth || !overlay.offsetHeight) return;
      if (legacyCenter) {
        applyPosition(
          legacyCenter.u * (overlay.ownerDocument.defaultView ?? window).innerWidth - overlay.offsetWidth / 2,
          legacyCenter.v * (overlay.ownerDocument.defaultView ?? window).innerHeight - overlay.offsetHeight / 2,
          true,
        );
        legacyCenter = null;
      } else if (legacyPosition) {
        applyPosition(legacyPosition.left, legacyPosition.top, true);
        legacyPosition = null;
      } else {
        applyPreferredPosition();
      }
    };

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

    const SNAP_TO_MINIMIZE_BELOW = 72;
    let portraitScheduleConstrain: (() => void) | null = null;
    let heightBeforeResizeGesture: string | null = null;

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
      if (embedded) return;
      try {
        window.localStorage.setItem(minimizedStorageKey, minimized ? 'true' : 'false');
      } catch {
      }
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
          if (sheetStack.at(-1) === overlay) syncSheetStack();
          portraitScheduleConstrain?.();
        });
      });
    };

    const showOverlay = () => {
      raiseOverlay(overlay);
      if (sheetNow() && !embedded) {
        const index = sheetStack.indexOf(overlay);
        if (index >= 0) sheetStack.splice(index, 1);
        sheetStack.push(overlay);
        syncSheetStack();
      }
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
      leaveSheetStack(overlay);
      const generation = ++motionGeneration;
      clearMotionTimer();
      overlay.classList.remove('is-dev-overlay-open');

      if (overlay.hasAttribute('hidden')) {
        finishHide(generation);
        return;
      }

      motionTimer = scope.timeout(() => finishHide(generation), motionMs() + 50);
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

    const readMinimized = () => {
      try {
        const raw = window.localStorage.getItem(minimizedStorageKey);
        if (raw === 'true') return true;
        if (raw === 'false') return false;
      } catch {
      }
      return defaultMinimized;
    };

    setMinimized(embedded || sheetNow() ? false : readMinimized(), false);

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
        if (collapse.animating || sheetNow()) return;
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
      if (sheetNow()) {
        if (sheetStack.at(-1) === overlay) syncSheetStack();
        return;
      }
      if (!embedded && overlay.ownerDocument.defaultView === window && !overlay.classList.contains('is-dragging') && !overlay.classList.contains('is-resizing')) {
        if (legacyCenter || legacyPosition) restorePosition();
        else {
          const rect = overlay.getBoundingClientRect();
          applyPosition(rect.left, rect.top, false);
        }
      }
      if (overlay.classList.contains('is-minimized')) {
        if (portraitScheduleConstrain) overlay.style.maxHeight = '';
        return;
      }
      if (previous !== null && previous !== 0 && height !== 0) {
        if (height < SNAP_TO_MINIMIZE_BELOW && height < previous) {
          const pre = heightBeforeResizeGesture;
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

    let dragPointerId: number | null = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragRaf = 0;
    let pendingDx = 0;
    let pendingDy = 0;

    const scheduleDragTranslate = (dx: number, dy: number) => {
      pendingDx = dx;
      pendingDy = dy;
      if (dragRaf) return;
      dragRaf = scope.frame(() => {
        dragRaf = 0;
        overlay.style.translate = `${pendingDx}px ${pendingDy}px`;
      });
    };

    const endDrag = (event: PointerEvent) => {
      if (dragPointerId !== event.pointerId) return;
      dragPointerId = null;
      if (dragRaf) {
        cancelAnimationFrame(dragRaf);
        dragRaf = 0;
        overlay.style.translate = `${pendingDx}px ${pendingDy}px`;
      }
      const visual = overlay.getBoundingClientRect();
      writeLocalFromViewport(visual.left, visual.top);
      overlay.classList.remove('is-dragging');
      savePosition(visual.left, visual.top);
      if (dragHandle.hasPointerCapture(event.pointerId)) {
        dragHandle.releasePointerCapture(event.pointerId);
      }
    };

    if (!embedded) {
      scope.listen(dragHandle, 'pointerdown', (event) => {
        if (event.button !== 0 || sheetNow()) return;
        if (overlay.classList.contains('is-resizing')) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest('[data-drag-ignore]')) return;
        event.preventDefault();

        dragPointerId = event.pointerId;
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        pendingDx = 0;
        pendingDy = 0;

        overlay.classList.add('is-dragging');
        dragHandle.setPointerCapture(event.pointerId);
      });

      scope.listen(dragHandle, 'pointermove', (event) => {
        if (dragPointerId !== event.pointerId) return;
        scheduleDragTranslate(event.clientX - dragStartX, event.clientY - dragStartY);
      });

      scope.listen(dragHandle, 'pointerup', endDrag);
      scope.listen(dragHandle, 'pointercancel', endDrag);
    }

    const resizeLayer = overlay.querySelector<HTMLElement>('[data-resize-handles]');
    if (resizeLayer) {
      const usedPx = (value: string, fallback: number) => {
        if (!value || value === 'none' || value === 'auto') return fallback;
        const px = Number.parseFloat(value);
        return Number.isFinite(px) ? px : fallback;
      };

      let resizePointerId: number | null = null;
      let resizeHandle: HTMLElement | null = null;
      let resizeRaf = 0;
      let pendingResizeX = 0;
      let pendingResizeY = 0;
      let resizeOriginLeft = 0;
      let resizeOriginTop = 0;
      let resizeStartX = 0;
      let resizeStartY = 0;
      let resizeStartLeft = 0;
      let resizeStartTop = 0;
      let resizeStartWidth = 0;
      let resizeStartHeight = 0;
      let resizeMoveN = false;
      let resizeMoveS = false;
      let resizeMoveE = false;
      let resizeMoveW = false;
      let resizeMinWidth = 0;
      let resizeMaxWidth = 0;
      let resizeMinHeight = 0;
      let resizeMaxHeight = 0;

      const writeResizeRect = (left: number, top: number, width: number, height: number) => {
        if (!embedded) {
          overlay.style.left = `${left - resizeOriginLeft}px`;
          overlay.style.top = `${top - resizeOriginTop}px`;
          overlay.style.right = 'auto';
          overlay.style.bottom = 'auto';
        }
        if (!isPortrait) overlay.style.width = `${width}px`;
        overlay.style.height = `${height}px`;
      };

      const applyResizeFrame = (clientX: number, clientY: number) => {
        const dx = clientX - resizeStartX;
        const dy = clientY - resizeStartY;
        const startRight = resizeStartLeft + resizeStartWidth;
        const startBottom = resizeStartTop + resizeStartHeight;
        const vw = (overlay.ownerDocument.defaultView ?? window).innerWidth;
        const vh = (overlay.ownerDocument.defaultView ?? window).innerHeight;

        let width = resizeStartWidth;
        let height = resizeStartHeight;
        if (resizeMoveE) width = resizeStartWidth + dx;
        if (resizeMoveW) width = resizeStartWidth - dx;
        if (resizeMoveS) height = resizeStartHeight + dy;
        if (resizeMoveN) height = resizeStartHeight - dy;

        width = clamp(width, resizeMinWidth, resizeMaxWidth);
        height = clamp(height, resizeMinHeight, resizeMaxHeight);

        let left = resizeMoveW ? startRight - width : resizeStartLeft;
        let top = resizeMoveN ? startBottom - height : resizeStartTop;

        if (!embedded) {
          if (resizeMoveW && left < 0) {
            left = 0;
            width = startRight - left;
            width = clamp(width, resizeMinWidth, resizeMaxWidth);
            left = startRight - width;
            if (left < 0) left = 0;
          }
          if (resizeMoveE && left + width > vw) {
            width = Math.max(0, vw - left);
          }
          if (resizeMoveN && top < 0) {
            top = 0;
            height = startBottom - top;
            height = clamp(height, resizeMinHeight, resizeMaxHeight);
            top = startBottom - height;
            if (top < 0) top = 0;
          }
          if (resizeMoveS && top + height > vh) {
            height = Math.max(0, vh - top);
          }
        }

        writeResizeRect(left, top, width, height);
      };

      const scheduleResize = (clientX: number, clientY: number) => {
        pendingResizeX = clientX;
        pendingResizeY = clientY;
        if (resizeRaf) return;
        resizeRaf = scope.frame(() => {
          resizeRaf = 0;
          applyResizeFrame(pendingResizeX, pendingResizeY);
        });
      };

      scope.listen(resizeLayer, 'pointerdown', (event) => {
        if (event.button !== 0 || sheetNow()) return;
        if (overlay.classList.contains('is-minimized')) return;
        if (overlay.classList.contains('is-dragging')) return;
        const handle = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-resize]');
        if (!handle || !resizeLayer.contains(handle)) return;
        event.preventDefault();

        const dir = handle.dataset.resize ?? '';
        resizeMoveN = dir === 'n' || dir === 'ne' || dir === 'nw';
        resizeMoveS = dir === 's' || dir === 'se' || dir === 'sw';
        resizeMoveE = !isPortrait && (dir === 'e' || dir === 'ne' || dir === 'se');
        resizeMoveW = !isPortrait && (dir === 'w' || dir === 'nw' || dir === 'sw');

        const visual = overlay.getBoundingClientRect();
        heightBeforeResizeGesture = overlay.style.height || `${visual.height}px`;
        if (!embedded) {
          writeLocalFromViewport(visual.left, visual.top);
          if (!isPortrait) overlay.style.width = `${visual.width}px`;
          overlay.style.height = `${visual.height}px`;
          resizeOriginLeft = visual.left - Number.parseFloat(overlay.style.left);
          resizeOriginTop = visual.top - Number.parseFloat(overlay.style.top);
        } else {
          if (!isPortrait) overlay.style.width = `${visual.width}px`;
          overlay.style.height = `${visual.height}px`;
          resizeOriginLeft = 0;
          resizeOriginTop = 0;
        }

        const cs = getComputedStyle(overlay);
        const vw = (overlay.ownerDocument.defaultView ?? window).innerWidth;
        const vh = (overlay.ownerDocument.defaultView ?? window).innerHeight;
        resizeMinWidth = usedPx(cs.minWidth, 0);
        resizeMaxWidth = embedded ? usedPx(cs.maxWidth, Number.POSITIVE_INFINITY) : Math.min(usedPx(cs.maxWidth, vw), vw);
        resizeMinHeight = usedPx(cs.minHeight, 0);
        resizeMaxHeight = embedded
          ? usedPx(cs.maxHeight, Number.POSITIVE_INFINITY)
          : Math.min(usedPx(cs.maxHeight, vh), vh);
        if (resizeMaxWidth < resizeMinWidth) resizeMaxWidth = resizeMinWidth;
        if (resizeMaxHeight < resizeMinHeight) resizeMaxHeight = resizeMinHeight;

        resizePointerId = event.pointerId;
        resizeHandle = handle;
        resizeStartX = event.clientX;
        resizeStartY = event.clientY;
        resizeStartLeft = visual.left;
        resizeStartTop = visual.top;
        resizeStartWidth = visual.width;
        resizeStartHeight = visual.height;
        pendingResizeX = event.clientX;
        pendingResizeY = event.clientY;

        overlay.classList.add('is-resizing');
        handle.setPointerCapture(event.pointerId);
      });

      scope.listen(resizeLayer, 'pointermove', (event) => {
        if (resizePointerId !== event.pointerId) return;
        scheduleResize(event.clientX, event.clientY);
      });

      const endResize = (event: PointerEvent) => {
        if (resizePointerId !== event.pointerId) return;
        resizePointerId = null;
        if (resizeRaf) {
          cancelAnimationFrame(resizeRaf);
          resizeRaf = 0;
          applyResizeFrame(pendingResizeX, pendingResizeY);
        }
        const visual = overlay.getBoundingClientRect();
        savePosition(visual.left, visual.top);
        overlay.classList.remove('is-resizing');
        if (
          !overlay.classList.contains('is-minimized') &&
          visual.height >= SNAP_TO_MINIMIZE_BELOW
        ) {
          heightBeforeResizeGesture = null;
        }
        if (resizeHandle?.hasPointerCapture(event.pointerId)) {
          resizeHandle.releasePointerCapture(event.pointerId);
        }
        resizeHandle = null;
      };

      scope.listen(resizeLayer, 'pointerup', endResize);
      scope.listen(resizeLayer, 'pointercancel', endResize);
    }

    scope.listen(hideBtn, 'click', (event) => {
      event.stopPropagation();
      hideOverlay();
    });
    if (!embedded) bindSheetSwipe(scope, overlay, dragHandle, sheetNow, hideOverlay);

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
        scope.frame(() => scope.frame(() => {
          if (!sheetNow()) return;
          const target = trigger.closest<HTMLElement>('[data-dev-image-target], .dev-grid-edit-target, .dev-carousel-edit-target, .project-grid__item, [data-site-stage], .project-block') ?? trigger;
          const viewport = window.visualViewport;
          const sheetTop = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - overlay.offsetHeight;
          const delta = scrollDeltaAboveSheet(target.getBoundingClientRect(), sheetTop, 8);
          if (delta) window.scrollBy({ top: delta, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }));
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
      if (!embedded) applyPreferredPosition();
    };
    let viewportWindow: Window = window;
    const onChromeMoved = () => {
      if (viewportWindow === (overlay.ownerDocument.defaultView ?? window)) return;
      if (viewportWindow !== window) viewportWindow.removeEventListener('resize', onViewportResize);
      viewportWindow = overlay.ownerDocument.defaultView ?? window;
      if (viewportWindow !== window) viewportWindow.addEventListener('resize', onViewportResize);
      portraitScheduleConstrain?.();
      if (viewportWindow === window) onViewportResize();
      if (viewportWindow === window && !embedded && !preferredPosition && !overlay.hidden) {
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

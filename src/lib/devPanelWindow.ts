interface PanelWindowOptions {
  storageKey?: string;
  embedded?: boolean;
  docked?: () => boolean;
}

type StoredPosition = { x: number; y: number } | { u: number; v: number } | { left: number; top: number };

export const SNAP_TO_MINIMIZE_BELOW = 72;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function createDevPanelWindow(panel: HTMLElement, options: PanelWindowOptions = {}) {
  const { storageKey, embedded = false } = options;
  const positionKey = storageKey && `${storageKey}:position`;
  const minimizedKey = storageKey && `${storageKey}:minimized`;
  const docked = () => options.docked?.() ?? false;
  const view = () => panel.ownerDocument.defaultView ?? window;
  const dragHandle = panel.querySelector<HTMLElement>('[data-drag-handle]');
  const resizeLayer = panel.querySelector<HTMLElement>('[data-resize-handles]');
  const portrait = panel.classList.contains('dev-overlay--portrait');
  const cleanups: Array<() => void> = [];
  const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, listener: (event: HTMLElementEventMap[K]) => void) => {
    target.addEventListener(type, listener);
    cleanups.push(() => target.removeEventListener(type, listener));
  };
  const frames = new Set<number>();
  const frame = (callback: () => void) => {
    const id = requestAnimationFrame(() => { frames.delete(id); callback(); });
    frames.add(id);
    return id;
  };
  const cancelFrame = (id: number) => { cancelAnimationFrame(id); frames.delete(id); };

  let preferredPosition: { x: number; y: number } | null = null;
  let heightBeforeResize: string | null = null;

  const savePosition = (left: number, top: number) => {
    if (embedded || !positionKey || docked()) return;
    preferredPosition = {
      x: clamp(left / view().innerWidth, 0, 1),
      y: clamp(top / view().innerHeight, 0, 1),
    };
    try {
      window.localStorage.setItem(positionKey, JSON.stringify(preferredPosition));
    } catch {
    }
  };

  const readPosition = (): StoredPosition | null => {
    if (!positionKey) return null;
    try {
      const raw = window.localStorage.getItem(positionKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown; u?: unknown; v?: unknown; left?: unknown; top?: unknown };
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
    if (docked()) return;
    panel.style.translate = 'none';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    panel.style.left = '0px';
    panel.style.top = '0px';
    const origin = panel.getBoundingClientRect();
    panel.style.left = `${viewportLeft - origin.left}px`;
    panel.style.top = `${viewportTop - origin.top}px`;
  };

  const clearPosition = () => {
    for (const property of ['translate', 'left', 'top', 'right', 'bottom']) panel.style.removeProperty(property);
  };

  const applyPosition = (left: number, top: number, persist: boolean) => {
    if (docked()) return;
    const maxLeft = Math.max(0, view().innerWidth - panel.offsetWidth);
    const maxTop = Math.max(0, view().innerHeight - panel.offsetHeight);
    const nextLeft = clamp(left, 0, maxLeft);
    const nextTop = clamp(top, 0, maxTop);
    writeLocalFromViewport(nextLeft, nextTop);
    if (persist) savePosition(nextLeft, nextTop);
  };

  const applyPreferredPosition = () => {
    if (embedded || !preferredPosition || !panel.offsetWidth || !panel.offsetHeight) return;
    applyPosition(preferredPosition.x * view().innerWidth, preferredPosition.y * view().innerHeight, false);
  };

  const storedPosition = readPosition();
  if (storedPosition && 'x' in storedPosition) preferredPosition = storedPosition;
  let legacyCenter = storedPosition && 'u' in storedPosition ? storedPosition : null;
  let legacyPosition = storedPosition && 'left' in storedPosition ? storedPosition : null;

  const restorePosition = () => {
    if (!panel.offsetWidth || !panel.offsetHeight || docked()) return;
    if (legacyCenter) {
      applyPosition(legacyCenter.u * view().innerWidth - panel.offsetWidth / 2, legacyCenter.v * view().innerHeight - panel.offsetHeight / 2, true);
      legacyCenter = null;
    } else if (legacyPosition) {
      applyPosition(legacyPosition.left, legacyPosition.top, true);
      legacyPosition = null;
    } else {
      applyPreferredPosition();
    }
  };

  const keepInWindow = () => {
    if (embedded || docked() || panel.classList.contains('is-dragging') || panel.classList.contains('is-resizing')) return;
    if (legacyCenter || legacyPosition) restorePosition();
    else {
      const rect = panel.getBoundingClientRect();
      applyPosition(rect.left, rect.top, false);
    }
  };

  const onViewportResize = () => {
    if (docked()) clearPosition();
    else if (!embedded) applyPreferredPosition();
  };

  const readMinimized = (fallback: boolean) => {
    if (!minimizedKey) return fallback;
    try {
      const raw = window.localStorage.getItem(minimizedKey);
      if (raw === 'true') return true;
      if (raw === 'false') return false;
    } catch {
    }
    return fallback;
  };

  const saveMinimized = (minimized: boolean) => {
    if (embedded || !minimizedKey) return;
    try {
      window.localStorage.setItem(minimizedKey, minimized ? 'true' : 'false');
    } catch {
    }
  };

  if (dragHandle && !embedded) {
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
      dragRaf = frame(() => {
        dragRaf = 0;
        if (!docked()) panel.style.translate = `${pendingDx}px ${pendingDy}px`;
      });
    };

    const endDrag = (event: PointerEvent) => {
      if (dragPointerId !== event.pointerId) return;
      dragPointerId = null;
      if (dragRaf) {
        cancelFrame(dragRaf);
        dragRaf = 0;
        if (!docked()) panel.style.translate = `${pendingDx}px ${pendingDy}px`;
      }
      if (docked()) {
        panel.classList.remove('is-dragging');
        clearPosition();
      } else {
        const visual = panel.getBoundingClientRect();
        writeLocalFromViewport(visual.left, visual.top);
        panel.classList.remove('is-dragging');
        savePosition(visual.left, visual.top);
      }
      if (dragHandle.hasPointerCapture(event.pointerId)) dragHandle.releasePointerCapture(event.pointerId);
    };

    listen(dragHandle, 'pointerdown', (event) => {
      if (event.button !== 0 || docked()) return;
      if (panel.classList.contains('is-resizing')) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-drag-ignore]')) return;
      event.preventDefault();
      dragPointerId = event.pointerId;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      pendingDx = 0;
      pendingDy = 0;
      panel.classList.add('is-dragging');
      dragHandle.setPointerCapture(event.pointerId);
    });
    listen(dragHandle, 'pointermove', (event) => {
      if (dragPointerId !== event.pointerId || docked()) return;
      scheduleDragTranslate(event.clientX - dragStartX, event.clientY - dragStartY);
    });
    listen(dragHandle, 'pointerup', endDrag);
    listen(dragHandle, 'pointercancel', endDrag);
  }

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
      if (!embedded && !docked()) {
        panel.style.left = `${left - resizeOriginLeft}px`;
        panel.style.top = `${top - resizeOriginTop}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
      }
      if (!portrait) panel.style.width = `${width}px`;
      panel.style.height = `${height}px`;
    };

    const applyResizeFrame = (clientX: number, clientY: number) => {
      const dx = clientX - resizeStartX;
      const dy = clientY - resizeStartY;
      const startRight = resizeStartLeft + resizeStartWidth;
      const startBottom = resizeStartTop + resizeStartHeight;
      const vw = view().innerWidth;
      const vh = view().innerHeight;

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
          width = clamp(startRight - left, resizeMinWidth, resizeMaxWidth);
          left = Math.max(0, startRight - width);
        }
        if (resizeMoveE && left + width > vw) width = Math.max(0, vw - left);
        if (resizeMoveN && top < 0) {
          top = 0;
          height = clamp(startBottom - top, resizeMinHeight, resizeMaxHeight);
          top = Math.max(0, startBottom - height);
        }
        if (resizeMoveS && top + height > vh) height = Math.max(0, vh - top);
      }

      writeResizeRect(left, top, width, height);
    };

    const scheduleResize = (clientX: number, clientY: number) => {
      pendingResizeX = clientX;
      pendingResizeY = clientY;
      if (resizeRaf) return;
      resizeRaf = frame(() => {
        resizeRaf = 0;
        applyResizeFrame(pendingResizeX, pendingResizeY);
      });
    };

    listen(resizeLayer, 'pointerdown', (event) => {
      if (event.button !== 0) return;
      if (docked() || panel.classList.contains('is-minimized') || panel.classList.contains('is-dragging')) return;
      const handle = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-resize]');
      if (!handle || !resizeLayer.contains(handle)) return;
      event.preventDefault();

      const dir = handle.dataset.resize ?? '';
      resizeMoveN = dir === 'n' || dir === 'ne' || dir === 'nw';
      resizeMoveS = dir === 's' || dir === 'se' || dir === 'sw';
      resizeMoveE = !portrait && (dir === 'e' || dir === 'ne' || dir === 'se');
      resizeMoveW = !portrait && (dir === 'w' || dir === 'nw' || dir === 'sw');

      const visual = panel.getBoundingClientRect();
      heightBeforeResize = panel.style.height || `${visual.height}px`;
      if (!embedded) writeLocalFromViewport(visual.left, visual.top);
      if (!portrait) panel.style.width = `${visual.width}px`;
      panel.style.height = `${visual.height}px`;
      if (!embedded) {
        resizeOriginLeft = visual.left - Number.parseFloat(panel.style.left);
        resizeOriginTop = visual.top - Number.parseFloat(panel.style.top);
      } else {
        resizeOriginLeft = 0;
        resizeOriginTop = 0;
      }

      const cs = getComputedStyle(panel);
      const vw = view().innerWidth;
      const vh = view().innerHeight;
      resizeMinWidth = usedPx(cs.minWidth, 0);
      resizeMaxWidth = embedded ? usedPx(cs.maxWidth, Number.POSITIVE_INFINITY) : Math.min(usedPx(cs.maxWidth, vw), vw);
      resizeMinHeight = usedPx(cs.minHeight, 0);
      resizeMaxHeight = embedded ? usedPx(cs.maxHeight, Number.POSITIVE_INFINITY) : Math.min(usedPx(cs.maxHeight, vh), vh);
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

      panel.classList.add('is-resizing');
      handle.setPointerCapture(event.pointerId);
    });

    listen(resizeLayer, 'pointermove', (event) => {
      if (resizePointerId !== event.pointerId) return;
      scheduleResize(event.clientX, event.clientY);
    });

    const endResize = (event: PointerEvent) => {
      if (resizePointerId !== event.pointerId) return;
      resizePointerId = null;
      if (resizeRaf) {
        cancelFrame(resizeRaf);
        resizeRaf = 0;
        applyResizeFrame(pendingResizeX, pendingResizeY);
      }
      const visual = panel.getBoundingClientRect();
      savePosition(visual.left, visual.top);
      panel.classList.remove('is-resizing');
      if (!panel.classList.contains('is-minimized') && visual.height >= SNAP_TO_MINIMIZE_BELOW) heightBeforeResize = null;
      if (resizeHandle?.hasPointerCapture(event.pointerId)) resizeHandle.releasePointerCapture(event.pointerId);
      resizeHandle = null;
    };

    listen(resizeLayer, 'pointerup', endResize);
    listen(resizeLayer, 'pointercancel', endResize);
  }

  return {
    applyPosition,
    restorePosition,
    keepInWindow,
    onViewportResize,
    writeLocalFromViewport,
    savePosition,
    readMinimized,
    saveMinimized,
    get hasPreferredPosition() { return preferredPosition !== null; },
    get heightBeforeResize() { return heightBeforeResize; },
    destroy() {
      cleanups.splice(0).forEach((cleanup) => cleanup());
      frames.forEach((id) => cancelAnimationFrame(id));
      frames.clear();
    },
  };
}

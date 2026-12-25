export interface FormatBarPositioner {
  formatBar: HTMLElement;
  addInlineSidenoteButton: HTMLButtonElement | null | undefined;
  gap: number;
  isLinkPanelOpen: () => boolean;
  focusEdge: () => 'start' | 'end';
  findBlockState: (node: Node | null) => { state: { element: HTMLElement } } | null;
  getFormatEndpointLineRect: (range: Range, focusEdge: 'start' | 'end', owner: HTMLElement) => DOMRect;
  isFormatBarTarget: (node: Node | null) => boolean;
  restoreFormatRange: () => void;
  hideFormatBar: () => void;
  inlineSidenoteBlockForRange: (range: Range | null) => unknown;
  measureLinkPanelHeight: () => number;
  syncFormatSelectionOverlay: () => void;
}

export const createFormatBarPositioner = ({
  formatBar, addInlineSidenoteButton, gap, isLinkPanelOpen, focusEdge, findBlockState,
  getFormatEndpointLineRect, isFormatBarTarget, restoreFormatRange, hideFormatBar, inlineSidenoteBlockForRange,
  measureLinkPanelHeight, syncFormatSelectionOverlay,
}: FormatBarPositioner) => (range: Range, revealCaret = false) => {
  const mobile = window.matchMedia('(max-width: 40em)').matches;
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? window.innerWidth;
  const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
  const pad = 8;
  const owner = findBlockState(range.commonAncestorContainer)?.state.element ?? null;
  const endpointLineRect = owner
    ? getFormatEndpointLineRect(range, focusEdge(), owner)
    : null;
  const endpointLineOffscreen = Boolean(
    endpointLineRect
    && (endpointLineRect.bottom <= viewportTop || endpointLineRect.top >= viewportBottom),
  );

  if (endpointLineOffscreen && !mobile) {
    formatBar.hidden = false;
    if (isFormatBarTarget(document.activeElement)) {
      owner?.focus({ preventScroll: true });
      restoreFormatRange();
    }
    formatBar.classList.add('is-dev-text-format-offscreen');
    formatBar.inert = true;
    syncFormatSelectionOverlay();
    return;
  }

  formatBar.classList.remove('is-dev-text-format-offscreen');
  formatBar.inert = false;

  let rect = range.getBoundingClientRect();
  if (!rect.width && !rect.height) {
    const client = range.getClientRects()[0];
    if (client) rect = client;
  }
  if (!rect.width && !rect.height && !isLinkPanelOpen()) {
    const node = range.startContainer;
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) {
      hideFormatBar();
      return;
    }
    const fallback = el.getBoundingClientRect();
    rect = new DOMRect(
      rect.left || fallback.left,
      rect.top || fallback.top,
      0,
      Math.max(fallback.height, 16),
    );
  }

  formatBar.hidden = false;
  formatBar.dataset.linkOpen = isLinkPanelOpen() ? 'true' : 'false';
  if (addInlineSidenoteButton) addInlineSidenoteButton.hidden = !inlineSidenoteBlockForRange(range);

  const buttons = formatBar.querySelector<HTMLElement>('.dev-text-format__buttons');
  const surface = formatBar.querySelector<HTMLElement>('.dev-text-format__surface');
  const surfaceStyle = surface ? getComputedStyle(surface) : null;
  const padX = surfaceStyle
    ? Number.parseFloat(surfaceStyle.paddingLeft) + Number.parseFloat(surfaceStyle.paddingRight)
    : 12;
  const padY = surfaceStyle
    ? Number.parseFloat(surfaceStyle.paddingTop) + Number.parseFloat(surfaceStyle.paddingBottom)
    : 12;
  const borderX = surfaceStyle
    ? Number.parseFloat(surfaceStyle.borderLeftWidth) + Number.parseFloat(surfaceStyle.borderRightWidth)
    : 2;
  const borderY = surfaceStyle
    ? Number.parseFloat(surfaceStyle.borderTopWidth) + Number.parseFloat(surfaceStyle.borderBottomWidth)
    : 2;
  const flexGap = surfaceStyle ? Number.parseFloat(surfaceStyle.rowGap || surfaceStyle.gap) || 4 : 4;
  formatBar.style.setProperty('--dev-format-content-width', `${Math.max(0, viewportWidth - 2 * pad - padX - borderX)}px`);
  const buttonsRect = buttons?.getBoundingClientRect();
  const buttonsH = buttonsRect?.height ?? 32;
  const buttonsW = buttonsRect?.width ?? 0;
  const slotWidth = buttonsW + padX + borderX;
  if (surface) surface.style.width = `${slotWidth}px`;
  const linkPanelHeight = measureLinkPanelHeight();
  const closedHeight = buttonsH + padY + borderY;
  const openHeight = closedHeight + flexGap + linkPanelHeight;

  const slotHeight = mobile && !isLinkPanelOpen()
    ? closedHeight
    : openHeight;
  const spaceAbove = rect.top - viewportTop;
  const spaceBelow = viewportBottom - rect.bottom;
  const preferAbove = spaceAbove >= slotHeight + gap || spaceAbove >= spaceBelow;

  formatBar.dataset.placement = preferAbove ? 'above' : 'below';

  let slotTop = mobile ? viewportBottom - slotHeight - pad : preferAbove
    ? rect.top - slotHeight - gap
    : rect.bottom + gap;

  let slotLeft = mobile ? viewportLeft + pad : rect.left + rect.width / 2 - slotWidth / 2;
  slotLeft = Math.max(viewportLeft + pad, Math.min(slotLeft, viewportLeft + viewportWidth - slotWidth - pad));
  slotTop = Math.max(viewportTop + pad, Math.min(slotTop, viewportBottom - slotHeight - pad));
  formatBar.style.top = `${Math.round(slotTop)}px`;
  formatBar.style.left = `${Math.round(slotLeft)}px`;
  if (mobile) {
    document.documentElement.style.setProperty('--dev-mobile-format-space', `${Math.max(0, window.innerHeight - viewportBottom) + slotHeight + 2 * pad}px`);
    if (revealCaret && owner === document.activeElement && endpointLineRect) {
      const top = viewportTop + pad;
      const bottom = slotTop - pad;
      const delta = endpointLineRect.bottom > bottom ? endpointLineRect.bottom - bottom
        : endpointLineRect.top < top ? endpointLineRect.top - top : 0;
      if (delta && bottom - top >= endpointLineRect.height) window.scrollBy({ top: delta, behavior: 'instant' });
    }
  } else document.documentElement.style.removeProperty('--dev-mobile-format-space');
  syncFormatSelectionOverlay();
};

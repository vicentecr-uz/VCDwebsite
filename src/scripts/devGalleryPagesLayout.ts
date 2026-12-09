const GRID_GAP = 8;
const GRID_COLUMNS = 3;

export function createGalleryPagesLayout(
  panel: HTMLElement,
  root: HTMLElement,
  gridEl: HTMLElement | null,
  listEl: HTMLElement | null,
  state: { view: () => 'grid' | 'list'; hasLoadedPages: () => boolean },
) {
  let userSized = false;
  let defaultHeightApplied = false;

  const readLandscapeDefaultInnerWidth = () => {
    const styles = getComputedStyle(document.documentElement);
    const panelWidth = Number.parseFloat(styles.getPropertyValue('--dev-panel-width-landscape')) || 597;
    const panelPad = Number.parseFloat(styles.getPropertyValue('--dev-panel-pad')) || 12;
    return panelWidth - 2 * panelPad;
  };

  const viewportCapPx = () => {
    const em = Number.parseFloat(getComputedStyle(panel).fontSize) || 16;
    return {
      width: (panel.ownerDocument.defaultView ?? window).innerWidth - 2 * em,
      height: (panel.ownerDocument.defaultView ?? window).innerHeight - 2 * em,
    };
  };

  const computeThumbWidth = () => {
    const panelPad = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dev-panel-pad')) || 12;
    const innerBodyW = Math.min(readLandscapeDefaultInnerWidth(), viewportCapPx().width - 2 * panelPad);
    if (!gridEl) {
      return (innerBodyW - (GRID_COLUMNS - 1) * GRID_GAP) / GRID_COLUMNS;
    }
    const gridStyle = getComputedStyle(gridEl);
    const gridPadX = Number.parseFloat(gridStyle.paddingLeft) + Number.parseFloat(gridStyle.paddingRight);
    const available = innerBodyW - gridPadX - (GRID_COLUMNS - 1) * GRID_GAP;
    return available / GRID_COLUMNS;
  };

  const measureOverlayHug = (): { width: number; height: number; content: number } | null => {
    if (panel.hidden) return null;
    const prevWidth = panel.style.width;
    const prevHeight = panel.style.height;
    const prevMaxWidth = panel.style.maxWidth;
    const prevMaxHeight = panel.style.maxHeight;
    panel.style.width = '';
    panel.style.height = '';
    panel.style.maxWidth = '';
    panel.style.maxHeight = '';
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const content = (state.view() === 'grid' ? gridEl : listEl)?.offsetHeight ?? 0;
    panel.style.width = prevWidth;
    panel.style.height = prevHeight;
    panel.style.maxWidth = prevMaxWidth;
    panel.style.maxHeight = prevMaxHeight;
    if (!width || !height) return null;
    return { width, height, content };
  };

  const applyLayoutCaps = () => {
    if (panel.hidden) return;
    if (panel.classList.contains('is-minimized')) return;
    if (panel.classList.contains('is-dev-overlay-morphing')) return;
    root.style.setProperty('--dev-gallery-thumb-w', `${computeThumbWidth()}px`);
    const hug = measureOverlayHug();
    if (!hug) return;

    const minLandscape = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--dev-panel-min-width-landscape'),
    ) || 344;
    const viewport = viewportCapPx();

    if (hug.width < minLandscape) {
      panel.style.minWidth = `${hug.width}px`;
      panel.style.maxWidth = `${hug.width}px`;
    } else {
      panel.style.minWidth = '';
      panel.style.maxWidth = `${Math.min(hug.width, viewport.width)}px`;
    }
    panel.style.maxHeight = `${Math.min(hug.height, viewport.height)}px`;

    if (!userSized && !defaultHeightApplied && state.hasLoadedPages() && hug.content > 0) {
      const thumbH = computeThumbWidth() * 3 / 4;
      const gridStyle = gridEl ? getComputedStyle(gridEl) : null;
      const gridPadY = gridStyle ? Number.parseFloat(gridStyle.paddingTop) + Number.parseFloat(gridStyle.paddingBottom) : 0;
      const target = hug.height - hug.content + 3.5 * thumbH + 3 * GRID_GAP + gridPadY;
      if (Number.isFinite(target) && target > 0) {
        defaultHeightApplied = true;
        panel.style.height = Math.round(Math.min(target, hug.height, viewport.height)) + 'px';
      }
    }

    const capW = Number.parseFloat(panel.style.maxWidth);
    const capH = Number.parseFloat(panel.style.maxHeight);
    const inlineW = Number.parseFloat(panel.style.width);
    const inlineH = Number.parseFloat(panel.style.height);
    if (Number.isFinite(inlineW) && Number.isFinite(capW) && inlineW > capW) {
      panel.style.width = '';
    }
    if (Number.isFinite(inlineH) && Number.isFinite(capH) && inlineH > capH) {
      panel.style.height = '';
    }
  };

  return {
    applyLayoutCaps,
    markUserSized: () => { userSized = true; },
    reset: () => {
      userSized = false;
      defaultHeightApplied = false;
      panel.style.height = '';
    },
  };
}

import { devEditPendingId } from './devEditTarget';
import plusIcon from 'lucide-static/icons/plus.svg?raw';
import { sizeIcon } from '../lib/icons';
import { refreshProjectCropCovers } from '../lib/projectCropCover';
import {
  imageGridConstrainedStyle,
  imageGridGapCss,
  resolveImageGridConstrained,
  resolveImageGridGap,
  type ImageGridConstrainPercent,
  type ImageGridGap,
} from '../lib/responsiveImage';
import { createHistory, pageHistory, registerHistoryScope } from '../lib/devHistory';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

type ImageViewport = 'desktop' | 'tablet' | 'mobile';

interface GridItem {
  id: string;
  src: string;
  alt: string;
}

type GridLayouts = Partial<Record<ImageViewport, { visible: string[] }>>;

const VIEWPORTS: ImageViewport[] = ['desktop', 'tablet', 'mobile'];

export const mountProjectImageGridTuners = () => onPageLoad(() => {
  const pageScope = createPageScope();

  const initProjectImageGridTuner = (tuner: HTMLElement) => {
    if (tuner.dataset.initialized === 'true') return;
    tuner.dataset.initialized = 'true';

    const viewportButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-grid-viewport]'),
    ];
    const columnsSelect = tuner.querySelector<HTMLSelectElement>('[data-grid-columns]');
    const gapButtons = [...tuner.querySelectorAll<HTMLButtonElement>('[data-grid-gap]')];
    const constrainedSelect = tuner.querySelector<HTMLSelectElement>('[data-grid-constrained]');
    const aspectSelect = tuner.querySelector<HTMLSelectElement>('[data-grid-aspect-ratio]');
    const matchHeightInput = tuner.querySelector<HTMLInputElement>('[data-grid-match-height]');
    const visibleBoard = tuner.querySelector<HTMLElement>('[data-grid-visible]');
    const parkingBoard = tuner.querySelector<HTMLElement>('[data-grid-parking]');
    const parkingHint = tuner.querySelector<HTMLElement>('[data-grid-parking-hint]');
    const inheritNote = tuner.querySelector<HTMLElement>('[data-grid-inherit]');
    const saveButton = tuner.querySelector<HTMLButtonElement>('[data-grid-save]');
    const cancelButton = tuner.querySelector<HTMLButtonElement>('[data-grid-cancel]');
    const revertButton = tuner.querySelector<HTMLButtonElement>('[data-grid-revert]');
    const clearOverrideButton = tuner.querySelector<HTMLButtonElement>('[data-grid-clear-override]');
    const status = tuner.querySelector<HTMLElement>('[data-grid-status]');
    const initialTarget = document.querySelector<HTMLElement>('[data-dev-grid-target]') || (() => {
      const target = document.createElement('div');
      target.dataset.devGridColumns = JSON.stringify({ desktop: 2, tablet: 2, mobile: 2 });
      target.dataset.devGridItems = '[]';
      target.dataset.devGridLayouts = '{}';
      target.dataset.devGridDefaultAspect = '4:3';
      return target;
    })();
    if (
      !viewportButtons.length ||
      !columnsSelect ||
      !gapButtons.length ||
      !constrainedSelect ||
      !aspectSelect ||
      !matchHeightInput ||
      !visibleBoard ||
      !parkingBoard ||
      !parkingHint ||
      !inheritNote ||
      !saveButton ||
      !revertButton ||
      !clearOverrideButton ||
      !status
    ) return;

    const viewportForWidth = (): ImageViewport => {
      if (window.innerWidth <= 767) return 'mobile';
      if (window.innerWidth <= 991) return 'tablet';
      return 'desktop';
    };

    const readColumns = (target: HTMLElement) => {
      try {
        const parsed = JSON.parse(target.dataset.devGridColumns || '{}');
        return {
          desktop: Number(parsed.desktop) || 2,
          tablet: Number(parsed.tablet) || Number(parsed.desktop) || 2,
          mobile: Number(parsed.mobile) || Number(parsed.tablet) || Number(parsed.desktop) || 2,
        };
      } catch {
        return { desktop: 2, tablet: 2, mobile: 2 };
      }
    };

    const readGap = (target: HTMLElement): Record<ImageViewport, ImageGridGap> => {
      try {
        return resolveImageGridGap(JSON.parse(target.dataset.devGridGap || '{}'));
      } catch {
        return resolveImageGridGap(undefined);
      }
    };

    const readConstrained = (target: HTMLElement): Record<ImageViewport, ImageGridConstrainPercent> => {
      try {
        const raw = target.dataset.devGridConstrained;
        if (!raw) return resolveImageGridConstrained(undefined);
        return resolveImageGridConstrained(JSON.parse(raw));
      } catch {
        return resolveImageGridConstrained(undefined);
      }
    };

    const readItems = (target: HTMLElement): GridItem[] => {
      try {
        const parsed = JSON.parse(target.dataset.devGridItems || '[]');
        if (!Array.isArray(parsed)) return [];
        return parsed
          .map((item) => ({
            id: String(item?.id || ''),
            src: String(item?.src || ''),
            alt: String(item?.alt || ''),
          }))
          .filter((item) => item.id && item.src);
      } catch {
        return [];
      }
    };

    const readLayouts = (target: HTMLElement): GridLayouts => {
      try {
        const parsed = JSON.parse(target.dataset.devGridLayouts || '{}');
        if (!parsed || typeof parsed !== 'object') return {};
        const layouts: GridLayouts = {};
        VIEWPORTS.forEach((viewport) => {
          const visible = parsed[viewport]?.visible;
          if (Array.isArray(visible)) {
            layouts[viewport] = { visible: visible.map(String) };
          }
        });
        return layouts;
      } catch {
        return {};
      }
    };

    const cloneLayouts = (layouts: GridLayouts): GridLayouts => {
      const next: GridLayouts = {};
      VIEWPORTS.forEach((viewport) => {
        if (layouts[viewport]?.visible) {
          next[viewport] = { visible: [...layouts[viewport]!.visible] };
        }
      });
      return next;
    };

    const resolveVisible = (
      itemIds: string[],
      layouts: GridLayouts,
      viewport: ImageViewport,
    ): { visible: string[]; overridden: boolean } => {
      let inherited = [...itemIds];
      let overridden = false;
      for (const candidate of VIEWPORTS) {
        if (layouts[candidate]?.visible) {
          const known = new Set(itemIds);
          const seen = new Set<string>();
          inherited = layouts[candidate]!.visible.filter((id) => {
            if (!known.has(id) || seen.has(id)) return false;
            seen.add(id);
            return true;
          });
          if (candidate === viewport) overridden = true;
        }
        if (candidate === viewport) break;
      }
      return { visible: inherited, overridden };
    };

    let editTarget = initialTarget;
    let catalog: GridItem[] = readItems(editTarget);
    let itemIds = catalog.map((item) => item.id);
    let selectedViewport = viewportForWidth();
    let savedColumns = readColumns(editTarget);
    let draftColumns = { ...savedColumns };
    let savedGap = readGap(editTarget);
    let draftGap = { ...savedGap };
    let savedConstrained = readConstrained(editTarget);
    let draftConstrained = { ...savedConstrained };
    let savedAspect = editTarget.dataset.devGridDefaultAspect || '1:1';
    let draftAspect = savedAspect;
    let savedMatchHeight = editTarget.dataset.devGridMatchHeight === 'true'
      || editTarget.dataset.matchHeight === 'true';
    let draftMatchHeight = savedMatchHeight;
    let savedLayouts = readLayouts(editTarget);
    let draftLayouts = cloneLayouts(savedLayouts);
    let liveApply = false;
    const localHistory = createHistory();
    let unregisterHistoryScope: (() => void) | null = null;
    let historyReady = false;
    let lastHistorySnapshot: GridBaseline & { viewport: ImageViewport } | null = null;
    let openingSnapshot: GridBaseline & { viewport: ImageViewport } | null = null;
    let dragItemId: string | null = null;
    type GridBaseline = {
      columns: Record<ImageViewport, number>;
      gap: Record<ImageViewport, ImageGridGap>;
      constrained: Record<ImageViewport, ImageGridConstrainPercent>;
      aspect: string;
      matchHeight: boolean;
      layouts: GridLayouts;
    };
    const diskBaselines = new Map<string, GridBaseline>();

    const pendingIdFor = (target: HTMLElement) =>
      devEditPendingId('grid', target);

    const closePanel = () => {
      const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
      if (!panel || panel.hidden) return;
      panel.hidden = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
        detail: { panel },
      }));
    };

    const snapshotBaseline = (target: HTMLElement): GridBaseline => ({
      columns: readColumns(target),
      gap: readGap(target),
      constrained: readConstrained(target),
      aspect: target.dataset.devGridDefaultAspect || '1:1',
      matchHeight: target.dataset.devGridMatchHeight === 'true'
        || target.dataset.matchHeight === 'true',
      layouts: readLayouts(target),
    });

    const applyBaselineToTarget = (target: HTMLElement, baseline: GridBaseline) => {
      const wasLive = liveApply;
      const wasTarget = editTarget;
      editTarget = target;
      liveApply = true;
      draftColumns = { ...baseline.columns };
      draftGap = { ...baseline.gap };
      draftConstrained = { ...baseline.constrained };
      draftAspect = baseline.aspect;
      draftMatchHeight = baseline.matchHeight;
      draftLayouts = cloneLayouts(baseline.layouts);
      applyColumnsLive();
      applyGapLive();
      applyConstrainedLive();
      applyAspectLive();
      applyLayoutsLive();
      applyMatchHeightLive();
      liveApply = wasLive;
      editTarget = wasTarget;
    };

    const ratioCss = (aspectRatio: string) => (
      aspectRatio === 'original'
        ? 'var(--project-image-original-ratio, 1 / 1)'
        : aspectRatio.replace(':', ' / ')
    );

    const ratioNumCss = (aspectRatio: string) => {
      if (aspectRatio === 'original') {
        return 'var(--project-image-original-ratio-num, 1)';
      }
      const [widthRaw, heightRaw] = aspectRatio.split(':').map(Number);
      if (!widthRaw || !heightRaw) return '1';
      return String(widthRaw / heightRaw);
    };

    const ensureViewportOverride = () => {
      const resolved = resolveVisible(itemIds, draftLayouts, selectedViewport);
      if (!draftLayouts[selectedViewport]?.visible) {
        draftLayouts[selectedViewport] = { visible: [...resolved.visible] };
      }
    };

    const applyMobileBleedEligibility = () => {
      const visible = resolveVisible(itemIds, draftLayouts, 'mobile').visible;
      const columns = Math.max(1, draftColumns.mobile);
      editTarget.querySelectorAll<HTMLElement>(':scope > .project-image-grid__item').forEach((item) => {
        const id = item.dataset.gridItemId || '';
        const index = visible.indexOf(id);
        const singletonRow = draftMatchHeight
          && columns > 1
          && visible.length % columns === 1
          && index === visible.length - 1;
        item.dataset.mobileBleedEligible = draftConstrained.mobile === 100
          && (columns === 1 || singletonRow) ? 'true' : 'false';
        item.querySelectorAll<HTMLElement>('[data-carousel-slide], [data-carousel-caption]').forEach((slide) => {
          slide.dataset.mobileBleedEligible = item.dataset.mobileBleedEligible === 'true' && !slide.dataset.maxVh ? 'true' : 'false';
        });
      });
    };

    const applyColumnsLive = () => {
      if (!liveApply) return;
      VIEWPORTS.forEach((viewport) => {
        editTarget.style.setProperty(
          `--project-image-grid-columns-${viewport}`,
          String(draftColumns[viewport]),
        );
      });
      editTarget.dataset.devGridColumns = JSON.stringify(draftColumns);
      applyMobileBleedEligibility();
    };

    const applyGapLive = () => {
      if (!liveApply) return;
      VIEWPORTS.forEach((viewport) => {
        editTarget.style.setProperty(
          `--project-image-grid-gap-${viewport}`,
          imageGridGapCss(draftGap[viewport]),
        );
      });
      editTarget.dataset.devGridGap = JSON.stringify(draftGap);
    };

    const applyConstrainedLive = () => {
      if (!liveApply) return;
      for (const part of imageGridConstrainedStyle(draftConstrained).split(';')) {
        const colon = part.indexOf(':');
        if (colon < 0) continue;
        const key = part.slice(0, colon).trim();
        const value = part.slice(colon + 1).trim();
        if (key && value) editTarget.style.setProperty(key, value);
      }
      editTarget.dataset.devGridConstrained = JSON.stringify(draftConstrained);
      applyMobileBleedEligibility();
    };

    const applyAspectLive = () => {
      if (!liveApply) return;
      editTarget.dataset.devGridDefaultAspect = draftAspect;
      editTarget
        .querySelectorAll<HTMLElement>(':scope > .project-image-grid__item')
        .forEach((item) => {
          if (item.querySelector(':scope > [data-project-image-carousel]')) return;
          item.dataset.devGridDefaultAspect = draftAspect;
          if (item.dataset.devHasOwnVariants === 'true') return;
          VIEWPORTS.forEach((viewport) => {
            item.style.setProperty(`--project-image-ratio-${viewport}`, ratioCss(draftAspect));
            item.style.setProperty(`--project-image-ratio-num-${viewport}`, ratioNumCss(draftAspect));
            item.style.setProperty(`--project-image-x-${viewport}`, '0%');
            item.style.setProperty(`--project-image-y-${viewport}`, '0%');
            item.style.setProperty(`--project-image-zoom-${viewport}`, '1');
          });
          item.dataset.devImageVariants = JSON.stringify({
            desktop: { aspectRatio: draftAspect, x: 0, y: 0, zoom: 1 },
            tablet: { aspectRatio: draftAspect, x: 0, y: 0, zoom: 1 },
            mobile: { aspectRatio: draftAspect, x: 0, y: 0, zoom: 1 },
          });
        });
      refreshProjectCropCovers(editTarget);
    };

    const applyMatchHeightLive = () => {
      if (!liveApply) return;
      editTarget.dataset.matchHeight = draftMatchHeight ? 'true' : 'false';
      editTarget.dataset.devGridMatchHeight = draftMatchHeight ? 'true' : 'false';
      editTarget.classList.toggle('project-image-grid--match-height', draftMatchHeight);
      refreshProjectCropCovers(editTarget);
      applyMobileBleedEligibility();
    };

    const applyLayoutsLive = () => {
      if (!liveApply) return;
      editTarget.dataset.devGridLayouts = JSON.stringify(draftLayouts);
      applyMobileBleedEligibility();
      const resolvedByViewport = Object.fromEntries(
        VIEWPORTS.map((viewport) => [viewport, resolveVisible(itemIds, draftLayouts, viewport)]),
      ) as Record<ImageViewport, { visible: string[]; overridden: boolean }>;

      editTarget.querySelectorAll<HTMLElement>(':scope > [data-grid-item-id]').forEach((figure) => {
        const id = figure.dataset.gridItemId;
        if (!id) return;
        VIEWPORTS.forEach((viewport) => {
          const visible = resolvedByViewport[viewport].visible;
          const visibleIndex = visible.indexOf(id);
          const hidden = visibleIndex < 0;
          const hiddenIds = itemIds.filter((itemId) => !visible.includes(itemId));
          const order = visibleIndex >= 0
            ? visibleIndex + 1
            : visible.length + hiddenIds.indexOf(id) + 1;
          figure.style.setProperty(`--project-image-grid-order-${viewport}`, String(order));
          if (viewport === 'desktop') figure.dataset.gridHiddenDesktop = hidden ? 'true' : 'false';
          if (viewport === 'tablet') figure.dataset.gridHiddenTablet = hidden ? 'true' : 'false';
          if (viewport === 'mobile') figure.dataset.gridHiddenMobile = hidden ? 'true' : 'false';
        });
      });
    };

    const snapshotDraft = () => ({
      columns: { ...draftColumns }, gap: { ...draftGap }, constrained: { ...draftConstrained }, aspect: draftAspect,
      matchHeight: draftMatchHeight, layouts: cloneLayouts(draftLayouts), viewport: selectedViewport,
    });
    const restoreDraftSnapshot = (snapshot: GridBaseline & { viewport: ImageViewport }) => {
      selectedViewport = snapshot.viewport;
      draftColumns = { ...snapshot.columns }; draftGap = { ...snapshot.gap }; draftConstrained = { ...snapshot.constrained };
      draftAspect = snapshot.aspect; draftMatchHeight = snapshot.matchHeight;
      draftLayouts = cloneLayouts(snapshot.layouts);
      lastHistorySnapshot = structuredClone(snapshot);
      const wasLive = liveApply; liveApply = true; renderDraft(); liveApply = wasLive;
    };
    const contentSnapshot = (snapshot: GridBaseline & { viewport: ImageViewport }) => {
      const { viewport: _viewport, ...content } = snapshot;
      return content;
    };

    const dispatchGridUpsert = (
      target: HTMLElement,
      documentKey: string,
      gridPath: Array<string | number>,
      pendingId: string,
      baseline: GridBaseline,
      state: GridBaseline = { columns: savedColumns, gap: savedGap, constrained: savedConstrained, aspect: savedAspect, matchHeight: savedMatchHeight, layouts: savedLayouts },
    ) => {
      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: pendingId,
          kind: 'grid',
          payload: {
            document: documentKey,
            path: gridPath,
            columns: { ...state.columns },
            gap: { ...state.gap },
            constrained: { ...state.constrained },
            defaultAspectRatio: state.aspect,
            matchHeight: state.matchHeight,
            layouts: cloneLayouts(state.layouts),
          },
          revert: () => {
            applyBaselineToTarget(target, baseline);
            if (editTarget === target) {
              savedColumns = { ...baseline.columns };
              draftColumns = { ...baseline.columns };
              savedGap = { ...baseline.gap };
              draftGap = { ...baseline.gap };
              savedConstrained = { ...baseline.constrained };
              draftConstrained = { ...baseline.constrained };
              savedAspect = baseline.aspect;
              draftAspect = baseline.aspect;
              savedMatchHeight = baseline.matchHeight;
              draftMatchHeight = baseline.matchHeight;
              savedLayouts = cloneLayouts(baseline.layouts);
              draftLayouts = cloneLayouts(baseline.layouts);
              renderDraft();
            }
          },
        },
      }));
    };

    const gridStateMatchesBaseline = (baseline: GridBaseline) => (
      JSON.stringify(savedColumns) === JSON.stringify(baseline.columns)
      && JSON.stringify(savedGap) === JSON.stringify(baseline.gap)
      && JSON.stringify(savedConstrained) === JSON.stringify(baseline.constrained)
      && savedAspect === baseline.aspect
      && savedMatchHeight === baseline.matchHeight
      && JSON.stringify(savedLayouts) === JSON.stringify(baseline.layouts)
    );

    const removeFromPage = (id: string) => {
      if (itemIds.length <= 1) {
        status.textContent = 'Keep at least one image, or delete the whole section.';
        return;
      }
      const target = editTarget;
      const documentKey = target.dataset.devDocument || '';
      let gridPath: Array<string | number> = [];
      try {
        gridPath = JSON.parse(target.dataset.devGridPath || '[]');
      } catch {
        gridPath = [];
      }
      if (!documentKey || !gridPath.length) {
        status.textContent = 'This grid is not wired for saving.';
        return;
      }

      const gridPendingId = pendingIdFor(target);
      const gridBaseline = diskBaselines.get(gridPendingId);

      const beforeCatalog = catalog.map((item) => ({ ...item }));
      const beforeDraftLayouts = cloneLayouts(draftLayouts);
      const revertLayouts = gridBaseline ? cloneLayouts(gridBaseline.layouts) : beforeDraftLayouts;
      const removedNodes = [...target.querySelectorAll<HTMLElement>(
        `[data-grid-item-id="${CSS.escape(id)}"]`,
      )].map((node) => ({
        node,
        parent: node.parentElement,
        next: node.nextElementSibling,
      }));

      catalog = catalog.filter((item) => item.id !== id);
      itemIds = catalog.map((item) => item.id);
      target.dataset.devGridItems = JSON.stringify(catalog);

      for (const viewport of VIEWPORTS) {
        const visible = draftLayouts[viewport]?.visible;
        if (!Array.isArray(visible)) continue;
        draftLayouts[viewport] = {
          visible: visible.filter((entry) => entry !== id),
        };
      }
      savedLayouts = cloneLayouts(draftLayouts);
      target.dataset.devGridLayouts = JSON.stringify(draftLayouts);

      removedNodes.forEach(({ node }) => node.remove());

      if (gridBaseline && !gridStateMatchesBaseline(gridBaseline)) {
        dispatchGridUpsert(target, documentKey, gridPath, gridPendingId, gridBaseline);
      } else {
        window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', {
          detail: { id: gridPendingId },
        }));
      }

      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: `media-remove:${devEditPendingId('grid', target)}:${id}`,
          kind: 'media-remove',
          payload: {
            document: documentKey,
            action: 'removeMediaItem',
            path: gridPath,
            itemId: id,
          },
          revert: () => {
            removedNodes.forEach(({ node, parent, next }) => {
              if (!parent) return;
              if (next && next.parentElement === parent) parent.insertBefore(node, next);
              else parent.append(node);
            });
            target.dataset.devGridItems = JSON.stringify(beforeCatalog);
            target.dataset.devGridLayouts = JSON.stringify(revertLayouts);
            if (editTarget === target) {
              catalog = beforeCatalog.map((item) => ({ ...item }));
              itemIds = catalog.map((item) => item.id);
              savedLayouts = cloneLayouts(revertLayouts);
              draftLayouts = cloneLayouts(revertLayouts);
              renderDraft();
            }
          },
        },
      }));

      renderDraft();
      status.textContent = 'Removed from page — Save in the page bar to write it to disk.';
    };

    const makeThumb = (item: GridItem) => {
      const wrap = document.createElement('div');
      wrap.className = 'project-grid-tuner__thumb-wrap';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'project-grid-tuner__thumb';
      button.draggable = true;
      button.dataset.gridItemId = item.id;
      button.title = item.alt || item.id;
      button.setAttribute('aria-label', item.alt || item.id);
      const image = document.createElement('img');
      image.src = item.src;
      image.alt = '';
      image.draggable = false;
      button.append(image);
      pageScope.listen(button, 'dragstart', (event) => {
        dragItemId = item.id;
        button.classList.add('is-dragging');
        event.dataTransfer?.setData('text/plain', item.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      });
      pageScope.listen(button, 'dragend', () => {
        dragItemId = null;
        button.classList.remove('is-dragging');
        visibleBoard.classList.remove('is-drop-target');
        parkingBoard.classList.remove('is-drop-target');
      });

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'project-grid-tuner__remove';
      removeButton.title = 'Remove from page (keep in asset manager)';
      removeButton.setAttribute('aria-label', `Remove ${item.alt || item.id} from page`);
      removeButton.textContent = 'Remove';
      pageScope.listen(removeButton, 'click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        removeFromPage(item.id);
      });

      wrap.append(button, removeButton);
      return wrap;
    };

    const makeAddThumb = () => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'project-grid-tuner__add';
      button.setAttribute('aria-label', 'Add image to grid');
      button.innerHTML = sizeIcon(plusIcon, 18);
      pageScope.listen(button, 'pointerdown', (event) => event.stopPropagation());
      pageScope.listen(button, 'click', () => {
        const target = editTarget;
        const documentKey = target.dataset.devDocument || '';
        let path: Array<string | number> = [];
        try { path = JSON.parse(target.dataset.devGridPath || '[]'); } catch { path = []; }
        if (!documentKey || !path.length) {
          status.textContent = 'This grid is not wired for saving.';
          return;
        }
        saveDraft();
        window.dispatchEvent(new CustomEvent('vcd:dev-grid-image-picker-open', {
          detail: { documentKey, path, target },
        }));
      });
      return button;
    };

    const insertIdAt = (list: string[], id: string, beforeId: string | null) => {
      const without = list.filter((entry) => entry !== id);
      if (!beforeId) {
        without.push(id);
        return without;
      }
      const index = without.indexOf(beforeId);
      if (index < 0) {
        without.push(id);
        return without;
      }
      without.splice(index, 0, id);
      return without;
    };

    const moveItem = (id: string, destination: 'visible' | 'parking', beforeId: string | null) => {
      ensureViewportOverride();
      const current = [...(draftLayouts[selectedViewport]?.visible ?? [])];
      if (destination === 'parking') {
        draftLayouts[selectedViewport] = {
          visible: current.filter((entry) => entry !== id),
        };
      } else {
        draftLayouts[selectedViewport] = {
          visible: insertIdAt(current, id, beforeId),
        };
      }
      renderDraft();
      status.textContent = destination === 'parking'
        ? `Hidden on ${selectedViewport} — unsaved changes.`
        : `Rearranged on ${selectedViewport} — unsaved changes.`;
    };

    const bindDropZone = (zone: HTMLElement, destination: 'visible' | 'parking') => {
      pageScope.listen(zone, 'dragover', (event) => {
        if (!dragItemId) return;
        event.preventDefault();
        zone.classList.add('is-drop-target');
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      });
      pageScope.listen(zone, 'dragleave', (event) => {
        if (event.target === zone) zone.classList.remove('is-drop-target');
      });
      pageScope.listen(zone, 'drop', (event) => {
        event.preventDefault();
        zone.classList.remove('is-drop-target');
        const id = dragItemId || event.dataTransfer?.getData('text/plain');
        if (!id) return;
        const overThumb = (event.target as HTMLElement | null)
          ?.closest<HTMLElement>('.project-grid-tuner__thumb');
        const beforeId = destination === 'visible' && overThumb && overThumb.dataset.gridItemId !== id
          ? overThumb.dataset.gridItemId || null
          : null;
        moveItem(id, destination, beforeId);
      });
    };

    bindDropZone(visibleBoard, 'visible');
    bindDropZone(parkingBoard, 'parking');

    const renderBoard = () => {
      const resolved = resolveVisible(itemIds, draftLayouts, selectedViewport);
      const visibleSet = new Set(resolved.visible);
      const byId = new Map(catalog.map((item) => [item.id, item]));

      visibleBoard.style.setProperty(
        '--project-grid-tuner-columns',
        String(draftColumns[selectedViewport]),
      );
      visibleBoard.dataset.gridColumns = String(draftColumns[selectedViewport]);
      visibleBoard.replaceChildren(
        makeAddThumb(),
        ...resolved.visible
          .map((id) => byId.get(id))
          .filter((item): item is GridItem => !!item)
          .map(makeThumb),
      );

      const parked = itemIds
        .filter((id) => !visibleSet.has(id))
        .map((id) => byId.get(id))
        .filter((item): item is GridItem => !!item);

      parkingBoard.replaceChildren(
        parkingHint,
        ...parked.map(makeThumb),
      );
      parkingHint.hidden = parked.length > 0;

      inheritNote.hidden = selectedViewport === 'desktop' || resolved.overridden;
      clearOverrideButton.hidden = true;
    };

    const renderDraft = (repaint = true) => {
      if (repaint) {
        viewportButtons.forEach((button) => {
          const active = button.dataset.gridViewport === selectedViewport;
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        columnsSelect.value = String(draftColumns[selectedViewport]);
        gapButtons.forEach((button) => {
          const selected = button.dataset.gridGap === draftGap[selectedViewport];
          button.classList.toggle('is-selected', selected);
          button.setAttribute('aria-pressed', selected ? 'true' : 'false');
        });
        constrainedSelect.value = String(draftConstrained[selectedViewport]);
        aspectSelect.value = draftAspect;
        matchHeightInput.checked = draftMatchHeight;
        renderBoard();
      }
      applyColumnsLive();
      applyGapLive();
      applyConstrainedLive();
      applyAspectLive();
      applyLayoutsLive();
      applyMatchHeightLive();
      const snapshot = snapshotDraft();
      if (historyReady && !localHistory.replaying && lastHistorySnapshot
        && JSON.stringify(lastHistorySnapshot) !== JSON.stringify(snapshot)) {
        const before = structuredClone(lastHistorySnapshot);
        const after = structuredClone(snapshot);
        localHistory.push({ label: 'Edit grid', mergeKey: 'grid-edit', undo: () => restoreDraftSnapshot(before), redo: () => restoreDraftSnapshot(after) });
      }
      lastHistorySnapshot = snapshot;
    };

    const selectTarget = (target: HTMLElement, live: boolean) => {
      editTarget = target;
      liveApply = live;
      localHistory.clear();
      historyReady = false;
      catalog = readItems(editTarget);
      itemIds = catalog.map((item) => item.id);
      selectedViewport = viewportForWidth();
      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, snapshotBaseline(target));
      }
      savedColumns = readColumns(editTarget);
      draftColumns = { ...savedColumns };
      savedGap = readGap(editTarget);
      draftGap = { ...savedGap };
      savedConstrained = readConstrained(editTarget);
      draftConstrained = { ...savedConstrained };
      savedAspect = editTarget.dataset.devGridDefaultAspect || '1:1';
      draftAspect = savedAspect;
      savedMatchHeight = editTarget.dataset.devGridMatchHeight === 'true'
        || editTarget.dataset.matchHeight === 'true';
      draftMatchHeight = savedMatchHeight;
      savedLayouts = readLayouts(editTarget);
      draftLayouts = cloneLayouts(savedLayouts);
      renderDraft();
      openingSnapshot = snapshotDraft();
      lastHistorySnapshot = structuredClone(openingSnapshot);
      historyReady = live;
      unregisterHistoryScope?.();
      unregisterHistoryScope = live ? registerHistoryScope(tuner, localHistory, {
        owns: (target) => Boolean(target && tuner.contains(target)),
      }) : null;
      if (live) status.textContent = 'Editing this grid. Drag thumbnails to rearrange or park.';
    };

    const saveDraft = () => {
      const target = editTarget;
      const documentKey = target.dataset.devDocument;
      let gridPath: Array<string | number> = [];
      try {
        gridPath = JSON.parse(target.dataset.devGridPath || '[]');
      } catch {
        gridPath = [];
      }
      if (!documentKey || !Array.isArray(gridPath) || !gridPath.length) {
        status.textContent = 'This grid is not wired for saving.';
        return;
      }

      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, {
          columns: { ...savedColumns },
          gap: { ...savedGap },
          constrained: { ...savedConstrained },
          aspect: savedAspect,
          matchHeight: savedMatchHeight,
          layouts: cloneLayouts(savedLayouts),
        });
      }
      const baseline = structuredClone(diskBaselines.get(pendingId)!);
      const beforePage = openingSnapshot ? structuredClone(openingSnapshot) : snapshotDraft();

      liveApply = true;
      applyColumnsLive();
      applyGapLive();
      applyConstrainedLive();
      applyAspectLive();
      applyLayoutsLive();
      applyMatchHeightLive();

      savedColumns = { ...draftColumns };
      savedGap = { ...draftGap };
      savedConstrained = { ...draftConstrained };
      savedAspect = draftAspect;
      savedMatchHeight = draftMatchHeight;
      savedLayouts = cloneLayouts(draftLayouts);

      const afterPage = snapshotDraft();
      if (!pageHistory.replaying && JSON.stringify(contentSnapshot(beforePage)) !== JSON.stringify(contentSnapshot(afterPage))) {
        const restorePage = (snapshot: typeof beforePage) => {
          let currentPath: Array<string | number> = [];
          try { currentPath = JSON.parse(target.dataset.devGridPath || '[]'); } catch { currentPath = []; }
          const currentDocument = target.dataset.devDocument || documentKey;
          const currentId = pendingIdFor(target);
          if (!diskBaselines.has(currentId)) diskBaselines.set(currentId, snapshotBaseline(target));
          applyBaselineToTarget(target, snapshot);
          if (editTarget === target) {
            restoreDraftSnapshot(snapshot);
            savedColumns = { ...snapshot.columns }; savedGap = { ...snapshot.gap }; savedConstrained = { ...snapshot.constrained };
            savedAspect = snapshot.aspect; savedMatchHeight = snapshot.matchHeight;
            savedLayouts = cloneLayouts(snapshot.layouts);
          }
          const currentPendingId = pendingIdFor(target);
          dispatchGridUpsert(
            target,
            currentDocument,
            currentPath,
            currentPendingId,
            structuredClone(diskBaselines.get(currentPendingId) || baseline),
            snapshot,
          );
        };
        pageHistory.push({ label: 'Edit image grid', undo: () => restorePage(beforePage), redo: () => restorePage(afterPage) });
      }

      dispatchGridUpsert(target, documentKey, gridPath, pendingId, baseline);

      status.textContent = 'Staged — use Save in the page bar to write to disk.';
      closePanel();
    };

    pageScope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent) => {
      const trigger = event.detail?.trigger as HTMLElement | undefined;
      if (trigger?.dataset.devEditTrigger !== 'grid') return;
      const target = trigger.closest<HTMLElement>('[data-dev-grid-target]');
      if (target) selectTarget(target, true);
    }) as EventListener);

    const revertToSaved = (repaint = true) => {
      draftColumns = { ...savedColumns };
      draftGap = { ...savedGap };
      draftConstrained = { ...savedConstrained };
      draftAspect = savedAspect;
      draftMatchHeight = savedMatchHeight;
      draftLayouts = cloneLayouts(savedLayouts);
      localHistory.clear();
      lastHistorySnapshot = snapshotDraft();
      renderDraft(repaint);
    };

    pageScope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      if (!panel || panel.dataset.devPanelKey !== 'grid') return;
      revertToSaved(false);
      liveApply = false;
      historyReady = false;
      unregisterHistoryScope?.(); unregisterHistoryScope = null;
    }) as EventListener);

    selectTarget(initialTarget, false);

    viewportButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const viewport = button.dataset.gridViewport as ImageViewport | undefined;
        if (!viewport || viewport === selectedViewport) return;
        selectedViewport = viewport;
        lastHistorySnapshot = snapshotDraft();
        renderDraft();
        const resolved = resolveVisible(itemIds, draftLayouts, selectedViewport);
        status.textContent = resolved.overridden
          ? `Editing ${selectedViewport} override.`
          : `Editing ${selectedViewport} (inheriting until you rearrange).`;
      });
    });

    pageScope.listen(columnsSelect, 'change', () => {
      draftColumns[selectedViewport] = Number(columnsSelect.value) || 1;
      renderDraft();
      status.textContent = 'Column count changed — unsaved changes.';
    });

    gapButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const gap = button.dataset.gridGap;
        if ((gap !== 'half' && gap !== 'full') || gap === draftGap[selectedViewport]) return;
        draftGap[selectedViewport] = gap;
        renderDraft();
        status.textContent = 'Gap changed — unsaved changes.';
      });
    });

    pageScope.listen(constrainedSelect, 'change', () => {
      draftConstrained = resolveImageGridConstrained({
        ...draftConstrained,
        [selectedViewport]: constrainedSelect.value,
      });
      renderDraft();
      const percent = draftConstrained[selectedViewport];
      status.textContent = percent === 100
        ? `Full width on ${selectedViewport} — unsaved changes.`
        : percent === 'text'
          ? `Matched to text width on ${selectedViewport} — unsaved changes.`
          : `Constrained to ${percent}% on ${selectedViewport} — unsaved changes.`;
    });

    pageScope.listen(aspectSelect, 'change', () => {
      draftAspect = aspectSelect.value;
      renderDraft();
      status.textContent = 'Default aspect changed — unsaved changes.';
    });

    pageScope.listen(matchHeightInput, 'change', () => {
      draftMatchHeight = matchHeightInput.checked;
      renderDraft();
      status.textContent = draftMatchHeight
        ? 'Match row height on — unsaved changes.'
        : 'Match row height off — unsaved changes.';
    });

    pageScope.listen(clearOverrideButton, 'click', () => {
      if (selectedViewport === 'desktop') return;
      delete draftLayouts[selectedViewport];
      renderDraft();
      status.textContent = `Cleared ${selectedViewport} override — now inheriting.`;
    });

    pageScope.listen(saveButton, 'click', saveDraft);

    pageScope.listen(cancelButton, 'click', () => {
      revertToSaved(false);
      closePanel();
    });

    pageScope.listen(revertButton, 'click', () => {
      revertToSaved();
      status.textContent = 'Reverted to the last saved grid settings.';
    });

    pageScope.listen(window, 'vcd:dev-before-save', () => {
      if (liveApply && openingSnapshot && JSON.stringify(contentSnapshot(openingSnapshot)) !== JSON.stringify(contentSnapshot(snapshotDraft()))) saveDraft();
    });
    pageScope.listen(window, 'vcd:dev-has-draft', ((event: CustomEvent<{ dirty?: boolean }>) => {
      if (liveApply && openingSnapshot && JSON.stringify(contentSnapshot(snapshotDraft())) !== JSON.stringify(contentSnapshot(openingSnapshot))) {
        event.detail.dirty = true;
      }
    }) as EventListener);
    pageScope.listen(window, 'vcd:dev-pending-committed', ((event: CustomEvent<{ ids?: string[] }>) => {
      const ids = event.detail?.ids;
      if (ids?.length) {
        document.querySelectorAll<HTMLElement>('[data-dev-grid-target]').forEach((target) => {
          const id = pendingIdFor(target);
          if (ids.includes(id)) diskBaselines.set(id, snapshotBaseline(target));
        });
      }
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-pending-reverted', (() => {
      diskBaselines.clear();
    }) as EventListener);
    pageScope.add(() => {
      unregisterHistoryScope?.();
      unregisterHistoryScope = null;
      delete tuner.dataset.initialized;
    });
  };

  document
    .querySelectorAll<HTMLElement>('[data-project-image-grid-tuner]')
    .forEach(initProjectImageGridTuner);
  return () => pageScope.destroy();
});

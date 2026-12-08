import { canConvertCarouselToImage, devEditPendingId } from './devEditTarget';
import plusIcon from 'lucide-static/icons/plus.svg?raw';
import { sizeIcon } from '../lib/icons';
import { applyCarouselViewportSettings } from '../lib/projectImageCarousel';
import {
  IMAGE_VIEWPORTS,
  matchCarouselViewport,
  resolveCarouselSettings,
  serializeCarouselSettings,
  type CarouselDotsPlacement,
  type CarouselHeightMode,
  type CarouselOrientation,
  type CarouselSettingsSource,
  type ImageViewport,
  type ResolvedCarouselBreakpoint,
} from '../lib/projectImageCarouselSettings';
import { createHistory, pageHistory, registerHistoryScope } from '../lib/devHistory';
import {
  imageGridConstrainedStyle,
  resolveImageGridConstrained,
  type ImageGridConstrainPercent,
} from '../lib/responsiveImage';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

interface CatalogItem {
  id: string;
  src: string;
  alt: string;
}

interface Draft {
  orientation: CarouselOrientation;
  byViewport: Record<ImageViewport, ResolvedCarouselBreakpoint>;
}

const MAX_VH_STEPS = [90, 80, 70, 60, 50, 40, 30];

export const mountProjectImageCarouselTuners = () => onPageLoad(() => {
  const pageScope = createPageScope();

  const initProjectImageCarouselTuner = (tuner: HTMLElement) => {
    if (tuner.dataset.initialized === 'true') return;
    tuner.dataset.initialized = 'true';

    const orientationButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-carousel-orientation]'),
    ];
    const viewportButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-carousel-viewport]'),
    ];
    const inheritNote = tuner.querySelector<HTMLElement>('[data-carousel-inherit]');
    const constrainedSelect = tuner.querySelector<HTMLSelectElement>('[data-carousel-constrained]');
    const heightSelect = tuner.querySelector<HTMLSelectElement>('[data-carousel-height-mode]');
    const maxSelect = tuner.querySelector<HTMLSelectElement>('[data-carousel-max-vh]');
    const pinnedInput = tuner.querySelector<HTMLInputElement>('[data-carousel-scroll-pinned]');
    const dotsSelect = tuner.querySelector<HTMLSelectElement>('[data-carousel-dots-placement]');
    const visibleBoard = tuner.querySelector<HTMLElement>('[data-carousel-visible]');
    const parkingBoard = tuner.querySelector<HTMLElement>('[data-carousel-parking]');
    const parkingHint = tuner.querySelector<HTMLElement>('[data-carousel-parking-hint]');
    const clearOverrideButton = tuner.querySelector<HTMLButtonElement>('[data-carousel-clear-override]');
    const saveButton = tuner.querySelector<HTMLButtonElement>('[data-carousel-save]');
    const cancelButton = tuner.querySelector<HTMLButtonElement>('[data-carousel-cancel]');
    const makeSingleButton = tuner.querySelector<HTMLButtonElement>('[data-carousel-make-single]');
    const revertButton = tuner.querySelector<HTMLButtonElement>('[data-carousel-revert]');
    const status = tuner.querySelector<HTMLElement>('[data-carousel-status]');
    const initialTarget = document.querySelector<HTMLElement>('[data-dev-carousel-target]') || (() => {
      const target = document.createElement('div');
      target.dataset.devCarouselItems = '[]';
      target.dataset.devCarouselSettings = JSON.stringify({ orientation: 'horizontal', visible: [] });
      return target;
    })();
    if (
      !orientationButtons.length
      || !viewportButtons.length
      || !inheritNote
      || !constrainedSelect
      || !heightSelect
      || !maxSelect
      || !pinnedInput
      || !dotsSelect
      || !visibleBoard
      || !parkingBoard
      || !parkingHint
      || !clearOverrideButton
      || !saveButton
      || !revertButton
      || !status
    ) return;

    const readCatalog = (target: HTMLElement): CatalogItem[] => {
      try {
        const parsed = JSON.parse(target.dataset.devCarouselItems || '[]');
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

    const readSource = (target: HTMLElement): CarouselSettingsSource => {
      try {
        const parsed = JSON.parse(
          target.dataset.devCarouselSettings || target.dataset.carouselSettings || '{}',
        );
        if (parsed && typeof parsed === 'object') return parsed as CarouselSettingsSource;
      } catch {
      }
      const rawMax = Math.round(Number(target.dataset.devCarouselMaxVh));
      return {
        orientation: target.dataset.devCarouselOrientation === 'vertical' ? 'vertical' : 'horizontal',
        heightMode: target.dataset.devCarouselHeightMode === 'tallest' ? 'tallest' : 'dynamic',
        maxHeightVh: MAX_VH_STEPS.includes(rawMax) ? rawMax : undefined,
        scrollPinned: target.dataset.devCarouselScrollPinned === 'true',
        dotsPlacement: (['outside', 'over', 'hidden'] as CarouselDotsPlacement[])
          .find((placement) => placement === target.dataset.devCarouselDotsPlacement) ?? 'outside',
        visible: (() => {
          try {
            return JSON.parse(target.dataset.devCarouselVisible || 'null');
          } catch {
            return undefined;
          }
        })(),
      };
    };

    const readConstrainedSource = (target: HTMLElement) => {
      try {
        const raw = target.dataset.devCarouselConstrained;
        return raw ? JSON.parse(raw) : undefined;
      } catch {
        return undefined;
      }
    };

    const cloneDraft = (draft: Draft): Draft => ({
      orientation: draft.orientation,
      byViewport: {
        desktop: { ...draft.byViewport.desktop, visible: [...draft.byViewport.desktop.visible] },
        tablet: { ...draft.byViewport.tablet, visible: [...draft.byViewport.tablet.visible] },
        mobile: { ...draft.byViewport.mobile, visible: [...draft.byViewport.mobile.visible] },
      },
    });

    const draftFromSource = (source: CarouselSettingsSource, ids: string[]): Draft => {
      const resolved = resolveCarouselSettings(source, ids);
      return {
        orientation: resolved.orientation,
        byViewport: resolved.byViewport,
      };
    };

    const parentViewport = (viewport: ImageViewport): ImageViewport | null => (
      viewport === 'mobile' ? 'tablet' : viewport === 'tablet' ? 'desktop' : null
    );

    let editTarget = initialTarget;
    let catalog = readCatalog(editTarget);
    let itemIds = catalog.map((item) => item.id);
    let selectedViewport: ImageViewport = matchCarouselViewport();
    let saved = draftFromSource(readSource(editTarget), itemIds);
    let draft = cloneDraft(saved);
    let savedConstrained: Record<ImageViewport, ImageGridConstrainPercent> = resolveImageGridConstrained(readConstrainedSource(editTarget));
    let draftConstrained = { ...savedConstrained };
    let liveApply = false;
    const localHistory = createHistory();
    let unregisterHistoryScope: (() => void) | null = null;
    let historyReady = false;
    type HistorySnapshot = { draft: Draft; constrained: Record<ImageViewport, ImageGridConstrainPercent>; viewport: ImageViewport };
    let lastHistorySnapshot: HistorySnapshot | null = null;
    let openingSnapshot: HistorySnapshot | null = null;
    let dragItemId: string | null = null;
    const diskBaselines = new Map<string, Draft>();
    const constrainedBaselines = new Map<string, Record<ImageViewport, ImageGridConstrainPercent>>();

    const bp = () => draft.byViewport[selectedViewport];

    const pendingIdFor = (target: HTMLElement) =>
      devEditPendingId('carousel', target);

    const closePanel = () => {
      const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
      if (!panel || panel.hidden) return;
      panel.hidden = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', { detail: { panel } }));
    };

    const ensureOverride = () => {
      if (selectedViewport === 'desktop') return;
      const current = bp();
      if (current.overridden) return;
      const parent = parentViewport(selectedViewport)!;
      const inherited = draft.byViewport[parent];
      draft.byViewport[selectedViewport] = {
        heightMode: inherited.heightMode,
        maxHeightVh: inherited.maxHeightVh,
        scrollPinned: inherited.scrollPinned,
        dotsPlacement: inherited.dotsPlacement,
        visible: [...inherited.visible],
        overridden: true,
      };
    };

    const clearOverride = () => {
      if (selectedViewport === 'desktop') return;
      const parent = parentViewport(selectedViewport)!;
      const inherited = draft.byViewport[parent];
      draft.byViewport[selectedViewport] = {
        heightMode: inherited.heightMode,
        maxHeightVh: inherited.maxHeightVh,
        scrollPinned: inherited.scrollPinned,
        dotsPlacement: inherited.dotsPlacement,
        visible: [...inherited.visible],
        overridden: false,
      };
      if (selectedViewport === 'tablet' && !draft.byViewport.mobile.overridden) {
        draft.byViewport.mobile = {
          ...draft.byViewport.tablet,
          visible: [...draft.byViewport.tablet.visible],
          overridden: false,
        };
      }
    };

    const writeSettingsJson = (target: HTMLElement, next: Draft) => {
      const source = serializeCarouselSettings(next.orientation, next.byViewport, itemIds);
      const json = JSON.stringify(source);
      target.dataset.carouselSettings = json;
      target.dataset.devCarouselSettings = json;
    };

    const applyLayoutLive = (target: HTMLElement, visible: string[]) => {
      const visibleSet = new Set(visible);
      const track = target.querySelector<HTMLElement>('[data-carousel-track]');
      const strip = target.querySelector<HTMLElement>('[data-carousel-dot-strip]');
      const captionSlot = target.querySelector<HTMLElement>('[data-carousel-caption-slot]');
      if (!track) return;

      const slidesById = new Map(
        [...target.querySelectorAll<HTMLElement>('[data-carousel-slide][data-grid-item-id]')]
          .map((slide) => [slide.dataset.gridItemId || '', slide]),
      );
      const dotsById = new Map(
        [...target.querySelectorAll<HTMLElement>('[data-carousel-dot][data-carousel-item-id]')]
          .map((dot) => [dot.dataset.carouselItemId || '', dot]),
      );
      const captionsById = new Map(
        [...target.querySelectorAll<HTMLElement>('[data-carousel-caption][data-carousel-item-id]')]
          .map((caption) => [caption.dataset.carouselItemId || '', caption]),
      );

      const order = [
        ...visible,
        ...itemIds.filter((id) => !visibleSet.has(id)),
      ];

      order.forEach((id) => {
        const parked = !visibleSet.has(id);
        const slide = slidesById.get(id);
        if (slide) {
          if (parked) slide.dataset.carouselParked = 'true';
          else delete slide.dataset.carouselParked;
          track.append(slide);
        }
        const dot = dotsById.get(id);
        if (dot && strip) {
          if (parked) {
            dot.dataset.carouselParked = 'true';
            dot.setAttribute('aria-hidden', 'true');
            dot.tabIndex = -1;
          } else {
            delete dot.dataset.carouselParked;
            dot.removeAttribute('aria-hidden');
            dot.tabIndex = 0;
          }
          strip.append(dot);
        }
        const caption = captionsById.get(id);
        if (caption && captionSlot) {
          if (parked) caption.dataset.carouselParked = 'true';
          else delete caption.dataset.carouselParked;
          captionSlot.append(caption);
        }
      });

      target.dataset.devCarouselVisible = JSON.stringify(visible);
    };

    const applyToTarget = (target: HTMLElement, next: Draft, viewport: ImageViewport) => {
      const live = next.byViewport[viewport];
      writeSettingsJson(target, next);
      target.dataset.carouselTunerPreview = 'true';
      target.dataset.orientation = next.orientation;
      target.dataset.heightMode = live.heightMode;
      target.dataset.scrollPinned = live.scrollPinned ? 'true' : 'false';
      target.dataset.dotsPlacement = live.dotsPlacement;
      target.dataset.devCarouselDotsPlacement = live.dotsPlacement;
      target.dataset.devCarouselOrientation = next.orientation;
      target.dataset.devCarouselHeightMode = live.heightMode;
      target.dataset.devCarouselScrollPinned = live.scrollPinned ? 'true' : 'false';
      if (live.maxHeightVh) {
        target.style.setProperty('--project-carousel-max-vh', String(live.maxHeightVh));
        target.dataset.devCarouselMaxVh = String(live.maxHeightVh);
      } else {
        target.style.removeProperty('--project-carousel-max-vh');
        target.dataset.devCarouselMaxVh = '';
      }
      applyLayoutLive(target, live.visible);
      window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: target } }));
    };

    const snapshotDraft = () => ({ draft: cloneDraft(draft), constrained: { ...draftConstrained }, viewport: selectedViewport });
    const restoreDraftSnapshot = (snapshot: NonNullable<typeof lastHistorySnapshot>) => {
      draft = cloneDraft(snapshot.draft); draftConstrained = { ...snapshot.constrained }; selectedViewport = snapshot.viewport;
      lastHistorySnapshot = structuredClone(snapshot);
      const wasLive = liveApply; liveApply = true; renderDraft(); liveApply = wasLive;
    };
    const contentSnapshot = (snapshot: NonNullable<typeof lastHistorySnapshot>) => ({
      draft: snapshot.draft, constrained: snapshot.constrained,
    });

    const clearTunerPreview = (target: HTMLElement) => {
      delete target.dataset.carouselTunerPreview;
    };

    const applyLive = () => {
      if (!liveApply) return;
      applyToTarget(editTarget, draft, selectedViewport);
    };

    const applyConstrainedStyleTo = (
      target: HTMLElement,
      values: Record<ImageViewport, ImageGridConstrainPercent>,
    ) => {
      for (const part of imageGridConstrainedStyle(values).split(';')) {
        const colon = part.indexOf(':');
        if (colon < 0) continue;
        const key = part.slice(0, colon).trim();
        const value = part.slice(colon + 1).trim();
        if (key && value) target.style.setProperty(key, value);
      }
      target.dataset.devCarouselConstrained = JSON.stringify(values);
      target.querySelectorAll<HTMLElement>('[data-carousel-slide]').forEach((slide) => {
        slide.dataset.mobileBleedEligible = values.mobile === 100 && !slide.dataset.maxVh ? 'true' : 'false';
      });
    };

    const applyConstrainedLive = () => {
      if (!liveApply) return;
      applyConstrainedStyleTo(editTarget, draftConstrained);
    };

    const removeFromPage = (id: string) => {
      if (itemIds.length <= 1) {
        status.textContent = 'Keep at least one image, or delete the whole section.';
        return;
      }
      const ok = window.confirm(
        'Remove this image from the page?\n\nIt stays in the asset manager so you can reuse it later.',
      );
      if (!ok) return;

      const target = editTarget;
      const documentKey = target.dataset.devDocument || '';
      let carouselPath: Array<string | number> = [];
      try {
        carouselPath = JSON.parse(target.dataset.devCarouselPath || '[]');
      } catch {
        carouselPath = [];
      }
      if (!documentKey || !carouselPath.length) {
        status.textContent = 'This carousel is not wired for saving.';
        return;
      }

      const pendingId = pendingIdFor(target);
      const beforeCatalog = catalog.map((item) => ({ ...item }));
      const carouselBaseline = diskBaselines.has(pendingId)
        ? cloneDraft(diskBaselines.get(pendingId)!)
        : null;
      const revertDraft = carouselBaseline ?? cloneDraft(draft);
      const revertSettingsJson = JSON.stringify(
        serializeCarouselSettings(revertDraft.orientation, revertDraft.byViewport, itemIds),
      );
      const removedNodes = [...target.querySelectorAll<HTMLElement>(
        `[data-grid-item-id="${CSS.escape(id)}"], [data-carousel-item-id="${CSS.escape(id)}"]`,
      )].map((node) => ({
        node,
        parent: node.parentElement,
        next: node.nextElementSibling,
      }));

      catalog = catalog.filter((item) => item.id !== id);
      itemIds = catalog.map((item) => item.id);
      target.dataset.devCarouselItems = JSON.stringify(catalog);

      for (const viewport of IMAGE_VIEWPORTS) {
        draft.byViewport[viewport].visible = draft.byViewport[viewport].visible
          .filter((entry) => entry !== id);
        if (!draft.byViewport[viewport].visible.length) {
          draft.byViewport[viewport].visible = [...itemIds];
        }
      }
      saved = cloneDraft(draft);
      writeSettingsJson(target, draft);

      removedNodes.forEach(({ node }) => node.remove());

      stageDraft('Removed from page — Save in the page bar to write it to disk.');

      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: `media-remove:${devEditPendingId('carousel', target)}:${id}`,
          kind: 'media-remove',
          payload: {
            document: documentKey,
            action: 'removeMediaItem',
            path: carouselPath,
            itemId: id,
          },
          revert: () => {
            removedNodes.forEach(({ node, parent, next }) => {
              if (!parent) return;
              if (next && next.parentElement === parent) parent.insertBefore(node, next);
              else parent.append(node);
            });
            target.dataset.devCarouselItems = JSON.stringify(beforeCatalog);
            target.dataset.carouselSettings = revertSettingsJson;
            target.dataset.devCarouselSettings = revertSettingsJson;
            if (editTarget === target) {
              catalog = beforeCatalog.map((item) => ({ ...item }));
              itemIds = catalog.map((item) => item.id);
              saved = cloneDraft(revertDraft);
              draft = cloneDraft(revertDraft);
              renderDraft();
            }
            window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: target } }));
          },
        },
      }));

      renderDraft();
      window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: target } }));
      status.textContent = 'Removed from page — Save in the page bar to write it to disk.';
    };

    const makeThumb = (item: CatalogItem) => {
      const wrap = document.createElement('div');
      wrap.className = 'project-carousel-tuner__thumb-wrap';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'project-carousel-tuner__thumb';
      button.draggable = true;
      button.dataset.carouselItemId = item.id;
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
      removeButton.className = 'project-carousel-tuner__remove';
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
      button.className = 'project-carousel-tuner__add';
      button.setAttribute('aria-label', 'Add image to carousel');
      button.innerHTML = sizeIcon(plusIcon, 18);
      pageScope.listen(button, 'click', () => {
        const target = editTarget;
        const documentKey = target.dataset.devDocument || '';
        let path: Array<string | number> = [];
        try {
          path = JSON.parse(target.dataset.devCarouselPath || '[]');
        } catch {
          path = [];
        }
        if (!documentKey || !Array.isArray(path) || !path.length) {
          status.textContent = 'This carousel is not wired for saving.';
          return;
        }
        if (stageDraft('Staged — adding an image will save these carousel settings.')) {
          saved = cloneDraft(draft);
        }
        window.dispatchEvent(new CustomEvent('vcd:dev-carousel-image-picker-open', {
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

    const draftsEqual = (a: Draft, b: Draft) => {
      if (a.orientation !== b.orientation) return false;
      return IMAGE_VIEWPORTS.every((viewport) => {
        const left = a.byViewport[viewport];
        const right = b.byViewport[viewport];
        return left.overridden === right.overridden
          && left.heightMode === right.heightMode
          && left.maxHeightVh === right.maxHeightVh
          && left.scrollPinned === right.scrollPinned
          && left.dotsPlacement === right.dotsPlacement
          && left.visible.length === right.visible.length
          && left.visible.every((id, index) => id === right.visible[index]);
      });
    };

    const stageDraft = (message: string) => {
      const target = editTarget;
      const documentKey = target.dataset.devDocument;
      let carouselPath: Array<string | number> = [];
      try {
        carouselPath = JSON.parse(target.dataset.devCarouselPath || '[]');
      } catch {
        carouselPath = [];
      }
      if (!documentKey || !Array.isArray(carouselPath) || !carouselPath.length) {
        status.textContent = 'This carousel is not wired for saving.';
        return false;
      }

      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, cloneDraft(saved));
      }
      if (!constrainedBaselines.has(pendingId)) {
        constrainedBaselines.set(pendingId, { ...savedConstrained });
      }
      const baseline = cloneDraft(diskBaselines.get(pendingId)!);
      const constrainedBaseline = { ...constrainedBaselines.get(pendingId)! };

      liveApply = true;
      applyLive();
      applyConstrainedLive();
      const staged = cloneDraft(draft);
      const stagedConstrained = { ...draftConstrained };
      const source = serializeCarouselSettings(staged.orientation, staged.byViewport, itemIds);

      if (
        draftsEqual(staged, baseline)
        && JSON.stringify(stagedConstrained) === JSON.stringify(constrainedBaseline)
      ) {
        window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', {
          detail: { id: pendingId },
        }));
        status.textContent = message;
        return true;
      }

      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: pendingId,
          kind: 'carousel',
          payload: {
            document: documentKey,
            path: carouselPath,
            orientation: source.orientation,
            heightMode: source.heightMode ?? 'dynamic',
            maxHeightVh: source.maxHeightVh ?? 0,
            scrollPinned: source.scrollPinned === true,
            dotsPlacement: source.dotsPlacement ?? 'outside',
            visible: source.visible ?? [...itemIds],
            breakpoints: source.breakpoints ?? null,
            constrained: stagedConstrained,
          },
          revert: () => {
            applyToTarget(target, baseline, selectedViewport);
            applyConstrainedStyleTo(target, constrainedBaseline);
            if (editTarget === target) {
              saved = cloneDraft(baseline);
              draft = cloneDraft(baseline);
              savedConstrained = { ...constrainedBaseline };
              draftConstrained = { ...constrainedBaseline };
              renderDraft();
            }
          },
        },
      }));

      status.textContent = message;
      return true;
    };

    const moveItem = (id: string, destination: 'visible' | 'parking', beforeId: string | null) => {
      ensureOverride();
      const current = bp();
      const previous = [...current.visible];
      if (destination === 'parking') {
        if (current.visible.length <= 1 && current.visible.includes(id)) {
          status.textContent = 'Keep at least one image in the carousel.';
          return;
        }
        current.visible = current.visible.filter((entry) => entry !== id);
      } else {
        current.visible = insertIdAt(current.visible, id, beforeId);
      }
      if (
        previous.length === current.visible.length
        && previous.every((entry, index) => entry === current.visible[index])
      ) {
        return;
      }
      if (selectedViewport === 'tablet' && !draft.byViewport.mobile.overridden) {
        draft.byViewport.mobile = {
          ...draft.byViewport.tablet,
          visible: [...draft.byViewport.tablet.visible],
          overridden: false,
        };
      }
      renderDraft();
      stageDraft(
        destination === 'parking'
          ? 'Image parked — use Save in the page bar to write to disk.'
          : 'Images rearranged — use Save in the page bar to write to disk.',
      );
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
          ?.closest<HTMLElement>('.project-carousel-tuner__thumb');

        if (overThumb?.dataset.carouselItemId === id) return;

        if (destination === 'parking') {
          moveItem(id, 'parking', null);
          return;
        }

        if (overThumb) {
          moveItem(id, 'visible', overThumb.dataset.carouselItemId || null);
          return;
        }

        if (bp().visible.includes(id)) return;
        moveItem(id, 'visible', null);
      });
    };

    bindDropZone(visibleBoard, 'visible');
    bindDropZone(parkingBoard, 'parking');

    const renderBoard = () => {
      const byId = new Map(catalog.map((item) => [item.id, item]));
      const visible = bp().visible;
      const visibleSet = new Set(visible);
      visibleBoard.replaceChildren(
        makeAddThumb(),
        ...visible
          .map((id) => byId.get(id))
          .filter((item): item is CatalogItem => !!item)
          .map(makeThumb),
      );
      const parked = itemIds
        .filter((id) => !visibleSet.has(id))
        .map((id) => byId.get(id))
        .filter((item): item is CatalogItem => !!item);
      parkingBoard.replaceChildren(parkingHint, ...parked.map(makeThumb));
      parkingHint.hidden = parked.length > 0;
    };

    const renderDraft = (repaint = true) => {
      if (repaint) {
        orientationButtons.forEach((button) => {
          const active = button.dataset.carouselOrientation === draft.orientation;
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        viewportButtons.forEach((button) => {
          const active = button.dataset.carouselViewport === selectedViewport;
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        const live = bp();
        constrainedSelect.value = String(draftConstrained[selectedViewport]);
        heightSelect.value = live.heightMode;
        maxSelect.value = live.maxHeightVh ? String(live.maxHeightVh) : '';
        pinnedInput.checked = live.scrollPinned;
        dotsSelect.value = live.dotsPlacement;
        const showInherit = selectedViewport !== 'desktop' && !live.overridden;
        inheritNote.hidden = !showInherit;
        clearOverrideButton.hidden = true;
        renderBoard();
      }
      applyLive();
      applyConstrainedLive();
      const snapshot = snapshotDraft();
      if (historyReady && !localHistory.replaying && lastHistorySnapshot
        && JSON.stringify(lastHistorySnapshot) !== JSON.stringify(snapshot)) {
        const before = structuredClone(lastHistorySnapshot);
        const after = structuredClone(snapshot);
        localHistory.push({ label: 'Edit carousel', mergeKey: 'carousel-edit', undo: () => restoreDraftSnapshot(before), redo: () => restoreDraftSnapshot(after) });
      }
      lastHistorySnapshot = snapshot;
    };

    const selectTarget = (target: HTMLElement, live: boolean) => {
      if (editTarget && editTarget !== target) clearTunerPreview(editTarget);
      editTarget = target;
      if (makeSingleButton) makeSingleButton.hidden = !canConvertCarouselToImage(target);
      liveApply = live;
      localHistory.clear();
      historyReady = false;
      catalog = readCatalog(target);
      itemIds = catalog.map((item) => item.id);
      selectedViewport = matchCarouselViewport();
      const pendingId = pendingIdFor(target);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, draftFromSource(readSource(target), itemIds));
      }
      if (!constrainedBaselines.has(pendingId)) {
        constrainedBaselines.set(pendingId, resolveImageGridConstrained(readConstrainedSource(target)));
      }
      saved = draftFromSource(readSource(target), itemIds);
      draft = cloneDraft(saved);
      savedConstrained = resolveImageGridConstrained(readConstrainedSource(target));
      draftConstrained = { ...savedConstrained };
      renderDraft();
      openingSnapshot = snapshotDraft();
      lastHistorySnapshot = structuredClone(openingSnapshot);
      historyReady = live;
      unregisterHistoryScope?.();
      unregisterHistoryScope = live ? registerHistoryScope(tuner, localHistory, {
        owns: (target) => Boolean(target && tuner.contains(target)),
      }) : null;
      if (live) {
        status.textContent = 'Editing this carousel. Pick a breakpoint, then drag thumbnails to rearrange or park.';
      }
    };

    const saveDraft = () => {
      const target = editTarget;
      const beforePage = openingSnapshot ? structuredClone(openingSnapshot) : snapshotDraft();
      if (stageDraft('Staged — use Save in the page bar to write to disk.')) {
        const afterPage = snapshotDraft();
        if (!pageHistory.replaying && JSON.stringify(contentSnapshot(beforePage)) !== JSON.stringify(contentSnapshot(afterPage))) {
          const restorePage = (snapshot: typeof beforePage) => {
            const ids = readCatalog(target).map((item) => item.id);
            const source = serializeCarouselSettings(snapshot.draft.orientation, snapshot.draft.byViewport, ids);
            const pendingId = pendingIdFor(target);
            if (!diskBaselines.has(pendingId)) diskBaselines.set(pendingId, draftFromSource(readSource(target), ids));
            if (!constrainedBaselines.has(pendingId)) constrainedBaselines.set(pendingId, resolveImageGridConstrained(readConstrainedSource(target)));
            const baseline = diskBaselines.get(pendingId)!;
            const constrainedBaseline = constrainedBaselines.get(pendingId)!;
            applyToTarget(target, snapshot.draft, snapshot.viewport);
            applyConstrainedStyleTo(target, snapshot.constrained);
            if (target === editTarget) {
              saved = cloneDraft(snapshot.draft);
              draft = cloneDraft(snapshot.draft);
              savedConstrained = { ...snapshot.constrained };
              draftConstrained = { ...snapshot.constrained };
              selectedViewport = snapshot.viewport;
              openingSnapshot = structuredClone(snapshot);
              lastHistorySnapshot = structuredClone(snapshot);
              localHistory.clear();
              renderDraft();
            }
            if (baseline && draftsEqual(snapshot.draft, baseline)
              && (!constrainedBaseline || JSON.stringify(snapshot.constrained) === JSON.stringify(constrainedBaseline))) {
              window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id: pendingId } }));
              return;
            }
            window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', { detail: {
              id: pendingId, kind: 'carousel', payload: {
                document: target.dataset.devDocument,
                path: JSON.parse(target.dataset.devCarouselPath || '[]'),
                orientation: source.orientation, heightMode: source.heightMode ?? 'dynamic',
                maxHeightVh: source.maxHeightVh ?? 0, scrollPinned: source.scrollPinned === true,
                dotsPlacement: source.dotsPlacement ?? 'outside', visible: source.visible ?? ids,
                breakpoints: source.breakpoints ?? null, constrained: snapshot.constrained,
              }, revert: () => {
                if (!baseline) return;
                applyToTarget(target, baseline, snapshot.viewport);
                applyConstrainedStyleTo(target, constrainedBaseline);
                if (editTarget === target) {
                  saved = cloneDraft(baseline); draft = cloneDraft(baseline);
                  savedConstrained = { ...constrainedBaseline }; draftConstrained = { ...constrainedBaseline };
                  openingSnapshot = snapshotDraft(); lastHistorySnapshot = snapshotDraft();
                  localHistory.clear(); renderDraft();
                }
              },
            } }));
          };
          pageHistory.push({
            label: 'Edit image carousel',
            undo: () => restorePage(beforePage),
            redo: () => restorePage(afterPage),
          });
        }
        saved = cloneDraft(draft);
        savedConstrained = { ...draftConstrained };
        closePanel();
      }
    };

    pageScope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent) => {
      const trigger = event.detail?.trigger as HTMLElement | undefined;
      if (trigger?.dataset.devEditTrigger !== 'carousel') return;
      const target = trigger.closest<HTMLElement>('[data-dev-carousel-target]');
      if (target) selectTarget(target, true);
    }) as EventListener);
    pageScope.listen(makeSingleButton, 'click', () => {
      if (editTarget) window.dispatchEvent(new CustomEvent('vcd:dev-convert-carousel-to-image', { detail: editTarget }));
    });

    const revertToSaved = (repaint = true) => {
      if (!editTarget) return;
      draft = cloneDraft(saved);
      draftConstrained = { ...savedConstrained };
      localHistory.clear();
      lastHistorySnapshot = snapshotDraft();
      const wasLive = liveApply;
      liveApply = true;
      renderDraft(repaint);
      liveApply = wasLive;
    };

    const restoreOnClose = () => {
      if (!editTarget) return;
      revertToSaved(false);
      liveApply = false;
      clearTunerPreview(editTarget);
      applyCarouselViewportSettings(editTarget, matchCarouselViewport());
      window.dispatchEvent(new CustomEvent('vcd:carousel-refresh', { detail: { block: editTarget } }));
    };

    pageScope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      if (!panel || panel.dataset.devPanelKey !== 'carousel') return;
      restoreOnClose();
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-carousel-prepare-append', ((event: CustomEvent) => {
      if (event.detail?.target !== editTarget) return;
      closePanel();
    }) as EventListener);

    selectTarget(initialTarget, false);

    orientationButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const orientation = button.dataset.carouselOrientation as CarouselOrientation | undefined;
        if (!orientation || orientation === draft.orientation) return;
        draft.orientation = orientation;
        renderDraft();
        status.textContent = orientation === 'vertical'
          ? 'Scrolls up to down — unsaved changes.'
          : 'Scrolls left to right — unsaved changes.';
      });
    });

    viewportButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const viewport = button.dataset.carouselViewport as ImageViewport | undefined;
        if (!viewport || viewport === selectedViewport) return;
        selectedViewport = viewport;
        lastHistorySnapshot = snapshotDraft();
        renderDraft();
        status.textContent = `Editing ${viewport} settings.`;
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

    pageScope.listen(heightSelect, 'change', () => {
      ensureOverride();
      bp().heightMode = heightSelect.value as CarouselHeightMode;
      if (selectedViewport === 'tablet' && !draft.byViewport.mobile.overridden) {
        draft.byViewport.mobile.heightMode = bp().heightMode;
      }
      renderDraft();
      status.textContent = 'Block height changed — unsaved changes.';
    });

    pageScope.listen(maxSelect, 'change', () => {
      ensureOverride();
      bp().maxHeightVh = Number(maxSelect.value) || null;
      if (selectedViewport === 'tablet' && !draft.byViewport.mobile.overridden) {
        draft.byViewport.mobile.maxHeightVh = bp().maxHeightVh;
      }
      renderDraft();
      status.textContent = bp().maxHeightVh
        ? `Capped at ${bp().maxHeightVh}% of the screen — unsaved changes.`
        : 'Height cap off — unsaved changes.';
    });

    pageScope.listen(dotsSelect, 'change', () => {
      ensureOverride();
      bp().dotsPlacement = dotsSelect.value as CarouselDotsPlacement;
      if (selectedViewport === 'tablet' && !draft.byViewport.mobile.overridden) {
        draft.byViewport.mobile.dotsPlacement = bp().dotsPlacement;
      }
      renderDraft();
      status.textContent = 'Position dots moved — unsaved changes.';
    });

    pageScope.listen(pinnedInput, 'change', () => {
      ensureOverride();
      bp().scrollPinned = pinnedInput.checked;
      if (selectedViewport === 'tablet' && !draft.byViewport.mobile.overridden) {
        draft.byViewport.mobile.scrollPinned = bp().scrollPinned;
      }
      renderDraft();
      status.textContent = bp().scrollPinned
        ? 'Scroll advance on — saved, but not wired up yet.'
        : 'Scroll advance off — unsaved changes.';
    });

    pageScope.listen(clearOverrideButton, 'click', () => {
      clearOverride();
      renderDraft();
      status.textContent = `Cleared ${selectedViewport} override — unsaved changes.`;
    });

    pageScope.listen(saveButton, 'click', saveDraft);

    pageScope.listen(cancelButton, 'click', () => {
      restoreOnClose();
      closePanel();
      historyReady = false;
      unregisterHistoryScope?.(); unregisterHistoryScope = null;
    });

    pageScope.listen(revertButton, 'click', () => {
      revertToSaved();
      status.textContent = 'Reverted to the last saved carousel settings.';
    });

    pageScope.listen(window, 'vcd:dev-before-save', () => {
      if (liveApply && openingSnapshot && JSON.stringify(contentSnapshot(openingSnapshot)) !== JSON.stringify(contentSnapshot(snapshotDraft()))) saveDraft();
    });
    pageScope.listen(window, 'vcd:dev-has-draft', ((event: CustomEvent<{ dirty?: boolean }>) => {
      if (liveApply && openingSnapshot && JSON.stringify(contentSnapshot(snapshotDraft())) !== JSON.stringify(contentSnapshot(openingSnapshot))) event.detail.dirty = true;
    }) as EventListener);
    pageScope.listen(window, 'vcd:dev-pending-committed', ((event: CustomEvent<{ ids?: string[] }>) => {
      const ids = event.detail?.ids;
      if (ids?.length) {
        document.querySelectorAll<HTMLElement>('[data-dev-carousel-target]').forEach((target) => {
          const id = pendingIdFor(target);
          if (!ids.includes(id)) return;
          const targetItems = readCatalog(target).map((item) => item.id);
          diskBaselines.set(id, draftFromSource(readSource(target), targetItems));
          constrainedBaselines.set(id, resolveImageGridConstrained(readConstrainedSource(target)));
        });
      }
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-pending-reverted', (() => {
      diskBaselines.clear();
      constrainedBaselines.clear();
    }) as EventListener);
    pageScope.add(() => {
      unregisterHistoryScope?.();
      unregisterHistoryScope = null;
      delete tuner.dataset.initialized;
    });
  };

  document
    .querySelectorAll<HTMLElement>('[data-project-image-carousel-tuner]')
    .forEach(initProjectImageCarouselTuner);
  return () => pageScope.destroy();
});

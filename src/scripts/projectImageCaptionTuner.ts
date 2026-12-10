import { devEditPendingId } from './devEditTarget';
import { createHistory, pageHistory, registerHistoryScope } from '../lib/devHistory';
import {
  BELOW_IMAGE_CAPTION_REVEALS,
  DEFAULT_IMAGE_CAPTION_BELOW_ALIGN,
  DEFAULT_IMAGE_CAPTION_POSITION,
  DEFAULT_IMAGE_CAPTION_REVEALS,
  IMAGE_CAPTION_BELOW_ALIGNS,
  IMAGE_CAPTION_OVERLAY_POSITIONS,
  imageCaptionStyleClass,
  imageCaptionsHaveText,
  isBelowImageCaptionStyle,
  isImageCaptionReveal,
  matchImageCaptionViewport,
  resolveImageCaptionInk,
  resolveImageCaptionPosition,
  resolveImageCaptionReveals,
  resolveImageCaptionStyle,
  resolveImageCaptions,
  setImageCaptionAtViewport,
  setImageCaptionRevealAtViewport,
  type ImageCaptionBelowAlignId,
  type ImageCaptionInk,
  type ImageCaptionOverlayPositionId,
  type ImageCaptionPositionId,
  type ImageCaptionReveal,
  type ImageCaptionReveals,
  type ImageCaptionStyleId,
  type ImageCaptions,
} from '../lib/imageCaptions';
import { captionCornerConflictsWithChrome, syncNestedCarouselChrome } from '../lib/devEditChrome';
import { refreshProjectCropCovers } from '../lib/projectCropCover';
import type { ImageViewport } from '../lib/responsiveImage';
import { IMAGE_VIEWPORTS } from '../lib/responsiveImage';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';
import { isTap } from '../lib/devTouchSelection';

type CaptionBaseline = {
  captions: ImageCaptions;
  captionStyle: ImageCaptionStyleId;
  captionInk: ImageCaptionInk;
  captionPosition: ImageCaptionPositionId;
  captionReveals: ImageCaptionReveals;
};
type CaptionSelection = {
  surface: 'panel' | 'page';
  viewport: ImageViewport;
  anchor: number;
  focus: number;
  direction?: 'forward' | 'backward' | 'none';
};

export function bindProjectImageCaptionTuners() {
  return onPageLoad(() => {
  const pageScope = createPageScope();

  const initProjectImageCaptionTuner = (tuner: HTMLElement) => {
    if (tuner.dataset.initialized === 'true') return;
    tuner.dataset.initialized = 'true';

    const viewportButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-caption-viewport]'),
    ];
    const styleButtons = [
      ...tuner.querySelectorAll<HTMLButtonElement>('[data-caption-style]'),
    ];
    const positionSelect = tuner.querySelector<HTMLSelectElement>('[data-caption-position]');
    const revealSelect = tuner.querySelector<HTMLSelectElement>('[data-caption-reveal]');
    const backingSelect = tuner.querySelector<HTMLSelectElement>('[data-caption-backing]');
    const inkSelect = tuner.querySelector<HTMLSelectElement>('[data-caption-ink]');
    const textArea = tuner.querySelector<HTMLTextAreaElement>('[data-caption-text]');
    const status = tuner.querySelector<HTMLElement>('[data-caption-status]');
    const saveButton = tuner.querySelector<HTMLButtonElement>('[data-caption-save]');
    const cancelButton = tuner.querySelector<HTMLButtonElement>('[data-caption-cancel]');
    const revertButton = tuner.querySelector<HTMLButtonElement>('[data-caption-revert]');
    const clearButton = tuner.querySelector<HTMLButtonElement>('[data-caption-clear]');
    if (
      !viewportButtons.length ||
      !styleButtons.length ||
      !positionSelect ||
      !revealSelect ||
      !backingSelect ||
      !inkSelect ||
      !textArea ||
      !status ||
      !saveButton ||
      !revertButton ||
      !clearButton
    ) {
      return;
    }

    let editTarget: HTMLElement | null = null;
    let selectedViewport: ImageViewport = 'desktop';
    let draftCaptions: ImageCaptions = { desktop: '', tablet: '', mobile: '' };
    let draftStyle: ImageCaptionStyleId = 'blur';
    let draftBacking: ImageCaptionStyleId = 'blur';
    let draftInk: ImageCaptionInk = 'auto';
    let draftOverlayPosition: ImageCaptionOverlayPositionId = DEFAULT_IMAGE_CAPTION_POSITION;
    let draftBelowAlign: ImageCaptionBelowAlignId = DEFAULT_IMAGE_CAPTION_BELOW_ALIGN;
    let draftReveals: ImageCaptionReveals = { ...DEFAULT_IMAGE_CAPTION_REVEALS };
    let savedCaptions: ImageCaptions = { desktop: '', tablet: '', mobile: '' };
    let savedStyle: ImageCaptionStyleId = 'blur';
    let savedInk: ImageCaptionInk = 'auto';
    let savedReveals: ImageCaptionReveals = { ...DEFAULT_IMAGE_CAPTION_REVEALS };
    const diskBaselines = new Map<string, CaptionBaseline>();
    let syncingUi = false;
    let openingCaption: CaptionBaseline | null = null;
    let lastDraft: CaptionBaseline | null = null;
    let captionSession = false;
    let pendingSelection: CaptionSelection | null = null;
    let lastTextSelection: CaptionSelection | null = null;
    const localHistory = createHistory();
    const captureDraft = (): CaptionBaseline => ({
      captions: structuredClone(draftCaptions), captionStyle: draftStyle, captionInk: draftInk,
      captionPosition: activePosition(draftStyle), captionReveals: structuredClone(draftReveals),
    });
    const sameCaption = (left: CaptionBaseline, right: CaptionBaseline) => JSON.stringify(left) === JSON.stringify(right);
    const textOffset = (root: HTMLElement, node: Node, offset: number) => {
      const range = document.createRange();
      range.selectNodeContents(root);
      range.setEnd(node, offset);
      return range.toString().length;
    };
    const capturePageSelection = (node: HTMLElement, viewport: ImageViewport): CaptionSelection | null => {
      const selection = window.getSelection();
      if (!selection || !selection.anchorNode || !selection.focusNode || !node.contains(selection.anchorNode) || !node.contains(selection.focusNode)) return null;
      return {
        surface: 'page', viewport,
        anchor: textOffset(node, selection.anchorNode, selection.anchorOffset),
        focus: textOffset(node, selection.focusNode, selection.focusOffset),
      };
    };
    const capturePanelSelection = (viewport: ImageViewport): CaptionSelection => ({
      surface: 'panel', viewport,
      anchor: textArea.selectionStart ?? 0,
      focus: textArea.selectionEnd ?? 0,
      direction: textArea.selectionDirection ?? 'none',
    });
    const restoreSelection = (selection: CaptionSelection | undefined) => {
      if (!selection || !editTarget) return;
      if (selection.surface === 'panel') {
        textArea.focus({ preventScroll: true });
        textArea.setSelectionRange(selection.anchor, selection.focus, selection.direction);
        return;
      }
      const host = findCaptionHost(editTarget);
      const node = host?.querySelector<HTMLElement>(`[data-caption-bp="${selection.viewport}"]`);
      if (!node) return;
      const locate = (offset: number) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let remaining = offset;
        let current: Node | null = walker.nextNode();
        while (current) {
          const length = current.textContent?.length ?? 0;
          if (remaining <= length) return { node: current, offset: remaining };
          remaining -= length;
          current = walker.nextNode();
        }
        return { node, offset: node.childNodes.length };
      };
      const anchor = locate(selection.anchor);
      const focus = locate(selection.focus);
      node.focus({ preventScroll: true });
      const range = window.getSelection();
      range?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    };
    const restoreDraft = (value: CaptionBaseline, selection?: CaptionSelection, repaint = true) => {
      const positions = resolveDraftsFromRaw(value.captionPosition);
      draftCaptions = structuredClone(value.captions);
      draftStyle = value.captionStyle;
      if (!isBelowImageCaptionStyle(draftStyle)) draftBacking = draftStyle;
      draftInk = value.captionInk;
      draftOverlayPosition = positions.overlay;
      draftBelowAlign = positions.below;
      draftReveals = structuredClone(value.captionReveals);
      lastDraft = captureDraft();
      if (selection) selectedViewport = selection.viewport;
      if (editTarget) applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, { retainEmptyHost: captionSession, restoreFocusedText: true });
      if (repaint) renderFields();
      restoreSelection(selection);
      lastTextSelection = selection ?? null;
      pendingSelection = null;
    };
    const recordDraftHistory = (mergeKey?: string, beforeSelection?: CaptionSelection, afterSelection?: CaptionSelection) => {
      const after = captureDraft();
      const before = lastDraft;
      lastDraft = after;
      if (!captionSession || !before || sameCaption(before, after) || localHistory.replaying) return;
      if (mergeKey && lastTextSelection && beforeSelection
        && JSON.stringify(lastTextSelection) !== JSON.stringify(beforeSelection)) localHistory.breakGroup();
      localHistory.push({ label: 'Edit caption',
        mergeKey,
        undo: () => restoreDraft(before, beforeSelection), redo: () => restoreDraft(after, afterSelection),
      });
      lastTextSelection = afterSelection ?? null;
    };
    pageScope.add(registerHistoryScope(tuner, localHistory, {
      owns: (target) => Boolean(captionSession && target && editTarget && findCaptionHost(editTarget)?.contains(target)),
    }));


    const activePosition = (style: ImageCaptionStyleId): ImageCaptionPositionId =>
      isBelowImageCaptionStyle(style) ? draftBelowAlign : draftOverlayPosition;

    const resolveDraftsFromRaw = (raw: unknown) => ({
      overlay: resolveImageCaptionPosition(raw, 'blur') as ImageCaptionOverlayPositionId,
      below: resolveImageCaptionPosition(raw, 'below') as ImageCaptionBelowAlignId,
    });

    const rebuildPositionOptions = (style: ImageCaptionStyleId) => {
      const list = isBelowImageCaptionStyle(style)
        ? IMAGE_CAPTION_BELOW_ALIGNS
        : IMAGE_CAPTION_OVERLAY_POSITIONS;
      positionSelect.replaceChildren(
        ...list.map((entry) => {
          const option = document.createElement('option');
          option.value = entry.id;
          option.textContent = entry.label;
          return option;
        }),
      );
      positionSelect.value = activePosition(style);
    };

    const pendingIdFor = (target: HTMLElement) =>
      devEditPendingId('caption', target);

    const readTargetState = (target: HTMLElement): CaptionBaseline => {
      let captions = resolveImageCaptions({});
      try {
        const parsed = JSON.parse(target.dataset.devCaptions || '{}');
        captions = resolveImageCaptions({ captions: parsed });
      } catch {
      }
      let captionReveals = resolveImageCaptionReveals(undefined);
      try {
        const parsedReveals = JSON.parse(target.dataset.devCaptionReveals || 'null');
        captionReveals = resolveImageCaptionReveals(parsedReveals);
      } catch {
      }
      const host = findCaptionHost(target);
      if (host && !imageCaptionsHaveText(captions)) {
        const fromDom: Partial<ImageCaptions> = {};
        IMAGE_VIEWPORTS.forEach((viewport) => {
          const node = host.querySelector<HTMLElement>(`[data-caption-bp="${viewport}"]`);
          if (node) fromDom[viewport] = node.textContent ?? '';
        });
        captions = resolveImageCaptions({ captions: fromDom });
      }
      if (host) {
        captionReveals = resolveImageCaptionReveals({
          desktop: host.dataset.captionRevealDesktop as ImageCaptionReveal | undefined,
          tablet: host.dataset.captionRevealTablet as ImageCaptionReveal | undefined,
          mobile: host.dataset.captionRevealMobile as ImageCaptionReveal | undefined,
        });
      }
      const captionStyle = resolveImageCaptionStyle(
        target.dataset.devCaptionStyle || host?.dataset.captionStyle,
      );
      const rawPosition = target.dataset.devCaptionPosition || host?.dataset.captionPosition;
      return {
        captions,
        captionStyle,
        captionInk: resolveImageCaptionInk(target.dataset.devCaptionInk || host?.dataset.captionInk),
        captionPosition: resolveImageCaptionPosition(rawPosition, captionStyle),
        captionReveals,
      };
    };

    const findCaptionHost = (target: HTMLElement): HTMLElement | null => {
      const carousel = target.closest<HTMLElement>('[data-project-image-carousel]');
      const id = target.dataset.gridItemId;
      if (carousel && id) {
        const fromSlot = carousel.querySelector<HTMLElement>(
          `[data-carousel-caption-slot] [data-carousel-item-id="${CSS.escape(id)}"]`,
        );
        if (fromSlot) return fromSlot;
      }
      return target.querySelector<HTMLElement>('[data-project-image-caption]');
    };

    const resolveCaptionEditTarget = (captionNode: HTMLElement): HTMLElement | null => {
      const nested = captionNode.closest<HTMLElement>('[data-dev-image-target]');
      if (nested) return nested;

      const id = captionNode.dataset.carouselItemId;
      const carousel = captionNode.closest<HTMLElement>('[data-project-image-carousel]');
      if (!carousel || !id) return null;

      return carousel.querySelector<HTMLElement>(
        `[data-dev-image-target][data-grid-item-id="${CSS.escape(id)}"]`,
      );
    };

    const ensureCarouselCaptionSlot = (carousel: HTMLElement): HTMLElement => {
      let slot = carousel.querySelector<HTMLElement>('[data-carousel-caption-slot]');
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'project-image-carousel__caption-slot';
        slot.dataset.carouselCaptionSlot = '';
        carousel.append(slot);
      }
      slot.hidden = false;
      return slot;
    };

    const ensureCaptionHost = (
      target: HTMLElement,
      captionStyle: ImageCaptionStyleId = 'blur',
    ): HTMLElement => {
      let host = findCaptionHost(target);
      if (!host) {
        host = document.createElement('span');
        host.className = 'project-caption project-image-grid__caption';
        host.dataset.projectImageCaption = '';
        IMAGE_VIEWPORTS.forEach((viewport) => {
          const bp = document.createElement('span');
          bp.className = `project-image-grid__caption-bp project-image-grid__caption-bp--${viewport}`;
          bp.dataset.captionBp = viewport;
          host!.appendChild(bp);
        });
      }

      const carousel = target.closest<HTMLElement>('[data-project-image-carousel]');
      const isCarouselSlide = !!carousel && target.classList.contains('project-image-carousel__slide');
      const isBelow = isBelowImageCaptionStyle(captionStyle);

      if (isCarouselSlide && isBelow && carousel) {
        const slot = ensureCarouselCaptionSlot(carousel);
        const id = target.dataset.gridItemId || '';
        host.dataset.carouselCaption = '';
        host.dataset.carouselItemId = id;
        if (target.dataset.carouselParked === 'true') host.dataset.carouselParked = 'true';
        else delete host.dataset.carouselParked;
        if (host.parentElement !== slot) slot.appendChild(host);
      } else if (target.classList.contains('project-image-grid__item')) {
        delete host.dataset.carouselCaption;
        delete host.dataset.carouselItemId;
        delete host.dataset.carouselParked;
        host.classList.remove('is-active');
        host.style.removeProperty('opacity');
        host.style.removeProperty('width');
        host.style.removeProperty('max-width');
        host.style.removeProperty('pointer-events');
        host.style.removeProperty('top');
        delete host.dataset.capTrim;
        const frame = target.querySelector<HTMLElement>('.project-image-grid__frame');
        const slot = target.querySelector<HTMLElement>('.project-image-grid__below-slot');
        const parent = isBelow ? slot : frame;
        if (parent && host.parentElement !== parent) {
          parent.appendChild(host);
        } else if (!parent) {
          const addButton = target.querySelector('.dev-caption-add-trigger');
          if (addButton) addButton.before(host);
          else target.appendChild(host);
        }
      } else if (!host.isConnected) {
        const addButton = target.querySelector('.dev-caption-add-trigger');
        if (addButton) addButton.before(host);
        else target.appendChild(host);
      }

      return host;
    };

    const syncCaptionChromeButton = (
      target: HTMLElement,
      captions: ImageCaptions,
      captionStyle?: ImageCaptionStyleId,
    ) => {
      const button = target.querySelector<HTMLButtonElement>('.dev-caption-add-trigger');
      if (!button) return;
      const inDev = document.documentElement.classList.contains('is-dev-mode');
      const hasText = imageCaptionsHaveText(captions);
      const host = findCaptionHost(target);
      const hasHost = Boolean(host);
      const style = resolveImageCaptionStyle(
        captionStyle
          ?? target.dataset.devCaptionStyle
          ?? host?.dataset.captionStyle,
      );
      const position = resolveImageCaptionPosition(
        target.dataset.devCaptionPosition
          || host?.dataset.captionPosition,
        style,
      );
      const isBelow = isBelowImageCaptionStyle(style);
      const isCarouselSlide = target.classList.contains('project-image-carousel__slide');
      const liveHasText = captions[matchImageCaptionViewport()].length > 0;
      const needsFallback = inDev
        && hasText
        && (
          (isBelow && isCarouselSlide)
          || !liveHasText
          || (!isBelow && captionCornerConflictsWithChrome(target, position))
        );

      if (needsFallback) {
        button.hidden = false;
        button.textContent = 'Edit caption';
        button.dataset.captionAction = 'edit';
        button.dataset.captionChromeFallback = '';
        return;
      }

      delete button.dataset.captionChromeFallback;
      button.dataset.captionAction = 'add';
      button.textContent = 'Add caption';
      button.hidden = !inDev || hasText || hasHost;
    };

    const readCaptionsForTarget = (target: HTMLElement): ImageCaptions => {
      if (editTarget === target) return draftCaptions;
      try {
        return resolveImageCaptions({
          captions: JSON.parse(target.dataset.devCaptions || '{}'),
        });
      } catch {
        return resolveImageCaptions({});
      }
    };

    const syncAllCaptionChromeButtons = () => {
      syncNestedCarouselChrome();
      document.querySelectorAll<HTMLElement>('[data-dev-image-target]').forEach((target) => {
        syncCaptionChromeButton(target, readCaptionsForTarget(target));
      });
    };

    const applyCaptionsToTarget = (
      target: HTMLElement,
      captions: ImageCaptions,
      captionStyle: ImageCaptionStyleId,
      captionPosition: ImageCaptionPositionId,
      captionReveals: ImageCaptionReveals,
      captionInk: ImageCaptionInk,
      options?: { retainEmptyHost?: boolean; restoreFocusedText?: boolean },
    ) => {
      const effectiveReveals = isBelowImageCaptionStyle(captionStyle)
        ? BELOW_IMAGE_CAPTION_REVEALS
        : captionReveals;

      target.dataset.devCaptions = JSON.stringify(captions);
      target.dataset.devCaptionStyle = captionStyle;
      target.dataset.devCaptionInk = captionInk;
      target.dataset.devCaptionPosition = captionPosition;
      target.dataset.devCaptionReveals = JSON.stringify(effectiveReveals);

      const retainEmpty = options?.retainEmptyHost === true;
      if (!imageCaptionsHaveText(captions) && !retainEmpty) {
        const existing = findCaptionHost(target);
        existing?.remove();
        const carousel = target.closest<HTMLElement>('[data-project-image-carousel]');
        if (carousel) {
          window.dispatchEvent(new CustomEvent('vcd:carousel-sync-captions', { detail: { block: carousel } }));
        }
        syncCaptionChromeButton(target, captions, captionStyle);
        refreshProjectCropCovers(target.closest('.project-image-grid') ?? target);
        return;
      }

      const host = ensureCaptionHost(target, captionStyle);
      host.dataset.captionStyle = captionStyle;
      host.dataset.captionInk = captionInk;
      host.dataset.captionPosition = captionPosition;
      host.dataset.captionRevealDesktop = effectiveReveals.desktop;
      host.dataset.captionRevealTablet = effectiveReveals.tablet;
      host.dataset.captionRevealMobile = effectiveReveals.mobile;
      const isCarouselBelow = host.hasAttribute('data-carousel-caption');
      const wasActive = host.classList.contains('is-active');
      host.className = [
        'project-caption',
        isCarouselBelow ? 'project-image-carousel__caption' : 'project-image-grid__caption',
        imageCaptionStyleClass(captionStyle),
        isCarouselBelow && wasActive ? 'is-active' : '',
      ]
        .filter(Boolean)
        .join(' ');

      IMAGE_VIEWPORTS.forEach((viewport) => {
        const node = host.querySelector<HTMLElement>(`[data-caption-bp="${viewport}"]`);
        if (!node || (!options?.restoreFocusedText && node.ownerDocument.activeElement === node)) return;
        if (node.textContent !== captions[viewport]) {
          node.textContent = captions[viewport];
        }
      });

      const carousel = target.closest<HTMLElement>('[data-project-image-carousel]');
      if (carousel) {
        window.dispatchEvent(new CustomEvent('vcd:carousel-sync-captions', { detail: { block: carousel } }));
      }

      syncCaptionChromeButton(target, captions, captionStyle);
      refreshProjectCropCovers(target.closest('.project-image-grid') ?? target);
    };

    pageScope.listen(window, 'vcd:dev-media-captions-mount', ((event: CustomEvent<{ root: HTMLElement }>) => {
      const root = event.detail?.root;
      if (!root) return;
      const targets = [...root.querySelectorAll<HTMLElement>('[data-dev-image-target]')];
      if (root.matches('[data-dev-image-target]')) targets.unshift(root);
      targets.forEach((target) => {
        const captions = resolveImageCaptions({ captions: JSON.parse(target.dataset.devCaptions || '{}') });
        if (!imageCaptionsHaveText(captions)) return;
        const style = resolveImageCaptionStyle(target.dataset.devCaptionStyle);
        applyCaptionsToTarget(target, captions, style,
          resolveImageCaptionPosition(target.dataset.devCaptionPosition, style),
          resolveImageCaptionReveals(JSON.parse(target.dataset.devCaptionReveals || '{}')),
          resolveImageCaptionInk(target.dataset.devCaptionInk));
      });
    }) as EventListener);

    const removeEmptyCaptionHost = (target: HTMLElement | null) => {
      if (!target) return false;
      const captions = editTarget === target
        ? draftCaptions
        : (() => {
            try {
              return resolveImageCaptions({
                captions: JSON.parse(target.dataset.devCaptions || '{}'),
              });
            } catch {
              return resolveImageCaptions({});
            }
          })();
      if (imageCaptionsHaveText(captions)) return false;
      disableInlineEditing(target);
      findCaptionHost(target)?.remove();
      const carousel = target.closest<HTMLElement>('[data-project-image-carousel]');
      if (carousel) {
        window.dispatchEvent(new CustomEvent('vcd:carousel-sync-captions', { detail: { block: carousel } }));
      }
      if (editTarget === target) {
        draftCaptions = { desktop: '', tablet: '', mobile: '' };
        target.dataset.devCaptions = JSON.stringify(draftCaptions);
      }
      syncCaptionChromeButton(target, captions);
      return true;
    };

    const finalizeEmptyCaption = (target: HTMLElement | null) => {
      if (!removeEmptyCaptionHost(target)) return;
      if (target === editTarget) {
        const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
        if (panel && !panel.hidden) {
          panel.hidden = true;
          window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
            detail: { panel },
          }));
        }
      }
    };

    const isCaptionEditorSurface = (node: EventTarget | null) => {
      if (!(node instanceof Element)) return false;
      if (node.closest('[data-project-image-caption-tuner]')) return true;
      if (node.closest('[data-dev-panel-key="caption"]')) return true;
      if (node.closest('[data-project-image-caption]')) return true;
      return false;
    };

    const closePanel = () => {
      const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
      if (!panel || panel.hidden) return;
      panel.hidden = true;
      removeEmptyCaptionHost(editTarget);
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
        detail: { panel },
      }));
    };

    const openPanel = () => {
      const panel = tuner.closest<HTMLElement>('[data-dev-panel-key]');
      if (!panel) return;
      panel.hidden = false;
      window.dispatchEvent(new Event('resize'));
    };

    const renderViewportButtons = () => {
      viewportButtons.forEach((button) => {
        button.classList.toggle('is-active', button.dataset.captionViewport === selectedViewport);
      });
    };

    const focusOnPageCaption = (target: HTMLElement) => {
      const host = findCaptionHost(target);
      if (!host) return;
      const liveViewport = matchImageCaptionViewport();
      const node = host.querySelector<HTMLElement>(
        `[data-caption-bp="${liveViewport}"][contenteditable]`,
      );
      if (!node) return;
      node.focus();
      const range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };

    const renderFields = () => {
      syncingUi = true;
      styleButtons.forEach((button) => {
        const selected = (button.dataset.captionStyle === 'below') === isBelowImageCaptionStyle(draftStyle);
        button.classList.toggle('is-selected', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
      rebuildPositionOptions(draftStyle);
      revealSelect.value = draftReveals[selectedViewport];
      backingSelect.value = draftBacking;
      inkSelect.value = draftInk;
      textArea.value = draftCaptions[selectedViewport];
      const overlayOnly = !isBelowImageCaptionStyle(draftStyle);
      tuner.querySelectorAll<HTMLElement>('[data-caption-overlay-only]').forEach((el) => {
        el.hidden = !overlayOnly;
      });
      status.textContent = isBelowImageCaptionStyle(draftStyle)
        ? 'Below-image captions are always visible under the media (no hover settings).'
        : 'Text and show-mode cascade down: desktop updates tablet and mobile; tablet updates mobile.';
      syncingUi = false;
      renderViewportButtons();
    };

    const setDraftText = (text: string, viewport: ImageViewport = selectedViewport) => {
      const beforeSelection = pendingSelection;
      const pageNode = editTarget && findCaptionHost(editTarget)?.querySelector<HTMLElement>(`[data-caption-bp="${viewport}"]`);
      const afterSelection = !beforeSelection ? undefined : beforeSelection.surface === 'panel'
        ? capturePanelSelection(viewport)
        : pageNode ? capturePageSelection(pageNode, viewport) : beforeSelection;
      draftCaptions = setImageCaptionAtViewport(draftCaptions, viewport, text);
      if (editTarget) {
        applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }
      if (!syncingUi && textArea.ownerDocument.activeElement !== textArea) {
        textArea.value = draftCaptions[selectedViewport];
      }
      if (!syncingUi) {
        recordDraftHistory(`caption-text:${viewport}`, beforeSelection ?? undefined, afterSelection ?? undefined);
        pendingSelection = null;
      }
    };

    const notifyCarouselCaptions = (target: HTMLElement | null) => {
      const carousel = target?.closest<HTMLElement>('[data-project-image-carousel]');
      if (!carousel) return;
      window.dispatchEvent(new CustomEvent('vcd:carousel-sync-captions', { detail: { block: carousel } }));
    };

    const disableInlineEditing = (target: HTMLElement | null) => {
      if (!target) return;
      const host = findCaptionHost(target);
      if (!host) return;
      host.dataset.captionEditing = 'false';
      host.querySelectorAll<HTMLElement>('[data-caption-bp]').forEach((node) => {
        node.removeAttribute('contenteditable');
      });
      notifyCarouselCaptions(target);
    };

    const enableInlineEditing = (target: HTMLElement) => {
      document.querySelectorAll<HTMLElement>('[data-dev-image-target]').forEach((candidate) => {
        if (candidate !== target) disableInlineEditing(candidate);
      });

      if (!imageCaptionsHaveText(draftCaptions) && !findCaptionHost(target)) {
        return;
      }

      const host = ensureCaptionHost(target, draftStyle);
      host.dataset.captionEditing = 'true';
      const liveViewport = matchImageCaptionViewport();
      host.querySelectorAll<HTMLElement>('[data-caption-bp]').forEach((node) => {
        const bp = node.dataset.captionBp as ImageViewport | undefined;
        if (bp === liveViewport) {
          try {
            node.contentEditable = 'plaintext-only';
            if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true';
          } catch {
            node.contentEditable = 'true';
          }
        } else {
          node.removeAttribute('contenteditable');
        }
      });
      notifyCarouselCaptions(target);
    };

    const selectTarget = (target: HTMLElement, options?: { seedEmpty?: boolean }) => {
      const switching = editTarget !== target || !captionSession;
      if (switching) {
        openingCaption = structuredClone(readTargetState(target));
        localHistory.clear();
        lastDraft = null;
        pendingSelection = null;
        lastTextSelection = null;
      }
      captionSession = true;
      if (switching && editTarget) {
        finalizeEmptyCaption(editTarget);
      }
      editTarget = target;
      const state = readTargetState(target);

      if (switching) {
        const host = findCaptionHost(target);
        const rawPosition = target.dataset.devCaptionPosition || host?.dataset.captionPosition;
        const drafts = resolveDraftsFromRaw(rawPosition);
        savedCaptions = structuredClone(state.captions);
        savedStyle = state.captionStyle;
        savedInk = state.captionInk;
        savedReveals = structuredClone(
          isBelowImageCaptionStyle(state.captionStyle)
            ? BELOW_IMAGE_CAPTION_REVEALS
            : state.captionReveals,
        );
        draftCaptions = structuredClone(state.captions);
        draftStyle = state.captionStyle;
        draftBacking = isBelowImageCaptionStyle(draftStyle) ? 'blur' : draftStyle;
        draftInk = state.captionInk;
        draftOverlayPosition = drafts.overlay;
        draftBelowAlign = drafts.below;
        draftReveals = structuredClone(savedReveals);
      }

      if (options?.seedEmpty && !imageCaptionsHaveText(draftCaptions)) {
        draftCaptions = { desktop: '', tablet: '', mobile: '' };
        draftReveals = { ...DEFAULT_IMAGE_CAPTION_REVEALS };
        applyCaptionsToTarget(target, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }

      selectedViewport = matchImageCaptionViewport();
      if (switching) lastDraft = captureDraft();
      renderFields();
      openPanel();
      enableInlineEditing(target);

      if (options?.seedEmpty) {
        pageScope.frame(() => {
          focusOnPageCaption(target);
        });
      }
    };

    styleButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        if (syncingUi) return;
        const next = button.dataset.captionStyle;
        if (!next) return;
        const nextStyle = next === 'below' ? 'below' : draftBacking;
        const leavingOverlay = !isBelowImageCaptionStyle(draftStyle)
          && isBelowImageCaptionStyle(nextStyle);
        draftStyle = nextStyle;
        if (leavingOverlay) {
          draftBelowAlign = resolveImageCaptionPosition(
            draftOverlayPosition,
            'below',
          ) as ImageCaptionBelowAlignId;
        }
        if (isBelowImageCaptionStyle(draftStyle)) {
          draftReveals = { ...BELOW_IMAGE_CAPTION_REVEALS };
        }
        if (editTarget) {
          applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
            retainEmptyHost: true,
          });
        }
        recordDraftHistory();
        renderFields();
      });
    });

    pageScope.listen(backingSelect, 'change', () => {
      if (syncingUi) return;
      draftBacking = resolveImageCaptionStyle(backingSelect.value);
      draftStyle = draftBacking;
      if (editTarget) {
        applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }
      recordDraftHistory();
      renderFields();
    });

    pageScope.listen(inkSelect, 'change', () => {
      if (syncingUi) return;
      draftInk = resolveImageCaptionInk(inkSelect.value);
      if (editTarget) {
        applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }
      recordDraftHistory();
      renderFields();
    });

    pageScope.listen(positionSelect, 'change', () => {
      if (syncingUi) return;
      const resolved = resolveImageCaptionPosition(positionSelect.value, draftStyle);
      if (isBelowImageCaptionStyle(draftStyle)) {
        draftBelowAlign = resolved as ImageCaptionBelowAlignId;
      } else {
        draftOverlayPosition = resolved as ImageCaptionOverlayPositionId;
      }
      if (editTarget) {
        applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }
      recordDraftHistory();
      renderFields();
    });

    pageScope.listen(revealSelect, 'change', () => {
      if (syncingUi) return;
      const next = revealSelect.value;
      if (!isImageCaptionReveal(next)) return;
      draftReveals = setImageCaptionRevealAtViewport(draftReveals, selectedViewport, next);
      if (editTarget) {
        applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }
      recordDraftHistory();
      renderFields();
    });

    pageScope.listen(textArea, 'input', () => {
      if (syncingUi) return;
      setDraftText(textArea.value, selectedViewport);
    });
    pageScope.listen(textArea, 'beforeinput', (event) => {
      if (!captionSession || textArea.ownerDocument.activeElement !== textArea) return;
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') return;
      pendingSelection = capturePanelSelection(selectedViewport);
    });

    viewportButtons.forEach((button) => {
      pageScope.listen(button, 'click', () => {
        const next = button.dataset.captionViewport as ImageViewport | undefined;
        if (!next || !IMAGE_VIEWPORTS.includes(next)) return;
        selectedViewport = next;
        renderFields();
      });
    });

    pageScope.listen(clearButton, 'click', () => {
      draftCaptions = { desktop: '', tablet: '', mobile: '' };
      if (editTarget) {
        applyCaptionsToTarget(editTarget, draftCaptions, draftStyle, activePosition(draftStyle), draftReveals, draftInk, {
          retainEmptyHost: true,
        });
      }
      recordDraftHistory();
      renderFields();
      textArea.focus();
      status.textContent = 'Caption cleared — keep typing, or click away to show Add caption.';
    });

    const revertToSaved = (repaint = true) => {
      if (!editTarget || !openingCaption) return;
      restoreDraft(openingCaption, undefined, repaint);
      localHistory.clear();
    };

    pageScope.listen(cancelButton, 'click', () => {
      revertToSaved(false);
      closePanel();
    });

    pageScope.listen(revertButton, 'click', () => {
      revertToSaved();
      status.textContent = 'Reverted to last saved caption.';
    });

    pageScope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      if (!panel || panel.dataset.devPanelKey !== 'caption') return;
      captionSession = false;
      revertToSaved(false);
    }) as EventListener);

    const saveDraft = () => {
      if (!editTarget) return;
      const before = structuredClone(openingCaption ?? readTargetState(editTarget));
      const documentKey = editTarget.dataset.devDocument || '';
      let imagePath: Array<string | number> = [];
      try {
        imagePath = JSON.parse(editTarget.dataset.devImagePath || '[]');
      } catch {
        status.textContent = 'That image path is not editable.';
        return;
      }
      if (!documentKey || !Array.isArray(imagePath) || !imagePath.length) {
        status.textContent = 'That image is not editable.';
        return;
      }

      const pendingId = pendingIdFor(editTarget);
      if (!diskBaselines.has(pendingId)) {
        diskBaselines.set(pendingId, {
          captions: structuredClone(savedCaptions),
          captionStyle: savedStyle,
          captionInk: savedInk,
          captionPosition: activePosition(savedStyle),
          captionReveals: structuredClone(savedReveals),
        });
      }
      const baseline = structuredClone(diskBaselines.get(pendingId)!);
      const stagedCaptions = structuredClone(draftCaptions);
      const stagedStyle = draftStyle;
      const stagedInk = draftInk;
      const stagedPosition = activePosition(draftStyle);
      const stagedReveals = structuredClone(
        isBelowImageCaptionStyle(draftStyle) ? BELOW_IMAGE_CAPTION_REVEALS : draftReveals,
      );
      const target = editTarget;

      applyCaptionsToTarget(target, stagedCaptions, stagedStyle, stagedPosition, stagedReveals, stagedInk);
      savedCaptions = structuredClone(stagedCaptions);
      savedStyle = stagedStyle;
      savedInk = stagedInk;
      savedReveals = structuredClone(stagedReveals);

      window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', {
        detail: {
          id: pendingId,
          kind: 'caption',
          payload: {
            document: documentKey,
            path: imagePath,
            captions: stagedCaptions,
            captionStyle: stagedStyle,
            captionInk: stagedInk,
            captionPosition: stagedPosition,
            captionReveal: stagedReveals,
            clear: !imageCaptionsHaveText(stagedCaptions),
          },
          revert: () => {
            const drafts = resolveDraftsFromRaw(baseline.captionPosition);
            applyCaptionsToTarget(
              target,
              baseline.captions,
              baseline.captionStyle,
              baseline.captionPosition,
              baseline.captionReveals,
              baseline.captionInk,
            );
            if (editTarget === target) {
              savedCaptions = structuredClone(baseline.captions);
              savedStyle = baseline.captionStyle;
              savedInk = baseline.captionInk;
              savedReveals = structuredClone(baseline.captionReveals);
              draftCaptions = structuredClone(baseline.captions);
              draftStyle = baseline.captionStyle;
              if (!isBelowImageCaptionStyle(draftStyle)) draftBacking = draftStyle;
              draftInk = baseline.captionInk;
              draftOverlayPosition = drafts.overlay;
              draftBelowAlign = drafts.below;
              draftReveals = structuredClone(baseline.captionReveals);
              renderFields();
            }
          },
        },
      }));

      const after = structuredClone(readTargetState(target));
      openingCaption = after;
      lastDraft = captureDraft();
      localHistory.clear();
      if (!pageHistory.replaying && !sameCaption(before, after)) {
        const restore = (value: CaptionBaseline) => {
          if (!target.isConnected) throw new Error('Restore this image before restoring its caption.');
          const id = pendingIdFor(target);
          if (!diskBaselines.has(id)) diskBaselines.set(id, structuredClone(readTargetState(target)));
          const disk = structuredClone(diskBaselines.get(id)!);
          const apply = (snapshot: CaptionBaseline) => {
            applyCaptionsToTarget(target, snapshot.captions, snapshot.captionStyle, snapshot.captionPosition, snapshot.captionReveals, snapshot.captionInk);
            if (editTarget === target) {
              openingCaption = structuredClone(snapshot);
              restoreDraft(snapshot);
              savedCaptions = structuredClone(snapshot.captions);
              savedStyle = snapshot.captionStyle;
              savedInk = snapshot.captionInk;
              savedReveals = structuredClone(snapshot.captionReveals);
            }
          };
          apply(value);
          if (sameCaption(disk, value)) {
            window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id } }));
          } else {
            window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', { detail: {
              id, kind: 'caption', payload: {
                document: target.dataset.devDocument,
                path: JSON.parse(target.dataset.devImagePath || '[]'),
                captions: structuredClone(value.captions), captionStyle: value.captionStyle, captionInk: value.captionInk,
                captionPosition: value.captionPosition, captionReveal: structuredClone(value.captionReveals),
                clear: !imageCaptionsHaveText(value.captions),
              }, revert: () => apply(disk),
            } }));
          }
        };
        pageHistory.push({ label: 'Edit caption', undo: () => restore(before), redo: () => restore(after) });
      }
      status.textContent = 'Staged — use Save in the page bar to write to disk.';
      closePanel();
      if (imageCaptionsHaveText(stagedCaptions)) {
        enableInlineEditing(target);
      }
    };
    pageScope.listen(saveButton, 'click', saveDraft);
    pageScope.listen(window, 'vcd:dev-before-save', () => {
      if (captionSession && openingCaption && !sameCaption(openingCaption, captureDraft())) saveDraft();
    });
    pageScope.listen(window, 'vcd:dev-has-draft', ((event: CustomEvent<{ dirty: boolean }>) => {
      if (captionSession && openingCaption && !sameCaption(openingCaption, captureDraft())) event.detail.dirty = true;
    }) as EventListener);

    pageScope.listen(document, 'focusin', (event) => {
      const focused = event.target instanceof Element ? event.target : null;
      const grid = focused?.closest<HTMLElement>('.dev-grid-edit-target');
      if (grid) syncNestedCarouselChrome(grid);
      if (!editTarget) return;
      if (isCaptionEditorSurface(event.target)) return;
      if (!imageCaptionsHaveText(draftCaptions)) {
        finalizeEmptyCaption(editTarget);
      }
    });

    pageScope.listen(document,
      'pointerdown',
      (event) => {
        if (!editTarget) return;
        if (isCaptionEditorSurface(event.target)) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest(`[data-dev-image-target]`) === editTarget) {
          if (target.closest('[data-dev-edit-trigger="caption"]')) return;
        }
        if (!imageCaptionsHaveText(draftCaptions)) {
          finalizeEmptyCaption(editTarget);
        }
      },
      true,
    );

    pageScope.listen(document, 'input', (event) => {
      const node = event.target as HTMLElement | null;
      if (!(node instanceof HTMLElement)) return;
      if (!node.matches('[data-caption-bp][contenteditable]')) return;
      if (node.ownerDocument.activeElement !== node) return;
      const target = resolveCaptionEditTarget(node.closest<HTMLElement>('[data-project-image-caption]') ?? node);
      if (!target || target !== editTarget) return;
      const bp = (node.dataset.captionBp || matchImageCaptionViewport()) as ImageViewport;
      setDraftText(node.textContent ?? '', bp);
    });
    pageScope.listen(document, 'beforeinput', (event) => {
      if (!captionSession) return;
      if (!(event.target instanceof HTMLElement) || !event.target.matches('[data-caption-bp][contenteditable]')) return;
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') return;
      const node = event.target;
      if (node.ownerDocument.activeElement !== node) return;
      const target = resolveCaptionEditTarget(node.closest<HTMLElement>('[data-project-image-caption]') ?? node);
      if (!target || target !== editTarget) return;
      pendingSelection = capturePageSelection(node, (node.dataset.captionBp || matchImageCaptionViewport()) as ImageViewport);
    }, true);

    pageScope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent) => {
      const panel = event.detail?.panel as HTMLElement | undefined;
      const trigger = event.detail?.trigger as HTMLElement | undefined;
      if (!panel || panel.dataset.devPanelKey !== 'caption' || !trigger) return;
      const target = trigger.closest<HTMLElement>('[data-dev-image-target]');
      if (!target) return;
      selectTarget(target, {
        seedEmpty: trigger.dataset.captionAction !== 'edit'
          && trigger.classList.contains('dev-caption-add-trigger'),
      });
    }) as EventListener);

    const openCaptionAt = (node: HTMLElement | null) => {
      if (!document.documentElement.classList.contains('is-dev-mode') || !node) return;
      if (node.closest('[data-dev-edit-trigger]')) return;
      if (node.closest('[data-dev-panel-key="caption"]')) return;
      const captionNode = node.closest<HTMLElement>('[data-project-image-caption]');
      if (!captionNode) return;
      const target = resolveCaptionEditTarget(captionNode);
      if (!target) return;

      selectTarget(target);
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-open', {
        detail: {
          trigger: captionNode,
          panel: tuner.closest('[data-dev-panel-key]'),
        },
      }));
      const live = matchImageCaptionViewport();
      selectedViewport = live;
      renderFields();
    };

    let touchPress: { x: number; y: number; t: number } | null = null;
    pageScope.listen(document, 'pointerdown', (event) => {
      if (event.pointerType === 'touch') {
        touchPress = { x: event.clientX, y: event.clientY, t: event.timeStamp };
        return;
      }
      openCaptionAt(event.target as HTMLElement | null);
    }, true);
    pageScope.listen(document, 'pointerup', (event) => {
      const press = touchPress;
      touchPress = null;
      if (!press || event.pointerType !== 'touch' || !isTap(press, { x: event.clientX, y: event.clientY, t: event.timeStamp })) return;
      openCaptionAt(event.target as HTMLElement | null);
    }, true);

    pageScope.listen(window, 'vcd:dev-pending-committed', ((event: CustomEvent<{ ids?: string[] }>) => {
      for (const id of event.detail?.ids ?? [...diskBaselines.keys()]) diskBaselines.delete(id);
      if (!editTarget || (event.detail?.ids && !event.detail.ids.includes(pendingIdFor(editTarget)))) return;
      diskBaselines.set(pendingIdFor(editTarget), {
        captions: structuredClone(savedCaptions),
        captionStyle: savedStyle,
        captionInk: savedInk,
        captionPosition: activePosition(savedStyle),
        captionReveals: structuredClone(savedReveals),
      });
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-pending-reverted', (() => {
      diskBaselines.clear();
    }) as EventListener);

    pageScope.listen(window, 'vcd:dev-mode-change', ((event: CustomEvent<{ active?: boolean }>) => {
      if (!event.detail?.active) {
        document.querySelectorAll<HTMLElement>('[data-dev-image-target]').forEach((target) => {
          disableInlineEditing(target);
        });
        closePanel();
        editTarget = null;
      }
      pageScope.frame(() => syncAllCaptionChromeButtons());
    }) as EventListener);

    pageScope.listen(window, 'resize', () => {
      if (!document.documentElement.classList.contains('is-dev-mode')) return;
      if (editTarget) enableInlineEditing(editTarget);
      syncAllCaptionChromeButtons();
    });
    pageScope.listen(window, 'vcd:dev-carousel-media-appended', () => {
      pageScope.frame(() => syncAllCaptionChromeButtons());
    });

    pageScope.listen(document,
      'pointerover',
      (event) => {
        if (!document.documentElement.classList.contains('is-dev-mode')) return;
        const target = (event.target as HTMLElement | null)?.closest?.('[data-dev-image-target]');
        if (!(target instanceof HTMLElement)) return;
        const grid = target.closest<HTMLElement>('.dev-grid-edit-target');
        if (grid) syncNestedCarouselChrome(grid);
        syncCaptionChromeButton(target, readCaptionsForTarget(target));
      },
      true,
    );

    pageScope.frame(() => syncAllCaptionChromeButtons());
  };

  document
    .querySelectorAll<HTMLElement>('[data-project-image-caption-tuner]')
    .forEach(initProjectImageCaptionTuner);
  pageScope.add(() => {
    document.querySelectorAll<HTMLElement>('[data-project-image-caption-tuner]').forEach((tuner) => {
      delete tuner.dataset.initialized;
    });
  });
  return () => pageScope.destroy();
  });
}

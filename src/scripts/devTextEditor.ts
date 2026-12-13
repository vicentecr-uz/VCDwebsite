import { clampToViewport } from '../lib/floatingLayer';
import { scrollToEditorBlock } from '../lib/sectionScroll';
import { sabiDocsPages } from '../lib/sabi-docs-pages';
import { applyInlineMark } from '../lib/devInlineMarks';
import { syncInlineSidenotes } from './inlineSidenotes';
import { createFormatBarPositioner } from './devFormatBarPosition';
import { syncEmptyZoneState as syncEmptyPages } from './devEmptyPage';
import { replaceConvertedBlock } from './devBlockIdentity';
import { createSectionCommands, isRailSectionType, projectStackClassName, type RailSectionType, type InsertableSectionType, type EditableTextState, type EditableSpacingState, type EditableIntroHeightState, type PendingMediaChange, type PendingSectionDelete } from './devSectionCommands';
import { type EditableTextValue, createParagraphPlaceholderBreak, fillParagraph, readValue, valuesMatch, renderValue, placeCaretInParagraph, ensureParagraphSelection, materializeParagraphs, paragraphsInRange, createTextFieldBinder, collectTextHistory, pushFieldHistory } from './devTextFields';
import { bindProjectAwardEditors } from './projectAwardEditor';
import { initProjectDetailsEditor } from './projectDetailsEditor';
import { normalizeHref } from '../lib/normalizeHref.mjs';
import { supportsProjectList } from '../lib/projectLists.mjs';
import { editsRemovedMedia, sectionEditTarget, withDevEditTarget } from './devEditTarget';
import { PARAGRAPH_PLACEHOLDER_ATTRIBUTE, paragraphTextWrap, refreshParagraphWrapping, normalizeTextWrap, serializeInlineHtml, readParagraphsValue, readPlainDomText, escapeTextHtml } from '../lib/devTextDom';
import { installHistoryShortcuts, pageHistory } from '../lib/devHistory';
import {
  initMountedSectionCovers,
  isDevContentEditing,
  mountInsertedSection,
  syncDevModeOnSection,
} from './devSectionMount';
import {
  initDevSectionOutlineSync,
  disposeDevSectionOutlineSync,
  getDevSectionOutline,
  setDevSectionOutline,
  syncDevSectionOutlineSidebar,
  remapDevSectionOutlineId,
} from './devSectionOutlineSync';
import { normalizeOutline } from '../lib/projectOutline';
import {
  buildIndexMapFromOrder,
  getDropZone,
  canDuplicateSection,
  getSectionRootsInDomOrder,
  remapSectionPaths,
  resetSectionOrderIds,
} from './devSectionPaths';
import plusIcon from 'lucide-static/icons/plus.svg?raw';
import rotateIcon from 'lucide-static/icons/rotate-ccw.svg?raw';
import { sizeIcon } from '../lib/icons';
import {
  projectStackClass,
  resolveProjectStackSpacing,
  reorderProjectStackSpacingSeams,
  setProjectStackSpacingAtViewport,
  type ProjectStackSpacingResolved,
  type ProjectStackSpacingValue,
  type ProjectStackSpacingViewport,
} from '../lib/projectStack';
import { restoreCarouselActiveItem } from '../lib/projectImageCarousel';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';
import { TOUCH_SELECTION_EVENT } from '../lib/devTouchSelection';
import {
  spacingButtonsHtml, pinGapToolbar as pinGapToolbarTop, unpinGapToolbar,
  GAP_ENTRY_RADIUS as SPACING_ENTRY_RADIUS_PX, GAP_RETENTION_RADIUS as SPACING_RETENTION_RADIUS_PX,
  GAP_INTENT_DELAY as SPACING_INTENT_DELAY_MS, GAP_FAST_POINTER as SPACING_FAST_POINTER_PX_PER_MS,
} from '../lib/gapSpacingControl';
import { siteDrawMode } from '../lib/siteDrawMode';

export const mountDevTextEditor = () => onPageLoad(() => {
  const pageScope = createPageScope();
  type SpacingValue = ProjectStackSpacingValue;
  type SpacingMap = ProjectStackSpacingResolved;

  const RAIL_SECTION_LABELS: Record<string, string> = {
    divider: 'Divider',
    projectTitle: 'Title',
    projectDescription: 'Description',
    projectContributions: 'Contributions',
    projectOutline: 'On this page',
  };
  const cloneSpacing = (value: SpacingMap): SpacingMap => ({ ...value });
  const spacingEqual = (left: SpacingMap, right: SpacingMap) => (
    left.desktop === right.desktop && left.tablet === right.tablet && left.mobile === right.mobile
  );
  const currentSpacingViewport = (): ProjectStackSpacingViewport => {
    if (window.innerWidth <= 767) return 'mobile';
    if (window.innerWidth <= 991) return 'tablet';
    return 'desktop';
  };

  const spacingParentViewport = (viewport: ProjectStackSpacingViewport): ProjectStackSpacingViewport | null => {
    if (viewport === 'tablet') return 'desktop';
    if (viewport === 'mobile') return 'tablet';
    return null;
  };

  const isSpacingStackParent = (el: HTMLElement | null): el is HTMLElement =>
    Boolean(
      el && (
        el.hasAttribute('data-dev-project-drop-zone') ||
        el.classList.contains('project-page__main')
      ),
    );

  const isPageTopSpacingBlock = (element: HTMLElement) => {
    const parent = element.parentElement;
    if (!isSpacingStackParent(parent)) return false;
    const siblings = [...parent.children].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.hasAttribute('data-dev-spacing-document'),
    );
    return siblings[0] === element;
  };

  const isPageBottomSpacingBlock = (element: HTMLElement) => {
    const parent = element.parentElement;
    if (!isSpacingStackParent(parent)) return false;
    const siblings = [...parent.children].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.hasAttribute('data-dev-spacing-document'),
    );
    return siblings.at(-1) === element;
  };

  const suppressGalleryPageTopSpacing = (element: HTMLElement, pageTop: boolean) => {
    if (!pageTop) return false;
    const documentKey = element.dataset.devSpacingDocument;
    if (documentKey !== 'home' && documentKey !== 'play') return false;
    return element.dataset.devIntro === 'true';
  };

  let editorAbortController: AbortController | null = null;
  let branchUpdatePollTimer: ReturnType<typeof setInterval> | null = null;

  const applySpacingClass = (element: HTMLElement, spacing: SpacingMap) => {
    const active = spacing[currentSpacingViewport()];
    const desktopClasses = projectStackClass(spacing).split(/\s+/)
      .filter((name) => name !== `project-stack--${spacing.desktop}`);
    element.className = element.className
      .split(/\s+/)
      .filter((name) => !/^project-stack--(?:half|related|group|section|major|none|tablet-|mobile-)/.test(name))
      .concat(`project-stack--${active}`, desktopClasses)
      .filter(Boolean)
      .join(' ');
    element.dataset.devSpacingValue = active;
    element.dataset.devSpacingValues = JSON.stringify(spacing);
  };

  const followsHiddenTitle = (element: HTMLElement) => {
    const prev = element.previousElementSibling;
    if (!(prev instanceof HTMLElement)) return false;
    const title = prev.querySelector<HTMLElement>(':scope > .project-section-title');
    return Boolean(title && getComputedStyle(title).display === 'none');
  };

  const initDevTextEditor = () => {


    const actions = document.querySelector<HTMLElement>('[data-dev-text-actions]');
    const saveButton = actions?.querySelector<HTMLButtonElement>('[data-dev-text-save]');
    const publishButton = actions?.querySelector<HTMLButtonElement>('[data-dev-text-publish]');
    const commitStylesButton = actions?.querySelector<HTMLButtonElement>('[data-dev-text-commit-styles]');
    const revertButton = actions?.querySelector<HTMLButtonElement>('[data-dev-text-revert]');
    const ledgerButton = actions?.querySelector<HTMLButtonElement>('[data-dev-save-ledger]');
    const ledgerLabel = ledgerButton?.querySelector<HTMLElement>('[data-dev-save-ledger-label]');
    const ledger = actions?.querySelector<HTMLElement>('#dev-save-ledger');
    const status = actions?.querySelector<HTMLElement>('[data-dev-text-status]');
    const branchLabel = actions?.querySelector<HTMLElement>('[data-dev-text-branch]');
    const warnLabel = actions?.querySelector<HTMLElement>('[data-dev-text-warn]');
    const branchUpdateActions = document.querySelector<HTMLElement>('[data-dev-branch-update-actions]');
    const branchUpdateButton = branchUpdateActions?.querySelector<HTMLButtonElement>('[data-dev-branch-update]');
    const branchUpdateStatus = branchUpdateActions?.querySelector<HTMLElement>('[data-dev-branch-update-status]');
    const formatBar = document.querySelector<HTMLElement>('[data-dev-text-format]');
    const formatSel = document.querySelector<HTMLElement>('[data-dev-text-format-sel]');
    const linkPanel = formatBar?.querySelector<HTMLFormElement>('[data-dev-text-link-panel]');
    const linkInput = formatBar?.querySelector<HTMLInputElement>('[data-dev-text-link-input]');
    const unlinkButton = formatBar?.querySelector<HTMLButtonElement>('[data-dev-text-unlink]');
    const openLinkButton = formatBar?.querySelector<HTMLButtonElement>('[data-dev-text-open-link]');
    const addInlineSidenoteButton = formatBar?.querySelector<HTMLButtonElement>('[data-dev-add-inline-sidenote]');
    const blockStyleSelect = formatBar?.querySelector<HTMLSelectElement>('[data-dev-block-style]');
    const emphasisStyleSelect = formatBar?.querySelector<HTMLSelectElement>('[data-dev-emphasis-style]');
    const fontStyleSelect = formatBar?.querySelector<HTMLSelectElement>('[data-dev-font-style]');
    const fontStyleField = formatBar?.querySelector<HTMLElement>('.dev-text-format__font-style');
    const wrapStyleSelect = formatBar?.querySelector<HTMLSelectElement>('[data-dev-wrap-style]');
    const emphasisStyleField = formatBar?.querySelector<HTMLElement>('.dev-text-format__emphasis-style');
    const wrapStyleField = formatBar?.querySelector<HTMLElement>('.dev-text-format__wrap-style');
    const formatInline = formatBar?.querySelector<HTMLElement>('[data-dev-format-inline]');
    const formatButtons = formatBar
      ? [...formatBar.querySelectorAll<HTMLButtonElement>('[data-dev-format]')]
      : [];
    const textElements = [
      ...document.querySelectorAll<HTMLElement>('[data-dev-text-document][data-dev-text-path]'),
    ];
    const spacingElements = [
      ...document.querySelectorAll<HTMLElement>('[data-dev-spacing-document][data-dev-spacing-path]'),
    ];
    if (!actions || !saveButton || !publishButton || !commitStylesButton || !revertButton || !status || !branchLabel || !warnLabel) return;
    if (!ledgerButton || !ledgerLabel || !ledger) return;
    if (!branchUpdateActions || !branchUpdateButton || !branchUpdateStatus) return;
    if (!formatBar || !formatSel || !linkPanel || !linkInput || !unlinkButton || !blockStyleSelect || !emphasisStyleSelect || !fontStyleSelect || !fontStyleField || !wrapStyleSelect || !emphasisStyleField || !formatInline) return;

    const isFormatBarTarget = (node: Node | null) => {
      if (!node) return false;
      if (formatBar.contains(node)) return true;
      const element = node instanceof Element ? node : node.parentElement;
      const popup = element?.closest<HTMLElement>('[data-editor-select-popup]');
      const trigger = popup?.dataset.editorSelectOwner ? document.getElementById(popup.dataset.editorSelectOwner) : null;
      return Boolean(trigger && formatBar.contains(trigger));
    };

    editorAbortController?.abort();
    editorAbortController = new AbortController();
    const editorSignal = editorAbortController.signal;
    const phoneEditor = window.matchMedia('(max-width: 40em)');
    const siteHeader = document.querySelector<HTMLElement>('.site-header');
    let headerInertBeforeTyping: boolean | null = null;
    const syncFormatControlOrder = () => {
      const row = formatInline.parentElement;
      if (!row || (phoneEditor.matches ? row.firstElementChild : row.lastElementChild) === formatInline) return;
      const focused = document.activeElement;
      if (phoneEditor.matches) row.prepend(formatInline);
      else row.append(formatInline);
      if (focused instanceof HTMLElement && formatInline.contains(focused)) focused.focus({ preventScroll: true });
    };
    syncFormatControlOrder();
    phoneEditor.addEventListener('change', syncFormatControlOrder, { signal: editorSignal });
    installHistoryShortcuts(editorSignal);
    bindProjectAwardEditors(editorSignal);
    if (branchUpdatePollTimer) clearInterval(branchUpdatePollTimer);
    branchUpdatePollTimer = null;

    document.documentElement.dataset.devTextEditorInit = '1';
    initDevSectionOutlineSync();

    const persistedChanges = new WeakSet<PendingMediaChange>();

    const cleanText = (value: string) => value.replaceAll('\u00a0', ' ');
    const textStates = textElements.flatMap<EditableTextState>((element) => {
      try {
        const path = JSON.parse(element.dataset.devTextPath || '[]');
        if (!Array.isArray(path) || !element.dataset.devTextDocument) return [];
        const state: EditableTextState = {
          element,
          document: element.dataset.devTextDocument,
          path,
          kind: element.dataset.devTextKind === 'paragraphs' ? 'paragraphs' : 'text',
          savedValue: '',
        };
        state.savedValue = readValue(state);
        return [state];
      } catch {
        return [];
      }
    });

    const syncSpacingControl = (state: EditableSpacingState) => {
      const viewport = currentSpacingViewport();
      const active = state.currentValue[viewport];
      state.control.querySelectorAll<HTMLButtonElement>('[data-dev-spacing-option]').forEach((button) => {
        button.classList.toggle('is-active', button.dataset.devSpacingOption === active);
      });
      const parentViewport = spacingParentViewport(viewport);
      const shouldShowReset = Boolean(
        parentViewport && state.currentValue[viewport] !== state.currentValue[parentViewport],
      );
      const wasShowingReset = !state.resetButton.hidden;
      state.resetButton.hidden = !shouldShowReset;
      if (parentViewport) {
        const parentLabel = parentViewport === 'desktop' ? 'desktop' : 'tablet';
        state.resetButton.title = `Reset to ${parentLabel}`;
        state.resetButton.setAttribute('aria-label', `Reset to ${parentLabel}`);
      }
      if (shouldShowReset && state.resetVisibilitySynced && !wasShowingReset) {
        state.resetButton.classList.remove('is-dev-spacing-reset-revealing');
        void state.resetButton.offsetWidth;
        state.resetButton.classList.add('is-dev-spacing-reset-revealing');
      }
      state.resetVisibilitySynced = true;
      applySpacingClass(state.element, state.currentValue);
      const dirty = !spacingEqual(state.currentValue, state.visualSavedValue);
      state.element.classList.toggle('is-dev-spacing-dirty', dirty);
    };

    const bindSpacingReset = (state: EditableSpacingState) => {
      state.resetButton.addEventListener('animationend', () => {
        state.resetButton.classList.remove('is-dev-spacing-reset-revealing');
      }, { signal: editorSignal });
      state.resetButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        state.resetButton.blur();
        const viewport = currentSpacingViewport();
        const parentViewport = spacingParentViewport(viewport);
        if (!parentViewport || state.currentValue[viewport] === state.currentValue[parentViewport]) return;
        pinGapToolbarTop(state.control);
        state.currentValue = setProjectStackSpacingAtViewport(
          state.currentValue,
          viewport,
          state.currentValue[parentViewport],
        );
        applySpacingClass(state.element, state.currentValue);
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        syncSpacingControl(state);
        updateActions();
      }, { signal: editorSignal });
    };

    const syncIntroHeightControl = (state: EditableIntroHeightState) => {
      state.input.value = String(state.currentValue);
      state.element.dataset.devIntroHeightValue = String(state.currentValue);
      state.element.style.setProperty('--intro-height', String(state.currentValue));
      state.element.classList.toggle(
        'is-dev-intro-height-dirty',
        state.currentValue !== state.savedValue,
      );
      document.querySelectorAll<HTMLInputElement>(
        `[data-dev-intro-height-input][data-dev-intro-height-document="${CSS.escape(state.document)}"]`,
      ).forEach((input) => {
        input.value = String(state.currentValue);
      });
    };

    const bindIntroHeightInput = (state: EditableIntroHeightState) => {
      state.input.addEventListener('input', () => {
        const value = Number(state.input.value);
        if (!Number.isInteger(value) || value < 1 || value > 100) return;
        state.currentValue = value;
        state.element.dataset.devIntroHeightValue = String(value);
        state.element.style.setProperty('--intro-height', String(value));
        state.element.classList.toggle('is-dev-intro-height-dirty', value !== state.savedValue);
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        spacingStates.forEach((candidate) => {
          if (candidate.document !== state.document || !candidate.introHeight || candidate.introHeight === state) return;
          candidate.introHeight.currentValue = value;
          syncIntroHeightControl(candidate.introHeight);
        });
        stickyStatus = '';
        updateActions();
      }, { signal: editorSignal });
      const commit = () => {
        const raw = state.input.value.trim();
        const value = Number(state.input.value);
        state.currentValue = raw && Number.isFinite(value)
          ? Math.min(100, Math.max(1, Math.round(value)))
          : state.currentValue;
        spacingStates.forEach((candidate) => {
          if (candidate.document !== state.document || !candidate.introHeight) return;
          candidate.introHeight.currentValue = state.currentValue;
          syncIntroHeightControl(candidate.introHeight);
        });
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        syncIntroHeightControl(state);
        updateActions();
      };
      state.input.addEventListener('change', commit, { signal: editorSignal });
      state.input.addEventListener('blur', commit, { signal: editorSignal });
      state.input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        state.input.blur();
      }, { signal: editorSignal });
    };

    const restoreGapToolbarTop = (control: HTMLElement) => {
      if (control.classList.contains('is-intro-leading-gap')) {
        control.style.top = 'calc(min(var(--intro-outer-air, 0px), var(--space-group)) / -2)';
      } else if (control.classList.contains('is-intro-trailing-gap')) {
        control.style.top = 'calc(0px - var(--intro-outer-air, 0px) + min(var(--intro-outer-air, 0px), var(--space-group)) / 2)';
      } else {
        control.style.removeProperty('top');
      }
    };

    const unpinGapToolbarTop = (control: HTMLElement) => {
      unpinGapToolbar(control);
      restoreGapToolbarTop(control);
    };

    const bindSpacingOptionClicks = (state: EditableSpacingState) => {
      state.control.querySelectorAll<HTMLButtonElement>('[data-dev-spacing-option]').forEach((button) => {
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          button.blur();
          const next = button.dataset.devSpacingOption as SpacingValue;
          const viewport = currentSpacingViewport();
          if (!next || next === state.currentValue[viewport]) return;
          pinGapToolbarTop(state.control);
          const current = setProjectStackSpacingAtViewport(state.currentValue, viewport, next);
          state.currentValue = current;
          applySpacingClass(state.element, current);
          window.dispatchEvent(new Event('vcd:intro-layout-sync'));
          syncSpacingControl(state);
          updateActions();
        }, { signal: editorSignal });
      });
    };

    const rebuildSpacingOptionButtons = (
      state: EditableSpacingState,
      pageTop: boolean,
      pageBottom: boolean,
    ) => {
      state.spacingGroup.innerHTML = spacingButtonsHtml(pageTop, pageBottom);
      bindSpacingOptionClicks(state);
      syncSpacingControl(state);
      state.control.dataset.pageTop = pageTop ? 'true' : 'false';
      state.control.dataset.pageBottom = pageBottom ? 'true' : 'false';
    };

    type SpacingRecord = { current: SpacingMap; saved: SpacingMap; visual: SpacingMap };
    const spacingHistoryValues = new WeakMap<EditableSpacingState, SpacingMap>();
    const pageTopCoercions = new WeakMap<EditableSpacingState, { pageTop: boolean; from: SpacingRecord; to: SpacingRecord }>();
    const readSpacingRecord = (state: EditableSpacingState): SpacingRecord => ({
      current: cloneSpacing(state.currentValue), saved: cloneSpacing(state.savedValue), visual: cloneSpacing(state.visualSavedValue),
    });
    const writeSpacingRecord = (state: EditableSpacingState, record: SpacingRecord) => {
      state.currentValue = cloneSpacing(record.current);
      state.savedValue = cloneSpacing(record.saved);
      state.visualSavedValue = cloneSpacing(record.visual);
      spacingHistoryValues.set(state, cloneSpacing(record.current));
    };
    const spacingRecordsEqual = (left: SpacingRecord, right: SpacingRecord) =>
      spacingEqual(left.current, right.current) && spacingEqual(left.saved, right.saved) && spacingEqual(left.visual, right.visual);

    const coercePageTopSpacing = (state: EditableSpacingState, pageTop: boolean) => {
      const from = readSpacingRecord(state);
      const previous = pageTopCoercions.get(state);
      pageTopCoercions.delete(state);
      if (previous && previous.pageTop !== pageTop && spacingRecordsEqual(from, previous.to)) {
        writeSpacingRecord(state, previous.from);
        return;
      }
      const to = readSpacingRecord(state);
      (['desktop', 'tablet', 'mobile'] as const).forEach((viewport) => {
        if (pageTop && to.current[viewport] === 'group' && to.saved[viewport] === 'group') {
          to.current[viewport] = to.saved[viewport] = to.visual[viewport] = 'none';
        }
        if (!pageTop && to.current[viewport] === 'none') {
          to.current[viewport] = 'group';
          if (to.saved[viewport] === 'none') to.saved[viewport] = to.visual[viewport] = 'group';
        }
      });
      if (spacingRecordsEqual(from, to)) return;
      writeSpacingRecord(state, to);
      pageTopCoercions.set(state, { pageTop, from, to });
    };

    const syncPageTopSpacingControls = (coerce = true) => {
      spacingStates.forEach((state) => {
        const pageTop = isPageTopSpacingBlock(state.element);
        const pageBottom = isPageBottomSpacingBlock(state.element);
        state.control.toggleAttribute(
          'data-dev-suppress-gallery-page-top',
          suppressGalleryPageTopSpacing(state.element, pageTop),
        );
        if (coerce && pageTop !== (state.control.dataset.pageTop === 'true')) coercePageTopSpacing(state, pageTop);
        rebuildSpacingOptionButtons(state, pageTop, pageBottom);
      });
    };

    const mountSpacingControl = (element: HTMLElement): EditableSpacingState | null => {
      try {
        const path = JSON.parse(element.dataset.devSpacingPath || '[]');
        const writePath = element.dataset.devSpacingWritePath
          ? JSON.parse(element.dataset.devSpacingWritePath)
          : path;
        let raw: ProjectStackSpacingResolved;
        try {
          raw = resolveProjectStackSpacing(
            element.dataset.devSpacingValues
              ? JSON.parse(element.dataset.devSpacingValues)
              : element.dataset.devSpacingValue,
          );
        } catch {
          raw = resolveProjectStackSpacing('group');
        }
        if (!Array.isArray(path) || !Array.isArray(writePath) || !element.dataset.devSpacingDocument) return null;
        if (element.querySelector(':scope > [data-dev-spacing-control]')) return null;

        const pageTop = isPageTopSpacingBlock(element);
        const pageBottom = isPageBottomSpacingBlock(element);
        const initial = cloneSpacing(raw);
        const docKey = element.dataset.devSpacingDocument || '';
        const supportsIntro = docKey === 'home' || docKey === 'play' || docKey === 'about';
        const introMenuItem = supportsIntro
          ? '<button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="bodyText" data-dev-section-intro="true">Intro text</button><button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="sectionTitle" data-dev-section-intro="true">Intro heading</button>'
          : '';
        const projectListMenuItem = supportsProjectList(docKey)
          ? '<button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="projectList">Project list</button>'
          : '';
        const zoneSectionTypes = element.closest<HTMLElement>('[data-dev-project-drop-zone]')?.dataset.devSectionTypes?.split(' ').filter(Boolean);
        const isIntro = element.dataset.devIntro === 'true';
        const introHeightControl = isIntro
          ? `<label class="dev-intro-height-control">
              <span class="sr-only">Intro height</span>
              <input type="number" min="1" max="100" step="1" inputmode="numeric" aria-label="Intro height" data-dev-intro-height-input>
              <span aria-hidden="true">%</span>
            </label>`
          : '';

        const control = document.createElement('div');
        control.className = 'dev-gap-toolbar';
        control.setAttribute('data-dev-spacing-control', '');
        control.setAttribute('data-dev-mode-only', '');
        control.dataset.pageTop = pageTop ? 'true' : 'false';
        control.dataset.pageBottom = pageBottom ? 'true' : 'false';
        control.toggleAttribute(
          'data-dev-suppress-gallery-page-top',
          suppressGalleryPageTopSpacing(element, pageTop),
        );
        const devEnabled = isDevContentEditing();
        control.hidden = !devEnabled || followsHiddenTitle(element);
        control.innerHTML = `
          <div class="dev-gap-toolbar__pill dev-surface">
            <button
              type="button"
              class="dev-gap-toolbar__add"
              data-dev-section-add
              title="Add section"
              aria-label="Add section"
              aria-expanded="false"
              aria-haspopup="menu"
            >
              <span aria-hidden="true">${sizeIcon(plusIcon)}</span>
            </button>
            <span class="dev-hairline dev-hairline--vertical" role="presentation"></span>
            <div class="dev-gap-toolbar__spacing">
              ${spacingButtonsHtml(pageTop, pageBottom)}
            </div>
            <span class="dev-hairline dev-hairline--vertical dev-spacing-control__reset-separator" role="presentation"></span>
            <button
              type="button"
              class="dev-btn dev-btn--page dev-spacing-control__reset"
              data-dev-spacing-reset
              title="Reset to parent breakpoint"
              aria-label="Reset to parent breakpoint"
              hidden
            >
              <span class="dev-btn__icon" aria-hidden="true">${sizeIcon(rotateIcon, 16)}</span>
            </button>
            ${isIntro ? '<span class="dev-hairline dev-hairline--vertical dev-intro-height-separator" role="presentation"></span>' : ''}
            ${introHeightControl}
            <div class="dev-gap-toolbar__menu" data-dev-section-menu hidden role="menu" aria-orientation="horizontal">
              <span data-dev-normal-section-menu>
                ${zoneSectionTypes ? zoneSectionTypes.map((type) => `<button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="${type}">${RAIL_SECTION_LABELS[type] ?? type}</button>`).join('') : `
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="bodyText">Text section</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="sectionTitle">Section header</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="projectDetails">Project details &amp; credits</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="award">Award</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="quote">Quote</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="sidenotes">Sidenotes</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="divider">Divider</button>
                ${projectListMenuItem}
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="image">Image</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="imageGrid">Grid</button>
                <button type="button" class="dev-btn dev-btn--page" role="menuitem" data-dev-section-type="imageCarousel">Carousel</button>`}
              </span>
              <span data-dev-intro-section-menu>${introMenuItem}</span>
            </div>
          </div>
        `;

        const addButton = control.querySelector<HTMLButtonElement>('[data-dev-section-add]');
        const menu = control.querySelector<HTMLElement>('[data-dev-section-menu]');
        const spacingGroup = control.querySelector<HTMLElement>('.dev-gap-toolbar__spacing');
        const resetButton = control.querySelector<HTMLButtonElement>('[data-dev-spacing-reset]');
        if (!addButton || !menu || !spacingGroup || !resetButton) return null;

        const computed = getComputedStyle(element);
        if (computed.position === 'static') {
          element.style.position = 'relative';
        }
        element.prepend(control);

        let introHeightState: EditableIntroHeightState | null = null;
        const introHeightInput = control.querySelector<HTMLInputElement>('[data-dev-intro-height-input]');
        if (isIntro && introHeightInput) {
          introHeightInput.dataset.devIntroHeightDocument = element.dataset.devIntroHeightDocument || '';
          const introHeightPath = JSON.parse(element.dataset.devIntroHeightPath || '[]');
          const rawHeight = Number(element.dataset.devIntroHeightValue);
          const initialHeight = Number.isFinite(rawHeight)
            ? Math.min(100, Math.max(1, Math.round(rawHeight)))
            : 75;
          if (Array.isArray(introHeightPath) && element.dataset.devIntroHeightDocument) {
            introHeightState = {
              element,
              input: introHeightInput,
              document: element.dataset.devIntroHeightDocument,
              path: introHeightPath,
              savedValue: initialHeight,
              currentValue: initialHeight,
            };
            bindIntroHeightInput(introHeightState);
            syncIntroHeightControl(introHeightState);
          }
        }

        const state: EditableSpacingState = {
          element,
          control,
          addButton,
          spacingGroup,
          resetButton,
          menu,
          document: element.dataset.devSpacingDocument,
          path,
          writePath,
          savedValue: cloneSpacing(initial),
          visualSavedValue: cloneSpacing(initial),
          currentValue: cloneSpacing(initial),
          introHeight: introHeightState,
          resetVisibilitySynced: false,
        };
        bindSpacingOptionClicks(state);
        bindSpacingReset(state);
        syncSpacingControl(state);

        return state;
      } catch {
        return null;
      }
    };

    const spacingStates = spacingElements.flatMap<EditableSpacingState>((element) => {
      const state = mountSpacingControl(element);
      return state ? [state] : [];
    });
    const syncEmptyZoneState = () => syncEmptyPages(spacingStates);
    let lastSpacingViewport = currentSpacingViewport();
    window.addEventListener('resize', () => {
      cancelGapRevealIntent();
      latestGapPointer = null;
      const viewport = currentSpacingViewport();
      if (viewport === lastSpacingViewport) return;
      lastSpacingViewport = viewport;
      spacingStates.forEach(syncSpacingControl);
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    }, { signal: editorSignal });
    syncPageTopSpacingControls();
    syncEmptyZoneState();
    const syncTouchGap = () => {
      const block = [...document.querySelectorAll<HTMLElement>('[data-dev-section-reorderable].is-dev-touch-selected')].at(-1);
      const index = spacingStates.findIndex((state) => state.element === block);
      const gap = index < 0 ? undefined : spacingStates.slice(index + 1).find((state) => state.element.parentElement === block?.parentElement && !state.control.hidden && isActiveSpacingState(state)) ?? spacingStates[index];
      spacingStates.forEach((state) => state.control.classList.toggle('is-dev-touch-gap', state === gap));
    };
    window.addEventListener(TOUCH_SELECTION_EVENT, syncTouchGap, { signal: editorSignal });
    const scheduleEmptyZoneState = () => pageScope.frame(() => {
      syncTouchGap();
      syncEmptyZoneState();
      syncIntroRunControls();
      spacingStates.forEach(syncSpacingControl);
    });
    window.addEventListener('vcd:dev-section-structure-changed', scheduleEmptyZoneState, { signal: editorSignal });
    window.addEventListener('vcd:dev-section-reordered', scheduleEmptyZoneState, { signal: editorSignal });
    window.addEventListener('vcd:dev-pending-reverted', scheduleEmptyZoneState, { signal: editorSignal });
    window.addEventListener('vcd:dev-mode-change', scheduleEmptyZoneState, { signal: editorSignal });
    window.addEventListener('vcd:page-surface-change', scheduleEmptyZoneState, { signal: editorSignal });

    const sectionCommands = createSectionCommands({
      textStates, spacingStates, editorSignal, pageHistory, syncPageTopSpacingControls,
      deletableSections: () => deletableSections,
      isBusy: () => actionsBusy,
      getSavedFormatRange: () => savedFormatRange,
      showStatus: (message) => {
        status.textContent = message;
        actions.hidden = false;
      },
      stageDetailsRows: (root) => {
        if (detailsBaselines.has(root)) stageProjectDetailsRows(root);
      },
      findInsertAnchor: (index, documentKey) => findInsertAnchor(index, documentKey),
      findSectionRootByIndex: (index, documentKey) => findSectionRootByIndex(index, documentKey),
      sectionIndexFromRoot: (root) => sectionIndexFromRoot(root),
      syncSpacingCaretSuppression: () => syncSpacingCaretSuppression(),
      closeSectionMenus: () => closeSectionMenus(),
      hideFormatBar: () => hideFormatBar(),
      captureFieldHistory: () => captureFieldHistory(),
      updateActions: () => updateActions(),
      mountSpacingControl,
      wireSectionAddMenu: (state) => wireSectionAddMenu(state),
      registerTextStates: (root) => registerTextStates(root),
      bindTextState: (state) => bindTextState(state),
      buildInsertedSection: (type, documentKey, index, spacing, intro, introHeight) => buildInsertedSection(type, documentKey, index, spacing, intro, introHeight),
      frame: (callback) => pageScope.frame(callback),
    });
    const {
      pendingMedia, pendingSectionDeletes, pendingSectionInserts, persistedMediaInserts, pendingBlockConverts, serverSectionIds,
      isPathPendingMediaChange, remapPathsInStates, reindexDevPaths, bumpPathAttrsOnElement,
      revertAllPending, detachSectionStates, revertPendingSectionDeletes,
      persistPendingSectionInserts, persistPendingSectionDeletes, undoSectionDelete, insertSectionAt, revertPendingSectionInserts,
    } = sectionCommands;

    const isContentTextBox = (element: HTMLElement) =>
      element.isContentEditable || element.matches('[data-dev-content-text]');

    const isDevTextCaretActive = () => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return false;
      if (isContentTextBox(active)) return true;
      return textStates.some(
        (state) => state.element === active || state.element.contains(active),
      );
    };

    let suppressGapProximity = false;
    let gapRevealTimer: number | null = null;
    let gapRevealTarget: EditableSpacingState | null = null;
    let gapRevealReadyTarget: EditableSpacingState | null = null;
    let latestGapPointer: { clientX: number; clientY: number; time: number } | null = null;

    const cancelGapRevealIntent = () => {
      if (gapRevealTimer !== null) window.clearTimeout(gapRevealTimer);
      gapRevealTimer = null;
      gapRevealTarget = null;
      gapRevealReadyTarget = null;
    };
    editorSignal.addEventListener('abort', () => {
      latestGapPointer = null;
      cancelGapRevealIntent();
    }, { once: true });

    const scheduleGapRevealIntent = (target: EditableSpacingState) => {
      if (gapRevealTarget === target && gapRevealTimer !== null) return;
      if (gapRevealTimer !== null) window.clearTimeout(gapRevealTimer);
      gapRevealTarget = target;
      gapRevealReadyTarget = null;
      gapRevealTimer = pageScope.timeout(() => {
        gapRevealTimer = null;
        const readyTarget = gapRevealTarget;
        if (!readyTarget || !latestGapPointer) return;
        gapRevealReadyTarget = readyTarget;
        syncSpacingProximity(latestGapPointer.clientX, latestGapPointer.clientY);
        if (gapRevealReadyTarget === readyTarget) gapRevealReadyTarget = null;
      }, SPACING_INTENT_DELAY_MS);
    };

    const syncGapToolbarTopPin = (control: HTMLElement, pinned: boolean) => {
      if (pinned) {
        pinGapToolbarTop(control);
        return;
      }
      unpinGapToolbarTop(control);
    };

    const clearGapProximity = (control: HTMLElement) => {
      if (
        control.classList.contains('is-menu-open')
        || control.classList.contains('is-menu-closing')
      ) {
        control.classList.remove('is-near-add', 'is-near-spacing');
        return;
      }
      control.classList.remove('is-near-add', 'is-near-spacing');
      syncGapToolbarTopPin(control, false);
    };

    const preventScrollWhileGapToolbarHeld = (event: Event) => {
      let x = 0;
      let y = 0;
      if (event instanceof WheelEvent) {
        x = event.clientX;
        y = event.clientY;
      } else if (event instanceof TouchEvent) {
        const touch = event.touches[0];
        if (!touch) return;
        x = touch.clientX;
        y = touch.clientY;
      } else {
        return;
      }
      const openMenu = spacingStates.find((state) =>
        state.control.classList.contains('is-menu-open'));
      if (openMenu && !isPointerOverToolbarHitbox(openMenu, x, y)) {
        closeSectionMenus(undefined, true);
        clearGapProximityAll();
        suppressGapProximity = true;
        return;
      }
      const held = spacingStates.some((state) => {
        if (state.control.hidden || !isActiveSpacingState(state)) return false;
        const pillUp =
          state.control.classList.contains('is-near-add')
          || state.control.classList.contains('is-near-spacing')
          || state.control.classList.contains('is-menu-open');
        if (!pillUp) return false;
        return isPointerOverToolbarHitbox(state, x, y);
      });
      const target = event.target;
      const menu = target instanceof Element
        ? target.closest<HTMLElement>('.dev-gap-toolbar__menu, .dev-gap-toolbar__pill')
        : null;
      if (menu && menu.scrollWidth > menu.clientWidth) {
        if (event instanceof WheelEvent && event.deltaX === 0 && !event.shiftKey) {
          event.preventDefault();
        }
        return;
      }
      if (held) event.preventDefault();
    };

    const clearGapProximityAll = () => {
      cancelGapRevealIntent();
      spacingStates.forEach(({ control }) => clearGapProximity(control));
      document.documentElement.classList.remove('is-page-top-gap-above-header');
    };

    const dismissGapToolbarAfterAddChoice = () => {
      closeSectionMenus();
      clearGapProximityAll();
      suppressGapProximity = true;
      document.querySelectorAll<HTMLElement>('.is-dev-section-controls-visible').forEach((el) => {
        el.classList.remove('is-dev-section-controls-visible');
      });
    };

    const syncSpacingCaretSuppression = () => {
      const active = document.activeElement;
      const formatting = isFormatBarTarget(active);
      const suppressed = isDevTextCaretActive() || formatting;
      document.documentElement.classList.toggle('is-dev-text-caret', suppressed);
      const mobileTextFocus = phoneEditor.matches && isDevContentEditing()
        && !(active instanceof HTMLElement && siteHeader?.contains(active))
        && (formatting || (active instanceof HTMLElement && active.isContentEditable));
      document.documentElement.classList.toggle('is-dev-mobile-text-focus', mobileTextFocus);
      if (siteHeader) {
        if (mobileTextFocus) {
          headerInertBeforeTyping ??= siteHeader.inert;
          siteHeader.inert = true;
        } else if (headerInertBeforeTyping !== null) {
          siteHeader.inert = headerInertBeforeTyping;
          headerInertBeforeTyping = null;
        }
      }
      if (!mobileTextFocus) document.documentElement.style.removeProperty('--dev-mobile-format-space');
      if (suppressed) clearGapProximityAll();
    };
    editorSignal.addEventListener('abort', () => {
      document.documentElement.classList.remove('is-dev-mobile-text-focus');
      document.documentElement.style.removeProperty('--dev-mobile-format-space');
      if (siteHeader && headerInertBeforeTyping !== null) siteHeader.inert = headerInertBeforeTyping;
    }, { once: true });
    phoneEditor.addEventListener('change', syncSpacingCaretSuppression, { signal: editorSignal });

    const syncSpacingControlVisibility = () => {
      const devEnabled = isDevContentEditing();
      const narrow = window.matchMedia('(max-width: 40em)').matches;
      spacingStates.forEach(({ control, element }) => {
        if (narrow && control.dataset.pageTop === 'true') unpinGapToolbarTop(control);
        const suppressed = followsHiddenTitle(element);
        control.hidden = !devEnabled || suppressed;
        if (suppressed) {
          cancelGapRevealIntent();
          clearGapProximity(control);
        }
      });
      if (!devEnabled || narrow) document.documentElement.classList.remove('is-page-top-gap-above-header');
    };

    const distanceToRect = (rect: DOMRect, clientX: number, clientY: number) => {
      const dx = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
      const dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
      return Math.hypot(dx, dy);
    };

    const distanceToToolbarPill = (
      state: EditableSpacingState,
      clientX: number,
      clientY: number,
    ) => {
      const pill = state.control.querySelector<HTMLElement>('.dev-gap-toolbar__pill');
      if (!pill) return Number.POSITIVE_INFINITY;
      return distanceToRect(pill.getBoundingClientRect(), clientX, clientY);
    };

    const isPointerNearDrawingControls = (clientX: number, clientY: number) =>
      [...document.querySelectorAll<HTMLElement>('.site-draw-controls, .site-draw-launcher:not([hidden])')]
        .some((control) => {
          const rect = control.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0
            && distanceToRect(rect, clientX, clientY) <= SPACING_ENTRY_RADIUS_PX;
        });

    const isSectionMenuOpen = (state: EditableSpacingState) =>
      state.control.classList.contains('is-menu-open');

    const isAddControlPinned = (state: EditableSpacingState) =>
      isSectionMenuOpen(state) ||
      state.addButton === document.activeElement ||
      state.menu.contains(document.activeElement);

    const isSpacingControlPinned = (state: EditableSpacingState) =>
      state.spacingGroup.contains(document.activeElement);

    const isPointerOverToolbarHitbox = (
      state: EditableSpacingState,
      clientX: number,
      clientY: number,
    ) => {
      const pill = state.control.querySelector<HTMLElement>('.dev-gap-toolbar__pill');
      const boxes = [pill, state.menu].filter((el): el is HTMLElement => Boolean(el && !el.hidden));
      return boxes.some((el) => {
        const box = el.getBoundingClientRect();
        return (
          clientX >= box.left &&
          clientX <= box.right &&
          clientY >= box.top &&
          clientY <= box.bottom
        );
      });
    };

    const isPageTopGapControl = (control: HTMLElement) => control.dataset.pageTop === 'true';

    const syncPageTopGapStacking = () => {
      const pageTopActive = !window.matchMedia('(max-width: 40em)').matches && spacingStates.some(
        ({ control }) =>
          isPageTopGapControl(control) &&
          !control.hidden &&
          (control.classList.contains('is-near-add') ||
            control.classList.contains('is-near-spacing') ||
            control.classList.contains('is-menu-open') ||
            control.classList.contains('is-menu-closing')),
      );
      const root = document.documentElement;
      const wasActive = root.classList.contains('is-page-top-gap-above-header');
      root.classList.toggle('is-page-top-gap-above-header', pageTopActive);
      if (pageTopActive && !wasActive) {
        document.dispatchEvent(new CustomEvent('header:force-close'));
      }
    };

    const sectionMenuCloseTimers = new WeakMap<HTMLElement, number>();

    const cancelSectionMenuClose = (state: EditableSpacingState) => {
      const timer = sectionMenuCloseTimers.get(state.control);
      if (timer !== undefined) window.clearTimeout(timer);
      sectionMenuCloseTimers.delete(state.control);
      state.control.classList.remove('is-menu-closing');
    };

    const closeSectionMenus = (except?: EditableSpacingState, animate = false) => {
      spacingStates.forEach((state) => {
        if (except && state === except) return;
        cancelSectionMenuClose(state);
        state.addButton.setAttribute('aria-expanded', 'false');
        state.control.classList.remove('is-menu-open');
        state.control.classList.remove('is-near-add', 'is-near-spacing');
        const active = document.activeElement;
        if (active instanceof HTMLElement && state.control.contains(active)) active.blur();
        const shouldAnimate = animate
          && !state.menu.hidden
          && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!shouldAnimate) {
          state.menu.hidden = true;
          syncGapToolbarTopPin(state.control, false);
          return;
        }
        unpinGapToolbarTop(state.control);
        state.control.classList.add('is-menu-closing');
        sectionMenuCloseTimers.set(state.control, pageScope.timeout(() => {
          sectionMenuCloseTimers.delete(state.control);
          state.menu.hidden = true;
          state.control.classList.remove('is-menu-closing');
          syncGapToolbarTopPin(state.control, false);
          syncPageTopGapStacking();
        }, 180));
      });
      syncPageTopGapStacking();
    };

    const isPointerOverHeaderChrome = (clientX: number, clientY: number) => {
      const header = document.querySelector('.site-header');
      if (!header || header.closest('[hidden], [inert]')) return false;
      return [...header.querySelectorAll<HTMLElement>('.header-trigger')].some((trigger) => {
        if (trigger.closest('[hidden], [inert]')) return false;
        const panel = trigger.querySelector<HTMLElement>('.header-trigger__panel');
        const box =
          trigger.classList.contains('is-menu-open') && panel
            ? panel.getBoundingClientRect()
            : trigger.getBoundingClientRect();
        return (
          clientX >= box.left &&
          clientX <= box.right &&
          clientY >= box.top &&
          clientY <= box.bottom
        );
      });
    };

    const gapsSuppressed = () =>
      isDevTextCaretActive()
      || document.documentElement.classList.contains('is-section-reorder-dragging')
      || document.documentElement.classList.contains('is-dev-asset-manager-open')
      || document.documentElement.classList.contains('is-dev-tuner-open')
      || document.documentElement.hasAttribute('data-dev-image-drop-choice-open');

    const isActiveSpacingState = (state: EditableSpacingState) => {
      const zone = state.element.closest<HTMLElement>('[data-dev-project-drop-zone]');
      return Boolean(zone && !zone.closest('[hidden], [inert]') && getDropZone(state.document) === zone);
    };

    const syncSpacingProximity = (clientX: number, clientY: number) => {
      if (siteDrawMode() !== 'idle'
        || isPointerNearDrawingControls(clientX, clientY)) {
        cancelGapRevealIntent();
        closeSectionMenus();
        spacingStates.forEach(({ control }) => clearGapProximity(control));
        syncPageTopGapStacking();
        return;
      }
      if (
        !isDevContentEditing()
        || gapsSuppressed()
      ) {
        cancelGapRevealIntent();
        spacingStates.forEach(({ control }) => {
          if (!control.classList.contains('is-menu-open')) clearGapProximity(control);
        });
        document.documentElement.classList.remove('is-page-top-gap-above-header');
        return;
      }

      if (suppressGapProximity) {
        cancelGapRevealIntent();
        const stillNear = spacingStates.some((state) => {
          if (state.control.hidden || !isActiveSpacingState(state)) return false;
          if (isPointerOverToolbarHitbox(state, clientX, clientY)) return true;
          return distanceToToolbarPill(state, clientX, clientY) <= SPACING_RETENTION_RADIUS_PX;
        });
        if (stillNear) {
          closeSectionMenus();
          spacingStates.forEach(({ control }) => clearGapProximity(control));
          syncPageTopGapStacking();
          return;
        }
        suppressGapProximity = false;
      }

      const openMenuState = spacingStates.find(({ control }) =>
        control.classList.contains('is-menu-open'),
      );
      if (openMenuState) {
        cancelGapRevealIntent();
        spacingStates.forEach(({ control }) => {
          if (control === openMenuState.control) return;
          clearGapProximity(control);
        });
        openMenuState.control.classList.add('is-near-add');
        pinGapToolbarTop(openMenuState.control);
        syncPageTopGapStacking();
        return;
      }

      const overHeader = isPointerOverHeaderChrome(clientX, clientY);

      let nearest: EditableSpacingState | null = null;
      let nearestDistance = Infinity;

      for (const state of spacingStates) {
        if (state.control.hidden || !isActiveSpacingState(state)) continue;
        if (overHeader && !isPageTopGapControl(state.control)) continue;
        if (isAddControlPinned(state) || isSpacingControlPinned(state)) continue;

        const distance = distanceToToolbarPill(state, clientX, clientY);
        const alreadyVisible =
          state.control.classList.contains('is-near-add') ||
          state.control.classList.contains('is-near-spacing') ||
          state.control.classList.contains('is-menu-open');
        const radius = alreadyVisible ? SPACING_RETENTION_RADIUS_PX : SPACING_ENTRY_RADIUS_PX;
        if (distance <= radius && distance < nearestDistance) {
          nearest = state;
          nearestDistance = distance;
        }
      }

      if (gapRevealReadyTarget && gapRevealReadyTarget !== nearest) gapRevealReadyTarget = null;
      const nearestIsVisible = nearest && (
        nearest.control.classList.contains('is-near-add')
        || nearest.control.classList.contains('is-near-spacing')
        || nearest.control.classList.contains('is-menu-open')
      );
      if (nearest && !nearestIsVisible && gapRevealReadyTarget !== nearest) {
        scheduleGapRevealIntent(nearest);
      } else if (!nearest || nearestIsVisible) {
        cancelGapRevealIntent();
      }

      spacingStates.forEach((state) => {
        const { control } = state;
        if (control.hidden) {
          clearGapProximity(control);
          return;
        }
        const allowNear = !overHeader || isPageTopGapControl(control);
        const alreadyVisible =
          control.classList.contains('is-near-add') ||
          control.classList.contains('is-near-spacing') ||
          control.classList.contains('is-menu-open');
        const settledReveal = state === nearest && gapRevealReadyTarget === state;
        const overHitbox = alreadyVisible && isPointerOverToolbarHitbox(state, clientX, clientY);
        const near = isAddControlPinned(state)
          || isSpacingControlPinned(state)
          || overHitbox
          || (allowNear && state === nearest && (alreadyVisible || settledReveal));
        control.classList.toggle('is-near-add', near);
        control.classList.toggle('is-near-spacing', near);
        const keepPinned =
          overHitbox
          || control.classList.contains('is-menu-open');
        syncGapToolbarTopPin(control, keepPinned);
      });
      if (gapRevealReadyTarget && gapRevealReadyTarget === nearest) gapRevealReadyTarget = null;
      syncPageTopGapStacking();
    };

    document.addEventListener('focusin', syncSpacingCaretSuppression, { signal: editorSignal });
    document.addEventListener('focusout', () => {
      pageScope.frame(() => {
        syncSpacingCaretSuppression();
        scheduleFormatBarUpdate();
        if (!isDevTextCaretActive()) {
          document.querySelectorAll<HTMLElement>('.is-dev-section-controls-visible').forEach((el) => {
            if (!el.matches(':hover')) el.classList.remove('is-dev-section-controls-visible');
          });
        }
      });
    }, { signal: editorSignal });

    if (spacingStates.length) {
      document.addEventListener(
        'pointermove',
        (event) => {
          if (event.buttons !== 0) {
            latestGapPointer = null;
            cancelGapRevealIntent();
            return;
          }
          const previous = latestGapPointer;
          const timestamp = Number.isFinite(event.timeStamp) ? event.timeStamp : performance.now();
          const speed = previous && timestamp > previous.time
            ? Math.hypot(event.clientX - previous.clientX, event.clientY - previous.clientY)
              / (timestamp - previous.time)
            : 0;
          latestGapPointer = {
            clientX: event.clientX,
            clientY: event.clientY,
            time: timestamp,
          };
          if (speed > SPACING_FAST_POINTER_PX_PER_MS) cancelGapRevealIntent();
          syncSpacingProximity(event.clientX, event.clientY);
        }, { passive: true, signal: editorSignal });
      document.addEventListener('wheel', (event) => {
        cancelGapRevealIntent();
        preventScrollWhileGapToolbarHeld(event);
      }, { passive: false, signal: editorSignal });
      document.addEventListener('touchmove', (event) => {
        cancelGapRevealIntent();
        preventScrollWhileGapToolbarHeld(event);
      }, { passive: false, signal: editorSignal });
      window.addEventListener('scroll', () => {
        cancelGapRevealIntent();
        latestGapPointer = null;
      }, { capture: true, signal: editorSignal });
      document.addEventListener('dev:sync-gap-proximity', ((event: CustomEvent<{ clientX: number; clientY: number }>) => {
        if (!latestGapPointer) return;
        latestGapPointer = {
          ...latestGapPointer,
          clientX: event.detail.clientX,
          clientY: event.detail.clientY,
        };
        syncSpacingProximity(event.detail.clientX, event.detail.clientY);
      }) as EventListener, { signal: editorSignal });
      document.addEventListener('dev:clear-gap-proximity', () => {
        if (document.documentElement.hasAttribute('data-dev-image-drop-choice-open')
          || siteDrawMode() !== 'idle') {
          closeSectionMenus();
        }
        clearGapProximityAll();
      }, { signal: editorSignal });
      document.documentElement.addEventListener('pointerleave', () => {
        latestGapPointer = null;
        cancelGapRevealIntent();
        spacingStates.forEach(({ control }) => {
          if (control.classList.contains('is-menu-open')) {
            control.classList.remove('is-near-spacing');
            syncPageTopGapStacking();
            return;
          }
          clearGapProximity(control);
        });
        document.documentElement.classList.remove('is-page-top-gap-above-header');
      }, { signal: editorSignal });
      window.addEventListener('vcd:dev-edit-open', clearGapProximityAll, { signal: editorSignal });
      document.addEventListener(
        'pointerdown',
        (event) => {
          latestGapPointer = null;
          cancelGapRevealIntent();
          const target = event.target;
          if (!(target instanceof Node)) return;
          const open = spacingStates.find((state) => isSectionMenuOpen(state));
          if (!open) return;
          if (open.control.contains(target)) return;
          closeSectionMenus();
        }, { capture: true, signal: editorSignal });
    }

    const dirtyTextStates = () =>
      textStates.filter((state) => !valuesMatch(readValue(state), state.savedValue));
    const dirtySpacingStates = () =>
      spacingStates.filter((state) => !spacingEqual(state.currentValue, state.savedValue));
    const dirtyIntroHeightStates = () =>
      [...spacingStates.reduce((states, state) => {
        if (!state.introHeight || state.introHeight.currentValue === state.introHeight.savedValue) return states;
        if (!states.has(state.document)) states.set(state.document, state.introHeight);
        return states;
      }, new Map<string, EditableIntroHeightState>()).values()];

    const syncIntroHeightDocument = (documentKey: string, value: number, savedValue = value) => {
      spacingStates.forEach((state) => {
        if (!state.introHeight || state.document !== documentKey) return;
        state.introHeight.currentValue = value;
        state.introHeight.savedValue = savedValue;
        syncIntroHeightControl(state.introHeight);
      });
    };

    const revertPendingBlockConverts = (selected = pendingBlockConverts) => {
      const pending = [...selected].reverse();
      if (!pending.length) return;
      pending.forEach((entry) => pendingBlockConverts.splice(pendingBlockConverts.indexOf(entry), 1));
      pending.forEach((entry) => {
        const insert = pendingSectionInserts.find((item) => item.root === entry.root);
        if (entry.replacedRoot && entry.root.isConnected) {
          entry.root.replaceWith(entry.previousRoot);
        } else if (!entry.replacedRoot && entry.textState.element.isConnected) {
          entry.textState.element.replaceWith(entry.previousTextElement);
        }

        const delIdx = deletableSections.indexOf(entry.root);
        if (entry.replacedRoot && delIdx >= 0) {
          deletableSections[delIdx] = entry.previousRoot;
        }

        if (entry.replacedRoot) {
          const spacingIdx = spacingStates.findIndex((state) => state.element === entry.root);
          if (spacingIdx >= 0) spacingStates.splice(spacingIdx, 1);
          if (entry.previousSpacingState) {
            spacingStates.push(entry.previousSpacingState);
            if (insert) insert.spacingState = entry.previousSpacingState;
          } else if (!entry.previousRoot.querySelector(':scope > [data-dev-spacing-control]')) {
            const spacing = mountSpacingControl(entry.previousRoot);
            if (spacing) {
              spacingStates.push(spacing);
              wireSectionAddMenu(spacing);
            }
            if (insert) insert.spacingState = spacing ?? null;
          }
        }

        if (insert) {
          insert.root = entry.previousRoot;
          insert.type = entry.from === 'bodyText' ? 'bodyText' : 'sectionTitle';
          insert.textStates = [entry.textState];
        }

        if (!entry.replacedRoot) {
          if (entry.previousRootId) {
            entry.previousRoot.id = entry.previousRootId;
            entry.previousRoot.classList.add('section-block');
          } else if (entry.outlineAction === 'insert') {
            entry.previousRoot.removeAttribute('id');
            entry.previousRoot.classList.remove('section-block');
          }
        }

        if (entry.outlineAction === 'insert') {
          window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
            detail: {
              document: entry.documentKey,
              action: 'delete',
              index: entry.index,
              sectionId: entry.outlineSectionId,
              type: 'sectionTitle',
            },
          }));
        } else if (entry.outlineAction === 'delete' && entry.outlineSectionId) {
          window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
            detail: {
              document: entry.documentKey,
              action: 'insert',
              index: entry.index,
              type: 'sectionTitle',
              sectionId: entry.outlineSectionId,
              section: {
                type: 'sectionTitle',
                id: entry.outlineSectionId,
                sectionId: entry.outlineSectionId,
                title: entry.outlineTitle || 'Section title',
              },
            },
          }));
        }

        window.dispatchEvent(new Event('vcd:site-annotation-targets-changed'));
        entry.textState.element = entry.previousTextElement;
        entry.textState.path = entry.previousPath;
        entry.textState.kind = entry.previousKind;
        if (isDevContentEditing()) {
          entry.previousTextElement.setAttribute(
            'contenteditable',
            entry.previousKind === 'paragraphs' ? 'true' : 'plaintext-only',
          );
          entry.previousTextElement.setAttribute('spellcheck', 'true');
        }
      });
      syncPageTopSpacingControls();
    };

    const revertPersistedMediaInserts = async (selected = persistedMediaInserts) => {
      const pending = [...selected].sort((a, b) => b.index - a.index);
      for (const entry of pending) {
        const response = await fetch('/api/content-section', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'delete',
            document: entry.documentKey,
            index: entry.index,
            target: sectionEditTarget(entry.root),
          }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not undo the image insert.');
        persistedMediaInserts.splice(persistedMediaInserts.indexOf(entry), 1);

        const deletableIdx = deletableSections.indexOf(entry.root);
        if (deletableIdx >= 0) deletableSections.splice(deletableIdx, 1);
        entry.root.remove();
        reindexDevPaths(entry.index, -1, entry.documentKey);

        window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
          detail: {
            document: entry.documentKey,
            action: 'delete',
            index: entry.index,
            type: String(entry.section.type ?? 'image'),
          },
        }));
      }
      syncPageTopSpacingControls();
    };

    const flushPendingEditsForDocument = async (documentKey: string) => {
      if (!window.dispatchEvent(new Event('vcd:dev-before-save', { cancelable: true }))) {
        throw new Error('Could not save pending edits before inserting images. Finish the current image replacement first.');
      }
      if (pendingSectionInserts.some((entry) => entry.documentKey === documentKey)) {
        await persistPendingSectionInserts();
      }
      if (pendingSectionDeletes.some((entry) => entry.documentKey === documentKey)) {
        await persistPendingSectionDeletes();
      }
      if (pendingBlockConverts.some((entry) => entry.documentKey === documentKey)) {
        await persistPendingBlockConverts();
      }
      await persistPlaceholderFills(documentKey);
      for (const change of [...pendingMedia.values()]) {
        if (change.kind !== 'project-details-rows' || change.payload.document !== documentKey) continue;
        await persistDetailsRows(change);
        pendingMedia.delete(change.id);
      }

      const pendingMediaForDocument = [...pendingMedia.values()].filter((change) =>
        isPathPendingMediaChange(change) && String(change.payload.document || '') === documentKey,
      );
      if (pendingMediaForDocument.length) {
        const response = await fetch('/api/content-batch', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            crops: pendingMediaForDocument
              .filter((change) => change.kind === 'crop')
              .map((change) => change.payload),
            grids: pendingMediaForDocument
              .filter((change) => change.kind === 'grid')
              .map((change) => change.payload),
            carousels: pendingMediaForDocument
              .filter((change) => change.kind === 'carousel')
              .map((change) => change.payload),
            captions: pendingMediaForDocument
              .filter((change) => change.kind === 'caption')
              .map((change) => change.payload),
            spacing: pendingMediaForDocument
              .filter((change) => change.kind === 'layout-field')
              .map((change) => change.payload),
          }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not save pending media before inserting images.');
        const ids = pendingMediaForDocument
          .filter((change) => pendingMedia.get(change.id) === change)
          .map((change) => {
            pendingMedia.delete(change.id);
            return change.id;
          });
        if (ids.length) window.dispatchEvent(new CustomEvent('vcd:dev-pending-committed', { detail: { ids } }));
      }

      const dirtyText = dirtyTextStates().filter((state) => state.document === documentKey);
      const dirtySpacing = dirtySpacingStates().filter((state) => state.document === documentKey);
      const dirtyIntroHeights = dirtyIntroHeightStates().filter((state) => state.document === documentKey);
      if (!dirtyText.length && !dirtySpacing.length && !dirtyIntroHeights.length) {
        updateActions();
        return;
      }

      if (dirtyText.length) {
        const response = await fetch('/api/content-text', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            changes: dirtyText.map((state) => withDevEditTarget({
              document: state.document,
              path: state.path,
              value: readValue(state),
            }, state.element)),
          }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not save pending text before inserting images.');
        dirtyText.forEach((state) => {
          state.savedValue = readValue(state);
        });
      }

      const dirtyLayout = [
        ...dirtySpacing.map((state) => withDevEditTarget({
          document: state.document,
          path: state.writePath,
          value: state.currentValue,
        }, state.element)),
        ...dirtyIntroHeights.map((state) => withDevEditTarget({
          document: state.document,
          path: state.path,
          value: state.currentValue,
        }, state.element)),
      ];
      if (dirtyLayout.length) {
        const response = await fetch('/api/content-spacing', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            changes: dirtyLayout,
          }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not save pending layout before inserting images.');
        dirtySpacing.forEach((state) => {
          state.savedValue = cloneSpacing(state.currentValue);
          state.visualSavedValue = cloneSpacing(state.currentValue);
          syncSpacingControl(state);
        });
        dirtyIntroHeights.forEach((state) => syncIntroHeightDocument(
          state.document,
          state.currentValue,
        ));
      }

      updateActions();
    };

    const persistPendingBlockConverts = async () => {
      if (!pendingBlockConverts.length) return;
      const pending = [...pendingBlockConverts]
        .filter((entry) => !entry.skipPersist)
        .sort((a, b) => a.index - b.index);
      if (!pending.length) {
        pendingBlockConverts.length = 0;
        return;
      }
      for (const entry of pending) {
        let index = entry.index;
        try {
          const path = JSON.parse(entry.root.dataset.devSpacingPath || '[]');
          if (Array.isArray(path) && typeof path.at(-2) === 'number') {
            index = path.at(-2) as number;
          }
        } catch {
        }
        const body: Record<string, unknown> = {
          action: 'convert',
          target: sectionEditTarget(entry.root),
          document: entry.documentKey,
          index,
          type: entry.to,
        };
        if (entry.to === 'sectionTitle') body.level = entry.level ?? 2;
        const response = await fetch('/api/content-section', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not convert the section.');
        pendingBlockConverts.splice(pendingBlockConverts.indexOf(entry), 1);
      }
      pendingBlockConverts.length = 0;
    };

    const revertDirtyEdits = () => {
      dirtyTextStates().forEach((state) => {
        renderValue(state, state.savedValue);
      });
      dirtySpacingStates().forEach((state) => {
        state.currentValue = cloneSpacing(state.savedValue);
        state.visualSavedValue = cloneSpacing(state.savedValue);
        applySpacingClass(state.element, state.savedValue);
        syncSpacingControl(state);
      });
      const dirtyHeights = dirtyIntroHeightStates();
      dirtyHeights.forEach((state) => syncIntroHeightDocument(
        state.document,
        state.savedValue,
        state.savedValue,
      ));
    };

    const unsavedChangeCount = () =>
      dirtyTextStates().length
      + dirtySpacingStates().length
      + dirtyIntroHeightStates().length
      + pendingMedia.size
      + pendingSectionDeletes.length
      + pendingSectionInserts.length
      + pendingBlockConverts.length
      + persistedMediaInserts.length;

    window.addEventListener('vcd:before-reload', (event) => {
      const dirtyCount = unsavedChangeCount() - persistedMediaInserts.length;
      const draft = { dirty: false };
      window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: draft }));
      if (!dirtyCount && !draft.dirty && !actionsBusy) return;

      const message = dirtyCount === 1
        ? 'Reload will discard 1 unsaved edit on this page. Continue?'
        : `Reload will discard ${dirtyCount} unsaved edits on this page. Continue?`;
      if (!window.confirm(message)) {
        event.preventDefault();
      }
    }, { signal: editorSignal });

    let unpublishedFiles: string[] = [];
    let unpublishedDetails: Record<string, string[]> = {};
    let publishStatusRequest = 0;

    let styleEngineDirtyCount = 0;

    let publishKnown = false;
    const remoteWritesBlocked = () => document.documentElement.classList.contains('is-remote-editor');
    let publishReadOnly = false;

    let actionsBusy = false;

    let branchUpdateAvailable = false;
    let branchUpdateBusy = false;
    let branchUpdateMessage = '';

    const syncBranchUpdateBar = () => {
      const editing = document.documentElement.classList.contains('is-dev-mode');
      const draft = { dirty: false };
      window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: draft }));
      branchUpdateButton.textContent = (hasPendingEdits() || draft.dirty) ? 'Save & Update' : 'Update';
      branchUpdateActions.hidden = !branchUpdateBusy
        && ((!branchUpdateAvailable && !branchUpdateMessage) || !editing);
      branchUpdateStatus.textContent = branchUpdateMessage
        || (branchUpdateBusy ? 'Updating…' : 'Update available');
      branchUpdateButton.disabled = branchUpdateBusy || actionsBusy || pageHistory.busy || !branchUpdateAvailable;
      branchUpdateButton.classList.toggle('is-dev-actions-busy', branchUpdateBusy);
    };

    const hasPendingEdits = () => Boolean(
      dirtyTextStates().length
      || dirtySpacingStates().length
      || dirtyIntroHeightStates().length
      || pendingMedia.size
      || pendingSectionDeletes.length
      || pendingSectionInserts.length
      || pendingBlockConverts.length
      || persistedMediaInserts.length,
    );

    let stickyStatus = '';
    const setStickyStatus = (message: string) => {
      stickyStatus = message;
      status.textContent = message;
    };

    const textHistoryValues = new WeakMap<EditableTextState, EditableTextValue>();
    const heightHistoryValues = new WeakMap<EditableIntroHeightState, number>();
    let historyReady = false;
    let historyCaptureQueued = false;
    let suppressHistory = false;
    const ledgerOperations: Record<PendingMediaChange['kind'], string> = {
      crop: 'Crop', grid: 'Grid layout', carousel: 'Carousel', caption: 'Caption',
      'listing-order': 'Listing order', 'section-order': 'Section order',
      'placeholder-fill': 'Media added', 'style-token': 'Colour token',
      'section-nav': 'Section navigation', 'media-remove': 'Media removed',
      'project-settings': 'Project settings', 'gallery-membership': 'Gallery membership',
      'project-details-rows': 'Project details', annotation: 'Annotation',
      'layout-field': 'Layout',
    };

    const ledgerTarget = (key: unknown, path: unknown = []) => {
      const target = typeof key === 'string' && key ? key : 'Page';
      if (!Array.isArray(path)) return target;
      const parts = path.map(String);
      if (parts[0] === 'sections' && typeof path[1] === 'number') {
        parts.splice(0, 2, `Block ${path[1] + 1}`);
      }
      return [target, ...parts].join(' / ');
    };

    type PendingLedgerRow = {
      label: string;
      operation: string;
      target?: HTMLElement | null;
      text?: EditableTextState;
      href?: string;
      revert?: () => void | Promise<void>;
      clearHistory?: boolean;
      description?: string;
    };

    const hasLedgerTarget = (element: HTMLElement | null | undefined): element is HTMLElement =>
      Boolean(element?.isConnected && !element.closest('[hidden], [inert]') && element.getClientRects().length);

    const ledgerProjectSlugs = new Set<string>(JSON.parse(actions.dataset.devLedgerProjects || '[]'));
    const ledgerPageHref = (key: unknown) => {
      const docs = sabiDocsPages.find((page) => page.key === key);
      if (docs) return `/sabi/${docs.slug}/`;
      if (key === 'home') return '/';
      if (typeof key === 'string' && (/^(about|styles|analytics|sabi|play|work|digital)$/.test(key)
        || ledgerProjectSlugs.has(key))) return `/${key}/`;
    };

    const pendingLedgerRows = (): PendingLedgerRow[] => {
      const section = (key: string, index: number, operation: string, target: HTMLElement | null) => ({
        label: ledgerTarget(key, ['sections', index]), operation, target, href: ledgerPageHref(key),
      });
      return [
        ...dirtyTextStates().map((text) => ({
          label: ledgerTarget(text.document, text.path), operation: 'Text', target: text.element, text,
          href: ledgerPageHref(text.document),
          revert: () => {
            for (const state of textStates) {
              if (state.document === text.document && valuesMatch(state.path.map(String), text.path.map(String))) {
                renderValue(state, state.savedValue);
              }
            }
          },
        })),
        ...dirtySpacingStates().map((state) => ({
          label: ledgerTarget(state.document, state.path), operation: 'Spacing', target: state.element,
          href: ledgerPageHref(state.document),
          description: `${state.savedValue[currentSpacingViewport()]} → ${state.currentValue[currentSpacingViewport()]}`,
          revert: () => {
            state.currentValue = cloneSpacing(state.savedValue);
            syncSpacingControl(state);
          },
        })),
        ...dirtyIntroHeightStates().map(({ document, path, element }) => ({
          label: ledgerTarget(document, path), operation: 'Intro height', target: element, href: ledgerPageHref(document),
          revert: () => {
            const height = dirtyIntroHeightStates().find((state) => state.document === document);
            if (height) syncIntroHeightDocument(document, height.savedValue);
          },
        })),
        ...[...pendingMedia.values()].map((change) => {
          const { id, kind, payload, root } = change;
          const key = payload.document ?? payload.slug;
          const path = payload.path ?? (payload.token ? [payload.token] : []);
          const grid = typeof payload.grid === 'string'
            ? document.querySelector<HTMLElement>(`[data-dev-project-grid="${CSS.escape(payload.grid)}"], [data-home-list="${CSS.escape(payload.grid)}"]`)
            : null;
          const card = typeof key === 'string'
            ? (grid ?? document).querySelector<HTMLElement>(`[data-dev-project-slug="${CSS.escape(key)}"]`)
            : null;
          const zone = typeof key === 'string' ? getDropZone(key) : null;
          const sectionId = (payload.target as { sectionId?: unknown } | undefined)?.sectionId;
          const block = typeof sectionId === 'string'
            ? zone?.querySelector<HTMLElement>(`[data-dev-content-id="${CSS.escape(sectionId)}"]`)
            : typeof key === 'string' && Array.isArray(path)
            && path[0] === 'sections' && typeof path[1] === 'number'
            ? findSectionRootByIndex(path[1], key)
            : null;
          const token = typeof payload.token === 'string'
            ? document.querySelector<HTMLElement>(`[data-color-token-name="${CSS.escape(payload.token)}"]`)
            : null;
          return {
            label: ledgerTarget(key ?? payload.grid ?? (kind === 'style-token' ? 'Styles' : undefined), path),
            operation: ledgerOperations[kind],
            target: [root, block, token, card, grid, zone].find(hasLedgerTarget),
            href: ledgerPageHref(key ?? payload.grid ?? (kind === 'style-token' ? 'styles' : undefined)),
            clearHistory: true,
            revert: () => {
              if (pendingMedia.get(id) !== change) return;
              change.revert();
              if (pendingMedia.get(id) === change) pendingMedia.delete(id);
            },
          };
        }),
        ...pendingSectionDeletes.map((entry) => ({
          ...section(entry.documentKey, entry.deletedIndex, 'Removed',
            entry.insertBefore instanceof HTMLElement && entry.insertBefore.isConnected ? entry.insertBefore
              : findSectionRootByIndex(Math.max(0, entry.deletedIndex - 1), entry.documentKey) ?? getDropZone(entry.documentKey)),
          clearHistory: true,
          revert: () => undoSectionDelete(entry),
        })),
        ...pendingSectionInserts.map((entry) => ({
          ...section(entry.documentKey, entry.index, 'Added', entry.root),
          clearHistory: true,
          revert: async () => {
            if (!await deleteSectionAt(entry.root, { ledgerReset: true })) throw new Error('Could not remove this block.');
          },
        })),
        ...pendingBlockConverts.map((entry, index) => ({
          ...section(entry.documentKey, entry.index, 'Converted', entry.root),
          clearHistory: true,
          revert: pendingBlockConverts.slice(index + 1).some((later) => later.previousRoot === entry.root
            || later.textState === entry.textState)
            ? undefined : () => revertPendingBlockConverts([entry]),
        })),
        ...persistedMediaInserts.map((entry) => ({
          ...section(entry.documentKey, entry.index, 'Media added', entry.root),
          clearHistory: true,
          revert: () => revertPersistedMediaInserts([entry]),
        })),
      ];
    };

    let highlighted: HTMLElement[] = [];
    let revealTimer = 0;
    const clearLedgerHighlight = () => {
      window.clearTimeout(revealTimer);
      highlighted.forEach((element) => element.classList.remove('is-dev-ledger-target', 'is-dev-ledger-text'));
      highlighted = [];
    };
    const highlightLedgerRow = ({ target, text }: PendingLedgerRow) => {
      clearLedgerHighlight();
      if (!hasLedgerTarget(target)) return [];
      const paragraphs = [...target.children].filter((child): child is HTMLElement =>
        child instanceof HTMLElement && child.matches('p, div'));
      if (text && Array.isArray(text.savedValue)) {
        const current = readValue(text);
        if (Array.isArray(current) && current.length === paragraphs.length
          && paragraphs.every((element, index) => serializeInlineHtml(element) === current[index])) {
          let start = 0;
          let end = current.length;
          let savedEnd = text.savedValue.length;
          while (start < end && start < savedEnd && current[start] === text.savedValue[start]) start++;
          while (end > start && savedEnd > start && current[end - 1] === text.savedValue[savedEnd - 1]) {
            end--;
            savedEnd--;
          }
          highlighted = current.length === text.savedValue.length
            ? paragraphs.filter((_, index) => current[index] !== text.savedValue[index])
            : paragraphs.slice(start, end);
        }
      }
      if (!highlighted.length) highlighted = [target];
      highlighted.forEach((element) => element.classList.add(text ? 'is-dev-ledger-text' : 'is-dev-ledger-target'));
      return highlighted;
    };

    const ledgerRowTargets = new WeakMap<HTMLElement, PendingLedgerRow>();
    const ledgerReverts = new WeakMap<HTMLElement, PendingLedgerRow>();
    const ledgerUndoIcon = actions.querySelector<HTMLTemplateElement>('[data-ledger-undo-icon]');
    let ledgerReverting = false;

    const placeLedger = () => {
      const bar = actions.getBoundingClientRect();
      ledger.style.setProperty('--ledger-room', `${Math.max(0, bar.top - 16)}px`);
      ledger.style.setProperty('--ledger-bar-width', `${bar.width}px`);
      clampToViewport(ledger, bar.right - ledger.offsetWidth, bar.top - ledger.offsetHeight - 6);
    };

    const renderLedger = () => {
      const group = (label?: string) => {
        if (label) {
          const heading = document.createElement('h2');
          heading.textContent = label;
          ledger.append(heading);
        }
        const list = document.createElement('ul');
        ledger.append(list);
        return list;
      };
      const active = ledger.ownerDocument.activeElement;
      const focusedItem = active instanceof HTMLElement ? active.closest('li') : null;
      const focusedIndex = focusedItem && ledger.contains(focusedItem)
        ? [...ledger.querySelectorAll('li')].indexOf(focusedItem) : -1;
      const focusedReset = active instanceof HTMLElement && active.matches('.dev-save-ledger__reset');
      clearLedgerHighlight();
      ledger.replaceChildren();
      const pending = pendingLedgerRows();
      if (pending.length) {
        const list = group(unpublishedFiles.length ? 'Unsaved' : undefined);
        for (const entry of pending) {
          const item = document.createElement('li');
          const local = hasLedgerTarget(entry.target);
          const href = !local && entry.href && location.pathname.replace(/\/?$/, '/') !== entry.href ? entry.href : '';
          const row = local ? document.createElement('button') : href ? document.createElement('a') : document.createElement('span');
          row.className = 'dev-save-ledger__row';
          row.dataset.ledgerRow = '';
          if (row instanceof HTMLButtonElement) {
            row.type = 'button';
            ledgerRowTargets.set(row, entry);
          } else if (row instanceof HTMLAnchorElement) {
            row.href = href;
            row.target = '_blank';
            row.rel = 'noopener';
            row.setAttribute('aria-label', `${entry.label} / ${entry.operation} (opens in a new tab)`);
          }
          const title = document.createElement('span');
          const [key, ...path] = entry.label.split(' / ');
          const page = sabiDocsPages.find((entry) => entry.key === key)?.label
            ?? key.replace(/(^|-)([a-z])/g, (_, separator, letter) => `${separator ? ' ' : ''}${letter.toUpperCase()}`);
          const blockLabel = path.shift();
          const field = path.at(-1) ?? blockLabel;
          const fieldLabel = field?.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
          title.textContent = entry.operation === 'Text' && field === 'paragraphs'
            ? 'Body text' : fieldLabel ?? entry.operation;
          if (entry.operation !== 'Text' && blockLabel?.startsWith('Block ')) title.textContent = blockLabel;
          const operation = document.createElement('span');
          operation.className = 'dev-save-ledger__operation';
          const change = entry.description ?? (entry.operation === 'Text' ? 'Edited'
            : entry.operation === 'Section order' ? 'Reordered' : entry.operation);
          operation.textContent = [page, entry.operation === 'Text' && blockLabel?.startsWith('Block ') ? blockLabel : undefined, change].filter(Boolean).join(' · ');
          row.append(title, operation);
          item.append(row);
          if (entry.revert) {
            const reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'dev-save-ledger__reset';
            reset.setAttribute('aria-label', `Reset ${title.textContent} on ${page}`);
            reset.disabled = actionsBusy || branchUpdateBusy || ledgerReverting;
            if (ledgerUndoIcon) reset.append(ledgerUndoIcon.content.cloneNode(true));
            ledgerReverts.set(reset, entry);
            item.append(reset);
          }
          list.append(item);
        }
      }
      if (unpublishedFiles.length) {
        const list = group(pending.length ? 'Unpublished' : undefined);
        for (const file of unpublishedFiles) {
          const item = document.createElement('li');
          const title = document.createElement('span');
          title.textContent = file;
          item.append(title);
          for (const detail of unpublishedDetails[file] ?? []) {
            const field = document.createElement('span');
            field.className = 'dev-save-ledger__detail';
            field.textContent = detail;
            item.append(field);
          }
          list.append(item);
        }
      }
      placeLedger();
      if (focusedIndex >= 0) {
        const items = ledger.querySelectorAll('li');
        const item = items[Math.min(focusedIndex, items.length - 1)];
        const selector = focusedReset ? '.dev-save-ledger__reset:not(:disabled)' : 'button[data-ledger-row], a[data-ledger-row]';
        (item?.querySelector<HTMLElement>(selector) ?? ledgerButton).focus({ preventScroll: true });
      }
    };

    const getLedgerRow = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>('[data-ledger-row]') : null;
    const previewLedgerRow = (event: Event) => {
      const row = getLedgerRow(event.target);
      if (!row) {
        clearLedgerHighlight();
        return;
      }
      const entry = ledgerRowTargets.get(row);
      if (entry) highlightLedgerRow(entry);
      else clearLedgerHighlight();
    };

    ledger.addEventListener('pointerover', (event) => {
      if (getLedgerRow(event.target) !== getLedgerRow(event.relatedTarget)) previewLedgerRow(event);
    }, { signal: editorSignal });
    ledger.addEventListener('pointerout', (event) => {
      if (getLedgerRow(event.target) === getLedgerRow(event.relatedTarget)) return;
      const row = getLedgerRow(ledger.ownerDocument.activeElement);
      const entry = row && ledgerRowTargets.get(row);
      if (entry) highlightLedgerRow(entry);
      else clearLedgerHighlight();
    }, { signal: editorSignal });
    ledger.addEventListener('focusin', previewLedgerRow, { signal: editorSignal });
    ledger.addEventListener('focusout', clearLedgerHighlight, { signal: editorSignal });
    ledger.addEventListener('click', async (event) => {
      const reset = event.target instanceof Element ? event.target.closest<HTMLElement>('.dev-save-ledger__reset') : null;
      const change = reset && ledgerReverts.get(reset);
      if (change?.revert) {
        if (ledgerReverting || actionsBusy || branchUpdateBusy || pageHistory.busy) return;
        captureFieldHistory();
        pageHistory.breakGroup();
        ledgerReverting = true;
        actionsBusy = true;
        window.dispatchEvent(new CustomEvent('vcd:dev-save-state', { detail: { saving: true } }));
        stickyStatus = '';
        try {
          await change.revert();
          if (change.clearHistory) {
            captureFieldHistory();
            pageHistory.clear();
          }
          syncPageTopSpacingControls(false);
          syncIntroRunControls();
          window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        } catch (error) {
          setStickyStatus(error instanceof Error ? error.message : 'Could not reset this change.');
        } finally {
          actionsBusy = false;
          ledgerReverting = false;
          window.dispatchEvent(new CustomEvent('vcd:dev-save-state', { detail: { saving: false } }));
          captureFieldHistory();
          updateActions();
          void refreshPublishState();
        }
        return;
      }
      const row = getLedgerRow(event.target);
      const entry = row && ledgerRowTargets.get(row);
      if (!entry || !hasLedgerTarget(entry.target)) return;
      closeLedger(true);
      const targets = highlightLedgerRow(entry);
      const headerBottom = Math.max(0, siteHeader?.getBoundingClientRect().bottom ?? 0);
      const visibleBottom = Math.min((actions.ownerDocument.defaultView ?? window).innerHeight, actions.getBoundingClientRect().top);
      const visible = targets.some((target) => {
        const bounds = target.getBoundingClientRect();
        return bounds.bottom > headerBottom && bounds.top < visibleBottom;
      });
      if (!visible) scrollToEditorBlock(targets[0] ?? entry.target, editorSignal);
      revealTimer = window.setTimeout(clearLedgerHighlight, 1600);
    }, { signal: editorSignal });

    const closeLedger = (restoreFocus = false) => {
      if (!ledger.matches(':popover-open')) return;
      ledger.hidePopover();
      clearLedgerHighlight();
      ledgerButton.setAttribute('aria-expanded', 'false');
      if (restoreFocus) ledgerButton.focus({ preventScroll: true });
    };

    ledgerButton.addEventListener('click', () => {
      if (ledger.matches(':popover-open')) {
        closeLedger();
        return;
      }
      ledger.showPopover();
      ledgerButton.setAttribute('aria-expanded', 'true');
      renderLedger();
    }, { signal: editorSignal });
    actions.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !ledger.matches(':popover-open')) return;
      event.preventDefault();
      event.stopPropagation();
      closeLedger(true);
    }, { signal: editorSignal });
    document.addEventListener('pointerdown', (event) => {
      const path = event.composedPath();
      if (!path.includes(ledger) && !path.includes(actions)) closeLedger();
    }, { signal: editorSignal });
    const onLedgerResize = (event?: Event) => {
      if (event?.currentTarget === window && actions.ownerDocument.defaultView !== window) return;
      if (ledger.matches(':popover-open')) placeLedger();
    };
    let ledgerWindow: Window = window;
    const onLedgerMoved = () => {
      if (ledgerWindow === (actions.ownerDocument.defaultView ?? window)) return;
      if (ledgerWindow !== window) ledgerWindow.removeEventListener('resize', onLedgerResize);
      ledgerWindow = actions.ownerDocument.defaultView ?? window;
      if (ledgerWindow !== window) ledgerWindow.addEventListener('resize', onLedgerResize);
      onLedgerResize();
    };
    window.addEventListener('resize', onLedgerResize, { signal: editorSignal });
    window.addEventListener('vcd:canvas-chrome-moved', onLedgerMoved, { signal: editorSignal });
    onLedgerMoved();
    editorSignal.addEventListener('abort', () => {
      if (ledgerWindow !== window) ledgerWindow.removeEventListener('resize', onLedgerResize);
    }, { once: true });
    editorSignal.addEventListener('abort', () => {
      closeLedger();
      clearLedgerHighlight();
    }, { once: true });

    const captureFieldHistory = () => {
      historyCaptureQueued = false;
      if (editorSignal.aborted) return;
      const changes = collectTextHistory(textStates, textHistoryValues);
      spacingStates.forEach((state) => {
        const before = spacingHistoryValues.get(state);
        const after = cloneSpacing(state.currentValue);
        spacingHistoryValues.set(state, after);
        if (before && !spacingEqual(before, after)) {
          const restore = (value: SpacingMap) => {
            state.currentValue = cloneSpacing(value);
            spacingHistoryValues.set(state, cloneSpacing(value));
            applySpacingClass(state.element, value);
            syncSpacingControl(state);
          };
          changes.push({ undo: () => restore(before), redo: () => restore(after), key: `spacing:${state.document}:${state.path.join('.')}` });
        }
        const height = state.introHeight;
        if (!height) return;
        const oldHeight = heightHistoryValues.get(height);
        const newHeight = height.currentValue;
        heightHistoryValues.set(height, newHeight);
        if (oldHeight === undefined || oldHeight === newHeight) return;
        const restore = (value: number) => {
          height.currentValue = value;
          heightHistoryValues.set(height, value);
          syncIntroHeightControl(height);
        };
        changes.push({ undo: () => restore(oldHeight), redo: () => restore(newHeight), key: `height:${height.document}` });
      });
      if (!historyReady || suppressHistory || actionsBusy) return;
      pushFieldHistory(pageHistory, changes, () => {
        stickyStatus = '';
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        updateActions();
      });
    };

    const updateActions = () => {
      if (!historyCaptureQueued) {
        historyCaptureQueued = true;
        queueMicrotask(captureFieldHistory);
      }
      const dirtyCount = unsavedChangeCount();
      const unpublishedCount = unpublishedFiles.length;

      textStates.forEach((state) => {
        if (state.kind === 'paragraphs') {
          refreshParagraphWrapping(state.element, state.element.dataset.devTextLegacyBalance === 'true');
        }
        state.element.classList.toggle(
          'is-dev-text-dirty',
          !valuesMatch(readValue(state), state.savedValue),
        );
      });
      spacingStates.forEach(syncSpacingControl);

      actions.hidden = (!dirtyCount && !unpublishedCount && !styleEngineDirtyCount && stickyStatus !== 'Saved.')
        || !document.documentElement.classList.contains('is-dev-mode');
      ledgerButton.hidden = !dirtyCount && !unpublishedCount;
      const countLabel = dirtyCount
        ? `${dirtyCount} unsaved ${dirtyCount === 1 ? 'change' : 'changes'}`
        : `${unpublishedCount} unpublished ${unpublishedCount === 1 ? 'file' : 'files'}`;
      if (ledgerLabel.textContent !== countLabel) ledgerLabel.textContent = countLabel;
      if (actions.hidden || ledgerButton.hidden) {
        closeLedger();
        clearLedgerHighlight();
      }
      else if (ledger.matches(':popover-open')) renderLedger();
      const message = stickyStatus || (!dirtyCount && !unpublishedCount && styleEngineDirtyCount
        ? `${styleEngineDirtyCount} style ${styleEngineDirtyCount === 1 ? 'file' : 'files'} to publish`
        : '');
      if (status.textContent !== message) status.textContent = message;
      revertButton.hidden = !(dirtyCount || unpublishedCount);
      revertButton.textContent = dirtyCount ? 'Revert all' : 'Revert files';
      saveButton.hidden = false;
      commitStylesButton.hidden = publishReadOnly || !styleEngineDirtyCount;
      publishButton.hidden = publishReadOnly || !publishKnown;
      if (!actionsBusy && !branchUpdateBusy) {
        saveButton.disabled = !dirtyCount;
        revertButton.disabled = false;
        commitStylesButton.disabled = false;
      } else {
        saveButton.disabled = true;
        publishButton.disabled = true;
        revertButton.disabled = true;
        commitStylesButton.disabled = true;
      }
      saveButton.classList.toggle('is-dev-actions-busy', actionsBusy);
      publishButton.classList.toggle('is-dev-actions-busy', actionsBusy);
      revertButton.classList.toggle('is-dev-actions-busy', actionsBusy);
      commitStylesButton.classList.toggle('is-dev-actions-busy', actionsBusy);
      syncBranchUpdateBar();
    };

    const SCROLL_RESTORE_KEY = 'vcd-dev-scroll-y';
    const restoreScrollAfterReload = () => {
      const raw = sessionStorage.getItem(SCROLL_RESTORE_KEY);
      if (raw == null) return;
      sessionStorage.removeItem(SCROLL_RESTORE_KEY);
      const y = Number(raw);
      if (!Number.isFinite(y)) return;
      pageScope.frame(() => {
        window.scrollTo(0, y);
      });
    };
    restoreScrollAfterReload();

    const buildInsertedSection = (
      type: Exclude<InsertableSectionType, 'divider' | RailSectionType>,
      documentKey: string,
      index: number,
      spacing: SpacingValue,
      intro?: boolean,
      introHeight = 75,
    ) => {
      const sectionPath = ['sections', index] as Array<string | number>;
      const spacingClass = projectStackClassName(spacing, false);
      const introClass = intro ? ' project-block--intro' : '';

      if (type === 'projectDetails') {
        const section = document.createElement('section');
        section.className = spacingClass
          ? `project-block project-block--text project-details ${spacingClass}${introClass}`
          : `project-block project-block--text project-details${introClass}`;
        section.dataset.devSpacingDocument = documentKey;
        section.dataset.devSpacingPath = JSON.stringify([...sectionPath, 'spacing']);
        section.dataset.devSpacingValue = spacing;
        section.dataset.devSpacingValues = JSON.stringify(resolveProjectStackSpacing(spacing));
        section.dataset.devSectionDeletable = 'projectDetails';
        section.dataset.devProjectDetails = '';
        const title = document.createElement('h2');
        title.className = 'project-details__title';
        title.dataset.devTextDocument = documentKey;
        title.dataset.devTextPath = JSON.stringify([...sectionPath, 'title']);
        title.dataset.devTextKind = 'text';
        title.textContent = 'Project details & credits';
        section.append(title);
        const list = document.createElement('dl');
        list.className = 'project-details__list';
        section.append(list);
        const row = createDetailsRow(section);
        row.querySelector('dt')!.textContent = 'Role';
        list.append(row);
        syncProjectDetailsRowPaths(section);
        return { root: section, textElement: title, textKind: 'text' as const, textPath: [...sectionPath, 'title'] };
      }

      if (type === 'projectList') {
        const section = document.createElement('section');
        section.className = `project-block project-block--text home-list ${spacingClass}`.trim();
        section.dataset.homeList = 'home';
        section.dataset.devListingGrid = 'home';
        section.dataset.devSpacingDocument = documentKey;
        section.dataset.devSpacingPath = JSON.stringify([...sectionPath, 'spacing']);
        section.dataset.devSpacingValue = spacing;
        section.dataset.devSpacingValues = JSON.stringify(resolveProjectStackSpacing(spacing));
        section.dataset.devSectionDeletable = 'projectList';
        const title = document.createElement('h2');
        title.className = 'site-heading';
        title.dataset.devTextDocument = documentKey;
        title.dataset.devTextPath = JSON.stringify([...sectionPath, 'title']);
        title.dataset.devTextKind = 'text';
        title.textContent = 'Projects';
        const rows = document.createElement('ul');
        rows.className = 'home-list__rows';
        rows.setAttribute('role', 'list');
        const empty = document.createElement('p');
        empty.className = 'home-list__empty';
        empty.dataset.homeListEmpty = '';
        empty.textContent = 'No projects';
        section.append(title, rows, empty);
        return { root: section, textElement: title, textKind: 'text' as const, textPath: [...sectionPath, 'title'] };
      }

      if (type === 'award') {
        const template = document.querySelector<HTMLTemplateElement>('[data-award-template]')!;
        const section = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
        section.className = `project-block project-award ${spacingClass}`;
        section.dataset.devSpacingDocument = documentKey;
        section.dataset.devSpacingPath = JSON.stringify([...sectionPath, 'spacing']);
        section.dataset.devSpacingValue = spacing;
        section.dataset.devSpacingValues = JSON.stringify(resolveProjectStackSpacing(spacing));
        const proxy = section.querySelector<HTMLElement>('[data-dev-text-path]')!;
        proxy.dataset.devTextDocument = documentKey;
        proxy.dataset.devTextPath = JSON.stringify([...sectionPath, 'href']);
        const input = section.querySelector<HTMLInputElement>('[data-award-input]')!;
        input.id = `award-link-${crypto.randomUUID()}`;
        section.querySelector<HTMLLabelElement>('label')!.htmlFor = input.id;
        return { root: section, textElement: proxy, textKind: 'text' as const, textPath: [...sectionPath, 'href'] };
      }

      if (type === 'sidenotes') {
        const template = document.querySelector<HTMLTemplateElement>('[data-sidenotes-template]');
        if (!template?.content.firstElementChild) throw new Error('Sidenotes template is unavailable.');
        const section = template.content.firstElementChild.cloneNode(true) as HTMLElement;
        section.className = `project-block sidenotes ${spacingClass}`;
        section.dataset.devSpacingDocument = documentKey;
        section.dataset.devSpacingPath = JSON.stringify([...sectionPath, 'spacing']);
        section.dataset.devSpacingValue = spacing;
        section.dataset.devSpacingValues = JSON.stringify(resolveProjectStackSpacing(spacing));
        section.dataset.devSectionDeletable = 'sidenotes';
        const fields = [...section.querySelectorAll<HTMLElement>('[data-dev-text-path]')];
        const paragraph = fields[0];
        if (!paragraph || fields.length !== 3) throw new Error('Sidenotes template fields are unavailable.');
        const noteId = `sidenote-note-${crypto.randomUUID()}`;
        section.querySelector('[data-sidenote-note]')?.setAttribute('id', noteId);
        section.querySelector('[data-sidenote-toggle]')?.setAttribute('aria-controls', noteId);
        section.querySelector('.sidenotes__marker--reference')?.setAttribute('aria-describedby', noteId);
        fields.forEach((field, index) => {
          field.dataset.devTextDocument = documentKey;
          field.dataset.devTextPath = JSON.stringify([...sectionPath, 'items', 0, ['paragraph', 'continuation', 'note'][index]]);
        });
        return { root: section, textElement: paragraph, textKind: 'text' as const, textPath: [...sectionPath, 'items', 0, 'paragraph'] };
      }

      if (type === 'sectionTitle') {
        const wrapper = document.createElement('div');
        wrapper.className = spacingClass
          ? `project-block project-block--text ${spacingClass}${introClass}`
          : `project-block project-block--text${introClass}`;
        if (intro) {
          wrapper.dataset.devIntro = 'true';
          wrapper.dataset.devIntroHeightDocument = documentKey;
          wrapper.dataset.devIntroHeightPath = JSON.stringify(['introHeight']);
          wrapper.dataset.devIntroHeightValue = String(introHeight);
          wrapper.style.setProperty('--intro-height', String(introHeight));
        }
        wrapper.dataset.devSpacingDocument = documentKey;
        wrapper.dataset.devSpacingPath = JSON.stringify([...sectionPath, 'spacing']);
        wrapper.dataset.devSpacingValue = spacing;
        wrapper.dataset.devSpacingValues = JSON.stringify(resolveProjectStackSpacing(spacing));
        wrapper.dataset.devSectionDeletable = 'sectionTitle';

        const title = document.createElement('h2');
        title.className = 'project-section-title';
        title.dataset.devTextDocument = documentKey;
        title.dataset.devTextPath = JSON.stringify([...sectionPath, 'title']);
        title.dataset.devTextKind = 'text';
        title.textContent = 'Section title';
        wrapper.append(title);
        return { root: wrapper, textElement: title, textKind: 'text' as const, textPath: [...sectionPath, 'title'] };
      }

      const section = document.createElement('section');
      section.className = spacingClass
        ? `project-block project-block--text ${spacingClass}${introClass}`
        : `project-block project-block--text${introClass}`;
      if (intro) {
        section.dataset.devIntro = 'true';
        section.dataset.devIntroHeightDocument = documentKey;
        section.dataset.devIntroHeightPath = JSON.stringify(['introHeight']);
        section.dataset.devIntroHeightValue = String(introHeight);
        section.style.setProperty('--intro-height', String(introHeight));
      }
      section.dataset.devSpacingDocument = documentKey;
      section.dataset.devSpacingPath = JSON.stringify([...sectionPath, 'spacing']);
      section.dataset.devSpacingValue = spacing;
      section.dataset.devSpacingValues = JSON.stringify(resolveProjectStackSpacing(spacing));
      section.dataset.devSectionDeletable = type === 'quote' ? 'quote' : 'bodyText';

      const body = document.createElement(type === 'quote' ? 'blockquote' : 'div');
      body.className = type === 'quote' ? 'project-body-text project-quote' : 'project-body-text';
      body.dataset.devTextDocument = documentKey;
      body.dataset.devTextPath = JSON.stringify([...sectionPath, 'paragraphs']);
      body.dataset.devTextKind = 'paragraphs';
      const paragraph = document.createElement('p');
      paragraph.append(createParagraphPlaceholderBreak());
      body.append(paragraph);
      section.append(body);
      return {
        root: section,
        textElement: body,
        textKind: 'paragraphs' as const,
        textPath: [...sectionPath, 'paragraphs'],
      };
    };

    const buildConvertedSection = (
      type: 'bodyText' | 'sectionTitle',
      documentKey: string,
      index: number,
      spacing: SpacingValue,
      text: string,
      level: 2 | 3 = 2,
    ) => {
      if (type === 'sectionTitle') {
        const built = buildInsertedSection('sectionTitle', documentKey, index, spacing);
        const nextTag = level === 3 ? 'h3' : 'h2';
        let title = built.textElement;
        if (title.tagName !== nextTag.toUpperCase()) {
          const heading = document.createElement(nextTag);
          [...title.attributes].forEach((attr) => heading.setAttribute(attr.name, attr.value));
          heading.className = title.className;
          title.replaceWith(heading);
          title = heading;
        }
        title.textContent = text;
        if (!text) title.append(createParagraphPlaceholderBreak());
        return { ...built, textElement: title };
      }

      const built = buildInsertedSection('bodyText', documentKey, index, spacing);
      const paragraph = document.createElement('p');
      const lines = text.split('\n');
      lines.forEach((line, lineIndex) => {
        if (lineIndex) paragraph.append(document.createElement('br'));
        if (line) paragraph.append(document.createTextNode(line));
      });
      if (!fragmentHasContent(paragraph)) paragraph.append(createParagraphPlaceholderBreak());
      built.textElement.replaceChildren(paragraph);
      return built;
    };

    const fragmentHasContent = (node: ParentNode) =>
      Boolean(
        serializeInlineHtml(node as HTMLElement) ||
        node.textContent?.replaceAll('\u00a0', ' ').trim(),
      );

    const stripParagraphPlaceholders = (paragraph: HTMLElement) => {
      paragraph.querySelectorAll(`br[${PARAGRAPH_PLACEHOLDER_ATTRIBUTE}]`).forEach((br) => br.remove());
    };

    const removeParagraphRootWhitespace = (element: HTMLElement) => {
      [...element.childNodes].forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) node.remove();
      });
    };

    const extractTrailingFromParagraph = (
      paragraph: HTMLElement,
      liveRange: Range,
    ) => {
      const afterRange = document.createRange();
      afterRange.setStart(liveRange.startContainer, liveRange.startOffset);
      afterRange.setEnd(paragraph, paragraph.childNodes.length);
      const trailing = afterRange.extractContents();

      const nextParagraph = document.createElement('p');
      const empty = !fragmentHasContent(trailing);
      if (empty) nextParagraph.append(createParagraphPlaceholderBreak());
      else nextParagraph.append(trailing);

      if (!fragmentHasContent(paragraph)) {
        paragraph.replaceChildren(createParagraphPlaceholderBreak());
      }

      return { nextParagraph, empty };
    };

    let splitBlockAtCaret = (_state: EditableTextState) => {};
    let tryMergeBlockAtCaret = (
      _state: EditableTextState,
      _direction: 'forward' | 'backward',
    ) => false;

    const bindTextState = createTextFieldBinder<EditableTextState>({
      textStates, editorSignal, pageHistory,
      isLinkPanelOpen: () => linkPanelOpen,
      clearStickyStatus: () => { stickyStatus = ''; },
      setStickyStatus, updateActions, removeParagraphRootWhitespace,
      hideFormatBar: () => hideFormatBar(),
      detailsFieldKey: (field, key) => detailsFieldKey(field, key),
      tryMergeBlockAtCaret: (state, direction) => tryMergeBlockAtCaret(state, direction),
      splitBlockAtCaret: (state) => splitBlockAtCaret(state),
    });

    const registerTextStates = (root: HTMLElement) => {
      root.querySelectorAll<HTMLElement>('[data-dev-text-document][data-dev-text-path]').forEach((element) => {
        if (textStates.some((state) => state.element === element)) return;
        try {
          const path = JSON.parse(element.dataset.devTextPath || '[]');
          const documentKey = element.dataset.devTextDocument || '';
          if (!Array.isArray(path) || !documentKey) return;
          const state: EditableTextState = {
            element, document: documentKey, path,
            kind: element.dataset.devTextKind === 'paragraphs' ? 'paragraphs' : 'text', savedValue: '',
          };
          state.savedValue = readValue(state);
          textStates.push(state);
          bindTextState(state);
          if (isDevContentEditing()) {
            element.setAttribute('contenteditable', state.kind === 'paragraphs' ? 'true' : 'plaintext-only');
            element.setAttribute('spellcheck', 'true');
          } else {
            element.removeAttribute('contenteditable');
            element.removeAttribute('spellcheck');
          }
        } catch {
        }
      });
    };

    const deletableSections: HTMLElement[] = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-dev-section-deletable][data-dev-spacing-document][data-dev-spacing-path]',
      ),
    ];

    let deleteSectionAt: (element: HTMLElement, options?: { ledgerReset?: boolean }) => Promise<PendingSectionDelete | undefined> = async () => undefined;
    let duplicateSectionAt: (element: HTMLElement) => void = () => {};

    window.addEventListener('vcd:dev-section-delete-request', ((event: CustomEvent<HTMLElement>) => {
      if (event.detail instanceof HTMLElement) void deleteSectionAt(event.detail);
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-section-duplicate-request', ((event: CustomEvent<HTMLElement>) => {
      if (event.detail instanceof HTMLElement) duplicateSectionAt(event.detail);
    }) as EventListener, { signal: editorSignal });

    const recordInsertHistory = (root: HTMLElement, label: string) => {
      const wasSuppressed = suppressHistory;
      suppressHistory = true;
      captureFieldHistory();
      let removal: PendingSectionDelete | undefined;
      const command = {
        label,
        undo: async () => {
          removal = await deleteSectionAt(root);
          if (!removal) throw new Error('This block can no longer be removed.');
        },
        redo: () => {
          if (!removal) throw new Error('This block can no longer be restored.');
          undoSectionDelete(removal);
        },
      };
      pageScope.timeout(() => {
        captureFieldHistory();
        suppressHistory = wasSuppressed;
        if (root.isConnected) pageHistory.push(command);
      }, 100);
    };


    splitBlockAtCaret = (state: EditableTextState) => {
      const root = state.element.closest<HTMLElement>(
        '[data-dev-section-deletable][data-dev-spacing-document]',
      );
      if (!root) return;

      let spacingPath: Array<string | number> = [];
      try {
        spacingPath = JSON.parse(root.dataset.devSpacingPath || '[]');
      } catch {
        spacingPath = [];
      }
      const sectionIndex = spacingPath.at(-2);
      if (typeof sectionIndex !== 'number') return;

      const selection = window.getSelection();
      if (!selection?.rangeCount) return;

      let payloadParagraphs: HTMLElement[] = [];
      let headingRemainder = '';

      if (state.kind === 'paragraphs') {
        const selected = selection.getRangeAt(0);
        if (!state.element.contains(selected.startContainer) || !state.element.contains(selected.endContainer)) return;
        if (!selected.collapsed) selected.deleteContents();
        const paragraph = ensureParagraphSelection(state.element);
        if (!paragraph) return;

        if (!selection.rangeCount) return;
        const range = selection.getRangeAt(0);
        if (!paragraph.contains(range.startContainer) && range.startContainer !== paragraph) {
          placeCaretInParagraph(paragraph, false);
        }
        const liveRange = selection.getRangeAt(0);
        if (!liveRange.collapsed) liveRange.deleteContents();

        const { nextParagraph, empty } = extractTrailingFromParagraph(
          paragraph,
          liveRange,
        );
        materializeParagraphs(state.element);
        const following: HTMLElement[] = [];
        let sibling = paragraph.nextElementSibling;
        while (sibling) {
          const next = sibling.nextElementSibling;
          if (sibling instanceof HTMLElement && sibling.matches('p, div')) {
            sibling.remove();
            following.push(sibling);
          }
          sibling = next;
        }
        payloadParagraphs = empty ? following : [nextParagraph, ...following];
      } else if (state.kind === 'text') {
        const liveRange = selection.getRangeAt(0);
        if (!state.element.contains(liveRange.startContainer)
          && liveRange.startContainer !== state.element) {
          return;
        }
        if (!liveRange.collapsed) liveRange.deleteContents();
        const caretRange = selection.getRangeAt(0);
        const pre = caretRange.cloneRange();
        pre.selectNodeContents(state.element);
        pre.setEnd(caretRange.startContainer, caretRange.startOffset);
        const offset = pre.toString().length;
        const text = readPlainDomText(state.element);
        headingRemainder = text.slice(offset);
        state.element.textContent = text.slice(0, offset);
      } else {
        return;
      }

      const built = insertSectionAt(root, 'bodyText', {
        placement: 'after',
        spacing: 'related',
        intro: root.dataset.devIntro === 'true',
      });
      if (!built?.textElement) return;

      if (payloadParagraphs.length) {
        built.textElement.replaceChildren(...payloadParagraphs);
      } else if (headingRemainder) {
        const paragraph = document.createElement('p');
        fillParagraph(paragraph, escapeTextHtml(headingRemainder));
        built.textElement.replaceChildren(paragraph);
      }

      updateActions();
    };

    const sectionRoots = (documentKey?: string) => {
      const zone = getDropZone(documentKey);
      return [...(zone?.querySelectorAll<HTMLElement>('[data-dev-spacing-document]') ?? [])];
    };
    const refreshSectionMenu = (state: EditableSpacingState) => {
      const roots = sectionRoots(state.document);
      const index = roots.indexOf(state.element);
      const previous = roots[index - 1];
      const currentIntro = state.element.dataset.devIntro === 'true';
      const previousIntro = previous?.dataset.devIntro === 'true';
      const hasIntro = roots.some((root) => root.dataset.devIntro === 'true');
      const boundary = currentIntro || previousIntro;
      const leading = currentIntro && !previousIntro;
      const trailing = !currentIntro && previousIntro;
      state.control.classList.toggle('is-intro-outer-gap', leading || trailing);
      state.control.classList.toggle('is-intro-leading-gap', leading);
      state.control.classList.toggle('is-intro-trailing-gap', trailing);
      if (state.control.dataset.gapTopPinned !== 'true') restoreGapToolbarTop(state.control);
      const normal = state.control.querySelector<HTMLElement>('[data-dev-normal-section-menu]');
      const intro = state.control.querySelector<HTMLElement>('[data-dev-intro-section-menu]');
      if (normal) normal.hidden = boundary;
      if (state.element.closest<HTMLElement>('[data-dev-project-drop-zone]')?.dataset.devSectionTypes) {
        const present = new Set(roots.map((root) => root.dataset.devSectionDeletable));
        state.menu.querySelectorAll<HTMLButtonElement>('[data-dev-section-type]').forEach((button) => {
          const type = button.dataset.devSectionType;
          button.hidden = isRailSectionType(type) && present.has(type);
        });
      }
      const supportsIntro = ['home', 'play', 'about'].includes(state.document);
      if (intro) intro.hidden = !supportsIntro || (hasIntro && !boundary);
    };
    const syncIntroRunControls = () => {
      let previousIntro = false;
      let lead: EditableIntroHeightState | null = null;
      const statesByElement = new Map(spacingStates.map((state) => [state.element, state]));
      const orderedStates = [...new Set(spacingStates.map((state) => state.document))].flatMap((key) => sectionRoots(key))
        .map((root) => statesByElement.get(root))
        .filter((state): state is EditableSpacingState => Boolean(state));
      let previousDocument = '';
      orderedStates.forEach((state) => {
        if (!state.element.isConnected) return;
        if (state.document !== previousDocument) { previousIntro = false; lead = null; }
        previousDocument = state.document;
        refreshSectionMenu(state);
        const isIntro = state.element.dataset.devIntro === 'true';
        if (!isIntro) { previousIntro = false; lead = null; return; }
        if (!previousIntro) lead = state.introHeight;
        if (lead && state.introHeight && state.introHeight !== lead) {
          state.introHeight.currentValue = lead.currentValue;
          state.introHeight.savedValue = lead.savedValue;
        }
        const input = state.control.querySelector<HTMLElement>('.dev-intro-height-control');
        const separator = state.control.querySelector<HTMLElement>('.dev-intro-height-separator');
        if (input) input.hidden = state.introHeight !== lead;
        if (separator) separator.hidden = state.introHeight !== lead;
        previousIntro = true;
      });
    };

    const wireSectionAddMenu = (state: EditableSpacingState) => {
      refreshSectionMenu(state);
      state.addButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const opening = !state.control.classList.contains('is-menu-open');
        closeSectionMenus(opening ? state : undefined);
        if (!opening) return;
        cancelSectionMenuClose(state);
        refreshSectionMenu(state);
        state.menu.hidden = false;
        state.addButton.setAttribute('aria-expanded', 'true');
        state.control.classList.add('is-near-add', 'is-menu-open');
        pinGapToolbarTop(state.control);
        syncPageTopGapStacking();
      }, { signal: editorSignal });

      state.menu.querySelectorAll<HTMLButtonElement>('[data-dev-section-type]').forEach((button) => {
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const type = button.dataset.devSectionType as InsertableSectionType | undefined;
          if (type === 'image' || type === 'imageGrid' || type === 'imageCarousel') {
            const sectionIndex = state.path.at(-2);
            if (typeof sectionIndex !== 'number') return;
            dismissGapToolbarAfterAddChoice();
            window.dispatchEvent(new CustomEvent('vcd:dev-image-picker-open', {
              detail: {
                documentKey: state.document,
                index: sectionIndex,
                preferredType: type,
              },
            }));
            return;
          }
          if (type !== 'bodyText' && type !== 'sectionTitle' && type !== 'quote' && type !== 'sidenotes' && type !== 'projectDetails' && type !== 'award' && type !== 'projectList' && type !== 'divider' && !isRailSectionType(type)) return;
          dismissGapToolbarAfterAddChoice();
          const intro = button.dataset.devSectionIntro === 'true';
          const built = insertSectionAt(state, type, intro ? { intro: true, spacing: 'related' } : undefined);
          if (built) recordInsertHistory(built.root, 'Add block');
        }, { signal: editorSignal });
      });
    };

    spacingStates.forEach(wireSectionAddMenu);

    const { detailsBaselines, syncProjectDetailsRowPaths, detailsFieldKey, stageProjectDetailsRows, persistDetailsRows, createDetailsRow } = initProjectDetailsEditor({
      textStates, pendingMedia, editorSignal, pageScope, cleanText, renderValue, registerTextStates, detachSectionStates,
      insertSectionAt, updateActions, captureFieldHistory,
      getActionsBusy: () => actionsBusy,
      readApiJson: (response) => readApiJson(response),
    });
    syncIntroRunControls();
    window.addEventListener('vcd:dev-section-reordered', ((event: CustomEvent<{
      document?: string;
      moved?: HTMLElement;
      before?: HTMLElement[];
      after?: HTMLElement[];
      destinationSide?: 'before' | 'after';
      restoreOrder?: (direction: 'before' | 'after') => void;
    }>) => {
      const {
        document: reorderedDocument,
        moved,
        before,
        after,
        destinationSide,
        restoreOrder,
      } = event.detail ?? {};
      if (!reorderedDocument || !moved || !before || !after || before.length !== after.length) return;
      const sourceIndex = before.indexOf(moved);
      const insertIndex = after.indexOf(moved);
      if (sourceIndex < 0 || insertIndex < 0) return;
      if (sourceIndex === insertIndex && destinationSide === undefined) return;

      captureFieldHistory();
      pageHistory.breakGroup();
      const statesByElement = new Map(spacingStates.map((state) => [state.element, state]));
      const reorderedStates = before.map((root) => statesByElement.get(root))
        .filter((state): state is EditableSpacingState => state?.document === reorderedDocument);
      const snapshot = () => reorderedStates.map((state) => ({
        state, ...readSpacingRecord(state), coercion: pageTopCoercions.get(state),
      }));
      const previous = snapshot();
      const apply = ({ state, coercion, ...record }: (typeof previous)[number]) => {
        writeSpacingRecord(state, record);
        if (coercion) pageTopCoercions.set(state, coercion);
        else pageTopCoercions.delete(state);
        syncSpacingControl(state);
      };
      const syncReorderLayout = (coerce = true) => {
        syncPageTopSpacingControls(coerce);
        syncIntroRunControls();
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        updateActions();
      };
      if (reorderedStates.length === before.length) {
        const reorderedMaps = (['desktop', 'tablet', 'mobile'] as const).map((viewport) => (
          reorderProjectStackSpacingSeams(
            previous.map(({ current }) => current[viewport]),
            sourceIndex,
            insertIndex,
            destinationSide,
            previous.map(({ current, visual }) => current[viewport] !== visual[viewport]),
          )
        ));
        previous.forEach(({ state, current, visual }, index) => {
          const next = cloneSpacing(current);
          const nextVisual = cloneSpacing(visual);
          (['desktop', 'tablet', 'mobile'] as const).forEach((viewport, viewportIndex) => {
            const reorder = reorderedMaps[viewportIndex];
            const origin = reorder.origins[index];
            next[viewport] = reorder.values[index];
            nextVisual[viewport] = origin === null ? next[viewport] : previous[origin].visual[viewport];
          });
          state.currentValue = next;
          state.visualSavedValue = nextVisual;
          spacingHistoryValues.set(state, cloneSpacing(next));
          syncSpacingControl(state);
        });
      }
      syncReorderLayout();
      const next = snapshot();
      const spacingChanged = previous.some((record, index) => !spacingRecordsEqual(record, next[index]));
      if (restoreOrder && (sourceIndex !== insertIndex || spacingChanged)) {
        const restore = (direction: 'before' | 'after', values: typeof previous) => {
          restoreOrder(direction);
          values.forEach(apply);
          stickyStatus = '';
          syncReorderLayout(false);
        };
        pageHistory.push({
          label: 'Reorder section',
          undo: () => restore('before', previous),
          redo: () => restore('after', next),
        });
      }
    }) as EventListener, { signal: editorSignal });
    window.addEventListener('vcd:dev-section-structure-changed', () => {
      pageScope.frame(syncIntroRunControls);
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    }, { signal: editorSignal });
    window.addEventListener('vcd:dev-pending-upsert', (event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.kind !== 'section-order') return;
      syncIntroRunControls();
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    }, { signal: editorSignal });
    window.addEventListener('vcd:dev-pending-reverted', () => {
      syncPageTopSpacingControls(false);
      syncIntroRunControls();
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    }, { signal: editorSignal });

    deleteSectionAt = sectionCommands.deleteSectionAt;

    duplicateSectionAt = (element: HTMLElement) => {
      if (!element.isConnected || actionsBusy) return;
      const index = sectionIndexFromRoot(element);
      const documentKey = element.dataset.devSpacingDocument;
      const type = element.dataset.devSectionDeletable || '';
      if (index === null || !documentKey || !canDuplicateSection(element)) return;
      captureFieldHistory();
      pageHistory.breakGroup();
      closeSectionMenus();

      const clone = element.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(':scope > :is([data-dev-spacing-control], .dev-section-drag-handle, .dev-section-drag-bridge, .site-annotations, .site-draw-controls, .dev-inline-sidenotes, .dev-component-note-button)')
        .forEach((node) => node.remove());
      [clone, ...clone.querySelectorAll<HTMLElement>('*')].forEach((node) => {
        node.getAttributeNames()
          .filter((name) => /-(wired|bound|initialized)$/.test(name))
          .forEach((name) => node.removeAttribute(name));
        node.classList.remove('is-dev-text-dirty');
      });
      clone.classList.remove('is-dev-section-controls-visible', 'is-section-lifted-session', 'is-dev-spacing-dirty');
      ['data-dev-content-id', 'data-image-content-id', 'data-dev-section-reorderable', 'data-dev-section-order-id']
        .forEach((name) => clone.removeAttribute(name));
      const sectionId = `${(element.dataset.devContentId || type || 'block').replace(/-[a-z0-9]+$/, '')}-${Date.now().toString(36)}`;
      if (clone.id) clone.id = sectionId;
      if (clone.hasAttribute('data-site-annotation-section-id')) clone.dataset.siteAnnotationSectionId = sectionId;
      if (clone.hasAttribute('data-home-list-id')) clone.dataset.homeListId = sectionId;

      reindexDevPaths(index + 1, 1, documentKey);
      bumpPathAttrsOnElement(clone, index, 1);
      element.after(clone);

      const spacingState = mountSpacingControl(clone);
      if (spacingState) {
        spacingStates.push(spacingState);
        wireSectionAddMenu(spacingState);
      }
      registerTextStates(clone);
      const cloneTexts = textStates.filter((state) => clone.contains(state.element));
      const sourceTexts = textStates.filter((state) => element.contains(state.element));
      cloneTexts.forEach((state) => {
        const tail = JSON.stringify(state.path.slice(2));
        const source = sourceTexts.find((candidate) => JSON.stringify(candidate.path.slice(2)) === tail);
        if (!source) return;
        state.savedValue = source.savedValue;
      });
      deletableSections.push(clone);
      initMountedSectionCovers(clone);
      syncDevModeOnSection(clone, document.documentElement.classList.contains('is-dev-mode'));

      const sourceInsert = pendingSectionInserts.find((entry) => entry.root === element);
      pendingSectionInserts.push({
        documentKey,
        index: index + 1,
        type: sourceInsert?.type ?? type,
        spacing: (element.dataset.devSpacingValue as SpacingValue) || 'group',
        sectionId,
        root: clone,
        textStates: cloneTexts,
        spacingState: spacingState ?? null,
        ...(sourceInsert ? {} : { duplicateOf: element }),
        ...(sourceInsert?.level ? { level: sourceInsert.level } : {}),
        ...(sourceInsert?.intro ? { intro: true } : {}),
      });
      recordInsertHistory(clone, 'Duplicate block');

      const title = clone.querySelector<HTMLElement>('[data-dev-text-document]')?.textContent?.trim() || 'Section title';
      window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
        detail: {
          document: documentKey,
          action: 'insert',
          index: index + 1,
          type,
          sectionId,
          section: { type, id: sectionId, sectionId, title },
          ...(type === 'sectionTitle' ? { outlineEntries: [] } : {}),
        },
      }));
      syncPageTopSpacingControls();
      updateActions();
    };

    const blockParagraphs = (element: HTMLElement) =>
      [...element.querySelectorAll<HTMLElement>(':scope > p, :scope > div')];

    const paragraphContainingCaret = (
      element: HTMLElement,
      range: Range,
    ): HTMLElement | null => {
      const startElement = range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
      const existing = startElement?.closest('p, div');
      if (existing instanceof HTMLElement && existing.parentElement === element) {
        return existing;
      }
      if (range.startContainer === element) {
        const atOffset = element.childNodes[range.startOffset];
        if (atOffset instanceof HTMLElement && atOffset.matches('p, div')) return atOffset;
        const before = element.childNodes[range.startOffset - 1];
        if (before instanceof HTMLElement && before.matches('p, div')) return before;
      }
      return null;
    };

    const caretTextOffset = (element: HTMLElement, range: Range) => {
      const pre = range.cloneRange();
      pre.selectNodeContents(element);
      pre.setEnd(range.startContainer, range.startOffset);
      return pre.toString().length;
    };

    const isAtBlockStart = (state: EditableTextState, range: Range) => {
      if (state.kind === 'text') return caretTextOffset(state.element, range) === 0;
      if (state.kind !== 'paragraphs') return false;
      const paragraphs = blockParagraphs(state.element);
      if (!paragraphs.length) return false;
      const first = paragraphs[0];
      if (range.startContainer === state.element && range.startOffset === 0) return true;
      if (paragraphContainingCaret(state.element, range) !== first) return false;
      const before = document.createRange();
      before.setStart(state.element, 0);
      try {
        before.setEnd(range.startContainer, range.startOffset);
      } catch {
        return false;
      }
      return !fragmentHasContent(before.cloneContents());
    };

    const isAtBlockEnd = (state: EditableTextState, range: Range) => {
      if (state.kind === 'text') {
        return caretTextOffset(state.element, range) === (state.element.textContent ?? '').length;
      }
      if (state.kind !== 'paragraphs') return false;
      const paragraphs = blockParagraphs(state.element);
      if (!paragraphs.length) return false;
      const last = paragraphs[paragraphs.length - 1];
      if (
        range.startContainer === state.element
        && range.startOffset === state.element.childNodes.length
      ) {
        return true;
      }
      if (paragraphContainingCaret(state.element, range) !== last) return false;
      const after = document.createRange();
      try {
        after.setStart(range.startContainer, range.startOffset);
      } catch {
        return false;
      }
      after.setEnd(state.element, state.element.childNodes.length);
      return !fragmentHasContent(after.cloneContents());
    };

    const findMergeableNeighbour = (
      root: HTMLElement,
      direction: 'forward' | 'backward',
    ) => {
      const sibling = direction === 'forward'
        ? root.nextElementSibling
        : root.previousElementSibling;
      if (!(sibling instanceof HTMLElement)) return null;
      const type = sibling.dataset.devSectionDeletable;
      if (type !== 'bodyText' && type !== 'sectionTitle') return null;
      if (sibling.dataset.devSpacingDocument !== root.dataset.devSpacingDocument) return null;
      return sibling;
    };

    const textStateForRoot = (root: HTMLElement) =>
      textStates.find((candidate) => root.contains(candidate.element));

    const placeCaretInHeading = (element: HTMLElement, offset: number) => {
      element.focus();
      const selection = window.getSelection();
      if (!selection) return;
      const range = document.createRange();
      const textNode = element.firstChild;
      if (textNode && textNode.nodeType === Node.TEXT_NODE) {
        const length = textNode.textContent?.length ?? 0;
        range.setStart(textNode, Math.max(0, Math.min(offset, length)));
        range.collapse(true);
      } else {
        range.selectNodeContents(element);
        range.collapse(offset <= 0);
      }
      selection.removeAllRanges();
      selection.addRange(range);
    };

    const placeCaretAtEndOfBlock = (state: EditableTextState) => {
      state.element.focus();
      if (state.kind === 'paragraphs') {
        const last = blockParagraphs(state.element).at(-1);
        if (last) placeCaretInParagraph(last, false);
        return;
      }
      placeCaretInHeading(state.element, (state.element.textContent ?? '').length);
    };

    const placeCaretAtJoin = (node: Node | null, fallback: HTMLElement) => {
      const selection = window.getSelection();
      if (!selection) return;
      const range = document.createRange();
      if (node) {
        if (node.nodeType === Node.TEXT_NODE || node instanceof Element) {
          range.setStart(node, 0);
        } else {
          range.setStartBefore(node);
        }
      } else {
        range.setStart(fallback, 0);
      }
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    };

    const takeAbsorbedParagraphs = (element: HTMLElement) => {
      const paragraphs = materializeParagraphs(element);
      while (paragraphs.length > 1 && !fragmentHasContent(paragraphs[0])) paragraphs.shift();
      return paragraphs;
    };

    const inlineJoinParagraph = (
      target: HTMLElement,
      source: HTMLElement,
    ): Node | null => {
      stripParagraphPlaceholders(target);
      stripParagraphPlaceholders(source);
      if (!fragmentHasContent(target)) {
        const incoming = [...source.childNodes];
        if (!incoming.length) {
          target.replaceChildren(createParagraphPlaceholderBreak());
          return null;
        }
        target.replaceChildren(...incoming);
        return target.firstChild;
      }
      const firstIncoming = source.firstChild;
      target.append(...[...source.childNodes]);
      return firstIncoming;
    };

    const lastOrCreateParagraph = (element: HTMLElement) => {
      const last = materializeParagraphs(element).at(-1);
      if (last) return last;
      const created = document.createElement('p');
      created.append(createParagraphPlaceholderBreak());
      element.append(created);
      return created;
    };

    const mergeParagraphsInto = (
      survivor: EditableTextState,
      absorbed: EditableTextState,
    ) => {
      const incoming = takeAbsorbedParagraphs(absorbed.element);
      if (!incoming.some((paragraph) => fragmentHasContent(paragraph))) {
        placeCaretAtEndOfBlock(survivor);
        return;
      }
      const last = lastOrCreateParagraph(survivor.element);
      const [first, ...rest] = incoming;
      const joinNode = inlineJoinParagraph(last, first);
      survivor.element.append(...rest);
      survivor.element.focus();
      placeCaretAtJoin(joinNode, last);
    };

    const mergeParagraphsIntoHeading = (
      survivor: EditableTextState,
      absorbed: EditableTextState,
    ) => {
      const incoming = takeAbsorbedParagraphs(absorbed.element);
      if (!incoming.some((paragraph) => fragmentHasContent(paragraph))) {
        placeCaretAtEndOfBlock(survivor);
        return;
      }
      const survivorText = readPlainDomText(survivor.element);
      const joinOffset = survivorText.length;
      const parts = incoming.map(readPlainDomText);
      const addition = `${parts[0]}${parts.slice(1).map((text) => `\n${text}`).join('')}`;
      survivor.element.textContent = `${survivorText}${addition}`;
      placeCaretInHeading(survivor.element, joinOffset);
    };

    const mergeHeadingIntoParagraphs = (
      survivor: EditableTextState,
      absorbed: EditableTextState,
    ) => {
      const headingText = readPlainDomText(absorbed.element);
      if (!headingText) {
        placeCaretAtEndOfBlock(survivor);
        return;
      }
      const last = lastOrCreateParagraph(survivor.element);
      stripParagraphPlaceholders(last);
      survivor.element.focus();
      if (!fragmentHasContent(last)) {
        const node = document.createTextNode(headingText);
        last.replaceChildren(node);
        placeCaretAtJoin(node, last);
        return;
      }
      const node = document.createTextNode(headingText);
      last.append(node);
      placeCaretAtJoin(node, last);
    };

    const mergeHeadingIntoHeading = (
      survivor: EditableTextState,
      absorbed: EditableTextState,
    ) => {
      const extra = readPlainDomText(absorbed.element);
      if (!extra) {
        placeCaretAtEndOfBlock(survivor);
        return;
      }
      const survivorText = readPlainDomText(survivor.element);
      const joinOffset = survivorText.length;
      survivor.element.textContent = `${survivorText}${extra}`;
      placeCaretInHeading(survivor.element, joinOffset);
    };

    tryMergeBlockAtCaret = (state: EditableTextState, direction: 'forward' | 'backward') => {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return false;
      const range = selection.getRangeAt(0);
      if (!range.collapsed) return false;
      if (!state.element.contains(range.startContainer) && range.startContainer !== state.element) {
        return false;
      }

      const root = state.element.closest<HTMLElement>(
        '[data-dev-section-deletable][data-dev-spacing-document]',
      );
      if (!root) return false;
      const type = root.dataset.devSectionDeletable;
      if (type !== 'bodyText' && type !== 'sectionTitle') return false;

      if (direction === 'backward' && !isAtBlockStart(state, range)) return false;
      if (direction === 'forward' && !isAtBlockEnd(state, range)) return false;

      const neighbour = findMergeableNeighbour(root, direction);
      if (!neighbour) return false;
      const neighbourState = textStateForRoot(neighbour);
      if (!neighbourState) return false;

      const survivor = direction === 'forward' ? state : neighbourState;
      const absorbed = direction === 'forward' ? neighbourState : state;
      const absorbedRoot = direction === 'forward' ? neighbour : root;

      const survivorParagraphs = survivor.kind === 'paragraphs';
      const absorbedParagraphs = absorbed.kind === 'paragraphs';
      if (survivorParagraphs && absorbedParagraphs) {
        mergeParagraphsInto(survivor, absorbed);
      } else if (!survivorParagraphs && absorbedParagraphs) {
        mergeParagraphsIntoHeading(survivor, absorbed);
      } else if (survivorParagraphs && !absorbedParagraphs) {
        mergeHeadingIntoParagraphs(survivor, absorbed);
      } else {
        mergeHeadingIntoHeading(survivor, absorbed);
      }

      void deleteSectionAt(absorbedRoot);
      updateActions();
      return true;
    };


    const findInsertAnchor = (index: number, documentKey: string) => {
      const zone = getDropZone(documentKey);
      for (const block of zone?.querySelectorAll<HTMLElement>(
        '[data-dev-spacing-document][data-dev-spacing-path]',
      ) ?? []) {
        if (block.dataset.devSpacingDocument !== documentKey) continue;
        try {
          const path = JSON.parse(block.dataset.devSpacingPath || '[]');
          if (path[0] === 'sections' && path[1] === index + 1) return block;
        } catch {
        }
      }
      return null;
    };

    const mountMediaSectionInPlace = (
      section: Record<string, unknown>,
      documentKey: string,
      index: number,
    ) => {
      const pageUsesDocument =
        spacingStates.some((state) => state.document === documentKey)
        || textStates.some((state) => state.document === documentKey);
      if (!pageUsesDocument) return;

      reindexDevPaths(index, 1, documentKey);
      const root = mountInsertedSection(section, documentKey, index);
      const anchor = findInsertAnchor(index, documentKey);
      if (anchor) anchor.before(root);
      else getDropZone(documentKey)?.append(root);

      const spacingState = mountSpacingControl(root);
      if (spacingState) {
        spacingStates.push(spacingState);
        wireSectionAddMenu(spacingState);
      }
      registerTextStates(root);
      deletableSections.push(root);
      initMountedSectionCovers(root);
      syncDevModeOnSection(root, document.documentElement.classList.contains('is-dev-mode'));

      persistedMediaInserts.push({
        documentKey,
        index,
        root,
        section,
      });

      window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
        detail: {
          document: documentKey,
          action: 'insert',
          index,
          type: String(section.type ?? 'image'),
          section,
        },
      }));

      syncPageTopSpacingControls();
      updateActions();
    };

    const findSectionRootByIndex = (index: number, documentKey: string) => {
      const zone = getDropZone(documentKey);
      for (const block of zone?.querySelectorAll<HTMLElement>(
        '[data-dev-spacing-document][data-dev-spacing-path]',
      ) ?? []) {
        if (block.dataset.devSpacingDocument !== documentKey) continue;
        try {
          const path = JSON.parse(block.dataset.devSpacingPath || '[]');
          if (
            path[0] === 'sections'
            && path[1] === index
            && path.at(-1) === 'spacing'
          ) {
            return block;
          }
        } catch {
        }
      }
      return null;
    };

    const replaceMediaSectionInPlace = (
      section: Record<string, unknown>,
      documentKey: string,
      index: number,
    ): HTMLElement | null => {
      const pageUsesDocument =
        spacingStates.some((state) => state.document === documentKey)
        || textStates.some((state) => state.document === documentKey);
      if (!pageUsesDocument) return null;

      const existing = findSectionRootByIndex(index, documentKey);
      if (!existing) return null;

      detachSectionStates(existing);
      const deletableIdx = deletableSections.indexOf(existing);
      if (deletableIdx >= 0) deletableSections.splice(deletableIdx, 1);

      const root = mountInsertedSection(section, documentKey, index);
      existing.replaceWith(root);

      const spacingState = mountSpacingControl(root);
      if (spacingState) {
        spacingStates.push(spacingState);
        wireSectionAddMenu(spacingState);
      }
      registerTextStates(root);
      deletableSections.push(root);
      initMountedSectionCovers(root);
      syncDevModeOnSection(root, document.documentElement.classList.contains('is-dev-mode'));

      const persisted = persistedMediaInserts.find((entry) => entry.root === existing);
      if (persisted) {
        persisted.root = root;
        persisted.section = section;
      }

      syncPageTopSpacingControls();
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
      updateActions();
      return root;
    };

    const sectionIndexFromRoot = (root: HTMLElement | undefined) => {
      if (!root) return null;
      try {
        const path = JSON.parse(root.dataset.devSpacingPath || '[]');
        if (
          Array.isArray(path)
          && path[0] === 'sections'
          && typeof path[1] === 'number'
        ) {
          return path[1];
        }
      } catch {
      }
      return null;
    };

    const persistPlaceholderFills = async (documentKey?: string) => {
      const fills = [...pendingMedia.values()].filter((change) => {
        if (change.kind !== 'placeholder-fill') return false;
        if (!documentKey) return true;
        return String(change.payload.document || '') === documentKey;
      });
      for (const change of fills) {
        const index = sectionIndexFromRoot(change.root);
        const filenames = Array.isArray(change.payload.filenames)
          ? change.payload.filenames.map((value) => String(value || '').trim()).filter(Boolean)
          : [];
        if (typeof index !== 'number' || !filenames.length) {
          throw new Error('Could not save a placeholder fill.');
        }
        const variants = (
          change.payload.variants
          && typeof change.payload.variants === 'object'
          && !Array.isArray(change.payload.variants)
        )
          ? change.payload.variants
          : undefined;
        const response = await fetch('/api/content-section', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            document: change.payload.document,
            action: 'fillPlaceholder',
            target: sectionEditTarget(change.root),
            index,
            filenames,
            ...(variants ? { variants } : {}),
          }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not save the placeholder fill.');
        pendingMedia.delete(change.id);
      }
    };

    window.addEventListener('vcd:dev-flush-pending-edits', ((event: CustomEvent<{
      documentKey?: string;
      resolve?: () => void;
      reject?: (error: Error) => void;
    }>) => {
      const { documentKey, resolve, reject } = event.detail ?? {};
      if (!documentKey) {
        resolve?.();
        return;
      }
      void flushPendingEditsForDocument(documentKey)
        .then(() => resolve?.())
        .catch((error) => {
          reject?.(error instanceof Error ? error : new Error('Could not save pending edits.'));
        });
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-section-inserted', ((event: CustomEvent<{
      documentKey?: string;
      index?: number;
      section?: Record<string, unknown>;
    }>) => {
      const { documentKey, index, section } = event.detail ?? {};
      if (!documentKey || typeof index !== 'number' || !section) return;
      mountMediaSectionInPlace(section, documentKey, index);
      void refreshPublishState();
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-carousel-media-appended', ((event: CustomEvent<{
      documentKey?: string;
      index?: number;
      section?: Record<string, unknown>;
      activeItemId?: string;
    }>) => {
      const { documentKey, index, section, activeItemId } = event.detail ?? {};
      if (!documentKey || typeof index !== 'number' || !section) return;
      const root = replaceMediaSectionInPlace(section, documentKey, index);
      if (root && activeItemId) {
        const carousels = root.matches('[data-project-image-carousel]') ? [root]
          : [...root.querySelectorAll<HTMLElement>('[data-project-image-carousel]')];
        carousels.some((carousel) => restoreCarouselActiveItem(carousel, activeItemId));
      }
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-grid-media-appended', ((event: CustomEvent<{
      documentKey?: string;
      index?: number;
      section?: Record<string, unknown>;
    }>) => {
      const { documentKey, index, section } = event.detail ?? {};
      if (!documentKey || typeof index !== 'number' || !section) return;
      replaceMediaSectionInPlace(section, documentKey, index);
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-placeholder-fill-pending', ((event: CustomEvent<{
      documentKey?: string;
      index?: number;
      filenames?: string[];
      previousSection?: Record<string, unknown>;
      section?: Record<string, unknown>;
    }>) => {
      const {
        documentKey,
        index,
        filenames,
        previousSection,
        section,
      } = event.detail ?? {};
      if (
        !documentKey
        || typeof index !== 'number'
        || !section
        || !previousSection
        || !Array.isArray(filenames)
        || !filenames.length
      ) {
        return;
      }

      const id = `placeholder-fill:${documentKey}:${index}`;
      const existing = pendingMedia.get(id);
      const baseline = (
        existing
        && typeof existing.payload.previousSection === 'object'
        && existing.payload.previousSection
        && !Array.isArray(existing.payload.previousSection)
      )
        ? existing.payload.previousSection as Record<string, unknown>
        : previousSection;

      const root = replaceMediaSectionInPlace(section, documentKey, index);
      if (!root) return;

      const pendingId = id;
      const variants = (
        section.variants
        && typeof section.variants === 'object'
        && !Array.isArray(section.variants)
      )
        ? structuredClone(section.variants)
        : undefined;
      pendingMedia.set(pendingId, {
        id: pendingId,
        kind: 'placeholder-fill',
        root,
        payload: {
          document: documentKey,
          filenames: [...filenames],
          previousSection: baseline,
          ...(variants ? { variants } : {}),
        },
        revert: () => {
          const current = pendingMedia.get(pendingId);
          const liveIndex = sectionIndexFromRoot(current?.root) ?? index;
          replaceMediaSectionInPlace(baseline, documentKey, liveIndex);
        },
      });
      updateActions();
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-pending-upsert', ((event: CustomEvent<PendingMediaChange>) => {
      const detail = event.detail;
      if (
        !detail?.id ||
        (detail.kind !== 'crop'
          && detail.kind !== 'grid'
          && detail.kind !== 'carousel'
          && detail.kind !== 'caption'
          && detail.kind !== 'listing-order'
          && detail.kind !== 'section-order'
          && detail.kind !== 'placeholder-fill'
          && detail.kind !== 'style-token'
          && detail.kind !== 'section-nav'
          && detail.kind !== 'media-remove'
          && detail.kind !== 'project-settings'
          && detail.kind !== 'gallery-membership'
          && detail.kind !== 'project-details-rows'
          && detail.kind !== 'annotation'
          && detail.kind !== 'layout-field')
      ) {
        return;
      }
      if (typeof detail.revert !== 'function' || !detail.payload || typeof detail.payload !== 'object') {
        return;
      }
      if (isPathPendingMediaChange(detail) || detail.kind === 'media-remove') {
        detail.payload = withDevEditTarget(detail.payload);
      }
      pendingMedia.set(detail.id, detail);
      if (detail.kind === 'section-order') syncPageTopSpacingControls();
      updateActions();
    }) as EventListener, { signal: editorSignal });

    window.addEventListener('vcd:dev-pending-remove', ((event: CustomEvent<{ id?: string }>) => {
      const id = event.detail?.id;
      if (!id || !pendingMedia.has(id)) return;
      pendingMedia.delete(id);
      updateActions();
    }) as EventListener, { signal: editorSignal });

    let savedFormatRange: Range | null = null;
    let savedFormatFocusEdge: 'start' | 'end' = 'end';
    let savedFormatRects: DOMRect[] = [];
    let linkPanelOpen = false;
    let formatRaf = 0;
    let formatDismissGeneration = 0;
    let formatDismissTimer = 0;
    let linkInputFocusRaf = 0;
    let formatDismissPointer: {
      id: number;
      generation: number;
      active: boolean;
    } | null = null;

    const canCustomHighlight =
      typeof CSS !== 'undefined'
      && Boolean(CSS.highlights)
      && typeof Highlight !== 'undefined';

    const isFormatBarDismissing = () =>
      formatDismissTimer !== 0
      || formatBar.classList.contains('is-dev-text-format-dismissing');

    const paragraphStates = () => textStates.filter((state) => state.kind === 'paragraphs');

    const findParagraphState = (node: Node | null) => {
      if (!node) return null;
      return (
        paragraphStates().find((state) => state.element.contains(node)) ?? null
      );
    };

    const findBlockState = (node: Node | null): {
      state: EditableTextState;
      section: HTMLElement;
    } | null => {
      if (!node) return null;
      const el = node instanceof Element ? node : node.parentElement;
      if (!el) return null;
      const host = el.closest<HTMLElement>('[data-dev-text-document][data-dev-text-path]');
      if (!host) return null;
      const state = textStates.find((entry) => entry.element === host);
      if (!state) return null;
      const section = state.element.closest<HTMLElement>('[data-dev-section-deletable]');
      if (!section) return null;
      const deletable = section.dataset.devSectionDeletable;
      if (state.kind === 'paragraphs' && (deletable === 'bodyText' || deletable === 'homeBio')) {
        return { state, section };
      }
      const isHeadingTag = state.element.matches('h2.project-section-title, h3.project-section-title');
      if (
        deletable === 'sectionTitle'
        && (
          isHeadingTag
          || (
            state.kind === 'text'
            && (
              state.element.matches('.project-section-title, [data-dev-section-title]')
              || state.element.dataset.devTextKind === 'text'
            )
          )
        )
      ) {
        return { state, section };
      }
      return null;
    };

    const inlineSidenoteBlockForRange = (range: Range | null) => {
      if (!range) return null;
      const block = findBlockState(range.commonAncestorContainer);
      if (!block || block.state.kind !== 'paragraphs' || !block.state.element.isContentEditable
        || block.section.dataset.devInlineSidenotes !== 'true' || block.section.dataset.devIntro === 'true') return null;
      const start = (range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)?.closest('p');
      const end = (range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement)?.closest('p');
      return start && start === end && start.parentElement === block.state.element ? { ...block, paragraph: start } : null;
    };

    const blockStyleValue = (state: EditableTextState): string => {
      if (state.element.matches('h3.project-section-title')) return 'sectionTitle:3';
      if (state.element.matches('h2.project-section-title')) return 'sectionTitle:2';
      if (state.kind === 'paragraphs') return 'bodyText';
      return state.element.tagName === 'H3' ? 'sectionTitle:3' : 'sectionTitle:2';
    };

    const parseBlockStyle = (value: string): { type: 'bodyText' | 'sectionTitle'; level?: 2 | 3 } => {
      if (value === 'sectionTitle:3') return { type: 'sectionTitle', level: 3 };
      if (value === 'sectionTitle:2' || value === 'sectionTitle') return { type: 'sectionTitle', level: 2 };
      return { type: 'bodyText' };
    };

    const readPlainBlockText = (state: EditableTextState): string => {
      if (state.kind !== 'paragraphs') {
        return readPlainDomText(state.element);
      }
      return readParagraphsValue(state.element).map((html) => {
        const paragraph = document.createElement('p');
        fillParagraph(paragraph, html);
        return readPlainDomText(paragraph);
      }).join('\n');
    };

    const sectionIndexFromBlock = (section: HTMLElement): number | null => {
      try {
        const path = JSON.parse(section.dataset.devSpacingPath || '[]');
        const index = path.at(-2);
        return typeof index === 'number' ? index : null;
      } catch {
        return null;
      }
    };

    let syncingBlockStyle = false;

    const syncBlockStyleSelect = (state: EditableTextState) => {
      const field = blockStyleSelect.closest<HTMLElement>('.dev-text-format__block-style');
      if (field) field.hidden = Boolean(state.element.closest('[data-dev-project-details], [data-project-rail-details], [data-dev-section-deletable="homeBio"]'));
      const next = blockStyleValue(state);
      syncingBlockStyle = true;
      if (blockStyleSelect.value !== next) {
        blockStyleSelect.value = next;
      }
      blockStyleSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncingBlockStyle = false;
    };

    const syncFormatInlineVisibility = (state: EditableTextState) => {
      const hidden = state.kind !== 'paragraphs';
      formatInline.hidden = hidden;
      emphasisStyleField.hidden = hidden;
      fontStyleField.hidden = hidden;
      if (wrapStyleField) wrapStyleField.hidden = hidden;
    };

    const enableConvertedText = (element: HTMLElement, kind: EditableTextState['kind']) => {
      if (!isDevContentEditing()) return;
      element.setAttribute('contenteditable', kind === 'paragraphs' ? 'true' : 'plaintext-only');
      element.setAttribute('spellcheck', 'true');
    };

    const retargetSpacingState = (oldRoot: HTMLElement, newRoot: HTMLElement) => {
      const previous = spacingStates.find((entry) => entry.element === oldRoot) ?? null;
      const prevIdx = previous ? spacingStates.indexOf(previous) : -1;
      if (prevIdx >= 0) spacingStates.splice(prevIdx, 1);
      const next = mountSpacingControl(newRoot);
      if (next) {
        if (previous) {
          next.savedValue = cloneSpacing(previous.savedValue);
          next.visualSavedValue = cloneSpacing(previous.visualSavedValue);
          next.currentValue = cloneSpacing(previous.currentValue);
          applySpacingClass(newRoot, previous.currentValue);
          syncSpacingControl(next);
          if (next.introHeight && previous.introHeight) {
            next.introHeight.savedValue = previous.introHeight.savedValue;
            next.introHeight.currentValue = previous.introHeight.currentValue;
            syncIntroHeightControl(next.introHeight);
          }
        }
        spacingStates.push(next);
        wireSectionAddMenu(next);
      }
      return next;
    };

    const convertCurrentBlock = (value: string) => {
      const selection = window.getSelection();
      const node = savedFormatRange?.commonAncestorContainer
        ?? (selection?.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null);
      const block = findBlockState(node);
      if (!block || block.section.matches('[data-dev-project-details]')) return;
      const current = blockStyleValue(block.state);
      if (current === value) return;

      const parsed = parseBlockStyle(value);
      const from: 'bodyText' | 'sectionTitle' = block.state.kind === 'paragraphs' ? 'bodyText' : 'sectionTitle';
      const index = sectionIndexFromBlock(block.section);
      if (index == null) return;

      const previousTextElement = block.state.element;
      const previousPath = [...block.state.path];
      const previousKind = block.state.kind;
      const previousRoot = block.section;
      const text = readPlainBlockText(block.state);
      const spacing = (block.section.dataset.devSpacingValue || 'group') as SpacingValue;
      const precedeRelated = block.section.classList.contains('project-stack--precede-related');

      if (from === 'sectionTitle' && parsed.type === 'sectionTitle') {
        const nextTag = parsed.level === 3 ? 'h3' : 'h2';
        const heading = document.createElement(nextTag);
        [...previousTextElement.attributes].forEach((attr) => heading.setAttribute(attr.name, attr.value));
        heading.className = previousTextElement.className;
        heading.textContent = text;
        previousTextElement.replaceWith(heading);
        block.state.element = heading;
        enableConvertedText(heading, 'text');
        bindTextState(block.state);

        const previousRootId = previousRoot.id;
        const fromWasH1 = current === 'sectionTitle:2';
        const toIsH1 = parsed.level === 2;
        let outlineAction: 'insert' | 'delete' | undefined;
        let outlineSectionId: string | undefined;
        if (toIsH1) {
          const sectionId = previousRoot.id || `title-${Date.now().toString(36)}`;
          previousRoot.id = sectionId;
          previousRoot.classList.add('section-block');
          previousRoot.dataset.devSectionTitle = 'true';
          outlineAction = 'insert';
          outlineSectionId = sectionId;
          window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
            detail: {
              document: block.state.document,
              action: 'insert',
              index,
              type: 'sectionTitle',
              sectionId,
              section: {
                type: 'sectionTitle',
                id: sectionId,
                sectionId,
                title: text,
              },
            },
          }));
        } else if (fromWasH1) {
          outlineSectionId = previousRoot.id || undefined;
          outlineAction = 'delete';
          if (outlineSectionId) {
            window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
              detail: {
                document: block.state.document,
                action: 'delete',
                index,
                sectionId: outlineSectionId,
                type: 'sectionTitle',
              },
            }));
          }
        }

        const insert = pendingSectionInserts.find((entry) => entry.root === previousRoot);
        if (insert) insert.level = parsed.level ?? 2;

        pendingBlockConverts.push({
          documentKey: block.state.document,
          index,
          from,
          to: 'sectionTitle',
          level: parsed.level,
          root: previousRoot,
          previousRoot,
          previousTextElement,
          previousPath,
          previousKind,
          previousSpacingState: null,
          previousRootId,
          outlineAction,
          outlineSectionId,
          outlineTitle: text,
          textState: block.state,
          replacedRoot: false,
          skipPersist: Boolean(insert),
        });
        stickyStatus = '';
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
        updateActions();
        pageScope.frame(() => {
          heading.focus();
          const range = document.createRange();
          range.selectNodeContents(heading);
          range.collapse(true);
          const live = window.getSelection();
          live?.removeAllRanges();
          live?.addRange(range);
          scheduleFormatBarUpdate();
        });
        return;
      }

      const built = buildConvertedSection(
        parsed.type,
        block.state.document,
        index,
        spacing,
        text,
        parsed.level ?? 2,
      );
      if (precedeRelated) built.root.classList.add('project-stack--precede-related');

      const previousHadIntro =
        previousRoot.classList.contains('project-block--intro') ||
        previousRoot.dataset.devIntro === 'true';
      if (previousHadIntro) {
        built.root.classList.add('project-block--intro');
        built.root.dataset.devIntro = 'true';
        built.root.dataset.devIntroHeightDocument = previousRoot.dataset.devIntroHeightDocument || block.state.document;
        built.root.dataset.devIntroHeightPath = previousRoot.dataset.devIntroHeightPath
          || JSON.stringify(['introHeight']);
        built.root.dataset.devIntroHeightValue = previousRoot.dataset.devIntroHeightValue || '75';
        built.root.style.setProperty(
          '--intro-height',
          previousRoot.style.getPropertyValue('--intro-height') || previousRoot.dataset.devIntroHeightValue || '75',
        );
      }

      const previousRootId = previousRoot.id;
      const fromWasH1 = current === 'sectionTitle:2';
      const toIsH1 = parsed.type === 'sectionTitle' && parsed.level === 2;

      replaceConvertedBlock(previousRoot, built.root, block.state.document);

      const delIdx = deletableSections.indexOf(previousRoot);
      if (delIdx >= 0) deletableSections[delIdx] = built.root;
      else deletableSections.push(built.root);

      const previousSpacingState = spacingStates.find((entry) => entry.element === previousRoot) ?? null;
      const spacingState = retargetSpacingState(previousRoot, built.root);

      const insert = pendingSectionInserts.find((entry) => entry.root === previousRoot);
      if (insert) {
        insert.root = built.root;
        insert.type = parsed.type;
        insert.level = parsed.type === 'sectionTitle' ? (parsed.level ?? 2) : undefined;
        insert.textStates = [block.state];
        insert.spacingState = spacingState ?? null;
        if (previousHadIntro) insert.intro = true;
      }

      block.state.element = built.textElement;
      block.state.path = built.textPath;
      block.state.kind = built.textKind;
      enableConvertedText(built.textElement, built.textKind);
      bindTextState(block.state);

      if (parsed.type === 'sectionTitle') {
        built.root.dataset.devSectionTitle = 'true';
      }

      let outlineAction: 'insert' | 'delete' | undefined;
      let outlineSectionId: string | undefined;
      if (toIsH1) {
        const sectionId = previousRootId || `title-${Date.now().toString(36)}`;
        built.root.id = sectionId;
        built.root.classList.add('section-block');
        built.root.dataset.devSectionTitle = 'true';
        outlineAction = 'insert';
        outlineSectionId = sectionId;
        window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
          detail: {
            document: block.state.document,
            action: 'insert',
            index,
            type: 'sectionTitle',
            sectionId,
            section: {
              type: 'sectionTitle',
              id: sectionId,
              sectionId,
              title: text,
            },
          },
        }));
      } else if (fromWasH1) {
        const mintedThisSession = pendingBlockConverts.some(
          (entry) => entry.root === previousRoot && entry.outlineAction === 'insert' && !entry.previousRootId,
        );
        outlineSectionId = previousRootId || undefined;
        outlineAction = 'delete';
        if (outlineSectionId) {
          window.dispatchEvent(new CustomEvent('vcd:dev-section-structure-changed', {
            detail: {
              document: block.state.document,
              action: 'delete',
              index,
              sectionId: outlineSectionId,
              type: 'sectionTitle',
            },
          }));
          if (!mintedThisSession) {
            built.root.id = outlineSectionId;
            built.root.classList.add('section-block');
          }
        }
      } else if (previousRootId) {
        built.root.id = previousRootId;
        built.root.classList.add('section-block');
      }

      pendingBlockConverts.push({
        documentKey: block.state.document,
        index,
        from,
        to: parsed.type,
        level: parsed.level,
        root: built.root,
        previousRoot,
        previousTextElement,
        previousPath,
        previousKind,
        previousSpacingState,
        previousRootId,
        outlineAction,
        outlineSectionId,
        outlineTitle: text,
        textState: block.state,
        replacedRoot: true,
        skipPersist: Boolean(insert),
      });

      syncIntroRunControls();
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
      window.dispatchEvent(new Event('vcd:site-annotation-targets-changed'));

      stickyStatus = '';
      updateActions();
      pageScope.frame(() => {
        built.textElement.focus();
        if (built.textKind === 'paragraphs') {
          ensureParagraphSelection(built.textElement);
        } else {
          const range = document.createRange();
          range.selectNodeContents(built.textElement);
          range.collapse(true);
          const live = window.getSelection();
          live?.removeAllRanges();
          live?.addRange(range);
        }
        scheduleFormatBarUpdate();
      });
    };

    const closestAnchor = (node: Node | null): HTMLAnchorElement | null => {
      const el = node instanceof Element ? node : node?.parentElement;
      return el?.closest('a') ?? null;
    };

    const saveFormatRange = (range: Range, selection = window.getSelection()) => {
      savedFormatRange = range.cloneRange();
      savedFormatFocusEdge = selection?.focusNode === range.startContainer
        && selection.focusOffset === range.startOffset
        ? 'start'
        : 'end';
      return savedFormatRange;
    };

    const restoreFormatRange = () => {
      if (!savedFormatRange) return false;
      const selection = window.getSelection();
      if (!selection) return false;
      if (savedFormatFocusEdge === 'start') {
        selection.setBaseAndExtent(
          savedFormatRange.endContainer,
          savedFormatRange.endOffset,
          savedFormatRange.startContainer,
          savedFormatRange.startOffset,
        );
      } else {
        selection.setBaseAndExtent(
          savedFormatRange.startContainer,
          savedFormatRange.startOffset,
          savedFormatRange.endContainer,
          savedFormatRange.endOffset,
        );
      }
      return true;
    };

    const captureFormatRange = () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return null;
      const range = selection.getRangeAt(0);
      if (range.collapsed) return null;
      if (!findParagraphState(range.commonAncestorContainer)) return null;
      return saveFormatRange(range, selection);
    };

    const FORMAT_HIGHLIGHT = 'vcd-format-sel';
    const FORMAT_BAR_GAP = 20;

    const getFormatRangeRects = (range: Range): DOMRect[] => {
      let rects = [...range.getClientRects()];
      if (!rects.length) {
        const bound = range.getBoundingClientRect();
        if (bound.width || bound.height) rects = [bound];
      }
      return rects;
    };

    const getFormatEndpointLineRect = (
      range: Range,
      focusEdge: 'start' | 'end',
      owner: HTMLElement,
    ): DOMRect => {
      const endpoint = range.cloneRange();
      endpoint.collapse(focusEdge === 'start');
      const endpointRect = endpoint.getBoundingClientRect();
      if (endpointRect.height > 0) return endpointRect;
      const endpointClientRect = [...endpoint.getClientRects()].find((rect) => rect.height > 0);
      if (endpointClientRect) return endpointClientRect;

      const rangeRects = [...range.getClientRects()].filter((rect) => rect.height > 0);
      const rangeEdgeRect = focusEdge === 'start' ? rangeRects[0] : rangeRects.at(-1);
      if (rangeEdgeRect) return rangeEdgeRect;

      if (range.collapsed) {
        const suffix = range.cloneRange();
        suffix.setEnd(owner, owner.childNodes.length);
        const suffixRect = [...suffix.getClientRects()].find((rect) => rect.height > 0);
        if (suffixRect) return suffixRect;

        const prefix = range.cloneRange();
        prefix.setStart(owner, 0);
        const prefixRects = [...prefix.getClientRects()].filter((rect) => rect.height > 0);
        const prefixRect = prefixRects.at(-1);
        if (prefixRect) return prefixRect;
      }

      return owner.getBoundingClientRect();
    };

    const captureFormatRects = (range: Range | null) => {
      savedFormatRects = range ? getFormatRangeRects(range) : [];
    };

    const measureLinkPanelHeight = (): number => {
      const prev = {
        display: linkPanel.style.display,
        position: linkPanel.style.position,
        visibility: linkPanel.style.visibility,
      };
      linkPanel.style.display = 'flex';
      linkPanel.style.position = 'absolute';
      linkPanel.style.visibility = 'hidden';
      const rect = linkPanel.getBoundingClientRect();
      linkPanel.style.display = prev.display;
      linkPanel.style.position = prev.position;
      linkPanel.style.visibility = prev.visibility;
      return rect.height || 33;
    };

    const hideFormatBar = (pointerId: number | null = null) => {
      cancelAnimationFrame(formatRaf);
      formatRaf = 0;
      cancelAnimationFrame(linkInputFocusRaf);
      linkInputFocusRaf = 0;
      if (formatDismissTimer) window.clearTimeout(formatDismissTimer);
      const generation = ++formatDismissGeneration;
      formatDismissPointer = pointerId == null
        ? null
        : { id: pointerId, generation, active: true };
      linkPanelOpen = false;
      document.documentElement.style.removeProperty('--dev-mobile-format-space');
      savedFormatRange = null;
      savedFormatFocusEdge = 'end';
      savedFormatRects = [];
      formatBar.dataset.placement = 'above';
      if (canCustomHighlight) CSS.highlights.delete(FORMAT_HIGHLIGHT);
      formatSel.replaceChildren();
      formatSel.hidden = true;
      formatBar.getBoundingClientRect();
      formatBar.classList.add('is-dev-text-format-dismissing');
      formatBar.classList.remove('is-dev-text-format-offscreen');
      formatBar.inert = true;
      formatDismissTimer = pageScope.timeout(() => {
        if (generation !== formatDismissGeneration) return;
        formatDismissTimer = 0;
        linkInput.value = '';
        linkInput.setCustomValidity('');
        formatBar.dataset.linkOpen = 'false';
        linkPanel.setAttribute('aria-hidden', 'true');
        formatBar.hidden = true;
        formatBar.classList.remove('is-dev-text-format-dismissing');
        formatBar.inert = false;
        maybeScheduleFormatBarAfterDismiss(generation);
      }, 150);
    };

    const syncOpenLink = () => {
      if (openLinkButton) openLinkButton.disabled = !normalizeHref(linkInput.value);
    };

    const setLinkPanelOpen = (open: boolean) => {
      cancelAnimationFrame(linkInputFocusRaf);
      linkInputFocusRaf = 0;
      linkPanelOpen = open;
      formatBar.dataset.linkOpen = open ? 'true' : 'false';
      linkPanel.setAttribute('aria-hidden', open ? 'false' : 'true');
      if (open) {
        if (savedFormatRange) captureFormatRects(savedFormatRange);
        const anchors = savedFormatRange ? anchorsInRange(savedFormatRange) : [];
        const anchor = anchors.length === 1 ? anchors[0] : null;
        linkInput.value = anchor?.getAttribute('href') || '';
        syncOpenLink();
        syncFormatSelectionOverlay();
        const generation = formatDismissGeneration;
        linkInputFocusRaf = pageScope.frame(() => {
          linkInputFocusRaf = 0;
          if (
            !linkPanelOpen
            || generation !== formatDismissGeneration
            || formatBar.hidden
            || formatBar.inert
          ) return;
          linkInput.focus();
          linkInput.select();
          syncFormatSelectionOverlay();
        });
      } else {
        linkInput.value = '';
        syncFormatSelectionOverlay();
      }
    };

    const syncFormatSelectionOverlay = () => {
      const show = Boolean(
        savedFormatRange
        && !formatBar.hidden
        && !formatBar.classList.contains('is-dev-text-format-offscreen')
        && !formatBar.classList.contains('is-dev-text-format-dismissing')
        && linkPanelOpen,
      );
      if (canCustomHighlight) {
        if (show && savedFormatRange) {
          CSS.highlights.set(FORMAT_HIGHLIGHT, new Highlight(savedFormatRange));
        } else {
          CSS.highlights.delete(FORMAT_HIGHLIGHT);
        }
      }

      formatSel.replaceChildren();
      if (!show || !savedFormatRange) {
        formatSel.hidden = true;
        return;
      }
      formatSel.hidden = false;
      let rects = getFormatRangeRects(savedFormatRange);
      if (!rects.length && savedFormatRects.length) rects = savedFormatRects;
      for (const r of rects) {
        if (r.width < 1 && r.height < 1) continue;
        const box = document.createElement('div');
        box.style.cssText = [
          'position:fixed',
          `top:${r.top}px`,
          `left:${r.left}px`,
          `width:${Math.max(r.width, 1)}px`,
          `height:${Math.max(r.height, 1)}px`,
          'background:color-mix(in srgb, CanvasText 18%, transparent)',
          'pointer-events:none',
        ].join(';');
        formatSel.append(box);
      }
    };

    const syncFormatButtons = () => {
      const selectedAnchors = savedFormatRange ? anchorsInRange(savedFormatRange) : [];
      const hasSelectedLink = selectedAnchors.length === 1;
      formatButtons.forEach((button) => {
        const command = button.dataset.devFormat;
        let active = false;
        if (command === 'bold' || command === 'italic') {
          active = Boolean(savedFormatRange && markCoversRange(savedFormatRange, command));
        } else if (command === 'underline') {
          if (hasSelectedLink) {
            active = false;
          } else {
            active = Boolean(savedFormatRange && markCoversRange(savedFormatRange, 'underline'));
          }
        } else if (command === 'link') {
          active = hasSelectedLink || linkPanelOpen;
        }
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      syncEmphasisStyle();
      syncFontStyle();
      syncTextWrap();
    };

    const positionFormatBar = createFormatBarPositioner({
      formatBar, addInlineSidenoteButton, gap: FORMAT_BAR_GAP,
      isLinkPanelOpen: () => linkPanelOpen,
      focusEdge: () => savedFormatFocusEdge,
      findBlockState, getFormatEndpointLineRect, isFormatBarTarget, restoreFormatRange, hideFormatBar,
      inlineSidenoteBlockForRange, measureLinkPanelHeight, syncFormatSelectionOverlay,
    });

    const updateFormatBar = (revealCaret = false) => {
      if (isFormatBarDismissing() || formatDismissPointer?.active) return;
      if (!isDevContentEditing()) {
        hideFormatBar();
        return;
      }

      const active = document.activeElement;
      if (
        (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
        && !isFormatBarTarget(active)
      ) {
        hideFormatBar();
        return;
      }

      if (linkPanelOpen && savedFormatRange) {
        positionFormatBar(savedFormatRange!, revealCaret);
        syncFormatButtons();
        return;
      }

      if (active instanceof Node && isFormatBarTarget(active) && !formatBar.hidden && savedFormatRange) {
        const block = findBlockState(savedFormatRange.commonAncestorContainer);
        if (block) {
          syncBlockStyleSelect(block.state);
          syncFormatInlineVisibility(block.state);
        }
        positionFormatBar(savedFormatRange!, revealCaret);
        syncFormatButtons();
        return;
      }

      const focusBlock = active instanceof Node ? findBlockState(active) : null;
      if (!(active instanceof Node && isFormatBarTarget(active)) && !focusBlock) {
        hideFormatBar();
        return;
      }

      const selection = window.getSelection();
      if (!selection?.rangeCount) {
        hideFormatBar();
        return;
      }

      const range = selection.getRangeAt(0);
      const selectionBlock = findBlockState(range.commonAncestorContainer);
      const block = focusBlock ?? selectionBlock;
      if (!block || block.section.matches('[data-dev-project-details]')) {
        hideFormatBar();
        return;
      }

      saveFormatRange(range, selection);
      if (!linkPanelOpen) setLinkPanelOpen(false);
      syncBlockStyleSelect(block.state);
      syncFormatInlineVisibility(block.state);
      positionFormatBar(savedFormatRange!, revealCaret);
      syncFormatButtons();
    };

    let mobileCaretRevealPending = false;
    const scheduleFormatBarUpdate = (revealCaret = false) => {
      mobileCaretRevealPending ||= revealCaret;
      if (isFormatBarDismissing() || formatDismissPointer?.active) return;
      cancelAnimationFrame(formatRaf);
      const generation = formatDismissGeneration;
      formatRaf = pageScope.frame(() => {
        formatRaf = 0;
        if (
          generation !== formatDismissGeneration
          || isFormatBarDismissing()
          || formatDismissPointer?.active
        ) return;
        const reveal = mobileCaretRevealPending;
        mobileCaretRevealPending = false;
        updateFormatBar(reveal);
      });
    };

    const maybeScheduleFormatBarAfterDismiss = (generation: number) => {
      const gesture = formatDismissPointer;
      if (
        !gesture
        || gesture.generation !== generation
        || gesture.active
        || generation !== formatDismissGeneration
        || isFormatBarDismissing()
      ) return;
      formatDismissPointer = null;
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (!findBlockState(range.commonAncestorContainer)) return;
      scheduleFormatBarUpdate();
    };

    const refreshFormatBarAfterCommand = () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) {
        hideFormatBar();
        return;
      }
      const nextRange = selection.getRangeAt(0);
      if (!findParagraphState(nextRange.commonAncestorContainer)) {
        hideFormatBar();
        return;
      }
      saveFormatRange(nextRange, selection);
      setLinkPanelOpen(false);
      positionFormatBar(savedFormatRange!);
      syncFormatButtons();
      pageScope.frame(() => {
        if (!savedFormatRange || formatBar.hidden) return;
        syncFormatButtons();
      });
    };

    const anchorsInRange = (range: Range): HTMLAnchorElement[] => {
      const root = range.commonAncestorContainer;
      const scope = root instanceof Element ? root : root.parentElement;
      if (!scope) return [];
      if (scope instanceof HTMLAnchorElement) return [scope];
      const closest = closestAnchor(range.startContainer);
      const found = [...scope.querySelectorAll('a')].filter((anchor) => range.intersectsNode(anchor));
      if (closest && !found.includes(closest)) found.unshift(closest);
      return found;
    };

    const markSelector = {
      emphasis: '.text-emphasis',
      subtle: '.text-subtle',
      bold: 'strong, b',
      italic: 'em, i',
      underline: 'u',
      code: 'code',
    } as const;

    const markCoversRange = (range: Range, mark: keyof typeof markSelector) => {
      const startElement = range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
      const endElement = range.endContainer instanceof Element
        ? range.endContainer
        : range.endContainer.parentElement;
      const block = startElement?.closest<HTMLElement>('[data-dev-text-document]');
      if (!block || !endElement || !block.contains(endElement)) return false;
      const startMark = startElement!.closest(markSelector[mark]);
      const endMark = endElement.closest(markSelector[mark]);
      if (startMark && startMark === endMark && block.contains(startMark)) return true;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const selectedTextNodes: Text[] = [];
      let current = walker.nextNode();
      while (current) {
        const text = current as Text;
        if (text.data) {
          const textRange = document.createRange();
          textRange.selectNodeContents(text);
          const overlaps = range.compareBoundaryPoints(Range.START_TO_END, textRange) > 0
            && range.compareBoundaryPoints(Range.END_TO_START, textRange) < 0;
          if (overlaps) selectedTextNodes.push(text);
        }
        current = walker.nextNode();
      }
      return selectedTextNodes.length > 0 && selectedTextNodes.every((text) => {
        const match = text.parentElement?.closest(markSelector[mark]);
        return Boolean(match && block.contains(match));
      });
    };

    const syncEmphasisStyle = () => {
      if (!savedFormatRange) {
        emphasisStyleSelect.value = 'default';
        return;
      }
      emphasisStyleSelect.value = markCoversRange(savedFormatRange, 'subtle')
        ? 'subtle'
        : markCoversRange(savedFormatRange, 'emphasis')
          ? 'emphasis'
          : 'default';
    };

    let syncingFontStyle = false;
    const syncFontStyle = () => {
      const range = savedFormatRange;
      const allCode = range && markCoversRange(range, 'code');
      const start = range?.startContainer instanceof Element ? range.startContainer : range?.startContainer.parentElement;
      const end = range?.endContainer instanceof Element ? range.endContainer : range?.endContainer.parentElement;
      const someCode = range && (start?.closest('code') || end?.closest('code') || range.cloneContents().querySelector('code'));
      fontStyleSelect.value = allCode ? 'monospace' : someCode ? '' : 'default';
      fontStyleSelect.dataset.emptyLabel = someCode && !allCode ? 'Mixed' : '';
      syncingFontStyle = true;
      fontStyleSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncingFontStyle = false;
    };

    let syncingTextWrap = false;
    const syncTextWrap = () => {
      if (!savedFormatRange) return;
      const block = findParagraphState(savedFormatRange.commonAncestorContainer);
      if (!block) return;
      const paragraphs = paragraphsInRange(savedFormatRange, block);
      const values = paragraphs.map((paragraph) => paragraphTextWrap(
        paragraph, block.element.dataset.devTextLegacyBalance === 'true',
      ));
      const value = values.length && values.every((candidate) => candidate === values[0])
        ? values[0] : '';
      syncingTextWrap = true;
      wrapStyleSelect.value = value;
      wrapStyleSelect.dispatchEvent(new Event('change', { bubbles: true }));
      syncingTextWrap = false;
      wrapStyleSelect.dataset.emptyLabel = value ? '' : 'Mixed';
    };

    const applyTextWrap = (value: string) => {
      const normalized = normalizeTextWrap(value);
      if (!normalized || !savedFormatRange || !restoreFormatRange()) return;
      const block = findParagraphState(savedFormatRange.commonAncestorContainer);
      if (!block) return;
      const paragraphs = paragraphsInRange(savedFormatRange, block);
      if (!paragraphs.length) return;
      pageHistory.breakGroup();
      paragraphs.forEach((paragraph) => paragraph.setAttribute('data-text-wrap', normalized));
      updateActions();
      queueMicrotask(() => pageHistory.breakGroup());
      syncTextWrap();
      positionFormatBar(savedFormatRange);
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    };


    const applyEmphasisStyle = (value: string) => {
      if (!restoreFormatRange() || !savedFormatRange || savedFormatRange.collapsed) return;
      const block = findParagraphState(savedFormatRange.commonAncestorContainer)?.element;
      if (!block) return;
      if (value !== 'emphasis' && value !== 'default' && value !== 'subtle') return;
      pageHistory.breakGroup();
      const range = applyInlineMark(savedFormatRange, { tone: value });
      if (!range) return;
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      captureFormatRange();
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
      refreshFormatBarAfterCommand();
      updateActions();
      queueMicrotask(() => pageHistory.breakGroup());
    };

    const applyFontStyle = (value: string) => {
      if (value !== 'default' && value !== 'monospace') return;
      if (!restoreFormatRange() || !savedFormatRange || savedFormatRange.collapsed) return;
      if (!findParagraphState(savedFormatRange.commonAncestorContainer)) return;
      pageHistory.breakGroup();
      const range = applyInlineMark(savedFormatRange, { code: value === 'monospace' });
      if (!range) return;
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      captureFormatRange();
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
      refreshFormatBarAfterCommand();
      updateActions();
      queueMicrotask(() => pageHistory.breakGroup());
    };

    const runFormatCommand = (command: 'bold' | 'italic' | 'underline') => {
      if (!restoreFormatRange() || !savedFormatRange) return;
      if (command === 'underline') {
        const anchors = anchorsInRange(savedFormatRange);
        if (anchors.length) {
          const turnOff = anchors.some((anchor) => !anchor.classList.contains('is-underline-off'));
          anchors.forEach((anchor) => anchor.classList.toggle('is-underline-off', turnOff));
          refreshFormatBarAfterCommand();
          updateActions();
          return;
        }
      }
      document.execCommand(command);
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
      refreshFormatBarAfterCommand();
      updateActions();
    };

    const applyLink = (href: string) => {
      const normalized = normalizeHref(href);
      if (!normalized) {
        linkInput.setCustomValidity('Use a URL like google.com, https://…, /path, #hash, or mailto:');
        linkInput.reportValidity();
        return false;
      }
      linkInput.setCustomValidity('');
      if (!restoreFormatRange()) return false;
      document.execCommand('createLink', false, normalized);
      const selection = window.getSelection();
      if (selection?.rangeCount) {
        const range = selection.getRangeAt(0);
        const root = range.commonAncestorContainer;
        const scope = root instanceof Element ? root : root.parentElement;
        scope?.querySelectorAll('a').forEach((anchor) => {
          if (range.intersectsNode(anchor)) {
            anchor.setAttribute('href', normalized);
          }
        });
        if (scope instanceof HTMLAnchorElement) {
          scope.setAttribute('href', normalized);
        }
      }
      captureFormatRange();
      setLinkPanelOpen(false);
      updateActions();
      scheduleFormatBarUpdate();
      return true;
    };

    const removeLink = () => {
      if (!restoreFormatRange()) return;
      document.execCommand('unlink');
      captureFormatRange();
      setLinkPanelOpen(false);
      updateActions();
      scheduleFormatBarUpdate();
    };

    formatBar.querySelector('[data-dev-text-done]')?.addEventListener('click', () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && formatBar.contains(active)) active.blur();
      hideFormatBar();
      deselectDevTextCaret();
      syncSpacingCaretSuppression();
    }, { signal: editorSignal });

    formatBar.addEventListener('pointerdown', (event) => {
      if (event.target instanceof Element && event.target.closest('[data-dev-format]')) event.preventDefault();
    }, { signal: editorSignal });
    formatBar.addEventListener('mousedown', (event) => {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (target instanceof Element && target.closest('[data-dev-text-field], .dev-text-format__block-style, .dev-text-format__emphasis-style, .dev-text-format__font-style, .dev-text-format__wrap-style, [data-editor-select-popup]')) {
        return;
      }
      event.preventDefault();
    }, { signal: editorSignal });

    blockStyleSelect.addEventListener('change', () => {
      if (syncingBlockStyle) return;
      convertCurrentBlock(blockStyleSelect.value);
    }, { signal: editorSignal });

    emphasisStyleSelect.addEventListener('change', () => {
      applyEmphasisStyle(emphasisStyleSelect.value);
    }, { signal: editorSignal });

    fontStyleSelect.addEventListener('change', () => {
      if (!syncingFontStyle) applyFontStyle(fontStyleSelect.value);
    }, { signal: editorSignal });

    wrapStyleSelect.addEventListener('change', () => {
      if (syncingTextWrap) return;
      applyTextWrap(wrapStyleSelect.value);
    }, { signal: editorSignal });

    formatButtons.forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        const command = button.dataset.devFormat;
        if (!command) return;
        if (!savedFormatRange) captureFormatRange();
        if (!savedFormatRange) return;

        if (command === 'bold' || command === 'italic' || command === 'underline') {
          setLinkPanelOpen(false);
          runFormatCommand(command);
          return;
        }

        if (command === 'link') {
          if (linkPanelOpen) {
            setLinkPanelOpen(false);
            restoreFormatRange();
            if (savedFormatRange) {
              positionFormatBar(savedFormatRange);
              syncFormatButtons();
            }
            return;
          }
          captureFormatRects(savedFormatRange);
          setLinkPanelOpen(true);
          positionFormatBar(savedFormatRange);
          syncFormatButtons();
        }
      }, { signal: editorSignal });
    });

    addInlineSidenoteButton?.addEventListener('click', (event) => {
      event.preventDefault();
      if (!restoreFormatRange() || !savedFormatRange) return;
      const eligible = inlineSidenoteBlockForRange(savedFormatRange);
      if (!eligible) return;
      pageHistory.breakGroup();
      const range = savedFormatRange.cloneRange();
      range.collapse(false);
      const marker = document.createElement('sup');
      marker.dataset.inlineSidenote = '';
      marker.contentEditable = 'false';
      range.insertNode(marker);
      range.setStartAfter(marker);
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      savedFormatRange = range.cloneRange();
      syncInlineSidenotes(eligible.section);
      eligible.state.element.dispatchEvent(new Event('input', { bubbles: true }));
      const index = [...eligible.state.element.querySelectorAll('sup[data-inline-sidenote]')].indexOf(marker);
      const note = eligible.section.querySelector<HTMLElement>(`.dev-inline-sidenotes__note[data-inline-sidenote-index="${index}"]`);
      note?.classList.add('is-open');
      note?.querySelector<HTMLElement>('.dev-inline-sidenotes__text')?.focus({ preventScroll: true });
      queueMicrotask(() => pageHistory.breakGroup());
      updateActions();
    }, { signal: editorSignal });

    linkPanel.addEventListener('submit', (event) => {
      event.preventDefault();
      applyLink(linkInput.value);
    }, { signal: editorSignal });

    unlinkButton.addEventListener('click', (event) => {
      event.preventDefault();
      removeLink();
    }, { signal: editorSignal });

    linkInput.addEventListener('input', () => {
      linkInput.setCustomValidity('');
      syncOpenLink();
    }, { signal: editorSignal });

    openLinkButton?.addEventListener('click', (event) => {
      event.preventDefault();
      const href = normalizeHref(linkInput.value);
      if (href) window.open(href, '_blank', 'noopener');
    }, { signal: editorSignal });

    linkInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      hideFormatBar();
    }, { signal: editorSignal });

    document.addEventListener('selectionchange', () => {
      if (isFormatBarDismissing() || formatDismissPointer?.active) return;
      if (document.activeElement === linkInput) return;
      scheduleFormatBarUpdate(Boolean(window.getSelection()?.isCollapsed));
    }, { signal: editorSignal });
    document.addEventListener('input', () => scheduleFormatBarUpdate(true), { signal: editorSignal });
    document.addEventListener('focusin', () => scheduleFormatBarUpdate(true), { signal: editorSignal });
    window.addEventListener('scroll', (event) => {
      const target = event.target;
      if (target instanceof Node && isFormatBarTarget(target)) return;
      scheduleFormatBarUpdate();
    }, { capture: true, signal: editorSignal });
    let formatViewportWidth = window.visualViewport?.width ?? window.innerWidth;
    let formatKeyboardInset = 0;
    const onFormatViewportResize = () => {
      const viewport = window.visualViewport;
      const width = viewport?.width ?? window.innerWidth;
      const inset = Math.max(0, window.innerHeight - (viewport?.height ?? window.innerHeight) - (viewport?.offsetTop ?? 0));
      const reveal = Math.abs(inset - formatKeyboardInset) > 1 || Math.abs(width - formatViewportWidth) > 1;
      formatKeyboardInset = inset;
      formatViewportWidth = width;
      scheduleFormatBarUpdate(reveal && (!viewport || viewport.scale === 1));
    };
    window.addEventListener('resize', onFormatViewportResize, { signal: editorSignal });
    window.visualViewport?.addEventListener('resize', onFormatViewportResize, { signal: editorSignal });
    window.visualViewport?.addEventListener('scroll', () => scheduleFormatBarUpdate(), { signal: editorSignal });
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (formatBar.hidden || isFormatBarDismissing()) return;
        const target = event.target;
        if (!(target instanceof Node)) return;
        if (isFormatBarTarget(target)) return;
        const targetBlock = findBlockState(target);
        if (targetBlock) {
          if (linkPanelOpen) hideFormatBar(event.pointerId);
          return;
        }
        const active = document.activeElement;
        if (
          active instanceof HTMLElement
          && (findBlockState(active) || (active.isContentEditable && findBlockState(active)))
        ) {
          active.blur();
        }
        hideFormatBar();
      }, { capture: true, signal: editorSignal });
    const releaseFormatDismissPointer = (event: PointerEvent) => {
      const gesture = formatDismissPointer;
      if (!gesture || gesture.id !== event.pointerId) return;
      gesture.active = false;
      maybeScheduleFormatBarAfterDismiss(gesture.generation);
    };
    document.addEventListener('pointerup', releaseFormatDismissPointer, { capture: true, signal: editorSignal });
    document.addEventListener('pointercancel', releaseFormatDismissPointer, { capture: true, signal: editorSignal });

    const deselectDevTextCaret = () => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return false;
      if (!isDevTextCaretActive()) return false;
      if (active.closest('[data-dev-panel-key], .dev-overlay')) return false;

      window.getSelection()?.removeAllRanges();
      active.blur();
      document.querySelectorAll<HTMLElement>('.is-dev-section-controls-visible').forEach((el) => {
        if (!el.matches(':hover')) el.classList.remove('is-dev-section-controls-visible');
      });
      syncSpacingCaretSuppression();
      return true;
    };

    document.addEventListener('click', (event) => {
      if (!isDevContentEditing()) return;
      const anchor = closestAnchor(event.target as Node | null);
      if (!anchor?.isContentEditable || !anchor.href) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.metaKey || event.ctrlKey) window.open(anchor.href, '_blank', 'noopener');
    }, { capture: true, signal: editorSignal });

    const isInsideTextRing = (element: HTMLElement, x: number, y: number) => {
      const frame = element.closest<HTMLElement>('[data-dev-text-frame]');
      const inset = frame ? 0 : parseFloat(getComputedStyle(element).fontSize) * 0.25;
      const rect = (frame ?? element).getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      return x >= rect.left - inset && x <= rect.right + inset && y >= rect.top - inset && y <= rect.bottom + inset;
    };

    const placeCaretNearest = (element: HTMLElement, x: number, y: number) => {
      const contents = document.createRange();
      contents.selectNodeContents(element);
      const distance = (rect: DOMRect) =>
        Math.max(rect.top - y, 0, y - rect.bottom) * 1000 + Math.max(rect.left - x, 0, x - rect.right);
      const line = [...contents.getClientRects()].filter((rect) => rect.width && rect.height)
        .reduce<DOMRect | null>((best, rect) => (!best || distance(rect) < distance(best) ? rect : best), null);
      if (!line) return false;
      const px = Math.min(Math.max(x, line.left + 1), line.right - 1);
      const py = (line.top + line.bottom) / 2;
      const position = document.caretPositionFromPoint?.(px, py);
      const fallback = position ? null : document.caretRangeFromPoint?.(px, py);
      const node = position?.offsetNode ?? fallback?.startContainer;
      const offset = position?.offset ?? fallback?.startOffset;
      if (!node || offset === undefined || !element.contains(node)) return false;
      element.focus({ preventScroll: true });
      window.getSelection()?.collapse(node, offset);
      return true;
    };

    document.addEventListener('mousedown', (event) => {
      if (event.button !== 0 || event.shiftKey || !isDevContentEditing()) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[contenteditable]:not([contenteditable="false"]), a[href], button, [role="button"], input, textarea, select, [popover], [role="dialog"]')) return;
      const state = textStates.find(({ element }) =>
        element.isContentEditable && isInsideTextRing(element, event.clientX, event.clientY));
      if (state && placeCaretNearest(state.element, event.clientX, event.clientY)) event.preventDefault();
    }, { capture: true, signal: editorSignal });

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return;
        if (!isDevContentEditing()) return;

        if (!formatBar.hidden) {
          event.preventDefault();
          event.stopPropagation();
          hideFormatBar();
          if (isDevTextCaretActive()) deselectDevTextCaret();
          return;
        }

        if (
          spacingStates.some(({ control }) =>
            control.classList.contains('is-menu-open')
            || control.classList.contains('is-near-add')
            || control.classList.contains('is-near-spacing'),
          )
        ) {
          const openMenuState = spacingStates.find(({ control }) =>
            control.classList.contains('is-menu-open'));
          event.preventDefault();
          event.stopPropagation();
          closeSectionMenus();
          clearGapProximityAll();
          suppressGapProximity = true;
          openMenuState?.addButton.focus({ preventScroll: true });
          return;
        }

        if (!isDevTextCaretActive()) return;
        if (!deselectDevTextCaret()) return;
        event.preventDefault();
        event.stopPropagation();
      }, { capture: true, signal: editorSignal });

    document.addEventListener('keydown', (event) => {
      if (!isDevContentEditing()) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;

      const key = event.key.toLowerCase();
      const formatCommand =
        key === 'b' ? 'bold'
          : key === 'i' ? 'italic'
            : key === 'u' ? 'underline'
              : null;
      const isLink = key === 'k';
      if (!formatCommand && !isLink) return;

      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement
        || active instanceof HTMLTextAreaElement
        || active instanceof HTMLSelectElement
      ) {
        return;
      }

      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!findParagraphState(range.commonAncestorContainer)) return;

      if (formatCommand) {
        event.preventDefault();
        if (!savedFormatRange) captureFormatRange();
        runFormatCommand(formatCommand);
        return;
      }

      const anchor = closestAnchor(range.commonAncestorContainer);
      if (range.collapsed && !anchor) return;

      event.preventDefault();
      if (range.collapsed && anchor) {
        const linkRange = document.createRange();
        linkRange.selectNodeContents(anchor);
        selection.removeAllRanges();
        selection.addRange(linkRange);
        saveFormatRange(linkRange, selection);
      } else {
        saveFormatRange(range, selection);
      }

      if (linkPanelOpen) {
        setLinkPanelOpen(false);
        restoreFormatRange();
        if (savedFormatRange) {
          positionFormatBar(savedFormatRange);
          syncFormatButtons();
        }
        return;
      }

      captureFormatRects(savedFormatRange);
      setLinkPanelOpen(true);
      if (savedFormatRange) positionFormatBar(savedFormatRange);
      syncFormatButtons();
    }, { signal: editorSignal });

    const setEditingEnabled = (enabled: boolean) => {
      textStates.forEach(({ element, kind }) => {
        const editable = enabled && !element.hidden;
        if (!editable && document.activeElement === element) element.blur();
        if (editable) {
          element.setAttribute('contenteditable', kind === 'paragraphs' ? 'true' : 'plaintext-only');
          element.setAttribute('spellcheck', 'true');
        } else {
          element.removeAttribute('contenteditable');
          element.removeAttribute('spellcheck');
        }
      });
      if (!enabled) closeSectionMenus();
      syncSpacingControlVisibility();
      if (!enabled) {
        cancelGapRevealIntent();
        latestGapPointer = null;
        spacingStates.forEach(({ control }) => clearGapProximity(control));
        document.documentElement.classList.remove('is-dev-text-caret');
        hideFormatBar();
      }
      syncSpacingCaretSuppression();
      updateActions();
    };

    window.addEventListener('resize', syncSpacingControlVisibility, { signal: editorSignal });

    textStates.forEach(bindTextState);
    captureFieldHistory();
    historyReady = true;
    window.addEventListener('vcd:dev-history-error', ((event: CustomEvent<{ message: string }>) => {
      setStickyStatus(event.detail.message);
      actions.hidden = false;
    }) as EventListener, { signal: editorSignal });

    revertButton.addEventListener('click', () => {
      if (branchUpdateBusy) return;
      void (async () => {
        const hadDirty = hasPendingEdits();
        const hadUnpublished = unpublishedFiles.length > 0;

        if (hadDirty) {
          suppressHistory = true;
          stickyStatus = '';
          revertPendingBlockConverts();
          revertPendingSectionInserts();
          revertPendingSectionDeletes();
          revertDirtyEdits();
          revertAllPending();
          try {
            await revertPersistedMediaInserts();
          } catch (error) {
            setStickyStatus(error instanceof Error ? error.message : 'Could not undo image inserts.');
            actions.hidden = false;
          }
          hideFormatBar();
          captureFieldHistory();
          suppressHistory = false;
          pageHistory.clear();
          updateActions();
          void refreshPublishState();
          return;
        }

        if (hadUnpublished) {
          const n = unpublishedFiles.length;
          const message = n === 1
            ? 'Discard 1 unpublished content file? This cannot be undone. The page will reload.'
            : `Discard ${n} unpublished content files? This cannot be undone. The page will reload.`;
          if (!window.confirm(message)) return;
        }

        stickyStatus = '';

        if (hadUnpublished) {
          try {
            const response = await fetch('/api/content-revert', { method: 'POST' });
            const payload = await readApiJson(response);
            if (!response.ok) {
              throw new Error(String(payload.error || 'Could not revert unpublished content.'));
            }
            window.location.reload();
            return;
          } catch (error) {
            setStickyStatus(error instanceof Error ? error.message : 'Could not revert unpublished content.');
            actions.hidden = false;
            void refreshPublishState();
            return;
          }
        }

        hideFormatBar();
        updateActions();
      })();
    }, { signal: editorSignal });

    type PublishManifest = {
      documents: string[];
      changes: Record<string, number>;
      textPaths: string[];
    };

    const readApiJson = async (response: Response): Promise<Record<string, unknown>> => {
      const text = await response.text();
      try {
        return (text ? JSON.parse(text) : {}) as Record<string, unknown>;
      } catch {
        throw new Error(
          `Dev API returned non-JSON (HTTP ${response.status}). `
          + 'Restart the dev session (`bun run dev:session:stop`, then `bun run dev:session`) and try again.',
        );
      }
    };

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const refreshBranchUpdateState = async () => {
      try {
        const response = await fetch('/api/dev-branch-update', { cache: 'no-store' });
        if (!response.ok) throw new Error('unavailable');
        const state = await readApiJson(response);
        branchUpdateAvailable = state.available === true && !remoteWritesBlocked();
      } catch {
        if (!branchUpdateBusy) branchUpdateAvailable = false;
      }
      syncBranchUpdateBar();
    };

    const waitForBranchUpdate = async (requestId: string) => {
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await sleep(500);
        let update: { id?: string; state?: string; message?: string } | undefined;
        try {
          const response = await fetch('/api/dev-branch-update', { cache: 'no-store' });
          if (!response.ok) continue;
          const state = await readApiJson(response);
          update = state.update as typeof update;
        } catch {
          continue;
        }
        if (update?.id !== requestId) continue;
        if (update.state === 'succeeded') return;
        if (update.state === 'failed') throw new Error(String(update.message || 'Update failed.'));
      }
      throw new Error('The update has not finished. Check the dev session before retrying.');
    };

    branchUpdateButton.addEventListener('click', () => {
      if (!branchUpdateAvailable || branchUpdateBusy || actionsBusy || pageHistory.busy) return;
      void (async () => {
        branchUpdateBusy = true;
        branchUpdateMessage = '';
        updateActions();
        sessionStorage.setItem(SCROLL_RESTORE_KEY, String(window.scrollY));

        try {
          const hadPending = hasPendingEdits();
          const draft = { dirty: false };
          window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: draft }));
          if (hadPending || draft.dirty) {
            const manifest = await performSave();
            const afterSave = { dirty: false };
            window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: afterSave }));
            if (!manifest || hasPendingEdits() || afterSave.dirty) {
              throw new Error(stickyStatus && stickyStatus !== 'Saved.' ? stickyStatus : 'Save did not complete; update cancelled.');
            }
          }
          actionsBusy = true;
          updateActions();
          window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: false } }));

          const response = await fetch('/api/dev-branch-update', { method: 'POST' });
          const payload = await readApiJson(response);
          if (!response.ok || payload.ok !== true) {
            throw new Error(String(payload.error || 'Could not request the update.'));
          }

          await waitForBranchUpdate(String(payload.requestId || ''));
          actionsBusy = false;
          window.location.reload();
        } catch (error) {
          branchUpdateBusy = false;
          actionsBusy = false;
          branchUpdateMessage = error instanceof Error ? error.message : 'Could not update.';
          sessionStorage.removeItem(SCROLL_RESTORE_KEY);
          void refreshPublishState();
          void refreshBranchUpdateState();
          window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } }));
          updateActions();
        }
      })();
    }, { signal: editorSignal });

    const performSave = async (): Promise<PublishManifest | null> => {
      if (actionsBusy || pageHistory.busy) return null;
      if (!window.dispatchEvent(new Event('vcd:dev-before-save', { cancelable: true }))) return null;
      captureFieldHistory();
      pageHistory.breakGroup();

      const dirtyText = dirtyTextStates();
      const dirtySpacing = dirtySpacingStates();
      const dirtyIntroHeights = dirtyIntroHeightStates();
      const submittedText = new Map(dirtyText.map((state) => [state, structuredClone(readValue(state))]));
      const submittedSpacing = new Map(dirtySpacing.map((state) => [state, cloneSpacing(state.currentValue)]));
      const submittedHeights = new Map(dirtyIntroHeights.map((state) => [state, state.currentValue]));
      const pendingChanges = [...pendingMedia.values()];
      const acknowledge = (changes: PendingMediaChange[]) => {
        const ids: string[] = [];
        for (const change of changes) {
          if (pendingMedia.get(change.id) !== change) continue;
          pendingMedia.delete(change.id);
          ids.push(change.id);
        }
        if (ids.length) window.dispatchEvent(new CustomEvent('vcd:dev-pending-committed', { detail: { ids } }));
      };
      const structuralPending = pendingSectionInserts.length + pendingSectionDeletes.length
        + pendingBlockConverts.length;
      const submittedMediaInserts = [...persistedMediaInserts];
      const mediaInsertPending = submittedMediaInserts.length;
      const listingChanges = pendingChanges.filter((change) => change.kind === 'listing-order');
      const galleryMembershipChanges = pendingChanges.filter((change) => change.kind === 'gallery-membership');
      const projectSettingsChanges = pendingChanges.filter((change) => change.kind === 'project-settings');
      const sectionOrderChanges = pendingChanges.filter((change) => change.kind === 'section-order');
      const placeholderFills = pendingChanges.filter((change) => change.kind === 'placeholder-fill');
      const styleTokenChanges = pendingChanges.filter((change) => change.kind === 'style-token');
      const sectionNavChanges = pendingChanges.filter((change) => change.kind === 'section-nav');
      const mediaRemoveChanges = pendingChanges.filter((change) => change.kind === 'media-remove');
      const detailsChanges = pendingChanges.filter((change) => change.kind === 'project-details-rows');
      const removedImageChanges = pendingChanges.filter((change) =>
        (change.kind === 'crop' || change.kind === 'caption')
        && mediaRemoveChanges.some((removal) => editsRemovedMedia(change.payload, removal.payload)));
      const imageChanges = pendingChanges.filter(
        (change) => (
          !removedImageChanges.includes(change)
          && change.kind !== 'listing-order'
          && change.kind !== 'gallery-membership'
          && change.kind !== 'section-order'
          && change.kind !== 'placeholder-fill'
          && change.kind !== 'style-token'
          && change.kind !== 'section-nav'
          && change.kind !== 'media-remove'
          && change.kind !== 'project-settings'
          && change.kind !== 'project-details-rows'
          && change.kind !== 'annotation'
        ),
      );
      if (
        !dirtyText.length
        && !dirtySpacing.length
        && !dirtyIntroHeights.length
        && !pendingChanges.length
        && !structuralPending
        && !mediaInsertPending
      ) return null;

      const documents = new Set<string>();
      dirtyText.forEach((state) => documents.add(state.document));
      dirtySpacing.forEach((state) => documents.add(state.document));
      dirtyIntroHeights.forEach((state) => documents.add(state.document));
      pendingBlockConverts.forEach((entry) => documents.add(entry.documentKey));
      pendingChanges.forEach((change) => {
        const payload = change.payload as {
          document?: unknown;
          slug?: unknown;
          slugs?: unknown;
        } | undefined;
        const key = payload?.document ?? payload?.slug;
        if (typeof key === 'string' && key) documents.add(key);
        if (Array.isArray(payload?.slugs)) {
          for (const slug of payload.slugs) {
            if (typeof slug === 'string' && slug) documents.add(slug);
          }
        }
      });
      const manifest: PublishManifest = {
        documents: [...documents],
        changes: {
          text: dirtyText.length,
          spacing: dirtySpacing.length,
          layout: dirtyIntroHeights.length,
          crop: imageChanges.filter((change) => change.kind === 'crop').length,
          grid: imageChanges.filter((change) => change.kind === 'grid').length,
          carousel: imageChanges.filter((change) => change.kind === 'carousel').length,
          caption: imageChanges.filter((change) => change.kind === 'caption').length,
          mediaInsert: mediaInsertPending + placeholderFills.length,
          sectionInsert: pendingSectionInserts.length,
          sectionDelete: pendingSectionDeletes.length,
          sectionOrder: sectionOrderChanges.length,
          listingOrder: listingChanges.length,
          galleryMembership: galleryMembershipChanges.length,
          projectSettings: projectSettingsChanges.length,
          styleToken: styleTokenChanges.length,
          sectionNav: sectionNavChanges.length,
          mediaRemove: mediaRemoveChanges.length,
          projectDetailsRows: detailsChanges.length,
          annotation: pendingChanges.filter((change) => change.kind === 'annotation').length,
        },
        textPaths: dirtyText.slice(0, 8).map((state) => state.path.join('.')),
      };

      saveButton.disabled = true;
      publishButton.disabled = true;
      revertButton.disabled = true;
      actionsBusy = true;
      const wasInert = document.body.inert;
      document.body.inert = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-save-state', { detail: { saving: true } }));
      saveButton.classList.add('is-dev-actions-busy');
      publishButton.classList.add('is-dev-actions-busy');
      revertButton.classList.add('is-dev-actions-busy');
      setStickyStatus('Saving…');

      try {
        const insertedSections = await persistPendingSectionInserts();
        insertedSections.forEach(({ clientId, serverId }) => {
          remapDevSectionOutlineId(clientId, serverId);
        });
        await persistPendingSectionDeletes();
        await persistPendingBlockConverts();
        if (placeholderFills.length) {
          await persistPlaceholderFills();
        }
        for (const change of mediaRemoveChanges) {
          if (persistedChanges.has(change)) continue;
          const response = await fetch('/api/content-section', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(change.payload),
          });
          const payload = await readApiJson(response);
          if (!response.ok) throw new Error(String(payload.error || 'Could not remove that image.'));
          persistedChanges.add(change);
          acknowledge([change, ...removedImageChanges.filter((edit) => editsRemovedMedia(edit.payload, change.payload))]);
        }
        for (const change of galleryMembershipChanges) {
          const membership = change.payload as { document?: string; sectionId?: string; projects?: string[] };
          let response: Response;
          if (membership.sectionId) {
            const serverId = serverSectionIds.get(String(membership.document))?.get(membership.sectionId) ?? membership.sectionId;
            const listStillExists = [membership.sectionId, serverId].some((id) => document.querySelector(`[data-home-list-id="${CSS.escape(id)}"]`));
            if (!listStillExists) {
              acknowledge([change]);
              continue;
            }
            response = await fetch('/api/content-batch', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ lists: [{ document: membership.document, target: { sectionId: serverId }, projects: membership.projects }] }),
            });
          } else {
            response = await fetch('/api/gallery-membership', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(change.payload),
            });
          }
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || 'Could not save gallery pages.');
          acknowledge([change]);
        }

        for (const change of listingChanges) {
          const response = await fetch('/api/listing-order', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(change.payload),
          });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || 'Could not save grid order.');
          acknowledge([change]);
        }

        for (const change of projectSettingsChanges) {
          const settingsPayload = { ...(change.payload as Record<string, unknown>) };
          const currentSlug = String(settingsPayload.slug || '').trim();
          const nextSlug = String(settingsPayload.newSlug || '').trim();
          if (nextSlug && nextSlug !== currentSlug) {
            const renameResponse = await fetch('/api/project-rename', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slug: currentSlug, newSlug: nextSlug }),
            });
            const renamePayload = await readApiJson(renameResponse);
            if (!renameResponse.ok) {
              throw new Error(String(renamePayload.error || 'Could not rename the project.'));
            }
            settingsPayload.slug = nextSlug;
            delete settingsPayload.newSlug;
            change.payload.slug = nextSlug;
            delete change.payload.newSlug;
          }
          const response = await fetch('/api/project-settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(settingsPayload),
          });
          const payload = await readApiJson(response);
          if (!response.ok) {
            throw new Error(String(payload.error || 'Could not save project settings.'));
          }
          acknowledge([change]);
        }

        for (const change of sectionNavChanges) {
          const payload = change.prepare?.() ?? change.payload;
          payload.outline = structuredClone(getDevSectionOutline());
          const documentIds = serverSectionIds.get(String(payload.document || ''));
          if (documentIds && payload.sectionIds && typeof payload.sectionIds === 'object') {
            for (const [index, rawId] of Object.entries(payload.sectionIds as Record<string, unknown>)) {
              if (typeof rawId !== 'string') continue;
              const serverId = documentIds.get(rawId);
              if (serverId) (payload.sectionIds as Record<string, unknown>)[index] = serverId;
            }
          }
          const response = await fetch('/api/content-nav', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const responsePayload = await readApiJson(response);
          if (!response.ok) throw new Error(String(responsePayload.error || 'Could not save the section outline.'));
          if (!Array.isArray(responsePayload.outline)) throw new Error('The saved outline could not be confirmed. Refresh before editing again.');
          setDevSectionOutline(normalizeOutline(responsePayload.outline));
          syncDevSectionOutlineSidebar();
          acknowledge([change]);
        }

        for (const change of styleTokenChanges) {
          const response = await fetch('/api/style-token', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(change.payload),
          });
          const payload = await readApiJson(response);
          if (!response.ok) throw new Error(String(payload.error || 'Could not save the colour token.'));
        }

        if (styleTokenChanges.length) {
          const response = await fetch('/api/style-token-commit', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              tokens: styleTokenChanges
                .map((change) => (change.payload as { token?: unknown } | undefined)?.token)
                .filter((token): token is string => typeof token === 'string' && token.length > 0),
            }),
          });
          const payload = await readApiJson(response);
          if (!response.ok) throw new Error(String(payload.error || 'Could not commit style changes.'));
          acknowledge(styleTokenChanges);
        }

        for (const change of detailsChanges) {
          await persistDetailsRows(change);
          acknowledge([change]);
        }

        for (const change of pendingChanges.filter((item) => item.kind === 'annotation')) {
          const targetExists = [...document.querySelectorAll<HTMLElement>('[data-site-annotation-section-id]')]
            .some((section) => section.dataset.siteAnnotationSectionId === change.payload.sectionId
              && section.dataset.siteAnnotationDocument === change.payload.document);
          if (!targetExists) {
            acknowledge([change]);
            continue;
          }
          const response = await fetch('/api/content-annotations', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(change.prepare?.() ?? change.payload),
          });
          const payload = await readApiJson(response);
          if (!response.ok) throw new Error(String(payload.error || 'Could not save the drawings.'));
          window.dispatchEvent(new CustomEvent('vcd:site-annotations-saved', {
            detail: { document: change.payload.document, sectionId: change.payload.sectionId },
          }));
          acknowledge([change]);
        }

        if (imageChanges.length > 0) {
          const response = await fetch('/api/content-batch', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              crops: imageChanges
                .filter((change) => change.kind === 'crop')
                .map((change) => change.payload),
              grids: imageChanges
                .filter((change) => change.kind === 'grid')
                .map((change) => change.payload),
              carousels: imageChanges
                .filter((change) => change.kind === 'carousel')
                .map((change) => change.payload),
              captions: imageChanges
                .filter((change) => change.kind === 'caption')
                .map((change) => change.payload),
              text: dirtyText.map((state) => withDevEditTarget({
                document: state.document,
                path: state.path,
                value: submittedText.get(state),
              }, state.element)),
              spacing: [
                ...dirtySpacing.map((state) => withDevEditTarget({
                  document: state.document,
                  path: state.writePath,
                  value: submittedSpacing.get(state),
                }, state.element)),
                ...dirtyIntroHeights.map((state) => withDevEditTarget({
                  document: state.document,
                  path: state.path,
                  value: submittedHeights.get(state),
                }, state.element)),
                ...imageChanges
                  .filter((change) => change.kind === 'layout-field')
                  .map((change) => change.payload),
              ],
            }),
          });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || 'Could not save changes.');
          acknowledge(imageChanges);
        } else {
          if (dirtyText.length) {
            const response = await fetch('/api/content-text', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                changes: dirtyText.map((state) => withDevEditTarget({
                  document: state.document,
                  path: state.path,
                  value: submittedText.get(state),
                }, state.element)),
              }),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Could not save the text.');
            dirtyText.forEach((state) => { state.savedValue = structuredClone(submittedText.get(state)!); });
          }

          const dirtyLayout = [
            ...dirtySpacing.map((state) => withDevEditTarget({
              document: state.document,
              path: state.writePath,
              value: submittedSpacing.get(state),
            }, state.element)),
            ...dirtyIntroHeights.map((state) => withDevEditTarget({
              document: state.document,
              path: state.path,
              value: submittedHeights.get(state),
            }, state.element)),
          ];
          if (dirtyLayout.length) {
            const response = await fetch('/api/content-spacing', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                changes: dirtyLayout,
              }),
            });
            const payload = await response.json();
            if (!response.ok) throw new Error(payload.error || 'Could not save the layout.');
          }
        }

        dirtyText.forEach((state) => {
          state.savedValue = structuredClone(submittedText.get(state)!);
        });
        dirtySpacing.forEach((state) => {
          state.savedValue = cloneSpacing(submittedSpacing.get(state) ?? state.currentValue);
          state.visualSavedValue = cloneSpacing(state.savedValue);
          syncSpacingControl(state);
        });
        dirtyIntroHeights.forEach((state) => syncIntroHeightDocument(
          state.document,
          state.currentValue,
          submittedHeights.get(state),
        ));
        for (const change of sectionOrderChanges) {
          const reorderedDocument = String(change.payload.document || '');
          change.payload.outline = structuredClone(getDevSectionOutline());
          let order = Array.isArray(change.payload.order)
            ? change.payload.order.map((value) => Number(value))
            : [];
          const identifiedRoots = getSectionRootsInDomOrder(getDropZone(reorderedDocument))
            .filter((root) => root.dataset.devContentId);
          if (identifiedRoots.length) {
            if (identifiedRoots.length !== order.length) throw new Error('A section identity is missing from the new order.');
            change.payload.orderIds = identifiedRoots.map((root) => root.dataset.devContentId);
            order = identifiedRoots.map((root) => sectionIndexFromRoot(root)!);
            change.payload.order = order;
          }
          const response = await fetch('/api/content-section-order', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(change.payload),
          });
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || 'Could not save section order.');
          const indexMap = buildIndexMapFromOrder(order);
          remapSectionPaths(indexMap, reorderedDocument);
          remapPathsInStates(indexMap, reorderedDocument);
          resetSectionOrderIds(getDropZone(reorderedDocument));
          spacingStates.forEach((state) => {
            if (state.document !== reorderedDocument) return;
            state.savedValue = cloneSpacing(submittedSpacing.get(state) ?? state.currentValue);
            state.visualSavedValue = cloneSpacing(state.savedValue);
            syncSpacingControl(state);
          });
          acknowledge([change]);
        }
        syncPageTopSpacingControls();

        acknowledge(pendingChanges);
        for (const entry of submittedMediaInserts) {
          const index = persistedMediaInserts.indexOf(entry);
          if (index >= 0) persistedMediaInserts.splice(index, 1);
        }
        if (styleTokenChanges.length) {
          styleEngineDirtyCount = Math.max(styleEngineDirtyCount, 1);
        }
        setStickyStatus('Saved.');
        window.dispatchEvent(new CustomEvent('vcd:edit-toast', { detail: { message: 'Saved', icon: 'success' } }));
        return manifest;
      } catch (error) {
        setStickyStatus(error instanceof Error ? error.message : 'Could not save changes.');
        return null;
      } finally {
        actionsBusy = false;
        document.body.inert = wasInert;
        window.dispatchEvent(new CustomEvent('vcd:dev-save-state', { detail: { saving: false } }));
        publishButton.disabled = false;
        updateActions();
      }
    };

    saveButton.addEventListener('click', () => {
      if (branchUpdateBusy) return;
      void (async () => {
        const manifest = await performSave();
        void refreshPublishState();
        if (manifest) void refreshStyleEngineState();
      })();
    }, { signal: editorSignal });

    document.addEventListener('keydown', (event) => {
      if (!document.documentElement.classList.contains('is-dev-mode')) return;
      if (!(event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyS')) return;
      event.preventDefault();
      if (event.shiftKey) {
        if (publishButton.hidden || publishButton.disabled || actionsBusy) return;
        publishButton.click();
        return;
      }
      if (saveButton.disabled || actionsBusy) return;
      saveButton.click();
    }, { signal: editorSignal });

    const refreshStyleEngineState = async () => {
      try {
        const response = await fetch('/api/commit-engine');
        if (!response.ok) throw new Error('unavailable');
        const state = await readApiJson(response) as { files?: string[]; dirty?: boolean; readOnly?: boolean };
        publishReadOnly = Boolean(state.readOnly) || remoteWritesBlocked();
        styleEngineDirtyCount = publishReadOnly
          ? 0
          : (Array.isArray(state.files) ? state.files.length : (state.dirty ? 1 : 0));
      } catch {
      }
      if (stickyStatus === 'Saved.') stickyStatus = '';
      updateActions();
    };

    commitStylesButton.addEventListener('click', () => {
      if (branchUpdateBusy || publishReadOnly) return;
      void (async () => {
        actionsBusy = true;
        commitStylesButton.disabled = true;
        saveButton.disabled = true;
        publishButton.disabled = true;
        revertButton.disabled = true;
        commitStylesButton.classList.add('is-dev-actions-busy');
        setStickyStatus('Publishing styles…');
        try {
          const response = await fetch('/api/commit-engine', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              message: 'styles: update colour tokens',
            }),
          });
          const payload = await readApiJson(response);
          if (!response.ok || !payload.ok) {
            throw new Error(String(payload.error || 'Could not publish styles.'));
          }
          if (payload.pushed === undefined) {
            styleEngineDirtyCount = 0;
            setStickyStatus(
              'Styles committed on this branch only. Restart the dev session to publish colour tokens to main.',
            );
            return;
          }
          styleEngineDirtyCount = 0;
          setStickyStatus(payload.pushed
            ? (payload.message ? `Published styles — ${payload.message}` : 'Styles published.')
            : `Committed locally, push failed: ${payload.error}`);
        } catch (error) {
          setStickyStatus(error instanceof Error ? error.message : 'Could not publish styles.');
        } finally {
          actionsBusy = false;
          void refreshStyleEngineState();
        }
      })();
    }, { signal: editorSignal });

    let renderingFiles: string[] = [];

    const refreshPublishState = async () => {
      const request = ++publishStatusRequest;
      try {
        const response = await fetch('/api/publish', { cache: 'no-store' });
        if (!response.ok) throw new Error('unavailable');
        const state = await response.json() as {
          branch?: string;
          canPublish?: boolean;
          onPublishBranch?: boolean;
          rendersContent?: boolean;
          renderingFiles?: string[];
          publishBranch?: string;
          files?: string[];
          details?: Record<string, string[]>;
          behind?: string[];
          readOnly?: boolean;
        };
        if (request !== publishStatusRequest || editorSignal.aborted) return;
        publishKnown = true;
        publishReadOnly = Boolean(state.readOnly) || remoteWritesBlocked();
        unpublishedFiles = Array.isArray(state.files) ? state.files : [];
        unpublishedDetails = state.details ?? {};
        const behind = Array.isArray(state.behind) ? state.behind : [];
        renderingFiles = Array.isArray(state.renderingFiles) ? state.renderingFiles : [];
        const branch = state.branch || 'detached HEAD';
        const target = state.publishBranch ?? 'main';
        const onTarget = state.onPublishBranch !== false;
        publishButton.hidden = publishReadOnly;
        if (!actionsBusy && !branchUpdateBusy) publishButton.disabled = false;
        branchLabel.hidden = false;
        branchLabel.textContent = branch;
        branchLabel.classList.toggle('is-dev-branch-off-target', !onTarget);
        const behindNote = behind.length
          ? `\n${behind.length} file${behind.length === 1 ? '' : 's'} newer on ${target} `
            + `(${behind.slice(0, 3).join(', ')}) — merge or rebase to pick ${behind.length === 1 ? 'it' : 'them'} up.`
          : '';
        branchLabel.title = publishReadOnly
          ? branch
          : ((onTarget
            ? `On ${branch} — content publishes from here`
            : `On ${branch} — content publishes to ${target} without switching`) + behindNote);

        warnLabel.hidden = publishReadOnly || !state.rendersContent;
        publishButton.classList.toggle('is-dev-publish-warn', Boolean(state.rendersContent));
        if (state.rendersContent) {
          const summary = renderingFiles.slice(0, 3).join(', ')
            + (renderingFiles.length > 3 ? `, +${renderingFiles.length - 3} more` : '');
          const warning = `This branch changes how content renders (${summary}). `
            + `If this edit uses those changes, ${target} cannot render it yet.`;
          warnLabel.title = warning;
          publishButton.title = `${warning} Publish will ask you to confirm.`;
        } else {
          publishButton.title = onTarget
            ? `Save, commit, and push to ${target}`
            : `Save, commit, and push to ${target} — ${branch} stays as it is`;
        }
      } catch {
        if (request !== publishStatusRequest || editorSignal.aborted) return;
        if (!publishKnown) {
          renderingFiles = [];
          publishButton.hidden = true;
          branchLabel.hidden = true;
          warnLabel.hidden = true;
        }
      }
      if (stickyStatus === 'Saved.') stickyStatus = '';
      updateActions();
    };

    publishButton.addEventListener('click', () => {
      if (publishReadOnly) return;
      if (branchUpdateBusy) return;
      void (async () => {
        const hadUnsavedEdits = hasPendingEdits();
        const manifest = await performSave();
        if (hadUnsavedEdits && !manifest) {
          void refreshPublishState();
          return;
        }
        if (!manifest && unpublishedFiles.length === 0) return;

        saveButton.disabled = true;
        publishButton.disabled = true;
        revertButton.disabled = true;
        actionsBusy = true;
        saveButton.classList.add('is-dev-actions-busy');
        publishButton.classList.add('is-dev-actions-busy');
        revertButton.classList.add('is-dev-actions-busy');
        setStickyStatus('Publishing…');
        actions.hidden = false;

        const post = async (force: boolean) => {
          const response = await fetch('/api/publish', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ manifest, force }),
          });
          return await response.json();
        };

        try {
          let payload = await post(false);

          if (payload.needsOverride) {
            const files: string[] = Array.isArray(payload.renderingFiles) ? payload.renderingFiles : renderingFiles;
            const confirmed = window.confirm(
              `This branch changes how content renders:\n\n${files.join('\n')}\n\n`
              + 'If this edit does not use those changes, it is safe to publish. Publish anyway?',
            );
            if (!confirmed) {
              setStickyStatus('Publish cancelled.');
              return;
            }
            payload = await post(true);
          }

          if (!payload.ok) {
            throw new Error(payload.error || 'Could not publish.');
          }
          if (payload.pushed) window.dispatchEvent(new CustomEvent('vcd:edit-toast', { detail: { message: 'Published', icon: 'publish' } }));
          setStickyStatus(payload.pushed
            ? `Published — ${payload.message}`
            : `Committed locally, push failed: ${payload.error}`);
          actions.hidden = false;
        } catch (error) {
          setStickyStatus(error instanceof Error ? error.message : 'Could not publish.');
          actions.hidden = false;
        } finally {
          actionsBusy = false;
          void refreshPublishState();
        }
      })();
    }, { signal: editorSignal });

    void refreshPublishState();
    window.addEventListener('vcd:dev-tab-stale', ((event: CustomEvent) => {
      event.detail.recover = async () => {
        if (actionsBusy || pageHistory.busy || branchUpdateBusy) return;
        const draft = { dirty: false };
        window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: draft }));
        if (hasPendingEdits() || draft.dirty) return;
        sessionStorage.setItem(SCROLL_RESTORE_KEY, String(window.scrollY));
        window.location.reload();
      };
    }) as EventListener, { signal: editorSignal });

    void refreshStyleEngineState();
    void refreshBranchUpdateState();
    branchUpdatePollTimer = setInterval(() => {
      void refreshBranchUpdateState();
    }, 15_000);

    window.addEventListener('vcd:dev-content-written', () => {
      void refreshPublishState();
    }, { signal: editorSignal });

    window.addEventListener('vcd:dev-mode-change', (event) => {
      const active = Boolean((event as CustomEvent<{ active: boolean }>).detail?.active);
      setEditingEnabled(active && isDevContentEditing());
      if (active) {
        void refreshPublishState();
        void refreshStyleEngineState();
        void refreshBranchUpdateState();
      }
    }, { signal: editorSignal });
    window.addEventListener('vcd:section-nav-editor-change', () => {
      setEditingEnabled(isDevContentEditing());
    }, { signal: editorSignal });
    pageScope.listen(document, 'astro:before-preparation', (event) => {
      const draft = { dirty: false };
      window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: draft }));
      const hasContentEdits = actionsBusy || pageHistory.busy || draft.dirty
        || unsavedChangeCount() > persistedMediaInserts.length;
      if (hasContentEdits) event.preventDefault();
    });

    window.addEventListener('beforeunload', (event) => {
      const draft = { dirty: false };
      window.dispatchEvent(new CustomEvent('vcd:dev-has-draft', { detail: draft }));
      const hasContentEdits = actionsBusy || pageHistory.busy || draft.dirty
        || unsavedChangeCount() > persistedMediaInserts.length;
      if (!hasContentEdits) return;
      event.preventDefault();
      event.returnValue = '';
    }, { signal: editorSignal });

    setEditingEnabled(isDevContentEditing());
  };

  initDevTextEditor();
  return () => {
    pageScope.destroy();
    editorAbortController?.abort();
    editorAbortController = null;
    if (branchUpdatePollTimer) clearInterval(branchUpdatePollTimer);
    branchUpdatePollTimer = null;
    disposeDevSectionOutlineSync();
    pageHistory.clear();
    delete document.documentElement.dataset.devTextEditorInit;
  };
});

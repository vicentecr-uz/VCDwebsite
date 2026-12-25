import { frontmostOpenPanel } from '../lib/devPanelStack';
import { createPageScope } from '../lib/pageLifecycle';
import { getLastPointerPosition } from '../lib/lastPointer';

export const mountDevLogIssue = () => {
  const scope = createPageScope();
  const pageFetch: typeof fetch = (input, options) => fetch(input, { ...options, signal: scope.signal });


  type Attachment = { filename: string; data: string; mimeType: string };

  const initDevLogIssue = () => {
    const root = document.querySelector<HTMLElement>('[data-dev-log-issue]');
    const panel = root?.closest<HTMLElement>('[data-dev-overlay]');
    const outline = document.querySelector<HTMLElement>('[data-log-pick-outline]');
    if (!root || !panel || !outline) return;

    const titleInput = root.querySelector<HTMLInputElement>('[data-log-title]');
    const bodyInput = root.querySelector<HTMLTextAreaElement>('[data-log-body]');
    const drop = root.querySelector<HTMLElement>('[data-log-drop]');
    const dropLabel = root.querySelector<HTMLElement>('[data-log-drop-label]');
    const filesList = root.querySelector<HTMLElement>('[data-log-files]');
    const fileInput = root.querySelector<HTMLInputElement>('[data-log-file-input]');
    const labelSelect = root.querySelector<HTMLSelectElement>('[data-log-label]');
    const pageLabelSelect = root.querySelector<HTMLSelectElement>('[data-log-page-label]');
    const milestoneSelect = root.querySelector<HTMLSelectElement>('[data-log-milestone]');
    const pickButton = root.querySelector<HTMLButtonElement>('[data-log-pick]');
    const clearPickButton = root.querySelector<HTMLButtonElement>('[data-log-clear]');
    const pickedNote = root.querySelector<HTMLElement>('[data-log-picked]');
    const cancelButton = root.querySelector<HTMLButtonElement>('[data-log-cancel]');
    const submitButton = root.querySelector<HTMLButtonElement>('[data-log-submit]');
    const veil = root.querySelector<HTMLElement>('[data-log-veil]');
    const veilCard = root.querySelector<HTMLElement>('[data-log-veil-card]');
    const veilMessage = root.querySelector<HTMLElement>('[data-log-veil-message]');
    const veilActions = root.querySelector<HTMLElement>('[data-log-veil-actions]');
    const veilNo = root.querySelector<HTMLButtonElement>('[data-log-veil-no]');
    const veilYes = root.querySelector<HTMLButtonElement>('[data-log-veil-yes]');

    if (
      !titleInput || !bodyInput || !drop || !dropLabel || !filesList || !fileInput
      || !labelSelect || !pageLabelSelect || !milestoneSelect || !pickButton || !clearPickButton || !pickedNote
      || !cancelButton || !submitButton || !veil || !veilCard || !veilMessage
      || !veilActions || !veilNo || !veilYes
    ) return;

    let attachments: Attachment[] = [];
    let pickMode = false;
    let pickedContext = '';
    let metaBranch = '';
    let veilMode: 'idle' | 'cancel' | 'logging' | 'done' = 'idle';
    let cancelConfirmSource: 'escape' | 'button' | null = null;
    let pageLabelTouched = false;
    let pageLabelOptions: string[] = [];

    const isDirty = () => Boolean(
      titleInput.value.trim()
      || bodyInput.value.trim()
      || attachments.length
      || pickedContext
      || labelSelect.value
      || pageLabelSelect.value
      || milestoneSelect.value,
    );

    const setPickedContext = (value: string, note: string) => {
      pickedContext = value;
      const hasPick = Boolean(value) || Boolean(note);
      pickedNote.hidden = !hasPick;
      pickedNote.textContent = note;
      clearPickButton.hidden = !value;
    };

    const clearPickedElement = () => {
      setPickedContext('', '');
    };

    const resetForm = () => {
      titleInput.value = '';
      bodyInput.value = '';
      attachments = [];
      labelSelect.value = '';
      pageLabelSelect.value = '';
      pageLabelTouched = false;
      milestoneSelect.value = '';
      renderFiles();
      clearPickedElement();
      hideVeil();
      stopPickMode();
    };

    const sitePageLabel = (page: string | undefined) => (
      page === 'home' ? 'home page' : page === 'case-study' || page === 'writeup' ? 'project pages' : ''
    );

    const inferPageLabelFromDocument = () => {
      const page = sitePageLabel(document.querySelector<HTMLElement>('[data-site-page]')?.dataset.sitePage);
      if (page) return page;
      if (document.querySelector('[data-dev-project-drop-zone]')) return 'project pages';
      const path = window.location.pathname.replace(/\/$/, '') || '/';
      return path === '/' ? 'home page' : '';
    };

    const inferPageLabelFromElement = (target: Element) => {
      const page = sitePageLabel(target.closest<HTMLElement>('[data-site-page]')?.dataset.sitePage);
      if (page) return page;
      if (target.closest(
        '[data-dev-project-drop-zone], [data-dev-document], '
        + '[data-dev-text-document], [data-dev-section-deletable], [data-section-nav-root]',
      )) {
        return 'project pages';
      }
      return inferPageLabelFromDocument();
    };

    const applyPageLabel = (name: string, { force = false } = {}) => {
      if (!name || !pageLabelOptions.includes(name)) return;
      if (!force && pageLabelTouched) return;
      pageLabelSelect.value = name;
    };

    const autoFillPageLabel = (target?: Element) => {
      const inferred = target
        ? inferPageLabelFromElement(target)
        : inferPageLabelFromDocument();
      applyPageLabel(inferred, { force: Boolean(target) });
    };

    const openPanel = () => {
      panel.hidden = false;
      const { x, y } = getLastPointerPosition();
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-open-at', {
        detail: { panel, clientX: x, clientY: y },
      }));
      void loadMeta().then(() => autoFillPageLabel());
      scope.frame(() => titleInput.focus());
    };

    const closePanel = () => {
      stopPickMode();
      hideVeil();
      panel.hidden = true;
      resetForm();
    };

    let veilMotionTimer = 0;
    let veilMotionGeneration = 0;

    const prefersReducedMotion = () =>
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const clearVeilMotion = () => {
      if (veilMotionTimer) {
        window.clearTimeout(veilMotionTimer);
        veilMotionTimer = 0;
      }
    };

    const showVeil = () => {
      clearVeilMotion();
      veilMotionGeneration += 1;
      veil.hidden = false;
      veil.classList.remove('is-dev-log-veil-open');
      void veil.offsetWidth;
      if (prefersReducedMotion()) {
        veil.classList.add('is-dev-log-veil-open');
        return;
      }
      scope.frame(() => {
        scope.frame(() => {
          veil.classList.add('is-dev-log-veil-open');
        });
      });
    };

    const hideVeil = () => {
      clearVeilMotion();
      const generation = ++veilMotionGeneration;
      veilActions.hidden = true;
      veilMode = 'idle';
      cancelConfirmSource = null;
      veil.classList.remove('is-dev-log-veil-open');

      const finish = () => {
        if (generation !== veilMotionGeneration) return;
        veil.hidden = true;
      };

      if (prefersReducedMotion() || veil.hidden) {
        finish();
        return;
      }
      veilMotionTimer = scope.timeout(finish, 200);
    };

    const showCancelConfirm = (source: 'escape' | 'button') => {
      cancelConfirmSource = source;
      veilMode = 'cancel';
      veilMessage.textContent = 'Are you sure you want to cancel?';
      veilActions.hidden = false;
      showVeil();
    };

    const requestCancel = (source: 'escape' | 'button') => {
      if (!isDirty()) {
        closePanel();
        return;
      }
      showCancelConfirm(source);
    };

    const showLoggingVeil = (message: string) => {
      veilMode = 'logging';
      veilMessage.textContent = message;
      veilActions.hidden = true;
      showVeil();
    };

    const fileToAttachment = (file: File) => new Promise<Attachment>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        const data = comma >= 0 ? result.slice(comma + 1) : result;
        resolve({
          filename: file.name,
          data,
          mimeType: file.type || 'application/octet-stream',
        });
      };
      reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
      reader.readAsDataURL(file);
    });

    const DEFAULT_DROP_HINT = dropLabel.textContent || '';

    const renderFiles = () => {
      filesList.replaceChildren();
      if (!attachments.length) {
        filesList.hidden = true;
        dropLabel.textContent = DEFAULT_DROP_HINT;
        dropLabel.hidden = false;
        return;
      }
      dropLabel.hidden = true;
      filesList.hidden = false;
      attachments.forEach((file, index) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = file.filename;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove';
        scope.listen(remove, 'click', (event) => {
          event.stopPropagation();
          attachments.splice(index, 1);
          renderFiles();
        });
        li.append(name, remove);
        filesList.append(li);
      });
    };

    const addFiles = async (list: FileList | File[]) => {
      const incoming = [...list].filter((file) => (
        file.type.startsWith('image/') || file.type.startsWith('video/')
      ));
      if (!incoming.length) return;
      const next = await Promise.all(incoming.map(fileToAttachment));
      attachments.push(...next);
      renderFiles();
    };

    const loadMeta = async () => {
      try {
        const response = await pageFetch('/api/dev-issue');
        const payload = await response.json();
      scope.signal.throwIfAborted();
        if (!response.ok) throw new Error(payload.error || 'Could not load labels.');
        metaBranch = String(payload.branch || '');
        labelSelect.replaceChildren(new Option('Select…', ''));
        for (const name of payload.labels || []) {
          labelSelect.append(new Option(String(name), String(name)));
        }
        pageLabelOptions = (payload.pageLabels || []).map(String);
        pageLabelSelect.replaceChildren(new Option('Select…', ''));
        for (const name of pageLabelOptions) {
          pageLabelSelect.append(new Option(name, name));
        }
        milestoneSelect.replaceChildren(new Option('Select…', ''));
        for (const milestone of payload.milestones || []) {
          milestoneSelect.append(
            new Option(String(milestone.title), String(milestone.title)),
          );
        }
      } catch (error) {
      if (scope.signal.aborted) return;
        dropLabel.textContent = error instanceof Error
          ? error.message
          : 'Could not reach the issue API.';
      }
    };

    const describeElement = (target: Element | null) => {
      if (!(target instanceof Element)) return null;
      const section = target.closest<HTMLElement>('[data-dev-section-deletable]');
      const type = section?.dataset.devSectionDeletable
        || target.closest<HTMLElement>('[data-dev-grid-target]')?.dataset.devGridTarget
        || target.closest<HTMLElement>('[data-dev-carousel-target]')?.dataset.devCarouselTarget
        || target.closest<HTMLElement>('[data-dev-image-target]')?.dataset.devImageTarget
        || 'element';

      const spacingHost = target.closest<HTMLElement>('[data-dev-spacing-document][data-dev-spacing-path]');
      const docHost = target.closest<HTMLElement>('[data-dev-document], [data-dev-text-document], [data-dev-spacing-document]');
      const documentKey = spacingHost?.dataset.devSpacingDocument
        || docHost?.dataset.devDocument
        || docHost?.dataset.devTextDocument
        || docHost?.dataset.devSpacingDocument
        || '';

      let pathLabel = '';
      const tryPath = (raw: string | undefined) => {
        if (!raw) return;
        try {
          const parts = JSON.parse(raw) as Array<string | number>;
          if (!Array.isArray(parts) || !parts.length) return;
          if (parts[0] === 'sections' && typeof parts[1] === 'number') {
            pathLabel = `sections[${parts[1]}]`;
            return;
          }
          pathLabel = parts.map(String).join('.');
        } catch {
        }
      };

      tryPath(spacingHost?.dataset.devSpacingPath);
      if (!pathLabel) {
        const pathHost = target.closest<HTMLElement>(
          '[data-dev-image-path], [data-dev-grid-path], [data-dev-carousel-path], [data-dev-text-path]',
        );
        tryPath(
          pathHost?.dataset.devImagePath
          || pathHost?.dataset.devGridPath
          || pathHost?.dataset.devCarouselPath
          || pathHost?.dataset.devTextPath,
        );
      }

      if (!documentKey && !pathLabel) return null;
      const file = documentKey
        ? `src/content/projects/${documentKey}.json`
        : 'unknown document';
      return `${pathLabel || '—'} — ${type} — ${file}`;
    };

    const stopPickMode = () => {
      if (!pickMode) return;
      pickMode = false;
      pickButton.classList.remove('is-active');
      pickButton.textContent = 'Pick element on page';
      outline.hidden = true;
      document.documentElement.classList.remove('is-dev-log-picking');
    };

    const startPickMode = () => {
      pickMode = true;
      pickButton.classList.add('is-active');
      pickButton.textContent = 'Click an element… (Esc to cancel)';
      document.documentElement.classList.add('is-dev-log-picking');
      panel.hidden = true;
    };

    const placeOutline = (el: Element) => {
      const rect = el.getBoundingClientRect();
      outline.hidden = false;
      outline.style.top = `${rect.top}px`;
      outline.style.left = `${rect.left}px`;
      outline.style.width = `${rect.width}px`;
      outline.style.height = `${rect.height}px`;
    };

    const buildContextBlock = () => {
      const lines = [
        '',
        '---',
        `Page: ${window.location.href}`,
        `Branch: ${metaBranch || '(unknown)'}`,
        `Viewport: ${window.innerWidth}×${window.innerHeight}`,
      ];
      if (pickedContext) lines.push(`Element: ${pickedContext}`);
      return lines.join('\n');
    };

    const focusSelectTrigger = (select: HTMLSelectElement) => {
      const field = select.closest<HTMLElement>('.dev-field');
      const trigger = field?.querySelector<HTMLElement>('[data-editor-select-trigger]');
      if (!field || !trigger) return;
      field.setAttribute('data-log-validation-focus', '');
      scope.listen(trigger, 'blur', () => {
        field.removeAttribute('data-log-validation-focus');
      }, { once: true });
      trigger.focus();
    };

    const submitIssue = async () => {
      const title = titleInput.value.trim();
      const description = bodyInput.value.trim();
      const label = labelSelect.value;
      const pageLabel = pageLabelSelect.value;
      const milestone = milestoneSelect.value;

      if (!title) {
        titleInput.focus();
        return;
      }
      if (!description) {
        bodyInput.focus();
        return;
      }
      if (!label) {
        focusSelectTrigger(labelSelect);
        return;
      }
      if (!milestone) {
        focusSelectTrigger(milestoneSelect);
        return;
      }

      showLoggingVeil('Logging issue…');
      submitButton.disabled = true;
      cancelButton.disabled = true;

      try {
        const response = await pageFetch('/api/dev-issue', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            title,
            body: `${description}${buildContextBlock()}`,
            label,
            pageLabel: pageLabel || undefined,
            milestone,
            attachments,
          }),
        });
        const payload = await response.json();
      scope.signal.throwIfAborted();
        if (!response.ok) throw new Error(payload.error || 'Could not create the issue.');

        const number = payload.number ? `#${payload.number}` : 'created';
        veilMode = 'done';
        veilMessage.textContent = `Logged ${number}`;
        if (payload.url) {
          const link = document.createElement('a');
          link.href = payload.url;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = payload.url;
          veilMessage.append(document.createElement('br'), link);
        }
        scope.timeout(() => {
          if (veilMode === 'done') resetForm();
        }, 2500);
      } catch (error) {
      if (scope.signal.aborted) return;
        hideVeil();
        veilMode = 'idle';
        dropLabel.hidden = false;
        dropLabel.textContent = error instanceof Error
          ? error.message
          : 'Could not create the issue.';
      } finally {
        submitButton.disabled = false;
        cancelButton.disabled = false;
      }
    };

    scope.listen(drop, 'click', () => drop.focus());
    scope.listen(drop, 'dblclick', () => fileInput.click());
    scope.listen(drop, 'keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        fileInput.click();
      }
    });
    scope.listen(drop, 'paste', (event) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      const files = [...items]
        .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
        .filter((file) => file !== null);
      if (files.length) {
        event.preventDefault();
        void addFiles(files);
      }
    });
    scope.listen(fileInput, 'change', () => {
      if (fileInput.files?.length) void addFiles(fileInput.files);
      fileInput.value = '';
    });
    scope.listen(drop, 'dragover', (event) => {
      event.preventDefault();
      drop.classList.add('is-dragover');
    });
    scope.listen(drop, 'dragleave', () => drop.classList.remove('is-dragover'));
    scope.listen(drop, 'drop', (event) => {
      event.preventDefault();
      drop.classList.remove('is-dragover');
      if (event.dataTransfer?.files?.length) void addFiles(event.dataTransfer.files);
    });

    scope.listen(pageLabelSelect, 'change', () => {
      pageLabelTouched = true;
    });

    scope.listen(pickButton, 'click', () => {
      if (pickMode) stopPickMode();
      else startPickMode();
    });

    scope.listen(clearPickButton, 'click', () => {
      clearPickedElement();
    });

    scope.listen(document, 'pointermove', (event) => {
      if (!pickMode) return;
      const el = document.elementFromPoint(event.clientX, event.clientY);
      if (!el || el === outline || panel.contains(el)) {
        outline.hidden = true;
        return;
      }
      const host = el.closest<HTMLElement>(
        '[data-dev-section-deletable], [data-dev-grid-target], [data-dev-carousel-target], [data-dev-image-target], [data-dev-spacing-document], section, [id]',
      ) || el;
      placeOutline(host);
    }, true);

    scope.listen(document, 'click', (event) => {
      if (!pickMode) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const el = event.target;
      if (!(el instanceof Element)) return;
      const description = describeElement(el);
      stopPickMode();
      panel.hidden = false;
      autoFillPageLabel(el);
      if (description) {
        setPickedContext(description, description);
      } else {
        setPickedContext(
          '',
          'No mapped section under that click — page/branch context will still be attached.',
        );
      }
    }, true);

    scope.listen(cancelButton, 'click', (event) => {
      if (event.altKey) {
        closePanel();
        return;
      }
      requestCancel('button');
    });

    scope.listen(veilNo, 'click', () => hideVeil());
    scope.listen(veilYes, 'click', () => closePanel());
    scope.listen(submitButton, 'click', () => void submitIssue());

    scope.listen(veil, 'click', (event) => {
      if (veilMode !== 'done') return;
      const target = event.target;
      if (target instanceof Element && target.closest('a')) return;
      resetForm();
    });

    scope.listen(document, 'keydown', (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyI') {
        event.preventDefault();
        if (panel.hidden) openPanel();
        else if (veilMode === 'cancel') hideVeil();
        else titleInput.focus();
        return;
      }

      if (event.key !== 'Escape') return;

      if (event.target instanceof Element) {
        if (event.target.closest('.dev-select__trigger')?.getAttribute('aria-expanded') === 'true') return;
        if (event.target.closest('[data-editor-select-popup]')) return;
      }

      if (pickMode) {
        event.preventDefault();
        event.stopImmediatePropagation();
        stopPickMode();
        panel.hidden = false;
        return;
      }

      if (panel.hidden) return;
      const frontmost = frontmostOpenPanel();
      if (frontmost !== panel) return;

      if (veilMode === 'cancel') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (cancelConfirmSource === 'escape') closePanel();
        else hideVeil();
        return;
      }

      if (veilMode === 'logging') {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      if (veilMode === 'done') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closePanel();
        return;
      }

      if (titleInput.ownerDocument.activeElement === titleInput || bodyInput.ownerDocument.activeElement === bodyInput) return;

      event.preventDefault();
      event.stopImmediatePropagation();
      requestCancel('escape');
    }, true);
    scope.add(stopPickMode);
  };

  initDevLogIssue();
  return () => scope.destroy();
};

import { bindEditorChipMediaInk } from './bindEditorChipMediaInk';

import { devPanels, frontmostOpenPanel } from '../lib/devPanelStack';
import { createPageScope, onPageLoad, pageSetupPending } from '../lib/pageLifecycle';
import { authoringLease } from '../lib/devAuthoringLease';
import { bindTouchSelection, clearTouchSelection } from '../lib/devTouchSelection';
import { pageHistory } from '../lib/devHistory';

export const mountDevModeController = () => {
  let scriptsRan = document.readyState === 'complete';

  return onPageLoad(() => {
    const pageScope = createPageScope();
    const initDevModeController = () => {
      const SECTION_EDITOR_CLASS = 'show-section-nav-editor';
      const CHROME_FADE_MS = 280;

      const html = document.documentElement;
      html.classList.toggle('is-remote-editor', window.location.hostname === 'edit.vicentecr.uz');
      const lease = authoringLease();
      const sendAuthoring = (active: boolean, beacon = false) => {
        const body = JSON.stringify({ id: lease.id, active });
        if (!active && beacon) {
          navigator.sendBeacon('/api/dev-session-state', new Blob([body], { type: 'application/json' }));
        } else {
          void fetch('/api/dev-session-state', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
        }
      };
      const stopHeartbeat = () => {
        if (lease.timer === null) return;
        clearInterval(lease.timer);
        lease.timer = null;
      };
      const startHeartbeat = () => {
        if (lease.active && lease.timer === null) {
          lease.timer = setInterval(() => {
            sendAuthoring(true);
          }, 15000);
        }
      };
      const reportAuthoring = (active: boolean, beacon = false) => {
        lease.active = active;
        sendAuthoring(active, beacon);
        if (active) startHeartbeat();
        else stopHeartbeat();
      };
      pageScope.listen(window, 'pagehide', () => {
        sendAuthoring(false, true);
        stopHeartbeat();
      });
      pageScope.listen(window, 'pageshow', () => {
        if (!lease.active) return;
        sendAuthoring(true);
        startHeartbeat();
      });
      let devMode = lease.active;
      let enterEndTimer: number | null = null;
      let exitTimer: number | null = null;
      let teardownEditorChips: (() => void) | undefined;

      const mountEditorChips = () => {
        teardownEditorChips?.();
        teardownEditorChips = bindEditorChipMediaInk();
      };

      const cleanupEditorChips = () => {
        teardownEditorChips?.();
        teardownEditorChips = undefined;
      };

      mountEditorChips();

      const editTriggers = () =>
        [...document.querySelectorAll<HTMLButtonElement>('[data-dev-edit-trigger]')];
      const modeOnlyControls = () =>
        [...document.querySelectorAll<HTMLElement>('[data-dev-mode-only]')];

      const isSectionEditor = () =>
        html.classList.contains(SECTION_EDITOR_CLASS);

      const hasSectionNav = () =>
        Boolean(document.querySelector('[data-section-nav-root]'));

      let launcher: HTMLElement | null = null;

      const moreButton = () => document.querySelector<HTMLButtonElement>('[data-dev-more]');

      const removeLauncher = () => {
        launcher?.remove();
        launcher = null;
        moreButton()?.setAttribute('aria-expanded', 'false');
      };

      const shortcut = (init: KeyboardEventInit) =>
        document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));

      const editCommands = () => {
        const hasGrid = Boolean(document.querySelector('[data-dev-project-grid], [data-home-list]'));
        return [
          { label: 'Undo', enabled: pageHistory.canUndo, run: () => shortcut({ key: 'z', code: 'KeyZ', metaKey: true }) },
          { label: 'Redo', enabled: pageHistory.canRedo, run: () => shortcut({ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true }) },
          { label: 'Assets', run: () => shortcut({ code: 'KeyA', altKey: true }) },
          ...(hasGrid ? [
            { label: 'Pages', run: () => shortcut({ code: 'KeyP', altKey: true }) },
            { label: 'New page', run: () => shortcut({ code: 'KeyN', altKey: true }) },
          ] : []),
          ...(document.querySelector('[data-site-annotation-document]') ? [{ label: 'Draw', run: () => shortcut({ code: 'KeyD', altKey: true }) }] : []),
          ...(hasSectionNav() ? [{ label: 'Sections', run: () => window.dispatchEvent(new CustomEvent('vcd:section-nav-editor-request', { detail: { active: true } })) }] : []),
          { label: 'Log issue', run: () => shortcut({ code: 'KeyI', altKey: true }) },
          { label: 'Exit Edit', run: () => window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: false } })) },
        ] as Array<{ label: string; enabled?: boolean; run: () => void }>;
      };
      const COMMAND_PANELS = new Set(['asset-manager', 'gallery-pages', 'section-nav', 'log-issue', 'new-project']);

      const openLauncherPanel = (panel: HTMLElement) => {
        removeLauncher();
        if (panel.dataset.devPanelKey === 'section-nav') {
          setSectionEditor(true);
          return;
        }
        if (panel.dataset.devPanelKey === 'asset-manager') {
          window.dispatchEvent(new CustomEvent('vcd:dev-asset-manager-open', {
            detail: { mode: 'browse', documentKey: panel.dataset.documentKey || '' },
          }));
          return;
        }
        panel.hidden = false;
        window.dispatchEvent(new CustomEvent('vcd:dev-edit-open', {
          detail: { panel },
        }));
      };

      const panelTitle = (panel: HTMLElement) =>
        panel.querySelector('.dev-overlay__title')?.textContent?.trim() || panel.dataset.devPanelKey || '';

      const toggleLauncher = (withCommands = false) => {
        if (launcher) {
          removeLauncher();
          return;
        }
        const panels = devPanels().filter((panel) => !withCommands || !COMMAND_PANELS.has(panel.dataset.devPanelKey ?? ''));
        if (!panels.length && !withCommands) return;

        const menu = document.createElement('div');
        menu.className = 'dev-launcher dev-menu';
        menu.popover = 'manual';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', withCommands ? 'More' : 'Panels');
        const more = withCommands ? moreButton()?.closest<HTMLElement>('[data-dev-more-actions]') : null;
        if (more) menu.style.setProperty('--dev-more-height', `${more.offsetHeight}px`);

        const field = document.createElement('div');
        field.className = 'dev-field dev-field--no-label';
        const value = document.createElement('div');
        value.className = 'dev-field__value';
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'dev-field__input';
        search.placeholder = withCommands ? 'Search' : 'Panel';
        search.setAttribute('aria-label', search.placeholder);
        search.autocomplete = 'off';
        search.spellcheck = false;
        value.append(search);
        field.append(value);
        menu.append(field);

        const menuItem = (label: string, run: () => void, enabled = true) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'dev-btn dev-btn--ghost dev-btn--align-start dev-btn--fill dev-menu__item';
          item.setAttribute('role', 'menuitem');
          item.textContent = label;
          item.disabled = !enabled;
          pageScope.listen(item, 'click', run);
          menu.append(item);
          return item;
        };
        const commandItems = withCommands
          ? editCommands().map(({ label, enabled, run }) => menuItem(label, () => { removeLauncher(); run(); }, enabled ?? true))
          : [];
        if (commandItems.length && panels.length) {
          const separator = document.createElement('span');
          separator.className = 'dev-hairline';
          separator.setAttribute('role', 'presentation');
          menu.append(separator);
        }
        const items = [...commandItems, ...panels.map((panel) => menuItem(panelTitle(panel), () => openLauncherPanel(panel)))];

        const shown = () => items.filter((item) => !item.hidden && !item.disabled);
        pageScope.listen(search, 'input', () => {
          const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
          items.forEach((item) => {
            const text = item.textContent!.toLowerCase();
            item.hidden = !words.every((word) => text.includes(word));
          });
        });
        pageScope.listen(search, 'keydown', (event: KeyboardEvent) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            shown()[0]?.click();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            shown()[0]?.focus();
          }
        });

        pageScope.listen(menu, 'keydown', (event: KeyboardEvent) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          if (event.target === search) return;
          event.preventDefault();
          const enabled = shown();
          if (!enabled.length) return;
          const current = enabled.indexOf(document.activeElement as HTMLButtonElement);
          if (current === 0 && event.key === 'ArrowUp') {
            search.focus();
            return;
          }
          const next = event.key === 'ArrowDown'
            ? (current + 1) % enabled.length
            : (current - 1 + enabled.length) % enabled.length;
          enabled[next].focus();
        });

        document.body.appendChild(menu);
        menu.showPopover();
        launcher = menu;
        moreButton()?.setAttribute('aria-expanded', 'true');
        if (!withCommands) search.focus();
      };

      const chromeFadeMs = () => CHROME_FADE_MS;

      const clearChromeTransitionClasses = () => {
        html.classList.remove(
          'is-dev-mode-entering',
          'is-dev-mode-exiting',
        );
      };

      const clearChromeTimers = () => {
        if (enterEndTimer) clearTimeout(enterEndTimer);
        enterEndTimer = null;
        if (exitTimer) clearTimeout(exitTimer);
        exitTimer = null;
      };

      const abortChromeTransition = () => {
        clearChromeTimers();
        clearChromeTransitionClasses();
      };

      const setSectionEditor = (active: boolean) => {
        const next = Boolean(active) && devMode;
        const was = isSectionEditor();
        html.classList.toggle(SECTION_EDITOR_CLASS, next);
        if (was === next) return;
        if (next) {
          removeLauncher();
          devPanels().filter((panel) => panel.dataset.devPanelKey !== 'section-nav' && !panel.hasAttribute('data-dev-panel-outside-edit')).forEach((panel) => {
            if (panel.hidden) return;
            panel.hidden = true;
            window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', { detail: { panel } }));
          });
          clearTouchSelection();
        }
        syncEditTriggers();
        window.dispatchEvent(new CustomEvent('vcd:section-nav-editor-change', {
          detail: { active: next },
        }));
      };

      const requestDevModeExit = () => {
        const beforeExit = new CustomEvent('vcd:dev-mode-before-exit', { cancelable: true });
        window.dispatchEvent(beforeExit);
        return !beforeExit.defaultPrevented;
      };

      const syncTunerOpenClass = () => {
        const open = devPanels().some((panel) => !panel.hidden);
        html.classList.toggle('is-dev-tuner-open', open);
      };

      const syncEditTriggers = () => {
        const ready = devMode && !isSectionEditor() && scriptsRan && !pageSetupPending();
        editTriggers().forEach((trigger) => { trigger.disabled = !ready; });
      };

      const syncDevModeControls = (active: boolean) => {
        syncEditTriggers();
        modeOnlyControls().forEach((control) => {
          control.hidden = !active;
        });

        if (!active) {
          setSectionEditor(false);
          devPanels().filter((panel) => !panel.hasAttribute('data-dev-panel-outside-edit')).forEach((panel) => {
            panel.hidden = true;
          });
          clearTouchSelection();
        }
        syncTunerOpenClass();
      };

      const emitDevModeChange = (active: boolean) => {
        reportAuthoring(active);
        window.dispatchEvent(new CustomEvent('vcd:dev-mode-change', {
          detail: { active },
        }));
      };

      const setDevModeImmediate = (active: boolean) => {
        abortChromeTransition();
        devMode = active;
        html.classList.toggle('is-dev-mode', active);
        syncDevModeControls(active);
        emitDevModeChange(active);
      };

      const scheduleEnterAnimations = () => {
        const fadeMs = chromeFadeMs();
        if (!fadeMs) {
          html.classList.remove('is-dev-mode-entering');
          return;
        }

        enterEndTimer = pageScope.timeout(() => {
          html.classList.remove('is-dev-mode-entering');
          enterEndTimer = null;
        }, fadeMs);
      };

      const enterDevMode = () => {
        abortChromeTransition();
        const fadeMs = chromeFadeMs();

        devMode = true;
        html.classList.add('is-dev-mode');
        if (fadeMs > 0) html.classList.add('is-dev-mode-entering');
        syncDevModeControls(true);
        emitDevModeChange(true);

        if (fadeMs === 0) return;
        scheduleEnterAnimations();
      };

      const exitDevMode = () => {
        abortChromeTransition();
        const fadeMs = chromeFadeMs();

        if (fadeMs === 0) {
          setDevModeImmediate(false);
          return;
        }

        html.classList.add('is-dev-mode-exiting');
        html.classList.remove('is-dev-mode-entering');

        exitTimer = pageScope.timeout(() => {
          devMode = false;
          html.classList.remove('is-dev-mode', 'is-dev-mode-exiting');
          syncDevModeControls(false);
          emitDevModeChange(false);
          exitTimer = null;
        }, fadeMs);
      };

      const setDevMode = (active: boolean) => {
        if (active) {
          if (devMode && !html.classList.contains('is-dev-mode-exiting')) return;
          if (html.classList.contains('is-dev-mode-exiting')) {
            abortChromeTransition();
            devMode = true;
            html.classList.add('is-dev-mode');
            syncDevModeControls(true);
            emitDevModeChange(true);
            return;
          }
          if (!devMode) enterDevMode();
          return;
        }

        if (!devMode && !html.classList.contains('is-dev-mode')) return;
        if (!requestDevModeExit()) return;
        if (html.classList.contains('is-dev-mode-exiting')) return;
        exitDevMode();
      };

      html.classList.remove(SECTION_EDITOR_CLASS);
      setDevModeImmediate(devMode);

      pageScope.listen(document, 'site:setup-end', syncEditTriggers);
      if (!scriptsRan) {
        const ran = () => { scriptsRan = true; syncEditTriggers(); };
        pageScope.listen(document, 'DOMContentLoaded', ran, { once: true });
        pageScope.listen(window, 'load', ran, { once: true });
      }

      pageScope.listen(window, 'vcd:dev-mode-request', ((event: CustomEvent<{ active?: boolean }>) => {
        if (typeof event.detail?.active === 'boolean') setDevMode(event.detail.active);
      }) as EventListener);

      pageScope.listen(window, 'vcd:section-nav-editor-request', ((event: CustomEvent<{ active?: boolean }>) => {
        if (typeof event.detail?.active !== 'boolean') return;
        if (event.detail.active && !devMode) setDevMode(true);
        setSectionEditor(event.detail.active);
      }) as EventListener);

      pageScope.listen(document, 'click', (event) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;

        const modeTrigger = target.closest<HTMLElement>('[data-dev-mode-trigger]');
        if (modeTrigger && event.altKey && event.shiftKey) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setDevMode(!devMode);
          return;
        }

        if (target.closest('.dev-component-note-button')) return;

        if (target.closest('[data-dev-more]')) {
          if (!devMode || isSectionEditor()) return;
          event.preventDefault();
          toggleLauncher(true);
          return;
        }

        const editTrigger = target.closest<HTMLButtonElement>('[data-dev-edit-trigger]');
        if (editTrigger && devMode && !isSectionEditor()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          const kind = editTrigger.dataset.devEditTrigger;
          const panelKey = kind === 'grid' || kind === 'carousel' ? 'multi-image' : kind;
          const panel = devPanels().find((candidate) => candidate.dataset.devPanelKey === panelKey);
          if (!panel) return;
          removeLauncher();
          panel.hidden = !panel.hidden;
          if (!panel.hidden) {
            window.dispatchEvent(new CustomEvent('vcd:dev-edit-open', {
              detail: { trigger: editTrigger, panel, ...(event.detail ? { clientX: event.clientX, clientY: event.clientY } : {}) },
            }));
            window.dispatchEvent(new Event('resize'));
          } else {
            window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
              detail: { trigger: editTrigger, panel },
            }));
          }
          return;
        }
      }, true);

      bindTouchSelection(pageScope, () => devMode && !isSectionEditor());

      const isTypingTarget = (target: HTMLElement | null) =>
        Boolean(target && (target.isContentEditable || target.closest('input, textarea')));
      const isPlainField = (target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement =>
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

      pageScope.listen(document, 'keydown', (event) => {
        if (event.key !== 'Escape') return;
        const target = event.target as HTMLElement | null;
        const drop = target?.closest?.('.dev-drop');
        if (!(drop instanceof HTMLElement)) return;
        const active = drop.ownerDocument.activeElement;
        if (!(active instanceof HTMLElement) || !drop.contains(active)) return;
        const host = drop.closest<HTMLElement>('[data-dev-overlay]');
        const front = frontmostOpenPanel();
        if (front && host && front !== host) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        active.blur();
      }, true);

      pageScope.listen(document, 'keydown', (event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyM') {
          if (!devMode || isSectionEditor() || isTypingTarget(event.target as HTMLElement | null)) return;
          event.preventDefault();
          toggleLauncher();
          return;
        }

        if (launcher) {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            removeLauncher();
          }
          return;
        }

        if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyE') {
          event.preventDefault();

          if (!hasSectionNav()) {
            setSectionEditor(false);
            if (!devMode) setDevMode(true);
            return;
          }

          if (isTypingTarget(event.target as HTMLElement | null)) return;
          if (!devMode) {
            setDevMode(true);
          } else if (!isSectionEditor()) {
            setSectionEditor(true);
          }
          return;
        }

        if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyN') {
          const gridEl = document.querySelector<HTMLElement>('[data-dev-project-grid], [data-home-list]');
          if (!gridEl) return;
          if (isTypingTarget(event.target as HTMLElement | null)) return;
          event.preventDefault();
          window.dispatchEvent(new CustomEvent('vcd:dev-mode-request', { detail: { active: true } }));
          const grid = gridEl.dataset.devProjectGrid ?? gridEl.dataset.homeList ?? 'home';
          window.dispatchEvent(new CustomEvent('vcd:dev-new-project-open', { detail: { grid } }));
          return;
        }

        if (event.key !== 'Escape') return;
        if (event.defaultPrevented) return;
        if (event.composedPath().some((node) => node instanceof HTMLDialogElement && node.open)) return;
        const target = event.target as HTMLElement | null;
        if (target?.isContentEditable) return;
        if (isPlainField(event.target)) {
          const inEditChrome = Boolean(target?.closest('[data-dev-panel-key], .dev-overlay')) || devMode || isSectionEditor();
          if (!inEditChrome) return;
          event.preventDefault();
          event.target.blur();
          return;
        }

        if (html.classList.contains('is-dev-mode-exiting')) return;

        const frontmost = frontmostOpenPanel();
        if (frontmost) {
          event.preventDefault();
          if (frontmost.dataset.devPanelKey === 'section-nav') {
            setSectionEditor(false);
          } else {
            frontmost.hidden = true;
            window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', {
              detail: { panel: frontmost },
            }));
          }
          return;
        }

        if (clearTouchSelection()) {
          event.preventDefault();
          return;
        }

        if (isSectionEditor()) {
          event.preventDefault();
          setSectionEditor(false);
          return;
        }

        if (!devMode) {
          if (html.hasAttribute('data-edit-viewport-frame') && window.name === 'vcd-canvas') {
            event.preventDefault();
            window.dispatchEvent(new CustomEvent('vcd:edit-viewport-request', { detail: { preset: 'desktop' } }));
          }
          return;
        }

        event.preventDefault();
        setDevMode(false);
      });

      pageScope.listen(document, 'pointerdown', (event) => {
        if (!launcher) return;
        const target = event.target as Node | null;
        if (target && launcher.contains(target)) return;
        if (target instanceof Element && target.closest('[data-dev-more]')) return;
        removeLauncher();
      }, true);

      pageScope.listen(window, 'vcd:dev-mode-change', ((event: CustomEvent<{ active?: boolean }>) => {
        if (event.detail?.active === false) removeLauncher();
      }) as EventListener);

      pageScope.listen(window, 'vcd:dev-edit-open', syncTunerOpenClass);
      pageScope.listen(window, 'vcd:dev-edit-close', syncTunerOpenClass);
      syncTunerOpenClass();
      window.dispatchEvent(new Event('vcd:dev-mode-ready'));
      const entryUrl = new URL(window.location.href);
      if (entryUrl.searchParams.has('edit') && !document.querySelector('[data-remote-entry]')) {
        entryUrl.searchParams.delete('edit');
        window.history.replaceState(window.history.state, '', entryUrl);
        setDevMode(true);
      }

      return () => {
        abortChromeTransition();
        removeLauncher();
        cleanupEditorChips();
        stopHeartbeat();
        pageScope.destroy();
      };
    };

    return initDevModeController();
  });
};

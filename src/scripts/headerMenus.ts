import { createHeaderMenuDemo } from '../lib/headerMenuDemo';
import { mountHeaderDock, type MenuScrollLatch } from './headerDock';
import { bindHeaderLinkEditor } from './headerLinkEditor';

export function mountHeaderMenus() {
  const tapModeMq = window.matchMedia('(hover: none), (pointer: coarse)');
  const isTapMode = () => tapModeMq.matches;
  const isDevEditing = () => document.documentElement.classList.contains('is-dev-mode');

  const header = document.querySelector('.site-header');
  const headerSlot = document.querySelector<HTMLElement>('.site-header-slot');
  const menuSurfaceRoot = header?.closest<HTMLElement>('#site-wrapper') ?? document.documentElement;

  const setMenuSurfaceTiming = (
    duration: number,
    delay = 0,
    easing = 'cubic-bezier(0.22, 1, 0.36, 1)',
  ) => {
    menuSurfaceRoot.style.setProperty('--header-menu-surface-duration', `${duration}s`);
    menuSurfaceRoot.style.setProperty('--header-menu-surface-delay', `${delay}s`);
    menuSurfaceRoot.style.setProperty('--header-menu-surface-easing', easing);
  };

  const syncMenuSurfaceInlineSize = (trigger: HTMLElement) => {
    const menu = trigger.querySelector<HTMLElement>('.header-menu');
    const panel = trigger.querySelector<HTMLElement>('.header-trigger__panel');
    if (!menu || !panel) return;
    trigger.style.setProperty(
      '--header-menu-inline-size',
      `${menu.getBoundingClientRect().width}px`,
    );
    const panelRect = panel.getBoundingClientRect();
    const outerSpace = trigger.classList.contains('header-trigger--end')
      ? document.documentElement.clientWidth - panelRect.right
      : panelRect.left;
    trigger.style.setProperty('--header-menu-outer-space', `${Math.max(0, outerSpace)}px`);
    trigger.style.setProperty('--header-menu-viewport-size', `${document.documentElement.clientWidth}px`);
  };

  const menuScrollLatch: MenuScrollLatch = { closed: false };

  if (header) mountHeaderDock(header as HTMLElement, headerSlot, { isTapMode, syncMenuSurfaceInlineSize, latch: menuScrollLatch });

  const forceCloseMenus = (preserveNavigation = false) => {
    if (preserveNavigation && document.documentElement.hasAttribute('data-header-navigation')) return;
    menuScrollLatch.closed = false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest('.site-header--nav-menu')) {
      active.blur();
    }

    setMenuSurfaceTiming(0);

    document.querySelectorAll<HTMLElement>('.header-trigger').forEach((trigger) => {
      const links = [...trigger.querySelectorAll<HTMLElement>('.header-menu__link')];
      if (trigger.dataset.menuCloseTimer) {
        clearTimeout(Number(trigger.dataset.menuCloseTimer));
        delete trigger.dataset.menuCloseTimer;
      }
      trigger.classList.remove('is-menu-open');
      delete trigger.dataset.menuOpen;
      delete trigger.dataset.menuSurfaceOpen;
      links.forEach((link) => {
        link.style.setProperty('--menu-link-delay', '0s');
        link.style.setProperty('--menu-link-duration', '0s');
        link.style.opacity = '0';
      });
    });

    document.dispatchEvent(new CustomEvent('header:force-close', { detail: { preserveNavigation } }));
  };

  document.querySelectorAll<HTMLElement>('.header-trigger').forEach((trigger) => {
    const links = [...trigger.querySelectorAll<HTMLElement>('.header-menu__link')];
    const panelBg = trigger.querySelector('.header-trigger__panel-bg') as HTMLElement | null;
    if (!links.length || !panelBg) return;

    syncMenuSurfaceInlineSize(trigger);
    void document.fonts?.ready.then(() => syncMenuSurfaceInlineSize(trigger));

    const MENU_SURFACE_ORIGINAL_DURATION = 0.48;
    const MENU_LINK_ORIGINAL_DURATION = 0.3;
    const MENU_LINK_ORIGINAL_FIRST_DELAY = 0.06;
    const MENU_LINK_ORIGINAL_STAGGER = 0.08;
    const MENU_TIMELINE_OPEN_DURATION = 0.25;
    const MENU_TIMELINE_CLOSE_DURATION = 0.18;
    const MENU_SURFACE_ENTRY_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const MENU_LINK_ENTRY_EASING = 'ease';
    const MENU_LINK_EXIT_EASING = 'cubic-bezier(0.75, 0, 0.75, 0.9)';
    const timelineEnd = Math.max(
      MENU_SURFACE_ORIGINAL_DURATION,
      MENU_LINK_ORIGINAL_FIRST_DELAY +
        Math.max(links.length - 1, 0) * MENU_LINK_ORIGINAL_STAGGER +
        MENU_LINK_ORIGINAL_DURATION,
    );
    const openScale = MENU_TIMELINE_OPEN_DURATION / timelineEnd;
    const closeScale = MENU_TIMELINE_CLOSE_DURATION / timelineEnd;
    const closeLayoutMs = Math.ceil(MENU_TIMELINE_CLOSE_DURATION * 1000) + 32;
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    let navigationClosing = false;
    let navigationOutgoing = false;
    let menuWasOpenAtNavigationStart = false;
    const releaseNavigationWeights = () => links.forEach((link) => { delete link.dataset.navigationCurrent; });

    const clearCloseTimer = () => {
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = undefined;
      delete trigger.dataset.menuCloseTimer;
    };

    const setMenuSurface = (open: boolean) => {
      if (open) {
        setMenuSurfaceTiming(
          MENU_SURFACE_ORIGINAL_DURATION * openScale,
          0,
          MENU_SURFACE_ENTRY_EASING,
        );
        delete trigger.dataset.menuSurfaceOpen;
        void panelBg.offsetHeight;
        trigger.dataset.menuSurfaceOpen = '';
      } else {
        setMenuSurfaceTiming(
          MENU_SURFACE_ORIGINAL_DURATION * closeScale,
          (timelineEnd - MENU_SURFACE_ORIGINAL_DURATION) * closeScale,
          MENU_LINK_EXIT_EASING,
        );
        delete trigger.dataset.menuSurfaceOpen;
      }
    };

    const setOpenStagger = () => {
      links.forEach((link, i) => {
        link.style.setProperty(
          '--menu-link-delay',
          `${(MENU_LINK_ORIGINAL_FIRST_DELAY + i * MENU_LINK_ORIGINAL_STAGGER) * openScale}s`,
        );
        link.style.setProperty('--menu-link-duration', `${MENU_LINK_ORIGINAL_DURATION * openScale}s`);
        link.style.setProperty('--menu-link-easing', MENU_LINK_ENTRY_EASING);
        link.style.opacity = '1';
      });
    };

    const setCloseStagger = () => {
      links.forEach((link, i) => {
        const originalDelay = MENU_LINK_ORIGINAL_FIRST_DELAY + i * MENU_LINK_ORIGINAL_STAGGER;
        link.style.setProperty(
          '--menu-link-delay',
          `${Math.max(0, timelineEnd - (originalDelay + MENU_LINK_ORIGINAL_DURATION)) * closeScale}s`,
        );
        link.style.setProperty('--menu-link-duration', `${MENU_LINK_ORIGINAL_DURATION * closeScale}s`);
        link.style.setProperty('--menu-link-easing', MENU_LINK_EXIT_EASING);
        link.style.opacity = '0';
      });
    };

    const isOpen = () => trigger.dataset.menuOpen === 'true';
    const previewSide = trigger.classList.contains('header-trigger--end') ? 'end' : 'start';
    let previewPinned = false;

    const openMenu = (event?: Event) => {
      if (navigationClosing || isOpen() || trigger.dataset.headerTitlePending !== undefined) return;
      if (import.meta.env.DEV) {
        const pinnedSide = document.documentElement.dataset.headerSurfacePreview;
        if (pinnedSide && pinnedSide !== previewSide) return;
      }

      if (event instanceof MouseEvent) {
        document.dispatchEvent(
          new CustomEvent('dev:sync-gap-proximity', {
            detail: { clientX: event.clientX, clientY: event.clientY },
          }),
        );
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        if (hit?.closest('.dev-gap-toolbar')) return;
      }

      clearCloseTimer();
      trigger.classList.add('is-menu-open');
      trigger.dataset.menuOpen = 'true';
      setOpenStagger();
      syncMenuSurfaceInlineSize(trigger);
      setMenuSurface(true);
      trigger.dispatchEvent(new CustomEvent('header:trigger-open', { bubbles: true }));
    };

    const releaseOpenClass = (force = false, focused = trigger.contains(document.activeElement)) => {
      if (isOpen() || closeTimer) return;
      const held = !isTapMode() && ((!force && trigger.matches(':hover')) || (!navigationClosing && focused));
      if (!held) trigger.classList.remove('is-menu-open');
    };

    const closeMenu = (force = false) => {
      if (previewPinned || navigationOutgoing) return;
      if (!isOpen()) return;
      delete trigger.dataset.menuOpen;
      setCloseStagger();
      setMenuSurface(false);
      clearCloseTimer();
      closeTimer = setTimeout(() => {
        closeTimer = undefined;
        delete trigger.dataset.menuCloseTimer;
        releaseOpenClass(force);
        if (!navigationOutgoing) {
          navigationClosing = false;
          releaseNavigationWeights();
        }
      }, closeLayoutMs);
      trigger.dataset.menuCloseTimer = String(closeTimer);
      trigger.dispatchEvent(new CustomEvent('header:trigger-close'));
    };

    if (import.meta.env.DEV) {
      document.addEventListener('vcd:header-surface-preview', ((event: CustomEvent<{ side?: 'start' | 'end' | null }>) => {
        const side = event.detail?.side ?? null;
        if (side === previewSide) {
          previewPinned = true;
          document.documentElement.dataset.headerSurfacePreview = side;
          openMenu();
        } else if (previewPinned || document.documentElement.dataset.headerSurfacePreview === previewSide) {
          previewPinned = false;
          if (document.documentElement.dataset.headerSurfacePreview === previewSide) {
            delete document.documentElement.dataset.headerSurfacePreview;
          }
          closeMenu(true);
        }
      }) as EventListener);
      document.addEventListener('header:force-close', () => {
        previewPinned = false;
        if (document.documentElement.dataset.headerSurfacePreview === previewSide) {
          delete document.documentElement.dataset.headerSurfacePreview;
        }
      });
    }

    document.addEventListener('header:force-close', () => {
      clearCloseTimer();
      navigationClosing = false;
      navigationOutgoing = false;
      menuWasOpenAtNavigationStart = false;
      releaseNavigationWeights();
    });

    let lastPointerDownAt = -Infinity;
    const isPointerDrivenFocus = () => performance.now() - lastPointerDownAt < 700;

    trigger.addEventListener('pointerdown', () => {
      lastPointerDownAt = performance.now();
    });

    document.addEventListener('header:navigation-start', () => {
      menuWasOpenAtNavigationStart = isOpen();
      navigationClosing = true;
      navigationOutgoing = true;
      if (isOpen()) links.forEach((link) => {
        link.dataset.navigationCurrent ??= String(link.getAttribute('aria-current') === 'page');
      });
    });
    document.addEventListener('header:navigation-reveal', () => {
      if (!navigationOutgoing) return;
      const reopenHoveredMenu =
        !menuWasOpenAtNavigationStart &&
        !isTapMode() &&
        trigger.matches(':hover') &&
        !isDevEditing();
      const active = document.activeElement;
      const reopenFocusedMenu =
        !menuWasOpenAtNavigationStart &&
        active instanceof HTMLElement &&
        trigger.contains(active) &&
        active.matches(':focus-visible') &&
        !isDevEditing();
      navigationOutgoing = false;
      menuWasOpenAtNavigationStart = false;
      if (reopenHoveredMenu || reopenFocusedMenu) {
        navigationClosing = false;
        releaseNavigationWeights();
        openMenu();
        return;
      }
      closeMenu(true);
      if (!closeTimer) {
        navigationClosing = false;
        releaseNavigationWeights();
      }
    });
    trigger.addEventListener('header:title-ready', () => {
      if (menuScrollLatch.closed || isOpen() || navigationClosing || isDevEditing()) return;
      const active = document.activeElement;
      const keyboardFocus = active instanceof HTMLElement && trigger.contains(active) && active.matches(':focus-visible');
      if ((!isTapMode() && trigger.matches(':hover')) || keyboardFocus) openMenu();
    });
    document.addEventListener('header:navigation-cancel', () => {
      navigationClosing = false;
      navigationOutgoing = false;
      menuWasOpenAtNavigationStart = false;
      releaseNavigationWeights();
      if (isOpen() && !trigger.matches(':hover') && !trigger.contains(document.activeElement)) closeMenu(true);
    });

    trigger.addEventListener('mouseenter', (event) => {
      if (isTapMode()) return;
      if (menuScrollLatch.closed) return;
      openMenu(event);
    });
    trigger.addEventListener('mouseleave', () => {
      if (previewPinned) return;
      if (document.documentElement.hasAttribute('data-dev-header-link-editor-open')) return;
      if (isTapMode()) return;
      menuScrollLatch.closed = false;
      const active = document.activeElement;
      if (active instanceof HTMLElement && trigger.contains(active)) {
        if (isDevEditing() && active.isContentEditable) return;
        if (active.matches(':focus-visible')) return;
        active.blur();
      }
      closeMenu();
      releaseOpenClass();
    });
    trigger.addEventListener('header:request-close', () => {
      closeMenu(true);
    });
    trigger.addEventListener('focusin', () => {
      if (isTapMode() && isPointerDrivenFocus()) return;
      openMenu();
    });
    trigger.addEventListener('focusout', (event) => {
      if (!trigger.contains(event.relatedTarget as Node | null)) {
        if (document.documentElement.hasAttribute('data-dev-header-link-editor-open')) return;
        if (!isTapMode() && trigger.matches(':hover')) return;
        closeMenu();
        releaseOpenClass(false, false);
      }
    });

    trigger.addEventListener(
      'click',
      (event) => {
        if (isDevEditing()) {
          const target = event.target as Element | null;
          if (target?.closest('.header-menu__link') && !window.matchMedia('(max-width: 40em)').matches) {
            event.preventDefault();
            return;
          }
          if (trigger.classList.contains('header-trigger--start') && target?.closest('.header-trigger__brand-link')) {
            event.preventDefault();
            if (!isOpen()) openMenu(event);
            return;
          }
        }
        if (!isTapMode()) return;

        const target = event.target as Element | null;
        if (target?.closest('.header-menu__link')) return;

        if (!isOpen()) {
          event.preventDefault();
          openMenu();
          return;
        }

        if (target?.closest('.header-trigger__brand-link')) return;

        const active = document.activeElement;
        if (active instanceof HTMLElement && trigger.contains(active)) active.blur();
        closeMenu();
      },
      true,
    );
    trigger.addEventListener('keydown', (event) => {
      if (!isDevEditing() || !trigger.classList.contains('header-trigger--start')) return;
      const target = event.target as Element | null;
      if (target?.closest('[contenteditable]')) return;
      if (!target?.closest('.header-trigger__brand-link') || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      if (!isOpen()) openMenu(event);
    });
    trigger.addEventListener('input', () => {
      if (isDevEditing()) document.querySelectorAll<HTMLElement>('.header-trigger').forEach(syncMenuSurfaceInlineSize);
    });

    document.addEventListener('click', (event) => {
      if (!isTapMode() || !isOpen()) return;
      if (document.documentElement.hasAttribute('data-dev-header-link-editor-open')) return;
      if (trigger.contains(event.target as Node | null)) return;

      const active = document.activeElement;
      if (active instanceof HTMLElement && trigger.contains(active)) active.blur();
      closeMenu();
    });

    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.key !== 'Escape' || !isOpen()) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && trigger.contains(active)) active.blur();
      closeMenu();
    });
    if (trigger.classList.contains('header-trigger--start')) {
      const demoTemplate = document.querySelector<HTMLTemplateElement>('[data-header-menu-demo]');
      if (demoTemplate) {
        createHeaderMenuDemo({ trigger, template: demoTemplate, open: () => openMenu(), close: (force = false) => closeMenu(force), isEditing: isDevEditing }).start();
      }
    }
  });

  if (import.meta.env.DEV) bindHeaderLinkEditor({ syncMenuSurfaceInlineSize });

  tapModeMq.addEventListener('change', () => forceCloseMenus());

  window.addEventListener('pageshow', (event) => {
    if (event.persisted) forceCloseMenus();
  });
  window.addEventListener('pagehide', () => {
    forceCloseMenus(true);
  });

  return { headerSlot, isDevEditing, syncMenuSurfaceInlineSize };
}

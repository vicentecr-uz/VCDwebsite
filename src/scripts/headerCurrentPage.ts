import { trackEvent } from '../lib/analytics';

export function mountHeaderCurrentPage(syncMenuSurfaceInlineSize: (trigger: HTMLElement) => void, isDevEditing: () => boolean) {
  let currentPageLinks = [
    ...document.querySelectorAll<HTMLAnchorElement>('[data-current-page]'),
  ];
  let currentPageNotes = [
    ...document.querySelectorAll<HTMLElement>('.header-menu__item--current-page [data-current-page-note]'),
  ];
  let currentPageItems = currentPageLinks
    .map((link) => link.closest<HTMLElement>('.header-menu__item'))
    .filter((item): item is HTMLElement => Boolean(item));
  const reduceMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const currentPageStorageKey = 'vcd:header-current-page-message-complete';
  let currentPageClickCount = 0;
  let suppressNextCurrentPageClick = false;
  let completionStored = false;
  try {
    completionStored = window.localStorage.getItem(currentPageStorageKey) === 'true';
  } catch {
    completionStored = false;
  }
  let storySequence = completionStored ? 'returning' : 'main';
  const trackStoryStage = (stage: string) => trackEvent(`header-story-${storySequence}-${stage}`, { sequence: storySequence, stage });

  const messageForClick = (count: number) => {
    if (completionStored) return count === 2 ? 'ah, you again' : count === 3 ? 'welcome back' : null;
    return ({
      1: 'You are on this page', 2: 'You are on this page', 3: 'You are on this page',
      4: 'chill out', 5: 'bro can you read', 6: 'are you dumb?',
      7: "ahh, i see, you're curious", 8: 'how long this will go, right?',
      9: 'well just stop', 10: "i'm not playing", 11: 'seriously',
      12: "alright, that's it", 13: 'go on, click it again, see what happens',
    } as Record<number, string>)[count] ?? null;
  };

  let currentPageRemoved = false;
  const pendingCurrentPageRestores = new Set<HTMLElement>();
  let idleTimer: number | null = null;
  let idlePhase: 'none' | 'good-boy' | 'hey' = 'none';
  let needsResume = false;
  let readingReadyAt = 0;
  let pendingReveal = false;
  const now = () => performance.now();
  const storyIsLocked = () => pendingReveal || now() < readingReadyAt;
  const clearStoryLock = () => { pendingReveal = false; readingReadyAt = 0; };
  const noteTimers = new Map<HTMLElement, number>();
  const cancelAnimations = (element: HTMLElement) => element.getAnimations().forEach((animation) => animation.cancel());
  const animatePanelWidth = (trigger: HTMLElement, update: () => void, animate = true) => {
    const panelBg = trigger.querySelector<HTMLElement>('.header-trigger__panel-bg');
    const before = panelBg?.getBoundingClientRect().width ?? 0;
    panelBg?.getAnimations().filter((animation) => !(animation instanceof CSSTransition)).forEach((animation) => animation.cancel());
    update();
    if (!animate || !panelBg || reduceMotionMq.matches || before <= 0) return;
    const after = panelBg.getBoundingClientRect().width;
    if (after <= 0 || Math.abs(after - before) < 0.5) return;
    panelBg.animate([{ transform: `scaleX(${before / after})` }, { transform: 'scaleX(1)' }], {
      duration: 180, easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
    });
  };
  const cancelNote = (note: HTMLElement) => {
    clearTimeout(noteTimers.get(note));
    noteTimers.delete(note);
    cancelAnimations(note);
  };
  const cancelIdle = () => {
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    idleTimer = null;
  };
  const menuIsOpen = () => currentPageNotes.some((note) => note.closest<HTMLElement>('.header-trigger')?.dataset.menuOpen === 'true');
  const showMessage = (text: string, weight = 400, animate = true, stage?: string) => currentPageNotes.forEach((note) => {
    note.setAttribute('aria-live', note.closest<HTMLElement>('.header-trigger')?.dataset.menuOpen === 'true' ? 'polite' : 'off');
    setNote(note, text, weight, animate, stage);
  });
  const stageForClick = (count: number) => {
    if (completionStored) return count === 2 ? 'again' : count === 3 ? 'welcome' : undefined;
    if (count === 1) return 'notice';
    if (count === 2) return 'notice-emphasis';
    if (count === 3) return 'notice-strong';
    return ({
      4: 'chill', 5: 'read', 6: 'hold', 7: 'curious', 8: 'how-long', 9: 'stop',
      10: 'not-playing', 11: 'seriously', 12: 'warning', 13: 'last-chance',
    } as Record<number, string>)[count];
  };
  const scheduleIdle = () => {
    cancelIdle();
    idleTimer = window.setTimeout(() => {
      idleTimer = null;
      if (!menuIsOpen() || currentPageRemoved) return;
      idlePhase = 'good-boy';
      showMessage("who's a good boy?", 400, true, 'idle-good-boy');
      idleTimer = window.setTimeout(() => {
        idleTimer = null;
        if (!menuIsOpen() || currentPageRemoved || idlePhase !== 'good-boy') return;
        currentPageNotes.forEach(hideCurrentPageNote);
        idleTimer = window.setTimeout(() => { idleTimer = null; idlePhase = 'none'; }, 100);
      }, 3100);
    }, 3100);
  };
  const setNote = (note: HTMLElement, text: string, weight: number, animate: boolean, stage?: string) => {
    const animateText = animate && !(note.classList.contains('is-visible') && note.textContent === text);
    cancelNote(note);
    const trigger = note.closest<HTMLElement>('.header-trigger');
    if (!trigger) return;
    const open = trigger.dataset.menuOpen === 'true';
    const reveal = () => {
      noteTimers.delete(note);
      const visible = trigger.dataset.menuOpen === 'true' && !document.hidden;
      animatePanelWidth(trigger, () => {
        note.textContent = text;
        note.style.fontWeight = String(weight);
        note.style.color = weight >= 900 ? 'var(--sys-color-link-soft-hover)' :
          weight >= 700 ? 'color-mix(in srgb, var(--sys-color-link-soft), var(--sys-color-link-soft-hover) 50%)' : '';
        note.classList.toggle('is-visible', open);
        note.setAttribute('aria-hidden', String(!open));
        syncMenuSurfaceInlineSize(trigger);
      }, animate);
      if (stage && visible) trackStoryStage(stage);
      if (stage && visible) {
        pendingReveal = false;
        readingReadyAt = now() + (animateText && open ? 150 : 0) + (text.length >= 25 ? 1500 : 1000);
      }
      if (animateText && open) note.animate([
        { opacity: 0, filter: reduceMotionMq.matches ? 'none' : 'blur(4px)' },
        { opacity: 0.48, filter: 'blur(0px)' },
      ], { duration: 150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    };
    if (animateText && open && note.classList.contains('is-visible')) {
      if (stage && open && !document.hidden) pendingReveal = true;
      note.animate([
        { opacity: 0.48, filter: 'blur(0px)' },
        { opacity: 0, filter: reduceMotionMq.matches ? 'none' : 'blur(4px)' },
      ], { duration: 100, easing: 'ease-out', fill: 'forwards' });
      noteTimers.set(note, window.setTimeout(() => { cancelAnimations(note); reveal(); }, 100));
    } else reveal();
  };
  const hideCurrentPageNote = (note: HTMLElement) => {
    cancelNote(note);
    note.setAttribute('aria-hidden', 'true');
    if (currentPageRemoved || !note.classList.contains('is-visible')) return;
    note.animate([
      { opacity: 0.48, filter: 'blur(0px)' },
      { opacity: 0, filter: reduceMotionMq.matches ? 'none' : 'blur(4px)' },
    ], { duration: 100, easing: 'ease-out', fill: 'forwards' });
    noteTimers.set(note, window.setTimeout(() => {
      cancelNote(note);
      const trigger = note.closest<HTMLElement>('.header-trigger');
      if (trigger) animatePanelWidth(trigger, () => {
        note.classList.remove('is-visible');
        syncMenuSurfaceInlineSize(trigger);
      });
      else note.classList.remove('is-visible');
    }, 100));
  };
  const removeCurrentPage = (focusFallback = false) => {
    cancelIdle();
    if (currentPageRemoved) return;
    const visible = menuIsOpen() && !document.hidden;
    currentPageRemoved = true;
    if (visible) trackStoryStage('completed');
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && currentPageLinks.includes(active as HTMLAnchorElement);
    const activeTrigger = active instanceof HTMLElement ? active.closest<HTMLElement>('.header-trigger') : null;
    const fallback = activeTrigger?.querySelector<HTMLAnchorElement>('.header-menu__link:not([data-current-page])');
    const itemsToRemove = [...currentPageItems];
    currentPageNotes.forEach(cancelNote);
    itemsToRemove.forEach((item) => {
      item.style.setProperty('--current-page-row-height', `${item.getBoundingClientRect().height}px`);
      item.classList.add('is-removing');
      item.setAttribute('inert', '');
      item.setAttribute('aria-hidden', 'true');
      item.animate([
        { opacity: 1, filter: 'blur(0px)' },
        { opacity: 0, filter: reduceMotionMq.matches ? 'none' : 'blur(4px)' },
      ], { duration: focusFallback ? 0 : 100, easing: 'ease-out', fill: 'forwards' });
    });
    if (focused && focusFallback) fallback?.focus();
    else if (focused && active instanceof HTMLElement) active.blur();
    try { window.localStorage.setItem(currentPageStorageKey, 'true'); } catch {}
    window.setTimeout(() => {
      itemsToRemove.forEach((item) => {
        const trigger = item.closest<HTMLElement>('.header-trigger');
        const finish = () => {
          if (!item.classList.contains('is-removing')) return;
          item.classList.remove('is-removing');
          item.classList.add('is-removed');
          cancelAnimations(item);
          if (trigger) syncMenuSurfaceInlineSize(trigger);
        };
        if (trigger) animatePanelWidth(trigger, finish, !focusFallback);
        else finish();
      });
    }, focusFallback ? 0 : 100);
  };

  const messageWeight = () => !completionStored && currentPageClickCount === 3 ? 900 :
    !completionStored && currentPageClickCount === 2 ? 700 : 400;
  const pauseMessages = () => {
    cancelIdle();
    if (idlePhase !== 'none') {
      idlePhase = 'none';
      currentPageClickCount = 10;
    }
    needsResume = currentPageClickCount >= (completionStored ? 2 : 1);
  };
  const trackExposure = (trigger: HTMLElement | null) => {
    if (trigger?.dataset.menuOpen === 'true' && !currentPageRemoved && !document.hidden &&
      currentPageItems.some((item) => !item.classList.contains('is-removed'))) trackStoryStage('exposed');
  };
  document.querySelectorAll<HTMLElement>('[data-current-page-note]').forEach((note) => {
    const trigger = note.closest<HTMLElement>('.header-trigger');
    trigger?.addEventListener('header:trigger-close', () => {
      clearStoryLock();
      pauseMessages();
      hideCurrentPageNote(note);
    });
    trigger?.addEventListener('header:trigger-open', () => {
      cancelNote(note);
      const itemsToRestore = [...pendingCurrentPageRestores].filter(
        (item) => item.closest<HTMLElement>('.header-trigger') === trigger,
      );
      if (itemsToRestore.length) {
        itemsToRestore.forEach((item) => {
          pendingCurrentPageRestores.delete(item);
          item.classList.remove('is-removed', 'is-removing');
          item.removeAttribute('inert');
          item.removeAttribute('aria-hidden');
          item.style.removeProperty('--current-page-row-height');
        });
        syncMenuSurfaceInlineSize(trigger);
      }
      if (!currentPageNotes.includes(note)) return;
      trackExposure(trigger);
      if (needsResume && !currentPageRemoved) showMessage('You are on this page', 400, false);
      else {
        note.classList.remove('is-visible');
        syncMenuSurfaceInlineSize(trigger);
      }
    });
  });
  document.addEventListener('header:force-close', () => {
    clearStoryLock();
    pauseMessages();
    currentPageNotes.forEach((note) => {
      cancelNote(note);
      note.classList.remove('is-visible');
      note.setAttribute('aria-hidden', 'true');
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    clearStoryLock();
    pauseMessages();
    currentPageNotes.forEach(hideCurrentPageNote);
  });

  document.querySelectorAll<HTMLAnchorElement>('.header-menu__link').forEach((link) => {
    link.addEventListener(
      'click',
      (event) => {
        if (isDevEditing()) return;
        if (!link.hasAttribute('data-current-page') || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        if (currentPageRemoved || suppressNextCurrentPageClick) {
          suppressNextCurrentPageClick = false;
          return;
        }
        if (storyIsLocked()) return;
        cancelIdle();
        if (needsResume) {
          needsResume = false;
          showMessage(messageForClick(currentPageClickCount) ?? 'You are on this page', messageWeight(), event.detail > 0,
            stageForClick(currentPageClickCount));
          if (!completionStored && currentPageClickCount === 9) scheduleIdle();
          return;
        }
        if (idlePhase === 'good-boy') {
          idlePhase = 'hey';
          currentPageClickCount = 10;
          showMessage('HEY', 400, event.detail > 0, 'idle-hey');
          idleTimer = window.setTimeout(() => {
            idleTimer = null;
            idlePhase = 'none';
            showMessage("i'm not playing", 400, true, 'not-playing');
          }, 800);
          return;
        }
        if (idlePhase === 'hey') {
          idlePhase = 'none';
          showMessage("i'm not playing", 400, event.detail > 0, 'not-playing');
          return;
        }
        currentPageClickCount += 1;
        if (currentPageClickCount === 1) {
          trackExposure(link.closest<HTMLElement>('.header-trigger'));
          if (menuIsOpen() && !document.hidden) trackStoryStage('started');
        }

        const label = link.querySelector<HTMLElement>('.header-menu__link-label');
        const shakeCutoff = completionStored ? 2 : 7;
        if (label && currentPageClickCount >= shakeCutoff) {
          cancelAnimations(label);
          label.classList.remove('is-error-shaking');
        }
        if (event.detail > 0 && !reduceMotionMq.matches && label && currentPageClickCount < shakeCutoff) {
          cancelAnimations(label);
          label.classList.remove('is-error-shaking');
          const strength = completionStored ? 0.45 : currentPageClickCount <= 3
            ? 0.5 + (currentPageClickCount - 1) * 0.5 : 0.4;
          label.style.setProperty('--current-shake-strength', String(strength));
          label.style.setProperty('--current-shake-duration', completionStored || currentPageClickCount >= 4 ? '0.15s' : '0.24s');
          void label.offsetWidth;
          label.classList.add('is-error-shaking');
        }
        if (completionStored && currentPageClickCount >= 4) return removeCurrentPage(event.detail === 0);
        if (!completionStored && currentPageClickCount >= 14) return removeCurrentPage(event.detail === 0);
        const message = messageForClick(currentPageClickCount);
        if (!message) return;
        const weight = messageWeight();
        const stage = stageForClick(currentPageClickCount);
        currentPageNotes.forEach((note) => {
          note.setAttribute('aria-live', note.closest('.header-trigger') === link.closest('.header-trigger') ? 'polite' : 'off');
          setNote(note, message, weight, event.detail > 0, stage);
        });
        if (!completionStored && currentPageClickCount === 9) scheduleIdle();
      },
      true,
    );
    link.addEventListener('pointerdown', (event) => {
      if (isDevEditing()) return;
      if (!link.hasAttribute('data-current-page')) return;
      if (storyIsLocked()) return;
      if (event.pointerType === 'mouse' && event.button === 0 &&
        ((completionStored && currentPageClickCount === 3) || (!completionStored && currentPageClickCount === 13)) && !needsResume) {
        event.preventDefault();
        suppressNextCurrentPageClick = true;
        removeCurrentPage(false);
      }
    }, true);
  });

  const reconcileCurrentPageMenu = (path = window.location.pathname) => {
    const normalizedPath = path.replace(/\/+$/, '') || '/';
    document.querySelectorAll<HTMLAnchorElement>('.header-menu__link').forEach((link) => {
      const url = new URL(link.href, window.location.href);
      const current = url.origin === window.location.origin && (url.pathname.replace(/\/+$/, '') || '/') === normalizedPath;
      link.toggleAttribute('data-current-page', current);
      if (current) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      const item = link.closest<HTMLElement>('.header-menu__item');
      item?.classList.toggle('header-menu__item--current-page', current);
    });
    currentPageLinks = [...document.querySelectorAll<HTMLAnchorElement>('[data-current-page]')];
    currentPageItems = currentPageLinks.map((link) => link.closest<HTMLElement>('.header-menu__item')!);
    currentPageNotes = currentPageItems.map((item) => item.querySelector<HTMLElement>('[data-current-page-note]')!);
  };

  document.addEventListener('vcd:header-menu-link-change', () => reconcileCurrentPageMenu());

  document.addEventListener('header:navigation-commit', (event) => {
    clearStoryLock(); cancelIdle();
    try { completionStored = localStorage.getItem(currentPageStorageKey) === 'true'; } catch {}
    storySequence = completionStored ? 'returning' : 'main';
    currentPageClickCount = 0; currentPageRemoved = false; needsResume = false; idlePhase = 'none';
    suppressNextCurrentPageClick = false;
    const path = (event as CustomEvent<{ url: URL }>).detail.url.pathname.replace(/\/+$/, '') || '/';
    document.querySelectorAll<HTMLAnchorElement>('.header-menu__link').forEach((link) => {
      const url = new URL(link.href);
      const current = url.origin === (event as CustomEvent<{ url: URL }>).detail.url.origin && (url.pathname.replace(/\/+$/, '') || '/') === path;
      link.toggleAttribute('data-current-page', current);
      if (current) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      const item = link.closest<HTMLElement>('.header-menu__item');
      if (!item) return;
      cancelAnimations(item);
      item.classList.toggle('header-menu__item--current-page', current);
      const wasHidden = item.classList.contains('is-removed') || item.classList.contains('is-removing');
      if (wasHidden) {
        item.classList.remove('is-removing');
        item.classList.add('is-removed');
        pendingCurrentPageRestores.add(item);
      } else {
        item.removeAttribute('inert'); item.removeAttribute('aria-hidden'); item.style.removeProperty('--current-page-row-height');
      }
      const note = item.querySelector<HTMLElement>('[data-current-page-note]');
      if (note) { cancelNote(note); note.classList.remove('is-visible'); note.setAttribute('aria-hidden', 'true'); }
    });
    currentPageLinks = [...document.querySelectorAll<HTMLAnchorElement>('[data-current-page]')];
    currentPageItems = currentPageLinks.map((link) => link.closest<HTMLElement>('.header-menu__item')!);
    currentPageNotes = currentPageItems.map((item) => item.querySelector<HTMLElement>('[data-current-page-note]')!);
  });
}

import { applyWordmarkKerning } from './wordmarkKerning';

type TitleTransition = NonNullable<ReturnType<NonNullable<Window['__vcdHeaderTitleTransition']>>>;
type HeaderSlot = HTMLElement & { __vcdTitleTransition?: TitleTransition };

export function mountHeaderWordmark(headerSlot: HeaderSlot | null, isDevEditing: () => boolean) {
  void document.fonts?.ready.then(applyWordmarkKerning);
  document.fonts?.addEventListener('loadingdone', applyWordmarkKerning);

  const startTrigger = document.querySelector<HTMLElement>('.header-trigger--start');
  const wordmarkStack = startTrigger?.querySelector('.header-trigger__wordmark-stack');

  if (startTrigger && wordmarkStack) {
    let pageWordmark = wordmarkStack.querySelector('.header-trigger__wordmark--page') as HTMLElement | null;
    let pageChars = [
      ...wordmarkStack.querySelectorAll<HTMLElement>('.header-trigger__wordmark--page .header-trigger__char'),
    ];
    const homeWordmarkEl = wordmarkStack.querySelector('.header-trigger__wordmark--home');
    let homeChars = [
      ...wordmarkStack.querySelectorAll<HTMLElement>('.header-trigger__wordmark--home .header-trigger__char'),
    ];

    const FADE_OUT_STAGGER = 0.03;
    const FADE_OUT_DURATION = 0.15;
    const FADE_IN_DURATION = 0.25;
    const FADE_IN_STAGGER_START = 0.04;
    const FADE_IN_STAGGER_END = 0.09;
    const BLUR_PX = 4;

    let wordmarkIsOpen = false;
    let navigationOutgoing = false;
    let wordmarkRunToken = 0;
    let wordmarkFadeInFrame: number | undefined;

    const invalidateWordmarkRun = () => {
      wordmarkRunToken += 1;
      if (wordmarkFadeInFrame !== undefined) {
        cancelAnimationFrame(wordmarkFadeInFrame);
        wordmarkFadeInFrame = undefined;
      }
    };

    const setCharFadeOut = (chars: HTMLElement[], stagger: number, duration: number, baseDelay = 0) => {
      chars.forEach((char, i) => {
        char.style.setProperty('--char-delay', `${baseDelay + i * stagger}s`);
        char.style.setProperty('--char-duration', `${duration}s`);
        char.style.setProperty('--char-easing', 'ease');
        char.style.setProperty('--char-blur', `${BLUR_PX}px`);
        char.style.opacity = '0';
      });
    };

    const progressiveStaggerDelay = (
      index: number,
      total: number,
      staggerStart: number,
      staggerEnd: number,
    ) => {
      let delay = 0;

      for (let j = 0; j < index; j++) {
        const progress = total > 1 ? j / (total - 1) : 0;
        delay += staggerStart + progress * (staggerEnd - staggerStart);
      }

      return delay;
    };

    const applyWordmarkFadeIn = (chars: HTMLElement[], baseDelay = 0) => {
      if (wordmarkFadeInFrame !== undefined) cancelAnimationFrame(wordmarkFadeInFrame);
      const runToken = wordmarkRunToken;
      chars.forEach((char) => {
        char.style.setProperty('--char-duration', '0s');
        char.style.setProperty('--char-delay', '0s');
        char.style.setProperty('--char-blur', `${BLUR_PX}px`);
        char.style.opacity = '0';
      });

      wordmarkFadeInFrame = requestAnimationFrame(() => {
        wordmarkFadeInFrame = undefined;
        if (runToken !== wordmarkRunToken) return;
        chars.forEach((char, i) => {
          const delay =
            baseDelay + progressiveStaggerDelay(i, chars.length, FADE_IN_STAGGER_START, FADE_IN_STAGGER_END);

          char.style.setProperty('--char-delay', `${delay}s`);
          char.style.setProperty('--char-duration', `${FADE_IN_DURATION}s`);
          char.style.setProperty('--char-easing', 'ease');
          char.style.setProperty('--char-blur', '0px');
          char.style.opacity = '1';
        });
      });
    };

    const getFadeOutEnd = (count: number) =>
      Math.max(0, (count - 1) * FADE_OUT_STAGGER + FADE_OUT_DURATION);

    const getFadeInEnd = (count: number, baseDelay: number) =>
      baseDelay +
      progressiveStaggerDelay(
        Math.max(0, count - 1),
        count,
        FADE_IN_STAGGER_START,
        FADE_IN_STAGGER_END,
      ) +
      FADE_IN_DURATION;

    let titleEntryEnd = Math.max(
      getFadeOutEnd(pageChars.length),
      getFadeInEnd(homeChars.length, 0),
    );
    let titleCloseScale = 0.18 / titleEntryEnd;

    const applyWordmarkOpen = () => {
      setCharFadeOut(pageChars, FADE_OUT_STAGGER, FADE_OUT_DURATION);
      applyWordmarkFadeIn(homeChars, 0);

      pageWordmark?.setAttribute('aria-hidden', 'true');
      homeWordmarkEl?.setAttribute('aria-hidden', 'false');
    };

    const applyWordmarkClose = () => {
      homeChars.forEach((visual, i) => {
        const delay = Math.max(0, titleEntryEnd - (progressiveStaggerDelay(i, homeChars.length, FADE_IN_STAGGER_START, FADE_IN_STAGGER_END) + FADE_IN_DURATION)) * titleCloseScale;
        visual.style.setProperty('--char-delay', `${delay}s`);
        visual.style.setProperty('--char-duration', `${FADE_IN_DURATION * titleCloseScale}s`);
        visual.style.setProperty('--char-easing', 'cubic-bezier(0.75, 0, 0.75, 0.9)');
        visual.style.setProperty('--char-blur', `${BLUR_PX}px`);
        visual.style.opacity = '0';
      });
      pageChars.forEach((visual, i) => {
        const delay = Math.max(0, titleEntryEnd - (i * FADE_OUT_STAGGER + FADE_OUT_DURATION)) * titleCloseScale;
        visual.style.setProperty('--char-delay', `${delay}s`);
        visual.style.setProperty('--char-duration', `${FADE_OUT_DURATION * titleCloseScale}s`);
        visual.style.setProperty('--char-easing', 'cubic-bezier(0.75, 0, 0.75, 0.9)');
        visual.style.setProperty('--char-blur', '0px');
        visual.style.opacity = '1';
      });

      pageWordmark?.setAttribute('aria-hidden', 'false');
      homeWordmarkEl?.setAttribute('aria-hidden', 'true');
    };

    document.addEventListener('header:navigation-commit', (event) => {
      const incoming = (event as CustomEvent<{ header: HTMLElement }>).detail.header;
      const next = incoming.querySelector<HTMLElement>('.header-trigger--start');
      const nextWordmark = next?.querySelector<HTMLElement>('.header-trigger__wordmark--page');
      if (!next || !nextWordmark || !pageWordmark) return;
      invalidateWordmarkRun();
      wordmarkIsOpen = false;
      startTrigger.classList.remove('is-wordmark-swapped');
      const editableWordmark = startTrigger.querySelector('.header-trigger__wordmark--edit');
      const nextEditableWordmark = next.querySelector('.header-trigger__wordmark--edit');
      if (editableWordmark && nextEditableWordmark) editableWordmark.replaceWith(nextEditableWordmark);
      else if (editableWordmark) editableWordmark.remove();
      else if (nextEditableWordmark) wordmarkStack.insertAdjacentElement('afterend', nextEditableWordmark);
      pageWordmark.replaceWith(nextWordmark);
      pageWordmark = nextWordmark;
      pageChars = [...nextWordmark.querySelectorAll<HTMLElement>('.header-trigger__char')];
      pageChars.forEach((char) => { char.style.setProperty('--char-duration', '0s'); char.style.setProperty('--char-delay', '0s'); char.style.setProperty('--char-blur', '0px'); char.style.opacity = '1'; });
      homeChars.forEach((char) => { char.style.setProperty('--char-duration', '0s'); char.style.setProperty('--char-delay', '0s'); char.style.setProperty('--char-blur', '0px'); char.style.opacity = '0'; });
      nextWordmark.setAttribute('aria-hidden', 'false');
      homeWordmarkEl?.setAttribute('aria-hidden', 'true');
      startTrigger.dataset.headerTitleSwap = next.dataset.headerTitleSwap;
      startTrigger.classList.toggle('header-trigger--home', next.classList.contains('header-trigger--home'));
      document.querySelectorAll('.site-header .header-trigger__brand-link').forEach((brand, index) => {
        const nextBrand = incoming.querySelectorAll('.header-trigger__brand-link')[index];
        if (!nextBrand) return;
        const href = nextBrand.getAttribute('href');
        if (href) brand.setAttribute('href', href); else brand.removeAttribute('href');
        brand.className = nextBrand.className;
      });
      const sizer = startTrigger.querySelector('.header-trigger__sizer');
      const nextSizer = next.querySelector('.header-trigger__sizer');
      if (sizer && nextSizer) sizer.replaceChildren(...nextSizer.childNodes);
      titleEntryEnd = Math.max(getFadeOutEnd(pageChars.length), getFadeInEnd(homeChars.length, 0));
      titleCloseScale = 0.18 / titleEntryEnd;
      applyWordmarkKerning();
      const transition = headerSlot?.__vcdTitleTransition;
      const runToken = wordmarkRunToken;
      const finish = (completed: boolean) => {
        if (!completed || runToken !== wordmarkRunToken || (transition && headerSlot?.__vcdTitleTransition !== transition)) return;
        transition?.cleanup();
        if (headerSlot) delete headerSlot.__vcdTitleTransition;
        delete startTrigger.dataset.headerTitlePending;
        navigationOutgoing = false;
        startTrigger.dispatchEvent(new CustomEvent('header:title-ready'));
      };
      if (transition?.finished) void transition.finished.then(finish);
      else finish(true);
    });

    const runWordmarkOpen = () => {
      invalidateWordmarkRun();
      wordmarkIsOpen = true;
      startTrigger.classList.add('is-wordmark-swapped');
      applyWordmarkOpen();
    };

    const runWordmarkClose = () => {
      invalidateWordmarkRun();
      const runToken = wordmarkRunToken;
      wordmarkIsOpen = false;
      applyWordmarkClose();
      window.setTimeout(() => {
        if (runToken !== wordmarkRunToken || navigationOutgoing) return;
        startTrigger.classList.remove('is-wordmark-swapped');
      }, 180 + 32);
    };

    const onWordmarkPointerActive = () => {
      if (isDevEditing()) return;
      if (startTrigger.dataset.headerTitlePending !== undefined || startTrigger.dataset.headerTitleSwap !== 'true') return;
      if (!wordmarkIsOpen) runWordmarkOpen();
    };

    const onWordmarkPointerInactive = () => {
      if (!navigationOutgoing && startTrigger.dataset.headerTitleSwap !== 'true') return;
      if (wordmarkIsOpen) runWordmarkClose();
    };

    document.addEventListener('header:navigation-start', (event) => {
      navigationOutgoing = true;
      startTrigger.dataset.headerTitlePending = '';
      invalidateWordmarkRun();
      headerSlot?.__vcdTitleTransition?.cleanup();
      if (headerSlot) delete headerSlot.__vcdTitleTransition;
      const detail = (event as CustomEvent<{ animateTitle?: boolean; pending?: Record<string, unknown> }>).detail;
      if (detail?.animateTitle === false) return;
      const pending = detail?.pending;
      if (!pending?.targetTitle || !window.__vcdHeaderTitleTransition) return;
      const bridge = window.__vcdHeaderTitleTransition(pending);
      if (bridge && headerSlot) {
        headerSlot.__vcdTitleTransition = bridge;
        document.documentElement.dataset.headerNavigation = '';
      }
    }, true);
    document.addEventListener('header:navigation-cancel', () => {
      navigationOutgoing = false;
      delete startTrigger.dataset.headerTitlePending;
      if (headerSlot?.__vcdTitleTransition) {
        headerSlot.__vcdTitleTransition.cleanup();
        delete headerSlot.__vcdTitleTransition;
      }
      invalidateWordmarkRun();
      wordmarkIsOpen = startTrigger.dataset.menuOpen === 'true' && startTrigger.dataset.headerTitleSwap === 'true';
      startTrigger.classList.toggle('is-wordmark-swapped', wordmarkIsOpen);
      pageChars.forEach((char) => { char.style.setProperty('--char-duration', '0s'); char.style.setProperty('--char-delay', '0s'); char.style.setProperty('--char-blur', '0px'); char.style.opacity = wordmarkIsOpen ? '0' : '1'; });
      homeChars.forEach((char) => { char.style.setProperty('--char-duration', '0s'); char.style.setProperty('--char-delay', '0s'); char.style.setProperty('--char-blur', '0px'); char.style.opacity = wordmarkIsOpen ? '1' : '0'; });
      pageWordmark?.setAttribute('aria-hidden', wordmarkIsOpen ? 'true' : 'false');
      homeWordmarkEl?.setAttribute('aria-hidden', wordmarkIsOpen ? 'false' : 'true');
    });
    document.addEventListener('header:navigation-reveal', () => {
      navigationOutgoing = false;
    });

    startTrigger.addEventListener('header:trigger-open', onWordmarkPointerActive);
    startTrigger.addEventListener('header:trigger-close', onWordmarkPointerInactive);

    if (import.meta.env.DEV) {
      const startBrand = startTrigger.querySelector<HTMLAnchorElement>('.header-trigger__brand-link');
      let startBrandHref = startBrand?.getAttribute('href') ?? '';
      document.addEventListener('header:navigation-commit', (event) => {
        const incoming = (event as CustomEvent<{ header: HTMLElement }>).detail.header;
        startBrandHref = incoming.querySelector('.header-trigger--start .header-trigger__brand-link')?.getAttribute('href') ?? '';
        syncStartBrandForEdit(isDevEditing());
      });
      const syncStartBrandForEdit = (active: boolean) => {
        if (!startBrand) return;
        if (active) {
          startBrand.removeAttribute('href');
          startBrand.setAttribute('tabindex', '0');
          startBrand.setAttribute('role', 'button');
          startBrand.setAttribute('aria-label', 'Open menu');
        } else {
          if (startBrandHref) startBrand.setAttribute('href', startBrandHref);
          startBrand.removeAttribute('tabindex');
          startBrand.removeAttribute('role');
          startBrand.setAttribute('aria-label', 'Home');
        }
      };
      syncStartBrandForEdit(isDevEditing());
      window.addEventListener('vcd:dev-mode-change', ((event: CustomEvent<{ active?: boolean }>) => {
        const active = Boolean(event.detail?.active);
        syncStartBrandForEdit(active);
        if (!active) return;
        startTrigger.dispatchEvent(new CustomEvent('header:request-close'));
        document.dispatchEvent(new CustomEvent('header:force-close'));
      }) as EventListener);
    }

    document.addEventListener('header:force-close', (event) => {
      const preserveNavigation = (event as CustomEvent<{ preserveNavigation?: boolean }>).detail?.preserveNavigation;
      if (preserveNavigation && navigationOutgoing) return;
      if (!preserveNavigation && headerSlot?.__vcdTitleTransition) {
        headerSlot.__vcdTitleTransition.cleanup();
        delete headerSlot.__vcdTitleTransition;
      }
      if (!preserveNavigation) {
        navigationOutgoing = false;
        delete startTrigger.dataset.headerTitlePending;
      }
      invalidateWordmarkRun();
      wordmarkIsOpen = false;
      startTrigger.classList.remove('is-wordmark-swapped');
      pageChars.forEach((char) => {
        char.style.setProperty('--char-duration', '0s');
        char.style.setProperty('--char-delay', '0s');
        char.style.setProperty('--char-blur', '0px');
        char.style.opacity = '1';
      });
      homeChars.forEach((char) => {
        char.style.setProperty('--char-duration', '0s');
        char.style.setProperty('--char-delay', '0s');
        char.style.setProperty('--char-blur', '0px');
        char.style.opacity = '0';
      });
      pageWordmark?.setAttribute('aria-hidden', 'false');
      homeWordmarkEl?.setAttribute('aria-hidden', 'true');
      if (!preserveNavigation) document.documentElement.removeAttribute('data-header-navigation');
    });

    window.addEventListener('vcd:initial-reveal-complete', () => {
      document.documentElement.removeAttribute('data-header-navigation');
    });
  }
}

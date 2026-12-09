import gsap from 'gsap';
import { installPersistentNavigation } from './persistentNavigation';
import { resetImagePreviewUpgrade } from '../lib/imagePreviewUpgrade';
import { bindExternalLinks } from '../lib/externalLinks';
import { releaseSpinnerTug, tugSpinner } from '../lib/spinnerTug';
import { frameArrival, frameArrived, frameRevealTuning, holdFrame, liftEarly, markFrameReady, navigationSamples, THUMB_BYTES_ESTIMATE } from '../lib/frameReveal';
import { bindImagePreviewUpgrade, openImagePreviewUpgrade } from '../lib/imagePreviewUpgrade';

export function mountPageVeil() {
  bindExternalLinks();

  const overlay = document.getElementById('transition-overlay');
  const spinner = overlay?.nextElementSibling?.querySelector<SVGSVGElement>('.loading-spinner');
  if (overlay && spinner) {
    let loading = overlay.dataset.loading === 'true';
    new MutationObserver(() => {
      if (loading === (overlay.dataset.loading === 'true')) return;
      loading = !loading;
      if (loading) {
        releaseSpinnerTug(spinner);
        spinner.querySelectorAll('rect').forEach((spoke) => spoke.getAnimations().forEach((animation) => { animation.currentTime = 0; }));
        return;
      }
      const name = document.querySelector('#site-wrapper > [data-site-page="home"] .site-masthead__name');
      if (name) tugSpinner(spinner, name.querySelector('.home-enter-word') ?? name);
    }).observe(overlay, { attributeFilter: ['data-loading'] });
  }
  const visibleTransition = document.documentElement.dataset.devTransition === 'visible';
  const initialRevealState = overlay?.dataset.vcdInitialReveal;
  bindImagePreviewUpgrade();
  if (initialRevealState === 'running') {
    window.addEventListener('vcd:initial-reveal-complete', () => openImagePreviewUpgrade(), { once: true });
  } else if (initialRevealState === 'complete') {
    openImagePreviewUpgrade();
  }
  if (!overlay) {
    openImagePreviewUpgrade();
  }

  const REVEAL_EASE = 'power1.out';
  const MAX_WAIT_MS = 4000;
  const emitTransitionMilestone = (name: string, detail: Record<string, unknown> = {}) => {
    try {
      const mark = performance?.mark;
      if (typeof mark === 'function') {
        try {
          mark.call(performance, `vcd:${name}`, { detail });
        } catch {
          mark.call(performance, `vcd:${name}`);
        }
      }
    } catch {
    }
  };
  emitTransitionMilestone('transition-script-start');

  const isInViewport = (el: Element) => {
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const frame = el.closest('.project-crop-clip, .project-image-grid__frame');
    let rect: { left: number; top: number; right: number; bottom: number } = (frame || el).getBoundingClientRect();
    const intersect = (left: number, top: number, right: number, bottom: number) => {
      const next = {
        left: Math.max(rect.left, left), top: Math.max(rect.top, top),
        right: Math.min(rect.right, right), bottom: Math.min(rect.bottom, bottom),
      };
      if (next.right <= next.left || next.bottom <= next.top) return false;
      rect = next;
      return true;
    };
    if (!intersect(0, 0, vw, vh)) return false;
    for (let current: Element | null = el; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const overflowX = style.overflowX || style.overflow;
      const overflowY = style.overflowY || style.overflow;
      const ancestorRect = current.getBoundingClientRect();
      const clipX = ['hidden', 'clip', 'auto', 'scroll'].includes(overflowX);
      const clipY = ['hidden', 'clip', 'auto', 'scroll'].includes(overflowY);
      if (current !== el && (clipX || clipY)) {
        if (!intersect(
          clipX ? ancestorRect.left : rect.left,
          clipY ? ancestorRect.top : rect.top,
          clipX ? ancestorRect.right : rect.right,
          clipY ? ancestorRect.bottom : rect.bottom,
        )) return false;
      }
    }
    return true;
  };

  const watchInitialEarlyLift = () => {
    if (overlay?.dataset.vcdInitialReveal !== 'running') return;
    const deadline = Number(overlay.dataset.vcdGraceDeadline);
    if (deadline) {
      const pending = Array.from(document.querySelectorAll('img'))
        .filter((img) => !img.closest('[data-page-reveal-defer]') && !(img.complete && img.naturalWidth > 0) && isInViewport(img));
      const left = deadline - performance.now();
      if (!pending.length || left <= 0) return;
      if (liftEarly(navigationSamples(0), pending.length * THUMB_BYTES_ESTIMATE, left)) {
        window.dispatchEvent(new Event('vcd:reveal-early'));
        return;
      }
    }
    setTimeout(watchInitialEarlyLift, 100);
  };
  watchInitialEarlyLift();

  let generation = 0;
  let activeTween: gsap.core.Tween | null = null;
  let revealAnimation: Animation | null = null;
  let readinessAbort: AbortController | null = null;
  let readinessCleanup: (() => void) | null = null;
  let navigationWatchdog: ReturnType<typeof setTimeout> | null = null;
  let destinationLocked = false;
  let suspended = false;
  let navigationStartedAt = 0;

  const invalidate = () => {
    if (overlay?.dataset.vcdInitialReveal === 'running') {
      overlay.dataset.vcdInitialReveal = 'cancelled';
      overlay.getAnimations().forEach((a) => a.cancel());
    }
    generation += 1;
    revealAnimation?.cancel();
    revealAnimation = null;
    activeTween?.kill();
    activeTween = null;
    readinessAbort?.abort();
    readinessAbort = null;
    readinessCleanup?.();
    readinessCleanup = null;
    if (navigationWatchdog !== null) {
      clearTimeout(navigationWatchdog);
      navigationWatchdog = null;
    }
    destinationLocked = false;
  };

  const waitForReadiness = (signal: AbortSignal) => {
    let settled = false;
    let releaseReason: 'resources' | 'aborted' = 'resources';
    const cleanups: Array<() => void> = [];
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const settle = (reason: 'resources' | 'aborted' = 'resources') => {
      if (settled) return;
      settled = true;
      releaseReason = reason;
      for (const cleanup of cleanups) cleanup();
      resolveReady();
    };
    const onAbort = () => settle('aborted');
    signal.addEventListener('abort', onAbort, { once: true });
    cleanups.push(() => signal.removeEventListener('abort', onAbort));

    const waits: Promise<unknown>[] = [];
    const layoutReady = new Promise<void>((resolve) => {
      if (document.documentElement.dataset.introLayoutReady === 'true') { resolve(); return; }
      const ready = () => { window.removeEventListener('vcd:intro-layout-ready', ready); resolve(); };
      window.addEventListener('vcd:intro-layout-ready', ready, { once: true });
      cleanups.push(() => window.removeEventListener('vcd:intro-layout-ready', ready));
    });
    let thumbIndex = 0;
    const frameImages: HTMLImageElement[] = [];
    void layoutReady.then(() => {
      if (signal.aborted || settled) return;
      document.body?.getBoundingClientRect();
      const faces = typeof document.fonts?.[Symbol.iterator] === 'function'
        ? Array.from(document.fonts).filter((face) => face.status !== 'unloaded')
        : [];
      waits.push(Promise.all(faces.map((face) => Promise.resolve(face.loaded).catch(() => undefined))).then(() => {
        if (signal.aborted || settled) return;
        document.body?.getBoundingClientRect();
        emitTransitionMilestone('fonts-ready');
        window.dispatchEvent(new Event('vcd:intro-layout-sync'));
      }));
      const readinessImages = Array.from(document.querySelectorAll('img')).filter(isInViewport).sort((a, b) => { const ar = a.getBoundingClientRect(); const br = b.getBoundingClientRect(); return ar.top - br.top || ar.left - br.left; });
      for (const img of readinessImages) {
        img.loading = 'eager';
        const currentThumbIndex = thumbIndex++;
        frameImages.push(img);
        void frameArrival(img).then(() => emitTransitionMilestone('thumb-ready', { index: currentThumbIndex + 1 }));
      }
      const readinessRoots = Array.from(document.querySelectorAll<HTMLElement>('[data-page-reveal-ready]')).filter(isInViewport);
      for (const root of readinessRoots) {
        waits.push(new Promise<void>((resolve) => {
          if (root.dataset.pageRevealReady === 'true') { resolve(); return; }
          let finished = false;
          const done = () => {
            if (finished || root.dataset.pageRevealReady !== 'true') return;
            finished = true;
            root.removeEventListener('vcd:page-reveal-ready', done);
            signal.removeEventListener('abort', onAbort);
            resolve();
          };
          const onAbort = () => {
            if (finished) return;
            finished = true;
            root.removeEventListener('vcd:page-reveal-ready', done);
            signal.removeEventListener('abort', onAbort);
            resolve();
          };
          root.addEventListener('vcd:page-reveal-ready', done);
          signal.addEventListener('abort', onAbort);
          cleanups.push(() => { root.removeEventListener('vcd:page-reveal-ready', done); signal.removeEventListener('abort', onAbort); });
          done();
        }));
      }
      const graceOver = () => new Promise<void>((resolve) => {
        if (signal.aborted || settled) { resolve(); return; }
        emitTransitionMilestone('page-ready');
        const deadline = performance.now() + frameRevealTuning().grace;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const check = () => {
          timer = null;
          const pending = frameImages.filter((img) => !frameArrived(img));
          const left = deadline - performance.now();
          if (signal.aborted || settled || !pending.length || left <= 0) { resolve(); return; }
          if (liftEarly(navigationSamples(navigationStartedAt), pending.length * THUMB_BYTES_ESTIMATE, left)) {
            emitTransitionMilestone('early-lift', { pending: pending.length });
            resolve();
            return;
          }
          timer = setTimeout(check, Math.min(100, left));
        };
        cleanups.push(() => { if (timer !== null) clearTimeout(timer); });
        void Promise.all(frameImages.map(frameArrival)).then(() => { if (timer !== null) { clearTimeout(timer); check(); } });
        check();
      });
      Promise.all(waits).then(graceOver, graceOver).then(() => settle('resources'));
    });
    return { ready, cleanup: settle, frameImages, get releaseReason() { return releaseReason; } };
  };

  const waitForPaint = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      let first: number | null = null;
      let second: number | null = null;
      const finish = () => {
        if (first !== null) cancelAnimationFrame(first);
        if (second !== null) cancelAnimationFrame(second);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      first = requestAnimationFrame(() => {
        second = requestAnimationFrame(finish);
      });
      signal.addEventListener('abort', finish, { once: true });
    });

  const revealPage = async () => {
    if (!overlay || suspended) return;
    invalidate();
    const current = generation;
    const controller = new AbortController();
    let revealAnnounced = false;
    let incomingAnimation: Animation | null = null;
    readinessAbort = controller;
    overlay.style.animation = 'none';
    overlay.hidden = visibleTransition;
    overlay.style.opacity = visibleTransition ? '0' : '1';
    if (!visibleTransition) overlay.dataset.loading = 'true';
    try {
      const wait = waitForReadiness(controller.signal);
      readinessCleanup = wait.cleanup;
      const readiness = wait.ready.then(() => emitTransitionMilestone('readiness-satisfied', {
        release: wait.releaseReason,
      }));
      await readiness;
      if (current !== generation || suspended) return;
      readinessCleanup?.();
      readinessCleanup = null;
      if (!visibleTransition) {
        incomingAnimation = overlay.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: 250, easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)', fill: 'forwards' },
        );
        revealAnimation = incomingAnimation;
        void incomingAnimation.finished.catch(() => undefined);
        incomingAnimation.pause();
        incomingAnimation.currentTime = 0;
      }
      wait.frameImages.forEach(holdFrame);
      await waitForPaint(controller.signal);
      if (current !== generation || suspended) return;
      emitTransitionMilestone('opaque-paint');
      emitTransitionMilestone('fade-authorized');
      if (visibleTransition) delete overlay.dataset.loading;
      revealAnnounced = true;
      document.dispatchEvent(new Event('header:navigation-reveal'));
      if (incomingAnimation) {
        delete overlay.dataset.loading;
        incomingAnimation.play();
        await incomingAnimation.ready;
        if (current !== generation || suspended) return;
        incomingAnimation.startTime = performance.now();
        emitTransitionMilestone('veil-fade-start');
        await waitForPaint(controller.signal);
        if (current !== generation || suspended) return;
      }
      readinessAbort = null;
      emitTransitionMilestone('preview-gate-open');
      openImagePreviewUpgrade();
      if (visibleTransition) {
        overlay.style.opacity = '0';
        emitTransitionMilestone('veil-fade-start');
        emitTransitionMilestone('veil-fade-end');
        overlay.dataset.vcdInitialReveal = 'complete';
        document.documentElement.removeAttribute('data-site-veil');
        window.dispatchEvent(new Event('vcd:initial-reveal-complete'));
        return;
      }
      await incomingAnimation?.finished;
      if (current !== generation || suspended) return;
      overlay.style.opacity = '0';
      if (revealAnimation === incomingAnimation) revealAnimation = null;
      incomingAnimation?.cancel();
      emitTransitionMilestone('veil-fade-end');
      overlay.hidden = true;
      document.documentElement.removeAttribute('data-site-veil');
      overlay.dataset.vcdInitialReveal = 'complete';
      window.dispatchEvent(new Event('vcd:initial-reveal-complete'));
    } catch {
      document.documentElement.removeAttribute('data-site-veil');
      if (current === generation) {
        if (incomingAnimation && revealAnimation === incomingAnimation) {
          revealAnimation.cancel();
          revealAnimation = null;
        }
        controller.abort();
        readinessCleanup?.();
        readinessCleanup = null;
        readinessAbort = null;
        delete overlay.dataset.loading;
        if (!revealAnnounced) document.dispatchEvent(new Event('header:navigation-reveal'));
        overlay.style.opacity = '0';
        overlay.hidden = true;
        overlay.dataset.vcdInitialReveal = 'complete';
        window.dispatchEvent(new Event('vcd:initial-reveal-complete'));
      }
    }
  };

  if (!initialRevealState) void revealPage();

  const clearHeaderNavigationState = () => {
    document.dispatchEvent(new CustomEvent('header:navigation-cancel'));
    document.documentElement.removeAttribute('data-header-navigation');
  };

  window.addEventListener('vcd:initial-reveal-complete', () => {
    document.documentElement.removeAttribute('data-site-masthead-veiled');
  });
  if (initialRevealState === 'complete') document.documentElement.removeAttribute('data-site-masthead-veiled');

  const revealWithoutVeil = () => {
    invalidate();
    overlay!.style.animation = 'none';
    overlay!.style.opacity = '0';
    overlay!.hidden = true;
    delete overlay!.dataset.loading;
    overlay!.dataset.vcdInitialReveal = 'complete';
    bindImagePreviewUpgrade();
    emitTransitionMilestone('preview-gate-open');
    openImagePreviewUpgrade();
    window.dispatchEvent(new Event('vcd:initial-reveal-complete'));
  };

  installPersistentNavigation({
    cover: () => {
      navigationStartedAt = performance.now();
      const startOpacity = overlay!.hidden ? 0 : Number(getComputedStyle(overlay!).opacity);
      invalidate();
      delete overlay!.dataset.loading;
      overlay!.style.animation = 'none';
      overlay!.hidden = visibleTransition;
      return new Promise<void>((resolve) => {
        if (visibleTransition) { resolve(); return; }
        activeTween = gsap.fromTo(overlay!, { opacity: startOpacity }, {
          opacity: 1,
          duration: 0.25,
          ease: REVEAL_EASE,
          onComplete: () => { overlay!.dataset.loading = 'true'; resolve(); },
          onInterrupt: resolve,
        });
      });
    },
    reveal: (skipVeil = false) => { if (skipVeil) revealWithoutVeil(); else { bindImagePreviewUpgrade(); void revealPage(); } },
    cancel: (skipVeil = false) => { clearHeaderNavigationState(); if (skipVeil) revealWithoutVeil(); else void revealPage(); },
    beforeSwap: resetImagePreviewUpgrade,
    holdFrames: () => Array.from(document.querySelectorAll('img')).filter(isInViewport).forEach((img) => {
      img.loading = 'eager';
      if (img.complete && img.naturalWidth > 0) markFrameReady(img, false);
      else holdFrame(img);
    }),
  });

  const transitionLinks = new WeakSet<HTMLAnchorElement>();
  const bindPageTransitionLinks = () => {
    document.querySelectorAll('a').forEach((link) => {
      const anchor = link as HTMLAnchorElement;
      if (transitionLinks.has(anchor)) return;
      transitionLinks.add(anchor);
      link.addEventListener('click', (e) => {
        const explicitTransition = anchor.hasAttribute('data-page-transition');
        if (!explicitTransition && document.querySelector('[name="astro-view-transitions-enabled"]')) return;
        if (
          e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
        ) return;
        const rawHref = anchor.getAttribute('href');
        if (!rawHref || anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
        let target: URL;
        try {
          target = new URL(rawHref, window.location.href);
        } catch {
          return;
        }
        if (!['http:', 'https:'].includes(target.protocol) || target.href.includes('#')) return;
        if (target.origin !== window.location.origin && !explicitTransition) return;
        if (!overlay) return;
        e.preventDefault();
        if (suspended || destinationLocked) return;
        invalidate();
        delete overlay.dataset.loading;
        const current = generation;
        destinationLocked = true;
        if (visibleTransition) target.searchParams.set('dev-transition', 'visible');
        overlay.style.animation = 'none';
        const navigate = () => {
          if (current !== generation || !destinationLocked) return;
          try {
            navigationWatchdog = setTimeout(() => {
              if (current !== generation) return;
              clearHeaderNavigationState();
              void revealPage();
            }, MAX_WAIT_MS);
            window.location.href = target.href;
          } catch {
            clearHeaderNavigationState();
            void revealPage();
          }
        };
        const finishExit = () => {
          if (current !== generation || !destinationLocked) return;
          if (!visibleTransition) overlay.dataset.loading = 'true';
          navigate();
        };
        if (visibleTransition) { finishExit(); return; }
        try {
          const startOpacity = overlay.hidden ? 0 : Number(getComputedStyle(overlay).opacity);
          overlay.hidden = false;
          activeTween = gsap.fromTo(overlay, { opacity: startOpacity }, {
            opacity: 1,
            duration: 0.25,
            ease: REVEAL_EASE,
            onComplete: finishExit,
          });
        } catch {
          clearHeaderNavigationState();
          navigate();
        }
      });
    });
  };
  bindPageTransitionLinks();
  document.addEventListener('astro:page-load', bindPageTransitionLinks);

  window.addEventListener('pagehide', () => {
    invalidate();
    if (overlay) delete overlay.dataset.loading;
    suspended = true;
  });

  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    suspended = false;
    void revealPage();
  });
}

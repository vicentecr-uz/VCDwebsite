import { trackEvent } from '../lib/analytics';
import { createPageScope } from '../lib/pageLifecycle';
import {
  focalRowIndex,
  kickCushionSpring,
  smoothScrollVelocity,
  stepCushionSpring,
  type CushionState,
} from '../lib/homeMotion';
import { HOME_BIO_TOGGLE_EVENT } from './homeBio';
import { clampStageDelay } from '../lib/listingStage.mjs';
import { homeStageRatioVars } from '../lib/homeStageRatio.mjs';

export type HomeStageController = {
  activate(slug: string, options?: { instant?: boolean }): void;
  pin(slug: string | null): void;
  refresh(slug: string): void;
  readonly activeSlug: string;
  destroy(): void;
};

type StageMedia = { mode: 'image' | 'video' | 'sequence'; video: string; delay: number };

const CROSSFADE_MS = 520;
const CROSSFADE_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';
const REDUCED_FADE_MS = 200;
const ENTER_FILTER = 'blur(12px) brightness(1.18) contrast(0.86)';
const DECODE_WAIT_MS = 400;
const AUTO_ADVANCE_MS = 5000;
const HOVER_INTENT_MS = 80;
const PREVIEW_DWELL_MS = 600;
const HOVER_GROUP_MS = 300;
const TOUCH_HOVER_MS = 50;
const SCROLL_HOVER_MS = 120;
const INLINE_VIDEO_BLOCKED_KEY = 'vcd:stage-inline-video-blocked';
const FOCUS_HANDOFF_PX = 16;
const FOCUS_HYSTERESIS_PX = 8;
const SCROLL_END_MS = 150;
const FOCUS_ENGAGE_PX = 48;

let mounted: HomeStageController | null = null;

export const currentHomeStage = () => mounted;

const pathOf = (value: string) => new URL(value, window.location.href).pathname.replace(/\/+$/, '') || '/';

export function mountHomeStage(root: HTMLElement): HomeStageController {
  const scope = createPageScope();
  const frame = root.querySelector<HTMLElement>('[data-site-stage]');
  const sticky = root.querySelector<HTMLElement>('[data-home-stage]');
  const rail = root.querySelector<HTMLElement>('[data-site-rail-body]');
  const bio = root.querySelector<HTMLElement>('[data-home-bio]');
  const desktop = window.matchMedia('(min-width: 56em)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const animations = new WeakMap<HTMLElement, Animation[]>();
  const pinnedStage = () => desktop.matches || root.dataset.variant !== 'split';

  const rows = () => [...root.querySelectorAll<HTMLElement>('[data-site-row]')].filter((row) => row.getClientRects().length > 0);
  const slides = () => [...(frame?.querySelectorAll<HTMLElement>('[data-stage-slide]') ?? [])];
  const slideFor = (slug: string) => slides().find((slide) => slide.dataset.stageSlide === slug);
  const innerOf = (slide: HTMLElement) => slide.querySelector<HTMLElement>('[data-stage-inner]');
  const rowOf = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-site-row]') : null;

  let activeSlug = '';
  let shownSlug = '';
  let pinned: string | null = null;
  let request = 0;
  let layer = 1;
  let videoTimer = 0;
  let mediaTicket = 0;
  let autoTimer = 0;
  let hoverTimer = 0;
  let previewTimer = 0;
  let hoveredRow: HTMLElement | null = null;
  let hoverGroupUntil = 0;
  let hoverSuspended = false;
  let lastTouchAt = Number.NEGATIVE_INFINITY;
  let lastScrollAt = Number.NEGATIVE_INFINITY;
  let pointerInRail = false;
  let pointerInStage = false;
  let focusInRail = false;
  let scrollFrame = 0;
  let scrollEndTimer = 0;
  let previousY = window.scrollY;
  let previousAt = performance.now();
  let velocity = 0;
  let stuck = false;
  let focusEngaged = false;
  let spring: CushionState = { y: 0, v: 0 };
  let springFrame = 0;
  let springAt = 0;
  let inlineVideoBlocked = (() => {
    try { return sessionStorage.getItem(INLINE_VIDEO_BLOCKED_KEY) === '1'; } catch { return false; }
  })();

  const cancelAnimations = (slide: HTMLElement) => {
    animations.get(slide)?.forEach((animation) => animation.cancel());
    animations.delete(slide);
  };

  const readMedia = (slide: HTMLElement): StageMedia => {
    const { stageMode, stageVideo = '', stageDelay } = slide.dataset;
    return {
      mode: (stageMode === 'video' || stageMode === 'sequence') && stageVideo && !inlineVideoBlocked ? stageMode : 'image',
      video: stageVideo,
      delay: clampStageDelay(stageDelay),
    };
  };

  const keepsVideo = (slide: HTMLElement) => readMedia(slide).mode === 'video' && !reducedMotion.matches;
  const showsStill = (media: StageMedia) => media.mode === 'image'
    || reducedMotion.matches
    || (media.mode === 'sequence' && document.documentElement.classList.contains('is-dev-mode'));

  const rest = (slide: HTMLElement) => {
    cancelAnimations(slide);
    slide.removeAttribute('data-leaving');
    slide.style.zIndex = '';
    const video = slide.hasAttribute('data-active') ? null : slide.querySelector('video');
    if (!video) return;
    const poster = slide.querySelector('.home-proto-poster');
    const fades = poster && getComputedStyle(poster).opacity === '1';
    if (!keepsVideo(slide) || fades) video.removeAttribute('data-visible');
    if (fades) scope.timeout(() => { if (!slide.hasAttribute('data-active') && video.readyState > 0) video.currentTime = 0; }, 420);
    else if (keepsVideo(slide) && video.readyState > 0) video.currentTime = 0;
  };

  const columns = root.matches('.home-columns') ? root : root.querySelector<HTMLElement>('.home-columns');
  let frameFlips: Animation[] = [];
  let morphToken = 0;

  const windowEl = frame?.querySelector<HTMLElement>('.home-stage__stack') ?? null;
  const hasOutline = (slide: HTMLElement | undefined) =>
    slide?.querySelector<HTMLElement>(':scope > .home-stage__media')?.getAttribute('data-image-outline') === 'true';

  const slideRadius = (slide: HTMLElement | undefined) => {
    const media = slide?.querySelector<HTMLElement>(':scope > .home-stage__media');
    if (!media || media.getAttribute('data-image-rounded') !== 'true') return 0;
    const parsed = Number.parseFloat(getComputedStyle(media).borderTopLeftRadius);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const cancelFlip = () => {
    morphToken += 1;
    frameFlips.forEach((animation) => animation.cancel());
    frameFlips = [];
    if (frame) {
      if (frame.hasAttribute('data-morphing')) {
        frame.setAttribute('data-morph-settle', '');
        frame.removeAttribute('data-morphing');
        requestAnimationFrame(() => requestAnimationFrame(() => frame.removeAttribute('data-morph-settle')));
      }
      if (frame.style.width) frame.style.width = '';
      if (frame.style.height) frame.style.height = '';
      if (frame.style.aspectRatio) frame.style.aspectRatio = '';
    }
  };

  const applyRatio = (slide: HTMLElement, outgoing: HTMLElement | undefined, animate: boolean) => {
    if (!columns || !frame) return;
    let ratios;
    try { ratios = JSON.parse(slide.dataset.stageRatio ?? ''); } catch { return; }
    const set = () => homeStageRatioVars(ratios).forEach(([name, value]) => columns.style.setProperty(name, value));
    if (!animate || typeof frame.animate !== 'function') {
      cancelFlip();
      set();
      return;
    }
    const wasMorphing = frame.hasAttribute('data-morphing');
    const fromRect = frame.getBoundingClientRect();
    const liveWindow = wasMorphing && windowEl ? getComputedStyle(windowEl) : null;
    const fromW = Number.parseFloat(liveWindow?.width ?? '') || fromRect.width;
    const fromH = Number.parseFloat(liveWindow?.height ?? '') || fromRect.height;
    const fromRadius = liveWindow ? Number.parseFloat(liveWindow.borderTopLeftRadius) || 0 : slideRadius(outgoing);
    const fromOutline = liveWindow && windowEl
      ? Number.parseFloat(getComputedStyle(windowEl, '::after').opacity) || 0
      : hasOutline(outgoing) ? 1 : 0;
    const fromHost = sticky?.getBoundingClientRect().height ?? 0;
    cancelFlip();
    set();

    const toRect = frame.getBoundingClientRect();
    const toW = toRect.width;
    const toH = toRect.height;
    const toHost = sticky?.getBoundingClientRect().height ?? 0;
    if (toW < 1 || toH < 1 || (Math.abs(fromW - toW) < 0.5 && Math.abs(fromH - toH) < 0.5)) return;

    const toRadius = slideRadius(slide);
    const boxW = Math.max(fromW, toW);
    const boxH = Math.max(fromH, toH);
    const needsFrameBox = Math.abs(boxW - toW) >= 0.5 || Math.abs(boxH - toH) >= 0.5;
    const toOutline = hasOutline(slide) ? 1 : 0;
    const timing: KeyframeAnimationOptions = { duration: CROSSFADE_MS, easing: CROSSFADE_EASING, fill: 'forwards' };
    const token = morphToken;

    frame.setAttribute('data-morphing', '');
    if (needsFrameBox) {
      frame.style.width = `${boxW}px`;
      frame.style.height = `${boxH}px`;
      frame.style.aspectRatio = 'auto';
    }

    const windowAnim = windowEl?.animate(
      [
        { width: `${fromW}px`, height: `${fromH}px`, borderRadius: `${fromRadius}px` },
        { width: `${toW}px`, height: `${toH}px`, borderRadius: `${toRadius}px` },
      ],
      timing,
    );
    frameFlips = windowAnim ? [windowAnim] : [];
    if (windowEl && (fromOutline || toOutline)) {
      for (const pseudoElement of ['::before', '::after']) {
        frameFlips.push(windowEl.animate(
          [{ opacity: fromOutline }, { opacity: toOutline }],
          { ...timing, pseudoElement } as KeyframeAnimationOptions,
        ));
      }
    }

    if (sticky && !desktop.matches) {
      const style = getComputedStyle(sticky);
      const inset = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      frameFlips.push(sticky.animate(
        [{ height: `${fromHost - inset}px` }, { height: `${toHost - inset}px` }],
        { duration: CROSSFADE_MS, easing: CROSSFADE_EASING },
      ));
    }

    const start = document.timeline?.currentTime ?? null;
    if (start !== null) frameFlips.forEach((animation) => { animation.startTime = start; });

    (windowAnim ?? frameFlips[0]).onfinish = () => {
      if (morphToken !== token) return;
      cancelFlip();
    };
  };

  const reveal = (slug: string, previous: string, instant: boolean) => {
    const target = slideFor(slug);
    if (!target) return;
    const outgoing = previous && previous !== slug ? slideFor(previous) : undefined;
    applyRatio(target, outgoing, !instant && Boolean(previous) && previous !== slug && !reducedMotion.matches);
    layer += 1;
    const token = layer;
    slides().forEach((slide) => slide.toggleAttribute('data-active', slide === target));

    if (instant || typeof target.animate !== 'function') {
      slides().forEach(rest);
      return;
    }
    const reduced = reducedMotion.matches;

    rest(target);
    target.style.zIndex = String(token);

    if (outgoing) {
      outgoing.setAttribute('data-leaving', '');
      const leaving = [reduced
        ? outgoing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: REDUCED_FADE_MS, easing: 'ease-out', fill: 'forwards' })
        : outgoing.animate(
          [{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.45 }, { opacity: 0, offset: 1 }],
          { duration: Math.round(CROSSFADE_MS * 0.9), easing: 'ease-out', fill: 'forwards' },
        )];
      const outgoingInner = reduced ? null : innerOf(outgoing);
      if (outgoingInner) {
        leaving.push(outgoingInner.animate(
          [{ transform: 'scale(1)', filter: 'blur(0px)' }, { transform: 'scale(0.985)', filter: 'blur(8px)' }],
          { duration: Math.round(CROSSFADE_MS * 0.85), easing: CROSSFADE_EASING, fill: 'forwards' },
        ));
      }
      animations.set(outgoing, [...(animations.get(outgoing) ?? []), ...leaving]);
    }

    const fade = target.animate([{ opacity: 0 }, { opacity: 1 }], reduced
      ? { duration: REDUCED_FADE_MS, easing: 'ease-out' }
      : { duration: Math.round(CROSSFADE_MS * 0.85), easing: CROSSFADE_EASING });
    const entering = [fade];
    const targetInner = reduced ? null : innerOf(target);
    if (targetInner) {
      const enterFilter = getComputedStyle(target).getPropertyValue('--media-enter-filter').trim() || ENTER_FILTER;
      entering.push(targetInner.animate(
        [
          { transform: 'scale(1.03)', filter: enterFilter },
          { transform: 'scale(1)', filter: 'blur(0px) brightness(1) contrast(1)' },
        ],
        { duration: CROSSFADE_MS, easing: CROSSFADE_EASING },
      ));
    }
    animations.set(target, entering);
    fade.onfinish = () => {
      if (layer !== token) return;
      slides().forEach((slide) => {
        if (slide !== target) rest(slide);
      });
    };
  };

  const entered = (element: Element) =>
    Promise.allSettled(element.closest('[data-home-enter]')?.getAnimations().map((animation) => animation.finished) ?? []);

  const stopVideos = () => {
    mediaTicket += 1;
    window.clearTimeout(videoTimer);
    videoTimer = 0;
    frame?.querySelectorAll<HTMLVideoElement>('video').forEach((video) => {
      video.pause();
      const slide = video.closest<HTMLElement>('[data-stage-slide]');
      if (!slide || !(slide.hasAttribute('data-leaving') || keepsVideo(slide))) video.removeAttribute('data-visible');
    });
  };

  const applyMedia = (slug: string) => {
    stopVideos();
    const slide = slideFor(slug);
    const host = slide && innerOf(slide);
    if (!slide || !host) return;
    const media = readMedia(slide);
    let video = slide.querySelector<HTMLVideoElement>('video');
    if (showsStill(media)) {
      const stale = video;
      if (stale) scope.timeout(() => { if (showsStill(readMedia(slide))) stale.remove(); }, 420);
      return;
    }
    if (!video) {
      const created = document.createElement('video');
      created.className = 'home-stage__video';
      created.muted = true;
      created.loop = true;
      created.playsInline = true;
      created.preload = 'metadata';
      created.setAttribute('muted', '');
      created.setAttribute('playsinline', '');
      created.disablePictureInPicture = true;
      created.disableRemotePlayback = true;
      scope.listen(created, 'webkitbeginfullscreen', () => {
        inlineVideoBlocked = true;
        try { sessionStorage.setItem(INLINE_VIDEO_BLOCKED_KEY, '1'); } catch {}
        (created as HTMLVideoElement & { webkitExitFullscreen?: () => void }).webkitExitFullscreen?.();
        frame?.querySelectorAll('video').forEach((stale) => { stale.pause(); stale.remove(); });
      });
      scope.listen(created, 'playing', () => {
        if (shownSlug === slug && !created.paused) created.dataset.visible = 'true';
      });
      host.append(created);
      video = created;
    }
    if (video.getAttribute('src') !== media.video) {
      video.src = media.video;
      video.poster = slide.dataset.stagePoster ?? '';
    }
    if (media.mode === 'video') video.dataset.visible = 'true';
    const player = video;
    const play = () => {
      videoTimer = 0;
      if (shownSlug !== slug) return;
      if (player.readyState > 0) player.currentTime = 0;
      void player.play().catch(() => {});
    };
    if (media.mode === 'video') return play();
    const ticket = ++mediaTicket;
    void entered(slide).then(() => {
      if (ticket === mediaTicket && shownSlug === slug) videoTimer = window.setTimeout(play, media.delay * 1000);
    });
  };

  const decoded = (slide: HTMLElement) => {
    const image = slide.querySelector<HTMLImageElement>('img');
    if (!image || (image.complete && image.naturalWidth > 0) || typeof image.decode !== 'function') return null;
    image.loading = 'eager';
    return Promise.race([
      image.decode().catch(() => undefined),
      new Promise<void>((resolve) => { scope.timeout(resolve, DECODE_WAIT_MS); }),
    ]);
  };

  const activate = (slug: string, options: { instant?: boolean } = {}) => {
    const target = slideFor(slug);
    const instant = options.instant === true;
    if (!target || (slug === activeSlug && !instant)) return;
    activeSlug = slug;
    rows().forEach((row) => row.toggleAttribute('data-active', row.dataset.siteRow === slug));
    request += 1;
    const token = request;
    const show = () => {
      if (token !== request) return;
      reveal(slug, shownSlug, instant);
      shownSlug = slug;
      applyMedia(slug);
    };
    const pending = instant ? null : decoded(target);
    if (pending) void pending.then(show);
    else show();
  };

  const follow = (slug: string | undefined, instant = false) => {
    if (slug && pinned === null) activate(slug, { instant });
  };

  const clearHoverIntent = () => {
    window.clearTimeout(hoverTimer);
    window.clearTimeout(previewTimer);
    hoverTimer = 0;
  };

  const preview = (slug: string | undefined) => {
    follow(slug);
    if (slug) previewTimer = scope.timeout(() => trackEvent('home-project-preview', { project: slug }), PREVIEW_DWELL_MS);
  };

  const enterRow = (row: HTMLElement) => {
    if (hoverSuspended) return;
    const now = performance.now();
    if (now - lastTouchAt < TOUCH_HOVER_MS || now - lastScrollAt < SCROLL_HOVER_MS) return;
    clearHoverIntent();
    const slug = row.dataset.siteRow;
    if (now < hoverGroupUntil) {
      hoverGroupUntil = now + HOVER_GROUP_MS;
      preview(slug);
      return;
    }
    hoverTimer = window.setTimeout(() => {
      hoverTimer = 0;
      hoverGroupUntil = performance.now() + HOVER_GROUP_MS;
      preview(slug);
    }, HOVER_INTENT_MS);
  };

  const suspendHover = (suspended: boolean) => {
    hoverSuspended = suspended;
    rail?.toggleAttribute('data-hover-suspended', suspended);
  };

  const leaveRow = () => {
    if (hoverSuspended && !bio?.hasAttribute('data-animating')) suspendHover(false);
    clearHoverIntent();
    hoverGroupUntil = performance.now() + HOVER_GROUP_MS;
  };

  const autoAdvancePaused = () =>
    (!desktop.matches && focusEngaged) || reducedMotion.matches || document.hidden || pinned !== null
    || pointerInRail || pointerInStage || focusInRail || bio?.hasAttribute('data-animating') || !pinnedStage();

  const restartAutoAdvance = () => {
    window.clearInterval(autoTimer);
    if (frame?.closest('[data-home-enter]')?.getAnimations().length) {
      void entered(frame).then(restartAutoAdvance);
      return;
    }
    autoTimer = window.setInterval(() => {
      if (frame?.closest('[data-home-enter]')?.getAnimations().length) return restartAutoAdvance();
      if (autoAdvancePaused()) return;
      const covers = slides()
        .filter((slide) => slide.dataset.stageKind === 'cover')
        .map((slide) => slide.dataset.stageSlide ?? '');
      if (covers.length < 2) return;
      activate(covers[(covers.indexOf(activeSlug) + 1) % covers.length]);
    }, AUTO_ADVANCE_MS);
  };

  const offsetFrame = (y: number) => {
    if (frame) frame.style.transform = Math.abs(y) < 0.05 ? '' : `translate3d(0, ${y.toFixed(2)}px, 0)`;
  };

  const stopSpring = () => {
    cancelAnimationFrame(springFrame);
    springFrame = 0;
    spring = { y: 0, v: 0 };
    offsetFrame(0);
  };

  const runSpring = (now: number) => {
    const next = stepCushionSpring(spring, now - springAt);
    springAt = now;
    spring = { y: next.y, v: next.v };
    offsetFrame(next.y);
    springFrame = next.settled ? 0 : requestAnimationFrame(runSpring);
  };

  const startSpring = () => {
    if (springFrame) return;
    springAt = performance.now();
    springFrame = requestAnimationFrame(runSpring);
  };

  const stickyTop = () => sticky?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY;
  const cushionEnabled = () => Boolean(sticky) && pinnedStage() && !desktop.matches && !reducedMotion.matches;

  const cushion = (now: number) => {
    const y = window.scrollY;
    const deltaY = y - previousY;
    velocity = smoothScrollVelocity(velocity, deltaY, now - previousAt);
    previousY = y;
    previousAt = now;
    if (!cushionEnabled()) {
      stopSpring();
      stuck = false;
      return;
    }
    const top = stickyTop();
    const nowStuck = top <= 0.5;
    if (nowStuck && !stuck && deltaY > 0) {
      spring = kickCushionSpring(spring, 'down', velocity);
      startSpring();
    } else if (!nowStuck && stuck && deltaY < 0) {
      spring = kickCushionSpring(spring, 'up', velocity, top);
      offsetFrame(spring.y);
      startSpring();
    }
    stuck = nowStuck;
  };

  const syncEngaged = () => {
    const engaged = !desktop.matches && pinnedStage() && stickyTop() <= FOCUS_ENGAGE_PX;
    if (engaged === focusEngaged) return engaged;
    focusEngaged = engaged;
    root.toggleAttribute('data-stage-focus', engaged);
    if (!engaged) restartAutoAdvance();
    return engaged;
  };

  const syncFocus = (instant = false) => {
    if (!syncEngaged() || !frame) return;
    const list = rows();
    if (!list.length) return;
    const handoffY = frame.getBoundingClientRect().bottom - spring.y + FOCUS_HANDOFF_PX;
    const current = list.findIndex((row) => row.dataset.siteRow === activeSlug);
    const focal = list[focalRowIndex(list.map((row) => {
      const rect = row.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    }), handoffY, instant ? -1 : current, FOCUS_HYSTERESIS_PX)];
    follow(focal?.dataset.siteRow, instant);
  };

  const syncHover = () => {
    if (!desktop.matches || pinned !== null || hoverSuspended) return;
    const row = root.querySelector<HTMLElement>('[data-site-row]:hover');
    if (!row || row.dataset.siteRow === activeSlug) return;
    clearHoverIntent();
    hoveredRow = row;
    follow(row.dataset.siteRow);
  };
  const scheduleHoverSync = (delay: number) => {
    window.clearTimeout(scrollEndTimer);
    scrollEndTimer = window.setTimeout(syncHover, delay);
  };

  scope.listen(window, 'scrollend', () => scheduleHoverSync(SCROLL_HOVER_MS), { passive: true });

  scope.listen(window, 'pointerup', (event) => {
    if (event.pointerType === 'touch') lastTouchAt = performance.now();
  }, { passive: true });

  scope.listen(window, 'scroll', () => {
    const now = performance.now();
    lastScrollAt = now;
    cushion(now);
    scheduleHoverSync(SCROLL_END_MS);
    if (scrollFrame) return;
    scrollFrame = scope.frame(() => {
      scrollFrame = 0;
      syncFocus();
    });
  }, { passive: true });

  scope.listen(window, 'resize', () => {
    cancelFlip();
    stopSpring();
    stuck = cushionEnabled() && stickyTop() <= 0.5;
    syncFocus();
  }, { passive: true });

  scope.listen(document, 'visibilitychange', () => {
    if (!document.hidden) restartAutoAdvance();
  });

  scope.listen(reducedMotion, 'change', () => {
    stopSpring();
    if (shownSlug) applyMedia(shownSlug);
  });

  scope.listen(window, 'vcd:dev-mode-change', () => {
    if (shownSlug) applyMedia(shownSlug);
  });

  scope.listen(root, HOME_BIO_TOGGLE_EVENT, () => {
    clearHoverIntent();
    suspendHover(true);
  });

  scope.listen(rail, 'pointerover', (event) => {
    if (event.pointerType !== 'mouse') return;
    const row = rowOf(event.target);
    if (row === hoveredRow) return;
    if (hoveredRow) leaveRow();
    hoveredRow = row;
    if (row) enterRow(row);
  });
  scope.listen(rail, 'pointerenter', () => { pointerInRail = true; });
  scope.listen(rail, 'pointerleave', () => {
    if (hoveredRow) leaveRow();
    hoveredRow = null;
    suspendHover(false);
    pointerInRail = false;
    restartAutoAdvance();
  });
  scope.listen(rail, 'focusin', (event) => {
    focusInRail = true;
    const row = rowOf(event.target);
    if (row) follow(row.dataset.siteRow, event.target instanceof Element && event.target.matches(':focus-visible'));
  });
  scope.listen(rail, 'focusout', (event) => {
    if (event.relatedTarget instanceof Node && rail?.contains(event.relatedTarget)) return;
    focusInRail = false;
    restartAutoAdvance();
  });
  scope.listen(frame, 'pointerenter', () => { pointerInStage = true; });
  scope.listen(frame, 'pointerleave', () => {
    pointerInStage = false;
    restartAutoAdvance();
  });

  const controller: HomeStageController = {
    activate,
    pin(slug) {
      pinned = slug;
      clearHoverIntent();
      if (slug !== null) activate(slug);
      else restartAutoAdvance();
    },
    refresh(slug) {
      if (slug === shownSlug) applyMedia(slug);
    },
    get activeSlug() {
      return slideFor(activeSlug) ? activeSlug : slides().find((slide) => slide.hasAttribute('data-active'))?.dataset.stageSlide ?? activeSlug;
    },
    destroy() {
      window.clearInterval(autoTimer);
      window.clearTimeout(scrollEndTimer);
      clearHoverIntent();
      stopSpring();
      stopVideos();
      slides().forEach(rest);
      cancelFlip();
      scope.destroy();
      if (mounted === controller) mounted = null;
    },
  };

  const origin = document.documentElement.dataset.siteFrom;
  const returning = origin
    ? rows().find((row) => {
      const link = row.querySelector<HTMLAnchorElement>('a[href]');
      return link ? pathOf(link.href) === pathOf(origin) : false;
    })
    : undefined;
  const initial = returning?.dataset.siteRow
    ?? slides().find((slide) => slide.hasAttribute('data-active'))?.dataset.stageSlide
    ?? slides()[0]?.dataset.stageSlide;
  if (initial) activate(initial, { instant: true });
  stuck = cushionEnabled() && stickyTop() <= 0.5;
  syncFocus(true);
  restartAutoAdvance();

  mounted = controller;
  return controller;
}

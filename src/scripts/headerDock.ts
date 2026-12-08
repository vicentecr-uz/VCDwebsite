export type MenuScrollLatch = { closed: boolean };

export function mountHeaderDock(
  header: HTMLElement,
  headerSlot: Element | null,
  { isTapMode, syncMenuSurfaceInlineSize, latch }: { isTapMode: () => boolean; syncMenuSurfaceInlineSize: (trigger: HTMLElement) => void; latch: MenuScrollLatch },
) {
  const REVEAL_PX = 4;

  let lastY = window.scrollY;
  let trend: 'up' | 'down' | null = null;
  let anchorY = window.scrollY;
  let mode: 'flow' | 'docked' | 'riding' = 'flow';
  const headerChromeHeight = () => {
    const value = Number.parseFloat(getComputedStyle(header).getPropertyValue('--header-chrome-height'));
    return Number.isFinite(value) && value >= 0 ? value : 100;
  };
  const logicalHeaderRect = () => {
    const rect = header.getBoundingClientRect();
    const extension = headerChromeHeight();
    return {
      top: rect.top + extension,
      bottom: rect.bottom,
      height: Math.max(0, rect.height - extension),
      left: rect.left,
      width: rect.width,
    };
  };
  let headerHeight = Math.max(0, header.offsetHeight - headerChromeHeight());
  let viewportWidth = document.documentElement.clientWidth;
  let ticking = false;
  let viewportFluxUntil = 0;
  let updateFrame: number | null = null;
  let offscreenTimer: ReturnType<typeof setTimeout> | null = null;
  let mobileHeader = false;
  let mobileSliding = false;

  const isSectionReorderDragging = () =>
    document.documentElement.classList.contains('is-section-reorder-dragging');

  const isMenuOpen = () => header.matches(':has(.header-trigger.is-menu-open)');

  const isHeaderEngaged = () =>
    isTapMode() ||
    !!header.querySelector('.header-trigger:hover') ||
    header.contains(document.activeElement);

  const syncSlot = () => {
    headerHeight = Math.max(0, header.offsetHeight - headerChromeHeight());
    if (headerSlot instanceof HTMLElement) {
      headerSlot.style.height = `${headerHeight}px`;
      headerSlot.parentElement?.style.setProperty('--site-header-height', `${headerHeight}px`);
    }
  };
  syncSlot();

  let geoLeft = 0;
  let geoWidth = 0;
  const captureGeo = () => {
    if (!(headerSlot instanceof HTMLElement)) return;
    const rect = headerSlot.getBoundingClientRect();
    geoLeft = rect.left;
    geoWidth = rect.width;
  };
  captureGeo();
  void document.fonts?.ready.then(() => captureGeo());
  document.fonts?.addEventListener('loadingdone', () => {
    syncSlot();
    captureGeo();
  });

  const applyGeo = () => {
    captureGeo();
    header.style.left = `${geoLeft}px`;
    header.style.width = `${geoWidth}px`;
  };

  const clearGeo = () => {
    header.style.removeProperty('left');
    header.style.removeProperty('width');
  };

  const setMode = (next: 'flow' | 'docked' | 'riding', fade = false, slide = false) => {
    if (mode === next) return;
    const slideFrom = slide ? Math.max(0, -logicalHeaderRect().top) : null;
    if (offscreenTimer !== null) {
      clearTimeout(offscreenTimer);
      offscreenTimer = null;
    }
    header.classList.remove('is-scrolled-hidden');
    mode = next;
    header.classList.toggle('is-docked', mode === 'docked');
    header.classList.toggle('is-riding', mode === 'riding');
    header.style.transition = '';
    header.style.opacity = '';
    header.style.pointerEvents = '';
    header.style.transform = '';
    if (mode === 'docked') {
      header.style.top = `${-headerChromeHeight()}px`;
      if (window.innerWidth <= 767) {
        header.style.left = '0';
        header.style.width = '100%';
      } else {
        applyGeo();
      }
      if (slide && slideFrom !== null) {
        header.style.transition = 'none';
        header.style.transform = `translateY(${-slideFrom}px)`;
        void header.offsetHeight;
        header.style.transition = 'transform 0.3s ease';
        header.style.transform = 'translateY(0)';
      } else if (fade) {
        header.style.transition = 'none';
        header.style.opacity = '0';
        requestAnimationFrame(() => {
          header.style.transition = '';
          header.style.opacity = '1';
        });
      }
    } else if (mode === 'riding') {
      header.style.top = `${window.scrollY - headerChromeHeight()}px`;
      header.style.left = '0';
      header.style.width = '100%';
    } else {
      header.style.top = '';
      clearGeo();
    }
  };

  const syncMobileHeaderMode = () => {
    const isMobile = window.innerWidth <= 767;
    if (isMobile) {
      const slideFrom = !mobileHeader && mode !== 'docked' && window.scrollY > headerHeight ? headerHeight : 0;
      if (updateFrame !== null) {
        cancelAnimationFrame(updateFrame);
        updateFrame = null;
        ticking = false;
      }
      if (offscreenTimer !== null) {
        clearTimeout(offscreenTimer);
        offscreenTimer = null;
      }
      if (mode !== 'docked') setMode('docked');
      header.style.top = `${-headerChromeHeight()}px`;
      header.style.left = '0';
      header.style.width = '100%';
      header.classList.remove('is-scrolled-hidden');
      header.style.opacity = '';
      header.style.pointerEvents = '';
      if (slideFrom > 0) {
        mobileSliding = true;
        header.style.transition = 'none';
        header.style.transform = `translateY(${-slideFrom}px)`;
        void header.offsetHeight;
        header.style.transition = 'transform 0.3s ease';
        header.style.transform = 'translateY(0)';
        setTimeout(() => {
          if (!mobileSliding) return;
          mobileSliding = false;
          header.style.transition = '';
          header.style.transform = '';
        }, 350);
      } else if (!mobileSliding) {
        header.style.transform = '';
      }
    } else if (mobileHeader) {
      if (mode === 'docked' && window.scrollY > 8) {
        header.style.top = `${-headerChromeHeight()}px`;
        applyGeo();
      } else {
        if (mode !== 'flow') setMode('flow');
        header.classList.remove('is-scrolled-hidden');
      }
    }
    mobileHeader = isMobile;
  };

  document.addEventListener('header:navigation-start', () => {
    const rect = logicalHeaderRect();
    if (rect.top < 0 && rect.bottom > 0 && document.documentElement.hasAttribute('data-header-navigation')) {
      setMode('docked', false, true);
    }
  });

  header.addEventListener('header:trigger-open', () => {
    if (mode === 'riding' || logicalHeaderRect().top < 0) {
      setMode('docked', false, true);
    }
  });

  const update = () => {
    updateFrame = null;
    const y = window.scrollY;
    document.documentElement.classList.toggle('is-page-top', y <= 8);
    if (window.innerWidth <= 767) {
      syncMobileHeaderMode();
      lastY = y;
      ticking = false;
      return;
    }

    document.documentElement.classList.toggle('is-page-top', y <= 8);

    if (performance.now() < viewportFluxUntil) {
      trend = null;
      anchorY = lastY = y;
      ticking = false;
      return;
    }

    if (isSectionReorderDragging()) {
      header.classList.toggle('is-scrolled-hidden', y > 8);
      trend = null;
      lastY = y;
      ticking = false;
      return;
    }

    const headerEngaged = isHeaderEngaged();
    if (!headerEngaged) latch.closed = false;

    const menuOpen = isMenuOpen();
    if (headerEngaged && (menuOpen || latch.closed)) {
      if (menuOpen && !latch.closed && y > lastY + 1) {
        latch.closed = !isTapMode();
        document.querySelectorAll<HTMLElement>('.header-trigger.is-menu-open').forEach((t) => {
          t.dispatchEvent(new CustomEvent('header:request-close'));
        });
      }
      header.classList.remove('is-scrolled-hidden');
      trend = null;
      lastY = y;
      ticking = false;
      return;
    }

    if (y > lastY && trend !== 'down') {
      trend = 'down';
      anchorY = lastY;
    } else if (y < lastY && trend !== 'up') {
      trend = 'up';
      anchorY = lastY;
    }

    if (mode === 'docked') {
      if (y <= 0) {
        setMode('flow');
        trend = null;
        anchorY = y;
      } else if (y > anchorY) {
        setMode('riding');
        trend = 'down';
        anchorY = y;
      }
    } else if (mode === 'riding') {
      const rect = logicalHeaderRect();
      if (trend === 'up' && rect.top >= 0) {
        setMode('docked');
      } else if (rect.bottom <= 0) {
        if (trend === 'up' && anchorY - y > REVEAL_PX) {
          setMode('docked', true);
        } else if (offscreenTimer === null) {
          header.style.transition = '';
          header.style.opacity = '';
          header.classList.add('is-scrolled-hidden');
          offscreenTimer = setTimeout(() => {
            offscreenTimer = null;
            if (mode === 'riding' && logicalHeaderRect().bottom <= 0) {
              setMode('flow');
              header.classList.add('is-scrolled-hidden');
            }
          }, 350);
        }
      } else {
        if (offscreenTimer !== null) clearTimeout(offscreenTimer);
        offscreenTimer = null;
        header.classList.remove('is-scrolled-hidden');
      }
    } else if (trend === 'up' && anchorY - y > REVEAL_PX) {
      const rect = logicalHeaderRect();
      if (rect.bottom <= 0 && y > headerHeight) {
        setMode('docked', true);
      }
    }

    if (mode !== 'riding') {
      header.classList.toggle('is-scrolled-hidden', mode === 'flow' && logicalHeaderRect().bottom <= 0);
    }

    lastY = y;
    ticking = false;
  };

  document.addEventListener('astro:after-swap', () => {
    latch.closed = false;
    trend = null; anchorY = lastY = window.scrollY;
    setMode('flow');
    syncMobileHeaderMode(); syncSlot(); captureGeo();
    update();
  });

  document.documentElement.classList.toggle('is-page-top', window.scrollY <= 8);

  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        updateFrame = requestAnimationFrame(update);
        ticking = true;
      }
    },
    { passive: true },
  );

  void document.fonts?.ready.then(() => {
    syncSlot();
  });
  syncMobileHeaderMode();
  syncSlot();
  captureGeo();

  const syncViewportWidth = () => {
    const nextViewportWidth = document.documentElement.clientWidth;
    if (nextViewportWidth === viewportWidth) return;
    viewportWidth = nextViewportWidth;
    syncMobileHeaderMode();
    syncSlot();
    document
      .querySelectorAll<HTMLElement>('.header-trigger')
      .forEach(syncMenuSurfaceInlineSize);
    captureGeo();
    if (mode === 'docked') {
      if (window.innerWidth <= 767) {
        header.style.left = '0';
        header.style.width = '100%';
      } else {
        applyGeo();
      }
    }
    else if (mode === 'riding') {
      header.style.left = '0';
      header.style.width = '100%';
    }
  };
  window.addEventListener('resize', syncViewportWidth);
  window.addEventListener('vcd:viewport-flux-frame', () => {
    viewportFluxUntil = performance.now() + 150;
    if (window.innerWidth > 767 && mode === 'riding') {
      const next = logicalHeaderRect().bottom > 0 ? 'docked' : 'flow';
      setMode(next);
      if (next === 'flow') header.classList.toggle('is-scrolled-hidden', logicalHeaderRect().bottom <= 0);
    }
    syncViewportWidth();
  });
}

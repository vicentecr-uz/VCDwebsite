(() => {
  const overlay = document.getElementById('transition-overlay');
  if (!overlay || overlay.dataset.vcdInitialReveal || document.documentElement.dataset.devTransition === 'visible') return;
  const mark = (name, detail) => {
    try {
      if (typeof performance?.mark !== 'function') return;
      try { performance.mark(`vcd:${name}`, { detail }); } catch { performance.mark(`vcd:${name}`); }
    } catch {}
  };
  const visible = (image) => {
    const viewport = document.documentElement;
    const frame = image.closest('.project-crop-clip, .project-image-grid__frame');
    let rect = (frame || image).getBoundingClientRect();
    const intersect = (left, top, right, bottom) => {
      const next = {
        left: Math.max(rect.left, left), top: Math.max(rect.top, top),
        right: Math.min(rect.right, right), bottom: Math.min(rect.bottom, bottom),
      };
      if (next.right <= next.left || next.bottom <= next.top) return false;
      rect = next;
      return true;
    };
    if (!intersect(0, 0, innerWidth || viewport.clientWidth, innerHeight || viewport.clientHeight)) return false;
    for (let current = image; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const overflowX = style.overflowX || style.overflow;
      const overflowY = style.overflowY || style.overflow;
      const ancestorRect = current.getBoundingClientRect();
      const clipX = ['hidden', 'clip', 'auto', 'scroll'].includes(overflowX);
      const clipY = ['hidden', 'clip', 'auto', 'scroll'].includes(overflowY);
      if (current !== image && (clipX || clipY)) {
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
  let parsed = document.readyState !== 'loading' && document.readyState !== 'interactive';
  if (!parsed) document.addEventListener('DOMContentLoaded', () => { parsed = true; }, { once: true });
  const afterStartup = (run) => {
    let last;
    let frames = 0;
    const step = (now) => {
      const calm = parsed && last !== undefined && now - last < 34;
      last = parsed ? now : undefined;
      if (calm || ++frames > 45) run();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  overlay.dataset.vcdInitialReveal = 'running';
  overlay.dataset.loading = 'true';
  overlay.style.animation = 'none';
  mark('initial-readiness-start');
  let layoutCleanup = () => {};
  const introLayoutReady = new Promise((resolve) => {
    if (document.documentElement.dataset.introLayoutReady === 'true') { resolve(); return; }
    const ready = () => { layoutCleanup(); resolve(); };
    layoutCleanup = () => window.removeEventListener('vcd:intro-layout-ready', ready);
    window.addEventListener('vcd:intro-layout-ready', ready, { once: true });
  });
  const fontReady = introLayoutReady.then(() => {
    if (overlay.dataset.vcdInitialReveal !== 'running') return;
    document.body?.getBoundingClientRect();
    mark('initial-layout-ready');
    const faces = typeof document.fonts?.[Symbol.iterator] === 'function'
      ? Array.from(document.fonts).filter((face) => face.status !== 'unloaded')
      : [];
    return Promise.all(faces.map((face) => Promise.resolve(face.loaded).catch(() => undefined))).then(() => {
      if (overlay.dataset.vcdInitialReveal !== 'running') return;
      document.body?.getBoundingClientRect();
      mark('initial-fonts-ready');
      window.dispatchEvent(new Event('vcd:intro-layout-sync'));
    });
  });
  const imageCleanups = [];
  const readinessRootReady = (root) => new Promise((resolve) => {
    if (root.dataset.pageRevealReady === 'true') { resolve(); return; }
    const ready = () => {
      if (root.dataset.pageRevealReady !== 'true') return;
      root.removeEventListener('vcd:page-reveal-ready', ready);
      resolve();
    };
    root.addEventListener('vcd:page-reveal-ready', ready);
    imageCleanups.push(() => root.removeEventListener('vcd:page-reveal-ready', ready));
    ready();
  });
  let releaseImages = () => {};
  const graceOrEarly = new Promise((resolve) => { releaseImages = resolve; });
  const earlyLift = () => { mark('initial-early-lift'); releaseImages(); };
  window.addEventListener('vcd:reveal-early', earlyLift, { once: true });
  imageCleanups.push(() => window.removeEventListener('vcd:reveal-early', earlyLift));
  const imageReady = introLayoutReady.then(() => {
    if (overlay.dataset.vcdInitialReveal !== 'running') return;
    const images = Array.from(document.querySelectorAll('img')).filter((image) => !image.closest('[data-page-reveal-defer]') && visible(image));
    const readinessRoots = Array.from(document.querySelectorAll('[data-page-reveal-ready]')).filter(visible);
    images.forEach((image) => { image.loading = 'eager'; });
    const rootsReady = Promise.all(readinessRoots.map(readinessRootReady));
    Promise.all([rootsReady, fontReady]).then(() => {
      if (overlay.dataset.vcdInitialReveal !== 'running') return;
      let grace = Number(overlay.dataset.revealGrace) || 0;
      if (document.documentElement.hasAttribute('data-frame-tuning')) {
        try { grace = Number(JSON.parse(localStorage.getItem('vcd:frame-reveal-tuning') || '{}').grace ?? grace); } catch {}
      }
      overlay.dataset.vcdGraceDeadline = String(performance.now() + grace);
      mark('initial-page-ready');
      const timer = setTimeout(releaseImages, grace);
      imageCleanups.push(() => clearTimeout(timer));
    });
    const imagesReady = Promise.all(images.map((image) => new Promise((resolve) => {
      const finish = () => {
        let decoded = Promise.resolve();
        if (typeof image.decode === 'function' && image.naturalWidth > 0) {
          try { decoded = Promise.resolve(image.decode()).catch(() => undefined); } catch { decoded = Promise.resolve(); }
        }
        decoded.then(resolve, resolve);
      };
      if (image.complete) { finish(); return; }
      const done = () => { image.removeEventListener('load', done); image.removeEventListener('error', done); finish(); };
      imageCleanups.push(() => { image.removeEventListener('load', done); image.removeEventListener('error', done); });
      image.addEventListener('load', done, { once: true });
      image.addEventListener('error', done, { once: true });
    }))).then(() => {
      if (overlay.dataset.vcdInitialReveal === 'running') mark('initial-thumbnails-ready');
    });
    return Promise.all([rootsReady, Promise.race([imagesReady, graceOrEarly])]);
  });
  Promise.all([imageReady, fontReady]).then(() => {
    layoutCleanup();
    imageCleanups.forEach((cleanup) => cleanup());
    mark('initial-readiness-satisfied');
    const fade = overlay.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)', fill: 'forwards' });
    if (fade) { fade.pause(); fade.currentTime = 0; }
    afterStartup(() => {
      if (overlay.dataset.vcdInitialReveal !== 'running') return;
      delete overlay.dataset.loading;
      mark('initial-fade-start');
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (overlay.dataset.vcdInitialReveal !== 'running') return;
        overlay.style.opacity = '0';
        fade?.cancel();
        overlay.hidden = true;
        overlay.dataset.vcdInitialReveal = 'complete';
        document.documentElement.removeAttribute('data-site-masthead-veiled');
        mark('initial-fade-end');
        window.dispatchEvent(new Event('vcd:initial-reveal-complete'));
      };
      if (!fade) { overlay.style.opacity = '0'; finish(); return; }
      fade.play();
      fade.ready.then(() => { fade.startTime = document.timeline.currentTime; }, () => undefined);
      fade.finished.then(finish, finish);
      setTimeout(finish, 1000);
    });
  });
})();

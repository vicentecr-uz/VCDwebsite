(() => {
  if (window.vcdFrameReady) return;
  const root = document.documentElement;
  const tuning = () => {
    if (!root.hasAttribute('data-frame-tuning')) return {};
    try { return JSON.parse(localStorage.getItem('vcd:frame-reveal-tuning') || '{}'); } catch { return {}; }
  };
  const fadeMs = () => Number(tuning().fade ?? root.dataset.frameFade) || 0;
  const covered = () => {
    const overlay = document.getElementById('transition-overlay');
    return Boolean(overlay && !overlay.hidden && getComputedStyle(overlay).opacity === '1');
  };
  const content = (img) => img instanceof HTMLImageElement && img.closest('#site-wrapper') && !img.hasAttribute('data-preview-thumb') && !img.hasAttribute('data-preview-reveal');
  const ready = (img) => img.hasAttribute('data-frame-ready');

  const captionHost = (img) => img.closest('.project-image-grid__item, .project-media, .project-image, .project-image-carousel__slide');
  const unitOf = (img) => {
    const host = captionHost(img);
    if (!host?.querySelector('.project-caption:not(.project-caption--below)')) return img;
    return host.matches('.project-image-carousel__slide') ? img.closest('.project-image-grid__frame') ?? img : host;
  };
  const whenSmooth = (run) => {
    let last = 0;
    let calm = 0;
    let frames = 0;
    const step = (now) => {
      calm = last && now - last < 34 ? calm + 1 : 0;
      last = now;
      if (calm >= 2 || ++frames > 60) run();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const show = (img, fade) => {
    if (ready(img)) return;
    img.decoding = 'sync';
    img.setAttribute('data-frame-ready', '');
    const duration = fadeMs();
    if (fade && duration > 0 && !covered()) {
      const filter = matchMedia('(prefers-reduced-motion: reduce)').matches ? '' : getComputedStyle(img).getPropertyValue('--media-enter-filter').trim();
      const entering = [
        unitOf(img).animate?.([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'cubic-bezier(0, 0, 0.2, 1)', fill: 'backwards' }),
        filter && img.animate?.([{ filter }, { filter: 'blur(0px) brightness(1) contrast(1)' }], { duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }),
      ].filter(Boolean);
      entering.forEach((animation) => animation.pause());
      if (entering.length) {
        img.setAttribute('data-frame-entering', '');
        whenSmooth(() => {
          entering.forEach((animation) => {
            animation.play();
            animation.ready.then(() => { animation.startTime = document.timeline.currentTime; }, () => undefined);
          });
          img.dispatchEvent(new Event('vcd:frame-enter'));
          Promise.allSettled(entering.map((animation) => animation.finished)).then(() => {
            img.removeAttribute('data-frame-entering');
            img.dispatchEvent(new Event('vcd:frame-entered'));
          });
        });
        img.dispatchEvent(new Event('vcd:frame-ready'));
        return;
      }
    }
    img.dispatchEvent(new Event('vcd:frame-ready'));
    img.dispatchEvent(new Event('vcd:frame-enter'));
    img.dispatchEvent(new Event('vcd:frame-entered'));
  };
  const captionsLaidOut = (img) => Promise.all(Array.from(
    captionHost(img)?.querySelectorAll('.project-caption[data-page-reveal-ready="false"]') ?? [],
    (caption) => new Promise((resolve) => caption.addEventListener('vcd:page-reveal-ready', resolve, { once: true })),
  ));
  const settle = (img) => {
    if (!content(img) || ready(img)) return;
    let decoded = Promise.resolve();
    try { if (img.naturalWidth > 0 && typeof img.decode === 'function') decoded = Promise.resolve(img.decode()); } catch {}
    const stall = Number(tuning().stall) || 0;
    decoded.catch(() => undefined)
      .then(() => (stall > 0 ? new Promise((resolve) => setTimeout(resolve, stall)) : undefined))
      .then(() => captionsLaidOut(img))
      .then(() => { if (img.complete) show(img, true); });
  };

  const frameBox = (img) => {
    const framed = img.closest('.project-crop-clip, .project-image-grid__frame');
    if (framed) return framed;
    const box = img.getBoundingClientRect();
    return box.width >= 1 && box.height >= 1 ? img : img.parentElement;
  };
  const onScreen = (rect) => rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
  const held = new WeakSet();
  const hold = (img, instant = false) => {
    const box = frameBox(img);
    const unit = unitOf(img);
    const ground = box === img ? img.parentElement : box;
    const container = unit === img ? ground : unit.parentElement;
    if (!box || !container || ready(img) || held.has(img)) return;
    held.add(img);
    const skeleton = document.createElement('span');
    skeleton.className = 'frame-skeleton';
    skeleton.setAttribute('aria-hidden', 'true');
    if (instant) skeleton.setAttribute('data-instant', '');
    if (unit === img) container.prepend(skeleton);
    else unit.before(skeleton);
    if (container === box && !['', 'static'].includes(getComputedStyle(box).position)) {
      skeleton.style.inset = '0';
    } else {
      const rect = box.getBoundingClientRect();
      const origin = skeleton.getBoundingClientRect();
      Object.assign(skeleton.style, { left: `${rect.left - origin.left}px`, top: `${rect.top - origin.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, borderRadius: getComputedStyle(box).borderRadius });
    }
    const groundColor = getComputedStyle(ground).backgroundColor;
    if (groundColor && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(groundColor)) skeleton.style.setProperty('--frame-ground', groundColor);
    img.addEventListener('vcd:frame-enter', () => {
      if (covered()) { skeleton.remove(); held.delete(img); return; }
      skeleton.setAttribute('data-leaving', '');
      setTimeout(() => { skeleton.remove(); held.delete(img); }, fadeMs());
    }, { once: true });
  };

  const waiting = new WeakMap();
  const near = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      near.unobserve(entry.target);
      waiting.get(entry.target)?.forEach((img) => hold(img, onScreen(entry.boundingClientRect)));
      waiting.delete(entry.target);
    }
  }, { rootMargin: '200px' }) : null;
  const watch = (img) => {
    if (!content(img) || ready(img)) return;
    if (img.complete) settle(img);
    if (!near) return;
    const box = frameBox(img);
    if (!box) return;
    const images = waiting.get(box) ?? new Set();
    images.add(img);
    waiting.set(box, images);
    near.observe(box);
  };
  const scan = (node) => {
    if (node instanceof HTMLImageElement) watch(node);
    else if (node instanceof Element) node.querySelectorAll('img').forEach(watch);
  };

  window.vcdFrameReady = { show, settle, hold };
  document.addEventListener('load', (event) => settle(event.target), true);
  document.addEventListener('error', (event) => { if (content(event.target)) show(event.target, false); }, true);
  new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(scan);
  }).observe(root, { childList: true, subtree: true });
})();

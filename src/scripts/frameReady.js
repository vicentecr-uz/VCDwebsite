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
  const show = (img, fade) => {
    if (ready(img)) return;
    img.setAttribute('data-frame-ready', '');
    const duration = fadeMs();
    const host = captionHost(img);
    const unit = host?.querySelector('.project-caption:not(.project-caption--below)') ? host : img;
    if (fade && duration > 0 && !covered() && !held.has(img)) unit.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'cubic-bezier(0, 0, 0.2, 1)' });
    img.dispatchEvent(new Event('vcd:frame-ready'));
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
    const container = box === img ? img.parentElement : box;
    if (!box || !container || ready(img) || held.has(img)) return;
    held.add(img);
    const skeleton = document.createElement('span');
    skeleton.className = 'frame-skeleton';
    skeleton.setAttribute('aria-hidden', 'true');
    if (instant) skeleton.setAttribute('data-instant', '');
    container.append(skeleton);
    if (box !== img && !['', 'static'].includes(getComputedStyle(box).position)) {
      skeleton.style.inset = '0';
    } else {
      const rect = box.getBoundingClientRect();
      const origin = skeleton.getBoundingClientRect();
      Object.assign(skeleton.style, { left: `${rect.left - origin.left}px`, top: `${rect.top - origin.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, borderRadius: getComputedStyle(box).borderRadius });
    }
    const ground = getComputedStyle(container).backgroundColor;
    if (ground && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(ground)) skeleton.style.setProperty('--frame-ground', ground);
    img.addEventListener('vcd:frame-ready', () => {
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

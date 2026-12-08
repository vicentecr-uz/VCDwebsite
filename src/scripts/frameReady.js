(() => {
  if (window.vcdFrameReady) return;
  const root = document.documentElement;
  const tuning = () => {
    if (!root.hasAttribute('data-frame-tuning')) return {};
    try { return JSON.parse(localStorage.getItem('vcd:frame-reveal-tuning') || '{}'); } catch { return {}; }
  };
  const covered = () => {
    const overlay = document.getElementById('transition-overlay');
    return Boolean(overlay && !overlay.hidden && getComputedStyle(overlay).opacity === '1');
  };
  const content = (img) => img instanceof HTMLImageElement && img.closest('#site-wrapper') && !img.hasAttribute('data-preview-thumb') && !img.hasAttribute('data-preview-reveal');
  const show = (img, fade) => {
    if (img.hasAttribute('data-frame-ready')) return;
    img.setAttribute('data-frame-ready', '');
    const duration = Number(tuning().fade ?? root.dataset.frameFade);
    if (fade && duration > 0 && !covered()) img.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'cubic-bezier(0, 0, 0.2, 1)' });
    img.dispatchEvent(new Event('vcd:frame-ready'));
  };
  const settle = (img) => {
    if (!content(img) || img.hasAttribute('data-frame-ready')) return;
    let decoded = Promise.resolve();
    try { if (img.naturalWidth > 0 && typeof img.decode === 'function') decoded = Promise.resolve(img.decode()); } catch {}
    const stall = Number(tuning().stall) || 0;
    decoded.catch(() => undefined)
      .then(() => (stall > 0 ? new Promise((resolve) => setTimeout(resolve, stall)) : undefined))
      .then(() => { if (img.complete) show(img, true); });
  };
  window.vcdFrameReady = { show, settle };
  document.addEventListener('load', (event) => settle(event.target), true);
  document.addEventListener('error', (event) => { if (content(event.target)) show(event.target, false); }, true);
})();

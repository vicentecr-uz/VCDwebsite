import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

const PROPERTIES = ['--site-scroll-fade-top', '--site-scroll-fade-bottom'];

function sync(scroller: HTMLElement) {
  const range = scroller.scrollHeight - scroller.clientHeight;
  const size = parseFloat(getComputedStyle(scroller).getPropertyValue('--site-scroll-fade-size')) || 1;
  const top = range > 1 ? Math.min(1, Math.max(0, scroller.scrollTop / size)) : 0;
  const bottom = range > 1 ? Math.min(1, Math.max(0, (range - scroller.scrollTop) / size)) : 0;
  scroller.style.setProperty(PROPERTIES[0], String(top));
  scroller.style.setProperty(PROPERTIES[1], String(bottom));
}

function mountSiteScrollFade() {
  if (CSS.supports('animation-timeline', 'scroll(self)')) return;
  const scope = createPageScope();
  const scrollers = [...document.querySelectorAll<HTMLElement>('.site-scroll-fade')];
  const observer = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const scroller = target.closest<HTMLElement>('.site-scroll-fade');
      if (scroller) sync(scroller);
    }
  });
  for (const scroller of scrollers) {
    scope.listen(scroller, 'scroll', () => sync(scroller), { passive: true });
    observer.observe(scroller);
    for (const child of scroller.children) observer.observe(child);
    sync(scroller);
  }
  return () => {
    observer.disconnect();
    scope.destroy();
    for (const scroller of scrollers) {
      PROPERTIES.forEach((property) => scroller.style.removeProperty(property));
      if (!scroller.getAttribute('style')) scroller.removeAttribute('style');
    }
  };
}

onPageLoad(mountSiteScrollFade);

import { activeSectionId } from '../lib/activeSection';
import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

export const mountDocumentationContents = () => onPageLoad(() => {
  const navigation = document.querySelector('[data-documentation-contents]');
  const outline = navigation?.querySelector<HTMLElement>('.documentation-contents__outline');
  const marker = outline?.querySelector<HTMLElement>('[data-contents-marker]');
  if (!navigation || !outline || !marker) return;
  const entries = [...navigation.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')]
    .map(link => ({ link, heading: document.getElementById(link.getAttribute('href')!.slice(1)) }))
    .filter((entry): entry is { link: HTMLAnchorElement; heading: HTMLElement } => Boolean(entry.heading));
  if (!entries.length) return;
  const scope = createPageScope();
  let scheduled = false;
  const update = () => {
    scheduled = false;
    const selectedId = activeSectionId(
      entries.map(({ heading }) => ({ id: heading.id, top: heading.getBoundingClientRect().top + window.scrollY })),
      { scrollY: window.scrollY, viewportHeight: window.innerHeight, documentHeight: document.documentElement.scrollHeight },
    );
    const current = entries.find(({ heading }) => heading.id === selectedId) ?? entries[0];
    for (const entry of entries) {
      if (entry === current) entry.link.setAttribute('aria-current', 'location');
      else entry.link.removeAttribute('aria-current');
    }
    const rect = current.link.getBoundingClientRect();
    const style = getComputedStyle(current.link);
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingBottom = parseFloat(style.paddingBottom) || 0;
    const top = rect.top - outline.getBoundingClientRect().top + paddingTop;
    const height = Math.max(0, rect.height - paddingTop - paddingBottom);
    marker.style.transform = `translateY(${top}px) scaleY(${height})`;
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    scope.frame(update);
  };
  scope.listen(window, 'scroll', schedule, { passive: true });
  scope.listen(window, 'resize', schedule);
  scope.listen(window, 'hashchange', schedule);
  update();
  scope.frame(() => { marker.dataset.ready = 'true'; });
  return () => scope.destroy();
});

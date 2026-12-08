import { createPageScope, onPageLoad } from '../lib/pageLifecycle';

export const mountDocumentationDrawer = () => onPageLoad(() => {
  const root = document.querySelector('[data-documentation-page]');
  const dialog = root?.querySelector<HTMLDialogElement>('#documentation-drawer');
  const opener = root?.querySelector<HTMLButtonElement>('[data-documentation-open]');
  if (!dialog || !opener) return;
  const scope = createPageScope();
  const desktop = window.matchMedia('(min-width: 64em)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let generation = 0;
  let previousOverflow: string | undefined;
  const unlock = () => {
    if (previousOverflow === undefined) return;
    document.documentElement.style.overflow = previousOverflow;
    opener.setAttribute('aria-expanded', 'false');
    previousOverflow = undefined;
  };
  const closeImmediately = () => {
    generation++;
    delete dialog.dataset.closing;
    if (dialog.open) dialog.close();
    unlock();
  };
  const close = () => {
    if (!dialog.open || dialog.dataset.closing) return;
    if (reducedMotion.matches) { closeImmediately(); return; }
    const current = ++generation;
    dialog.dataset.closing = 'true';
    getComputedStyle(dialog).getPropertyValue('transform');
    const animations = dialog.getAnimations?.({ subtree: true }) ?? [];
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (current === generation && !scope.signal.aborted) closeImmediately();
    });
  };
  scope.listen(opener, 'click', () => {
    if (dialog.open) {
      if (dialog.dataset.closing) { generation++; delete dialog.dataset.closing; }
      return;
    }
    previousOverflow = document.documentElement.style.overflow;
    dialog.showModal();
    opener.setAttribute('aria-expanded', 'true');
    document.documentElement.style.overflow = 'hidden';
  });
  scope.listen(dialog, 'close', () => { if (!dialog.open) { generation++; delete dialog.dataset.closing; unlock(); } });
  scope.listen(dialog, 'cancel', event => { event.preventDefault(); close(); });
  scope.listen(dialog, 'click', (event) => {
    const target = event.target as Element;
    if (target.closest('a')) { closeImmediately(); return; }
    if (target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  });
  scope.listen(desktop, 'change', () => { if (desktop.matches) closeImmediately(); });
  scope.listen(reducedMotion, 'change', () => { if (reducedMotion.matches && dialog.dataset.closing) closeImmediately(); });
  scope.add(closeImmediately);
  return () => scope.destroy();
});

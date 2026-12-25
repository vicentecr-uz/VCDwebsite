import { createPageScope } from '../lib/pageLifecycle';

export function mountDividerHoverTargets() {
  const scope = createPageScope();
  const parents = new Set<Element>();
  let scheduled = false;
  const observer = new ResizeObserver(() => schedule());
  const measure = () => {
    scheduled = false;
    for (const parent of parents) {
      if (!parent.isConnected) { observer.unobserve(parent); parents.delete(parent); }
    }
    for (const divider of document.querySelectorAll<HTMLElement>(".project-divider[data-dev-section-deletable='divider']")) {
      const parent = divider.parentElement;
      if (parent && !parents.has(parent)) { parents.add(parent); observer.observe(parent); }
      const rect = divider.getBoundingClientRect();
      const previous = divider.previousElementSibling;
      const next = divider.nextElementSibling;
      const before = previous ? Math.max(0, rect.top - previous.getBoundingClientRect().bottom) : 0;
      const after = next ? Math.max(0, next.getBoundingClientRect().top - rect.bottom) : 0;
      divider.style.setProperty('--divider-hover-before', `${Math.min(20, before / (previous?.classList.contains('project-divider') ? 2 : 1))}px`);
      divider.style.setProperty('--divider-hover-after', `${Math.min(20, after / (next?.classList.contains('project-divider') ? 2 : 1))}px`);
    }
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    scope.frame(measure);
  };
  scope.listen(window, 'resize', schedule);
  scope.listen(window, 'vcd:dev-section-structure-changed', schedule);
  scope.listen(window, 'vcd:dev-section-reordered', schedule);
  scope.add(() => observer.disconnect());
  measure();
  return () => scope.destroy();
}

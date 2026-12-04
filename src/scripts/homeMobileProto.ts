import { createPageScope } from '../lib/pageLifecycle';
import { currentHomeStage } from './homeStage';

const STRIP_VARIANTS = new Set(['filmstrip', 'tray']);

export function mountHomeMobileProto(root: HTMLElement) {
  const scope = createPageScope();
  const stage = root.querySelector<HTMLElement>('[data-home-stage]');
  const stack = root.querySelector<HTMLElement>('.home-stage__stack');
  const compact = window.matchMedia('(max-width: 55.999em)');
  if (!stage || !stack) return scope.destroy;

  let frame = 0;
  const strip = () => compact.matches && STRIP_VARIANTS.has(root.dataset.variant ?? '');
  const rowFor = (slug: string | undefined) =>
    [...root.querySelectorAll<HTMLElement>('[data-site-row]')].find((row) => row.dataset.siteRow === slug && row.getClientRects().length > 0);
  const slides = () => [...stack.querySelectorAll<HTMLElement>('[data-stage-slide]')];
  const centreOffset = (slide: HTMLElement) => {
    const box = stack.getBoundingClientRect();
    const rect = slide.getBoundingClientRect();
    return rect.left + rect.width / 2 - (box.left + box.width / 2);
  };

  slides().forEach((slide) => {
    const row = rowFor(slide.dataset.stageSlide);
    const caption = document.createElement('div');
    caption.className = 'home-proto-caption';
    caption.append(
      Object.assign(document.createElement('span'), { className: 'home-list__title', textContent: row?.querySelector('.home-list__title')?.textContent ?? '' }),
      Object.assign(document.createElement('span'), { className: 'home-list__date', textContent: row?.querySelector('.home-list__date')?.textContent ?? '' }),
    );
    slide.append(caption);
    scope.add(() => caption.remove());
  });

  const follow = () => {
    frame = 0;
    if (!strip()) return;
    const shown = slides().filter((slide) => !slide.hasAttribute('data-proto-hidden'));
    if (!shown.length) return;
    const slug = shown.reduce((best, slide) => (Math.abs(centreOffset(slide)) < Math.abs(centreOffset(best)) ? slide : best)).dataset.stageSlide;
    const controller = currentHomeStage();
    if (!slug || !controller) return;
    if (slug !== controller.activeSlug) controller.activate(slug, { instant: true });
  };

  const sync = () => {
    slides().forEach((slide) => slide.toggleAttribute('data-proto-hidden', !rowFor(slide.dataset.stageSlide)));
    window.dispatchEvent(new Event('resize'));
    if (!strip()) return;
    const slug = currentHomeStage()?.activeSlug;
    const active = slides().find((slide) => slide.dataset.stageSlide === slug && !slide.hasAttribute('data-proto-hidden'));
    if (active) stack.scrollLeft += centreOffset(active);
    follow();
  };

  scope.listen(stack, 'scroll', () => {
    if (!frame) frame = scope.frame(follow);
  }, { passive: true });

  scope.listen(stack, 'click', (event) => {
    if (!strip() || !(event.target instanceof Element)) return;
    const slug = event.target.closest<HTMLElement>('[data-stage-slide]')?.dataset.stageSlide;
    rowFor(slug)?.querySelector<HTMLAnchorElement>('a[href]')?.click();
  });

  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-variant'] });
  scope.add(() => observer.disconnect());
  scope.listen(compact, 'change', sync);
  scope.frame(sync);

  return scope.destroy;
}

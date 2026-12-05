import { createPageScope } from '../lib/pageLifecycle';
import { currentHomeStage } from './homeStage';

const STRIP_VARIANTS = new Set(['filmstrip', 'tray', 'reel']);

export function mountHomeMobileProto(root: HTMLElement) {
  const scope = createPageScope();
  const stage = root.querySelector<HTMLElement>('[data-home-stage]');
  const stack = root.querySelector<HTMLElement>('.home-stage__stack');
  const compact = window.matchMedia('(max-width: 55.999em)');
  if (!stage || !stack) return scope.destroy;

  let frame = 0;
  let driven: HTMLElement | null = null;
  let release = 0;
  const reel = () => compact.matches && root.dataset.variant === 'reel';
  const strip = () => compact.matches && STRIP_VARIANTS.has(root.dataset.variant ?? '');
  const rowFor = (slug: string | undefined) =>
    [...root.querySelectorAll<HTMLElement>('[data-site-row]')].find((row) => row.dataset.siteRow === slug && row.getClientRects().length > 0);
  const slides = () => [...stack.querySelectorAll<HTMLElement>('[data-stage-slide]')];
  const shown = () => slides().filter((slide) => !slide.hasAttribute('data-proto-hidden'));
  // Measured from the slide's place in the strip, not its box: Flow sticks every cover to the centre.
  const centreOffset = (slide: HTMLElement) =>
    shown().indexOf(slide) * (slide.offsetWidth + Number.parseFloat(getComputedStyle(stack).columnGap)) - stack.scrollLeft;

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
    const inner = slide.dataset.stageMode === 'video' && slide.dataset.stagePoster ? slide.querySelector('[data-stage-inner]') : null;
    if (!inner) return;
    // A video cover rests on its first frame, not the stage image, before it has ever played.
    // A div, not an img: crop rules resize any img inside a cropped cover.
    const poster = Object.assign(document.createElement('div'), { className: 'home-stage__video home-proto-poster' });
    poster.style.background = `url("${slide.dataset.stagePoster}") center / cover`;
    inner.append(poster);
    scope.add(() => poster.remove());
  });

  // Plan: Flow's covers again, seen from above. CSS places them from the strip's position, counted in covers.
  const plan = Object.assign(document.createElement('div'), { className: 'home-proto-plan' });
  stage.append(plan);
  scope.add(() => plan.remove());
  scope.add(() => stack.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove()));
  const survey = () => {
    const first = shown()[0];
    if (first) plan.style.setProperty('--home-flow-at', String(stack.scrollLeft / (first.offsetWidth + Number.parseFloat(getComputedStyle(stack).columnGap))));
  };

  const follow = () => {
    frame = 0;
    if (!strip()) return;
    survey();
    // Flow shows a caption only once its cover is nearly centred; CSS runs the fade on its own clock.
    slides().forEach((slide) => slide.toggleAttribute('data-proto-near', Math.abs(centreOffset(slide)) < slide.offsetWidth * 0.12));
    if (driven === stack) return;
    if (!shown().length) return;
    const slug = shown().reduce((best, slide) => (Math.abs(centreOffset(slide)) < Math.abs(centreOffset(best)) ? slide : best)).dataset.stageSlide;
    const controller = currentHomeStage();
    if (!slug || !controller) return;
    if (slug !== controller.activeSlug) controller.activate(slug, { instant: true });
    mark();
  };

  // Reel: the lists sit in one vertical scroller tied to the strip, each moving the other as it scrolls.
  const lists = [...root.querySelectorAll<HTMLElement>('[data-home-list]')];
  const typed = lists.filter((list) => !list.hidden);
  const well = Object.assign(document.createElement('div'), { className: 'home-proto-well' });
  const types = Object.assign(document.createElement('div'), { className: 'home-proto-types' });
  typed.forEach((list) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: list.querySelector('.site-heading')?.textContent?.trim() ?? '' });
    button.addEventListener('click', () => {
      const first = shown().find((slide) => list.contains(rowFor(slide.dataset.stageSlide) ?? null));
      if (first) stack.scrollBy({ left: centreOffset(first), behavior: 'smooth' });
    });
    types.append(button);
  });
  stage.prepend(types);
  scope.add(() => types.remove());
  function mark() {
    const row = rowFor(currentHomeStage()?.activeSlug);
    typed.forEach((list, index) => types.children[index].setAttribute('aria-pressed', String(Boolean(row && list.contains(row)))));
  }
  const house = (inside: boolean) => {
    if (inside === well.isConnected || !lists.length) return;
    if (inside) {
      lists[0].before(well);
      well.append(...lists);
    } else {
      well.before(...lists);
      well.remove();
    }
  };
  scope.add(() => house(false));

  const translate = (from: number[], to: number[], value: number) => {
    const next = from.findIndex((stop) => stop >= value);
    if (next <= 0) return to[next < 0 ? to.length - 1 : 0];
    return to[next - 1] + (to[next] - to[next - 1]) * (value - from[next - 1]) / (from[next] - from[next - 1] || 1);
  };
  const hold = () => {
    window.clearTimeout(release);
    release = window.setTimeout(() => {
      driven?.removeAttribute('data-proto-driven');
      driven = null;
    }, 120);
  };
  // The strip carries the list with it; the list only turns the strip once a row has settled on its detent.
  const tie = (driver: HTMLElement) => {
    if (!reel()) return;
    if (driven === driver) return hold();
    const inset = Number.parseFloat(getComputedStyle(well).scrollPaddingTop) || 0;
    const pairs = shown().flatMap((slide) => {
      const row = rowFor(slide.dataset.stageSlide);
      return row ? [{ slide, x: stack.scrollLeft + centreOffset(slide), y: well.scrollTop + row.getBoundingClientRect().top - well.getBoundingClientRect().top - inset }] : [];
    });
    if (!pairs.length) return;
    const x = pairs.map((pair) => pair.x);
    const y = pairs.map((pair) => pair.y);
    const follower = driver === stack ? well : stack;
    driven = follower;
    follower.toggleAttribute('data-proto-driven', true);
    if (driver === stack) well.scrollTop = translate(x, y, stack.scrollLeft);
    else {
      const near = y.reduce((best, stop, index) => (Math.abs(stop - well.scrollTop) < Math.abs(y[best] - well.scrollTop) ? index : best), 0);
      const slug = pairs[near].slide.dataset.stageSlide;
      const controller = currentHomeStage();
      if (slug && controller && slug !== controller.activeSlug && Math.abs(y[near] - well.scrollTop) <= 12) {
        controller.activate(slug, { instant: true });
        mark();
        stack.scrollBy({ left: x[near] - stack.scrollLeft, behavior: 'smooth' });
      }
    }
    hold();
  };
  scope.add(() => window.clearTimeout(release));
  scope.listen(well, 'scroll', () => tie(well), { passive: true });

  const sync = () => {
    house(reel());
    slides().forEach((slide) => slide.toggleAttribute('data-proto-hidden', !rowFor(slide.dataset.stageSlide)));
    plan.replaceChildren(...shown().map((slide, index, all) => {
      slide.style.setProperty('--home-flow-index', String(index));
      stack.style.setProperty('--home-flow-last', String(all.length - 1));
      const cover = Object.assign(document.createElement('div'), { className: 'home-proto-plan__cover' });
      cover.style.setProperty('--home-flow-index', String(index));
      cover.style.backgroundImage = `url("${slide.querySelector('img')?.currentSrc ?? ''}")`;
      return cover;
    }));
    stack.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove());
    stack.append(...shown().map(() => Object.assign(document.createElement('div'), { className: 'home-proto-stop' })));
    window.dispatchEvent(new Event('resize'));
    if (!strip()) return;
    const slug = currentHomeStage()?.activeSlug;
    const active = slides().find((slide) => slide.dataset.stageSlide === slug && !slide.hasAttribute('data-proto-hidden'));
    if (active) stack.scrollLeft += centreOffset(active);
    follow();
    mark();
    tie(stack);
  };

  scope.listen(stack, 'scroll', () => {
    tie(stack);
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

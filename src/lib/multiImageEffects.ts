import { createPageScope } from './pageLifecycle';

const RANGE = 3;
const FADE_PX = 28;
const SLIDE_PROPS = ['--multi-image-fx-d', '--multi-image-fx-i'];

export const multiImageEffectPath = () => (
  typeof CSS !== 'undefined' && CSS.supports('view-timeline: --multi-image-fx inline') ? 'timeline' : 'script'
);

const effectOf = (block: HTMLElement) => (block.dataset.orientation === 'vertical' ? 'none' : block.dataset.effect || 'none');
const surfaceOf = (slide: HTMLElement) => slide.querySelector<HTMLElement>(':scope > .project-image-carousel__surface');
const pinned = (effect: string) => effect.startsWith('shift') || effect.startsWith('flow');

function bindBlock(block: HTMLElement) {
  const scope = createPageScope();
  const track = block.querySelector<HTMLElement>('[data-carousel-track]');
  const clip = block.querySelector<HTMLElement>('[data-carousel-clip]');
  if (!track || !clip) return () => scope.destroy();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scripted = multiImageEffectPath() === 'script';
  let slides: HTMLElement[] = [];
  let offsets: number[] = [];
  let heights: number[] = [];
  let pitch = 1;
  let frame = 0;
  let scroll = 0;

  const effect = () => (reduced.matches ? 'none' : effectOf(block));

  const clear = () => {
    owned().forEach((slide) => {
      SLIDE_PROPS.forEach((name) => slide.style.removeProperty(name));
      surfaceOf(slide)?.style.removeProperty('translate');
    });
    block.style.removeProperty('--multi-image-fx-rest');
    clip.style.removeProperty('--multi-image-fx-fade');
    block.removeAttribute('data-multi-image-fx-fading');
  };

  const owned = () => [...track.querySelectorAll<HTMLElement>(':scope > [data-carousel-slide]')];

  const measure = () => {
    const current = effect();
    if (current === 'none') { clear(); return; }
    slides = owned()
      .filter((slide) => slide.dataset.carouselIndex !== undefined)
      .sort((a, b) => Number(a.dataset.carouselIndex) - Number(b.dataset.carouselIndex));
    slides.forEach((slide, index) => slide.style.setProperty('--multi-image-fx-i', String(index)));
    offsets = slides.map((slide) => slide.offsetLeft);
    heights = slides.map((slide) => (slide.querySelector<HTMLElement>('[data-carousel-frame]') ?? slide).offsetHeight);
    pitch = offsets.length > 1 ? offsets[1] - offsets[0] : (slides[0]?.offsetWidth || 1);
    scroll = track.scrollLeft;
    update();
  };

  const update = () => {
    frame = 0;
    const current = effect();
    if (current === 'none' || !slides.length) return;
    const progress = Math.min(Math.max(scroll / pitch, 0), slides.length - 1);
    const nearest = Math.round(progress);
    if (Math.abs(progress - nearest) < 0.02) block.style.setProperty('--multi-image-fx-rest', String(nearest));
    if (scripted) {
      slides.forEach((slide, index) => {
        const d = Math.min(Math.max((offsets[index] - scroll) / pitch, -RANGE), RANGE);
        slide.style.setProperty('--multi-image-fx-d', d.toFixed(4));
        const surface = surfaceOf(slide);
        if (pinned(current)) surface?.style.setProperty('translate', `${(-d * pitch).toFixed(2)}px 0`);
        else surface?.style.removeProperty('translate');
      });
    }
    const dynamic = block.dataset.heightMode === 'dynamic' && pinned(current);
    const left = Math.floor(progress);
    const t = progress - left;
    const fade = dynamic ? Math.min(FADE_PX, Math.abs((heights[left + 1] ?? heights[left]) - heights[left])) * Math.sin(Math.PI * t) : 0;
    if (fade > 0.5) {
      clip.style.setProperty('--multi-image-fx-fade', `${fade.toFixed(1)}px`);
      block.setAttribute('data-multi-image-fx-fading', '');
    } else if (block.hasAttribute('data-multi-image-fx-fading')) {
      block.removeAttribute('data-multi-image-fx-fading');
      clip.style.removeProperty('--multi-image-fx-fade');
    }
  };

  const schedule = () => { if (!frame) frame = scope.frame(update); };

  scope.listen(track, 'scroll', () => { scroll = track.scrollLeft; schedule(); }, { passive: true });
  scope.listen(window, 'resize', measure, { passive: true });
  scope.listen(reduced, 'change', measure);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => measure());
    observer.observe(clip);
    scope.add(() => observer.disconnect());
  }
  const attributes = new MutationObserver(() => {
    block.style.setProperty('--multi-image-fx-rest', block.dataset.activeIndex || '0');
    measure();
  });
  attributes.observe(block, { attributes: true, attributeFilter: ['data-effect', 'data-orientation', 'data-height-mode'] });
  scope.add(() => attributes.disconnect());
  scope.add(clear);
  block.style.setProperty('--multi-image-fx-rest', block.dataset.activeIndex || '0');
  measure();
  return () => scope.destroy();
}

export function bindMultiImageEffects(root: ParentNode = document) {
  const cleanups = [...root.querySelectorAll<HTMLElement>('[data-project-image-carousel]')].map(bindBlock);
  return () => cleanups.forEach((cleanup) => cleanup());
}

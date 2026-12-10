import type { createPageScope } from './pageLifecycle';

export const TOUCH_SELECTED_CLASS = 'is-dev-touch-selected';
export const TOUCH_SELECTION_EVENT = 'vcd:dev-touch-selection';

const SELECTABLE = [
  '[data-dev-section-reorderable]',
  '[data-dev-image-target]',
  '.dev-grid-edit-target',
  '.dev-carousel-edit-target',
  '.project-grid__item',
  '[data-site-row]',
  '.project-details__row',
  '.project-rail__detail',
  '[data-rail-empty]',
  '.header-menu__item',
  '.dev-asset-manager__card',
].join(', ');

const PASSTHROUGH = [
  'button',
  '[role="button"]',
  'input',
  'select',
  'textarea',
  'summary',
  'label',
  '[contenteditable]:not([contenteditable="false"])',
  '.dev-section-drag-handle',
  '[data-dev-edit-trigger]',
  'video',
  'media-controller',
  '[popover]',
].join(', ');

const TAP_SLOP = 10;
const TAP_MS = 300;
const CLICK_WINDOW_MS = 700;

interface Press { x: number; y: number; t: number }

export const isTap = (down: Press, up: Press) =>
  Math.hypot(up.x - down.x, up.y - down.y) <= TAP_SLOP && up.t - down.t <= TAP_MS;

const surfaceOf = (el: Element) => el.closest('.dev-overlay');

export const touchSelectionChain = (target: Element | null) => {
  const chain: HTMLElement[] = [];
  const surface = target ? surfaceOf(target) : null;
  for (let el = target?.closest<HTMLElement>(SELECTABLE) ?? null; el && (!surface || surface.contains(el)); el = el.parentElement?.closest<HTMLElement>(SELECTABLE) ?? null) chain.push(el);
  return chain;
};

export const swallowsFirstTap = (path: EventTarget[]) =>
  !path.some((node) => node instanceof Element && node.matches(PASSTHROUGH));

export const clearTouchSelection = (surface?: Element | null) => {
  let cleared = false;
  document.querySelectorAll(`.${TOUCH_SELECTED_CLASS}`).forEach((el) => {
    if (surface !== undefined && surfaceOf(el) !== surface) return;
    el.classList.remove(TOUCH_SELECTED_CLASS);
    cleared = true;
  });
  if (cleared) window.dispatchEvent(new CustomEvent(TOUCH_SELECTION_EVENT));
  return cleared;
};

export const bindTouchSelection = (scope: ReturnType<typeof createPageScope>, enabled: () => boolean) => {
  let press: Press | null = null;
  let swallowNextClick: number | null = null;

  scope.listen(window, 'pointerdown', (event) => {
    press = event.pointerType === 'touch' && event.isPrimary ? { x: event.clientX, y: event.clientY, t: event.timeStamp } : null;
  }, true);
  scope.listen(window, 'pointercancel', () => { press = null; }, true);
  scope.listen(window, 'pointerup', (event) => {
    const down = press;
    press = null;
    swallowNextClick = null;
    if (!down || !enabled() || !isTap(down, { x: event.clientX, y: event.clientY, t: event.timeStamp })) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('.dev-gap-toolbar')) return;
    const chain = touchSelectionChain(target);
    const surface = surfaceOf(target);
    if (!chain.length) {
      if (!surface && target.closest('#site-wrapper') && !target.closest('[popover]')) clearTouchSelection(null);
      return;
    }
    const alreadySelected = chain[0].classList.contains(TOUCH_SELECTED_CLASS);
    if (swallowsFirstTap(event.composedPath()) && !alreadySelected) swallowNextClick = event.timeStamp;
    document.querySelectorAll(`.${TOUCH_SELECTED_CLASS}`).forEach((el) => {
      if (surfaceOf(el) === surface && !chain.includes(el as HTMLElement)) el.classList.remove(TOUCH_SELECTED_CLASS);
    });
    chain.forEach((el) => el.classList.add(TOUCH_SELECTED_CLASS));
    if (!alreadySelected) window.dispatchEvent(new CustomEvent(TOUCH_SELECTION_EVENT));
  }, true);
  scope.listen(window, 'click', (event) => {
    const at = swallowNextClick;
    swallowNextClick = null;
    if (at === null || event.timeStamp - at > CLICK_WINDOW_MS) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
};

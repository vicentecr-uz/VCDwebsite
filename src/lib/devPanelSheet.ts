import type { createPageScope } from './pageLifecycle';

export const SHEET_QUERY = '(max-width: 40em)';
export const SHEET_MOTION_MS = 240;

const CLOSE_DISTANCE = 96;
const FLICK_DISTANCE = 24;
const FLICK_SPEED = 0.6;
const REVEAL_MARGIN = 12;

export const isSheet = (view: Window = window) => view.matchMedia(SHEET_QUERY).matches;

export const keyboardInset = (innerHeight: number, viewport: { height: number; offsetTop: number }) =>
  Math.max(0, Math.round(innerHeight - viewport.height - viewport.offsetTop));

export const swipeCloses = (distance: number, elapsedMs: number) =>
  distance >= CLOSE_DISTANCE || (distance >= FLICK_DISTANCE && distance / Math.max(1, elapsedMs) >= FLICK_SPEED);

export const scrollDeltaAboveSheet = (target: { top: number; bottom: number }, sheetTop: number, topInset: number) => {
  const overlap = target.bottom - (sheetTop - REVEAL_MARGIN);
  if (overlap <= 0) return 0;
  return Math.min(overlap, Math.max(0, target.top - topInset));
};

type Scope = ReturnType<typeof createPageScope>;

export const bindKeyboardInset = (scope: Scope) => {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const sync = () => {
    root.style.setProperty('--dev-sheet-kb', `${keyboardInset(window.innerHeight, viewport)}px`);
    root.style.setProperty('--dev-visible-height', `${viewport.height}px`);
  };
  scope.listen(viewport, 'resize', sync);
  scope.listen(viewport, 'scroll', sync);
  sync();
  scope.add(() => {
    root.style.removeProperty('--dev-sheet-kb');
    root.style.removeProperty('--dev-visible-height');
  });
};

export const bindSheetSwipe = (scope: Scope, overlay: HTMLElement, head: HTMLElement, active: () => boolean, close: () => void) => {
  let drag: { id: number; y: number; t: number } | null = null;
  const end = (event: PointerEvent, cancelled: boolean) => {
    if (!drag || drag.id !== event.pointerId) return;
    const { y, t } = drag;
    drag = null;
    const distance = event.clientY - y;
    overlay.classList.remove('is-sheet-dragging');
    overlay.style.removeProperty('--dev-sheet-drag');
    if (head.hasPointerCapture(event.pointerId)) head.releasePointerCapture(event.pointerId);
    if (!cancelled && swipeCloses(distance, event.timeStamp - t)) close();
  };
  scope.listen(head, 'pointerdown', (event) => {
    if (drag || !active() || event.button !== 0 || (event.target as HTMLElement | null)?.closest('[data-drag-ignore]')) return;
    drag = { id: event.pointerId, y: event.clientY, t: event.timeStamp };
    overlay.classList.add('is-sheet-dragging');
    head.setPointerCapture(event.pointerId);
  });
  scope.listen(head, 'pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    overlay.style.setProperty('--dev-sheet-drag', `${Math.max(0, event.clientY - drag.y)}px`);
  });
  scope.listen(head, 'pointerup', (event) => end(event, false));
  scope.listen(head, 'pointercancel', (event) => end(event, true));
  scope.listen(head, 'lostpointercapture', (event) => end(event, true));
};

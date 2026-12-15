const RELEASE_KEYS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

export function pinEditedBlock(block: HTMLElement): () => void {
  const view = block.ownerDocument.defaultView!;
  const root = block.ownerDocument.documentElement;
  const resizing = () => root.hasAttribute('data-viewport-flux');
  const ratioNow = () => block.getBoundingClientRect().top / view.innerHeight;
  block.setAttribute('data-dev-editing', '');
  let ratio = ratioNow();
  let size = `${view.innerWidth}x${view.innerHeight}`;
  let frame = 0;
  let until = 0;
  const hold = () => {
    const delta = block.getBoundingClientRect().top - ratio * view.innerHeight;
    if (Math.abs(delta) >= 0.5) view.scrollBy({ top: delta, behavior: 'instant' });
  };
  const observer = new view.ResizeObserver(hold);
  const stop = () => {
    view.cancelAnimationFrame(frame);
    frame = 0;
    observer.disconnect();
  };
  const settle = () => {
    hold();
    if (performance.now() < until) frame = view.requestAnimationFrame(settle);
    else stop();
  };
  const onResize = () => {
    const next = `${view.innerWidth}x${view.innerHeight}`;
    if (resizing() || next === size) return;
    size = next;
    hold();
    until = performance.now() + 600;
    if (frame) return;
    observer.observe(block);
    const main = block.closest('main');
    if (main) observer.observe(main);
    frame = view.requestAnimationFrame(settle);
  };
  const onScroll = () => {
    if (!frame && !resizing()) ratio = ratioNow();
  };
  view.addEventListener('resize', onResize);
  view.addEventListener('scroll', onScroll, { passive: true });
  for (const type of RELEASE_KEYS) view.addEventListener(type, stop, { capture: true, passive: true });
  return () => {
    stop();
    block.removeAttribute('data-dev-editing');
    view.removeEventListener('resize', onResize);
    view.removeEventListener('scroll', onScroll);
    for (const type of RELEASE_KEYS) view.removeEventListener(type, stop, { capture: true });
  };
}

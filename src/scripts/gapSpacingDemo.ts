import { createDemoBlockReorder } from '../lib/demoBlockReorder';
import { createDemoIndicatorLayer, demoHostFrame } from '../lib/demoIndicatorLayer';
import { createDemoBlockGuide } from '../lib/demoBlockGuide';
import { createDemoGapSpacing } from '../lib/demoGapSpacing';

export function mountGapSpacingDemo(host: HTMLElement) {
  const life = new AbortController();
  const { signal } = life;
  const image = host.querySelector<HTMLElement>('.project-image')!;
  let syncBar = () => {};
  const gaps = createDemoGapSpacing(host, { onChange: () => syncBar() });
  gaps.restore(['group', 'related', 'group']);
  gaps.setSavedState(gaps.getState());
  const trigger = host.ownerDocument.createElement('a');
  trigger.href = '/on-page-image-crop';
  trigger.target = '_top';
  trigger.className = 'dev-block-edit-trigger';
  trigger.textContent = 'Edit image';
  image.classList.add('dev-block-edit-target');
  image.append(trigger);
  let guide: ReturnType<typeof createDemoBlockGuide>;
  const reorder = createDemoBlockReorder(host, {
    scroll: true,
    onLift: () => { gaps.setSuppressed(true); host.toggleAttribute('data-reordering', true); syncBar(); },
    onSettle: () => { gaps.setSuppressed(false); host.removeAttribute('data-reordering'); syncBar(); },
  });
  const viewport = host.closest<HTMLElement>('[data-page-viewport]')
    ?? host.ownerDocument.scrollingElement
    ?? host.ownerDocument.documentElement;
  const revertButton = host.querySelector<HTMLButtonElement>('[data-block-revert]')!;
  const actionBar = host.querySelector<HTMLElement>('[data-block-save-bar]');
  const saveButton = host.querySelector<HTMLButtonElement>('[data-block-save]')!;
  const actionControls = host.querySelector<HTMLElement>('.block-demo-actions');
  const resetControls = host.querySelector<HTMLElement>('.gap-spacing-demo__reset-controls');
  const cursor = host.querySelector<HTMLElement>('[data-block-guide-cursor]')!;
  const snapshot = () => ({ order: reorder.getOrder(), gaps: gaps.getState() });
  const original = snapshot();
  let saved = original;
  syncBar = () => {
    const state = snapshot();
    const dirty = state.order.some((block, index) => block !== saved.order[index])
      || JSON.stringify(state.gaps) !== JSON.stringify(saved.gaps);
    if (actionBar) actionBar.hidden = !dirty;
    revertButton.disabled = saveButton.disabled = !dirty || host.hasAttribute('data-reordering');
  };
  const restore = (state: typeof original) => {
    reorder.restore(state.order); gaps.restore(state.gaps);
    viewport.scrollTo({ top: 0, left: 0, behavior: 'instant' }); syncBar();
  };
  guide = createDemoBlockGuide({
    root: host, cursor,
    imageBlock: image.closest<HTMLElement>('[data-reorder-demo-block]')!,
    textBlock: host.querySelector<HTMLElement>('[data-block-kind="text"]')!,
    gaps, reorder, revertButton,
  });
  revertButton.addEventListener('click', () => restore(saved), { signal });
  saveButton.addEventListener('click', () => { saved = snapshot(); gaps.setSavedState(saved.gaps); syncBar(); }, { signal });
  const resetButton = host.querySelector('[data-gap-reset]');
  resetButton?.addEventListener('click', () => {
    guide.stop(); saved = original; gaps.setSavedState(original.gaps); restore(original); guide.play();
  }, { signal });
  const controlHost = demoHostFrame(host.ownerDocument.defaultView!)?.parentElement ?? host.ownerDocument.body;
  if (actionControls) controlHost.append(actionControls);
  if (resetControls) controlHost.append(resetControls);
  const indicators = createDemoIndicatorLayer(host);
  indicators.element.append(cursor);
  return () => {
    if (actionControls) host.append(actionControls);
    if (resetControls) host.append(resetControls);
    host.append(cursor);
    indicators.destroy();
    life.abort(); guide.destroy(); syncBar = () => {}; reorder.destroy(); gaps.destroy(); trigger.remove();
    image.classList.remove('dev-block-edit-target');
  };
}

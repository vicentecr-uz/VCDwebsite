import { createPageScope } from '../lib/pageLifecycle';
import { pageHistory } from '../lib/devHistory';
import { boardViewports as breakpoints, resolveRedditBoardHeights, type BoardHeights, type BoardViewport as Breakpoint } from '../lib/redditBoardHeight';

export const initDevRedditBoardHeight = () => {
  const panel = document.querySelector<HTMLElement>('[data-reddit-board-height-panel]');
  const input = panel?.querySelector<HTMLInputElement>('[data-reddit-board-height-value]');
  const reset = panel?.querySelector<HTMLButtonElement>('[data-reddit-board-reset]');
  const status = panel?.querySelector<HTMLElement>('[data-reddit-board-status]');
  const viewportButtons = panel ? [...panel.querySelectorAll<HTMLButtonElement>('[data-reddit-board-viewport]')] : [];
  if (!panel || !input || !reset || !status || viewportButtons.length !== 3) return;

  const scope = createPageScope();
  const { signal } = scope;
  let root: HTMLElement | null = null;
  let grabber: HTMLElement | null = null;
  const handles = new Map<HTMLElement, HTMLButtonElement>();
  const drafts = new WeakMap<HTMLElement, BoardHeights>();
  let values = resolveRedditBoardHeights({});
  let authored: BoardHeights = {};
  let selected: Breakpoint = 'desktop';
  let dragging = false;
  let moved = false;
  let pointerStartY = 0;
  let valueStart = 0;
  let pointerY = 0;
  let frame = 0;
  let sliderPointerId: number | null = null;
  let gesture: { board: HTMLElement; before: BoardHeights } | null = null;
  let settling: Animation | undefined;
  const saveTimers = new Map<HTMLElement, number>();
  let writeQueue = Promise.resolve();

  const actualViewport = (): Breakpoint => matchMedia('(max-width: 36em)').matches
    ? 'mobile' : matchMedia('(max-width: 52em)').matches ? 'tablet' : 'desktop';
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const identity = (board: HTMLElement) => JSON.stringify([
    board.dataset.redditBoardDocument, board.dataset.devContentId || board.dataset.redditBoardPath,
  ]);
  const resolveValues = () => { values = resolveRedditBoardHeights(authored); };
  const persist = (board: HTMLElement) => {
    const timer = saveTimers.get(board);
    if (timer !== undefined) window.clearTimeout(timer);
    saveTimers.delete(board);
    const write = writeQueue.then(async () => {
      const draft = drafts.get(board);
      const value = JSON.stringify(draft);
      if (!draft || value === (board.dataset.redditBoardAuthored || '{}')) return;
      const document = board.dataset.redditBoardDocument;
      const path = JSON.parse(board.dataset.redditBoardPath!);
      const sectionId = board.dataset.devContentId;
      try {
        const response = await fetch('/api/content-spacing', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({ changes: [{ document, path, ...(sectionId && { target: { sectionId } }), value: draft }] }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not save height.');
        board.dataset.redditBoardAuthored = value;
        if (root === board) status.textContent = '';
        if (!signal.aborted) window.dispatchEvent(new Event('vcd:dev-content-written'));
      } catch (error) {
        if (root === board) status.textContent = error instanceof Error ? error.message : 'Could not save height.';
        throw error;
      }
    });
    writeQueue = write.catch(() => {});
    return write;
  };
  const scheduleSave = (board: HTMLElement) => {
    window.clearTimeout(saveTimers.get(board));
    saveTimers.set(board, window.setTimeout(() => { void persist(board).catch(() => {}); }, 300));
  };
  const restoreHeight = (board: HTMLElement, key: string, snapshot: BoardHeights) => {
    const target = board.isConnected ? board : [...document.querySelectorAll<HTMLElement>('[data-reddit-board-document]')]
      .find((candidate) => identity(candidate) === key);
    if (!target) return;
    const restored = { ...snapshot };
    drafts.set(target, restored);
    if (target === root) {
      authored = restored;
      resolveValues();
      sync();
    } else {
      const resolved = resolveRedditBoardHeights(restored);
      breakpoints.forEach((viewport) => target.style.setProperty(`--rcb-height-${viewport}`, `${resolved[viewport]}em`));
    }
    scheduleSave(target);
  };
  const recordHeight = (board: HTMLElement, before: BoardHeights, after: BoardHeights, mergeKey?: string) => {
    if (pageHistory.replaying || breakpoints.every((viewport) => before[viewport] === after[viewport])) return;
    const key = identity(board);
    pageHistory.push({
      label: 'Board height',
      mergeKey,
      undo: () => restoreHeight(board, key, before),
      redo: () => restoreHeight(board, key, after),
    });
  };
  const beginGesture = () => {
    if (!root) return;
    pageHistory.breakGroup();
    gesture = { board: root, before: { ...authored } };
  };
  const endGesture = (cancelled = false) => {
    const current = gesture;
    gesture = null;
    if (!current || cancelled) return;
    recordHeight(current.board, current.before, { ...(drafts.get(current.board) ?? current.before) });
  };
  const setHeight = (height: number | null, merge = true) => {
    if (!root) return;
    const before = { ...authored };
    authored = { ...authored, [selected]: height };
    drafts.set(root, authored);
    resolveValues();
    sync();
    scheduleSave(root);
    if (!gesture) recordHeight(root, before, { ...authored }, merge ? `board-height:${identity(root)}:${selected}` : undefined);
  };
  const preview = () => { if (root) breakpoints.forEach((breakpoint) => root!.style.setProperty(`--rcb-height-${breakpoint}`, `${values[breakpoint]}em`)); };
  const frameBox = () => {
    const rect = window.frameElement?.getBoundingClientRect();
    return rect ? { x: rect.left, y: rect.top, scale: rect.width / window.innerWidth || 1 } : null;
  };
  let restBox = frameBox();
  let held: { x: number; y: number } | null = null;
  const positionPanel = () => {
    if (document.documentElement.hasAttribute('data-viewport-flux') || sliderPointerId !== null || !grabber || panel.hidden) return;
    restBox = frameBox();
    held = null;
    const rect = grabber.getBoundingClientRect();
    const left = clamp(rect.left + rect.width / 2 - panel.offsetWidth / 2, 8, window.innerWidth - panel.offsetWidth - 8);
    panel.style.left = `${left}px`;
    const boardBottom = grabber.parentElement?.getBoundingClientRect().bottom ?? rect.bottom;
    panel.style.top = `${Math.max(boardBottom, rect.bottom) + 6}px`;
  };
  const sync = () => {
    input.value = String(Math.round(values[selected]));
    input.dispatchEvent(new Event('vcd:range-refresh'));
    viewportButtons.forEach((button) => {
      const viewport = button.dataset.redditBoardViewport as Breakpoint;
      button.classList.toggle('is-active', viewport === selected);
      button.setAttribute('aria-pressed', String(viewport === selected));
      const overridden = typeof authored[viewport] === 'number';
      button.toggleAttribute('data-override', overridden);
      if (overridden) button.setAttribute('aria-description', 'Custom height');
      else button.removeAttribute('aria-description');
    });
    const local = typeof authored[selected] === 'number';
    let from = selected;
    while (authored[from] === null && from !== 'desktop') from = breakpoints[breakpoints.indexOf(from) - 1];
    const inheritedFrom = from === selected ? 'default' : `${from[0].toUpperCase()}${from.slice(1)}`;
    input.setAttribute('aria-description', local ? 'Custom height' : `Inherited from ${inheritedFrom}`);
    reset.hidden = !local;
    preview();
    positionPanel();
  };
  const bind = (target: HTMLElement) => {
    if (root === target) return;
    if (root) close();
    root = target;
    try {
      authored = drafts.get(target) ?? JSON.parse(target.dataset.redditBoardAuthored || '{}') as BoardHeights;
    } catch { authored = {}; }
    resolveValues();
    selected = actualViewport();
    grabber = handles.get(target) ?? null;
    status.textContent = '';
    sync();
  };
  const close = () => {
    endGesture();
    sliderPointerId = null;
    grabber?.setAttribute('aria-expanded', 'false');
    if (panel.hidden) return;
    panel.hidden = true;
    window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', { detail: { panel } }));
  };
  const open = () => {
    if (!root) return;
    panel.hidden = false;
    grabber?.setAttribute('aria-expanded', 'true');
    panel.style.zIndex = '61';
    sync();
    window.dispatchEvent(new CustomEvent('vcd:dev-edit-open', { detail: { panel, trigger: grabber } }));
    positionPanel();
  };
  const renderDrag = () => {
    frame = 0;
    const em = parseFloat(getComputedStyle(root || panel).fontSize) || 16;
    values[selected] = clamp(valueStart + (pointerY - pointerStartY) / em, 8, 60);
    moved = moved || Math.abs(pointerY - pointerStartY) > 4;
    sync();
  };
  const toggle = () => { if (panel.hidden) open(); else close(); };
  const endDrag = (cancelled = false) => {
    if (!grabber || !dragging) return;
    if (frame) cancelAnimationFrame(frame);
    renderDrag();
    dragging = false;
    delete grabber.dataset.dragging;
    if (cancelled || !moved) {
      endGesture(true);
      resolveValues();
      sync();
      return;
    }
    const shell = grabber.parentElement;
    const from = shell?.getBoundingClientRect().height;
    setHeight(clamp(Math.round(values[selected]), 8, 60));
    endGesture();
    const to = shell?.getBoundingClientRect().height;
    if (shell && from !== undefined && to !== undefined && Math.abs(to - from) >= 0.5
      && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const animation = shell.animate([{ height: `${from}px` }, { height: `${to}px` }], {
        duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      });
      settling = animation;
      const follow = () => {
        positionPanel();
        if (animation.playState === 'running') scope.frame(follow);
      };
      scope.frame(follow);
    }
    if (panel.hidden) open();
  };
  const beginSliderInteraction = (event: PointerEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement | null)?.closest('[data-range-edit]')) return;
    beginGesture();
    sliderPointerId = event.pointerId;
  };
  const endSliderInteraction = (event?: PointerEvent) => {
    if (event && sliderPointerId !== event.pointerId) return;
    if (sliderPointerId === null) return;
    endGesture();
    sliderPointerId = null;
    positionPanel();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!grabber || event.button !== 0) return;
    beginGesture();
    dragging = true;
    moved = false;
    pointerStartY = pointerY = event.clientY;
    const shell = grabber.parentElement;
    const em = parseFloat(getComputedStyle(root || panel).fontSize) || 16;
    valueStart = shell && actualViewport() === selected ? shell.getBoundingClientRect().height / em : values[selected];
    settling?.cancel();
    grabber.dataset.dragging = '';
    grabber.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    pointerY = event.getCoalescedEvents?.().at(-1)?.clientY ?? event.clientY;
    if (!frame) frame = requestAnimationFrame(renderDrag);
  };
  const mountGrabber = (board: HTMLElement) => {
    const shell = board.querySelector('.reddit-comment-board__shell');
    if (!shell) return;
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'reddit-board-height-grabber';
    handle.setAttribute('aria-label', 'Adjust Reddit board height');
    handle.setAttribute('aria-controls', panel.id);
    handle.setAttribute('aria-expanded', 'false');
    shell.append(handle);
    handles.set(board, handle);
    scope.add(() => handle.remove());
    handle.addEventListener('pointerdown', (event) => { bind(board); onPointerDown(event); }, { signal });
    handle.addEventListener('pointermove', onPointerMove, { signal });
    handle.addEventListener('pointerup', () => endDrag(), { signal });
    handle.addEventListener('pointercancel', () => endDrag(true), { signal });
    handle.addEventListener('click', (event) => {
      if (event.detail && moved) return;
      bind(board);
      toggle();
    }, { signal });
    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      bind(board);
      setHeight(clamp(values[selected] + (event.key === 'ArrowDown' ? 1 : -1), 8, 60));
      if (panel.hidden) open();
    }, { signal });
  };
  viewportButtons.forEach((button) => button.addEventListener('click', () => {
    const viewport = button.dataset.redditBoardViewport as Breakpoint;
    if (!root || !breakpoints.includes(viewport)) return;
    selected = viewport;
    if (viewport !== actualViewport()) {
      window.dispatchEvent(new CustomEvent('vcd:edit-viewport-request', { detail: { preset: viewport } }));
    }
    sync();
  }, { signal }));
  input.addEventListener('input', () => { if (input.validity.valid) setHeight(input.valueAsNumber); }, { signal });
  const sliderField = input.closest<HTMLElement>('[data-dev-range-field]') ?? input;
  sliderField.addEventListener('pointerdown', beginSliderInteraction, { signal });
  sliderField.addEventListener('lostpointercapture', endSliderInteraction, { signal });
  scope.listen(document, 'pointerup', endSliderInteraction as EventListener, true);
  scope.listen(document, 'pointercancel', endSliderInteraction as EventListener, true);
  reset.addEventListener('click', () => { pageHistory.breakGroup(); setHeight(null, false); }, { signal });
  scope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent<{ panel?: HTMLElement; trigger?: HTMLElement }>) => {
    if (event.detail?.panel !== panel) return;
    const target = event.detail.trigger?.closest<HTMLElement>('[data-reddit-comment-board]') ?? document.querySelector<HTMLElement>('[data-reddit-board-document]');
    if (target && target !== root) bind(target);
    if (!panel.hidden) { sync(); positionPanel(); }
  }) as EventListener);
  scope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent<{ panel?: HTMLElement }>) => { if (event.detail?.panel === panel) close(); }) as EventListener);
  scope.listen(document, 'pointerdown', (event) => { if (panel.hidden || (event.target instanceof Node && (panel.contains(event.target) || grabber?.contains(event.target)))) return; close(); }, true);
  scope.listen(window, 'keydown', (event) => { if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); event.stopImmediatePropagation(); close(); } }, true);
  const syncViewport = () => {
    const viewport = actualViewport();
    if (!root || selected === viewport) return;
    selected = viewport;
    sync();
  };
  for (const query of ['(max-width: 36em)', '(max-width: 52em)']) {
    scope.listen(matchMedia(query), 'change', syncViewport);
  }
  scope.listen(window, 'vcd:viewport-flux-frame', () => {
    const box = frameBox();
    if (panel.hidden || !box || !restBox) return;
    held ??= { x: restBox.x + restBox.scale * Number.parseFloat(panel.style.left), y: restBox.y + restBox.scale * Number.parseFloat(panel.style.top) };
    if (!Number.isFinite(held.x) || !Number.isFinite(held.y)) return;
    panel.style.left = `${(held.x - box.x) / box.scale}px`;
    panel.style.top = `${(held.y - box.y) / box.scale}px`;
  });
  scope.listen(window, 'vcd:viewport-flux-end', () => {
    scope.frame(() => scope.frame(positionPanel));
  });
  scope.listen(window, 'resize', positionPanel);
  scope.listen(window, 'scroll', positionPanel, true);
  const boards = [...document.querySelectorAll<HTMLElement>('[data-reddit-board-document]')];
  boards.forEach(mountGrabber);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    for (const timer of saveTimers.values()) window.clearTimeout(timer);
    settling?.cancel();
    scope.destroy();
  };
};

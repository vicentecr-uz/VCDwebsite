import { activeSectionId } from '../lib/activeSection';
import { createPageScope } from '../lib/pageLifecycle';
import { createBezierEaser, revealScrollTop, sectionScrollCurve, sectionScrollDuration, sectionScrollTop } from '../lib/sectionScroll';

const CLICK_LOCK_MS = 700;
const SETTLE_LOCK_MS = 120;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
const ease = createBezierEaser(sectionScrollCurve);

const editingOutline = () => {
  const { classList } = document.documentElement;
  return classList.contains('show-section-nav-editor') && classList.contains('is-dev-mode');
};

export function mountSectionOutline(nav: HTMLElement) {
  const scope = createPageScope();
  const shell = nav.closest<HTMLElement>('[data-page-shell]');
  const links = () => [...nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const targetId = (link: HTMLAnchorElement) => link.getAttribute('href')!.slice(1);
  let lockedUntil = 0;
  let autoScrolling = false;
  let scrollFrame = 0;
  let spyQueued = false;

  const setActive = (id: string) => {
    if (editingOutline()) return false;
    const all = links();
    const current = all.filter((link) => targetId(link) === id).at(-1);
    if (!current) return false;
    for (const link of all) {
      if (link === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    return true;
  };

  const spy = () => {
    spyQueued = false;
    if (autoScrolling || performance.now() < lockedUntil || nav.checkVisibility?.() === false) return;
    const targets = new Map<string, HTMLElement>();
    for (const link of links()) {
      const target = document.getElementById(targetId(link));
      if (target) targets.set(target.id, target);
    }
    const sections = [...targets.values()]
      .map((target) => ({ id: target.id, top: target.getBoundingClientRect().top + window.scrollY }))
      .sort((a, b) => a.top - b.top);
    const id = activeSectionId(sections, {
      scrollY: window.scrollY,
      viewportHeight: window.innerHeight,
      documentHeight: document.documentElement.scrollHeight,
    });
    if (id) setActive(id);
  };

  const scheduleSpy = () => {
    if (spyQueued) return;
    spyQueued = true;
    scope.frame(spy);
  };

  const stopAutoScroll = () => {
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    autoScrolling = false;
  };

  const scrollToBlock = (block: HTMLElement, href?: string, reveal = false) => {
    stopAutoScroll();
    const start = window.scrollY;
    const offset = shell ? parseFloat(getComputedStyle(shell).paddingTop) || 0 : 0;
    const top = reveal
      ? revealScrollTop(block)
      : sectionScrollTop(block.getBoundingClientRect(), start, window.innerHeight, document.documentElement.scrollHeight, offset);
    const distance = top - start;
    const listed = setActive(block.id);
    if (href) window.history.replaceState(window.history.state, '', href);

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(distance) < 2) {
      lockedUntil = listed ? performance.now() + SETTLE_LOCK_MS : 0;
      window.scrollTo(0, top);
      return;
    }

    const duration = sectionScrollDuration(distance);
    lockedUntil = listed ? performance.now() + Math.max(CLICK_LOCK_MS, duration + 100) : 0;
    autoScrolling = true;
    let began = 0;
    const step = (time: number) => {
      began ||= time;
      const progress = Math.min((time - began) / duration, 1);
      window.scrollTo(0, start + distance * ease(progress));
      if (progress < 1) {
        scrollFrame = scope.frame(step);
        return;
      }
      scrollFrame = 0;
      autoScrolling = false;
      scheduleSpy();
    };
    scrollFrame = scope.frame(step);
  };

  const cancelAutoScroll = (event: Event) => {
    if (!autoScrolling) return;
    if (event.type === 'keydown' && !SCROLL_KEYS.has((event as KeyboardEvent).key)) return;
    stopAutoScroll();
    lockedUntil = 0;
    scheduleSpy();
  };
  for (const type of USER_SCROLL_EVENTS) scope.listen(window, type, cancelAutoScroll, { passive: true });

  scope.listen(nav, 'click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || !nav.contains(link)) return;
    const block = document.getElementById(targetId(link));
    if (!block) return;
    event.preventDefault();
    scrollToBlock(block, link.getAttribute('href')!);
  });

  scope.listen(window, 'vcd:section-history-reveal', (event) => {
    const { block, reveal } = (event as CustomEvent<{ block?: HTMLElement; reveal?: boolean }>).detail ?? {};
    if (event.defaultPrevented || !nav.isConnected || !(block instanceof HTMLElement) || !block.isConnected) return;
    event.preventDefault();
    scrollToBlock(block, undefined, reveal);
  });

  scope.listen(window, 'vcd:section-nav-editor-change', (event) => {
    if (!(event as CustomEvent<{ active?: boolean }>).detail?.active) scheduleSpy();
  });
  scope.listen(window, 'vcd:section-nav-sidebar-synced', scheduleSpy);
  scope.listen(window, 'scroll', scheduleSpy, { passive: true });
  scope.listen(window, 'resize', scheduleSpy);
  scope.listen(window, 'hashchange', scheduleSpy);
  spy();

  return () => scope.destroy();
}

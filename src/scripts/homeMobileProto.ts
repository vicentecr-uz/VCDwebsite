import { createPageScope } from '../lib/pageLifecycle';
import { currentHomeStage } from './homeStage';
import homeEntrance from '../lib/homeEntrance.json';

type HomeEntrance = typeof homeEntrance;

const CONTROLS = 'a[href], button, input, select, textarea, label, summary, [role="button"], [data-stage-slide], [tabindex]:not([tabindex="-1"])';

const isEntrance = (animation: Animation) => {
  const { animationName } = animation as CSSAnimation;
  const target = (animation.effect as KeyframeEffect | null)?.target;
  return (animationName ?? '').startsWith('home-enter-') || (animationName === 'site-fade-in' && Boolean(target?.hasAttribute('data-home-enter')));
};

const halfway = (animation: Animation) => {
  if (animation.playState === 'finished') return true;
  const { localTime, delay = 0, activeDuration } = animation.effect?.getComputedTiming() ?? {};
  return Number(localTime) >= delay + Number(activeDuration) / 2;
};

const visible = (control: Element) => {
  const chain: Element[] = [];
  for (let element: Element | null = control; element; element = element.parentElement) chain.push(element);
  const word = control.querySelector('.home-enter-word');
  if (word) chain.push(word);
  return chain.every((element) => element.getAnimations().filter(isEntrance).every(halfway));
};

const claimEntrance = () => {
  try {
    const top = window.top as Window & { vcdTabEntry?: { document: Document; path: string; fresh: boolean; claimed?: boolean } };
    const entry = top.vcdTabEntry;
    if (!entry || entry.document !== document || entry.path !== location.pathname || entry.claimed) return false;
    entry.claimed = true;
    return entry.fresh || (top.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload';
  } catch {
    return false;
  }
};

export function mountHomeMobileProto(root: HTMLElement) {
  const scope = createPageScope();
  const stack = root.querySelector<HTMLElement>('.home-stage__stack');
  const compact = window.matchMedia('(max-width: 55.999em)');
  if (!stack) return scope.destroy;

  const order = [...stack.querySelectorAll<HTMLElement>('[data-stage-slide]')];

  let frame = 0;
  const strip = () => compact.matches;
  const rowFor = (slug: string | undefined) =>
    [...root.querySelectorAll<HTMLElement>('[data-site-row]')].find((row) => row.dataset.siteRow === slug && getComputedStyle(row).display !== 'none');

  order.forEach((slide) => {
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
    const poster = Object.assign(document.createElement('div'), { className: 'home-stage__video home-proto-poster' });
    poster.style.background = `url("${slide.dataset.stagePoster}") center / cover`;
    inner.append(poster);
    scope.add(() => poster.remove());
  });

  const wrap = (value: number, size: number) => ((value % size) + size) % size;
  let handled = false;
  const rig = (track: HTMLElement, count?: HTMLElement) => {
    const shown = () => [...track.querySelectorAll<HTMLElement>(':scope > [data-stage-slide]:not([data-proto-hidden])')];
    const pitch = () => (shown()[0]?.offsetWidth ?? 0) + Number.parseFloat(getComputedStyle(track).columnGap) || 1;
    const lap = (index: number) => {
      const size = shown().length || 1;
      return wrap(at / pitch() - index + size / 2, size) - size / 2;
    };
    const centreOffset = (slide: HTMLElement) => -lap(shown().indexOf(slide)) * pitch();
    let at = 0;
    let speed = 0;
    let spring = 0;
    let grip: { id: number; x: number; at: number; trail: [number, number][]; moved: boolean } | null = null;
    let fade = 0;
    scope.add(() => window.clearTimeout(fade));
    const place = (left: number) => {
      at = left;
      const members = shown();
      track.toggleAttribute('data-proto-loop', strip());
      track.style.setProperty('--home-flow-at', String(left / pitch()));
      members.forEach((slide, index) => strip()
        ? slide.style.setProperty('--home-flow-raw', String(lap(index)))
        : slide.style.removeProperty('--home-flow-raw'));
      track.scrollLeft = strip() ? wrap(left, members.length * pitch()) : left;
      const label = members.length ? `${wrap(Math.round(left / pitch()), members.length) + 1}/${members.length}` : '';
      if (count && count.dataset.count !== label) {
        if (count.dataset.count) count.toggleAttribute('data-shown', true);
        count.dataset.count = label;
        const [current, total] = label.split('/');
        count.replaceChildren(current ?? '', Object.assign(document.createElement('span'), { className: 'home-proto-slash', textContent: '/' }), total ?? '');
        window.clearTimeout(fade);
        fade = window.setTimeout(() => count.removeAttribute('data-shown'), 1200);
      }
      if (!strip()) return;
      lead = rigged;
      if (!frame) frame = scope.frame(follow);
    };
    const glide = (goal: number) => {
      cancelAnimationFrame(spring);
      let last = performance.now();
      const step = (now: number) => {
        for (let left = Math.min(now - last, 64) / 1000; left > 0; left -= 1 / 240) {
          const slice = Math.min(left, 1 / 240);
          speed += (-484 * (at - goal) - 61.6 * speed) * slice;
          at += speed * slice;
        }
        last = now;
        const done = Math.abs(at - goal) < 0.25 && Math.abs(speed) < 4;
        if (done) speed = 0;
        if (done && strip()) goal = wrap(goal, shown().length * pitch());
        place(done ? goal : at);
        spring = done ? 0 : requestAnimationFrame(step);
      };
      spring = requestAnimationFrame(step);
    };
    scope.add(() => cancelAnimationFrame(spring));
    scope.listen(track, 'pointerdown', (event: PointerEvent) => {
      if (!strip()) return;
      handled = Boolean(spring);
      cancelAnimationFrame(spring);
      spring = 0;
      grip = { id: event.pointerId, x: event.clientX, at, trail: [[event.timeStamp, event.clientX]], moved: false };
    });
    scope.listen(track, 'pointermove', (event: PointerEvent) => {
      if (event.pointerId !== grip?.id) return;
      const pull = grip.at - (event.clientX - grip.x);
      if (!grip.moved && Math.abs(pull - grip.at) < 6) return;
      if (!grip.moved) track.setPointerCapture(event.pointerId);
      grip.moved = true;
      handled = true;
      grip.trail = [...grip.trail.filter(([time]) => event.timeStamp - time < 100), [event.timeStamp, event.clientX]];
      place(pull);
    });
    const drop = (event: PointerEvent) => {
      if (event.pointerId !== grip?.id) return;
      const [[since, from], [until, to]] = [grip.trail[0], grip.trail[grip.trail.length - 1]];
      grip = null;
      speed = event.type === 'pointerup' && until > since ? (from - to) / (until - since) * 1000 : 0;
      let index = Math.round((at + speed * 0.2) / pitch());
      if (speed > 300) index = Math.max(index, Math.ceil(at / pitch()));
      if (speed < -300) index = Math.min(index, Math.floor(at / pitch()));
      glide(index * pitch());
    };
    scope.listen(track, 'pointerup', drop);
    let roll: { from: number; trail: [number, number][]; last: number; falling: number; coasting: boolean } | null = null;
    let rollEnd = 0;
    const settle = () => {
      if (!roll || roll.coasting) return;
      roll.coasting = true;
      const [first, final] = [roll.trail[0], roll.trail[roll.trail.length - 1]];
      speed = final[0] > first[0] ? roll.trail.reduce((sum, [, delta]) => sum + delta, 0) / (final[0] - first[0]) * 1000 : 0;
      let index = Math.round((at + speed * 0.2) / pitch());
      if (at - roll.from > pitch() * 0.15) index = Math.max(index, Math.floor(roll.from / pitch()) + 1);
      if (roll.from - at > pitch() * 0.15) index = Math.min(index, Math.ceil(roll.from / pitch()) - 1);
      glide(index * pitch());
    };
    scope.listen(track, 'wheel', (event: WheelEvent) => {
      if (!strip() || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      const size = Math.abs(event.deltaX);
      window.clearTimeout(rollEnd);
      rollEnd = window.setTimeout(() => {
        settle();
        roll = null;
      }, 100);
      if (roll?.coasting && size <= roll.last + 4) return void (roll.last = size);
      if (!roll || roll.coasting) {
        cancelAnimationFrame(spring);
        spring = 0;
        roll = { from: at, trail: [], last: 0, falling: 0, coasting: false };
      }
      roll.falling = size < roll.last ? roll.falling + 1 : 0;
      roll.last = size;
      roll.trail = [...roll.trail.filter(([time]) => event.timeStamp - time < 100), [event.timeStamp, event.deltaX]];
      place(at + event.deltaX);
      if (roll.falling >= 4) settle();
    }, { passive: false });
    scope.add(() => window.clearTimeout(rollEnd));
    scope.listen(track, 'dragstart', (event: DragEvent) => { if (strip()) event.preventDefault(); });
    scope.listen(track, 'pointercancel', drop);
    const rest = () => place(wrap(Math.round(at / pitch()), shown().length || 1) * pitch());
    const rigged = { track, shown, centreOffset, rest };
    scope.listen(track, 'scroll', () => {
      lead = rigged;
      if (!frame) frame = scope.frame(follow);
    }, { passive: true });
    scope.add(() => track.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove()));
    return rigged;
  };
  const main = rig(stack);
  let lead = main;

  const groups = [...root.querySelectorAll<HTMLElement>('[data-home-list]')]
    .filter((list) => !list.hidden && list.dataset.homeListDisplay !== 'list')
    .map((list) => {
      const group = Object.assign(document.createElement('section'), { className: 'home-proto-group' });
      const head = Object.assign(document.createElement('div'), { className: 'home-proto-head' });
      const label = Object.assign(document.createElement('h2'), { className: 'site-heading home-proto-label', textContent: list.querySelector('.site-heading')?.textContent?.trim() ?? '' });
      const count = Object.assign(document.createElement('span'), { className: 'site-heading home-proto-count' });
      const track = Object.assign(document.createElement('div'), { className: 'home-stage__stack home-proto-strip' });
      head.append(label, count);
      group.append(head, track);
      const syncSpacing = () => {
        const spacing = [...list.classList].filter((name) => name.startsWith('project-stack--'));
        group.className = ['home-proto-group', ...spacing].join(' ');
        const source = strip() ? list : group;
        const toolbar = source.querySelector(':scope > [data-dev-spacing-control]');
        if (toolbar) (strip() ? group : list).append(toolbar);
      };
      const observer = list.hasAttribute('data-dev-spacing-document') ? new MutationObserver(syncSpacing) : null;
      observer?.observe(list, { childList: true, attributes: true, attributeFilter: ['class'] });
      scope.add(() => {
        observer?.disconnect();
        const toolbar = group.querySelector(':scope > [data-dev-spacing-control]');
        if (toolbar) list.append(toolbar);
        group.remove();
        list.removeAttribute('data-proto-split');
      });
      return { list, group, syncSpacing, ...rig(track, count) };
    });
  stack.after(...groups.map(({ group }) => group));
  const tracks = () => [main, ...groups];

  const entering = [
    root.querySelector('[data-site-masthead]'),
    root.querySelector('.theme-switcher'),
    root.querySelector('[data-home-bio]'),
    ...(strip() ? groups.flatMap(({ group }) => [...group.children]) : []),
    ...[...root.querySelectorAll<HTMLElement>('[data-home-list]')].filter((list) => !list.hidden && !(strip() && groups.some((group) => group.list === list)))
      .flatMap((list) => [list.querySelector('.site-heading'), ...list.querySelectorAll('[data-site-row]')]),
    root.querySelector('.home-footer'),
  ].filter((element): element is HTMLElement => element instanceof HTMLElement);
  let words: (HTMLElement | SVGElement)[] = [];
  const finales = new Map<Element, (HTMLElement | SVGElement)[]>();
  const unwrap = (list: (HTMLElement | SVGElement)[]) => list.forEach((word) => {
    const parent = word.parentElement;
    if (word instanceof SVGElement) {
      word.classList.remove('home-enter-word');
      word.style.removeProperty('--home-enter-at');
    } else word.replaceWith(word.textContent ?? '');
    parent?.normalize();
  });
  const unsplit = () => {
    unwrap(words);
    words = [];
    finales.clear();
  };
  scope.listen(root, 'animationend', (event: AnimationEvent) => {
    const list = event.animationName === 'home-enter-soft' ? finales.get(event.target as Element) : undefined;
    if (!list) return;
    finales.delete(event.target as Element);
    unwrap(list);
    words = words.filter((word) => !list.includes(word));
  });
  const splitWords = (element: HTMLElement) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: (node) => {
        if (node instanceof SVGSVGElement) return node.checkVisibility() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        if (node instanceof Element) return node.closest('.home-proto-count') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        return node.textContent?.trim() && node.parentElement?.checkVisibility() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes: Node[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes.flatMap((node): (HTMLElement | SVGElement)[] => {
      if (node instanceof SVGSVGElement) {
        node.classList.add('home-enter-word');
        return [node];
      }
      const parts = (node.textContent ?? '').split(/(\s+)/).filter(Boolean)
        .map((part) => (/^\s+$/.test(part) ? document.createTextNode(part) : Object.assign(document.createElement('span'), { className: 'home-enter-word', textContent: part })));
      (node as Text).replaceWith(...parts);
      return parts.filter((part): part is HTMLSpanElement => part instanceof HTMLSpanElement);
    });
  };
  let playing = false;
  let run = 0;
  let pace = 1;
  const settle = () => {
    run += 1;
    playing = false;
    unsplit();
    [...entering, root.querySelector('[data-site-stage]')].forEach((element) => {
      element?.removeAttribute('data-home-enter');
      element?.removeAttribute('data-home-enter-rule');
    });
    groups.forEach(({ group }) => group.removeAttribute('data-home-enter-group'));
  };
  let rushing = false;
  const rush = (from: number) => scope.frame((now) => {
    if (!playing) return;
    const running = root.getAnimations({ subtree: true }).filter((animation) => isEntrance(animation) && animation.playState !== 'finished');
    if (!running.length) return settle();
    const rate = 1 + 5 * Math.min(1, (now - from) / 1500) ** 2;
    running.forEach((animation) => { animation.playbackRate = rate * pace; });
    rush(from);
  });
  scope.listen(document, 'click', (event: MouseEvent) => {
    if (!playing) return;
    const control = event.target instanceof Element ? event.target.closest(CONTROLS) : null;
    if (control && visible(control)) return;
    event.preventDefault();
    event.stopPropagation();
    if (rushing) return;
    rushing = true;
    rush(performance.now());
  }, { capture: true });
  let pointed: EventTarget | null = null;
  let inert: Element | null = null;
  let aiming = 0;
  const aim = () => {
    aiming = 0;
    const control = playing && pointed instanceof Element ? pointed.closest(CONTROLS) : null;
    const next = control && !visible(control) ? control : null;
    if (next !== inert) {
      inert?.removeAttribute('data-home-enter-inert');
      next?.setAttribute('data-home-enter-inert', '');
      inert = next;
    }
    if (inert) aiming = scope.frame(aim);
  };
  scope.listen(document, 'pointerover', (event: PointerEvent) => {
    pointed = event.target;
    if (!aiming) aim();
  }, { passive: true });
  scope.add(() => inert?.removeAttribute('data-home-enter-inert'));
  const play = ({ duration, bioGap }: HomeEntrance, release: (start: () => void) => void) => {
    const token = run;
    let next = 0;
    let settled = 0;
    let ends = 0;
    pace = 100 / duration;
    rushing = false;
    root.toggleAttribute('data-home-entrance', true);
    entering.forEach((element) => {
      const carousel = element.matches('.home-proto-strip');
      const start = carousel ? next + 520 : next;
      next = start + (carousel ? 780 : 180);
      element.style.setProperty('--home-enter-at', `${start}ms`);
      const mine = carousel ? [] : splitWords(element);
      element.setAttribute('data-home-enter', mine.length ? 'text' : '');
      mine.forEach((word, order) => word.style.setProperty('--home-enter-at', `${start + order * 55}ms`));
      if (mine.length && Number.parseFloat(getComputedStyle(element).borderBottomWidth) > 0) {
        element.style.setProperty('--home-enter-rule-at', `${start + mine.length * 55}ms`);
        element.toggleAttribute('data-home-enter-rule', true);
      }
      words.push(...mine);
      if (mine.length) finales.set(mine[mine.length - 1], mine);
      settled = Math.max(settled, start + Math.max(0, mine.length - 1) * 55 + 950);
      ends = Math.max(ends, start + mine.length * 55 + 1720);
      if (!element.matches('[data-home-bio]')) return;
      next = start + Math.max(0, mine.length - 1) * 55 + bioGap;
    });
    const stage = strip() ? null : root.querySelector<HTMLElement>('[data-site-stage]');
    stage?.style.setProperty('--home-enter-at', `${settled}ms`);
    stage?.setAttribute('data-home-enter', 'stage');
    if (stage) ends = Math.max(ends, settled + 1720);
    const controller = currentHomeStage();
    if (stage && controller) controller.refresh(controller.activeSlug);
    groups.forEach(({ group, track }) => {
      group.style.setProperty('--home-enter-reveal-at', `${Number.parseFloat(track.style.getPropertyValue('--home-enter-at')) + 600}ms`);
      group.toggleAttribute('data-home-enter-group', true);
      const reveal = Number.parseFloat(group.style.getPropertyValue('--home-enter-reveal-at'));
      if (Number.isFinite(reveal)) ends = Math.max(ends, reveal + 1400);
    });
    root.getAnimations({ subtree: true }).filter(isEntrance).forEach((animation) => { animation.playbackRate = pace; });
    release(() => {
      playing = true;
      scope.timeout(() => {
        if (token !== run) return;
        const running = root.getAnimations({ subtree: true }).filter(isEntrance);
        void Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
          if (token === run && root.isConnected) settle();
        });
      }, ends / pace);
    });
  };
  if (document.documentElement.hasAttribute('data-site-masthead-veiled') && claimEntrance()) {
    root.toggleAttribute('data-home-entrance-hold', true);
    const overlay = document.getElementById('transition-overlay');
    play(homeEntrance, (start) => {
      const release = new MutationObserver(() => {
        const fading = overlay?.dataset.vcdInitialReveal === 'running' && !overlay.hasAttribute('data-loading');
        if (!fading && document.documentElement.hasAttribute('data-site-masthead-veiled')) return;
        release.disconnect();
        root.removeAttribute('data-home-entrance-hold');
        start();
        if (fading) overlay.getAnimations().forEach((animation) => animation.finish());
      });
      release.observe(document.documentElement, { attributeFilter: ['data-site-masthead-veiled'] });
      if (overlay) release.observe(overlay, { attributeFilter: ['data-loading'] });
      scope.add(() => {
        release.disconnect();
        root.removeAttribute('data-home-entrance-hold');
      });
    });
  }
  scope.add(settle);

  const follow = () => {
    frame = 0;
    if (!strip()) return;
    tracks().forEach((track) => track.shown().forEach((slide) => slide.toggleAttribute('data-proto-near', Math.abs(track.centreOffset(slide)) < slide.offsetWidth * 0.12)));
    if (!lead.shown().length) return;
    const slug = lead.shown().reduce((best, slide) => (Math.abs(lead.centreOffset(slide)) < Math.abs(lead.centreOffset(best)) ? slide : best)).dataset.stageSlide;
    const controller = currentHomeStage();
    if (!slug || !controller) return;
    if (slug !== controller.activeSlug) controller.activate(slug, { instant: true });
  };

  const sync = () => {
    order.forEach((slide) => {
      const row = rowFor(slide.dataset.stageSlide);
      slide.toggleAttribute('data-proto-hidden', !row);
      const group = strip() ? groups.find(({ list }) => list.contains(row ?? null)) : undefined;
      const target = group?.track ?? stack;
      if (slide.parentElement !== target) target.append(slide);
    });
    order.forEach((slide) => slide.parentElement?.append(slide));
    groups.forEach(({ list, syncSpacing }) => {
      list.toggleAttribute('data-proto-split', strip());
      syncSpacing();
    });
    tracks().forEach((track) => track.shown().forEach((slide, index) => slide.style.setProperty('--home-flow-index', String(index))));
    tracks().forEach(({ track, shown: members }) => {
      track.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove());
      track.append(...members().map(() => Object.assign(document.createElement('div'), { className: 'home-proto-stop' })));
    });
    window.dispatchEvent(new Event('resize'));
    if (!strip()) return;
    const slug = currentHomeStage()?.activeSlug;
    const active = order.find((slide) => slide.dataset.stageSlide === slug && !slide.hasAttribute('data-proto-hidden'));
    tracks().forEach((track) => {
      if (active && track.shown().includes(active)) track.track.scrollLeft += track.centreOffset(active);
      track.rest();
    });
    follow();
  };

  scope.listen(root, 'click', (event) => {
    if (!strip() || handled || document.documentElement.classList.contains('is-dev-mode') || !(event.target instanceof Element)) return;
    const slug = event.target.closest<HTMLElement>('[data-stage-slide]')?.dataset.stageSlide;
    rowFor(slug)?.querySelector<HTMLAnchorElement>('a[href]')?.click();
  });

  scope.add(() => order.forEach((slide) => stack.append(slide)));
  scope.listen(compact, 'change', sync);
  sync();
  scope.frame(sync);

  return scope.destroy;
}

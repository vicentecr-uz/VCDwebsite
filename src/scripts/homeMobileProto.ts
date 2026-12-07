import { createPageScope } from '../lib/pageLifecycle';
import { currentHomeStage } from './homeStage';
import { carouselDotAppearance, carouselDotGeometry } from '../lib/projectImageCarousel';
import { kickCushionSpring, smoothScrollVelocity, stepCushionSpring } from '../lib/homeMotion';

const STRIP_VARIANTS = new Set(['filmstrip', 'reel', 'tabs', 'split', 'gutter']);

export function mountHomeMobileProto(root: HTMLElement) {
  const scope = createPageScope();
  const stage = root.querySelector<HTMLElement>('[data-home-stage]');
  const stack = root.querySelector<HTMLElement>('.home-stage__stack');
  const compact = window.matchMedia('(max-width: 55.999em)');
  if (!stage || !stack) return scope.destroy;

  const order = [...stack.querySelectorAll<HTMLElement>('[data-stage-slide]')];

  let frame = 0;
  let driven: HTMLElement | null = null;
  let release = 0;
  const feed = () => compact.matches && root.dataset.variant === 'feed';
  const reel = () => compact.matches && root.dataset.variant === 'reel';
  const split = () => compact.matches && root.dataset.variant === 'split';
  const strip = () => compact.matches && STRIP_VARIANTS.has(root.dataset.variant ?? '');
  const rowFor = (slug: string | undefined) =>
    [...root.querySelectorAll<HTMLElement>('[data-site-row]')].find((row) => row.dataset.siteRow === slug && getComputedStyle(row).display !== 'none');
  const slides = () => order;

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
    const poster = Object.assign(document.createElement('div'), { className: 'home-stage__video home-proto-poster' });
    poster.style.background = `url("${slide.dataset.stagePoster}") center / cover`;
    inner.append(poster);
    scope.add(() => poster.remove());
  });

  const flow = () => strip() && ['flow', 'shift'].includes(root.dataset.effect ?? '');
  const loop = () => strip() && root.dataset.effect === 'flow';
  const wrap = (value: number, size: number) => ((value % size) + size) % size;
  let handled = false;
  const rig = (track: HTMLElement, count?: HTMLElement) => {
    const shown = () => [...track.querySelectorAll<HTMLElement>(':scope > [data-stage-slide]:not([data-proto-hidden])')];
    const pitch = () => (shown()[0]?.offsetWidth ?? 0) + Number.parseFloat(getComputedStyle(track).columnGap) || 1;
    const lap = (index: number) => {
      const size = shown().length || 1;
      return wrap(at / pitch() - index + size / 2, size) - size / 2;
    };
    const centreOffset = (slide: HTMLElement) => loop()
      ? -lap(shown().indexOf(slide)) * pitch()
      : shown().indexOf(slide) * pitch() - track.scrollLeft;
    let at = 0;
    let speed = 0;
    let spring = 0;
    let grip: { id: number; x: number; at: number; trail: [number, number][]; moved: boolean } | null = null;
    let home = 0;
    let fade = 0;
    scope.add(() => window.clearTimeout(fade));
    const place = (left: number) => {
      at = left;
      const members = shown();
      track.toggleAttribute('data-proto-back', left < home);
      track.toggleAttribute('data-proto-loop', loop());
      track.style.setProperty('--home-flow-at', String(left / pitch()));
      members.forEach((slide, index) => loop()
        ? slide.style.setProperty('--home-flow-raw', String(lap(index)))
        : slide.style.removeProperty('--home-flow-raw'));
      track.scrollLeft = loop() ? wrap(left, members.length * pitch()) : left;
      const label = members.length ? `${wrap(Math.round(left / pitch()), members.length) + 1}/${members.length}` : '';
      if (count && count.dataset.count !== label) {
        if (count.dataset.count) count.toggleAttribute('data-shown', true);
        count.dataset.count = label;
        const [current, total] = label.split('/');
        count.replaceChildren(current ?? '', Object.assign(document.createElement('span'), { className: 'home-proto-slash', textContent: '/' }), total ?? '');
        window.clearTimeout(fade);
        fade = window.setTimeout(() => count.removeAttribute('data-shown'), 1200);
      }
      if (!loop()) return;
      lead = rigged;
      if (!frame) frame = scope.frame(follow);
    };
    const glide = (goal: number) => {
      if (!flow()) return track.scrollTo({ left: goal, behavior: 'smooth' });
      cancelAnimationFrame(spring);
      let last = performance.now();
      const step = (now: number) => {
        for (let left = Math.min(now - last, 64) / 1000; left > 0; left -= 1 / 240) {
          const slice = Math.min(left, 1 / 240);
          speed += (-196 * (at - goal) - 28 * speed) * slice;
          at += speed * slice;
        }
        last = now;
        const done = Math.abs(at - goal) < 0.25 && Math.abs(speed) < 4;
        if (done) speed = 0;
        if (done && loop()) goal = wrap(goal, shown().length * pitch());
        if (done) home = goal;
        place(done ? goal : at);
        spring = done ? 0 : requestAnimationFrame(step);
      };
      spring = requestAnimationFrame(step);
    };
    scope.add(() => cancelAnimationFrame(spring));
    scope.listen(track, 'pointerdown', (event: PointerEvent) => {
      if (!flow()) return;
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
      const end = (shown().length - 1) * pitch();
      place(loop() ? pull : pull < 0 ? pull * 0.3 : pull > end ? end + (pull - end) * 0.3 : pull);
    });
    const drop = (event: PointerEvent) => {
      if (event.pointerId !== grip?.id) return;
      const [[since, from], [until, to]] = [grip.trail[0], grip.trail[grip.trail.length - 1]];
      grip = null;
      speed = event.type === 'pointerup' && until > since ? (from - to) / (until - since) * 1000 : 0;
      let index = Math.round((at + speed * 0.2) / pitch());
      if (speed > 300) index = Math.max(index, Math.ceil(at / pitch()));
      if (speed < -300) index = Math.min(index, Math.floor(at / pitch()));
      glide((loop() ? index : Math.min(Math.max(index, 0), shown().length - 1)) * pitch());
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
      glide((loop() ? index : Math.min(Math.max(index, 0), shown().length - 1)) * pitch());
    };
    scope.listen(track, 'wheel', (event: WheelEvent) => {
      if (!flow() || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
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
      const end = (shown().length - 1) * pitch();
      place(at + event.deltaX * (!loop() && (at < 0 || at > end) ? 0.3 : 1));
      if (roll.falling >= 4) settle();
    }, { passive: false });
    scope.add(() => window.clearTimeout(rollEnd));
    scope.listen(track, 'dragstart', (event: DragEvent) => { if (flow()) event.preventDefault(); });
    scope.listen(track, 'pointercancel', drop);
    const rest = () => {
      home = loop() ? wrap(Math.round(at / pitch()), shown().length || 1) * pitch() : track.scrollLeft;
      place(home);
    };
    const rigged = { track, shown, pitch, centreOffset, glide, rest };
    scope.listen(track, 'scroll', () => {
      if (flow() && !loop() && !grip && !spring && Math.abs(track.scrollLeft - at) > 1) rest();
      if (track === stack) tie(stack);
      lead = rigged;
      if (!frame) frame = scope.frame(follow);
    }, { passive: true });
    scope.add(() => track.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove()));
    return rigged;
  };
  const main = rig(stack);
  let lead = main;
  const { shown, pitch, centreOffset, glide } = main;

  const groups = [...root.querySelectorAll<HTMLElement>('[data-home-list]')]
    .filter((list) => !list.hidden && list.querySelector('.site-heading')?.textContent?.trim() !== 'Writing')
    .map((list) => {
      const group = Object.assign(document.createElement('section'), { className: 'home-proto-group' });
      const head = Object.assign(document.createElement('div'), { className: 'home-proto-head' });
      const label = Object.assign(document.createElement('h2'), { className: 'site-heading home-proto-label', textContent: list.querySelector('.site-heading')?.textContent?.trim() ?? '' });
      const count = Object.assign(document.createElement('span'), { className: 'site-heading home-proto-count' });
      const track = Object.assign(document.createElement('div'), { className: 'home-stage__stack home-proto-strip' });
      head.append(label, count);
      group.append(head, track);
      scope.add(() => group.remove());
      return { list, group, ...rig(track, count) };
    });
  stack.after(...groups.map(({ group }) => group));
  const tracks = () => [main, ...groups];

  const entering = [
    root.querySelector('[data-site-masthead]'),
    root.querySelector('.theme-switcher'),
    root.querySelector('[data-home-bio]'),
    ...groups.flatMap(({ group }) => [...group.children]),
    ...[...root.querySelectorAll<HTMLElement>('[data-home-list]')].filter((list) => !list.hidden && !groups.some((group) => group.list === list))
      .flatMap((list) => [list.querySelector('.site-heading'), ...list.querySelectorAll('[data-site-row]')]),
    root.querySelector('.home-footer'),
  ].filter((element): element is HTMLElement => element instanceof HTMLElement);
  const ENTRANCES: Record<string, [step: number, duration: number]> = {
    words: [180, 1720],
    rise: [160, 1700],
    fade: [200, 1600],
    focus: [150, 2000],
    unveil: [180, 1800],
    slide: [160, 2000],
  };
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
  const enter = () => {
    unsplit();
    const mode = root.dataset.entrance ?? 'words';
    const [step, duration] = ENTRANCES[mode] ?? ENTRANCES.words;
    let base = 200;
    let slot = 0;
    entering.forEach((element) => {
      const start = base + slot++ * step + (element.matches('.home-proto-strip') ? 700 : 0);
      element.style.setProperty('--home-enter-at', `${start}ms`);
      const mine = mode === 'words' && !element.matches('.home-proto-strip') ? splitWords(element) : [];
      element.setAttribute('data-home-enter', mine.length ? 'text' : '');
      mine.forEach((word, order) => word.style.setProperty('--home-enter-at', `${start + order * 55}ms`));
      words.push(...mine);
      if (mine.length) finales.set(mine.reduce((last, word) => (Number.parseFloat(word.style.getPropertyValue('--home-enter-at')) >= Number.parseFloat(last.style.getPropertyValue('--home-enter-at')) ? word : last)), mine);
      if (!element.matches('[data-home-bio]')) return;
      base = start + Math.max(0, mine.length - 1) * 55 + duration * 0.45;
      slot = 0;
    });
    groups.forEach(({ group, track }) => {
      group.style.setProperty('--home-enter-reveal-at', `${Number.parseFloat(track.style.getPropertyValue('--home-enter-at')) + 600}ms`);
      group.toggleAttribute('data-home-enter-group', true);
    });
  };
  if (document.documentElement.hasAttribute('data-site-masthead-veiled')) enter();
  scope.add(() => {
    unsplit();
    entering.forEach((element) => element.removeAttribute('data-home-enter'));
    groups.forEach(({ group }) => group.removeAttribute('data-home-enter-group'));
  });
  const replay = new MutationObserver(() => {
    if (document.documentElement.hasAttribute('data-site-masthead-veiled')) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    enter();
    [...entering, ...groups.map(({ group }) => group)].flatMap((element) => element.getAnimations()).forEach((animation) => {
      animation.cancel();
      animation.play();
    });
  });
  replay.observe(root, { attributes: true, attributeFilter: ['data-entrance'] });
  scope.add(() => replay.disconnect());

  const follow = () => {
    frame = 0;
    if (!strip()) return;
    drawDots();
    tracks().forEach((track) => track.shown().forEach((slide) => slide.toggleAttribute('data-proto-near', Math.abs(track.centreOffset(slide)) < slide.offsetWidth * 0.12)));
    if (driven === lead.track) return;
    if (!lead.shown().length) return;
    const slug = lead.shown().reduce((best, slide) => (Math.abs(lead.centreOffset(slide)) < Math.abs(lead.centreOffset(best)) ? slide : best)).dataset.stageSlide;
    const controller = currentHomeStage();
    if (!slug || !controller) return;
    if (slug !== controller.activeSlug) controller.activate(slug, { instant: true });
    mark();
  };

  const lists = [...root.querySelectorAll<HTMLElement>('[data-home-list]')];
  const typed = lists.filter((list) => !list.hidden);
  const well = Object.assign(document.createElement('div'), { className: 'home-proto-well' });
  const types = Object.assign(document.createElement('div'), { className: 'home-proto-types' });
  typed.forEach((list) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: list.querySelector('.site-heading')?.textContent?.trim() ?? '' });
    button.addEventListener('click', () => {
      const first = shown().find((slide) => list.contains(rowFor(slide.dataset.stageSlide) ?? null));
      if (first) glide(stack.scrollLeft + centreOffset(first));
    });
    types.append(button);
  });
  stage.prepend(types);
  scope.add(() => types.remove());
  function mark() {
    const row = rowFor(currentHomeStage()?.activeSlug);
    typed.forEach((list, index) => types.children[index].setAttribute('aria-pressed', String(Boolean(row && list.contains(row)))));
    const slug = currentHomeStage()?.activeSlug;
    shown().forEach((slide, index) => dotRow.children[index]?.toggleAttribute('data-active', slide.dataset.stageSlide === slug));
  }

  const dots = Object.assign(document.createElement('div'), { className: 'home-proto-dots' });
  const dotWindow = Object.assign(document.createElement('div'), { className: 'project-image-carousel__dot-window' });
  const dotRow = Object.assign(document.createElement('div'), { className: 'project-image-carousel__dot-strip' });
  dotWindow.append(dotRow);
  dots.append(dotWindow);
  stage.append(dots);
  const drawDots = () => {
    const progress = stack.scrollLeft / pitch();
    const { centre, first, span } = carouselDotGeometry(progress, dotRow.children.length);
    dotWindow.style.setProperty('--project-carousel-dot-count', span.toFixed(4));
    dotRow.style.setProperty('--project-carousel-dot-offset', first.toFixed(4));
    [...dotRow.children].forEach((dot, index) => {
      const { activeness, scale } = carouselDotAppearance(index, progress, centre);
      (dot as HTMLElement).style.setProperty('--project-carousel-dot-activeness', activeness.toFixed(3));
      (dot as HTMLElement).style.setProperty('--project-carousel-dot-scale', scale.toFixed(3));
    });
  };
  scope.add(() => dots.remove());
  let idle = 0;
  root.toggleAttribute('data-proto-auto', true);
  const pause = () => {
    root.removeAttribute('data-proto-auto');
    window.clearTimeout(idle);
    idle = window.setTimeout(() => root.toggleAttribute('data-proto-auto', true), 15000);
  };
  (['pointerdown', 'touchstart', 'wheel'] as const).forEach((type) => scope.listen(stack, type, pause, { passive: true }));
  scope.listen(dotRow, 'click', (event: Event) => {
    const at = [...dotRow.children].indexOf((event.target as Element).closest('button') as Element);
    if (at < 0) return;
    pause();
    glide(at * pitch());
  });
  scope.listen(dots, 'animationend', () => {
    const at = [...dotRow.children].findIndex((dot) => dot.hasAttribute('data-active'));
    if (strip() && at >= 0) glide(((at + 1) % dotRow.children.length) * pitch());
  });
  scope.add(() => {
    window.clearTimeout(idle);
    root.removeAttribute('data-proto-auto');
  });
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
        glide(x[near]);
      }
    }
    hold();
  };
  scope.add(() => window.clearTimeout(release));
  scope.listen(well, 'scroll', () => tie(well), { passive: true });

  const sync = () => {
    house(reel());
    slides().forEach((slide) => {
      const row = rowFor(slide.dataset.stageSlide);
      slide.toggleAttribute('data-proto-hidden', !row);
      const group = split() ? groups.find(({ list }) => list.contains(row ?? null)) : undefined;
      const target = feed() && row && slide.dataset.stageKind === 'cover' ? row : group?.track ?? stack;
      if (slide.parentElement !== target) target === row ? row.prepend(slide) : target.append(slide);
    });
    if (!feed()) order.forEach((slide) => slide.parentElement?.append(slide));
    groups.forEach(({ list }) => list.toggleAttribute('data-proto-split', split()));
    tracks().forEach((track) => track.shown().forEach((slide, index) => slide.style.setProperty('--home-flow-index', String(index))));
    dotRow.replaceChildren(...shown().map((slide) => {
      const dot = Object.assign(document.createElement('button'), { type: 'button', className: 'project-image-carousel__dot' });
      dot.setAttribute('aria-label', rowFor(slide.dataset.stageSlide)?.querySelector('.home-list__title')?.textContent?.trim() ?? '');
      dot.append(Object.assign(document.createElement('span'), { className: 'project-image-carousel__dot-mark' }));
      return dot;
    }));
    drawDots();
    tracks().forEach(({ track, shown: members }) => {
      track.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove());
      track.append(...members().map(() => Object.assign(document.createElement('div'), { className: 'home-proto-stop' })));
    });
    window.dispatchEvent(new Event('resize'));
    if (!strip()) return;
    const slug = currentHomeStage()?.activeSlug;
    const active = slides().find((slide) => slide.dataset.stageSlide === slug && !slide.hasAttribute('data-proto-hidden'));
    tracks().forEach((track) => {
      if (active && track.shown().includes(active)) track.track.scrollLeft += track.centreOffset(active);
      track.rest();
    });
    follow();
    mark();
    tie(stack);
  };

  scope.listen(root, 'click', (event) => {
    if (!(strip() || feed()) || (flow() && handled) || !(event.target instanceof Element)) return;
    const slug = event.target.closest<HTMLElement>('[data-stage-slide]')?.dataset.stageSlide;
    rowFor(slug)?.querySelector<HTMLAnchorElement>('a[href]')?.click();
  });

  const heads = [...root.querySelectorAll<HTMLElement>('.home-list .site-heading')].map((el) => ({ el, stuck: false, spring: { y: 0, v: 0 }, frame: 0, at: 0 }));
  let pageY = window.scrollY;
  let pageAt = performance.now();
  let pageSpeed = 0;
  scope.listen(window, 'scroll', () => {
    const now = performance.now();
    const delta = window.scrollY - pageY;
    pageSpeed = smoothScrollVelocity(pageSpeed, delta, now - pageAt);
    pageY = window.scrollY;
    pageAt = now;
    const snap = compact.matches && root.dataset.variant === 'snap';
    root.toggleAttribute('data-proto-snapping', snap && stage.getBoundingClientRect().top <= 0.5);
    heads.forEach((head) => {
      const stuck = snap && Math.abs(head.el.getBoundingClientRect().top - head.spring.y - Number.parseFloat(getComputedStyle(head.el).top)) <= 0.5;
      if (stuck === head.stuck) return;
      head.stuck = stuck;
      if (!snap || !delta) return;
      head.spring.v += kickCushionSpring({ y: 0, v: 0 }, stuck ? 'down' : 'up', pageSpeed).v * Math.sign(delta) * (stuck ? 1 : -1);
      if (head.frame) return;
      head.at = now;
      const run = (time: number) => {
        const next = stepCushionSpring(head.spring, time - head.at);
        head.at = time;
        head.spring = { y: next.y, v: next.v };
        head.el.style.translate = next.settled ? '' : `0 ${next.y}px`;
        head.frame = next.settled ? 0 : requestAnimationFrame(run);
      };
      head.frame = requestAnimationFrame(run);
    });
  }, { passive: true });
  scope.add(() => heads.forEach((head) => {
    cancelAnimationFrame(head.frame);
    head.el.style.translate = '';
  }));
  scope.add(() => root.removeAttribute('data-proto-snapping'));

  const observer = new MutationObserver(sync);
  observer.observe(root, { attributes: true, attributeFilter: ['data-variant', 'data-effect'] });
  scope.add(() => observer.disconnect());
  scope.add(() => order.forEach((slide) => stack.append(slide)));
  scope.listen(compact, 'change', sync);
  scope.frame(sync);

  return scope.destroy;
}

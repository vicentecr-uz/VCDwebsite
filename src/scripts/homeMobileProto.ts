import { createPageScope } from '../lib/pageLifecycle';
import { currentHomeStage } from './homeStage';
import { carouselDotAppearance, carouselDotGeometry } from '../lib/projectImageCarousel';
import { kickCushionSpring, smoothScrollVelocity, stepCushionSpring } from '../lib/homeMotion';

const STRIP_VARIANTS = new Set(['filmstrip', 'reel', 'tabs', 'gutter']);

export function mountHomeMobileProto(root: HTMLElement) {
  const scope = createPageScope();
  const stage = root.querySelector<HTMLElement>('[data-home-stage]');
  const stack = root.querySelector<HTMLElement>('.home-stage__stack');
  const compact = window.matchMedia('(max-width: 55.999em)');
  if (!stage || !stack) return scope.destroy;

  const order = [...stack.querySelectorAll<HTMLElement>('[data-stage-slide]')];

  // `?bare` hides the pickers, for sharing or recording one layout on its own.
  document.documentElement.toggleAttribute('data-proto-bare', new URLSearchParams(location.search).has('bare'));
  scope.add(() => document.documentElement.removeAttribute('data-proto-bare'));

  let frame = 0;
  let driven: HTMLElement | null = null;
  let release = 0;
  const feed = () => compact.matches && root.dataset.variant === 'feed';
  const reel = () => compact.matches && root.dataset.variant === 'reel';
  const strip = () => compact.matches && STRIP_VARIANTS.has(root.dataset.variant ?? '');
  const rowFor = (slug: string | undefined) =>
    [...root.querySelectorAll<HTMLElement>('[data-site-row]')].find((row) => row.dataset.siteRow === slug && getComputedStyle(row).display !== 'none');
  const slides = () => order;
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

  // Flow and Shift: script moves the strip and a spring settles it, so a swipe can be caught mid-flight and always
  // comes to rest on a cover. `at` is the strip's position in px; CSS reads it in covers.
  const flow = () => strip() && ['flow', 'shift'].includes(root.dataset.effect ?? '');
  const pitch = () => (shown()[0]?.offsetWidth ?? 0) + Number.parseFloat(getComputedStyle(stack).columnGap) || 1;
  let at = 0;
  let speed = 0;
  let spring = 0;
  let handled = false;
  let grip: { id: number; x: number; at: number; trail: [number, number][]; moved: boolean } | null = null;
  // Where the strip last came to rest. Shift keeps the cover being left in front of the one arriving, which
  // depends on which side of that resting place the strip now is.
  let home = 0;
  const place = (left: number) => {
    at = left;
    stage.toggleAttribute('data-proto-back', left < home);
    stage.style.setProperty('--home-flow-at', String(left / pitch()));
    stack.scrollLeft = left;
  };
  const glide = (goal: number) => {
    if (!flow()) return stack.scrollTo({ left: goal, behavior: 'smooth' });
    cancelAnimationFrame(spring);
    let last = performance.now();
    const step = (now: number) => {
      // Critically damped, in fixed slices so a slow frame cannot overshoot.
      for (let left = Math.min(now - last, 64) / 1000; left > 0; left -= 1 / 240) {
        const slice = Math.min(left, 1 / 240);
        speed += (-196 * (at - goal) - 28 * speed) * slice;
        at += speed * slice;
      }
      last = now;
      const done = Math.abs(at - goal) < 0.25 && Math.abs(speed) < 4;
      if (done) speed = 0;
      if (done) home = goal;
      place(done ? goal : at);
      spring = done ? 0 : requestAnimationFrame(step);
    };
    spring = requestAnimationFrame(step);
  };
  scope.add(() => cancelAnimationFrame(spring));
  scope.add(() => stack.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove()));
  scope.listen(stack, 'pointerdown', (event: PointerEvent) => {
    if (!flow()) return;
    // Catching a moving strip, or dragging it, is not a tap on a cover.
    handled = Boolean(spring);
    cancelAnimationFrame(spring);
    spring = 0;
    grip = { id: event.pointerId, x: event.clientX, at, trail: [[event.timeStamp, event.clientX]], moved: false };
  });
  scope.listen(stack, 'pointermove', (event: PointerEvent) => {
    if (event.pointerId !== grip?.id) return;
    const pull = grip.at - (event.clientX - grip.x);
    if (!grip.moved && Math.abs(pull - grip.at) < 6) return;
    if (!grip.moved) stack.setPointerCapture(event.pointerId);
    grip.moved = true;
    handled = true;
    grip.trail = [...grip.trail.filter(([time]) => event.timeStamp - time < 100), [event.timeStamp, event.clientX]];
    // Past either end the strip gives a little and the spring takes it back.
    const end = (shown().length - 1) * pitch();
    place(pull < 0 ? pull * 0.3 : pull > end ? end + (pull - end) * 0.3 : pull);
  });
  const drop = (event: PointerEvent) => {
    if (event.pointerId !== grip?.id) return;
    const [[since, from], [until, to]] = [grip.trail[0], grip.trail[grip.trail.length - 1]];
    grip = null;
    speed = event.type === 'pointerup' && until > since ? (from - to) / (until - since) * 1000 : 0;
    // Aim where a fifth of a second of coasting would reach, and at least one cover on in the swipe's direction.
    let index = Math.round((at + speed * 0.2) / pitch());
    if (speed > 300) index = Math.max(index, Math.ceil(at / pitch()));
    if (speed < -300) index = Math.min(index, Math.floor(at / pitch()));
    glide(Math.min(Math.max(index, 0), shown().length - 1) * pitch());
  };
  scope.listen(stack, 'pointerup', drop);
  // A trackpad swipe or a sideways wheel moves the strip directly. Once the deltas tail off (the trackpad's
  // own coasting) or stop, the spring takes over, so it settles in one move instead of coasting then correcting.
  let roll: { from: number; trail: [number, number][]; last: number; falling: number; coasting: boolean } | null = null;
  let rollEnd = 0;
  const settle = () => {
    if (!roll || roll.coasting) return;
    roll.coasting = true;
    const [first, final] = [roll.trail[0], roll.trail[roll.trail.length - 1]];
    speed = final[0] > first[0] ? roll.trail.reduce((sum, [, delta]) => sum + delta, 0) / (final[0] - first[0]) * 1000 : 0;
    let index = Math.round((at + speed * 0.2) / pitch());
    // Any real push moves on at least one cover from where it began, so a single wheel notch counts.
    if (at - roll.from > pitch() * 0.15) index = Math.max(index, Math.floor(roll.from / pitch()) + 1);
    if (roll.from - at > pitch() * 0.15) index = Math.min(index, Math.ceil(roll.from / pitch()) - 1);
    glide(Math.min(Math.max(index, 0), shown().length - 1) * pitch());
  };
  scope.listen(stack, 'wheel', (event: WheelEvent) => {
    if (!flow() || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    const size = Math.abs(event.deltaX);
    window.clearTimeout(rollEnd);
    rollEnd = window.setTimeout(() => {
      settle();
      roll = null;
    }, 100);
    // While the spring has it, the trackpad's fading deltas are ignored; a stronger one is a new push.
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
    place(at + event.deltaX * (at < 0 || at > end ? 0.3 : 1));
    if (roll.falling >= 4) settle();
  }, { passive: false });
  scope.add(() => window.clearTimeout(rollEnd));
  // A mouse would otherwise start dragging the image and swallow the rest of the gesture.
  scope.listen(stack, 'dragstart', (event: DragEvent) => { if (flow()) event.preventDefault(); });
  scope.listen(stack, 'pointercancel', drop);

  const follow = () => {
    frame = 0;
    if (!strip()) return;
    drawDots();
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

  // Shift: a dot per cover. Left alone, the active dot stretches to a line that fills over five seconds and
  // then moves on to the next cover; CSS runs that clock. Touching the strip stops it for fifteen seconds.
  const dots = Object.assign(document.createElement('div'), { className: 'home-proto-dots' });
  dots.setAttribute('aria-hidden', 'true');
  // The carousel block's own dots, markup and maths: at most five show, the outer two smaller, and each
  // dot's strength follows the strip. Only the playing line is added here.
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
      const home = feed() && row && slide.dataset.stageKind === 'cover' ? row : stack;
      if (home === stack ? order.some((other) => other.parentElement !== stack) : slide.parentElement !== home) {
        if (home === stack) order.forEach((other) => stack.append(other));
        else home.prepend(slide);
      }
    });
    shown().forEach((slide, index) => slide.style.setProperty('--home-flow-index', String(index)));
    dotRow.replaceChildren(...shown().map(() => {
      const dot = Object.assign(document.createElement('span'), { className: 'project-image-carousel__dot' });
      dot.append(Object.assign(document.createElement('span'), { className: 'project-image-carousel__dot-mark' }));
      return dot;
    }));
    drawDots();
    stack.querySelectorAll('.home-proto-stop').forEach((stop) => stop.remove());
    stack.append(...shown().map(() => Object.assign(document.createElement('div'), { className: 'home-proto-stop' })));
    window.dispatchEvent(new Event('resize'));
    if (!strip()) return;
    const slug = currentHomeStage()?.activeSlug;
    const active = slides().find((slide) => slide.dataset.stageSlide === slug && !slide.hasAttribute('data-proto-hidden'));
    if (active) stack.scrollLeft += centreOffset(active);
    home = stack.scrollLeft;
    place(home);
    follow();
    mark();
    tie(stack);
  };

  scope.listen(stack, 'scroll', () => {
    if (flow() && !grip && !spring && Math.abs(stack.scrollLeft - at) > 1) {
      home = stack.scrollLeft;
      place(home);
    }
    tie(stack);
    if (!frame) frame = scope.frame(follow);
  }, { passive: true });

  scope.listen(root, 'click', (event) => {
    if (!(strip() || feed()) || (flow() && handled) || !(event.target instanceof Element)) return;
    const slug = event.target.closest<HTMLElement>('[data-stage-slide]')?.dataset.stageSlide;
    rowFor(slug)?.querySelector<HTMLAnchorElement>('a[href]')?.click();
  });

  // Snap: a type name sticks and unsticks with the stage's cushion spring: it overshoots a little where it
  // stops and lags a little where it sets off, in proportion to how fast the page is moving.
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
    // The page only catches on projects once the stage has pinned.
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

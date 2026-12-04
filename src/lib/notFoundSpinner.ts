import railReveal from './railReveal.json';
import tuning from './pileTuning.json';
import { FLOOR, FLOOR_DROP, PHYSICS, SPOKE, createPileSim, ringAngle, ringOrigin, simulate, type Trajectory } from './pileSim';

export { FLOOR, FLOOR_DROP, SPOKE };
export const TIMING = { hold: 1000, drop: 1100, homeWithin: 3000 };
export const LIVE = { maxSteps: 8 };
export const AURA_RADIUS = 1.75 * SPOKE.length;

export type Pose = { x: number; y: number };

const DEG = 180 / Math.PI;
export const auraAlpha = (distance: number) => Math.max(0, 1 - distance / AURA_RADIUS);
export const floorAlpha = (poses: Pose[], x: number) =>
  1 - poses.reduce((rest, p) => rest * (1 - auraAlpha(Math.hypot(x - p.x, FLOOR - p.y))), 1);
export function sampleAt(body: Trajectory['bodies'][number], t: number) {
  const s = body.samples;
  if (t <= 0) return s[0];
  const i = Math.min(s.length - 1, Math.floor(t * 60));
  const a = s[i];
  const b = s[i + 1];
  if (!b || t >= b.t) return b ?? a;
  const u = (t - a.t) / (b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, angle: a.angle + (b.angle - a.angle) * u };
}

const transform = ({ x, y, r }: { x: number; y: number; r: number }, o: Pose) =>
  `translate(${x}px, ${y}px) rotate(${r}deg) translate(${-o.x}px, ${-o.y}px)`;

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const STEP = 87.5;
const RISE = 56;
const DECAY = 644;
const DIM = 0.15;
const START = 80;
const SECOND_LAP: Record<number, number> = { 0: 780, 1: 890 };
const hitsFor = (index: number, stall: number) => {
  const lap = (index - stall + 10) % 8;
  return [START + lap * STEP, ...(SECOND_LAP[lap] ? [SECOND_LAP[lap]] : [])];
};

type Keyframes = Array<[number, Keyframe]>;

function pulse(hits: number[], until: number): Keyframes {
  const points: Array<[number, number]> = [[0, DIM]];
  hits.forEach((hit, k) => {
    const prev = hits[k - 1];
    const s = hit - RISE;
    if (prev != null && prev + DECAY < s) points.push([prev + DECAY, DIM]);
    points.push([s, prev == null ? DIM : Math.max(DIM, 1 - ((1 - DIM) * (s - prev)) / DECAY)], [hit, 1]);
  });
  points.push([hits[hits.length - 1] + DECAY, DIM]);
  const out = points.filter((p) => p[0] < until);
  const a = out[out.length - 1];
  const b = points[out.length];
  out.push([until, b ? a[1] + ((b[1] - a[1]) * (until - a[0])) / (b[0] - a[0]) : a[1]]);
  return out.map(([t, opacity]) => [t, { opacity }]);
}

const UNIT = 48 / 24;


type Options = { seed?: number; bounce?: number; drag?: number; gravity?: number; live?: boolean };

function mountRun(
  root: HTMLElement,
  { seed = Math.floor(Math.random() * 2 ** 32), bounce, drag, gravity, live = tuning.live }: Options = {},
) {
  if (live) return mountLive(root, seed, { bounce, drag, gravity });
  const svg = root.querySelector('svg')!;
  const home = root.querySelector<HTMLElement>('[data-not-found-home]')!;
  const floor = root.querySelector<HTMLElement>('[data-not-found-floor]')!;
  const { bodies, sleep } = simulate(seed, { bounce, drag, gravity });
  const settled = TIMING.drop + sleep * 1000;
  const end = Math.min(settled, TIMING.drop + TIMING.homeWithin);
  const groups = [...svg.querySelectorAll<SVGGElement>(':scope > g')];
  groups.forEach((g) => {
    g.style.transformOrigin = '0 0';
    g.style.transformBox = 'view-box';
  });

  root.style.setProperty('--floor-drop', `${FLOOR_DROP * UNIT}px`);
  const mask = bodies.map((_, i) => `radial-gradient(circle ${AURA_RADIUS * UNIT}px at var(--x${i}) var(--y${i}), #000, transparent)`).join(', ');
  floor.style.setProperty('mask-image', mask);
  floor.style.setProperty('-webkit-mask-image', mask);
  const aura = (i: number, cx: number, cy: number) => {
    floor.style.setProperty(`--x${i}`, `calc(50vw - 24px + ${cx}px)`);
    floor.style.setProperty(`--y${i}`, `${cy}px`);
  };
  const place = (poses: Pose[]) => poses.forEach((p, i) => aura(bodies[i].index, p.x * UNIT, (p.y - FLOOR) * UNIT));
  const win = root.ownerDocument.defaultView!;
  place(bodies.map((b) => ringOrigin(b.index)));

  const animations: Animation[] = [];
  const track = (el: Element, keyframes: Keyframes) => {
    const frames = keyframes[0][0] > 0 ? [[0, keyframes[0][1]] as [number, Keyframe], ...keyframes] : keyframes;
    const total = frames[frames.length - 1][0];
    const animation = el.animate(
      frames.map(([t, props]) => ({ ...props, offset: t / total })),
      { duration: total, fill: 'both', easing: 'linear' },
    );
    animation.pause();
    animations.push(animation);
  };

  bodies.forEach((body, k) => {
    const g = groups[body.index];
    const o = ringOrigin(body.index);
    const base = ringAngle(body.index);
    const lit = k === 0 ? TIMING.hold : TIMING.drop + body.release * 1000;
    const hits = hitsFor(body.index, bodies[0].index);
    track(g.firstElementChild!, [...pulse(hits, lit - RISE), [lit, { opacity: 1 }]]);
    const fall: Keyframes = body.samples.map((s) => [
      TIMING.drop + s.t * 1000,
      { transform: transform({ x: s.x, y: s.y, r: (s.angle - base) * DEG }, o) },
    ]);
    track(g, k === 0
      ? [[TIMING.hold, { transform: transform({ x: o.x, y: o.y, r: 0 }, o) }], [TIMING.hold + 80, { transform: transform({ x: o.x, y: o.y + 0.5, r: 7 }, o) }], ...fall]
      : fall);
  });
  track(home, [
    [end, { opacity: 0, transform: 'translateY(8px)', easing: EASE }],
    [end + railReveal.duration, { opacity: 1, transform: 'translateY(0)' }],
  ]);

  let frame = 0;
  const follow = (began: number) => {
    const elapsed = win.performance.now() - began;
    if (elapsed < settled) {
      place(bodies.map((b) => sampleAt(b, (elapsed - TIMING.drop) / 1000)));
      frame = win.requestAnimationFrame(() => follow(began));
    } else place(bodies.map((b) => b.samples[b.samples.length - 1]));
  };

  return {
    start() {
      animations.forEach((a) => a.play());
      const began = win.performance.now();
      frame = win.requestAnimationFrame(() => follow(began));
    },
    cleanup() {
      win.cancelAnimationFrame(frame);
      animations.forEach((a) => a.cancel());
    },
  };
}

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

function mountLive(root: HTMLElement, seed: number, options: { bounce?: number; drag?: number; gravity?: number }) {
  const svg = root.querySelector('svg')!;
  const home = root.querySelector<HTMLElement>('[data-not-found-home]')!;
  const floor = root.querySelector<HTMLElement>('[data-not-found-floor]')!;
  const sim = createPileSim(seed, options);
  const { dt, cap } = PHYSICS;
  const groups = [...svg.querySelectorAll<SVGGElement>(':scope > g')];
  groups.forEach((g) => {
    g.style.transformOrigin = '0 0';
    g.style.transformBox = 'view-box';
  });

  root.style.setProperty('--floor-drop', `${FLOOR_DROP * UNIT}px`);
  const mask = sim.info.map((_, i) => `radial-gradient(circle ${AURA_RADIUS * UNIT}px at var(--x${i}) var(--y${i}), #000, transparent)`).join(', ');
  floor.style.setProperty('mask-image', mask);
  floor.style.setProperty('-webkit-mask-image', mask);
  const win = root.ownerDocument.defaultView!;

  const origins = sim.info.map((n) => ringOrigin(n.index));
  const bases = sim.info.map((n) => ringAngle(n.index));
  const aura = (k: number, x: number, y: number) => {
    floor.style.setProperty(`--x${sim.info[k].index}`, `calc(50vw - 24px + ${x * UNIT}px)`);
    floor.style.setProperty(`--y${sim.info[k].index}`, `${(y - FLOOR) * UNIT}px`);
  };
  const draw = (poses: Array<{ x: number; y: number; angle: number }>) => poses.forEach((p, k) => {
    groups[sim.info[k].index].style.transform = transform({ x: p.x, y: p.y, r: (p.angle - bases[k]) * DEG }, origins[k]);
    aura(k, p.x, p.y);
  });
  const poseOf = (k: number) => ({ x: sim.bodies[k].x, y: sim.bodies[k].y, angle: sim.bodies[k].a });
  origins.forEach((o, k) => aura(k, o.x, o.y));

  const animations: Animation[] = [];
  const track = (el: Element, keyframes: Keyframes) => {
    const total = keyframes[keyframes.length - 1][0];
    const animation = el.animate(keyframes.map(([t, props]) => ({ ...props, offset: t / total })), { duration: total, fill: 'both', easing: 'linear' });
    animation.pause();
    animations.push(animation);
    return animation;
  };
  sim.info.forEach((n, k) => {
    const lit = k === 0 ? TIMING.hold : TIMING.drop + n.release * 1000;
    const hits = hitsFor(n.index, sim.info[0].index);
    track(groups[n.index].firstElementChild!, [...pulse(hits, lit - RISE), [lit, { opacity: 1 }]]);
  });
  const reveal = track(home, [
    [0, { opacity: 0, transform: 'translateY(8px)', easing: EASE }],
    [railReveal.duration, { opacity: 1, transform: 'translateY(0)' }],
  ]);

  const sagged = (ms: number) => {
    const s = sim.info[0].start;
    const o = origins[0];
    const u = Math.min(1, Math.max(0, (ms - TIMING.hold) / 80));
    const v = Math.min(1, Math.max(0, (ms - TIMING.hold - 80) / (TIMING.drop - TIMING.hold - 80)));
    return { x: o.x + lerp(0, s.x - o.x, v), y: o.y + lerp(0.5 * u, s.y - o.y, v), angle: bases[0] + lerp((7 / DEG) * u, s.angle - bases[0], v) };
  };
  let frame = 0;
  let revealed = false;
  let prev = sim.bodies.map((_, k) => poseOf(k));
  let began = 0;

  const tick = () => {
    const now = win.performance.now();
    const elapsed = now - began;
    if (elapsed < TIMING.drop) {
      if (elapsed >= TIMING.hold) draw(sim.info.map((n, k) => (k === 0 ? sagged(elapsed) : n.start)));
      frame = win.requestAnimationFrame(tick);
      return;
    }
    const target = (elapsed - TIMING.drop) / 1000;
    let steps = 0;
    while (!sim.asleep && sim.time < cap && sim.time + dt <= target && steps < LIVE.maxSteps) {
      prev = sim.bodies.map((_, k) => poseOf(k));
      sim.step();
      steps++;
    }
    if (steps === LIVE.maxSteps && sim.time + dt <= target) began += (target - sim.time) * 1000;
    const done = sim.asleep || sim.time >= cap;
    if (!revealed && (sim.asleep || target >= TIMING.homeWithin / 1000)) { revealed = true; reveal.play(); }
    if (done) {
      draw(sim.bodies.map((_, k) => poseOf(k)));
      return;
    }
    const alpha = Math.min(1, Math.max(0, (target - (sim.time - dt)) / dt));
    draw(sim.bodies.map((_, k) => {
      const a = prev[k];
      const b = poseOf(k);
      return { x: lerp(a.x, b.x, alpha), y: lerp(a.y, b.y, alpha), angle: lerp(a.angle, b.angle, alpha) };
    }));
    frame = win.requestAnimationFrame(tick);
  };

  return {
    start() {
      animations.forEach((a) => a.play());
      reveal.pause();
      began = win.performance.now();
      frame = win.requestAnimationFrame(tick);
    },
    cleanup() {
      win.cancelAnimationFrame(frame);
      animations.forEach((a) => a.cancel());
    },
  };
}

export const RETURN = { duration: 500, stagger: 20 };

function readPose(el: Element, win: Window, o: Pose) {
  const t = win.getComputedStyle(el).transform || '';
  const m = t.match(/^matrix\(([^)]+)\)$/);
  if (m) {
    const [a, b, c, d, e, f] = m[1].split(',').map(Number);
    return { x: e + a * o.x + c * o.y, y: f + b * o.x + d * o.y, r: Math.atan2(b, a) * DEG };
  }
  const n = (re: RegExp, fallback: number) => parseFloat(t.match(re)?.[1] ?? '') || (t.match(re) ? 0 : fallback);
  return { x: n(/translate\(([-\d.e]+)px/, o.x), y: n(/translate\([^,]+,\s*([-\d.e]+)px/, o.y), r: n(/rotate\(([-\d.e]+)deg/, 0) };
}

export function mountNotFoundSpinner(root: HTMLElement, initial: Options = {}) {
  const win = root.ownerDocument.defaultView!;
  const groups = [...root.querySelectorAll<SVGGElement>('svg > g')];
  const home = root.querySelector<HTMLElement>('[data-not-found-home]')!;
  const floor = root.querySelector<HTMLElement>('[data-not-found-floor]')!;
  let run = mountRun(root, initial);
  let lifting: Animation[] = [];
  const settle = () => { lifting.forEach((a) => (a.onfinish = null, a.cancel())); lifting = []; };

  return {
    start: () => run.start(),
    cleanup() {
      settle();
      run.cleanup();
    },
    replay(options: Options = {}) {
      const poses = groups.map((g, i) => readPose(g, win, ringOrigin(i)));
      const fades = [home, floor].map((el) => parseFloat(win.getComputedStyle(el).opacity));
      settle();
      run.cleanup();
      const opts = { ...initial, ...options };
      const ease = { duration: RETURN.duration, easing: EASE, fill: 'both' as const };
      lifting = groups.map((g, i) => g.animate(
        [{ transform: transform(poses[i], ringOrigin(i)) }, { transform: transform({ ...ringOrigin(i), r: 0 }, ringOrigin(i)) }],
        { ...ease, delay: i * RETURN.stagger },
      ));
      [home, floor].forEach((el, i) => lifting.push(el.animate([{ opacity: Number.isNaN(fades[i]) ? 1 : fades[i] }, { opacity: 0 }], ease)));
      lifting[groups.length - 1].onfinish = () => {
        settle();
        groups.forEach((g) => { g.style.transform = ''; });
        run = mountRun(root, opts);
        run.start();
      };
    },
  };
}

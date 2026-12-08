import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { AURA_RADIUS, FLOOR, LIVE, TIMING, FLOOR_DROP, SPOKE, auraAlpha, mountNotFoundSpinner } from '../../src/lib/notFoundSpinner';
import tuning from '../../src/lib/pileTuning.json';
import { PHYSICS, createPileSim, ringOrigin, simulate, segmentGap } from '../../src/lib/pileSim';

const HALF = (SPOKE.length - SPOKE.width) / 2;
const R = SPOKE.width / 2;
const segment = ({ x, y, angle }: { x: number; y: number; angle: number }) => [
  x - HALF * Math.cos(angle), y - HALF * Math.sin(angle), x + HALF * Math.cos(angle), y + HALF * Math.sin(angle),
];
const seeds = Array.from({ length: 100 }, (_, i) => i + 1);
const simulated = new Map<number, ReturnType<typeof simulate>>();
const settled = (seed: number) => {
  if (!simulated.has(seed)) simulated.set(seed, simulate(seed));
  return simulated.get(seed)!;
};

test('the same seed produces an identical trajectory and sleep time', () => {
  for (const seed of [1, 2, 99, 123456789]) expect(simulate(seed)).toEqual(simulate(seed));
  expect(simulate(1)).not.toEqual(simulate(2));
});

test('every pile ends at rest above the floor without overlap', () => {
  let slept = 0;
  for (const seed of seeds) {
    const { bodies, sleep } = settled(seed);
    if (sleep < PHYSICS.cap) slept++;
    const rest = bodies.map((b) => b.samples[b.samples.length - 1]);
    expect(bodies).toHaveLength(8);
    for (const p of rest) {
      const [, ay, , by] = segment(p);
      expect(Math.max(ay, by) + R).toBeLessThanOrEqual(FLOOR + 0.3);
    }
    for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) {
      expect(segmentGap(segment(rest[i]), segment(rest[j]))).toBeGreaterThanOrEqual(-0.3);
    }
    for (const b of bodies) {
      for (const s of b.samples) if (s.t < b.release) expect(s).toMatchObject(b.start);
      const times = b.samples.map((s) => s.t);
      expect(times).toEqual([...times].sort((x, y) => x - y));
    }
  }
  expect(slept).toBeGreaterThanOrEqual(95);
});

test('the side boundary is gone: pieces regularly come to rest beyond the old wall distance', () => {
  const OLD_WALL = 18;
  const far = seeds.filter((seed) => settled(seed).bodies.some((b) => Math.abs(b.samples[b.samples.length - 1].x - 12) > OLD_WALL));
  expect(far.length).toBeGreaterThanOrEqual(50);
});

test('a falling body keeps its seeded angular velocity until its first contact', () => {
  for (const seed of seeds.slice(0, 20)) {
    for (const b of settled(seed).bodies) {
      expect(b.firstContact).not.toBeNull();
      for (const s of b.samples) {
        if (s.t < b.release || s.t >= b.firstContact! - 1e-9) continue;
        expect(s.angle - (b.start.angle + b.omega * (s.t - b.release))).toBeCloseTo(0, 9);
      }
    }
  }
});

test('aura falloff is monotonic with distance and reaches zero at the radius', () => {
  let prev = Infinity;
  for (let d = 0; d <= AURA_RADIUS + 2; d += 0.25) {
    const a = auraAlpha(d);
    expect(a).toBeLessThanOrEqual(prev);
    prev = a;
  }
  expect(auraAlpha(0)).toBe(1);
  expect(auraAlpha(AURA_RADIUS)).toBe(0);
  expect(AURA_RADIUS).toBeGreaterThanOrEqual(1.5 * SPOKE.length);
  expect(AURA_RADIUS).toBeLessThanOrEqual(2 * SPOKE.length);
});

test('floor offset', () => {
  expect(FLOOR_DROP).toBeGreaterThanOrEqual(24);
  expect(FLOOR_DROP).toBeLessThanOrEqual(36);
  expect(FLOOR).toBe(24 + FLOOR_DROP);
});

test('the animation runs and one floor element carries one aura mask layer per pill', () => {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = `<div id="root"><svg>${Array.from({ length: 8 }, () => '<g><rect></rect></g>').join('')}</svg><div data-not-found-floor></div><div data-not-found-home></div></div>`;
  const root = document.getElementById('root') as unknown as HTMLElement;
  const animated: Element[] = [];
  const stub = function (this: Element) { animated.push(this); return { pause() {}, play() {}, cancel() {} }; };
  (window.HTMLElement.prototype as any).animate = stub;
  (window.SVGElement.prototype as any).animate = stub;
  root.querySelectorAll('*').forEach((el) => { (el as any).animate = stub; });
  const spinner = mountNotFoundSpinner(root, { seed: 7, live: false });
  spinner.start();
  expect(animated.length).toBe(8 * 2 + 1);
  const floors = root.querySelectorAll<HTMLElement>('[data-not-found-floor]');
  expect(floors).toHaveLength(1);
  expect(floors[0].children).toHaveLength(0);
  const mask = floors[0].style.getPropertyValue('mask-image');
  expect(mask.match(/radial-gradient\(/g)).toHaveLength(8);
  for (let i = 0; i < 8; i++) {
    expect(floors[0].style.getPropertyValue(`--x${i}`)).toMatch(/^calc\(50vw - 24px \+ .*px\)$/);
    expect(floors[0].style.getPropertyValue(`--y${i}`)).toMatch(/px$/);
  }
  expect(root.style.getPropertyValue('--floor-drop')).toBe(`${FLOOR_DROP * 2}px`);
  spinner.cleanup();
});

test('the floor line is invisible by default and no per-pill shadows remain', () => {
  const css = readFileSync('src/components/NotFoundSpinner.astro', 'utf8');
  expect(css).toContain('mask-image: linear-gradient(transparent, transparent)');
  expect(css).not.toMatch(/__floor > :global\(span\)/);
  expect(readFileSync('src/lib/notFoundSpinner.ts', 'utf8')).not.toMatch(/shadow/i);
});

test('the floor line uses the faint token and the home link sits two space units above the floor line', () => {
  const css = readFileSync('src/components/NotFoundSpinner.astro', 'utf8');
  expect(css).toMatch(/__floor \{[^}]*background: var\(--sys-color-on-srf-faint\)/);
  expect(css).toMatch(/__home \{[^}]*bottom: calc\(var\(--space-unit\) \* 2 - var\(--floor-drop\)\)/);
});

test('the floor line spans the viewport and the stage clips horizontally only', () => {
  const css = readFileSync('src/components/NotFoundSpinner.astro', 'utf8');
  expect(css).toMatch(/__floor \{[^}]*left: calc\(24px - 50vw\);[^}]*width: 100vw/);
  expect(css).toMatch(/\.not-found-spinner \{[^}]*overflow-x: clip/);
  expect(css).not.toMatch(/overflow-y|overflow: (hidden|clip)/);
});

test('home reveals by fade and rise with the rail duration and no blur', () => {
  const src = readFileSync('src/lib/notFoundSpinner.ts', 'utf8');
  expect(src).toContain("railReveal.duration");
  expect(src).toContain("{ opacity: 0, transform: 'translateY(8px)', easing: EASE }");
  expect(src).toContain("{ opacity: 1, transform: 'translateY(0)' }");
  expect(src).not.toMatch(/blur/);
  expect(src).toContain("EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'");
  expect(TIMING.homeWithin).toBe(3000);
});

const bounces = (bodies: ReturnType<typeof simulate>['bodies']) =>
  bodies.reduce((n, b) => n + b.samples.filter((s, i, a) => i > 1 && a[i - 1].y - a[i - 2].y > 0 && s.y - a[i - 1].y < 0).length, 0);

test('pileSim defaults come from pileTuning.json', () => {
  expect(PHYSICS.restitution).toBe(tuning.bounce);
  expect(PHYSICS.restDamping).toEqual({ linear: 0.5 * tuning.drag, angular: 2 * tuning.drag });
  expect(PHYSICS.g).toBe(tuning.gravity);
  expect(simulate(5)).toEqual(simulate(5, { bounce: tuning.bounce, drag: tuning.drag, gravity: tuning.gravity }));
});

test('overrides change the outcome and stay deterministic', () => {
  const o = { bounce: 0.8, drag: 2 };
  expect(simulate(3, o)).toEqual(simulate(3, o));
  expect(simulate(3, o)).not.toEqual(simulate(3));
  expect(simulate(3, { bounce: 0.2 })).not.toEqual(simulate(3, { bounce: 0.8 }));
});

test('gravity overrides are deterministic and higher gravity lands earlier', () => {
  const o = { gravity: 250 };
  expect(simulate(3, o)).toEqual(simulate(3, o));
  const first = (gravity: number, s: number) => Math.min(...simulate(s, { gravity }).bodies.map((b) => b.firstContact ?? Infinity));
  for (const s of seeds.slice(0, 10)) expect(first(900, s)).toBeLessThan(first(150, s));
});

test('the simulation ends by the cap across the gravity range', () => {
  for (const gravity of [100, 420, 1200]) for (const s of seeds.slice(0, 10)) {
    const { bodies, sleep } = simulate(s, { gravity });
    expect(sleep).toBeLessThanOrEqual(PHYSICS.cap);
    expect(bodies[0].samples.at(-1)!.t).toBeLessThanOrEqual(PHYSICS.cap + PHYSICS.dt);
  }
});

test('a higher bounce yields more bounces on average', () => {
  const mean = (bounce: number) => seeds.slice(0, 30).reduce((n, s) => n + bounces(simulate(s, { bounce }).bodies), 0) / 30;
  expect(mean(0.8)).toBeGreaterThan(mean(0.2));
});

test('stepping the engine reproduces simulate() sample for sample and the sleep time', () => {
  for (const seed of [1, 7, 42]) for (const options of [{}, { bounce: 0.8, drag: 2, gravity: 250 }]) {
    const { bodies, sleep } = simulate(seed, options);
    const sim = createPileSim(seed, options);
    const every = Math.round(1 / PHYSICS.dt / PHYSICS.sampleHz);
    const seen = bodies.map(() => 0);
    const check = () => bodies.forEach((b, k) => {
      const s = b.samples[seen[k]];
      if (!s || Math.abs(s.t - sim.time) > 1e-9) return;
      expect(sim.bodies[k]).toMatchObject({ x: s.x, y: s.y, a: s.angle });
      seen[k]++;
    });
    check();
    while (!sim.asleep && sim.time < PHYSICS.cap) {
      sim.step();
      if (sim.ticks % every === 0 || sim.asleep) check();
    }
    expect(sim.asleep ? sim.time : PHYSICS.cap).toBe(sleep);
    expect(seen.every((n) => n === bodies[0].samples.length)).toBe(true);
  }
});

const liveHarness = () => {
  const window = new Window();
  const document = window.document;
  document.body.innerHTML = `<div id="root"><svg>${Array.from({ length: 8 }, () => '<g><rect></rect></g>').join('')}</svg><div data-not-found-floor></div><div data-not-found-home></div></div>`;
  const root = document.getElementById('root') as unknown as HTMLElement;
  const animated: Element[] = [];
  const stub = function (this: Element) { animated.push(this); return { pause() {}, play() {}, cancel() {} }; };
  root.querySelectorAll('*').forEach((el) => { (el as any).animate = stub; });
  let now = 0;
  const queue: Array<() => void> = [];
  let cancelled = 0;
  (window as any).performance = { now: () => now };
  (window as any).requestAnimationFrame = (cb: () => void) => { queue.push(cb); return queue.length; };
  (window as any).cancelAnimationFrame = () => { cancelled++; queue.length = 0; };
  const frame = (to: number) => { now = to; queue.splice(0).forEach((cb) => cb()); };
  return { root, animated, queue, frame, cancelled: () => cancelled };
};

test('live mode animates no pill transforms, drives them from rAF, and sleeps to a final pose', () => {
  const h = liveHarness();
  const spinner = mountNotFoundSpinner(h.root, { seed: 7, live: true });
  const groups = [...h.root.querySelectorAll('svg > g')];
  spinner.start();
  expect(h.animated.some((el) => groups.includes(el))).toBe(false);
  expect(h.animated.filter((el) => groups.includes(el.parentElement!))).toHaveLength(8);
  expect(h.queue).toHaveLength(1);
  for (let t = 0; h.queue.length && t < 40000; t += 16) h.frame(t);
  expect(h.queue).toHaveLength(0);
  const final = groups.map((g) => (g as HTMLElement).style.transform);
  expect(final.every((v) => /^translate\(.*px, .*px\) rotate\(.*deg\) translate\(.*px, .*px\)$/.test(v))).toBe(true);
  const floor = h.root.querySelector<HTMLElement>('[data-not-found-floor]')!;
  expect(floor.style.getPropertyValue('--y0')).toMatch(/px$/);
  spinner.cleanup();
});

test('live mode lands where the recorded simulation does and cleanup cancels the loop', () => {
  const h = liveHarness();
  const spinner = mountNotFoundSpinner(h.root, { seed: 3, live: true });
  spinner.start();
  for (let t = 0; h.queue.length && t < 40000; t += 16) h.frame(t);
  const { bodies } = simulate(3);
  const last = bodies[0].samples.at(-1)!;
  const g = h.root.querySelectorAll<HTMLElement>('svg > g')[bodies[0].index];
  expect(g.style.transform).toContain(`translate(${last.x}px`);
  const again = mountNotFoundSpinner(h.root, { seed: 3, live: true });
  again.start();
  expect(h.queue).toHaveLength(1);
  again.cleanup();
  expect(h.cancelled()).toBeGreaterThan(0);
  expect(h.queue).toHaveLength(0);
});

test('a long frame advances the live simulation by at most the per-frame step budget', () => {
  const h = liveHarness();
  const spinner = mountNotFoundSpinner(h.root, { seed: 7, live: true });
  spinner.start();
  h.frame(TIMING.drop + 60000);
  const reference = createPileSim(7);
  for (let step = 0; step < LIVE.maxSteps; step++) reference.step();
  expect(reference.asleep).toBe(false);
  const groups = h.root.querySelectorAll<HTMLElement>('svg > g');
  reference.bodies.forEach((body, k) => {
    expect(groups[reference.info[k].index].style.transform).toStartWith(`translate(${body.x}px, ${body.y}px) `);
  });
  expect(h.queue).toHaveLength(1);
  spinner.cleanup();
});

const replayHarness = () => {
  const h = liveHarness();
  const log: Array<{ el: Element; keyframes: any[]; options: any; cancelled: boolean; onfinish: null | (() => void) }> = [];
  h.root.querySelectorAll('*').forEach((el) => {
    (el as any).animate = (keyframes: any[], options: any) => {
      const entry: any = { el, keyframes, options, cancelled: false, onfinish: null };
      log.push(entry);
      return { pause() {}, play() {}, cancel() { entry.cancelled = true; }, set onfinish(f: any) { entry.onfinish = f; }, get onfinish() { return entry.onfinish; } };
    };
  });
  return { ...h, log };
};
const isReturn = (e: { options: any }) => e.options.duration === 500;

test('replay returns every spoke to its ring pose before the pulse lap restarts', () => {
  const h = replayHarness();
  const spinner = mountNotFoundSpinner(h.root, { seed: 7, live: true });
  spinner.start();
  const groups = [...h.root.querySelectorAll<HTMLElement>('svg > g')];
  groups.forEach((g, i) => { g.style.transform = `translate(${i + 1}px, ${i + 2}px) rotate(${i + 3}deg)`; });
  const before = h.log.length;
  spinner.replay();
  const lift = h.log.slice(before);
  const spokes = lift.filter((e) => groups.includes(e.el as HTMLElement));
  expect(spokes).toHaveLength(8);
  spokes.forEach((e, i) => {
    const o = ringOrigin(i);
    expect(e.keyframes[0].transform).toBe(`translate(${i + 1}px, ${i + 2}px) rotate(${i + 3}deg) translate(${-o.x}px, ${-o.y}px)`);
    expect(e.keyframes[1].transform).toBe(`translate(${o.x}px, ${o.y}px) rotate(0deg) translate(${-o.x}px, ${-o.y}px)`);
    expect(e.options).toMatchObject({ duration: 500, delay: i * 20, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  });
  expect(lift.filter((e) => !groups.includes(e.el as HTMLElement)).map((e) => e.keyframes[1].opacity)).toEqual([0, 0]);
  expect(lift.every(isReturn)).toBe(true);
  spokes[7].onfinish!();
  const lap = h.log.slice(before + lift.length);
  expect(lap.length).toBeGreaterThan(0);
  expect(lap.some(isReturn)).toBe(false);
  expect(lift.every((e) => e.cancelled)).toBe(true);
  spinner.cleanup();
});

test('a second replay mid-return starts from the current pose', () => {
  const h = replayHarness();
  const spinner = mountNotFoundSpinner(h.root, { seed: 7, live: true });
  const groups = [...h.root.querySelectorAll<HTMLElement>('svg > g')];
  groups[0].style.transform = 'translate(10px, 20px) rotate(30deg) translate(-12px, -3px)';
  const first = h.log.length;
  spinner.replay();
  const firstLift = h.log.slice(first);
  groups[0].style.transform = 'translate(4px, 5px) rotate(6deg) translate(-12px, -3px)';
  const second = h.log.length;
  spinner.replay();
  expect(firstLift.every((e) => e.cancelled)).toBe(true);
  expect(h.log[second].keyframes[0].transform).toBe(`translate(4px, 5px) rotate(6deg) translate(${-ringOrigin(0).x}px, ${-ringOrigin(0).y}px)`);
  expect(h.log.slice(second).some((e) => !isReturn(e))).toBe(false);
  spinner.cleanup();
});

test('cleanup cancels the return and the running sequence', () => {
  const h = replayHarness();
  const spinner = mountNotFoundSpinner(h.root, { seed: 7, live: true });
  spinner.start();
  spinner.replay();
  expect(h.log.some((e) => !e.cancelled)).toBe(true);
  spinner.cleanup();
  expect(h.log.every((e) => e.cancelled)).toBe(true);
  expect(h.queue).toHaveLength(0);
});

test('pose transforms are pivot-independent: a flipped spoke has the same lowest point', () => {
  const h = liveHarness();
  mountNotFoundSpinner(h.root, { seed: 7, live: true });
  const groups = [...h.root.querySelectorAll<HTMLElement>('svg > g')];
  expect(groups.every((g) => g.style.transformOrigin === '0 0' && g.style.transformBox === 'view-box')).toBe(true);
  const matrix = (t: string) => {
    const [x, y, r, ox, oy] = [...t.matchAll(/-?[\d.]+(?:e-?\d+)?(?=px|deg)/g)].map((m) => Number(m[0]));
    const a = (r * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return (px: number, py: number) => [x + c * (px + ox) - s * (py + oy), y + s * (px + ox) + c * (py + oy)];
  };
  const low = (angle: number) => {
    const o = ringOrigin(3);
    const base = ((3 * 45 - 90) * Math.PI) / 180;
    const t = `translate(${30}px, ${FLOOR - R}px) rotate(${((angle - base) * 180) / Math.PI}deg) translate(${-o.x}px, ${-o.y}px)`;
    const f = matrix(t);
    const hx = HALF * Math.cos(base), hy = HALF * Math.sin(base);
    const pts = [[o.x - hx, o.y - hy], [o.x + hx, o.y + hy]].map(([px, py]) => f(px, py)[1]);
    return Math.max(...pts);
  };
  expect(low(0)).toBeCloseTo(low(Math.PI), 9);
});

test('the starting spoke is seeded: it varies across seeds, is deterministic, and is the first released', () => {
  const starts = new Set<number>();
  for (let seed = 1; seed <= 50; seed++) {
    const { bodies } = settled(seed);
    starts.add(bodies[0].index);
    expect(bodies.map((b) => b.index)).toEqual(Array.from({ length: 8 }, (_, k) => (bodies[0].index + k) % 8));
    expect(bodies[0].release).toBe(Math.min(...bodies.map((b) => b.release)));
    expect(simulate(seed).bodies[0].index).toBe(bodies[0].index);
  }
  expect(starts.size).toBeGreaterThanOrEqual(6);
});

export const SPOKE = { length: 5.4696, width: 2.5 };
export const FLOOR = 24;
export const STAGE = { minX: -6, maxX: 30, minY: -2, maxY: FLOOR };
export const TIMING = { hold: 1050, drop: 1150, gap: 65, jitter: 35, maxEnd: 2500 };

const RADIUS = 12 - SPOKE.length / 2;
const TURN = [90, 45, 0, -45, -90, 45, 0, -45];
const ORDER = [2, 3, 4, 5, 6, 7, 0, 1];
const SEATS: Record<number, [number, number]> = {
  5: [-1.5, 0], 4: [-0.5, 0], 3: [0.5, 0], 2: [1.5, 0],
  6: [-1, 1], 7: [0, 1], 0: [1, 1],
  1: [0, 2],
};
const PITCH = 7.4;
const ROW = 3.4;
const TILT = 16;
const X_JITTER = 0.8;
const SAG = { y: 0.8, r: -4 };

export type Frame = { t: number; x: number; y: number; r: number };
export type Pill = {
  index: number;
  fall: number;
  rest: Frame;
  tilt: number;
  frames: Frame[];
  end: number;
};

const between = (random: () => number, min: number, max: number) => min + random() * (max - min);
const rad = (deg: number) => (deg * Math.PI) / 180;

export const pillExtent = (tilt: number) => ({
  halfW: (SPOKE.length / 2) * Math.cos(rad(tilt)) + (SPOKE.width / 2) * Math.abs(Math.sin(rad(tilt))),
  halfH: (SPOKE.length / 2) * Math.abs(Math.sin(rad(tilt))) + (SPOKE.width / 2) * Math.cos(rad(tilt)),
});

export function planPile(random: () => number = Math.random): { pills: Pill[]; end: number } {
  const pills = ORDER.map((index, k): Pill => {
    const angle = (index * Math.PI) / 4;
    const x0 = 12 + RADIUS * Math.sin(angle);
    const y0 = 12 - RADIUS * Math.cos(angle);
    const [col, row] = SEATS[index];
    const tilt = between(random, -TILT, TILT);
    const rest = {
      t: 0,
      x: 12 + col * PITCH + between(random, -X_JITTER, X_JITTER) - x0,
      y: FLOOR - row * ROW - pillExtent(tilt).halfH - y0,
      r: TURN[index] + tilt,
    };
    const fall = k === 0
      ? TIMING.drop + between(random, 0, 50)
      : TIMING.drop + k * TIMING.gap + between(random, -TIMING.jitter, TIMING.jitter);
    const start = k === 0 ? { x: 0, y: SAG.y, r: SAG.r } : { x: 0, y: 0, r: 0 };
    const duration = (170 + 310 * Math.sqrt(rest.y / 18)) * between(random, 0.92, 1.08);
    const hit = {
      x: rest.x + between(random, -0.8, 0.8),
      r: rest.r + between(random, -35, 35),
    };
    const frames: Frame[] = k === 0
      ? [{ t: TIMING.hold, x: 0, y: 0, r: 0 }, { t: TIMING.hold + 80, x: 0, y: 0.5, r: 7 }]
      : [];
    frames.push({ t: fall, ...start });
    for (let u = 0.2; u < 1.01; u += 0.2) {
      frames.push({
        t: fall + u * duration,
        x: hit.x * u,
        y: start.y + (rest.y - start.y) * u * u,
        r: start.r + (hit.r - start.r) * u,
      });
    }
    const bounces = [between(random, 1, 3)];
    if (random() < 0.6) bounces.push(bounces[0] * between(random, 0.25, 0.45));
    const times = bounces.map((h) => 116 * Math.sqrt(h));
    const total = times.reduce((a, b) => a + b, 0);
    const impact = fall + duration;
    let clock = impact;
    bounces.forEach((h, n) => {
      for (const u of [0.25, 0.5, 0.75, 1]) {
        const t = clock + u * times[n];
        const p = (t - impact) / total;
        frames.push({
          t,
          x: hit.x + (rest.x - hit.x) * p,
          y: u === 1 ? rest.y : rest.y - h * (1 - (2 * u - 1) ** 2),
          r: hit.r + (rest.r - hit.r) * p,
        });
      }
      clock += times[n];
    });
    Object.assign(frames[frames.length - 1], { x: rest.x, y: rest.y, r: rest.r });
    return { index, fall, rest: { ...rest, t: clock }, tilt, frames, end: clock };
  });
  return { pills, end: Math.max(...pills.map((p) => p.end)) };
}

export function restPositions(pills: Pill[]) {
  return pills.map((p) => {
    const angle = (p.index * Math.PI) / 4;
    return {
      x: 12 + RADIUS * Math.sin(angle) + p.rest.x,
      y: 12 - RADIUS * Math.cos(angle) + p.rest.y,
      tilt: p.tilt,
    };
  });
}

const transform = ({ x, y, r }: Pick<Frame, 'x' | 'y' | 'r'>) => `translate(${x}px, ${y}px) rotate(${r}deg)`;

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const STEP = 87.5;
const RISE = 56;
const DECAY = 644;
const DIM = 0.15;
const START = 80;
const SECOND_LAP: Record<number, number> = { 0: 780, 1: 890 };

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

export function mountNotFoundSpinner(
  root: HTMLElement,
  { random = Math.random, reduced = false }: { random?: () => number; reduced?: boolean } = {},
) {
  const svg = root.querySelector('svg')!;
  const home = root.querySelector<HTMLElement>('[data-not-found-home]')!;
  const { pills, end } = planPile(random);
  const groups = [...svg.querySelectorAll<SVGGElement>(':scope > g')];
  groups.forEach((g, i) => {
    const angle = (i * Math.PI) / 4;
    g.style.transformOrigin = `${12 + RADIUS * Math.sin(angle)}px ${12 - RADIUS * Math.cos(angle)}px`;
  });
  const rests = pills.map((p) => [groups[p.index], p.rest] as const);
  if (reduced) {
    for (const [g, rest] of rests) {
      g.style.transform = transform(rest);
      (g.firstElementChild as SVGElement).style.opacity = '1';
    }
    return { start() {}, cleanup() {} };
  }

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

  pills.forEach((p, k) => {
    const g = groups[p.index];
    const lit = k === 0 ? TIMING.hold : p.fall;
    const hits = [START + p.index * STEP, ...(SECOND_LAP[p.index] ? [SECOND_LAP[p.index]] : [])];
    track(g.firstElementChild!, [...pulse(hits, lit - RISE), [lit, { opacity: 1 }]]);
    track(g, p.frames.map((f) => [f.t, { transform: transform(f) }]));
  });
  track(home, [
    [end, { opacity: 0, transform: 'translateY(8px)', filter: 'blur(8px)', easing: EASE }],
    [end + 600, { opacity: 1, transform: 'translateY(0)', filter: 'blur(0px)' }],
  ]);

  return {
    start() { animations.forEach((a) => a.play()); },
    cleanup() { animations.forEach((a) => a.cancel()); },
  };
}

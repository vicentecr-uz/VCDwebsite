export const SPOKE = { length: 5.4696, width: 2.5 };
export const FLOOR = 24;
export const STAGE = { minX: -6, maxX: 30, minY: -2, maxY: FLOOR };
export const TIMING = { hold: 1050, drop: 1150, gap: 65, jitter: 35, maxEnd: 2500 };

const RADIUS = 12 - SPOKE.length / 2;
const TURN = [90, 45, 0, -45, -90, 45, 0, -45];
const ORDER = [2, 3, 4, 5, 6, 7, 0, 1];
const SEATS: Record<number, number> = { 5: -1.5, 4: -0.5, 3: 0.5, 2: 1.5, 6: -1, 7: 0, 0: 1, 1: 0 };
const PITCH = 5.9;
const TILT = 16;
const TILT_MAX = 20;
const X_JITTER = 0.4;
const X_SLIDE = 1.2;
const SAG = { y: 0.8, r: -4 };

const R = SPOKE.width / 2;
const HALF = (SPOKE.length - SPOKE.width) / 2;
export const SHADOW = { reach: 1.6, peak: 0.45, spread: 1.4 };

export type Frame = { t: number; x: number; y: number; r: number };
export type Pose = { x: number; y: number; t: number };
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
const origin = (index: number) => {
  const angle = (index * Math.PI) / 4;
  return { x: 12 + RADIUS * Math.sin(angle), y: 12 - RADIUS * Math.cos(angle) };
};
export const poseAt = (index: number, f: Pick<Frame, 'x' | 'y' | 'r'>): Pose => {
  const o = origin(index);
  return { x: o.x + f.x, y: o.y + f.y, t: index * 45 + f.r - 90 };
};

export const pillExtent = (tilt: number) => ({
  halfW: HALF * Math.abs(Math.cos(rad(tilt))) + R,
  halfH: HALF * Math.abs(Math.sin(rad(tilt))) + R,
});

const toSegment = (p: Pose) => {
  const dx = HALF * Math.cos(rad(p.t));
  const dy = HALF * Math.sin(rad(p.t));
  return [p.x - dx, p.y - dy, p.x + dx, p.y + dy] as const;
};

function pointSegment(px: number, py: number, [ax, ay, bx, by]: readonly number[]) {
  const dx = bx - ax;
  const dy = by - ay;
  const u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + u * dx), py - (ay + u * dy));
}

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
  (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

function segmentDistance(a: readonly number[], b: readonly number[]) {
  const d1 = cross(a[0], a[1], a[2], a[3], b[0], b[1]);
  const d2 = cross(a[0], a[1], a[2], a[3], b[2], b[3]);
  const d3 = cross(b[0], b[1], b[2], b[3], a[0], a[1]);
  const d4 = cross(b[0], b[1], b[2], b[3], a[2], a[3]);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(
    pointSegment(a[0], a[1], b), pointSegment(a[2], a[3], b),
    pointSegment(b[0], b[1], a), pointSegment(b[2], b[3], a),
  );
}

export const capsuleGap = (a: Pose, b: Pose) => segmentDistance(toSegment(a), toSegment(b)) - 2 * R;
export const floorGap = (p: Pose) => FLOOR - (p.y + HALF * Math.abs(Math.sin(rad(p.t))) + R);
export const shadowStrength = (height: number) => 1 / (1 + (Math.max(0, height) / SHADOW.reach) ** 2);

function drop(x: number, t: number, from: number, placed: Pose[]) {
  const free = (y: number) => {
    const p = { x, y, t };
    return floorGap(p) >= 0 && placed.every((q) => capsuleGap(p, q) >= 0);
  };
  if (!free(from)) return null;
  const step = 0.15;
  let y = from;
  while (free(y + step)) y += step;
  let lo = y;
  let hi = y + step;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (free(mid)) lo = mid; else hi = mid;
  }
  return lo;
}

function settle(seat: number, tilt: number, placed: Pose[]): Pose {
  const top = FLOOR - 14;
  let best = { x: seat, t: tilt, y: drop(seat, tilt, top, placed)! };
  for (let pass = 0; pass < 14; pass++) {
    let next = best;
    for (const [dx, dt] of [[0.4, 0], [-0.4, 0], [0, 3], [0, -3], [0.4, 3], [0.4, -3], [-0.4, 3], [-0.4, -3]]) {
      const x = best.x + dx;
      const t = best.t + dt;
      if (Math.abs(x - seat) > X_SLIDE || Math.abs(t) > TILT_MAX) continue;
      const y = drop(x, t, best.y - 2, placed);
      if (y !== null && y > next.y + 0.005) next = { x, t, y };
    }
    if (next === best) break;
    best = next;
  }
  return best;
}

export function planPile(random: () => number = Math.random): { pills: Pill[]; end: number } {
  const placed: Pose[] = [];
  const pills = ORDER.map((index, k): Pill => {
    const o = origin(index);
    const col = SEATS[index];
    const seat = 12 + col * PITCH + between(random, -X_JITTER, X_JITTER);
    const pose = settle(seat, between(random, -TILT, TILT), placed);
    placed.push(pose);
    const tilt = pose.t;
    const rest = { t: 0, x: pose.x - o.x, y: pose.y - o.y, r: TURN[index] + tilt };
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
  return pills.map((p) => ({ ...poseAt(p.index, p.rest), tilt: p.tilt }));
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

const UNIT = 48 / 24;

const shadowAt = (pose: Pose) => {
  const strength = shadowStrength(floorGap(pose));
  return { transform: `translateX(${pose.x * UNIT}px) scaleX(${0.5 + 0.5 * strength})`, opacity: strength * SHADOW.peak };
};

export function mountNotFoundSpinner(
  root: HTMLElement,
  { random = Math.random }: { random?: () => number } = {},
) {
  const svg = root.querySelector('svg')!;
  const home = root.querySelector<HTMLElement>('[data-not-found-home]')!;
  const floor = root.querySelector<HTMLElement>('[data-not-found-floor]')!;
  const { pills, end } = planPile(random);
  const groups = [...svg.querySelectorAll<SVGGElement>(':scope > g')];
  groups.forEach((g, i) => {
    const o = origin(i);
    g.style.transformOrigin = `${o.x}px ${o.y}px`;
  });

  const rests = restPositions(pills);
  const left = Math.min(...rests.map((p) => p.x - pillExtent(p.tilt).halfW)) - SHADOW.reach;
  const right = Math.max(...rests.map((p) => p.x + pillExtent(p.tilt).halfW)) + SHADOW.reach;
  floor.style.setProperty('--floor-x', `${left * UNIT}px`);
  floor.style.setProperty('--floor-w', `${(right - left) * UNIT}px`);
  const shadows = pills.map((p, i) => {
    const el = floor.ownerDocument.createElement('span');
    el.style.width = `${pillExtent(rests[i].tilt).halfW * 2 * UNIT * SHADOW.spread}px`;
    el.style.marginLeft = `${-pillExtent(rests[i].tilt).halfW * UNIT * SHADOW.spread}px`;
    return el;
  });
  floor.replaceChildren(...shadows);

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
    const fallFrames = p.frames.filter((f) => f.t >= p.fall);
    track(shadows[k], [
      [p.fall - 1, { ...shadowAt(poseAt(p.index, fallFrames[0])), opacity: 0 }],
      ...fallFrames.map((f): [number, Keyframe] => [f.t, shadowAt(poseAt(p.index, f))]),
    ]);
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

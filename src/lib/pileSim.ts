import tuning from './pileTuning.json';

export const SPOKE = { length: 5.4696, width: 2.5 };
export const FLOOR_DROP = 30;
export const FLOOR = 24 + FLOOR_DROP;
export const SAG = { y: 0.8, r: -4 };

export const PHYSICS = {
  g: tuning.gravity,
  dt: 1 / 240,
  restitution: tuning.bounce,
  restitutionThreshold: 16,
  friction: 0.6,
  iterations: 8,
  baumgarte: 0.2,
  slop: 0.02,
  maxPush: 30,
  restDamping: { linear: 0.5 * tuning.drag, angular: 2 * tuning.drag },
  sleepLinear: 6,
  sleepAngular: 0.6,
  sleepFor: 0.15,
  cap: 30,
  sampleHz: 60,
};

const RING = 12 - SPOKE.length / 2;
const GAP = 0.065;
const JITTER = 0.035;
const FIRST_JITTER = 0.05;
const VX_MAX = 4;
const W_MAX = 0.6;

const R = SPOKE.width / 2;
const HALF = (SPOKE.length - SPOKE.width) / 2;
const RECT = 4 * HALF * R;
const DISK = (Math.PI * R * R) / 2;
const MASS = RECT + 2 * DISK;
const INERTIA = (RECT * ((2 * HALF) ** 2 + (2 * R) ** 2)) / 12 + 2 * DISK * (R * R / 2 + HALF * HALF);

export const ringOrigin = (index: number) => {
  const angle = (index * Math.PI) / 4;
  return { x: 12 + RING * Math.sin(angle), y: 12 - RING * Math.cos(angle) };
};
export const ringAngle = (index: number) => ((index * 45 - 90) * Math.PI) / 180;

export type Sample = { t: number; x: number; y: number; angle: number };
export type Trajectory = {
  bodies: Array<{
    index: number;
    release: number;
    omega: number;
    firstContact: number | null;
    start: { x: number; y: number; angle: number };
    samples: Sample[];
  }>;
  sleep: number;
};

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Body = { x: number; y: number; a: number; vx: number; vy: number; w: number; im: number; ii: number };
type Contact = {
  a: Body; b: Body; nx: number; ny: number; px: number; py: number; depth: number; key: number; body: number;
  rax: number; ray: number; rbx: number; rby: number; kn: number; kt: number; target: number; jn: number; jt: number;
};

const ends = (b: Body) => {
  const dx = HALF * Math.cos(b.a);
  const dy = HALF * Math.sin(b.a);
  return [b.x - dx, b.y - dy, b.x + dx, b.y + dy] as const;
};

function closest(px: number, py: number, s: readonly number[]) {
  const dx = s[2] - s[0];
  const dy = s[3] - s[1];
  const u = Math.max(0, Math.min(1, ((px - s[0]) * dx + (py - s[1]) * dy) / (dx * dx + dy * dy || 1)));
  return [s[0] + u * dx, s[1] + u * dy] as const;
}

const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
  (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

export function segmentGap(a: readonly number[], b: readonly number[]) {
  const crossing = cross(a[0], a[1], a[2], a[3], b[0], b[1]) * cross(a[0], a[1], a[2], a[3], b[2], b[3]) < 0
    && cross(b[0], b[1], b[2], b[3], a[0], a[1]) * cross(b[0], b[1], b[2], b[3], a[2], a[3]) < 0;
  if (crossing) return -2 * R;
  let d = Infinity;
  for (const [p, s] of [[a, b], [b, a]] as const) {
    for (const k of [0, 2]) {
      const q = closest(p[k], p[k + 1], s);
      d = Math.min(d, Math.hypot(p[k] - q[0], p[k + 1] - q[1]));
    }
  }
  return d - 2 * R;
}

type Options = { bounce?: number; drag?: number; gravity?: number };
export type PileBody = Body;

export function createPileSim(seed: number, { bounce = tuning.bounce, drag = tuning.drag, gravity = tuning.gravity }: Options = {}) {
  const g = gravity;
  const restitution = bounce;
  const damping = { linear: 0.5 * drag, angular: 2 * drag };
  const { dt, restitutionThreshold, friction, iterations, baumgarte, slop, maxPush } = PHYSICS;
  const random = mulberry32(seed);
  const between = (min: number, max: number) => min + random() * (max - min);
  const first0 = Math.floor(random() * 8);
  const ORDER = Array.from({ length: 8 }, (_, k) => (first0 + k) % 8);
  const stat: Body = { x: 0, y: 0, a: 0, vx: 0, vy: 0, w: 0, im: 0, ii: 0 };

  const release = ORDER.map((_, k) => (k === 0 ? between(0, FIRST_JITTER) : Math.max(0, k * GAP + between(-JITTER, JITTER))));
  const kick = ORDER.map(() => ({ vx: between(-VX_MAX, VX_MAX), w: between(-W_MAX, W_MAX) }));
  const first = release[0];
  release.forEach((_, k) => (release[k] = Math.ceil(Math.max(0, release[k] - first) / PHYSICS.dt - 1e-9) * PHYSICS.dt));

  const bodies = new Map<number, Body>();
  const info = ORDER.map((index, k) => {
    const o = ringOrigin(index);
    const sag = k === 0;
    const body: Body = {
      x: o.x, y: o.y + (sag ? SAG.y : 0), a: ringAngle(index) + (sag ? (SAG.r * Math.PI) / 180 : 0),
      vx: 0, vy: 0, w: 0, im: 0, ii: 0,
    };
    bodies.set(k, body);
    return { index, release: release[k], omega: kick[k].w, firstContact: null as number | null, start: { x: body.x, y: body.y, angle: body.a }, samples: [] as Sample[] };
  });
  const list = [...bodies.values()];
  const last = Math.max(...release);
  const released = list.map(() => false);

  let prev = new Map<number, [number, number]>();
  let ticks = 0;
  let calm = 0;
  const sim = { bodies: list, info, asleep: false, time: 0, ticks: 0, step };

  function step() {
    const t = ticks * dt;
    list.forEach((b, k) => {
      if (released[k] || t < release[k]) return;
      released[k] = true;
      b.im = 1 / MASS;
      b.ii = 1 / INERTIA;
      b.vx = kick[k].vx;
      b.w = kick[k].w;
    });
    for (const b of list) if (b.im) b.vy += g * dt;

    const contacts: Contact[] = [];
    const add = (a: Body, b: Body, nx: number, ny: number, px: number, py: number, depth: number, key: number, body: number) => {
      if (!a.im && !b.im) return;
      contacts.push({ a, b, nx, ny, px, py, depth, key, body, rax: 0, ray: 0, rbx: 0, rby: 0, kn: 0, kt: 0, target: 0, jn: 0, jt: 0 });
    };
    list.forEach((b, k) => {
      if (!b.im) return;
      const e = ends(b);
      for (const s of [0, 2]) {
        const x = e[s];
        const y = e[s + 1];
        if (y + R > FLOOR) add(stat, b, 0, -1, x, y + R, y + R - FLOOR, 1000 + k * 2 + s / 2, k);
      }
    });
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const A = list[i];
        const B = list[j];
        if (!A.im && !B.im) continue;
        if (Math.hypot(A.x - B.x, A.y - B.y) > 2 * (HALF + R)) continue;
        const ea = ends(A);
        const eb = ends(B);
        const found: Array<[number, number]> = [];
        for (let f = 0; f < 4; f++) {
          const pointOwnerIsA = f < 2;
          const pe = pointOwnerIsA ? ea : eb;
          const se = pointOwnerIsA ? eb : ea;
          const px = pe[(f % 2) * 2];
          const py = pe[(f % 2) * 2 + 1];
          const [qx, qy] = closest(px, py, se);
          const d = Math.hypot(px - qx, py - qy);
          if (d >= 2 * R) continue;
          const mx = (px + qx) / 2;
          const my = (py + qy) / 2;
          if (found.some(([fx, fy]) => Math.hypot(fx - mx, fy - my) < 1e-6)) continue;
          found.push([mx, my]);
          let nx: number;
          let ny: number;
          if (d > 1e-9) { nx = (px - qx) / d; ny = (py - qy) / d; } else { const a = (pointOwnerIsA ? B : A).a; nx = -Math.sin(a); ny = Math.cos(a); }
          if (pointOwnerIsA) { nx = -nx; ny = -ny; }
          add(A, B, nx, ny, mx, my, 2 * R - d, 4000 + (i * 8 + j) * 4 + f, -1);
        }
      }
    }

    const next = new Map<number, [number, number]>();
    for (const c of contacts) {
      c.rax = c.px - c.a.x; c.ray = c.py - c.a.y; c.rbx = c.px - c.b.x; c.rby = c.py - c.b.y;
      const tx = -c.ny;
      const ty = c.nx;
      const rna = c.rax * c.ny - c.ray * c.nx;
      const rnb = c.rbx * c.ny - c.rby * c.nx;
      const rta = c.rax * ty - c.ray * tx;
      const rtb = c.rbx * ty - c.rby * tx;
      c.kn = 1 / (c.a.im + c.b.im + c.a.ii * rna * rna + c.b.ii * rnb * rnb);
      c.kt = 1 / (c.a.im + c.b.im + c.a.ii * rta * rta + c.b.ii * rtb * rtb);
      const vn = relative(c, c.nx, c.ny);
      c.target = Math.max(vn < -restitutionThreshold ? -restitution * vn : 0, Math.min(maxPush, (baumgarte / dt) * Math.max(0, c.depth - slop)));
      const old = prev.get(c.key);
      if (old) { c.jn = old[0]; c.jt = old[1]; apply(c, c.jn * c.nx + c.jt * tx, c.jn * c.ny + c.jt * ty); }
      if (c.body >= 0 && info[c.body].firstContact === null) info[c.body].firstContact = t;
      if (c.body < 0) for (const k of [list.indexOf(c.a), list.indexOf(c.b)]) if (k >= 0 && info[k].firstContact === null) info[k].firstContact = t;
    }
    for (let it = 0; it < iterations; it++) {
      for (const c of contacts) {
        const tx = -c.ny;
        const ty = c.nx;
        const jt = -c.kt * relative(c, tx, ty);
        const maxT = friction * c.jn;
        const newT = Math.max(-maxT, Math.min(maxT, c.jt + jt));
        const dT = newT - c.jt;
        c.jt = newT;
        apply(c, dT * tx, dT * ty);
        const newN = Math.max(0, c.jn + c.kn * (c.target - relative(c, c.nx, c.ny)));
        const dN = newN - c.jn;
        c.jn = newN;
        apply(c, dN * c.nx, dN * c.ny);
      }
    }
    for (const c of contacts) next.set(c.key, [c.jn, c.jt]);
    prev = next;

    const touching = new Set<Body>();
    for (const c of contacts) { touching.add(c.a); touching.add(c.b); }
    for (const b of list) {
      if (!b.im) continue;
      if (touching.has(b)) {
        b.vx /= 1 + damping.linear * dt;
        b.vy /= 1 + damping.linear * dt;
        b.w /= 1 + damping.angular * dt;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.w * dt;
    }
    ticks++;
    sim.ticks = ticks;
    sim.time = ticks * dt;

    if (sim.time >= last) {
      const still = list.every((b) => Math.hypot(b.vx, b.vy) < PHYSICS.sleepLinear && Math.abs(b.w) < PHYSICS.sleepAngular);
      calm = still ? calm + dt : 0;
      if (calm >= PHYSICS.sleepFor) sim.asleep = true;
    }
  }
  return sim;
}

export function simulate(seed: number, options: Options = {}): Trajectory {
  const sim = createPileSim(seed, options);
  const every = Math.round(1 / PHYSICS.dt / PHYSICS.sampleHz);
  const record = () => sim.info.forEach((n, k) => n.samples.push({ t: sim.time, x: sim.bodies[k].x, y: sim.bodies[k].y, angle: sim.bodies[k].a }));
  for (;;) {
    if (sim.ticks % every === 0) record();
    if (sim.time >= PHYSICS.cap) break;
    sim.step();
    if (sim.asleep) break;
  }
  if (sim.ticks % every !== 0 || sim.asleep) record();
  return { bodies: sim.info, sleep: sim.asleep ? sim.time : PHYSICS.cap };
}

function relative(c: Contact, nx: number, ny: number) {
  const { a, b } = c;
  const vx = b.vx - b.w * c.rby - (a.vx - a.w * c.ray);
  const vy = b.vy + b.w * c.rbx - (a.vy + a.w * c.rax);
  return vx * nx + vy * ny;
}

function apply(c: Contact, px: number, py: number) {
  const { a, b } = c;
  a.vx -= px * a.im; a.vy -= py * a.im; a.w -= a.ii * (c.rax * py - c.ray * px);
  b.vx += px * b.im; b.vy += py * b.im; b.w += b.ii * (c.rbx * py - c.rby * px);
}

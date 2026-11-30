export type TimeSpring = { visualDuration: number; bounce: number };
export type PhysicsSpring = { stiffness: number; damping: number; mass: number };
export type TransitionValue =
  | { type: 'easing'; duration: number; ease: [number, number, number, number] }
  | ({ type: 'spring' } & TimeSpring)
  | ({ type: 'spring' } & PhysicsSpring);

export function timeSpring({ visualDuration, bounce }: TimeSpring): (t: number, delta: number) => [number, number] {
  const w = (2 * Math.PI) / ((visualDuration / 1000) * 1.2);
  const z = Math.max(1 - bounce, 0.05);
  if (z >= 1) {
    return (t: number, delta: number) => {
      const e = Math.exp(-w * t);
      return [delta - e * delta * (1 + w * t), delta * w * w * t * e];
    };
  }
  const wd = w * Math.sqrt(1 - z * z);
  return (t: number, delta: number) => {
    const e = Math.exp(-z * w * t);
    return [
      delta - e * delta * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t)),
      delta * (w / Math.sqrt(1 - z * z)) * e * Math.sin(wd * t),
    ];
  };
}

export function physicsSpringAt({ stiffness, damping, mass }: PhysicsSpring, time: number): number {
  const angular = Math.sqrt(stiffness / mass);
  const ratio = damping / (2 * Math.sqrt(mass * stiffness));
  const underDamped = Math.sqrt(1 - ratio ** 2);
  const decay = Math.exp(-ratio * angular * time);
  const angle = angular * underDamped * time;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return Number.isNaN(cos) || Number.isNaN(sin)
    ? time
    : 1 - decay * (cos + ratio / underDamped * sin);
}

export function springDurationMs({ stiffness, damping, mass }: PhysicsSpring, threshold = .01) {
  return Number((-(Math.log(threshold) / (damping / (2 * Math.sqrt(mass * stiffness)) * Math.sqrt(stiffness / mass)) * 1000)).toFixed(2));
}

export function generateSpringEasing(preset: PhysicsSpring, steps = 100, threshold = 1e-4) {
  const samples: string[] = [];
  for (let e = 0; e <= steps; e += 1) {
    const time = e / steps;
    const value = physicsSpringAt(preset, time);
    const rounded = Number(value.toFixed(6));
    const percentage = Number((e / steps * 100).toFixed(6));
    samples.push(`${rounded} ${percentage}%`);
    if (e > 0 && Math.abs(1 - value) <= threshold) break;
  }
  return `linear(${samples.join(', ')})`;
}

export function isPhysicsSpring(value: TransitionValue): value is { type: 'spring' } & PhysicsSpring {
  return 'stiffness' in value;
}

export function timeSpringSettleMs(spring: TimeSpring): number {
  const sample = timeSpring(spring);
  for (let t = 0; t <= 3000; t += 10) {
    const [x, v] = sample(t / 1000, 1);
    if (Math.abs(1 - x) <= 0.001 && Math.abs(v) <= 0.01) return t;
  }
  return 3000;
}

export function timeSpringEasing(spring: TimeSpring): string {
  const sample = timeSpring(spring);
  const settle = timeSpringSettleMs(spring);
  const count = 60;
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i === 0) values.push(0);
    else if (i === count - 1) values.push(1);
    else values.push(Number(sample(((i / (count - 1)) * settle) / 1000, 1)[0].toFixed(4)));
  }
  return `linear(${values.join(', ')})`;
}

export function resolveTransition(value: TransitionValue): { easing: string; durationMs: number } {
  if (value.type === 'easing') {
    return { easing: `cubic-bezier(${value.ease.join(', ')})`, durationMs: value.duration };
  }
  if (isPhysicsSpring(value)) {
    return { easing: generateSpringEasing(value), durationMs: springDurationMs(value) };
  }
  return { easing: timeSpringEasing(value), durationMs: timeSpringSettleMs(value) };
}

export function sampleTransition(value: TransitionValue, points = 64): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  const last = Math.max(1, points - 1);
  if (value.type === 'easing') {
    const [x1, y1, x2, y2] = value.ease;
    for (let i = 0; i < points; i += 1) {
      const t = i / last;
      const u = 1 - t;
      const x = 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t;
      const y = 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t;
      result.push([x, y]);
    }
    return result;
  }
  if (isPhysicsSpring(value)) {
    for (let i = 0; i < points; i += 1) {
      const x = i / last;
      result.push([x, physicsSpringAt(value, x)]);
    }
    return result;
  }
  const sample = timeSpring(value);
  const settle = timeSpringSettleMs(value);
  for (let i = 0; i < points; i += 1) {
    const x = i / last;
    result.push([x, sample((x * settle) / 1000, 1)[0]]);
  }
  return result;
}

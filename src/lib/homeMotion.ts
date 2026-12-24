export const BIO_REVEAL_DURATION = 560;
export const BIO_MASK_FADE = 28;

export const HEIGHT_DELAY_MS = 72;

const STEP_MS = 60;
const SPAN_MS = 240;
const OUT_FADE_MS = 200;
const IN_FADE_MS = 220;
const HANDOFF = 0.72;
const CUSHION_STIFFNESS = 115;
const CUSHION_DAMPING = 21.5;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const easeOutCubic = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3;

export const easeInOutCubic = (t: number) => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
};

function overdampedSpring(bounce: number, frequency: number) {
  const ratio = 1 - bounce;
  const spread = Math.sqrt(ratio ** 2 - 1);
  const slow = frequency * (ratio - spread);
  const fast = frequency * (ratio + spread);
  const response = (t: number) => 1 - (fast * Math.exp(-slow * t) - slow * Math.exp(-fast * t)) / (fast - slow);
  const end = response(1);
  return (t: number) => response(clamp(t, 0, 1)) / end;
}

export const bioExpandProgress = overdampedSpring(-0.4, 12);
const collapseSpring = overdampedSpring(-0.25, 11);

export const bioMaskFade = (t: number) => Math.sin(Math.PI * clamp(t, 0, 1)) * BIO_MASK_FADE;

const smoothstep = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

const step = (count: number) => (count > 1 ? Math.min(STEP_MS, SPAN_MS / (count - 1)) : 0);
const handoff = (outCount: number) => (outCount - 1) * step(outCount) + OUT_FADE_MS * HANDOFF;

export function bioLineEnvelope(ms: number, index: number, count: number, role: 'out' | 'in', outCount = count): number {
  if (role === 'out') return smoothstep((ms - index * step(count)) / OUT_FADE_MS);
  return smoothstep((ms - handoff(outCount) - index * step(count)) / IN_FADE_MS);
}

export const bioRevealEnd = (outCount: number, inCount: number) =>
  Math.max(BIO_REVEAL_DURATION, handoff(outCount) + (inCount - 1) * step(inCount) + IN_FADE_MS);

export const bioCollapseProgress = (ms: number, outCount: number, inCount: number) =>
  collapseSpring(clamp((ms - HEIGHT_DELAY_MS) / (bioRevealEnd(outCount, inCount) - HEIGHT_DELAY_MS), 0, 1) ** 2.2);

export const bioLineAlpha = (from: number, target: 0 | 1, envelope: number) => from + (target - from) * envelope;

export function bioLineIndexes(tops: Array<number | null>, tolerance = 3): number[] {
  const lead = tops.find((top) => top !== null) ?? 0;
  let line = 0;
  let last = lead;
  return tops.map((top) => {
    if (top !== null && Math.abs(top - last) > tolerance) {
      line += 1;
      last = top;
    }
    return line;
  });
}

export type RowBox = { top: number; height: number };

export function focalRowIndex(rows: RowBox[], handoffY: number, current = -1, hysteresis = 0): number {
  const at = (line: number) => {
    const index = rows.findIndex((row) => row.top + row.height / 2 > line);
    return index < 0 ? rows.length - 1 : index;
  };
  if (current < 0 || current >= rows.length) return at(handoffY);
  const ahead = at(handoffY - hysteresis);
  if (ahead > current) return ahead;
  const behind = at(handoffY + hysteresis);
  return behind < current ? behind : current;
}

export type CushionState = { y: number; v: number };

export function stepCushionSpring(state: CushionState, elapsedMs: number): CushionState & { settled: boolean } {
  const dt = clamp(elapsedMs / 1000, 0.001, 0.032);
  const v = state.v + (-CUSHION_STIFFNESS * state.y - CUSHION_DAMPING * state.v) * dt;
  const y = state.y + v * dt;
  return Math.abs(y) < 0.08 && Math.abs(v) < 0.5 ? { y: 0, v: 0, settled: true } : { y, v, settled: false };
}

export function smoothScrollVelocity(previous: number, deltaY: number, elapsedMs: number): number {
  const elapsed = Math.max(1, elapsedMs);
  const instant = (deltaY / Math.min(elapsed, 50)) * 1000;
  return elapsed > 140 ? instant : previous * 0.35 + instant * 0.65;
}

export function kickCushionSpring(
  state: CushionState,
  direction: 'down' | 'up',
  velocity: number,
  released = 0,
): CushionState {
  const speed = clamp(Math.abs(velocity), 120, 2600);
  return direction === 'down'
    ? { y: state.y, v: state.v - clamp(speed * 0.12, 40, 220) }
    : { y: state.y - clamp(released, 0, 14), v: state.v - clamp(speed * 0.1, 35, 170) };
}

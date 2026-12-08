import defaults from './skeletonTuning.json';

export type SkeletonTuning = typeof defaults;
export const SKELETON_DEFAULTS: SkeletonTuning = defaults;

export function skeletonVariables(values: SkeletonTuning): Record<string, string> {
  return {
    '--skeleton-angle': `${values.angle}deg`,
    '--skeleton-frequency': String(values.frequency),
    '--skeleton-cycle': `${values.cycle}ms`,
    '--skeleton-gap': `${values.gap}cqmax`,
    '--skeleton-band': `${values.band}cqmax`,
    '--skeleton-sweep-opacity': String(values.sweepOpacity / 100),
    '--skeleton-ground-opacity': String(values.groundOpacity / 100),
  };
}

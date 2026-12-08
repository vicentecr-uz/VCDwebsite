import defaults from './skeletonTuning.json';

export type SkeletonTuning = typeof defaults;
export const SKELETON_DEFAULTS: SkeletonTuning = defaults;

export function grainTile({ size, octaves, chroma }: Pick<SkeletonTuning, 'size' | 'octaves' | 'chroma'>, tile = 256): string {
  const frequency = (0.8 / size).toFixed(3);
  const saturation = (chroma / 100).toFixed(3);
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${tile}' height='${tile}'>`
    + `<filter id='g' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB'>`
    + `<feTurbulence type='fractalNoise' baseFrequency='${frequency}' numOctaves='${Math.round(octaves)}' seed='7' stitchTiles='stitch'/>`
    + `<feColorMatrix type='saturate' values='${saturation}'/>`
    + `<feColorMatrix type='matrix' values='2 0 0 0 -0.5 0 2 0 0 -0.5 0 0 2 0 -0.5 0 0 0 0 1'/>`
    + `</filter><rect width='100%' height='100%' filter='url(#g)'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export function skeletonVariables(values: SkeletonTuning): Record<string, string> {
  return {
    '--skeleton-angle': `${values.angle}deg`,
    '--skeleton-frequency': String(values.frequency),
    '--skeleton-cycle': `${values.cycle}ms`,
    '--skeleton-gap': `${values.gap}cqmax`,
    '--skeleton-grain-display': values.grain ? 'block' : 'none',
    '--skeleton-grain-tile': grainTile(values),
    '--skeleton-grain-amount': String(values.amount / 100),
    '--skeleton-grain-blend': values.overlay ? 'overlay' : 'soft-light',
    '--skeleton-grain-step': `${Math.round(8000 / values.fps)}ms`,
    '--skeleton-grain-play': values.animate ? 'running' : 'paused',
  };
}

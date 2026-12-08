import defaults from './skeletonTuning.json';

export type SkeletonTuning = typeof defaults;
export const SKELETON_DEFAULTS: SkeletonTuning = defaults;

export const GRAIN_TILE = 512;

const blurWrap = (field: Float32Array, size: number, sigma: number) => {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const taps = radius * 2 + 1;
  const weights = new Float32Array(taps);
  for (let i = 0; i < taps; i++) weights[i] = Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < taps; i++) weights[i] /= total;
  const wrap = new Int32Array(size + taps - 1);
  for (let i = 0; i < wrap.length; i++) wrap[i] = (i - radius + size) % size;
  const across = new Float32Array(field.length);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = 0; k < taps; k++) sum += field[row + wrap[x + k]] * weights[k];
      across[row + x] = sum;
    }
  }
  const out = new Float32Array(field.length);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = 0; k < taps; k++) sum += across[wrap[y + k] * size + x] * weights[k];
      out[y * size + x] = sum;
    }
  }
  return out;
};

const normalise = (field: Float32Array) => {
  let mean = 0;
  for (const value of field) mean += value;
  mean /= field.length;
  let variance = 0;
  for (const value of field) variance += (value - mean) ** 2;
  const deviation = Math.sqrt(variance / field.length) || 1;
  for (let i = 0; i < field.length; i++) field[i] = (field[i] - mean) / deviation;
  return field;
};

export function grainField({ clumping, chroma }: Pick<SkeletonTuning, 'clumping' | 'chroma'>, size = GRAIN_TILE, seed = 0x9e3779b9): Uint8ClampedArray {
  let state = seed >>> 0 || 1;
  const noise = () => {
    const field = new Float32Array(size * size);
    for (let i = 0; i < field.length; i += 2) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5; state >>>= 0;
      field[i] = (state & 0xffff) / 65536 - 0.5;
      field[i + 1] = (state >>> 16) / 65536 - 0.5;
    }
    return field;
  };
  const sigma = 0.6 + 0.4 * (clumping / 100);
  const luminance = normalise(blurWrap(noise(), size, sigma));
  const [red, green, blue] = [0, 1, 2].map(() => normalise(blurWrap(noise(), size, sigma * 1.3)));
  const k = Math.min(chroma / 30, 1 / 0.32);
  const [wr, wg, wb] = [0.28 * k, 0.25 * k, 0.32 * k];
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let i = 0, p = 0; i < luminance.length; i++, p += 4) {
    const l = luminance[i];
    pixels[p] = 128 + 42 * ((1 - wr) * l + wr * red[i]);
    pixels[p + 1] = 128 + 42 * ((1 - wg) * l + wg * green[i]);
    pixels[p + 2] = 128 + 42 * ((1 - wb) * l + wb * blue[i]);
    pixels[p + 3] = 255;
  }
  return pixels;
}

let grainWorker: Worker | undefined;

export async function grainTileUrl(values: Pick<SkeletonTuning, 'clumping' | 'chroma'>): Promise<string> {
  grainWorker ??= new Worker(new URL('../scripts/grainWorker.ts', import.meta.url), { type: 'module' });
  const pixels = await new Promise<Uint8ClampedArray>((resolve) => {
    grainWorker!.addEventListener('message', (event: MessageEvent<Uint8ClampedArray>) => resolve(event.data), { once: true });
    grainWorker!.postMessage({ clumping: values.clumping, chroma: values.chroma });
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GRAIN_TILE;
  canvas.getContext('2d')!.putImageData(new ImageData(pixels as ImageDataArray, GRAIN_TILE, GRAIN_TILE), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  return blob ? `url("${URL.createObjectURL(blob)}")` : 'none';
}

export function skeletonVariables(values: SkeletonTuning): Record<string, string> {
  return {
    '--skeleton-angle': `${values.angle}deg`,
    '--skeleton-frequency': String(values.frequency),
    '--skeleton-cycle': `${values.cycle}ms`,
    '--skeleton-gap': `${values.gap}cqmax`,
    '--skeleton-grain-display': values.grain ? 'block' : 'none',
    '--skeleton-grain-amount': String(values.amount / 100),
    '--skeleton-grain-dark': String(values.dark / 100),
    '--skeleton-grain-size': `${Math.round(GRAIN_TILE * values.size)}px`,
    '--skeleton-grain-blend': values.overlay ? 'overlay' : 'soft-light',
    '--skeleton-grain-step': `${Math.round(8000 / values.fps)}ms`,
    '--skeleton-grain-play': values.animate ? 'running' : 'paused',
  };
}

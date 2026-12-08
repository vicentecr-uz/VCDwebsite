import { grainField, type SkeletonTuning } from '../lib/skeletonTuning';

self.onmessage = (event: MessageEvent<Pick<SkeletonTuning, 'clumping' | 'chroma'>>) => {
  const pixels = grainField(event.data);
  (self as unknown as Worker).postMessage(pixels, [pixels.buffer]);
};

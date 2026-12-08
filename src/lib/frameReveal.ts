export const REVEAL_GRACE_MS = 3000;
export const FRAME_FADE_MS = 500;
export const THUMB_BYTES_ESTIMATE = 8000;
export const MIN_THROUGHPUT_SAMPLES = 3;
export const MIN_THROUGHPUT_BYTES = 16000;

export type FrameRevealTuning = { grace: number; fade: number; stall: number };
export const FRAME_REVEAL_DEFAULTS: FrameRevealTuning = { grace: REVEAL_GRACE_MS, fade: FRAME_FADE_MS, stall: 0 };
export const FRAME_REVEAL_TUNING_KEY = 'vcd:frame-reveal-tuning';

export function frameRevealTuning(): FrameRevealTuning {
  if (!import.meta.env?.DEV) return FRAME_REVEAL_DEFAULTS;
  try {
    return { ...FRAME_REVEAL_DEFAULTS, ...JSON.parse(localStorage.getItem(FRAME_REVEAL_TUNING_KEY) ?? '{}') };
  } catch {
    return FRAME_REVEAL_DEFAULTS;
  }
}

export type ResourceSample = { transferSize: number; requestStart: number; responseStart: number; responseEnd: number };

export function liftEarly(samples: ResourceSample[], pendingBytes: number, msLeft: number): boolean {
  const network = samples.filter((sample) => sample.transferSize > 0 && sample.responseEnd >= sample.responseStart);
  if (network.length < MIN_THROUGHPUT_SAMPLES) return false;
  const bytes = network.reduce((sum, sample) => sum + sample.transferSize, 0);
  if (bytes < MIN_THROUGHPUT_BYTES) return false;
  const spans = network.map((sample) => [sample.responseStart, sample.responseEnd]).sort((a, b) => a[0] - b[0]);
  let busy = 0;
  let end = -Infinity;
  for (const [from, to] of spans) {
    busy += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  if (busy <= 0) return false;
  const waits = network.map((sample) => Math.max(0, sample.responseStart - sample.requestStart)).sort((a, b) => a - b);
  const roundTrip = waits[Math.floor(waits.length / 2)];
  return roundTrip + pendingBytes / (bytes / busy) > msLeft;
}

export function navigationSamples(since: number): ResourceSample[] {
  const entries = (performance.getEntriesByType?.('resource') ?? []) as PerformanceResourceTiming[];
  return entries.filter((entry) => entry.startTime >= since && entry.responseStart > 0 && new URL(entry.name, location.href).origin === location.origin);
}

const arrivals = new WeakMap<HTMLImageElement, Promise<void>>();
const arrived = new WeakSet<HTMLImageElement>();

export function frameArrival(img: HTMLImageElement): Promise<void> {
  let arrival = arrivals.get(img);
  if (arrival) return arrival;
  arrival = new Promise<void>((resolve) => {
    if (img.complete) { resolve(); return; }
    const done = () => {
      img.removeEventListener('load', done);
      img.removeEventListener('error', done);
      resolve();
    };
    img.addEventListener('load', done);
    img.addEventListener('error', done);
  })
    .then(() => (typeof img.decode === 'function' && img.naturalWidth > 0 ? img.decode() : undefined))
    .catch(() => undefined)
    .then(() => {
      const { stall } = frameRevealTuning();
      return stall > 0 ? new Promise<void>((resolve) => setTimeout(resolve, stall)) : undefined;
    })
    .then(() => { arrived.add(img); });
  arrivals.set(img, arrival);
  return arrival;
}

export const frameArrived = (img: HTMLImageElement) => arrived.has(img);

export function holdFrame(img: HTMLImageElement, spinnerMarkup: string): void {
  const framed = img.closest<HTMLElement>('.project-crop-clip, .project-image-grid__frame');
  const container = framed ?? img.parentElement;
  if (!container || frameArrived(img) || img.hasAttribute('data-frame-pending')) return;
  if (img.complete && img.naturalWidth > 0 && !frameRevealTuning().stall) return;
  const spinner = document.createElement('span');
  spinner.className = 'frame-loading page-loading-indicator';
  spinner.setAttribute('role', 'status');
  spinner.setAttribute('aria-label', 'Loading image');
  spinner.innerHTML = spinnerMarkup;
  img.setAttribute('data-frame-pending', '');
  container.append(spinner);
  const box = (framed ?? img).getBoundingClientRect();
  if (framed && !['', 'static'].includes(getComputedStyle(framed).position)) {
    spinner.style.inset = '0';
  } else {
    const origin = spinner.getBoundingClientRect();
    Object.assign(spinner.style, { left: `${box.left - origin.left}px`, top: `${box.top - origin.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  }
  const size = `${Math.round(Math.min(48, Math.max(12, Math.min(box.width, box.height) * 0.4)))}px`;
  spinner.querySelector('svg')?.setAttribute('style', `width:${size};height:${size}`);
  void frameArrival(img).then(() => {
    const { fade } = frameRevealTuning();
    img.style.setProperty('--frame-reveal-fade', `${fade}ms`);
    spinner.style.setProperty('--frame-reveal-fade', `${fade}ms`);
    requestAnimationFrame(() => {
      img.setAttribute('data-frame-pending', 'arrived');
      spinner.setAttribute('data-leaving', '');
      setTimeout(() => {
        spinner.remove();
        img.removeAttribute('data-frame-pending');
        img.style.removeProperty('--frame-reveal-fade');
      }, fade);
    });
  });
}

export function stripLeadImages(root: ParentNode): HTMLImageElement[] {
  const slides = [...root.querySelectorAll<HTMLElement>('[data-stage-slide]')];
  return [...root.querySelectorAll<HTMLElement>('[data-home-list]')]
    .filter((list) => !list.hidden && list.dataset.homeListDisplay !== 'list')
    .flatMap((list) => {
      const members = slides.filter((slide) => list.querySelector(`[data-site-row="${CSS.escape(slide.dataset.stageSlide ?? '')}"]`));
      return [...new Set([members[0], members[1], members.at(-1)])].filter((slide): slide is HTMLElement => Boolean(slide));
    })
    .flatMap((slide) => [...slide.querySelectorAll<HTMLImageElement>('img')]);
}

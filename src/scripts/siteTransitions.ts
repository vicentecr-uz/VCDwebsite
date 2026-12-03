import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { sitePageKind } from '../lib/persistentPageSwap';
import { homeStageRatioVars } from '../lib/homeStageRatio.mjs';
import { readImageAppearance } from '../lib/imageAppearance.mjs';
import { playRailLines } from './railLines';
import { loadedPreviews } from '../lib/imagePreviewUpgrade';

const READY_LIMIT_MS = 400;
const PRELOAD_IMAGE_LIMIT = 8;

const WARM_TTL_MS = 60_000;

// Safari and every iOS browser: CSS drops the snapshot blur there (site-transitions.css).
if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-webkit', /AppleWebKit/.test(navigator.userAgent) && !/Chrome\//.test(navigator.userAgent));

const named = new Set<HTMLElement>();
let preloads: HTMLImageElement[] = [];
let active: object | undefined;
let cancelRailLines: (() => void) | undefined;
// The new rail snapshot is live, so the lines play inside the transition, timed from the swap to land as the title settles.
const RAIL_LINES_AFTER_MS = 200;

const find = (doc: Document, selector: string) =>
  [...doc.querySelectorAll<HTMLElement>(selector)].find((element) => doc !== document || element.getClientRects().length > 0);

const shown = (element: HTMLElement | null | undefined) =>
  element && (element.ownerDocument !== document || element.getClientRects().length > 0) ? element : undefined;

// Only the incoming media is neutralised: neutralising the visible outgoing element squares its corners before capture.
const assign = (element: HTMLElement | undefined, name: string, neutral = true) => {
  if (!element) return;
  element.style.setProperty('view-transition-name', name);
  if (name === 'site-media' && neutral) element.setAttribute('data-site-media-neutral', '');
  named.add(element);
};

const release = () => {
  for (const element of named) {
    element.style.removeProperty('view-transition-name');
    element.style.removeProperty('view-transition-class');
    if (element.hasAttribute('data-site-media-neutral')) {
      // The morph already drew the corners and outline; the live element must not replay them.
      element.setAttribute('data-site-media-settling', '');
      requestAnimationFrame(() => requestAnimationFrame(() => element.removeAttribute('data-site-media-settling')));
    }
    element.removeAttribute('data-site-media-neutral');
    if (!element.getAttribute('style')) element.removeAttribute('style');
  }
  named.clear();
};

const slug = (url: URL) => decodeURIComponent(url.pathname.replace(/^\/|\/$/g, ''));

const row = (doc: Document, project: string) =>
  [...doc.querySelectorAll<HTMLElement>('[data-site-row]')].find((item) => item.dataset.siteRow === project);

const slide = (doc: Document, project: string) =>
  [...doc.querySelectorAll<HTMLElement>('[data-site-stage] [data-stage-slide]')].find((item) => item.dataset.stageSlide === project);

const lead = (doc: Document) =>
  doc.querySelector<HTMLElement>('[data-site-content] :is(.project-block, .project-image, .project-image-grid, .project-image-carousel)');

const hero = (doc: Document) => {
  const block = lead(doc);
  return block?.matches('.project-image') ? block : block?.querySelector<HTMLElement>('.project-image, .project-crop-clip, [data-carousel-index="0"] .project-image-grid__frame');
};

const mediaLook = (element: HTMLElement | undefined) => {
  const owner = element?.matches('[data-site-stage]')
    ? element.querySelector<HTMLElement>('[data-stage-slide][data-active] > .home-stage__media')
    : element?.closest<HTMLElement>('[data-image-outline], [data-image-rounded]');
  const video = !!element && (element.matches('video') || !!element.querySelector('video'));
  const look = readImageAppearance(owner ?? undefined) ?? { outline: video, rounded: false };
  return [look.rounded && 'rounded', look.outline && 'outline'].filter(Boolean).join(' ') || 'plain';
};

const inViewport = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
};

const srcOf = (image: HTMLImageElement) => new URL(image.getAttribute('src') ?? '', document.baseURI).href;

function leadImages(doc: Document, kind: string, project: string) {
  const images = (kind === 'home'
    ? slide(doc, project) ?? doc.querySelector('[data-site-stage] [data-stage-slide][data-active]')
    : lead(doc))?.querySelectorAll<HTMLImageElement>('img') ?? [];
  return [...images].slice(0, PRELOAD_IMAGE_LIMIT);
}

const warmedAt = new Map<string, number>();
const warmImages = new Map<string, { image: HTMLImageElement; decoded: Promise<unknown> }>();

const hasLink = (rel: string, href: string) =>
  [...document.querySelectorAll<HTMLLinkElement>(`link[rel~="${rel}"]`)].some((link) => link.href === href);

// Fetches the destination once per 60 s so Astro's navigation hits the HTTP cache, then starts its lead images, modules and styles.
export async function warmDestination(url: string) {
  const target = new URL(url, document.baseURI);
  target.hash = '';
  if (target.origin !== new URL(document.baseURI).origin || target.pathname === new URL(document.baseURI).pathname) return;
  const key = target.href;
  if (Date.now() - (warmedAt.get(key) ?? -Infinity) < WARM_TTL_MS) return;
  warmedAt.set(key, Date.now());
  try {
    const response = await fetch(key, { priority: 'low' } as RequestInit);
    if (!response.ok) return;
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const kind = sitePageKind(doc) ?? '';
    for (const image of leadImages(doc, kind, kind === 'home' ? '' : slug(target))) {
      const src = new URL(image.getAttribute('src') ?? '', key).href;
      if (warmImages.has(src)) continue;
      const preload = new Image();
      preload.decoding = 'async';
      preload.sizes = image.sizes;
      if (image.srcset) preload.srcset = image.srcset;
      preload.src = src;
      warmImages.set(src, { image: preload, decoded: preload.decode().catch(() => undefined) });
    }
    for (const script of doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
      const href = new URL(script.getAttribute('src') ?? '', key).href;
      if (hasLink('modulepreload', href)) continue;
      const link = document.createElement('link');
      link.rel = 'modulepreload';
      link.href = href;
      document.head.append(link);
    }
    for (const sheet of doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')) {
      const href = new URL(sheet.getAttribute('href') ?? '', key).href;
      if (hasLink('stylesheet', href) || hasLink('preload', href)) continue;
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'style';
      link.href = href;
      document.head.append(link);
    }
  } catch {
    warmedAt.delete(key);
  }
}

export function warmLink(event: Event) {
  const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
  if (!anchor || anchor.target || anchor.hasAttribute('download') || anchor.hasAttribute('data-astro-reload')) return;
  void warmDestination(anchor.href);
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerenter', warmLink, true);
  document.addEventListener('focus', warmLink, true);
}

// A preview this session already loaded is in the memory cache: show it now instead of the LQIP and its upgrade.
const useLoadedPreviews = (doc: Document) => {
  for (const image of doc.querySelectorAll<HTMLImageElement>('img[data-image-preview]')) {
    const preview = new URL(image.dataset.imagePreview!, document.baseURI).href;
    if (!loadedPreviews.has(preview)) continue;
    image.src = preview;
    image.removeAttribute('data-image-preview');
  }
};

function destinationReady(doc: Document, kind: string, project: string) {
  useLoadedPreviews(doc);
  const shell = doc.querySelector('[data-page-shell]');
  const waits: Promise<unknown>[] = [];
  if (shell && document.fonts?.load) {
    const tokens = getComputedStyle(document.documentElement);
    const text = (selector: string) => [...shell.querySelectorAll(selector)].map((node) => node.textContent).join('');
    for (const [font, sample] of [
      [`1em ${tokens.getPropertyValue('--font-sans')}`, shell.textContent ?? ''],
      [`italic 1em ${tokens.getPropertyValue('--font-sans')}`, text('em, i')],
      [`1em ${tokens.getPropertyValue('--font-mono')}`, text('code, pre, kbd')],
    ]) {
      if (sample.trim()) waits.push(document.fonts.load(font, sample));
    }
  }
  preloads = leadImages(doc, kind, project).map((image) => {
    image.loading = 'eager';
    const warmed = warmImages.get(srcOf(image));
    if (warmed) {
      waits.push(warmed.decoded);
      return warmed.image;
    }
    const preload = document.importNode(image);
    waits.push(preload.decode());
    return preload;
  });
  return Promise.race([
    Promise.allSettled(waits),
    new Promise((resolve) => setTimeout(resolve, READY_LIMIT_MS)),
  ]);
}

export const siteMotionEnabled = () => window.matchMedia('(min-width: 56em)').matches
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export async function prepareSiteTransition(event: TransitionBeforePreparationEvent) {
  const token = {};
  active = token;
  cancelRailLines?.();
  cancelRailLines = undefined;
  const root = document.documentElement;
  const from = sitePageKind(document);
  const to = sitePageKind(event.newDocument);
  const project = slug(to === 'home' ? event.from : event.to);
  const showing = to === 'home' ? slide(event.newDocument, project) : undefined;
  if (showing) {
    for (const item of event.newDocument.querySelectorAll('[data-site-stage] [data-stage-slide]')) item.toggleAttribute('data-active', item === showing);
    const columns = event.newDocument.querySelector<HTMLElement>('.home-columns');
    try {
      if (columns) homeStageRatioVars(JSON.parse(showing.dataset.stageRatio ?? '')).forEach(([name, value]) => columns.style.setProperty(name, value));
    } catch { /* missing or malformed ratio keeps the server-rendered one */ }
  }
  await destinationReady(event.newDocument, to ?? '', project);
  const finish = () => {
    if (active !== token) return;
    active = undefined;
    preloads = [];
    release();
    root.removeAttribute('data-site-transition');
    root.removeAttribute('data-site-direction');
    root.removeAttribute('data-site-transition-home');
    root.removeAttribute('data-site-masthead-enter');
    root.removeAttribute('data-site-media-from');
    root.removeAttribute('data-site-media-to');
    root.style.removeProperty('--site-media-outline');
    for (const name of ['old-w', 'old-h', 'new-w', 'new-h']) root.style.removeProperty(`--site-masthead-${name}`);
    if (!root.getAttribute('style')) root.removeAttribute('style');
    document.dispatchEvent(new Event('site:transition-end'));
  };
  if (active !== token || event.signal.aborted) return { arrive() {}, finish };

  const choreography = !siteMotionEnabled() ? 'fade' : from === 'writeup' || to === 'writeup' ? 'quiet' : 'pinned';
  const back = to === 'home' || (from !== 'home' && event.direction === 'back');
  const home = from === 'home' ? 'old' : to === 'home' ? 'new' : undefined;
  const restoredScroll = event.navigationType === 'traverse' && Number(history.state?.scrollY) > 0;
  const looks: { from?: string; to?: string } = {};
  let outline = '';
  let enter = false;
  const sizes: Array<[string, string]> = [];
  const sizeVars = (element: HTMLElement | undefined, side: 'old' | 'new') => {
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    sizes.push([`--site-masthead-${side}-w`, `${width}px`], [`--site-masthead-${side}-h`, `${height}px`]);
    flag();
  };
  const flag = () => {
    for (const [name, value] of sizes) root.style.setProperty(name, value);
    if (outline) root.style.setProperty('--site-media-outline', outline);
    for (const [side, value] of Object.entries(looks)) root.dataset[side === 'from' ? 'siteMediaFrom' : 'siteMediaTo'] = value;
    root.dataset.siteTransition = choreography;
    if (back) root.dataset.siteDirection = 'back';
    else root.removeAttribute('data-site-direction');
    if (home) root.dataset.siteTransitionHome = home;
    else root.removeAttribute('data-site-transition-home');
    if (enter) root.dataset.siteMastheadEnter = '';
    else root.removeAttribute('data-site-masthead-enter');
  };

  let lenient = false;
  const morph = choreography === 'pinned' && from !== to;
  const groups: Array<[string, (doc: Document) => HTMLElement | undefined]> = [];
  if (choreography === 'quiet') groups.push(['site-masthead', (doc) => find(doc, '[data-site-masthead]') ?? find(doc, '[data-site-title]')]);
  if (choreography === 'pinned') {
    groups.push(['site-masthead', (doc) => find(doc, '[data-site-masthead]')], ['site-rail', (doc) => find(doc, '[data-site-rail-body]')]);
  }
  if (morph) {
    groups.push(['site-title', (doc) => sitePageKind(doc) === 'home'
      ? shown(row(doc, project)?.querySelector<HTMLElement>('[data-site-row-title]'))
      : find(doc, '[data-site-title]')]);
  }
  if (morph && !restoredScroll) {
    groups.push(['site-media', (doc) => {
      if (sitePageKind(doc) === 'home') {
        return row(doc, project) && slide(doc, project)?.matches('[data-active][data-stage-kind="cover"]') ? find(doc, '[data-site-stage]') : undefined;
      }
      const image = shown(hero(doc));
      return image && (doc !== document || lenient || inViewport(image)) ? image : undefined;
    }]);
  }

  release();
  flag();
  const sent = groups.filter(([name, locate]) => {
    const element = locate(document);
    const next = locate(event.newDocument);
    if (!element || !next) return false;
    if (choreography === 'quiet' && !inViewport(element)) {
      enter = true;
      assign(next, name);
      return true;
    }
    assign(element, name, false);
    if (name === 'site-masthead') sizeVars(element, 'old');
    if (name === 'site-media') {
      looks.from = mediaLook(element);
      looks.to = mediaLook(locate(event.newDocument));
      outline = getComputedStyle(document.querySelector('.site-shell') ?? root).getPropertyValue('--site-image-outline').trim();
    }
    return true;
  });
  flag();

  return {
    arrive() {
      if (active !== token) return;
      release();
      flag();
      if (choreography === 'pinned' && from === 'home' && to === 'case-study' && !back) {
        cancelRailLines?.();
        cancelRailLines = playRailLines(RAIL_LINES_AFTER_MS);
      }
      for (const [name, locate] of sent) {
        const element = locate(document);
        lenient ||= !element;
        assign(element, name);
        if (name === 'site-masthead') sizeVars(element, 'new');
      }
    },
    finish,
  };
}

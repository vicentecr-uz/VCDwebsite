import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { sitePageKind } from '../lib/persistentPageSwap';

const READY_LIMIT_MS = 400;
const HOLD_LIMIT_MS = 240;
const PRELOAD_IMAGE_LIMIT = 8;

const named = new Set<HTMLElement>();
let preloads: HTMLImageElement[] = [];
let active: object | undefined;

const find = (doc: Document, selector: string) =>
  [...doc.querySelectorAll<HTMLElement>(selector)].find((element) => doc !== document || element.getClientRects().length > 0);

const shown = (element: HTMLElement | null | undefined) =>
  element && (element.ownerDocument !== document || element.getClientRects().length > 0) ? element : undefined;

const assign = (element: HTMLElement | undefined, name: string) => {
  if (!element) return;
  element.style.setProperty('view-transition-name', name);
  named.add(element);
};

const release = () => {
  for (const element of named) {
    element.style.removeProperty('view-transition-name');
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
  return block?.matches('.project-image') ? block : block?.querySelector<HTMLElement>('.project-image, .project-crop-clip');
};

const inViewport = (element: HTMLElement) => {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
};

function destinationReady(doc: Document, kind: string, project: string) {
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
  const images = (kind === 'home'
    ? slide(doc, project) ?? doc.querySelector('[data-site-stage] [data-stage-slide][data-active]')
    : lead(doc))?.querySelectorAll<HTMLImageElement>('img') ?? [];
  preloads = [...images].slice(0, PRELOAD_IMAGE_LIMIT).map((image) => {
    image.loading = 'eager';
    const preload = document.importNode(image);
    waits.push(preload.decode());
    return preload;
  });
  return Promise.race([
    Promise.allSettled(waits),
    new Promise((resolve) => setTimeout(resolve, READY_LIMIT_MS)),
  ]);
}

export async function prepareSiteTransition(event: TransitionBeforePreparationEvent) {
  const token = {};
  active = token;
  const root = document.documentElement;
  const from = sitePageKind(document);
  const to = sitePageKind(event.newDocument);
  const project = slug(to === 'home' ? event.from : event.to);
  const showing = to === 'home' ? slide(event.newDocument, project) : undefined;
  if (showing) {
    for (const item of event.newDocument.querySelectorAll('[data-site-stage] [data-stage-slide]')) item.toggleAttribute('data-active', item === showing);
  }
  await destinationReady(event.newDocument, to ?? '', project);
  let holdTimer = 0;
  const settle = () => {
    if (active !== token) return;
    window.clearTimeout(holdTimer);
    root.removeAttribute('data-site-transition-hold');
  };
  const finish = () => {
    if (active !== token) return;
    settle();
    active = undefined;
    preloads = [];
    release();
    root.removeAttribute('data-site-transition');
    root.removeAttribute('data-site-direction');
    root.removeAttribute('data-site-transition-home');
  };
  if (active !== token || event.signal.aborted) return { arrive() {}, settle, finish };

  const motion = window.matchMedia('(min-width: 56em)').matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const choreography = !motion ? 'fade' : from === 'writeup' || to === 'writeup' ? 'quiet' : 'pinned';
  const back = to === 'home' || (from !== 'home' && event.direction === 'back');
  const home = from === 'home' ? 'old' : to === 'home' ? 'new' : undefined;
  const restoredScroll = event.navigationType === 'traverse' && Number(history.state?.scrollY) > 0;
  const flag = () => {
    root.dataset.siteTransition = choreography;
    root.dataset.siteTransitionHold = '';
    if (back) root.dataset.siteDirection = 'back';
    else root.removeAttribute('data-site-direction');
    if (home) root.dataset.siteTransitionHome = home;
    else root.removeAttribute('data-site-transition-home');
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
    if (!element || !locate(event.newDocument)) return false;
    assign(element, name);
    return true;
  });

  return {
    arrive() {
      if (active !== token) return;
      release();
      flag();
      holdTimer = window.setTimeout(settle, HOLD_LIMIT_MS);
      for (const [name, locate] of sent) {
        const element = locate(document);
        lenient ||= !element;
        assign(element, name);
      }
    },
    settle,
    finish,
  };
}

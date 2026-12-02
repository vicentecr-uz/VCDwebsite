import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';
import { sitePageKind } from '../lib/persistentPageSwap';

const READY_LIMIT_MS = 400;
const HOLD_LIMIT_MS = 240;
const PRELOAD_IMAGE_LIMIT = 8;

const named = new Set<HTMLElement>();
let preloads: HTMLImageElement[] = [];
let active: object | undefined;

const rendered = (selector: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((element) => element.getClientRects().length > 0);

const assign = (element: HTMLElement | null | undefined, name: string) => {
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
  };
  if (active !== token || event.signal.aborted) return { arrive() {}, settle, finish };

  const motion = window.matchMedia('(min-width: 56em)').matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const choreography = !motion ? 'fade' : from === 'writeup' || to === 'writeup' ? 'quiet' : 'pinned';
  const back = to === 'home' || (from !== 'home' && event.direction === 'back');
  const restoredScroll = event.navigationType === 'traverse' && Number(history.state?.scrollY) > 0;
  const flag = () => {
    root.dataset.siteTransition = choreography;
    root.dataset.siteTransitionHold = '';
    if (back) root.dataset.siteDirection = 'back';
  };
  const frame = () => {
    assign(rendered('[data-site-masthead]') ?? (choreography === 'quiet' ? rendered('[data-site-title]') : undefined), 'site-masthead');
    assign(rendered('[data-site-rail-body]'), 'site-rail');
    if (choreography !== 'quiet') return;
    assign(rendered('[data-site-stage]'), 'site-stage');
    assign(rendered('[data-site-aside]'), 'site-aside');
    assign(rendered('[data-site-content]'), 'site-content');
  };
  const pair = choreography === 'pinned' && from !== to;
  const title = pair && Boolean(row(to === 'home' ? event.newDocument : document, project));
  const outgoingHero = hero(document);
  const media = title && !restoredScroll && (to === 'home'
    ? Boolean(outgoingHero && inViewport(outgoingHero) && slide(event.newDocument, project)?.dataset.stageKind === 'cover')
    : Boolean(hero(event.newDocument) && slide(document, project)?.matches('[data-active][data-stage-kind="cover"]')));

  release();
  flag();
  if (motion) {
    frame();
    if (title) assign(to === 'home' ? rendered('[data-site-title]') : row(document, project)?.querySelector<HTMLElement>('[data-site-row-title]'), 'site-title');
    if (media) assign(to === 'home' ? outgoingHero : rendered('[data-site-stage]'), 'site-media');
  }

  return {
    arrive() {
      if (active !== token) return;
      release();
      flag();
      holdTimer = window.setTimeout(settle, HOLD_LIMIT_MS);
      if (!motion) return;
      frame();
      if (title) assign(to === 'home' ? row(document, project)?.querySelector<HTMLElement>('[data-site-row-title]') : rendered('[data-site-title]'), 'site-title');
      const incomingHero = hero(document);
      if (media) assign(to === 'home' ? rendered('[data-site-stage]') : incomingHero && inViewport(incomingHero) ? incomingHero : undefined, 'site-media');
    },
    settle,
    finish,
  };
}

import { swapFunctions } from 'astro:transitions/client';
import type { TransitionBeforePreparationEvent, TransitionBeforeSwapEvent } from 'astro:transitions/client';
import { persistentPageParts, sitePageKind, supportsPersistentPage, swapPageContent } from '../lib/persistentPageSwap';
import { setIntroFoldOffsets } from '../lib/safeVh';
import { stripLeadImages } from '../lib/frameReveal';
import { prepareSiteTransition, siteMotionEnabled } from './siteTransitions';

type Hooks = {
  cover: () => Promise<void>;
  reveal: (skipVeil?: boolean) => void;
  cancel: (skipVeil?: boolean) => void;
  beforeSwap: () => void;
  holdFrames: () => void;
};

export function installPersistentNavigation(hooks: Hooks) {
  if (!document.querySelector('[name="astro-view-transitions-enabled"]')) return;
  let navigation: TransitionBeforePreparationEvent | undefined;
  let swapped = false;
  let skipVeil = false;
  let preserveTitleMotion = false;
  let siteTransition: Awaited<ReturnType<typeof prepareSiteTransition>> | undefined;
  let viewing: typeof siteTransition;
  let pendingReveal: (() => void) | undefined;
  const dropReveal = () => {
    if (pendingReveal) document.removeEventListener('site:transition-end', pendingReveal);
    pendingReveal = undefined;
  };
  const root = document.documentElement;
  const showsMasthead = (doc: Document) => {
    const masthead = doc.querySelector('[data-site-masthead]');
    const media = masthead?.closest('[data-site-masthead-media]')?.getAttribute('data-site-masthead-media');
    return Boolean(masthead) && (!media || window.matchMedia(media).matches);
  };
  const headerVisibleForTitleMotion = () => {
    const header = document.querySelector<HTMLElement>('.site-header');
    if (!header || header.classList.contains('is-scrolled-hidden')) return false;
    const rect = header.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    if (!(rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < viewportHeight)) return false;
    for (let element: HTMLElement | null = header; element; element = element.parentElement) {
      const style = document.defaultView?.getComputedStyle(element);
      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || parseFloat(style.opacity) === 0) return false;
      if (element === document.body) break;
    }
    return true;
  };
  const announceTitle = (title?: string, animateTitle = preserveTitleMotion) => {
    if (!document.querySelector('.site-header-slot')) return;
    const visible = document.querySelector('.header-trigger__wordmark[aria-hidden="false"]');
    document.dispatchEvent(new CustomEvent('header:navigation-start', {
      detail: { animateTitle, pending: { title: visible?.textContent?.trim(), targetTitle: title } },
    }));
    if (!animateTitle) document.documentElement.removeAttribute('data-header-navigation');
  };
  document.addEventListener('astro:before-preparation', ((event: TransitionBeforePreparationEvent) => {
    if (event.defaultPrevented) return;
    dropReveal();
    navigation = event;
    swapped = false;
    siteTransition = undefined;
    delete root.dataset.siteFrom;
    const fadeHeader = event.sourceElement instanceof HTMLElement && event.sourceElement.hasAttribute('data-header-navigation-fade');
    const preserveTitleMotionForNavigation = !fadeHeader && headerVisibleForTitleMotion();
    preserveTitleMotion = preserveTitleMotionForNavigation;
    if (event.formData) { event.preventDefault(); return; }
    if (document.documentElement.dataset.devTransition === 'visible') event.to.searchParams.set('dev-transition', 'visible');
    if (preserveTitleMotionForNavigation) document.documentElement.dataset.headerNavigation = '';
    else document.documentElement.removeAttribute('data-header-navigation');
    const title = (event.sourceElement as HTMLElement | undefined)?.dataset.headerNavigationTitle;
    announceTitle(title, preserveTitleMotionForNavigation);
    const outgoingDocs = Boolean(document.querySelector('[data-page-shell][data-documentation-page]'));
    const veilFlow = Boolean(sitePageKind(document)) && 'startViewTransition' in document && !siteMotionEnabled();
    root.toggleAttribute('data-site-veil', veilFlow);
    const mastheadVeiledEarly = veilFlow && showsMasthead(document);
    if (mastheadVeiledEarly) root.setAttribute('data-site-masthead-veiled', '');
    let covered = veilFlow || (!outgoingDocs && (title || fadeHeader)) ? hooks.cover() : undefined;
    const cancel = () => {
      siteTransition?.finish();
      siteTransition = undefined;
      root.removeAttribute('data-site-veil');
      hooks.cancel(!covered);
    };
    queueMicrotask(() => {
      if (event.defaultPrevented && navigation === event) cancel();
    });
    const loader = event.loader;
    const route = (url: URL) => url.pathname.replace(/\/+$/, '') + url.search;
    const requested = route(event.to);
    event.loader = async () => {
      try {
        await loader();
        if (event.signal.aborted) return;
        if (sitePageKind(event.newDocument) === 'home' && window.matchMedia('(max-width: 55.999em)').matches) {
          stripLeadImages(event.newDocument).forEach((img) => { img.loading = 'eager'; img.fetchPriority = 'low'; });
        }
        const redirected = route(event.to) !== requested;
        if (redirected) event.preventDefault();
        const fullDocument = redirected || (event.newDocument !== document && !event.newDocument.querySelector('[name="astro-view-transitions-enabled"]'));
        if (event.defaultPrevented && !fullDocument) return;
        if (!event.newDocument.querySelector('.site-header-slot')) {
          preserveTitleMotion = false;
          announceTitle(undefined, false);
        }
        const persistent = !fullDocument && supportsPersistentPage(document) && supportsPersistentPage(event.newDocument);
        if (persistent && !veilFlow && sitePageKind(document) && sitePageKind(event.newDocument) && 'startViewTransition' in document) {
          const transition = await prepareSiteTransition(event);
          if (event.signal.aborted || event.defaultPrevented || navigation !== event) { transition.finish(); return; }
          siteTransition = transition;
          event.signal.addEventListener('abort', () => { if (viewing !== transition) transition.finish(); }, { once: true });
          skipVeil = true;
          return;
        }
        root.toggleAttribute('data-site-masthead-veiled', mastheadVeiledEarly || showsMasthead(document) !== showsMasthead(event.newDocument));
        const incomingDocs = Boolean(event.newDocument.querySelector('[data-page-shell][data-documentation-page]'));
        if ((!outgoingDocs || !incomingDocs) && !covered) covered = hooks.cover();
        if (covered) await covered;
        if (event.signal.aborted || event.defaultPrevented) return;
        if (!persistent) { event.preventDefault(); return; }
        const header = persistentPageParts(event.newDocument)!.header;
        if (!title && header) announceTitle(header.querySelector('.header-trigger__wordmark--page')?.textContent?.trim(), preserveTitleMotionForNavigation);
        skipVeil = outgoingDocs && incomingDocs;
      } catch {
        if (!event.signal.aborted) { cancel(); event.preventDefault(); }
      }
    };
    event.signal.addEventListener('abort', () => {
      queueMicrotask(() => { if (navigation === event && !swapped) cancel(); });
    }, { once: true });
  }) as EventListener);

  document.addEventListener('astro:before-swap', ((event: TransitionBeforeSwapEvent) => {
    void event.viewTransition.ready.catch(() => {});
    const transition = siteTransition;
    viewing = transition;
    if (transition) void event.viewTransition.finished.then(transition.finish, transition.finish);
    else event.viewTransition.skipTransition();
    event.swap = () => {
      const nextHeader = persistentPageParts(event.newDocument)!.header;
      hooks.beforeSwap();
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest('.site-header')) active.blur();
      swapFunctions.deselectScripts(event.newDocument);
      const safeVh = root.style.getPropertyValue('--vh-safe');
      const retained = ['data-webkit', 'data-dev-transition', 'data-site-masthead-veiled', 'data-site-veil'].filter((name) => root.hasAttribute(name)).map((name) => [name, root.getAttribute(name)!]);
      swapFunctions.swapRootAttributes(event.newDocument);
      if (safeVh) root.style.setProperty('--vh-safe', safeVh);
      for (const [name, value] of retained) root.setAttribute(name, value);
      root.dataset.siteFrom = event.from.pathname;
      if (preserveTitleMotion) root.dataset.headerNavigation = '';
      else root.removeAttribute('data-header-navigation');
      swapFunctions.swapHeadElements(event.newDocument);
      swapPageContent(document, event.newDocument);
      if (transition) {
        setIntroFoldOffsets();
        hooks.holdFrames();
      }
      if (nextHeader) document.dispatchEvent(new CustomEvent('header:navigation-commit', { detail: { header: nextHeader, url: event.to } }));
      swapped = true;
    };
  }) as EventListener);
  document.addEventListener('astro:after-swap', () => siteTransition?.arrive());
  document.addEventListener('astro:page-load', () => {
    if (!swapped) return;
    swapped = false;
    navigation = undefined;
    setIntroFoldOffsets();
    document.documentElement.dataset.introLayoutReady = 'true';
    window.dispatchEvent(new Event('vcd:intro-layout-ready'));
    const silent = skipVeil;
    skipVeil = false;
    if (!root.hasAttribute('data-site-transition')) { queueMicrotask(() => hooks.reveal(silent)); return; }
    dropReveal();
    pendingReveal = () => { dropReveal(); hooks.reveal(silent); };
    document.addEventListener('site:transition-end', pendingReveal);
  });
}

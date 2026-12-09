export function copyAttributes(current: Element, incoming: Element) {
  for (const { name } of [...current.attributes]) current.removeAttribute(name);
  for (const { name, value } of [...incoming.attributes]) current.setAttribute(name, value);
}

function replaceAround(current: Element, incoming: Element, retained: Map<Element, Element>) {
  for (const child of [...current.childNodes]) {
    if (!(child instanceof Element) || !retained.has(child)) child.remove();
  }
  let previous: Node | null = null;
  for (const child of [...incoming.childNodes]) {
    const existing = [...retained].find(([, replacement]) => replacement === child)?.[0];
    if (existing) previous = existing;
    else {
      current.insertBefore(child, previous ? previous.nextSibling : current.firstChild);
      previous = child;
    }
  }
}

function sameDocumentationSidebar(current: Element, incoming: Element) {
  if (current.textContent !== incoming.textContent) return false;
  const currentLinks = current.querySelectorAll('a[href]');
  const incomingLinks = incoming.querySelectorAll('a[href]');
  if (currentLinks.length !== incomingLinks.length) return false;
  for (let i = 0; i < currentLinks.length; i++) {
    if (currentLinks[i].getAttribute('href') !== incomingLinks[i].getAttribute('href')) return false;
    if (currentLinks[i].textContent !== incomingLinks[i].textContent) return false;
  }
  return true;
}

function syncDocumentationSidebar(current: Element, incoming: Element) {
  copyAttributes(current, incoming);
  const currentLinks = current.querySelectorAll('a[href]');
  const incomingLinks = incoming.querySelectorAll('a[href]');
  for (let i = 0; i < currentLinks.length; i++) {
    const value = incomingLinks[i].getAttribute('aria-current');
    if (value === null) currentLinks[i].removeAttribute('aria-current');
    else currentLinks[i].setAttribute('aria-current', value);
  }
}

export function sitePageKind(doc: Document) {
  return doc.querySelector<HTMLElement>('#site-wrapper > [data-page-shell][data-site-page]')?.dataset.sitePage;
}

export function persistentPageParts(doc: Document) {
  const wrapper = doc.getElementById('site-wrapper');
  const page = wrapper?.querySelector<HTMLElement>(':scope > [data-page-shell]');
  const header = page?.querySelector<HTMLElement>(':scope > .site-header-slot');
  const backdrop = page?.querySelector<HTMLElement>(':scope > .header-menu-backdrop');
  const sidebar = page?.querySelector<HTMLElement>(':scope > .documentation-sidebar');
  const overlay = doc.getElementById('transition-overlay');
  const shell = (header && backdrop) || page?.hasAttribute('data-documentation-page') || page?.hasAttribute('data-site-page');
  return wrapper && page && overlay && shell ? { wrapper, page, header, backdrop, sidebar, overlay } : null;
}

export function supportsPersistentPage(doc: Document) {
  if (!persistentPageParts(doc) || doc.querySelector('template[shadowrootmode]')) return false;
  if (sitePageKind(doc)) return true;
  return [...doc.querySelectorAll('astro-island')].every((island) =>
    /^(?:\/src\/components\/base-ui\/EditorSelect\.tsx|\/_astro\/EditorSelect\.[A-Za-z0-9_-]+\.js)(?:\?.*)?$/.test(island.getAttribute('component-url') ?? ''),
  );
}

export function swapPageContent(current: Document, incoming: Document) {
  const old = persistentPageParts(current);
  const next = persistentPageParts(incoming);
  if (!old || !next) throw new Error('Persistent page shell is missing');
  copyAttributes(current.body, incoming.body);
  const timing = ['duration', 'delay', 'easing'].map((name) => {
    const property = `--header-menu-surface-${name}`;
    return [property, old.wrapper.style.getPropertyValue(property)];
  });
  copyAttributes(old.wrapper, next.wrapper);
  for (const [property, value] of timing) if (value) old.wrapper.style.setProperty(property, value);
  copyAttributes(old.page, next.page);
  const bodyRetained = new Map<Element, Element>([[old.wrapper, next.wrapper], [old.overlay, next.overlay]]);
  const oldLoader = old.overlay.nextElementSibling;
  const nextLoader = next.overlay.nextElementSibling;
  if (oldLoader?.matches('[role="status"]') && nextLoader?.matches('[role="status"]')) bodyRetained.set(oldLoader, nextLoader);
  replaceAround(current.body, incoming.body, bodyRetained);
  replaceAround(old.wrapper, next.wrapper, new Map([[old.page, next.page]]));
  const pageRetained = new Map<Element, Element>();
  if (old.header && next.header) pageRetained.set(old.header, next.header);
  if (old.backdrop && next.backdrop) pageRetained.set(old.backdrop, next.backdrop);
  if (old.sidebar && next.sidebar && sameDocumentationSidebar(old.sidebar, next.sidebar)) {
    syncDocumentationSidebar(old.sidebar, next.sidebar);
    pageRetained.set(old.sidebar, next.sidebar);
  }
  replaceAround(old.page, next.page, pageRetained);
}

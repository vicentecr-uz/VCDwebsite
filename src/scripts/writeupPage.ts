const trimSlash = (pathname: string) => pathname.replace(/\/$/, '');

function arrivedFrom() {
  const from = document.documentElement.dataset.siteFrom;
  if (from) return trimSlash(from);
  if (!document.referrer) return '';
  const source = new URL(document.referrer);
  return source.origin === location.origin ? trimSlash(source.pathname) : '';
}

function applyReturnLink(shell: HTMLElement) {
  const { writeupReturnHref: href, writeupReturnLabel: label } = shell.dataset;
  if (!href || !label || arrivedFrom() !== trimSlash(href)) return;
  for (const link of shell.querySelectorAll<HTMLAnchorElement>('[data-index-link]')) {
    link.href = href;
    const text = link.querySelector('.writeup-backlink__label');
    if (text) text.textContent = label;
  }
}

function revealAsideTitle(shell: HTMLElement) {
  const title = shell.querySelector<HTMLElement>('[data-writeup-aside-title]');
  if (!title) return;
  const heading = shell.querySelector<HTMLElement>('[data-site-content] [data-site-title]');
  if (!heading) {
    title.toggleAttribute('data-revealed', true);
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    const entry = entries.at(-1)!;
    title.toggleAttribute('data-revealed', !entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
  });
  observer.observe(heading);
  return () => observer.disconnect();
}

export function mountWriteupPage(shell: HTMLElement) {
  applyReturnLink(shell);
  return revealAsideTitle(shell);
}

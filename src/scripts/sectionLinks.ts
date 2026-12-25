const DEFAULT_LABEL = 'Copy link to section';
const feedback = new WeakMap<HTMLButtonElement, number>();
let mounted = false;

const placeLink = (event: Event) => {
  if (!(event.target instanceof Element)) return;
  const block = event.target.closest<HTMLElement>('.project-block--text');
  const button = block?.querySelector<HTMLButtonElement>(':scope > [data-section-link]');
  const title = block?.querySelector<HTMLElement>(':scope > .project-section-title');
  if (!block || !button || !title) return;

  const range = document.createRange();
  range.selectNodeContents(title);
  const line = [...range.getClientRects()].filter((rect) => rect.width > 0).at(-1);
  if (!line) return;

  const bounds = block.getBoundingClientRect();
  const margin = parseFloat(getComputedStyle(button).marginInlineStart) || 0;
  const limit = document.documentElement.clientWidth - button.offsetWidth - margin;
  button.style.setProperty('--section-link-x', `${Math.min(line.right, limit) - bounds.left}px`);
  button.style.setProperty('--section-link-y', `${line.top + line.height / 2 - bounds.top}px`);
};

const copyLink = async (event: MouseEvent) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest<HTMLButtonElement>('[data-section-link]');
  const id = button?.closest<HTMLElement>('.project-block')?.id;
  if (!button || !id) return;

  const url = new URL(window.location.pathname, window.location.origin);
  url.hash = id;
  let copied = false;
  try {
    await navigator.clipboard.writeText(url.href);
    copied = true;
  } catch {
    copied = false;
  }

  const status = button.querySelector('[role="status"]');
  const label = copied ? 'Link copied' : 'Copy failed';
  window.clearTimeout(feedback.get(button));
  button.toggleAttribute('data-copied', copied);
  button.setAttribute('aria-label', label);
  if (status) status.textContent = label;
  feedback.set(button, window.setTimeout(() => {
    feedback.delete(button);
    button.removeAttribute('data-copied');
    button.setAttribute('aria-label', DEFAULT_LABEL);
    if (status) status.textContent = '';
  }, 1750));
};

export function mountSectionLinks() {
  if (mounted) return;
  mounted = true;
  document.addEventListener('pointerover', placeLink);
  document.addEventListener('focusin', placeLink);
  document.addEventListener('click', copyLink);
}

const pendingId = (control: HTMLElement) => `home-list-display:${control.dataset.document}:${control.dataset.path}`;

function apply(control: HTMLElement, display: string) {
  control.querySelectorAll<HTMLButtonElement>('[data-display]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.display === display));
  });
  const list = control.closest<HTMLElement>('[data-home-list]');
  if (display === 'list') list?.setAttribute('data-home-list-display', 'list');
  else list?.removeAttribute('data-home-list-display');
}

document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-dev-list-display] [data-display]');
  const control = button?.closest<HTMLElement>('[data-dev-list-display]');
  if (!button || !control || !document.documentElement.classList.contains('is-dev-mode')) return;
  const display = button.dataset.display ?? 'carousel';
  const saved = control.dataset.savedDisplay ?? 'carousel';
  apply(control, display);
  const id = pendingId(control);
  if (display === saved) {
    window.dispatchEvent(new CustomEvent('vcd:dev-pending-remove', { detail: { id } }));
    return;
  }
  window.dispatchEvent(new CustomEvent('vcd:dev-pending-upsert', { detail: {
    id,
    kind: 'layout-field',
    payload: { document: control.dataset.document, path: JSON.parse(control.dataset.path || '[]'), value: display },
    revert: () => apply(control, saved),
  } }));
});

window.addEventListener('vcd:dev-pending-committed', ((event: CustomEvent<{ ids?: string[] }>) => {
  const ids = new Set(event.detail?.ids ?? []);
  document.querySelectorAll<HTMLElement>('[data-dev-list-display]').forEach((control) => {
    if (!ids.has(pendingId(control))) return;
    control.dataset.savedDisplay = control.closest<HTMLElement>('[data-home-list]')?.dataset.homeListDisplay ?? 'carousel';
  });
}) as EventListener);

import { normalizeHref } from '../lib/normalizeHref.mjs';

export function bindHeaderLinkEditor({ syncMenuSurfaceInlineSize }: { syncMenuSurfaceInlineSize: (trigger: HTMLElement) => void }) {
  const linkEditor = document.querySelector<HTMLElement>('[data-dev-header-link-editor]');
  const linkEditorInput = linkEditor?.querySelector<HTMLInputElement>('[data-dev-header-link-input]');
  const linkEditorError = linkEditor?.querySelector<HTMLElement>('[data-dev-header-link-error]');
  const linkEditorPrefix = linkEditor?.querySelector<HTMLElement>('.dev-text-field__prefix');
  let linkEditorIndex: number | null = null;
  let linkEditorOriginal = '';
  let linkEditorInternal = false;
  let linkEditorSaving = false;
  let linkEditorTrigger: HTMLElement | null = null;

  const positionLinkEditor = (button: HTMLElement) => {
    if (!linkEditor) return;
    const buttonRect = button.getBoundingClientRect();
    const popupRect = linkEditor.getBoundingClientRect();
    const popupWidth = popupRect.width;
    const popupHeight = popupRect.height;
    const opensLeft = Boolean(button.closest('.header-trigger--end'));
    const preferredLeft = opensLeft
      ? buttonRect.left - popupWidth - 8
      : buttonRect.right + 8;
    const preferredTop = buttonRect.top + (buttonRect.height - popupHeight) / 2;
    const left = Math.max(16, Math.min(window.innerWidth - popupWidth - 16, preferredLeft));
    const top = Math.max(16, Math.min(window.innerHeight - popupHeight - 16, preferredTop));
    linkEditor.style.left = `${left}px`;
    linkEditor.style.top = `${top}px`;
  };
  const closeLinkEditor = (force = false) => {
    if (!linkEditor || (linkEditorSaving && !force)) return;
    linkEditor.hidePopover?.();
    linkEditor.hidden = true;
    delete document.documentElement.dataset.devHeaderLinkEditorOpen;
    linkEditorIndex = null;
    linkEditorTrigger = null;
    if (linkEditorError) linkEditorError.textContent = '';
  };
  const updateHeaderMenuLink = (index: number, href: string) => {
    document.querySelectorAll<HTMLAnchorElement>(`.header-menu__link`).forEach((link) => {
      const label = link.querySelector<HTMLElement>('[data-dev-text-path]');
      if (label?.dataset.devTextPath !== JSON.stringify(['menuLinks', index, 'label'])) return;
      link.href = href;
      link.removeAttribute('data-header-navigation-title');
    });
    document.dispatchEvent(new CustomEvent('vcd:header-menu-link-change', { detail: { index, href } }));
    window.dispatchEvent(new Event('vcd:dev-content-written'));
  };
  const saveLinkEditor = async () => {
    if (!linkEditorInput || linkEditorIndex === null || linkEditorSaving) return false;
    const rawValue = linkEditorInput.value.trim();
    const normalized = normalizeHref(linkEditorInternal && !/^[a-z][a-z\d+.-]*:/i.test(rawValue) && !rawValue.startsWith('#') && !rawValue.startsWith('//')
      ? `/${rawValue.replace(/^\/+/, '')}`
      : rawValue);
    if (!normalized) {
      if (linkEditorError) linkEditorError.textContent = 'Use a valid URL like /work or example.com.';
      linkEditorInput.focus();
      return false;
    }
    if (normalized === linkEditorOriginal) {
      closeLinkEditor();
      return true;
    }
    const index = linkEditorIndex;
    linkEditorSaving = true;
    linkEditorInput.disabled = true;
    if (linkEditorError) linkEditorError.textContent = '';
    try {
      const response = await fetch('/api/content-text', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ changes: [{ document: 'header-settings', path: ['menuLinks', index, 'href'], value: normalized }] }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not save this link.');
      updateHeaderMenuLink(index, normalized);
      linkEditorSaving = false;
      closeLinkEditor(true);
      return true;
    } catch (error) {
      if (linkEditorError) linkEditorError.textContent = error instanceof Error ? error.message : 'Could not save this link.';
      return false;
    } finally {
      linkEditorSaving = false;
      linkEditorInput.disabled = false;
    }
  };
  const openLinkEditor = (button: HTMLElement) => {
    if (!linkEditor || !linkEditorInput || linkEditorSaving) return;
    const index = Number(button.dataset.menuIndex);
    if (!Number.isInteger(index)) return;
    const link = button.closest('.header-menu__item')?.querySelector<HTMLAnchorElement>('.header-menu__link');
    if (!link) return;
    linkEditorIndex = index;
    linkEditorTrigger = button;
    linkEditorOriginal = link.getAttribute('href') || '';
    linkEditorInternal = /^\/(?!\/)/.test(linkEditorOriginal);
    linkEditorInput.value = linkEditorInternal ? linkEditorOriginal.slice(1) : linkEditorOriginal;
    if (linkEditorPrefix) linkEditorPrefix.hidden = !linkEditorInternal;
    if (linkEditorError) linkEditorError.textContent = '';
    linkEditor.hidden = false;
    linkEditor.showPopover?.();
    document.documentElement.dataset.devHeaderLinkEditorOpen = '';
    linkEditorInput.dispatchEvent(new Event('input', { bubbles: true }));
    positionLinkEditor(button);
    linkEditorInput.focus();
    linkEditorInput.select();
  };

  if (linkEditor && linkEditorInput) {
    document.querySelectorAll<HTMLElement>('[data-dev-header-link-trigger]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!linkEditor.hidden && linkEditorIndex === Number(button.dataset.menuIndex)) {
          linkEditorInput.focus();
          return;
        }
        if (!linkEditor.hidden && linkEditorIndex !== Number(button.dataset.menuIndex)) {
          void saveLinkEditor().then((saved) => { if (saved) openLinkEditor(button); });
          return;
        }
        openLinkEditor(button);
      });
    });
    linkEditorInput.addEventListener('input', () => {
      document.querySelectorAll<HTMLElement>('.header-trigger').forEach(syncMenuSurfaceInlineSize);
    });
    linkEditorInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void saveLinkEditor();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeLinkEditor();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (linkEditor.hidden || linkEditor.contains(event.target as Node)) return;
      if ((event.target as Element | null)?.closest('[data-dev-header-link-trigger]')) return;
      void saveLinkEditor();
    }, true);
    window.addEventListener('resize', () => {
      if (!linkEditor.hidden && linkEditorTrigger) positionLinkEditor(linkEditorTrigger);
    });
    window.addEventListener('vcd:dev-mode-change', (event) => {
      if (!(event as CustomEvent<{ active?: boolean }>).detail?.active) closeLinkEditor(true);
    });
    document.addEventListener('header:navigation-start', () => closeLinkEditor(true));
  }
}

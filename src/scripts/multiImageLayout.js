(() => {
  if (typeof window === 'undefined' || window.vcdMultiImageLayout) return;
  const ROOTS = '[data-multi-image], [data-project-image-carousel]';
  const owned = (root, selector) => [...root.querySelectorAll(selector)].filter((node) => node.closest(ROOTS) === root);
  const viewportFor = (width) => (width <= 767 ? 'mobile' : width <= 991 ? 'tablet' : 'desktop');
  const read = (root) => {
    try {
      return JSON.parse(root.dataset.multiImageLayout || 'null');
    } catch {
      return null;
    }
  };
  const SLIDE_ATTRS = ['aria-roledescription', 'aria-label', 'data-carousel-index', 'data-carousel-parked', 'data-carousel-current'];
  const TRACK_ATTRS = ['tabindex', 'role', 'aria-roledescription', 'aria-label'];
  const CAPTION_STYLES = ['opacity', 'width', 'max-width', 'pointer-events', 'top'];

  const placeCaptions = (root, grid, viewport) => {
    const slot = root.querySelector(':scope > [data-carousel-caption-slot]');
    if (!slot) return;
    owned(root, '[data-carousel-slide][data-grid-item-id]').forEach((slide) => {
      const id = slide.dataset.gridItemId || '';
      const below = slide.querySelector(':scope > .project-image-carousel__surface > .project-image-grid__below-slot');
      const caption = grid
        ? [...slot.children].find((node) => node.dataset?.carouselItemId === id)
        : below?.querySelector(':scope > [data-project-image-caption]');
      if (!below || !caption) return;
      caption.dataset.carouselItemId = id;
      caption.classList.toggle('project-image-grid__caption', grid);
      caption.classList.toggle('project-image-carousel__caption', !grid);
      caption.toggleAttribute('data-carousel-caption', !grid);
      if (grid) {
        caption.classList.remove('is-active');
        CAPTION_STYLES.forEach((name) => caption.style.removeProperty(name));
        ['capTrim', 'carouselIndex', 'carouselParked', 'mobileBleedEligible', 'mobileInset'].forEach((key) => delete caption.dataset[key]);
        below.append(caption);
        return;
      }
      caption.dataset.mobileBleedEligible = slide.dataset.mobileBleedEligible || 'false';
      caption.dataset.mobileInset = slide.dataset.mobileInset || 'false';
      const first = slide.dataset[`gridHidden${viewport[0].toUpperCase()}${viewport.slice(1)}`] !== 'true'
        && slide.style.getPropertyValue(`--project-image-grid-order-${viewport}`).trim() === '1';
      caption.classList.toggle('is-active', first);
      slot.append(caption);
    });
    slot.hidden = grid || !slot.querySelector('[data-carousel-caption]');
  };

  const apply = (root, layout, viewport = viewportFor(window.innerWidth)) => {
    const grid = layout === 'grid';
    root.classList.toggle('project-image-grid', grid);
    root.classList.toggle('project-image-carousel', !grid);
    root.classList.toggle('project-image-grid--match-height', grid && root.dataset.matchHeight === 'true');
    root.toggleAttribute('data-project-image-carousel', !grid);
    if (root.matches('[data-dev-grid-target], [data-dev-carousel-target]')) {
      root.classList.toggle('dev-grid-edit-target', grid);
      root.classList.toggle('dev-carousel-edit-target', !grid);
      if (grid) {
        root.dataset.devGridTarget = 'grid';
        delete root.dataset.devCarouselTarget;
      } else {
        root.dataset.devCarouselTarget = 'carousel';
        delete root.dataset.devGridTarget;
      }
      const trigger = root.querySelector(':scope > .dev-grid-edit-trigger[data-dev-edit-trigger]');
      if (trigger) {
        trigger.dataset.devEditTrigger = layout;
        trigger.textContent = grid ? 'Edit grid' : 'Edit carousel';
      }
    }
    const track = root.querySelector(':scope > .project-image-carousel__media > .project-image-carousel__clip > .project-image-carousel__track');
    if (track) {
      track.toggleAttribute('data-carousel-track', !grid);
      if (grid) {
        TRACK_ATTRS.forEach((name) => track.removeAttribute(name));
      } else {
        track.tabIndex = 0;
        track.setAttribute('role', 'group');
        track.setAttribute('aria-roledescription', 'carousel');
      }
    }
    owned(root, '[data-carousel-slide]').forEach((slide) => {
      slide.classList.toggle('project-image-carousel__slide', !grid);
      if (grid) SLIDE_ATTRS.forEach((name) => slide.removeAttribute(name));
      else slide.setAttribute('aria-roledescription', 'slide');
    });
    placeCaptions(root, grid, viewport);
  };

  const sync = (scope = document) => {
    const viewport = viewportFor(window.innerWidth);
    const roots = [...scope.querySelectorAll('[data-multi-image-layout]')];
    if (scope instanceof Element && scope.matches('[data-multi-image-layout]')) roots.unshift(scope);
    roots.forEach((root) => {
      const layout = read(root)?.[viewport];
      const current = root.classList.contains('project-image-grid') ? 'grid' : 'carousel';
      if (layout && layout !== current) apply(root, layout, viewport);
    });
  };

  window.vcdMultiImageLayout = { apply, sync, read, viewportFor };
  document.addEventListener('astro:after-swap', () => sync(document));
})();

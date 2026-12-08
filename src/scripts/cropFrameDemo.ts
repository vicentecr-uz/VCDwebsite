import { createDemoImageCrop } from '../lib/demoImageCrop';
import { createDemoImageReplacement, type DemoImageReplacementHandle } from '../lib/demoImageReplacement';
import { createDevPanelCollapse } from '../lib/devPanelCollapse';
import { createDemoAssetPicker } from '../lib/demoAssetPicker';
import { createDemoImageViewport } from '../lib/demoImageViewport';
import { createDevPanelDrag } from '../lib/devPanelDrag';
import { afterSiteTransition } from '../lib/pageLifecycle';
import { createDemoCropGuide } from '../lib/demoCropGuide';
class CropFrameDemo extends HTMLElement {
  private dispose?: () => void;
  private cancelBoot?: () => void;
  private sideQuery(layout: HTMLElement) {
    // Side placement needs the panel (20rem), its gap and a matching outer margin beside a centred full-width layout.
    const sideSpaceRem = 20 + 4;
    return window.matchMedia(`(min-width: calc(${parseFloat(window.getComputedStyle(layout).maxWidth)}px + ${2 * sideSpaceRem}rem))`);
  }
  connectedCallback() {
    this.cancelBoot?.();
    const layout = this.querySelector<HTMLElement>('.crop-frame-demo__layout');
    if (layout) this.toggleAttribute('data-crop-panel-side', this.sideQuery(layout).matches);
    this.cancelBoot = afterSiteTransition(() => { if (this.isConnected) this.init(); });
  }
  private init() {
    this.dispose?.();
    const panel = this.querySelector<HTMLElement>('[data-crop-panel]');
    const layout = this.querySelector<HTMLElement>('.crop-frame-demo__layout');
    const iframe = this.querySelector<HTMLIFrameElement>('.crop-frame-demo__preview-shell iframe');
    const previewColumn = this.querySelector<HTMLElement>('.crop-frame-demo__preview-column');
    const assetPanel = this.querySelector<HTMLElement>('[data-demo-asset-picker]');
    const assetOpener = panel?.querySelector<HTMLElement>('[data-crop-replace-assets]');
    if (!panel || !layout || !iframe || !previewColumn || !assetPanel || !assetOpener) return;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    this.dataset.pageRevealReady = 'false';
    const initialState = this.dataset.initialState ? JSON.parse(this.dataset.initialState) : undefined;
    let crop: ReturnType<typeof createDemoImageCrop> | undefined;
    let host: HTMLElement | undefined;
    let authoringGeneration = 0;
    let cropGuide: ReturnType<typeof createDemoCropGuide> | undefined;
    let autoStarted = false;
    let interrupted = false;
    let inView = false;
    let canvasLifecycle: AbortController | undefined;
    const maybePlay = () => {
      const veil = this.ownerDocument.getElementById('transition-overlay');
      if (signal.aborted || autoStarted || interrupted || !inView || !cropGuide || this.dataset.pageRevealReady !== 'true') return;
      if (veil && !veil.hidden) return;
      autoStarted = true;
      cropGuide.play();
    };
    const visibility = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (!inView) cropGuide?.stop();
      maybePlay();
    }, { threshold: 0.1 });
    visibility.observe(this);
    const interrupt = (event: Event) => { if (event.isTrusted) { interrupted = true; cropGuide?.stop(); } };
    for (const type of ['pointerdown', 'wheel', 'keydown']) document.addEventListener(type, interrupt, { signal, capture: true, passive: true });
    window.addEventListener('vcd:initial-reveal-complete', maybePlay, { signal });
    const viewport = createDemoImageViewport({ root: this, column: previewColumn, iframe });
    panel.inert = true;
    const catalog = JSON.parse(this.querySelector('[data-published-demo-assets]')?.textContent || '[]');
    const picker = createDemoAssetPicker(assetPanel, catalog, assetOpener);
    let replacement: DemoImageReplacementHandle = { reset: () => crop?.reset(), destroy() {} };
    const collapse = createDevPanelCollapse(panel);
    const draggable = panel;
    let dragCleanup = () => {};
    const modeQuery = this.sideQuery(layout);
    const syncDragMode = () => {
      this.toggleAttribute('data-crop-panel-side', modeQuery.matches);
      cropGuide?.stop();
      dragCleanup();
      dragCleanup = () => {};
      if (draggable) {
        draggable.style.left = '0px';
        draggable.style.top = '0px';
        draggable.style.right = 'auto';
        draggable.style.bottom = 'auto';
        draggable.style.translate = 'none';
        draggable.style.position = modeQuery.matches ? 'absolute' : 'relative';
      }
      if (modeQuery.matches && draggable) dragCleanup = createDevPanelDrag(draggable);
    };
    modeQuery.addEventListener?.('change', syncDragMode, { signal });
    syncDragMode();
    const publishReady = () => {
      this.dataset.pageRevealReady = 'true';
      this.dispatchEvent(new Event('vcd:page-reveal-ready'));
    };
    const showLoadError = () => {
      const status = panel.querySelector<HTMLElement>('[data-image-replacement-status]');
      if (status) { status.textContent = 'Could not load the image. Reload the page to try again.'; status.hidden = false; }
      publishReady();
    };
    const ready = async () => {
      if (signal.aborted) return;
      const frameDocument = iframe?.contentDocument;
      const nextHost = frameDocument?.querySelector<HTMLElement>('.project-image');
      if (!nextHost) { showLoadError(); return; }
      if (nextHost === host) return;
      const previousState = crop?.getState();
      const nextGeneration = ++authoringGeneration;
      canvasLifecycle?.abort();
      canvasLifecycle = new AbortController();
      const canvasSignal = canvasLifecycle.signal;
      const current = () => !signal.aborted && !canvasSignal.aborted && authoringGeneration === nextGeneration && crop === localCrop;
      for (const type of ['pointerdown', 'wheel', 'keydown']) frameDocument?.addEventListener(type, interrupt, { signal: canvasSignal, capture: true, passive: true });
      this.dataset.pageRevealReady = 'false';
      panel.inert = true;
      cropGuide?.destroy();
      cropGuide = undefined;
      replacement.destroy();
      crop?.destroy();
      host = nextHost;
      crop = createDemoImageCrop({ host, controls: panel, initialAspect: '4:3', initialState });
      if (previousState) crop.restore(previousState);
      if (viewport) crop.setViewport(viewport.getViewport());
      const localCrop = crop;
      let controlsReady = true;
      let authoringReady: Promise<void> = Promise.resolve();
      if (import.meta.env.DEV && this.dataset.authoring) {
        authoringReady = import('../lib/cropDemoAuthoring').then(({ createCropDemoAuthoring }) => {
          if (!signal.aborted && authoringGeneration === nextGeneration && crop === localCrop) replacement = createCropDemoAuthoring(panel, localCrop, { ...JSON.parse(this.dataset.authoring!), chooseAsset: picker.open });
        }).catch(() => {
          controlsReady = false;
          if (signal.aborted || authoringGeneration !== nextGeneration || crop !== localCrop) return;
          const status = panel.querySelector<HTMLElement>('[data-image-replacement-status]');
          if (status) { status.textContent = 'Could not load image controls. Reload the page to try again.'; status.hidden = false; }
        });
      } else if (crop) replacement = createDemoImageReplacement(panel, crop, { chooseAsset: picker.open });
      await authoringReady;
      if (signal.aborted || authoringGeneration !== nextGeneration || crop !== localCrop) return;
      const waitImage = (image: HTMLImageElement | null) => new Promise<boolean>((resolve) => {
        if (!image || canvasSignal.aborted) { resolve(false); return; }
        const finish = (ok: boolean) => {
          image.removeEventListener('load', onLoad);
          image.removeEventListener('error', onError);
          canvasSignal.removeEventListener('abort', onError);
          resolve(ok);
        };
        const onLoad = () => finish(image.naturalWidth > 0);
        const onError = () => finish(false);
        image.addEventListener('load', onLoad);
        image.addEventListener('error', onError);
        canvasSignal.addEventListener('abort', onError, { once: true });
        if (image.complete) onLoad();
      }).then(async (ok) => {
        if (!ok || !current()) return false;
        try { await image?.decode?.(); return true; } catch { return false; }
      });
      const [visibleReady, ghostReady] = await Promise.all([
        waitImage(host.querySelector<HTMLImageElement>('.project-crop-clip img')),
        waitImage(host.querySelector<HTMLImageElement>('.dev-crop-ghost img')),
        document.fonts?.ready,
        frameDocument?.fonts?.ready,
      ]);
      if (!current()) return;
      if (!visibleReady || !ghostReady) { showLoadError(); return; }
      await localCrop.whenReady();
      if (!current()) return;
      await new Promise<void>((resolve) => {
        let first = 0;
        let second = 0;
        const finish = () => {
          window.cancelAnimationFrame(first);
          window.cancelAnimationFrame(second);
          canvasSignal.removeEventListener('abort', finish);
          resolve();
        };
        canvasSignal.addEventListener('abort', finish, { once: true });
        first = window.requestAnimationFrame(() => { second = window.requestAnimationFrame(finish); });
      });
      if (!current()) return;
      panel.inert = false;
      publishReady();
      if (!controlsReady) return;
      const revertButton = panel.querySelector<HTMLElement>('[data-demo-author-revert]');
      const fingers = [document.createElement('div'), document.createElement('div')] as [HTMLElement, HTMLElement];
      fingers.forEach((finger) => { finger.innerHTML = '<span class="hint-finger"></span>'; });
      cropGuide?.destroy();
      const cursorTemplate = this.querySelector<HTMLTemplateElement>('[data-crop-guide-cursor]');
      const cursor = cursorTemplate?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
      cropGuide = createDemoCropGuide({ root: this, host, iframe, trigger: revertButton ?? panel, fingers, cursor, crop: localCrop, onFinish: () => revertButton?.click() });
      maybePlay();
    };
    iframe.addEventListener('load', ready, { signal });
    iframe.addEventListener('error', () => {
      ++authoringGeneration;
      canvasLifecycle?.abort();
      cropGuide?.destroy();
      cropGuide = undefined;
      panel.inert = true;
      showLoadError();
    }, { signal });
    if (iframe.contentDocument?.readyState === 'complete' && iframe.contentDocument.querySelector('.project-image')) ready();
    this.querySelectorAll<HTMLElement>('[data-crop-viewport]').forEach((button) => button.addEventListener('click', () => {
      const next = button.dataset.cropViewport as 'desktop' | 'tablet' | 'mobile' | undefined;
      if (!crop || !next) return;
      cropGuide?.stop(); crop.setViewport(next); viewport?.setViewport(next);
    }, { signal }));
    let restoreTimer = 0;
    const show = () => {
      window.clearTimeout(restoreTimer);
      restoreTimer = 0;
      if (panel.classList.contains('is-minimized')) collapse.set(false, false);
      panel.inert = false;
      panel.classList.add('is-dev-overlay-open');
      crop?.setActive(true);
    };
    const hide = () => {
      window.clearTimeout(restoreTimer);
      panel.inert = true;
      panel.classList.remove('is-dev-overlay-open');
      crop?.setActive(false);
      restoreTimer = window.setTimeout(show, 2000);
    };
    panel.querySelector('[data-minimize-toggle]')?.addEventListener('click', () => { cropGuide?.stop(); collapse.set(!panel.classList.contains('is-minimized')); }, { signal });
    panel.querySelector('[data-hide-toggle]')?.addEventListener('click', () => { cropGuide?.stop(); hide(); }, { signal });
    this.querySelector('[data-demo-author-reset]')?.addEventListener('click', () => { cropGuide?.stop(); collapse.set(false); show(); }, { signal });
    panel.querySelector('[data-demo-author-save]')?.addEventListener('click', () => cropGuide?.stop(), { signal });
    panel.querySelector('[data-demo-author-revert]')?.addEventListener('click', (event) => { if ((event as Event & { isTrusted?: boolean }).isTrusted) cropGuide?.stop(); }, { signal });
    this.dispose = () => {
      lifecycle.abort();
      canvasLifecycle?.abort();
      window.clearTimeout(restoreTimer);
      collapse.destroy();
      replacement.destroy();
      picker.destroy();
      crop?.destroy();
      cropGuide?.destroy();
      viewport?.destroy();
      dragCleanup();
      visibility.disconnect();
    };
  }
  disconnectedCallback() { this.cancelBoot?.(); this.dispose?.(); this.dispose = undefined; }
}
if (!customElements.get('vcd-crop-frame-demo')) customElements.define('vcd-crop-frame-demo', CropFrameDemo);

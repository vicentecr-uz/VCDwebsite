import { projectImage } from './images';
import { isAcceptedImageFile } from './imageUpload.mjs';

export type ReplacementSlot = 'cover' | 'hover';
export type ReplacementDims = { srcWidth: number; srcHeight: number };
type ReplacementContext = {
  target: HTMLElement;
  slot: ReplacementSlot;
  session: number;
  source: number;
  attempt: number;
};
type ReplacementImage = Pick<HTMLImageElement, 'src' | 'getAttribute' | 'complete' | 'naturalWidth' | 'decode' | 'addEventListener'>;

export interface ImageReplacementHost<Entry> {
  win: Window & typeof globalThis;
  signal: AbortSignal;
  saveButton: HTMLButtonElement;
  status: HTMLElement;
  target(): HTMLElement;
  slot(): ReplacementSlot;
  panel(): HTMLElement | null;
  sourceRevision(): number;
  draftSrc(): string;
  previewImage(): ReplacementImage;
  upload(file: File): Promise<string>;
  pickFromLibrary(): Promise<{ srcs?: unknown } | undefined>;
  snapshot(): Entry;
  undoStack(): Entry[];
  redoStack(): Entry[];
  applySource(src: string, dims: ReplacementDims): ReplacementImage;
  finishReplacement(dims: ReplacementDims, image: ReplacementImage, url: string): void;
  restoreHistory(undo: Entry[], redo: Entry[], before: Entry): void;
}

export function createImageReplacement<Entry>(host: ImageReplacementHost<Entry>) {
  const { win, signal, saveButton, status } = host;
  let session = 0;
  let attempt = 0;
  let pending = false;

  const invalidate = (repaint = true) => {
    attempt += 1;
    pending = false;
    if (!repaint) return;
    saveButton.disabled = false;
    saveButton.textContent = 'Save changes';
    saveButton.removeAttribute('aria-busy');
    status.removeAttribute('data-replacement-error');
  };

  const setPending = (next: boolean, label = 'Loading…') => {
    pending = next;
    saveButton.disabled = next;
    saveButton.textContent = next ? label : 'Save changes';
    if (next) saveButton.setAttribute('aria-busy', 'true');
    else saveButton.removeAttribute('aria-busy');
    status.removeAttribute('data-replacement-error');
  };

  const setError = (message: string) => {
    setPending(false);
    status.dataset.replacementError = 'true';
    status.textContent = message;
  };

  const resetSession = () => {
    session += 1;
    invalidate();
  };

  const context = (): ReplacementContext => ({
    target: host.target(),
    slot: host.slot(),
    session,
    source: host.sourceRevision(),
    attempt: attempt + 1,
  });

  const isCurrent = (current: ReplacementContext) => (
    pending
    && current.attempt === attempt
    && current.session === session
    && current.source === host.sourceRevision()
    && current.target === host.target()
    && current.slot === host.slot()
  );

  const readDims = (src: string) => new Promise<ReplacementDims>((resolve, reject) => {
    const image = new win.Image();
    const fail = () => reject(new Error('Could not load the replacement image.'));
    image.addEventListener('error', fail, { once: true, signal });
    image.addEventListener('load', () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        fail();
        return;
      }
      const finish = () => resolve({ srcWidth: image.naturalWidth, srcHeight: image.naturalHeight });
      if (typeof image.decode === 'function') void image.decode().then(finish, fail);
      else finish();
    }, { once: true, signal });
    image.src = projectImage(src);
    if (image.complete && image.naturalWidth) {
      const finish = () => resolve({ srcWidth: image.naturalWidth, srcHeight: image.naturalHeight });
      if (typeof image.decode === 'function') void image.decode().then(finish, fail);
      else finish();
    }
  });

  const ready = (node: ReplacementImage) => {
    if (typeof node.decode === 'function') return node.decode();
    if (node.complete && node.naturalWidth) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      node.addEventListener('load', () => resolve(), { once: true, signal });
      node.addEventListener('error', () => reject(new Error('Could not load the replacement image.')), { once: true, signal });
    });
  };

  const apply = (src: string, dims: ReplacementDims, current: ReplacementContext) => {
    if (!src || !isCurrent(current)) return;
    const before = host.snapshot();
    const undoBefore = structuredClone(host.undoStack());
    const redoBefore = structuredClone(host.redoStack());
    const url = projectImage(src);
    const image = host.applySource(src, dims);
    current.source = host.sourceRevision();

    const finish = () => {
      if (
        !isCurrent(current)
        || host.draftSrc() !== src
        || image.getAttribute('src') !== url
      ) return;
      host.finishReplacement(dims, image, url);
      setPending(false);
      status.textContent = 'Image replaced — unsaved changes.';
    };

    void Promise.all([ready(image), ready(host.previewImage())])
      .then(finish, () => {
        if (isCurrent(current)) {
          host.restoreHistory(undoBefore, redoBefore, before);
          setError('Could not load the replacement image.');
        }
      });
  };

  const start = (src: string, current: ReplacementContext) => {
    if (!src) return;
    attempt = current.attempt;
    setPending(true, 'Loading…');
    status.textContent = 'Loading replacement…';
    void readDims(src).then((dims) => {
      if (isCurrent(current)) apply(src, dims, current);
    }, (error) => {
      if (isCurrent(current)) {
        setError(error instanceof Error ? error.message : 'Could not replace the image.');
      }
    });
  };

  const replaceWithFile = (file: File | null | undefined) => {
    if (!file || !isAcceptedImageFile(file)) return;
    const current = context();
    attempt = current.attempt;
    setPending(true, 'Uploading…');
    void (async () => {
      try {
        status.textContent = 'Uploading…';
        const src = await host.upload(file);
        if (!isCurrent(current)) return;
        start(src, current);
      } catch (error) {
        if (isCurrent(current)) {
          setError(error instanceof Error ? error.message : 'Could not replace the image.');
        }
      }
    })();
  };

  const replaceFromRequest = ((event: CustomEvent<{
    target?: HTMLElement;
    file?: File;
    src?: string;
  }>) => {
    if (event.defaultPrevented) return;
    const target = event.detail?.target;
    const src = event.detail?.src;
    if (!(target instanceof win.HTMLElement) || !target.matches('[data-dev-image-target]')) return;
    if (!event.detail?.file && !src) return;
    const panel = host.panel();
    if (!panel) return;
    event.preventDefault();
    panel.hidden = false;
    win.dispatchEvent(new win.CustomEvent('vcd:dev-edit-open', {
      detail: { trigger: target, panel },
    }));
    if (event.detail?.file) {
      replaceWithFile(event.detail.file);
    } else if (src) {
      const current = context();
      attempt = current.attempt;
      setPending(true, 'Loading…');
      start(src, current);
    }
  }) as EventListener;

  const replaceFromLibrary = (event: Event) => {
    event.stopPropagation();
    const current = context();
    attempt = current.attempt;
    setPending(true, 'Loading…');
    void (async () => {
      try {
        const result = await host.pickFromLibrary();
        const src = Array.isArray(result?.srcs)
          ? String(result.srcs.find(Boolean) || '')
          : '';
        if (!src && isCurrent(current)) {
          setPending(false);
          status.textContent = 'Replacement cancelled.';
          return;
        }
        if (isCurrent(current)) start(src, current);
      } catch (error) {
        if (!isCurrent(current)) return;
        setPending(false);
        if (error instanceof Error && error.message === 'cancelled') {
          status.textContent = 'Replacement cancelled.';
          return;
        }
        setError(error instanceof Error ? error.message : 'Could not replace the image.');
      }
    })();
  };

  const blockSave = (event: Event) => {
    if (!pending) return false;
    event.preventDefault();
    status.textContent = 'Wait for the image replacement to finish.';
    return true;
  };

  return {
    isPending: () => pending,
    invalidate,
    resetSession,
    replaceWithFile,
    replaceFromRequest,
    replaceFromLibrary,
    blockSave,
  };
}

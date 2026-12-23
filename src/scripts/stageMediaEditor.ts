import { createHistory, registerHistoryScope } from '../lib/devHistory';
import { projectImage } from '../lib/images';
import { applyImageAppearance, IMAGE_APPEARANCE_DEFAULTS } from '../lib/imageAppearance.mjs';
import { isAcceptedVideoFile } from '../lib/imageUpload.mjs';
import { bindImageReplaceControls } from '../lib/imageReplaceControls';
import { isAcceptedImageFile } from '../lib/imageUpload.mjs';
import { createPageScope } from '../lib/pageLifecycle';
import { isPlaceholderCoverSrc } from '../lib/placeholderCover.mjs';
import {
  clampStageDelay,
  stageDraft,
  stageDraftsMatch,
  stageMediaError,
  stagePayload,
  stageVideoUrl,
} from '../lib/listingStage.mjs';
import { currentHomeStage } from './homeStage';

type StageMode = 'image' | 'video' | 'sequence';
type StageDraft = { mode: StageMode; video: string; delay: number; delaySet: boolean; bg: string };
type CropAction = 'commit' | 'revert' | 'undo' | 'redo' | 'dirty';
type ListingStageApi = {
  read(slug: string, grid: string): Promise<{ stage: unknown; bg: string }>;
  write(slug: string, grid: string, stage: unknown, bg: string): Promise<void>;
};
type ListingCoverApi = { replace(slug: string, grid: string, file: File | undefined, src?: string): Promise<void> };

const MAX_UPLOAD_BYTES = 37_000_000;

const listingStageApi = () => (window as Window & { __vcdListingStage?: ListingStageApi }).__vcdListingStage;
const listingCoverApi = () => (window as Window & { __vcdListingCover?: ListingCoverApi }).__vcdListingCover;

const toast = (message: string, icon: 'success' | 'warning' = 'warning') =>
  window.dispatchEvent(new CustomEvent('vcd:edit-toast', { detail: { message, icon } }));

const cropAction = (action: CropAction) => {
  const detail: { action: CropAction; dirty?: boolean; blocked?: boolean } = { action };
  window.dispatchEvent(new CustomEvent('vcd:dev-crop-hosted', { detail }));
  return detail;
};

export function writeStageSlide(slide: HTMLElement, draft: Omit<StageDraft, 'bg'>) {
  slide.dataset.stageMode = draft.mode;
  const video = stageVideoUrl(draft.video, projectImage);
  if (video) slide.dataset.stageVideo = video;
  else delete slide.dataset.stageVideo;
  slide.dataset.stageDelay = String(draft.delay);
}

export function writeStageBackground(slide: HTMLElement, bg: string) {
  if (!bg || slide.dataset.stageKind !== 'cover') return;
  slide.querySelectorAll<HTMLElement>('.home-stage__media').forEach((media) => { media.style.backgroundColor = bg; });
}

export function previewStageCover(slide: HTMLElement, image: string) {
  const preview = slide.querySelector<HTMLElement>('[data-stage-cover-preview]');
  const specimen = slide.querySelector<HTMLElement>('.home-stage__specimen')?.closest<HTMLElement>('.home-stage__media');
  if (!specimen) return false;
  const src = isPlaceholderCoverSrc(image) ? '' : image;
  const edit = slide.querySelector<HTMLElement>('.home-stage__slide-edit');
  if (!src) {
    if (!preview) return false;
    if (edit) specimen.append(edit);
    preview.remove();
    specimen.hidden = false;
    slide.dataset.stageKind = 'specimen';
    return true;
  }
  if (preview?.querySelector('img')?.getAttribute('src') === src) return false;
  const media = preview ?? document.createElement('div');
  if (!preview) {
    media.className = 'home-stage__media';
    applyImageAppearance(media, IMAGE_APPEARANCE_DEFAULTS.stage);
    media.dataset.stageCoverPreview = '';
    const inner = document.createElement('div');
    inner.className = 'home-stage__inner';
    inner.dataset.stageInner = '';
    const img = document.createElement('img');
    img.className = 'home-stage__img';
    img.alt = '';
    inner.append(img);
    media.append(inner);
    specimen.before(media);
  }
  media.querySelector('img')?.setAttribute('src', src);
  if (edit) media.append(edit);
  specimen.hidden = true;
  slide.dataset.stageKind = 'cover';
  return true;
}

const readFileAsBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => {
    const result = String(reader.result || '');
    resolve(result.includes(',') ? result.split(',')[1] : result);
  };
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

export function mountStageMediaEditor(panel: HTMLElement) {
  const scope = createPageScope();
  const root = panel.querySelector<HTMLElement>('[data-stage-media]');
  const modeButtons = [...panel.querySelectorAll<HTMLButtonElement>('[data-stage-media-mode]')];
  const single = panel.querySelector<HTMLElement>('[data-stage-media-single]');
  const sequence = panel.querySelector<HTMLElement>('[data-stage-media-sequence]');
  const imagePart = panel.querySelector<HTMLElement>('[data-stage-media-image]');
  const videoPart = panel.querySelector<HTMLElement>('[data-stage-media-video]');
  const imageSlot = panel.querySelector<HTMLElement>('[data-stage-media-image-slot]');
  const coverWell = panel.querySelector<HTMLElement>('[data-stage-media-cover]');
  const videoSlot = panel.querySelector<HTMLElement>('[data-stage-media-video-slot]');
  const source = panel.querySelector<HTMLInputElement>('[data-stage-media-source-input]');
  const sourceField = panel.querySelector<HTMLElement>('[data-stage-media-source]');
  const error = panel.querySelector<HTMLOutputElement>('[data-stage-media-error]');
  const fileInput = panel.querySelector<HTMLInputElement>('[data-stage-media-file]');
  const chooseButton = panel.querySelector<HTMLButtonElement>('[data-stage-media-choose]');
  const removeButton = panel.querySelector<HTMLButtonElement>('[data-stage-media-remove]');
  const delay = panel.querySelector<HTMLInputElement>('[data-stage-media-delay]');
  const bgInput = panel.querySelector<HTMLInputElement>('[data-stage-media-bg]');
  const bgField = bgInput?.closest<HTMLElement>('.dev-field');
  const revertButton = panel.querySelector<HTMLButtonElement>('[data-stage-media-revert]');
  const saveButton = panel.querySelector<HTMLButtonElement>('[data-stage-media-save]');
  if (!root || !single || !sequence || !imagePart || !videoPart || !imageSlot || !coverWell || !videoSlot || !source || !error
    || !fileInput || !chooseButton || !removeButton || !delay || !bgInput || !bgField || !revertButton || !saveButton) {
    scope.destroy();
    return () => {};
  }

  let session: {
    slug: string;
    grid: string;
    slide: HTMLElement;
    cropTarget: HTMLElement | null;
    saved: StageDraft;
    opening: StageDraft;
    draft: StageDraft;
    history: ReturnType<typeof createHistory>;
    unregister: () => void;
  } | null = null;
  let openRequest = 0;
  let pinned = false;
  let uploading = false;
  let lastInTuner = false;
  let renderFrame = 0;

  const tuner = () => imagePart.querySelector<HTMLElement>('[data-project-image-crop-tuner]');
  const cropHosted = () => Boolean(session?.cropTarget && tuner());
  const cropDirty = () => cropHosted() && cropAction('dirty').dirty === true;
  const stageDirty = () => Boolean(session && (!stageDraftsMatch(session.draft, session.opening) || session.draft.bg !== session.opening.bg));

  const render = () => {
    if (!session) return;
    const { draft } = session;
    modeButtons.forEach((button) => {
      const active = button.dataset.stageMediaMode === draft.mode;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('is-selected', active);
    });
    const both = draft.mode === 'sequence';
    single.hidden = both;
    sequence.hidden = !both;
    if (imagePart.parentElement !== (both ? imageSlot : single)) (both ? imageSlot : single).prepend(imagePart);
    if (videoPart.parentElement !== (both ? videoSlot : single)) (both ? videoSlot : single).append(videoPart);
    imagePart.hidden = draft.mode === 'video';
    coverWell.hidden = Boolean(session.cropTarget);
    videoPart.hidden = draft.mode === 'image';
    if (document.activeElement !== source) source.value = draft.video;
    if (document.activeElement !== bgInput) syncBg();
    const message = stageMediaError(draft);
    error.textContent = message;
    source.toggleAttribute('aria-invalid', Boolean(message));
    sourceField?.classList.toggle('is-error', Boolean(message));
    removeButton.disabled = !draft.video || uploading;
    chooseButton.disabled = uploading;
    if (Number(delay.value) !== draft.delay) {
      delay.value = String(draft.delay);
      delay.dispatchEvent(new Event('vcd:range-refresh'));
    }
    const dirty = stageDirty() || cropDirty();
    revertButton.disabled = !dirty;
    saveButton.disabled = !dirty || Boolean(message) || uploading;
  };

  const scheduleRender = () => {
    if (!session || renderFrame) return;
    renderFrame = scope.frame(() => {
      renderFrame = 0;
      render();
    });
  };

  const syncBg = () => {
    if (!session || bgInput.value === session.draft.bg) return;
    bgInput.value = session.draft.bg;
    bgField.dispatchEvent(new Event('vcd:color-refresh'));
  };

  const preview = () => {
    if (!session) return;
    writeStageSlide(session.slide, session.draft);
    writeStageBackground(session.slide, session.draft.bg);
    currentHomeStage()?.refresh(session.slug);
  };

  const restore = (snapshot: StageDraft) => {
    if (!session) return;
    session.draft = structuredClone(snapshot);
    syncBg();
    preview();
    render();
  };

  const change = (mutate: (draft: StageDraft) => void, label: string, options: { mergeKey?: string; live?: boolean } = {}) => {
    if (!session) return;
    const before = structuredClone(session.draft);
    mutate(session.draft);
    const after = structuredClone(session.draft);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    session.history.push({ label, mergeKey: options.mergeKey, undo: () => restore(before), redo: () => restore(after) });
    if (options.live !== false) preview();
    render();
  };

  const registerScope = () => {
    if (!session) return;
    session.unregister();
    const history = session.history;
    session.unregister = registerHistoryScope(panel, {
      undo: () => (lastInTuner && cropHosted() ? void cropAction('undo') : history.undo()),
      redo: () => (lastInTuner && cropHosted() ? void cropAction('redo') : history.redo()),
    }, { owns: (target) => Boolean(target && panel.contains(target)) });
  };

  const hostCrop = () => {
    if (!session?.cropTarget) return;
    window.dispatchEvent(new CustomEvent('vcd:dev-crop-host', { detail: { target: session.cropTarget, host: imagePart } }));
    registerScope();
  };

  const unpin = () => {
    if (!pinned) return;
    pinned = false;
    currentHomeStage()?.pin(null);
  };

  const markTriggers = (opener?: HTMLElement) => {
    document.querySelectorAll<HTMLElement>('[data-dev-edit-trigger="stage-media"]').forEach((trigger) => {
      trigger.setAttribute('aria-expanded', String(trigger === opener));
    });
  };

  const end = (restoreOpening: boolean) => {
    openRequest += 1;
    markTriggers();
    const current = session;
    if (!current) {
      unpin();
      return;
    }
    if (restoreOpening) {
      current.draft = structuredClone(current.opening);
      preview();
    }
    window.dispatchEvent(new CustomEvent('vcd:dev-crop-host', { detail: {} }));
    current.unregister();
    session = null;
    unpin();
  };

  const open = async (trigger?: HTMLElement) => {
    const stage = currentHomeStage();
    const slug = trigger?.closest<HTMLElement>('[data-stage-slide]')?.dataset.stageSlide ?? stage?.activeSlug ?? '';
    if (session?.slug === slug) {
      markTriggers(trigger);
      return;
    }
    if (session && (uploading || stageDirty() || cropDirty())) return;
    end(true);
    markTriggers(trigger);
    const slide = slug ? document.querySelector<HTMLElement>(`[data-stage-slide="${CSS.escape(slug)}"]`) : null;
    const api = listingStageApi();
    if (!stage || !slide || !api) return;
    const request = ++openRequest;
    stage.pin(slug);
    pinned = true;
    const grid = slide.dataset.devListingGrid || 'home';
    let stored: Awaited<ReturnType<ListingStageApi['read']>>;
    try {
      stored = await api.read(slug, grid);
    } catch (reason) {
      if (request === openRequest) {
        unpin();
        toast(reason instanceof Error ? reason.message : 'Could not load stage media.');
      }
      return;
    }
    if (request !== openRequest || panel.hidden) return;
    const saved = { ...stageDraft(stored.stage as Parameters<typeof stageDraft>[0]), bg: stored.bg } as StageDraft;
    session = {
      slug,
      grid,
      slide,
      cropTarget: slide.querySelector<HTMLElement>('[data-dev-image-target]'),
      saved,
      opening: structuredClone(saved),
      draft: structuredClone(saved),
      history: createHistory(),
      unregister: () => {},
    };
    lastInTuner = false;
    registerScope();
    hostCrop();
    render();
  };

  const upload = async (file: File) => {
    if (!session) return;
    if (!isAcceptedVideoFile(file)) {
      toast('Choose an MP4, WebM or M4V video');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast('Choose a video smaller than 37 MB');
      return;
    }
    const { slug } = session;
    uploading = true;
    source.setAttribute('aria-busy', 'true');
    render();
    try {
      const data = await readFileAsBase64(file);
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ document: slug, files: [{ filename: file.name, data, mimeType: file.type }] }),
        signal: scope.signal,
      });
      const payload = await response.json() as { error?: string; filenames?: string[] };
      if (!response.ok || !payload.filenames?.[0]) throw new Error(payload.error || 'Could not upload the video.');
      window.dispatchEvent(new CustomEvent('vcd:dev-content-written'));
      if (session?.slug !== slug) return;
      const url = `/images/${encodeURIComponent(payload.filenames[0])}`;
      change((draft) => { draft.video = url; }, 'Add video');
    } catch (reason) {
      if (!scope.signal.aborted) toast(reason instanceof Error ? reason.message : 'Could not upload the video.');
    } finally {
      uploading = false;
      source.removeAttribute('aria-busy');
      render();
    }
  };

  const replaceCover = async (file: File | undefined, src = '') => {
    if (!session || (!file && !src)) return;
    if (file && !isAcceptedImageFile(file)) {
      toast('Choose an image');
      return;
    }
    const api = listingCoverApi();
    if (!api) return;
    coverWell.setAttribute('aria-busy', 'true');
    try {
      await api.replace(session.slug, session.grid, file, src);
    } catch {
      return;
    } finally {
      coverWell.removeAttribute('aria-busy');
    }
  };

  const save = async () => {
    if (!session || stageMediaError(session.draft) || uploading) return false;
    const current = session;
    if (cropHosted() && cropAction('commit').blocked) {
      toast('Wait for the image replacement to finish.');
      return false;
    }
    if (stageDirty()) {
      const api = listingStageApi();
      if (!api) return false;
      try {
        await api.write(current.slug, current.grid, stagePayload(current.draft), current.draft.bg);
      } catch (reason) {
        toast(reason instanceof Error ? reason.message : 'Could not stage the stage media.');
        return false;
      }
    }
    if (session !== current) return true;
    current.saved = structuredClone(current.draft);
    current.opening = structuredClone(current.draft);
    current.history.clear();
    render();
    if (!panel.hidden) {
      panel.hidden = true;
      window.dispatchEvent(new CustomEvent('vcd:dev-edit-close', { detail: { panel } }));
    }
    return true;
  };

  const revert = () => {
    if (!session) return;
    if (cropHosted()) cropAction('revert');
    session.history.clear();
    restore(session.opening);
  };

  scope.listen(window, 'click', (event) => {
    const trigger = event.target instanceof Element ? event.target.closest('[data-dev-edit-trigger="stage-media"][aria-expanded="false"]') : null;
    if (!trigger || !session || !(uploading || stageDirty() || cropDirty())) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toast(uploading ? 'Wait for the video upload to finish.' : 'Save or revert this stage media first.');
  }, { capture: true });

  scope.listen(window, 'vcd:dev-edit-open', ((event: CustomEvent<{ panel?: HTMLElement; trigger?: HTMLElement }>) => {
    if (event.detail?.panel === panel) void open(event.detail.trigger);
  }) as EventListener);

  scope.listen(window, 'vcd:dev-edit-close', ((event: CustomEvent<{ panel?: HTMLElement }>) => {
    if (event.detail?.panel === panel) end(true);
  }) as EventListener);

  scope.listen(window, 'vcd:dev-panels-closed', () => end(true));
  scope.listen(window, 'vcd:dev-mode-change', ((event: CustomEvent<{ active?: boolean }>) => {
    if (event.detail?.active === false) end(true);
  }) as EventListener);

  scope.listen(window, 'vcd:dev-listing-preview', ((event: CustomEvent<{ slug?: string; bg?: string; stage?: unknown; image?: string }>) => {
    const { slug, bg, stage, image } = event.detail ?? {};
    if (!slug) return;
    const slide = document.querySelector<HTMLElement>(`[data-stage-slide="${CSS.escape(slug)}"]`);
    if (!slide) return;
    if (typeof image === 'string' && previewStageCover(slide, image)) currentHomeStage()?.refresh(slug);
    if (session?.slug === slug) return;
    if (bg) writeStageBackground(slide, bg);
    const next = stageDraft(stage as Parameters<typeof stageDraft>[0]) as Omit<StageDraft, 'bg'>;
    const current = { mode: slide.dataset.stageMode, video: slide.dataset.stageVideo ?? '', delay: slide.dataset.stageDelay };
    writeStageSlide(slide, next);
    if (current.mode !== slide.dataset.stageMode || current.video !== (slide.dataset.stageVideo ?? '')
      || current.delay !== slide.dataset.stageDelay) currentHomeStage()?.refresh(slug);
  }) as EventListener);

  scope.listen(window, 'vcd:dev-before-save', (event) => {
    if (!session || !stageDirty()) return;
    if (stageMediaError(session.draft) || uploading) {
      event.preventDefault();
      toast(uploading ? 'Wait for the video upload to finish.' : stageMediaError(session.draft));
      return;
    }
    const api = listingStageApi();
    if (!api) return;
    const current = session;
    void api.write(current.slug, current.grid, stagePayload(current.draft), current.draft.bg).then(() => {
      if (session !== current) return;
      current.opening = structuredClone(current.draft);
      current.history.clear();
      render();
    });
  });

  scope.listen(window, 'vcd:dev-has-draft', ((event: CustomEvent<{ dirty?: boolean }>) => {
    if (stageDirty() && event.detail) event.detail.dirty = true;
  }) as EventListener);

  const morphPanel = (update: () => void) => {
    const view = panel.ownerDocument.defaultView ?? window;
    const from = panel.getBoundingClientRect().height;
    const maxHeight = panel.style.maxHeight;
    update();
    panel.style.maxHeight = '';
    const em = Number.parseFloat(view.getComputedStyle(panel).fontSize) || 16;
    const to = Math.min(panel.getBoundingClientRect().height, view.innerHeight - 2 * em);
    panel.style.maxHeight = maxHeight;
    if (Math.abs(to - from) < 1 || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timing = { duration: 250, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' };
    panel.animate({ height: [`${from}px`, `${to}px`], maxHeight: [`${from}px`, `${to}px`] }, timing);
    root?.animate({ opacity: [0, 1] }, { duration: 250, easing: 'ease' });
  };

  modeButtons.forEach((button) => {
    scope.listen(button, 'click', () => {
      const mode = button.dataset.stageMediaMode as StageMode;
      morphPanel(() => change((draft) => {
        draft.mode = mode;
        if (mode === 'sequence') draft.delaySet = true;
      }, 'Change stage media'));
    });
  });

  scope.listen(source, 'change', () => {
    change((draft) => { draft.video = source.value.trim(); }, 'Edit video source');
  });
  scope.listen(source, 'keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      source.blur();
    }
  });
  bindImageReplaceControls(coverWell, { onFile: (file) => { void replaceCover(file); }, signal: scope.signal });
  const coverAssets = coverWell.querySelector<HTMLButtonElement>('[data-crop-replace-assets]');
  if (coverAssets) scope.listen(coverAssets, 'click', (event) => {
    event.stopPropagation();
    if (!session) return;
    const project = session.slug;
    void new Promise<{ srcs?: string[] }>((resolve, reject) => {
      window.dispatchEvent(new CustomEvent('vcd:dev-asset-manager-open', { detail: { documentKey: project, project, mode: 'pick', max: 1, resolve, reject } }));
    }).then((result) => {
      const src = result?.srcs?.find(Boolean);
      if (src) void replaceCover(undefined, projectImage(src));
    }, () => {});
  });
  scope.listen(chooseButton, 'click', () => fileInput.click());
  scope.listen(fileInput, 'change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void upload(file);
  });
  scope.listen(videoPart, 'dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  });
  scope.listen(videoPart, 'drop', (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    void upload(file);
  });
  scope.listen(removeButton, 'click', () => {
    change((draft) => { draft.video = ''; }, 'Remove video');
  });
  scope.listen(delay, 'input', () => {
    change((draft) => {
      draft.delay = clampStageDelay(delay.value);
      draft.delaySet = true;
    }, 'Change delay', { mergeKey: 'delay', live: false });
  });
  scope.listen(delay, 'change', preview);
  scope.listen(bgField, 'vcd:color-input', ((event: CustomEvent<{ value?: string }>) => {
    const value = event.detail?.value;
    if (value) change((draft) => { draft.bg = value; }, 'Edit stage background', { mergeKey: 'bg' });
  }) as EventListener);
  scope.listen(saveButton, 'click', () => { void save(); });
  scope.listen(revertButton, 'click', revert);

  scope.listen(panel, 'pointerdown', (event) => {
    lastInTuner = Boolean(tuner()?.contains(event.target as Node));
  }, { capture: true });
  scope.listen(panel, 'focusin', (event) => {
    lastInTuner = Boolean(tuner()?.contains(event.target as Node));
  });
  for (const type of ['pointerup', 'keyup', 'wheel', 'input', 'change'] as const) {
    scope.listen(window, type, scheduleRender, { passive: true, capture: true });
  }

  scope.add(() => end(true));
  return () => scope.destroy();
}

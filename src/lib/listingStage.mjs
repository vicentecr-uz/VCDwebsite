export const STAGE_MODES = ['image', 'video', 'sequence'];
export const STAGE_DELAY = Object.freeze({ min: 0.5, max: 4.5, step: 0.5, fallback: 2 });
export const STAGE_VIDEO_MISSING = 'Add a video';

const EXTERNAL_SRC = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const ASSET_PREFIXES = ['/images/', '/draft-media/', 'draft:'];

export function clampStageDelay(value) {
  const number = typeof value === 'string' && !value.trim() ? Number.NaN : Number(value);
  if (!Number.isFinite(number) || number <= 0) return STAGE_DELAY.fallback;
  const snapped = Math.round(number / STAGE_DELAY.step) * STAGE_DELAY.step;
  return Math.min(STAGE_DELAY.max, Math.max(STAGE_DELAY.min, snapped));
}

export function normalizeStageVideo(value, normalizeToken = (token) => token) {
  const raw = String(value ?? '').trim();
  if (!raw || EXTERNAL_SRC.test(raw)) return raw;
  if (raw.startsWith('/') && !ASSET_PREFIXES.some((prefix) => raw.startsWith(prefix))) return raw;
  return normalizeToken(raw);
}

export function stageVideoUrl(value, resolveToken) {
  const raw = String(value ?? '').trim();
  if (!raw || EXTERNAL_SRC.test(raw) || raw.startsWith('/')) return raw;
  return resolveToken(raw);
}

export function normalizeListingStage(raw, normalizeToken) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const video = normalizeStageVideo(raw.video, normalizeToken);
  const mode = STAGE_MODES.includes(raw.mode) && (raw.mode === 'image' || video) ? raw.mode : 'image';
  const hasDelay = raw.delay !== undefined && raw.delay !== null && raw.delay !== '';
  if (mode === 'image' && !video && !hasDelay) return undefined;
  return {
    mode,
    ...(video ? { video } : {}),
    ...(hasDelay ? { delay: clampStageDelay(raw.delay) } : {}),
  };
}

export function stageMediaError(stage) {
  return stage && stage.mode !== 'image' && !String(stage.video ?? '').trim() ? STAGE_VIDEO_MISSING : '';
}

export function stageDraft(stage) {
  return {
    mode: STAGE_MODES.includes(stage?.mode) ? stage.mode : 'image',
    video: String(stage?.video ?? '').trim(),
    delay: clampStageDelay(stage?.delay),
    delaySet: stage?.delay !== undefined && stage?.delay !== null && stage?.delay !== '',
  };
}

export function stagePayload(draft) {
  return normalizeListingStage({
    mode: draft.mode,
    video: draft.video,
    ...(draft.delaySet || draft.mode === 'sequence' ? { delay: draft.delay } : {}),
  }) ?? null;
}

export function stageDraftsMatch(left, right) {
  return JSON.stringify(stagePayload(left)) === JSON.stringify(stagePayload(right));
}

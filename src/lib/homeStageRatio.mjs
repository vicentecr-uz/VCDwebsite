export const HOME_STAGE_VIEWPORTS = ['desktop', 'tablet', 'mobile'];
export const HOME_STAGE_RATIO_DEFAULTS = { desktop: '4:3', tablet: '16:10', mobile: '16:10' };

const RATIO = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/;

export function isHomeStageRatio(value) {
  const match = typeof value === 'string' ? RATIO.exec(value) : null;
  if (!match) return false;
  const [w, h] = [Number(match[1]), Number(match[2])];
  return h > 0 && w / h >= 0.5 && w / h <= 5;
}

export function resolveHomeStageRatio(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(
    HOME_STAGE_VIEWPORTS.map((viewport) => [
      viewport,
      isHomeStageRatio(source[viewport]) ? source[viewport] : HOME_STAGE_RATIO_DEFAULTS[viewport],
    ]),
  );
}

export function slideStageRatioSource(own, viewport) {
  const source = own && typeof own === 'object' ? own : {};
  return HOME_STAGE_VIEWPORTS
    .slice(0, HOME_STAGE_VIEWPORTS.indexOf(viewport) + 1)
    .findLast((each) => isHomeStageRatio(source[each])) ?? null;
}

export function resolveSlideStageRatio(own, fallback) {
  const source = own && typeof own === 'object' ? own : {};
  const base = resolveHomeStageRatio(fallback);
  return Object.fromEntries(HOME_STAGE_VIEWPORTS.map((viewport) => {
    const from = slideStageRatioSource(source, viewport);
    return [viewport, from ? source[from] : base[viewport]];
  }));
}

export function minimizeSlideStageRatio(own, fallback) {
  const source = own && typeof own === 'object' ? own : {};
  const resolved = JSON.stringify(resolveSlideStageRatio(source, fallback));
  const kept = Object.fromEntries(HOME_STAGE_VIEWPORTS.filter((viewport) => isHomeStageRatio(source[viewport])).map((viewport) => [viewport, source[viewport]]));
  for (const viewport of HOME_STAGE_VIEWPORTS) {
    const { [viewport]: _dropped, ...rest } = kept;
    if (viewport in kept && JSON.stringify(resolveSlideStageRatio(rest, fallback)) === resolved) delete kept[viewport];
  }
  return kept;
}

export function homeStageRatioVars(ratios) {
  return HOME_STAGE_VIEWPORTS.flatMap((viewport) => {
    const [w, h] = ratios[viewport].split(':').map(Number);
    return [
      [`--home-stage-ratio-${viewport}`, `${w} / ${h}`],
      [`--home-stage-ratio-num-${viewport}`, String(w / h)],
    ];
  });
}

export function homeStageRatioChangeError(value) {
  const keys = value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : null;
  const valid = keys
    && keys.every((key) => HOME_STAGE_VIEWPORTS.includes(key) && isHomeStageRatio(value[key]));
  return valid ? null : 'Use a supported stage ratio.';
}

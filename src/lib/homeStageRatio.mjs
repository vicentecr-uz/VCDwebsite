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

export function resolveSlideStageRatio(own, fallback) {
  const source = own && typeof own === 'object' ? own : {};
  const base = resolveHomeStageRatio(fallback);
  return Object.fromEntries(HOME_STAGE_VIEWPORTS.map((viewport) => [viewport, isHomeStageRatio(source[viewport]) ? source[viewport] : base[viewport]]));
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
    && keys.length > 0
    && keys.every((key) => HOME_STAGE_VIEWPORTS.includes(key) && isHomeStageRatio(value[key]));
  return valid ? null : 'Use a supported stage ratio.';
}

export function cascadeHomeStageRatio(ratios, viewport, aspect) {
  const start = HOME_STAGE_VIEWPORTS.indexOf(viewport);
  const previous = ratios[viewport];
  return Object.fromEntries(HOME_STAGE_VIEWPORTS.map((each, index) => [
    each,
    each === viewport || (index > start && ratios[each] === previous) ? aspect : ratios[each],
  ]));
}

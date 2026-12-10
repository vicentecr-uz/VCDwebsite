import { isProjectStackSpacingValue, reorderProjectStackSpacingSeams, type ProjectStackSpacingValue } from './projectStack';

const textKind = (block?: HTMLElement) => {
  if (!block) return;
  if (block.matches('.project-block--text:has(> h3.project-section-title)')) return 'heading-2';
  if (block.matches('.project-block--text:has(> .project-section-title)')) return 'heading-1';
  if (block.matches('.project-block--text:has(> .project-body-text)')) return 'body';
};

// known limit: issue #411
const projectedMargin = (spacing: ProjectStackSpacingValue, previous: HTMLElement | undefined, next: HTMLElement) => {
  if (spacing === 'none') return '0px';
  if (spacing !== 'related' && spacing !== 'half') return `var(--space-${spacing})`;
  const leading = textKind(previous);
  const trailing = textKind(next);
  const insets = trailing?.startsWith('heading')
    ? [trailing, leading === 'body' ? leading : undefined]
    : previous && leading?.startsWith('heading')
      ? [leading, trailing]
      : previous && ((leading === 'body' && !trailing) || (!leading && trailing === 'body'))
        ? ['body'] : [];
  const terms = insets.filter(Boolean).map((kind) =>
    `(var(--text-${kind}-leading) - 0.697) * var(--text-${kind}-size) / 2`);
  const step = `var(--space-${spacing})`;
  return terms.length ? `calc(2 * ${step} - ${terms.join(' - ')})` : step;
};

export const sectionDropMargins = (
  roots: HTMLElement[],
  moved: HTMLElement,
  sourceIndex: number,
  insertIndex: number,
  placement: 'before' | 'after',
) => {
  const values = roots.map((root) => root.dataset.devSpacingValue);
  if (!values.every(isProjectStackSpacingValue)) return;
  const { values: nextValues } = reorderProjectStackSpacingSeams(
    values, sourceIndex, insertIndex, placement,
    roots.map((root) => root.classList.contains('is-dev-spacing-dirty')
      || root.classList.contains('is-dev-gap-preview-suppressed')),
  );
  const future = roots.filter((root) => root !== moved);
  future.splice(insertIndex, 0, moved);
  return (root: HTMLElement) =>
    projectedMargin(nextValues[roots.indexOf(root)], future[future.indexOf(root) - 1], root);
};

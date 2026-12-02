import { resolveImageGridConstrained } from './responsiveImage';

const MEDIA_SECTION_TYPES = new Set([
  'heroImage',
  'imageGrid',
  'imageCarousel',
  'image',
  'video',
  'pressQuoteTicker',
  'redditCommentCarousel',
  'placeholder',
  'projectGrid',
  'interactiveDemo',
  'sidenotes',
  'codeBlock',
  'sabiExample',
  'productHero',
  'award',
]);

const mediaFraction = (section: Record<string, unknown>): number | null => {
  if (!('constrained' in section)) return 1;
  const desktop = resolveImageGridConstrained(section.constrained as never).desktop;
  if (desktop === 'text') return null;
  return desktop / 100;
};

export function pageColumnStyle(sections: unknown): string | undefined {
  if (!Array.isArray(sections)) return undefined;

  let widest = 0;
  let full = false;

  for (const section of sections) {
    if (!section || typeof section !== 'object') continue;
    const record = section as Record<string, unknown>;
    const type = String(record.type ?? '');

    if (!MEDIA_SECTION_TYPES.has(type)) continue;
    const fraction = mediaFraction(record);
    if (fraction === null) continue;
    if (fraction >= 1) {
      full = true;
      break;
    }
    widest = Math.max(widest, fraction);
  }

  if (full) return undefined;

  return widest === 0
    ? '--page-max-width: var(--page-text-max-width)'
    : `--page-max-width: max(var(--page-text-max-width), calc(var(--page-media-max-width) * ${widest}))`;
}

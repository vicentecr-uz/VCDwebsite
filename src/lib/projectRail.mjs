export const RAIL_DOCUMENT_SUFFIX = ':rail';

export const RAIL_SINGLETON_TYPES = ['projectTitle', 'projectDescription', 'projectContributions', 'projectOutline'];

export const RAIL_SECTION_TYPES = ['divider', ...RAIL_SINGLETON_TYPES];

export const isRailDocumentKey = (documentKey) => typeof documentKey === 'string' && documentKey.endsWith(RAIL_DOCUMENT_SUFFIX);

export const railDocumentKey = (slug) => `${slug}${RAIL_DOCUMENT_SUFFIX}`;

export const railDocumentSlug = (documentKey) => documentKey.slice(0, -RAIL_DOCUMENT_SUFFIX.length);

export const defaultProjectRail = () => [
  { type: 'projectTitle', id: 'rail-title', spacing: 'none' },
  { type: 'projectDescription', id: 'rail-description', spacing: 'related' },
  { type: 'divider', id: 'rail-divider-details', spacing: 'group' },
  { type: 'projectContributions', id: 'rail-contributions', spacing: 'group' },
  { type: 'divider', id: 'rail-divider-outline', spacing: 'group' },
  { type: 'projectOutline', id: 'rail-outline', spacing: 'group' },
];

export const projectRailView = (data) => ({
  sections: Array.isArray(data?.rail) ? data.rail : defaultProjectRail(),
  trailingSpacing: data?.railTrailingSpacing ?? 'none',
});

export const applyProjectRailView = (data, view) => {
  data.rail = view.sections;
  data.railTrailingSpacing = view.trailingSpacing;
  return data;
};

export const buildRailSection = (type, spacing) => {
  if (!RAIL_SINGLETON_TYPES.includes(type)) return undefined;
  const prefix = type.replace(/^project/, '').toLowerCase();
  return { type, id: `rail-${prefix}-${Date.now().toString(36)}`, spacing };
};

export const railInsertError = (sections, type) => {
  if (!RAIL_SECTION_TYPES.includes(type)) return 'That block cannot go in the rail.';
  if (RAIL_SINGLETON_TYPES.includes(type) && sections.some((section) => section?.type === type)) return 'The rail already has that block.';
  return '';
};

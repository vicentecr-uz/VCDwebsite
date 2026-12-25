export const outlineAnchorId = (entry) => {
  if (!entry || typeof entry !== 'object') return '';
  const anchor = typeof entry.anchor === 'string' ? entry.anchor.trim() : '';
  if (anchor) return anchor;
  return typeof entry.id === 'string' ? entry.id : '';
};

export const syncOutlineForSectionMutation = (data, { action, section, index }) => {
  if (!data || typeof data !== 'object') return;
  if (!Array.isArray(data.outline)) data.outline = [];

  if (action === 'insert' && section?.type === 'sectionTitle') {
    const anchor = String(section.sectionId || section.id || '').trim();
    if (!anchor) return;
    section.sectionId = section.sectionId || anchor;
    const label = String(section.title || 'Section title').trim() || 'Section title';
    data.outline = data.outline.filter((entry) => {
      const isLegacyGroup = entry?.kind === 'group'
        || (entry?.kind === 'section' && Object.prototype.hasOwnProperty.call(entry, 'defaultOpen'));
      return isLegacyGroup || outlineAnchorId(entry) !== anchor;
    });

    const pageIndexForId = (id) => {
      if (!id || !Array.isArray(data.sections)) return Number.POSITIVE_INFINITY;
      const idx = data.sections.findIndex((entry) => {
        const sid = String(entry?.sectionId || entry?.id || '').trim();
        return sid === id;
      });
      return idx >= 0 ? idx : Number.POSITIVE_INFINITY;
    };

    const blockPage = typeof index === 'number' ? index : pageIndexForId(anchor);
    const entry = {
      kind: 'section',
      id: anchor,
      label,
      anchor,
    };
    let insertAt = data.outline.length;
    for (let i = 0; i < data.outline.length; i += 1) {
      if (pageIndexForId(outlineAnchorId(data.outline[i])) > blockPage) {
        insertAt = i;
        break;
      }
    }
    data.outline.splice(insertAt, 0, entry);
    return;
  }

  if (action === 'delete' && section) {
    const anchors = new Set(
      [String(section.sectionId || ''), String(section.id || '')]
        .map((value) => value.trim())
        .filter(Boolean),
    );
    if (!anchors.size) return;
    data.outline = data.outline.filter((entry) => !anchors.has(outlineAnchorId(entry)));
  }
};

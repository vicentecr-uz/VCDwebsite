const GRIDS = ['home', 'play'];

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function listGrid(slug, sections) {
  const list = (Array.isArray(sections) ? sections : []).findLast((section) => isRecord(section)
    && section.type === 'projectList'
    && Array.isArray(section.projects)
    && section.projects.includes(slug));
  return GRIDS.includes(list?.grid) ? list.grid : undefined;
}

function datedCard(card, grid) {
  const date = grid === 'home' ? card.year ?? card.meta : card.meta ?? card.year;
  let placed = false;
  return Object.fromEntries(Object.entries(card).flatMap(([key, value]) => {
    if (key !== 'year' && key !== 'meta') return [[key, value]];
    if (placed || date === undefined) return [];
    placed = true;
    return [['date', date]];
  }));
}

export function projectWithSingleListing(slug, project, sections) {
  if (!isRecord(project) || !Object.hasOwn(project, 'listings')) return project;
  const listings = isRecord(project.listings) ? project.listings : {};
  const named = listGrid(project.slug ?? slug, sections);
  const order = named ? [named, ...GRIDS.filter((grid) => grid !== named)] : ['play', 'home'];
  const grid = order.find((key) => isRecord(listings[key]));
  const listing = project.listing ?? (grid ? datedCard(listings[grid], grid) : undefined);
  const writeup = isRecord(listings.play) && project.layout === undefined && project.stack !== 'legacy';
  return Object.fromEntries(Object.entries(project).flatMap(([key, value]) => {
    if (key === 'listing' || (key === 'layout' && writeup)) return [];
    if (key !== 'listings') return [[key, value]];
    return [
      ...(writeup ? [['layout', 'writeup']] : []),
      ...(listing ? [['listing', listing]] : []),
    ];
  }));
}

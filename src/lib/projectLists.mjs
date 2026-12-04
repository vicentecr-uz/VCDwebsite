export const PROJECT_LIST_DOCUMENT = 'home-index';

export const supportsProjectList = (documentKey) => documentKey === PROJECT_LIST_DOCUMENT;

export const buildProjectListSection = (id, spacing) => ({
  type: 'projectList',
  id,
  title: 'Projects',
  grid: 'home',
  projects: [],
  spacing,
});

/** Returns an error message, or '' when `projects` is a duplicate-free array of known slugs. */
export function projectListError(projects, knownSlugs) {
  if (!Array.isArray(projects) || projects.some((slug) => typeof slug !== 'string' || !slug)) {
    return 'A project list must be an array of project slugs.';
  }
  if (new Set(projects).size !== projects.length) return 'A project can appear in a list only once.';
  if (knownSlugs && projects.some((slug) => !knownSlugs.has(slug))) return 'A project list contains an unknown project.';
  return '';
}

/**
 * The one membership edit: move `slug` out of list `from` (null = not in any list)
 * and into list `to` (null = remove) at `index` (default end). Returns a new
 * { [listId]: slugs } map; from === to reorders. Lists own their ordered slugs.
 */
export function moveProject(lists, slug, from, to, index = Infinity) {
  const next = Object.fromEntries(Object.entries(lists).map(([id, projects]) => [id, [...projects]]));
  if (from !== null && next[from]) next[from] = next[from].filter((entry) => entry !== slug);
  if (to !== null && next[to]) {
    const target = next[to].filter((entry) => entry !== slug);
    target.splice(Math.max(0, Math.min(index, target.length)), 0, slug);
    next[to] = target;
  }
  return next;
}

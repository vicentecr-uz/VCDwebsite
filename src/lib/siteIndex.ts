import { getProjectGridListings, type ProjectGridListing } from './projects';

export type SiteIndexGrid = 'home' | 'play';
export type SiteIndexEntry = {
  slug: string;
  title: string;
  href: string;
  dateLabel: string;
  grid: SiteIndexGrid;
  listing: ProjectGridListing;
};

const GRIDS: SiteIndexGrid[] = ['home', 'play'];

export function siteIndexEntries(grid: SiteIndexGrid): SiteIndexEntry[] {
  return getProjectGridListings(grid).flatMap((listing) => listing.href
    ? [{ slug: listing.slug, title: listing.title, href: listing.href, dateLabel: listing.subtitle ?? '', grid, listing }]
    : []);
}

/** An owned list resolves its `projects` in order; a legacy list (no `projects`) is its whole grid. */
export function siteIndexListEntries(list: { grid: SiteIndexGrid; projects?: string[] }): SiteIndexEntry[] {
  if (!list.projects) return siteIndexEntries(list.grid);
  const other = GRIDS.find((grid) => grid !== list.grid)!;
  const own = new Map(siteIndexEntries(list.grid).map((entry) => [entry.slug, entry]));
  const fallback = new Map(siteIndexEntries(other).map((entry) => [entry.slug, entry]));
  return list.projects.flatMap((slug) => own.get(slug) ?? fallback.get(slug) ?? []);
}

/** Stage entries: every list of a page in page order, each project once. */
export function siteIndexPageEntries(sections: Array<{ type: string; grid?: unknown; projects?: unknown }>): SiteIndexEntry[] {
  return [...new Map(sections
    .filter((section) => section.type === 'projectList')
    .flatMap((section) => siteIndexListEntries({
      grid: section.grid === 'play' ? 'play' : 'home',
      projects: Array.isArray(section.projects) ? section.projects : undefined,
    }))
    .map((entry) => [entry.slug, entry])).values()];
}

export function siteIndexPosition(slug: string): { entry: SiteIndexEntry; next?: SiteIndexEntry } | undefined {
  for (const grid of GRIDS) {
    const entries = siteIndexEntries(grid);
    const index = entries.findIndex((entry) => entry.href === `/${slug}`);
    if (index < 0) continue;
    const next = [...entries.slice(index + 1), ...entries.slice(0, index)]
      .find((entry) => entry.href === `/${entry.slug}`);
    return { entry: entries[index], next };
  }
  return undefined;
}

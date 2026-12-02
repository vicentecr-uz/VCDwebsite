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

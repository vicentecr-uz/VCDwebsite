import { getProjectGridListings, loadPageDocument, type ProjectGridListing } from './projects';

export type SiteIndexEntry = {
  slug: string;
  title: string;
  href: string;
  dateLabel: string;
  listing: ProjectGridListing;
};

export function siteIndexEntries(): SiteIndexEntry[] {
  return getProjectGridListings().flatMap((listing) => listing.href
    ? [{ slug: listing.slug, title: listing.title, href: listing.href, dateLabel: listing.subtitle ?? '', listing }]
    : []);
}

export function siteIndexListEntries(projects?: string[]): SiteIndexEntry[] {
  const entries = siteIndexEntries();
  if (!projects) return entries;
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
  return projects.flatMap((slug) => bySlug.get(slug) ?? []);
}

export function siteIndexPageEntries(sections: Array<Record<string, unknown>>): SiteIndexEntry[] {
  return [...new Map(sections
    .filter((section) => section.type === 'projectList')
    .flatMap((section) => siteIndexListEntries(Array.isArray(section.projects) ? section.projects : undefined))
    .map((entry) => [entry.slug, entry])).values()];
}

export function siteIndexPosition(slug: string): { entry: SiteIndexEntry; next?: SiteIndexEntry } | undefined {
  const entries = siteIndexPageEntries(loadPageDocument('home-index').sections);
  const entry = siteIndexEntries().find((candidate) => candidate.href === `/${slug}`);
  if (!entry) return undefined;
  const index = entries.findIndex((candidate) => candidate.slug === entry.slug);
  const next = [...entries.slice(index + 1), ...entries.slice(0, Math.max(index, 0))]
    .find((candidate) => candidate.slug !== entry.slug && candidate.href === `/${candidate.slug}`);
  return { entry, next };
}

import { expect, mock, test } from 'bun:test';
import type { ProjectGridListing } from '../../src/lib/projects';

const listing = (slug: string, fields: Partial<ProjectGridListing> = {}): ProjectGridListing => ({
  slug,
  title: `Title ${slug}`,
  image: `${slug}.png`,
  bg: '#fff',
  dark: false,
  href: `/${slug}`,
  status: 'published',
  ...fields,
});

let listings: ProjectGridListing[] = [];
let homeIndex: Array<Record<string, unknown>> = [];
mock.module('../../src/lib/projects', () => ({
  getProjectGridListings: () => listings,
  loadPageDocument: () => ({ sections: homeIndex }),
}));
const { siteIndexEntries, siteIndexListEntries, siteIndexPageEntries, siteIndexPosition } = await import('../../src/lib/siteIndex');

const seed = () => {
  listings = [
    listing('tapico', { subtitle: "'24" }),
    listing('teaser', { href: undefined, status: 'teaser' }),
    listing('building-sabi', { subtitle: '11/26' }),
    listing('knife', { subtitle: "'25" }),
    listing('sabi-input', { href: '/sabi', standalone: true, image: '', subtitle: '11/26' }),
    listing('loader'),
  ];
  homeIndex = [
    { type: 'homeBio' },
    { type: 'projectList', projects: ['tapico', 'knife'] },
    { type: 'projectList', projects: ['sabi-input', 'loader', 'building-sabi'] },
  ];
};

test('lists every listing in listing order, keeps only linked rows and labels them with the listing date', () => {
  seed();
  const entries = siteIndexEntries();
  expect(entries.map((entry) => [entry.slug, entry.href, entry.dateLabel])).toEqual([
    ['tapico', '/tapico', "'24"],
    ['building-sabi', '/building-sabi', '11/26'],
    ['knife', '/knife', "'25"],
    ['sabi-input', '/sabi', '11/26'],
    ['loader', '/loader', ''],
  ]);
  expect(entries[0]).toEqual({ slug: 'tapico', title: 'Title tapico', href: '/tapico', dateLabel: "'24", listing: listings[0] });
});

test('next follows the visible home-index order across lists, skipping rows that link elsewhere', () => {
  seed();
  expect(siteIndexPosition('tapico')?.next?.slug).toBe('knife');
  expect(siteIndexPosition('knife')?.next?.slug).toBe('loader');
  expect(siteIndexPosition('loader')?.next?.slug).toBe('building-sabi');
});

test('wraps to the first project page of the index', () => {
  seed();
  expect(siteIndexPosition('building-sabi')?.next?.slug).toBe('tapico');
});

test('a project page missing from the index keeps its date and leads into the index', () => {
  seed();
  homeIndex = [{ type: 'projectList', projects: ['knife', 'loader'] }];
  expect(siteIndexPosition('tapico')).toEqual({ entry: siteIndexEntries()[0], next: siteIndexEntries()[2] });
});

test('has no next when no other project page is on the index', () => {
  seed();
  homeIndex = [{ type: 'projectList', projects: ['tapico', 'sabi-input'] }];
  expect(siteIndexPosition('tapico')?.next).toBeUndefined();
});

test('returns nothing for a project without a listing row of its own page', () => {
  seed();
  expect(siteIndexPosition('unlisted')).toBeUndefined();
  expect(siteIndexPosition('teaser')).toBeUndefined();
  expect(siteIndexPosition('sabi-input')).toBeUndefined();
  expect(siteIndexPosition('sabi')?.entry.slug).toBe('sabi-input');
});

test('a list without projects shows every listing', () => {
  seed();
  expect(siteIndexListEntries().map((entry) => entry.slug)).toEqual(['tapico', 'building-sabi', 'knife', 'sabi-input', 'loader']);
});

test('a list resolves its projects in its own order, skipping unknown slugs', () => {
  seed();
  expect(siteIndexListEntries(['knife', 'unknown', 'building-sabi', 'tapico']).map((entry) => entry.slug))
    .toEqual(['knife', 'building-sabi', 'tapico']);
  expect(siteIndexListEntries([])).toEqual([]);
});

test('the stage order follows the lists in page order, once per project', () => {
  seed();
  const entries = siteIndexPageEntries([
    { type: 'homeBio' },
    { type: 'projectList', projects: ['loader', 'tapico'] },
    { type: 'projectList', projects: ['tapico', 'knife'] },
  ]);
  expect(entries.map((entry) => entry.slug)).toEqual(['loader', 'tapico', 'knife']);
});

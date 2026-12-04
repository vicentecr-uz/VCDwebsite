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

const grids: Record<'home' | 'play', ProjectGridListing[]> = { home: [], play: [] };
mock.module('../../src/lib/projects', () => ({
  getProjectGridListings: (grid: 'home' | 'play') => grids[grid],
}));
const { siteIndexEntries, siteIndexListEntries, siteIndexPageEntries, siteIndexPosition } = await import('../../src/lib/siteIndex');

const seed = () => {
  grids.home = [
    listing('tapico', { subtitle: "'24" }),
    listing('teaser', { href: undefined, status: 'teaser' }),
    listing('knife', { subtitle: "'25" }),
  ];
  grids.play = [
    listing('building-sabi', { subtitle: '11/26' }),
    listing('sabi-input', { href: '/sabi', standalone: true, image: '', subtitle: '11/26' }),
    listing('loader'),
  ];
};

test('lists one grid in listing order, keeps only linked rows and labels them with the listing subtitle', () => {
  seed();
  const home = siteIndexEntries('home');
  expect(home.map((entry) => entry.slug)).toEqual(['tapico', 'knife']);
  expect(home[0]).toEqual({
    slug: 'tapico', title: 'Title tapico', href: '/tapico', dateLabel: "'24", grid: 'home', listing: grids.home[0],
  });
  const play = siteIndexEntries('play');
  expect(play.map((entry) => [entry.slug, entry.href, entry.dateLabel, entry.grid])).toEqual([
    ['building-sabi', '/building-sabi', '11/26', 'play'],
    ['sabi-input', '/sabi', '11/26', 'play'],
    ['loader', '/loader', '', 'play'],
  ]);
});

test('finds a project row by its own page href and the next project page in the same grid', () => {
  seed();
  expect(siteIndexPosition('tapico')?.entry.grid).toBe('home');
  expect(siteIndexPosition('tapico')?.next?.slug).toBe('knife');
  expect(siteIndexPosition('building-sabi')?.next?.slug).toBe('loader');
});

test('wraps to the first project page and never offers a row that links elsewhere', () => {
  seed();
  expect(siteIndexPosition('knife')?.next?.slug).toBe('tapico');
  expect(siteIndexPosition('loader')?.next?.slug).toBe('building-sabi');
});

test('has no next when no other project page shares the grid', () => {
  seed();
  grids.home = [listing('tapico')];
  grids.play = [listing('building-sabi'), listing('sabi-input', { href: '/sabi', standalone: true })];
  expect(siteIndexPosition('tapico')).toEqual({ entry: siteIndexEntries('home')[0], next: undefined });
  expect(siteIndexPosition('building-sabi')?.next).toBeUndefined();
});

test('returns nothing for a project without a listing row of its own page', () => {
  seed();
  expect(siteIndexPosition('unlisted')).toBeUndefined();
  expect(siteIndexPosition('teaser')).toBeUndefined();
  expect(siteIndexPosition('sabi-input')).toBeUndefined();
  expect(siteIndexPosition('sabi')?.entry.slug).toBe('sabi-input');
});

test('a legacy list (no projects) keeps today\'s whole-grid behaviour', () => {
  seed();
  expect(siteIndexListEntries({ grid: 'home' }).map((entry) => entry.slug)).toEqual(['tapico', 'knife']);
});

test('an owned list resolves its projects in its own order, from its grid first and the other grid as fallback, skipping unknown slugs', () => {
  seed();
  const entries = siteIndexListEntries({ grid: 'home', projects: ['knife', 'unknown', 'building-sabi', 'tapico'] });
  expect(entries.map((entry) => [entry.slug, entry.grid, entry.dateLabel])).toEqual([
    ['knife', 'home', "'25"], ['building-sabi', 'play', '11/26'], ['tapico', 'home', "'24"],
  ]);
  expect(siteIndexListEntries({ grid: 'home', projects: [] })).toEqual([]);
});

test('the stage order follows the lists in page order, once per project', () => {
  seed();
  const entries = siteIndexPageEntries([
    { type: 'homeBio' },
    { type: 'projectList', grid: 'play', projects: ['loader', 'tapico'] },
    { type: 'projectList', grid: 'home' },
  ]);
  expect(entries.map((entry) => entry.slug)).toEqual(['loader', 'tapico', 'knife']);
});

import { expect, test } from 'bun:test';
import { buildProjectListSection, moveProject, projectListError, supportsProjectList } from '../../src/lib/projectLists.mjs';

test('the Project list gap item is offered only on the Home document', () => {
  expect(supportsProjectList('home-index')).toBe(true);
  for (const key of ['home', 'play', 'about', 'styles', 'tapico']) expect(supportsProjectList(key)).toBe(false);
});

test('an inserted list starts empty and owns its projects', () => {
  expect(buildProjectListSection('projects-x', 'group')).toEqual({
    type: 'projectList', id: 'projects-x', title: 'Projects', grid: 'home', projects: [], spacing: 'group',
  });
});

test('list members must be known slugs without duplicates', () => {
  const known = new Set(['a', 'b']);
  expect(projectListError(['a', 'b'], known)).toBe('');
  expect(projectListError([], known)).toBe('');
  expect(projectListError(['a', 'a'], known)).not.toBe('');
  expect(projectListError(['a', 'nope'], known)).not.toBe('');
  expect(projectListError('a', known)).not.toBe('');
});

test('moving a project removes it from one list and inserts it into another at an index', () => {
  const lists = { one: ['a', 'b'], two: ['c'] };
  expect(moveProject(lists, 'a', 'one', 'two', 0)).toEqual({ one: ['b'], two: ['a', 'c'] });
  expect(moveProject(lists, 'b', 'one', 'one', 0)).toEqual({ one: ['b', 'a'], two: ['c'] });
  expect(moveProject(lists, 'a', 'one', null)).toEqual({ one: ['b'], two: ['c'] });
  expect(moveProject(lists, 'z', null, 'two')).toEqual({ one: ['a', 'b'], two: ['c', 'z'] });
  expect(lists).toEqual({ one: ['a', 'b'], two: ['c'] });
});

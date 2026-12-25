import assert from 'node:assert/strict';
import test from 'node:test';
import { boardStep, insertIndexAtPoint, parkingIndex } from '../../src/lib/multiImageBoard';

const cell = (column: number, row: number, size = 10) => ({
  left: column * size, right: column * size + size, top: row * size, bottom: row * size + size,
});

test('a point picks the insert index in reading order across rows', () => {
  const grid = [cell(0, 0), cell(1, 0), cell(0, 1), cell(1, 1)];
  assert.equal(insertIndexAtPoint(grid, 2, 2), 0);
  assert.equal(insertIndexAtPoint(grid, 7, 2), 1);
  assert.equal(insertIndexAtPoint(grid, 18, 5), 2);
  assert.equal(insertIndexAtPoint(grid, 2, 15), 2);
  assert.equal(insertIndexAtPoint(grid, 16, 15), 4);
  assert.equal(insertIndexAtPoint(grid, 2, 40), 4);
  assert.equal(insertIndexAtPoint([], 5, 5), 0);
});

test('a parked image takes its catalogue position among the other parked images', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.equal(parkingIndex(order, ['b', 'd'], 'c'), 1);
  assert.equal(parkingIndex(order, ['b', 'd'], 'a'), 0);
  assert.equal(parkingIndex(order, ['a', 'c', 'd'], 'c'), 1);
  assert.equal(parkingIndex(order, [], 'a'), 0);
});

test('arrow keys step within the visible rows and cross into and out of the parking lot', () => {
  const grid = { visibleCount: 5, rowLength: 2, parkIndex: 3 };
  const at = (index: number) => ({ zone: 'visible' as const, index });
  assert.equal(boardStep(at(0), 'ArrowLeft', grid), null);
  assert.deepEqual(boardStep(at(0), 'ArrowRight', grid), at(1));
  assert.equal(boardStep(at(4), 'ArrowRight', grid), null);
  assert.equal(boardStep(at(1), 'ArrowUp', grid), null);
  assert.deepEqual(boardStep(at(3), 'ArrowUp', grid), at(1));
  assert.deepEqual(boardStep(at(1), 'ArrowDown', grid), at(3));
  assert.deepEqual(boardStep(at(3), 'ArrowDown', grid), at(4));
  assert.deepEqual(boardStep(at(4), 'ArrowDown', grid), { zone: 'parking', index: 3 });

  const row = { visibleCount: 3, rowLength: 3, parkIndex: 0 };
  assert.deepEqual(boardStep(at(1), 'ArrowDown', row), { zone: 'parking', index: 0 });
  assert.equal(boardStep(at(1), 'ArrowUp', row), null);

  const parked = { zone: 'parking' as const, index: 1 };
  assert.deepEqual(boardStep(parked, 'ArrowUp', row), at(3));
  assert.equal(boardStep(parked, 'ArrowLeft', row), null);
  assert.equal(boardStep(parked, 'ArrowDown', row), null);
});
